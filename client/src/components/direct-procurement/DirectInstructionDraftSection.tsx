import React from "react";
import DocumentMarkdownView from "@/components/documents/DocumentMarkdownView";
import { useQueryClient } from "@tanstack/react-query";
import { trpc } from "../../lib/trpc";
import DfdComplements from "@/components/procurement/DfdComplements";
import Disclosure from "@/components/procurement/Disclosure";
import DraftSnapshotExportDialog from "@/components/procurement/DraftSnapshotExportDialog";
import { useSubjectScope } from "@/components/procurement/contractingSubjectScope";
import RegisteredFactsPanel from "@/components/registered-facts/RegisteredFactsPanel";
import { isHumanEditOverwrite, plainMessage } from "@/components/contract-workspace/instrumentFields";
import {
  REF_LABEL, composeRequest, effectivePins, shortHash,
  type OfficialPin, type RefKind, type ReferenceView,
} from "@/lib/directInstructionComposition";

/**
 * DIRECT-PROCUREMENT-COMPOSITION-FAST-01 — minuta da Instrução da Contratação Direta pelo MOTOR DOCUMENTAL COMPARTILHADO:
 *  - modelo institucional vinculado (revisão exata) lido do servidor — a mesma resolução da composição;
 *  - a pessoa escolhe a versão oficial EXATA de cada documento citado (o servidor nunca escolhe "a última");
 *  - compor/recompor pela rota comum `institutionalTemplates.compose.generate` (M1, idempotência, CAS, guarda da instrução protegida);
 *  - pendências preservadas como `[REVISAR: …]` (nada é inventado); revisão = leitura + edição governada; exportação pela rota comum.
 * LICIGOV-FAST MINUTA PRIMEIRO — ordem da tela: elaborar, minuta (ler, revisar, exportar) e só depois, recolhidos, documentos citados e dados a
 * complementar. O que já foi registrado no processo entra na minuta com a origem; a emissão continua exigindo o registro.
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
  const save = trpc.procurementProcess.saveReviewableDraft.useMutation();
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [needsReplaceConfirm, setNeedsReplaceConfirm] = React.useState(false);
  // A edição nasce de uma versão EXATA: se a minuta mudar enquanto a pessoa escreve, o texto fica na tela e o servidor recusa gravar por cima.
  const [editing, setEditing] = React.useState<{ text: string; baseHash: string; baseText: string } | null>(null);
  const [referencesOpen, setReferencesOpen] = React.useState<boolean | null>(null);
  const [registeredOpen, setRegisteredOpen] = React.useState<boolean | null>(null);
  const [exportOpen, setExportOpen] = React.useState(false);
  const editKey = React.useRef<string | null>(null);

  // Hipótese, itens, proposta e justificativa são salvos em outros painéis desta página: qualquer gravação concluída relê o que a minuta já pode usar.
  const client = useQueryClient();
  const utils = trpc.useUtils();
  React.useEffect(() => client.getMutationCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "success") void utils.directProcurement.getInstructionComposition.invalidate({ workspaceId });
  }), [client, utils, workspaceId]);

  const refresh = async () => { await Promise.all([base.refetch(), pinned ? withPins.refetch() : Promise.resolve()]); };

  if (base.isLoading) return <div className="h-24 animate-pulse rounded-lg bg-muted" />;
  if (base.error) return <p role="alert" className="text-xs text-red-700 dark:text-red-300">{plainMessage(base.error.message)}</p>;
  if (!view) return null;

  const { model, preflight, draft, review, instruction } = view;
  const writable = instruction?.materialEditable !== false;
  // DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01 — documento citado não emitido/selecionado NÃO impede elaborar: vira lacuna explícita na
  // minuta. A emissão continua exigindo as referências oficiais exatas (revalidação STRICT no servidor).
  const canCompose = canAuthor && writable && model.status === "BOUND" && preflight?.status === "READY_FOR_COMPOSITION" && !compose.isPending;

  const selectable = references.some((r) => r.current && !pins[r.kind]);
  const registered = view.registeredFacts?.suggestions ?? [];
  // Divergência nunca fica escondida: o bloco vem aberto.
  const divergent = registered.some((x) => x.status === "DIVERGENTE");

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

  const doSave = async () => {
    if (!draft || editing === null) return;
    setNotice(null);
    const idempotencyKey = (editKey.current ??= newKey());
    try {
      await save.mutateAsync(scoped({ processId: workspaceId, kind: "instrucao_direta" as const, content: editing.text, expectedContentHash: editing.baseHash, idempotencyKey }));
      editKey.current = null;
      setEditing(null);
      await refresh();
      setNotice({ kind: "ok", text: "Alterações da minuta registradas (histórico preservado)." });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) editKey.current = null;
      setNotice({ kind: "error", text: err.data?.code === "CONFLICT" ? "A minuta mudou desde que você a abriu. Nada foi gravado: copie seu texto, cancele a edição e refaça sobre a versão atual." : plainMessage(err.message) ?? "Não foi possível salvar." });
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

      {preflight?.status === "BLOCKED" && (
        <ul className="space-y-1 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200" data-testid="direct-instruction-blocked">
          {preflight.issues.slice(0, 6).map((i, n) => <li key={n}>{plainMessage(i.message) || i.code}</li>)}
        </ul>
      )}

      {canAuthor && model.status === "BOUND" && writable && (
        <div className="space-y-1">
          <button type="button" disabled={!canCompose} onClick={() => void doCompose(false)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
            {compose.isPending ? "Elaborando…" : draft ? "Recompor minuta com os dados atuais" : "Elaborar minuta pelo modelo"}
          </button>
          {needsReplaceConfirm && (
            <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              A minuta tem alterações feitas por pessoa. Recompor substitui o texto atual (a versão anterior fica no histórico).
              <button type="button" onClick={() => void doCompose(true)} className="ml-2 font-medium underline">Substituir e recompor</button>
            </div>
          )}
          <p className="text-2xs text-muted-foreground">O que falta sai como [REVISAR]; nada é presumido. Elaborar a minuta não ratifica, não emite, não publica, não altera a etapa do processo e não usa IA.</p>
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
                <button type="button" onClick={() => { setEditing({ text: draft.content, baseHash: draft.contentHash, baseText: draft.content }); editKey.current = null; }} className="rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-accent">Revisar texto</button>
              )}
            </span>
          </div>
          <p className="text-xs font-medium text-foreground" data-testid="direct-instruction-not-an-act">
            Minuta de trabalho: não é ato de autorização. O texto “AUTORIZO” só vale quando a autoridade competente assinar o documento emitido.
          </p>
          {review && review.unresolvedMarkers.count > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="direct-instruction-markers">
              {review.unresolvedMarkers.count} pendência(s) [REVISAR] no texto — revisão humana obrigatória; a emissão é bloqueada enquanto existirem.
            </p>
          )}
          {editing !== null ? (
            <div className="space-y-2">
              {editing.baseHash !== draft.contentHash && (
                <p role="alert" data-testid="direct-instruction-stale" className="text-xs text-amber-700 dark:text-amber-300">A minuta foi atualizada depois que você começou a editar. Seu texto continua abaixo e não será gravado sobre a nova versão: copie o que precisar, cancele e refaça sobre a versão atual.</p>
              )}
              <textarea aria-label="Texto da minuta" value={editing.text} onChange={(e) => { const text = e.target.value; setEditing((c) => (c ? { ...c, text } : c)); }} rows={18}
                className="w-full rounded-md border border-input bg-background p-2 font-mono text-sm" />
              <div className="flex gap-2">
                <button type="button" disabled={save.isPending || editing.baseHash !== draft.contentHash || editing.text === editing.baseText || !editing.text.trim()} onClick={() => void doSave()}
                  className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground">{save.isPending ? "Salvando…" : "Salvar alterações"}</button>
                <button type="button" onClick={() => { setEditing(null); editKey.current = null; }} className="rounded-md border border-border px-3 py-1.5 text-xs">Cancelar</button>
              </div>
            </div>
          ) : (
            <div className="max-h-[32rem] overflow-auto rounded-md border border-border p-3"><DocumentMarkdownView content={draft.content} ariaLabel="Minuta da instrução" /></div>
          )}
          <p className="text-2xs text-muted-foreground">{view.reviewNotice}</p>
        </div>
      )}
      {model.status === "BOUND" && references.length > 0 && (
        <Disclosure id="contr_direta-documentos-citados" open={referencesOpen ?? selectable} onToggle={setReferencesOpen} title={`Documentos citados (${references.length})`}
          hint={selectable ? "Há versão oficial disponível para escolher." : "Sem versão oficial escolhida, a citação fica como pendência na minuta."}>
          {references.map((r) => (
            <label key={r.kind} className="block text-xs text-foreground">
              <span className="font-medium">{REF_LABEL[r.kind]}{r.required ? "" : " (somente se elaborado)"}</span>
              {r.current ? (
                <select
                  className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm" disabled={!canAuthor}
                  value={pins[r.kind] ? r.current.documentId : ""}
                  onChange={(e) => setChosen((c) => ({ ...c, [r.kind]: e.target.value && r.current ? { documentId: r.current.documentId, version: r.current.version, contentHash: r.current.contentHash } : undefined }))}
                >
                  <option value="">— selecione a versão oficial —</option>
                  <option value={r.current.documentId}>{r.current.title} — versão oficial {r.current.version} · {shortHash(r.current.contentHash)}</option>
                </select>
              ) : (
                <span className="mt-1 block text-amber-700 dark:text-amber-300">Sem versão oficial emitida neste processo — a minuta traz a referência como pendência; a emissão exigirá a versão oficial.</span>
              )}
            </label>
          ))}
        </Disclosure>
      )}

      {view.registeredFacts && writable && registered.length > 0 && (
        <Disclosure id="contr_direta-registrados" open={registeredOpen ?? divergent} onToggle={setRegisteredOpen} title={`Registrar dados que o processo já tem (${registered.length})`}
          hint="A minuta já aproveita o que foi registrado por pessoa. Registre aqui, de uma vez, para poder emitir.">
          <RegisteredFactsPanel target={{ kind: "process", processId: workspaceId }} view={view.registeredFacts} onRecorded={refresh} />
        </Disclosure>
      )}

      {model.status === "BOUND" && (
        <DfdComplements kind="contr_direta" processId={workspaceId} governed={view.governed ?? null} gaps={preflight?.status === "READY_FOR_COMPOSITION" ? preflight : null}
          blocked={writable && preflight?.status === "BLOCKED"} onRecorded={refresh} disabled={!writable} />
      )}
      {exportOpen && draft && <DraftSnapshotExportDialog processId={workspaceId} kind="instrucao_direta" open onOpenChange={(o) => { if (!o) setExportOpen(false); }} />}
    </section>
  );
}
