import React from "react";
import { trpc } from "../../lib/trpc";
import { shouldPreserveIdempotencyKey } from "../procurement/catmatKeyPolicy";
import { invalidateAfterSign, invalidateAfterReturn, type OpinionQueryInvalidator } from "./opinionMutationSync";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { SIGN_CONFIRM_ACTION, SIGN_CONFIRM_CANCEL, SIGN_CONFIRM_PENDING, SIGN_CONFIRM_TITLE, signConfirmEffects } from "./signatureConfirm";

/**
 * SignaturePanel — REAL (tRPC).
 *
 * Assinatura do parecer. Apenas MANUAL está implementada nesta fase; ICP-Brasil,
 * GOV.BR e Certificado A1 são placeholders (arquitetura preparada, não ativos).
 * Após assinar, o parecer pode ser devolvido automaticamente à origem.
 */

export interface SignaturePanelProps {
  workspaceId?: string;
  signed?: boolean;
  /** Versão salva que a pessoa está vendo (a assinatura recai sobre ela; outra versão no servidor ⇒ recusa). */
  version?: number;
  /** Há texto digitado e não salvo no editor: a assinatura alcançaria só a versão salva. */
  unsavedChanges?: boolean;
  onSigned?: (workspaceId: string) => void;
  onReturned?: (workspaceId: string) => void;
}

const METHODS: Array<{ value: "manual" | "icp_brasil" | "gov_br" | "certificado_a1"; label: string; implemented: boolean }> = [
  { value: "manual", label: "Manual", implemented: true },
  { value: "icp_brasil", label: "ICP-Brasil", implemented: false },
  { value: "gov_br", label: "GOV.BR", implemented: false },
  { value: "certificado_a1", label: "Certificado A1", implemented: false },
];

export default function SignaturePanel({ workspaceId = "", signed = false, version, unsavedChanges = false, onSigned, onReturned }: SignaturePanelProps) {
  const enabled = workspaceId.trim().length > 0;
  const utils = trpc.useUtils();
  const [method, setMethod] = React.useState<"manual" | "icp_brasil" | "gov_br" | "certificado_a1">("manual");
  // SEM-060 — o botão "Assinar parecer" só ABRE esta confirmação; a mutação irreversível exige a ação explícita do diálogo.
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  // idempotencyKey por TENTATIVA LÓGICA de assinatura: preservada em erro transitório/outcome
  // desconhecido (o retry reusa a mesma key → o serviço converge para a MESMA versão emitida, sem
  // duplicar); rotacionada em sucesso ou erro determinístico (CONFLICT/validação = nova tentativa).
  const signKeyRef = React.useRef<string>("");
  const genKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/-/g, "").slice(0, 48);
  const ensureSignKey = () => { if (!signKeyRef.current) signKeyRef.current = genKey(); return signKeyRef.current; };

  // Invalidador das fontes canônicas da tela do Parecer (server-authoritative): mapeia o
  // conjunto puro de sincronização (opinionMutationSync) para as queries tRPC reais. NÃO
  // executa mutações nem inventa estado — apenas refaz o que o backend já confirmou.
  const invalidator: OpinionQueryInvalidator = React.useMemo(() => ({
    loadContext: (id) => { void utils.legalOpinionWorkspace.loadContext.invalidate({ workspaceId: id }); },
    listInbox: () => { void utils.legalOpinionWorkspace.listInbox.invalidate(); },
    lawyerDashboard: () => { void utils.legalOpinionWorkspace.lawyerDashboard.invalidate(); },
    officialDocuments: (id) => { void utils.documentEngine.list.invalidate({ businessDomain: "parecer_juridico", origin: id }); },
  }), [utils]);

  const sign = trpc.legalOpinionWorkspace.signOpinion.useMutation({
    onSuccess: () => {
      setConfirmOpen(false);
      signKeyRef.current = ""; // sucesso rotaciona
      // Converge card "Assinado", stage/versões, Documentos Oficiais (v emitido + DOCX/PDF/
      // Imprimir), Caixa e Painel — SEM F5. (Bug de sincronização da homologação V1.)
      invalidateAfterSign(invalidator, workspaceId);
      onSigned?.(workspaceId);
    },
    onError: (err) => {
      setConfirmOpen(false); // o motivo da recusa aparece no painel; assinar de novo exige nova confirmação
      // Preserva a key em outcome desconhecido/transitório E no CONFLICT de "processing" (duplicata em
      // voo); rotaciona em payload mismatch / conflito determinístico (nova tentativa lógica).
      // NÃO invalida nada em erro: o estado permanece o do servidor (sem estado falso na UI).
      if (!shouldPreserveIdempotencyKey(err.data?.code, err.message)) signKeyRef.current = "";
    },
  });
  const ret = trpc.legalOpinionWorkspace.returnOpinion.useMutation({
    onSuccess: () => {
      // O trabalho devolvido some da Caixa ativa e o Painel/contexto convergem — SEM F5.
      invalidateAfterReturn(invalidator, workspaceId);
      onReturned?.(workspaceId);
    },
  });

  if (!enabled) {
    return <div className="rounded-lg border border-dashed border-border bg-card p-6 text-center text-sm text-muted-foreground">Selecione um parecer para assinar.</div>;
  }

  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-4">
      <div>
        <h3 className="text-sm font-semibold text-foreground">Assinatura</h3>
        <p className="text-xs text-muted-foreground">Apenas assinatura manual nesta fase. Demais métodos: em preparação.</p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {METHODS.map((m) => (
          <button
            key={m.value}
            type="button"
            disabled={!m.implemented}
            onClick={() => setMethod(m.value)}
            className={`rounded-md border px-3 py-2 text-xs font-medium transition ${
              method === m.value ? "border-indigo-400 bg-indigo-50 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200" : "border-border text-muted-foreground"
            } ${!m.implemented ? "cursor-not-allowed bg-muted text-muted-foreground" : "hover:border-primary/40"}`}
          >
            {m.label}{!m.implemented ? " (em breve)" : ""}
          </button>
        ))}
      </div>

      {sign.isError && <p className="rounded-md border border-red-100 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-xs text-red-600 dark:text-red-400">{sign.error.message}</p>}
      {ret.isError && <p className="rounded-md border border-red-100 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-xs text-red-600 dark:text-red-400">{ret.error.message}</p>}

      {unsavedChanges && !signed && <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200" data-testid="sign-unsaved-changes">Há alterações não salvas. Salve a nova versão ou descarte as alterações antes de assinar: a assinatura vale para a versão salva.</p>}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={sign.isPending || signed || unsavedChanges}
          onClick={() => setConfirmOpen(true)}
          className="flex-1 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
        >
          {signed ? "Parecer assinado" : sign.isPending ? "Assinando…" : "Assinar parecer"}
        </button>
        <button
          type="button"
          disabled={ret.isPending || !signed}
          onClick={() => ret.mutate({ workspaceId })}
          className="flex-1 rounded-md bg-teal-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-teal-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
        >
          {ret.isPending ? "Devolvendo…" : "Devolver à origem"}
        </button>
      </div>
      <p className="text-2xs text-muted-foreground">A devolução retorna o parecer automaticamente ao setor que o solicitou.</p>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{SIGN_CONFIRM_TITLE}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {signConfirmEffects(method).map((e) => <li key={e}>{e}</li>)}
              </ul>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{SIGN_CONFIRM_CANCEL}</AlertDialogCancel>
            <AlertDialogAction
              disabled={sign.isPending}
              onClick={(e) => { e.preventDefault(); sign.mutate({ workspaceId, method, ...(version !== undefined ? { expectedVersion: version } : {}), idempotencyKey: ensureSignKey() }); }}
            >
              {sign.isPending ? SIGN_CONFIRM_PENDING : SIGN_CONFIRM_ACTION}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
