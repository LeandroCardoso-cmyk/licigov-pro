/** EXP-V21 D5 — simulação com premissas à vista. Nada é gravado; premissa vazia deixa o resultado em aberto. */
import { useEffect, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorBlock, LoadingBlock } from "@/components/control-center/ControlCenterPage";
import { centsToReaisInput, formatCents } from "@/components/control-center/commercialUi";
import { formatMonth, Kpi } from "@/components/control-center/OwnerInsights";
import { known, Notice, perMillion, rateText, utcDay } from "./parts";

interface Form { clients: string; ticket: string; aiUsd: string; fx: string; usage: string; tariff: string; support: string; other: string; fixed: string }

/** "12,34" dólares → micro-dólares, por texto (sem ponto flutuante). `null` = vazio; `undefined` = inválido. */
export function usdTextToMicro(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  const m = /^(\d{1,5})(?:[.,](\d{1,6}))?$/.exec(t);
  return m ? Number(m[1]) * 1_000_000 + Number((m[2] ?? "").padEnd(6, "0")) : undefined;
}
/** Lista "5, 10, 25" → números válidos; `undefined` se algo não for inteiro positivo. */
export function parseClientCounts(text: string): number[] | undefined {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  if (parts.length === 0 || parts.length > 10 || parts.some((p) => !/^\d{1,5}$/.test(p) || Number(p) < 1 || Number(p) > 10_000)) return undefined;
  return parts.map(Number);
}
const parsePercent = (t: string): number | undefined => (/^-?\d{1,3}$/.test(t.trim()) && Number(t) >= -90 && Number(t) <= 500 ? Number(t) : undefined);

export function ScenariosTab() {
  const defaults = trpc.controlCenter.economics.scenarioDefaults.useQuery(undefined, { retry: false, staleTime: Infinity });
  const [form, setForm] = useState<Form | null>(null);
  const [submitted, setSubmitted] = useState<Form | null>(null);
  useEffect(() => {
    if (!defaults.data || form) return;
    const d = defaults.data;
    setForm({
      clients: d.clients.join(", "), ticket: centsToReaisInput(d.averageTicketCents), aiUsd: d.averageAiMicroUsd === null ? "" : rateText(d.averageAiMicroUsd).replace(/\./g, ""),
      fx: d.fx ? rateText(d.fx.brlPerUsdMicro) : "", usage: "0", tariff: "0", support: "", other: "", fixed: centsToReaisInput(d.fixedCents),
    });
  }, [defaults.data, form]);

  const parsed = submitted && { clients: parseClientCounts(submitted.clients), ai: usdTextToMicro(submitted.aiUsd), usage: parsePercent(submitted.usage), tariff: parsePercent(submitted.tariff) };
  const valid = parsed && parsed.clients && parsed.ai !== undefined && parsed.usage !== undefined && parsed.tariff !== undefined;
  const result = trpc.controlCenter.economics.simulate.useQuery({
    clients: parsed?.clients ?? [1], ticket: submitted?.ticket ?? "", aiMicroUsdPerClient: parsed?.ai ?? null, fxRate: submitted?.fx.trim() || null,
    usageChangePercent: parsed?.usage ?? 0, tariffChangePercent: parsed?.tariff ?? 0,
    supportPerClient: submitted?.support.trim() || null, otherVariablePerClient: submitted?.other.trim() || null, fixed: submitted?.fixed.trim() || null,
  }, { enabled: Boolean(valid), retry: false, placeholderData: keepPreviousData });

  if (defaults.isLoading) return <LoadingBlock />;
  if (defaults.error) return <ErrorBlock message={defaults.error.message} />;
  if (!form || !defaults.data) return null;
  const field = (k: keyof Form, label: string, hint: string) => (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={`sc-${k}`}>{label}</Label>
      <Input id={`sc-${k}`} value={form[k]} aria-describedby={`sc-${k}-h`} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
      <p id={`sc-${k}-h`} className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
  const month = formatMonth(defaults.data.month);
  const r = result.data;
  const outdated = submitted !== null && JSON.stringify(form) !== JSON.stringify(submitted);
  return (
    <div className="space-y-5">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); setSubmitted(form); }}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {field("clients", "Quantidades de clientes", "Separe por vírgula, até 10 valores")}
          {field("ticket", "Valor mensal por cliente (R$)", defaults.data.averageTicketCents === null ? "Nenhum contrato informa valor mensal" : `Média de ${defaults.data.payingClients} cliente(s) em ${month}${defaults.data.ticketPartial ? "; valor mínimo, há contrato sem valor mensal" : ""}`)}
          {field("aiUsd", "IA por cliente ao mês (US$)", defaults.data.averageAiMicroUsd === null ? `Sem consumo medido em ${month}` : `Média de ${defaults.data.measuredClients} cliente(s) com consumo em ${month}${defaults.data.aiPartial ? "; valor mínimo, há chamadas sem custo conhecido" : ""}`)}
          {field("fx", "Câmbio (R$ por dólar)", defaults.data.fx ? `${defaults.data.fx.source}` : "Nenhum câmbio registrado")}
          {field("usage", "Variação do uso de IA (%)", "20 para mais 20%, -10 para menos 10%")}
          {field("tariff", "Variação da tarifa de IA (%)", defaults.data.tariffChange ? `A tarifa de ${defaults.data.tariffChange.model} mudou em ${utcDay(defaults.data.tariffChange.effectiveFrom)}, depois do mês da média: entrada de ${perMillion(defaults.data.tariffChange.input.before)} para ${perMillion(defaults.data.tariffChange.input.after)}, saída de ${perMillion(defaults.data.tariffChange.output.before)} para ${perMillion(defaults.data.tariffChange.output.after)} por milhão de tokens. Informe a variação` : "Efeito de mudança de preço do provedor")}
          {field("support", "Suporte por cliente ao mês (R$)", "Não é medido: informe ou digite 0")}
          {field("other", "Outros custos por cliente ao mês (R$)", "E-mail, armazenamento e afins")}
          {field("fixed", "Custos fixos ao mês (R$)", defaults.data.fixedCents === null ? "Sem custos fixos completos registrados" : `Lançamentos mensais de ${month}, sem gastos eventuais`)}
        </div>
        <Button type="submit">Simular</Button>
      </form>
      {submitted && !valid && <Notice>Verifique as quantidades de clientes, o custo de IA e as variações: há valor fora do formato.</Notice>}
      {result.error && <ErrorBlock title="Não foi possível simular" message={result.error.message} />}
      {valid && r && (
        <div className="space-y-4" data-testid="scenario-result">
          {outdated && <Notice>As premissas mudaram depois da última simulação. Os números abaixo são os da anterior: simule de novo.</Notice>}
          <div className="grid gap-3 sm:grid-cols-3">
            <Kpi label="Custo variável por cliente" value={known(r.variablePerClientCents)} />
            <Kpi label="Saldo por cliente" value={known(r.unitBalanceCents)} hint="Antes dos custos fixos" />
            <Kpi label="Ponto de equilíbrio" value={r.breakEvenClients === null ? "Não calculado" : `${r.breakEvenClients} cliente(s)`} hint={r.breakEvenReason ?? "Quantidade em que o saldo cobre os custos fixos"} />
          </div>
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader><TableRow><TableHead className="text-right">Clientes</TableHead><TableHead className="text-right">Receita mensal</TableHead><TableHead className="text-right">IA</TableHead><TableHead className="text-right">Variáveis, com IA</TableHead><TableHead className="text-right">Fixos</TableHead><TableHead className="text-right">Saldo gerencial</TableHead></TableRow></TableHeader>
              <TableBody>
                {r.rows.map((x) => (
                  <TableRow key={x.clients}>
                    <TableCell className="text-right tabular-nums">{x.clients}</TableCell><TableCell className="text-right tabular-nums">{formatCents(x.revenueCents)}</TableCell>
                    <TableCell className="text-right tabular-nums">{known(x.aiCents)}</TableCell><TableCell className="text-right tabular-nums">{known(x.variableCents)}</TableCell>
                    <TableCell className="text-right tabular-nums">{known(x.fixedCents)}</TableCell><TableCell className="text-right font-medium tabular-nums">{known(x.balanceCents)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">Simulação com as premissas acima, sem impostos. Custos fixos iguais em todas as quantidades. Não é previsão nem é gravada.</p>
        </div>
      )}
    </div>
  );
}
