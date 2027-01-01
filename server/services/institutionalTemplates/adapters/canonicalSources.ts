/**
 * Fontes canônicas dos Modelos Institucionais `tpl-catalog/2` — cada uma lê a AUTORIDADE EXISTENTE do domínio e monta os
 * dados no formato de CAMINHOS do catálogo (nada é copiado para um "PARAMS genérico"). Tenant-scoped, fora de transação.
 * Fonte sem dado ⇒ omitida (o composer falha com MISSING_REQUIRED se o catálogo a exigir); fonte inconsistente ⇒
 * `TemplateSourceUnavailableError` (falha fechada).
 *
 *  PROCESS         número/ano do processo e controle de sigilo do orçamento (derivado da DECISÃO de divulgação) + campos governados
 *  IDENTITY        snapshot da identidade institucional (município, CNPJ, endereço, telefone, site) + campos governados do órgão
 *  ITEMS           Itens da contratação CANÔNICOS (HD-01): quantidade = `plannedQuantity`, nunca cotação/manual/IA; valor só se PÚBLICO
 *  BUDGET          estimativa global canônica — só com divulgação PÚBLICA; sigiloso nunca expõe valor (nem no digest)
 *  TR              campos governados "iguais ao TR" (o documento do TR é referenciado por PIN EXATO, não por esta fonte)
 *  CERTAME_CONFIG  configuração decidida do certame (campos governados) — o LiciGov NÃO registra o certame na plataforma
 *  POLICY          política institucional do órgão (campos governados)
 *  NORMATIVE       reference set normativo GOVERNADO e VERIFICADO (gate: sem set verificado ⇒ falha fechada) + campos governados
 *  LIFECYCLE       projeção do ciclo de vida do processo (0313) + campos governados
 *  RESULT          sem autoridade no pré-certame ⇒ OMITIDA (campos pós-homologação renderizam o texto governado "a preencher")
 *  CONTRACT        DOC-MODELS (Frente C) — o CONTRATO pinado (Contract Workspace do órgão, vinculado a ESTE processo): número/ano, contratado e
 *                  valor projetados da própria linha + campos governados do contrato. Sem pin ⇒ falha fechada (nunca "o último contrato").
 *  LEGAL_OPINION   DOC-MODELS (Frente C) — o PARECER pinado (workspace do órgão que referencia ESTE processo ou um contrato dele) +
 *                  campos governados do parecer. Elaboração documental: não é a conclusão jurídica nem a assinatura.
 */
import { processNumberParts } from "../../../domain/institutionalTemplates/processYear";
import { createHash } from "crypto";
import { and, eq } from "drizzle-orm";
import { contractWorkspacesTable, legalOpinionWorkspacesTable, procurementProcessesTable } from "../../../../drizzle/schema";
import { getDb } from "../../../db/connection";
import { getCurrentDecision } from "../../../db/institutionalDecisions";
import { getContractingSubjectView } from "../../../db/contractingSubject";
import { getContractAddendumById, getContractApostilleById } from "../../../db/contractWorkspace";
import { resolveActiveReferenceSet } from "../../../db/legalReference";
import type { VariableCatalog2 } from "../../../domain/institutionalTemplates";
import type { CanonicalSourceSnapshot } from "../../../domain/institutionalTemplates/composer";
import {
  applyFieldsToData, CONTRACT_MINUTE_MARKER_PATHS, CONTRACT_ORIGIN_PATH, contradictoryDirectFormPaths, contradictsCanonicalOrigin, EXTINCTION_PATH_PREFIXES, instrumentKindOfPath, isContractMinutePath, isExtinctionPath, participationRegimeFor, type BudgetDisclosure, type GovernedParticipation, type GovernedPayload, type InstrumentKind,
} from "../../../domain/institutionalTemplates/governedSources";
import { SUBJECT_BOUND_SOURCES_2, type VariableSource2 } from "../../../domain/institutionalTemplates/variableCatalog2";
import { canonicalDocumentItems, loadApprovedContextItems } from "../../authoring/authoringContext";
import { resolveProcurementContext } from "../../canonicalContextService";
import { snapshotInstitutionalIdentity } from "../../institutionalIdentityService";
import { GOVERNED_ORG_SUBJECT, readGovernedRecord, type GovernedRecord } from "../governedFieldsStore";
import { TemplateSourceUnavailableError } from "../ports";
import { resolveEditalProjections, type ProjectedValue } from "../editalProjections";
import {
  checkPreliminaryTrLineage, checkTrStructuredLineage, currentTrDigest, definitionLineageMessage, hasStructuredTrParams, loadContextReuse, profileFingerprint, setNestedIfAbsent, type ContextReuse,
} from "../editalContextReuse";
import { loadDraftFacts, withDraftFacts, type DraftFact } from "../draftFacts";
import type { DocRefKind2 } from "../../../domain/institutionalTemplates/ast2";
import type { OfficialDocumentPin } from "../../../domain/institutionalTemplates/composer";
import type { PreliminaryDocumentPin } from "../../../domain/institutionalTemplates/preliminaryReference";
import { preliminaryStructuredParamsDigest } from "../preliminaryReferenceService";
import { definitionKindIn } from "../../../domain/institutionalTemplates/definitionDocument";
import { PROJECTION_BY_VARIABLE, canonicalProjectedPaths } from "../../../domain/institutionalTemplates/canonicalProjectionPolicy";
import { MEI_EXCLUSIVE_REGIME, mentionsMei } from "../../../domain/institutionalTemplates/meiExclusivity";
import { ALWAYS_DERIVED } from "../../../domain/institutionalTemplates/certameAuthority";

const unavailable = (source: string, reason: string, message: string) => new TemplateSourceUnavailableError(source, reason, message);
export const sha256Of = (s: string): string => createHash("sha256").update(s).digest("hex");

/** Divulgação CORRENTE do orçamento do processo; `null` = nenhuma decisão (valores permanecem ocultos). */
export async function readBudgetDisclosure(organizationId: number, processId: string): Promise<BudgetDisclosure | null> {
  const d = await getCurrentDecision(null, organizationId, "procurement.budget_disclosure", processId);
  if (!d) return null;
  if (d.outcome !== "publico" && d.outcome !== "sigiloso") throw unavailable("BUDGET", "DECISION_CORRUPT", "resultado de divulgação fora do contrato");
  return d.outcome;
}

/** Contexto de leitura de UMA composição v2: o catálogo da revisão e os registros governados já lidos. */
export interface SourceReadContext {
  readonly organizationId: number;
  readonly processId: string;
  readonly catalog: VariableCatalog2;
  readonly asOfDate: string;
  /** Documentos oficiais EXATOS já validados pelo pin (geração) ou a autoridade atual (revalidação): base das projeções do TR. */
  readonly official?: Partial<Record<DocRefKind2, OfficialDocumentPin>>;
  /** GERAÇÃO/preflight (pin exato escolhido por pessoa): exige que os parâmetros estruturados do TR pertençam ao snapshot do TR pinado. */
  readonly pinned?: boolean;
  /** PROMPT 14.3 — pins PRELIMINARES validados (minuta exata) para tipos sem pin oficial: base das projeções preliminares. */
  readonly preliminary?: Partial<Record<DocRefKind2, PreliminaryDocumentPin>>;
  /** DOC-MODELS (Frente C) — sujeitos documentais PINADOS por pessoa (id exato do contrato / do parecer). Ausente ⇒ fonte recusada. */
  readonly subjects?: DocumentSubjectPins;
  /** RELEASE-READINESS-01 (B) — tipo do documento composto; `dfd` ⇒ o número do PRÓPRIO DFD é o número canônico do DFD do processo. */
  readonly documentKind?: string;
  /** LICIGOV-FAST MINUTA PRIMEIRO — só na composição da MINUTA (escopo `absentItems`): processo sem nenhum item não interrompe a leitura das fontes. */
  readonly allowAbsentItems?: boolean;
  /** LICIGOV-FAST MINUTA PRIMEIRO — só na MINUTA: caminho ausente recebe o fato já registrado no processo (`draftFacts.ts`), só nas variáveis que o modelo alcança. */
  readonly includeDraftFacts?: readonly string[];
}

/** DOC-MODELS (Frente C) — ids EXATOS dos sujeitos documentais próprios (Contract Workspace / workspace do parecer) do órgão. */
export interface DocumentSubjectPins {
  readonly contractId?: string;
  readonly legalOpinionId?: string;
  /** CONTRACTUAL-CLOSURE-01 (Frente B) — termo aditivo EXATO do contrato pinado (cada aditivo tem rascunho e histórico próprios). */
  readonly addendumId?: string;
  /** CONTRACTUAL-CLOSURE-01 (Frente B) — apostilamento EXATO do contrato pinado. */
  readonly apostilleId?: string;
}

interface Memo {
  disclosure?: BudgetDisclosure | null;
  processRecord?: GovernedRecord | null;
  orgRecord?: GovernedRecord | null;
  projections?: Map<string, ProjectedValue>;
  reuse?: ContextReuse;
  /** MINUTA-REUSE-01 (D) — padrões do Perfil ainda não confirmados neste processo: só a minuta os recebe. */
  suggestions?: DraftFact[];
  /** CONTRACTUAL-READINESS-01 — instrumento pinado já validado (contrato do órgão + do processo; termo do contrato). `null` = sem pin. */
  instrument?: { kind: InstrumentKind; id: string; subjectId: string } | null;
  /** DIRECT-CONTRACT-EXTINCTION-DELTA-01 — registro da extinção do contrato (origem Direta) pinado. `null` = não se aplica. */
  extinction?: { contractId: string; subjectId: string } | null;
  /** DIRECT-CONTRACT-MODEL-ADOPTION-01 — registro da minuta contratual do contrato de origem Direta (`<contrato>:contract`). */
  minute?: { contractId: string; subjectId: string } | null;
}

/**
 * PORT-04 — só no EDITAL o Projeto Básico referenciado assume o lugar do TR como documento que define o objeto (Anexo I). Nos demais
 * documentos (ex.: instrução da Contratação Direta) ele é citação em linha e continua sem alimentar projeção nem linhagem.
 */
function projectionPins<P>(rc: SourceReadContext, pins: Partial<Record<DocRefKind2, P>> | undefined): Partial<Record<DocRefKind2, P>> | undefined {
  return pins && rc.documentKind !== "edital" ? (pins.TR !== undefined ? { TR: pins.TR } : {}) : pins;
}
const definitionKindsOf = (rc: SourceReadContext) => ({
  officialKind: definitionKindIn(projectionPins(rc, rc.official)), preliminaryKind: definitionKindIn(projectionPins(rc, rc.preliminary)),
});

/** Projeções determinísticas (ZERO_REENTRY) das variáveis da fonte: base sobre a qual a decisão humana registrada prevalece. */
async function projectedFor(rc: SourceReadContext, m: Memo, source: VariableSource2): Promise<Record<string, unknown>> {
  if (!m.projections) m.projections = await resolveEditalProjections(rc.organizationId, rc.processId, rc.catalog, projectionPins(rc, rc.official), projectionPins(rc, rc.preliminary));
  const out: Record<string, unknown> = {};
  for (const v of rc.catalog.vars) {
    const p = v.source === source ? m.projections.get(v.name) : undefined;
    if (p && !v.path.includes(".")) out[v.path] = p.value;
  }
  return out;
}

const declares = (catalog: VariableCatalog2, source: VariableSource2, path: string): boolean => catalog.vars.some((v) => v.source === source && v.path === path);
const compact = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""));

async function disclosureOf(rc: SourceReadContext, m: Memo): Promise<BudgetDisclosure | null> {
  if (m.disclosure === undefined) m.disclosure = await readBudgetDisclosure(rc.organizationId, rc.processId);
  return m.disclosure;
}
async function processRecordOf(rc: SourceReadContext, m: Memo): Promise<GovernedRecord | null> {
  if (m.processRecord === undefined) m.processRecord = await readGovernedRecord(rc.organizationId, "PROCESS", rc.processId, rc.catalog);
  return m.processRecord;
}
async function orgRecordOf(rc: SourceReadContext, m: Memo): Promise<GovernedRecord | null> {
  if (m.orgRecord === undefined) m.orgRecord = await readGovernedRecord(rc.organizationId, "ORG", GOVERNED_ORG_SUBJECT, rc.catalog);
  return m.orgRecord;
}

/**
 * Aplica a seção governada da fonte sobre os dados (os caminhos de autoridade já foram recusados no registro).
 * `skip` = caminhos cuja autoridade é CANONICAL/projetada: o valor do ledger (legado) é IGNORADO — preservado como história, nunca
 * promovido a autoridade. A decisão humana só vale onde NÃO há autoridade canônica nem projeção disponível.
 */
function withGoverned(source: VariableSource2, data: Record<string, unknown>, record: GovernedRecord | null, skip: ReadonlySet<string> = new Set()): Record<string, unknown> {
  const section = record?.payload.sections[source];
  if (section) {
    const effective = Object.fromEntries(Object.entries(section).filter(([path]) => !skip.has(path)));
    try { applyFieldsToData(data, effective); } catch (e) { throw unavailable(source, "GOVERNED_FIELD_CONFLICT", e instanceof Error ? e.message : "conflito de campos governados"); }
  }
  return data;
}

/** Reuso de contexto (TR estruturado, papéis, padrões institucionais) — lido UMA vez por composição, tenant-scoped. */
async function reuseOf(rc: SourceReadContext, m: Memo): Promise<ContextReuse> {
  if (!m.reuse) {
    const reuse = await loadContextReuse({
      organizationId: rc.organizationId, processId: rc.processId, catalog: rc.catalog, orgRecord: await orgRecordOf(rc, m), asOf: rc.asOfDate.slice(0, 10),
      processRecord: await processRecordOf(rc, m), ...(rc.documentKind ? { documentKind: rc.documentKind } : {}),
    });
    // INVARIANTE: documento que define o objeto (TR ou, no ramo de obra, Projeto Básico — PORT-04) + parâmetros estruturados do MESMO snapshot.
    // Falha fechada; nunca usa o estado novo em silêncio.
    const { officialKind, preliminaryKind } = definitionKindsOf(rc);
    if (rc.pinned && officialKind) {
      const bad = await checkTrStructuredLineage(rc.organizationId, rc.official![officialKind]!, reuse);
      if (bad) throw unavailable("TR", bad, `${bad}: ${definitionLineageMessage(officialKind, "OFFICIAL")}`);
    } else if (preliminaryKind) {
      // PROMPT 14.3 — minuta: os parâmetros estruturados só são reaproveitados se pertencem à MESMA minuta exata (marcador `trparams:` da
      // geração = digest atual). Divergência/sem linhagem ⇒ falha fechada explicada (nunca mistura snapshots de versões diferentes).
      const bad = checkPreliminaryTrLineage(await preliminaryStructuredParamsDigest(rc.organizationId, rc.preliminary![preliminaryKind]!), reuse);
      if (bad) throw unavailable("TR", bad, `${bad}: ${definitionLineageMessage(preliminaryKind, "PRELIMINARY")}`);
    }
    m.reuse = reuse;
  }
  return m.reuse;
}

/**
 * Aplica o reuso da fonte sobre os dados e devolve os dados governados. Precedência por variável:
 *  - papel institucional e parâmetro estruturado do TR (autoridade): VENCEM o valor governado (legado/humano) do mesmo caminho;
 *  - padrão institucional explícito: nunca é decisão do processo. Só a MINUTA o recebe, como sugestão identificada, onde nada foi definido;
 *    na emissão ele não existe até uma pessoa confirmá-lo no processo (MINUTA-REUSE-01).
 */
async function govern(
  rc: SourceReadContext, m: Memo, source: VariableSource2, data: Record<string, unknown>, record: GovernedRecord | null, skip: ReadonlySet<string> = new Set(),
): Promise<Record<string, unknown>> {
  const reuse = await reuseOf(rc, m);
  const shadow = new Set(skip);
  for (const v of rc.catalog.vars) {
    if (v.source !== source) continue;
    // PR #288: autoridade DERIVADA (plataforma, itens, orçamento, ciclo de vida): o valor governado/legado do mesmo caminho NUNCA vale,
    // nem quando a origem ainda não tem o dado (falha fechada ⇒ MISSING_REQUIRED apontando a origem, jamais uma segunda autoridade).
    if (ALWAYS_DERIVED(v.name) || reuse.problems.get(v.name)?.kind === "SCHEDULE") shadow.add(v.path);
    const r = reuse.values.get(v.name);
    if (!r) continue;
    if (r.kind === "ORG_DEFAULT" || r.fromSuggestion) {
      if (r.fromSuggestion || reuse.reopenedDefaults?.has(v.name)) shadow.add(v.path);
      if (rc.includeDraftFacts) (m.suggestions ??= []).push({ source, path: v.path, value: r.value, origin: r.origin.label, suggestion: true });
      continue;
    }
    setNestedIfAbsent(data, v.path, r.value); // projeção canônica já presente (ex.: objeto do TR exato) prevalece
    shadow.add(v.path);
  }
  withGoverned(source, data, record, shadow);
  // Snapshot lógico dos parâmetros do TR no próprio snapshot da fonte TR (entra no digest do M1). Só quando há parâmetros confirmados.
  if (source === "TR" && hasStructuredTrParams(reuse)) data["parametrosEstruturadosDigest"] = currentTrDigest(reuse);
  return data;
}

const present = (data: Record<string, unknown>): CanonicalSourceSnapshot["data"] | null => (Object.keys(data).length ? data : null);

/** Caminhos da fonte cujo valor governado NÃO vale: projeção CANONICAL (sempre) e projeção do TR exato (quando o TR traz o dado). */
async function shadowedPaths(rc: SourceReadContext, m: Memo, source: VariableSource2): Promise<ReadonlySet<string>> {
  if (!m.projections) m.projections = await resolveEditalProjections(rc.organizationId, rc.processId, rc.catalog, projectionPins(rc, rc.official), projectionPins(rc, rc.preliminary));
  const skip = new Set(canonicalProjectedPaths(rc.catalog.vars, source));
  for (const v of rc.catalog.vars) {
    if (v.source === source && PROJECTION_BY_VARIABLE[v.name]?.key === "TR_OBJECT" && m.projections.has(v.name)) skip.add(v.path);
  }
  return skip;
}

// ─── ITEMS ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface ItemRow {
  item: string; descricao: string; codigoCatalogacao?: string; unidade: string; quantidade?: number; regimeParticipacao?: string;
  valorUnitarioEstimado?: number; valorTotalEstimado?: number;
}

/** Itens canônicos → linhas do quadro. Valores monetários SÓ com divulgação pública (sigiloso/ausente ⇒ chaves inexistentes). */
async function itemRows(rc: SourceReadContext, disclosure: BudgetDisclosure | null, participation: GovernedParticipation | undefined, confirmMei: () => Promise<boolean>): Promise<ItemRow[]> {
  const ctx = await resolveProcurementContext({ organizationId: rc.organizationId, processId: rc.processId }).catch(() => {
    throw unavailable("ITEMS", "PROCESS_NOT_FOUND", "processo inexistente nesta organização");
  });
  // Minuta de processo ainda sem itens: quadro vazio ⇒ fonte ausente ⇒ lacuna explícita no composer. Nada é inventado; a emissão recusa.
  if (ctx.items.length === 0 && rc.allowAbsentItems) return [];
  if (ctx.items.length === 0) throw unavailable("ITEMS", "CANONICAL_ITEMS_REQUIRED", "o processo não possui Itens da contratação canônicos (HD-01)");
  const { approvedItems } = await loadApprovedContextItems({ organizationId: rc.organizationId, processId: rc.processId });
  const { items, state } = canonicalDocumentItems(ctx, approvedItems);
  // Na minuta, a quantidade ausente fica como célula pendente do próprio item; a emissão recusa.
  if (state.missingPlannedQuantity.length > 0 && !rc.allowAbsentItems) {
    throw unavailable("ITEMS", "PLANNED_QUANTITY_MISSING", `${state.missingPlannedQuantity.length} item(ns) sem quantidade prevista canônica (ou em conflito) — a quantidade nunca vem de cotação/IA`);
  }
  const showValues = disclosure === "publico";
  const undefinedQuantity = new Set(state.missingPlannedQuantity.map((q) => q.id));
  const meiConfirmed = mentionsMei(participation) ? await confirmMei() : true;
  return items.map((it, i): ItemRow => {
    const quantified = !undefinedQuantity.has(it.id);
    const priced = showValues && !it.priceBlockedReason && it.averagePriceCents > 0;
    const declared = participationRegimeFor(participation, { itemKey: it.id, lotCode: it.lotCode ?? null });
    // MEI-DOC-JOURNEY-01: opção por MEI sem conferência válida não entra no quadro (célula pendente na minuta; emissão recusada).
    const regime = declared === MEI_EXCLUSIVE_REGIME && !meiConfirmed ? null : declared;
    return {
      item: it.lotCode ? `Lote ${it.lotCode} — ${i + 1}` : String(i + 1),
      descricao: it.description, unidade: it.unit, ...(quantified ? { quantidade: it.quantity } : {}),
      ...(it.confirmedCatalogCode ? { codigoCatalogacao: it.confirmedCatalogCode } : {}),
      ...(regime ? { regimeParticipacao: regime } : {}),
      ...(priced ? { valorUnitarioEstimado: it.averagePriceCents, ...(quantified ? { valorTotalEstimado: Math.round(it.averagePriceCents * it.quantity) } : {}) } : {}),
    };
  });
}

/** Só existe na minuta (a emissão exige a decisão sobre a divulgação): sai em linguagem do servidor, sem código interno. */
export const UNDISCLOSED_PRICE = "aguardando decisão sobre a divulgação do orçamento";

/** Linha do quadro da pesquisa de preços (valores em centavos; ausentes quando sigiloso ou não autoritativos). */
export interface PriceResearchRow {
  readonly item: string; readonly descricao: string; readonly unidade: string; readonly quantidade?: number;
  readonly precoReferenciaUnitario?: number; readonly valorTotalReferencia?: number;
  /** REFERENCIA_GOVERNADA | SIGILOSO | UNDISCLOSED_PRICE (sem decisão sobre a divulgação: nenhum valor) | PENDENTE (preço não autoritativo — nunca vira preço válido). */
  readonly situacaoPreco: "REFERENCIA_GOVERNADA" | "SIGILOSO" | typeof UNDISCLOSED_PRICE | "PENDENTE";
}

async function priceResearchRows(rc: SourceReadContext, disclosure: BudgetDisclosure | null): Promise<PriceResearchRow[]> {
  const ctx = await resolveProcurementContext({ organizationId: rc.organizationId, processId: rc.processId }).catch(() => {
    throw unavailable("PRICE_RESEARCH", "PROCESS_NOT_FOUND", "processo inexistente nesta organização");
  });
  if (ctx.items.length === 0 && rc.allowAbsentItems) return [];
  if (ctx.items.length === 0) throw unavailable("PRICE_RESEARCH", "CANONICAL_ITEMS_REQUIRED", "o processo não possui Itens da contratação canônicos");
  const { approvedItems } = await loadApprovedContextItems({ organizationId: rc.organizationId, processId: rc.processId });
  const { items, state } = canonicalDocumentItems(ctx, approvedItems);
  // Mesma regra do quadro de itens: sem quantidade prevista canônica não há total (nunca R$ 0 presumido como referência governada).
  // Na minuta, a célula fica pendente.
  if (state.missingPlannedQuantity.length > 0 && !rc.allowAbsentItems) {
    throw unavailable("PRICE_RESEARCH", "PLANNED_QUANTITY_MISSING", `${state.missingPlannedQuantity.length} item(ns) sem quantidade prevista canônica (ou em conflito) — a quantidade nunca vem de cotação/IA`);
  }
  const undefinedQuantity = new Set(state.missingPlannedQuantity.map((q) => q.id));
  return items.map((it, i): PriceResearchRow => {
    const quantified = !undefinedQuantity.has(it.id);
    const base = { item: it.lotCode ? `Lote ${it.lotCode} — ${i + 1}` : String(i + 1), descricao: it.description, unidade: it.unit, ...(quantified ? { quantidade: it.quantity } : {}) };
    if (disclosure === null) return { ...base, situacaoPreco: UNDISCLOSED_PRICE };
    if (disclosure !== "publico") return { ...base, situacaoPreco: "SIGILOSO" };
    if (it.priceBlockedReason || !(it.averagePriceCents > 0)) return { ...base, situacaoPreco: "PENDENTE" };
    return { ...base, precoReferenciaUnitario: it.averagePriceCents, ...(quantified ? { valorTotalReferencia: Math.round(it.averagePriceCents * it.quantity) } : {}), situacaoPreco: "REFERENCIA_GOVERNADA" };
  });
}

// ─── Sujeitos documentais próprios (DOC-MODELS, Frente C) ──────────────────────────────────────────────────────────

/** Caminhos do CONTRATO cuja autoridade é a própria linha do Contract Workspace (nunca decisão humana nos campos governados). */
export const CONTRACT_CANONICAL_PATHS = ["numero", "ano", "contratado.razaoSocial", "valorTotal"] as const;

/** "NNN/AAAA" ⇒ { numero, ano }; qualquer outro formato ⇒ só o número como está (nunca um ano presumido). */
function contractNumberParts(raw: string): { numero?: string; ano?: number } {
  const t = raw.trim();
  if (!t) return {};
  const m = /^(.+?)\s*\/\s*(\d{4})$/u.exec(t);
  return m ? { numero: m[1], ano: Number(m[2]) } : { numero: t };
}

/**
 * CONTRACTUAL-CLOSURE-01 (Frente B) — termo pinado (aditivo OU apostilamento) do contrato pinado. Termo de outro contrato ou de outro
 * órgão é indistinguível de inexistente (SUBJECT_NOT_FOUND); os dois pins juntos são ambíguos (SUBJECT_PIN_CONFLICT). Nada é escolhido
 * pelo servidor ("o último termo"): sem pin, não há instrumento.
 */
async function pinnedInstrument(rc: SourceReadContext, contractId: string): Promise<{ key: "aditivo" | "apostilamento"; id: string; sequence: number } | undefined> {
  const addendumId = rc.subjects?.addendumId;
  const apostilleId = rc.subjects?.apostilleId;
  if (addendumId && apostilleId) throw unavailable("CONTRACT", "SUBJECT_PIN_CONFLICT", "informe o termo aditivo OU o apostilamento, nunca os dois");
  if (addendumId) {
    const a = await getContractAddendumById(addendumId, contractId, rc.organizationId);
    if (!a) throw unavailable("CONTRACT", "SUBJECT_NOT_FOUND", "termo aditivo inexistente neste contrato");
    return { key: "aditivo", id: a.id, sequence: a.sequence };
  }
  if (apostilleId) {
    const a = await getContractApostilleById(apostilleId, contractId, rc.organizationId);
    if (!a) throw unavailable("CONTRACT", "SUBJECT_NOT_FOUND", "apostilamento inexistente neste contrato");
    return { key: "apostilamento", id: a.id, sequence: a.sequence };
  }
  return undefined;
}

/**
 * CONTRACTUAL-READINESS-01 (Frente A) — instrumento pinado para a fonte PROCESS: o contrato pinado tem de existir NO ÓRGÃO e pertencer AO
 * PROCESSO, e o termo, ao contrato (mesmas recusas fail-closed da fonte CONTRACT). Sem pin de termo ⇒ `null` (comportamento anterior).
 */
async function pinnedInstrumentSubject(rc: SourceReadContext, m: Memo): Promise<{ kind: InstrumentKind; id: string; subjectId: string } | null> {
  if (m.instrument !== undefined) return m.instrument;
  if (!rc.subjects?.addendumId && !rc.subjects?.apostilleId) return (m.instrument = null);
  const contractId = rc.subjects?.contractId;
  if (!contractId) throw unavailable("PROCESS", "SUBJECT_PIN_REQUIRED", "o termo exige o contrato EXATO (o servidor não escolhe \"o último\")");
  const db = await getDb();
  if (!db) throw unavailable("PROCESS", "DB_UNAVAILABLE", "persistência indisponível");
  const [ws] = await db.select({ id: contractWorkspacesTable.id, originProcess: contractWorkspacesTable.originProcess }).from(contractWorkspacesTable)
    .where(and(eq(contractWorkspacesTable.id, contractId), eq(contractWorkspacesTable.organizationId, rc.organizationId))).limit(1);
  if (!ws) throw unavailable("PROCESS", "SUBJECT_NOT_FOUND", "contrato inexistente nesta organização");
  if (ws.originProcess !== rc.processId) throw unavailable("PROCESS", "SUBJECT_NOT_LINKED", "o contrato informado não pertence a este processo");
  const instrument = await pinnedInstrument(rc, ws.id);
  if (!instrument) return (m.instrument = null);
  return (m.instrument = { kind: instrument.key, id: instrument.id, subjectId: `${ws.id}:${instrument.key === "aditivo" ? "addendum" : "apostille"}:${instrument.id}` });
}

/**
 * DIRECT-CONTRACT-EXTINCTION-DELTA-01 — fatos da extinção do CONTRATO pinado quando ele se originou da Contratação Direta (a instrução
 * ratificada é protegida e nunca recebe fatos pós-contratuais): o registro é o do próprio contrato (`<contrato>:extinction`). Só vale com
 * o contrato do órgão, vinculado a ESTE processo e originado de Direta, e sem pin de termo; qualquer outro caso ⇒ `null` (a fonte CONTRACT
 * mantém as recusas de contrato inexistente/não vinculado; contrato de origem licitatória segue no registro do processo, inalterado).
 */
async function pinnedExtinctionSubject(rc: SourceReadContext, m: Memo): Promise<{ contractId: string; subjectId: string } | null> {
  if (m.extinction !== undefined) return m.extinction;
  const contractId = rc.subjects?.contractId;
  // Só o catálogo do TERMO DE EXTINÇÃO (declara `extincao.*`/`decisoes.extincao*`) ativa o registro da extinção: `gestorContrato` sozinho também é
  // declarado por TR, Projeto Básico, contratos e editais — esses nunca leem o registro da extinção (sem contaminação cruzada de fonte).
  const hasExtinctionPaths = rc.catalog.vars.some((v) => v.source === "PROCESS" && EXTINCTION_PATH_PREFIXES.some((prefix) => v.path.startsWith(prefix)));
  if (!contractId || !hasExtinctionPaths || rc.subjects?.addendumId || rc.subjects?.apostilleId) return (m.extinction = null);
  const db = await getDb();
  if (!db) throw unavailable("PROCESS", "DB_UNAVAILABLE", "persistência indisponível");
  const [ws] = await db.select({ id: contractWorkspacesTable.id, originProcess: contractWorkspacesTable.originProcess, originType: contractWorkspacesTable.originType }).from(contractWorkspacesTable)
    .where(and(eq(contractWorkspacesTable.id, contractId), eq(contractWorkspacesTable.organizationId, rc.organizationId))).limit(1);
  if (!ws || ws.originType !== "contratacao_direta" || ws.originProcess !== rc.processId) return (m.extinction = null);
  return (m.extinction = { contractId: ws.id, subjectId: `${ws.id}:extinction` });
}

/**
 * DIRECT-CONTRACT-MODEL-ADOPTION-01 — fatos pós-ratificação da MINUTA contratual do CONTRATO pinado quando ele se originou da Contratação Direta (a
 * instrução ratificada é protegida): registro próprio `<contrato>:contract`. Só os catálogos dos modelos de contrato (declaram `contrato.atoAutorizacaoContratacao`
 * / `contrato.origemResumo`) o ativam — edital/TR/projeto básico/aditivo/extinção nunca o leem. Contrato do órgão, vinculado a ESTE processo, originado
 * de Direta e sem pin de termo; qualquer outro caso ⇒ `null` (contrato de origem licitatória segue no registro do processo, inalterado).
 */
async function pinnedContractMinuteSubject(rc: SourceReadContext, m: Memo): Promise<{ contractId: string; subjectId: string } | null> {
  if (m.minute !== undefined) return m.minute;
  const contractId = rc.subjects?.contractId;
  const isContractModel = rc.catalog.vars.some((v) => v.source === "PROCESS" && CONTRACT_MINUTE_MARKER_PATHS.includes(v.path));
  if (!contractId || !isContractModel || rc.subjects?.addendumId || rc.subjects?.apostilleId) return (m.minute = null);
  const db = await getDb();
  if (!db) throw unavailable("PROCESS", "DB_UNAVAILABLE", "persistência indisponível");
  const [ws] = await db.select({ id: contractWorkspacesTable.id, originProcess: contractWorkspacesTable.originProcess, originType: contractWorkspacesTable.originType }).from(contractWorkspacesTable)
    .where(and(eq(contractWorkspacesTable.id, contractId), eq(contractWorkspacesTable.organizationId, rc.organizationId))).limit(1);
  if (!ws || ws.originType !== "contratacao_direta" || ws.originProcess !== rc.processId) return (m.minute = null);
  return (m.minute = { contractId: ws.id, subjectId: `${ws.id}:contract` });
}

/** Remove um caminho pontilhado (projeção eventual) sem tocar irmãos. */
function deleteNested(data: Record<string, unknown>, path: string): void {
  const parts = path.split(".");
  let cur: Record<string, unknown> | undefined = data;
  for (const part of parts.slice(0, -1)) {
    const next: unknown = cur?.[part];
    if (typeof next !== "object" || next === null) return;
    cur = next as Record<string, unknown>;
  }
  if (cur) delete cur[parts[parts.length - 1]];
}

async function subjectSource(rc: SourceReadContext, source: "CONTRACT" | "LEGAL_OPINION"): Promise<Record<string, unknown>> {
  // O pin é verificado ANTES de qualquer leitura: sem o sujeito exato a falha é sempre SUBJECT_PIN_REQUIRED (fail-closed).
  const pinned = source === "CONTRACT" ? rc.subjects?.contractId : rc.subjects?.legalOpinionId;
  if (!pinned) {
    const what = source === "CONTRACT" ? "o contrato" : "o parecer";
    throw unavailable(source, "SUBJECT_PIN_REQUIRED", `${SUBJECT_BOUND_SOURCES_2[source]}: informe ${what} EXATO (o servidor não escolhe "o último")`);
  }
  const db = await getDb();
  if (!db) throw unavailable(source, "DB_UNAVAILABLE", "persistência indisponível");
  if (source === "CONTRACT") {
    const id = pinned;
    const [ws] = await db.select().from(contractWorkspacesTable)
      .where(and(eq(contractWorkspacesTable.id, id), eq(contractWorkspacesTable.organizationId, rc.organizationId))).limit(1);
    // Contrato de outro órgão é indistinguível de inexistente; contrato de OUTRO processo nunca alimenta este documento.
    if (!ws) throw unavailable(source, "SUBJECT_NOT_FOUND", "contrato inexistente nesta organização");
    if (ws.originProcess !== rc.processId) throw unavailable(source, "SUBJECT_NOT_LINKED", "o contrato informado não pertence a este processo");
    const owned = new Set<string>(CONTRACT_CANONICAL_PATHS);
    const data: Record<string, unknown> = {};
    const has = (path: string) => declares(rc.catalog, "CONTRACT", path);
    const n = contractNumberParts(ws.contractNumber ?? "");
    if (has("numero") && n.numero) data["numero"] = n.numero;
    if (has("ano") && n.ano) data["ano"] = n.ano;
    if (has("contratado.razaoSocial") && ws.contractor.trim()) setNestedIfAbsent(data, "contratado.razaoSocial", ws.contractor.trim());
    const cents = Math.round(Number(ws.value) * 100);
    if (has("valorTotal") && Number.isSafeInteger(cents) && cents > 0) data["valorTotal"] = cents;
    // Frente B — instrumento EXATO (aditivo/apostilamento) do MESMO contrato e órgão; sua sequência é canônica (nunca digitada).
    const instrument = await pinnedInstrument(rc, ws.id);
    if (instrument) {
      owned.add("instrumento.sequencia");
      if (has("instrumento.sequencia")) setNestedIfAbsent(data, "instrumento.sequencia", instrument.sequence);
    }
    const record = await readGovernedRecord(rc.organizationId, "CONTRACT", id, rc.catalog);
    withGoverned("CONTRACT", data, record, owned);
    // O sujeito entra no digest da fonte: trocar o contrato (ou o termo) pinado é SEMPRE mudança de fonte (replay/drift detectáveis).
    // Sem instrumento pinado o digest é byte a byte o anterior.
    data["sujeito"] = instrument ? { contrato: ws.id, [instrument.key]: instrument.id } : { contrato: ws.id };
    return data;
  }
  const id = pinned;
  const [op] = await db.select().from(legalOpinionWorkspacesTable)
    .where(and(eq(legalOpinionWorkspacesTable.id, id), eq(legalOpinionWorkspacesTable.organizationId, rc.organizationId))).limit(1);
  if (!op) throw unavailable(source, "SUBJECT_NOT_FOUND", "parecer inexistente nesta organização");
  let linked = op.referenceProcessId === rc.processId;
  if (!linked && op.referenceProcessId) {
    // Parecer sobre um CONTRATO deste processo (ex.: aditivo): o vínculo é verificado pela linha do contrato, no mesmo órgão.
    const [c] = await db.select({ originProcess: contractWorkspacesTable.originProcess }).from(contractWorkspacesTable)
      .where(and(eq(contractWorkspacesTable.id, op.referenceProcessId), eq(contractWorkspacesTable.organizationId, rc.organizationId))).limit(1);
    linked = c?.originProcess === rc.processId;
  }
  if (!linked) throw unavailable(source, "SUBJECT_NOT_LINKED", "o parecer informado não se refere a este processo");
  const data: Record<string, unknown> = {};
  withGoverned("LEGAL_OPINION", data, await readGovernedRecord(rc.organizationId, "LEGAL_OPINION", id, rc.catalog));
  data["sujeito"] = { parecer: op.id };
  return data;
}

/**
 * RELEASE-READINESS-01 (B) — uma informação, um preenchimento: o número do PRÓPRIO DFD é o número canônico do DFD do processo
 * (`LIFECYCLE.dfd.numeroDocumento`, o mesmo que a Pesquisa de Preços e o ETP citam), na Licitação e na Contratação Direta. Só no DFD: em
 * ETP/PP/TR `numeroDocumento` é o número do próprio documento e nunca recebe o do DFD. O canônico prevalece sobre `LIFECYCLE.numeroDocumento`
 * (chave do processo, compartilhada pelos catálogos — não identifica o DFD); sem canônico, nada muda; ausente ⇒ continua ausente.
 */
function withCanonicalDfdNumber(rc: SourceReadContext, data: Record<string, unknown>, record: GovernedRecord | null): Record<string, unknown> {
  if (rc.documentKind !== "dfd" || !declares(rc.catalog, "LIFECYCLE", "numeroDocumento")) return data;
  const dfdNumber = canonicalDfdNumber(record);
  if (dfdNumber) data.numeroDocumento = dfdNumber;
  return data;
}

/** Número canônico do DFD do processo (`LIFECYCLE.dfd.numeroDocumento`, registrado uma vez); inválido/vazio ⇒ ausente (nunca inventado). */
function canonicalDfdNumber(record: GovernedRecord | null): string | undefined {
  const v = record?.raw.sections?.LIFECYCLE?.["dfd.numeroDocumento"];
  return typeof v === "string" && v.trim() && v.trim().length <= 120 ? v.trim() : undefined;
}

// ─── Dispatcher v2 ──────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Resolve as fontes pedidas para o catálogo v2. RESULT é omitida (sem autoridade no pré-certame). Qualquer fonte sem backing ou
 * inconsistente lança `TemplateSourceUnavailableError`; fonte sem dado nenhum é omitida (o composer decide pela obrigatoriedade).
 */
export async function resolveSourcesV2(
  rc: SourceReadContext, sources: readonly VariableSource2[],
): Promise<Partial<Record<VariableSource2, CanonicalSourceSnapshot>>> {
  const out: Partial<Record<VariableSource2, CanonicalSourceSnapshot>> = {};
  const memo: Memo = {};
  const put = (source: VariableSource2, data: Record<string, unknown>) => { const d = present(data); if (d) out[source] = { organizationId: rc.organizationId, data: d }; };

  for (const source of [...new Set(sources)].sort()) {
    // DOC-MODELS — fontes de sujeito próprio (ver `SUBJECT_BOUND_SOURCES_2`): só com o sujeito PINADO; sem pin, recusa explícita.
    if (source === "CONTRACT" || source === "LEGAL_OPINION") { put(source, await subjectSource(rc, source)); continue; }
    switch (source) {
      case "PROCESS": {
        // PROMPT 15 — sujeito tipado (registro de identidade; ambíguo/ausente ⇒ indisponível, falha fechada).
        const p = await getContractingSubjectView(rc.organizationId, rc.processId);
        if (!p) throw unavailable("PROCESS", "PROCESS_NOT_FOUND", "processo inexistente nesta organização");
        const disclosure = await disclosureOf(rc, memo);
        const { year, sequence } = processNumberParts(p.processNumber);
        const data = compact({
          ...(await projectedFor(rc, memo, "PROCESS")),
          ...(declares(rc.catalog, "PROCESS", "numeroProcesso") ? { numeroProcesso: sequence } : {}),
          ...(declares(rc.catalog, "PROCESS", "ano") && year ? { ano: year } : {}),
          // O sigilo do orçamento é DERIVADO da decisão de divulgação (nunca digitado): fonte única da verdade.
          ...(declares(rc.catalog, "PROCESS", "orcamentoSigilosoSimNao") && disclosure ? { orcamentoSigilosoSimNao: disclosure === "sigiloso" } : {}),
        });
        // CONTRACTUAL-READINESS-01 (Frente A) — termo pinado: os fatos do termo (`aditivo.*`, `apostila.*`, `decisoes.aditivo*|apostila*`)
        // vêm SÓ do registro do PRÓPRIO instrumento; o registro do processo nunca os alimenta (valor legado lá fica como história, ignorado).
        const instrument = await pinnedInstrumentSubject(rc, memo);
        const skip = new Set(await shadowedPaths(rc, memo, "PROCESS"));
        const instrumentPaths = rc.catalog.vars.filter((v) => v.source === "PROCESS" && instrumentKindOfPath(v.path) !== undefined).map((v) => v.path);
        if (instrument) for (const path of instrumentPaths) { skip.add(path); deleteNested(data, path); }
        // DIRECT-CONTRACT-EXTINCTION-DELTA-01 — contrato de origem Direta: fatos da extinção vêm SÓ do registro da extinção do contrato.
        const extinction = instrument ? null : await pinnedExtinctionSubject(rc, memo);
        const extinctionPaths = rc.catalog.vars.filter((v) => v.source === "PROCESS" && isExtinctionPath(v.path)).map((v) => v.path);
        const extinctionRecord = extinction ? await readGovernedRecord(rc.organizationId, "INSTRUMENT", extinction.subjectId, rc.catalog) : null;
        const extinctionSection = Object.fromEntries(Object.entries(extinctionRecord?.payload.sections.PROCESS ?? {}).filter(([path]) => extinctionPaths.includes(path)));
        // Fatos da extinção (`extincao.*`, `decisoes.extincao*`) vêm SÓ do registro da extinção; a designação do gestor usa o registro do contrato
        // quando houver e, senão, a já declarada no processo (ex.: parâmetro do TR da Direta) — uma informação, um preenchimento.
        if (extinction) for (const path of extinctionPaths) { if (path !== "gestorContrato" || path in extinctionSection) { skip.add(path); deleteNested(data, path); } }
        // DIRECT-CONTRACT-MODEL-ADOPTION-01 — minuta contratual de origem Direta: os fatos pós-ratificação do contrato (gestor/fiscal, reajuste, garantia, ato e
        // resumo de origem) vêm do registro `<contrato>:contract` QUANDO registrados; o que o registro da minuta não traz continua vindo do registro do processo
        // (instrução da Direta) — nunca inventado, nunca duplicado. Valor do contrato prevalece sobre o do processo SÓ onde existe.
        const minute = instrument || extinction ? null : await pinnedContractMinuteSubject(rc, memo);
        const minuteRecord = minute ? await readGovernedRecord(rc.organizationId, "INSTRUMENT", minute.subjectId, rc.catalog) : null;
        const minuteSection = Object.fromEntries(Object.entries(minuteRecord?.payload.sections.PROCESS ?? {})
          .filter(([path]) => isContractMinutePath(path) && rc.catalog.vars.some((v) => v.source === "PROCESS" && v.path === path)));
        for (const path of Object.keys(minuteSection)) { skip.add(path); deleteNested(data, path); }
        // DOMAIN-ORIGIN-INTEGRITY-01 — origem registrada no processo que contradiz o tipo canônico dele (legado) nunca escolhe o ramo do documento: fica
        // pendente, e a pessoa a registra no lugar próprio. O registro histórico não é alterado.
        const processRecord = await processRecordOf(rc, memo);
        if (contradictsCanonicalOrigin(p.kind, processRecord?.payload.sections.PROCESS?.[CONTRACT_ORIGIN_PATH])) skip.add(CONTRACT_ORIGIN_PATH);
        // DIRECT-FORM-INTEGRITY-01 — idem para a forma (dispensa/inexigibilidade): a contraditória não entra no documento, venha do processo ou do contrato.
        for (const path of contradictoryDirectFormPaths(p, processRecord?.payload.sections.PROCESS)) skip.add(path);
        for (const path of contradictoryDirectFormPaths(p, minuteSection)) delete minuteSection[path];
        const governed = await govern(rc, memo, source, data, processRecord, skip);
        if (minute) {
          try { applyFieldsToData(governed, minuteSection); } catch (e) { throw unavailable(source, "GOVERNED_FIELD_CONFLICT", e instanceof Error ? e.message : "conflito de campos governados"); }
          // A fonte EFETIVA entra no snapshot (digest do M1/M2): a minuta de origem Direta nunca é confundida com a do processo.
          governed["instrumento"] = { minuta: minute.contractId };
        }
        if (extinction) {
          const section = extinctionSection;
          try { applyFieldsToData(governed, section); } catch (e) { throw unavailable(source, "GOVERNED_FIELD_CONFLICT", e instanceof Error ? e.message : "conflito de campos governados"); }
          // A fonte EFETIVA entra no snapshot (digest do M1/M2): extinção de origem Direta nunca é confundida com a do processo.
          governed["instrumento"] = { extincao: extinction.contractId };
        }
        if (instrument) {
          const own = new Set(instrumentPaths.filter((path) => instrumentKindOfPath(path) === instrument.kind));
          const record = await readGovernedRecord(rc.organizationId, "INSTRUMENT", instrument.subjectId, rc.catalog);
          const section = Object.fromEntries(Object.entries(record?.payload.sections.PROCESS ?? {}).filter(([path]) => own.has(path)));
          try { applyFieldsToData(governed, section); } catch (e) { throw unavailable(source, "GOVERNED_FIELD_CONFLICT", e instanceof Error ? e.message : "conflito de campos governados"); }
          // A fonte EFETIVA entra no snapshot (digest do M1/M2): trocar o termo pinado é sempre mudança de fonte, nunca replay.
          governed["instrumento"] = { [instrument.kind]: instrument.id };
        }
        put(source, governed);
        break;
      }
      case "IDENTITY": {
        const { snapshot } = await snapshotInstitutionalIdentity(rc.organizationId);
        const cnpj = snapshot.cnpj ? snapshot.cnpj.replace(/\D/g, "") : undefined;
        const data = compact({
          ...(await projectedFor(rc, memo, "IDENTITY")),
          ...(declares(rc.catalog, "IDENTITY", "municipioNome") ? { municipioNome: snapshot.municipio } : {}),
          ...(declares(rc.catalog, "IDENTITY", "municipioCnpj") ? { municipioCnpj: cnpj } : {}),
          ...(declares(rc.catalog, "IDENTITY", "municipioEndereco") ? { municipioEndereco: snapshot.address } : {}),
          ...(declares(rc.catalog, "IDENTITY", "municipioTelefone") ? { municipioTelefone: snapshot.phone } : {}),
          ...(declares(rc.catalog, "IDENTITY", "municipioSite") ? { municipioSite: snapshot.website } : {}),
        });
        put(source, await govern(rc, memo, source, data, await orgRecordOf(rc, memo), await shadowedPaths(rc, memo, "IDENTITY")));
        break;
      }
      case "POLICY": {
        const org = await orgRecordOf(rc, memo);
        const data = await govern(rc, memo, source, {}, org);
        // Impressão digital do Perfil (papéis/padrões): troca de ocupante/padrão entre M1 e emissão ⇒ SOURCE_CHANGED.
        const fp = profileFingerprint(org);
        if (fp) data["perfilLicitacoes"] = fp;
        put(source, data);
        break;
      }
      case "TR": {
        const data = await projectedFor(rc, memo, "TR");
        // Frente C — citação em linha do TR (ou documento de definição do objeto) OFICIAL exato: a mesma identidade do pin validado
        // (id + versão + hash + título); sem pin ⇒ ausente (falha fechada). Mesmo padrão de DFD/ETP/Pesquisa.
        const pin = rc.official?.TR;
        if (pin && declares(rc.catalog, "TR", "referencia")) {
          data.referencia = { documentId: pin.documentId, lineageId: pin.lineageId, version: pin.version, contentHash: pin.contentHash, title: pin.title };
        }
        put(source, await govern(rc, memo, source, data, await processRecordOf(rc, memo), await shadowedPaths(rc, memo, "TR")));
        break;
      }
      case "CERTAME_CONFIG": put(source, await govern(rc, memo, source, {}, await processRecordOf(rc, memo))); break;
      case "ITEMS": {
        const record = await processRecordOf(rc, memo);
        const rows = await itemRows(rc, await disclosureOf(rc, memo), record?.payload.participation, async () => (await reuseOf(rc, memo)).mei.state === "OK");
        const data = await govern(rc, memo, source, declares(rc.catalog, "ITEMS", "quadroItensContratacao") ? { quadroItensContratacao: rows } : {}, record);
        put(source, data);
        break;
      }
      case "BUDGET": {
        const disclosure = await disclosureOf(rc, memo);
        const data: Record<string, unknown> = {};
        // SIGILOSO (ou sem decisão) nunca expõe valor: a chave simplesmente não existe (nem no digest do manifest).
        if (disclosure === "publico" && declares(rc.catalog, "BUDGET", "valorEstimado")) {
          const ctx = await resolveProcurementContext({ organizationId: rc.organizationId, processId: rc.processId }).catch(() => {
            throw unavailable("BUDGET", "PROCESS_NOT_FOUND", "processo inexistente nesta organização");
          });
          const { priceContext } = ctx;
          if (priceContext.complete && priceContext.estimatedTotalCents !== null) data.valorEstimado = priceContext.estimatedTotalCents;
        }
        put(source, await govern(rc, memo, source, data, await processRecordOf(rc, memo)));
        break;
      }
      case "NORMATIVE": {
        // Gate: reference set GOVERNADO, ativo, aprovado e íntegro para a data. Sem ele a fonte NÃO existe (falha fechada).
        let set;
        try { set = (await resolveActiveReferenceSet(rc.asOfDate)).set; } catch (err) {
          throw unavailable("NORMATIVE", (err as { code?: string }).code ?? "REFERENCE_SET_UNAVAILABLE", "não há reference set normativo ativo, aprovado e íntegro para a data");
        }
        const data = await govern(rc, memo, source, {
          referenceSet: { version: set.version, contentHash: set.contentHash, approvedReferenceHash: set.approvedReferenceHash, effectiveFrom: set.effectiveFrom, ...(set.effectiveTo ? { effectiveTo: set.effectiveTo } : {}) },
        }, await processRecordOf(rc, memo));
        put(source, data);
        break;
      }
      case "LIFECYCLE": {
        const db = await getDb();
        if (!db) throw unavailable("LIFECYCLE", "DB_UNAVAILABLE", "banco indisponível");
        const rows = await db.select({
          generationNo: procurementProcessesTable.generationNo, lifecycleState: procurementProcessesTable.lifecycleState, lifecycleRevision: procurementProcessesTable.lifecycleRevision,
        }).from(procurementProcessesTable).where(and(eq(procurementProcessesTable.id, rc.processId), eq(procurementProcessesTable.organizationId, rc.organizationId))).limit(1);
        if (rows.length !== 1) {
          // Frente C — workspace da Contratação Direta: não há máquina de ciclo da Licitação ⇒ nenhuma projeção `ciclo` (nunca
          // traduzida/inventada); valem só os campos governados do próprio sujeito. Outro órgão/inexistente ⇒ PROCESS_NOT_FOUND.
          const subject = await getContractingSubjectView(rc.organizationId, rc.processId);
          if (subject?.kind !== "direta") throw unavailable("LIFECYCLE", "PROCESS_NOT_FOUND", "processo inexistente nesta organização");
          const directRecord = await processRecordOf(rc, memo);
          put(source, withCanonicalDfdNumber(rc, await govern(rc, memo, source, {}, directRecord), directRecord));
          break;
        }
        const r = rows[0];
        const record = await processRecordOf(rc, memo);
        const data = await govern(rc, memo, source, { ciclo: { estado: r.lifecycleState, geracao: r.generationNo, revisao: r.lifecycleRevision } }, record);
        // RELEASE-READINESS-01 (B) — uma informação, um preenchimento: o número do PRÓPRIO DFD é o número canônico do DFD do processo
        // (`LIFECYCLE.dfd.numeroDocumento`, o mesmo que a Pesquisa de Preços e o ETP citam). Só no DFD: em ETP/PP/TR `numeroDocumento` é
        // o número do próprio documento e nunca recebe o do DFD. Valor próprio já registrado prevalece; ausente ⇒ continua ausente.
        if (rc.documentKind === "dfd" && declares(rc.catalog, "LIFECYCLE", "numeroDocumento") && data.numeroDocumento === undefined) {
          const dfdNumber = canonicalDfdNumber(record);
          if (dfdNumber) data.numeroDocumento = dfdNumber;
        }
        put(source, data);
        break;
      }
      case "PRICE_RESEARCH": {
        // DOC-MODELS — pesquisa de preços como FONTE (reuso dos Itens canônicos + preço de referência GOVERNADO de cada item; nenhuma
        // tabela paralela de preço). Sigiloso/sem decisão ⇒ nenhum valor; preço bloqueado (demonstrativo/ambíguo/sem lineage) ⇒ pendência.
        const disclosure = await disclosureOf(rc, memo);
        const data: Record<string, unknown> = {};
        if (declares(rc.catalog, "PRICE_RESEARCH", "quadroPesquisaPrecos")) data.quadroPesquisaPrecos = await priceResearchRows(rc, disclosure);
        // Citação do Relatório de Pesquisa de Preços OFICIAL exato (pin validado); sem pin ⇒ ausente (falha fechada).
        const pin = rc.official?.PESQUISA;
        if (pin && declares(rc.catalog, "PRICE_RESEARCH", "referencia")) {
          data.referencia = { documentId: pin.documentId, lineageId: pin.lineageId, version: pin.version, contentHash: pin.contentHash, title: pin.title };
        }
        put(source, await govern(rc, memo, source, data, await processRecordOf(rc, memo)));
        break;
      }
      case "RESULT": break; // sem autoridade: omitida (nunca inventada)
      case "PARAMS": throw unavailable("PARAMS", "UNSUPPORTED_IN_V2", "PARAMS não existe no catálogo v2: cada variável aponta para a fonte real");
      case "DFD": case "ETP": {
        // Documentos oficiais entram por docRef/pin, não por dados. DOC-MODELS: a citação em linha (`referencia`, document_ref) é a
        // identidade do MESMO documento oficial exato já validado pelo pin (id + versão + hash + título); sem pin ⇒ ausente (falha fechada).
        const pin = rc.official?.[source];
        if (pin && declares(rc.catalog, source, "referencia")) {
          put(source, { referencia: { documentId: pin.documentId, lineageId: pin.lineageId, version: pin.version, contentHash: pin.contentHash, title: pin.title } });
        }
        break;
      }
      default: throw unavailable(String(source), "UNKNOWN_SOURCE", "fonte fora do contrato");
    }
  }
  if (!rc.includeDraftFacts || !rc.documentKind) return out;
  const facts = await loadDraftFacts({ organizationId: rc.organizationId, subjectId: rc.processId, documentKind: rc.documentKind, catalog: rc.catalog, ...(rc.subjects ? { subjects: rc.subjects } : {}) });
  return withDraftFacts(rc.organizationId, rc.catalog, out, sources, [...facts, ...(memo.suggestions ?? [])], new Set(rc.includeDraftFacts));
}

export type { GovernedPayload };
