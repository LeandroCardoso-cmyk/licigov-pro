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

describe("CD-PROG-01 — destino EXATO do pino (não a política M8)", () => {
  const cdp = CANDIDATE_REGISTRATION_ALLOWLIST.find((p) => p.sourceLogicalVersion === "1.0.0-draft.dr01.cdp1")!;
  const ok = { appEnv: "staging", organizationSlug: "prefeitura-sintetica-homologacao-02", identityId: "ti1009c499134b713c1e84", baselineRevisionId: "tr6174c300fd21ae2d3608" };
  const bad = (org: number, s: Partial<typeof ok> | Record<string, null>) => registrationDestinationChecks(cdp, org, { ...ok, ...s } as never).filter((c) => !c.ok).map((c) => c.id);
  it("sinais exatos ⇒ ok; cada sinal divergente/ausente ⇒ recusa nomeada", () => {
    expect(registrationDestinationChecks(cdp, 3, ok).every((c) => c.ok)).toBe(true);
    for (const e of ["production", "development", "test", null]) expect(bad(3, { appEnv: e as never })).toEqual(["DESTINATION_APP_ENV"]);
    for (const s of ["homologacao-sintetica", "prefeitura-sintetica-homologacao-02-x", "PREFEITURA-SINTETICA-HOMOLOGACAO-02", null]) expect(bad(3, { organizationSlug: s as never })).toEqual(["DESTINATION_ORGANIZATION_SLUG"]);
    expect(bad(3, { identityId: "ti_outra" })).toEqual(["DESTINATION_IDENTITY"]);
    expect(bad(3, { baselineRevisionId: null as never })).toEqual(["DESTINATION_BASELINE_REVISION"]);
    expect(bad(1, {})).toEqual(["ORGANIZATION_ALLOWED", "DESTINATION_ORGANIZATION"]);
    expect(bad(4, {})).toEqual(["ORGANIZATION_ALLOWED", "DESTINATION_ORGANIZATION"]);
  });
  it("pino de revisão com linhagem sem destino ou sem organizações ⇒ recusa (fail-closed)", () => {
    expect(registrationDestinationChecks({ ...cdp, destination: undefined }, 3, ok).find((c) => c.id === "REGISTRATION_DESTINATION_DECLARED")?.ok).toBe(false);
    expect(registrationDestinationChecks({ ...cdp, organizations: undefined }, 3, ok).find((c) => c.id === "ORGANIZATION_ALLOWED")?.ok).toBe(false);
  });
  it("pinos históricos (sem restrição e sem revisão com linhagem) não ganham verificação nova", () => {
    const none = { appEnv: null, organizationSlug: null, identityId: null, baselineRevisionId: null };
    for (const p of CANDIDATE_REGISTRATION_ALLOWLIST.filter((x) => x !== cdp)) {
      expect(p.organizations, p.modelKey).toBeUndefined();
      expect(p.destination, p.modelKey).toBeUndefined();
      expect(registrationDestinationChecks(p, 1, none), p.modelKey).toEqual([]);
    }
  });
  it("o serviço de registro não usa mais a política M8 (homologation.ts inalterado e fora do registro)", () => {
    const svc = fs.readFileSync("server/services/institutionalTemplates/candidateRegistrationService.ts", "utf-8");
    expect(svc).not.toMatch(/homologationDemonstrativeAllowed|HOMOLOGATION_CONFIG|config\/homologation/);
  });
});
