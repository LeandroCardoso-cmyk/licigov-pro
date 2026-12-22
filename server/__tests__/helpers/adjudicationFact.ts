/**
 * MODEL-ENABLEMENT-FAST-01 (OWN-03) — fixture SINTÉTICA de uma afirmação da forma de adjudicação no ledger do Contexto Canônico (só para
 * testes em memória). Não é evidência de decisão humana: representa o REGISTRO que o ponto único produziria.
 */
import { ADJUDICATION_FORM_PATH, type AdjudicationForm } from "../../domain/adjudicationFormSelection";
import { factValueHash, type FactAssertion } from "../../domain/canonicalProcurementContext";

export function adjudicationFact(form: AdjudicationForm | string, over: Partial<FactAssertion> = {}): FactAssertion {
  return {
    id: 1, path: ADJUDICATION_FORM_PATH, value: form, valueHash: factValueHash(form), sourceType: "user", sourceId: "adjudication-form",
    sourceVersion: "rev:0", status: "confirmed", actorUserId: 9001, basisValueHash: null, createdAt: "2026-12-16T00:00:00.000Z", ...over,
  } as FactAssertion;
}
