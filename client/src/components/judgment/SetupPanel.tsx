import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Section } from "@/components/ui/Section";
import { judgmentApi, type CentralState, type SettingsSuggestion } from "@/components/judgment/api";
import { BIDDER_ROLES, centsOf, formatCnpj, formatDate, NOTICE_ROLES, sureValue } from "@/components/judgment/view";
import { formatCentsBRL } from "@shared/money";
import { formatCentsAsReaisInput } from "@shared/moneyInput";
import { DocumentsPanel } from "./DocumentsPanel";
import { Choice, FactHint, TextField, useAct, type Target } from "./shared";

type Of<F extends SettingsSuggestion["field"]> = Extract<SettingsSuggestion, { field: F }>;
const pick = <F extends SettingsSuggestion["field"]>(all: readonly SettingsSuggestion[], field: F): Of<F> | undefined => all.find((s): s is Of<F> => s.field === field);

function SettingsForm({ state, canWrite, onOpen }: { state: CentralState; canWrite: boolean; onOpen: (t: Target) => void }) {
  const saved = state.settings.value, readNotice = state.documents.some((d) => (d.role === "instrumento" || d.role === "retificacao") && !d.superseded && d.status === "lido");
  const found = judgmentApi.settingsSuggestions.useQuery({ workspaceId: state.workspaceId }, { enabled: readNotice }).data ?? [], number = pick(found, "noticeNumber"), date = pick(found, "referenceDate"), value = pick(found, "estimatedValueCents"), works = pick(found, "engineeringWork");
  // Ordem de cada campo: o que a pessoa mexeu agora, o que já está gravado e, só na primeira vez, o que o edital diz sem dúvida.
  const [typed, setTyped] = useState<Partial<typeof saved>>({}), first = state.settings.revision === 0, [typedEstimate, setEstimate] = useState<string | null>(null);
  const v = { ...saved, noticeNumber: saved.noticeNumber || (first ? sureValue(number) ?? "" : ""), referenceDate: saved.referenceDate ?? (first ? sureValue(date) ?? null : null), engineeringWork: first ? sureValue(works) ?? saved.engineeringWork : saved.engineeringWork, ...typed };
  const setV = (x: Partial<typeof saved>) => setTyped((t) => ({ ...t, ...x })), estimate = typedEstimate ?? formatCentsAsReaisInput(saved.estimatedValueCents ?? (first ? sureValue(value) ?? null : null)), filled = canWrite && first && [number, date, value].some((s) => s?.sure);
  const [limit, setLimit] = useState(saved.messageLimit?.toString() ?? ""), [tolerance, setTolerance] = useState(String(saved.toleranceCents));
  const save = judgmentApi.saveSettings.useMutation(), { act, busy } = useAct();
  const estimateCents = estimate.trim() ? centsOf(estimate) : null, limitNumber = limit.trim() ? Number(limit) : null;
  const problem = estimate.trim() && estimateCents === null ? "Confira o valor estimado." : limitNumber !== null && (!Number.isInteger(limitNumber) || limitNumber < 100 || limitNumber > 20000) ? "O limite da mensagem vai de 100 a 20.000 caracteres." : !/^\d{1,6}$/.test(tolerance) || Number(tolerance) > 100000 ? "Confira a tolerância em centavos." : "";
  return (
    <fieldset disabled={!canWrite} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1"><TextField id="notice" label="Número do certame" placeholder="Pregão 90/2027" value={v.noticeNumber} onChange={(x) => setV({ noticeNumber: x })} /><FactHint fact={number} current={v.noticeNumber || null} show={(x) => x} disabled={!canWrite} onUse={(x) => setV({ noticeNumber: x })} onOpen={onOpen} />
          {canWrite && !number && !v.noticeNumber && state.origin === "nativo" && <p className="text-xs text-muted-foreground">O processo tem o número {state.process.number}. <button type="button" className="font-medium text-primary underline underline-offset-4" onClick={() => setV({ noticeNumber: state.process.number })}>Usar {state.process.number}</button></p>}</div>
        <div className="space-y-1"><TextField id="reference" label="Data de referência da habilitação" type="date" value={v.referenceDate ?? ""} onChange={(x) => setV({ referenceDate: x || null })} hint="Abertura da sessão ou entrega dos documentos, conforme o edital." /><FactHint fact={date} current={v.referenceDate} show={(x) => formatDate(x)} disabled={!canWrite} onUse={(x) => setV({ referenceDate: x })} onOpen={onOpen} /></div>
        <div className="space-y-1"><TextField id="estimate" label="Valor estimado (R$)" inputMode="decimal" value={estimate} onChange={setEstimate} /><FactHint fact={value} current={estimateCents} show={formatCentsBRL} disabled={!canWrite} onUse={(x) => setEstimate(formatCentsAsReaisInput(x))} onOpen={onOpen} /></div>
        <TextField id="limit" label="Limite de caracteres da mensagem" inputMode="numeric" value={limit} onChange={setLimit} hint="O limite do campo da plataforma. Vazio: sem contagem máxima." />
        <TextField id="limit-source" label="De onde veio o limite" value={v.messageLimitSource} onChange={(x) => setV({ messageLimitSource: x })} />
        <TextField id="tolerance" label="Tolerância nas contas (centavos)" inputMode="numeric" value={tolerance} onChange={setTolerance} />
      </div>
      <div className="space-y-1"><label className="flex items-center gap-2 text-sm"><Checkbox checked={v.engineeringWork} onCheckedChange={(x) => setV({ engineeringWork: x === true })} />É obra ou serviço de engenharia</label>
        {v.engineeringWork && works && <p className="text-xs text-muted-foreground">Pelo objeto descrito na página {works.options[0].source.page} do edital. {works.options[0].doubt}</p>}</div>
      {canWrite && <div className="flex items-center gap-3"><Button disabled={!!busy || !!problem} onClick={() => void act("dados", () => save.mutateAsync({ workspaceId: state.workspaceId, expectedRevision: state.settings.revision, value: { ...v, estimatedValueCents: estimateCents, messageLimit: limitNumber, toleranceCents: Number(tolerance) } }), "Dados do certame gravados.")}>Salvar dados do certame</Button>{filled && !problem && <p className="text-sm text-muted-foreground">Preenchido com o que está no edital. Confira e salve.</p>}{problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}</div>}
    </fieldset>
  );
}

type BidderRow = CentralState["bidders"][number];
function BidderForm({ state, bidder, onDone }: { state: CentralState; bidder: BidderRow | null; onDone: (key: string) => void }) {
  const [name, setName] = useState(bidder?.value.name ?? ""), [cnpj, setCnpj] = useState(bidder ? formatCnpj(bidder.value.cnpj) : ""), [size, setSize] = useState(bidder?.value.size ?? "nao_informado"), [recent, setRecent] = useState<"" | "sim" | "nao">(bidder?.value.recentCompany === true ? "sim" : bidder?.value.recentCompany === false ? "nao" : ""), [lots, setLots] = useState(bidder?.value.lots.join(", ") ?? "");
  const save = judgmentApi.saveBidder.useMutation(), { act, busy } = useAct(), digits = cnpj.replace(/\D/g, "");
  return (
    <form className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(e) => { e.preventDefault(); void act("licitante", () => save.mutateAsync({ workspaceId: state.workspaceId, bidderKey: bidder?.key ?? null, expectedRevision: bidder?.revision ?? 0, value: { name, cnpj: digits, size, recentCompany: recent === "" ? null : recent === "sim", lots: lots.split(",").map((x) => x.trim()).filter(Boolean) } }), "Licitante gravado.").then((r) => { if (r) onDone(r.bidderKey); }); }}>
      <TextField id="b-name" label="Nome do licitante" className="lg:col-span-2" value={name} onChange={setName} />
      <TextField id="b-cnpj" label="CNPJ" inputMode="numeric" value={cnpj} onChange={setCnpj} disabled={!!bidder} />
      <Choice id="b-size" label="Porte declarado" value={size} onChange={setSize} options={[["nao_informado", "Não informado"], ["me_epp", "ME ou EPP"], ["demais", "Demais"]]} />
      <Choice id="b-recent" label="Constituída há menos de 2 anos?" value={recent} onChange={setRecent} options={[["", "Não informado"], ["sim", "Sim"], ["nao", "Não"]]} />
      <TextField id="b-lots" label="Lotes em que participa" className="lg:col-span-2" value={lots} onChange={setLots} placeholder="Lote 1, Lote 3 (vazio: todos)" />
      <div className="self-end"><Button type="submit" disabled={!!busy || !name.trim() || digits.length !== 14}>{bidder ? "Salvar licitante" : "Incluir licitante"}</Button></div>
    </form>
  );
}

export function SetupPanel({ state, processId, hasOfficialNotice, canWrite, bidder, onBidder, onOpen }: { state: CentralState; processId: string; hasOfficialNotice: boolean; canWrite: boolean; bidder: BidderRow | null; onBidder: (key: string) => void; onOpen: (t: Target) => void }) {
  const native = judgmentApi.attachOfficialNotice.useMutation(), { act, busy } = useAct(), [adding, setAdding] = useState(false), [autoRead, setAutoRead] = useState<string | null>(null);
  const hasNotice = state.documents.some((d) => d.role === "instrumento" && !d.superseded);
  return (
    <div className="space-y-10">
      <Section title="Edital e dados do certame" description="Basta o instrumento em vigor. Não é preciso recriar DFD, ETP ou termo de referência."
        action={canWrite && hasOfficialNotice && !hasNotice ? <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("oficial", () => native.mutateAsync({ workspaceId: state.workspaceId, supersedesId: null }), "Edital oficial do processo incluído. A leitura começou.").then((r) => { if (r) setAutoRead(r.documentId); })}>Usar o edital oficial deste processo</Button> : undefined}>
        <div className="space-y-6"><DocumentsPanel workspaceId={state.workspaceId} processId={processId} bidderKey="" documents={state.documents} roles={NOTICE_ROLES} canWrite={canWrite} onOpen={onOpen} autoRead={autoRead} />
          <SettingsForm key={state.settings.revision} state={state} canWrite={canWrite} onOpen={onOpen} /></div>
      </Section>
      <Section title="Licitantes e documentos" description="Os documentos de cada empresa ficam separados. Nada de um licitante entra na análise de outro."
        action={canWrite && state.bidders.length > 0 ? <Button size="sm" variant="outline" onClick={() => setAdding((x) => !x)}>{adding ? "Fechar" : "Incluir outro licitante"}</Button> : undefined}>
        <div className="space-y-6">
          {canWrite && (adding || !state.bidders.length) && <BidderForm key="novo" state={state} bidder={null} onDone={(k) => { setAdding(false); onBidder(k); }} />}
          {!canWrite && !state.bidders.length && <p className="text-sm text-muted-foreground">Nenhum licitante incluído.</p>}
          {bidder && !adding && <>{canWrite && <BidderForm key={`${bidder.key}:${bidder.revision}`} state={state} bidder={bidder} onDone={onBidder} />}
            <DocumentsPanel key={bidder.key} workspaceId={state.workspaceId} processId={processId} bidderKey={bidder.key} documents={state.documents} lots={bidder.value.lots} roles={BIDDER_ROLES} canWrite={canWrite} onOpen={onOpen} /></>}
        </div>
      </Section>
    </div>
  );
}
