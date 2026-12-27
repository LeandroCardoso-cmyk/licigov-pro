import { useEffect, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { nanoid } from "nanoid";
import { toast } from "sonner";
import { ArrowUp, FileText, History, Paperclip, Plus, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AssistantTurn, QuestionBubble, Thinking, type Turn } from "./AssistantTurn";
import { ConversationHistory } from "./ConversationHistory";
import { ProcessPicker, type LinkedProcess } from "./ProcessPicker";
import { ATTACHMENT_ACCEPT, attachmentCoverageText, uploadAttachment, type Attachment } from "./assistantUpload";

/**
 * EXP-V21 (E) — Tira Dúvidas em conversa contínua. A pessoa escreve livremente e continua perguntando; fontes e limites ficam em
 * cada resposta. Reabrir uma conversa é só leitura. Anexo e processo são opcionais e escolhidos pela pessoa.
 */
interface Outgoing {
  key: string; message: string; conversationId: string | null; attachments: Attachment[]; process: LinkedProcess | null; failed: string | null;
  /** Tentativas anteriores desta mensagem: a rede pode ter caído depois de o servidor responder. */
  replaces: string[];
}
interface Composing { draft: string; newAttachments: Attachment[]; newProcess: LinkedProcess | null; outgoing: Outgoing | null; edited: string[] }

const MAX_CHARS = 2000;
const POLL_MS = 3000;

export default function TirarDuvidasHome() {
  const params = new URLSearchParams(useSearch());
  const [, navigate] = useLocation();
  const conversationId = params.get("conversa");
  const previousId = params.get("consulta");

  const [draft, setDraft] = useState("");
  const [outgoing, setOutgoing] = useState<Outgoing | null>(null);
  const [newAttachments, setNewAttachments] = useState<Attachment[]>([]);
  const [newProcess, setNewProcess] = useState<LinkedProcess | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  /** Só a resposta nova é lida em voz alta; reabrir uma conversa não anuncia o histórico inteiro. */
  const [announcement, setAnnouncement] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const lastRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** Cada "Nova conversa" ou troca de conversa invalida respostas e uploads que ainda estejam chegando. */
  const viewRef = useRef(0);

  const utils = trpc.useUtils();
  const suggestions = trpc.institutionalConsultation.suggestions.useQuery();
  const opened = trpc.assistant.open.useQuery({ id: conversationId ?? "" }, {
    enabled: !!conversationId, retry: false,
    refetchInterval: (q) => (q.state.data?.turns.some((t) => t.state === "processing") ? POLL_MS : false),
  });
  const previous = trpc.assistant.openPrevious.useQuery({ id: previousId ?? "" }, { enabled: !!previousId && !conversationId, retry: false });
  const send = trpc.assistant.send.useMutation();
  const link = trpc.assistant.linkProcess.useMutation();
  const remove = trpc.assistant.removeAttachment.useMutation();

  const turns: Turn[] = conversationId ? (opened.data?.turns ?? []) as Turn[] : previous.data ? [previous.data.turn as Turn] : [];
  const waiting = (!!outgoing && !outgoing.failed) || turns.some((t) => t.state === "processing");
  const attachments = [...(conversationId ? opened.data?.attachments ?? [] : []), ...newAttachments.filter((a) => !opened.data?.attachments.some((b) => b.id === a.id))];
  const process: LinkedProcess | null = conversationId ? opened.data?.process ?? null : newProcess;
  const showOutgoing = !!outgoing && !turns.some((t) => t.state === "processing" && t.question === outgoing.message);
  const readOnly = !!previousId && !conversationId;
  const place = conversationId ?? previousId ?? "";
  const empty = !conversationId && !previousId && !outgoing;

  // A última pergunta fica no alto da tela, com a resposta logo abaixo; o campo de escrita é fixo e cobriria o fim da lista.
  useEffect(() => { lastRef.current?.scrollIntoView({ block: "start" }); }, [turns.length, outgoing, conversationId, previousId]);
  // Altura do campo acompanha o texto (várias linhas) até um limite.
  useEffect(() => {
    const el = inputRef.current;
    if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 200)}px`; }
  }, [draft]);

  const goTo = (path: string) => {
    setHistoryOpen(false);
    if ((path.split("=")[1] ?? "") === place) { // "Nova conversa" já estando em uma: recomeça do zero
      viewRef.current += 1;
      setOutgoing(null); setNewAttachments([]); setNewProcess(null); setDraft(""); setUploading(null);
    }
    navigate(path);
    inputRef.current?.focus();
  };

  // O que está sendo escrito pertence à conversa aberta: ao trocar (histórico ou voltar do navegador) fica guardado e volta com ela.
  const placeRef = useRef(place);
  /** "Editar mensagem" depois de uma falha: se o texto voltar igual, o servidor reconhece o envio anterior. */
  const editedKeys = useRef<string[]>([]);
  const composing = useRef<Composing>({ draft, newAttachments, newProcess, outgoing, edited: [] });
  // Envio em andamento já levou o anexo e o processo: eles não voltam como soltos.
  composing.current = outgoing && !outgoing.failed ? { draft, newAttachments: [], newProcess: null, outgoing: null, edited: [] } : { draft, newAttachments, newProcess, outgoing, edited: editedKeys.current };
  const sending = useRef(false);
  sending.current = !!outgoing;
  const parked = useRef(new Map<string, Composing>());
  useEffect(() => {
    if (place === placeRef.current) return;
    parked.current.set(placeRef.current, composing.current);
    placeRef.current = place;
    const back = parked.current.get(place);
    parked.current.delete(place); // devolvido à tela: guardado de novo só se a pessoa sair sem enviar
    viewRef.current += 1;
    editedKeys.current = back?.edited ?? [];
    setOutgoing(back?.outgoing ?? null); setUploading(null);
    setDraft(back?.draft ?? ""); setNewAttachments(back?.newAttachments ?? []); setNewProcess(back?.newProcess ?? null);
  }, [place]);

  const deliver = async (o: Outgoing) => {
    const view = viewRef.current;
    setOutgoing({ ...o, failed: null });
    try {
      const { conversation, turn } = await send.mutateAsync({ message: o.message, clientKey: o.key, replacesKeys: o.replaces, conversationId: o.conversationId, attachmentIds: o.attachments.map((a) => a.id), processId: o.process?.id ?? null });
      await utils.assistant.open.invalidate({ id: conversation.id });
      await utils.assistant.open.prefetch({ id: conversation.id });
      void utils.assistant.list.invalidate();
      if (viewRef.current !== view) return; // a pessoa já foi para outra conversa: a resposta está no histórico
      // Anexo que não entrou neste envio (a resposta era a da tentativa anterior) continua à espera da próxima mensagem.
      const saved = utils.assistant.open.getData({ id: conversation.id });
      const bound = saved?.attachments ?? o.attachments;
      setOutgoing(null); setNewAttachments((list) => list.filter((a) => !bound.some((b) => b.id === a.id))); setNewProcess(null);
      setAnnouncement(turn.answer);
      if (o.conversationId !== conversation.id) {
        placeRef.current = conversation.id; // mesma conversa, agora com endereço próprio
        navigate(`/tirar-duvidas?conversa=${conversation.id}`, { replace: true });
      }
      // A resposta era a da tentativa anterior, sem o processo escolhido depois: ele passa a valer a partir da próxima mensagem.
      if (o.process && saved && saved.process?.id !== o.process.id) {
        await link.mutateAsync({ conversationId: conversation.id, processId: o.process.id }).then(
          () => toast.info("Esta resposta é da tentativa anterior e não considerou o processo. Ele já vale para a próxima mensagem."),
          () => toast.error("Não consegui vincular o processo. Escolha de novo."));
        await utils.assistant.open.invalidate({ id: conversation.id });
      }
    } catch (e) {
      const failed = { ...o, failed: e instanceof Error ? e.message : "Não consegui enviar." };
      const from = o.conversationId ?? "";
      if (viewRef.current === view) setOutgoing(failed);
      else if (placeRef.current !== from) parked.current.set(from, { draft: parked.current.get(from)?.draft ?? "", newAttachments: o.attachments, newProcess: o.process, outgoing: failed, edited: [] });
      else if (sending.current) toast.error("Sua mensagem anterior não foi enviada.");
      else { // a pessoa saiu e voltou: a falha aparece no lugar, com o texto e os anexos, sem tocar no que está sendo escrito
        setOutgoing(failed);
        setNewAttachments((list) => [...o.attachments.filter((a) => !list.some((b) => b.id === a.id)), ...list]);
        setNewProcess((p) => p ?? o.process);
      }
    }
  };

  /** Anexo ou processo escolhido depois da falha entra na nova tentativa (outro envio, com outra chave). */
  const retry = (o: Outgoing) => {
    if (uploading) return void toast.info("Aguarde terminar a leitura do anexo para enviar.");
    const process = o.conversationId ? null : newProcess;
    const ids = (list: Attachment[]) => list.map((a) => a.id).join();
    const same = ids(newAttachments) === ids(o.attachments) && process?.id === o.process?.id;
    void deliver(same ? o : { ...o, key: nanoid(24), replaces: [o.key, ...o.replaces].slice(0, 5), attachments: newAttachments, process });
  };

  /** Só o envio do campo limpa o rascunho; repetir uma pergunta antiga não apaga o que está sendo escrito. */
  const submit = (text: string) => {
    const message = text.trim();
    if (uploading) return void toast.info("Aguarde terminar a leitura do anexo para enviar.");
    if (message.length < 2 || waiting) return;
    if (text === draft) setDraft("");
    const replaces = editedKeys.current;
    editedKeys.current = [];
    void deliver({ key: nanoid(24), message, conversationId, attachments: newAttachments, process: conversationId ? null : newProcess, failed: null, replaces });
  };

  const attach = async (file: File | undefined) => {
    if (!file) return;
    const view = viewRef.current;
    setUploading(file.name);
    try {
      const a = await uploadAttachment(file);
      if (viewRef.current === view) setNewAttachments((list) => [...list, a]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não consegui enviar o anexo.");
    } finally {
      if (viewRef.current === view) setUploading(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const detach = async (a: Attachment) => {
    try {
      await remove.mutateAsync({ id: a.id });
      setNewAttachments((list) => list.filter((x) => x.id !== a.id));
      if (conversationId) await utils.assistant.open.invalidate({ id: conversationId });
    } catch { toast.error("Não consegui remover o anexo."); }
  };

  const changeProcess = async (p: LinkedProcess | null) => {
    if (!conversationId) return setNewProcess(p);
    try {
      await link.mutateAsync({ conversationId, processId: p?.id ?? null });
      await utils.assistant.open.invalidate({ id: conversationId });
    } catch { toast.error("Não consegui atualizar o processo vinculado."); }
  };

  const history = (
    <ConversationHistory activeId={conversationId ?? previousId} onOpen={(id) => goTo(`/tirar-duvidas?conversa=${id}`)} onOpenPrevious={(id) => goTo(`/tirar-duvidas?consulta=${id}`)} />
  );
  const loadError = conversationId ? opened.error : previousId ? previous.error : null;
  const loading = conversationId ? opened.isLoading : previousId ? previous.isLoading : false;

  return (
    <div className="flex gap-8">
      <aside className="hidden w-64 shrink-0 lg:block">
        <Button type="button" variant="outline" className="mb-4 w-full" onClick={() => goTo("/tirar-duvidas")}><Plus /> Nova conversa</Button>
        <div className="max-h-[70vh] overflow-y-auto">{history}</div>
      </aside>

      <section className="flex min-h-[calc(100dvh-16rem)] min-w-0 flex-1 flex-col" aria-label="Conversa">
        <div className="mb-4 flex justify-between gap-2 lg:hidden">
          <Button type="button" size="sm" variant="outline" onClick={() => setHistoryOpen(true)}><History /> Histórico</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => goTo("/tirar-duvidas")}><Plus /> Nova conversa</Button>
          <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
            <SheetContent side="left" className="overflow-y-auto p-4">
              <SheetHeader className="p-0"><SheetTitle>Histórico</SheetTitle></SheetHeader>
              {history}
            </SheetContent>
          </Sheet>
        </div>

        <div className="mx-auto w-full max-w-3xl flex-1 space-y-7 pb-6">
          <p role="status" className="sr-only">{announcement}</p>
          {empty && (
            <div className="pt-6">
              <h2 className="text-lg font-semibold text-foreground">Qual é a sua dúvida?</h2>
              <p className="mt-1 text-sm text-muted-foreground">Pergunte do seu jeito e continue a conversa. As respostas mostram as normas consultadas.</p>
              <ul className="mt-5 space-y-1">
                {(suggestions.data?.suggestions ?? []).slice(0, 4).map((s) => (
                  <li key={s}><button type="button" onClick={() => submit(s)} className="rounded-md px-2 py-1.5 text-left text-sm text-primary hover:bg-muted">{s}</button></li>
                ))}
              </ul>
            </div>
          )}
          {loading && <p role="status" className="text-sm text-muted-foreground">Abrindo a conversa…</p>}
          {loadError && <p role="alert" className="text-sm text-destructive">{loadError.message}</p>}
          {turns.map((t, i) => (
            <div key={t.id} ref={i === turns.length - 1 && !showOutgoing ? lastRef : undefined} className="scroll-mt-4 space-y-4">
              <QuestionBubble text={t.question} />
              <AssistantTurn turn={t} onRetry={i === turns.length - 1 && !readOnly && !waiting ? () => submit(t.question) : undefined} />
            </div>
          ))}
          {outgoing && showOutgoing && (
            <div ref={lastRef} className="scroll-mt-4 space-y-4">
              <QuestionBubble text={outgoing.message} />
              {outgoing.failed ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-foreground">
                  <p>{outgoing.failed}</p>
                  <Button size="sm" variant="outline" onClick={() => retry(outgoing)}>Tentar de novo</Button>
                  <Button size="sm" variant="ghost" onClick={() => { editedKeys.current = [outgoing.key, ...outgoing.replaces].slice(0, 5); setDraft(outgoing.message); setOutgoing(null); inputRef.current?.focus(); }}>Editar mensagem</Button>
                </div>
              ) : <Thinking />}
            </div>
          )}
        </div>

        {readOnly ? (
          <p className="mx-auto w-full max-w-3xl border-t border-border py-4 text-sm text-muted-foreground">Consulta anterior, com a resposta salva na época. Para continuar o assunto, abra uma nova conversa.</p>
        ) : (
          <form className="sticky bottom-0 mx-auto w-full max-w-3xl bg-background pb-3 pt-1" onSubmit={(e) => { e.preventDefault(); submit(draft); }}>
            <div className="rounded-xl border border-input bg-card p-2 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30">
              {(attachments.length > 0 || uploading) && (
                <ul className="mb-1 flex flex-wrap gap-2 px-1 pt-1">
                  {attachments.map((a) => (
                    <li key={a.id} className={`flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-xs text-foreground ${a.status === "ready" ? "border-border bg-muted" : "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950"}`}>
                      <FileText className="size-3.5 shrink-0" aria-hidden />
                      <span className="min-w-0"><span className="block truncate font-medium">{a.fileName}</span><span className="block text-muted-foreground">{attachmentCoverageText(a)}</span></span>
                      <button type="button" disabled={waiting} aria-label={`Remover ${a.fileName}`} onClick={() => void detach(a)} className="rounded p-1.5 hover:bg-muted"><X className="size-3.5" aria-hidden /></button>
                    </li>
                  ))}
                  {uploading && <li role="status" className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground">Lendo {uploading}…</li>}
                </ul>
              )}
              <label htmlFor="duvida" className="sr-only">Escreva sua dúvida</label>
              <textarea
                id="duvida" ref={inputRef} rows={1} value={draft} maxLength={MAX_CHARS} autoFocus
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(draft); } }}
                placeholder={turns.length > 0 ? "Continue a conversa" : "Escreva sua dúvida"}
                className="block w-full resize-none bg-transparent px-2 py-2 text-base text-foreground outline-none placeholder:text-muted-foreground"
              />
              <div className="flex items-center gap-1">
                <input ref={fileRef} type="file" accept={ATTACHMENT_ACCEPT} className="hidden" onChange={(e) => void attach(e.target.files?.[0])} />
                <Button type="button" size="sm" variant="ghost" className="text-muted-foreground" disabled={waiting || !!uploading} onClick={() => fileRef.current?.click()}><Paperclip /> Anexar</Button>
                <div className="min-w-0"><ProcessPicker value={process} onChange={(p) => void changeProcess(p)} disabled={waiting || link.isPending} /></div>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{draft.length > MAX_CHARS - 300 ? `${draft.length}/${MAX_CHARS}` : ""}</span>
                <Button type="submit" size="icon" aria-label="Enviar" disabled={waiting || !!uploading || draft.trim().length < 2}><ArrowUp /></Button>
              </div>
            </div>
            <p className="mt-2 text-center text-xs text-muted-foreground">Orientação de apoio: confira antes de usar. Não substitui parecer nem decisão da autoridade.</p>
          </form>
        )}
      </section>
    </div>
  );
}
