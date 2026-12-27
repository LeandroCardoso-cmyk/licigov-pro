import React from "react";
import { trpc } from "../../lib/trpc";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";
import type { ReviewStateView } from "@/lib/editalPreparation";
import Disclosure from "./Disclosure";
import { EVIDENCE_LABEL, PROPOSAL_KIND_LABEL, type DfdProposalSet } from "./dfdProposalView";

/**
 * LICIGOV-FAST MINUTA ASSISTIDA 01 — ação principal do Edital: a IA lê o documento importado e os dados do processo e a minuta sai pelo modelo com as
 * sugestões marcadas. Uma chamada de IA por acionamento. Nada é registrado, decidido ou emitido; o servidor confere a proposta antes de gravar a minuta.
 */
export const ASSISTED_SOURCE_CHANGED_REFUSAL = "ASSISTED_DRAFT_SOURCE_CHANGED";
export const isAssistedSourceChanged = (message: string | null | undefined): boolean => (message ?? "").includes(ASSISTED_SOURCE_CHANGED_REFUSAL);
export const ASSISTED_SOURCE_CHANGED_MESSAGE =
  "O documento importado ou os dados do processo mudaram depois das sugestões da IA que estão na minuta. A minuta não foi alterada: refaça a minuta assistida ou retire as sugestões.";

/** Proposta usada na minuta atual: recompor sem informá-la retiraria as sugestões. Mais de uma origem ⇒ nenhuma é presumida. */
export function assistedExecutionOf(review: Pick<ReviewStateView, "composedByTemplate" | "aiNarratives"> | null | undefined): string | null {
  if (!review?.composedByTemplate) return null;
  const ids = [...new Set(review.aiNarratives.map((n) => n.executionId))];
  return ids.length === 1 ? ids[0] : null;
}

/** O pedido terminou no servidor? Queda de rede ou pedido em andamento repete a MESMA chave, sem segunda chamada de IA. */
export const proposalAttemptEnded = (e: { readonly message?: string; readonly data?: { readonly code?: string } | null }): boolean =>
  !!e.data?.code && !/GENERATION_IN_PROGRESS/.test(e.message ?? "");

type ProposeInput = Parameters<ReturnType<typeof trpc.procurementProcess.proposeDocumentFields.useMutation>["mutateAsync"]>[0];
export interface AssistedNotice { readonly kind: "ok" | "error"; readonly text: string }

export function useEditalAssistedDraft(processId: string) {
  const propose = trpc.procurementProcess.proposeDocumentFields.useMutation();
  const attempt = React.useRef<{ scope: string; key: string } | null>(null);
  /** Proposta já recebida que ainda não entrou na minuta (confirmação cancelada, conflito): o próximo pedido igual a reaproveita, sem nova chamada de IA. */
  const unused = React.useRef<{ scope: string; set: DfdProposalSet } | null>(null);
  const current = React.useRef(processId);
  current.current = processId;
  const [set, setSet] = React.useState<DfdProposalSet | null>(null);
  const [notice, setNotice] = React.useState<AssistedNotice | null>(null);
  React.useEffect(() => { attempt.current = null; unused.current = null; setSet(null); setNotice(null); }, [processId]);

  /** `set` nulo ⇒ a IA não respondeu (o motivo vem em `why`); resultado nulo ⇒ a tela já é de outro processo. */
  const request = async (edital: NonNullable<ProposeInput["edital"]>): Promise<{ readonly set: DfdProposalSet | null; readonly why: string } | null> => {
    setNotice(null);
    // Outra escolha de modelo ou de TR é outro pedido.
    const scope = JSON.stringify([processId, edital]);
    if (unused.current?.scope === scope) return { set: unused.current.set, why: "" };
    if (attempt.current?.scope !== scope) attempt.current = { scope, key: crypto.randomUUID() };
    try {
      const r = await propose.mutateAsync({ processId, documentKind: "edital", idempotencyKey: attempt.current.key, edital }) as DfdProposalSet;
      if (current.current !== processId) return null;
      attempt.current = null;
      if (r.proposals.length > 0) { unused.current = { scope, set: r }; setSet(r); }
      return { set: r, why: "" };
    } catch (e) {
      if (current.current !== processId) return null;
      const err = e as { message?: string; data?: { code?: string } };
      if (proposalAttemptEnded(err)) attempt.current = null;
      return { set: null, why: (err.data?.code ? plainMessage(err.message) ?? "A IA não respondeu" : "A IA não respondeu").replace(/\s*[.!]*$/, ".") };
    }
  };
  return { proposing: propose.isPending, set, clearSet: () => setSet(null), forgetUnused: () => { unused.current = null; }, notice, setNotice, request };
}

/** Sugestões que acabaram de entrar na minuta, com a origem de cada uma. Só leitura: a conferência é no texto da minuta. */
export function EditalSuggestionList({ set, initiallyOpen = false }: { set: DfdProposalSet | null; initiallyOpen?: boolean }) {
  const [open, setOpen] = React.useState(initiallyOpen);
  if (!set || set.proposals.length === 0) return null;
  return (
    <div className="mb-3">
      <Disclosure id="edital-sugestoes-ia" open={open} onToggle={setOpen} title={`Sugestões da IA nesta minuta (${set.proposals.length})`}
        hint="Cada uma está marcada no texto com a origem. Confira antes de usar; nada foi registrado no processo.">
        <ul className="space-y-2 text-xs">
          {set.proposals.map((p) => (
            <li key={p.name}>
              <span className="font-medium text-foreground">{p.label}</span> <span className="text-muted-foreground">({PROPOSAL_KIND_LABEL[p.kind]})</span>
              <p className="whitespace-pre-line text-foreground">{p.value}</p>
              {p.evidence.origin !== "nenhuma" && <p className="text-muted-foreground">{EVIDENCE_LABEL[p.evidence.origin]}: “{p.evidence.excerpt}”</p>}
            </li>
          ))}
        </ul>
      </Disclosure>
    </div>
  );
}
