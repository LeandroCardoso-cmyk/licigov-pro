import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import Disclosure from "./Disclosure";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";
import { blockingFieldWrites } from "@/lib/directInstructionComposition";
import type { GovernedCapture } from "./GovernedFieldsCapture";
import { useSubjectScope } from "./contractingSubjectScope";
import { shortFieldLabel } from "./dfdDraftView";
import { EVIDENCE_LABEL, PROPOSAL_KIND_LABEL, acceptedEdits, applicableProposals, sameSource, type DfdProposalSet } from "./dfdProposalView";

/**
 * LICIGOV-FAST-DFD-AI-BRIDGE-01 — a IA lê o documento importado e os dados do processo e PROPÕE os campos que faltam no DFD (e, desde a LICIGOV-FAST-PROCUREMENT-01, no ETP e no TR). Nada é marcado nem
 * gravado sozinho: a pessoa confere a evidência, ajusta, seleciona e registra pela rota governada existente (gestor); depois a minuta é
 * composta pelo motor comum. O que não tem base na fonte continua como pergunta.
 */
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `dfp-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const SOURCE_CHANGED = "A fonte (documento importado ou dado do processo) mudou depois da proposta, que foi descartada. Confira os dados do processo e gere as propostas de novo.";
const BTN = "rounded-md border border-input px-2 py-1 text-xs font-medium hover:bg-accent disabled:pointer-events-none disabled:text-muted-foreground";

export default function DfdAssistedProposals({ kind = "dfd", processId, governed, onRecorded, onCompose, initial = null, provided = null, viaAssistedDraft = false }: {
  /** Documento em elaboração (LICIGOV-FAST-PROCUREMENT-01: o mesmo painel serve DFD, ETP e TR). */
  kind?: "dfd" | "etp" | "tr"; processId: string; governed: GovernedCapture;
  onRecorded: () => void | Promise<unknown>;
  /** Compõe a minuta pelo motor comum depois do registro (a confirmação ao substituir edição humana continua no fluxo comum). */
  onCompose: () => void | Promise<unknown>;
  /** Propostas já obtidas (testes de apresentação). */
  initial?: DfdProposalSet | null;
  /** Propostas da minuta assistida recém-elaborada: conferidas e registradas aqui, sem nova chamada de IA. */
  provided?: DfdProposalSet | null;
  /** A ação principal da minuta já faz a mesma leitura: sem proposta aberta, este painel não repete o botão. */
  viaAssistedDraft?: boolean;
}) {
  const sx = useSubjectScope();
  const utils = trpc.useUtils();
  const canRecord = useOrgRole().hasInstitutionalRole("manager");
  const propose = trpc.procurementProcess.proposeDocumentFields.useMutation();
  const record = trpc.institutionalTemplates.governed.recordProcessFields.useMutation();
  const [set, setSet] = React.useState<DfdProposalSet | null>(initial);
  const [selected, setSelected] = React.useState<Record<string, boolean>>({});
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const proposeKey = React.useRef<string | null>(null);
  const recordKeys = React.useRef<Record<string, string>>({});

  const reset = () => { setSet(null); setSelected({}); setValues({}); recordKeys.current = {}; };
  React.useEffect(() => { if (provided) { reset(); setNotice(null); setSet(provided); } }, [provided]);
  const change = (fn: () => void) => { recordKeys.current = {}; fn(); };

  const doPropose = async () => {
    setNotice(null);
    try {
      const r = await propose.mutateAsync(sx({ processId, documentKind: kind, idempotencyKey: (proposeKey.current ??= newKey()) }));
      proposeKey.current = null;
      reset();
      setSet(r as DfdProposalSet);
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      // Resposta do servidor ⇒ nova tentativa é nova operação; queda de rede ou pedido ainda em andamento ⇒ mesma chave (sem segunda chamada de IA).
      if (err.data?.code && !/GENERATION_IN_PROGRESS/.test(err.message ?? "")) proposeKey.current = null;
      setNotice({ kind: "error", text: plainMessage(err.message) ?? "Não foi possível obter as propostas." });
    }
  };

  const items = set ? applicableProposals(set, governed.blockingFields) : [];
  const accepted = acceptedEdits(items, governed.blockingFields, selected, values);
  const count = accepted.fields.length;

  const doRecord = async () => {
    if (!set || count === 0 || governed.processRecordRevision === null) return;
    setNotice(null);
    setBusy(true);
    try {
      const staging = set.source ? (await utils.ingestion.getDocumentIntake.fetch(sx({ procurementProcessId: processId, kind: set.source.documentKind ?? "dfd" }), { staleTime: 0 })).staging : null;
      if (!sameSource(set, staging)) {
        reset();
        setNotice({ kind: "error", text: SOURCE_CHANGED });
        return;
      }
      let rev = governed.processRecordRevision;
      for (const w of blockingFieldWrites(accepted.fields, accepted.edits, governed.currentBySource)) {
        await record.mutateAsync({ processId, source: w.source as "PROCESS", catalogVersion: governed.catalogVersion, fields: w.fields, expectedRevision: rev, confirm: true, aiProposal: { proposalKey: set.proposalKey, accepted: accepted.fields.filter((f) => f.source === w.source).map((f) => f.name) }, idempotencyKey: (recordKeys.current[w.source] ??= newKey()) });
        rev += 1;
      }
      recordKeys.current = {};
      setSelected({});
      await onRecorded();
      setNotice({ kind: "ok", text: `${count} ${count === 1 ? "informação registrada" : "informações registradas"} no processo.` });
      await onCompose();
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) recordKeys.current = {};
      await onRecorded();
      if (/DFD_PROPOSAL_SOURCE_CHANGED/.test(err.message ?? "")) { reset(); setNotice({ kind: "error", text: SOURCE_CHANGED }); return; }
      setNotice({ kind: "error", text: err.data?.code === "CONFLICT" ? "Os dados do processo foram alterados em outra tela. Nada foi sobrescrito: confira e registre de novo." : plainMessage(err.message) ?? "Não foi possível registrar." });
    } finally { setBusy(false); }
  };

  if (viaAssistedDraft && !set && !notice) return null;
  const fromDraft = !!set && set === provided;
  const panel = (
    <section aria-label={`Propostas da IA para o ${kind.toUpperCase()}`} data-testid={`${kind}-proposals`} className="space-y-2 rounded-lg border border-border p-3 text-xs text-foreground">
      {!fromDraft && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" disabled={propose.isPending || busy} onClick={() => void doPropose()} className={BTN}>
          {propose.isPending ? "Lendo o documento…" : set ? "Propor de novo" : "Propor preenchimento com IA"}
        </button>
        {!set && <p className="text-muted-foreground">Lê o documento importado e os dados do processo e sugere o que falta. Nada é registrado sem a sua seleção.</p>}
      </div>}
      {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={notice.kind === "error" ? "text-red-700 dark:text-red-300" : "text-green-700 dark:text-green-300"}>{notice.text}</p>}

      {set && (
        <>
          <p className="text-muted-foreground">
            {set.source ? <>Fonte: {set.source.fileName}{set.source.status === "pending_review" ? " (importação ainda não revisada)" : ""}. O original permanece separado e inalterado.</> : "Sem documento importado: só os dados do processo foram usados."}
          </p>
          {set.warnings.map((w) => <p key={w} role="status" className="text-amber-700 dark:text-amber-300">{w}</p>)}
          {set.registered.length > 0 && (
            <p data-testid={`${kind}-proposals-registered`}><span className="font-medium">Já registrado, sem nova digitação:</span> {set.registered.map((r) => `${r.label}: ${r.value}`).join(" · ")}</p>
          )}
          {set.divergences.length > 0 && (
            <div data-testid={`${kind}-proposals-divergences`} className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
              <p className="font-medium">O documento diverge do que está no processo. O valor do processo foi mantido.</p>
              <ul className="mt-1 space-y-1">
                {set.divergences.map((d) => <li key={d.name}>{d.label}: no documento, “{d.documentValue}”; no processo, “{d.registeredValue}”.</li>)}
              </ul>
            </div>
          )}

          {items.length > 0 ? (
            <fieldset className="space-y-2">
              <legend className="font-semibold">Propostas para conferir ({items.length})</legend>
              {items.map((p) => (
                <div key={p.name} data-proposal={p.name} data-kind={p.kind} className="rounded-md border border-border p-2">
                  <label className="flex items-start gap-2 font-medium">
                    <input type="checkbox" className="mt-0.5" checked={selected[p.name] === true} disabled={!canRecord || busy}
                      onChange={(e) => { const on = e.target.checked; change(() => setSelected((s) => ({ ...s, [p.name]: on }))); }} />
                    <span>{shortFieldLabel(p.label)} <span className="font-normal text-muted-foreground">· {PROPOSAL_KIND_LABEL[p.kind]}</span></span>
                  </label>
                  {governed.blockingFields.find((f) => f.name === p.name)?.type === "date" ? (
                    <input type="date" aria-label={shortFieldLabel(p.label)} value={values[p.name] ?? p.value} disabled={!canRecord || busy}
                      onChange={(e) => { const v = e.target.value; change(() => setValues((s) => ({ ...s, [p.name]: v }))); }}
                      className="mt-1 rounded-md border border-input bg-background px-2 py-1" />
                  ) : (
                    <textarea aria-label={shortFieldLabel(p.label)} rows={p.kind === "fato_extraido" ? 1 : 3} value={values[p.name] ?? p.value} disabled={!canRecord || busy}
                      onChange={(e) => { const v = e.target.value; change(() => setValues((s) => ({ ...s, [p.name]: v }))); }}
                      className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1" />
                  )}
                  <p className="mt-1 text-muted-foreground">{EVIDENCE_LABEL[p.evidence.origin]}{p.evidence.origin === "nenhuma" ? ": confirme se se aplica a esta contratação." : <>: “{p.evidence.excerpt}”</>}</p>
                </div>
              ))}
              {canRecord ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={busy || count === 0 || governed.processRecordRevision === null} onClick={() => void doRecord()}
                    className="rounded-md bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
                    {busy ? "Registrando…" : `Registrar ${count === 1 ? "1 selecionada" : `${count} selecionadas`} e elaborar minuta`}
                  </button>
                  <button type="button" className={BTN} disabled={busy} onClick={() => change(() => setSelected(Object.fromEntries(items.map((p) => [p.name, true]))))}>Selecionar todas</button>
                  <button type="button" className={BTN} disabled={busy} onClick={() => { reset(); setNotice(null); }}>Descartar propostas</button>
                </div>
              ) : <p className="text-muted-foreground">O registro cabe a gestor(a) do órgão. As propostas acima servem de apoio à conferência.</p>}
              <p className="text-muted-foreground">Texto sugerido por IA: revise antes de registrar. Registrar não aprova, não emite e não altera a etapa.</p>
            </fieldset>
          ) : <p>Nenhuma proposta pendente de conferência.</p>}

          {(() => {
            const pending = new Set(governed.blockingFields.map((f) => f.name));
            const gaps = set.gaps.filter((g) => pending.has(g.name));
            return gaps.length > 0 && (
              <div data-testid={`${kind}-proposals-gaps`}>
                <p className="font-medium">Sem base na fonte ou dependem de decisão ({gaps.length}). Informe em “Complementar informações”:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {gaps.map((g) => <li key={g.name}>{g.question}{g.mention && <span className="text-muted-foreground"> O documento menciona: “{g.mention}”</span>}</li>)}
                </ul>
              </div>
            );
          })()}
        </>
      )}
    </section>
  );
  // Depois da minuta assistida a leitura principal é a própria minuta: as propostas ficam recolhidas, para quem quiser registrá-las nos dados do processo.
  return fromDraft ? (
    <Disclosure id={`${kind}-propostas`} open={open} onToggle={setOpen} title={`Sugestões usadas na minuta (${set.proposals.length})`}
      hint={canRecord ? "Confira o trecho de origem e registre nos dados do processo o que estiver certo." : "Confira o trecho de origem. O registro nos dados do processo cabe à gestão do órgão."}>{panel}</Disclosure>
  ) : panel;
}
