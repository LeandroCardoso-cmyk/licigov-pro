import { useMemo, useRef, useState } from "react";
import { trpc } from "../../lib/trpc";
import DecisionFieldset from "./DecisionFieldset";
import { domainErrorMessage } from "@/lib/domainErrorMessage";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { EARLY_RATIONALE_COPY, ME_EPP_EXCLUSIVE, MIN_RATIONALE, canAnticipateRationale, canReconfirm, meEppAllowedAsDefault, meiAllowedAsDefault, participationPayload, participationUnits, rationaleCopy, rationaleNeed, type Participation } from "@/lib/itemsParticipationView";
import { brlFromCents, lc123DateLabel, lc123LimitsLabel, lc123MeEppLabel, lc123MeiLabel, lc123RegimeLabel } from "@/lib/lc123View";
import { decisionPayload, emptyDecisionForm, formalDecisionUsed, validateDecisionForm, type DecisionFormState } from "@/lib/institutionalTemplatesView";

const SELECT = "rounded-lg border border-input bg-background px-3 py-2 text-sm";
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Regime de participação dos Itens (origem da autoridade): UMA configuração canônica (padrão e, opcionalmente, por item ou
 * por lote, conforme a unidade de disputa) da qual o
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
  const [rationale, setRationale] = useState("");
  const [unitsOpen, setUnitsOpen] = useState<boolean | null>(null);
  const { hasInstitutionalRole } = useOrgRole();
  const canRegister = hasInstitutionalRole("manager");
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const key = useRef<string | null>(null);
  const current: Participation = draft ?? (data?.status === "READY" ? (data.participation ?? {}) : {});
  const dirty = useMemo(() => !!draft && JSON.stringify(draft) !== JSON.stringify(data?.status === "READY" ? data.participation ?? {} : {}), [draft, data]);
  if (!data || data.status !== "READY") return null;

  const set = (patch: Participation) => setDraft({ ...current, ...patch });
  const setUnit = (kind: "item" | "lote", ref: string, v: string) => {
    const field = kind === "item" ? "byItem" : "byLot";
    const map = { ...(current[field] ?? {}) };
    if (v) map[ref] = v; else delete map[ref];
    setDraft({ ...current, [field]: map });
  };
  const units = participationUnits(data, current);
  const own = units.filter((u) => u.own !== null).length;
  const need = rationaleNeed(data, units);
  // Mudou valor, quantidade ou limite e a escolha ainda cabe: a pessoa pode confirmar a MESMA opção, com nova conferência no servidor.
  const reconfirm = !dirty && canReconfirm(data, units);
  const previous = data.review.rationale;
  const early = canAnticipateRationale(data, units);
  const copy = need ? rationaleCopy(need) : early ? EARLY_RATIONALE_COPY : null;
  const rationaleMissing = rationale.trim().length < MIN_RATIONALE && (need !== null || (early && rationale.trim() !== ""));
  const meiRegime = data.mei.regime;
  const options = (allowMei: boolean, reason: string, allowMeEpp: boolean) => data.regimes.map((r) => {
    const why = r === meiRegime && !allowMei ? reason : r === ME_EPP_EXCLUSIVE && !allowMeEpp ? "valor acima do limite" : null;
    return <option key={r} value={r} disabled={why !== null}>{r}{why ? ` — indisponível: ${why}` : ""}</option>;
  });
  const save = async () => {
    setShowErrors(true);
    if (!validateDecisionForm(decision).valid || rationaleMissing || (!dirty && !reconfirm)) return;
    setBusy(true); setNotice(null);
    try {
      key.current ??= crypto.randomUUID();
      const act = decisionPayload(decision);
      const reason = copy ? rationale.trim() : "";
      await record.mutateAsync({
        confirm: true, idempotencyKey: key.current, expectedRevision: data.revision, catalogVersion: data.catalogVersion, processId, participation: participationPayload(data, current),
        // O fundamento tem campo próprio; sem ato formal, aparece também como motivo no histórico do registro.
        ...act, ...(reason ? { rationale: reason } : {}), ...(reason && !formalDecisionUsed(decision) ? { note: reason } : {}),
      });
      key.current = null; setDraft(null); setReviewing(false); setDecision((d) => ({ ...d, confirmed: false })); setRationale("");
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
      <p className="text-sm text-muted-foreground">Defina aqui, uma vez. O quadro de itens e as cláusulas do Edital acompanham esta decisão.</p>
      {data.review.issues.length > 0 && (
        <div role="alert" className="rounded-lg border border-amber-500/50 p-3 text-sm text-amber-800 dark:text-amber-200" data-testid="participacao-reconferir">
          <p className="font-medium">O regime registrado precisa de nova conferência antes da emissão do Edital. A minuta pode ser gerada.</p>
          <ul className="mt-1 list-disc space-y-1 pl-4">{data.review.issues.slice(0, 5).map((i) => <li key={i}>{i}</li>)}{data.review.issues.length > 5 && <li>E mais {data.review.issues.length - 5}.</li>}</ul>
        </div>)}
      {data.review.issues.length === 0 && data.review.warnings.length > 0 && !dirty && <p className="text-xs text-muted-foreground" data-testid="participacao-aviso">{data.review.warnings[0]}{data.review.warnings.length > 1 ? ` E mais ${data.review.warnings.length - 1}.` : ""}</p>}
      {data.dispute.unit === null && data.dispute.reason && data.itemCount > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">Defina se a disputa é por item ou por lote: {data.dispute.reason}</p>}
      {data.lc123 && data.lc123.status !== "SEM_DATA" && <p className="text-xs text-muted-foreground" data-testid="lc123-limites"><strong>Limites na data considerada:</strong> {lc123LimitsLabel(data.lc123.parameters)}</p>}
      {canRegister ? (
        <>
          <label className="flex flex-col text-sm"><span className="mb-1 font-medium">Regime padrão {data.dispute.unit === "lote" ? "dos lotes" : "dos itens"}</span>
            <select className={SELECT} value={current.default ?? ""} disabled={busy} onChange={(e) => set({ default: e.target.value || undefined })}>
              <option value="">Não definido</option>{options(meiAllowedAsDefault(units), `não cabe em todos os ${data.dispute.unit === "lote" ? "lotes" : "itens"}`, meEppAllowedAsDefault(units))}</select></label>
          {units.length > 0 && (
            <details open={unitsOpen ?? own > 0} onToggle={(e) => setUnitsOpen(e.currentTarget.open)} className="rounded-lg border border-border p-3 text-sm" data-testid="regime-por-unidade">
              <summary className="cursor-pointer font-medium">{units[0].kind === "lote" ? "Regime diferente por lote" : "Regime diferente por item"} (opcional){own > 0 ? ` · ${own} definido${own > 1 ? "s" : ""}` : ""}</summary>
              <ul className="mt-2 space-y-3" aria-label={units[0].kind === "lote" ? "Regime por lote" : "Regime por item"}>
                {units.map((u) => (
                  <li key={`${u.kind}:${u.ref}`}>
                    <label className="flex flex-col"><span className="mb-1 break-words">{u.label} · {u.value}</span>
                      <select className={`${SELECT} w-full`} value={u.own ?? ""} disabled={busy} onChange={(e) => setUnit(u.kind, u.ref, e.target.value)}>
                        <option value="">Usar o padrão{current.default ? ` (${current.default})` : ""}</option>{options(u.meiAllowed, u.meiReason, !u.meEppOver)}</select></label>
                    <p className="mt-1 text-xs text-muted-foreground">{u.hint}</p>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <div className="text-sm" data-testid="regime-somente-leitura">
          {units.some((u) => u.regime) ? <ul className="space-y-1" aria-label="Regime registrado">{units.map((u) => <li key={`${u.kind}:${u.ref}`}>{u.label}: <strong>{u.regime ?? "não definido"}</strong></li>)}</ul>
            : <p>{current.default ? <>Regime padrão: <strong>{current.default}</strong></> : "Regime ainda não definido."}</p>}
          <p className="mt-1 text-xs text-muted-foreground">O registro cabe à gestão do órgão.</p>
        </div>
      )}
      <ul className="space-y-1 text-xs text-muted-foreground" aria-label="O que o Edital deriva">
        <li>Estrutura dos itens (sugestão; a forma de adjudicação é confirmada no quadro próprio): {d.formaJulgamento.state === "OK" ? <strong>{d.formaJulgamento.value}</strong> : d.formaJulgamento.state === "AMBIGUOUS" ? <span className="text-destructive">ambíguo — {d.formaJulgamento.reason}</span> : "sem itens"}</li>
        <li>Regime {dirty ? "já registrado" : "de participação"}: {d.regime.state === "OK" ? <strong>{d.regime.value}{d.regime.combined ? " (regimes diferentes por item/lote)" : ""}</strong> : <span className="text-amber-700 dark:text-amber-300">{data.review.issues.length > 0 ? "aguarda a conferência acima" : d.regime.reason}</span>}</li>
      </ul>
      {data.lc123 && (
        <details className="rounded-lg border border-border p-3 text-sm" aria-label="Tratamento diferenciado ME/EPP/MEI (LC 123)">
          <summary className="cursor-pointer font-medium">Tratamento diferenciado ME/EPP/MEI (LC 123, arts. 48 e 49) — apoio à decisão</summary>
          {data.lc123.status === "SEM_DATA" ? <p className="mt-2 text-muted-foreground">{data.lc123.dateNote}</p> : (
            <div className="mt-2 space-y-2">
              <p className="text-xs text-muted-foreground">{lc123RegimeLabel(data.lc123.regime)} · data considerada {lc123DateLabel(data.lc123.legalDate)} · {data.lc123.dateNote}</p>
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
              {data.lc123.parameters.mei && meiRegime === null && <p className="text-xs text-muted-foreground">O modelo de edital em uso não tem cláusula própria para itens exclusivos de MEI (art. 48, IV), por isso a opção não aparece. A exclusividade de ME/EPP inclui o MEI.</p>}
              <p className="text-xs text-muted-foreground">Exceções (art. 49, II, III e IV) e a opção pela exclusividade de MEI são decisões humanas fundamentadas no processo. Nada é aplicado automaticamente.</p>
            </div>
          )}
        </details>
      )}
      {notice && <p role={notice.kind === "ok" ? "status" : "alert"} className={`text-sm ${notice.kind === "ok" ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}`}>{notice.text}</p>}
      {canRegister && (dirty || reconfirm) && !reviewing && <button type="button" className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground" onClick={() => setReviewing(true)}>{dirty ? "Salvar regime de participação" : "Conferir e registrar de novo"}</button>}
      {canRegister && reviewing && (
        <div className="space-y-3 rounded-lg border border-primary/40 p-3" role="dialog" aria-label="Registrar regime de participação">
          {copy && (
            <label className="flex flex-col text-sm"><span className="mb-1 font-medium">{copy.question}</span>
              <textarea rows={3} className={SELECT} value={rationale} maxLength={1500} disabled={busy} onChange={(e) => setRationale(e.target.value)} />
              <span className="mt-1 text-xs text-muted-foreground">{copy.help} Este fundamento fica no registro da decisão.</span>
              {previous && rationale !== previous && <button type="button" disabled={busy} className="mt-1 self-start text-xs text-primary underline" onClick={() => setRationale(previous)}>Usar o fundamento já registrado</button>}
              {showErrors && rationaleMissing && <span role="alert" className="text-xs text-destructive">Escreva o fundamento com ao menos {MIN_RATIONALE} caracteres.</span>}
            </label>
          )}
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
