import { ppTableProblems } from "../../../shared/ppTableRules";
/**
 * DIRECT-PROCUREMENT-COMPOSITION-FAST-01 — lógica pura da seção "Minuta da instrução" da Contratação Direta (sem DOM, testável).
 * A composição usa a rota comum do motor documental (`institutionalTemplates.compose.generate`); aqui só se monta o pedido e os rótulos.
 */
export type RefKind = "TR" | "ETP" | "DFD" | "PESQUISA" | "PROJETO_BASICO";
export interface OfficialPin { readonly documentId: string; readonly version: number; readonly contentHash: string }
export interface ReferenceView { readonly kind: RefKind; readonly required: boolean; readonly current: (OfficialPin & { readonly title: string }) | null }

export const REF_LABEL: Readonly<Record<RefKind, string>> = {
  TR: "Termo de Referência", ETP: "Estudo Técnico Preliminar", DFD: "Documento de Formalização da Demanda",
  PESQUISA: "Relatório de Pesquisa de Preços", PROJETO_BASICO: "Projeto Básico",
};

export const INSTRUCTION_KIND = "contr_direta" as const;
export const INSTRUCTION_TYPE = "instrucao_direta" as const;

/** Título estável da minuta (o mesmo pedido gera o mesmo M1 — idempotência do motor). */
export function instructionTitle(processNumber: string): string {
  return `Instrução da Contratação Direta — Processo ${processNumber}`;
}

/** Só os pins escolhidos que ainda correspondem à versão oficial VIGENTE (versão superada é descartada, nunca enviada). */
export function effectivePins(references: readonly ReferenceView[], chosen: Partial<Record<RefKind, OfficialPin>>): Partial<Record<RefKind, OfficialPin>> {
  const out: Partial<Record<RefKind, OfficialPin>> = {};
  for (const r of references) {
    const pin = chosen[r.kind];
    if (pin && r.current && pin.documentId === r.current.documentId && pin.version === r.current.version && pin.contentHash === r.current.contentHash) {
      out[r.kind] = pin;
    }
  }
  return out;
}

/** Documentos obrigatórios sem versão oficial emitida no processo (a minuta não compõe sem eles; emitir na seção própria). */
export function missingOfficialDocuments(references: readonly ReferenceView[]): RefKind[] {
  return references.filter((r) => r.required && !r.current).map((r) => r.kind);
}

/** Pedido da composição pela rota comum (mesmo contrato da Licitação/Contratos): recompor exige o hash visto da minuta atual (CAS). */
export function composeRequest(p: {
  workspaceId: string; processNumber: string; pins: Partial<Record<RefKind, OfficialPin>>;
  draftHash: string | null; confirmReplace: boolean;
}) {
  return {
    processId: p.workspaceId, documentKind: INSTRUCTION_KIND, documentType: INSTRUCTION_TYPE, scope: {},
    title: instructionTitle(p.processNumber), officialPins: p.pins,
    ...(p.draftHash ? { recompose: { expectedContentHash: p.draftHash, ...(p.confirmReplace ? { confirmReplace: true } : {}) } } : {}),
  };
}

/** Nome técnico de variável do catálogo → rótulo legível ("decisao.etpElaborado" → "ETP elaborado"). */
export function variableLabel(name: string): string {
  const last = name.split(".").pop() ?? name;
  const words = last.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").trim();
  const fixed = words.replace(/\b(Etp|Tr|Dfd|Cnpj|Cpf)\b/gi, (w) => w.toUpperCase());
  return fixed ? fixed.charAt(0).toUpperCase() + fixed.slice(1) : name;
}

export const shortHash = (h: string | null | undefined): string => (h ? h.slice(0, 8) : "—");

export interface BlockingColumn { readonly key: string; readonly type: string; readonly label: string; readonly required: boolean }
export interface BlockingField {
  readonly name: string; readonly source: string; readonly path: string; readonly label: string; readonly type: string; readonly enumValues?: readonly string[];
  /** PP-STRUCTURED-CAPTURE-01 — quadro (`table`) e lista (`list`) do processo. */
  readonly columns?: readonly BlockingColumn[]; readonly itemType?: string; readonly currentValue?: unknown;
  readonly suggestedRows?: ReadonlyArray<Readonly<Record<string, unknown>>>; readonly suggestionNote?: string;
  /** Texto do botão das linhas sugeridas; `suggestionReplaces` ⇒ oferecido também sobre quadro já registrado. */
  readonly suggestionAction?: string; readonly suggestionReplaces?: boolean;
  /** Texto que uma pessoa já registrou em documento anterior e serve a este campo; só entra por escolha da pessoa. */
  readonly suggestedValue?: string; readonly suggestedFrom?: string;
}

/** Linha em edição de um quadro: tudo texto digitado ("" = em branco); dinheiro em reais ("1.234,56"); Sim/Não como "true"/"false". */
export type EditableRow = Record<string, string>;

/** Reais digitados (pt-BR ou ponto decimal) → centavos inteiros; inválido ⇒ null. */
export function reaisTextToCents(raw: string): number | null {
  const t = raw.trim().replace(/^R\$\s*/, "");
  if (!t) return null;
  const norm = /,/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t;
  if (!/^\d+(\.\d{1,2})?$/.test(norm)) return null;
  return Math.round(Number(norm) * 100);
}
const centsToReaisText = (c: number): string => (c / 100).toFixed(2).replace(".", ",");

/** Valor canônico (registrado ou sugerido) → linha editável. */
export function rowToEditable(columns: readonly BlockingColumn[], row: Readonly<Record<string, unknown>>): EditableRow {
  const out: EditableRow = {};
  for (const c of columns) {
    const v = row[c.key];
    out[c.key] = v === undefined || v === null ? "" : c.type === "money" && typeof v === "number" ? centsToReaisText(v) : typeof v === "boolean" ? String(v) : String(v);
  }
  return out;
}

/** Linha editável → linha canônica (célula em branco omitida; dinheiro inválido fica como texto inválido para o servidor recusar). */
function editableToRow(columns: readonly BlockingColumn[], row: Readonly<EditableRow>): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const c of columns) {
    const raw = (row[c.key] ?? "").trim();
    if (!raw) continue;
    if (c.type === "boolean") out[c.key] = raw === "true";
    else if (c.type === "money") { const cents = reaisTextToCents(raw); out[c.key] = cents ?? raw; }
    else if (c.type === "integer" || c.type === "number") { const n = Number(raw); out[c.key] = Number.isFinite(n) ? n : raw; }
    else out[c.key] = raw;
  }
  return Object.keys(out).length ? out : null; // linha inteiramente em branco é descartada
}

/** Linhas editáveis (JSON na edição) → linhas canônicas; linhas em branco removidas. */
export function tableRowsOf(field: BlockingField, edit: string | undefined): Array<Record<string, unknown>> | null {
  if (edit === undefined || edit === "") return null;
  let parsed: unknown;
  try { parsed = JSON.parse(edit); } catch { return null; }
  if (!Array.isArray(parsed)) return null;
  return (parsed as EditableRow[]).map((r) => editableToRow(field.columns ?? [], r)).filter((r): r is Record<string, unknown> => r !== null);
}

/** Pendências (texto simples) de um quadro editado ANTES de gravar: célula obrigatória em branco e coerência do quadro (mesma regra do servidor). */
export function tableProblems(field: BlockingField, edit: string | undefined): string[] {
  const rows = tableRowsOf(field, edit);
  if (rows === null) return [];
  if (rows.length === 0) return ["Inclua ao menos uma linha."];
  const out: string[] = [];
  rows.forEach((r, i) => {
    for (const c of field.columns ?? []) {
      if (c.required && (r[c.key] === undefined || r[c.key] === "")) out.push(`Linha ${i + 1}: preencha "${c.label}".`);
      else if (c.type === "money" && typeof r[c.key] === "string") out.push(`Linha ${i + 1}: "${c.label}" não é um valor em reais válido.`);
      else if ((c.type === "integer" || c.type === "number") && typeof r[c.key] === "string") out.push(`Linha ${i + 1}: "${c.label}" deve ser numérico.`);
    }
  });
  if (out.length === 0) out.push(...ppTableProblems(field.name, rows));
  return out;
}

/**
 * Escritas do registro governado para os dados obrigatórios digitados — UMA por fonte (CAS encadeado no chamador). Só valores
 * preenchidos; número convertido; nada é presumido para o que ficou em branco.
 */
export function blockingFieldWrites(
  fields: readonly BlockingField[], edits: Readonly<Record<string, string>>, currentBySource: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {},
): Array<{ source: string; fields: Record<string, unknown> }> {
  const bySource = new Map<string, Record<string, unknown>>();
  for (const f of fields) {
    if (f.type === "table") {
      const rows = tableRowsOf(f, edits[f.name]);
      // Só grava quadro completo e coerente (o servidor valida de novo): quadro com pendência fica fora da gravação e a tela mostra o motivo.
      if (!rows || rows.length === 0 || rows.some((r) => (f.columns ?? []).some((c) => c.required && (r[c.key] === undefined || r[c.key] === "" || (c.type === "money" && typeof r[c.key] === "string"))))) continue;
      bySource.set(f.source, { ...(currentBySource[f.source] ?? {}), ...(bySource.get(f.source) ?? {}), [f.path]: rows });
      continue;
    }
    if (f.type === "list") {
      const items = (edits[f.name] ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
      if (items.length === 0) continue;
      bySource.set(f.source, { ...(currentBySource[f.source] ?? {}), ...(bySource.get(f.source) ?? {}), [f.path]: items });
      continue;
    }
    const raw = (edits[f.name] ?? "").trim();
    if (!raw) continue;
    if (f.type === "duration") {
      // "quantidade|unidade" (extinção de contrato de origem Direta): só grava duração completa e válida; o servidor valida de novo.
      const [amount, unit] = raw.split("|");
      const n = Number(amount);
      if (!unit || !Number.isFinite(n) || n <= 0) continue;
      bySource.set(f.source, { ...(currentBySource[f.source] ?? {}), ...(bySource.get(f.source) ?? {}), [f.path]: { amount: n, unit } });
      continue;
    }
    const value = f.type === "integer" || f.type === "number" ? Number(raw) : f.type === "boolean" ? raw === "true" : raw;
    if (typeof value === "number" && (!Number.isFinite(value) || (f.type === "integer" && !Number.isInteger(value)))) continue;
    // A gravação substitui a seção da fonte: os valores já registrados seguem junto (nada apagado em silêncio).
    bySource.set(f.source, { ...(currentBySource[f.source] ?? {}), ...(bySource.get(f.source) ?? {}), [f.path]: value });
  }
  return [...bySource].map(([source, fields]) => ({ source, fields }));
}

/**
 * PP-STRUCTURED-CAPTURE-01 — onde resolver uma pendência que NÃO tem entrada na captura genérica (origem própria). Orientação apenas:
 * nada é preenchido nem dispensado. Variável sem origem própria conhecida ⇒ `null` (a captura genérica a oferece).
 */
export function pendingResolutionHint(name: string): string | null {
  if (/^(controle\.orcamentoSigilosoSimNao|controle\.dataDivulgacaoPrevista|julgamento\.momentoDivulgacaoOrcamento)$/.test(name)) return "Divulgação do orçamento (cartão de orçamento desta aba)";
  if (/^julgamento\.(dataOrcamentoEstimado|valorEstimado)$/.test(name)) return "Data-base do orçamento (cartão de orçamento desta aba) e Itens da contratação";
  if (name.startsWith("processo.quadroItensContratacao")) return "Itens da contratação (aba própria)";
  if (/^contratacao\.(gestor|fiscal)Contrato$/.test(name)) return "Em “Parâmetros estruturados da contratação”, na aba do TR";
  if (name.startsWith("politica.")) return "Perfil de Licitações do órgão";
  return null;
}
