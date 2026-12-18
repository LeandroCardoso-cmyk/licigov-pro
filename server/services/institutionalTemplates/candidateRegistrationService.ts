/**
 * Registro CONTROLADO de um pacote CANDIDATO como DRAFT numa identidade existente (Services Layer).
 *
 * Por que existe: a API pública de registro só aceita pacotes vigentes (`modelKey`; `packageVersion` não faz parte do contrato) e o
 * `ModelRegistrationService` recusa candidatos sem `allowCandidatePackages`. Esta é a ÚNICA ponte autorizada: ferramenta operacional
 * (CLI `scripts/register-model-candidate.ts`), nunca uma rota, nunca um preset.
 *
 * MODEL-ENABLEMENT-FAST-01 (DEC-ME01): generalizado por ALLOWLIST VERSIONADA (`candidateRegistrationAllowlist.ts`) — só pacotes nela, com pinos
 * versionados conferidos no recálculo. Dois modos: revisão candidata sobre identidade existente (BLL 1.0.2, comportamento histórico intacto) e
 * PRIMEIRO REGISTRO (identidade nova + 1ª revisão DRAFT + procedência), sem simular revisão publicada anterior.
 *
 * Garantias:
 *  - `plan` é SOMENTE LEITURA: verifica o pacote (domínio puro), a identidade, a linha de base publicada, registros prévios e vínculos;
 *  - `register` só escreve DRAFT + procedência (via `ModelRegistrationService`, a mesma lógica do registro normal); NUNCA aprova, publica,
 *    vincula, liga flag, compõe documento ou toca processo;
 *  - exige que a identidade de destino contenha a Revisão 1 PUBLICADA com o hash de linha de base esperado (identidade errada ⇒ recusa);
 *  - idempotente: já existe revisão com o hash do candidato ⇒ nenhuma revisão nova (completa só a procedência, se faltar);
 *  - escopo de tenant (organização) em todas as leituras; ator humano e autoridade declarada vêm de quem executa (nada é inventado).
 */
import { serviceLogger } from "../observabilityService";
import { TemplateWorkflowError } from "./errors";
import type { DeclaredAuthority } from "./governanceService";
import { ModelRegistrationService, PACKAGE_SOURCE_FORMAT, summarizePackageInventory } from "./modelRegistrationService";
import { getModelPackage, getModelPackageVersion, type ModelPackage } from "./modelPackages";
import type { TemplateWorkflowPorts, WorkflowContext } from "./ports";
import { createHash } from "node:crypto";
import { verifyCandidatePackage, type PackageCheck } from "../../domain/institutionalTemplates/candidatePackage";
import { withDedicatedAdvisoryLock } from "../../db/advisoryLock";
import { IMPORT_PROVENANCE_SUBJECT } from "../../domain/institutionalTemplates/governance/importProvenance";
import { evaluateCandidateProvenance, type CandidateProvenanceReport, type CandidateProvenanceState, type ExpectedCandidateProvenance } from "../../domain/institutionalTemplates/governance/candidateProvenance";
import { readScope } from "../../domain/institutionalTemplates/governance/scopeDimensions";
import { PUBLICATION_VARIABLES } from "../../domain/institutionalTemplates/publicationSchedule";
import { candidateCorrelationId } from "../../domain/institutionalTemplates/candidateExecution";
import { CANDIDATE_REGISTRATION_ALLOWLIST, findRegistrationPin, registrationDestinationChecks, verifyAllowlistedPackage, type CandidateRegistrationMode, type CandidateRegistrationPin } from "../../domain/institutionalTemplates/candidateRegistrationAllowlist";
import { canonicalJson, sha256Hex } from "../../domain/canonicalJson";
import { registrationAppEnv } from "./registrationEnvironment";
import { getOrganizationById } from "../../db/organizations";

const log = serviceLogger("CandidateRegistration");

/** Pedido de LEITURA (plano): sem ator e sem autoridade — nada é escrito. */
export interface CandidatePlanRequest {
  readonly organizationId: number;
  /** Obrigatória no modo de revisão sobre identidade existente; ignorada no primeiro registro (a identidade é resolvida por natureza + identificador). */
  readonly identityId?: string;
  readonly runId: string;
  readonly modelKey: string;
  readonly packageVersion: string;
  /** Valores que a pessoa responsável conferiu e quer ver confirmados (CONFIRMAM o pino versionado; nunca o substituem). */
  readonly expected: { readonly sourceSha256: string; readonly semanticHash: string; readonly baselineSemanticHash?: string };
}

/** Pedido de ESCRITA: o ator é o usuário AUTENTICADO (nunca um id digitado) e a autoridade declarada vem amarrada a ele. */
export interface CandidateRegistrationRequest extends CandidatePlanRequest {
  readonly actorUserId: number;
  /** Autoridade DECLARADA por quem executa (nome/cargo/data/base/motivo). Nunca preenchida pela ferramenta. */
  readonly decision: DeclaredAuthority;
  /** Contexto operacional do executor (informativo, NÃO autenticado; vai só para o log estruturado). */
  readonly executorContext?: Readonly<Record<string, string | number>>;
}

/** `REGISTER_FIRST` = identidade nova + 1ª revisão DRAFT + procedência (modo FIRST_REGISTRATION). */
export type CandidateAction = "REGISTER_DRAFT" | "REGISTER_FIRST" | "RECORD_PROVENANCE" | "NONE";

export interface CandidatePlan {
  readonly organizationId: number;
  /** Identidade-alvo (no primeiro registro: a já criada por execução anterior desta ferramenta, ou `null` se ainda não existe). */
  readonly identityId: string | null;
  /** Modo da allowlist (`null` ⇒ pacote fora da allowlist). */
  readonly mode: CandidateRegistrationMode | null;
  readonly target: { readonly documentKind: string; readonly slug: string } | null;
  readonly packageChecks: readonly PackageCheck[];
  readonly checks: readonly PackageCheck[];
  readonly ok: boolean;
  readonly action: CandidateAction;
  readonly identity: { readonly documentKind: string; readonly slug: string | null } | null;
  readonly revisions: readonly { readonly id: string; readonly revision: number; readonly status: string; readonly semanticHash: string; readonly catalogVersion: string }[];
  readonly baselineRevisionId: string | null;
  readonly candidateRevisionId: string | null;
  readonly candidateStatus: string | null;
  /** `true` somente quando a procedência corrente CONFERE com o pacote e a revisão exata (não basta existir). `null` ⇒ sem candidata registrada. */
  readonly candidateProvenanceRecorded: boolean | null;
  /** Relatório da validação INTEGRAL da procedência (estado, versões do ledger, divergências campo a campo). `null` ⇒ sem candidata registrada. */
  readonly candidateProvenance: CandidateProvenanceReport | null;
  readonly activeBindings: readonly { readonly id: string; readonly pinnedRevisionId: string | null; readonly scope: unknown; readonly effectiveFrom: string }[];
}

const ck = (id: string, ok: boolean, detail: string): PackageCheck => ({ id, ok, detail });

/**
 * Pinos CONGELADOS do conteúdo canônico dos catálogos (SHA-256 de `canonicalJson(catalog)`): o hash semântico da revisão cobre a AST e só a versão do
 * catálogo; estes pinos fecham a brecha de um catálogo com conteúdo diferente sob a mesma versão. Alterar o catálogo exige novo pacote/versão.
 */
export const CANDIDATE_CATALOG_PINS: Readonly<Record<string, { readonly catalogSha256: string; readonly baselineCatalogSha256: string }>> = Object.freeze(Object.fromEntries(
  // Só o caminho histórico SEM linhagem (BLL 1.0.2); pinos com linhagem são verificados por `verifyAllowlistedPackage`.
  CANDIDATE_REGISTRATION_ALLOWLIST.filter((p) => p.mode === "REVISION_ON_EXISTING_IDENTITY" && p.baseline && !p.lineage)
    .map((p) => [`${p.modelKey}@${p.sourceLogicalVersion}`, { catalogSha256: p.catalogSha256, baselineCatalogSha256: p.baseline!.catalogSha256 }]),
));

/** Lock de registro por (organização, identidade): escopo EXATO, nome ≤ 64 caracteres, nunca global entre tenants independentes. */
/** Lock do PRIMEIRO registro: escopo (organização, natureza, identificador) — ainda não há id de identidade. */
export function firstRegistrationLockName(organizationId: number, documentKind: string, slug: string): string {
  return candidateRegistrationLockName(organizationId, `first:${documentKind}:${slug}`);
}
export function candidateRegistrationLockName(organizationId: number, identityId: string): string {
  return `licigov_candreg_${createHash("sha256").update(`${organizationId}:${identityId}`).digest("hex").slice(0, 32)}`;
}
const LOCK_TIMEOUT_SECONDS = 60;
const PROVENANCE_ATTEMPTS = 3;

/**
 * Projeção ESPERADA da procedência da candidata: derivada do pacote versionado (mesmas funções do registro — nenhum segundo formato) e da revisão exata.
 * A procedência persistida é CONFRONTADA com ela (ver `evaluateCandidateProvenance`); existir não basta.
 */
export function expectedCandidateProvenance(pkg: ModelPackage, revisionId: string, revisionSemanticHash: string): ExpectedCandidateProvenance {
  return {
    revisionId, revisionSemanticHash,
    input: {
      templateKey: pkg.modelKey, displayName: pkg.displayName, sourceLogicalVersion: pkg.provenance.sourceLogicalVersion, sourceSha256: pkg.provenance.sourceSha256,
      sourceFormat: PACKAGE_SOURCE_FORMAT, scope: readScope(pkg.declaredScope), inventory: summarizePackageInventory(pkg),
    },
  };
}

async function candidateProvenanceOf(ports: Pick<TemplateWorkflowPorts, "governance">, organizationId: number, pkg: ModelPackage, revisionId: string, revisionSemanticHash: string): Promise<CandidateProvenanceReport | null> {
  if (!ports.governance) return null;
  const decisions = await ports.governance.listGovernanceDecisions(organizationId, IMPORT_PROVENANCE_SUBJECT, revisionId);
  return evaluateCandidateProvenance(expectedCandidateProvenance(pkg, revisionId, revisionSemanticHash), decisions, organizationId);
}

/**
 * CD-PROG-01-REGISTRATION-DESTINATION-FIX — sinais AUTORITATIVOS do destino (pinos com restrição): ambiente do PROCESSO (`APP_ENV` resolvido pela
 * configuração central), slug REAL da organização lido no banco, identidade pedida e revisão PUBLICADA de linha de base efetivamente encontrada.
 * Nenhum parâmetro do operador decide; a política M8 de valores demonstrativos NÃO participa (ato diferente).
 */
async function destinationChecks(pin: CandidateRegistrationPin, organizationId: number, identityId: string | null, baselineRevisionId: string | null): Promise<readonly PackageCheck[]> {
  let organizationSlug: string | null = null;
  if (pin.destination) {
    const org = await getOrganizationById(organizationId).catch(() => null);
    organizationSlug = org && org.id === organizationId ? (org.slug ?? null) : null;
  }
  return registrationDestinationChecks(pin, organizationId, { appEnv: registrationAppEnv(), organizationSlug, identityId, baselineRevisionId });
}

function packages(req: CandidatePlanRequest): { candidate: ModelPackage | null; baseline: ModelPackage | null } {
  return { candidate: getModelPackageVersion(req.modelKey, req.packageVersion), baseline: getModelPackage(req.modelKey) };
}

/** SOMENTE LEITURA. O modo vem da ALLOWLIST versionada (nunca do operador). */
export async function planCandidateRegistration(ports: TemplateWorkflowPorts, req: CandidatePlanRequest): Promise<CandidatePlan> {
  const pin = findRegistrationPin(req.modelKey, req.packageVersion);
  if (pin?.mode === "FIRST_REGISTRATION") return planFirstRegistration(ports, req, pin);
  const { candidate, baseline } = packages(req);
  const checks: PackageCheck[] = [];
  let packageChecks: readonly PackageCheck[] = [];
  if (!pin) checks.push(ck("MODEL_SUPPORTED", false, `${req.modelKey}@${req.packageVersion} fora da allowlist versionada de registro (pacote não autorizado)`));
  if (pin && (!req.identityId || !req.expected.baselineSemanticHash)) checks.push(ck("REVISION_TARGET", false, "o modo de revisão exige --identity-id e o hash da linha de base publicada"));
  // Pino com LINHAGEM (ex.: CD-PROG-01): a candidata muda a AST por definição — verificação pelo pino + linhagem exata (hash recalculado,
  // catálogo/mapeamento canônicos, base = linha de base publicada, patch-set pinado). Sem linhagem: caminho histórico (BLL) INALTERADO.
  const lineageBase = pin?.lineage ? getModelPackageVersion(req.modelKey, pin.lineage.baseLogicalVersion) : null;
  if (pin?.lineage) {
    if (!candidate || !lineageBase || !pin.baseline) checks.push(ck("PACKAGES_RESOLVED", false, "pacote candidato, pacote-base da linhagem ou linha de base pinada não encontrado"));
    else {
      packageChecks = verifyAllowlistedPackage(candidate, pin, { semanticHash: req.expected.semanticHash, sourceSha256: req.expected.sourceSha256 }, lineageBase);
      checks.push(...packageChecks);
      const baseCatSha = sha256Hex(canonicalJson(lineageBase.catalog as never));
      checks.push(ck("BASELINE_CATALOG_SHA256", baseCatSha === pin.baseline.catalogSha256, `catálogo canônico da linha de base ${baseCatSha.slice(0, 12)}… (pino ${pin.baseline.catalogSha256.slice(0, 12)}…)`));
      checks.push(ck("BASELINE_IS_LINEAGE_BASE", pin.baseline.semanticHash === pin.lineage.baseSemanticHash, "a linha de base publicada exigida é exatamente a base da linhagem"));
      checks.push(ck("BASELINE_EXPECTED", req.expected.baselineSemanticHash === pin.baseline.semanticHash, "o hash da linha de base conferido pelo operador corresponde ao pino"));
    }
  } else if (!candidate || !baseline) checks.push(ck("PACKAGES_RESOLVED", false, "pacote candidato ou linha de base não encontrado no servidor"));
  else {
    const pins = CANDIDATE_CATALOG_PINS[`${req.modelKey}@${req.packageVersion}`];
    if (!pins) checks.push(ck("CATALOG_PINS", false, "sem pino de conteúdo de catálogo para este pacote (versão não autorizada para registro)"));
    else {
      packageChecks = verifyCandidatePackage(candidate, baseline, {
        modelKey: req.modelKey, sourceLogicalVersion: req.packageVersion, sourceSha256: req.expected.sourceSha256,
        semanticHash: req.expected.semanticHash, baselineSemanticHash: req.expected.baselineSemanticHash ?? "", deferredVariables: PUBLICATION_VARIABLES, ...pins,
      });
      checks.push(...packageChecks);
    }
  }
  // flag institucional da organização EXATA (informativo no plano — leitura; a escrita a exige e relê)
  const flagOn = await ports.flag.isEnabled(req.organizationId);
  checks.push(ck("FLAG_ENABLED", flagOn, flagOn ? "FF_INSTITUTIONAL_TEMPLATES_V1 ligada para esta organização" : "FF_INSTITUTIONAL_TEMPLATES_V1 desligada para esta organização (o registro é recusado; plan/snapshot seguem somente leitura)"));

  const wantKind = pin?.documentKind ?? "edital";
  const kindLabel = wantKind === "edital" ? "Edital" : wantKind;
  const identity = req.identityId ? await ports.repository.getIdentity(req.organizationId, req.identityId) : null;
  const identityOk = !!identity && identity.organizationId === req.organizationId && identity.documentKind === wantKind
    && (!pin?.lineage || (identity as { slug?: string }).slug === pin.slug);
  checks.push(ck("IDENTITY_IN_TENANT", identityOk, identityOk ? `identidade de ${kindLabel} encontrada nesta organização` : `identidade inexistente nesta organização ou não é de ${kindLabel}${pin?.lineage ? ` (${pin.slug})` : ""}`));
  const revisions = identityOk ? [...(await ports.repository.listRevisions(req.organizationId, req.identityId!))] : [];
  const baselineRev = revisions.find((r) => r.status === "PUBLISHED" && r.semanticHash === req.expected.baselineSemanticHash) ?? null;
  checks.push(ck("BASELINE_PUBLISHED", !!baselineRev, baselineRev ? `Revisão 1 PUBLICADA com o hash esperado (${baselineRev.id})` : "a identidade não contém a revisão de linha de base PUBLICADA com o hash esperado"));
  // Destino exato (mesmos sinais no plano e na escrita, que refaz o plano dentro do lock).
  if (pin) checks.push(...(await destinationChecks(pin, req.organizationId, req.identityId ?? null, baselineRev?.id ?? null)));
  if (pin?.lineage && lineageBase) {
    const catOk = !!baselineRev && baselineRev.variableCatalogVersion === lineageBase.catalog.version;
    checks.push(ck("BASELINE_CATALOG_VERSION", catOk, catOk ? `linha de base publicada no catálogo ${lineageBase.catalog.version}` : "a revisão publicada da linha de base não usa o catálogo da base da linhagem"));
  }
  const sameHash = revisions.filter((r) => r.semanticHash === req.expected.semanticHash);
  const existing = sameHash[0] ?? null;
  checks.push(ck("CANDIDATE_UNIQUE", sameHash.length <= 1, sameHash.length <= 1 ? "no máximo uma revisão com o hash da candidata nesta identidade" : `${sameHash.length} revisões com o hash da candidata (${sameHash.map((r) => `#${r.revision}`).join(", ")}): resolução humana necessária, nada será escrito`));
  const candidateCatalog = candidate?.catalog.version;
  const conflicting = candidateCatalog ? revisions.filter((r) => r.variableCatalogVersion === candidateCatalog && r.semanticHash !== req.expected.semanticHash) : [];
  checks.push(ck("NO_CONFLICTING_REVISION", conflicting.length === 0, conflicting.length === 0 ? "nenhuma revisão conflitante com o catálogo da candidata" : `revisão(ões) ${conflicting.map((r) => `#${r.revision}`).join(", ")} usam o catálogo da candidata com outro hash semântico`));
  let provenance: CandidateProvenanceReport | null = null;
  if (existing) {
    provenance = candidate ? await candidateProvenanceOf(ports, req.organizationId, candidate, existing.id, existing.semanticHash) : null;
    const p = provenance;
    checks.push(ck("PROVENANCE_VERIFIABLE", p !== null, p ? "procedência verificável (ledger de governança disponível)" : "a procedência não pôde ser verificada (registro de governança ou pacote indisponível): nada será escrito"));
    if (p) {
      checks.push(ck("PROVENANCE_DIVERGENT", p.state !== "DIVERGENT", p.state === "DIVERGENT" ? `${p.detail}. Nada será escrito nem sobrescrito: regularização HUMANA (nova versão do ledger) é necessária` : "procedência sem divergência"));
      checks.push(ck("PROVENANCE_MALFORMED", p.state !== "MALFORMED", p.state === "MALFORMED" ? `${p.detail}. Nada será escrito: resolução humana necessária` : "procedência legível"));
      const notResumable = p.state === "ABSENT" && existing.status !== "DRAFT";
      checks.push(ck("PROVENANCE_NOT_RESUMABLE", !notResumable, notResumable ? `a revisão está ${existing.status} sem procedência: só DRAFT é retomável; regularização humana necessária` : "procedência ausente só é recuperada em DRAFT"));
    }
  }
  const bindings = identityOk ? (await ports.repository.listBindings(req.organizationId, { documentKind: wantKind as "edital", activeOnly: true })).filter((b) => b.identityId === req.identityId) : [];

  const ok = checks.every((c) => c.ok);
  const action: CandidateAction = !ok ? "NONE" : !existing ? "REGISTER_DRAFT" : existing.status === "DRAFT" && provenance?.state === "ABSENT" ? "RECORD_PROVENANCE" : "NONE";
  return {
    organizationId: req.organizationId, identityId: req.identityId ?? null, mode: pin?.mode ?? null, target: pin ? { documentKind: pin.documentKind, slug: pin.slug } : null, packageChecks, checks, ok, action,
    identity: identity ? { documentKind: identity.documentKind, slug: (identity as { slug?: string }).slug ?? null } : null,
    revisions: revisions.map((r) => ({ id: r.id, revision: r.revision, status: r.status, semanticHash: r.semanticHash, catalogVersion: r.variableCatalogVersion })),
    baselineRevisionId: baselineRev?.id ?? null, candidateRevisionId: existing?.id ?? null, candidateStatus: existing?.status ?? null,
    candidateProvenanceRecorded: provenance ? provenance.state === "CORRECT" : null, candidateProvenance: provenance,
    activeBindings: bindings.map((b) => ({ id: b.id, pinnedRevisionId: b.pinnedRevisionId ?? null, scope: b.scope, effectiveFrom: b.effectiveFrom })),
  };
}

/**
 * PRIMEIRO REGISTRO (somente leitura): o tenant não tem identidade institucional do modelo. Confere integridade contra o PINO versionado e a
 * unicidade da identidade (natureza + identificador). Retomada legítima: identidade criada por execução anterior desta ferramenta, contendo
 * SÓ o DRAFT com o hash do pino (procedência ausente ⇒ completa; correta ⇒ nada a fazer). Qualquer outra situação ⇒ recusa, nada escrito.
 */
async function planFirstRegistration(ports: TemplateWorkflowPorts, req: CandidatePlanRequest, pin: CandidateRegistrationPin): Promise<CandidatePlan> {
  const checks: PackageCheck[] = [];
  const pkg = getModelPackageVersion(req.modelKey, req.packageVersion);
  const base = pin.lineage ? getModelPackageVersion(req.modelKey, pin.lineage.baseLogicalVersion) : null;
  let packageChecks: readonly PackageCheck[] = [];
  if (!pkg) checks.push(ck("PACKAGES_RESOLVED", false, "pacote candidato não encontrado no servidor"));
  else {
    packageChecks = verifyAllowlistedPackage(pkg, pin, { semanticHash: req.expected.semanticHash, sourceSha256: req.expected.sourceSha256 }, base);
    checks.push(...packageChecks);
  }
  checks.push(...(await destinationChecks(pin, req.organizationId, null, null)));
  if (req.identityId) checks.push(ck("FIRST_REGISTRATION_TARGET", false, "o primeiro registro não aceita --identity-id: a identidade é resolvida pela natureza documental e pelo identificador do pacote"));
  const flagOn = await ports.flag.isEnabled(req.organizationId);
  checks.push(ck("FLAG_ENABLED", flagOn, flagOn ? "FF_INSTITUTIONAL_TEMPLATES_V1 ligada para esta organização" : "FF_INSTITUTIONAL_TEMPLATES_V1 desligada para esta organização (o registro é recusado; plan/snapshot seguem somente leitura)"));
  const kind = pin.documentKind as Parameters<TemplateWorkflowPorts["repository"]["findIdentityBySlug"]>[1];
  const identity = await ports.repository.findIdentityBySlug(req.organizationId, kind, pin.slug);
  const tenantOk = !identity || identity.organizationId === req.organizationId;
  checks.push(ck("IDENTITY_IN_TENANT", tenantOk, tenantOk ? "consulta de identidade restrita a esta organização" : "identidade de outra organização (recusa)"));
  const revisions = identity && tenantOk ? [...(await ports.repository.listRevisions(req.organizationId, identity.id))] : [];
  const onlyOurDraft = revisions.length === 1 && revisions[0].status === "DRAFT" && revisions[0].semanticHash === pin.semanticHash;
  const unique = !identity || onlyOurDraft;
  checks.push(ck("IDENTITY_UNIQUE_FIRST", unique, !identity ? `nenhuma identidade ${pin.documentKind}/${pin.slug} nesta organização: será criada (1ª revisão DRAFT)`
    : onlyOurDraft ? "identidade criada por execução anterior desta ferramenta, só com o DRAFT do pino (retomada)"
    : `já existe a identidade ${pin.documentKind}/${pin.slug} com ${revisions.length} revisão(ões) próprias: o primeiro registro não se aplica; decisão humana necessária (nada será escrito)`));
  let provenance: CandidateProvenanceReport | null = null;
  const existing = onlyOurDraft ? revisions[0] : null;
  if (existing && pkg) {
    provenance = await candidateProvenanceOf(ports, req.organizationId, pkg, existing.id, existing.semanticHash);
    const p = provenance;
    checks.push(ck("PROVENANCE_VERIFIABLE", p !== null, p ? "procedência verificável (ledger de governança disponível)" : "a procedência não pôde ser verificada: nada será escrito"));
    if (p) {
      checks.push(ck("PROVENANCE_DIVERGENT", p.state !== "DIVERGENT", p.state === "DIVERGENT" ? `${p.detail}. Nada será escrito nem sobrescrito: regularização HUMANA necessária` : "procedência sem divergência"));
      checks.push(ck("PROVENANCE_MALFORMED", p.state !== "MALFORMED", p.state === "MALFORMED" ? `${p.detail}. Nada será escrito: resolução humana necessária` : "procedência legível"));
    }
  }
  const bindings = identity && tenantOk ? (await ports.repository.listBindings(req.organizationId, { documentKind: kind, activeOnly: true })).filter((b) => b.identityId === identity.id) : [];
  checks.push(ck("NO_BINDING", bindings.length === 0, bindings.length === 0 ? "nenhum vínculo (o registro nunca vincula)" : "a identidade já tem vínculo ativo: não é primeiro registro"));
  const ok = checks.every((c) => c.ok);
  const action: CandidateAction = !ok ? "NONE" : !identity ? "REGISTER_FIRST" : provenance?.state === "ABSENT" ? "RECORD_PROVENANCE" : "NONE";
  return {
    organizationId: req.organizationId, identityId: identity?.id ?? null, mode: pin.mode, target: { documentKind: pin.documentKind, slug: pin.slug }, packageChecks, checks, ok, action,
    identity: identity ? { documentKind: identity.documentKind, slug: (identity as { slug?: string }).slug ?? null } : null,
    revisions: revisions.map((r) => ({ id: r.id, revision: r.revision, status: r.status, semanticHash: r.semanticHash, catalogVersion: r.variableCatalogVersion })),
    baselineRevisionId: null, candidateRevisionId: existing?.id ?? null, candidateStatus: existing?.status ?? null,
    candidateProvenanceRecorded: provenance ? provenance.state === "CORRECT" : null, candidateProvenance: provenance,
    activeBindings: bindings.map((b) => ({ id: b.id, pinnedRevisionId: b.pinnedRevisionId ?? null, scope: b.scope, effectiveFrom: b.effectiveFrom })),
  };
}

export interface CandidateRegistrationResult {
  readonly plan: CandidatePlan;
  readonly performed: CandidateAction;
  readonly revisionId: string | null;
  readonly provenance: "RECORDED" | "ALREADY_RECORDED" | "FAILED" | "NOT_APPLICABLE";
}

/**
 * Escreve SOMENTE o que o plano diz (DRAFT + procedência). Idempotente e CONVERGENTE sob concorrência:
 *  - serializado por lock nomeado no escopo (organização, identidade) — outros escopos seguem em paralelo;
 *  - a flag é exigida e relida DENTRO do lock, antes da primeira escrita; o plano é refeito DENTRO do lock (a leitura prévia nunca é a proteção);
 *  - DRAFT já existente com o hash da candidata é reaproveitado; procedência ausente é completada (retry limitado, mesma chave de idempotência);
 *  - mais de uma revisão com o hash, ou revisão conflitante ⇒ recusa explícita sem escrever.
 * Revisões são imutáveis/append-only (não há como "apagar" um DRAFT): a recuperação de falha parcial é por convergência, nunca por rollback.
 */
export async function registerCandidateDraft(ports: TemplateWorkflowPorts, req: CandidateRegistrationRequest): Promise<CandidateRegistrationResult> {
  // correlationId validado contra a capacidade do schema ANTES de lock/escrita (sem truncar: a procedência grava o valor integral).
  let correlationId: string;
  try { correlationId = candidateCorrelationId(req.runId); } catch (err) { throw new TemplateWorkflowError("VALIDATION_FAILED", err instanceof Error ? err.message : String(err)); }
  const ctx: WorkflowContext = { organizationId: req.organizationId, actor: { kind: "human", userId: req.actorUserId }, correlationId };
  const pin = findRegistrationPin(req.modelKey, req.packageVersion);
  if (pin?.mode === "FIRST_REGISTRATION") return registerFirstDraft(ports, req, pin, ctx);
  if (!req.identityId) throw new TemplateWorkflowError("VALIDATION_FAILED", "registro do candidato recusado: identidade de destino ausente (nada foi criado)");
  const identityId = req.identityId;
  return withDedicatedAdvisoryLock(candidateRegistrationLockName(req.organizationId, identityId), LOCK_TIMEOUT_SECONDS, async (held) => {
    if (!(await ports.flag.isEnabled(req.organizationId))) {
      log.warn("model_candidate_registration_refused_flag_off", { organizationId: req.organizationId, identityId: req.identityId, actorUserId: req.actorUserId, correlationId: ctx.correlationId });
      throw new TemplateWorkflowError("MODULE_DISABLED", "o módulo de Modelos Institucionais está desligado para esta organização (FF_INSTITUTIONAL_TEMPLATES_V1); nada foi criado");
    }
    let plan = await planCandidateRegistration(ports, req);
    if (!plan.ok) {
      throw new TemplateWorkflowError("VALIDATION_FAILED", `registro do candidato recusado: ${plan.checks.filter((c) => !c.ok).map((c) => c.id).join(", ")} (nada foi criado)`,
        plan.checks.filter((c) => !c.ok).map((c) => ({ code: c.id, path: c.id, message: c.detail })));
    }
    if (plan.action === "NONE") return { plan, performed: "NONE" as CandidateAction, revisionId: plan.candidateRevisionId, provenance: plan.candidateProvenanceRecorded ? ("ALREADY_RECORDED" as const) : ("NOT_APPLICABLE" as const) };

    const pkg = packages(req).candidate!;
    const key = `cand-prov-${req.organizationId}-${identityId}-${req.expected.semanticHash.slice(0, 16)}`;
    const registration = new ModelRegistrationService(ports, { allowCandidatePackages: true });
    const input = {
      target: { kind: "EXISTING_IDENTITY" as const, identityId }, templateKey: pkg.modelKey, displayName: pkg.displayName, declaredScope: pkg.declaredScope,
      source: { kind: "MODEL_PACKAGE" as const, modelKey: pkg.modelKey, packageVersion: req.packageVersion }, sourceLogicalVersion: pkg.provenance.sourceLogicalVersion,
      sourceSha256: pkg.provenance.sourceSha256, confirm: true as const, idempotencyKey: key, decision: req.decision,
    };
    const performed = plan.action;
    // A integridade NÃO depende do lock (a sessão dele pode morrer): o DRAFT é criado por escrita transacional exclusiva por hash (`uniqueDraft`) e a procedência
    // tem chave de idempotência + CAS. `assertHeld` só interrompe cedo (fail-closed) quando a sessão do lock foi perdida, antes de cada fase de escrita.
    await held.assertHeld();
    let result = await registration.register(ctx, input, performed === "RECORD_PROVENANCE" ? { resumeDraftRevisionId: plan.candidateRevisionId! } : { uniqueDraft: true });
    // procedência que falhou depois do DRAFT persistido: retoma o MESMO DRAFT (retry limitado; chave de idempotência determinística)
    for (let attempt = 2; result.provenance.status !== "RECORDED" && attempt <= PROVENANCE_ATTEMPTS; attempt++) {
      log.warn("model_candidate_provenance_retry", { organizationId: req.organizationId, identityId: req.identityId, revisionId: result.revision.id, attempt, correlationId: ctx.correlationId });
      await held.assertHeld();
      result = await registration.register(ctx, input, { resumeDraftRevisionId: result.revision.id });
    }
    // pós-condição: exatamente UMA revisão com o hash da candidata (o defeito antigo criava #2 e #3)
    plan = await planCandidateRegistration(ports, req);
    const copies = plan.revisions.filter((r) => r.semanticHash === req.expected.semanticHash);
    if (copies.length !== 1) throw new TemplateWorkflowError("CONFLICT", `integridade: ${copies.length} revisões com o hash da candidata após o registro (esperado 1); resolução humana necessária`);
    log.info("model_candidate_draft_registered", {
      organizationId: req.organizationId, identityId: req.identityId, revisionId: result.revision.id, semanticHash: req.expected.semanticHash, packageVersion: req.packageVersion,
      action: performed, provenance: result.provenance.status, actorUserId: req.actorUserId, executor: req.executorContext ?? null, correlationId: ctx.correlationId,
    });
    return { plan, performed, revisionId: result.revision.id, provenance: result.provenance.status === "RECORDED" ? ("RECORDED" as const) : ("FAILED" as const) };
  }, {
    onLockLost: (i) => log.error("model_candidate_lock_lost", { organizationId: req.organizationId, identityId: req.identityId, lockName: i.lockName, reason: i.reason, actorUserId: req.actorUserId, correlationId: ctx.correlationId }),
    onReleaseFailed: (err) => log.warn("model_candidate_lock_release_failed", { organizationId: req.organizationId, identityId: req.identityId, message: err instanceof Error ? err.message : String(err), correlationId: ctx.correlationId }),
  });
}

/**
 * PRIMEIRO REGISTRO (escrita): identidade nova + 1ª revisão DRAFT + procedência — nada mais (não aprova, não publica, não vincula, não emite).
 * Serializado por lock (organização, natureza, identificador); flag exigida e plano refeito DENTRO do lock; DRAFT exclusivo por hash;
 * procedência com chave determinística e retomada limitada do MESMO DRAFT; pós-condição: identidade com exatamente UMA revisão (DRAFT do pino).
 */
async function registerFirstDraft(ports: TemplateWorkflowPorts, req: CandidateRegistrationRequest, pin: CandidateRegistrationPin, ctx: WorkflowContext): Promise<CandidateRegistrationResult> {
  return withDedicatedAdvisoryLock(firstRegistrationLockName(req.organizationId, pin.documentKind, pin.slug), LOCK_TIMEOUT_SECONDS, async (held) => {
    if (!(await ports.flag.isEnabled(req.organizationId))) {
      log.warn("model_candidate_registration_refused_flag_off", { organizationId: req.organizationId, slug: pin.slug, actorUserId: req.actorUserId, correlationId: ctx.correlationId });
      throw new TemplateWorkflowError("MODULE_DISABLED", "o módulo de Modelos Institucionais está desligado para esta organização (FF_INSTITUTIONAL_TEMPLATES_V1); nada foi criado");
    }
    let plan = await planCandidateRegistration(ports, req);
    if (!plan.ok) {
      throw new TemplateWorkflowError("VALIDATION_FAILED", `registro do candidato recusado: ${plan.checks.filter((c) => !c.ok).map((c) => c.id).join(", ")} (nada foi criado)`,
        plan.checks.filter((c) => !c.ok).map((c) => ({ code: c.id, path: c.id, message: c.detail })));
    }
    if (plan.action === "NONE") return { plan, performed: "NONE" as CandidateAction, revisionId: plan.candidateRevisionId, provenance: plan.candidateProvenanceRecorded ? ("ALREADY_RECORDED" as const) : ("NOT_APPLICABLE" as const) };
    const pkg = getModelPackageVersion(req.modelKey, req.packageVersion)!;
    // Determinística por (organização, identificador, hash do pino) e ≤ 64 caracteres (limite das chaves de idempotência).
    const key = `cand-prov-first-${createHash("sha256").update(`${req.organizationId}:${pin.documentKind}:${pin.slug}:${pin.semanticHash}`).digest("hex").slice(0, 40)}`;
    const registration = new ModelRegistrationService(ports, { allowCandidatePackages: true });
    const common = {
      templateKey: pkg.modelKey, displayName: pkg.displayName, declaredScope: pkg.declaredScope,
      source: { kind: "MODEL_PACKAGE" as const, modelKey: pkg.modelKey, packageVersion: req.packageVersion }, sourceLogicalVersion: pkg.provenance.sourceLogicalVersion,
      sourceSha256: pkg.provenance.sourceSha256, confirm: true as const, idempotencyKey: key, decision: req.decision,
    };
    const kind = pin.documentKind as Parameters<TemplateWorkflowPorts["repository"]["findIdentityBySlug"]>[1];
    const performed = plan.action;
    await held.assertHeld();
    let result = performed === "REGISTER_FIRST"
      ? await registration.register(ctx, { ...common, target: { kind: "NEW_IDENTITY" as const, documentKind: kind, slug: pin.slug } }, { uniqueDraft: true })
      : await registration.register(ctx, { ...common, target: { kind: "EXISTING_IDENTITY" as const, identityId: plan.identityId! } }, { resumeDraftRevisionId: plan.candidateRevisionId! });
    for (let attempt = 2; result.provenance.status !== "RECORDED" && attempt <= PROVENANCE_ATTEMPTS; attempt++) {
      log.warn("model_candidate_provenance_retry", { organizationId: req.organizationId, identityId: result.identity.id, revisionId: result.revision.id, attempt, correlationId: ctx.correlationId });
      await held.assertHeld();
      result = await registration.register(ctx, { ...common, target: { kind: "EXISTING_IDENTITY" as const, identityId: result.identity.id } }, { resumeDraftRevisionId: result.revision.id });
    }
    plan = await planCandidateRegistration(ports, req);
    if (plan.revisions.length !== 1 || plan.revisions[0].semanticHash !== pin.semanticHash || plan.revisions[0].status !== "DRAFT") {
      throw new TemplateWorkflowError("CONFLICT", `integridade: a identidade ${pin.slug} deveria conter exatamente o DRAFT do pino (encontradas ${plan.revisions.length}); resolução humana necessária`);
    }
    log.info("model_candidate_first_registered", {
      organizationId: req.organizationId, identityId: result.identity.id, revisionId: result.revision.id, semanticHash: pin.semanticHash, packageVersion: req.packageVersion,
      documentKind: pin.documentKind, slug: pin.slug, action: performed, provenance: result.provenance.status, actorUserId: req.actorUserId, executor: req.executorContext ?? null, correlationId: ctx.correlationId,
    });
    return { plan, performed, revisionId: result.revision.id, provenance: result.provenance.status === "RECORDED" ? ("RECORDED" as const) : ("FAILED" as const) };
  }, {
    onLockLost: (i) => log.error("model_candidate_lock_lost", { organizationId: req.organizationId, slug: pin.slug, lockName: i.lockName, reason: i.reason, actorUserId: req.actorUserId, correlationId: ctx.correlationId }),
    onReleaseFailed: (err) => log.warn("model_candidate_lock_release_failed", { organizationId: req.organizationId, slug: pin.slug, message: err instanceof Error ? err.message : String(err), correlationId: ctx.correlationId }),
  });
}

// ─── Snapshot SOMENTE LEITURA de uma organização (preparação da execução; nada é gravado) ─────────────────────────────

export interface OrganizationTemplateSnapshot {
  readonly organizationId: number;
  readonly flag: { readonly name: string; readonly enabled: boolean };
  readonly identities: readonly {
    readonly id: string; readonly slug: string; readonly documentKind: string; readonly displayName: string | null;
    readonly revisions: readonly { readonly id: string; readonly revision: number; readonly status: string; readonly semanticHash: string; readonly catalogVersion: string }[];
    readonly activeBindings: readonly { readonly id: string; readonly pinnedRevisionId: string | null; readonly scope: Readonly<Record<"modality" | "form" | "platform" | "regime" | "criterion", string | null>>; readonly effectiveFrom: string }[];
    readonly hasBaselinePublished: boolean;
    readonly candidateRegistered: boolean;
    /** Estado da validação integral da procedência da candidata (somente se o chamador informar o pacote); `null` ⇒ sem candidata ou não verificável. */
    readonly candidateProvenance: CandidateProvenanceState | null;
  }[];
}

/** Lê identidades de Edital, revisões, vínculos ativos e a flag da organização. Não expõe conteúdo de modelo nem dados de processo. */
export async function snapshotOrganizationTemplates(
  ports: TemplateWorkflowPorts, organizationId: number, expected: { readonly baselineSemanticHash: string; readonly semanticHash: string }, flagEnabled: boolean,
  candidate?: { readonly modelKey: string; readonly packageVersion: string },
): Promise<OrganizationTemplateSnapshot> {
  const pkg = candidate ? getModelPackageVersion(candidate.modelKey, candidate.packageVersion) : null;
  const identities = await ports.repository.listIdentities(organizationId, { documentKind: "edital" });
  const bindings = await ports.repository.listBindings(organizationId, { documentKind: "edital", activeOnly: true });
  const out: OrganizationTemplateSnapshot["identities"][number][] = [];
  for (const id of [...identities].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const revisions = [...(await ports.repository.listRevisions(organizationId, id.id))];
    const candidateRev = revisions.find((r) => r.semanticHash === expected.semanticHash);
    const candidateProvenance = candidateRev && pkg ? ((await candidateProvenanceOf(ports, organizationId, pkg, candidateRev.id, candidateRev.semanticHash))?.state ?? null) : null;
    out.push({
      id: id.id, slug: id.slug, documentKind: id.documentKind, displayName: id.displayName ?? null,
      revisions: revisions.map((r) => ({ id: r.id, revision: r.revision, status: r.status, semanticHash: r.semanticHash, catalogVersion: r.variableCatalogVersion })),
      activeBindings: bindings.filter((b) => b.identityId === id.id).map((b) => ({
        id: b.id, pinnedRevisionId: b.pinnedRevisionId ?? null, effectiveFrom: b.effectiveFrom,
        scope: { modality: b.scope.modality ?? null, form: b.scope.form ?? null, platform: b.scope.platform ?? null, regime: b.scope.regime ?? null, criterion: b.scope.criterion ?? null },
      })),
      hasBaselinePublished: revisions.some((r) => r.status === "PUBLISHED" && r.semanticHash === expected.baselineSemanticHash),
      candidateRegistered: !!candidateRev, candidateProvenance,
    });
  }
  return { organizationId, flag: { name: "FF_INSTITUTIONAL_TEMPLATES_V1", enabled: flagEnabled }, identities: out };
}
