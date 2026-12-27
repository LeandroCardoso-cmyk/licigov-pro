/**
 * LG-OVERNIGHT-C3-FAST-DOMAINS-01 — leitura dos dados JÁ registrados que os modelos da Contratação Direta e dos contratos pedem de novo.
 *
 * Só LEITURA, tenant-scoped. Carrega os registros existentes (escolha do contratado, proposta, justificativa do preço, linha do contrato, instrumentos
 * formalizados, itens da contratação), entrega ao domínio puro (`domain/registeredFacts`) e devolve sugestões com a origem de cada uma. A gravação
 * continua exclusivamente nas rotas governadas existentes (`institutionalTemplates.governed.record*`: RBAC, CAS, idempotência e ledger): nada é
 * gravado, escolhido ou aprovado aqui, e a instrução protegida nunca recebe sugestão.
 */
import { TRPCError } from "@trpc/server";
import { getContractAddendumById, getContractApostilleById, getContractWorkspace, listContractAddenda, listContractApostilles } from "../db/contractWorkspace";
import { getDirectProcurementWorkspace, getPriceJustification, listProposalCollections } from "../db/directProcurement";
import { getCurrentDecision, listDecisions } from "../db/institutionalDecisions";
import { getLatestEmittedByOrigin } from "../db/officialDocuments";
import { getContractingSubjectView } from "../db/contractingSubject";
import { APOSTILLE_FORMALIZATION_SUBJECT, apostilleFormalizationSubjectId } from "../domain/contractLifecycle";
import { extinctionTermEligibility, type ContractWorkspace } from "../domain/contractWorkspace";
import { isCatalogV2 } from "../domain/institutionalTemplates/astVersions";
import { ALWAYS_DERIVED } from "../domain/institutionalTemplates/certameAuthority";
import { canonicalProjectedPaths } from "../domain/institutionalTemplates/canonicalProjectionPolicy";
import { contradictoryDirectFormPaths, instrumentKindOfPath, isContractMinutePath, isExtinctionPath } from "../domain/institutionalTemplates/governedSources";
import type { VariableCatalog2, VariableDef2 } from "../domain/institutionalTemplates/variableCatalog2";
import {
  addendumFacts, apostilleFacts, contractAssignmentFacts, contractExtinctionFacts, contractFacts, directContractMinuteFacts, directInstructionFacts, matchRegisteredFacts,
  type ContractItemRecord, type ContractRecords, type FactSuggestion, type PriorInstrument, type RegisteredFact,
} from "../domain/registeredFacts";
import { resolveProcurementContext } from "./canonicalContextService";
import { contractOwnedFieldViews, type InstrumentFieldsSection } from "./contractInstrumentFieldViews";
import { getDirectInstructionState } from "./directInstructionGuard";
import { evaluatePriceReferenceForReuse, getContractorChoice } from "./directProcurementService";
import type { DraftFact, DraftFactQuery } from "./institutionalTemplates/draftFacts";
import { readGovernedRecord, type GovernedRecord } from "./institutionalTemplates/governedFieldsStore";
import { getTemplateCompositionPorts, templateCompositionPortsConfigured } from "./institutionalTemplates/portsRegistry";
import { resolveBoundTemplateForSubject } from "./institutionalTemplates/templateCompositionService";

export interface RegisteredFactsView {
  readonly catalogVersion: string;
  /** CAS do registro que receberá os dados; `null` ⇒ registro ilegível: a tela não oferece gravação. */
  readonly revision: number | null;
  /** Valores já registrados que a gravação da seção substitui: são reenviados junto, registrar uma sugestão nunca apaga os demais. */
  readonly currentFields: Readonly<Record<string, unknown>>;
  readonly suggestions: readonly FactSuggestion[];
}

const sectionOf = (r: GovernedRecord | null | undefined, source: "PROCESS" | "CONTRACT"): Readonly<Record<string, unknown>> => (r?.payload.sections[source] ?? {}) as Readonly<Record<string, unknown>>;
const only = (values: Readonly<Record<string, unknown>>, paths: ReadonlySet<string>): Record<string, unknown> => Object.fromEntries(Object.entries(values).filter(([p]) => paths.has(p)));

/** Caminhos do PROCESSO que o registro de destino aceita — mesmo critério da gravação governada e da captura existente. */
function writableProcessPaths(catalog: VariableCatalog2, target: "process" | "minute" | "extinction"): ReadonlySet<string> {
  const canonical = canonicalProjectedPaths(catalog.vars, "PROCESS");
  return new Set((catalog.vars as readonly VariableDef2[]).filter((v) => v.source === "PROCESS" && !canonical.has(v.path) && !ALWAYS_DERIVED(v.name)
    && (target === "minute" ? isContractMinutePath(v.path) : target === "extinction" ? isExtinctionPath(v.path) : instrumentKindOfPath(v.path) === undefined)).map((v) => v.path));
}

/** Registros da Contratação Direta lidos uma vez, para a sugestão e para a primeira minuta. */
async function loadDirectInstructionFacts(organizationId: number, ws: NonNullable<Awaited<ReturnType<typeof getDirectProcurementWorkspace>>>): Promise<{ facts: RegisteredFact[]; priceSupported: boolean }> {
  const [choice, proposals, price, etp] = await Promise.all([
    getContractorChoice(ws.id, organizationId), listProposalCollections(ws.id, organizationId), getPriceJustification(ws.id, organizationId),
    getLatestEmittedByOrigin(organizationId, "contratacao_direta", ws.id, "etp"),
  ]);
  const reuse = await evaluatePriceReferenceForReuse(ws.id, organizationId, price);
  const facts = directInstructionFacts({
    procurementType: ws.procurementType, legalBasis: ws.legalBasis ?? "", choice, proposals,
    price: price ? { justification: price.justification, referenceValue: reuse.value } : null, etpEmitted: etp !== null,
  });
  // O domínio só compara com proposta escolhida e referência ainda válida: `false` = comparada e não superior ao estimado. Se a escolha já foi
  // refeita, a justificativa pode falar da proposta anterior: sem vínculo entre as duas, ela espera a conferência da pessoa.
  return { facts, priceSupported: choice?.version === 1 && facts.some((f) => f.path === "decisoes.precoAcimaEstimado" && f.value === false) };
}

/** Instrução da Contratação Direta: o que já foi registrado no processo e ainda não está (ou diverge) no registro usado pelo modelo. */
export async function getDirectInstructionFacts(p: { organizationId: number; workspaceId: string; catalog: VariableCatalog2 }): Promise<RegisteredFactsView | null> {
  const [state, ws] = await Promise.all([getDirectInstructionState(p.organizationId, p.workspaceId), getDirectProcurementWorkspace(p.workspaceId, p.organizationId)]);
  // Instrução protegida ou histórica: a decisão já examinou estes dados; nada é sugerido nem poderia ser gravado.
  if (!ws || !state?.materialEditable) return null;
  const [{ facts }, record] = await Promise.all([
    loadDirectInstructionFacts(p.organizationId, ws),
    readGovernedRecord(p.organizationId, "PROCESS", ws.id, p.catalog).catch(() => undefined),
  ]);
  const writable = writableProcessPaths(p.catalog, "process");
  const currentFields = only(sectionOf(record, "PROCESS"), writable);
  return {
    catalogVersion: p.catalog.version, revision: record === undefined ? null : record?.revision ?? 0, currentFields,
    suggestions: record === undefined ? [] : matchRegisteredFacts({ vars: p.catalog.vars as readonly VariableDef2[], facts: facts.filter((f) => writable.has(f.path)), current: { PROCESS: currentFields } }),
  };
}

export const contractRecordsOf = (ws: ContractWorkspace): ContractRecords => ({
  originType: ws.originType, contractNumber: ws.contractNumber ?? "", contractor: ws.contractor ?? "", value: Number(ws.value) || 0, term: ws.term ?? "",
  manager: ws.manager ?? "", inspector: ws.inspector ?? "",
});

/** Instrumentos FORMALIZADOS do contrato (aditivo finalizado; apostilamento com ato registrado). `except` exclui o próprio termo; conta a formalização, não a numeração. */
export async function formalizedInstruments(organizationId: number, contractId: string, except?: { kind: PriorInstrument["kind"]; sequence: number }): Promise<PriorInstrument[]> {
  const [addenda, apostilles] = await Promise.all([listContractAddenda(contractId, organizationId), listContractApostilles(contractId, organizationId)]);
  const acts = await Promise.all(apostilles.map(async (a) => ({ a, act: (await listDecisions(organizationId, APOSTILLE_FORMALIZATION_SUBJECT, apostilleFormalizationSubjectId(contractId, a.id))).at(-1) })));
  const all: PriorInstrument[] = [
    ...addenda.filter((a) => a.status === "finalizado").map((a) => ({ kind: "aditivo" as const, sequence: a.sequence, subtype: a.addendumType, newValue: a.newValue, newTerm: a.newTerm ?? "", reference: a.documentReference, formalizedAt: a.updatedAt })),
    ...acts.flatMap(({ a, act }) => (act ? [{ kind: "apostilamento" as const, sequence: a.sequence, subtype: a.kind, newValue: a.newValue, newTerm: "", reference: act.basisReference, formalizedAt: act.decidedAt }] : [])),
  ];
  return except ? all.filter((x) => x.kind !== except.kind || x.sequence !== except.sequence) : all;
}

async function contractItems(organizationId: number, processId: string): Promise<ContractItemRecord[]> {
  const ctx = await resolveProcurementContext({ organizationId, processId });
  return ctx.items.map((i) => ({ description: i.description.value ?? "", unit: i.unit.value ?? "", quantity: i.plannedQuantity.value ?? null }));
}

/** Fatos do contrato (fonte CONTRACT) reutilizados pela minuta e pelos termos. */
export async function loadContractFacts(organizationId: number, ws: ContractWorkspace, prior: readonly PriorInstrument[], opts: { withItems: boolean }): Promise<RegisteredFact[]> {
  const direct = ws.originType === "contratacao_direta" && ws.originProcess ? await getContractorChoice(ws.originProcess, organizationId).catch(() => null) : null;
  const items = opts.withItems && ws.originProcess ? await contractItems(organizationId, ws.originProcess).catch(() => []) : [];
  return contractFacts({
    contract: contractRecordsOf(ws), prior, items,
    directContractor: direct ? { name: direct.contractorName, document: direct.contractorDocument, origin: `Razão da escolha do contratado — versão ${direct.version}` } : null,
  });
}

/** Apostilamento de gestor criado e ainda sem ato: o nome do contrato já mudou, mas não há formalização que o sustente. */
async function hasPendingManagerChange(organizationId: number, contractId: string, prior: readonly PriorInstrument[]): Promise<boolean> {
  return (await listContractApostilles(contractId, organizationId)).some((a) => a.kind === "gestor" && !prior.some((x) => x.kind === "apostilamento" && x.sequence === a.sequence));
}

/** Fatos próprios da minuta de contrato originado da Contratação Direta. */
async function loadDirectMinuteFacts(organizationId: number, ws: ContractWorkspace): Promise<RegisteredFact[]> {
  const [origin, instruction, ratification] = await Promise.all([
    getDirectProcurementWorkspace(ws.originProcess, organizationId), getDirectInstructionState(organizationId, ws.originProcess),
    getCurrentDecision(null, organizationId, "direct_procurement.ratification", ws.originProcess),
  ]);
  return directContractMinuteFacts({
    contract: contractRecordsOf(ws), procurementType: origin?.procurementType ?? "", processNumber: origin?.processNumber ?? "", legalBasis: origin?.legalBasis ?? "",
    ratification: instruction?.ratificationApplies && ratification?.outcome === "ratificado" ? { decidedAt: ratification.decidedAt, basisReference: ratification.basisReference } : null,
  });
}

export type ContractFieldsState =
  | { readonly status: "UNAVAILABLE"; readonly reason: string }
  | {
    readonly status: "READY"; readonly contractId: string; readonly catalogVersion: string;
    /** Dados do CONTRATO (registro do contrato) que o modelo pede, com sugestão quando o dado já existe no sistema. */
    readonly contract: InstrumentFieldsSection;
    readonly facts: Readonly<Record<string, unknown>>;
    /** Origem Direta: fatos da minuta/extinção já registrados (registro próprio do contrato). `null` = não se aplica. */
    readonly registered: (RegisteredFactsView & { readonly target: "contract_minute" | "contract_extinction" }) | null;
  };

/** Estado dos dados do contrato para a minuta contratual ou o termo de extinção — mesmo modelo que a composição resolveria agora. */
export async function getContractFieldsState(p: { organizationId: number; contractId: string; kind: "contrato" | "rescisao" }): Promise<ContractFieldsState> {
  const ws = await getContractWorkspace(p.contractId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  if (!ws.originProcess || (ws.originType !== "processo_licitatorio" && ws.originType !== "contratacao_direta")) return { status: "UNAVAILABLE", reason: "Contrato sem processo de origem no sistema: o modelo por natureza não se aplica." };
  if (p.kind === "contrato" && ws.status !== "minuta") return { status: "UNAVAILABLE", reason: "O contrato já não está em minuta." };
  if (p.kind === "rescisao" && !extinctionTermEligibility(ws.status).eligible) return { status: "UNAVAILABLE", reason: extinctionTermEligibility(ws.status).reason ?? "O contrato não admite o termo de extinção na situação atual." };
  if (!templateCompositionPortsConfigured()) return { status: "UNAVAILABLE", reason: "Modelos institucionais indisponíveis neste ambiente." };
  const ports = getTemplateCompositionPorts();
  let bound: Awaited<ReturnType<typeof resolveBoundTemplateForSubject>>;
  try {
    bound = await resolveBoundTemplateForSubject(ports, p.organizationId, ws.originProcess, p.kind === "rescisao" ? "extincao" : "contrato");
  } catch (e) {
    if (e instanceof TRPCError && e.code === "INTERNAL_SERVER_ERROR") throw e;
    return { status: "UNAVAILABLE", reason: e instanceof Error ? e.message : "modelo do contrato indisponível" };
  }
  if (!isCatalogV2(bound.catalog)) return { status: "UNAVAILABLE", reason: `o modelo vinculado (${bound.catalog.version}) não declara campos por fonte (tpl-catalog/2)` };
  const catalog = bound.catalog;
  const vars = catalog.vars as readonly VariableDef2[];
  const direct = ws.originType === "contratacao_direta";
  const target = p.kind === "rescisao" ? "contract_extinction" as const : "contract_minute" as const;
  const [contractRecord, prior, processRecord, ownRecord] = await Promise.all([
    readGovernedRecord(p.organizationId, "CONTRACT", ws.id, catalog),
    formalizedInstruments(p.organizationId, ws.id),
    readGovernedRecord(p.organizationId, "PROCESS", ws.originProcess, catalog).catch(() => null),
    direct ? readGovernedRecord(p.organizationId, "INSTRUMENT", `${ws.id}:${target === "contract_extinction" ? "extinction" : "contract"}`, catalog).catch(() => undefined) : Promise.resolve(null),
  ]);
  const cValues = sectionOf(contractRecord, "CONTRACT");
  const wantsItems = vars.some((v) => v.source === "CONTRACT" && v.path === "itensContratados") && cValues["itensContratados"] === undefined;
  const cSuggestions = matchRegisteredFacts({ vars, facts: await loadContractFacts(p.organizationId, ws, prior, { withItems: wantsItems }), current: { CONTRACT: cValues }, includeConditional: true });
  const { fields, facts } = contractOwnedFieldViews(catalog, cValues, cSuggestions);

  let registered: Extract<ContractFieldsState, { status: "READY" }>["registered"] = null;
  if (direct && ownRecord !== undefined) {
    const origin = await getContractingSubjectView(p.organizationId, ws.originProcess);
    const managerChangePending = target === "contract_extinction" && await hasPendingManagerChange(p.organizationId, ws.id, prior);
    const writable = writableProcessPaths(catalog, target === "contract_extinction" ? "extinction" : "minute");
    const currentFields = only(sectionOf(ownRecord, "PROCESS"), writable);
    const own = target === "contract_extinction" ? contractExtinctionFacts(contractRecordsOf(ws), managerChangePending) : await loadDirectMinuteFacts(p.organizationId, ws);
    // O que a instrução já traz também vale na composição (exceto forma contraditória, que ela ignora): não é pedido de novo.
    const inherited = only(sectionOf(processRecord, "PROCESS"), writable);
    for (const path of origin ? contradictoryDirectFormPaths(origin, inherited) : []) delete inherited[path];
    registered = {
      target, catalogVersion: catalog.version, revision: ownRecord?.revision ?? 0, currentFields,
      suggestions: matchRegisteredFacts({ vars, facts: own.filter((f) => writable.has(f.path)), current: { PROCESS: { ...inherited, ...currentFields } } }),
    };
  }
  return {
    status: "READY", contractId: ws.id, catalogVersion: catalog.version, facts, registered,
    contract: { revision: contractRecord?.revision ?? 0, fields, pendingRequired: fields.filter((f) => f.status === "PENDING").length },
  };
}

// ─── Primeira minuta ──────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Só a transcrição do que uma pessoa registrou entra sozinha na minuta. Conta feita pelo sistema e dado com ressalva de conferência (`note`)
 * continuam como sugestão na tela; decisão nunca entra (o gancho também a descarta). Texto com CPF também espera a escolha da pessoa.
 */
const CPF_IN_TEXT = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/;
const transcribed = (facts: readonly RegisteredFact[]): DraftFact[] =>
  facts.filter((f) => f.nature === "REGISTRADO" && !f.note && !f.path.startsWith("decisoes.") && (typeof f.value === "number" || !CPF_IN_TEXT.test(JSON.stringify(f.value)))).map(({ source, path, value, origin }) => ({ source, path, value, origin }));

/**
 * Campo que uma pessoa já registrou nunca é preenchido por aqui: se a leitura o descartou (ex.: forma que contradiz o tipo da contratação), a
 * minuta mostra a pendência e a correção é da pessoa. Registro ilegível ⇒ nenhum fato.
 */
async function withoutRecorded(q: DraftFactQuery, facts: readonly DraftFact[], subjects: readonly (readonly ["PROCESS" | "INSTRUMENT", string])[]): Promise<readonly DraftFact[]> {
  const records = await Promise.all(subjects.map(([scope, id]) => readGovernedRecord(q.organizationId, scope, id, q.catalog).catch(() => undefined)));
  if (records.includes(undefined)) return [];
  const taken = new Set(records.flatMap((r) => Object.keys(sectionOf(r, "PROCESS"))));
  return facts.filter((f) => f.source !== "PROCESS" || !taken.has(f.path));
}

/**
 * Fatos que a primeira minuta da Contratação Direta, do contrato, dos termos e da extinção já pode trazer. Só leitura, restrita ao órgão e ao
 * sujeito que a composição fixou: contrato de outro processo ou termo de outro contrato ⇒ nenhum fato.
 */
export async function registeredDraftFacts(q: DraftFactQuery): Promise<readonly DraftFact[]> {
  if (q.documentKind === "contr_direta") {
    const ws = await getDirectProcurementWorkspace(q.subjectId, q.organizationId);
    if (!ws) return [];
    const { facts, priceSupported } = await loadDirectInstructionFacts(q.organizationId, ws);
    // CPF não entra sozinho no documento: a exibição de dado de pessoa física é escolha de quem registra.
    const personal = (f: DraftFact) => f.path === "cd.contratadoDocumento" && String(f.value).replace(/\D/g, "").length !== 14;
    // O modelo usa a justificativa para afirmar que o preço é compatível com o estimado: sem essa comparação feita, ela fica como sugestão.
    return withoutRecorded(q, transcribed(facts).filter((f) => !personal(f) && (priceSupported || f.path !== "cd.justificativaPreco")), [["PROCESS", ws.id]]);
  }
  const { contractId, addendumId, apostilleId } = q.subjects ?? {};
  if (!contractId || !["contrato", "extincao", "aditivo", "apostilamento"].includes(q.documentKind)) return [];
  const ws = await getContractWorkspace(contractId, q.organizationId);
  if (!ws || ws.originProcess !== q.subjectId) return [];

  if (q.documentKind === "aditivo") {
    const row = addendumId ? await getContractAddendumById(addendumId, ws.id, q.organizationId) : null;
    if (!row || row.status === "finalizado") return [];
    const [prior, own, contract] = await Promise.all([
      formalizedInstruments(q.organizationId, ws.id, { kind: "aditivo", sequence: row.sequence }),
      readGovernedRecord(q.organizationId, "INSTRUMENT", `${ws.id}:addendum:${row.id}`, q.catalog), readGovernedRecord(q.organizationId, "CONTRACT", ws.id, q.catalog),
    ]);
    return transcribed([
      ...addendumFacts({ contract: contractRecordsOf(ws), prior, addendum: { ...row, newTerm: row.newTerm ?? "", justification: row.justification ?? "" }, recorded: { instrument: sectionOf(own, "PROCESS"), contract: sectionOf(contract, "CONTRACT") } }),
      ...await loadContractFacts(q.organizationId, ws, prior, { withItems: false }),
    ]);
  }
  // Contrato que já saiu da minuta: gestor, fiscal e valores atuais podem vir de alteração posterior, que não pertence ao contrato original.
  if (q.documentKind === "contrato" && ws.status !== "minuta") return [];
  const formalized = await formalizedInstruments(q.organizationId, ws.id);
  if (q.documentKind === "apostilamento") {
    const row = apostilleId ? await getContractApostilleById(apostilleId, ws.id, q.organizationId) : null;
    if (!row || formalized.some((x) => x.kind === "apostilamento" && x.sequence === row.sequence)) return [];
    return transcribed([...apostilleFacts({ apostille: { ...row, description: row.description ?? "" } }), ...await loadContractFacts(q.organizationId, ws, formalized, { withItems: false })]);
  }
  const own = q.documentKind === "extincao"
    ? contractExtinctionFacts(contractRecordsOf(ws), await hasPendingManagerChange(q.organizationId, ws.id, formalized))
    : ws.originType === "contratacao_direta" ? await loadDirectMinuteFacts(q.organizationId, ws) : contractAssignmentFacts(contractRecordsOf(ws));
  const facts = transcribed([...own, ...await loadContractFacts(q.organizationId, ws, formalized, { withItems: false })]);
  return withoutRecorded(q, facts, [["PROCESS", ws.originProcess], ["INSTRUMENT", `${ws.id}:${q.documentKind === "extincao" ? "extinction" : "contract"}`]]);
}
