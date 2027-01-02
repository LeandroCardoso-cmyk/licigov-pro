/**
 * MINUTA-REUSE-01 (E) — revisão consolidada do processo: UMA linha por informação, com valor, estado, origem, documentos afetados e onde resolver. Puro.
 * A informação é identificada pela dependência que o compositor registrou em cada marcador, nunca pelo texto dele.
 */
import type { DraftMarkerKind, DraftMarkerRef } from "./institutionalTemplates/draftMarkers";

export const REVIEW_DOCUMENTS = ["dfd", "etp", "pesquisa_precos", "tr", "edital"] as const;
export type ReviewDocument = (typeof REVIEW_DOCUMENTS)[number];
/** PB-DOC-JOURNEY-01 — a jornada comum mais o Projeto Básico, que só aparece quando o processo o adota (decisão registrada, minuta ou versão oficial). */
export const PROCESS_DOCUMENTS = ["dfd", "etp", "pesquisa_precos", "tr", "projeto_basico", "edital"] as const;
export type ProcessDocument = (typeof PROCESS_DOCUMENTS)[number];
/** Nome do documento na linha do tempo (o Projeto Básico não tem sigla; os demais seguem como sempre foram gravados). */
export const timelineDocumentName = (kind: string): string => (kind === "projeto_basico" ? "Projeto Básico" : kind.toUpperCase());

/** Os quatro estados do texto: redação fixa do modelo, dado recuperado de fonte, sugestão da IA e pendência. */
export type InformationState = "TEXTO_DO_MODELO" | "RECUPERADO" | "SUGESTAO_IA" | "PENDENCIA";

export interface ReviewAction {
  readonly where: string;
  /** Documento em cuja etapa se resolve, quando é o caso. */
  readonly document?: ProcessDocument;
  /** Catálogo que lê o dado, quando a ação é mantê-lo depois de conferir o documento atual. */
  readonly catalogVersion?: string;
  readonly kind: "registrar" | "conferir" | "confirmar_perfil" | "corrigir_cadastro" | "emitir_documento" | "conferir_texto" | "conferir_fonte";
}
export interface ReviewRow {
  readonly key: string; readonly label: string; readonly state: InformationState;
  /** Aparece no texto como `[REVISAR: …]` ou depende de nova conferência. */
  readonly open: boolean;
  readonly value: string | null; readonly origin: string | null;
  readonly documents: readonly { readonly kind: ProcessDocument; readonly occurrences: number }[];
  readonly action: ReviewAction | null;
  /** Outras decisões que condicionam o mesmo trecho. */
  readonly dependsOn?: readonly string[];
}

export interface ReviewDocumentInput {
  readonly kind: ProcessDocument;
  readonly markers: readonly DraftMarkerRef[];
  /** Descrição de cada informação neste documento; a primeira disponível vale para a linha. */
  readonly describe: (key: string, kinds: ReadonlySet<DraftMarkerKind>) => { readonly label: string; readonly value: string | null; readonly origin: string | null; readonly action: ReviewAction | null };
  /** Dados já recuperados de registro, sem marcador. */
  readonly recovered: readonly { readonly key: string; readonly label: string; readonly value: string; readonly origin: string }[];
}

const stateOf = (key: string, kinds: ReadonlySet<DraftMarkerKind>): InformationState => {
  if (kinds.has("FATO_EXTRAIDO") || kinds.has("PADRAO_DO_PERFIL")) return "RECUPERADO";
  if (kinds.has("SUGESTAO_REDACAO") || kinds.has("SUGESTAO_TECNICA")) return "SUGESTAO_IA";
  return key.startsWith("texto:") && kinds.has("AFIRMACAO_SEM_REGISTRO") ? "TEXTO_DO_MODELO" : "PENDENCIA";
};

const ORDER: Readonly<Record<InformationState, number>> = { PENDENCIA: 0, RECUPERADO: 1, SUGESTAO_IA: 2, TEXTO_DO_MODELO: 3 };

export interface ProcessReview { readonly rows: readonly ReviewRow[]; readonly summary: { readonly information: number; readonly occurrences: number; readonly recovered: number } }

export function buildProcessReview(documents: readonly ReviewDocumentInput[]): ProcessReview {
  const open = new Map<string, { kinds: Set<DraftMarkerKind>; docs: Map<ProcessDocument, number>; dependsOn: Set<string> }>();
  for (const d of documents) {
    for (const m of d.markers) {
      const e = open.get(m.key) ?? { kinds: new Set(), docs: new Map(), dependsOn: new Set() };
      e.kinds.add(m.kind); e.docs.set(d.kind, (e.docs.get(d.kind) ?? 0) + 1); m.alsoDependsOn?.forEach((x) => e.dependsOn.add(x));
      open.set(m.key, e);
    }
  }
  const pending = [...open].map(([key, e]): ReviewRow => {
    const views = documents.filter((d) => e.docs.has(d.kind)).map((d) => d.describe(key, e.kinds));
    const withValue = views.find((v) => v.value !== null);
    return {
      key, state: stateOf(key, e.kinds), open: true, label: views[0].label, value: withValue?.value ?? null, origin: (withValue ?? views[0]).origin,
      action: views.find((v) => v.action)?.action ?? null, documents: [...e.docs].map(([kind, occurrences]) => ({ kind, occurrences })),
      ...(e.dependsOn.size ? { dependsOn: [...e.dependsOn] } : {}),
    };
  }).sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.documents.reduce((n, d) => n + d.occurrences, 0) - a.documents.reduce((n, d) => n + d.occurrences, 0) || a.label.localeCompare(b.label, "pt-BR"));
  const recovered = new Map<string, ReviewRow>();
  for (const d of documents) {
    for (const r of d.recovered) {
      if (open.has(r.key)) continue;
      const cur = recovered.get(r.key);
      const doc = { kind: d.kind, occurrences: 0 };
      recovered.set(r.key, cur ? { ...cur, documents: [...cur.documents, doc] } : { key: r.key, label: r.label, state: "RECUPERADO", open: false, value: r.value, origin: r.origin, documents: [doc], action: null });
    }
  }
  return {
    rows: [...pending, ...[...recovered.values()].sort((a, b) => a.label.localeCompare(b.label, "pt-BR"))],
    summary: { information: pending.length, occurrences: documents.reduce((n, d) => n + d.markers.length, 0), recovered: recovered.size },
  };
}
