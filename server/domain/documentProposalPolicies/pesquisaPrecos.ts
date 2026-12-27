/** Pesquisa de Preços — política das propostas assistidas por campo do catálogo (nomes exatos). Puro. */
import type { ProposalPolicy } from "../dfdFieldProposalContract";

/** Vazia ⇒ nenhuma proposta. Preço, fonte, fornecedor consultado e método nunca são propostos pela IA. */
export const PESQUISA_PRECOS_PROPOSAL_POLICY: ProposalPolicy = {};
