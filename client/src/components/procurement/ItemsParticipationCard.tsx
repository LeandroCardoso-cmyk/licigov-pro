import { useMemo, useRef, useState } from "react";
import { trpc } from "../../lib/trpc";
import DecisionFieldset from "./DecisionFieldset";
import { domainErrorMessage } from "@/lib/domainErrorMessage";
import { brlFromCents, lc123DateLabel, lc123LimitsLabel, lc123MeEppLabel, lc123MeiLabel, lc123RegimeLabel } from "@/lib/lc123View";
import { decisionPayload, emptyDecisionForm, validateDecisionForm, type DecisionFormState } from "@/lib/institutionalTemplatesView";

const SELECT = "rounded-lg border border-input bg-background px-3 py-2 text-sm";
const today = () => new Date().toISOString().slice(0, 10);
type Participation = { default?: string; byLot?: Record<string, string> };

/**
 * Regime de participação dos Itens (origem da autoridade): UMA configuração canônica (padrão e, opcionalmente, por lote) da qual o
 * Edital DERIVA o regime efetivo e a forma de julgamento. O Edital não pede isto de novo. Só aparece quando há modelo institucional
 * vinculado (senão a decisão não é exigida). A escrita é governada: ator humano, confirmação, idempotência e CAS.
 */
export default function ItemsParticipationCard({ processId }: { processId: string }) {
  const utils = trpc.useUtils();
  const query = trpc.procurementProcess.itemsParticipation.useQuery({ processId }, { enabled: !!processId, retry: false });
  const record = trpc.institutionalTemplates.governed.recordItemsParticipation.useMutation();
  const data = query.data;
  const [draft, setDraft] = useState<Participation | null>(null);
  const [decision, setDecision] = useState<DecisionFormState>(() => emptyDecisionForm(today()));
  const [showErrors, setShowErrors] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const key = useRef<string | null>(null);
  const current: Participation = draft ?? (data?.status === "READY" ? (data.participation ?? {}) : {});
  const dirty = useMemo(() => !!draft && JSON.stringify(draft) !== JSON.stringify(data?.status === "READY" ? data.participation ?? {} : {}), [draft, data]);
  if (!data || data.status !== "READY") return null;

  const set = (patch: Participation) => setDraft({ ...current, ...patch });
  const setLot = (code: string, v: string) => {
    const byLot = { ...(current.byLot ?? {}) };
    if (v) byLot[code] = v; else delete byLot[code];
    setDraft({ ...current, byLot });
  };
  const save = async () => {
    setShowErrors(true);
    if (!validateDecisionForm(decision).valid || !draft) return;
    setBusy(true); setNotice(null);
    try {
      key.current ??= crypto.randomUUID();
      const payload: Participation = { ...(draft.default ? { default: draft.default } : {}), ...(draft.byLot && Object.keys(draft.byLot).length ? { byLot: draft.byLot } : {}) };
      await record.mutateAsync({
        confirm: true, idempotencyKey: key.current, expectedRevision: data.revision, catalogVersion: data.catalogVersion, processId, participation: payload,
        ...decisionPayload(decision),
      });
      key.current = null; setDraft(null); setReviewing(false); setDecision((d) => ({ ...d, confirmed: false }));
      setNotice({ kind: "ok", text: "Regime de participação registrado. O Edital passa a derivá-lo daqui." });
    } catch (e) { setNotice({ kind: "error", text: domainErrorMessage(e instanceof Error ? e.message : String(e), "Não foi possível registrar o regime.") }); }
    finally {
      await utils.procurementProcess.itemsParticipation.invalidate();
      await utils.procurementProcess.editalTemplatePreparation.invalidate();
      await utils.procurementProcess.editalTemplatePreflight.invalidate();
      await utils.procurementProcess.boundTemplateComposition.invalidate();
      void utils.procurementProcess.documentCurrency.invalidate();
      void utils.procurementProcess.processReview.invalidate();
      setBusy(false);
    }
  };
  const d = data.derived;
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label="Regime de participação dos itens" data-card="participacao">
      <h2 className="font-medium text-foreground">Regime de participação (para o Edital)</h2>
      <p className="text-sm text-muted-foreground">Defina aqui, uma vez. O Edital deriva o regime de participação desta configuração — sem pedir de novo.</p>
      <label className="flex flex-col text-sm"><span className="mb-1 font-medium">Regime padrão dos itens</span>
        <select className={SELECT} value={current.default ?? ""} disabled={busy} onChange={(e) => set({ default: e.target.value || undefined })}>
          <option value="">Não definido</option>{data.regimes.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
      {data.lots.length > 0 && (
        <div className="space-y-2" aria-label="Regime por lote">
          <p className="text-xs text-muted-foreground">Opcional: regime diferente por lote (substitui o padrão apenas naquele lote).</p>
          {data.lots.map((l) => (
            <label key={l.code} className="flex flex-col text-sm"><span className="mb-1">Lote {l.code} — {l.name}</span>
              <select className={SELECT} value={current.byLot?.[l.code] ?? ""} disabled={busy} onChange={(e) => setLot(l.code, e.target.value)}>
                <option value="">Usar o padrão</option>{data.regimes.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
          ))}
        </div>
      )}
      <ul className="space-y-1 text-xs text-muted-foreground" aria-label="O que o Edital deriva">
        <li>Estrutura dos itens (sugestão; a forma de adjudicação é confirmada no quadro próprio): {d.formaJulgamento.state === "OK" ? <strong>{d.formaJulgamento.value}</strong> : d.formaJulgamento.state === "AMBIGUOUS" ? <span className="text-destructive">ambíguo — {d.formaJulgamento.reason}</span> : "sem itens"}</li>
        <li>Regime de participação: {d.regime.state === "OK" ? <strong>{d.regime.value}{d.regime.combined ? " (regimes diferentes por item/lote)" : ""}</strong> : <span className="text-amber-700 dark:text-amber-300">{d.regime.reason}</span>}</li>
      </ul>
      {data.lc123 && (
        <details className="rounded-lg border border-border p-3 text-sm" aria-label="Tratamento diferenciado ME/EPP/MEI (LC 123)">
          <summary className="cursor-pointer font-medium">Tratamento diferenciado ME/EPP/MEI (LC 123, arts. 48 e 49) — apoio à decisão</summary>
          {data.lc123.status === "SEM_DATA" ? <p className="mt-2 text-muted-foreground">{data.lc123.dateNote}</p> : (
            <div className="mt-2 space-y-2">
              <p className="text-xs text-muted-foreground">{lc123RegimeLabel(data.lc123.regime)} · data considerada {lc123DateLabel(data.lc123.legalDate)} · {data.lc123.dateNote}</p>
              <p className="text-xs" data-testid="lc123-limites"><strong>Limites aplicados:</strong> {lc123LimitsLabel(data.lc123.parameters)}</p>
              <ul className="space-y-1" aria-label="Avaliação por item">
                {data.lc123.items.map((it) => (
                  <li key={it.key} className="text-xs">
                    <strong>Item {it.ordinal}</strong>{it.description ? ` — ${it.description}` : ""} ({brlFromCents(it.itemValueCents)}): {lc123MeEppLabel(it.meEpp)}; {lc123MeiLabel(it.mei)}
                    {it.reasons.length > 0 && <span className="block text-amber-700 dark:text-amber-300">{it.reasons.join(" ")}</span>}
                  </li>
                ))}
              </ul>
              {data.lc123.lots.length > 0 && (
                <div className="space-y-1" data-testid="lc123-lotes">
                  <p className="text-xs">Se a disputa for por lote, vale o valor do lote:</p>
                  <ul className="space-y-1" aria-label="Avaliação por lote">
                    {data.lc123.lots.map((l) => (
                      <li key={l.code} className="text-xs">
                        <strong>Lote {l.code}</strong> (itens {l.itemOrdinals.join(", ")}; {brlFromCents(l.valueCents)}): {lc123MeEppLabel(l.meEpp)}; {lc123MeiLabel(l.mei)}
                        {l.reasons.length > 0 && <span className="block text-amber-700 dark:text-amber-300">{l.reasons.join(" ")}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground" aria-label="Pontos a conferir">
                {data.lc123.reviewPoints.map((r) => <li key={r}>{r}</li>)}
              </ul>
              {data.lc123.parameters.mei && <p className="text-xs text-muted-foreground">Os modelos de edital atuais têm cláusula de exclusividade para ME/EPP, que inclui o MEI. Ainda não há cláusula própria para itens exclusivos de MEI (art. 48, IV): se essa for a decisão, o texto precisa ser redigido e revisado.</p>}
              <p className="text-xs text-muted-foreground">Exceções (art. 49, II, III e IV) e a opção pela exclusividade de MEI são decisões humanas fundamentadas no processo. Nada é aplicado automaticamente.</p>
            </div>
          )}
        </details>
      )}
      {notice && <p role={notice.kind === "ok" ? "status" : "alert"} className={`text-sm ${notice.kind === "ok" ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}`}>{notice.text}</p>}
      {dirty && !reviewing && <button type="button" className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground" onClick={() => setReviewing(true)}>Salvar regime de participação</button>}
      {reviewing && (
        <div className="space-y-3 rounded-lg border border-primary/40 p-3" role="dialog" aria-label="Registrar regime de participação">
          <DecisionFieldset decision={decision} onDecision={setDecision} showErrors={showErrors} consent="Confirmo, como pessoa responsável, o REGISTRO do regime de participação (não é preenchimento automático)." />
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={save} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground">{busy ? "Registrando…" : "Confirmar e registrar"}</button>
            <button type="button" disabled={busy} onClick={() => setReviewing(false)} className="rounded-lg border border-input px-4 py-2 text-sm">Voltar</button>
          </div>
        </div>
      )}
    </section>
  );
}
