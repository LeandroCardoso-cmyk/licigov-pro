/** LICIGOV-FAST-DFD-AI-BRIDGE-01 — regras PURAS da conferência das propostas do DFD (sem React/rede). Nada aqui grava dado. */
import { tableProblems, type BlockingField } from "@/lib/directInstructionComposition";

export interface DfdProposal {
  readonly name: string; readonly label: string; readonly kind: "fato_extraido" | "sugestao_redacao" | "sugestao_tecnica"; readonly value: string;
  readonly evidence: { readonly origin: "documento" | "processo" | "nenhuma"; readonly excerpt: string };
}
export interface DfdProposalSet {
  /** Chave da proposta: no registro, o servidor confere por ela a execução, o documento, a revisão e o hash. */
  readonly proposalKey: string;
  /** Registro da proposta usado pela minuta assistida. */
  readonly assistedDraftId?: string;
  readonly proposals: readonly DfdProposal[];
  readonly gaps: readonly { readonly name: string; readonly label: string; readonly question: string; readonly mention: string | null }[];
  readonly divergences: readonly { readonly name: string; readonly label: string; readonly documentValue: string; readonly registeredValue: string; readonly excerpt: string }[];
  readonly registered: readonly { readonly label: string; readonly value: string }[];
  readonly warnings: readonly string[];
  readonly source: { readonly stagingId: number; readonly fileName: string; readonly status: string; readonly revision: number; readonly contentHash: string; readonly documentKind?: "dfd" | "etp" | "tr" } | null;
  readonly explanation: { readonly executionId: string; readonly promptVersion: string };
}

export const PROPOSAL_KIND_LABEL: Readonly<Record<DfdProposal["kind"], string>> = { fato_extraido: "Copiado da fonte", sugestao_redacao: "Sugestão de redação", sugestao_tecnica: "Sugestão técnica, sem apoio em documento" };
export const EVIDENCE_LABEL: Readonly<Record<DfdProposal["evidence"]["origin"], string>> = { documento: "Trecho do documento", processo: "Dado do processo", nenhuma: "Sem trecho de apoio" };

/** O texto que preenche o quadro só vira registro depois de a pessoa montar as linhas; os demais tipos partem do valor proposto. */
const startsFromProposal = (f: Pick<BlockingField, "type"> | undefined): boolean => f?.type !== "table" && f?.type !== "list";

/** MINUTA-REUSE-01 — propostas marcadas cujo destino é um fato do processo, com o texto que a pessoa deixou. */
export function acceptedContextValues(
  proposals: readonly DfdProposal[], pending: readonly { readonly name: string }[], selected: Readonly<Record<string, boolean>>, values: Readonly<Record<string, string>>,
): Record<string, string> {
  const names = new Set(pending.map((f) => f.name));
  return Object.fromEntries(proposals.flatMap((p) => { const v = (values[p.name] ?? p.value).trim(); return names.has(p.name) && selected[p.name] === true && v ? [[p.name, v]] : []; }));
}

/** Só o que CONTINUA pendente pode ser registrado: campo preenchido em outra tela depois da proposta nunca é sobrescrito. */
export function applicableProposals(set: Pick<DfdProposalSet, "proposals">, pending: readonly { readonly name: string }[]): readonly DfdProposal[] {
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
    const field = pending.find((f) => f.name === p.name);
    const v = (values[p.name] ?? (startsFromProposal(field) ? p.value : "")).trim();
    if (!v || !field || (field.type === "table" && tableProblems(field, v).length > 0)) continue;
    edits[p.name] = v;
    if (v !== p.value) edited.push(p.name);
  }
  return { fields: pending.filter((f) => f.name in edits), edits, edited };
}

/** A fonte continua a mesma que gerou as propostas? Documento trocado ou revisado exige nova proposta. */
export function sameSource(set: DfdProposalSet, current: { readonly id: number; readonly revision: number; readonly contentHash: string } | null): boolean {
  if (!set.source) return true;
  return current !== null && set.source.stagingId === current.id && set.source.revision === current.revision && set.source.contentHash === current.contentHash;
}
