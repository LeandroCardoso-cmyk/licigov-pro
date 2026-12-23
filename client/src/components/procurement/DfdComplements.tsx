import React from "react";
import Disclosure from "./Disclosure";
import GovernedFieldsCapture, { type GovernedCapture } from "./GovernedFieldsCapture";
import { dfdPendingSummary } from "./dfdDraftView";

/**
 * LICIGOV-FAST-DFD-FRONTEND-01 — pendências do DFD em um bloco compacto: resumo sempre visível; campos sob demanda, pela MESMA captura
 * governada das demais telas. Quando a falta impede a elaboração (BLOCKED no servidor), o bloco já vem aberto. Nada é dispensado aqui:
 * a emissão continua validada no servidor.
 */
const NOTE = "Informe só o que falta: o valor fica no processo e é reutilizado pelos demais documentos. O que já está registrado entra na minuta sem nova digitação. Depois de registrar, recomponha a minuta para incluir os dados.";
const SHOWN = 4;

export default function DfdComplements({ processId, governed, gaps, blocked, onRecorded }: {
  processId: string; governed: GovernedCapture | null;
  gaps: { readonly missingValues: readonly string[]; readonly pendingDecisions: readonly string[]; readonly missingTableCells: readonly string[] } | null;
  blocked: boolean; onRecorded: () => void | Promise<unknown>;
}) {
  const [open, setOpen] = React.useState(blocked);
  // Aberto por bloqueio, permanece aberto até a pessoa recolher (não some no meio do preenchimento).
  React.useEffect(() => { if (blocked) setOpen(true); }, [blocked]);
  const p = dfdPendingSummary(governed?.blockingFields ?? [], gaps);
  if (p.total === 0) return null;
  const names = [...p.fields, ...p.elsewhere];
  return (
    <div data-testid="dfd-complements" data-total={p.total}>
      <Disclosure
        id="dfd-complementos" open={open} onToggle={setOpen}
        title={`Complementar informações (${p.total} ${p.total === 1 ? "pendente" : "pendentes"})`}
        hint={<>
          {names.slice(0, SHOWN).join("; ")}{names.length > SHOWN ? ` e mais ${names.length - SHOWN}` : ""}.{" "}
          {blocked ? "Há dado que impede elaborar a minuta." : "Não impede elaborar, ler ou exportar a minuta: o que faltar aparece como [REVISAR]. A emissão oficial exige resolvê-las."}
        </>}
      >
        {p.elsewhere.length > 0 && <p className="text-xs text-muted-foreground">Sem campo nesta tela: {p.elsewhere.join("; ")}.</p>}
        {governed && <GovernedFieldsCapture processId={processId} governed={governed} onRecorded={onRecorded} testId="bound-template-capture-dfd" note={NOTE} />}
      </Disclosure>
    </div>
  );
}
