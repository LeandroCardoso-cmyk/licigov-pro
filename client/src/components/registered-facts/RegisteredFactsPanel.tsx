import React from "react";
import { trpc } from "../../lib/trpc";
import { useOrgRole } from "@/_core/hooks/useOrgRole";
import { plainMessage } from "@/components/contract-workspace/instrumentFields";
import { isChecked, registeredFactsPayload, type RegisteredFactsView } from "@/lib/registeredFacts";

/**
 * Dados JÁ registrados no sistema que o modelo do documento pede de novo: a pessoa confere a origem de cada um e registra todos de uma vez, sem
 * redigitar. Grava pelas rotas governadas existentes (gestor, CAS, idempotência, ledger); divergência é mostrada com os dois valores e nunca vem
 * marcada. Registrar não aprova, não ratifica e não emite nada.
 */
export type RegisteredFactsTarget = { kind: "process"; processId: string } | { kind: "contract_minute" | "contract_extinction"; contractId: string };

export default function RegisteredFactsPanel({ target, view, onRecorded, disabled = false }: { target: RegisteredFactsTarget; view: RegisteredFactsView; onRecorded: () => void | Promise<unknown>; disabled?: boolean }) {
  const { hasInstitutionalRole } = useOrgRole();
  const canRecord = hasInstitutionalRole("manager") && !disabled;
  const recordProcess = trpc.institutionalTemplates.governed.recordProcessFields.useMutation();
  const recordMinute = trpc.institutionalTemplates.governed.recordContractMinuteFields.useMutation();
  const recordExtinction = trpc.institutionalTemplates.governed.recordContractExtinctionFields.useMutation();
  const [chosen, setChosen] = React.useState<Record<string, boolean>>({});
  const [notice, setNotice] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  // Uma chave por TENTATIVA lógica: a repetição após falha de rede reutiliza a mesma (replay); resposta do servidor a descarta.
  const key = React.useRef<string | null>(null);
  const busy = recordProcess.isPending || recordMinute.isPending || recordExtinction.isPending;
  const payload = registeredFactsPayload(view, chosen);
  if (view.suggestions.length === 0 && !notice) return null;

  const submit = async () => {
    if (!payload || view.revision === null) return;
    setNotice(null);
    const base = { source: "PROCESS" as const, catalogVersion: view.catalogVersion, fields: payload.fields, expectedRevision: view.revision, confirm: true as const, idempotencyKey: (key.current ??= crypto.randomUUID()), note: payload.note };
    try {
      if (target.kind === "process") await recordProcess.mutateAsync({ processId: target.processId, ...base });
      else if (target.kind === "contract_minute") await recordMinute.mutateAsync({ contractId: target.contractId, ...base });
      else await recordExtinction.mutateAsync({ contractId: target.contractId, ...base });
      key.current = null;
      setChosen({});
      await onRecorded();
      setNotice({ kind: "ok", text: `${payload.count === 1 ? "1 dado registrado" : `${payload.count} dados registrados`} para uso na minuta.` });
    } catch (e) {
      const err = e as { message?: string; data?: { code?: string } };
      if (err.data?.code) key.current = null;
      if (err.data?.code === "CONFLICT") { setChosen({}); await onRecorded(); }   // a lista mudou: a escolha anterior não vale para ela
      setNotice({ kind: "error", text: err.data?.code === "CONFLICT" ? "Os dados foram alterados em outra tela. Nada foi sobrescrito: confira a lista atualizada e registre de novo." : plainMessage(err.message) ?? "Não foi possível registrar os dados." });
    }
  };

  return (
    <fieldset className="space-y-2 rounded-md border border-indigo-300 p-2 dark:border-indigo-800" data-testid="registered-facts-panel">
      <legend className="px-1 text-xs font-semibold text-foreground">Dados já registrados no sistema</legend>
      {view.suggestions.length > 0 && <p className="text-[11px] text-muted-foreground">A minuta pede estes dados, e eles já constam do sistema ou resultam de valores registrados. Confira e registre de uma vez, sem digitar de novo.</p>}
      <ul className="space-y-1">
        {view.suggestions.map((s) => (
          <li key={s.path} className="text-xs text-foreground" data-testid={`registered-fact-${s.path}`} data-status={s.status}>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={isChecked(s, chosen)} disabled={!canRecord || busy || s.incomplete} onChange={(e) => { key.current = null; setChosen((c) => ({ ...c, [s.path]: e.target.checked })); }} />
              <span className="min-w-0">
                <span className="font-medium">{s.label}:</span> <span className="whitespace-pre-wrap break-words">{s.display}</span>
                <span className="block text-[11px] text-muted-foreground">{s.nature === "CALCULADO" ? "Calculado" : "Origem"}: {s.origin}{s.note ? `. ${s.note}` : ""}</span>
                {s.status === "DIVERGENTE" && <span className="block text-[11px] text-amber-700 dark:text-amber-300">Diverge do que a minuta usa hoje: “{s.registeredDisplay}”. Marque só se quiser trocar.</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {view.suggestions.length > 0 && (canRecord ? (
        <button type="button" disabled={!payload || busy} onClick={() => void submit()} className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
          {busy ? "Registrando…" : payload ? `Registrar ${payload.count === 1 ? "1 dado" : `${payload.count} dados`}` : "Nenhum dado marcado"}
        </button>
      ) : <p className="text-[11px] text-muted-foreground">{disabled ? "O registro não está disponível na situação atual." : "O registro destes dados é feito por gestor(a) do órgão."}</p>)}
      {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-red-700 dark:text-red-300" : "text-green-700 dark:text-green-300"}`}>{notice.text}</p>}
    </fieldset>
  );
}
