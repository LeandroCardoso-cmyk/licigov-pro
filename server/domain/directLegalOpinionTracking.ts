/**
 * PROMPT 13 / Frente F — situação REAL da solicitação de parecer jurídico vista pela Contratação Direta, derivada da fonte
 * única (solicitação institucional + classificação de proveniência do parecer). Não cria estado novo nem duplica auditoria.
 */
export type DirectLegalOpinionState =
  | "nao_solicitado" | "encaminhado" | "recebido" | "em_analise" | "aguardando_complementacao"
  | "parecer_disponivel" | "resposta_sem_parecer_governado" | "devolvido" | "arquivado";

/** Status em que a solicitação ainda está ATIVA no Parecer Jurídico (um novo pedido seria redundante). */
export const ACTIVE_REQUEST_STATUSES: ReadonlySet<string> = new Set(["NEW", "PENDING", "RECEIVED", "IN_PROGRESS", "WAITING_INFORMATION"]);

export function directLegalOpinionState(requestStatus: string | null, governedOpinion: boolean): DirectLegalOpinionState {
  if (!requestStatus) return "nao_solicitado";
  if (governedOpinion) return "parecer_disponivel";
  switch (requestStatus) {
    case "NEW": case "PENDING": return "encaminhado";
    case "RECEIVED": return "recebido";
    case "IN_PROGRESS": return "em_analise";
    case "WAITING_INFORMATION": return "aguardando_complementacao";
    case "COMPLETED": return "resposta_sem_parecer_governado";
    case "RETURNED": return "devolvido";
    case "ARCHIVED": return "arquivado";
    default: return "encaminhado";
  }
}

export const DIRECT_LEGAL_OPINION_LABELS: Record<DirectLegalOpinionState, string> = {
  nao_solicitado: "Ainda não solicitado",
  encaminhado: "Encaminhado ao Parecer Jurídico (aguardando recebimento)",
  recebido: "Recebido pelo Parecer Jurídico",
  em_analise: "Em análise jurídica",
  aguardando_complementacao: "Aguardando complementação de informações",
  parecer_disponivel: "Parecer jurídico disponível (assinado e devolvido)",
  resposta_sem_parecer_governado: "Respondido, mas sem parecer jurídico assinado e devolvido",
  devolvido: "Devolvido pelo Parecer Jurídico",
  arquivado: "Solicitação arquivada",
};

/** Nome do item do checklist que representa a autorização da autoridade competente (art. 72, VIII). */
export const AUTHORIZATION_CHECKLIST_ITEM = "Autorização da autoridade competente";
