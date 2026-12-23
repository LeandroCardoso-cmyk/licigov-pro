/** LICIGOV-FAST-DFD-AI-BRIDGE-01 — regras PURAS da conferência das propostas do DFD (sem React/rede). Nada aqui grava dado. */
import type { BlockingField } from "@/lib/directInstructionComposition";

export interface DfdProposal {
  readonly name: string; readonly label: string; readonly kind: "fato_extraido" | "sugestao_redacao"; readonly value: string;
  readonly evidence: { readonly origin: "documento" | "processo"; readonly excerpt: string };
}
export interface DfdProposalSet {
  readonly proposals: readonly DfdProposal[];
  readonly gaps: readonly { readonly name: string; readonly label: string; readonly question: string; readonly mention: string | null }[];
  readonly divergences: readonly { readonly name: string; readonly label: string; readonly documentValue: string; readonly registeredValue: string; readonly excerpt: string }[];
  readonly registered: readonly { readonly label: string; readonly value: string }[];
  readonly warnings: readonly string[];
  readonly source: { readonly stagingId: number; readonly fileName: string; readonly status: string; readonly revision: number; readonly contentHash: string } | null;
  readonly explanation: { readonly executionId: string; readonly promptVersion: string };
}

export const PROPOSAL_KIND_LABEL: Readonly<Record<DfdProposal["kind"], string>> = { fato_extraido: "Copiado da fonte", sugestao_redacao: "Sugestão de redação" };
export const EVIDENCE_LABEL: Readonly<Record<DfdProposal["evidence"]["origin"], string>> = { documento: "Trecho do documento", processo: "Dado do processo" };

/** Só o que CONTINUA pendente pode ser registrado: campo preenchido em outra tela depois da proposta nunca é sobrescrito. */
export function applicableProposals(set: DfdProposalSet, pending: readonly BlockingField[]): readonly DfdProposal[] {
  const names = new Set(pending.map((f) => f.name));
  return set.proposals.filter((p) => names.has(p.name));
}

/** O que a pessoa marcou, com o texto que ela deixou: `fields`/`edits` vão para a mesma função de gravação das demais telas. */
export function acceptedEdits(
  proposals: readonly DfdProposal[], pending: readonly BlockingField[], selected: Readonly<Record<string, boolean>>, values: Readonly<Record<string, string>>,
): { readonly fields: BlockingField[]; readonly edits: Record<string, string>; readonly edited: string[] } {
  const edits: Record<string, string> = {};
  const edited: string[] = [];
  for (const p of proposals) {
    if (selected[p.name] !== true) continue;
    const v = (values[p.name] ?? p.value).trim();
    if (!v) continue;
    edits[p.name] = v;
    if (v !== p.value) edited.push(p.name);
  }
  return { fields: pending.filter((f) => f.name in edits), edits, edited };
}

/** Origem do registro, gravada na observação do ato (ledger existente): execução, documento e quais campos a pessoa alterou. */
export function proposalNote(set: DfdProposalSet, accepted: readonly string[], edited: readonly string[]): string {
  const src = set.source ? `documento importado ${set.source.stagingId} rev. ${set.source.revision} (${set.source.contentHash.slice(0, 12)})` : "dados do processo, sem documento importado";
  return `Valores propostos por IA e selecionados na tela. Execução ${set.explanation.executionId}; ${src}; campos: ${accepted.join(", ")}${edited.length ? `; alterados antes do registro: ${edited.join(", ")}` : ""}.`.slice(0, 2000);
}

/** A fonte continua a mesma que gerou as propostas? Documento trocado ou revisado exige nova proposta. */
export function sameSource(set: DfdProposalSet, current: { readonly id: number; readonly revision: number; readonly contentHash: string } | null): boolean {
  if (!set.source) return true;
  return current !== null && set.source.stagingId === current.id && set.source.revision === current.revision && set.source.contentHash === current.contentHash;
}
