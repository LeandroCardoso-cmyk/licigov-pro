import React from "react";
import { trpc } from "../../lib/trpc";
import DemandQuantityNotice from "./DemandQuantityNotice";
import DfdAssistedProposals from "./DfdAssistedProposals";
import DfdComplements from "./DfdComplements";
import DraftSnapshotExportDialog from "./DraftSnapshotExportDialog";
import Disclosure from "./Disclosure";
import GovernedFieldsCapture, { type GovernedCapture } from "./GovernedFieldsCapture";
import { ContractingSubjectProvider, useContractingSubject, useSubjectScope } from "./contractingSubjectScope";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { isHumanEditOverwrite, plainMessage } from "@/components/contract-workspace/instrumentFields";
import { REF_LABEL, effectivePins, pendingResolutionHint, shortHash, variableLabel, type OfficialPin, type RefKind, type ReferenceView } from "@/lib/directInstructionComposition";
import { BOUND_KIND_LABEL, SECTION_EDITABLE_KINDS, boundComposeRequest, boundDraftTitle, exportSubjectOf, type BoundKind } from "@/lib/boundTemplateComposition";

/**
 * HOM-MODEL-JOURNEY-01 — minuta pelo MODELO INSTITUCIONAL VINCULADO na jornada existente (DFD, ETP, TR, Relatório de Pesquisa e Contrato),
 * pelo MOTOR DOCUMENTAL COMPARTILHADO:
 *  - modelo vinculado (revisão exata) lido do servidor — a mesma resolução da composição; sem vínculo ⇒ condição explícita e a jornada
 *    atual continua (nunca troca silenciosa de modelo);
 *  - a pessoa escolhe a versão oficial EXATA de cada documento citado (o servidor nunca escolhe "a última");
 *  - compor/recompor pela rota comum `institutionalTemplates.compose.generate` (M1, idempotência, CAS, confirmação ao substituir edição
 *    humana); pendências preservadas como `[REVISAR: …]`; exportação pela rota comum.
 * Compor a minuta NÃO emite, NÃO publica, NÃO altera etapa e NÃO chama IA (trechos de IA do modelo ficam como pendência).
 */
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `btd-${Date.now()}-${Math.random().toString(36).slice(2)}`);

type Props =
  | { kind: Exclude<BoundKind, "contrato" | "rescisao">; processId: string; reference: string; onComposed?: () => void | Promise<unknown> }
  | { kind: "contrato" | "rescisao"; contractId: string; reference: string; onComposed?: () => void | Promise<unknown> };

export default function BoundTemplateDraftSection(props: Props & { onModelBound?: (bound: boolean) => void }) {
  const scoped = useSubjectScope();
  const { kind: scopedKind } = useContractingSubject();
  const { hasRole } = useOrgRole();
  const canAuthor = hasRole("operator");
  const [chosen, setChosen] = React.useState<Partial<Record<RefKind, OfficialPin>>>({});
  const isContract = props.kind === "contrato" || props.kind === "rescisao";
  const procId = "processId" in props ? props.processId : "";
  const prep = trpc.procurementProcess.boundTemplateComposition.useQuery(
    scoped({ processId: procId, documentKind: (isContract ? "dfd" : props.kind) as Exclude<BoundKind, "contrato" | "rescisao"> }),
    { enabled: !isContract && !!(props as { processId?: string }).processId, retry: false },
  );
  const contract = trpc.contractWorkspace.templateComposition.useQuery({ contractId: isContract ? props.contractId : "", kind: props.kind === "rescisao" ? "rescisao" : "contrato" }, { enabled: isContract, retry: false });
  const base = isContract ? contract : prep;
  const references = (base.data?.references ?? []) as ReferenceView[];
  const pins = effectivePins(references, chosen);
  const pinned = Object.keys(pins).length > 0;
  const withPins = trpc.procurementProcess.boundTemplateComposition.useQuery(
    scoped({ processId: procId, documentKind: (isContract ? "dfd" : props.kind) as Exclude<BoundKind, "contrato" | "rescisao">, officialPins: pins }),
    { enabled: !isContract && pinned, retry: false },
  );
  const view = !isContract && pinned ? (withPins.data ?? base.data) : base.data;

  const compose = trpc.institutionalTemplates.compose.generate.useMutation();
  const save = trpc.procurementProcess.saveReviewableDraft.useMutation();
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [needsReplaceConfirm, setNeedsReplaceConfirm] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [divergencesOpen, setDivergencesOpen] = React.useState(false);
  const editKey = React.useRef<string | null>(null);
  // LICIGOV-FAST-UX-01 — a edição nasce de uma versão EXATA (hash + texto). Se a minuta persistida mudar (ex.: recomposição), o editor não fica com
  // o texto antigo: sem alteração local ele acompanha a nova versão; com alteração local mantém o texto, avisa e só oferece carregar a nova versão.
  const [editBase, setEditBase] = React.useState<{ hash: string; content: string } | null>(null);
  const liveDraft = view?.draft ?? null;
  const editStale = editing !== null && editBase !== null && !!liveDraft && liveDraft.contentHash !== editBase.hash;
  React.useEffect(() => {
    if (!editStale || !liveDraft || liveDraft.content === null) return;
    if (editing === editBase!.content) { setEditing(liveDraft.content); setEditBase({ hash: liveDraft.contentHash, content: liveDraft.content }); editKey.current = null; }
  }, [editStale, liveDraft?.contentHash]);
  const reloadEdit = () => { if (liveDraft?.content != null) { setEditing(liveDraft.content); setEditBase({ hash: liveDraft.contentHash, content: liveDraft.content }); editKey.current = null; } };
  const stopEdit = () => { setEditing(null); setEditBase(null); editKey.current = null; };

  // LICIGOV-FAST-PROCUREMENT-01 — DFD, ETP e TR com a mesma tela: minuta em primeiro plano e pendências recolhidas, contadas uma vez.
  const fastKind = props.kind === "dfd" || props.kind === "etp" || props.kind === "tr" ? props.kind : null;
  const modelBound = view?.model.status === "BOUND";
  React.useEffect(() => { props.onModelBound?.(modelBound); }, [modelBound]);

  // As releituras da tela que hospeda a minuta começam JUNTO com as desta seção: em sequência, o painel de emissão ficava com o resumo
  // anterior (e sem sinal de atualização) enquanto esta seção relia a composição.
  const refresh = async () => { await Promise.all([props.onComposed?.(), base.refetch(), pinned ? withPins.refetch() : Promise.resolve()]); };

  if (base.isLoading) return <div className="h-16 animate-pulse rounded-lg bg-muted" />;
  if (base.error) return <p role="alert" className="text-xs text-red-700 dark:text-red-300">{plainMessage(base.error.message)}</p>;
  if (!view) return null;
  const { model, preflight, draft, review } = view;
  const label = BOUND_KIND_LABEL[props.kind];
  const processId = view.processId;
  // Grupo excludente sem ramo: o servidor devolve as decisões que o controlam entre os campos a registrar.
  const choices = (view.governed?.blockingFields ?? []).filter((f) => f.type === "boolean").map((f) => f.label);
  const canCompose = canAuthor && view.canCompose && !compose.isPending;

  const doCompose = async (confirmReplace: boolean) => {
    setNotice(null);
    try {
      // A rota comum identifica o sujeito pelo id (âncora tipada no servidor): o pedido não leva `subjectKind`.
      const r = await compose.mutateAsync(boundComposeRequest({
        kind: props.kind, processId, title: boundDraftTitle(props.kind, props.reference), pins, draftHash: draft?.contentHash ?? null, confirmReplace,
        ...(isContract ? { contractId: props.contractId, legalOpinionId: (view as { legalOpinionId?: string | null }).legalOpinionId ?? null } : {}),
      }));
      setNeedsReplaceConfirm(false);
      await refresh();
      setNotice({ kind: "ok", text: r.replayed ? "A minuta já corresponde aos dados atuais." : draft ? "Minuta recomposta pelo modelo; a versão anterior fica no histórico." : "Minuta elaborada pelo modelo institucional. Revise as pendências antes de qualquer emissão." });
    } catch (e) {
      const err = e as { message?: string };
      if (isHumanEditOverwrite(err.message)) { setNeedsReplaceConfirm(true); return; }
      // Resposta perdida ou conflito: o servidor pode já ter outra versão. Relê para a emissão não ficar disponível sobre o texto anterior.
      await refresh();
      setNotice({ kind: "error", text: plainMessage(err.message) ?? "Não foi possível elaborar a minuta." });
    }
  };

  const doSave = async () => {
    if (!draft || editing === null || props.kind !== "pesquisa_precos") return;
    setNotice(null);
    const idempotencyKey = (editKey.current ??= newKey());
    try {
      await save.mutateAsync(scoped({ processId, kind: "pesquisa_precos" as const, content: editing, expectedContentHash: draft.contentHash, idempotencyKey }));
      editKey.current = null;
      stopEdit();
      await refresh();
      setNotice({ kind: "ok", text: "Alterações da minuta registradas (histórico preservado)." });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) editKey.current = null;
      setNotice({ kind: "error", text: err.data?.code === "CONFLICT" ? "A minuta mudou desde que você a abriu. Nada foi gravado: recarregue e refaça a alteração." : plainMessage(err.message) ?? "Não foi possível salvar." });
    }
  };

  return (
    <section aria-label={`Minuta pelo modelo institucional — ${label}`} className="mt-4 space-y-3 rounded-lg border border-border bg-card p-4" data-testid={`bound-template-${props.kind}`}>
      <header className="space-y-1">
        <h3 className="text-sm font-semibold text-foreground">{label} — minuta pelo modelo institucional</h3>
        {model.status === "BOUND" ? (
          <p className="text-xs text-muted-foreground" data-testid="bound-template-model">
            Modelo vinculado: <span className="font-medium text-foreground">{model.displayName}</span> — revisão {model.revision} · controle {shortHash(model.semanticHash)}
          </p>
        ) : (
          <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="bound-template-unavailable">
            Modelo institucional não aplicado: {plainMessage(model.reason)} A elaboração atual desta tela continua disponível e não usa modelo institucional.
          </p>
        )}
      </header>

      {model.status === "BOUND" && references.length > 0 && (
        <fieldset className="space-y-2 rounded-md border border-border p-2">
          <legend className="px-1 text-xs font-semibold text-foreground">Documentos citados</legend>
          {references.map((r) => (
            <label key={r.kind} className="block text-xs text-foreground">
              <span className="font-medium">{REF_LABEL[r.kind]}{r.required ? "" : " (somente se elaborado)"}</span>
              {r.current ? (
                <select className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1 text-xs" disabled={!canAuthor}
                  value={pins[r.kind] ? r.current.documentId : ""}
                  onChange={(e) => setChosen((c) => ({ ...c, [r.kind]: e.target.value && r.current ? { documentId: r.current.documentId, version: r.current.version, contentHash: r.current.contentHash } : undefined }))}>
                  <option value="">— selecione a versão oficial —</option>
                  <option value={r.current.documentId}>{r.current.title} — versão oficial {r.current.version} · {shortHash(r.current.contentHash)}</option>
                </select>
              ) : (
                <span className="mt-1 block text-amber-700 dark:text-amber-300">Sem versão oficial emitida neste processo{r.required ? ": a composição exige a versão oficial exata (nenhuma é presumida)." : "."}</span>
              )}
            </label>
          ))}
        </fieldset>
      )}

      {!fastKind && preflight?.status === "READY_FOR_COMPOSITION" && (preflight.missingValues.length + preflight.pendingDecisions.length + preflight.missingTableCells.length) > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100" data-testid="bound-template-gaps">
          A minuta será elaborada com pendências explícitas ([REVISAR]) — nada é presumido:
          {preflight.pendingDecisions.length > 0 && <p className="mt-1">Decisões pendentes ({preflight.pendingDecisions.length}): {preflight.pendingDecisions.slice(0, 6).map(variableLabel).join("; ")}{preflight.pendingDecisions.length > 6 ? "…" : ""}</p>}
          {preflight.missingValues.length > 0 && <p className="mt-1">Dados não informados ({preflight.missingValues.length}): {preflight.missingValues.slice(0, 6).map(variableLabel).join("; ")}{preflight.missingValues.length > 6 ? "…" : ""}</p>}
          {(() => {
            const hints = [...new Set([...preflight.pendingDecisions, ...preflight.missingValues, ...preflight.missingTableCells].map(pendingResolutionHint).filter((h): h is string => h !== null))];
            return hints.length > 0 ? <p className="mt-1" data-testid="bound-template-resolution-paths">Onde resolver: {hints.join("; ")}.</p> : null;
          })()}
        </div>
      )}
      {preflight?.status === "BLOCKED" && (
        <ul className="space-y-1 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200" data-testid="bound-template-blocked">
          {preflight.issues.slice(0, 6).map((i, n) => <li key={n}>{i.code === "CHOICE_NOT_EXACTLY_ONE" && choices.length > 0 ? `Falta uma decisão para elaborar a minuta: ${choices.join("; ")}.` : plainMessage(i.message) || i.code}</li>)}
        </ul>
      )}
      {model.status === "BOUND" && props.kind === "dfd" && view.itemsQuantity && (
        <DemandQuantityNotice processId={processId} view={view.itemsQuantity} onRecorded={refresh} />
      )}
      {model.status === "BOUND" && view.governed && !isContract && !fastKind && (
        <GovernedFieldsCapture processId={processId} governed={view.governed} onRecorded={refresh} testId={`bound-template-capture-${props.kind}`} />
      )}
      {/* DIRECT-CONTRACT-EXTINCTION-DELTA-01 — extinção de contrato derivado da Direta: dados gravados no registro do próprio contrato (instrução protegida). */}
      {model.status === "BOUND" && view.governed && isContract && (view as { governedTarget?: { kind: string; contractId: string } | null }).governedTarget?.kind === "contract_extinction" && (
        <GovernedFieldsCapture processId={processId} governed={view.governed} onRecorded={refresh} testId={`bound-template-capture-${props.kind}`} extinctionContractId={props.contractId} />
      )}
      {/* DIRECT-CONTRACT-MODEL-ADOPTION-01 — minuta contratual de contrato derivado da Direta: dados da minuta gravados no registro do próprio contrato. */}
      {model.status === "BOUND" && view.governed && isContract && (view as { governedTarget?: { kind: string; contractId: string } | null }).governedTarget?.kind === "contract_minute" && (
        <GovernedFieldsCapture processId={processId} governed={view.governed} onRecorded={refresh} testId={`bound-template-capture-${props.kind}`} minuteContractId={props.contractId} />
      )}
      {model.status === "BOUND" && !view.canCompose && view.compositionBlockedReason && preflight?.status !== "BLOCKED" && (
        <p className="text-xs text-amber-700 dark:text-amber-300">{plainMessage(view.compositionBlockedReason)}</p>
      )}

      {canAuthor && model.status === "BOUND" && view.canCompose && (
        <div className={fastKind ? "flex flex-wrap items-center gap-x-3 gap-y-1" : "space-y-1"}>
          <button type="button" disabled={!canCompose} onClick={() => void doCompose(false)}
            className={`rounded-md bg-indigo-600 font-medium text-white hover:bg-indigo-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground ${fastKind ? "px-4 py-2 text-sm" : "px-3 py-1.5 text-xs"}`}>
            {compose.isPending ? "Elaborando…" : draft ? "Recompor minuta pelo modelo" : "Elaborar minuta pelo modelo"}
          </button>
          {needsReplaceConfirm && (
            <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              A minuta atual tem conteúdo de outra origem ou alterações feitas por pessoa. Recompor substitui o texto atual (a versão anterior fica no histórico).
              <button type="button" onClick={() => void doCompose(true)} className="ml-2 font-medium underline">Substituir e recompor</button>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">Elaborar a minuta pelo modelo não emite, não publica, não altera a etapa e não usa IA.</p>
        </div>
      )}

      {/* Propostas no ETP e no TR: só na Licitação (na Contratação Direta, o painel continua restrito ao DFD). */}
      {fastKind && (fastKind === "dfd" || scopedKind === "licitacao") && canAuthor && model.status === "BOUND" && draft?.status !== "aprovado" && view.governed && view.governed.blockingFields.length > 0 && (
        <DfdAssistedProposals key={processId} kind={fastKind} processId={processId!} governed={view.governed} onRecorded={refresh} onCompose={() => doCompose(false)} />
      )}
      {fastKind && model.status === "BOUND" && draft?.composedByTemplate && !view.itemsQuantity?.draftOutdated && review?.issues.some((i) => i.code === "SOURCE_CHANGED") && (
        <p role="status" data-testid={`${fastKind}-source-changed`} className="text-xs text-amber-700 dark:text-amber-300">Há dados do processo mais recentes do que esta minuta. Recomponha para incluí-los; nada é alterado automaticamente.</p>
      )}
      {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-red-700 dark:text-red-300" : "text-green-700 dark:text-green-300"}`}>{notice.text}</p>}

      {draft && (
        <div className="space-y-2 rounded-md border border-border p-2" data-testid="bound-template-current">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {draft.title} · {draft.composedByTemplate ? "composta pelo modelo institucional" : "minuta de outra origem (sem vínculo de composição)"} · controle {shortHash(draft.contentHash)}
            </p>
            <span className="flex gap-2">
              <button type="button" onClick={() => setExportOpen(true)} className="rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-accent">Exportar PDF/DOCX</button>
              {canAuthor && SECTION_EDITABLE_KINDS.has(props.kind) && editing === null && draft.content !== null && (
                <button type="button" onClick={() => { setEditing(draft.content); setEditBase({ hash: draft.contentHash, content: draft.content as string }); editKey.current = null; }} className="rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-accent">Revisar texto</button>
              )}
            </span>
          </div>
          {review && review.unresolvedMarkers > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="bound-template-markers">
              {review.unresolvedMarkers} pendência(s) [REVISAR] no texto — revisão humana obrigatória; a emissão é bloqueada enquanto existirem.
            </p>
          )}
          {!SECTION_EDITABLE_KINDS.has(props.kind) && !isContract && !fastKind && <p className="text-[11px] text-muted-foreground">A revisão do texto continua no editor desta tela.</p>}
          {editing !== null ? (
            <div className="space-y-2">
              {editStale && (
                <div role="alert" data-testid="bound-template-stale" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
                  A minuta foi atualizada (nova versão, controle {shortHash(liveDraft!.contentHash)}) depois que você começou a editar. Suas alterações continuam abaixo e NÃO serão gravadas sobre a nova versão.
                  <button type="button" onClick={reloadEdit} className="ml-2 rounded-md border border-amber-400 px-2 py-0.5 font-medium hover:bg-amber-100 dark:hover:bg-amber-900">Carregar a nova versão (descarta minhas alterações)</button>
                </div>
              )}
              <textarea aria-label="Texto da minuta" value={editing} onChange={(e) => setEditing(e.target.value)} rows={16} className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs" />
              <div className="flex gap-2">
                <button type="button" disabled={editStale || save.isPending || editing === (editBase?.content ?? draft.content) || !editing.trim()} onClick={() => void doSave()}
                  className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:bg-muted disabled:text-muted-foreground">{save.isPending ? "Salvando…" : "Salvar alterações"}</button>
                <button type="button" onClick={stopEdit} className="rounded-md border border-border px-3 py-1.5 text-xs">Cancelar</button>
              </div>
            </div>
          ) : (SECTION_EDITABLE_KINDS.has(props.kind) || isContract) && draft.content ? (
            <div className="max-h-80 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-2 text-xs text-foreground">{draft.content}</div>
          ) : null}
          {/* No DFD, no ETP e no TR o aviso de revisão obrigatória já acompanha a minuta, logo abaixo. */}
          {!fastKind && <p className="text-[11px] text-muted-foreground">{view.reviewNotice}</p>}
        </div>
      )}
      {fastKind && model.status === "BOUND" && (
        <DfdComplements kind={fastKind} processId={processId} governed={view.governed} gaps={preflight?.status === "READY_FOR_COMPOSITION" ? preflight : null} blocked={preflight?.status === "BLOCKED"} onRecorded={refresh} />
      )}
      {fastKind && model.status === "BOUND" && (view as { textDivergences?: GovernedCapture | null }).textDivergences && (
        <Disclosure id={`${fastKind}-divergencias`} open={divergencesOpen} onToggle={setDivergencesOpen}
          title={`Texto diferente do documento anterior (${(view as { textDivergences: GovernedCapture }).textDivergences.blockingFields.length})`}
          hint={`${(view as { textDivergences: GovernedCapture }).textDivergences.blockingFields.map((f) => f.label).join("; ")}. O texto deste documento foi mantido.`}>
          <GovernedFieldsCapture processId={processId} governed={(view as { textDivergences: GovernedCapture }).textDivergences} onRecorded={refresh} testId={`${fastKind}-text-divergences`}
            legend="Textos registrados que diferem do documento anterior" note="A diferença pode ser intencional. Se quiser, use o texto do documento anterior ou ajuste o atual, registre e recomponha a minuta." />
        </Disclosure>
      )}
      {exportOpen && draft && processId && (
        // Contrato derivado da Direta: o sujeito tipado do processo de origem é declarado ao servidor (a Licitação mantém o payload inalterado).
        <ContractingSubjectProvider kind={isContract && view.subjectKind === "direta" ? "direta" : scopedKind}>
          <DraftSnapshotExportDialog processId={processId} kind={props.kind} subject={exportSubjectOf(props.kind, isContract ? props.contractId : undefined)} open onOpenChange={(o) => { if (!o) setExportOpen(false); }} />
        </ContractingSubjectProvider>
      )}
    </section>
  );
}
