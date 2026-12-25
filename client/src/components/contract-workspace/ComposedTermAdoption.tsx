import React from "react";
import { trpc } from "../../lib/trpc";
import { useIdempotencyKey } from "@/hooks/useIdempotencyKey";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { adoptionState, shortHash, type AdoptableInstrument } from "./composedTermAdoption";
import ComposedTermSlots from "./ComposedTermSlots";
import DraftSnapshotExportDialog from "../procurement/DraftSnapshotExportDialog";
import { ContractingSubjectProvider } from "../procurement/contractingSubjectScope";
import type { SlotView } from "@/lib/editalPreparation";

/**
 * CONTRACTUAL-READINESS-01 (Frente D) — adoção governada da minuta composta por modelo como nova versão do termo DESTE aditivo.
 * Mostra a minuta EXATA (rascunho + hash + revisão do modelo), as pendências da mesma revalidação da emissão e a versão vigente do termo.
 * Uma decisão, uma confirmação: o botão É a confirmação e diz exatamente o que faz. Adotar ≠ aprovar, formalizar, assinar ou publicar;
 * a formalização continua exigindo o parecer sobre a versão VIGENTE (parecer de outra versão não vale).
 */
export default function ComposedTermAdoption({ contractId, addendumId, apostilleId, instrument = "aditivo", defaultOpen = false }: {
  contractId: string; addendumId?: string; defaultOpen?: boolean;
  /** ADOPTION-FAST-01 — apostilamento EXATO (instrument="apostilamento"). */
  apostilleId?: string;
  /** INTEGRATION-FINAL-02 — "contrato" (minuta do contrato) e "rescisao" (termo de extinção) reutilizam a MESMA adoção; padrão: aditivo. */
  instrument?: AdoptableInstrument;
}) {
  const utils = trpc.useUtils();
  const [open, setOpen] = React.useState(defaultOpen);
  const [exportOpen, setExportOpen] = React.useState(false);
  const { hasInstitutionalRole } = useOrgRole();
  const isAddendum = instrument === "aditivo";
  const isApostille = instrument === "apostilamento";
  const addendumView = trpc.contractWorkspace.addendumComposedTerm.useQuery({ contractId, addendumId: addendumId ?? "" }, { enabled: open && isAddendum && !!addendumId });
  const apostilleView = trpc.contractWorkspace.apostilleComposedTerm.useQuery({ contractId, apostilleId: apostilleId ?? "" }, { enabled: open && isApostille && !!apostilleId });
  const contractView = trpc.contractWorkspace.contractComposedTerm.useQuery({ contractId, kind: instrument === "rescisao" ? "rescisao" : "contrato" }, { enabled: open && !isAddendum && !isApostille });
  const view = isAddendum ? addendumView : isApostille ? apostilleView : contractView;
  const { key, rotate } = useIdempotencyKey();
  const pinnedHash = view.data?.draft?.contentHash;
  // Outra minuta exata ⇒ outra tentativa lógica (nova chave); o retry da MESMA minuta reusa a chave.
  React.useEffect(() => { rotate(); }, [pinnedHash, rotate]);
  const onAdopted = () => {
    rotate();
    void view.refetch();
    void utils.contractWorkspace.loadContract.invalidate({ contractId });
    if (addendumId) void utils.contractWorkspace.listAddendumLegalOpinions.invalidate({ contractId, addendumId });
    void utils.contractWorkspace.contractLifecycleState.invalidate({ contractId });
  };
  const adoptAddendum = trpc.contractWorkspace.adoptComposedAddendumTerm.useMutation({ onSuccess: onAdopted });
  const adoptContract = trpc.contractWorkspace.adoptComposedContractTerm.useMutation({ onSuccess: onAdopted });
  const adoptExtinction = trpc.contractWorkspace.adoptComposedExtinctionTerm.useMutation({ onSuccess: onAdopted });
  const adoptApostille = trpc.contractWorkspace.adoptComposedApostilleTerm.useMutation({ onSuccess: onAdopted });
  const adopt = isAddendum ? adoptAddendum : isApostille ? adoptApostille : instrument === "rescisao" ? adoptExtinction : adoptContract;

  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="text-[11px] font-medium text-indigo-700 underline dark:text-indigo-300">Minuta composta por modelo</button>;
  }
  if (view.isLoading) return <p className="text-[11px] text-muted-foreground">Carregando minuta…</p>;
  if (view.error) return <p role="alert" className="text-[11px] text-red-700 dark:text-red-300">{view.error.message}</p>;
  const data = view.data;
  if (!data) return null;
  const state = adoptionState(data, hasInstitutionalRole("manager"), instrument);
  const slots = ((data.review?.slots ?? []) as unknown as SlotView[]);
  // Resolver trecho ≠ adotar: a redação humana é ato de elaboração (operador); a adoção segue com o gestor.
  const showSlots = !!data.draft && !data.formalized && slots.length > 0;

  const subjectKey = `contract:${contractId}${isAddendum ? `:addendum:${addendumId ?? ""}` : isApostille ? `:apostille:${apostilleId ?? ""}` : ""}`;
  return (
    <div className={`mt-1 space-y-1 rounded-md border border-border p-2 text-left text-[11px] ${showSlots ? "w-[26rem] max-w-full" : "w-80"}`} data-testid="composed-term-adoption">
      <p className="font-medium text-foreground">Termo vigente: {data.currentTerm ? `versão ${data.currentTerm.version}` : "nenhum"}{data.currentTerm?.composedFrom ? ` (minuta ${shortHash(data.currentTerm.composedFrom.contentHash)})` : ""}</p>
      {data.draft && (
        <p className="text-muted-foreground" data-testid="composed-term-pin">
          Minuta composta: {data.draft.title} · hash {shortHash(data.draft.contentHash)}{data.draft.templateRevisionId ? ` · revisão do modelo ${data.draft.templateRevisionId}` : ""}
        </p>
      )}
      {data.draft && (
        <button type="button" onClick={() => setExportOpen(true)} className="rounded-md border border-border px-2 py-1 font-medium hover:bg-accent" data-testid="composed-term-export">Exportar PDF/DOCX da minuta</button>
      )}
      {data.review && data.review.unresolvedMarkers > 0 && <p className="text-amber-700 dark:text-amber-300">{data.review.unresolvedMarkers} marcador(es) [REVISAR] na minuta.</p>}
      <p className={state.kind === "BLOCKED" ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"} data-testid="composed-term-state">{state.message}</p>
      {showSlots && data.draft && (
        <ComposedTermSlots
          instrument={instrument} contractId={contractId} instrumentId={isApostille ? apostilleId : addendumId} contentHash={data.draft.contentHash}
          manifestId={data.draft.generationManifestId} slots={slots} canWrite={hasInstitutionalRole("operator")}
          onResolved={() => { rotate(); void view.refetch(); }} />
      )}
      {state.kind === "BLOCKED" && state.issues.length > 0 && (
        <ul className="list-disc pl-4 text-amber-700 dark:text-amber-300">{state.issues.map((i) => <li key={i}>{i}</li>)}</ul>
      )}
      {state.kind === "READY" && data.draft && (
        <button
          type="button" disabled={adopt.isPending}
          onClick={() => {
            const pin = { contractId, generatedDocumentId: data.draft!.id, contentHash: data.draft!.contentHash, idempotencyKey: key };
            if (isAddendum) adoptAddendum.mutate({ ...pin, addendumId: addendumId ?? "" });
            else if (isApostille) adoptApostille.mutate({ ...pin, apostilleId: apostilleId ?? "" });
            else if (instrument === "rescisao") adoptExtinction.mutate(pin);
            else adoptContract.mutate(pin);
          }}
          className="w-full rounded-md bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
        >
          {adopt.isPending ? "Adotando…" : `Adotar a minuta ${shortHash(data.draft.contentHash)} como nova versão do termo`}
        </button>
      )}
      <p className="text-muted-foreground">Adotar cria uma versão do termo (rascunho revisável): não aprova, não formaliza e não assina. A formalização exige o parecer sobre a versão vigente.</p>
      {adopt.data && <p role="status" className="text-emerald-700 dark:text-emerald-300">{adopt.data.resumed || adopt.data.replayed ? `A versão ${adopt.data.termDocument.version} do termo já é esta minuta.` : `Versão ${adopt.data.termDocument.version} do termo adotada.`}</p>}
      {adopt.error && <p role="alert" className="text-red-700 dark:text-red-300">{adopt.error.message}</p>}
      {exportOpen && data.draft && (
        <ContractingSubjectProvider kind={data.draft.subjectKind === "direta" ? "direta" : "licitacao"}>
          <DraftSnapshotExportDialog processId={data.draft.processId} kind={instrument} subject={subjectKey} open onOpenChange={(o) => { if (!o) setExportOpen(false); }} />
        </ContractingSubjectProvider>
      )}
    </div>
  );
}
