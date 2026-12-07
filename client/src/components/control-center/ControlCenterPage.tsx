/**
 * ADMIN-1 — primitivas de página do Control Center: cabeçalho, estados de carregamento/erro/vazio e utilidades
 * (formatação de datas de calendário e chave de idempotência por intenção do operador).
 */
import type { LucideIcon } from "lucide-react";
import { AlertCircle, Loader2 } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/EmptyState";

export function ControlCenterPage({
  title, description, icon: Icon, actions, children,
}: { title: string; description?: string; icon?: LucideIcon; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 md:px-8">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {Icon && (
            <span className="mt-0.5 hidden rounded-lg bg-emerald-500/10 p-2 text-emerald-700 dark:text-emerald-300 sm:inline-flex">
              <Icon className="h-5 w-5" />
            </span>
          )}
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">{title}</h1>
            {description && <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function LoadingBlock({ label = "Carregando…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground" role="status">
      <Loader2 className="h-5 w-5 animate-spin" /> {label}
    </div>
  );
}

export function ErrorBlock({ message, title = "Não foi possível carregar" }: { message?: string; title?: string }) {
  return (
    <Alert variant="destructive" className="my-4">
      <AlertCircle className="h-4 w-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{message || "Tente novamente em instantes."}</AlertDescription>
    </Alert>
  );
}

export function EmptyBlock({ icon, title, description }: { icon: LucideIcon; title: string; description?: string }) {
  return <EmptyState icon={icon} title={title} description={description} />;
}

/** Data de calendário AAAA-MM-DD → DD/MM/AAAA, sem conversão de fuso (a data é civil, não instante). */
export function formatCalendarDate(value: string | null | undefined): string {
  if (!value) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value;
}

/** Instante (timestamp do servidor) → data e hora locais. */
export function formatInstant(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(String(value).replace(" ", "T") + (String(value).includes("Z") || String(value).includes("T") ? "" : "Z"));
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString("pt-BR");
}

/** Chave de idempotência de UMA intenção do operador (reenvio/duplo clique ⇒ mesma chave ⇒ replay, não duplicata). */
export function newIdempotencyKey(prefix: string): string {
  const rnd = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}:${rnd}`.slice(0, 64);
}

export function formatCnpj(cnpj: string | null | undefined): string {
  if (!cnpj) return "—";
  const d = cnpj.replace(/\D/g, "");
  return d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : cnpj;
}
