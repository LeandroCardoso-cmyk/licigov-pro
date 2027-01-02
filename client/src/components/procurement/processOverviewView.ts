/**
 * PROMPT 11 / Frente F — Visão Geral operacional (regras puras, testáveis). Reutiliza dados já servidos (loadProcess,
 * canonicalContext, listItems); não cria workflow paralelo: a "etapa registrada" continua sendo o marco administrativo formal,
 * e o progresso aqui é só OPERACIONAL (minutas elaboradas/emitidas).
 */
export const DOCUMENT_SEQUENCE = ["dfd", "etp", "tr", "projeto_basico", "edital"] as const;
export type SequenceKind = (typeof DOCUMENT_SEQUENCE)[number];

export interface OverviewDocInput { kind: string; status: string }
export interface OverviewItemInput { status: string; suggestedCATMAT: string | null; quoteCount: number }
export interface OverviewPriceInput {
  estimatedTotalCents: number | null;
  complete: boolean;
  itemsMissingPlannedQuantity: number;
  itemsMissingReferencePrice: number;
  /** Soma das estimativas por item já calculáveis (centavos). */
  partialTotalCents: number;
  itemCount: number;
}

export type DocSituation = "sem_minuta" | "minuta" | "emitido";
export type EstimateState =
  | { kind: "valido"; totalCents: number }
  | { kind: "parcial"; partialCents: number; pricedItems: number; itemCount: number }
  | { kind: "indisponivel"; reason: string };

export interface OperationalSummary {
  docs: Array<{ kind: SequenceKind; situation: DocSituation }>;
  draftedCount: number;
  emittedCount: number;
  estimate: EstimateState;
  itemsApproved: number;
  itemsTotal: number;
  catalogPending: number;
  nextAction: string | null;
}

export function operationalSummary(p: {
  documents: readonly OverviewDocInput[];
  emittedKinds: ReadonlySet<string>;
  items: readonly OverviewItemInput[];
  price: OverviewPriceInput | null;
  /** Documentos da jornada deste processo (decisão TR ou Projeto Básico). Sem a leitura, a sequência de sempre. */
  journey?: readonly string[] | null;
}): OperationalSummary {
  const docs = DOCUMENT_SEQUENCE.filter((k) => (p.journey?.length ? p.journey.includes(k) : k !== "projeto_basico")).map((kind) => ({
    kind,
    situation: (p.emittedKinds.has(kind) ? "emitido" : p.documents.some((d) => d.kind === kind) ? "minuta" : "sem_minuta") as DocSituation,
  }));
  const active = p.items.filter((i) => i.status !== "rejeitado");
  const itemsApproved = active.filter((i) => i.status === "aprovado").length;
  const catalogPending = active.filter((i) => !i.suggestedCATMAT).length;

  let estimate: EstimateState;
  const pr = p.price;
  if (!pr || pr.itemCount === 0) estimate = { kind: "indisponivel", reason: "Sem itens da contratação." };
  else if (pr.complete && pr.estimatedTotalCents !== null && pr.estimatedTotalCents > 0) estimate = { kind: "valido", totalCents: pr.estimatedTotalCents };
  else if (pr.partialTotalCents > 0) {
    const priced = pr.itemCount - Math.max(pr.itemsMissingReferencePrice, pr.itemsMissingPlannedQuantity);
    estimate = { kind: "parcial", partialCents: pr.partialTotalCents, pricedItems: Math.max(0, priced), itemCount: pr.itemCount };
  } else {
    const why = [
      pr.itemsMissingReferencePrice > 0 ? `${pr.itemsMissingReferencePrice} item(ns) sem preço de referência válido` : null,
      pr.itemsMissingPlannedQuantity > 0 ? `${pr.itemsMissingPlannedQuantity} sem quantidade prevista` : null,
    ].filter(Boolean).join("; ");
    estimate = { kind: "indisponivel", reason: why || "Estimativa não calculável." };
  }

  const firstMissing = docs.find((d) => d.situation === "sem_minuta");
  const nextAction = (pr && pr.itemCount === 0)
    ? "Cadastrar os itens da contratação (a análise técnica não depende de preços)."
    : pr && pr.itemsMissingPlannedQuantity > 0
      ? `Informar a quantidade prevista de ${pr.itemsMissingPlannedQuantity} item(ns) em “Itens da contratação”.`
      : firstMissing
        ? `Elaborar a minuta do ${LABEL[firstMissing.kind]}.`
        : pr && pr.itemsMissingReferencePrice > 0
          ? `Concluir a pesquisa de preços: ${pr.itemsMissingReferencePrice} item(ns) sem preço de referência válido.`
          : null;

  return {
    docs, draftedCount: docs.filter((d) => d.situation !== "sem_minuta").length, emittedCount: docs.filter((d) => d.situation === "emitido").length,
    estimate, itemsApproved, itemsTotal: active.length, catalogPending, nextAction,
  };
}

const LABEL: Record<SequenceKind, string> = { dfd: "DFD", etp: "ETP", tr: "TR", projeto_basico: "Projeto Básico", edital: "Edital" };
export const SEQUENCE_LABELS = LABEL;
export const DOC_SITUATION_LABELS: Record<DocSituation, string> = { sem_minuta: "Sem minuta", minuta: "Minuta em elaboração", emitido: "Emitido" };
