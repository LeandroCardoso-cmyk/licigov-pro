/**
 * R9 / SEM-052 · SEM-054 — helpers PUROS (testáveis sem DOM) da confirmação "Aplicar cotações atualizadas"
 * e do portão de aprovação dos Itens Inteligentes.
 *
 * Unidades: TODOS os valores monetários chegam do servidor em CENTAVOS inteiros (prévia, média do item,
 * outliers) e são formatados só com `formatCentsBRL`. O cálculo é sempre do servidor.
 */
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import { formatCentsBRL } from "@/lib/money";
import { itemApprovalBlock, type ItemApprovalBlock, type PriceOutlier } from "@shared/itemApprovalGate";

type RouterOutputs = inferRouterOutputs<AppRouter>;
export type SourceUpdatePreview = RouterOutputs["procurementProcess"]["previewItemSourceUpdate"];

export const ITEM_STATUS_LABELS: Record<string, string> = {
  pendente: "Pendente",
  em_analise: "Em análise",
  aprovado: "Aprovado",
  rejeitado: "Rejeitado",
};

const statusLabel = (s: string): string => ITEM_STATUS_LABELS[s] ?? s;
const money = (cents: number | null): string => (cents === null ? "sem preço" : formatCentsBRL(cents));
const averageText = (cents: number | null): string => (cents === null ? "indisponível (sem cotação com preço)" : formatCentsBRL(cents));
const signedMoney = (cents: number): string => (cents > 0 ? `+${formatCentsBRL(cents)}` : formatCentsBRL(cents));

export interface SourceUpdateConfirmModel {
  readonly title: string;
  readonly rows: ReadonlyArray<{ label: string; before: string; after: string }>;
  readonly averageDelta: string;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly string[];
  /** A decisão humana será revogada ao aplicar? */
  readonly revokes: boolean;
  /** Frase explícita sobre a decisão humana (revogação ou status mantido). */
  readonly decisionNotice: string;
}

/** Modelo de exibição do comparativo atual × proposto (por item) mostrado ANTES de aplicar. */
export function sourceUpdateConfirmModel(p: SourceUpdatePreview): SourceUpdateConfirmModel {
  const revokes = p.revokesDecision !== null;
  // PROMPT 14 / INT-030 — alteração só de preços preserva a aprovação TÉCNICA; esta confirmação é a decisão financeira.
  const decisionNotice = p.revokesDecision === "rejeitado"
    ? `A rejeição registrada deste item será REVOGADA: o item volta para "${statusLabel(p.statusAfter)}" e precisará de nova decisão.`
    : p.preservesTechnicalDecision
      ? "A aprovação técnica (especificação) deste item é PRESERVADA. Ao aplicar, você confirma a nova base de preços — a aprovação anterior não valia para estes preços."
      : `O item permanece em "${statusLabel(p.statusAfter)}"; nenhuma decisão humana é revogada.`;
  // PROMPT 14 / INT-031..033 — valor inexistente é "indisponível" (nunca R$ 0,00); média com cotação fictícia é
  // DEMONSTRATIVA (nunca "referência"); variação só existe quando há média anterior.
  const avgLabel = p.proposed.fictitiousQuoteCount > 0 || p.current.fictitiousQuoteCount > 0
    ? "Preço médio (demonstrativo — não é referência)" : "Preço médio das cotações com preço";
  return {
    title: `Comparativo de cotações — ${p.description}`,
    rows: [
      { label: "Cotações com preço", before: String(p.current.quoteCount), after: String(p.proposed.quoteCount) },
      { label: "Cotações de fonte fictícia", before: String(p.current.fictitiousQuoteCount), after: String(p.proposed.fictitiousQuoteCount) },
      { label: avgLabel, before: averageText(p.current.averageCents), after: averageText(p.proposed.averageCents) },
      { label: "Situação do item", before: statusLabel(p.status), after: statusLabel(p.statusAfter) },
    ],
    averageDelta: p.averageDeltaCents === null ? "não se aplica (sem média anterior)" : signedMoney(p.averageDeltaCents),
    added: p.added.map((q) => `${q.supplier || "Fornecedor não identificado"} — ${money(q.valueCents)}`),
    removed: p.removed.map((q) => `${q.supplier || "Fornecedor não identificado"} — ${money(q.valueCents)}`),
    changed: p.changed.map((q) => `${q.supplier || "Fornecedor não identificado"}: ${money(q.beforeCents)} → ${money(q.afterCents)}`),
    revokes,
    decisionNotice,
  };
}

/** Entrada da mutação: SEMPRE o token da prévia exibida (o servidor recusa estado diferente). */
export function applyInputFromPreview(p: Pick<SourceUpdatePreview, "itemId" | "expectedStateToken">): { itemId: string; expectedStateToken: string } {
  return { itemId: p.itemId, expectedStateToken: p.expectedStateToken };
}

/** CONFLICT do servidor = a confirmação ficou desatualizada (nada foi aplicado). */
export function isStaleConfirmationError(err: { data?: { code?: string } | null; message?: string } | null | undefined): boolean {
  return !!err && (err.data?.code === "CONFLICT" || /SOURCE_UPDATE_STALE/.test(err.message ?? ""));
}

export interface ApproveButtonState {
  readonly disabled: boolean;
  readonly block: ItemApprovalBlock | null;
}

/** Estado do botão "Aprovar": bloqueado (com motivo) quando a fonte não está vigente — mesma regra do servidor. */
export function approveButtonState(sourceState: string | null | undefined, isPending: boolean): ApproveButtonState {
  const block = itemApprovalBlock(sourceState);
  return { disabled: isPending || block !== null, block };
}

/**
 * Homologação visual M8 (P2): o botão reflete a decisão JÁ registrada — item aprovado mostra "Item aprovado" e fica
 * desabilitado (o servidor já ignora aprovação repetida; isto só evita a impressão de ação pendente).
 */
export function approveAction(sourceState: string | null | undefined, status: string | null | undefined, isPending: boolean, compact = false): ApproveButtonState & { alreadyApproved: boolean; label: string } {
  const base = approveButtonState(sourceState, isPending);
  // Fonte não vigente (alterada/identidade a revisar): a decisão anterior precisa ser revista — mantém "Aprovar" com o motivo.
  const alreadyApproved = status === "aprovado" && base.block === null;
  const label = isPending ? "Aprovando..." : alreadyApproved ? (compact ? "Aprovado ✓" : "Item aprovado") : (compact ? "Aprovar" : "Aprovar item");
  return { ...base, disabled: base.disabled || alreadyApproved, alreadyApproved, label };
}

/** Texto curto das cotações fora da curva (valores em CENTAVOS). */
export function outlierSummary(outliers: readonly PriceOutlier[] | null | undefined): string[] {
  return (outliers ?? []).map((o) => `${o.name || "Fornecedor não identificado"} — ${formatCentsBRL(o.valueCents)} (${o.deviationPercent > 0 ? "+" : ""}${o.deviationPercent}% da média)`);
}

/**
 * M8 hardening — cotações importadas (declaradas pela pesquisa, não verificadas) × fictícias (demonstrativas). Nunca
 * chama de "válida" uma cotação: "com preço" = entra na média; fictícia = valor demonstrativo, não é pesquisa oficial.
 */
export function quoteCountText(priced: number, fictitious: number | null | undefined): string {
  const f = fictitious ?? 0;
  if (f <= 0) return `${priced} cotação(ões) importada(s) com preço`;
  const real = priced - f;
  return `${f} cotação(ões) fictícia(s) — valor demonstrativo, não utilizável como pesquisa de preços oficial`
    + (real > 0 ? ` · ${real} importada(s) com preço` : "");
}
