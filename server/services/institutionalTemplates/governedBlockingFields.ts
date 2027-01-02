/**
 * Dados obrigatórios do PROCESSO que ainda faltam para compor/emitir um documento e que têm entrada governada existente
 * (`institutionalTemplates.governed.recordProcessFields`). Função de LEITURA compartilhada pela Instrução da Contratação Direta e pela
 * jornada DFD/PP/ETP/TR da Licitação — uma só regra de "o que a tela pode pedir", nenhum motor ou caminho de escrita novo.
 * Nada é preenchido pelo servidor; documentos oficiais (document_ref) nunca entram (são escolhidos por pin).
 */
import { readGovernedRecord } from "./governedFieldsStore";
import { PROCESS_SCOPE_SOURCES, instrumentKindOfPath, isContractMinutePath, isExtinctionPath } from "../../domain/institutionalTemplates/governedSources";
import { labelOfVariable } from "../../domain/institutionalTemplates/progressiveDraft";
import { canonicalProjectedPaths } from "../../domain/institutionalTemplates/canonicalProjectionPolicy";
import { ALWAYS_DERIVED } from "../../domain/institutionalTemplates/certameAuthority";
import { authorityEntryOf, type EntryPoint } from "../../domain/institutionalTemplates/editalAuthorityMatrix";
import type { VariableCatalog2, VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { listContextFacts } from "../../db/procurementContext";
import { ADJUDICATION_DECISION_TEXT, adjudicationFormSelection } from "../../domain/adjudicationFormSelection";
import { describePriceSourceGaps } from "../../domain/priceResearchSources";
import { DOCUMENT_PROPOSAL_PROFILES, divergentRegisteredTexts, registeredTextFor } from "../../domain/documentFieldProposals";
import { TR_ADJUDICATION_VARIABLE } from "./editalContextReuse";
import { loadPriceSources } from "./priceResearchSourcesService";
import { PIECES_TABLE_VARIABLE, pieceSuggestions, type TechnicalPiece } from "../../domain/technicalPieces";
import { ART23_PARAMETROS, PP_QUADRO_FONTES, PP_QUADRO_PARAMETROS } from "../../../shared/ppTableRules";

const EVIDENCE_PATHS: readonly string[] = [...new Set(Object.values(DOCUMENT_PROPOSAL_PROFILES).flatMap((p) => p.evidence.map((e) => e.path)))];

/** Tipos que a tela registra com um campo simples (texto, data, número, lista de opções do catálogo, sim/não); os demais seguem para os painéis próprios. */
const SIMPLE_TYPES: ReadonlySet<string> = new Set(["string", "text", "date", "integer", "number", "enum", "boolean"]);
/** PP-STRUCTURED-CAPTURE-01 — quadros (tabela) e listas de valores simples do PROCESSO também têm entrada na tela (mesma rota governada). */
const SCALAR_CELL_TYPES: ReadonlySet<string> = new Set(["string", "text", "date", "integer", "number", "boolean", "money"]);
const isCapturableStructure = (def: VariableDef2): boolean =>
  def.source === "PROCESS" && (
    (def.type === "table" && !!def.columns?.length && def.columns.every((c) => SCALAR_CELL_TYPES.has(c.type)))
    || (def.type === "list" && SCALAR_CELL_TYPES.has(def.itemType ?? "string")));

export interface GovernedTableColumn { readonly key: string; readonly type: string; readonly label: string; readonly required: boolean }
export interface GovernedBlockingField {
  readonly name: string; readonly source: string; readonly path: string; readonly label: string; readonly type: string; readonly enumValues?: readonly string[];
  /** Quadro (`table`): colunas do catálogo; lista (`list`): tipo do item. */
  readonly columns?: readonly GovernedTableColumn[]; readonly itemType?: string;
  /** Valor JÁ registrado (quadro/lista): a tela reabre o que existe, nada é perdido. */
  readonly currentValue?: unknown;
  /** Linhas SUGERIDAS por dados já cadastrados (ex.: cotações do processo). Só leitura: viram dado do processo quando a pessoa confere e registra. */
  readonly suggestedRows?: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly suggestionNote?: string;
  /** Texto do botão que usa as linhas sugeridas; `suggestionReplaces` ⇒ oferecido também quando já há quadro registrado. */
  readonly suggestionAction?: string; readonly suggestionReplaces?: boolean;
  /** LICIGOV-FAST-PROCUREMENT-01 — texto que uma pessoa JÁ registrou em documento anterior e serve a este campo. Só leitura: a pessoa escolhe usar. */
  readonly suggestedValue?: string; readonly suggestedFrom?: string;
}
export interface GovernedCaptureView {
  readonly catalogVersion: string;
  /** `null` ⇒ registro ilegível: a tela não oferece gravação (nunca sobrescreve um registro que não conseguiu ler). */
  readonly processRecordRevision: number | null;
  readonly blockingFields: readonly GovernedBlockingField[];
  /** Valores JÁ registrados dos caminhos que a gravação da seção substitui: reenviados junto, nada é apagado. */
  readonly currentBySource: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** Textos do registro do processo (de qualquer documento) que apoiam o reaproveitamento e as propostas; só leitura. */
  readonly registeredTexts?: Readonly<Record<string, string>>;
  /** Licitação — pendências com origem própria (fora da captura): rótulo do catálogo e onde se resolvem. Só orientação. */
  readonly elsewhere?: Readonly<Record<string, { readonly label: string; readonly where: string | null }>>;
  /** MINUTA-REUSE-01 — pendências que são FATO do processo (unidade requisitante e parâmetros do TR): propostas conferidas são registradas por rota própria. */
  readonly contextFields?: readonly { readonly name: string; readonly label: string; readonly type: string; readonly destination: "requesting_unit" | "tr_param" }[];
}

export const ENTRY_LABEL: Partial<Record<EntryPoint, string>> = {
  TR_SECTION: "Em “Parâmetros estruturados da contratação”, na aba do TR", ORG_PROFILE: "No Perfil de Licitações do órgão", PLATFORM_PROFILE: "No Perfil de Licitações do órgão",
  ITEMS: "Nos Itens da contratação", PRICE_RESEARCH: "Na Pesquisa de Preços e no orçamento", PROCESS_BUDGET: "Na dotação orçamentária do processo",
  ORG_REGISTRY: "No cadastro do órgão", REQUESTING_UNIT: "Em “Unidade requisitante”, nesta tela", CERTAME_CONFIG: "Na preparação do Edital",
};

/** PB-DOC-JOURNEY-01 — no Projeto Básico os mesmos parâmetros são registrados na própria etapa (um só registro, lido também pelo TR e pelo Edital). */
export const PB_PARAMS_PLACE = "Em “Parâmetros estruturados da contratação”, na etapa do Projeto Básico";

/** `pendingPaths` = caminhos `vars.<nome>` ausentes (MISSING_REQUIRED do preflight BLOQUEADO ou lacunas da minuta progressiva). */
export async function computeGovernedCapture(p: {
  readonly organizationId: number; readonly processId: string; readonly catalog: VariableCatalog2; readonly pendingPaths: readonly string[];
  /** Orienta onde resolver o que tem origem própria (só Licitação: as telas indicadas são dela). */
  readonly guideElsewhere?: boolean;
  /**
   * DIRECT-CONTRACT-EXTINCTION-DELTA-01 — captura dos fatos da EXTINÇÃO de um contrato de origem Direta: o registro é o do próprio contrato
   * (`<contrato>:extinction`), só os caminhos da extinção são oferecidos e a gravação usa `governed.recordContractExtinctionFields`. O registro
   * da instrução (protegido) nunca é lido para gravação nem oferecido como destino.
   */
  readonly extinctionContractId?: string;
  /**
   * DIRECT-CONTRACT-MODEL-ADOPTION-01 — captura dos fatos da MINUTA contratual de um contrato de origem Direta: registro do próprio contrato
   * (`<contrato>:contract`), só os caminhos da minuta (designações, garantia, reajuste, origem) e gravação por `governed.recordContractMinuteFields`.
   * A instrução ratificada nunca é lida para gravação nem oferecida como destino; fato da instrução ausente continua pendência explícita.
   */
  readonly minuteContractId?: string;
  /** PB-DOC-JOURNEY-01 — peças técnicas registradas no processo, oferecidas ao Projeto Básico (só leitura). */
  readonly technicalPieces?: readonly TechnicalPiece[];
  /** Onde se registram os parâmetros do TR quando o documento desta etapa não é o TR. */
  readonly paramsPlace?: string;
}): Promise<GovernedCaptureView> {
  const { catalog } = p;
  const pieces = p.technicalPieces?.length ? pieceSuggestions(p.technicalPieces) : null;
  const byName = new Map<string, VariableDef2>(catalog.vars.map((v) => [v.name, v]));
  // Mesmo critério da gravação governada (governedSourceService.record): fora projeções canônicas, derivados e caminhos de instrumento.
  const replaced = (v: VariableDef2): boolean => !canonicalProjectedPaths(catalog.vars, v.source).has(v.path) && !ALWAYS_DERIVED(v.name)
    && !(v.source === "PROCESS" && instrumentKindOfPath(v.path) !== undefined);
  const extinction = p.extinctionContractId !== undefined;
  const minute = p.minuteContractId !== undefined;
  const instrumentRecord = extinction || minute;
  const writable = (v: VariableDef2): boolean => instrumentRecord
    // Origem Direta: SÓ os fatos da extinção / da minuta; a designação do gestor (parâmetro do TR nas licitações) é do contrato aqui.
    ? v.source === "PROCESS" && (extinction ? isExtinctionPath(v.path) : isContractMinutePath(v.path)) && !canonicalProjectedPaths(catalog.vars, v.source).has(v.path) && !ALWAYS_DERIVED(v.name)
    : replaced(v)
    // Variável com ORIGEM PRÓPRIA na Authority Matrix (Itens, Pesquisa/orçamento, Perfil, Configuração do certame…): o dado é registrado
    // uma só vez na origem — a captura genérica nunca cria um segundo caminho de escrita para ele.
    && authorityEntryOf(v.name) === undefined;
  const blockingFields = p.pendingPaths.flatMap((path) => {
    const def = byName.get(path.replace(/^vars\./, ""));
    if (!def || def.type === "document_ref" || !(PROCESS_SCOPE_SOURCES as readonly string[]).includes(def.source) || !(SIMPLE_TYPES.has(def.type) || isCapturableStructure(def) || (instrumentRecord && def.type === "duration")) || !writable(def)) return [];
    return [{
      name: def.name, source: def.source, path: def.path, label: def.type === "table" ? tableLabel(labelOfVariable(def, def.name)) : labelOfVariable(def, def.name), type: def.type,
      ...(def.type === "enum" && def.enumValues ? { enumValues: def.enumValues } : {}),
      ...(def.type === "table" ? { columns: (def.columns ?? []).map((c) => ({ key: c.key, type: c.type, label: c.label, required: c.required !== false })) } : {}),
      ...(def.type === "list" ? { itemType: def.itemType ?? "string" } : {}),
    }];
  }).filter((f, i, all) => all.findIndex((x) => x.name === f.name) === i);
  const record = await (instrumentRecord
    ? readGovernedRecord(p.organizationId, "INSTRUMENT", extinction ? `${p.extinctionContractId}:extinction` : `${p.minuteContractId}:contract`, catalog)
    : readGovernedRecord(p.organizationId, "PROCESS", p.processId, catalog)).catch(() => undefined);
  const currentBySource: Record<string, Record<string, unknown>> = {};
  for (const source of new Set(blockingFields.map((f) => f.source))) {
    // A gravação substitui a seção inteira: preserva TODO valor já registrado que ela substituiria (inclusive de origem própria).
    const declared = new Set(catalog.vars.filter((v) => v.source === source && (instrumentRecord ? writable(v) : replaced(v))).map((v) => v.path));
    const section = (record?.payload.sections as Record<string, Record<string, unknown>> | undefined)?.[source] ?? {};
    currentBySource[source] = Object.fromEntries(Object.entries(section).filter(([path]) => declared.has(path)));
  }
  // Quadros/listas: reabre o valor registrado e oferece SUGESTÕES de dados já cadastrados (nunca gravadas pelo servidor).
  const enriched: GovernedBlockingField[] = [];
  // O registro da instrução/instrumento da Direta tem assunto próprio: o reaproveitamento entre documentos é só do registro do processo.
  const processSection = instrumentRecord ? undefined : (record?.raw.sections as Record<string, Record<string, unknown>> | undefined)?.PROCESS;
  for (const f of blockingFields) {
    const text = f.type === "text" || f.type === "string" ? registeredTextFor(f.name, processSection) ?? pieces?.values[f.name] ?? null : null;
    if (text) {
      const own = currentBySource[f.source]?.[f.path];
      enriched.push({ ...f, ...(typeof own === "string" ? { currentValue: own } : {}), suggestedValue: text.value, suggestedFrom: text.from });
      continue;
    }
    if (f.type !== "table" && f.type !== "list") { enriched.push(f); continue; }
    const cur = currentBySource[f.source]?.[f.path];
    const withCurrent = cur !== undefined ? { ...f, currentValue: cur } : f;
    if (f.name === PIECES_TABLE_VARIABLE && pieces) {
      enriched.push({
        ...withCurrent, suggestedRows: pieces.rows, suggestionAction: "Usar as peças registradas", suggestionReplaces: true,
        suggestionNote: `${cur === undefined ? "" : "A relação gravada não corresponde às peças registradas hoje. "}Os dados vêm do que foi declarado em cada peça; responsável técnico, ART ou RRT em branco continuam pendentes.`,
      });
      continue;
    }
    enriched.push(cur === undefined ? { ...withCurrent, ...(await suggestionsFor(f.name, p.organizationId, p.processId)) } : withCurrent);
  }
  const captured = new Set(enriched.map((f) => f.name));
  const contextFields = (p.guideElsewhere ? [...new Set(p.pendingPaths)] : []).flatMap((path) => {
    const def = byName.get(path.replace(/^vars\./, ""));
    const entry = def ? authorityEntryOf(def.name)?.entry : undefined;
    return def && (entry === "REQUESTING_UNIT" || entry === "TR_SECTION") && def.type !== "document_ref" && def.type !== "table"
      ? [{ name: def.name, label: labelOfVariable(def, def.name), type: def.type, destination: entry === "REQUESTING_UNIT" ? "requesting_unit" as const : "tr_param" as const }] : [];
  });
  const elsewhere = Object.fromEntries((p.guideElsewhere ? p.pendingPaths : []).flatMap((path) => {
    const def = byName.get(path.replace(/^vars\./, ""));
    if (!def || captured.has(def.name)) return [];
    const entry = authorityEntryOf(def.name)?.entry;
    return [[def.name, { label: labelOfVariable(def, def.name), where: def.type === "document_ref" ? "Em “Documentos citados”, quando houver versão oficial" : (entry === "TR_SECTION" ? p.paramsPlace : undefined) ?? (entry && ENTRY_LABEL[entry]) ?? null }]];
  }));
  return { catalogVersion: catalog.version, processRecordRevision: record === undefined ? null : record?.revision ?? 0, blockingFields: enriched, currentBySource, ...(processSection ? { registeredTexts: evidenceTexts(processSection) } : {}), ...(p.guideElsewhere ? { elsewhere, contextFields } : {}) };
}

/**
 * LICIGOV-FAST-PROCUREMENT-01 — textos do ETP/TR que diferem do documento anterior (ex.: a justificativa do DFD foi corrigida depois). A pessoa vê os dois
 * e decide; nada é trocado sozinho. `null` ⇒ nenhuma diferença.
 */
export async function computeTextDivergences(p: { readonly organizationId: number; readonly processId: string; readonly catalog: VariableCatalog2 }): Promise<GovernedCaptureView | null> {
  const record = await readGovernedRecord(p.organizationId, "PROCESS", p.processId, p.catalog).catch(() => undefined);
  const section = (record?.raw.sections as Record<string, Record<string, unknown>> | undefined)?.PROCESS;
  // Forma de adjudicação digitada no TR ≠ decisão confirmada depois nos Itens: mesma regra (mostra as duas, não troca).
  const adjVar = p.catalog.vars.find((v) => v.name === TR_ADJUDICATION_VARIABLE && v.source === "PROCESS");
  const declared = adjVar && section ? section[adjVar.path] : undefined;
  const form = typeof declared === "string" && declared ? adjudicationFormSelection(await listContextFacts(p.organizationId, p.processId)).form : null;
  const decided = form ? ADJUDICATION_DECISION_TEXT[form] : null;
  const names = [...divergentRegisteredTexts(section), ...(decided && decided !== declared && adjVar!.enumValues?.includes(decided) ? [TR_ADJUDICATION_VARIABLE] : [])];
  if (names.length === 0) return null;
  const view = await computeGovernedCapture({ ...p, pendingPaths: names.map((n) => `vars.${n}`) });
  const blockingFields = view.blockingFields.map((f) => (f.name === TR_ADJUDICATION_VARIABLE
    ? { ...f, currentValue: declared, suggestedValue: decided!, suggestedFrom: "forma de adjudicação confirmada no processo" } : f));
  return blockingFields.length ? { ...view, blockingFields } : null;
}

const evidenceTexts = (section: Readonly<Record<string, unknown>>): Record<string, string> => Object.fromEntries(
  EVIDENCE_PATHS.flatMap((path) => (typeof section[path] === "string" && (section[path] as string).trim() ? [[path, section[path] as string]] : [])));

/** Sugestões por variável (só leitura). Quadro de parâmetros: a estrutura legal (I a V) sem a escolha; quadro de fontes: cotações cadastradas do processo. */
async function suggestionsFor(name: string, organizationId: number, processId: string): Promise<Pick<GovernedBlockingField, "suggestedRows" | "suggestionNote">> {
  if (name === PP_QUADRO_PARAMETROS) {
    return { suggestedRows: ART23_PARAMETROS.map((p) => ({ inciso: p.inciso, parametro: p.parametro })), suggestionNote: "Estrutura do art. 23, § 1º. Informe, em cada inciso, se o parâmetro foi utilizado." };
  }
  if (name === PP_QUADRO_FONTES) {
    const sources = await loadPriceSources(organizationId, processId).catch(() => null);
    if (!sources) return {};
    const gaps = describePriceSourceGaps(sources, "foram sugeridas");
    if (sources.rows.length === 0) return gaps ? { suggestionNote: `Nenhuma cotação cadastrada pôde ser aproveitada: ${gaps}.` } : {};
    return {
      suggestedRows: sources.rows.map((r) => ({ ...r })),
      suggestionNote: `Cotações já cadastradas no processo (declaradas, não verificadas): ${sources.rows.length}.${gaps ? ` ${gaps}.` : ""} Complete o que faltar: inciso, data de acesso, documento de suporte e situação.`,
    };
  }
  return {};
}

/** Rótulo do quadro para a pessoa: remove notas técnicas do catálogo ("(PENDENTE: …)", "(validações … não executadas)") que não são parte do nome. */
const tableLabel = (l: string): string => l.replace(/\s*\((?:PENDENTE|validações)[^)]*\)/gi, "").replace(/\s+/g, " ").trim();
