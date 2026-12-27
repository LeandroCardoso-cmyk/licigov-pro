/**
 * LICIGOV-FAST MINUTA PRIMEIRO — fatos já registrados para a minuta da Contratação Direta, dos contratos, dos termos e da extinção
 * (dono: fatia da C3). Contrato em `draftFacts.ts`; leituras e regras em `registeredFactsService.ts`, as mesmas das sugestões da tela.
 * O parecer não entra: a conclusão é da pessoa e o relatório já parte dos dados do pedido na própria tela.
 */
import { registeredDraftFacts } from "../registeredFactsService";
import type { DraftFact, DraftFactQuery } from "./draftFacts";

// Declaração de função (não constante): o serviço de composição e este provedor se importam mutuamente.
export async function domainDraftFacts(query: DraftFactQuery): Promise<readonly DraftFact[]> {
  return registeredDraftFacts(query);
}
