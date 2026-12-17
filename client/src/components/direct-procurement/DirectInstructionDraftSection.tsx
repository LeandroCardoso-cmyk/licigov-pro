import React from "react";
import { trpc } from "../../lib/trpc";
import DraftSnapshotExportDialog from "@/components/procurement/DraftSnapshotExportDialog";
import { useSubjectScope } from "@/components/procurement/contractingSubjectScope";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { isHumanEditOverwrite, plainMessage } from "@/components/contract-workspace/instrumentFields";
import {
  REF_LABEL, blockingFieldWrites, composeRequest, effectivePins, shortHash, variableLabel,
  type OfficialPin, type RefKind, type ReferenceView,
} from "@/lib/directInstructionComposition";

/**
 * DIRECT-PROCUREMENT-COMPOSITION-FAST-01 — minuta da Instrução da Contratação Direta pelo MOTOR DOCUMENTAL COMPARTILHADO:
 *  - modelo institucional vinculado (revisão exata) lido do servidor — a mesma resolução da composição;
 *  - a pessoa escolhe a versão oficial EXATA de cada documento citado (o servidor nunca escolhe "a última");
 *  - compor/recompor pela rota comum `institutionalTemplates.compose.generate` (M1, idempotência, CAS, guarda da instrução protegida);
 *  - pendências preservadas como `[REVISAR: …]` (nada é inventado); revisão = leitura + edição governada; exportação pela rota comum.
 * Elaborar a minuta NÃO ratifica, NÃO emite, NÃO publica, NÃO altera a etapa e NÃO chama IA.
 * Deve ficar dentro de `ContractingSubjectProvider kind="direta"` (exportação e edição declaram o sujeito tipado).
 */
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `ins-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export default function DirectInstructionDraftSection({ workspaceId, processNumber, canAuthor }: { workspaceId: string; processNumber: string; canAuthor: boolean }) {
  const scoped = useSubjectScope();
  const [chosen, setChosen] = React.useState<Partial<Record<RefKind, OfficialPin>>>({});
  const base = trpc.directProcurement.getInstructionComposition.useQuery({ workspaceId });
  const references = (base.data?.references ?? []) as ReferenceView[];
  const pins = effectivePins(references, chosen);
  const pinned = Object.keys(pins).length > 0;
  // Pré-verificação com os pins escolhidos (mesma rota, somente leitura); sem pins, o estado-base basta.
  const withPins = trpc.directProcurement.getInstructionComposition.useQuery({ workspaceId, officialPins: pins }, { enabled: pinned });
  const view = pinned ? (withPins.data ?? base.data) : base.data;

  const compose = trpc.institutionalTemplates.compose.generate.useMutation();
  // Registrar dados do processo é ato governado (vínculo institucional real, piso manager) — mesma regra do Contract Workspace.
  const { hasInstitutionalRole } = useOrgRole();
  const canRecord = hasInstitutionalRole("manager");
  const recordFields = trpc.institutionalTemplates.governed.recordProcessFields.useMutation();
  const [fieldEdits, setFieldEdits] = React.useState<Record<string, string>>({});
  const fieldKeys = React.useRef<Record<string, string>>({});
  const save = trpc.procurementProcess.saveReviewableDraft.useMutation();
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [needsReplaceConfirm, setNeedsReplaceConfirm] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [exportOpen, setExportOpen] = React.useState(false);
  const editKey = React.useRef<string | null>(null);

  const refresh = async () => { await Promise.all([base.refetch(), pinned ? withPins.refetch() : Promise.resolve()]); };

  if (base.isLoading) return <div className="h-24 animate-pulse rounded-lg bg-muted" />;
  if (base.error) return <p role="alert" className="text-xs text-red-700 dark:text-red-300">{plainMessage(base.error.message)}</p>;
  if (!view) return null;

  const { model, preflight, draft, review, instruction } = view;
  const writable = instruction?.materialEditable !== false;
  // DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01 — documento citado não emitido/selecionado NÃO impede elaborar: vira lacuna explícita na
  // minuta. A emissão continua exigindo as referências oficiais exatas (revalidação STRICT no servidor).
  const canCompose = canAuthor && writable && model.status === "BOUND" && preflight?.status === "READY_FOR_COMPOSITION" && !compose.isPending;

  const doCompose = async (confirmReplace: boolean) => {
    setNotice(null);
    try {
      const r = await compose.mutateAsync(composeRequest({ workspaceId, processNumber, pins, draftHash: draft?.contentHash ?? null, confirmReplace }));
      setNeedsReplaceConfirm(false);
      await refresh();
      setNotice({ kind: "ok", text: r.replayed ? "A minuta já corresponde aos dados atuais do processo." : draft ? "Minuta recomposta com os dados atuais; a versão anterior fica no histórico." : "Minuta elaborada pelo modelo institucional. Revise as pendências antes de qualquer emissão." });
    } catch (e) {
      const err = e as { message?: string };
      if (isHumanEditOverwrite(err.message)) { setNeedsReplaceConfirm(true); return; }
      setNotice({ kind: "error", text: plainMessage(err.message) ?? "Não foi possível elaborar a minuta." });
    }
  };

  const doRecord = async () => {
    const governed = view?.governed;
    if (!governed || governed.processRecordRevision === null) return;
    setNotice(null);
    let rev = governed.processRecordRevision;
    try {
      for (const w of blockingFieldWrites(governed.blockingFields, fieldEdits, governed.currentBySource)) {
        const idempotencyKey = (fieldKeys.current[w.source] ??= newKey());
        await recordFields.mutateAsync({ processId: workspaceId, source: w.source as "LIFECYCLE", catalogVersion: governed.catalogVersion, fields: w.fields, expectedRevision: rev, confirm: true, idempotencyKey });
        delete fieldKeys.current[w.source];
        rev += 1;
      }
      setFieldEdits({});
      await refresh();
      setNotice({ kind: "ok", text: "Dados do processo registrados." });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) fieldKeys.current = {};
      await refresh();
      setNotice({ kind: "error", text: err.data?.code === "CONFLICT" ? "Os dados do processo foram alterados em outra tela. Nada foi sobrescrito: confira e registre de novo." : plainMessage(err.message) ?? "Não foi possível registrar os dados." });
    }
  };

  const doSave = async () => {
    if (!draft || editing === null) return;
    setNotice(null);
    const idempotencyKey = (editKey.current ??= newKey());
    try {
      await save.mutateAsync(scoped({ processId: workspaceId, kind: "instrucao_direta" as const, content: editing, expectedContentHash: draft.contentHash, idempotencyKey }));
      editKey.current = null;
      setEditing(null);
      await refresh();
      setNotice({ kind: "ok", text: "Alterações da minuta registradas (histórico preservado)." });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) editKey.current = null;
      setNotice({ kind: "error", text: err.data?.code === "CONFLICT" ? "A minuta mudou desde que você a abriu. Nada foi gravado: recarregue e refaça a alteração." : plainMessage(err.message) ?? "Não foi possível salvar." });
    }
  };

  return (
    <section aria-label="Minuta da instrução" className="space-y-3 rounded-lg border border-border bg-card p-4" data-testid="direct-instruction-draft">
      <header className="space-y-1">
        <h3 className="text-sm font-semibold text-foreground">Instrução da Contratação Direta — minuta</h3>
        {model.status === "BOUND" ? (
          <p className="text-xs text-muted-foreground" data-testid="direct-instruction-model">
            Modelo institucional: <span className="font-medium text-foreground">{model.displayName}</span> — revisão {model.revision} · controle {shortHash(model.semanticHash)}
          </p>
        ) : (
          <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="direct-instruction-model-unavailable">Modelo da instrução indisponível: {plainMessage(model.reason)}</p>
        )}
      </header>

      {instruction && !writable && (
        <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">{instruction.message} Leitura e exportação continuam disponíveis.</p>
      )}

      {model.status === "BOUND" && references.length > 0 && (
        <fieldset className="space-y-2 rounded-md border border-border p-2">
          <legend className="px-1 text-xs font-semibold text-foreground">Documentos citados na instrução</legend>
          {references.map((r) => (
            <label key={r.kind} className="block text-xs text-foreground">
              <span className="font-medium">{REF_LABEL[r.kind]}{r.required ? "" : " (somente se elaborado)"}</span>
              {r.current ? (
                <>
                <select
                  className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1 text-xs" disabled={!canAuthor}
                  value={pins[r.kind] ? r.current.documentId : ""}
                  onChange={(e) => setChosen((c) => ({ ...c, [r.kind]: e.target.value && r.current ? { documentId: r.current.documentId, version: r.current.version, contentHash: r.current.contentHash } : undefined }))}
                >
                  <option value="">— selecione a versão oficial —</option>
                  <option value={r.current.documentId}>{r.current.title} — versão oficial {r.current.version} · {shortHash(r.current.contentHash)}</option>
                </select>
                {!pins[r.kind] && <span className="mt-1 block text-[11px] text-amber-700 dark:text-amber-300">Versão oficial disponível e não selecionada: sem seleção, a referência fica pendente na minuta.</span>}
                </>
              ) : (
                <span className="mt-1 block text-amber-700 dark:text-amber-300">Sem versão oficial emitida neste processo — a minuta traz a referência como pendência; a emissão exigirá a versão oficial.</span>
              )}
            </label>
          ))}
        </fieldset>
      )}

      {preflight?.status === "READY_FOR_COMPOSITION" && (preflight.missingValues.length + preflight.pendingDecisions.length + preflight.missingTableCells.length + preflight.pendingReferences.length) > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100" data-testid="direct-instruction-gaps">
          A minuta será elaborada com pendências explícitas ([REVISAR]) — nada é presumido:
          {preflight.pendingDecisions.length > 0 && <p className="mt-1">Decisões pendentes ({preflight.pendingDecisions.length}): {preflight.pendingDecisions.slice(0, 6).map(variableLabel).join("; ")}{preflight.pendingDecisions.length > 6 ? "…" : ""}</p>}
          {preflight.pendingReferences.length > 0 && <p className="mt-1">Documentos sem versão oficial escolhida ({preflight.pendingReferences.length}): {preflight.pendingReferences.map((k) => REF_LABEL[k as RefKind]).join("; ")}</p>}
          {preflight.missingValues.length > 0 && <p className="mt-1">Dados não informados ({preflight.missingValues.length}): {preflight.missingValues.slice(0, 6).map(variableLabel).join("; ")}{preflight.missingValues.length > 6 ? "…" : ""}</p>}
        </div>
      )}
      {preflight?.status === "BLOCKED" && (
        <ul className="space-y-1 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200" data-testid="direct-instruction-blocked">
          {preflight.issues.slice(0, 6).map((i, n) => <li key={n}>{plainMessage(i.message) || i.code}</li>)}
        </ul>
      )}

      {view.governed && view.governed.blockingFields.length > 0 && (
        <fieldset className="space-y-2 rounded-md border border-amber-300 p-2" data-testid="direct-instruction-blocking-fields">
          <legend className="px-1 text-xs font-semibold text-foreground">Dados obrigatórios ainda não registrados no processo</legend>
          <p className="text-[11px] text-muted-foreground">A minuta pode ser elaborada sem eles (ficam como pendência); a emissão os exigirá.</p>
          {view.governed.blockingFields.map((f) => (
            <label key={f.name} className="block text-xs text-foreground">
              <span className="font-medium">{f.label} *</span>
              <input
                type={f.type === "date" ? "date" : f.type === "integer" || f.type === "number" ? "number" : "text"}
                value={fieldEdits[f.name] ?? ""} disabled={!canRecord || !writable || recordFields.isPending}
                onChange={(e) => setFieldEdits((x) => ({ ...x, [f.name]: e.target.value }))}
                className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1 text-xs"
              />
            </label>
          ))}
          {canRecord && writable ? (
            <button type="button" disabled={recordFields.isPending || blockingFieldWrites(view.governed.blockingFields, fieldEdits, view.governed.currentBySource).length === 0 || view.governed.processRecordRevision === null}
              onClick={() => void doRecord()}
              className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:bg-muted disabled:text-muted-foreground">
              {recordFields.isPending ? "Registrando…" : "Registrar dados"}
            </button>
          ) : (
            <p className="text-[11px] text-muted-foreground">O registro destes dados cabe a gestor(a) do órgão.</p>
          )}
        </fieldset>
      )}

      {canAuthor && model.status === "BOUND" && writable && (
        <div className="space-y-1">
          <button type="button" disabled={!canCompose} onClick={() => void doCompose(false)}
            className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
            {compose.isPending ? "Elaborando…" : draft ? "Recompor minuta com os dados atuais" : "Elaborar minuta pelo modelo"}
          </button>
          {needsReplaceConfirm && (
            <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              A minuta tem alterações feitas por pessoa. Recompor substitui o texto atual (a versão anterior fica no histórico).
              <button type="button" onClick={() => void doCompose(true)} className="ml-2 font-medium underline">Substituir e recompor</button>
            </div>
          )}
          <p className="text-[11px] text-muted-foreground">Elaborar a minuta não ratifica, não emite, não publica, não altera a etapa do processo e não usa IA.</p>
        </div>
      )}

      {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-red-700 dark:text-red-300" : "text-green-700 dark:text-green-300"}`}>{notice.text}</p>}

      {draft && (
        <div className="space-y-2 rounded-md border border-border p-2" data-testid="direct-instruction-current">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {draft.title} · {draft.composedByTemplate ? "composta pelo modelo institucional" : "minuta sem vínculo de composição"} · controle {shortHash(draft.contentHash)}
            </p>
            <span className="flex gap-2">
              <button type="button" onClick={() => setExportOpen(true)} className="rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-accent">Exportar PDF/DOCX</button>
              {canAuthor && writable && editing === null && (
                <button type="button" onClick={() => { setEditing(draft.content); editKey.current = null; }} className="rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-accent">Revisar texto</button>
              )}
            </span>
          </div>
          {review && review.unresolvedMarkers.count > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="direct-instruction-markers">
              {review.unresolvedMarkers.count} pendência(s) [REVISAR] no texto — revisão humana obrigatória; a emissão é bloqueada enquanto existirem.
            </p>
          )}
          {editing !== null ? (
            <div className="space-y-2">
              <textarea aria-label="Texto da minuta" value={editing} onChange={(e) => setEditing(e.target.value)} rows={18}
                className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs" />
              <div className="flex gap-2">
                <button type="button" disabled={save.isPending || editing === draft.content || !editing.trim()} onClick={() => void doSave()}
                  className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:bg-muted disabled:text-muted-foreground">{save.isPending ? "Salvando…" : "Salvar alterações"}</button>
                <button type="button" onClick={() => { setEditing(null); editKey.current = null; }} className="rounded-md border border-border px-3 py-1.5 text-xs">Cancelar</button>
              </div>
            </div>
          ) : (
            <div className="max-h-96 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-2 text-xs text-foreground">{draft.content}</div>
          )}
          <p className="text-[11px] text-muted-foreground">{view.reviewNotice}</p>
        </div>
      )}
      {exportOpen && draft && <DraftSnapshotExportDialog processId={workspaceId} kind="instrucao_direta" open onOpenChange={(o) => { if (!o) setExportOpen(false); }} />}
    </section>
  );
}
