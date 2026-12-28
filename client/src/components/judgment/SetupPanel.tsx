import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Section } from "@/components/ui/Section";
import { judgmentApi, type CentralState } from "@/components/judgment/api";
import { BIDDER_ROLES, centsOf, formatCnpj, NOTICE_ROLES } from "@/components/judgment/view";
import { formatCentsAsReaisInput } from "@shared/moneyInput";
import { DocumentsPanel } from "./DocumentsPanel";
import { Choice, TextField, useAct, type Target } from "./shared";

function SettingsForm({ state, canWrite }: { state: CentralState; canWrite: boolean }) {
  const saved = state.settings.value, [v, setV] = useState(saved), [estimate, setEstimate] = useState(formatCentsAsReaisInput(saved.estimatedValueCents)), [limit, setLimit] = useState(saved.messageLimit?.toString() ?? ""), [tolerance, setTolerance] = useState(String(saved.toleranceCents));
  const save = judgmentApi.saveSettings.useMutation(), { act, busy } = useAct();
  const estimateCents = estimate.trim() ? centsOf(estimate) : null, limitNumber = limit.trim() ? Number(limit) : null;
  const problem = estimate.trim() && estimateCents === null ? "Confira o valor estimado." : limitNumber !== null && (!Number.isInteger(limitNumber) || limitNumber < 100 || limitNumber > 20000) ? "O limite da mensagem vai de 100 a 20.000 caracteres." : !/^\d{1,6}$/.test(tolerance) || Number(tolerance) > 100000 ? "Confira a tolerância em centavos." : "";
  return (
    <fieldset disabled={!canWrite} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <TextField id="notice" label="Número do certame" placeholder="Pregão 90/2027" value={v.noticeNumber} onChange={(x) => setV({ ...v, noticeNumber: x })} />
        <TextField id="reference" label="Data de referência da habilitação" type="date" value={v.referenceDate ?? ""} onChange={(x) => setV({ ...v, referenceDate: x || null })} hint="Abertura da sessão ou entrega dos documentos, conforme o edital." />
        <TextField id="estimate" label="Valor estimado (R$)" inputMode="decimal" value={estimate} onChange={setEstimate} />
        <TextField id="limit" label="Limite de caracteres da mensagem" inputMode="numeric" value={limit} onChange={setLimit} hint="O limite do campo da plataforma. Vazio: sem contagem máxima." />
        <TextField id="limit-source" label="De onde veio o limite" value={v.messageLimitSource} onChange={(x) => setV({ ...v, messageLimitSource: x })} />
        <TextField id="tolerance" label="Tolerância nas contas (centavos)" inputMode="numeric" value={tolerance} onChange={setTolerance} />
      </div>
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={v.engineeringWork} onCheckedChange={(x) => setV({ ...v, engineeringWork: x === true })} />É obra ou serviço de engenharia</label>
      {canWrite && <div className="flex items-center gap-3"><Button disabled={!!busy || !!problem} onClick={() => void act("dados", () => save.mutateAsync({ workspaceId: state.workspaceId, expectedRevision: state.settings.revision, value: { ...v, estimatedValueCents: estimateCents, messageLimit: limitNumber, toleranceCents: Number(tolerance) } }), "Dados do certame gravados.")}>Salvar dados do certame</Button>{problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}</div>}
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
  const native = judgmentApi.attachOfficialNotice.useMutation(), { act, busy } = useAct(), [adding, setAdding] = useState(false);
  const hasNotice = state.documents.some((d) => d.role === "instrumento" && !d.superseded);
  return (
    <div className="space-y-10">
      <Section title="Edital e dados do certame" description="Basta o instrumento em vigor. Não é preciso recriar DFD, ETP ou termo de referência."
        action={canWrite && hasOfficialNotice && !hasNotice ? <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("oficial", () => native.mutateAsync({ workspaceId: state.workspaceId, supersedesId: null }), "Edital oficial do processo incluído. Leia o documento para seguir.")}>Usar o edital oficial deste processo</Button> : undefined}>
        <div className="space-y-6"><DocumentsPanel workspaceId={state.workspaceId} processId={processId} bidderKey="" documents={state.documents} roles={NOTICE_ROLES} canWrite={canWrite} onOpen={onOpen} />
          <SettingsForm key={state.settings.revision} state={state} canWrite={canWrite} /></div>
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
