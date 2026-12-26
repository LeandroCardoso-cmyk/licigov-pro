import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import RegisteredFactsPanel from "@/components/registered-facts/RegisteredFactsPanel";
import FieldSectionEditor from "./FieldSectionEditor";
import { liveFacts, plainMessage, sectionPayload, type InstrumentSection, type SectionEdits } from "./instrumentFields";

/**
 * Dados do CONTRATO usados pela minuta contratual e pelo termo de extinção (contratado, vigência, itens, garantia…), com o que o sistema já conhece
 * oferecido ao lado de cada campo. É o MESMO registro do contrato que os termos aditivos e apostilamentos reutilizam: informado uma vez, vale para
 * todos. Gravação pela rota governada existente (gestor, CAS, idempotência); não ativa, não assina e não emite o contrato.
 */
export default function ContractFieldsPanel({ contractId, kind }: { contractId: string; kind: "contrato" | "rescisao" }) {
  const utils = trpc.useUtils();
  const { hasInstitutionalRole } = useOrgRole();
  const canRecord = hasInstitutionalRole("manager");
  const [open, setOpen] = React.useState(false);
  const query = trpc.contractWorkspace.contractFieldsState.useQuery({ contractId, kind }, { enabled: open, retry: false });
  const record = trpc.institutionalTemplates.governed.recordContractFields.useMutation();
  const [edits, setEdits] = React.useState<SectionEdits>({});
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error" | "conflict"; text: string } | null>(null);
  const key = React.useRef<string | null>(null);

  const refresh = async () => {
    await query.refetch();
    void utils.contractWorkspace.contractFieldsState.invalidate({ contractId });
    void utils.contractWorkspace.templateComposition.invalidate({ contractId });
    void utils.contractWorkspace.instrumentFieldsState.invalidate();
  };

  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="text-xs font-medium text-indigo-700 underline dark:text-indigo-300" data-testid={`contract-fields-open-${kind}`}>{kind === "contrato" ? "Dados do contrato para a minuta" : "Dados do contrato para o termo de extinção"}</button>;
  }
  if (query.isLoading) return <p className="text-xs text-muted-foreground">Carregando dados do contrato…</p>;
  if (query.error) return <p role="alert" className="text-xs text-red-700 dark:text-red-300">{plainMessage(query.error.message)}</p>;
  const state = query.data;
  if (!state) return null;
  if (state.status === "UNAVAILABLE") return <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="contract-fields-unavailable">Dados do contrato indisponíveis: {plainMessage(state.reason)}</p>;

  const section = { ...state.contract, fields: state.contract.fields.map((f) => ({ ...f, description: f.label })) } as unknown as InstrumentSection;
  const known = new Set(section.fields.map((f) => f.name));
  const facts = liveFacts(state.facts, [section], { contract: edits }, () => "contract");

  const save = async () => {
    const { fields, errors } = sectionPayload(section, edits);
    if (Object.keys(errors).length) { setNotice({ kind: "error", text: `Corrija ${Object.keys(errors).length} campo(s): ${Object.values(errors)[0]}` }); return; }
    setNotice(null);
    try {
      await record.mutateAsync({ contractId, source: "CONTRACT", catalogVersion: state.catalogVersion, fields, expectedRevision: section.revision, confirm: true, idempotencyKey: (key.current ??= crypto.randomUUID()) });
      key.current = null;
      setEdits({});
      await refresh();
      setNotice({ kind: "ok", text: "Dados do contrato registrados. Recomponha a minuta para usá-los." });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) key.current = null;
      if (err.data?.code === "CONFLICT") setNotice({ kind: "conflict", text: "Estes dados foram alterados em outra tela ou por outra pessoa. Nada foi gravado: recarregue para ver a versão atual e refaça a alteração." });
      else setNotice({ kind: "error", text: plainMessage(err.message) ?? "Não foi possível registrar os dados." });
    }
  };

  return (
    <div className="space-y-2" data-testid={`contract-fields-panel-${kind}`}>
      {state.registered && <RegisteredFactsPanel target={{ kind: state.registered.target, contractId }} view={state.registered} onRecorded={refresh} />}
      <FieldSectionEditor testKey="contract" title="Dados do contrato" note="Informados uma vez e reutilizados pela minuta e por todos os termos deste contrato." section={section} edits={edits} known={known} facts={facts}
        canRecord={canRecord} busy={record.isPending} saveLabel="Registrar dados do contrato" onEdit={(f, v) => { key.current = null; setEdits((p) => ({ ...p, [f.path]: v })); }} onSave={() => void save()} />
      {notice && (
        <div role={notice.kind === "ok" ? "status" : "alert"} className={`text-xs ${notice.kind === "ok" ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}`}>
          <p>{notice.text}</p>
          {notice.kind === "conflict" && <button type="button" onClick={() => { setEdits({}); setNotice(null); void refresh(); }} className="mt-1 underline">Recarregar dados atuais</button>}
        </div>
      )}
    </div>
  );
}
