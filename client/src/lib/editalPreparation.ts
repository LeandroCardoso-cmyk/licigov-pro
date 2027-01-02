/**
 * Preparação OPERACIONAL do Edital institucional (UI) — ZERO_REENTRY, orientada por exceções. Lógica pura, sem React/rede.
 *
 * O SERVIDOR classifica cada variável do modelo (autoridade canônica, perfil do órgão, projeção do TR, decisão do certame,
 * condicional, pós-homologação) e devolve só o que importa; aqui se converte o que a pessoa digita para o valor CANÔNICO do
 * catálogo (money = centavos, percent = pontos, datas ISO, duração {amount, unit}, lista, tabela), monta a seção COMPLETA (o
 * servidor substitui a seção declarada) e planeja o "Salvar preparação": uma confirmação de UX, várias escritas SEQUENCIAIS pelas
 * autoridades existentes, cada uma com idempotência própria e CAS encadeado. A validação final é sempre do servidor.
 */
import { LICITACOES_PROFILE_PATH } from "@/utils/orgPermissions";
import { withDefinitionLabel, type DefinitionDocumentView } from "./editalTemplateBridge";

/** Espelho da DSL de condições do servidor (`Cond2`). Só para mostrar/ocultar AO VIVO; a autoridade final é o composer. */
export type Cond =
  | { op: "eq" | "ne"; var: string; value: string | number | boolean }
  | { op: "in"; var: string; values: (string | number)[] }
  | { op: "gt" | "gte" | "lt" | "lte"; var: string; value: number }
  | { op: "present" | "absent"; var: string }
  | { op: "and" | "or"; of: Cond[] }
  | { op: "not"; of: Cond };

const isAbsent = (v: unknown): boolean => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

export function evaluateCond(c: Cond, facts: Readonly<Record<string, unknown>>): boolean {
  switch (c.op) {
    case "and": return c.of.map((x) => evaluateCond(x, facts)).every(Boolean);
    case "or": return c.of.map((x) => evaluateCond(x, facts)).some(Boolean);
    case "not": return !evaluateCond(c.of, facts);
    case "present": return !isAbsent(facts[c.var]);
    case "absent": return isAbsent(facts[c.var]);
    case "in": return !isAbsent(facts[c.var]) && c.values.some((v) => v === facts[c.var]);
    case "gt": case "gte": case "lt": case "lte": {
      const o = facts[c.var];
      if (typeof o !== "number" || !Number.isFinite(o)) return false;
      return c.op === "gt" ? o > c.value : c.op === "gte" ? o >= c.value : c.op === "lt" ? o < c.value : o <= c.value;
    }
    case "eq": return !isAbsent(facts[c.var]) && facts[c.var] === c.value;
    case "ne": return !(!isAbsent(facts[c.var]) && facts[c.var] === c.value);
  }
}

export interface PrepColumn { key: string; type: string; label: string; required: boolean }
export type FieldStatus =
  | "AUTO" | "ORG_REUSED" | "DECIDED" | "PENDING" | "OPTIONAL" | "AWAITING" | "UPSTREAM" | "ORG_DEFAULT" | "PENDING_TR" | "PROFILE_INCOMPLETE"
  | "PENDING_SOURCE" | "CANONICAL_UNRESOLVED" | "HIDDEN_CONDITIONAL" | "HIDDEN_POST_AWARD"
  /** Dado de PUBLICAÇÃO diferido ainda sem valor: nunca decisão pendente nem bloqueio da composição. */
  | "DEFERRED"
  /** LICIGOV-FAST PR-2: informação do processo ainda não registrada (ex.: dotação) — pendência INFORMATIVA, nunca bloqueio. */
  | "CONTENT_PENDING"
  /** LICIGOV-FAST PR-2: dispensável nesta configuração (ex.: dotação em registro de preços), com o fundamento na origem. */
  | "NOT_APPLICABLE";
export type AuthorityClass =
  | "EXISTING_CANONICAL" | "ORG_ROLE_PROFILE" | "ORG_POLICY_PROFILE" | "PLATFORM_PROFILE" | "UPSTREAM_PROCESS" | "UPSTREAM_DFD" | "UPSTREAM_ETP" | "UPSTREAM_ITEMS"
  | "UPSTREAM_PRICE_RESEARCH" | "UPSTREAM_TR" | "CERTAME_CONFIG" | "CERTAME_SCHEDULE" | "LIFECYCLE_SYSTEM" | "CONDITIONAL" | "POST_AWARD";
/** Onde a pessoa resolve um dado que falta (a ORIGEM da autoridade — nunca o Edital). */
export type EntryPoint = "NONE" | "TR_SECTION" | "ORG_PROFILE" | "PLATFORM_PROFILE" | "ITEMS" | "PRICE_RESEARCH" | "PROCESS_BUDGET" | "ORG_REGISTRY" | "REQUESTING_UNIT" | "CERTAME_CONFIG";
export type PreparationClass = "CANONICAL" | "ORG_PROFILE" | "TR_PROJECTION" | "PROCESS_DECISION" | "CONDITIONAL" | "POST_AWARD";
export interface PrepOrigin { label: string; ref?: Readonly<Record<string, string | number>> }
export interface PrepField {
  name: string; source: string; path: string; type: string; description: string; required: boolean; conditional: boolean;
  requiredWhenVariables: readonly string[]; requiredWhen?: Cond;
  /** Política de completude do catálogo (dado de publicação diferido) e pergunta operacional (apresentação). */
  completionPolicy?: "DEFERRED_PUBLICATION"; question?: string; enumValues?: readonly string[]; itemType?: string; columns?: readonly PrepColumn[];
  hasValue: boolean; currentValue?: unknown;
  class: PreparationClass; rule: string; authority?: AuthorityClass; entry?: EntryPoint;
  status: FieldStatus; editable: boolean; displayValue?: unknown; origin?: PrepOrigin; reason?: string; canOverrideDefault?: boolean; defaultEligible?: boolean;
  /** Havia valor legado no ledger neste caminho, hoje coberto por autoridade canônica/TR exato: preservado como história e IGNORADO. */
  shadowedLegacy?: boolean;
}
export type TrPinState = { state: "NOT_SELECTED" } | { state: "VALID"; ref: { documentId: string; version: number; contentHash: string } } | { state: "INVALID"; code: string }
  /** PROMPT 14.3 — minuta EXATA do TR (preliminar): vale para compor a MINUTA; a emissão exige o TR oficial. */
  | { state: "PRELIMINARY"; ref: { documentId: string; revision: number; contentHash: string } };
/** TR exato utilizável para a ELABORAÇÃO (oficial ou minuta preliminar exata). */
export const trReferenceUsable = (s: TrPinState): boolean => s.state === "VALID" || s.state === "PRELIMINARY";
export interface PrepSection { source: string; scope: "ORG" | "PROCESS"; fields: readonly PrepField[]; pendingRequired: number }
export interface CanonicalReadOnlyField { name: string; source: string; path: string; type: string; description: string; status: FieldStatus; displayValue?: unknown; origin: PrepOrigin; authority?: AuthorityClass; entry?: EntryPoint; reason?: string }
export interface SummaryGroup { id: string; title: string; total: number; resolved: number; reused: number; pending: number; blockedCanonical: number }
export interface PreparationMetrics {
  TOTAL_TEMPLATE_FIELDS: number; AUTO_RESOLVED: number; ORG_REUSED: number; TR_PROJECTED: number; DECIDED: number; CONDITIONAL_HIDDEN: number;
  POST_AWARD_HIDDEN: number; OPTIONAL_HIDDEN: number; MANUAL_DECISIONS_VISIBLE: number; LEGACY_SHADOWED: number;
  UPSTREAM_TR_REUSED?: number; TR_PENDING?: number; PROFILE_INCOMPLETE?: number; ORG_ROLES_REUSED?: number; ORG_POLICIES_REUSED?: number;
  ORG_DEFAULTS_APPLIED?: number; BY_AUTHORITY?: Partial<Record<AuthorityClass, number>>;
  AUTO_FROM_PLATFORM?: number; AUTO_FROM_PRICE_RESEARCH?: number; AUTO_FROM_ITEMS?: number; AUTO_FROM_CERTAME_CONFIG?: number; AUTO_FROM_SCHEDULE?: number;
  AUTO_FROM_LIFECYCLE?: number; TRUE_NEW_DECISIONS_VISIBLE?: number; PENDING_IN_SOURCE?: number; DEFERRED_PUBLICATION?: number;
}

export interface PublicationView {
  deferredPolicy: boolean;
  schedule: Readonly<Record<string, string | null>>;
  readiness: { complete: boolean; total: number; missing: readonly string[]; missingVariables: readonly string[] };
}
export interface UpstreamView {
  trDigest: string;
  trPending: { name: string; description: string; reason?: string }[];
  profilePending: { name: string; description: string; reason: string; role?: string }[];
  /** Pendências NA ORIGEM (Perfil da plataforma, Itens, Pesquisa de Preços, cadastro): cada uma com o `fix` (onde resolver). */
  sourcePending: { name: string; description: string; reason: string; fix: EntryPoint }[];
  /** LICIGOV-FAST PR-2 — pendências INFORMATIVAS (não bloqueiam a geração nem a emissão; o documento traz o marcador governado). */
  contentPending?: { name: string; description: string; reason: string; fix: EntryPoint; providedBy: string; neededBefore?: "CONTRACTING" | "PUBLICATION" }[];
}
export interface PreparationStateView {
  status: "READY_FOR_PREPARATION"; revisionId: string; catalogVersion: string;
  revisions: { process: number; organization: number; budget: number };
  budgetDisclosure: "publico" | "sigiloso" | null;
  participation: { default?: string; byLot?: Record<string, string>; byItem?: Record<string, string> } | null;
  participationPending: boolean;
  trPin: TrPinState;
  /** PORT-04 — documento do Anexo I calculado no servidor (ausente ⇒ o modelo cita sempre o TR). */
  definitionDocument?: DefinitionDocumentView;
  sections: PrepSection[]; facts: Record<string, unknown>; canonicalFields: CanonicalReadOnlyField[];
  orgProfile: { revision: number; hash: string | null } | null;
  upstream?: UpstreamView;
  summary: { groups: SummaryGroup[]; reusedAutomatically: number; pendingDecisions: number };
  metrics: PreparationMetrics;
  /** PublicationReadiness + projeção do cronograma (não bloqueiam a geração). Ausente quando o modelo não tem dados de publicação. */
  publication?: PublicationView;
  /** Derivadas do catálogo da revisão vinculada (o servidor reaplica o gate). Ausente ⇒ sem capability. */
  /** `progressiveDraft` (HOM20-COMP-01, servidor): a minuta compõe com lacunas explícitas; perfil, origem e decisões bloqueiam só a emissão. */
  capabilities?: { governedDraftRecomposition: boolean; progressiveDraft?: boolean };
}

export const DURATION_UNIT_LABEL: Record<string, string> = {
  minute: "minuto(s)", hour: "hora(s)", day: "dia(s)", businessDay: "dia(s) útil(eis)", month: "mês(es)", year: "ano(s)",
};
/** Unidades do contrato de duração do catálogo (espelho de `DURATION_UNITS` em server/domain/institutionalTemplates/variableCatalog2.ts). */
export const DURATION_UNITS = ["minute", "hour", "day", "businessDay", "month", "year"] as const;

export const SOURCE_TITLE: Record<string, string> = {
  IDENTITY: "Identidade do órgão", POLICY: "Política do órgão", PROCESS: "Dados do processo", TR: "Dados do TR", CERTAME_CONFIG: "Configuração do certame",
  ITEMS: "Itens e participação", BUDGET: "Orçamento", NORMATIVE: "Fundamentos normativos", LIFECYCLE: "Ciclo de vida",
};

// ─── valor do formulário ────────────────────────────────────────────────────────

export type TableRowForm = Record<string, string>;
export type FormValue = string | { amount: string; unit: string } | TableRowForm[];

const centsToText = (cents: number): string => {
  const neg = cents < 0; const abs = Math.abs(Math.trunc(cents));
  const int = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "-" : ""}${int},${String(abs % 100).padStart(2, "0")}`;
};
const numToText = (n: number): string => String(n).replace(".", ",");

/** Valor canônico → texto do controle. */
export function scalarToText(type: string, value: unknown): string {
  if (value === undefined || value === null) return "";
  switch (type) {
    case "money": return typeof value === "number" ? centsToText(value) : String(value);
    case "percent": case "number": case "integer": return typeof value === "number" ? numToText(value) : String(value);
    case "boolean": return value === true ? "true" : value === false ? "false" : "";
    default: return String(value);
  }
}

/** Valor canônico corrente → valor de formulário (inicial). */
export function toFormValue(f: Pick<PrepField, "type" | "itemType" | "columns">, value: unknown): FormValue {
  if (f.type === "duration") {
    const d = value as { amount?: number; unit?: string } | undefined;
    // Sem unidade registrada ⇒ nenhuma unidade presumida: "dia(s)" silencioso gravava, p.ex., a etapa de lances em dias.
    return { amount: d && typeof d.amount === "number" ? String(d.amount) : "", unit: d?.unit ?? "" };
  }
  if (f.type === "list") return Array.isArray(value) ? value.map((v) => scalarToText(f.itemType ?? "string", v)).join("\n") : "";
  if (f.type === "table") {
    return Array.isArray(value)
      ? value.map((row) => Object.fromEntries((f.columns ?? []).map((c) => [c.key, scalarToText(c.type, (row as Record<string, unknown>)[c.key])])))
      : [];
  }
  return scalarToText(f.type, value);
}

export type ParseResult = { ok: true; value: unknown } | { ok: false; error: string };
const okv = (value: unknown): ParseResult => ({ ok: true, value });
const err = (error: string): ParseResult => ({ ok: false, error });

/** Decimal pt-BR ("1.234,56") ou ponto ("1234.56") → número. */
function parseDecimal(raw: string): number | null {
  const t = raw.trim().replace(/\s/g, "");
  if (!/^-?\d{1,3}(\.\d{3})*(,\d+)?$|^-?\d+([.,]\d+)?$/.test(t)) return null;
  const normalized = /,/.test(t) ? t.replace(/\./g, "").replace(",", ".") : /^-?\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "") : t;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

/** Texto do controle → valor canônico escalar. Vazio ⇒ `undefined` (campo não informado). */
export function parseScalar(type: string, raw: string, enumValues?: readonly string[]): ParseResult {
  const t = raw.trim();
  if (t === "") return okv(undefined);
  switch (type) {
    case "string": case "text": return okv(raw.trim());
    case "enum": return enumValues && !enumValues.includes(t) ? err("Escolha uma das opções.") : okv(t);
    case "boolean": return t === "true" ? okv(true) : t === "false" ? okv(false) : err("Escolha Sim ou Não.");
    case "integer": { const n = parseDecimal(t); return n !== null && Number.isInteger(n) ? okv(n) : err("Informe um número inteiro."); }
    case "number": { const n = parseDecimal(t); return n !== null ? okv(n) : err("Informe um número."); }
    case "percent": { const n = parseDecimal(t); return n !== null && n >= 0 && n <= 100 ? okv(n) : err("Informe um percentual entre 0 e 100."); }
    case "money": { const n = parseDecimal(t); return n !== null && n >= 0 ? okv(Math.round(n * 100)) : err("Informe um valor em reais (ex.: 1.234,56)."); }
    case "date": return /^\d{4}-\d{2}-\d{2}$/.test(t) ? okv(t) : err("Informe a data (AAAA-MM-DD).");
    case "time": return /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? okv(t) : err("Informe a hora (HH:MM).");
    case "datetime": return /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(t) ? okv(t) : err("Informe data e hora.");
    case "url": return /^https?:\/\/[^\s<>"]+$/i.test(t) ? okv(t) : err("Informe uma URL iniciada por http:// ou https://.");
    case "cnpj": { const d = t.replace(/\D/g, ""); return d.length === 14 ? okv(d) : err("Informe um CNPJ com 14 dígitos."); }
    default: return okv(t);
  }
}

/** Valor de formulário → valor canônico do campo. Vazio ⇒ `undefined`. */
export function parseField(f: PrepField, form: FormValue | undefined): ParseResult {
  if (form === undefined) return okv(undefined);
  if (f.type === "duration") {
    const d = form as { amount: string; unit: string };
    if (!d.amount?.trim()) return okv(undefined);
    const n = parseDecimal(d.amount);
    if (n === null || !Number.isInteger(n) || n < 0) return err("Informe a quantidade (número inteiro).");
    if (!d.unit) return err("Escolha a unidade.");
    if (!(DURATION_UNITS as readonly string[]).includes(d.unit)) return err("Escolha uma das unidades.");
    return okv({ amount: n, unit: d.unit });
  }
  if (f.type === "list") {
    const lines = String(form).split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) return okv(undefined);
    const out: unknown[] = [];
    for (const [i, line] of lines.entries()) {
      const r = parseScalar(f.itemType ?? "string", line);
      if (!r.ok) return err(`Item ${i + 1}: ${r.error}`);
      out.push(r.value);
    }
    return okv(out);
  }
  if (f.type === "table") {
    const rows = (form as TableRowForm[]).filter((row) => Object.values(row).some((v) => v.trim() !== ""));
    if (rows.length === 0) return okv(undefined);
    const out: Record<string, unknown>[] = [];
    for (const [i, row] of rows.entries()) {
      const o: Record<string, unknown> = {};
      for (const c of f.columns ?? []) {
        const r = parseScalar(c.type, row[c.key] ?? "");
        if (!r.ok) return err(`Linha ${i + 1} — ${c.label}: ${r.error}`);
        if (r.value === undefined) { if (c.required) return err(`Linha ${i + 1} — ${c.label}: obrigatório.`); continue; }
        o[c.key] = r.value;
      }
      out.push(o);
    }
    return okv(out);
  }
  return parseScalar(f.type, String(form), f.enumValues);
}

// ─── seção ──────────────────────────────────────────────────────────────────────

export type SectionEdits = Readonly<Record<string, FormValue>>;

/** Constrói a seção COMPLETA (path → valor canônico): campos tocados vêm da edição; os demais mantêm o valor DECLARADO armazenado. */
export function buildSectionFields(section: PrepSection, edits: SectionEdits): { fields: Record<string, unknown>; errors: Record<string, string> } {
  const fields: Record<string, unknown> = {}; const errors: Record<string, string> = {};
  for (const f of section.fields) {
    // Autoridade CANONICAL nunca é reenviada (o servidor a recusa e preserva qualquer valor legado como história).
    if (f.class === "CANONICAL") continue;
    if (Object.prototype.hasOwnProperty.call(edits, f.path)) {
      const r = parseField(f, edits[f.path]);
      if (!r.ok) errors[f.path] = r.error; else if (r.value !== undefined) fields[f.path] = r.value;
    } else if (f.hasValue) fields[f.path] = f.currentValue;
  }
  return { fields, errors };
}

// ─── visões orientadas por exceção ────────────────────────────────────────────────

export interface PendingItem { section: PrepSection; field: PrepField }
const bySectionOrder = (state: PreparationStateView, status: FieldStatus[], editableOnly: boolean): PendingItem[] =>
  state.sections.flatMap((section) => section.fields.filter((f) => status.includes(f.status) && (!editableOnly || f.editable)).map((field) => ({ section, field })));

/** O que a pessoa precisa decidir AGORA (obrigatório, aplicável e sem valor). */
export const pendingItems = (state: PreparationStateView): PendingItem[] => bySectionOrder(state, ["PENDING"], true);
/** Perfil do órgão pendente (configurar UMA vez): pendências de escopo ORG, em bloco separado. */
export const orgProfilePending = (state: PreparationStateView): UpstreamView["profilePending"] => state.upstream?.profilePending ?? [];
/** Parâmetros estruturados do TR ainda não confirmados (informar no TR, não na preparação do Edital). */
export const trParamsPending = (state: PreparationStateView): UpstreamView["trPending"] => state.upstream?.trPending ?? [];
export type StageTarget = "dfd" | "price" | "contract_items" | "tr" | "projeto_basico";
export interface FixAction { label: string; href?: string; stage?: StageTarget }
/** Ação (deep-link) para resolver um dado NA ORIGEM da autoridade — o Edital nunca recebe a digitação. */
export function fixAction(entry: EntryPoint | undefined): FixAction | null {
  switch (entry) {
    case "PLATFORM_PROFILE": return { label: "Configurar Perfil da plataforma", href: LICITACOES_PROFILE_PATH };
    case "ORG_PROFILE": return { label: "Abrir o Perfil de Licitações", href: LICITACOES_PROFILE_PATH };
    case "ORG_REGISTRY": return { label: "Corrigir cadastro do órgão", href: "/configuracoes" };
    case "REQUESTING_UNIT": return { label: "Corrigir unidade requisitante", stage: "dfd" };
    case "ITEMS": return { label: "Abrir Itens da contratação", stage: "contract_items" };
    case "PRICE_RESEARCH": return { label: "Corrigir na Pesquisa de Preços", stage: "price" };
    case "PROCESS_BUDGET": return { label: "Informar nos Dados orçamentários do processo", stage: "price" };
    case "TR_SECTION": return { label: "Abrir o TR", stage: "tr" };
    default: return null;
  }
}

/** O dado que os modelos tratam como "do TR" é resolvido na etapa do documento que o processo adotou. */
export const actionForDefinition = (action: FixAction, kind: "TR" | "PROJETO_BASICO" | null | undefined): FixAction =>
  action.stage === "tr" && kind === "PROJETO_BASICO" ? { label: "Abrir o Projeto Básico", stage: "projeto_basico" } : action;

/** Todos os dados a resolver NA ORIGEM: derivados sem dado + autoridades canônicas incompletas (cadastro, unidade requisitante…). */
export function sourceIssues(state: PreparationStateView): { key: string; label: string; reason: string; entry: EntryPoint }[] {
  const out = new Map<string, { key: string; label: string; reason: string; entry: EntryPoint }>();
  for (const i of sourcePending(state)) out.set(i.name, { key: i.name, label: i.description || i.name, reason: i.reason, entry: i.fix });
  for (const f of state.sections.flatMap((s) => s.fields)) {
    if (f.status === "CANONICAL_UNRESOLVED" && !out.has(f.name)) out.set(f.name, { key: f.name, label: f.description || f.name, reason: f.origin?.label ?? "autoridade de origem", entry: f.entry ?? "NONE" });
  }
  return [...out.values()];
}

/** Pendências cuja resolução é NA ORIGEM (nunca no Edital). */
export const sourcePending = (state: PreparationStateView): UpstreamView["sourcePending"] => state.upstream?.sourcePending ?? [];
/** Pendências do processo (certame/TR/processo). */
export const processPending = (state: PreparationStateView): PendingItem[] => pendingItems(state).filter((p) => p.section.scope === "PROCESS");
/** Decisões opcionais (inclui as que ATIVAM campos adicionais): recolhidas por padrão. */
export const optionalItems = (state: PreparationStateView): PendingItem[] => bySectionOrder(state, ["OPTIONAL"], true);
/** "Ver dados reaproveitados": automático, perfil do órgão e decisões já registradas. */
export const reusedItems = (state: PreparationStateView): PendingItem[] => bySectionOrder(state, ["AUTO", "ORG_REUSED", "DECIDED", "UPSTREAM", "ORG_DEFAULT"], false);

export function sectionHasPending(state: PreparationStateView, source: string): boolean {
  return pendingItems(state).some((p) => p.section.source === source);
}

/** Texto legível de um valor canônico (explicabilidade e revisão antes de salvar). */
export function formatDisplay(type: string, value: unknown): string {
  if (value === undefined || value === null || value === "") return "—";
  switch (type) {
    case "money": return typeof value === "number" ? `R$ ${centsToText(value)}` : String(value);
    case "percent": return typeof value === "number" ? `${numToText(value)}%` : String(value);
    case "boolean": return value === true ? "Sim" : value === false ? "Não" : String(value);
    case "duration": { const d = value as { amount?: number; unit?: string }; return d && typeof d.amount === "number" ? `${d.amount} ${DURATION_UNIT_LABEL[d.unit ?? ""] ?? d.unit}` : String(value); }
    case "list": return Array.isArray(value) ? value.map(String).join("; ") : String(value);
    case "table": return Array.isArray(value) ? `${value.length} linha(s)` : String(value);
    case "date": { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value)); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(value); }
    case "datetime": { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(String(value)); return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}` : String(value); }
    default: return String(value);
  }
}


// ─── status AO VIVO (condicionais ativam/ocultam conforme a pessoa decide) ───────────────────

export interface LiveField { status: FieldStatus; /** valor digitado nesta sessão (já convertido) */ edited: boolean }

/** Reavalia as condições com os valores digitados por cima dos fatos do servidor. Nada é gravado; o composer segue sendo a autoridade. */
export function liveStatuses(state: PreparationStateView, edits: Readonly<Record<string, SectionEdits>>): Map<string, LiveField> {
  const facts: Record<string, unknown> = { ...state.facts };
  const editedNames = new Set<string>();
  for (const sec of state.sections) {
    for (const f of sec.fields) {
      if (!f.editable || !Object.prototype.hasOwnProperty.call(edits[sec.source] ?? {}, f.path)) continue;
      const r = parseField(f as PrepField, (edits[sec.source] ?? {})[f.path]);
      if (!r.ok) continue;
      if (r.value === undefined) delete facts[f.name]; else { facts[f.name] = r.value; editedNames.add(f.name); }
    }
  }
  const inactive = new Set<string>();
  const conditional = state.sections.flatMap((s) => s.fields).filter((f) => f.requiredWhen);
  for (let round = 0; round < 12; round++) {
    let changed = false;
    for (const f of conditional) {
      if (inactive.has(f.name)) continue;
      const visible = Object.fromEntries(Object.entries(facts).filter(([k]) => !inactive.has(k)));
      if (!evaluateCond(f.requiredWhen!, visible)) { inactive.add(f.name); delete facts[f.name]; changed = true; }
    }
    if (!changed) break;
  }
  const out = new Map<string, LiveField>();
  for (const sec of state.sections) {
    for (const f of sec.fields) {
      const edited = editedNames.has(f.name);
      let status: FieldStatus = f.status;
      if (inactive.has(f.name)) status = "HIDDEN_CONDITIONAL";
      else if (f.requiredWhen && f.editable && f.status !== "AUTO") {
        // Condição ativa: sem valor ⇒ pendência; com valor (registrado ou digitado) ⇒ resolvida.
        status = isAbsent(facts[f.name]) ? "PENDING" : f.status === "PENDING" || f.status === "HIDDEN_CONDITIONAL" || f.status === "OPTIONAL" ? "DECIDED" : f.status;
      }
      out.set(f.name, { status, edited });
    }
  }
  return out;
}

/** Pendências ao vivo: obrigatórias/ativas, editáveis e AINDA sem valor (digitado ou registrado). */
export function livePendingItems(state: PreparationStateView, edits: Readonly<Record<string, SectionEdits>>): PendingItem[] {
  const live = liveStatuses(state, edits);
  return state.sections.flatMap((section) => section.fields
    .filter((f) => f.editable && live.get(f.name)?.status === "PENDING" && !live.get(f.name)?.edited)
    .map((field) => ({ section, field })));
}

/**
 * Decisões a DESENHAR no bloco de decisões deste certame. Diferente de `livePendingItems` (que CONTA o que falta), a lista é ancorada
 * no status do SERVIDOR: um campo pendente continua na tela enquanto a pessoa digita, troca a unidade ou corrige o valor — só sai depois
 * de registrado (o servidor passa a devolvê-lo como DECIDED). Condicionais entram/saem AO VIVO conforme a decisão que as ativa.
 */
export function liveDecisionItems(state: PreparationStateView, edits: Readonly<Record<string, SectionEdits>>): PendingItem[] {
  const live = liveStatuses(state, edits);
  return parentFirst(state.sections.flatMap((section) => section.fields
    .filter((f) => {
      const s = live.get(f.name)?.status;
      if (!f.editable || s === undefined || s === "HIDDEN_CONDITIONAL") return false;
      // Opcional que uma condição tornou obrigatório: sai da lista de opcionais e fica aqui (com ou sem valor digitado).
      return f.status === "PENDING" || f.status === "HIDDEN_CONDITIONAL" || (f.status === "OPTIONAL" && s !== "OPTIONAL");
    })
    .map((field) => ({ section, field }))));
}

/**
 * Ordem de APRESENTAÇÃO: a decisão condicional aparece logo DEPOIS da decisão que a ativa (quando esta está na mesma lista), em vez de
 * na ordem alfabética do servidor — ao escolher o modo "aberto", a duração da etapa surge abaixo do seletor, não acima dele.
 * Estável; ciclos ou controlador fora da lista ⇒ ordem original.
 */
function parentFirst(items: readonly PendingItem[]): PendingItem[] {
  const names = new Set(items.map((i) => i.field.name));
  const parentOf = (i: PendingItem) => i.field.requiredWhenVariables.find((v) => v !== i.field.name && names.has(v));
  const children = new Map<string, PendingItem[]>();
  const roots: PendingItem[] = [];
  for (const i of items) {
    const p = parentOf(i);
    if (p) children.set(p, [...(children.get(p) ?? []), i]); else roots.push(i);
  }
  const out: PendingItem[] = []; const seen = new Set<PendingItem>();
  const visit = (i: PendingItem) => {
    if (seen.has(i)) return;
    seen.add(i); out.push(i);
    for (const c of children.get(i.field.name) ?? []) visit(c);
  };
  roots.forEach(visit);
  for (const i of items) if (!seen.has(i)) out.push(i);
  return out;
}

/** Decisões JÁ REGISTRADAS deste processo que continuam editáveis (revisão/correção explícita, mesmo fluxo governado de gravação). */
export function liveRegisteredItems(state: PreparationStateView, edits: Readonly<Record<string, SectionEdits>>): PendingItem[] {
  const live = liveStatuses(state, edits);
  return state.sections.flatMap((section) => section.fields
    .filter((f) => section.scope === "PROCESS" && f.editable && f.status === "DECIDED" && !f.completionPolicy && live.get(f.name)?.status !== "HIDDEN_CONDITIONAL")
    .map((field) => ({ section, field })));
}

/**
 * D-01 — apresentação por FAMÍLIA: a condicional fica logo abaixo da decisão que a ativa, mesmo quando a ativadora já está REGISTRADA
 * ou é uma decisão OPCIONAL (antes, a filha pendente caía no bloco de pendências, acima, e o bloco de registradas seguia a ordem
 * alfabética do servidor). Cada item vai para o bloco da sua ativadora RAIZ (pendências × registradas × opcionais), na ordem
 * pai→filhos. As três listas continuam disjuntas (nenhuma decisão aparece duas vezes); só a apresentação muda — a contagem de
 * pendências segue em `livePendingItems`. `attached` = decisões ainda não registradas exibidas no bloco da ativadora (registradas ou
 * opcionais), para sinalizá-las e abrir o bloco.
 */
export function liveDecisionGroups(state: PreparationStateView, edits: Readonly<Record<string, SectionEdits>>): { decisions: PendingItem[]; registered: PendingItem[]; optional: PendingItem[]; attached: ReadonlySet<string> } {
  const pending = liveDecisionItems(state, edits);
  const registered = liveRegisteredItems(state, edits);
  const optional = liveOptionalItems(state, edits);
  const blockOf = new Map<string, "registered" | "optional">([
    ...registered.map((i) => [i.field.name, "registered"] as const),
    ...optional.map((i) => [i.field.name, "optional"] as const),
  ]);
  const ordered = parentFirst([...registered, ...pending, ...optional]);
  const byName = new Map(ordered.map((i) => [i.field.name, i] as const));
  const parentOf = (i: PendingItem) => i.field.requiredWhenVariables.find((v) => v !== i.field.name && byName.has(v));
  const rootOf = (i: PendingItem): PendingItem => {
    let cur = i; const seen = new Set<string>([i.field.name]);
    for (let p = parentOf(cur); p && !seen.has(p); p = parentOf(cur)) { seen.add(p); cur = byName.get(p)!; }
    return cur;
  };
  const pendingNames = new Set(pending.map((i) => i.field.name));
  const out = { decisions: [] as PendingItem[], registered: [] as PendingItem[], optional: [] as PendingItem[] };
  const attached = new Set<string>();
  for (const i of ordered) {
    const block = blockOf.get(rootOf(i).field.name) ?? "decisions";
    out[block].push(i);
    if (block !== "decisions" && pendingNames.has(i.field.name)) attached.add(i.field.name);
  }
  return { ...out, attached };
}

/** Decisões opcionais ao vivo (as que ainda não têm valor e não estão ocultas). */
export function liveOptionalItems(state: PreparationStateView, edits: Readonly<Record<string, SectionEdits>>): PendingItem[] {
  const live = liveStatuses(state, edits);
  return state.sections.flatMap((section) => section.fields
    .filter((f) => f.editable && f.status === "OPTIONAL" && live.get(f.name)?.status === "OPTIONAL")
    .map((field) => ({ section, field })));
}

// ─── "Salvar preparação do Edital": UMA confirmação, várias escritas SEQUENCIAIS ─────────────

export type WriteKind = "ORG" | "PROCESS";
export interface PlannedWrite {
  /** Identidade estável da escrita (base da chave de idempotência por tentativa). */
  id: string;
  kind: WriteKind;
  source?: string;
  fields?: Record<string, unknown>;
  /** Linhas do resumo "N decisões serão registradas". */
  lines: string[];
}
export interface SavePlan { writes: PlannedWrite[]; errors: Record<string, Record<string, string>>; decisionCount: number }

const ORG_ORDER = ["IDENTITY", "POLICY"] as const;
const PROCESS_ORDER = ["PROCESS", "TR", "CERTAME_CONFIG", "ITEMS", "BUDGET", "NORMATIVE", "LIFECYCLE"] as const;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Plano de salvar: SOMENTE o que o Edital pode registrar — políticas do órgão (ORG, via Perfil) e decisões da CertameConfig (PROCESS).
 * Divulgação do orçamento e regime de participação NÃO são escritas do Edital (PR #288): são registradas na origem (Pesquisa de Preços / Itens).
 */
export function buildSavePlan(
  state: PreparationStateView,
  input: { edits: Readonly<Record<string, SectionEdits>> },
): SavePlan {
  const writes: PlannedWrite[] = []; const errors: Record<string, Record<string, string>> = {}; let decisionCount = 0;
  const section = (source: string) => state.sections.find((s) => s.source === source);
  const sectionWrite = (source: string, kind: "ORG" | "PROCESS"): PlannedWrite | null => {
    const sec = section(source);
    if (!sec) return null;
    const built = buildSectionFields(sec, input.edits[source] ?? {});
    if (Object.keys(built.errors).length > 0) errors[source] = built.errors;
    const lines: string[] = [];
    for (const f of sec.fields) {
      if (!Object.prototype.hasOwnProperty.call(input.edits[source] ?? {}, f.path)) continue;
      const next = built.fields[f.path];
      if (next !== undefined && !same(next, f.hasValue ? f.currentValue : undefined)) lines.push(`${f.description || f.name}: ${formatDisplay(f.type, next)}`);
    }
    if (lines.length === 0) return null;
    decisionCount += lines.length;
    return { id: `${kind}-${source}`, kind, source, fields: built.fields, lines };
  };
  for (const s of ORG_ORDER) { const w = sectionWrite(s, "ORG"); if (w) writes.push(w); }
  for (const s of PROCESS_ORDER) { const w = sectionWrite(s, "PROCESS"); if (w) writes.push(w); }
  return { writes, errors, decisionCount };
}

export interface SaveWriter { write(w: PlannedWrite, expectedRevision: number): Promise<{ revision: number }> }
export interface SaveOutcome {
  registered: PlannedWrite[];
  failed: { write: PlannedWrite; stale: boolean; message: string } | null;
  notExecuted: PlannedWrite[];
}

/**
 * Executa o plano em SEQUÊNCIA (nunca em paralelo). O CAS é encadeado por escopo: a revisão devolvida por uma escrita é o
 * `expectedRevision` da próxima do mesmo escopo; se outra pessoa gravou no meio, a próxima falha como obsoleta e a execução PARA
 * (sem sobrescrever). O que já foi registrado permanece e é informado.
 */
export async function executeSavePlan(
  writes: readonly PlannedWrite[], start: { organization: number; process: number; budget: number }, writer: SaveWriter,
  isStale: (e: unknown) => boolean,
): Promise<SaveOutcome> {
  const rev = { ...start };
  const scopeKey = (k: WriteKind) => (k === "ORG" ? "organization" : "process") as keyof typeof rev;
  const registered: PlannedWrite[] = [];
  for (let i = 0; i < writes.length; i++) {
    const w = writes[i];
    try {
      const r = await writer.write(w, rev[scopeKey(w.kind)]);
      rev[scopeKey(w.kind)] = r.revision;
      registered.push(w);
    } catch (e) {
      return { registered, failed: { write: w, stale: isStale(e), message: e instanceof Error ? e.message : String(e) }, notExecuted: writes.slice(i + 1) as PlannedWrite[] };
    }
  }
  return { registered, failed: null, notExecuted: [] };
}

/** CAS obsoleto (outra pessoa registrou antes): recarregar, avisar e exigir NOVA confirmação. */
export const isStaleSave = (code: string | undefined, message: string): boolean =>
  code === "CONFLICT" || /STALE_STATE|recarregue|outra pessoa registrou/i.test(message);

export const STALE_NOTICE = "Outra pessoa alterou estes dados antes do seu registro. Recarregamos o estado atual; revise e confirme novamente.";

// ─── preflight / revisão ────────────────────────────────────────────────────────

export interface PreflightIssueView { code: string; source?: string; path?: string; message: string }
export type PreflightView =
  | { status: "NOT_APPLICABLE" }
  | {
    status: "READY_FOR_COMPOSITION"; templateRevisionId: string; templateSemanticHash: string;
    /** HOM20-COMP-01 — lacunas da minuta progressiva (o servidor compõe com marcações [REVISAR]; a emissão segue bloqueada). */
    draftGaps?: { missingValues: readonly string[]; pendingDecisions: readonly string[]; missingTableCells: readonly string[] };
  }
  | { status: "BLOCKED"; issues: readonly PreflightIssueView[]; pendingDecisions?: number };

/** HOM20-COMP-01 — resumo das lacunas da minuta progressiva (texto curto para a pessoa; `null` sem lacunas). */
export function draftGapsSummary(p: PreflightView | undefined): string | null {
  if (p?.status !== "READY_FOR_COMPOSITION" || !p.draftGaps) return null;
  const g = p.draftGaps;
  const n = (k: number, one: string, many: string): string => `${k} ${k === 1 ? one : many}`;
  const parts = [
    g.missingValues.length ? n(g.missingValues.length, "dado a informar na origem", "dados a informar na origem") : "",
    g.pendingDecisions.length ? n(g.pendingDecisions.length, "decisão pendente (nenhuma alternativa escolhida)", "decisões pendentes (nenhuma alternativa escolhida)") : "",
    g.missingTableCells.length ? n(g.missingTableCells.length, "coluna obrigatória incompleta em tabela da minuta (linhas preservadas)", "colunas obrigatórias incompletas em tabelas da minuta (linhas preservadas)") : "",
  ].filter(Boolean);
  return parts.length ? `A minuta pode ser composta com marcações [REVISAR]: ${parts.join("; ")}. A emissão oficial fica bloqueada até resolvê-las.` : null;
}

/** O botão "Gerar edital com modelo institucional" só é operacional com BOUND + TR exato + preflight READY (o backend segue fail-closed). */
/** `hasTrPin`: há documento selecionado ou, quando o modelo admite minuta sem ele (PORT-04), nenhum a selecionar. */
export function generateReady(bound: boolean, hasTrPin: boolean, preflight: PreflightView | undefined): { ready: boolean; reason?: string } {
  if (!bound) return { ready: true };
  if (!hasTrPin) return { ready: false, reason: "Confirme o TR exato (versão oficial emitida ou minuta exata do TR)." };
  if (!preflight) return { ready: false, reason: "Verificando se as fontes estão prontas…" };
  if (preflight.status !== "READY_FOR_COMPOSITION") return { ready: false, reason: "Há pendências nas fontes do Edital: complete a preparação e verifique novamente." };
  return { ready: true };
}

export interface DeviationView { blockId: string; kind: "INCLUDED_BLOCK_REMOVED" | "EXCLUDED_BLOCK_INSERTED"; acknowledged: boolean }
/** E2 — trecho pendente do modelo (slot de IA sem narrativa) e a resolução humana dele (estado calculado pelo servidor). */
export interface SlotView {
  slotKey: string; label: string; state: "PENDING" | "RESOLVED" | "STALE"; reason: string | null;
  inline: boolean; declaredNoneAllowed: boolean; declaredNoneText: string | null;
  revision: number; resolution: "HUMAN_TEXT" | "DECLARED_NONE" | null; resolvedByName: string | null; resolvedAt: string | null;
  currentText: string | null;
  /** Entorno do trecho no documento (onde e como o texto entra). Ausente em respostas anteriores. */
  context?: { before: string; after: string } | null;
}
export interface ReviewStateView {
  composedByTemplate: boolean; generationManifestId?: string; templateRevisionId?: string;
  unresolvedMarkers: { count: number; slots: readonly string[]; samples: readonly string[] };
  structuralDeviations: readonly DeviationView[];
  /** Campos de SISTEMA do ciclo de vida (ex.: data de emissão): informativo; atribuídos no ato oficial da emissão. */
  lateBound?: readonly { variable: string; label: string; message: string }[];
  aiNarratives: readonly { slotKey: string; executionId: string; humanAccepted: boolean; /** Ausentes em respostas anteriores ao aceite na tela. */ outputHash?: string; label?: string }[];
  /** E2 — ausente em respostas anteriores à resolução por trecho (o painel cai no aviso genérico de marcadores). */
  slots?: readonly SlotView[];
  revalidation: { status: "PASSED" | "BLOCKED"; issues: readonly { code: string; path: string; message: string }[] };
  /** PROMPT 14.3 — referências preliminares do M1 (minuta exata de outro documento); `stale` ⇒ a minuta referenciada mudou. */
  preliminaryReferences?: readonly { kind: string; documentId: string; revision: number; draftStatus: string; stale: boolean }[];
  /** OPERATIONAL-READINESS-02 (HF-VIS-01) — avisos de coerência não vinculantes (ausentes em respostas anteriores). */
  coherenceNotices?: readonly { code: string; path: string; message: string }[];
}

/** Trechos do modelo ainda sem resolução humana válida (pendentes ou desatualizados). */
export const openSlots = (r: Pick<ReviewStateView, "slots"> | undefined): SlotView[] => (r?.slots ?? []).filter((s) => s.state !== "RESOLVED");

/**
 * Marcadores [REVISAR] que NÃO são trechos de redação supervisionada (dados não informados): os de trecho são tratados por slot.
 * Sem a lista de trechos (resposta antiga) todos os marcadores contam.
 */
export const dataMarkerCount = (r: Pick<ReviewStateView, "unresolvedMarkers" | "slots">): number =>
  r.slots ? Math.max(0, r.unresolvedMarkers.count - r.unresolvedMarkers.slots.length) : r.unresolvedMarkers.count;

export const SLOT_STATE_LABEL: Record<SlotView["state"], string> = {
  PENDING: "Pendente",
  RESOLVED: "Resolvido por pessoa",
  STALE: "Alterado após a resolução",
};

export const DEVIATION_LABEL: Record<DeviationView["kind"], string> = {
  INCLUDED_BLOCK_REMOVED: "Bloco do modelo removido ou substituído no texto",
  EXCLUDED_BLOCK_INSERTED: "Bloco não previsto pelo modelo inserido no texto",
};

export const pendingDeviations = (r: Pick<ReviewStateView, "structuralDeviations"> | undefined): DeviationView[] =>
  (r?.structuralDeviations ?? []).filter((d) => !d.acknowledged);

/**
 * M8 (homologação visual) — origem legível de uma variável do modelo (`vars.<NAMESPACE>.<campo>`), para orientar ONDE corrigir.
 * Mapa fechado e curto: variável sem rótulo cai no rótulo do namespace; namespace desconhecido ⇒ "dado do processo".
 */
const VARIABLE_LABELS: Readonly<Record<string, string>> = {
  "BUDGET.valorEstimado": "valor estimado da contratação — corrija na Pesquisa de Preços (cotações válidas e divulgação do orçamento)",
};
const NAMESPACE_LABELS: Readonly<Record<string, string>> = {
  BUDGET: "orçamento — corrija na Pesquisa de Preços",
  ITEMS: "itens da contratação — corrija em Itens da contratação",
  PROCESS: "dados do processo",
  ORG: "perfil institucional do órgão",
  CERTAME_CONFIG: "configuração do certame — corrija na Preparação do Edital",
  TR: "Termo de Referência oficial",
};
export function variableOriginLabel(path: string): string {
  const name = path.replace(/^vars\./, "");
  return VARIABLE_LABELS[name] ?? NAMESPACE_LABELS[name.split(".")[0]] ?? "dado do processo";
}

/**
 * Texto OPERACIONAL de uma pendência da revalidação do modelo (o código/caminho técnico é preservado à parte, para
 * auditoria). Nunca expõe termos internos ("requiredWhen", "fontes canônicas", nomes de variável) como orientação.
 */
export function revalidationIssueMessage(i: { code: string; path: string; message: string }): string {
  return withDefinitionLabel(issueMessage(i), i.path.endsWith(":PROJETO_BASICO") ? "PROJETO_BASICO" : "TR");
}
function issueMessage(i: { code: string; path: string; message: string }): string {
  switch (i.code) {
    case "SOURCE_CHANGED":
      return "Os dados do processo mudaram depois da composição desta minuta: use \"Gerar novamente\" para recompô-la com os dados atuais (o texto anterior fica no histórico) e revise antes da emissão.";
    case "COMPOSITION_DRIFT":
      // Inclui a atualização da APRESENTAÇÃO do modelo (ex.: M8 P2.1 — referência do Anexo I sem id/hash): minutas compostas antes dela.
      return "O texto não corresponde mais ao que o modelo institucional compõe hoje (os dados ou a apresentação do modelo mudaram desde a composição) — recomponha a minuta pelo modelo e revise antes de emitir.";
    // MINUTA PRIMEIRO — a mensagem do servidor já traz o rótulo e a origem do dado.
    case "DRAFT_FACT_NOT_REGISTERED":
      return i.message;
    case "MISSING_REQUIRED":
      return `Falta uma informação obrigatória para este modelo: ${variableOriginLabel(i.path)}.`;
    case "VALUE_TYPE_INVALID":
      return `Uma informação do processo está em formato inválido para este modelo: ${variableOriginLabel(i.path)}.`;
    case "REFERENCE_NOT_PINNED":
      return "A minuta não está vinculada à versão oficial exata do documento de base: selecione o documento oficial e componha novamente.";
    case "SOURCE_UNAVAILABLE":
      if (i.path.startsWith("preliminary:")) return "A minuta do TR usada nesta composição foi alterada depois: selecione a versão atual da minuta do TR (ou o TR oficial emitido) e recomponha.";
      return "Pendência na revalidação do modelo institucional (veja os detalhes técnicos).";
    case "CROSS_TENANT_REFERENCE":
      return "A minuta referencia um documento que não pertence a este órgão: componha novamente.";
    case "AI_SLOT_UNRESOLVED":
      return "Há trecho do modelo sem redação ou declaração registrada por pessoa: resolva-o no painel de revisão (apagar o marcador não basta).";
    case "AI_SLOT_RESOLUTION_STALE":
      return "Um trecho do modelo foi alterado depois de resolvido: registre novamente a redação atual no painel de revisão.";
    // PROMPT 14.3 — pendências SÓ DE EMISSÃO (a minuta continua revisável e exportável).
    case "PRELIMINARY_REFERENCE_NOT_ISSUABLE":
      return "Esta minuta referencia a minuta preliminar do TR (ainda não emitida): para emitir o Edital, emita o TR, selecione o TR oficial e recomponha a minuta.";
    case "PARTICIPATION_CLAUSE_MISMATCH":
      // Mensagem do servidor já é de servidor público; acrescenta onde corrigir (as duas origens).
      return `${i.message} Ajuste em Decisões e dados do certame ou em Itens da contratação e recomponha.`;
    case "BUDGET_ITEMS_DIVERGENT":
      return "O valor total estimado não corresponde ao quadro de itens: corrija na Pesquisa de Preços e recomponha a minuta antes da emissão.";
    case "SELECTION_ADJUDICATION_CONFLICT":
      return "A forma de adjudicação confirmada no TR diverge da estrutura dos Itens usada pelo Edital (item × lote): ajuste os Itens ou a decisão do TR e recomponha a minuta antes da emissão.";
    default:
      return "Pendência na revalidação do modelo institucional (veja os detalhes técnicos).";
  }
}

/**
 * Recomposição governada disponível para ESTA minuta? (o servidor é a autoridade e reaplica a regra; aqui só decide se o hash visto é enviado)
 *  - a revisão vinculada tem a capability de dados de publicação diferidos (Revisão 2); ou
 *  - R3: a revalidação acusa `SOURCE_CHANGED` — os dados do processo mudaram depois da composição (vale para a Revisão 1).
 */
export function canRecomposeDraft(prep: Pick<PreparationStateView, "capabilities"> | null | undefined, review: ReviewStateView | null | undefined): boolean {
  if (prep?.capabilities?.governedDraftRecomposition) return true;
  // PROMPT 14.3 — minuta composta sobre referência PRELIMINAR: trocar pela minuta atual ou pelo TR oficial é mudança de autoridade (R3).
  if (review?.composedByTemplate && (review.preliminaryReferences?.length ?? 0) > 0) return true;
  return !!review?.composedByTemplate && review.revalidation.status === "BLOCKED" && review.revalidation.issues.some((i) => i.code === "SOURCE_CHANGED");
}

/**
 * HOM20-PERSIST-01 — a minuta vigente existe mas NÃO foi composta por modelo (gerador anterior): compor pelo modelo é ADOÇÃO, uma nova versão
 * governada (a anterior fica no histórico). O hash que a pessoa vê segue no pedido (CAS); nenhuma confirmação extra — o servidor só pede
 * confirmação se houver edição humana, e recusa se a minuta mudou ou já foi emitida.
 */
export function adoptsLegacyDraft(draft: { contentHash?: string | null } | null | undefined, review: Pick<ReviewStateView, "composedByTemplate"> | null | undefined): boolean {
  return !!draft?.contentHash && !!review && !review.composedByTemplate;
}

/** Resumo de prontidão para emitir: nada além de informar — a autoridade final é a revalidação do backend na emissão. */
export function reviewReadiness(r: ReviewStateView | undefined): { ready: boolean; blockers: string[]; technical: string[]; notices: string[] } {
  if (!r || !r.composedByTemplate) return { ready: true, blockers: [], technical: [], notices: [] };
  // HF-VIS-01 — avisos de coerência: visíveis, mas não vinculantes (a autoridade continua sendo a revalidação do backend).
  const notices = (r.coherenceNotices ?? []).map((n) => n.message);
  const blockers: string[] = [];
  const technical: string[] = [];
  const open = openSlots(r).length;
  if (open > 0) blockers.push(`${open} trecho(s) do modelo aguardando redação ou declaração de pessoa responsável.`);
  const dataMarkers = dataMarkerCount(r);
  if (dataMarkers > 0) blockers.push(`${dataMarkers} marcador(es) [REVISAR] pendente(s) no texto.`);
  const pend = pendingDeviations(r).length;
  if (pend > 0) blockers.push(`${pend} desvio(s) estrutural(is) sem reconhecimento humano.`);
  if (r.revalidation.status === "BLOCKED") {
    for (const i of r.revalidation.issues) {
      if (i.code === "STRUCTURAL_DEVIATION_UNACKNOWLEDGED") continue;
      // Trechos do modelo: já contados acima (por slot); o detalhe técnico continua disponível.
      if ((i.code === "AI_SLOT_UNRESOLVED" || i.code === "AI_SLOT_RESOLUTION_STALE") && r.slots) { technical.push(`${i.code} · ${i.path} — ${i.message}`); continue; }
      const text = revalidationIssueMessage(i);
      if (!blockers.includes(text)) blockers.push(text);
      technical.push(`${i.code} · ${i.path} — ${i.message}`);
    }
  }
  return { ready: blockers.length === 0, blockers, technical, notices };
}

/** Trechos do modelo escritos pela IA que ainda esperam aceite de pessoa. Proposta de campo (`campo:`) não se aceita: o dado é registrado no processo. */
export const narrativesAwaitingAcceptance = (r: ReviewStateView) => r.aiNarratives.flatMap((n) => (!n.humanAccepted && !n.slotKey.startsWith("campo:") && n.outputHash ? [{ ...n, outputHash: n.outputHash }] : []));

export interface AckOutcome { blockId: string; ok: boolean; error?: string }
export const summarizeAcks = (o: readonly AckOutcome[]): { done: number; failed: AckOutcome[] } => ({ done: o.filter((x) => x.ok).length, failed: o.filter((x) => !x.ok) });

