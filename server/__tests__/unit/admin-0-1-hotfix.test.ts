/**
 * ADMIN-0.1 — hotfix seletivo de segurança e integridade na main (unitário, sem banco).
 * O comportamento real (MySQL) está em `integration/admin-0-1-hotfix-mysql-smoke.test.ts`.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  COMMITMENT_AMOUNT_MAX_CENTS,
  parseCommitmentAmountToCents,
} from "../../domain/commercialCommitmentAmount";
import { isFutureCalendarDate } from "../../routers/moduleLicensingRouter";

const root = path.resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

describe("Frente C — contrato monetário do empenho (reais → centavos no servidor)", () => {
  it.each([
    ["1500.50", 150050],
    ["1500,50", 150050],
    ["1.500,50", 150050],
    ["R$ 1.500,50", 150050],
    ["  1500.5 ", 150050],
    ["1500", 150000],
    ["1.500", 150000], // milhar pt-BR (mesma regra de server/domain/money.ts)
    ["0,01", 1],
    ["0.10", 10],
    ["12.345.678,90", 1234567890],
    ["21474836.47", COMMITMENT_AMOUNT_MAX_CENTS],
    // valores que em float binário não são exatos: conversão por string, sem erro de ponto flutuante
    ["0.29", 29],
    ["1.15", 115],
    ["4.35", 435],
    ["1005.07", 100507],
  ])("%s → %i centavos", (input, cents) => {
    expect(parseCommitmentAmountToCents(input)).toEqual({ ok: true, cents });
  });

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["-1500,50", "negative"],
    ["-0.01", "negative"],
    ["0", "zero"],
    ["0,00", "zero"],
    ["1500.505", "too_many_decimals"],
    ["1.500,505", "too_many_decimals"],
    ["abc", "invalid"],
    ["1,5,0", "invalid"],
    ["1.50.0", "invalid"],
    ["0.500", "too_many_decimals"], // grupo inicial com zero: não é milhar → 3 casas decimais
    ["1e3", "invalid"],
    ["NaN", "invalid"],
    ["Infinity", "invalid"],
    ["21474836.48", "too_large"],
    ["99999999999999999999", "too_large"],
  ])("%j → recusado (%s), sem arredondamento silencioso", (input, reason) => {
    expect(parseCommitmentAmountToCents(input)).toEqual({ ok: false, reason });
  });

  it("o caminho antigo (parseFloat em reais gravado como centavos) daria 1501 — o novo dá 150050", () => {
    expect(Math.round(parseFloat("1500.50"))).toBe(1501); // documenta o defeito reproduzido na baseline
    expect(parseCommitmentAmountToCents("1500.50")).toEqual({ ok: true, cents: 150050 });
  });

  it("router exige o texto em reais e recusa o campo numérico antigo (contrato estrito)", () => {
    const src = read("server/routers/commercialRouter.ts");
    expect(src).toMatch(/valorEmpenhoReais: z\.string\(\)/);
    expect(src).toMatch(/observacoes: z\.string\(\)\.max\(2000\)\.optional\(\)/);
    expect(src).toMatch(/\}\)\.strict\(\)/);
    expect(src).toMatch(/registerProposalEmpenhoAudited\(/);
  });

  it("interface envia o texto (sem parseFloat) e as observações", () => {
    const ui = read("client/src/pages/CommercialManagement.tsx");
    expect(ui).not.toMatch(/parseFloat/);
    expect(ui).toMatch(/valorEmpenhoReais: empenhoData\.valorEmpenho/);
    expect(ui).toMatch(/observacoes: empenhoData\.observacoes/);
  });
});

describe("Frente A — licenciamento (SEC-04/LR-04)", () => {
  it("activate/deactivate usam o guard de plataforma; leituras seguem no tenant", () => {
    const src = read("server/routers/moduleLicensingRouter.ts");
    expect(src).toMatch(/activateModule: platformLicensingProcedure/);
    expect(src).toMatch(/deactivateModule: platformLicensingProcedure/);
    expect(src).toMatch(/ctx\.user\.role === "admin" && ctx\.platformAdminAccess === true/);
    expect(src).toMatch(/listModules: tenantProcedure/);
    expect(src).toMatch(/auditLicensingMutation\(ctx, \{ event: "module_license_activate"/);
    expect(src).toMatch(/auditLicensingMutation\(ctx, \{ event: "module_license_deactivate"/);
  });

  it("validade: data de calendário real e futura", () => {
    expect(isFutureCalendarDate("2999-12-31")).toBe(true);
    expect(isFutureCalendarDate("2027-02-30")).toBe(false);
    expect(isFutureCalendarDate("2000-01-01")).toBe(false);
    expect(isFutureCalendarDate("amanhã")).toBe(false);
  });

  it("persistência: DATETIME convertido e reativação na mesma linha", () => {
    const src = read("server/db/businessDomains.ts");
    expect(src).toMatch(/createdAt: toDbDatetime\(module\.createdAt\)/);
    expect(src).not.toMatch(/createdAt: module\.createdAt[,\s]/);
    expect(src).toMatch(/if \(existing\[0\]\) \{/);
  });
});

describe("Frente B — assinaturas legadas e checkout individual desativados", () => {
  it("activateSubscription e createCheckoutSession recusam com LEGACY_ENDPOINT_DISABLED; nenhuma assinatura é criada", () => {
    const commercial = read("server/routers/commercialRouter.ts");
    expect(commercial).toMatch(/throwLegacyEndpointDisabled\(\s*"commercial\.activateSubscription"/);
    expect(commercial).not.toMatch(/createSubscription\(/);
    expect(read("server/routers/billingRouter.ts")).toMatch(/throwLegacyEndpointDisabled\(\s*"billing\.createCheckoutSession"/);
    expect(read("server/services/stripeService.ts").length).toBeGreaterThan(0); // código Stripe preservado
  });

  it("interface não associa proposalId a userId nem oferece 'Ativar assinatura'/checkout", () => {
    const ui = read("client/src/pages/CommercialManagement.tsx") + read("client/src/components/commercial/CommercialProposalsTable.tsx");
    expect(ui).not.toMatch(/userId:\s*proposalId/);
    expect(ui).not.toMatch(/activateSubscription/);
    expect(read("client/src/pages/Plans.tsx")).not.toMatch(/createCheckoutSession/);
    expect(read("client/src/App.tsx")).toMatch(/path=\{"\/planos"\} component=\{\(\) => <Redirect to="\/solicitar-proposta"/);
  });
});

describe("Frente D — administrador de plataforma", () => {
  it("promote/demote passam pela operação transacional auditada (sem updateUserRole + log separado)", () => {
    const src = read("server/routers/adminRouter.ts");
    expect(src).toMatch(/changePlatformAdminRoleAudited\(/);
    expect(src).not.toMatch(/db\.updateUserRole\(/);
    const dbSrc = read("server/db/admin.ts");
    expect(dbSrc).toMatch(/\.where\(eq\(users\.role, "admin"\)\)\.orderBy\(asc\(users\.id\)\)\.for\("update"\)/);
    expect(dbSrc).toMatch(/admins\.length <= 1\) return \{ kind: "last_admin" \}/);
  });
});
