/**
 * HOM-INTEGRATED-FAST-02-CLOSURE-02 — predicados puros da invariante da extinção legada + defesa em profundidade na camada de dados
 * (ponto ÚNICO de escrita de `contracts`) e destino restrito do pino CD-PROG-01.
 */
import { describe, expect, it } from "vitest";
import fs from "fs";
import { legacyCreationStatusRefusal, legacyStatusChangeRefusal } from "../../../shared/legacyContractRescission";
import { CANDIDATE_REGISTRATION_ALLOWLIST, registrationDestinationChecks } from "../../domain/institutionalTemplates/candidateRegistrationAllowlist";

const ALL = ["draft", "active", "suspended", "terminated", "expired", "completed"];

describe("CLOSURE-02 — invariante da extinção legada", () => {
  it("nenhuma transição PARA terminated nem A PARTIR de terminated; mesma situação e ausência = permitido; demais transições intactas", () => {
    for (const from of ALL) for (const to of ALL) {
      const refused = legacyStatusChangeRefusal(from, to) !== null;
      expect(refused, `${from}→${to}`).toBe(from !== to && (to === "terminated" || from === "terminated"));
    }
    expect(legacyStatusChangeRefusal("active", undefined)).toBeNull();
    expect(legacyStatusChangeRefusal("terminated", null)).toBeNull();
    expect(legacyCreationStatusRefusal("terminated")).toBeTruthy();
    for (const s of ALL.filter((x) => x !== "terminated")) expect(legacyCreationStatusRefusal(s)).toBeNull();
  });
  it("defesa em profundidade: createContract e updateContractForOrganization aplicam os predicados antes de gravar", () => {
    const src = fs.readFileSync("server/db/contracts.ts", "utf-8");
    const create = src.slice(src.indexOf("export async function createContract"), src.indexOf("export async function getContractById("));
    expect(create.indexOf("legacyCreationStatusRefusal")).toBeGreaterThan(0);
    expect(create.indexOf("legacyCreationStatusRefusal")).toBeLessThan(create.indexOf("db.insert(contracts)"));
    const update = src.slice(src.indexOf("export async function updateContractForOrganization"), src.indexOf("export async function createAmendmentForOrganization"));
    expect(update.indexOf("legacyStatusChangeRefusal")).toBeLessThan(update.indexOf("db.update(contracts)"));
  });
});

describe("CLOSURE-02 — destino restrito do pino", () => {
  const cdp = CANDIDATE_REGISTRATION_ALLOWLIST.find((p) => p.sourceLogicalVersion === "1.0.0-draft.dr01.cdp1")!;
  it("org 3 + homologação sintética confirmada ⇒ ok; qualquer sinal ausente/contraditório ⇒ recusa", () => {
    expect(registrationDestinationChecks(cdp, 3, true).every((c) => c.ok)).toBe(true);
    expect(registrationDestinationChecks(cdp, 3, false).find((c) => c.id === "SYNTHETIC_HOMOLOGATION_DESTINATION")?.ok).toBe(false);
    expect(registrationDestinationChecks(cdp, 1, true).find((c) => c.id === "ORGANIZATION_ALLOWED")?.ok).toBe(false);
    const noOrgs = { ...cdp, organizations: undefined };
    expect(registrationDestinationChecks(noOrgs, 3, true).find((c) => c.id === "ORGANIZATION_ALLOWED")?.ok).toBe(false);
  });
  it("pinos históricos (sem restrição e sem revisão com linhagem) não ganham verificação nova", () => {
    for (const p of CANDIDATE_REGISTRATION_ALLOWLIST.filter((x) => x !== cdp)) {
      expect(p.organizations, p.modelKey).toBeUndefined();
      expect(registrationDestinationChecks(p, 1, false), p.modelKey).toEqual([]);
    }
  });
});
