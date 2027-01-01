/** EXP-V21 D — peças comuns das telas de economia gerencial. Valor desconhecido aparece como tal, nunca como zero. */
import { AlertTriangle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCents } from "@/components/control-center/commercialUi";
import { costLabel, formatMicroUsd, formatMonth } from "@/components/control-center/OwnerInsights";

export const INT = new Intl.NumberFormat("pt-BR");
export type Usage = { calls: number; costMicroUsd: number; unpricedCalls: number; unmeteredCalls: number };
export type Fx = { competence: string; brlPerUsdMicro: number; source: string; referenceOn: string } | null;

export const currentMonth = (): string => new Date().toISOString().slice(0, 7);
export const known = (cents: number | null): string => (cents === null ? "Desconhecido" : formatCents(cents));
/** Saldo que deixou algo conhecido de fora leva a marca ao lado do número, não só num aviso distante. */
export function PartialMark({ show }: { show: boolean }) {
  return show ? <span className="block text-xs font-normal text-amber-700 dark:text-amber-400">parcial</span> : null;
}
/** Soma de lançamentos: sem registro de despesas é desconhecida; sem lançamento não é zero. */
export function Registered({ available, count, cents, withoutFx = 0 }: { available: boolean; count: number; cents: number; withoutFx?: number }) {
  if (!available) return <>Desconhecido</>;
  if (count === 0) return <>Sem lançamento</>;
  return <>{withoutFx === count ? "Falta câmbio" : formatCents(cents)}{withoutFx > 0 && withoutFx < count && <span className="block text-xs text-muted-foreground">{withoutFx} sem câmbio</span>}</>;
}
/** O mesmo critério de `Registered`, em texto, para os cartões. */
export function registeredText({ available, count, cents, withoutFx }: { available: boolean; count: number; cents: number | null; withoutFx: number }): string {
  if (!available || cents === null) return "Desconhecido";
  if (count === 0) return "Sem lançamento";
  return withoutFx === count ? "Falta câmbio" : formatCents(cents);
}
export const percentOf = (bp: number | null): string => (bp === null ? "—" : `${(bp / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);
export const rateText = (micro: number): string => (micro / 1_000_000).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
export const brDay = (iso: string): string => iso.split("-").reverse().join("/");

export function MonthField({ value, onChange, id = "month", label = "Mês", max }: { value: string; onChange: (v: string) => void; id?: string; label?: string; max?: string }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="month" className="w-44" value={value} max={max} placeholder="AAAA-MM" onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
/** Lacunas que fazem do custo um piso, como no servidor. */
export const isFloor = (gap: string): boolean => gap === "custo_parcial" || gap === "execucao_sem_medicao" || gap === "falha_sem_medicao";
export type Uncovered = { missing: number; failed: number };
/** Custo estimado que sabe do que não foi medido: sem nenhuma chamada é desconhecido; com chamadas, é parcial. */
export function usageCost(usage: Usage, u: Uncovered): string {
  const label = costLabel(usage);
  if (u.missing + u.failed === 0) return label;
  return usage.calls === 0 ? "Desconhecido" : /\(parcial\)$|^não estimado$/.test(label) ? label : `${label} (parcial)`;
}
/** Micro-dólares por mil tokens = milésimos de dólar por milhão de tokens. */
export const perMillion = (microUsdPerKTok: number): string => `US$ ${(microUsdPerKTok / 1_000).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 3 })}`;
export const utcDay = (iso: string): string => brDay(iso.slice(0, 10));
export const isMonth = (v: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

export function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm" role="status">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

export function FxNote({ fx, month }: { fx: Fx; month: string }) {
  if (!fx) return <Notice>Sem câmbio registrado para {formatMonth(month)} nem para os três meses anteriores. O custo de IA fica em dólar e não é convertido. Informe o câmbio na aba Despesas.</Notice>;
  return (
    <p className="text-xs text-muted-foreground" data-testid="fx-note">
      Câmbio usado: R$ {rateText(fx.brlPerUsdMicro)} por dólar, {fx.source}, em {brDay(fx.referenceOn)}{fx.competence !== month ? ` (registrado para ${formatMonth(fx.competence)})` : ""}.
    </p>
  );
}

export function Unavailable({ available }: { available: boolean }) {
  return available ? null : <Notice>O registro de despesas ainda não existe neste ambiente. Despesas e câmbio aparecem como desconhecidos, não como zero.</Notice>;
}

/** Tabela ordenada por custo com barra de magnitude de um só tom: o número continua legível sem a barra. */
export function UsageTable({ title, nameHeader, rows, extra }: {
  title: string; nameHeader: string; rows: ReadonlyArray<{ key: string | null; label: string; usage: Usage; inputTokens: number; outputTokens: number }>;
  extra?: { header: string; cell: (index: number) => string };
}) {
  const top = Math.max(0, ...rows.map((r) => r.usage.costMicroUsd));
  return (
    <section className="min-w-0">
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma chamada registrada no mês.</p> : (
        <div className="overflow-x-auto rounded-md border border-border">
          <Table>
            <TableHeader><TableRow>
              <TableHead>{nameHeader}</TableHead><TableHead className="text-right">Chamadas</TableHead><TableHead className="text-right">Tokens</TableHead>
              {extra && <TableHead>{extra.header}</TableHead>}<TableHead className="text-right">Custo estimado</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={r.key ?? "sem"}>
                  <TableCell className="min-w-40 whitespace-normal">
                    {r.label}
                    {top > 0 && <span className="mt-1 block h-1.5 rounded-full bg-muted" aria-hidden><span className="block h-1.5 rounded-full bg-emerald-600 dark:bg-emerald-500" style={{ width: `${(r.usage.costMicroUsd / top) * 100}%` }} /></span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{INT.format(r.usage.calls)}</TableCell>
                  <TableCell className="text-right tabular-nums">{INT.format(r.inputTokens + r.outputTokens)}</TableCell>
                  {extra && <TableCell className="min-w-40 whitespace-normal text-xs text-muted-foreground">{extra.cell(i)}</TableCell>}
                  <TableCell className="text-right tabular-nums">{costLabel(r.usage)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

/** Variação contra o mês anterior, sempre com o valor de partida; sem base, diz que não há base. */
export function changeText(current: number, previous: number): string {
  if (previous === 0) return current === 0 ? "sem custo nos dois meses" : "sem custo no mês anterior para comparar";
  const pct = Math.round(((current - previous) / previous) * 1000) / 10;
  return `${pct > 0 ? "+" : ""}${pct.toLocaleString("pt-BR")}% sobre ${formatMicroUsd(previous)} no mês anterior`;
}
