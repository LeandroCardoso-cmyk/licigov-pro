/**
 * HOM-MODEL-JOURNEY-01 — lógica pura da seção "Minuta pelo modelo institucional" de DFD/ETP/TR/Relatório de Pesquisa/Contrato (sem DOM,
 * testável). A composição usa a rota comum do motor documental (`institutionalTemplates.compose.generate`); aqui só se monta o pedido e os
 * rótulos. Reaproveita os pins e rótulos da instrução da Direta (mesmo contrato).
 */
import type { OfficialPin, RefKind } from "./directInstructionComposition";

export type BoundKind = "dfd" | "etp" | "tr" | "projeto_basico" | "pesquisa_precos" | "contrato" | "rescisao";

export const BOUND_KIND_LABEL: Readonly<Record<BoundKind, string>> = {
  dfd: "DFD", etp: "ETP", tr: "Termo de Referência", projeto_basico: "Projeto Básico", pesquisa_precos: "Relatório de Pesquisa de Preços", contrato: "Contrato", rescisao: "Termo de extinção",
};

/** Título estável da minuta (o mesmo pedido gera o mesmo M1 — idempotência do motor). */
export function boundDraftTitle(kind: BoundKind, reference: string): string {
  const ref = reference.trim();
  if (kind === "rescisao") return `Termo de extinção${ref ? ` — Contrato ${ref}` : ""}`;
  return kind === "contrato" ? `Minuta do Contrato${ref ? ` ${ref}` : ""}` : `${BOUND_KIND_LABEL[kind]}${ref ? ` — ${ref}` : ""}`;
}

/**
 * Pedido da composição pela rota comum (mesmo contrato da Direta/Contratos): recompor exige o hash visto da minuta atual (CAS) e, se houver
 * edição humana, a confirmação explícita. Contrato: âncora = processo de origem e o contrato EXATO como sujeito (nunca "o último").
 */
export function boundComposeRequest(p: {
  kind: BoundKind; processId: string; title: string; pins: Partial<Record<RefKind, OfficialPin>>;
  draftHash: string | null; confirmReplace: boolean; contractId?: string;
  /** Parecer já pinado no M1 da minuta atual (recomposição repete os mesmos pins); nunca escolhido pelo sistema. */
  legalOpinionId?: string | null;
  /** MINUTA ASSISTIDA — proposta da IA a mostrar na minuta (o servidor confere processo, documento e fonte). */
  aiExecutionId?: string | null;
}) {
  const isTerm = p.kind === "contrato" || p.kind === "rescisao";
  if (isTerm && !p.contractId) throw new Error(`${p.kind} exige o sujeito (contractId)`);
  return {
    processId: p.processId, documentKind: p.kind === "rescisao" ? "extincao" as const : p.kind, documentType: p.kind, scope: {}, title: p.title,
    officialPins: p.pins, ...(p.aiExecutionId ? { aiExecutionIds: [p.aiExecutionId] } : {}),
    ...(isTerm ? { subjects: { contractId: p.contractId!, ...(p.kind === "rescisao" && p.legalOpinionId ? { legalOpinionId: p.legalOpinionId } : {}) } } : {}),
    ...(p.draftHash ? { recompose: { expectedContentHash: p.draftHash, ...(p.confirmReplace ? { confirmReplace: true } : {}) } } : {}),
  };
}

/** Tipos cuja minuta composta é revisada NESTA seção (os demais têm editor próprio na jornada: DFD, ETP e TR). */
export const SECTION_EDITABLE_KINDS: ReadonlySet<BoundKind> = new Set<BoundKind>(["pesquisa_precos"]);

/** Chave de sujeito da minuta exportável (contrato: uma minuta por contrato; demais: uma por processo/tipo). */
export const exportSubjectOf = (kind: BoundKind, contractId?: string): string | undefined => ((kind === "contrato" || kind === "rescisao") && contractId ? `contract:${contractId}` : undefined);
