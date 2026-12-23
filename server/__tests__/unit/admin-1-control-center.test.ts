/**
 * ADMIN-1 — Fundação do LiciGov Control Center (unitário, sem banco).
 * O comportamento real (MySQL, concorrência, auditoria fail-closed) está em
 * `integration/admin-1-control-center-mysql-smoke.test.ts`.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  DELEGABLE_PLATFORM_CAPABILITIES,
  PLATFORM_CAPABILITIES,
  canManagePlatformStaff,
  capabilityActiveKey,
  hasPlatformCapability,
  resolvePlatformAuthority,
} from "../../domain/platformCapabilities";
import {
  calendarDateInSaoPaulo,
  computeModuleLicenseStatus,
  decideLicensedOperation,
  licenseCurrentKey,
  parseCalendarDate,
  resolveLicenseRows,
  validateGovernedTransition,
  validateLicenseTerm,
  type LicenseRow,
} from "../../domain/licenseResolution";
import { getModuleLicenseEnforcementConfig, isOrganizationInEnforcementScope } from "../../config/licensing";
import { governedLicenseRequestHash } from "../../db/licenseGovernance";
import { legacyExpirationToCalendarDate } from "../../services/moduleLicensingService";
import { normalizeClientCnpj, sameCnpj } from "../../domain/commercialClient";

const root = path.resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

describe("autoridade da plataforma (capacidades)", () => {
  it("não-admin nunca tem capacidade, mesmo com concessão gravada (fail-closed)", () => {
    for (const role of ["user", "", null, undefined, "owner"]) {
      const a = resolvePlatformAuthority({ role, grantedCapabilities: ["platform.owner", "commercial.manage"], activeOwnerCount: 1 });
      expect(a).toMatchObject({ isPlatformAdmin: false, isOwner: false, capabilities: [] });
      expect(canManagePlatformStaff(a)).toBe(false);
      expect(hasPlatformCapability(a, "commercial.manage")).toBe(false);
    }
  });

  it("transição (sem Owner): admin mantém o acesso atual (delegáveis), mas NUNCA platform.owner automático", () => {
    const a = resolvePlatformAuthority({ role: "admin", grantedCapabilities: [], activeOwnerCount: 0 });
    expect(a.mode).toBe("transition");
    expect(a.isOwner).toBe(false);
    expect(a.capabilities).toEqual([...DELEGABLE_PLATFORM_CAPABILITIES]);
    expect(a.capabilities).not.toContain("platform.owner");
    expect(canManagePlatformStaff(a)).toBe(true); // comportamento atual preservado (com proteção do último admin)
    // Concessão de Owner sem modo governado não é possível por construção (activeOwnerCount = 0).
    expect(resolvePlatformAuthority({ role: "admin", grantedCapabilities: ["platform.owner"], activeOwnerCount: 0 }).isOwner).toBe(false);
  });

  it("governado: Owner tem tudo; admin comum só o que foi concedido; capacidade desconhecida é ignorada", () => {
    const owner = resolvePlatformAuthority({ role: "admin", grantedCapabilities: ["platform.owner"], activeOwnerCount: 1 });
    expect(owner).toMatchObject({ mode: "governed", isOwner: true, capabilities: [...PLATFORM_CAPABILITIES] });
    expect(canManagePlatformStaff(owner)).toBe(true);
    const staff = resolvePlatformAuthority({ role: "admin", grantedCapabilities: ["finance.manage", "root.everything"], activeOwnerCount: 1 });
    expect(staff).toMatchObject({ mode: "governed", isOwner: false, capabilities: ["finance.manage"] });
    expect(canManagePlatformStaff(staff)).toBe(false);
    expect(hasPlatformCapability(staff, "licensing.manage")).toBe(false);
  });

  it("chave da concessão vigente é determinística por usuário+capacidade", () => {
    expect(capabilityActiveKey(42, "commercial.manage")).toBe("42:commercial.manage");
  });
});

const row = (over: Partial<LicenseRow>): LicenseRow => ({
  id: "r1", organizationId: 10, businessDomainCode: "contratos", plan: "professional", active: 1,
  activationDate: "2026-01-01", expirationDate: null, currentKey: null, commercialStatus: null, rowVersion: 0,
  reactivatedAt: null, createdAt: "2026-01-01 00:00:00", ...over,
});

describe("licenças — resolução sem escolha automática", () => {
  it("vigente governada prevalece; legado único é identificado; dois legados ⇒ ambíguo (nada é escolhido)", () => {
    const key = licenseCurrentKey(10, "contratos");
    expect(resolveLicenseRows([], 10, "contratos")).toEqual({ kind: "none" });
    expect(resolveLicenseRows([row({ id: "a" })], 10, "contratos")).toMatchObject({ kind: "legacy_single", row: { id: "a" } });
    expect(resolveLicenseRows([row({ id: "a" }), row({ id: "b" })], 10, "contratos")).toMatchObject({ kind: "ambiguous" });
    expect(resolveLicenseRows([row({ id: "a" }), row({ id: "b", currentKey: key })], 10, "contratos")).toMatchObject({ kind: "current", row: { id: "b" } });
    expect(resolveLicenseRows([row({ id: "a", organizationId: 11 })], 10, "contratos")).toEqual({ kind: "none" });
  });

  it("estados: ativa, próxima do vencimento, expirada, suspensa, reativada, não contratada", () => {
    const today = "2026-12-07";
    const st = (r: Partial<LicenseRow>) => computeModuleLicenseStatus([row(r)], 10, "contratos", today).state;
    expect(computeModuleLicenseStatus([], 10, "contratos", today).state).toBe("not_contracted");
    expect(st({})).toBe("active");
    expect(st({ expirationDate: "2027-12-31" })).toBe("active");
    expect(st({ expirationDate: "2027-01-06" })).toBe("expiring_soon"); // 30 dias
    expect(st({ expirationDate: "2026-12-07" })).toBe("expiring_soon"); // vence hoje: ainda vigente
    expect(st({ expirationDate: "2026-12-06" })).toBe("expired");
    expect(st({ active: 0 })).toBe("suspended");
    expect(st({ commercialStatus: "suspended", active: 1 })).toBe("suspended");
    expect(st({ reactivatedAt: "2026-11-01 10:00:00" })).toBe("reactivated");
    // Início futuro: contratada, mas ainda não vigente (não libera operação nova).
    expect(st({ activationDate: "2026-12-08", expirationDate: "2027-12-31" })).toBe("scheduled");
    expect(st({ activationDate: "2026-12-07" })).toBe("active");
    expect(decideLicensedOperation({ state: "scheduled" }, "module_exclusive_new_operation").allowed).toBe(false);
    expect(decideLicensedOperation({ state: "scheduled" }, "history_read").allowed).toBe(true);
  });

  it("idempotência: o hash do pedido distingue campo ausente de campo limpo e qualquer valor diferente", () => {
    const base = { organizationId: 10, businessDomainCode: "contratos" as const, action: "renew" as const, validUntil: "2099-12-31" };
    expect(governedLicenseRequestHash(base)).toBe(governedLicenseRequestHash({ ...base }));
    expect(governedLicenseRequestHash(base)).not.toBe(governedLicenseRequestHash({ ...base, validUntil: "2098-12-31" }));
    expect(governedLicenseRequestHash({ ...base, validUntil: undefined })).not.toBe(governedLicenseRequestHash({ ...base, validUntil: null }));
    expect(governedLicenseRequestHash(base)).not.toBe(governedLicenseRequestHash({ ...base, expectedRowVersion: 2 }));
    expect(governedLicenseRequestHash(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("fachada legada: data-hora vira a data de calendário de São Paulo (sem deslocar o término em um dia)", () => {
    expect(legacyExpirationToCalendarDate("2027-01-01")).toBe("2027-01-01");
    expect(legacyExpirationToCalendarDate("2027-01-01T02:00:00.000Z")).toBe("2026-12-31");
    expect(legacyExpirationToCalendarDate("2027-01-01T15:00:00.000Z")).toBe("2027-01-01");
    expect(legacyExpirationToCalendarDate(null)).toBeNull();
  });

  it("data inválida é sinalizada (integridade), sem quebrar a leitura", () => {
    const s = computeModuleLicenseStatus([row({ expirationDate: "2026-02-30" })], 10, "contratos", "2026-12-07");
    expect(s.integrity).toBe("invalid_date");
    expect(s.validUntil).toBeNull();
  });

  it("par ambíguo: leitura permissiva marcada como ambígua, sem id/versão (mutação exige reconciliação)", () => {
    const s = computeModuleLicenseStatus([row({ id: "a", active: 0 }), row({ id: "b", active: 1 })], 10, "contratos", "2026-12-07");
    expect(s).toMatchObject({ state: "active", integrity: "ambiguous", source: "ambiguous", licenseId: null, rowVersion: null, candidateCount: 2 });
  });

  it("datas de calendário inequívocas (fuso de São Paulo, datas reais)", () => {
    expect(calendarDateInSaoPaulo(new Date("2026-12-08T02:30:00Z"))).toBe("2026-12-07");
    expect(parseCalendarDate("2026-02-29")).toBeNull();
    expect(parseCalendarDate("2028-02-29")).toBe("2028-02-29");
    expect(parseCalendarDate("2026-01-01T10:00:00.000Z")).toBe("2026-01-01");
    expect(parseCalendarDate("01/02/2026")).toBeNull();
  });

  it("transições governadas válidas e recusadas", () => {
    expect(validateGovernedTransition("grant", null)).toBeNull();
    expect(validateGovernedTransition("grant", { commercialStatus: "active" })).toMatch(/já possui/);
    expect(validateGovernedTransition("renew", null)).toMatch(/não está contratado/);
    expect(validateGovernedTransition("suspend", { commercialStatus: "suspended" })).toMatch(/já está suspensa/);
    expect(validateGovernedTransition("reactivate", { commercialStatus: "active" })).toMatch(/suspensa/);
    expect(validateGovernedTransition("reactivate", { commercialStatus: "suspended" })).toBeNull();
  });

  it("vigência: AAAA-MM-DD, término opcional, nunca anterior ao início nem no passado", () => {
    const today = "2026-12-07";
    expect(validateLicenseTerm({}, today)).toEqual({ ok: true, validFrom: today, validUntil: null });
    expect(validateLicenseTerm({ validUntil: "2027-12-31" }, today)).toEqual({ ok: true, validFrom: today, validUntil: "2027-12-31" });
    expect(validateLicenseTerm({ validFrom: "2027-01-10", validUntil: "2027-01-01" }, today)).toMatchObject({ ok: false });
    expect(validateLicenseTerm({ validUntil: "2026-12-06" }, today)).toMatchObject({ ok: false });
    expect(validateLicenseTerm({ validUntil: "31/12/2027" }, today)).toMatchObject({ ok: false });
    expect(validateLicenseTerm({ validFrom: "2027-1-1" }, today)).toMatchObject({ ok: false });
  });

  it("política: só operação exclusiva NOVA é restringível; histórico, exportação e atos institucionais nunca", () => {
    for (const state of ["expired", "suspended", "not_contracted"] as const) {
      expect(decideLicensedOperation({ state }, "module_exclusive_new_operation").allowed).toBe(false);
      for (const op of ["history_read", "history_export", "shared_dependency", "institutional_act", "preparatory", "platform_admin"] as const) {
        expect(decideLicensedOperation({ state }, op).allowed).toBe(true);
      }
    }
    for (const state of ["active", "expiring_soon", "reactivated"] as const) {
      expect(decideLicensedOperation({ state }, "module_exclusive_new_operation").allowed).toBe(true);
    }
  });
});

describe("configuração do enforcement (inativo por padrão)", () => {
  it("padrão off; valores inválidos ⇒ off; escopo explícito", () => {
    expect(getModuleLicenseEnforcementConfig({})).toEqual({ mode: "off", scope: [], invalid: false });
    expect(getModuleLicenseEnforcementConfig({ MODULE_LICENSE_ENFORCEMENT: "bloquear" })).toMatchObject({ mode: "off", invalid: true });
    expect(getModuleLicenseEnforcementConfig({ MODULE_LICENSE_ENFORCEMENT: "enforce", MODULE_LICENSE_ENFORCEMENT_ORG_IDS: "5, 7" })).toEqual({ mode: "enforce", scope: [5, 7], invalid: false });
    expect(getModuleLicenseEnforcementConfig({ MODULE_LICENSE_ENFORCEMENT: "enforce", MODULE_LICENSE_ENFORCEMENT_ORG_IDS: "5,abc" })).toMatchObject({ mode: "off", invalid: true });
    expect(getModuleLicenseEnforcementConfig({ MODULE_LICENSE_ENFORCEMENT: "observe", MODULE_LICENSE_ENFORCEMENT_ORG_IDS: "*" })).toMatchObject({ mode: "observe", scope: "all" });
  });

  it("escopo vazio não atinge órgão algum; off nunca atinge", () => {
    const enforceNobody = getModuleLicenseEnforcementConfig({ MODULE_LICENSE_ENFORCEMENT: "enforce" });
    expect(isOrganizationInEnforcementScope(enforceNobody, 1)).toBe(false);
    expect(isOrganizationInEnforcementScope({ mode: "off", scope: "all", invalid: false }, 1)).toBe(false);
    expect(isOrganizationInEnforcementScope({ mode: "enforce", scope: [3], invalid: false }, 3)).toBe(true);
  });
});

describe("cliente comercial — CNPJ", () => {
  it("normaliza, valida e compara grafias", () => {
    expect(normalizeClientCnpj("11.222.333/0001-81")).toEqual({ ok: true, cnpj: "11222333000181" });
    expect(normalizeClientCnpj("")).toEqual({ ok: true, cnpj: null });
    expect(normalizeClientCnpj("11.111.111/1111-11")).toMatchObject({ ok: false });
    expect(sameCnpj("11.222.333/0001-81", "11222333000181")).toBe(true);
    expect(sameCnpj(null, "11222333000181")).toBe(false);
  });
});

describe("estrutura — Control Center isolado do tenant e enforcement central", () => {
  it("controlCenterRouter usa apenas procedures de PLATAFORMA (nunca tenant/institucional/público)", () => {
    const src = read("server/routers/controlCenterRouter.ts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(src).not.toMatch(/\btenantProcedure\b|\binstitutionalProcedure\b|\borgRoleProcedure\b|\bpublicProcedure\b|\bprotectedProcedure\b/);
    expect(src).toMatch(/platformAdminProcedure/);
    expect(src).toMatch(/platformOwnerProcedure/);
    expect(read("server/routers.ts")).toMatch(/controlCenter:\s*controlCenterRouter/);
  });

  it("as entradas exclusivas mapeadas aplicam requireModuleLicense com o domínio correto", () => {
    const expectations: Array<[string, string, number]> = [
      ["server/routers/procurementProcessRouter.ts", "processo_licitatorio", 1],
      ["server/routers/procurementProcessRouter.ts", "parecer_juridico", 1],
      ["server/routers/directProcurementRouter.ts", "contratacao_direta", 1],
      ["server/routers/directProcurementRouter.ts", "parecer_juridico", 1],
      ["server/routers/directContractsRouter.ts", "contratacao_direta", 1],
      ["server/routers/contractsRouter.ts", "contratos", 1],
      ["server/routers/contractWorkspaceRouter.ts", "contratos", 2],
      ["server/routers/contractWorkspaceRouter.ts", "parecer_juridico", 1],
      ["server/routers/legalOpinionWorkspaceRouter.ts", "parecer_juridico", 2],
      ["server/routers/taskRouter.ts", "gestao_departamento", 1],
    ];
    let total = 0;
    for (const [file, code, n] of expectations) {
      const count = read(file).split(`requireModuleLicense("${code}")`).length - 1;
      expect({ file, code, count }).toEqual({ file, code, count: n });
      total += n;
    }
    expect(total).toBe(12);
    // ADMIN-6 — o contrato derivado da Contratação Direta aceita a licença de Contratos OU da Direta (11ª entrada).
    const ws = read("server/routers/contractWorkspaceRouter.ts");
    expect(ws).toMatch(/createFromDirectProcurement: orgRoleProcedure\("operator"\)\.use\(requireAnyModuleLicense\(\["contratos", "contratacao_direta"\]\)\)/);
    expect(ws).toMatch(/requireRatifiedDirectSource: ctx\.moduleLicenseGrantedBy === "contratacao_direta"/);
    expect(ws.split("requireAnyModuleLicense(").length - 1).toBe(1);
  });

  it("enforcement não toca o fluxo do Prompt 16 (parecer externo / dispensa fundamentada)", () => {
    const src = read("server/routers/directProcurementRouter.ts");
    const gatedLines = src.split("\n").filter((l) => l.includes("requireModuleLicense("));
    expect(gatedLines).toHaveLength(2);
    expect(src).not.toMatch(/registerExternalLegalOpinion[\s\S]{0,200}requireModuleLicense/);
  });

  it("rotas comerciais legadas exigem capacidade de plataforma; empenho exige finance.manage", () => {
    const src = read("server/routers/commercialRouter.ts");
    expect(src).toMatch(/platformCapabilityProcedure\("commercial\.manage"\)/);
    expect(src).toMatch(/platformCapabilityProcedure\("finance\.manage"\)/);
    expect(read("server/routers/tenantOnboardingRouter.ts")).toMatch(/platformCapabilityProcedure\("commercial\.manage"\)/);
  });

  it("migration 0322 é aditiva (sem DROP/MODIFY/RENAME/TRUNCATE/DELETE/UPDATE) e não escolhe licença legada", () => {
    const sql = read("drizzle/0322_control_center_foundation.sql");
    const ddl = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(ddl).not.toMatch(/\b(DROP|MODIFY|RENAME|TRUNCATE|DELETE|UPDATE)\b/i);
    expect(ddl).toMatch(/ADD CONSTRAINT `licensed_modules_current_key` UNIQUE\(`current_key`\)/);
  });

  it("acesso técnico do admin a órgão exige tenant.support ANTES de revelar a organização; rebaixamento revoga concessões", () => {
    const trpc = read("server/_core/trpc.ts");
    const branch = trpc.slice(trpc.indexOf("if (ctx.user.role === 'admin' && !institutionalWorkspace)"));
    expect(branch.indexOf('hasPlatformCapability(platformAuthority, "tenant.support")')).toBeGreaterThan(0);
    expect(branch.indexOf('hasPlatformCapability(platformAuthority, "tenant.support")')).toBeLessThan(branch.indexOf("db.getOrganizationById(organizationId)"));
    expect(read("server/db/admin.ts")).toMatch(/revokeAllActiveGrantsForDemotionInTx\(tx,/);
    expect(read("server/routers/organizationsRouter.ts")).toMatch(/adminCreate: platformCapabilityProcedure\("commercial\.manage"\)/);
    const adminRouterSrc = read("server/routers/adminRouter.ts");
    for (const proc of ["listUsers", "getUserStats", "getAuditLogs"]) expect(adminRouterSrc).toMatch(new RegExp(`${proc}: platformStrategicProcedure`));
  });

  it("bootstrap do Owner é comando explícito, confirmado e por e-mail informado (sem heurística)", () => {
    const src = read("scripts/bootstrap-platform-owner.ts");
    expect(src).toMatch(/PLATFORM_OWNER_BOOTSTRAP_CONFIRM/);
    expect(src).toMatch(/PLATFORM_OWNER_BOOTSTRAP_EMAIL/);
    expect(read("package.json")).toMatch(/"platform:owner:bootstrap": "tsx scripts\/bootstrap-platform-owner\.ts"/);
    expect(read("server/_core/index.ts")).not.toMatch(/bootstrapPlatformOwner/);
  });
});
