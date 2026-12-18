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

export interface BlockingField { readonly name: string; readonly source: string; readonly path: string; readonly label: string; readonly type: string; readonly enumValues?: readonly string[] }

/**
 * Escritas do registro governado para os dados obrigatórios digitados — UMA por fonte (CAS encadeado no chamador). Só valores
 * preenchidos; número convertido; nada é presumido para o que ficou em branco.
 */
export function blockingFieldWrites(
  fields: readonly BlockingField[], edits: Readonly<Record<string, string>>, currentBySource: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {},
): Array<{ source: string; fields: Record<string, unknown> }> {
  const bySource = new Map<string, Record<string, unknown>>();
  for (const f of fields) {
    const raw = (edits[f.name] ?? "").trim();
    if (!raw) continue;
    const value = f.type === "integer" || f.type === "number" ? Number(raw) : f.type === "boolean" ? raw === "true" : raw;
    if (typeof value === "number" && (!Number.isFinite(value) || (f.type === "integer" && !Number.isInteger(value)))) continue;
    // A gravação substitui a seção da fonte: os valores já registrados seguem junto (nada apagado em silêncio).
    bySource.set(f.source, { ...(currentBySource[f.source] ?? {}), ...(bySource.get(f.source) ?? {}), [f.path]: value });
  }
  return [...bySource].map(([source, fields]) => ({ source, fields }));
}
