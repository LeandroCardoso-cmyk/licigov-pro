/**
 * HOM-INTEGRATED-FAST-02-CLOSURE-01 — regra pura do termo de rescisão LEGADO + guarda estática: a rota legada nunca grava
 * `terminated` nem log de extinção ao gerar a minuta; a guarda canônica (#408) continua antes de orçamento/IA.
 */
import { describe, expect, it } from "vitest";
import fs from "fs";
import { LEGACY_RESCISSION_DRAFT_NOTICE, legacyRescissionDraftEligibility } from "../../../shared/legacyContractRescission";

describe("CLOSURE-01 — elegibilidade da minuta de rescisão legada", () => {
  it("só formalizado em efeitos (active/suspended); fail-closed no resto e em situação desconhecida", () => {
    const all = ["draft", "active", "suspended", "terminated", "expired", "completed"];
    expect(all.filter((s) => legacyRescissionDraftEligibility(s).eligible)).toEqual(["active", "suspended"]);
    for (const s of ["draft", "terminated", "expired", "completed", "x", "", null, undefined]) {
      const r = legacyRescissionDraftEligibility(s as string);
      expect(r.eligible).toBe(false);
      expect(r.reason).toBeTruthy();
    }
    expect(legacyRescissionDraftEligibility("draft").reason).toMatch(/não formalizado/);
    expect(LEGACY_RESCISSION_DRAFT_NOTICE).toMatch(/nenhuma situação do contrato foi alterada/);
  });

  it("guarda estática: generateRescission não altera situação nem registra extinção; a guarda #408 segue antes do orçamento", () => {
    const src = fs.readFileSync("server/routers/contractsRouter.ts", "utf-8");
    const start = src.indexOf("generateRescission:");
    const body = src.slice(start, src.indexOf("}),\n  }),", start));
    expect(body).not.toMatch(/updateContractForOrganization/);
    expect(body).not.toMatch(/status:\s*"terminated"/);
    expect(body).not.toMatch(/action:\s*"terminated"/);
    expect(body.indexOf("legacyRescissionDraftEligibility")).toBeLessThan(body.indexOf("generateRescissionTerm("));
    const svc = fs.readFileSync("server/services/contractService.ts", "utf-8");
    expect(svc.indexOf("extinctionTermEligibility(ws.status)")).toBeGreaterThan(0);
    expect(svc.indexOf("extinctionTermEligibility(ws.status)")).toBeLessThan(svc.indexOf("openCognitiveBudget({"));
  });
});
