/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * "Mundo" SINTÉTICO para os smokes MySQL do piloto do Edital (nada real: órgão, processo, itens, TR e narrativas fictícios).
 * Monta, SÓ pelas autoridades reais do sistema: organização + identidade, processo, Itens da contratação CANÔNICOS com preço,
 * decisão de divulgação do orçamento, campos governados por fonte (a partir do catálogo do modelo), TR oficial emitido e
 * execuções de IA auditáveis. Nunca escreve em produção; cada órgão usa um id sintético exclusivo.
 */
import type mysql from "mysql2/promise";
import { createHash } from "node:crypto";
import { createProcurementWorkspace } from "../../domain/procurementProcess";
import { insertProcess } from "../../db/procurement";
import { listIntelligentItems, transitionItemStatusCAS } from "../../db/procurement";
import { importManualPriceResearch } from "../../services/itemMaterializationService";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { invalidateFlagCache } from "../../services/featureFlagService";
import { GovernedSourceService } from "../../services/institutionalTemplates/governedSourceService";
import { createVariableCatalogPort } from "../../services/institutionalTemplates/catalogRegistry";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { FF_INSTITUTIONAL_TEMPLATES_V1 } from "../../services/institutionalTemplates/portsRegistry";
import { AUTHORITY_OWNED_PATHS, ORG_SCOPE_SOURCES, PROCESS_SCOPE_SOURCES, instrumentKindOfPath, type InstrumentKind } from "../../domain/institutionalTemplates/governedSources";
import { isCanonicalProjection } from "../../domain/institutionalTemplates/canonicalProjectionPolicy";
import { ALWAYS_DERIVED } from "../../domain/institutionalTemplates/certameAuthority";
import { recordContextAssertions } from "../../services/canonicalContextService";
import type { VariableDef2, VariableSource2 } from "../../domain/institutionalTemplates/variableCatalog2";
import type { WorkflowContext } from "../../services/institutionalTemplates/ports";
import { confirmCanonicalItemsFromResearch } from "./canonicalItems";
import { BASE_SCENARIO, sampleValue, type Scenario } from "./institutionalTemplatesBllHarness";

export const BLL = MODEL_PACKAGES[0];
export const BLL_CATALOG = BLL.catalog;
export const U_AUTHOR = 101;   // gera o rascunho
export const U_EDITOR = 202;   // edita (último ator substantivo)
export const U_MANAGER = 303;  // aprova / publica / aceita / emite (SoD ≠ autor ≠ editor)

export const decision = (over: Record<string, unknown> = {}) => ({
  decidedByName: "Maria Souza", decidedByRole: "Procuradora-Geral", decidedAt: "2026-10-06",
  basisReference: "Portaria 12/2026", reason: "Conferido pela assessoria jurídica.", ...over,
});
export const ctxOf = (org: number, userId = U_MANAGER, kind: "human" | "ai" = "human"): WorkflowContext =>
  ({ organizationId: org, actor: { kind, userId } as any, correlationId: `corr-${org}-${userId}` });

/** CNPJ sintético VÁLIDO (dígitos verificadores corretos) derivado de uma semente numérica. */
export function syntheticCnpj(seed: number): string {
  const base = String(seed).padStart(8, "0").slice(-8) + "0001";
  const dv = (digits: string, weights: number[]) => { const r = digits.split("").reduce((a, d, i) => a + Number(d) * weights[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const d1 = dv(base, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = dv(base + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${base}${d1}${d2}`;
}

/** Perfil da plataforma BLL SINTÉTICO (PR #288): configurado UMA vez por órgão; nunca digitado no Edital. */
export const SYNTHETIC_PLATFORMS = { bll: { enderecoEletronico: "https://bllcompras.com", regulamentoVersao: "Regulamento da plataforma BLL — versão sintética 2026-01" } } as const;

/** Data-base do orçamento SINTÉTICA registrada na origem (Pesquisa de Preços). */
export const E2E_BUDGET_BASE_DATE = "2026-09-30";

export interface World { org: number; processId: string; items: string[] }

/** Cenário-base do mestre ajustado para satisfazer as REGRAS governadas (datas coerentes, acréscimo de consórcio na faixa). */
export const E2E_SCENARIO: Scenario = {
  ...BASE_SCENARIO,
  "controle.dataDivulgacaoPrevista": "2026-10-20",
  "participacao.percentualAcrescimoConsorcio": 15,
};

/** Campos governados de UMA fonte, a partir do catálogo: valor do cenário quando houver; senão amostra sintética por tipo. */
export function governedFieldsFor(source: VariableSource2, scenario: Scenario = E2E_SCENARIO, catalog: { vars: readonly VariableDef2[] } = BLL_CATALOG): Record<string, unknown> {
  const owned = new Set(AUTHORITY_OWNED_PATHS[source] ?? []);
  const out: Record<string, unknown> = {};
  for (const def of catalog.vars) {
    if (def.source !== source || owned.has(def.path) || def.type === "document_ref") continue;
    if (isCanonicalProjection(def.name)) continue;       // autoridade canônica (projeção): nunca é decisão humana
    if (ALWAYS_DERIVED(def.name)) continue;              // PR #288: plataforma/itens/orçamento/ciclo de vida: derivados da origem, nunca gravados no Edital
    if (def.name.startsWith("pos.")) continue;          // pós-homologação: NUNCA preenchido no pré-certame ("a preencher")
    // CONTRACTUAL-READINESS-01 — fatos de termo (aditivo/apostilamento) são do PRÓPRIO instrumento (`instrumentFieldsFor`), nunca do processo.
    if (source === "PROCESS" && instrumentKindOfPath(def.path)) continue;
    const value = Object.prototype.hasOwnProperty.call(scenario, def.name) ? scenario[def.name] : sampleValue(def);
    if (value !== undefined) out[def.path] = value;
  }
  return out;
}

/** CONTRACTUAL-READINESS-01 — fatos SINTÉTICOS de UM instrumento (seção PROCESS do catálogo do termo, caminhos do tipo informado). */
export function instrumentFieldsFor(kind: InstrumentKind, scenario: Scenario = {}, catalog: { vars: readonly VariableDef2[] }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const def of catalog.vars) {
    if (def.source !== "PROCESS" || instrumentKindOfPath(def.path) !== kind || def.type === "document_ref") continue;
    const value = Object.prototype.hasOwnProperty.call(scenario, def.name) ? scenario[def.name] : sampleValue(def);
    if (value !== undefined) out[def.path] = value;
  }
  return out;
}

export async function setFlag(conn: mysql.Connection, org: number, on: boolean): Promise<void> {
  await conn.execute("INSERT INTO tenant_feature_flags (organizationId, flagName, enabled, percentage) VALUES (?, ?, ?, 100) ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), percentage = 100", [org, FF_INSTITUTIONAL_TEMPLATES_V1, on ? 1 : 0]);
  invalidateFlagCache(FF_INSTITUTIONAL_TEMPLATES_V1, org);
}

/** Órgão + identidade institucional + processo (nº AAAA/NNNN) + Itens da contratação canônicos COM preço. */
/**
 * MODEL-ENABLEMENT-FAST-01 (OWN-03) — `adjudication`: forma de adjudicação CONFIRMADA no ponto único do processo pelo próprio serviço
 * (fixture SINTÉTICA de mundo pronto; ator sintético U_MANAGER; MECHANISM_ONLY). Padrão "item" (itens sem lote). `null` ⇒ decisão pendente.
 */
export type SeedAdjudication = "item" | "lote" | "global" | null;
export async function seedWorld(conn: mysql.Connection, org: number, label: string, opts: { flagOn?: boolean; items?: Array<{ description: string; unit: string; planned: number; price: string }>; adjudication?: SeedAdjudication } = {}): Promise<World> {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Moreira Sales', 'PR', 'municipal') ON DUPLICATE KEY UPDATE nome = VALUES(nome), municipio = 'Moreira Sales', uf = 'PR'",
    [org, `Prefeitura Sintética ${label}`, `e2e-${org}`]);
  await saveInstitutionalIdentity(org, {
    organizationName: `Prefeitura Sintética ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000",
    website: "https://sintetico.exemplo.gov.br",
  });
  await setFlag(conn, org, opts.flagOn ?? true);
  // SECURITY-02 — o emissor (U_MANAGER) é membro REAL e ativo do órgão: a emissão relê organization_members (nunca o papel do contexto).
  await conn.execute(
    "INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1",
    [org, U_MANAGER]);
  return seedProcessWithItems(org, label, `2026/${String(org % 10000).padStart(4, "0")}`, opts.items, opts.adjudication);
}

/** Processo adicional do MESMO órgão (nº AAAA/NNNN próprio) com Itens da contratação canônicos e preço. */
export async function seedExtraProcess(org: number, label: string, seq: number, opts: { items?: Array<{ description: string; unit: string; planned: number; price: string }>; adjudication?: SeedAdjudication; object?: string } = {}): Promise<World> {
  return seedProcessWithItems(org, label, `2026/${String((org + seq * 7919) % 10000).padStart(4, "0")}`, opts.items, opts.adjudication, opts.object);
}

/** Confirma a forma de adjudicação pelo serviço do ponto único (mesmo caminho da tela). Fixture sintética. */
export async function confirmSyntheticAdjudication(org: number, processId: string, form: "item" | "lote" | "global", actorUserId = U_MANAGER): Promise<void> {
  const { getAdjudicationFormState, recordAdjudicationForm } = await import("../../services/adjudicationFormService");
  const st = await getAdjudicationFormState(org, processId);
  await recordAdjudicationForm({ organizationId: org, processId, actorUserId, correlationId: `e2e-adj-${org}-${form}`, form, expectedValueHash: st.selection.valueHash });
}

async function seedProcessWithItems(org: number, label: string, processNumber: string, items?: Array<{ description: string; unit: string; planned: number; price: string }>, adjudication: SeedAdjudication = "item", object = "Aquisição sintética de material de expediente"): Promise<World> {
  const ws = createProcurementWorkspace({ organizationId: org, processNumber, object, modality: "pregao", startOption: "iniciar_pesquisa", responsibleUser: U_AUTHOR, correlationId: `e2e-${label}` });
  await insertProcess(ws);
  // Unidade requisitante: fato canônico informado na ABERTURA do processo (fonte = Processo), como a rota de criação faz.
  await recordContextAssertions({
    organizationId: org, processId: ws.id, correlationId: `e2e-unit-${label}`,
    facts: [{ path: "demand.requestingUnit", value: "Secretaria Municipal de Administração", sourceType: "process", sourceId: ws.id, sourceVersion: "create", status: "confirmed", actorUserId: U_AUTHOR, basisValueHash: null }],
  });
  const seeded = await seedCanonicalItems(org, ws.id, label, `${org}-${processNumber}`, items);
  if (adjudication) await confirmSyntheticAdjudication(org, ws.id, adjudication);
  return { org, processId: ws.id, items: seeded };
}

/**
 * Pesquisa manual sintética → itens aprovados → Itens canônicos confirmados, pelos serviços reais, para QUALQUER sujeito de
 * contratação (Licitação ou workspace da Contratação Direta).
 */
export async function seedCanonicalItems(org: number, subjectId: string, label: string, idemTag: string, items?: Array<{ description: string; unit: string; planned: number; price: string }>): Promise<string[]> {
  const rows = items ?? [
    { description: "Papel sulfite A4 75g", unit: "resma", planned: 120, price: "25,50" },
    { description: "Caneta esferográfica azul", unit: "un", planned: 400, price: "1,75" },
  ];
  const text = rows.flatMap((r) => [`${r.description};${r.planned};${r.unit};R$ ${r.price};Fornecedor A`, `${r.description};${r.planned};${r.unit};R$ ${r.price};Fornecedor B`]).join("\n");
  await importManualPriceResearch({ organizationId: org, processId: subjectId, source: "colar", text, actorUserId: U_AUTHOR, correlationId: `e2e-res-${label}` });
  for (const it of await listIntelligentItems(subjectId, org)) {
    await transitionItemStatusCAS({ id: it.id, orgId: org, fromStatuses: ["pendente", "em_analise"], toStatus: "aprovado", approvedBy: U_MANAGER, updatedAt: new Date().toISOString() });
  }
  await confirmCanonicalItemsFromResearch({
    organizationId: org, processId: subjectId, actorUserId: U_AUTHOR, idempotencyKey: `e2e-items-${idemTag}`,
    planned: Object.fromEntries(rows.map((r) => [r.description, r.planned])),
  });
  return rows.map((r) => r.description);
}


/** Registra TODOS os campos governados e a divulgação do orçamento (decisões humanas no ledger existente). */
export async function seedGoverned(w: World, scenario: Scenario = E2E_SCENARIO, disclosure: "publico" | "sigiloso" = "publico", tag = "g"): Promise<void> {
  const gov = new GovernedSourceService(createVariableCatalogPort());
  const ctx = ctxOf(w.org);
  const act = (k: string) => ({ confirm: true, idempotencyKey: `e2e-${tag}-${k}-${w.org}`, decision: decision() });
  const common = { catalogVersion: BLL_CATALOG.version, expectedRevision: 0 } as const;
  await gov.recordBudgetDisclosure(ctx, { ...act("disclosure"), processId: w.processId, disclosure, expectedRevision: 0 });
  // Data-base do orçamento: decisão registrada UMA vez na origem (BUDGET), não no Edital — revisão 0 → 1 do registro do processo.
  await gov.recordBudgetBaseDate(ctx, { ...act("basedate"), catalogVersion: BLL_CATALOG.version, processId: w.processId, baseDate: E2E_BUDGET_BASE_DATE, expectedRevision: 0 });
  // por processo: cada seção grava uma nova revisão do MESMO registro (CAS 1, 2, 3…)
  let rev = 1;
  for (const source of PROCESS_SCOPE_SOURCES) {
    const fields = governedFieldsFor(source, scenario);
    if (Object.keys(fields).length === 0) continue;
    await gov.recordProcessFields(ctx, { ...act(source), ...common, expectedRevision: rev++, processId: w.processId, source, fields,
    });
  }
  // PR #288: o regime de participação é configuração dos ITENS (origem); o Perfil da plataforma é do ÓRGÃO.
  await gov.recordItemsParticipation(ctx, { ...act("participation"), catalogVersion: BLL_CATALOG.version, processId: w.processId, expectedRevision: rev, participation: { default: "Ampla participação, com os benefícios da LC nº 123/2006" }, rationale: "Fundamento sintético do art. 49 (fixture de teste)." });
  await gov.recordOrganizationProfile(ctx, { ...act("platform"), catalogVersion: BLL_CATALOG.version, expectedRevision: 0, platforms: SYNTHETIC_PLATFORMS });
  // por órgão: POLICY e IDENTITY (extensão)
  let orev = 1;
  for (const source of ORG_SCOPE_SOURCES) {
    const fields = governedFieldsFor(source, scenario);
    if (Object.keys(fields).length === 0) continue;
    await gov.recordOrganizationFields(ctx, { ...act(`o-${source}`), ...common, expectedRevision: orev++, source, fields });
  }
}

/**
 * DOC-MODELS — campos governados de um pacote CANDIDATO (catálogo próprio): divulgação e data-base do orçamento (origem BUDGET),
 * campos humanos por fonte de processo e por fonte de órgão. Mesmas autoridades e o mesmo ledger do Edital; MECHANISM_ONLY.
 * Devolve a próxima revisão do registro do ÓRGÃO (vários candidatos no mesmo órgão encadeiam o CAS).
 */
export async function seedCandidateGoverned(
  w: World, catalog: { version: string; vars: readonly VariableDef2[] },
  opts: { scenario?: Scenario; tag?: string; orgRevision?: number; processRevision?: number } = {},
): Promise<{ orgRevision: number; processRevision: number }> {
  const gov = new GovernedSourceService(createVariableCatalogPort());
  const ctx = ctxOf(w.org);
  const tag = opts.tag ?? "c";
  const act = (k: string) => ({ confirm: true, idempotencyKey: `e2e-${tag}-${k}-${w.org}-${w.processId}`.slice(0, 120), decision: decision() });
  let rev = opts.processRevision ?? 0;
  if (rev === 0) {
    // Orçamento: decisões registradas UMA vez na origem (BUDGET) — o próximo catálogo do mesmo processo reaproveita.
    await gov.recordBudgetDisclosure(ctx, { ...act("disclosure"), processId: w.processId, disclosure: "publico", expectedRevision: 0 });
    await gov.recordBudgetBaseDate(ctx, { ...act("basedate"), catalogVersion: catalog.version, processId: w.processId, baseDate: E2E_BUDGET_BASE_DATE, expectedRevision: 0 });
    rev = 1;
    // Regime de participação dos ITENS (origem): coluna obrigatória do quadro canônico de itens. As opções válidas vêm do catálogo que
    // declara `julgamento.regimeParticipacao` (o do Edital vigente); o fato é do processo, não do documento que o cita.
    if (catalog.vars.some((v) => v.source === "ITEMS" && v.path === "quadroItensContratacao")) {
      await gov.recordItemsParticipation(ctx, { ...act("participation"), catalogVersion: BLL_CATALOG.version, processId: w.processId, expectedRevision: rev++, participation: { default: "Ampla participação, com os benefícios da LC nº 123/2006" }, rationale: "Fundamento sintético do art. 49 (fixture de teste)." });
    }
  }
  for (const source of PROCESS_SCOPE_SOURCES) {
    const fields = governedFieldsFor(source, opts.scenario ?? {}, catalog);
    if (source === "PROCESS") { delete fields.numeroProcesso; delete fields.ano; }
    if (Object.keys(fields).length === 0) continue;
    await gov.recordProcessFields(ctx, { ...act(source), catalogVersion: catalog.version, expectedRevision: rev++, processId: w.processId, source, fields });
  }
  let orev = opts.orgRevision ?? 0;
  for (const source of ORG_SCOPE_SOURCES) {
    const fields = governedFieldsFor(source, opts.scenario ?? {}, catalog);
    if (Object.keys(fields).length === 0) continue;
    await gov.recordOrganizationFields(ctx, { ...act(`o-${source}`), catalogVersion: catalog.version, expectedRevision: orev++, source, fields });
  }
  return { orgRevision: orev, processRevision: rev };
}

/** TR oficial EMITIDO do processo (linha sintética em `official_documents`) — devolve o pin exato (id + versão + hash do conteúdo). */
export async function seedOfficialTr(conn: mysql.Connection, w: World, version = 1, content = "TERMO DE REFERÊNCIA — conteúdo sintético v1", metadata?: Record<string, unknown>): Promise<{ documentId: string; version: number; contentHash: string }> {
  const id = createHash("sha256").update(`tr:${w.org}:${w.processId}:${version}`).digest("hex").slice(0, 20);
  await conn.execute(
    `INSERT INTO official_documents (id, tenant_id, business_domain, document_type, origin, title, version, status, content, lineage_id, replay_hash, storage_key, mime_type, size_bytes, content_hash)
     VALUES (?, ?, 'processo_licitatorio', 'tr', ?, 'Termo de Referência', ?, 'emitido', ?, ?, ?, '', '', 0, '')`,
    [id, w.org, w.processId, version, content, `ln${w.org}`.slice(0, 20), `rh-${id}`]);
  if (metadata) await conn.execute("UPDATE official_documents SET metadata = ? WHERE id = ? AND tenant_id = ?", [JSON.stringify(metadata), id, w.org]);
  return { documentId: id, version, contentHash: createHash("sha256").update(content).digest("hex") };
}

/** Execução de IA auditável com a narrativa de UM slot (o texto nunca vem do cliente). */
export async function seedAiExecution(conn: mysql.Connection, org: number, slotKey: string, text: string): Promise<string> {
  const id = createHash("sha256").update(`ai:${org}:${slotKey}:${text}`).digest("hex").slice(0, 20);
  await conn.execute(
    "INSERT INTO ai_orchestrations (id, organization_id, session_id, replay_key, outputs, started_at, updated_at, created_at) VALUES (?, ?, ?, ?, ?, NOW(3), NOW(3), NOW(3)) ON DUPLICATE KEY UPDATE outputs = VALUES(outputs)",
    [id, org, `sess-${org}`, `rk-${id}`, JSON.stringify({ templateNarrative: { slotKey, text } })]);
  return id;
}

/** Limpeza por tenant sintético (best-effort; ordem respeita as FKs compostas). */
export async function cleanupOrgs(conn: mysql.Connection, orgs: number[]): Promise<void> {
  if (orgs.length === 0) return;
  const q = orgs.join(",");
  const stmts = [
    `DELETE FROM document_composition_references WHERE organization_id IN (${q})`,
    `DELETE FROM document_composition_manifests WHERE organization_id IN (${q}) AND derived_from_manifest_id IS NOT NULL`,
    `DELETE FROM document_composition_manifests WHERE organization_id IN (${q})`,
    `DELETE FROM institutional_template_events WHERE organization_id IN (${q})`,
    `DELETE FROM institutional_template_bindings WHERE organization_id IN (${q})`,
    `DELETE FROM institutional_template_revisions WHERE organization_id IN (${q})`,
    `DELETE FROM institutional_template_identities WHERE organization_id IN (${q})`,
    `DELETE FROM institutional_decisions WHERE organization_id IN (${q})`,
    `DELETE FROM generated_document_edits WHERE organization_id IN (${q})`,
    `DELETE FROM generated_documents WHERE organization_id IN (${q})`,
    `DELETE FROM official_document_promotions WHERE organization_id IN (${q})`,
    `DELETE FROM official_document_artifacts WHERE tenant_id IN (${q})`,
    `DELETE FROM official_documents WHERE tenant_id IN (${q})`,
    `DELETE FROM ai_orchestrations WHERE organization_id IN (${q})`,
    `DELETE FROM tenant_feature_flags WHERE organizationId IN (${q})`,
    `DELETE FROM procurement_items WHERE organization_id IN (${q})`,
    `DELETE FROM intelligent_items WHERE organization_id IN (${q})`,
    `DELETE FROM price_research WHERE organization_id IN (${q})`,
    `DELETE FROM procurement_processes WHERE organization_id IN (${q})`,
    // PROMPT 15 — o registro de identidade do sujeito sobrevive ao processo apagado e recusaria (fail-closed) o mesmo id numa nova rodada.
    `DELETE FROM contracting_subjects WHERE organization_id IN (${q})`,
    // Ledgers por tenant que sobrevivem ao fim do cenário e fariam um novo cenário com o MESMO org/processo ser tratado como REPLAY:
    // `idempotency_keys` (chave `e2e-items-<org>-<nº do processo>` ⇒ a confirmação de Itens devolvia a resposta antiga e o processo ficava SEM itens)
    // e os fatos canônicos de contexto. Escopo estrito: só os orgs sintéticos do cenário.
    `DELETE FROM idempotency_keys WHERE organizationId IN (${q})`,
    `DELETE FROM procurement_context_facts WHERE organization_id IN (${q})`,
    // SECURITY-02 — só o vínculo sintético do emissor criado por seedWorld.
    `DELETE FROM organization_members WHERE organizationId IN (${q}) AND userId = ${U_MANAGER}`,
  ];
  for (const sql of stmts) await conn.query(sql).catch(() => { /* tabela/coluna ausente em esquemas antigos */ });
}

/**
 * Template Governance V2 — marca o órgão como LEGADO para a política jurídica de modelos (modelos anteriores ao marco de transição ⇒ LEGACY_COMPAT, evidência
 * jurídica exigida). Reproduz o estado de produção antes do deploy do padrão OPTIONAL. Só dado de teste (retrodata o `created_at_iso` das identidades do órgão).
 */
export async function markTemplateOrgLegacy(conn: mysql.Connection, org: number): Promise<void> {
  await conn.execute("UPDATE institutional_template_identities SET created_at_iso = '2026-01-01T00:00:00.000Z' WHERE organization_id = ?", [org]);
}

/**
 * Registra → evidência jurídica → aprova → publica → vincula o modelo BLL (Revisão 1 ou a Revisão 2 CANDIDATA `1.0.2-draft`) em um
 * órgão SINTÉTICO, pelos serviços governados reais. Nunca é usado contra o órgão de produção (a Revisão 2 não é registrável pela API pública).
 */
export async function publishBllModel(org: number, rev: 1 | 2, key: (p: string) => string): Promise<{ identityId: string; revisionId: string }> {
  const { getTemplateWorkflowPorts } = await import("../../services/institutionalTemplates/portsRegistry");
  const { ModelRegistrationService } = await import("../../services/institutionalTemplates/modelRegistrationService");
  const { TemplateGovernanceService } = await import("../../services/institutionalTemplates/governanceService");
  const { InstitutionalTemplatesWorkflow } = await import("../../services/institutionalTemplates/workflowService");
  const { getModelPackageVersion } = await import("../../services/institutionalTemplates/modelPackages");
  const wports = getTemplateWorkflowPorts();
  const pkg = rev === 2 ? getModelPackageVersion(BLL.modelKey, "1.0.2-draft")! : BLL;
  const reg = await new ModelRegistrationService(wports, { allowCandidatePackages: rev === 2 }).register(ctxOf(org), {
    target: { kind: "NEW_IDENTITY", documentKind: "edital", slug: BLL.slug }, templateKey: BLL.modelKey, displayName: BLL.displayName,
    declaredScope: BLL.declaredScope, source: { kind: "MODEL_PACKAGE", modelKey: BLL.modelKey, ...(rev === 2 ? { packageVersion: pkg.provenance.sourceLogicalVersion } : {}) },
    sourceLogicalVersion: pkg.provenance.sourceLogicalVersion, sourceSha256: pkg.provenance.sourceSha256,
    confirm: true, idempotencyKey: key("reg"), decision: decision(),
  });
  await new TemplateGovernanceService(wports).recordLegalEvidence(ctxOf(org), {
    revisionId: reg.revision.id, expectedVersion: 0, confirm: true, idempotencyKey: key("ev"), decision: decision({ basisReference: "Parecer jurídico — sintético" }),
    evidence: { sourceLogicalVersion: pkg.provenance.sourceLogicalVersion, sourceSha256: pkg.provenance.sourceSha256 },
  });
  const wf = new InstitutionalTemplatesWorkflow(wports);
  await wf.approve(ctxOf(org), { revisionId: reg.revision.id, expectedStatus: "DRAFT", confirm: true, idempotencyKey: key("ap"), decision: decision({ basisReference: "Ato de aprovação" }) });
  await wf.publish(ctxOf(org), { revisionId: reg.revision.id, expectedStatus: "APPROVED", confirm: true, idempotencyKey: key("pb"), decision: decision({ basisReference: "Ato de publicação" }) });
  await wf.setBinding(ctxOf(org), { documentKind: "edital", scope: { ...BLL.declaredScope }, identityId: reg.identity.id, pinnedRevisionId: reg.revision.id, effectiveFrom: "2026-01-01T00:00:00Z", confirm: true });
  return { identityId: reg.identity.id, revisionId: reg.revision.id };
}

/**
 * DOC-MODELS — registra → evidência SINTÉTICA → aprova → publica → vincula um pacote CANDIDATO qualquer (DFD, ETP, TR…) em um órgão
 * SINTÉTICO de banco DESCARTÁVEL, pelos serviços governados reais. Mecanismo de teste apenas (MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED):
 * não é revisão jurídica, não é promoção do candidato e nunca é usado contra órgão real (a API pública recusa candidatos).
 */
/** `version`: versão lógica exata do pacote (padrão: o primeiro registrado do slug). */
export async function publishCandidateModel(org: number, slug: string, key: (p: string) => string, version?: string): Promise<{ identityId: string; revisionId: string; catalogVersion: string }> {
  const { getTemplateWorkflowPorts } = await import("../../services/institutionalTemplates/portsRegistry");
  const { ModelRegistrationService } = await import("../../services/institutionalTemplates/modelRegistrationService");
  const { TemplateGovernanceService } = await import("../../services/institutionalTemplates/governanceService");
  const { InstitutionalTemplatesWorkflow } = await import("../../services/institutionalTemplates/workflowService");
  const { MODEL_PACKAGES } = await import("../../services/institutionalTemplates/modelPackages");
  const pkg = MODEL_PACKAGES.find((p) => p.slug === slug && (version === undefined || p.provenance.sourceLogicalVersion === version) && !(p.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && p.provenance.sourceLogicalVersion === "1.0.1-draft"));
  if (!pkg) throw new Error(`pacote candidato inexistente: ${slug}`);
  const neutral = (basisReference: string) => decision({ decidedByName: "Ator sintético de teste", decidedByRole: "Perfil sintético", basisReference, reason: "Registro sintético de teste automatizado (MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED)." });
  const wports = getTemplateWorkflowPorts();
  const reg = await new ModelRegistrationService(wports, { allowCandidatePackages: true }).register(ctxOf(org), {
    target: { kind: "NEW_IDENTITY", documentKind: pkg.documentKind, slug: pkg.slug }, templateKey: pkg.modelKey, displayName: pkg.displayName,
    declaredScope: { ...pkg.declaredScope }, source: { kind: "MODEL_PACKAGE", modelKey: pkg.modelKey, packageVersion: pkg.provenance.sourceLogicalVersion },
    sourceLogicalVersion: pkg.provenance.sourceLogicalVersion, sourceSha256: pkg.provenance.sourceSha256,
    confirm: true, idempotencyKey: key("reg"), decision: neutral("Registro sintético"),
  });
  await new TemplateGovernanceService(wports).recordLegalEvidence(ctxOf(org), {
    revisionId: reg.revision.id, expectedVersion: 0, confirm: true, idempotencyKey: key("ev"), decision: neutral("Evidência sintética de teste — não é parecer"),
    evidence: { sourceLogicalVersion: pkg.provenance.sourceLogicalVersion, sourceSha256: pkg.provenance.sourceSha256 },
  });
  const wf = new InstitutionalTemplatesWorkflow(wports);
  await wf.approve(ctxOf(org), { revisionId: reg.revision.id, expectedStatus: "DRAFT", confirm: true, idempotencyKey: key("ap"), decision: neutral("Aprovação sintética de teste") });
  await wf.publish(ctxOf(org), { revisionId: reg.revision.id, expectedStatus: "APPROVED", confirm: true, idempotencyKey: key("pb"), decision: neutral("Publicação sintética de teste") });
  await wf.setBinding(ctxOf(org), { documentKind: pkg.documentKind, scope: { ...pkg.declaredScope }, identityId: reg.identity.id, pinnedRevisionId: reg.revision.id, effectiveFrom: "2026-01-01T00:00:00Z", confirm: true });
  return { identityId: reg.identity.id, revisionId: reg.revision.id, catalogVersion: pkg.catalog.version };
}
