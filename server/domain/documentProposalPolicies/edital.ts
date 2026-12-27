/** Edital — política das propostas assistidas por campo do catálogo (nomes exatos). Puro. */
import { REQUESTING_UNIT_POLICY, type ProposalPolicy } from "../dfdFieldProposalContract";
import { human } from "./human";
import { CONTRACTING_PARTY_DUTIES, CONTRACTOR_DUTIES, DELIVERY_POLICIES, ITEMS_AS_WRITTEN } from "./shared";

/**
 * Trecho de IA do modelo entra pela própria chave do trecho. Modalidade, critério de julgamento, habilitação, orçamento, datas e benefícios são
 * decisão ou fato com tela própria e ficam fora. As razões de vedar ou afastar algo dependem dessa decisão: a IA só aponta o trecho do documento.
 */
export const EDITAL_PROPOSAL_POLICY: ProposalPolicy = {
  "processo.secretariaRequisitante": REQUESTING_UNIT_POLICY,
  "processo.quadroItensContratacao": ITEMS_AS_WRITTEN,
  ...DELIVERY_POLICIES,
  "obrigacoes-especificas-contratado": CONTRACTOR_DUTIES,
  "obrigacoes-especificas-contratante": CONTRACTING_PARTY_DUTIES,
  "justificativa-vedacao-subcontratacao": human("Por que a subcontratação é vedada?", /subcontrat/i),
  "justificativa-vedacao-consorcio": human("Por que a participação em consórcio é vedada?", /cons[óo]rcio/i),
  "justificativa-art49-lc123": human("Por que o benefício a microempresas foi afastado?", /microempresa|pequeno\s+porte/i),
  "finalidades-tratamento-dados": human("Para que finalidades o contratado tratará dados pessoais?", /dados\s+pessoais/i),
};
