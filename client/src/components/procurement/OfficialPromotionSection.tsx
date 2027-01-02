import { useEffect, useRef, useState } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { useProcessPermissions } from "@/_core/hooks/useProcessPermissions";
import { trpc } from "../../lib/trpc";
import { useIdempotencyKey } from "@/hooks/useIdempotencyKey";
import OfficialDocumentPanel from "../documents/OfficialDocumentPanel";
import DocumentMarkdownView from "../documents/DocumentMarkdownView";
import { actorLabel, emissionOrdinalLabel, formatDateTimeBR } from "../../lib/processDocumentStatus";
import { confirmationInvalidated, pinReviewSnapshot, type ReviewSnapshotIdentity } from "./reviewSnapshotPin";
import { promotionErrorPlan } from "./generationFollowUp";
import { useContractingSubject, useSubjectScope } from "./contractingSubjectScope";
import { canOfferEmission, isOtherWrite, summaryDescribesReview } from "./emissionGate";
import ProcessLegalOpinionPanel from "./ProcessLegalOpinionPanel";
import EditalAnnexPackagePanel from "./EditalAnnexPackagePanel";

/**
 * C.4B.1/C.4B.2 — OfficialPromotionSection (DFD/ETP/TR/Edital — DFD desde o PROMPT 15.2).
 *
 * Superfície de AUTORIDADE OFICIAL do /processos: emite (promove) o RASCUNHO PERSISTIDO EXATO como
 * versão IMUTÁVEL `emitido` em official_documents (decisão humana governada no backend) e exibe as
 * versões oficiais + timeline + export OFICIAL (somente `emitido`) via o OfficialDocumentPanel comum.
 *
 * C.4B.2 — REVIEW PRÉ-EMISSÃO: quem emite vê o CONTEÚDO EXATO que consolida. O `reviewSnapshot` (conteúdo
 * + hash) vem da query canônica reload-safe `reviewableDraft` (fonte única, carregada pela workspace) —
 * a emissão usa exatamente o hash do conteúdo exibido. O backend reconsulta o rascunho e compara hashes:
 * se mudou desde a revisão → CONFLICT (fail-closed), a UI recarrega o conteúdo e exige nova revisão.
 * A garantia de governança (papel, membership real, integridade, replay) é do BACKEND. Emitir ≠ aprovar/publicar (LICIGOV-FAST).
 */

export type ReviewSnapshot = {
  id: string;
  kind: string;
  title: string;
  content: string;
  status: string;
  contentHash: string;
  updatedAt: string;
};

export type OfficialPromotionSectionProps = {
  processId?: string;
  kind: "dfd" | "etp" | "tr" | "projeto_basico" | "edital";
  /** PROMPT 15.2 — rascunho de origem IMPORTADA: emitir cria uma versão oficial NOVA, datada agora (nunca retroativa). */
  importedDraft?: boolean;
  /** C.4B.2 — conteúdo+hash EXATOS do rascunho persistido (query reviewableDraft), carregado na workspace. */
  reviewSnapshot: ReviewSnapshot | null;
  /** R9 / SEM-057 — há edição não salva no editor acima: emitir agora emitiria o conteúdo PERSISTIDO, não o visível. */
  hasUnsavedEdits?: boolean;
  /** Pendências de revisão do modelo institucional (marcadores [REVISAR], desvios sem reconhecimento). Informativo: a revalidação final é do backend. */
  templateReviewBlockers?: readonly string[];
};

const KIND_LABEL: Record<string, string> = { dfd: "DFD", etp: "ETP", tr: "TR", projeto_basico: "Projeto Básico", edital: "Edital" };

export default function OfficialPromotionSection({ processId = "", kind, reviewSnapshot, hasUnsavedEdits = false, templateReviewBlockers = [], importedDraft = false }: OfficialPromotionSectionProps) {
  const utils = trpc.useUtils();
  const enabled = processId.trim().length > 0;
  // PROMPT 15.1 / Frente L — mesmo pipeline de emissão para a Contratação Direta (ETP/TR); domínio real nas listas oficiais.
  const sx = useSubjectScope();
  const businessDomain = useContractingSubject().kind === "direta" ? "contratacao_direta" : "processo_licitatorio";
  const { key: emitKey, rotate: rotateEmitKey } = useIdempotencyKey();
  // Identidade PINADA do snapshot no momento da confirmação (null = não confirmando). O contrato exige
  // que o hash emitido seja o hash REVISADO/CONFIRMADO — nunca o do estado mutável no clique final.
  const [confirmPin, setConfirmPin] = useState<ReviewSnapshotIdentity | null>(null);
  const [staleNotice, setStaleNotice] = useState(false);
  // REG-A — desfecho em voo/desconhecido ("follow") ou linhagem ocupada ("busy"): nunca exibido como falha nem como "rascunho mudou".
  const [pendingNotice, setPendingNotice] = useState<"follow" | "busy" | null>(null);
  // Rascunho mudou ENQUANTO confirmando → confirmação cancelada; exige nova revisão antes de emitir.
  const [pinInvalidated, setPinInvalidated] = useState(false);

  const summary = trpc.procurementProcess.officialSummary.useQuery(sx({ processId, kind }), { enabled });

  const invalidateReview = () => {
    if (!processId) return;
    // O DFD tem leitura própria (loadDFD); ETP/TR/Edital usam a leitura canônica reviewableDraft.
    if (kind === "dfd") utils.procurementProcess.loadDFD.invalidate({ processId });
    else utils.procurementProcess.reviewableDraft.invalidate({ processId, kind });
    utils.procurementProcess.officialSummary.invalidate({ processId, kind });
  };

  const promote = trpc.procurementProcess.promoteOfficial.useMutation({
    onSuccess: () => {
      rotateEmitKey();
      setConfirmPin(null);
      setStaleNotice(false);
      setPendingNotice(null);
      setPinInvalidated(false);
      if (processId) {
        invalidateReview();
        utils.documentEngine.list.invalidate({ businessDomain, origin: processId });
        utils.directProcurement.getPreparatoryDocuments.invalidate();
      }
    },
    onError: (e) => {
      setConfirmPin(null);
      const plan = promotionErrorPlan(e.data?.code, e.message);
      // Fail-closed: se o rascunho mudou desde a revisão (CONFLICT de conteúdo), NÃO auto-emite — recarrega o
      // conteúdo/hash vigente e exige nova revisão/confirmação.
      if (plan === "stale") {
        setStaleNotice(true);
        rotateEmitKey();   // recusa definitiva: a próxima confirmação (após nova revisão) é OUTRA tentativa lógica
        invalidateReview();
      }
      // Em processamento / resposta perdida / linhagem ocupada: só RELÊ o resumo oficial (a emissão concluída aparece por ele).
      if (plan === "follow" || plan === "busy") {
        setPendingNotice(plan);
        invalidateReview();
      }
    },
  });

  // PIN: se o rascunho MUDAR enquanto a confirmação está pinada (hash vigente ≠ hash confirmado, ou o
  // snapshot sumiu), cancela automaticamente a confirmação e exige nova revisão — nunca auto-confirma a
  // nova versão. O clique final ("Confirmar") também usa o hash PINADO, não o mutável.
  useEffect(() => {
    if (confirmPin && confirmationInvalidated(confirmPin, reviewSnapshot ?? null)) {
      setConfirmPin(null);
      setPinInvalidated(true);
    }
  }, [confirmPin, reviewSnapshot]);

  // Prévia e resumo são consultas distintas: se descrevem conteúdos diferentes, um deles está atrasado. A emissão fica indisponível e as duas
  // são relidas, uma vez por par de hashes (sem laço se a divergência persistir).
  const writeInFlight = useIsMutating({ predicate: (m) => isOtherWrite(m.options.mutationKey) }) > 0;
  const summaryHash = summary.data?.draft.contentHash ?? null;
  const reviewHash = reviewSnapshot?.contentHash ?? null;
  const summaryMatchesReview = summaryDescribesReview(summaryHash, reviewHash);
  const outOfSync = !!summary.data && !!reviewHash && !summaryMatchesReview;
  const resyncedPair = useRef<string | null>(null);
  useEffect(() => {
    if (summaryMatchesReview) resyncedPair.current = null;
    if (!outOfSync || summary.isFetching || writeInFlight) return;
    const pair = `${summaryHash}|${reviewHash}`;
    if (resyncedPair.current === pair) return;
    resyncedPair.current = pair;
    invalidateReview();
  }, [outOfSync, summaryMatchesReview, summary.isFetching, writeInFlight, summaryHash, reviewHash]);

  if (!enabled) return null;

  const s = summary.data;
  const latest = s?.latestOfficial ?? null;
  // M8 P3.3 — "1ª emissão oficial", não "v2": a revisão técnica (numeração da linhagem, com snapshots) fica só como detalhe.
  const emitted = latest ? (emissionOrdinalLabel(latest.emissionNumber) ? `${emissionOrdinalLabel(latest.emissionNumber)} oficial` : `v${latest.version}`) : "";
  const diverged = s?.diverged ?? false;
  const neverEmitted = s?.neverEmitted ?? false;

  // A emissão SÓ é possível com um review snapshot carregado (conteúdo visível + hash) — nunca apenas
  // pelo hash do officialSummary sem o conteúdo correspondente à vista do humano.
  const hasReview = !!reviewSnapshot && reviewSnapshot.content.trim().length > 0 && reviewSnapshot.contentHash.length > 0;
  const confirming = confirmPin !== null;
  // R9 / SEM-057 — os MESMOS bloqueios semânticos do backend, visíveis antes do clique; edição não salva bloqueia.
  const blockers = s?.blockers ?? [];
  const diff = s?.diffFromLatest ?? null;
  // PROMPT 11 / Frente E — emissão oficial exige manager+ (o serviço ainda exige membership real): sem o papel, a ação
  // não é oferecida; o estado/histórico de emissões continua visível.
  const { canEmit: roleCanEmit, loading: roleLoading } = useProcessPermissions();
  // RELEASE-READINESS-01 (B) — falha fechada no estado transitório (resumo carregando/relendo/erro ⇒ bloqueios desconhecidos).
  const canEmit = canOfferEmission({
    roleCanEmit, summary: { isSuccess: summary.isSuccess, isFetching: summary.isFetching, hasData: !!s },
    hasReview, promotePending: promote.isPending, blockerCount: blockers.length, hasUnsavedEdits,
    summaryMatchesReview, writeInFlight,
  });
  const updating = hasReview && (writeInFlight || summary.isFetching || outOfSync);
  const updatingText = writeInFlight ? "Há uma operação em andamento neste processo. A emissão fica disponível quando ela terminar."
    : summary.isFetching ? "Atualizando as pendências deste documento. A emissão fica disponível quando a atualização terminar."
      : "A prévia e as pendências ainda não correspondem à mesma versão. A emissão fica indisponível até a atualização.";

  // "Emitir documento oficial": entra em confirmação PINANDO a identidade do snapshot revisado agora.
  const startConfirm = () => {
    const pin = pinReviewSnapshot(reviewSnapshot);
    if (!pin) return;
    setStaleNotice(false);
    setPinInvalidated(false);
    setConfirmPin(pin);
  };

  const cancelConfirm = () => setConfirmPin(null);

  const doEmit = () => {
    // A confirmação aberta obedece à MESMA condição da oferta: resumo ou prévia em atualização, edição não salva ou bloqueio novo ⇒ não emite.
    if (!processId || !confirmPin || !canEmit) return;
    // Se o rascunho mudou entre "Emitir" e "Confirmar", NÃO emite — invalida a confirmação pinada e
    // exige nova revisão (defesa no clique, além do efeito reativo).
    if (confirmationInvalidated(confirmPin, reviewSnapshot ?? null)) {
      setConfirmPin(null);
      setPinInvalidated(true);
      return;
    }
    setStaleNotice(false);
    promote.mutate(sx({
      processId,
      kind,
      idempotencyKey: emitKey,
      // Vincula a emissão AO HASH PINADO na confirmação (conteúdo revisado) — nunca o estado mutável.
      expectedContentHash: confirmPin.contentHash,
    }));
  };

  return (
    <div className="mt-6 space-y-3">
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-foreground">Documento oficial ({KIND_LABEL[kind]})</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Emitir cria uma <strong>versão oficial imutável</strong> a partir do conteúdo revisado abaixo.
              Depois de emitida, a versão oficial <strong>não</strong> muda — alterações no rascunho só se tornam
              oficiais por uma nova emissão, que cria uma nova versão.
            </p>
            <p className="mt-1 text-xs text-muted-foreground" data-testid="emission-semantics">
              A emissão consolida a versão que instrui o processo e registra quem elaborou, quem editou por último e quem emitiu.
              Não é aprovação jurídica nem publicação: parecer, aprovação e publicação seguem com a autoridade competente.
            </p>
          </div>
          <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${latest ? "bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300" : "bg-muted text-muted-foreground"}`}>
            {latest ? `Emitida — ${emitted}` : "Nenhuma emitida"}
          </span>
        </div>
        {/* Versão oficial vigente (preservada) × nova emissão: a autoria e a data vêm do ledger de emissões. */}
        {latest && (
          <p className="mt-2 text-xs text-muted-foreground" data-testid="official-emission-attribution">
            Versão oficial vigente: <strong className="text-foreground">{emitted}</strong> (revisão técnica v{latest.version}), emitida em{" "}
            {formatDateTimeBR(latest.emittedAt)}
            {latest.emittedBy ? <> por {actorLabel(latest.emittedBy.name, latest.emittedBy.userId)}</> : null} — preservada e imutável.
          </p>
        )}

        {/* Divergência: rascunho difere da última versão emitida (pelo hash existente). */}
        {latest && diverged && (
          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
            O rascunho atual <strong>diverge</strong> da última versão oficial emitida ({emitted}). Emita
            novamente para oficializar o conteúdo vigente.
          </div>
        )}
        {latest && !diverged && (
          <div className="mt-3 rounded-lg border border-green-500/30 bg-green-500/10 px-4 py-3 text-sm text-green-700 dark:text-green-300">
            O rascunho atual corresponde à última versão oficial emitida ({emitted}).
          </div>
        )}
        {neverEmitted && (
          <div className="mt-3 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
            Este {KIND_LABEL[kind]} ainda não tem versão oficial. O snapshot técnico gerado <strong>não</strong> é
            oficial — emita para produzir a versão institucional.
          </div>
        )}
        {staleNotice && (
          <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
            O rascunho <strong>mudou desde a revisão</strong>. O conteúdo abaixo foi recarregado — revise
            novamente e confirme para emitir a versão vigente.
          </div>
        )}
        {pinInvalidated && (
          <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
            O rascunho mudou desde a revisão. Revise novamente antes de emitir.
          </div>
        )}

        {latest && diff && (
          <p className="mt-3 text-xs text-muted-foreground">
            Diferença para a versão emitida ({emitted}): +{diff.added} linha(s) / −{diff.removed} linha(s).
          </p>
        )}
        {importedDraft && (
          <div role="note" className="mt-3 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
            Este {KIND_LABEL[kind]} foi <strong>importado</strong>. Emitir cria uma versão oficial <strong>no LiciGov Pro</strong>, com a data de hoje e
            você como emissor — não certifica a autoria nem a data do documento de origem. Se ele já existe oficialmente fora do sistema,
            mantenha-o como referência externa em vez de emiti-lo.
          </div>
        )}
        {hasUnsavedEdits && (
          <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
            Há <strong>edição não salva</strong> no editor acima. Salve (ou descarte) antes de emitir — a emissão usa o conteúdo salvo.
          </div>
        )}
        {templateReviewBlockers.length > 0 && (
          <div role="status" className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
            <strong>Revisão do modelo institucional pendente:</strong>
            <ul className="mt-1 list-disc pl-5">
              {templateReviewBlockers.map((b) => <li key={b}>{b}</li>)}
            </ul>
            <span className="mt-1 block text-xs">O servidor revalida estes itens na emissão e recusa se houver pendência.</span>
          </div>
        )}
        {blockers.length > 0 && (
          <div role="alert" className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            <strong>{latest ? `Nova emissão bloqueada (a versão oficial — ${emitted} — continua válida):` : "Emissão bloqueada:"}</strong>
            <ul className="mt-1 list-disc pl-5">
              {blockers.map((b) => <li key={b.code}>{b.message}</li>)}
            </ul>
          </div>
        )}

        {/* C.4B.2 — REVIEW PRÉ-EMISSÃO: o conteúdo EXATO que será emitido, à vista de quem emite. */}
        {hasReview ? (
          <div className="mt-4">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-sm font-medium text-foreground">Conteúdo a emitir — {reviewSnapshot!.title}</span>
              <span className="text-2xs text-muted-foreground">atualizado em {formatDateTimeBR(reviewSnapshot!.updatedAt)}</span>
            </div>
            {/* Visualização formatada (somente leitura) do MESMO texto que será emitido — o hash não muda. */}
            <div className="max-h-96 overflow-auto rounded-lg border border-border bg-muted/40 p-3">
              <DocumentMarkdownView content={reviewSnapshot!.content} ariaLabel={`Conteúdo a emitir — ${reviewSnapshot!.title}`} />
            </div>
          </div>
        ) : (
          <p className="mt-4 text-xs text-amber-700 dark:text-amber-400">
            Gere/carregue o rascunho para revisar o conteúdo antes de emitir.
          </p>
        )}

        {!roleLoading && !roleCanEmit && (
          <p className="mt-4 text-xs text-muted-foreground" data-testid="emission-role-notice">A emissão oficial é feita por gestor ou administrador do órgão.</p>
        )}
        {roleCanEmit && <div className="mt-4 flex items-center gap-3">
          {!confirming ? (
            <button
              type="button"
              onClick={startConfirm}
              disabled={!canEmit}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
            >
              Emitir documento oficial
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-sm text-foreground">Confirmar emissão oficial do conteúdo revisado acima?</span>
              <button
                type="button"
                onClick={doEmit}
                disabled={!canEmit}
                className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
              >
                {promote.isPending ? "Emitindo..." : "Confirmar"}
              </button>
              <button
                type="button"
                onClick={cancelConfirm}
                disabled={promote.isPending}
                className="rounded-lg border border-input px-3 py-2 text-sm font-medium text-foreground hover:bg-accent disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground"
              >
                Cancelar
              </button>
            </div>
          )}
        </div>}
        {roleCanEmit && updating && !promote.isPending && (
          <p role="status" className="mt-2 text-xs text-muted-foreground" data-testid="emission-updating-notice">
            {updatingText}
            {outOfSync && !summary.isFetching && !writeInFlight && (
              <button type="button" onClick={invalidateReview} className="ml-2 font-medium underline">Atualizar</button>
            )}
          </p>
        )}
        {pendingNotice && (
          <p role="status" className="mt-2 text-sm text-amber-700 dark:text-amber-300" data-testid="promotion-pending-notice">
            {pendingNotice === "busy"
              ? "Outra operação está gravando este documento neste momento. Nada foi emitido por esta tentativa — confirme novamente em instantes."
              : "A emissão pode estar em processamento ou já ter sido concluída. O resultado é conferido acima, pelo registro oficial; nada foi reenviado. Se nada mudar, confirme novamente — a mesma tentativa não gera emissão duplicada."}
          </p>
        )}
        {promote.isError && promotionErrorPlan(promote.error.data?.code, promote.error.message) === "error" && (
          <p className="mt-2 text-sm text-destructive">{promote.error.message || "Falha ao emitir o documento oficial."}</p>
        )}
      </div>

      {/* Versões oficiais + timeline + EXPORT OFICIAL (somente 'emitido'). */}
      <OfficialDocumentPanel
        businessDomain={businessDomain}
        origin={processId}
        title="Documentos oficiais (versões emitidas)"
        requireStatusForExport="emitido"
        documentType={kind}
        consolidatedEdital={kind === "edital"}
      />
      {/* PB-DOC-JOURNEY-01 — documento do Anexo I e peças técnicas do Edital emitido, baixados ao lado. */}
      {enabled && kind === "edital" && businessDomain === "processo_licitatorio" && <EditalAnnexPackagePanel processId={processId} />}

      {/* INTEGRATION-FINAL-02 — parecer sobre a versão emitida (só processo licitatório; a Direta tem o próprio painel). */}
      {enabled && businessDomain === "processo_licitatorio" && <ProcessLegalOpinionPanel processId={processId} kind={kind} kindLabel={KIND_LABEL[kind] ?? kind} />}
    </div>
  );
}
