import { trpc } from "@/lib/trpc";

const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

/** Histórico pessoal. Abrir mostra o que já foi respondido, sem nova consulta. */
export function ConversationHistory({ activeId, onOpen, onOpenPrevious }: { activeId: string | null; onOpen: (id: string) => void; onOpenPrevious: (id: string) => void }) {
  const list = trpc.assistant.list.useQuery({ limit: 50, offset: 0 });
  const previous = trpc.assistant.previous.useQuery();
  const conversations = list.data?.conversations ?? [];
  const older = previous.data?.consultations ?? [];
  const row = (id: string, title: string, at: string, onClick: () => void) => (
    <li key={id}>
      <button type="button" onClick={onClick} aria-current={id === activeId ? "true" : undefined} title={title}
        className={`flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted ${id === activeId ? "bg-muted font-medium" : ""} text-foreground`}>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{day(at)}</span>
      </button>
    </li>
  );
  return (
    <nav aria-label="Suas conversas" className="space-y-4">
      <div>
        <h2 className="px-2 pb-1 text-xs font-medium text-muted-foreground">Suas conversas</h2>
        {list.isError && <p className="px-2 text-sm text-destructive">Não consegui carregar o histórico.</p>}
        {list.isSuccess && conversations.length === 0 && <p className="px-2 text-sm text-muted-foreground">Só você vê o que perguntar aqui.</p>}
        <ul>{conversations.map((c) => row(c.id, c.title, c.lastMessageAt, () => onOpen(c.id)))}</ul>
      </div>
      {older.length > 0 && (
        <div>
          <h2 className="px-2 pb-1 text-xs font-medium text-muted-foreground">Consultas anteriores</h2>
          <ul>{older.map((c) => row(c.id, c.question, c.createdAt, () => onOpenPrevious(c.id)))}</ul>
        </div>
      )}
    </nav>
  );
}
