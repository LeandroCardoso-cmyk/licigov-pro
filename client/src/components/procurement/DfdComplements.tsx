import React from "react";
import Disclosure from "./Disclosure";
import GovernedFieldsCapture, { type GovernedCapture } from "./GovernedFieldsCapture";
import { dfdPendingSummary } from "./dfdDraftView";

/**
 * LICIGOV-FAST-DFD-FRONTEND-01 — pendências de qualquer documento elaborado pelo modelo (LICIGOV-FAST MINUTA PRIMEIRO) em um bloco compacto: resumo sempre visível; campos sob demanda, pela MESMA captura
 * governada das demais telas. Quando a falta impede a elaboração (BLOCKED no servidor), o bloco já vem aberto. Nada é dispensado aqui:
 * a emissão continua validada no servidor.
 */
const NOTE = "Informe só o que falta: o valor fica no processo e é reutilizado pelos demais documentos. O que já está registrado entra na minuta sem nova digitação. Depois de registrar, recomponha a minuta para incluir os dados.";
const SHOWN = 4;

export default function DfdComplements({ kind = "dfd", processId, governed, gaps, blocked, onRecorded, target = {}, disabled = false }: {
  kind?: string; processId: string; governed: GovernedCapture | null;
  gaps: { readonly missingValues: readonly string[]; readonly pendingDecisions: readonly string[]; readonly missingTableCells: readonly string[]; readonly draftFacts?: readonly { readonly variable: string; readonly label: string; readonly origin: string }[] } | null;
  blocked: boolean; onRecorded: () => void | Promise<unknown>;
  /** Registro próprio do contrato, quando os dados não são do processo. */
  target?: { readonly extinctionContractId?: string; readonly minuteContractId?: string };
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(blocked);
  // Aberto por bloqueio, permanece aberto até a pessoa recolher (não some no meio do preenchimento).
  React.useEffect(() => { if (blocked) setOpen(true); }, [blocked]);
  const p = dfdPendingSummary(governed?.blockingFields ?? [], gaps, governed?.elsewhere);
  if (p.total === 0) return null;
  const reused = gaps?.draftFacts ?? [];
  const names = [...p.fields, ...p.elsewhere.map((e) => e.label)];
  return (
    <div data-testid={`${kind}-complements`} data-total={p.total}>
      <Disclosure
        id={`${kind}-complementos`} open={open} onToggle={setOpen}
        title={`${blocked ? "Informar o que falta para elaborar" : "Complementar informações"} (${p.total} ${p.total === 1 ? "pendente" : "pendentes"})`}
        hint={<>
          {names.slice(0, SHOWN).join("; ")}{names.length > SHOWN ? ` e mais ${names.length - SHOWN}` : ""}.{" "}
          {blocked ? "Há dado que impede elaborar a minuta. As demais pendências são contadas depois dele." : "Não impede elaborar, ler ou exportar a minuta: o que faltar aparece como [REVISAR]. A emissão oficial exige resolvê-las."}
        </>}
      >
        {reused.length > 0 && (
          <p className="text-xs text-muted-foreground" data-testid={`${kind}-draft-facts`}>
            Já entrou na minuta, vindo de outros registros do processo: {reused.map((f) => `${f.label} (${f.origin})`).join("; ")}. Falta só registrar no documento antes de emitir.
          </p>
        )}
        {[...new Set(p.elsewhere.map((e) => e.where))].map((where) => (
          <p key={where ?? ""} className="text-xs text-muted-foreground">{where ?? "Sem campo nesta tela"}: {p.elsewhere.filter((e) => e.where === where).map((e) => e.label).join("; ")}.</p>
        ))}
        {governed && governed.blockingFields.length > 0 && <GovernedFieldsCapture processId={processId} governed={governed} onRecorded={onRecorded} testId={`bound-template-capture-${kind}`} note={Object.keys(target).length > 0 ? undefined : NOTE} disabled={disabled} {...target} />}
      </Disclosure>
    </div>
  );
}
