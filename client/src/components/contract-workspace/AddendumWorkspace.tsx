import React from "react";
import { trpc } from "../../lib/trpc";
import { useIdempotencyKey } from "@/hooks/useIdempotencyKey";
import { ADDENDUM_TYPE_LABELS } from "./labels";
import ExternalLegalOpinionCard from "../direct-procurement/ExternalLegalOpinionCard";
import ComposedTermAdoption from "./ComposedTermAdoption";
import InstrumentFieldsPanel from "./InstrumentFieldsPanel";

/**
 * AddendumWorkspace — REAL (tRPC).
 *
 * Termos aditivos (prazo/valor/quantitativo/qualitativo). Fluxo: solicitar → justificar → minuta (termo gerado) →
 * parecer jurídico (quando exigido: valor/quantitativo) → FORMALIZAÇÃO (registro do termo assinado). PROMPT 08 / D-2:
 * criar/editar/exportar a minuta NÃO altera o contrato; vigência, valores e alertas só mudam na formalização.
 */

export interface AddendumWorkspaceProps {
  /** OPERATIONAL-READINESS-02 (C4) — elegibilidade calculada pelo servidor com a MESMA guarda do backend (ausente ⇒ comportamento anterior). */
  eligibility?: { eligible: boolean; reason: string | null };
  contractId: string;
  addenda?: Array<{ id: string; addendumType: string; sequence: number; justification: string; newValue: number; newTerm: string; status: string; requestOrigin?: string; documentReference?: string }>;
  /** Vigência acompanhada hoje (derivada do Centro de Operações); mostrada para a pessoa saber o que o aditivo de prazo vai mover. */
  currentEndDate?: string | null;
}

const TYPES: Array<"prazo" | "valor" | "quantitativo" | "qualitativo"> = ["prazo", "valor", "quantitativo", "qualitativo"];
type Origin = "contract_workspace" | "institutional_request" | "documento_externo" | "solicitacao_manual";
const ORIGINS: Array<{ value: Origin; label: string }> = [
  { value: "contract_workspace", label: "Contract Workspace" },
  { value: "institutional_request", label: "Institutional Request" },
  { value: "documento_externo", label: "Documento Externo" },
  { value: "solicitacao_manual", label: "Solicitação Manual" },
];
const ORIGIN_LABELS: Record<string, string> = Object.fromEntries(ORIGINS.map((o) => [o.value, o.label]));

const ADDENDUM_STATUS_LABELS: Record<string, string> = {
  solicitado: "Solicitado", justificado: "Justificado", minuta: "Minuta (sem efeito)",
  aguardando_parecer: "Aguardando parecer (sem efeito)", finalizado: "Formalizado",
};

/**
 * PROMPT 08 / D-2 — registro da formalização: data de assinatura + referência do termo assinado (+ parecer, quando exigido).
 * O texto do botão corresponde exatamente à ação; o sistema não assina nem presume assinatura.
 */
const CONCLUSION_LABELS: Record<string, string> = { favoravel: "favorável", com_ressalvas: "com ressalvas", desfavoravel: "desfavorável" };

/** PROMPT 16 — valor do seletor que indica o parecer EXTERNO registrado (nunca enviado ao servidor como id de solicitação). */
const EXTERNAL_OPTION = "__external__";

function FormalizeAddendumForm({ contractId, addendum }: { contractId: string; addendum: { id: string; addendumType: string; sequence: number } }) {
  const utils = trpc.useUtils();
  const [open, setOpen] = React.useState(false);
  const [signedOn, setSignedOn] = React.useState("");
  const [reference, setReference] = React.useState("");
  const [opinionId, setOpinionId] = React.useState("");
  const [reservations, setReservations] = React.useState("");
  const [confirmReduction, setConfirmReduction] = React.useState(false);
  const { key, rotate } = useIdempotencyKey();
  // ACT-D06 (COF-01): toda formalização de aditivo exige controle jurídico — parecer (interno/externo) ou dispensa fundamentada.
  const needsOpinion = true;
  // PROMPT 09 — pareceres SOLICITADOS PARA ESTE aditivo (o servidor vincula aditivo + versão do termo); sem digitar id.
  const opinions = trpc.contractWorkspace.listAddendumLegalOpinions.useQuery({ contractId, addendumId: addendum.id }, { enabled: open && needsOpinion });
  const requestOpinion = trpc.contractWorkspace.requestLegalOpinion.useMutation({
    onSuccess: () => { void opinions.refetch(); },
  });
  // PROMPT 16 / LICIGOV-MODULAR — parecer EXTERNO registrado para este aditivo (sem o módulo Parecer Jurídico).
  const external = trpc.contractWorkspace.getAddendumExternalLegalOpinion.useQuery({ contractId, addendumId: addendum.id }, { enabled: open && needsOpinion });
  const ext = external.data?.current ?? null;
  const externalEligible = !!ext && ext.correspondence === "corresponde";
  const usingExternal = opinionId === EXTERNAL_OPTION;
  const selected = usingExternal
    ? (ext ? { conclusion: ext.view.conclusion as string | null } : null)
    : opinions.data?.find((o) => o.requestId === opinionId) ?? null;
  const formalize = trpc.contractWorkspace.formalizeAddendum.useMutation({
    onSuccess: () => { rotate(); setOpen(false); void utils.contractWorkspace.loadContract.invalidate({ contractId }); },
  });
  const reductionAsked = /ADDENDUM_TERM_REDUCTION_UNCONFIRMED/.test(formalize.error?.message ?? "");
  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="text-xs font-medium text-primary underline">Registrar formalização</button>;
  }
  return (
    <form
      className="w-72 space-y-1 rounded-md border border-border p-2 text-left"
      data-testid="addendum-formalize-form"
      onSubmit={(e) => {
        e.preventDefault();
        formalize.mutate({
          contractId, addendumId: addendum.id, signedOn, formalizationReference: reference,
          legalOpinionRequestId: usingExternal ? undefined : opinionId || undefined,
          reservationsAddressed: selected?.conclusion === "com_ressalvas" ? reservations : undefined,
          termReductionConfirmed: confirmReduction || undefined, idempotencyKey: key,
        });
      }}
    >
      <label className="block text-xs text-foreground">Data de assinatura do termo
        <input type="date" required value={signedOn} onChange={(e) => setSignedOn(e.target.value)} className="mt-0.5 w-full rounded border border-input px-1 py-1.5 text-sm" />
      </label>
      <input required value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Referência do termo assinado (nº/processo)" className="w-full rounded border border-input px-1 py-1.5 text-sm" />
      {needsOpinion && (
        <div className="space-y-1" data-testid="addendum-opinion-select">
          <label className="block text-xs text-foreground">Parecer jurídico deste aditivo
            <select required value={opinionId} onChange={(e) => setOpinionId(e.target.value)} className="mt-0.5 w-full rounded border border-input px-1 py-1.5 text-sm">
              <option value="">{opinions.isLoading ? "Carregando…" : "Selecione o parecer"}</option>
              {ext && (
                <option value={EXTERNAL_OPTION} disabled={!externalEligible}>
                  {`${ext.outcome === "analise_dispensada" ? "Dispensa registrada" : "Parecer externo"} — ${ext.basisReference}${externalEligible ? "" : " (termo alterado depois do registro)"}`}
                </option>
              )}
              {(opinions.data ?? []).map((o) => (
                <option key={o.requestId} value={o.requestId} disabled={!o.eligible}>
                  {`${o.requestId} — ${o.conclusion ? CONCLUSION_LABELS[o.conclusion] ?? o.conclusion : "aguardando parecer"}${o.termVersion ? ` (termo v${o.termVersion}${o.currentTerm ? "" : ", versão anterior"})` : ""}`}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => requestOpinion.mutate({ contractId, addendumId: addendum.id })} disabled={requestOpinion.isPending} className="text-xs font-medium text-primary underline disabled:text-muted-foreground dark:text-indigo-300">
            {requestOpinion.isPending ? "Solicitando…" : "Solicitar parecer sobre este aditivo"}
          </button>
          {requestOpinion.error && <p role="alert" className="text-2xs text-red-700 dark:text-red-300">{requestOpinion.error.message}</p>}
          <ExternalLegalOpinionCard target={{ kind: "addendum", contractId, addendumId: addendum.id }} />
        </div>
      )}
      {selected?.conclusion === "com_ressalvas" && (
        <textarea required minLength={10} value={reservations} onChange={(e) => setReservations(e.target.value)} rows={2} placeholder="Como as ressalvas do parecer foram atendidas" className="w-full rounded border border-input px-1 py-1.5 text-sm" />
      )}
      {reductionAsked && (
        <label className="flex items-start gap-1 text-xs text-foreground">
          <input type="checkbox" checked={confirmReduction} onChange={(e) => setConfirmReduction(e.target.checked)} />
          Confirmar redução de prazo (o novo término é anterior ao vencimento atual)
        </label>
      )}
      <p className="text-2xs text-muted-foreground">Ao registrar, o aditivo {addendum.sequence} passa a produzir efeitos no contrato (status e, se de prazo, vigência e alertas). O termo formalizado não é regerado.</p>
      <button type="submit" disabled={formalize.isPending || !signedOn || reference.trim().length < 3 || (needsOpinion && !opinionId)} className="w-full rounded bg-primary px-2 py-1 text-xs font-medium text-primary-foreground disabled:bg-muted disabled:text-muted-foreground">
        {formalize.isPending ? "Registrando…" : "Registrar formalização"}
      </button>
      {formalize.error && <p role="alert" className="text-2xs text-red-700 dark:text-red-300">{formalize.error.message}</p>}
    </form>
  );
}

export default function AddendumWorkspace({ contractId, addenda = [], currentEndDate = null, eligibility }: AddendumWorkspaceProps) {
  const utils = trpc.useUtils();
  const [addendumType, setAddendumType] = React.useState<"prazo" | "valor" | "quantitativo" | "qualitativo">("prazo");
  const [requestOrigin, setRequestOrigin] = React.useState<Origin>("contract_workspace");
  const [justification, setJustification] = React.useState("");
  const [newValue, setNewValue] = React.useState("");
  const [newTerm, setNewTerm] = React.useState("");
  const [newEndDate, setNewEndDate] = React.useState("");

  // SEM084-B — uma chave por tentativa lógica: o retry (inclusive após erro) reusa a MESMA chave e converge para o
  // mesmo aditivo; só um novo aditivo, depois do sucesso, recebe chave nova.
  const { key: idempotencyKey, rotate } = useIdempotencyKey();
  const create = trpc.contractWorkspace.createAddendum.useMutation({
    onSuccess: () => { rotate(); void utils.contractWorkspace.loadContract.invalidate({ contractId }); setJustification(""); setNewValue(""); setNewTerm(""); setNewEndDate(""); },
  });

  // A minuta do termo em elaboração mais recente já vem aberta; os demais abrem sob demanda.
  const current = addenda.filter((a) => a.status === "minuta" || a.status === "aguardando_parecer").reduce<{ id: string; sequence: number } | null>((last, a) => (!last || a.sequence > last.sequence ? a : last), null)?.id;

  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-semibold text-foreground">Termos Aditivos</h3>

      {eligibility && !eligibility.eligible ? (
        <p role="status" data-testid="instrument-not-eligible" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">{eligibility.reason}</p>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (justification.trim()) create.mutate({ contractId, addendumType, justification, newValue: addendumType !== "prazo" && newValue ? Number(newValue) : undefined, newTerm: addendumType === "prazo" && newTerm ? newTerm : undefined, ...(addendumType === "prazo" && newEndDate ? { newEndDate } : {}), requestOrigin, idempotencyKey }); }} className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {TYPES.map((t) => (
            <button key={t} type="button" onClick={() => setAddendumType(t)} className={`rounded-full border px-3 py-1 text-xs font-medium transition ${addendumType === t ? "border-indigo-400 bg-indigo-50 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200" : "border-border text-muted-foreground hover:border-primary/40"}`}>{ADDENDUM_TYPE_LABELS[t]}</button>
          ))}
        </div>
        <label className="block text-xs font-medium text-foreground">Origem da solicitação
          <select value={requestOrigin} onChange={(e) => setRequestOrigin(e.target.value as Origin)} className="mt-1 w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
            {ORIGINS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <textarea value={justification} onChange={(e) => setJustification(e.target.value)} rows={2} placeholder="Justificativa do aditivo…" className="w-full resize-y rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
        <div className="grid grid-cols-2 gap-2">
          {/* Quantitativo e qualitativo também podem mudar o valor: informado aqui, não é digitado de novo no termo. */}
          {addendumType !== "prazo" && <input type="number" step="0.01" min="0" aria-label="Novo valor total do contrato (R$)" value={newValue} onChange={(e) => setNewValue(e.target.value)} placeholder={addendumType === "valor" ? "Novo valor total do contrato (R$)" : "Novo valor total do contrato, se mudar (R$)"} className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />}
          {addendumType === "prazo" && <input value={newTerm} onChange={(e) => setNewTerm(e.target.value)} placeholder="Nova vigência (texto, ex.: 12 meses)" className="rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />}
          {addendumType === "prazo" && (
            <label className="block text-xs font-medium text-foreground">Novo término da vigência
              <input type="date" aria-label="Novo término da vigência" value={newEndDate} onChange={(e) => setNewEndDate(e.target.value)} className="mt-1 w-full rounded-md border border-input px-2 py-1.5 text-sm focus:border-ring focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" />
            </label>
          )}
        </div>
        {addendumType === "prazo" && (
          <p className="text-2xs text-muted-foreground" data-testid="addendum-expiration-hint">
            {currentEndDate ? `Vigência vigente: término em ${currentEndDate}. ` : "Este contrato ainda não tem término acompanhado. "}
            O novo término informado entra na minuta como PROPOSTA; o vencimento e os alertas (90/60/30/15/7 dias) só são reagendados quando o aditivo for formalizado.
          </p>
        )}
        <button type="submit" disabled={create.isPending || !justification.trim()} className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
          {create.isPending ? "Gerando…" : "Criar aditivo + minuta"}
        </button>
        {create.data && <p className="text-xs text-muted-foreground" role="status" data-testid="addendum-created-preparatory">Minuta registrada. Nenhum efeito no contrato até a formalização{create.data.proposedEndDate ? ` (término proposto: ${create.data.proposedEndDate})` : ""}.</p>}
        {create.data?.requiresLegalOpinion && <p className="text-xs text-amber-700 dark:text-amber-300">Antes da formalização registre o controle jurídico deste aditivo (art. 53, § 4º): solicite o parecer ao Parecer Jurídico, registre o parecer produzido externamente ou a dispensa fundamentada da análise (art. 53, § 5º).</p>}
        {/* SEM-025 — recusa governada da máquina de estados do contrato (ex.: contrato rescindido) nunca é silenciosa. */}
        {create.error && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{create.error.message}</p>}
      </form>
      )}

      {addenda.length > 0 && (
        <ul className="divide-y divide-border">
          {addenda.map((a) => (
            <li key={a.id} className="space-y-2 py-2 text-sm">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-medium text-foreground">Aditivo {a.sequence} — {ADDENDUM_TYPE_LABELS[a.addendumType] ?? a.addendumType}</p>
                  <p className="line-clamp-1 text-xs text-muted-foreground">{a.justification}</p>
                  {a.requestOrigin && <p className="text-2xs text-muted-foreground">Origem: {ORIGIN_LABELS[a.requestOrigin] ?? a.requestOrigin}{a.requestOrigin === "documento_externo" ? " · declarado, não verificado" : ""}</p>}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="rounded-full bg-muted px-2 py-0.5 text-2xs text-muted-foreground">{ADDENDUM_STATUS_LABELS[a.status] ?? a.status}</span>
                  {(a.status === "minuta" || a.status === "aguardando_parecer") && <ComposedTermAdoption contractId={contractId} addendumId={a.id} />}
                  {(a.status === "minuta" || a.status === "aguardando_parecer") && <FormalizeAddendumForm contractId={contractId} addendum={a} />}
                  {a.status === "finalizado" && a.documentReference && <p className="max-w-xs text-right text-2xs text-muted-foreground">{a.documentReference}</p>}
                </div>
              </div>
              {(a.status === "minuta" || a.status === "aguardando_parecer") && <InstrumentFieldsPanel contractId={contractId} kind="aditivo" instrumentId={a.id} defaultOpen={a.id === current} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
