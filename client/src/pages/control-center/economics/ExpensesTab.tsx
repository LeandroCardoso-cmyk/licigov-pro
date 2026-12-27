/** EXP-V21 D4/D6 — despesas do fornecedor e câmbio declarado. Corrigir ou cancelar deixa rastro; nada é apagado. */
import { useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../../server/routers";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorBlock, LoadingBlock, newIdempotencyKey } from "@/components/control-center/ControlCenterPage";
import { centsToReaisInput, formatCents } from "@/components/control-center/commercialUi";
import { formatMonth } from "@/components/control-center/OwnerInsights";
import { brDay, currentMonth, isMonth, known, MonthField, Notice, rateText, Unavailable } from "./parts";

type Expense = inferRouterOutputs<AppRouter>["controlCenter"]["economics"]["expenses"]["list"]["expenses"][number];
type ExpenseInput = inferRouterInputs<AppRouter>["controlCenter"]["economics"]["expenses"]["create"]["expense"];
type Form = Record<keyof ExpenseInput, string>;
const SHARED = "shared";
const PROVIDERS = { gemini: "Gemini", claude: "Claude", openai: "OpenAI" } as const;
const MONEY = { BRL: "R$", USD: "US$" } as const;

const blank = (): Form => ({
  vendor: "", description: "", category: "infraestrutura", behavior: "fixed", recurrence: "recurring", clientId: SHARED, aiProvider: "", currency: "BRL", amount: "",
  fxRate: "", fxSource: "", fxReferenceOn: "", competence: currentMonth(), competenceEnd: "", documentRef: "",
});
const fromExpense = (e: Expense): Form => ({
  vendor: e.vendor, description: e.description, category: e.category, behavior: e.behavior, recurrence: e.recurrence, clientId: e.clientId === null ? SHARED : String(e.clientId), aiProvider: e.aiProvider ?? "",
  currency: e.currency, amount: centsToReaisInput(e.amountCents), fxRate: e.fxBrlPerUsdMicro === null ? "" : rateText(e.fxBrlPerUsdMicro), fxSource: e.fxSource ?? "", fxReferenceOn: e.fxReferenceOn ?? "",
  competence: e.competence, competenceEnd: e.competenceEnd ?? "", documentRef: e.documentRef ?? "",
});
/** Fatura de provedor de IA é sempre eventual, compartilhada e variável: a tela preenche sozinha. */
export function toExpenseInput(f: Form): ExpenseInput {
  const invoice = f.aiProvider !== "";
  return {
    vendor: f.vendor, description: f.description, category: (invoice ? "ia" : f.category) as ExpenseInput["category"], behavior: invoice ? "variable" : (f.behavior as ExpenseInput["behavior"]),
    recurrence: invoice ? "one_off" : (f.recurrence as ExpenseInput["recurrence"]), clientId: invoice || f.clientId === SHARED ? null : Number(f.clientId),
    aiProvider: (f.aiProvider || null) as ExpenseInput["aiProvider"], currency: f.currency as ExpenseInput["currency"], amount: f.amount,
    fxRate: f.fxRate.trim() || null, fxSource: f.fxSource.trim() || null, fxReferenceOn: f.fxReferenceOn || null, competence: f.competence,
    competenceEnd: !invoice && f.recurrence === "recurring" && f.competenceEnd ? f.competenceEnd : null, documentRef: f.documentRef.trim() || null,
  };
}

function Choice({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: ReadonlyArray<readonly [string, string]>; onChange: (v: string) => void }) {
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>{options.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

function ExpenseDialog({ initial, target, expenses, clients, categories, onClose, onSaved }: {
  initial: Form; target: Expense | null; expenses: readonly Expense[]; clients: ReadonlyArray<{ id: number; name: string }>; categories: Record<string, string>; onClose: () => void; onSaved: () => void;
}) {
  const [f, setF] = useState(initial);
  const [key] = useState(() => newIdempotencyKey("exp"));
  const set = (k: keyof Form) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const done = { onSuccess: () => { toast.success("Despesa registrada."); onSaved(); }, onError: (e: { message: string }) => toast.error(e.message) };
  const create = trpc.controlCenter.economics.expenses.create.useMutation(done);
  const update = trpc.controlCenter.economics.expenses.update.useMutation(done);
  const text = (k: keyof Form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="grid content-start gap-1.5"><Label htmlFor={`ex-${k}`}>{label}</Label><Input id={`ex-${k}`} value={f[k]} onChange={(e) => set(k)(e.target.value)} {...props} /></div>
  );
  const invoice = f.aiProvider !== "";
  const sameInvoice = invoice && expenses.some((e) => e.id !== target?.id && e.status === "active" && e.aiProvider === f.aiProvider && e.competence === f.competence);
  const needsFx = f.currency === "USD" || invoice;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{target ? "Corrigir despesa" : "Nova despesa"}</DialogTitle>
          <DialogDescription>Registro gerencial do que já foi contratado ou cobrado. Não gera pagamento.{target?.recurrence === "recurring" ? " A correção vale para todos os meses do período. Para um reajuste, informe o mês final aqui e registre outra despesa com o novo valor." : ""}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(e) => {
          e.preventDefault();
          const expense = toExpenseInput(f);
          if (target) update.mutate({ id: target.id, expense, expectedRowVersion: target.rowVersion }); else create.mutate({ expense, idempotencyKey: key });
        }}>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={invoice} onCheckedChange={(c) => setF((s) => ({ ...s, aiProvider: c ? "gemini" : "", currency: c ? "USD" : s.currency }))} />
            É a fatura mensal de um provedor de IA
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            {invoice && <Choice id="ex-provider" label="Provedor" value={f.aiProvider} options={Object.entries(PROVIDERS)} onChange={set("aiProvider")} />}
            {text("vendor", "Fornecedor", { required: true, maxLength: 160 })}
            {text("description", "Descrição", { required: true, maxLength: 255 })}
            {!invoice && <Choice id="ex-category" label="Categoria" value={f.category} options={Object.entries(categories)} onChange={set("category")} />}
            {!invoice && <Choice id="ex-behavior" label="Comportamento" value={f.behavior} options={[["fixed", "Fixo"], ["variable", "Variável, cresce com o uso"]]} onChange={set("behavior")} />}
            {!invoice && <Choice id="ex-recurrence" label="Repetição" value={f.recurrence} options={[["recurring", "Todo mês"], ["one_off", "Só neste mês"]]} onChange={set("recurrence")} />}
            {!invoice && <Choice id="ex-client" label="De quem é o custo" value={f.clientId} options={[[SHARED, "Compartilhado, sem rateio"], ...clients.map((c) => [String(c.id), c.name] as const)]} onChange={set("clientId")} />}
            <Choice id="ex-currency" label="Moeda" value={f.currency} options={[["BRL", "Real"], ["USD", "Dólar"]]} onChange={set("currency")} />
            {text("amount", `${!invoice && f.recurrence === "recurring" ? "Valor mensal" : "Valor"} (${MONEY[f.currency as "BRL" | "USD"]})`, { required: true, inputMode: "decimal", placeholder: "0,00" })}
            <MonthField id="ex-competence" label={!invoice && f.recurrence === "recurring" ? "Desde" : "Mês"} value={f.competence} onChange={set("competence")} />
            {!invoice && f.recurrence === "recurring" && <MonthField id="ex-end" label="Até (vazio se continua)" value={f.competenceEnd} onChange={set("competenceEnd")} />}
            {text("documentRef", "Documento de referência (opcional)", { maxLength: 100 })}
          </div>
          {needsFx && (
            <fieldset className="grid gap-4 rounded-md border border-border p-3 sm:grid-cols-3">
              <legend className="px-1 text-sm">Câmbio próprio deste lançamento (opcional: sem ele, vale o câmbio do mês)</legend>
              {text("fxRate", "R$ por dólar", { inputMode: "decimal", placeholder: "5,4321" })}{text("fxSource", "Fonte", { maxLength: 120 })}{text("fxReferenceOn", "Data", { type: "date" })}
            </fieldset>
          )}
          {sameInvoice && <Notice>Já há fatura deste provedor em {formatMonth(f.competence)}. As duas serão somadas: siga só se forem cobranças diferentes.</Notice>}
          {!invoice && f.category === "ia" && <Notice>Se for a cobrança do provedor de IA, marque a opção no topo. Sem isso o valor é somado à estimativa medida e o custo conta duas vezes.</Notice>}
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Voltar</Button><Button type="submit" disabled={create.isPending || update.isPending || !isMonth(f.competence)}>{target ? "Salvar correção" : "Registrar despesa"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ expense, onClose, onSaved }: { expense: Expense; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState("");
  const cancel = trpc.controlCenter.economics.expenses.cancel.useMutation({ onSuccess: () => { toast.success("Lançamento cancelado."); onSaved(); }, onError: (e) => toast.error(e.message) });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Cancelar lançamento</DialogTitle><DialogDescription>{expense.vendor}: {expense.description}. O registro continua visível como cancelado e sai das contas de todos os meses. Para encerrar uma despesa que terminou, corrija o mês final.</DialogDescription></DialogHeader>
        <div className="grid gap-1.5"><Label htmlFor="ex-reason">Motivo</Label><Input id="ex-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Voltar</Button><Button variant="destructive" disabled={reason.trim().length < 5 || cancel.isPending} onClick={() => cancel.mutate({ id: expense.id, reason, expectedRowVersion: expense.rowVersion })}>Cancelar lançamento</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FxForm({ premises, onSaved }: { premises: ReadonlyArray<{ competence: string; brlPerUsdMicro: number; source: string; referenceOn: string; rowVersion: number }>; onSaved: () => void }) {
  const [f, setF] = useState({ competence: currentMonth(), rate: "", source: "", referenceOn: "" });
  const current = premises.find((p) => p.competence === f.competence);
  const save = trpc.controlCenter.economics.setFx.useMutation({ onSuccess: () => { toast.success("Câmbio registrado."); setF((s) => ({ ...s, rate: "" })); onSaved(); }, onError: (e) => { toast.error(e.message); onSaved(); } });
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">Câmbio do mês</h3>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate({ ...f, expectedRowVersion: current?.rowVersion ?? 0 }); }}>
        <MonthField id="fx-month" value={f.competence} onChange={(v) => setF({ ...f, competence: v })} />
        <div className="grid gap-1.5"><Label htmlFor="fx-rate">R$ por dólar</Label><Input id="fx-rate" className="w-32" required inputMode="decimal" placeholder="5,4321" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></div>
        <div className="grid gap-1.5"><Label htmlFor="fx-source">Fonte</Label><Input id="fx-source" className="w-56" required minLength={3} maxLength={120} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></div>
        <div className="grid gap-1.5"><Label htmlFor="fx-date">Data da cotação</Label><Input id="fx-date" type="date" required value={f.referenceOn} onChange={(e) => setF({ ...f, referenceOn: e.target.value })} /></div>
        <Button type="submit" variant="outline" disabled={save.isPending || !isMonth(f.competence)}>{current ? "Atualizar câmbio" : "Registrar câmbio"}</Button>
      </form>
      {premises.length > 0 && (
        <ul className="text-sm text-muted-foreground">
          {premises.slice(0, 6).map((p) => <li key={p.competence}>{formatMonth(p.competence)}: R$ {rateText(p.brlPerUsdMicro)}, {p.source}, em {brDay(p.referenceOn)}</li>)}
        </ul>
      )}
    </section>
  );
}

export function ExpensesTab() {
  const utils = trpc.useUtils();
  const q = trpc.controlCenter.economics.expenses.list.useQuery(undefined, { retry: false });
  const [editing, setEditing] = useState<{ form: Form; target: Expense | null } | null>(null);
  const [cancelling, setCancelling] = useState<Expense | null>(null);
  const saved = () => { setEditing(null); setCancelling(null); void utils.controlCenter.economics.invalidate(); void utils.controlCenter.alerts.list.invalidate(); };
  const d = q.data;
  if (q.isLoading) return <LoadingBlock />;
  if (q.error) return <ErrorBlock message={q.error.message} />;
  if (!d) return null;
  if (!d.available) return <Unavailable available={false} />;
  return (
    <div className="space-y-6">
      <FxForm premises={d.fx} onSaved={saved} />
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-medium">Lançamentos</h3>
          <Button onClick={() => setEditing({ form: blank(), target: null })}><Plus className="mr-2 h-4 w-4" /> Nova despesa</Button>
        </div>
        {d.expenses.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma despesa registrada. Enquanto isso, os custos fixos e diretos não entram no saldo.</p> : (
          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader><TableRow><TableHead>Despesa</TableHead><TableHead>Categoria</TableHead><TableHead>Período</TableHead><TableHead>Custo de</TableHead><TableHead className="text-right">Valor</TableHead><TableHead className="text-right">Em reais</TableHead><TableHead className="text-right">Ações</TableHead></TableRow></TableHeader>
              <TableBody>
                {d.expenses.map((e) => (
                  <TableRow key={e.id} className={e.status === "cancelled" ? "text-muted-foreground" : ""}>
                    <TableCell className="min-w-48 whitespace-normal"><span className="font-medium">{e.vendor}</span><span className="block text-xs text-muted-foreground">{e.description}</span>
                      {e.status === "cancelled" && <><StatusBadge label="Cancelada" tone="neutral" /> <span className="text-xs">{e.statusReason}</span></>}</TableCell>
                    <TableCell className="whitespace-normal">{e.aiProvider ? "Fatura de provedor de IA" : d.categoryLabels[e.category]}<span className="block text-xs text-muted-foreground">{e.behavior === "fixed" ? "Fixo" : "Variável"}</span></TableCell>
                    <TableCell className="whitespace-nowrap">{e.recurrence === "one_off" ? formatMonth(e.competence) : `${formatMonth(e.competence)} ${e.competenceEnd ? `a ${formatMonth(e.competenceEnd)}` : "em diante"}`}</TableCell>
                    <TableCell className="whitespace-normal">{e.clientName ?? "Compartilhado"}</TableCell>
                    <TableCell className="text-right tabular-nums">{e.currency === "USD" ? `US$ ${centsToReaisInput(e.amountCents)}` : formatCents(e.amountCents)}</TableCell>
                    <TableCell className="text-right tabular-nums">{e.brlCents === null ? "Falta câmbio" : known(e.brlCents)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {e.status === "active" && <><Button size="sm" variant="ghost" aria-label={`Corrigir ${e.vendor}, ${e.description}`} onClick={() => setEditing({ form: fromExpense(e), target: e })}>Corrigir</Button><Button size="sm" variant="ghost" aria-label={`Cancelar ${e.vendor}, ${e.description}`} onClick={() => setCancelling(e)}>Cancelar</Button></>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
      {editing && <ExpenseDialog key={editing.target?.id ?? "new"} initial={editing.form} target={editing.target} expenses={d.expenses} clients={d.clients} categories={d.categoryLabels} onClose={() => setEditing(null)} onSaved={saved} />}
      {cancelling && <CancelDialog expense={cancelling} onClose={() => setCancelling(null)} onSaved={saved} />}
    </div>
  );
}
