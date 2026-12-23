import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import PrepFieldControl from "../procurement/PrepFieldControl";
import { toFormValue } from "@/lib/editalPreparation";
import {
  hasChanges, isHumanEditOverwrite, plainMessage, liveFacts, missingNow, sectionPayload, visibility,
  type FormValue, type InstrumentField, type InstrumentSection, type SectionEdits,
} from "./instrumentFields";

/**
 * CONTRACTUAL-READINESS-01 (complemento) — dados de UM termo (aditivo OU apostilamento) no Contract Workspace, sem chamada técnica.
 *
 *  - Campos do MESMO modelo que compõe o termo (o servidor resolve o vínculo); só os do tipo do instrumento; condicionais aparecem quando a
 *    cláusula correspondente é marcada. Dados que o sistema já conhece (contrato, termo) aparecem só para leitura — nunca redigitados.
 *  - Duas seções com registro e revisão próprios: "Dados deste termo" (registro do instrumento) e "Dados do contrato" (valem para todos os
 *    termos). Gravação pelas procedures governadas existentes (CAS, idempotência, RBAC); conflito de revisão ⇒ recarregar, nunca sobrescrever.
 *  - Compor / recompor a minuta pela rota existente; edição manual na minuta só é substituída com confirmação explícita (fica no histórico).
 *  - Valores antigos registrados no PROCESSO não são copiados: a tela avisa quais campos precisam ser registrados aqui.
 * Registrar dados ≠ aprovar, formalizar ou assinar o termo.
 */
type Kind = "aditivo" | "apostilamento";
const SECTION_KEYS = ["instrument", "contract"] as const;
const KIND_LABEL: Record<Kind, string> = { aditivo: "termo aditivo", apostilamento: "apostilamento" };

export default function InstrumentFieldsPanel({ contractId, kind, instrumentId, defaultOpen = false }: { contractId: string; kind: Kind; instrumentId: string; defaultOpen?: boolean }) {
  const utils = trpc.useUtils();
  const [open, setOpen] = React.useState(defaultOpen);
  const { hasRole, hasInstitutionalRole } = useOrgRole();
  // Registrar dados é ato institucional (vínculo real); compor a minuta não (piso operador).
  const canRecord = hasInstitutionalRole("manager");
  const canCompose = hasRole("operator");
  const pin = kind === "aditivo" ? { addendumId: instrumentId } : { apostilleId: instrumentId };
  const query = trpc.contractWorkspace.instrumentFieldsState.useQuery({ contractId, ...pin }, { enabled: open });
  const [edits, setEdits] = React.useState<Record<string, SectionEdits>>({});
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error" | "conflict"; text: string } | null>(null);
  const [needsReplaceConfirm, setNeedsReplaceConfirm] = React.useState(false);
  // Uma chave por TENTATIVA lógica de cada gravação (retry após falha de rede reutiliza; sucesso ou recusa do servidor descartam).
  const keys = React.useRef<Record<string, string>>({});
  const recordInstrument = trpc.institutionalTemplates.governed.recordInstrumentFields.useMutation();
  const recordContract = trpc.institutionalTemplates.governed.recordContractFields.useMutation();
  const compose = trpc.institutionalTemplates.compose.generate.useMutation();

  // Dados do CONTRATO são compartilhados por todos os termos: todos os painéis abertos recarregam (revisão atual, sem conflito evitável).
  const refresh = async () => {
    setNeedsReplaceConfirm(false);
    await query.refetch();
    void utils.contractWorkspace.instrumentFieldsState.invalidate();
    void utils.contractWorkspace.addendumComposedTerm.invalidate();
    void utils.contractWorkspace.apostilleComposedTerm.invalidate();
  };

  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="text-[11px] font-medium text-indigo-700 underline dark:text-indigo-300">Dados do {KIND_LABEL[kind]}</button>;
  }
  if (query.isLoading) return <p className="text-[11px] text-muted-foreground">Carregando dados do {KIND_LABEL[kind]}…</p>;
  if (query.error) return <p role="alert" className="text-[11px] text-red-700 dark:text-red-300">{query.error.message}</p>;
  const state = query.data;
  if (!state) return null;
  if (state.status === "UNAVAILABLE") {
    return <p className="w-96 text-left text-[11px] text-amber-700 dark:text-amber-300" data-testid="instrument-fields-unavailable">Modelo do {KIND_LABEL[kind]} indisponível: {plainMessage(state.reason)}</p>;
  }

  // Rótulo operacional também como nome acessível do controle (o descritor técnico pode vir vazio nos catálogos dos termos).
  const asSection = (s: typeof state.sections.instrument): InstrumentSection =>
    ({ ...s, fields: s.fields.map((f) => ({ ...f, description: f.label })) }) as unknown as InstrumentSection;
  const sections: Record<(typeof SECTION_KEYS)[number], InstrumentSection> = { instrument: asSection(state.sections.instrument), contract: asSection(state.sections.contract) };
  const known = new Set([...sections.instrument.fields, ...sections.contract.fields].map((f) => f.name));
  const facts = liveFacts(state.facts, SECTION_KEYS.map((k) => sections[k]), edits, (i) => SECTION_KEYS[i]);
  const onEdit = (key: string, f: InstrumentField, v: FormValue) => setEdits((p) => ({ ...p, [key]: { ...(p[key] ?? {}), [f.path]: v } }));

  const save = async (key: (typeof SECTION_KEYS)[number]) => {
    const section = sections[key];
    const { fields, errors } = sectionPayload(section, edits[key] ?? {});
    if (Object.keys(errors).length) { setNotice({ kind: "error", text: `Corrija ${Object.keys(errors).length} campo(s): ${Object.values(errors)[0]}` }); return; }
    const idempotencyKey = (keys.current[key] ??= crypto.randomUUID());
    const base = { confirm: true as const, idempotencyKey, catalogVersion: state.catalogVersion, fields, expectedRevision: section.revision };
    setNotice(null);
    try {
      if (key === "instrument") await recordInstrument.mutateAsync({ ...base, contractId, ...pin, source: "PROCESS" });
      else await recordContract.mutateAsync({ ...base, contractId, source: "CONTRACT" });
      delete keys.current[key];
      setEdits((p) => ({ ...p, [key]: {} }));
      await refresh();
      setNotice({ kind: "ok", text: key === "instrument" ? `Dados do ${KIND_LABEL[kind]} registrados.` : "Dados do contrato registrados." });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      // Recusa do servidor ⇒ nova tentativa lógica (nova chave); falha de rede/resposta perdida ⇒ o retry reutiliza a MESMA chave (replay).
      if (err.data?.code) delete keys.current[key];
      if (err.data?.code === "CONFLICT") {
        setNotice({ kind: "conflict", text: "Estes dados foram alterados em outra tela ou por outra pessoa depois que você os abriu. Nada foi gravado: recarregue para ver a versão atual e refaça a alteração." });
      } else setNotice({ kind: "error", text: err.message ?? "Não foi possível registrar os dados." });
    }
  };

  const doCompose = async (confirmReplace: boolean) => {
    setNotice(null);
    try {
      const r = await compose.mutateAsync({
        processId: state.instrument.processId, documentKind: kind, documentType: kind, scope: {},
        title: `${kind === "aditivo" ? "Termo Aditivo" : "Termo de Apostilamento"} nº ${state.instrument.sequence} — ${state.instrument.contractNumber}`,
        subjects: { contractId, ...pin, ...(state.draftLegalOpinionId ? { legalOpinionId: state.draftLegalOpinionId } : {}) },
        ...(state.draft ? { recompose: { expectedContentHash: state.draft.contentHash, ...(confirmReplace ? { confirmReplace: true } : {}) } } : {}),
      });
      setNeedsReplaceConfirm(false);
      await refresh();
      setNotice({ kind: "ok", text: r.replayed ? "A minuta já corresponde aos dados registrados." : state.draft ? "Minuta recomposta com os dados atuais; a versão anterior fica no histórico." : "Minuta composta." });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (isHumanEditOverwrite(err.message)) { setNeedsReplaceConfirm(true); return; }
      if (err.data?.code === "CONFLICT") {
        await refresh();
        setNotice({ kind: "error", text: "A minuta mudou desde que você abriu esta tela. Os dados foram recarregados: confira e tente de novo." });
        return;
      }
      setNotice({ kind: "error", text: plainMessage(err.message) ?? "Não foi possível compor a minuta." });
    }
  };

  const renderSection = (key: (typeof SECTION_KEYS)[number], title: string, note: string) => {
    const section = sections[key];
    if (section.fields.length === 0) return null;
    const e = edits[key] ?? {};
    const shown = [...section.fields].sort((a, b) => Number(b.clauseSwitch) - Number(a.clauseSwitch)).filter((f) => visibility(f, known, facts) === "SHOWN");
    const missing = missingNow(section, e, known, facts);
    const busy = key === "instrument" ? recordInstrument.isPending : recordContract.isPending;
    return (
      <fieldset className="space-y-2 rounded-md border border-border p-2" data-testid={`instrument-section-${key}`}>
        <legend className="px-1 text-[11px] font-semibold text-foreground">{title}</legend>
        <p className="text-[11px] text-muted-foreground">{note}</p>
        {missing.length > 0 && <p className="text-[11px] text-amber-700 dark:text-amber-300" data-testid={`instrument-missing-${key}`}>Falta(m) {missing.length}: {missing.slice(0, 4).map((f) => f.label).join("; ")}{missing.length > 4 ? "…" : ""}</p>}
        {shown.map((f) => (
          <label key={f.path} className="block text-[11px] text-foreground">
            <span className="font-medium">{f.label}{f.required ? " *" : ""}</span>
            {f.hint && <span className="block text-muted-foreground">Exigido quando: {f.hint}</span>}
            <PrepFieldControl field={f} value={Object.prototype.hasOwnProperty.call(e, f.path) ? e[f.path] : toFormValue(f, f.currentValue)} disabled={!canRecord || busy} onChange={(v) => onEdit(key, f, v)} />
          </label>
        ))}
        {canRecord ? (
          <button type="button" disabled={busy || !hasChanges(section, e)} onClick={() => void save(key)}
            className="w-full rounded-md bg-indigo-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-indigo-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
            {busy ? "Registrando…" : key === "instrument" ? `Registrar dados do ${KIND_LABEL[kind]}` : "Registrar dados do contrato"}
          </button>
        ) : <p className="text-[11px] text-muted-foreground">O registro destes dados é feito por gestor(a) do órgão.</p>}
      </fieldset>
    );
  };

  const draftStale = !!state.draft && state.review?.status === "BLOCKED";
  return (
    <div className="mt-1 w-96 space-y-2 rounded-md border border-border p-2 text-left text-[11px]" data-testid="instrument-fields-panel">
      {state.canonical.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-2 text-muted-foreground" data-testid="instrument-canonical">
          {state.canonical.map((c) => <React.Fragment key={c.label}><dt>{c.label}</dt><dd className="text-foreground">{c.value}</dd></React.Fragment>)}
        </dl>
      )}
      {state.legacyProcessFields.length > 0 && (
        <p className="text-amber-700 dark:text-amber-300" data-testid="instrument-legacy">
          Há dados deste tipo registrados no processo antes do registro por termo ({state.legacyProcessFields.slice(0, 3).join("; ")}{state.legacyProcessFields.length > 3 ? "…" : ""}). Eles não são usados nem copiados: registre aqui os dados deste {KIND_LABEL[kind]}.
        </p>
      )}
      {renderSection("instrument", `Dados deste ${KIND_LABEL[kind]}`, `Valem só para o ${KIND_LABEL[kind]} nº ${state.instrument.sequence}.`)}
      {renderSection("contract", "Dados do contrato", "Informados uma vez e reutilizados por todos os termos deste contrato.")}
      {draftStale && (
        <p className="text-amber-700 dark:text-amber-300" data-testid="instrument-draft-stale">
          A minuta atual não corresponde aos dados registrados ou tem pendências ({state.review!.issues.slice(0, 2).map((i) => plainMessage(i.message)).join("; ") || `${state.review!.unresolvedMarkers} trecho(s) a revisar`}). Ela continua preservada no histórico; recomponha para usar os dados atuais.
        </p>
      )}
      {canCompose && (
        <button type="button" disabled={compose.isPending} onClick={() => void doCompose(false)}
          className="w-full rounded-md border border-indigo-400 px-3 py-1.5 text-[11px] font-medium text-indigo-800 hover:bg-indigo-50 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground dark:text-indigo-200 dark:hover:bg-indigo-950">
          {compose.isPending ? "Compondo…" : state.draft ? "Recompor a minuta com os dados registrados" : "Compor a minuta com os dados registrados"}
        </button>
      )}
      {needsReplaceConfirm && (
        <div role="alert" className="space-y-1 rounded-md border border-amber-400 p-2 text-amber-800 dark:text-amber-200">
          <p>A minuta tem edições manuais. Recompor substitui o texto atual — ele fica preservado no histórico.</p>
          <button type="button" disabled={compose.isPending} onClick={() => void doCompose(true)} className="rounded-md bg-amber-600 px-3 py-1 font-medium text-white hover:bg-amber-700">Recompor substituindo as edições manuais</button>
        </div>
      )}
      {notice && (
        <div role={notice.kind === "ok" ? "status" : "alert"} className={notice.kind === "ok" ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}>
          <p>{notice.text}</p>
          {notice.kind === "conflict" && <button type="button" onClick={() => { setEdits({}); setNotice(null); void refresh(); }} className="mt-1 underline">Recarregar dados atuais</button>}
        </div>
      )}
      <p className="text-muted-foreground">Registrar dados e compor a minuta não aprova, não formaliza e não assina o termo.</p>
    </div>
  );
}
