import React from "react";
import BoundTemplateDraftSection from "@/components/procurement/BoundTemplateDraftSection";
import Disclosure from "@/components/procurement/Disclosure";
import ComposedTermAdoption from "./ComposedTermAdoption";
import { trpc } from "../../lib/trpc";
import ContractFieldsPanel from "./ContractFieldsPanel";
import CopilotPanel from "./CopilotPanel";
import { DOC_KIND_LABELS, formatDate } from "./labels";

/**
 * DocumentsWorkspace — REAL (tRPC).
 *
 * Geração inteligente de minutas (contrato/aditivo/apostilamento/rescisão) via
 * Document Engine + copilotos. Toda sugestão é revisável (CopilotPanel) — nunca
 * automática. Documentos organizados por referência, nunca duplicados.
 */

export interface MinutaMetadataView {
  template: string; templateVersion: string; legalBasis: readonly string[];
  copilots: readonly string[]; analysisState?: string | null; provenance: string;
}

/** Prompt 12 (GOV-018) — estado da análise registrado na minuta (minutas antigas: não registrado; nunca "confiança %"). */
function analysisStateText(state?: string | null): string {
  switch (state) {
    case "completed": return "análise da IA concluída";
    case "partial": return "análise parcial da IA";
    case "evidence_only": return "sem análise da IA (só evidências)";
    case "failed": return "sem análise da IA";
    default: return "estado da análise não registrado";
  }
}

export interface DocumentsWorkspaceProps {
  contractId: string;
  documents?: Array<{ id: string; kind: string; title: string; createdAt: string; metadata?: MinutaMetadataView | null }>;
  /** HOM-CT-EXT-01 — elegibilidade do termo de extinção (mesma guarda do backend). Ausente ⇒ indisponível (fail-closed). */
  extinctionEligibility?: { eligible: boolean; reason: string | null };
  contractNumber?: string;
  contractStatus?: string;
}

// R7 / PR-17 (SEM-024): termo aditivo e apostilamento NÃO são gerados "em branco" aqui — nascem do instrumento
// registrado (Aditivos/Apostilamentos), com justificativa, valor, prazo, gestor e fiscal do próprio registro.
const KINDS: Array<"contrato" | "rescisao"> = ["contrato", "rescisao"];

export default function DocumentsWorkspace({ contractId, documents = [], extinctionEligibility, contractNumber, contractStatus }: DocumentsWorkspaceProps) {
  const utils = trpc.useUtils();
  const generate = trpc.contractWorkspace.generateDocuments.useMutation({
    onSuccess: () => void utils.contractWorkspace.loadContract.invalidate({ contractId }),
  });
  const rec = generate.data?.recommendation ?? null;
  // Com modelo aplicável, a minuta por modelo é o caminho principal; sem ele (ex.: contrato avulso), a geração existente continua em primeiro plano.
  // Cada tipo decide por si; contrato que já saiu da minuta não se elabora mais pelo modelo e mantém a geração existente à vista.
  const [bound, setBound] = React.useState<Partial<Record<(typeof KINDS)[number], boolean>>>({});
  const onContractModel = React.useCallback((v: boolean) => setBound((b) => ({ ...b, contrato: v })), []);
  const onExtinctionModel = React.useCallback((v: boolean) => setBound((b) => ({ ...b, rescisao: v })), []);
  const byModel = (k: (typeof KINDS)[number]) => bound[k] === true && (k !== "contrato" || contractStatus === "minuta");
  const [otherOpen, setOtherOpen] = React.useState(false);
  // A minuta do contrato só recebe nova versão enquanto ele estiver em minuta (mesma guarda do servidor).
  const draftOpen = contractStatus === undefined || contractStatus === "minuta";
  const kinds = KINDS.filter((k) => (k === "rescisao" ? extinctionEligibility?.eligible === true : draftOpen));
  const generateButtons = (list: typeof KINDS) => (
    <div className="flex flex-wrap gap-2">
      {list.map((k) => (
        <button key={k} type="button" onClick={() => generate.mutate({ contractId, kind: k })} disabled={generate.isPending}
          className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:border-primary/40 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground">
          Gerar {DOC_KIND_LABELS[k]}
        </button>
      ))}
    </div>
  );

  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-semibold text-foreground">Documentos &amp; Minutas</h3>

      {kinds.some((k) => !byModel(k)) && generateButtons(kinds.filter((k) => !byModel(k)))}

      {!draftOpen && <p className="text-2xs text-muted-foreground" data-testid="contract-draft-frozen">O contrato não está mais em minuta: o texto não recebe nova versão. Em contrato vigente, alterações seguem por termo aditivo ou apostilamento.</p>}
      {extinctionEligibility && !extinctionEligibility.eligible && extinctionEligibility.reason && (
        <p className="text-2xs text-muted-foreground" data-testid="extinction-term-unavailable">Termo de extinção indisponível: {extinctionEligibility.reason}</p>
      )}
      {/* HOM-MODEL-JOURNEY-01 — minuta pelo modelo da natureza declarada no processo de origem (quando aplicável); a geração acima continua. */}
      <BoundTemplateDraftSection kind="contrato" contractId={contractId} reference={contractNumber ?? ""} onModelBound={onContractModel} />
      <ContractFieldsPanel contractId={contractId} kind="contrato" />
      {/* INTEGRATION-FINAL-02 — a minuta composta vira a versão VIGENTE do termo do contrato (a que a formalização pina e o parecer examina). */}
      <ComposedTermAdoption contractId={contractId} instrument="contrato" />
      {/* ADOPTION-FAST-01 — termo de extinção pelo mesmo motor: elaborar, conferir o pin e adotar. O ATO de extinção segue na seção "Extinção" do ciclo de vida. */}
      {extinctionEligibility?.eligible === true && (
        <>
          <BoundTemplateDraftSection kind="rescisao" contractId={contractId} reference={contractNumber ?? ""} onModelBound={onExtinctionModel} />
          <ContractFieldsPanel contractId={contractId} kind="rescisao" />
          <ComposedTermAdoption contractId={contractId} instrument="rescisao" />
        </>
      )}
      {kinds.some(byModel) && (
        <Disclosure id="contrato-outra-geracao" open={otherOpen} onToggle={setOtherOpen} title="Gerar sem o modelo institucional" hint="Use só se o modelo não atender a este contrato.">
          {generateButtons(kinds.filter(byModel))}
        </Disclosure>
      )}
      <p className="text-2xs text-muted-foreground">Termos de aditivo e de apostilamento são gerados a partir do instrumento registrado (seções Aditivos e Apostilamentos).</p>
      {generate.isError && <p className="text-xs text-red-600 dark:text-red-400">{generate.error.message}</p>}
      {(rec || generate.isPending) && <CopilotPanel recommendation={rec} busy={generate.isPending} />}

      {documents.length > 0 && (
        <ul className="divide-y divide-border">
          {documents.map((d) => (
            <li key={d.id} className="py-2 text-sm">
              <div className="flex items-center justify-between">
                <div><p className="font-medium text-foreground">{d.title}</p><p className="text-xs text-muted-foreground">{DOC_KIND_LABELS[d.kind] ?? d.kind}</p></div>
                <span className="text-2xs text-muted-foreground">{formatDate(d.createdAt)}</span>
              </div>
              {d.metadata && (
                <p className="mt-0.5 text-2xs text-muted-foreground">
                  Auditável · template {d.metadata.template} v{d.metadata.templateVersion} · {analysisStateText(d.metadata.analysisState)} · {d.metadata.provenance}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
