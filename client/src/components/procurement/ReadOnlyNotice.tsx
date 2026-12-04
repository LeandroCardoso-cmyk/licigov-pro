import { READ_ONLY_PROCESS_NOTICE } from "@/utils/orgPermissions";

/** PROMPT 11 / Frente E — aviso único de modo somente leitura nas telas do Processo Licitatório. */
export default function ReadOnlyNotice({ className = "" }: { className?: string }) {
  return (
    <p role="note" data-testid="read-only-notice" className={`rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground ${className}`}>
      {READ_ONLY_PROCESS_NOTICE}
    </p>
  );
}
