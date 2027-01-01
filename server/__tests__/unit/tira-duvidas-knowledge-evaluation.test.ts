/**
 * TIRA-DUVIDAS-KNOWLEDGE-CLOSURE-02 — avaliação comparável das FONTES do Tira-Dúvidas: resolução compartilhada (antes) × curadoria
 * (depois), sobre o acervo real e perguntas sintéticas. Oráculos determinísticos; nenhuma IA. MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { describe, expect, it } from "vitest";
import { buildRetrievalQuery } from "../../domain/assistantConversation";
import { classifyEvidenceSufficiency } from "../../domain/institutionalConsultation";
import type { ContextPackage } from "../../domain/institutionalIntegration/contextPackage";
import { resolveConsultationKnowledge } from "../../services/consultationKnowledgeService";
import { getOfficialCorpus } from "../../services/institutionalConsultationService";
import { resolveInstitutionalContextPackage } from "../../services/institutionalIntegration/institutionalKnowledgeIntegration";
import { EVALUATION_BANK, EVALUATION_BANK_VERSION, scoreCase, type CaseScore, type EvaluationCase } from "../helpers/consultationEvaluationBank";

const ASKED_AT = "2026-12-15T12:00:00.000Z";
function packageFor(c: EvaluationCase, mode: "antes" | "depois"): ContextPackage {
  const question = c.messages[c.messages.length - 1]!;
  const params = {
    tenantId: 910_060, taskType: "LEGAL_ANALYSIS", correlationId: `aval-${c.id}`, query: buildRetrievalQuery(question, c.messages.slice(0, -1)).query,
    userContext: { state: "PR", municipality: "Município Sintético" }, maxPassagesPerDocument: 3, maxPassageChars: 700, enableSourceScopeRouting: true,
  };
  return mode === "antes" ? resolveInstitutionalContextPackage(getOfficialCorpus(), params)
    : resolveConsultationKnowledge(getOfficialCorpus(), { ...params, question, askedAt: c.askedAt ?? ASKED_AT, dropOutsideDomain: true });
}
const evaluate = (c: EvaluationCase, mode: "antes" | "depois"): CaseScore => {
  const pkg = packageFor(c, mode);
  return scoreCase(c, pkg.retrievedPassages, classifyEvidenceSufficiency(pkg));
};
function totals(scores: readonly CaseScore[]) {
  const sum = (k: "found" | "expected" | "irrelevant" | "passages") => scores.reduce((n, s) => n + s[k], 0);
  return { dispositivos: sum("found") / sum("expected"), alheias: sum("irrelevant") / Math.max(1, sum("passages")), selos: scores.filter((s) => s.sealOk).length / scores.length };
}

describe(`banco de avaliação ${EVALUATION_BANK_VERSION}`, () => {
  it.each(EVALUATION_BANK.map((c) => [c.id, c] as const))("%s: lê o dispositivo certo, sem fonte alheia e com selo honesto", (_id, c) => {
    const s = evaluate(c, "depois");
    expect({ faltam: s.expected - s.found, alheias: s.irrelevant, seloOk: s.sealOk }).toEqual({ faltam: 0, alheias: 0, seloOk: true });
  });

  it("melhora sobre a busca anterior nas três medidas, no mesmo banco", () => {
    const antes = totals(EVALUATION_BANK.map((c) => evaluate(c, "antes")));
    const depois = totals(EVALUATION_BANK.map((c) => evaluate(c, "depois")));
    if (process.env.EVAL_REPORT) console.info(`AVALIACAO ${JSON.stringify({ casos: EVALUATION_BANK.length, antes, depois })}`);
    expect(depois.dispositivos).toBeGreaterThan(antes.dispositivos);
    expect(depois.alheias).toBeLessThan(antes.alheias);
    expect(depois.selos).toBeGreaterThan(antes.selos);
  });

  it("não repete caso e traz os seis grupos", () => {
    expect(new Set(EVALUATION_BANK.map((c) => c.id)).size).toBe(EVALUATION_BANK.length);
    expect(new Set(EVALUATION_BANK.map((c) => c.group)).size).toBe(6);
  });
});
