import React from "react";
import DocumentMarkdownView from "@/components/documents/DocumentMarkdownView";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import Disclosure from "../procurement/Disclosure";
import DraftSnapshotExportDialog from "../procurement/DraftSnapshotExportDialog";
import { ContractingSubjectProvider } from "../procurement/contractingSubjectScope";
import FieldSectionEditor from "./FieldSectionEditor";
import {
  isHumanEditOverwrite, plainMessage, liveFacts, sectionPayload,
  type FormValue, type InstrumentField, type InstrumentSection, type SectionEdits,
} from "./instrumentFields";

/**
 * CONTRACTUAL-READINESS-01 (complemento) — dados de UM termo (aditivo OU apostilamento) no Contract Workspace, sem chamada técnica.
 *
 *  - Campos do MESMO modelo que compõe o termo (o servidor resolve o vínculo); só os do tipo do instrumento; condicionais aparecem quando a
 *    cláusula correspondente é marcada. Dados que o sistema já conhece (contrato, termo) aparecem só para leitura — nunca redigitados.
 *  - Duas seções com registro e revisão próprios: "Dados deste termo" (registro do instrumento) e "Dados do contrato" (valem para todos os
 *    termos). Gravação pelas procedures governadas existentes (CAS, idempotência, RBAC); conflito de revisão ⇒ recarregar, nunca sobrescrever.
 *  - O que o contrato, o próprio termo e os instrumentos formalizados já dizem aparece junto do campo, com a origem, para conferir e usar.
 *  - Compor / recompor a minuta pela rota existente; edição manual na minuta só é substituída com confirmação explícita (fica no histórico).
 *  - Valores antigos registrados no PROCESSO não são copiados: a tela avisa quais campos precisam ser registrados aqui.
 *  - LICIGOV-FAST MINUTA PRIMEIRO: elaborar vem antes; a minuta aparece na própria tela e os dados a completar ficam recolhidos, com a contagem.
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
  const [exportOpen, setExportOpen] = React.useState(false);
  const [sectionOpen, setSectionOpen] = React.useState<Partial<Record<(typeof SECTION_KEYS)[number], boolean>>>({});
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
    return <button type="button" onClick={() => setOpen(true)} className="text-[11px] font-medium text-indigo-700 underline dark:text-indigo-300">Minuta do {KIND_LABEL[kind]}</button>;
  }
  if (query.isLoading) return <p className="text-[11px] text-muted-foreground">Carregando dados do {KIND_LABEL[kind]}…</p>;
  if (query.error) return <p role="alert" className="text-[11px] text-red-700 dark:text-red-300">{query.error.message}</p>;
  const state = query.data;
  if (!state) return null;
  if (state.status === "UNAVAILABLE") {
    return <p className="max-w-2xl text-left text-[11px] text-amber-700 dark:text-amber-300" data-testid="instrument-fields-unavailable">Modelo do {KIND_LABEL[kind]} indisponível: {plainMessage(state.reason)}</p>;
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
      setNotice({ kind: "ok", text: r.replayed ? "A minuta já corresponde aos dados registrados." : state.draft ? "Minuta recomposta com os dados atuais; a versão anterior fica no histórico." : "Minuta elaborada pelo modelo. Revise as pendências marcadas com [REVISAR]." });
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

  const renderSection = (key: (typeof SECTION_KEYS)[number], title: string, note: string) => sections[key].fields.length > 0 && (
    <Disclosure id={`${kind}-${instrumentId}-${key}`} open={sectionOpen[key] ?? sections[key].fields.some((f) => f.suggestion?.status === "DIVERGENTE")} onToggle={(o) => setSectionOpen((p) => ({ ...p, [key]: o }))}
      title={`${title} (${sections[key].pendingRequired} ${sections[key].pendingRequired === 1 ? "pendente" : "pendentes"})`} hint="Não impede elaborar a minuta: o que faltar sai como [REVISAR].">
      <FieldSectionEditor testKey={key} title={title} note={note} section={sections[key]} edits={edits[key] ?? {}} known={known} facts={facts} canRecord={canRecord}
        busy={key === "instrument" ? recordInstrument.isPending : recordContract.isPending}
        saveLabel={key === "instrument" ? `Registrar dados do ${KIND_LABEL[kind]}` : "Registrar dados do contrato"}
        onEdit={(f, v) => onEdit(key, f, v)} onSave={() => void save(key)} />
    </Disclosure>
  );

  // Lacuna ou dado reaproveitado na primeira minuta já aparece no texto e na contagem; aqui só o que impede usar a versão atual (dados mudaram, versão divergente…).
  const staleIssues = state.draft && state.review?.status === "BLOCKED" ? state.review.issues.filter((i) => !/^DRAFT_GAP_|^DRAFT_FACT_NOT_REGISTERED$|^UNRESOLVED_MARKERS$/.test(i.code)) : [];
  return (
    <div className="mt-1 w-full max-w-2xl space-y-2 rounded-md border border-border p-2 text-left text-[11px]" data-testid="instrument-fields-panel">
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
      {staleIssues.length > 0 && (
        <p className="text-amber-700 dark:text-amber-300" data-testid="instrument-draft-stale">
          A minuta atual não corresponde aos dados registrados ({staleIssues.slice(0, 2).map((i) => plainMessage(i.message)).join("; ")}). Ela continua preservada no histórico; recomponha para usar os dados atuais.
        </p>
      )}
      {canCompose && (
        <button type="button" disabled={compose.isPending} onClick={() => void doCompose(false)}
          className="w-full rounded-md bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
          {compose.isPending ? "Elaborando…" : state.draft ? "Recompor a minuta com os dados atuais" : "Elaborar a minuta pelo modelo"}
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
      {state.draft && (
        <div className="space-y-1 rounded-md border border-border p-2" data-testid="instrument-draft">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground">{state.draft.title}{state.review && state.review.unresolvedMarkers > 0 ? ` · ${state.review.unresolvedMarkers} pendência(s) [REVISAR]` : ""}</p>
            <button type="button" onClick={() => setExportOpen(true)} className="rounded-md border border-border px-2 py-1 font-medium hover:bg-accent">Exportar PDF/DOCX</button>
          </div>
          <div className="max-h-[32rem] overflow-auto rounded-md border border-border p-3"><DocumentMarkdownView content={state.draft.content} ariaLabel="Minuta do termo" /></div>
        </div>
      )}
      {renderSection("instrument", `Dados deste ${KIND_LABEL[kind]}`, `Valem só para o ${KIND_LABEL[kind]} nº ${state.instrument.sequence}.`)}
      {renderSection("contract", "Dados do contrato", "Informados uma vez e reutilizados por todos os termos deste contrato.")}
      {exportOpen && state.draft && (
        <ContractingSubjectProvider kind={state.draft.subjectKind}>
          <DraftSnapshotExportDialog processId={state.draft.processId} kind={kind} subject={`contract:${contractId}:${kind === "aditivo" ? "addendum" : "apostille"}:${instrumentId}`} open onOpenChange={(o) => { if (!o) setExportOpen(false); }} />
        </ContractingSubjectProvider>
      )}
      <p className="text-muted-foreground">Registrar dados e compor a minuta não aprova, não formaliza e não assina o termo.</p>
    </div>
  );
}
