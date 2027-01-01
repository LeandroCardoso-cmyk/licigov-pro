/**
 * Campos GOVERNADOS das fontes canônicas (Institutional Templates — multi-modelo).
 *
 * Parte do que um Edital precisa NÃO existe como dado estruturado no domínio e É decisão humana do órgão/da contratação:
 * configuração do certame, política institucional, decisões de composição (`decisao.*`), prazos e parâmetros do processo,
 * valores "iguais ao TR", versão normativa citada etc. Cada um é registrado, por pessoa, no ledger EXISTENTE
 * `institutional_decisions` (append-only, revisão monotônica com CAS, idempotência, autoridade DECLARADA — nunca validada,
 * `NOT_VALIDATED_POLICY_PENDING`). Nenhum segundo ledger, nenhuma IA, nenhum valor padrão.
 *
 * Contrato `governed-fields/1`: `sections` = { FONTE → { <path do catálogo> → valor } }. A validação reusa o CATÁLOGO da revisão:
 *  - só caminhos que o catálogo declara PARA AQUELA FONTE (chave desconhecida é recusada — nada entra "por acidente");
 *  - valor normalizado pelo tipo do catálogo (`normalizeValue2`); valor inválido é recusado, nunca "consertado";
 *  - caminho cuja autoridade é OUTRA (processo, identidade, itens canônicos, estimativa, divulgação do orçamento) é RECUSADO:
 *    a decisão humana não sobrepõe um dado canônico.
 * O LiciGov NÃO cadastra o certame em nenhuma plataforma: a configuração é a DECISÃO do órgão registrada no sistema.
 * Puro, determinístico, sem I/O.
 */
import { isMeiBasis, type MeiBasis } from "./meiExclusivity";
import { isCanonicalProjection } from "./canonicalProjectionPolicy";
import { isDefaultEligible, validateRoleAssignments, type RoleAssignments } from "./editalAuthorityMatrix";
import { ALWAYS_DERIVED, PLATFORM_VARIABLES, validatePlatformProfiles, type PlatformProfiles } from "./certameAuthority";
import { fail, issue, ok, type TemplateIssue, type TemplateResult } from "./types";
import { templateCanonicalJson, templateHash } from "./semanticHash";
import { normalizeValue2 } from "./valueTypes2";
import { canonicalizeIncisos, ppTableProblems } from "../../../shared/ppTableRules";
import type { VariableCatalog2, VariableSource2 } from "./variableCatalog2";
import type { ContractingSubjectKind } from "../contractingSubject";

export const GOVERNED_FIELDS_SCHEMA = "governed-fields/1";
export const BUDGET_DISCLOSURES = ["publico", "sigiloso"] as const;
export type BudgetDisclosure = (typeof BUDGET_DISCLOSURES)[number];

/** Fontes cujos campos são registrados POR PROCESSO (assunto = id do processo). */
export const PROCESS_SCOPE_SOURCES = ["PROCESS", "TR", "ITEMS", "CERTAME_CONFIG", "NORMATIVE", "BUDGET", "LIFECYCLE"] as const;
/** Fontes cujos campos são registrados POR ÓRGÃO (política institucional e extensão da identidade). */
export const ORG_SCOPE_SOURCES = ["POLICY", "IDENTITY"] as const;
export type ProcessScopeSource = (typeof PROCESS_SCOPE_SOURCES)[number];
export type OrgScopeSource = (typeof ORG_SCOPE_SOURCES)[number];
/**
 * DOC-MODELS (Frente C) — fontes de SUJEITO documental próprio: os fatos do CONTRATO (assunto = id do Contract Workspace) e do PARECER
 * (assunto = id do workspace do parecer). Cada sujeito tem o seu registro governado — nunca o registro do processo, nunca presunção.
 */
export const CONTRACT_SCOPE_SOURCES = ["CONTRACT"] as const;
export const LEGAL_OPINION_SCOPE_SOURCES = ["LEGAL_OPINION"] as const;
/**
 * CONTRACTUAL-READINESS-01 (Frente A) — fatos POR INSTRUMENTO (termo aditivo / apostilamento EXATO de um contrato). Os catálogos dos termos
 * declaram esses fatos na fonte PROCESS (caminhos `aditivo.*`, `apostila.*`, `decisoes.aditivo*`, `decisoes.apostila*`); o registro governado,
 * porém, é do PRÓPRIO instrumento (assunto `<contrato>:addendum|apostille:<id>`), nunca do processo: dois aditivos do mesmo contrato não
 * compartilham valores, justificativas nem decisões. O escopo aceita só a seção PROCESS e só os caminhos reservados ao tipo do instrumento.
 */
export const INSTRUMENT_SCOPE_SOURCES = ["PROCESS"] as const;
export type GovernedScope = "PROCESS" | "ORG" | "CONTRACT" | "LEGAL_OPINION" | "INSTRUMENT";
export type InstrumentKind = "aditivo" | "apostilamento";
/** Prefixos de caminho (fonte PROCESS) cuja autoridade é o registro do instrumento — nunca o registro do processo. */
export const INSTRUMENT_PATH_PREFIXES: Readonly<Record<InstrumentKind, readonly string[]>> = Object.freeze({
  aditivo: ["aditivo.", "decisoes.aditivo"],
  apostilamento: ["apostila.", "decisoes.apostila"],
});
/** Tipo de instrumento dono do caminho da fonte PROCESS (`undefined` = fato do processo). */
export function instrumentKindOfPath(path: string): InstrumentKind | undefined {
  for (const kind of Object.keys(INSTRUMENT_PATH_PREFIXES) as InstrumentKind[]) {
    if (INSTRUMENT_PATH_PREFIXES[kind].some((prefix) => path.startsWith(prefix))) return kind;
  }
  return undefined;
}
/**
 * DIRECT-CONTRACT-EXTINCTION-DELTA-01 — fatos da EXTINÇÃO (fonte PROCESS do modelo `termo-extincao-contratual`) de um contrato originado de
 * Contratação Direta RATIFICADA. São fatos pós-contratuais do próprio contrato: nunca entram no registro da instrução (protegido). Gravados no
 * registro do instrumento `<contrato>:extinction` (escopo INSTRUMENT, mesmo ledger). Contrato de origem licitatória segue no registro do
 * processo (comportamento inalterado) — por isso NÃO fazem parte de `INSTRUMENT_PATH_PREFIXES`.
 */
export const EXTINCTION_PATH_PREFIXES: readonly string[] = Object.freeze(["extincao.", "decisoes.extincao"]);
/** Designação do gestor do contrato (fato pós-contratual; a instrução da Direta não o declara). */
export const EXTINCTION_EXACT_PATHS: readonly string[] = Object.freeze(["gestorContrato"]);
/** Caminho (fonte PROCESS) reservado ao registro da extinção do contrato de origem Direta. */
export function isExtinctionPath(path: string): boolean {
  return EXTINCTION_EXACT_PATHS.includes(path) || EXTINCTION_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
}
/**
 * DIRECT-CONTRACT-MODEL-ADOPTION-01 — fatos PÓS-RATIFICAÇÃO da MINUTA CONTRATUAL (fonte PROCESS dos modelos `contrato-*`) de um contrato originado de
 * Contratação Direta RATIFICADA: designações (gestor/fiscal), índice de reajuste, decisões de garantia e o ato/resumo de origem do contrato. A instrução
 * ratificada é protegida e não os declara; ficam no registro do instrumento `<contrato>:contract` (escopo INSTRUMENT, mesmo ledger), com precedência
 * sobre o registro do processo SÓ quando presentes (uma informação, um preenchimento). Contrato de origem licitatória segue no registro do processo
 * (comportamento inalterado) — por isso NÃO fazem parte de `INSTRUMENT_PATH_PREFIXES`.
 */
export const CONTRACT_MINUTE_PATHS: readonly string[] = Object.freeze([
  "fiscalContrato", "gestorContrato", "indiceReajuste", "percentualGarantiaContratual",
  "contrato.atoAutorizacaoContratacao", "contrato.origemResumo", "formaContratacaoDireta",
  "decisoes.exigeGarantiaContratual", "decisoes.garantiaObraSuperior", "decisoes.garantiaSeguroRetomada", "decisoes.origemContratacao", "decisoes.projetoExecutivoPosterior",
]);
/** Caminhos que SÓ os catálogos dos modelos de contrato declaram (ativam o registro da minuta; edital/TR/aditivo/extinção nunca o leem). */
export const CONTRACT_MINUTE_MARKER_PATHS: readonly string[] = Object.freeze(["contrato.atoAutorizacaoContratacao", "contrato.origemResumo"]);
/** Caminho (fonte PROCESS) reservado ao registro da minuta contratual do contrato de origem Direta. */
export function isContractMinutePath(path: string): boolean {
  return CONTRACT_MINUTE_PATHS.includes(path);
}
/**
 * DOMAIN-ORIGIN-INTEGRITY-01 — a origem da contratação (`decisoes.origemContratacao`, fonte PROCESS dos modelos de contrato e do aditivo) escolhe os
 * trechos "decorrente do Pregão nº…"/"decorrente de Dispensa nº…", os documentos vinculantes e o prazo de divulgação (art. 94). O registro humano nunca
 * contradiz o TIPO canônico do processo (Licitação × Contratação Direta): a contradição é recusada na gravação e IGNORADA na leitura (valor legado fica
 * como história no ledger; a origem volta a ser pendência explícita). Ausente continua ausente: nada é preenchido pelo sistema.
 */
export const CONTRACT_ORIGIN_PATH = "decisoes.origemContratacao";
/** O valor registrado contradiz o tipo canônico do processo? (ausente ⇒ não) */
export function contradictsCanonicalOrigin(kind: ContractingSubjectKind, value: unknown): boolean {
  return value !== undefined && value !== (kind === "direta" ? "contratacao_direta" : "licitacao");
}
/**
 * DIRECT-FORM-INTEGRITY-01 — a FORMA da contratação direta declarada nos modelos de contrato (`formaContratacaoDireta`) e na instrução/ata
 * (`cd.formaContratacao`) repete o tipo do próprio processo (`modality` da visão do sujeito: "dispensa" | "inexigibilidade"), escolhido na criação e
 * nunca alterado depois. Mesma regra da origem: contradição recusada na gravação e IGNORADA na leitura (legado fica como história e o campo volta a ser
 * pendência explícita). O sistema nunca converte uma forma em outra nem preenche a ausente. Só vale para a Direta; tipo desconhecido ⇒ falha fechada.
 */
export const DIRECT_FORM_PATHS: readonly string[] = Object.freeze(["formaContratacaoDireta", "cd.formaContratacao"]);
const DIRECT_FORM_BY_MODALITY: ReadonlyMap<string, string> = new Map([
  ["dispensa", "Dispensa de licitação"], ["inexigibilidade", "Inexigibilidade de licitação"],
]);
/** Caminhos da forma cujo valor registrado contradiz o tipo canônico da Contratação Direta (ausente ⇒ nenhum). */
export function contradictoryDirectFormPaths(subject: { readonly kind: ContractingSubjectKind; readonly modality: string }, fields: Readonly<Record<string, unknown>> | undefined): readonly string[] {
  if (subject.kind !== "direta" || !fields) return [];
  return DIRECT_FORM_PATHS.filter((path) => fields[path] !== undefined && fields[path] !== DIRECT_FORM_BY_MODALITY.get(subject.modality));
}
/** Recusa estável: fato de instrumento gravado no registro do PROCESSO (ou de outro tipo de instrumento). */
export const INSTRUMENT_FIELD_OWNED = "INSTRUMENT_FIELD_OWNED";

/**
 * Caminhos cuja AUTORIDADE é um dado canônico do domínio (nunca decisão humana). Chaves = `fonte` → caminhos do catálogo.
 * O adapter v2 preenche exatamente estes caminhos a partir do processo, da identidade, dos Itens da contratação, da estimativa
 * e da divulgação do orçamento; um modelo cujo catálogo não declare o caminho simplesmente não o usa.
 */
export const AUTHORITY_OWNED_PATHS: Readonly<Partial<Record<VariableSource2, readonly string[]>>> = Object.freeze({
  PROCESS: ["numeroProcesso", "ano", "orcamentoSigilosoSimNao"],
  IDENTITY: ["municipioNome", "municipioCnpj", "municipioEndereco", "municipioTelefone", "municipioSite"],
  ITEMS: ["quadroItensContratacao"],
  BUDGET: ["valorEstimado"],
  // DOC-MODELS (Frente C) — projetados da linha do Contract Workspace (o número oficial e o contratado nunca são digitados no modelo).
  CONTRACT: ["numero", "ano", "contratado.razaoSocial", "valorTotal"],
});

const MAX_FIELDS_PER_SECTION = 400;
const bad = (path: string, message: string): TemplateIssue => issue("SOURCE_PAYLOAD_INVALID", path, message);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export type GovernedFields = Readonly<Record<string, unknown>>;
export interface GovernedParticipation {
  readonly default?: string;
  readonly byLot?: Readonly<Record<string, string>>;
  readonly byItem?: Readonly<Record<string, string>>;
  /** MEI-DOC-JOURNEY-01 — base do limite conferida pelo SERVIDOR no registro do regime exclusivo de MEI; nunca aceita do cliente. */
  readonly meiBasis?: MeiBasis;
}
/** Padrões institucionais EXPLÍCITOS (nome da variável → valor tipado). Só variáveis elegíveis (Authority Matrix); só escopo ÓRGÃO. */
export type GovernedDefaults = Readonly<Record<string, unknown>>;
export interface RejectedDefault { readonly name: string; readonly reason: string }
export interface GovernedPayload {
  readonly sections: Readonly<Partial<Record<VariableSource2, GovernedFields>>>;
  /** Regime de participação por item/lote declarado pela pessoa (item > lote > padrão); só afeta a coluna do quadro de itens. */
  readonly participation?: GovernedParticipation;
  /** Perfil de Licitações — papéis institucionais (nome/cargo/ato/vigência). Só escopo ÓRGÃO. */
  readonly roles?: RoleAssignments;
  /** Perfil de Licitações — padrões institucionais explícitos. Só escopo ÓRGÃO. Na leitura, padrão incompatível é descartado (`defaultsRejected`). */
  readonly defaults?: GovernedDefaults;
  /** Perfil da(s) PLATAFORMA(s): master data estável (endereço oficial, regulamento, regras de cronograma). Só escopo ÓRGÃO; versionado pelo ledger. */
  readonly platforms?: PlatformProfiles;
  /** Derivado na leitura (nunca persistido): padrões que o catálogo ATUAL não aceita (incompatível/inelegível) e que NÃO são aplicados. */
  readonly defaultsRejected?: readonly RejectedDefault[];
}

export function allowedSources(scope: GovernedScope): readonly VariableSource2[] {
  return scope === "PROCESS" ? PROCESS_SCOPE_SOURCES : scope === "ORG" ? ORG_SCOPE_SOURCES : scope === "CONTRACT" ? CONTRACT_SCOPE_SOURCES
    : scope === "INSTRUMENT" ? INSTRUMENT_SCOPE_SOURCES : LEGAL_OPINION_SCOPE_SOURCES;
}

/** Valida UMA seção contra o catálogo v2 (tipos e caminhos). Devolve os campos normalizados. */
export const CANONICAL_AUTHORITY_OWNED = "CANONICAL_AUTHORITY_OWNED";
/** PR #288: a autoridade é DERIVADA (plataforma, itens, orçamento, ciclo de vida) — recusada como escrita humana no Edital. */
export const DERIVED_AUTHORITY_OWNED = "DERIVED_AUTHORITY_OWNED";

/**
 * `mode = "write"` (novo registro humano): recusa também as variáveis de projeção CANONICAL (`CANONICAL_AUTHORITY_OWNED`).
 * `mode = "read"` (padrão; releitura/revalidação do registro corrente): TOLERA valores legados nesses caminhos — o histórico do ledger
 * é preservado e eles são IGNORADOS pela composição e pela preparação (nunca promovidos a autoridade).
 */
export function validateGovernedSection(catalog: VariableCatalog2, scope: GovernedScope, source: string, fields: unknown, mode: "read" | "write" = "read"): TemplateResult<GovernedFields> {
  const allowed = allowedSources(scope) as readonly string[];
  if (!allowed.includes(source)) return fail([bad(source, `fonte ${source} não aceita campos governados neste escopo (${scope})`)]);
  if (!isObj(fields)) return fail([bad(source, "a seção deve ser um objeto { caminho → valor }")]);
  const entries = Object.entries(fields);
  if (entries.length > MAX_FIELDS_PER_SECTION) return fail([bad(source, `seção excede ${MAX_FIELDS_PER_SECTION} campos`)]);
  const owned = new Set(AUTHORITY_OWNED_PATHS[source as VariableSource2] ?? []);
  const byPath = new Map(catalog.vars.filter((v) => v.source === source).map((v) => [v.path, v] as const));
  const issues: TemplateIssue[] = [];
  const out: Record<string, unknown> = {};
  for (const [path, raw] of entries) {
    const def = byPath.get(path);
    if (!def) { issues.push(bad(`${source}.${path}`, "caminho não declarado pelo catálogo para esta fonte")); continue; }
    if (owned.has(path)) { issues.push(bad(`${source}.${path}`, "caminho de autoridade canônica (processo/identidade/itens/estimativa/divulgação): não é decisão humana")); continue; }
    if (mode === "write" && isCanonicalProjection(def.name)) {
      issues.push(bad(`${source}.${path}`, `${CANONICAL_AUTHORITY_OWNED}: a autoridade é canônica (processo/cadastro do órgão); não é decisão humana nem pode ser gravada de novo`));
      continue;
    }
    if (mode === "write" && ALWAYS_DERIVED(def.name)) {
      issues.push(bad(`${source}.${path}`, `${DERIVED_AUTHORITY_OWNED}: o valor é derivado da autoridade de origem (Perfil da plataforma, Itens, Pesquisa de Preços ou ciclo de vida); não é decisão do Edital`));
      continue;
    }
    const norm = normalizeValue2(def, raw);
    if (!norm.ok) { issues.push(bad(`${source}.${path}`, norm.reason)); continue; }
    // PP-STRUCTURED-CAPTURE-01 — coerência dos quadros da Pesquisa de Preços (art. 23, § 1º) só na ESCRITA humana; a releitura do ledger tolera o histórico.
    if (mode === "write" && def.type === "table" && Array.isArray(norm.value)) {
      const problems = ppTableProblems(def.name, norm.value as readonly Record<string, unknown>[]);
      if (problems.length) { issues.push(bad(`${source}.${path}`, problems.join(" "))); continue; }
    }
    out[path] = mode === "write" && def.type === "table" && Array.isArray(norm.value) ? canonicalizeIncisos(def.name, norm.value as Record<string, unknown>[]) : norm.value;
  }
  return issues.length ? fail(issues) : ok(out);
}

/**
 * Valida o Perfil da PLATAFORMA contra o catálogo: a forma (`validatePlatformProfiles`) e o valor de cada campo pelo TIPO da variável
 * que ele alimenta (url, string). Plataforma/campo que o catálogo não usa permanece no registro (é de outro modelo) e não é aplicado.
 */
export function validatePlatforms(catalog: VariableCatalog2, raw: unknown): { ok: true; value: PlatformProfiles } | { ok: false; issues: TemplateIssue[] } {
  const shape = validatePlatformProfiles(raw);
  if (!shape.ok) return { ok: false, issues: shape.issues.map((m) => bad("platforms", m)) };
  const byName = new Map(catalog.vars.map((v) => [v.name, v] as const));
  const issues: TemplateIssue[] = [];
  const value: Record<string, Record<string, unknown>> = {};
  for (const [slug, prof] of Object.entries(shape.value)) {
    const copy: Record<string, unknown> = { ...prof };
    for (const [name, pv] of Object.entries(PLATFORM_VARIABLES)) {
      if (pv.platform !== slug) continue;
      const def = byName.get(name);
      const v = prof[pv.field];
      if (!def || v === undefined) continue;
      const norm = normalizeValue2(def, v);
      if (!norm.ok) issues.push(bad(`platforms.${slug}.${pv.field}`, norm.reason)); else copy[pv.field] = norm.value;
    }
    value[slug] = copy;
  }
  return issues.length ? { ok: false, issues } : { ok: true, value: value as PlatformProfiles };
}

/**
 * Valida os PADRÕES institucionais contra o catálogo. `write` (registro novo) é estrito: nome desconhecido, inelegível ou valor
 * inválido é RECUSADO. `read` (releitura do ledger) é tolerante: padrão incompatível com o catálogo atual é descartado e reportado
 * (`rejected`) — nunca aplicado; nomes de OUTROS modelos (não declarados no catálogo) são preservados fora do payload.
 */
export function validateDefaults(catalog: VariableCatalog2, raw: unknown, mode: "read" | "write"): { ok: true; value: GovernedDefaults; rejected: RejectedDefault[] } | { ok: false; issues: TemplateIssue[] } {
  if (!isObj(raw)) return { ok: false, issues: [bad("defaults", "padrões devem ser um objeto { variável → valor }")] };
  const entries = Object.entries(raw);
  if (entries.length > MAX_FIELDS_PER_SECTION) return { ok: false, issues: [bad("defaults", `padrões excedem ${MAX_FIELDS_PER_SECTION} entradas`)] };
  const byName = new Map(catalog.vars.map((v) => [v.name, v] as const));
  const out: Record<string, unknown> = {};
  const rejected: RejectedDefault[] = [];
  const issues: TemplateIssue[] = [];
  for (const [name, value] of entries) {
    const def = byName.get(name);
    if (!def) { if (mode === "write") issues.push(bad(`defaults.${name}`, "variável não declarada pelo catálogo")); continue; } // outro modelo: preservada fora do payload
    const fail1 = (reason: string) => { if (mode === "write") issues.push(bad(`defaults.${name}`, reason)); else rejected.push({ name, reason }); };
    if (!isDefaultEligible(name)) { fail1("variável não elegível a padrão institucional (data do certame, objeto, quantidade, valor ou decisão jurídica casuística)"); continue; }
    if (def.type === "document_ref" || def.type === "table") { fail1("tipo de variável não aceita padrão institucional"); continue; }
    const norm = normalizeValue2(def, value);
    if (!norm.ok) { fail1(norm.reason); continue; }
    out[name] = norm.value;
  }
  return issues.length ? { ok: false, issues } : { ok: true, value: out, rejected };
}

export function validateParticipation(raw: unknown, mode: "write" | "read" = "write"): TemplateResult<GovernedParticipation> {
  if (!isObj(raw) || Object.keys(raw).some((k) => !["default", "byLot", "byItem", ...(mode === "read" ? ["meiBasis"] : [])].includes(k))) return fail([bad("participation", "participação deve ter apenas default, byLot e byItem")]);
  const issues: TemplateIssue[] = [];
  const text = (path: string, v: unknown) => { if (typeof v !== "string" || v.trim() === "" || v.length > 200) issues.push(bad(path, "regime deve ser texto não vazio (até 200)")); };
  if (raw.default !== undefined) text("participation.default", raw.default);
  for (const k of ["byLot", "byItem"] as const) {
    const m = raw[k];
    if (m === undefined) continue;
    if (!isObj(m) || Object.keys(m).length > 500) { issues.push(bad(`participation.${k}`, "mapa inválido (até 500 entradas)")); continue; }
    for (const [ref, regime] of Object.entries(m)) { if (ref.trim() === "" || ref.length > 64) issues.push(bad(`participation.${k}.${ref}`, "referência vazia ou longa demais")); text(`participation.${k}.${ref}`, regime); }
  }
  if (raw.meiBasis !== undefined && !isMeiBasis(raw.meiBasis)) issues.push(bad("participation.meiBasis", "base de conferência do regime de MEI inválida"));
  return issues.length ? fail(issues) : ok(raw as GovernedParticipation);
}

/** Regime de participação declarado para um item: item > lote > padrão; ausente ⇒ `null` (nunca inferido). */
export function participationRegimeFor(p: GovernedParticipation | undefined | null, ref: { readonly itemKey: string; readonly lotCode: string | null }): string | null {
  if (!p) return null;
  return p.byItem?.[ref.itemKey] ?? (ref.lotCode ? p.byLot?.[ref.lotCode] : undefined) ?? p.default ?? null;
}

/** Aplica campos (caminho pontuado → valor) sobre um objeto de dados aninhado. Colisão de prefixo é erro (nunca sobrescreve). */
export function applyFieldsToData(data: Record<string, unknown>, fields: GovernedFields): void {
  for (const [path, value] of Object.entries(fields)) {
    const segs = path.split(".");
    let cur = data;
    for (const seg of segs.slice(0, -1)) {
      const next = cur[seg];
      if (next === undefined) cur[seg] = {};
      else if (!isObj(next)) throw new Error(`campo governado colide com valor existente em ${path}`);
      cur = cur[seg] as Record<string, unknown>;
    }
    const leaf = segs[segs.length - 1];
    if (Object.prototype.hasOwnProperty.call(cur, leaf)) throw new Error(`campo governado duplicado em ${path}`);
    cur[leaf] = value;
  }
}

// ─── Codec do payload em `evidence` (ledger existente) ───────────────────────────────────────────────────────────

export interface EncodedPayload { readonly evidence: string[]; readonly hash: string }

/** `evidence = [schema:<s>, payload:<JSON canônico>, hash:<sha256 do payload canônico>]` (uma linha cada). */
export function encodeGovernedPayload(schema: string, payload: unknown): EncodedPayload {
  const json = templateCanonicalJson(payload);
  const hash = templateHash(payload);
  return { evidence: [`schema:${schema}`, `payload:${json}`, `hash:${hash}`], hash };
}

/** Decodifica e VERIFICA a integridade: schema esperado, JSON válido e hash recalculado. Qualquer divergência ⇒ `null`. */
export function decodeGovernedPayload(evidence: readonly string[], expectedSchema: string): { payload: unknown; hash: string } | null {
  const pick = (name: string) => evidence.find((e) => e.startsWith(`${name}:`))?.slice(name.length + 1) ?? null;
  const schema = pick("schema"), json = pick("payload"), hash = pick("hash");
  if (schema !== expectedSchema || json === null || hash === null) return null;
  let payload: unknown;
  try { payload = JSON.parse(json); } catch { return null; }
  return templateHash(payload) === hash && templateCanonicalJson(payload) === json ? { payload, hash } : null;
}

/** Caminhos que o catálogo declara para a fonte (os demais campos do registro pertencem a OUTRO modelo e são preservados/ignorados). */
export function declaredPaths(catalog: VariableCatalog2, source: string): ReadonlySet<string> {
  return new Set(catalog.vars.filter((v) => v.source === source).map((v) => v.path));
}

/**
 * Valida o payload decodificado de um registro (forma `governed-fields/1`) contra o catálogo; nunca "meio válido".
 * Um órgão/processo pode servir a VÁRIOS modelos (catálogos diferentes): os campos que o catálogo NÃO declara pertencem a outro
 * modelo e são IGNORADOS na leitura (não entram nos dados nem no digest); os que ele declara são validados por tipo.
 */
export function validateGovernedPayload(catalog: VariableCatalog2, scope: GovernedScope, raw: unknown): TemplateResult<GovernedPayload> {
  if (!isObj(raw) || !isObj(raw.sections) || Object.keys(raw).some((k) => !["sections", "participation", "roles", "defaults", "platforms"].includes(k))) return fail([bad("", "payload deve ter { sections, participation?, roles?, defaults?, platforms? }")]);
  const issues: TemplateIssue[] = [];
  const sections: Partial<Record<VariableSource2, GovernedFields>> = {};
  for (const [source, fields] of Object.entries(raw.sections)) {
    const mine = isObj(fields) ? Object.fromEntries(Object.entries(fields).filter(([p]) => declaredPaths(catalog, source).has(p))) : fields;
    const r = validateGovernedSection(catalog, scope, source, mine);
    if (!r.ok) issues.push(...r.issues); else sections[source as VariableSource2] = r.value;
  }
  let participation: GovernedParticipation | undefined;
  if (raw.participation !== undefined) {
    if (scope !== "PROCESS") issues.push(bad("participation", "participação só existe no escopo do processo"));
    else { const p = validateParticipation(raw.participation, "read"); if (!p.ok) issues.push(...p.issues); else participation = p.value; }
  }
  let roles: RoleAssignments | undefined;
  if (raw.roles !== undefined) {
    if (scope !== "ORG") issues.push(bad("roles", "papéis institucionais só existem no escopo do órgão"));
    else { const r = validateRoleAssignments(raw.roles); if (!r.ok) issues.push(...r.issues.map((m) => bad("roles", m))); else roles = r.value; }
  }
  let platforms: PlatformProfiles | undefined;
  if (raw.platforms !== undefined) {
    if (scope !== "ORG") issues.push(bad("platforms", "o Perfil da plataforma só existe no escopo do órgão"));
    else { const pl = validatePlatforms(catalog, raw.platforms); if (!pl.ok) issues.push(...pl.issues); else platforms = pl.value; }
  }
  let defaults: GovernedDefaults | undefined;
  let defaultsRejected: RejectedDefault[] | undefined;
  if (raw.defaults !== undefined) {
    if (scope !== "ORG") issues.push(bad("defaults", "padrões institucionais só existem no escopo do órgão"));
    else { const d = validateDefaults(catalog, raw.defaults, "read"); if (!d.ok) issues.push(...d.issues); else { defaults = d.value; if (d.rejected.length) defaultsRejected = d.rejected; } }
  }
  return issues.length ? fail(issues) : ok({
    sections, ...(participation ? { participation } : {}), ...(roles ? { roles } : {}), ...(platforms ? { platforms } : {}), ...(defaults ? { defaults } : {}), ...(defaultsRejected ? { defaultsRejected } : {}),
  });
}
