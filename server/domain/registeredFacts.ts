/**
 * LG-OVERNIGHT-C3-FAST-DOMAINS-01 — FATOS JÁ REGISTRADOS × campos dos modelos (Contratação Direta, contrato, aditivo, apostilamento e extinção).
 *
 * Domínio PURO e determinístico: recebe registros que pessoas JÁ fizeram no sistema (enquadramento, escolha do contratado, proposta, justificativa do
 * preço, linha do contrato, aditivo, apostilamento) e diz quais campos do modelo repetem esse mesmo dado. Regras:
 *  - nada é gravado, escolhido ou concluído aqui: a sugestão só vira dado do documento quando a pessoa confere e registra pela rota governada existente;
 *  - só transcrição literal ou conta verificável (a memória da conta vai em `note`); dado ausente ou ambíguo ⇒ nenhuma sugestão, nunca um valor presumido;
 *  - valor já registrado que difere da origem ⇒ DIVERGENTE: os dois são mostrados e nenhum é substituído;
 *  - justificativa, razão ou decisão que ninguém registrou nunca aparece como sugestão.
 */
import { findHypothesis } from "./directLegalBasisCatalog";
import { extractProposedEndDate } from "./legacyContractContinuity";
import { evaluateCondition2 } from "./institutionalTemplates/conditionalDsl2";
import { formatBRL } from "./money";
import { operationalLabel } from "./institutionalTemplates/operationalLabels";
import { formatValue2, normalizeTableRowsForDraft, normalizeValue2 } from "./institutionalTemplates/valueTypes2";
import type { VariableDef2 } from "./institutionalTemplates/variableCatalog2";

/** De onde vem o valor: transcrição do que foi registrado, ou conta feita só com valores registrados. */
export type FactNature = "REGISTRADO" | "CALCULADO";

export interface RegisteredFact {
  readonly source: "PROCESS" | "CONTRACT";
  readonly path: string;
  /** Valor canônico do catálogo (dinheiro em centavos). Em quadro, a linha pode vir incompleta: o que falta é a pessoa que informa. */
  readonly value: unknown;
  /** Onde a pessoa registrou o dado (ex.: "Proposta escolhida — Fornecedora X"). */
  readonly origin: string;
  readonly nature: FactNature;
  /** Memória da conta ou ressalva de conferência. */
  readonly note?: string;
}

export interface FactSuggestion {
  readonly name: string;
  readonly label: string;
  readonly source: string;
  readonly path: string;
  readonly status: "SUGERIDO" | "DIVERGENTE";
  readonly value: unknown;
  readonly display: string;
  readonly origin: string;
  readonly nature: FactNature;
  readonly note?: string;
  /** Só em DIVERGENTE: o que está registrado no documento hoje. */
  readonly registeredDisplay?: string;
  /** Quadro sugerido com coluna obrigatória em branco: não pode ser registrado sem completar. */
  readonly incomplete?: boolean;
}

const isAbsent = (v: unknown): boolean => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
const clean = (s: string | null | undefined): string => (s ?? "").trim();
/** Reais do banco → centavos inteiros; ausente, zero ou inválido ⇒ `undefined` (zero é "não informado" nestes registros). */
export function reaisToCents(v: number | null | undefined): number | undefined {
  const cents = Math.round(Number(v) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : undefined;
}

/** Texto igual a menos de espaços é o mesmo dado; o resto compara o valor canônico. */
function sameValue(def: VariableDef2, a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : v);
  if (def.type === "table") {
    // Só as células que a origem conhece são comparadas: preço e marca completados pela pessoa não são divergência.
    const known = a as ReadonlyArray<Record<string, unknown>>;
    const current = Array.isArray(b) ? b as ReadonlyArray<Record<string, unknown>> : [];
    return known.length === current.length && known.every((row, i) => Object.entries(row).every(([k, v]) => k === "item" || JSON.stringify(norm(v)) === JSON.stringify(norm(current[i][k]))));
  }
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** Hipóteses da instrução, como a pessoa as lê (o código do catálogo perde a preposição). */
const ENUM_TEXT: Readonly<Record<string, string>> = Object.freeze({
  dispensa_valor: "Dispensa por valor", dispensa_deserta_fracassada: "Dispensa por licitação deserta ou fracassada", dispensa_emergencial: "Dispensa por emergência ou calamidade",
  inexigibilidade_exclusivo: "Inexigibilidade por fornecedor exclusivo", inexigibilidade_artista: "Inexigibilidade para artista consagrado",
  inexigibilidade_notoria_especializacao: "Inexigibilidade por notória especialização", inexigibilidade_imovel: "Inexigibilidade para imóvel",
});

const displayOf = (def: VariableDef2, value: unknown): string =>
  def.type === "table" ? `${(value as unknown[]).length} linha(s)` : def.type === "boolean" ? (value === true ? "Sim" : "Não")
    // Opção do catálogo vem como código ("dispensa_valor"): mostrada em palavras.
    : def.type === "enum" ? ENUM_TEXT[String(value)] ?? String(value).replace(/_/g, " ") : formatValue2(def, value);

/**
 * Confronta os fatos com o que o modelo declara e com o que já está registrado. Fato de campo que o modelo não tem, fora do tipo do catálogo ou de
 * trecho que não se aplica (condição do modelo não satisfeita) é descartado.
 */
export function matchRegisteredFacts(p: {
  readonly vars: readonly VariableDef2[]; readonly facts: readonly RegisteredFact[];
  /** Valores já registrados, por fonte e caminho. */
  readonly current: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** A tela mostra/oculta os trechos condicionais ao vivo: a sugestão acompanha o campo e só aparece com ele. */
  readonly includeConditional?: boolean;
}): FactSuggestion[] {
  const defs = new Map(p.vars.filter((v) => v.type !== "document_ref").map((v) => [`${v.source}|${v.path}`, v] as const));
  const usable = p.facts.flatMap((f) => {
    const def = defs.get(`${f.source}|${f.path}`);
    if (!def || isAbsent(f.value)) return [];
    if (def.type === "table") {
      const t = normalizeTableRowsForDraft(def.columns ?? [], f.value);
      return t.ok ? [{ f, def, value: t.value as unknown, incomplete: t.missing.length > 0 }] : [];
    }
    const n = normalizeValue2(def, f.value);
    return n.ok ? [{ f, def, value: n.value, incomplete: false }] : [];
  });
  // Condições avaliadas com o registrado e, na falta dele, com o que está sendo sugerido (a pessoa registra os dois juntos).
  const known: Record<string, unknown> = {};
  for (const u of usable) known[u.def.name] = u.value;
  for (const v of p.vars) {
    const cur = p.current[v.source]?.[v.path];
    if (!isAbsent(cur)) known[v.name] = cur;
  }
  return usable.flatMap(({ f, def, value, incomplete }): FactSuggestion[] => {
    if (!p.includeConditional && def.requiredWhen && !evaluateCondition2(def.requiredWhen, known).result) return [];
    const cur = p.current[def.source]?.[def.path];
    const base = {
      name: def.name, label: operationalLabel(def), source: def.source, path: def.path, value, display: displayOf(def, value), origin: f.origin, nature: f.nature,
      ...(f.note ? { note: f.note } : {}), ...(incomplete ? { incomplete: true } : {}),
    };
    if (isAbsent(cur)) return [{ ...base, status: "SUGERIDO" }];
    return sameValue(def, value, cur) ? [] : [{ ...base, status: "DIVERGENTE", registeredDisplay: displayOf(def, cur) }];
  });
}

// ─── Contratação Direta: instrução ──────────────────────────────────────────────────────────────────────────────

export const DIRECT_FORM_LABEL: Readonly<Record<string, string>> = Object.freeze({
  dispensa: "Dispensa de licitação", inexigibilidade: "Inexigibilidade de licitação",
});

/**
 * O fundamento cita artigo da OUTRA forma de contratação (art. 74 = inexigibilidade; art. 75 = dispensa)? Vale para qualquer redação, inclusive
 * dispositivo que o catálogo de hipóteses não tem ("Art. 74, caput"): contradição se resolve no enquadramento, nunca é transcrita.
 */
export function contradictoryDirectBasis(procurementType: string, legalBasis: string): boolean {
  const other = procurementType === "dispensa" ? "74" : procurementType === "inexigibilidade" ? "75" : null;
  return other !== null && new RegExp(`\\bart(?:igos?|s)?\\.?\\s*${other}\\b`, "i").test(legalBasis);
}

/** Hipótese do catálogo legal → opção do modelo da instrução. Hipótese sem opção própria (ex.: credenciamento) ⇒ nenhuma sugestão. */
function instructionHypothesis(id: string): string | undefined {
  if (id === "art75-I" || id === "art75-II") return "dispensa_valor";
  if (id === "art75-III") return "dispensa_deserta_fracassada";
  if (id === "art75-VIII") return "dispensa_emergencial";
  if (id === "art74-I") return "inexigibilidade_exclusivo";
  if (id === "art74-II") return "inexigibilidade_artista";
  if (id.startsWith("art74-III-")) return "inexigibilidade_notoria_especializacao";
  if (id === "art74-V") return "inexigibilidade_imovel";
  return undefined;
}

export interface DirectInstructionRecords {
  readonly procurementType: string;
  readonly legalBasis: string;
  /** Razão da escolha do contratado registrada por pessoa (art. 72, VI), na versão vigente. */
  readonly choice: { readonly version: number; readonly contractorName: string; readonly contractorDocument: string | null; readonly selectedProposalId: string | null; readonly reason: string } | null;
  readonly proposals: ReadonlyArray<{ readonly id: string; readonly supplierName: string; readonly supplierDocument: string; readonly proposalValue: number }>;
  /** `referenceValue` = valor de referência ainda REUTILIZÁVEL (reais); suspenso ou desatualizado ⇒ null, e nenhuma comparação é feita. */
  readonly price: { readonly justification: string; readonly referenceValue: number | null } | null;
  /** ETP oficial emitido neste processo. */
  readonly etpEmitted: boolean;
}

export function directInstructionFacts(r: DirectInstructionRecords): RegisteredFact[] {
  const out: RegisteredFact[] = [];
  const add = (path: string, value: unknown, origin: string, extra: { nature?: FactNature; note?: string } = {}) => {
    if (!isAbsent(value)) out.push({ source: "PROCESS", path, value, origin, nature: extra.nature ?? "REGISTRADO", ...(extra.note ? { note: extra.note } : {}) });
  };
  add("cd.formaContratacao", DIRECT_FORM_LABEL[r.procurementType], "Tipo do processo");
  const basis = clean(r.legalBasis);
  if (basis && !contradictoryDirectBasis(r.procurementType, basis)) {
    add("fundamentoContratacaoDireta", basis, "Enquadramento registrado no processo");
    const h = findHypothesis(r.procurementType, basis);
    if (h) {
      add("decisoes.hipoteseContratacaoDireta", instructionHypothesis(h.id), `Enquadramento registrado: ${h.display}`);
      if (h.article === 75 && (h.inciso === "I" || h.inciso === "II")) add("cd.incisoDispensaValor", h.inciso, `Enquadramento registrado: ${h.display}`);
      if (h.article === 74 && h.inciso === "III") add("cd.alineaServicoTecnico", h.alinea, `Enquadramento registrado: ${h.display}`);
    }
  }
  if (r.choice && clean(r.choice.contractorName)) {
    const origin = `Razão da escolha do contratado — versão ${r.choice.version}`;
    add("cd.contratadoRazaoSocial", clean(r.choice.contractorName), origin);
    add("cd.contratadoDocumento", clean(r.choice.contractorDocument), origin);
    add("cd.razaoEscolhaContratado", clean(r.choice.reason), origin);
    // Valor só da proposta que a PESSOA escolheu; sem escolha de proposta, o valor continua a informar.
    const proposal = r.choice.selectedProposalId ? r.proposals.find((x) => x.id === r.choice!.selectedProposalId) : undefined;
    const value = reaisToCents(proposal?.proposalValue);
    if (proposal && value !== undefined) {
      add("cd.valorContratacao", value, `Proposta escolhida — ${proposal.supplierName}`);
      const reference = reaisToCents(r.price?.referenceValue);
      if (reference !== undefined) {
        const above = value > reference;
        const note = `${formatBRL(value)} (proposta) × ${formatBRL(reference)} (valor de referência da justificativa do preço); confira se os dois são valores totais`;
        add("decisoes.precoAcimaEstimado", above, "Comparação entre a proposta escolhida e o valor de referência", { nature: "CALCULADO", note });
        if (above) add("cd.percentualAcimaEstimado", Math.round(((value - reference) / reference) * 10_000) / 100, "Comparação entre a proposta escolhida e o valor de referência", { nature: "CALCULADO", note });
      }
    }
  }
  add("cd.justificativaPreco", clean(r.price?.justification), "Justificativa do preço registrada no processo");
  if (r.etpEmitted) add("decisoes.etpElaborado", true, "ETP oficial emitido neste processo");
  return out;
}

// ─── Contrato ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ContractRecords {
  readonly originType: string;
  readonly contractNumber: string;
  readonly contractor: string;
  /** Reais. */
  readonly value: number;
  readonly term: string;
  readonly manager: string;
  readonly inspector: string;
}
/** Instrumento já FORMALIZADO do contrato (minuta em elaboração não conta). `newValue` em reais; 0 = valor NÃO INFORMADO (não é "sem alteração"). */
export interface PriorInstrument {
  readonly kind: "aditivo" | "apostilamento"; readonly sequence: number; readonly subtype: string; readonly newValue: number; readonly newTerm: string;
  readonly reference: string;
  /** Quando foi formalizado (ISO, comparável dentro do mesmo tipo): a numeração pode não seguir a ordem da formalização. */
  readonly formalizedAt?: string;
}
/** Tipos que, por natureza, não mexem no valor. Os demais, sem valor informado, deixam o valor vigente DESCONHECIDO. */
const VALUE_NEUTRAL: ReadonlySet<string> = new Set(["prazo", "gestor", "fiscal"]);
const mayAlterValue = (x: PriorInstrument): boolean => reaisToCents(x.newValue) !== undefined || !VALUE_NEUTRAL.has(x.subtype);
export interface ContractItemRecord { readonly description: string; readonly unit: string; readonly quantity: number | null }

const ADDENDUM_SUBTYPE: Readonly<Record<string, string>> = { prazo: "prorrogação de prazo", valor: "alteração de valor", quantitativo: "alteração quantitativa", qualitativo: "alteração qualitativa" };
const APOSTILLE_SUBTYPE: Readonly<Record<string, string>> = { reajuste: "reajuste", gestor: "substituição de gestor", fiscal: "substituição de fiscal", legal: "registro por determinação legal" };
const DURATION_UNIT: Readonly<Record<string, "day" | "month" | "year">> = { dia: "day", dias: "day", mes: "month", mês: "month", meses: "month", ano: "year", anos: "year" };

/** Só o prazo escrito por inteiro como "12 meses" / "12 (doze) meses"; qualquer outro texto fica para a pessoa. */
export function parsePlainDuration(term: string): { amount: number; unit: "day" | "month" | "year" } | undefined {
  const m = /^(\d{1,4})(?:\s*\([^()]{1,60}\))?\s+(dias?|m[eê]s|meses|anos?)$/iu.exec(clean(term));
  const unit = m ? DURATION_UNIT[m[2].toLowerCase()] : undefined;
  const amount = m ? Number(m[1]) : 0;
  return unit && amount > 0 ? { amount, unit } : undefined;
}

const cnpjDigits = (doc: string | null | undefined): string | undefined => {
  const d = (doc ?? "").replace(/\D/g, "");
  return d.length === 14 ? d : undefined;
};
const sameName = (a: string, b: string): boolean => {
  const n = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
  return n(a) !== "" && n(a) === n(b);
};

/**
 * Valor vigente antes do termo: o do último instrumento formalizado que alterou valor. Fica para a pessoa quando algum que pode ter alterado não
 * informa o valor, quando há aditivo e apostila com valor, ou quando a ordem de formalização não segue a numeração.
 */
export function currentContractValue(c: ContractRecords, prior: readonly PriorInstrument[]): { cents: number; origin: string } | undefined {
  const withValue = prior.filter(mayAlterValue);
  if (withValue.length === 0) {
    const cents = reaisToCents(c.value);
    return cents === undefined ? undefined : { cents, origin: "Valor registrado no contrato (nenhum instrumento formalizado alterou o valor)" };
  }
  if (withValue.some((x) => reaisToCents(x.newValue) === undefined) || new Set(withValue.map((x) => x.kind)).size > 1) return undefined;
  const ordered = [...withValue].sort((a, b) => a.sequence - b.sequence);
  if (ordered.some((x, i) => i > 0 && (x.formalizedAt ?? "") < (ordered[i - 1].formalizedAt ?? ""))) return undefined;
  const last = ordered[ordered.length - 1];
  return { cents: reaisToCents(last.newValue)!, origin: `Valor do ${last.kind === "aditivo" ? "termo aditivo" : "apostilamento"} nº ${last.sequence}, já formalizado` };
}

/** Dados do CONTRATO (valem para a minuta e para todos os termos). */
export function contractFacts(p: {
  readonly contract: ContractRecords; readonly prior: readonly PriorInstrument[];
  /** Contratado escolhido na Contratação Direta de origem (nome + documento registrados). */
  readonly directContractor: { readonly name: string; readonly document: string | null; readonly origin: string } | null;
  readonly items: readonly ContractItemRecord[];
}): RegisteredFact[] {
  const { contract: c, prior } = p;
  const out: RegisteredFact[] = [];
  const add = (path: string, value: unknown, origin: string, note?: string, nature: FactNature = "REGISTRADO") => {
    if (!isAbsent(value)) out.push({ source: "CONTRACT", path, value, origin, nature, ...(note ? { note } : {}) });
  };
  // CNPJ só quando o contratado do contrato É o escolhido na origem (mesmo nome): nunca o documento de outro fornecedor.
  if (p.directContractor && sameName(p.directContractor.name, c.contractor)) add("contratado.cnpj", cnpjDigits(p.directContractor.document), p.directContractor.origin);
  add("vigencia.prazo", parsePlainDuration(c.term), "Prazo registrado no contrato");
  if (p.items.length > 0) {
    add("itensContratados", p.items.map((it, i) => ({ item: String(i + 1), descricao: clean(it.description), unidade: clean(it.unit), ...(it.quantity !== null && it.quantity > 0 ? { quantidade: it.quantity } : {}) })),
      "Itens da contratação do processo de origem", "Complete marca/modelo e os preços contratados: o preço estimado da pesquisa não é preço contratado. Confira também as quantidades efetivamente contratadas.");
  }
  const current = currentContractValue(c, prior);
  // Contrato trazido de fora pode ter instrumentos que o sistema desconhece: nesse caso "não há" seria uma afirmação sem lastro.
  const historyKnown = c.originType === "processo_licitatorio" || c.originType === "contratacao_direta";
  if (current) add("valorAtual", current.cents, current.origin, historyKnown ? undefined : "O contrato não nasceu no sistema: confira se houve alteração de valor antes do cadastro.");
  if (prior.length > 0) {
    add("historico.instrumentosAnteriores", prior.map((x) => `${x.kind === "aditivo" ? "Termo Aditivo" : "Apostilamento"} nº ${x.sequence} — ${(x.kind === "aditivo" ? ADDENDUM_SUBTYPE : APOSTILLE_SUBTYPE)[x.subtype] ?? x.subtype}${clean(x.reference) ? ` (${clean(x.reference)})` : ""}`),
      "Instrumentos formalizados neste contrato", `Complete a data de cada um.${historyKnown ? "" : " O contrato não nasceu no sistema: confira se há instrumentos anteriores que não estão registrados aqui."}`);
  } else if (historyKnown) {
    add("historico.instrumentosAnteriores", ["não há"], "Nenhum aditivo ou apostilamento formalizado neste contrato", "Confira se não há instrumento formalizado fora do sistema.");
  }
  // Reequilíbrio, repactuação e reajuste mudam a base: só sem nenhum instrumento que possa ter alterado valor a base é o próprio valor do contrato.
  if (historyKnown && !prior.some(mayAlterValue)) add("historico.valorInicialAtualizado", reaisToCents(c.value), "Valor registrado no contrato", "Sem reajuste, repactuação ou reequilíbrio formalizado: o valor inicial atualizado é o próprio valor do contrato.");
  return out;
}

/** Gestor e fiscal registrados na linha do contrato (qualquer origem). */
export function contractAssignmentFacts(contract: ContractRecords): RegisteredFact[] {
  return ([["gestorContrato", contract.manager, "Gestor"], ["fiscalContrato", contract.inspector, "Fiscal"]] as const)
    .filter(([, name]) => clean(name) !== "").map(([path, name, role]) => ({ source: "PROCESS", path, value: clean(name), origin: `${role} registrado no contrato`, nature: "REGISTRADO" }));
}

/** Fatos da minuta contratual de contrato originado da Contratação Direta (registro próprio do contrato). */
export function directContractMinuteFacts(p: {
  readonly contract: ContractRecords; readonly procurementType: string; readonly processNumber: string; readonly legalBasis: string;
  /** Ratificação vigente e ainda aplicável à instrução. */
  readonly ratification: { readonly decidedAt: string; readonly basisReference: string } | null;
}): RegisteredFact[] {
  const out: RegisteredFact[] = [];
  const add = (path: string, value: unknown, origin: string) => { if (!isAbsent(value)) out.push({ source: "PROCESS", path, value, origin, nature: "REGISTRADO" }); };
  const form = DIRECT_FORM_LABEL[p.procurementType];
  add("decisoes.origemContratacao", "contratacao_direta", "Origem do contrato");
  add("formaContratacaoDireta", form, "Tipo do processo de origem");
  const basis = clean(p.legalBasis);
  if (form && clean(p.processNumber) && !contradictoryDirectBasis(p.procurementType, basis)) {
    add("contrato.origemResumo", `${form} — Processo nº ${clean(p.processNumber)}${basis ? `, ${basis}${/14\.?133/.test(basis) ? "" : ", da Lei nº 14.133/2021"}` : ""}`, "Processo de Contratação Direta de origem");
  }
  if (p.ratification && clean(p.ratification.basisReference)) {
    const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(p.ratification.decidedAt);
    add("contrato.atoAutorizacaoContratacao", `Ratificação da contratação direta — ${clean(p.ratification.basisReference)}${d ? `, de ${d[3]}/${d[2]}/${d[1]}` : ""}`, "Decisão de ratificação registrada");
  }
  return [...out, ...contractAssignmentFacts(p.contract)];
}

/**
 * Extinção: só a designação do gestor já registrada. O apostilamento de gestor atualiza o contrato já na criação: enquanto não é formalizado
 * (`managerChangePending`), o nome registrado ainda não tem ato e não é sugerido. Forma, motivo, fatos, datas e valores são sempre da pessoa.
 */
export function contractExtinctionFacts(contract: ContractRecords, managerChangePending: boolean): RegisteredFact[] {
  return clean(contract.manager) && !managerChangePending ? [{ source: "PROCESS", path: "gestorContrato", value: clean(contract.manager), origin: "Gestor registrado no contrato", nature: "REGISTRADO" }] : [];
}

// ─── Termos: aditivo e apostilamento ─────────────────────────────────────────────────────────────────────────────

/** Rótulo de cada cláusula para a lista de alterações/registros: o termo lista exatamente as cláusulas marcadas. */
export const ADDENDUM_CLAUSE_LABEL: ReadonlyArray<readonly [path: string, label: string]> = [
  ["decisoes.aditivoProrrogacaoVigencia", "prorrogação de prazo"],
  ["decisoes.aditivoAcrescimoQuantitativo", "acréscimo quantitativo"],
  ["decisoes.aditivoSupressaoQuantitativa", "supressão quantitativa"],
  ["decisoes.aditivoAlteracaoQualitativa", "alteração qualitativa"],
  ["decisoes.aditivoReequilibrio", "reequilíbrio econômico-financeiro"],
  ["decisoes.aditivoAlteracaoRegimeFornecimento", "alteração do regime de execução ou do modo de fornecimento"],
  ["decisoes.aditivoAlteracaoFormaPagamento", "alteração da forma de pagamento"],
  ["decisoes.aditivoSubstituicaoGarantia", "substituição da garantia"],
];

export function addendumFacts(p: {
  readonly contract: ContractRecords; readonly prior: readonly PriorInstrument[];
  readonly addendum: { readonly sequence: number; readonly addendumType: string; readonly justification: string; readonly newValue: number; readonly newTerm: string };
  /** Já registrado no próprio termo e no contrato (caminho → valor): prevalece sobre o que o sistema calcularia. */
  readonly recorded: { readonly instrument: Readonly<Record<string, unknown>>; readonly contract: Readonly<Record<string, unknown>> };
}): RegisteredFact[] {
  const { addendum: a } = p;
  const out: RegisteredFact[] = [];
  const add = (path: string, value: unknown, origin: string, note?: string, nature: FactNature = "REGISTRADO") => {
    if (!isAbsent(value)) out.push({ source: "PROCESS", path, value, origin, nature, ...(note ? { note } : {}) });
  };
  const own = `Termo aditivo nº ${a.sequence}`;
  const justification = clean(a.justification);
  const recordedCurrent = p.recorded.contract["valorAtual"];
  // O valor registrado no contrato pode ser de antes do último instrumento formalizado: se difere do que os instrumentos dizem, nenhuma conta é feita
  // (a divergência aparece no próprio campo e a pessoa resolve).
  const known = currentContractValue(p.contract, p.prior)?.cents;
  const before = recordedCurrent === undefined || recordedCurrent === known ? known : undefined;
  const informed = reaisToCents(a.newValue);
  const changesValue = a.addendumType === "valor" || a.addendumType === "quantitativo";
  // Prazo e qualitativo sem novo valor informado: o aditivo registrado não altera valor. Nos demais, valor não informado fica para a pessoa.
  const after = informed ?? (changesValue || before === undefined ? undefined : before);
  if (after !== undefined) add("aditivo.valorAtualizadoPosterior", after, informed !== undefined ? `${own}: novo valor informado` : `${own}: não informa novo valor`, informed === undefined ? "O aditivo registrado não informa novo valor: o valor vigente do contrato é mantido." : undefined);

  const diff = informed !== undefined && before !== undefined ? informed - before : undefined;
  const clauses = new Set<string>();
  if (a.addendumType === "prazo") clauses.add("decisoes.aditivoProrrogacaoVigencia");
  if (a.addendumType === "qualitativo") clauses.add("decisoes.aditivoAlteracaoQualitativa");
  // "Valor" pode ser acréscimo, supressão ou reequilíbrio: enquadrar é decisão da pessoa. "Quantitativo" só com o sinal da diferença.
  if (a.addendumType === "quantitativo" && diff) clauses.add(diff > 0 ? "decisoes.aditivoAcrescimoQuantitativo" : "decisoes.aditivoSupressaoQuantitativa");
  for (const path of clauses) add(path, true, `${own}: tipo ${ADDENDUM_SUBTYPE[a.addendumType]}`);
  // Prorrogar contrato contínuo também gera despesa: só a mudança efetiva de valor permite sugerir o reflexo financeiro.
  if (diff) add("decisoes.aditivoReflexoFinanceiro", true, `${own}: novo valor informado`, `${formatBRL(before!)} antes × ${formatBRL(informed!)} depois`, "CALCULADO");

  const active = ADDENDUM_CLAUSE_LABEL.filter(([path]) => (path in p.recorded.instrument ? p.recorded.instrument[path] === true : clauses.has(path))).map(([, label]) => label);
  // Sentido da alteração quantitativa vem de conta, não do que a pessoa marcou: a lista não pode passar por transcrição.
  const inferred = a.addendumType === "quantitativo" && [...clauses].some((path) => !(path in p.recorded.instrument));
  if (active.length) add("aditivo.listaAlteracoes", active, "Cláusulas marcadas neste termo", undefined, inferred ? "CALCULADO" : "REGISTRADO");

  const isOn = (path: string) => (path in p.recorded.instrument ? p.recorded.instrument[path] === true : clauses.has(path));
  // Reajuste, repactuação ou reequilíbrio formalizado depois do registro muda a base: o percentual fica para a pessoa.
  const base = p.prior.some((x) => mayAlterValue(x) && x.subtype !== "quantitativo" && x.subtype !== "qualitativo") ? undefined : p.recorded.contract["historico.valorInicialAtualizado"];
  if (diff && diff > 0 && isOn("decisoes.aditivoAcrescimoQuantitativo")) {
    add("aditivo.valorAcrescimo", diff, `${own}: novo valor − valor vigente`, `${formatBRL(informed!)} − ${formatBRL(before!)}`, "CALCULADO");
    if (typeof base === "number" && base > 0) add("aditivo.percentualAcrescimo", Math.round((diff / base) * 1_000_000) / 10_000, "Acréscimo ÷ valor inicial atualizado", `${formatBRL(diff)} ÷ ${formatBRL(base)}; não considera acréscimos de termos anteriores`, "CALCULADO");
  }
  if (diff && diff < 0 && isOn("decisoes.aditivoSupressaoQuantitativa")) {
    add("aditivo.valorSupressao", -diff, `${own}: valor vigente − novo valor`, `${formatBRL(before!)} − ${formatBRL(informed!)}`, "CALCULADO");
    if (typeof base === "number" && base > 0) add("aditivo.percentualSupressao", Math.round((-diff / base) * 1_000_000) / 10_000, "Supressão ÷ valor inicial atualizado", `${formatBRL(-diff)} ÷ ${formatBRL(base)}; não considera supressões de termos anteriores`, "CALCULADO");
  }
  const justificationPath = a.addendumType === "qualitativo" ? "aditivo.justificativaQualitativa"
    : a.addendumType === "prazo" ? "aditivo.motivoProrrogacaoEscopo"
    : a.addendumType === "quantitativo" && diff ? (diff > 0 ? "aditivo.justificativaAcrescimo" : "aditivo.justificativaSupressao") : null;
  if (justificationPath) add(justificationPath, justification, `${own}: justificativa registrada`);

  if (a.addendumType === "prazo") {
    add("aditivo.vigenciaPosterior", clean(a.newTerm), `${own}: nova vigência informada`, extractProposedEndDate(a.newTerm) ? undefined : "O registro não traz a data de término: confira se é a vigência total ou só o acréscimo.");
    add("aditivo.dataFimNovoPeriodo", extractProposedEndDate(a.newTerm) ?? undefined, `${own}: novo término informado`);
  } else if (!p.prior.some((x) => clean(x.newTerm) || x.subtype === "prazo")) {
    add("aditivo.vigenciaPosterior", clean(p.contract.term), "Prazo registrado no contrato", "O aditivo registrado não informa nova vigência: a do contrato é mantida.");
  }
  return out;
}

export function apostilleFacts(p: {
  readonly apostille: { readonly sequence: number; readonly kind: string; readonly description: string; readonly newValue: number; readonly newManager?: string; readonly newInspector?: string };
}): RegisteredFact[] {
  const { apostille: a } = p;
  const own = `Apostilamento nº ${a.sequence}`;
  const out: RegisteredFact[] = [];
  if (a.kind === "reajuste") out.push({ source: "PROCESS", path: "decisoes.apostilaReajuste", value: true, origin: `${own}: tipo reajuste`, nature: "REGISTRADO" });
  const value = reaisToCents(a.newValue);
  if (value !== undefined) out.push({ source: "PROCESS", path: "apostila.valorPosterior", value, origin: `${own}: novo valor informado`, nature: "REGISTRADO" });
  // O modelo não tem campo para gestor ou fiscal: a designação registrada no apostilamento entra na lista de registros, sem repetir a descrição.
  const description = clean(a.description).replace(/\s*\n+\s*/g, " ");
  const [role, person] = a.kind === "gestor" ? ["gestor", clean(a.newManager)] : a.kind === "fiscal" ? ["fiscal", clean(a.newInspector)] : ["", ""];
  const assignment = person && !description.toLowerCase().includes(person.toLowerCase()) ? `designação de ${person} como ${role} do contrato` : "";
  const records = [description, assignment].filter(Boolean);
  if (records.length) out.push({ source: "PROCESS", path: "apostila.listaRegistros", value: records, origin: `${own}: ${assignment ? `novo ${role} informado` : "descrição registrada"}`, nature: "REGISTRADO" });
  return out;
}
