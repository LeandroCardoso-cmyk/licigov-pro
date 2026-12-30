import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import Disclosure from "./Disclosure";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";
import { blockingFieldWrites } from "@/lib/directInstructionComposition";
import { TableEditor, type GovernedCapture } from "./GovernedFieldsCapture";
import { useSubjectScope } from "./contractingSubjectScope";
import { shortFieldLabel } from "./dfdDraftView";
import { EVIDENCE_LABEL, PROPOSAL_KIND_LABEL, acceptedContextValues, acceptedEdits, applicableProposals, sameSource, type DfdProposalSet } from "./dfdProposalView";

/**
 * LICIGOV-FAST-DFD-AI-BRIDGE-01 — a IA lê o documento importado e os dados do processo e PROPÕE os campos que faltam no DFD (e, desde a LICIGOV-FAST-PROCUREMENT-01, no ETP e no TR). Nada é marcado nem
 * gravado sozinho: a pessoa confere a evidência, ajusta, seleciona e registra pela rota governada existente (gestor); depois a minuta é
 * composta pelo motor comum. O que não tem base na fonte continua como pergunta.
 */
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `dfp-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const SOURCE_CHANGED = "A fonte (documento importado ou dado do processo) mudou depois da proposta, que foi descartada. Confira os dados do processo e gere as propostas de novo.";
const BTN = "rounded-md border border-input px-2 py-1 text-xs font-medium hover:bg-accent disabled:pointer-events-none disabled:text-muted-foreground";

/** MINUTA-REUSE-01 — a Pesquisa de Preços usa o mesmo painel. O Edital consome o que foi registrado no TR e no processo. */
export type ProposalPanelKind = "dfd" | "etp" | "tr" | "pesquisa_precos";
const KIND_LABEL: Readonly<Record<ProposalPanelKind, string>> = { dfd: "DFD", etp: "ETP", tr: "TR", pesquisa_precos: "Relatório de Pesquisa de Preços" };
const NO_CONTEXT: NonNullable<GovernedCapture["contextFields"]> = [];

export default function DfdAssistedProposals({ kind = "dfd", processId, governed, onRecorded, onCompose, initial = null, provided = null, viaAssistedDraft = false }: {
  /** Documento em elaboração (LICIGOV-FAST-PROCUREMENT-01: o mesmo painel serve DFD, ETP e TR). */
  kind?: ProposalPanelKind; processId: string; governed: GovernedCapture;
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
  const { hasInstitutionalRole } = useOrgRole();
  const canGovern = hasInstitutionalRole("manager");
  /** Unidade requisitante e parâmetros do TR: a mesma alçada das telas em que já são registrados. */
  const canContext = hasInstitutionalRole("operator");
  const propose = trpc.procurementProcess.proposeDocumentFields.useMutation();
  const record = trpc.institutionalTemplates.governed.recordProcessFields.useMutation();
  const recordContext = trpc.procurementProcess.recordContextProposals.useMutation();
  const contextFields = governed.contextFields ?? NO_CONTEXT;
  const contextNames = new Set(contextFields.map((f) => f.name));
  const canRecord = (name: string) => (contextNames.has(name) ? canContext : canGovern);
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

  const items = set ? applicableProposals(set, [...contextFields, ...governed.blockingFields]) : [];
  const contextValues = acceptedContextValues(items, contextFields, selected, values);
  const accepted = acceptedEdits(items, governed.blockingFields, selected, values);
  const count = accepted.fields.length + Object.keys(contextValues).length;

  const doRecord = async () => {
    if (!set || count === 0 || (accepted.fields.length > 0 && governed.processRecordRevision === null)) return;
    setNotice(null);
    setBusy(true);
    try {
      const staging = set.source ? (await utils.ingestion.getDocumentIntake.fetch(sx({ procurementProcessId: processId, kind: set.source.documentKind ?? "dfd" }), { staleTime: 0 })).staging : null;
      if (!sameSource(set, staging)) {
        reset();
        setNotice({ kind: "error", text: SOURCE_CHANGED });
        return;
      }
      if (Object.keys(contextValues).length > 0) await recordContext.mutateAsync({ processId, proposalKey: set.proposalKey, catalogVersion: governed.catalogVersion, values: contextValues });
      // O mesmo fato aparece em “Unidade requisitante”, nos parâmetros do TR e na revisão do processo.
      if (Object.keys(contextValues).length > 0) { const q = utils.procurementProcess; void q.requestingUnit.invalidate({ processId }); void q.trStructuredParams.invalidate({ processId }); void q.processReview.invalidate({ processId }); }
      let rev = governed.processRecordRevision ?? 0;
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
    <section aria-label={`Propostas da IA para o ${KIND_LABEL[kind]}`} data-testid={`${kind}-proposals`} className="space-y-2 rounded-lg border border-border p-3 text-xs text-foreground">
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
              {items.map((p) => { const field = governed.blockingFields.find((f) => f.name === p.name); return (
                <div key={p.name} data-proposal={p.name} data-kind={p.kind} className="rounded-md border border-border p-2">
                  <label className="flex items-start gap-2 font-medium">
                    <input type="checkbox" className="mt-0.5" checked={selected[p.name] === true} disabled={!canRecord(p.name) || busy}
                      onChange={(e) => { const on = e.target.checked; change(() => setSelected((s) => ({ ...s, [p.name]: on }))); }} />
                    <span>{shortFieldLabel(p.label)} <span className="font-normal text-muted-foreground">· {PROPOSAL_KIND_LABEL[p.kind]}</span></span>
                  </label>
                  {field?.type === "table" ? (
                    <div className="mt-1 space-y-1">
                      <p className="rounded-md bg-muted p-2">{p.value}</p>
                      <p className="text-muted-foreground">O modelo pede um quadro. Use o texto acima como apoio e preencha as linhas que se aplicam.</p>
                      <TableEditor field={field} value={values[p.name]} disabled={!canRecord(p.name) || busy} onChange={(v) => change(() => setValues((s) => ({ ...s, [p.name]: v })))} />
                    </div>
                  ) : field?.type === "date" ? (
                    <input type="date" aria-label={shortFieldLabel(p.label)} value={values[p.name] ?? p.value} disabled={!canRecord(p.name) || busy}
                      onChange={(e) => { const v = e.target.value; change(() => setValues((s) => ({ ...s, [p.name]: v }))); }}
                      className="mt-1 rounded-md border border-input bg-background px-2 py-1.5" />
                  ) : (
                    <textarea aria-label={shortFieldLabel(p.label)} rows={p.kind === "fato_extraido" ? 1 : 3} value={values[p.name] ?? p.value} disabled={!canRecord(p.name) || busy}
                      onChange={(e) => { const v = e.target.value; change(() => setValues((s) => ({ ...s, [p.name]: v }))); }}
                      className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1.5" />
                  )}
                  <p className="mt-1 text-muted-foreground">{EVIDENCE_LABEL[p.evidence.origin]}{p.evidence.origin === "nenhuma" ? ": confirme se se aplica a esta contratação." : <>: “{p.evidence.excerpt}”</>}</p>
                </div>
              ); })}
              {items.some((p) => canRecord(p.name)) ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={busy || count === 0 || (accepted.fields.length > 0 && governed.processRecordRevision === null)} onClick={() => void doRecord()}
                    className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
                    {busy ? "Registrando…" : `Registrar ${count === 1 ? "1 selecionada" : `${count} selecionadas`} e elaborar minuta`}
                  </button>
                  <button type="button" className={BTN} disabled={busy} onClick={() => change(() => setSelected(Object.fromEntries(items.filter((p) => canRecord(p.name)).map((p) => [p.name, true]))))}>Selecionar todas</button>
                  <button type="button" className={BTN} disabled={busy} onClick={() => { reset(); setNotice(null); }}>Descartar propostas</button>
                </div>
              ) : null}
              {items.some((p) => !canRecord(p.name)) && <p className="text-muted-foreground">{items.some((p) => canRecord(p.name)) ? "O registro das propostas sem seleção disponível cabe a gestor(a) do órgão." : "O registro cabe a gestor(a) do órgão. As propostas acima servem de apoio à conferência."}</p>}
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
      hint={canGovern || items.some((p) => canRecord(p.name)) ? "Confira o trecho de origem e registre nos dados do processo o que estiver certo." : "Confira o trecho de origem. O registro nos dados do processo cabe à gestão do órgão."}>{panel}</Disclosure>
  ) : panel;
}
