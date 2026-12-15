/**
 * CONTRACTUAL-OPERATIONAL-FINAL-01 (ACT-D06) — todo termo aditivo exige controle jurídico na formalização. Testes que exercitam OUTRAS regras da
 * formalização registram, pelo serviço real, uma DISPENSA FUNDAMENTADA SINTÉTICA (MECHANISM_ONLY) sobre a versão vigente do termo — nunca um
 * parecer fingido nem uma presunção de dispensa por tipo. Banco descartável; não é ato jurídico.
 */
import { brasiliaDateIso } from "../../domain/brazilianDateTime";
import { getAddendumExternalLegalOpinion, recordAddendumExternalLegalOpinion } from "../../services/externalLegalOpinionService";

/**
 * OPERATIONAL-STABILIZATION-01 — data CIVIL de Brasília pelo MESMO mecanismo do domínio (`brasiliaDateIso`), nunca a data do instante UTC
 * (`toISOString().slice(0, 10)` já é o dia seguinte entre 00h e 03h UTC e tornava "futura" uma assinatura de hoje). Aceita um instante
 * explícito para os casos de fronteira com relógio determinístico.
 */
export const todaySaoPaulo = (now: Date = new Date()): string => brasiliaDateIso(now);

export async function registerSyntheticAddendumDispensa(p: { organizationId: number; contractId: string; addendumId: string; actorUserId: number; tag: string }) {
  const current = await getAddendumExternalLegalOpinion({ organizationId: p.organizationId, contractId: p.contractId, addendumId: p.addendumId });
  return recordAddendumExternalLegalOpinion({
    organizationId: p.organizationId, contractId: p.contractId, addendumId: p.addendumId, outcome: "analise_dispensada",
    reference: "Ato sintético nº 1/2026 da autoridade jurídica (MECHANISM_ONLY)", authorName: "Autoridade jurídica sintética", authorRole: "Procurador(a)-Geral — sintético",
    actDate: todaySaoPaulo(), notes: "Fundamento sintético de dispensa da análise (art. 53, § 5º) — teste automatizado MECHANISM_ONLY, não é ato jurídico.",
    recordedByUserId: p.actorUserId, expectedRevision: current.currentRevision,
    idempotencyKey: `disp-${p.tag}-${p.addendumId}-${current.currentRevision}`.slice(0, 120), correlationId: `disp-${p.tag}`,
  });
}
