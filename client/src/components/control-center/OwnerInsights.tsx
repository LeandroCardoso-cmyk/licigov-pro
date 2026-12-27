/**
 * ADMIN-4 — painéis do Owner na visão geral do Control Center. Somente dados REAIS do livro do fornecedor:
 *  - financeiro (finance.manage): a receber, aging das notas emitidas, últimos 12 meses (faturado por competência ×
 *    recebido por data de recebimento), empenhos e contratos vigentes;
 *  - custo de IA (finance.manage): medição própria por chamada, com metodologia e versão da tabela de preços visíveis.
 *    Custo "não estimado" é mostrado como tal — nunca convertido em zero;
 *  - alertas do back-office (por área): contratos a vencer, notas vencidas, empenhos com saldo baixo e licenças a vencer.
 */
import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { AlertTriangle, BellRing, Bot, Mail, Wallet } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ErrorBlock, LoadingBlock } from "./ControlCenterPage";
import { formatCents } from "./commercialUi";
import { useControlCenterAuthority } from "./useControlCenterAuthority";

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const INT = new Intl.NumberFormat("pt-BR");
const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** "2026-12" → "dez/2026". */
export function formatMonth(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  return m ? `${MONTHS[Number(m[2]) - 1]}/${m[1]}` : month;
}

/** Micro-dólares inteiros → "US$ 0,0123" (apresentação; o inteiro do servidor é a fonte). */
const USD_TINY = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6 });

/** Micro-USD → texto. Custos minúsculos (< US$ 0.0001) mantêm até 6 casas — nunca arredondados para "0.00". */
export function formatMicroUsd(micro: number): string {
  const fmt = micro > 0 && micro < 100 ? USD_TINY : USD;
  return fmt.format(micro / 1_000_000).replace("$", "US$ ");
}

/** Custo de um agregado: só "não estimado" quando NENHUMA chamada medida tem preço; parcial quando há mistura. */
export function costLabel(row: { calls: number; unmeteredCalls: number; unpricedCalls: number; costMicroUsd: number }): string {
  const measured = row.calls - row.unmeteredCalls;
  if (row.calls === 0) return "—";
  if (measured === 0 || row.unpricedCalls === measured) return "não estimado";
  const partial = row.unpricedCalls > 0 || row.unmeteredCalls > 0;
  return `${formatMicroUsd(row.costMicroUsd)}${partial ? " (parcial)" : ""}`;
}

/** µUSD por 1.000 tokens → "US$ 0,75" por 1M tokens (750 µUSD/kTok = US$ 0,75/MTok). */
export function formatUsdPerMTok(microPerKTok: number | null): string {
  if (microPerKTok === null) return "não verificado";
  return USD.format(microPerKTok / 1_000).replace("$", "US$ ");
}

/** Vigência ISO UTC → "01/01/2027 00:00 UTC"; null → texto explícito (nunca uma data inventada). */
export function formatEffective(iso: string | null, whenNull: string): string {
  if (!iso) return whenNull;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]} UTC` : iso;
}

type CoverageRow = {
  calls: number; unmeteredCalls: number; unpricedCalls: number; inputTokens: number; outputTokens: number;
  pricedTokens: number; retroTokens: number; retroCalls: number; unknownCostCalls: number;
};

/** ADMIN-UX-03 — cobertura do custo: quanto do consumo medido tem custo registrado, só retrospectivo ou nenhum. */
export function coverageLabel(row: CoverageRow): string {
  if (row.calls === 0) return "Sem chamadas no período.";
  const measuredTokens = row.inputTokens + row.outputTokens;
  const pct = (n: number) => (measuredTokens > 0 ? `${Math.floor((n / measuredTokens) * 1000) / 10}%`.replace(".", ",") : "—");
  const unknownTokens = Math.max(0, measuredTokens - row.pricedTokens - row.retroTokens);
  const parts = [`${pct(row.pricedTokens)} dos tokens medidos com custo registrado`];
  if (row.retroTokens > 0) parts.push(`${pct(row.retroTokens)} só com estimativa retrospectiva`);
  if (unknownTokens > 0) parts.push(`${pct(unknownTokens)} sem tarifa (custo desconhecido, ${INT.format(row.unknownCostCalls)} chamada(s))`);
  if (row.unmeteredCalls > 0) parts.push(`${INT.format(row.unmeteredCalls)} chamada(s) sem medição de tokens`);
  return `Cobertura: ${parts.join("; ")}.`;
}

/** Estimativa retrospectiva (separada do custo registrado; nunca somada a ele). */
export function retroLabel(row: { retroCalls: number; retroCostMicroUsd: number }): string | null {
  if (row.retroCalls === 0) return null;
  return `+ ${formatMicroUsd(row.retroCostMicroUsd)} estimativa retrospectiva (${INT.format(row.retroCalls)} chamada(s), não somada)`;
}

export function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "warning" }) {
  return (
    <div className={`rounded-lg border p-4 ${tone === "warning" ? "border-amber-500/40 bg-amber-500/5" : "border-border bg-card"}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold text-foreground">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function FinanceInsightsCard() {
  const finance = trpc.controlCenter.dashboard.finance.useQuery(undefined, { retry: false });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Wallet className="h-4 w-4" /> Financeiro do fornecedor</CardTitle>
        <CardDescription>
          Notas emitidas e recebimentos confirmados registrados no Control Center. Sem integração bancária: o recebimento é o lançamento manual.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {finance.isLoading && <LoadingBlock />}
        {finance.error && <ErrorBlock message={finance.error.message} />}
        {finance.data && (
          <>
            {/* ADMIN-UX-02 (UX-20): bruto, retenções e líquido explícitos; "a receber" e "vencido" sobre o líquido. */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="owner-finance-kpis">
              <Kpi label="Faturado bruto" value={formatCents(finance.data.receivables.billedGrossCents)} hint="Notas emitidas (ativas)" />
              <Kpi label="Retenções" value={formatCents(finance.data.receivables.billedWithheldCents)} hint="Informadas nas notas" />
              <Kpi label="Faturado líquido" value={formatCents(finance.data.receivables.billedNetCents)} hint="Bruto − retenções" />
              <Kpi label="Recebido" value={formatCents(finance.data.receivables.receivedCents)} />
              <Kpi label="A receber (líquido)" value={formatCents(finance.data.receivables.outstandingCents)} />
              <Kpi
                label="Vencido"
                value={formatCents(finance.data.receivables.overdueCents)}
                hint={`${finance.data.receivables.overdueCount} nota(s)`}
                tone={finance.data.receivables.overdueCents > 0 ? "warning" : undefined}
              />
              <Kpi
                label="Contratos vigentes"
                value={String(finance.data.contracts.active)}
                hint={`Mensal declarado: ${formatCents(finance.data.contracts.declaredMonthlyCents)}${finance.data.contracts.withoutMonthlyValue ? ` · ${finance.data.contracts.withoutMonthlyValue} sem valor mensal` : ""}`}
              />
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              <div className="min-w-0">
                <p className="mb-2 text-sm font-medium">Aging do saldo a receber</p>
                <Table>
                  <TableHeader>
                    <TableRow><TableHead>Faixa</TableHead><TableHead className="text-right">Notas</TableHead><TableHead className="text-right">Saldo</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {finance.data.aging.map((a) => (
                      <TableRow key={a.bucket}>
                        <TableCell>{a.label}</TableCell>
                        <TableCell className="text-right tabular-nums">{a.count}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatCents(a.cents)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <p className="mt-2 text-xs text-muted-foreground">
                  Empenhos ativos: {finance.data.commitments.count} · empenhado {formatCents(finance.data.commitments.committedCents)} · saldo {formatCents(finance.data.commitments.availableCents)}
                </p>
              </div>
              <div className="min-w-0">
                <p className="mb-2 text-sm font-medium">Últimos 12 meses</p>
                <div className="max-h-80 overflow-y-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Mês</TableHead>
                        <TableHead className="text-right">Bruto (competência)</TableHead>
                        <TableHead className="text-right">Líquido (competência)</TableHead>
                        <TableHead className="text-right">Recebido</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {[...finance.data.monthly].reverse().map((m) => (
                        <TableRow key={m.month}>
                          <TableCell>{formatMonth(m.month)}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatCents(m.billedGrossCents)}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatCents(m.billedNetCents)}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatCents(m.receivedCents)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

type PriceView = {
  tierLabel: string; effectiveFrom: string | null; inputMicroUsdPerKTok: number; outputMicroUsdPerKTok: number;
  cachedInputMicroUsdPerKTok: number | null; currency: string; source: string; sourceUrl: string | null; consultedOn: string | null;
};

function brDay(iso: string | null): string {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso) : null;
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "não informada";
}

/** ADMIN-UX-03 — tarifa vigente e a próxima anunciada do modelo configurado (dados do cronograma; nada editável aqui). */
function TariffPanel({ configured }: { configured: { provider: string; model: string; currentPrice: PriceView | null; nextPrice: PriceView | null } }) {
  const cur = configured.currentPrice;
  const next = configured.nextPrice;
  return (
    <div className="rounded-lg border border-border p-3 text-sm" data-testid="ai-tariff">
      <p className="font-medium">Modelo em uso: {configured.provider} · {configured.model}</p>
      {cur ? (
        <>
          <p className="mt-1 text-muted-foreground">{cur.tierLabel} · moeda {cur.currency}</p>
          <p className="mt-1">
            Tarifa vigente (por 1M tokens): entrada {formatUsdPerMTok(cur.inputMicroUsdPerKTok)} · saída, incluindo raciocínio, {formatUsdPerMTok(cur.outputMicroUsdPerKTok)} · cache {formatUsdPerMTok(cur.cachedInputMicroUsdPerKTok)}
            {" "}— desde {formatEffective(cur.effectiveFrom, "início não publicado pela fonte")}.
          </p>
        </>
      ) : (
        <p className="mt-1 text-muted-foreground">Sem tarifa vigente registrada para este modelo.</p>
      )}
      {next ? (
        <p className="mt-1" data-testid="ai-next-tariff">
          Próxima tarifa a partir de {formatEffective(next.effectiveFrom, "—")}: entrada {formatUsdPerMTok(next.inputMicroUsdPerKTok)} · saída {formatUsdPerMTok(next.outputMicroUsdPerKTok)} · cache {formatUsdPerMTok(next.cachedInputMicroUsdPerKTok)}. Consumo anterior a essa data segue com a tarifa vigente.
        </p>
      ) : (
        cur && <p className="mt-1 text-muted-foreground">Nenhuma mudança de tarifa anunciada no cronograma.</p>
      )}
      {cur && (
        <p className="mt-1 text-xs text-muted-foreground">
          Fonte: {cur.source} {cur.sourceUrl ? `(${cur.sourceUrl})` : ""} — consultada em {brDay(cur.consultedOn)}. O fuso da virada não é publicado pela fonte; adotado 00:00 UTC.
        </p>
      )}
    </div>
  );
}

export function AiCostCard() {
  const usage = trpc.controlCenter.dashboard.aiUsage.useQuery(undefined, { retry: false });
  const data = usage.data;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Bot className="h-4 w-4" /> Uso e custo de IA</CardTitle>
        <CardDescription>
          Medição própria de cada chamada ao provedor de IA (tokens informados pelo provedor). Estimativa em dólar (moeda do provedor, sem conversão) pela tarifa vigente no instante de cada chamada — não é a fatura do provedor.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {usage.isLoading && <LoadingBlock />}
        {usage.error && <ErrorBlock message={usage.error.message} />}
        {data && (
          <>
            {!data.configured.priced && (
              <p className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                O modelo configurado ({data.configured.provider} · {data.configured.model}) não tem tarifa vigente no cronograma {data.priceTableVersion}: o custo das chamadas dele aparece como "não estimado" até a tarifa oficial ser registrada.
              </p>
            )}
            <TariffPanel configured={data.configured} />
            <div className="grid gap-5 lg:grid-cols-2">
              <div className="min-w-0">
                <p className="mb-2 text-sm font-medium">Por mês</p>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Mês</TableHead>
                      <TableHead className="text-right">Chamadas</TableHead>
                      <TableHead className="text-right">Tokens (entrada/saída)</TableHead>
                      <TableHead className="text-right">Custo estimado</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...data.months].reverse().map((m) => (
                      <TableRow key={m.month}>
                        <TableCell>{formatMonth(m.month)}</TableCell>
                        <TableCell className="text-right tabular-nums">{INT.format(m.calls)}</TableCell>
                        <TableCell className="text-right tabular-nums">{INT.format(m.inputTokens)} / {INT.format(m.outputTokens)}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {costLabel(m)}
                          {retroLabel(m) && <span className="block min-w-[10rem] whitespace-normal text-xs text-muted-foreground" data-testid="ai-retro">{retroLabel(m)}</span>}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="min-w-0">
                <p className="mb-2 text-sm font-medium">Por organização (desde {formatMonth(data.recentWindowStart)})</p>
                {data.byOrganization.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Nenhuma chamada registrada no período.</p>
                ) : (
                  <div className="max-h-80 overflow-y-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Organização</TableHead>
                          <TableHead className="text-right">Chamadas</TableHead>
                          <TableHead className="text-right">Custo estimado</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.byOrganization.map((o) => (
                          <TableRow key={o.organizationId ?? "system"}>
                            <TableCell>{o.organizationName}</TableCell>
                            <TableCell className="text-right tabular-nums">{INT.format(o.calls)}</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {costLabel(o)}
                              {retroLabel(o) && <span className="block min-w-[10rem] whitespace-normal text-xs text-muted-foreground">{retroLabel(o)}</span>}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            </div>
            {(() => {
              const current = data.months[data.months.length - 1];
              return current ? (
                <p className="text-xs text-muted-foreground" data-testid="ai-coverage">
                  {formatMonth(current.month)} — {coverageLabel(current)}
                </p>
              ) : null;
            })()}
            {data.byModel.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Modelos medidos: {data.byModel.map((m) => `${m.provider} · ${m.model} (${INT.format(m.calls)} chamadas, ${costLabel(m)})`).join("; ")}.
              </p>
            )}
            <details className="rounded-lg border border-border p-3 text-sm">
              <summary className="cursor-pointer font-medium">Metodologia (tabela {data.priceTableVersion})</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                {data.methodology.map((line) => <li key={line}>{line}</li>)}
                <li>Modelos com preço registrado: {data.pricedModels.length ? data.pricedModels.join(", ") : "nenhum"}.</li>
                {data.byPriceVersion.length > 0 && (
                  <li>Custo registrado por versão do cronograma: {data.byPriceVersion.map((v) => `${v.priceVersion} — ${INT.format(v.calls)} chamada(s), ${formatMicroUsd(v.costMicroUsd)}`).join("; ")}.</li>
                )}
              </ul>
              <div className="mt-3 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Modelo</TableHead>
                      <TableHead>Vigência</TableHead>
                      <TableHead className="text-right">Entrada</TableHead>
                      <TableHead className="text-right">Saída</TableHead>
                      <TableHead className="text-right">Cache</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.priceSchedule.map((e) => (
                      <TableRow key={`${e.model}-${e.effectiveFrom ?? "inicio"}`}>
                        <TableCell>{e.provider} · {e.model}</TableCell>
                        <TableCell>
                          {formatEffective(e.effectiveFrom, "início não publicado")} → {formatEffective(e.effectiveUntil, "sem fim anunciado")}
                          {e.invalid && <span className="block text-xs text-amber-700 dark:text-amber-400">Desativada: {e.invalid.join("; ")}</span>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{formatUsdPerMTok(e.inputMicroUsdPerKTok)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatUsdPerMTok(e.outputMicroUsdPerKTok)}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatUsdPerMTok(e.cachedInputMicroUsdPerKTok)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <p className="mt-2 text-xs text-muted-foreground">Valores em USD por 1 milhão de tokens. Versões do cronograma: {data.priceTableHistory.map((h) => `${h.version} (${h.note})`).join(" ")}</p>
              </div>
            </details>
          </>
        )}
      </CardContent>
    </Card>
  );
}

const SEVERITY: Record<string, { label: string; tone: "danger" | "warning" | "info" }> = {
  critical: { label: "Crítico", tone: "danger" },
  warning: { label: "Atenção", tone: "warning" },
  info: { label: "Informativo", tone: "info" },
};

export function AlertsCard() {
  const { governed, isOwner, authority } = useControlCenterAuthority();
  const alerts = trpc.controlCenter.alerts.list.useQuery(undefined, { retry: false });
  const [lastResult, setLastResult] = useState<string | null>(null);
  const enqueue = trpc.controlCenter.alerts.enqueue.useMutation({
    onSuccess: (r) => {
      const msg = `${r.enqueued} e-mail(s) novo(s) na fila; ${r.alreadyEnqueued} já estavam na fila (${r.recipients} destinatário(s)).`;
      setLastResult(msg);
      toast.success(msg);
    },
    onError: (e) => toast.error(e.message),
  });
  const canEnqueue = Boolean(authority?.isPlatformAdmin && (!governed || isOwner));
  const list = alerts.data?.alerts ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><BellRing className="h-4 w-4" /> Alertas do back-office</CardTitle>
        <CardDescription>
          Calculados a partir do livro atual (contratos, notas, empenhos e licenças) e filtrados pelas áreas da sua conta. Os alertas de coerência comercial (licença × cliente × contrato) são apenas informativos, só aparecem aqui e nunca alteram licença nem cliente.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {alerts.isLoading && <LoadingBlock />}
        {alerts.error && <ErrorBlock message={alerts.error.message} />}
        {alerts.data && (
          <>
            {list.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhum alerta ativo.</p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border" data-testid="control-center-alerts">
                {list.map((a) => {
                  const sev = SEVERITY[a.severity] ?? SEVERITY.info;
                  return (
                    <li key={a.key} className="flex flex-wrap items-start justify-between gap-2 p-3 text-sm">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 font-medium">
                          <StatusBadge label={sev.label} tone={sev.tone} /> {a.title}
                        </p>
                        <p className="text-muted-foreground">{a.detail}</p>
                        <p className="text-xs text-muted-foreground">{alerts.data.labels[a.type]}</p>
                      </div>
                      <Link href={a.href} className="shrink-0 text-sm text-emerald-700 hover:underline dark:text-emerald-300">Abrir</Link>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3 text-xs text-muted-foreground">
              <Mail className="h-4 w-4" />
              {alerts.data.emailsEnabled ? (
                canEnqueue ? (
                  <>
                    <Button size="sm" variant="outline" disabled={enqueue.isPending || list.length === 0} onClick={() => enqueue.mutate()}>
                      Enviar alertas por e-mail à equipe
                    </Button>
                    <span>Cada alerta é enviado uma única vez por destinatário (reexecutar não duplica).</span>
                  </>
                ) : (
                  <span>O envio por e-mail é acionado pelo Owner.</span>
                )
              ) : (
                <span>Envio por e-mail desligado neste ambiente (CONTROL_CENTER_ALERT_EMAILS_ENABLED). Os alertas seguem visíveis aqui.</span>
              )}
              {lastResult && <span className="w-full">{lastResult}</span>}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
