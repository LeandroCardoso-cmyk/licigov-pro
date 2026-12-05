/**
 * PR B.2.2 — Orquestrador do fluxo supervisionado de ingestão (cliente).
 *
 * Sequência (reutiliza o ingestionRouter da B.2.1, SEM fluxo paralelo):
 *   createSession (idempotente + dedup por checksum) → upload multipart streaming (fetch/FormData,
 *   NUNCA base64/tRPC) → enqueueProcessing (replay-safe) → polling de getSessionStatus.
 *
 * Garante: guarda de duplo-clique, chave idempotente estável por tentativa, checksum no cliente
 * (o servidor é a autoridade), cancelamento sem corromper o estado persistido, retry idempotente.
 */
import { useSubjectScope } from "@/components/procurement/contractingSubjectScope";
import { useCallback, useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { sha256HexOfBlob, sha256HexOfText, newIdempotencyKey } from "@/lib/ingestion/sha256";
import {
  PASTED_CONTENT_MIME,
  PASTED_CONTENT_FILENAME,
  shouldQueryActiveSession,
} from "@/lib/ingestion/capabilities";
import {
  derivePhase,
  type IngestionPhase,
  type IngestionSessionStatus,
} from "@/lib/ingestion/status";
import { canPromoteSession } from "@/lib/ingestion/promotion";
import { useIngestionCapabilities } from "./useIngestionCapabilities";

export type IngestionImportType =
  | "price_research" | "tr_items" | "catmat" | "generic"
  // P0 piloto — DFD/ETP/TR importados como DOCUMENTO (mesmo motor; projeção documental revisada).
  | "document_dfd" | "document_etp" | "document_tr";

export interface StartFileInput { kind: "file"; file: File }
export interface StartTextInput { kind: "text"; text: string }
export type StartInput = StartFileInput | StartTextInput;

interface UseSupervisedIngestionOptions {
  importType: IngestionImportType;
  /** Processo CANÔNICO (id string) ao qual a sessão fica vinculada. Obrigatório. */
  procurementProcessId: string;
  importPurpose?: string;
  onApproachReview?: (sessionId: number) => void;
}

const POLL_STATUSES: IngestionSessionStatus[] = ["uploaded", "queued", "parsing", "extracted", "normalized"];

function isPreconditionFailed(err: unknown): boolean {
  const data = (err as { data?: { code?: string } } | null)?.data;
  return data?.code === "PRECONDITION_FAILED";
}

export function useSupervisedIngestion(opts: UseSupervisedIngestionOptions) {
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [clientPhase, setClientPhase] = useState<"idle" | "preparing" | "uploading" | "error">("idle");
  const [clientError, setClientError] = useState<string | null>(null);

  const submittingRef = useRef(false);
  const idempotencyRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // PROMPT 15 — o sujeito de contratação (Licitação × Direta) vem do contexto da tela; Licitação = payload inalterado.
  const sx = useSubjectScope();
  const createSession = trpc.ingestion.createSession.useMutation();
  const enqueue = trpc.ingestion.enqueueProcessing.useMutation();

  const statusQuery = trpc.ingestion.getSessionStatus.useQuery(
    { sessionId: sessionId ?? 0, procurementProcessId: opts.procurementProcessId },
    {
      enabled: sessionId != null,
      refetchInterval: (q) => {
        const s = q.state.data?.session?.status as IngestionSessionStatus | undefined;
        // Layout v2 — reextração em andamento (sessão continua em revisão, estágio "reprocessing").
        if (q.state.data?.session?.stage === "reprocessing") return 1500;
        // M8 (P1-C) — revalidação da análise de proveniência em andamento (sessão em revisão ou aprovada).
        if (q.state.data?.session?.provenanceScan?.status === "in_progress") return 1500;
        return s && POLL_STATUSES.includes(s) ? 1500 : false;
      },
      refetchOnWindowFocus: false,
    },
  );

  // Retomada por processo (reload): adota a sessão resumível SOMENTE deste processo canônico E deste
  // workspace (importType) — a sessão da Pesquisa nunca aparece no TR e vice-versa.
  // M8 — só consulta quando a capability canônica do tenant está habilitada (mesma query/cache de
  // `useIngestionCapabilities`): sem ela, o backend recusa (403) e não há sessão a retomar. O backend continua
  // autorizando cada chamada (fail-closed); aqui só não se dispara a consulta que se sabe recusada.
  const { enabled: ingestionEnabled } = useIngestionCapabilities();
  const activeQuery = trpc.ingestion.getActiveSession.useQuery(
    sx({ procurementProcessId: opts.procurementProcessId, importType: opts.importType }),
    { enabled: shouldQueryActiveSession({ ingestionEnabled, procurementProcessId: opts.procurementProcessId, sessionId }), refetchOnWindowFocus: false },
  );
  // U2A — sessão que o usuário DISPENSOU ("Enviar outro arquivo") não é readotada pela retomada; a sessão
  // persistida continua íntegra (o mesmo arquivo reenviado a reutiliza pelo checksum).
  const [dismissedSessionId, setDismissedSessionId] = useState<number | null>(null);
  useEffect(() => {
    const resumed = activeQuery.data?.session?.id;
    if (sessionId == null && typeof resumed === "number" && resumed !== dismissedSessionId) setSessionId(resumed);
  }, [activeQuery.data, sessionId, dismissedSessionId]);

  const session = statusQuery.data?.session ?? null;
  const staging = statusQuery.data?.staging ?? null;

  const pending = staging?.pending ?? 0;
  const total = staging?.total ?? 0;

  const phase: IngestionPhase =
    clientPhase === "error"
      ? "failed"
      : clientPhase === "preparing"
      ? "preparing"
      : clientPhase === "uploading"
      ? "uploading"
      : session
      ? derivePhase({
          status: session.status as IngestionSessionStatus,
          pending,
          total,
          retryCount: session.retryCount ?? 0,
        })
      : "idle";

  async function uploadBytes(uploadPath: string, blob: Blob, fileName: string): Promise<void> {
    const controller = new AbortController();
    abortRef.current = controller;
    const form = new FormData();
    form.append("file", blob, fileName);
    const res = await fetch(uploadPath, {
      method: "POST",
      body: form,
      credentials: "include",
      signal: controller.signal,
    });
    abortRef.current = null;
    if (!res.ok) {
      let message = "Falha no envio do arquivo.";
      try { message = (await res.json())?.error ?? message; } catch { /* corpo não-JSON */ }
      throw new Error(message);
    }
  }

  const start = useCallback(async (input: StartInput) => {
    if (submittingRef.current) return; // guarda de duplo-clique / submissão duplicada
    submittingRef.current = true;
    setClientError(null);
    setClientPhase("preparing");
    try {
      let blob: Blob, fileName: string, mimeType: string, checksum: string;
      if (input.kind === "file") {
        blob = input.file;
        fileName = input.file.name;
        mimeType = input.file.type || "application/octet-stream";
        checksum = await sha256HexOfBlob(input.file);
      } else {
        blob = new Blob([input.text], { type: PASTED_CONTENT_MIME });
        fileName = PASTED_CONTENT_FILENAME;
        mimeType = PASTED_CONTENT_MIME;
        checksum = await sha256HexOfText(input.text);
      }

      if (!idempotencyRef.current) idempotencyRef.current = newIdempotencyKey();

      const created = await createSession.mutateAsync(sx({
        importType: opts.importType,
        sourceFileName: fileName,
        sourceMimeType: mimeType,
        sourceSize: blob.size,
        checksum,
        idempotencyKey: idempotencyRef.current,
        procurementProcessId: opts.procurementProcessId,
        importPurpose: opts.importPurpose,
      }));

      setDismissedSessionId(null);
      setSessionId(created.sessionId);

      if (!created.duplicate) {
        setClientPhase("uploading");
        await uploadBytes(created.uploadPath, blob, fileName);
      }

      try {
        await enqueue.mutateAsync({ sessionId: created.sessionId, procurementProcessId: opts.procurementProcessId });
      } catch (err) {
        // Sessão duplicada que ainda não recebeu bytes: envia agora e re-enfileira.
        if (isPreconditionFailed(err) && created.duplicate) {
          setClientPhase("uploading");
          await uploadBytes(created.uploadPath, blob, fileName);
          await enqueue.mutateAsync({ sessionId: created.sessionId, procurementProcessId: opts.procurementProcessId });
        } else {
          throw err;
        }
      }

      setClientPhase("idle"); // a partir daqui a fase vem do polling da sessão
      opts.onApproachReview?.(created.sessionId);
      void statusQuery.refetch();
    } catch (err) {
      setClientPhase("error");
      setClientError(err instanceof Error ? err.message : "Falha ao iniciar a ingestão.");
    } finally {
      submittingRef.current = false;
    }
  }, [opts, createSession, enqueue, statusQuery]);

  const retry = useCallback(async () => {
    if (sessionId == null || submittingRef.current) return;
    submittingRef.current = true;
    setClientError(null);
    try {
      await enqueue.mutateAsync({ sessionId, procurementProcessId: opts.procurementProcessId });
      void statusQuery.refetch();
    } catch (err) {
      setClientError(err instanceof Error ? err.message : "Falha ao reprocessar.");
    } finally {
      submittingRef.current = false;
    }
  }, [sessionId, enqueue, statusQuery]);

  // Layout v2 — reprocessar a extração da MESMA sessão (só quando elegível; motivo auditado; o servidor revalida).
  const reprocessMut = trpc.ingestion.reprocessExtraction.useMutation();
  const [reprocessError, setReprocessError] = useState<string | null>(null);
  const utils = trpc.useUtils();
  const stage = (session as { stage?: string | null } | null)?.stage ?? null;
  const prevStageRef = useRef<string | null>(null);
  useEffect(() => {
    // Reextração concluída (ou não aplicada): recarrega a lista de itens do staging.
    if (prevStageRef.current === "reprocessing" && stage !== "reprocessing") void utils.ingestion.listStagingItems.invalidate();
    prevStageRef.current = stage;
  }, [stage, utils]);
  const reprocess = useCallback(async (reason: string) => {
    if (sessionId == null || reprocessMut.isPending) return;
    setReprocessError(null);
    try {
      await reprocessMut.mutateAsync({ sessionId, procurementProcessId: opts.procurementProcessId, reason });
      void statusQuery.refetch();
    } catch (err) {
      setReprocessError(err instanceof Error ? err.message.replace(/^REPROCESS_FORBIDDEN:\s*/, "") : "Falha ao solicitar o reprocessamento.");
      void statusQuery.refetch();
    }
  }, [sessionId, reprocessMut, opts.procurementProcessId, statusQuery]);

  // M8 (P1-C) — revalidar a análise de proveniência do arquivo original (sessão legada; revisões preservadas).
  const revalidateMut = trpc.ingestion.revalidateProvenance.useMutation();
  const [provenanceRevalidationError, setProvenanceRevalidationError] = useState<string | null>(null);
  const revalidateProvenance = useCallback(async () => {
    if (sessionId == null || revalidateMut.isPending) return;
    setProvenanceRevalidationError(null);
    try {
      await revalidateMut.mutateAsync({ sessionId, procurementProcessId: opts.procurementProcessId });
    } catch (err) {
      setProvenanceRevalidationError(err instanceof Error ? err.message.replace(/^PROVENANCE_REVALIDATION_FORBIDDEN:\s*/, "") : "Falha ao solicitar a revalidação.");
    }
    void statusQuery.refetch();
  }, [sessionId, revalidateMut, opts.procurementProcessId, statusQuery]);

  // PR B.2.4 — promoção supervisionada ao domínio (só quando elegível; idempotente; anti-duplo-clique).
  const promoteMut = trpc.ingestion.promoteSession.useMutation();
  const promotingRef = useRef(false);
  const promoteKeyRef = useRef<string | null>(null);
  const [promoteError, setPromoteError] = useState<string | null>(null);

  const promotionStatus = ((session as { promotionStatus?: string } | null)?.promotionStatus) ?? "none";
  const canPromote = canPromoteSession(
    session as { status?: string; importType?: string; promotionStatus?: string } | null,
    pending,
  );

  // R9 / SEM-053 — prévia do impacto (servidor, somente leitura), pedida ao abrir a confirmação e recalculada a
  // cada nova abertura (o estado dos Itens Inteligentes pode mudar entre aberturas).
  const [previewRequested, setPreviewRequested] = useState(false);
  const previewQuery = trpc.ingestion.previewPromotion.useQuery(
    { sessionId: sessionId ?? 0, procurementProcessId: opts.procurementProcessId },
    { enabled: previewRequested && sessionId != null && canPromote, refetchOnWindowFocus: false, retry: false, staleTime: 0 },
  );
  const requestPromotionPreview = useCallback(() => {
    if (previewRequested) void previewQuery.refetch();
    else setPreviewRequested(true);
  }, [previewRequested, previewQuery]);

  const promote = useCallback(async () => {
    if (sessionId == null || promotingRef.current || !canPromote) return;
    promotingRef.current = true;
    setPromoteError(null);
    try {
      if (!promoteKeyRef.current) promoteKeyRef.current = newIdempotencyKey();
      await promoteMut.mutateAsync({
        sessionId,
        procurementProcessId: opts.procurementProcessId,
        idempotencyKey: promoteKeyRef.current,
      });
      setPreviewRequested(false);
      void statusQuery.refetch(); // reflete o estado de promoção PERSISTIDO (após reload também)
    } catch (err) {
      setPromoteError(err instanceof Error ? err.message : "Falha ao promover o conteúdo revisado.");
    } finally {
      promotingRef.current = false;
    }
  }, [sessionId, canPromote, promoteMut, opts.procurementProcessId, statusQuery]);

  const cancel = useCallback(() => {
    // Aborta o envio em curso; o backend faz cleanup do parcial. A sessão persiste.
    abortRef.current?.abort();
    abortRef.current = null;
    if (clientPhase === "preparing" || clientPhase === "uploading") {
      setClientPhase("idle");
      submittingRef.current = false;
    }
  }, [clientPhase]);

  const reset = useCallback(() => {
    if (sessionId != null) setDismissedSessionId(sessionId);
    abortRef.current?.abort();
    abortRef.current = null;
    submittingRef.current = false;
    idempotencyRef.current = null;
    promoteKeyRef.current = null;
    setPreviewRequested(false);
    setSessionId(null);
    setClientPhase("idle");
    setClientError(null);
    setPromoteError(null);
  }, [sessionId]);

  return {
    sessionId,
    phase,
    session,
    staging,
    clientError,
    isBusy: submittingRef.current || clientPhase === "preparing" || clientPhase === "uploading",
    start,
    retry,
    cancel,
    reset,
    // PR B.2.4 — promoção supervisionada ao domínio
    promote,
    canPromote,
    promotionStatus,
    isPromoting: promoteMut.isPending,
    promoteError,
    promotionResult: promoteMut.data ?? null,
    // R9 / SEM-053 — prévia do impacto da promoção nos Itens Inteligentes
    promotionPreview: previewQuery.data ?? null,
    isPromotionPreviewLoading: previewQuery.isFetching,
    promotionPreviewError: previewQuery.error?.message ?? null,
    requestPromotionPreview,
    // Layout v2 — reprocessamento governado da extração
    reprocessState: statusQuery.data?.reprocess ?? null,
    reprocess,
    isReprocessing: reprocessMut.isPending,
    reprocessError,
    // M8 (P1-C) — análise de proveniência vigente × sessão legada (revalidação)
    provenanceScan: (session as { provenanceScan?: { status: string; message: string | null; revalidable?: boolean } } | null)?.provenanceScan ?? null,
    revalidateProvenance,
    isRevalidatingProvenance: revalidateMut.isPending,
    provenanceRevalidationError,
  };
}
