import React from "react";
import { trpc } from "../../lib/trpc";
import { domainErrorMessage } from "@/lib/domainErrorMessage";
import { SlotItem, type SlotOutcome, type SlotResolutionKind } from "../procurement/EditalTemplateReviewPanel";
import type { SlotView } from "@/lib/editalPreparation";
import type { AdoptableInstrument } from "./composedTermAdoption";

const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `slot-${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Documento onde o trecho entra, para o entorno exibido à pessoa. */
export const SLOT_DOC_LABEL: Readonly<Record<AdoptableInstrument, string>> = {
  contrato: "contrato", rescisao: "termo de extinção", aditivo: "termo aditivo", apostilamento: "apostilamento",
};

/** O alvo exato enviado ao servidor (ele localiza rascunho, processo e M1; nada disso vem do cliente). */
export function slotTarget(instrument: AdoptableInstrument, contractId: string, instrumentId?: string) {
  return instrument === "aditivo" || instrument === "apostilamento"
    ? { kind: instrument, contractId, instrumentId: instrumentId ?? "" } as const
    : { kind: instrument, contractId } as const;
}

/**
 * ADOPTION-FAST-01 — redação HUMANA dos trechos pendentes da minuta composta do termo (contrato, extinção, aditivo, apostilamento): o MESMO
 * contrato do Edital (`reviews.resolveSlot`), com o termo como alvo. Um ato por clique, com o usuário autenticado; CAS = hash da minuta exibida
 * + revisão da resolução; a chave de idempotência persiste até o sucesso. O sistema nunca preenche o trecho nem apaga o marcador por conta própria.
 */
export default function ComposedTermSlots({ instrument, contractId, instrumentId, contentHash, manifestId, slots, canWrite, onResolved }: {
  instrument: AdoptableInstrument; contractId: string; instrumentId?: string; contentHash: string; manifestId: string | null;
  slots: readonly SlotView[]; canWrite: boolean; onResolved: () => void;
}) {
  const resolve = trpc.institutionalTemplates.reviews.resolveSlot.useMutation();
  const [text, setText] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const [outcome, setOutcome] = React.useState<SlotOutcome | null>(null);
  const keys = React.useRef<Record<string, string>>({});
  if (slots.length === 0) return null;

  const resolveSlot = async (slot: SlotView, resolution: SlotResolutionKind) => {
    if (!manifestId) return;
    const value = resolution === "HUMAN_TEXT" ? (text[slot.slotKey] ?? slot.currentText ?? "") : undefined;
    const keyId = `${slot.slotKey}:${resolution}:${slot.revision}:${contentHash}:${value ?? ""}`;
    setBusy(true); setOutcome(null);
    try {
      await resolve.mutateAsync({
        target: slotTarget(instrument, contractId, instrumentId), manifestId, slotKey: slot.slotKey, resolution, ...(value !== undefined ? { text: value } : {}),
        expectedContentHash: contentHash, expectedRevision: slot.revision, confirm: true, idempotencyKey: (keys.current[keyId] ??= newKey()),
      });
      delete keys.current[keyId];
      setText((m) => { const n = { ...m }; delete n[slot.slotKey]; return n; });
      setOutcome({ slotKey: slot.slotKey, ok: true, message: `Trecho "${slot.label}" registrado.` });
    } catch (e) {
      setOutcome({ slotKey: slot.slotKey, ok: false, message: `Trecho "${slot.label}": ${domainErrorMessage((e as Error).message, "não foi possível registrar")}` });
    }
    onResolved();
    setBusy(false);
  };

  return (
    <div className="space-y-1" aria-label="Trechos do modelo para redação supervisionada" data-testid="composed-term-slots">
      <p className="font-medium text-foreground">Trechos do modelo para redação</p>
      <p className="text-muted-foreground">Cada trecho precisa ser redigido por pessoa (ou, quando o modelo permite, declarado sem conteúdo adicional). Apagar o marcador [REVISAR] não resolve o trecho.</p>
      {!canWrite && <p role="status" className="text-amber-700 dark:text-amber-300">O registro da redação é feito por pessoa autorizada do órgão.</p>}
      <ul className="space-y-2">
        {slots.map((sl) => (
          <SlotItem key={sl.slotKey} slot={sl} text={text[sl.slotKey] ?? sl.currentText ?? ""} busy={busy} docLabel={SLOT_DOC_LABEL[instrument]}
            disabledReason={canWrite ? null : "Sem permissão para registrar a redação."}
            onText={(t) => setText((m) => ({ ...m, [sl.slotKey]: t }))} onResolve={(r) => void resolveSlot(sl, r)} />
        ))}
      </ul>
      {outcome && <p role={outcome.ok ? "status" : "alert"} className={outcome.ok ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}>{outcome.message}</p>}
    </div>
  );
}
