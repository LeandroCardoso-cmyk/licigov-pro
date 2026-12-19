/**
 * PROMPT 15.1 / Frentes C, D, E e F — GOVERNANÇA DA INSTRUÇÃO da Contratação Direta depois da decisão da autoridade.
 *
 * Regra derivada SOMENTE de atos registrados (nunca do nome da etapa, de ponteiro de workflow, de flag visual ou do cliente):
 *  - ledger de decisões institucionais (`direct_procurement.ratification`, decisão corrente = maior revisão);
 *  - ledger de reabertura (`direct_procurement.instruction_reopening`, mesmo motor de decisões — append-only, CAS, idempotência);
 *  - publicações geradas (`generated_publications`) e contratos registrados vinculados (fora de minuta, com número).
 *
 * Estados:
 *  1/2/3 `em_elaboracao` — sem ratificação "ratificado" corrente: instrução editável (RBAC e demais controles valem). A perda
 *        de correspondência do parecer continua sendo apurada pelo fingerprint material (não há cancelamento automático).
 *  4     `protegida`     — ratificação "ratificado" corrente e NÃO reaberta: alteração material direta é RECUSADA no backend.
 *  4'    `reaberta`      — a ratificação corrente foi objeto de reabertura registrada: a instrução volta a ser editável, a
 *        ratificação anterior PERMANECE no ledger, mas deixa de se aplicar à instrução atual (publicação e validação da
 *        autorização exigem nova decisão da autoridade). Reabertura ≠ revogação/anulação/nova autorização/retificação.
 *  5     `historica`     — há publicação ou contrato registrado: o processo é histórico; nenhuma alteração direta, nenhuma
 *        reabertura pelo produto. Correções seguem os mecanismos próprios (retificação, termo aditivo/apostilamento…).
 *
 * Complementações legítimas (anexar comprovante, registrar publicação, validar documento do checklist, registrar evento) NÃO
 * passam por esta guarda: não reescrevem os fatos anteriores.
 */

export type DirectInstructionStateKind = "em_elaboracao" | "protegida" | "reaberta" | "historica";

export const REOPENING_SUBJECT_TYPE = "direct_procurement.instruction_reopening" as const;
export const REOPENING_DECISION_TYPE = "instruction_reopening" as const;
export const REOPENING_OUTCOME = "reaberta" as const;
/** Prefixo da evidência que vincula a reabertura à decisão de ratificação EXATA reaberta. */
export const REOPENED_RATIFICATION_EVIDENCE_PREFIX = "ratification:";

export const DIRECT_INSTRUCTION_PROTECTED = "DIRECT_INSTRUCTION_PROTECTED";
export const DIRECT_INSTRUCTION_HISTORICAL = "DIRECT_INSTRUCTION_HISTORICAL";
export const DIRECT_REOPENING_NOT_APPLICABLE = "DIRECT_REOPENING_NOT_APPLICABLE";

export interface DirectInstructionFacts {
  readonly ratification: { readonly id: string; readonly outcome: string; readonly revision: number } | null;
  readonly reopening: { readonly id: string; readonly outcome: string; readonly evidence: readonly string[]; readonly revision: number } | null;
  readonly publicationCount: number;
  readonly registeredContractCount: number;
}

export interface DirectInstructionState {
  readonly state: DirectInstructionStateKind;
  /** Alterações materiais diretas são aceitas? */
  readonly materialEditable: boolean;
  /** A ratificação corrente (se "ratificado") ainda se aplica à instrução atual? */
  readonly ratificationApplies: boolean;
  /** Reabertura pode ser registrada agora? */
  readonly reopenable: boolean;
  /** Id da decisão de ratificação reaberta (se houver). */
  readonly reopenedRatificationId: string | null;
  readonly message: string;
}

/** Id da ratificação referenciada por uma reabertura (evidência `ratification:<id>`), ou null. */
export function reopenedRatificationIdOf(evidence: readonly string[]): string | null {
  const e = evidence.find((x) => x.startsWith(REOPENED_RATIFICATION_EVIDENCE_PREFIX));
  const id = e ? e.slice(REOPENED_RATIFICATION_EVIDENCE_PREFIX.length).trim() : "";
  return id || null;
}

export const DIRECT_INSTRUCTION_MESSAGES: Record<DirectInstructionStateKind, string> = {
  em_elaboracao: "Instrução em elaboração: itens, documentos preparatórios, preços e evidências podem ser ajustados.",
  protegida: "Contratação ratificada: a instrução que fundamentou a decisão está protegida. Para corrigir um fato material, registre a reabertura da instrução (com justificativa); a ratificação anterior é preservada e uma nova decisão da autoridade será necessária.",
  reaberta: "Instrução reaberta para correção: a ratificação anterior está preservada no histórico, mas não se aplica à instrução atual — publicação e validação da autorização exigem nova decisão da autoridade competente.",
  historica: "Contratação publicada ou com contrato registrado: o processo é histórico e não pode ser alterado diretamente. Correções seguem os atos próprios (retificação da publicação, termo aditivo ou apostilamento do contrato).",
};

/** Regra pura (determinística) do estado da instrução a partir dos atos registrados. */
export function directInstructionState(f: DirectInstructionFacts): DirectInstructionState {
  const ratified = f.ratification?.outcome === "ratificado";
  const reopenedId = f.reopening && f.reopening.outcome === REOPENING_OUTCOME ? reopenedRatificationIdOf(f.reopening.evidence) : null;
  const reopened = ratified && reopenedId !== null && reopenedId === f.ratification!.id;
  if (f.publicationCount > 0 || f.registeredContractCount > 0) {
    return { state: "historica", materialEditable: false, ratificationApplies: ratified && !reopened, reopenable: false, reopenedRatificationId: reopenedId, message: DIRECT_INSTRUCTION_MESSAGES.historica };
  }
  if (ratified && !reopened) {
    return { state: "protegida", materialEditable: false, ratificationApplies: true, reopenable: true, reopenedRatificationId: reopenedId, message: DIRECT_INSTRUCTION_MESSAGES.protegida };
  }
  if (reopened) {
    return { state: "reaberta", materialEditable: true, ratificationApplies: false, reopenable: false, reopenedRatificationId: reopenedId, message: DIRECT_INSTRUCTION_MESSAGES.reaberta };
  }
  return { state: "em_elaboracao", materialEditable: true, ratificationApplies: false, reopenable: false, reopenedRatificationId: reopenedId, message: DIRECT_INSTRUCTION_MESSAGES.em_elaboracao };
}

/** Mensagem de recusa (backend) de uma alteração material, com o caminho legítimo. */
export function protectedWriteMessage(s: DirectInstructionState, operation: string): string {
  const code = s.state === "historica" ? DIRECT_INSTRUCTION_HISTORICAL : DIRECT_INSTRUCTION_PROTECTED;
  return `${operation} recusada: ${s.message} Nada foi alterado (${code}).`;
}
