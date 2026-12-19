/**
 * ACCESS-UX-01 — contrato do `resolveTenant` para a conta de plataforma no AMBIENTE INSTITUCIONAL (sem banco).
 *
 * `x-licigov-workspace: institutional` só REDUZ privilégio: a conta de plataforma deixa o acesso técnico (`tenant.support`,
 * papel projetado, auditoria cross-tenant) e passa a ser resolvida pela membership REAL, com o papel global rebaixado a
 * `user` dentro das procedures de tenant. Sem membership ⇒ FORBIDDEN, sem cair no acesso técnico. MFA preservado.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { TRPCError } from "@trpc/server";

vi.mock("../../db/platformAuthority", async (importOriginal) => {
  const { resolvePlatformAuthority } = await import("../../domain/platformCapabilities");
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    loadPlatformAuthority: vi.fn(async (_userId: number, role: string | null | undefined) =>
      resolvePlatformAuthority({ role, grantedCapabilities: [], activeOwnerCount: 0 })),
  };
});
vi.mock("../../db", () => ({
  getOrganizationById: vi.fn().mockResolvedValue({ id: 3, nome: "Org SINTÉTICA", ativo: true }),
  createAuditLog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../services/tenantService", () => ({ resolveTenantForUser: vi.fn(), getMembership: vi.fn() }));

import * as db from "../../db";
import { resolveTenantForUser } from "../../services/tenantService";
import { router, tenantProcedure, orgRoleProcedure } from "../../_core/trpc";

const probe = router({
  who: tenantProcedure.query(({ ctx }) => ({
    globalRole: ctx.user.role,
    organizationId: ctx.organizationId,
    orgRole: ctx.orgMembership.role,
    technical: ctx.platformAdminAccess,
    institutionalWorkspace: ctx.institutionalWorkspace,
  })),
  write: orgRoleProcedure("operator").mutation(() => "ok"),
});

const resolveMock = vi.mocked(resolveTenantForUser);
const auditMock = vi.mocked(db.createAuditLog);

function caller(role: "admin" | "user", headers: Record<string, string>, sessionAmr: "pwd" | "mfa" = "mfa") {
  return probe.createCaller({
    user: { id: 50, role, name: "Sintético", email: "s@teste.local" },
    req: { headers, ip: "127.0.0.1" },
    res: {},
    sessionAmr,
    correlationId: "test-access-ux-01",
  } as unknown as Parameters<typeof probe.createCaller>[0]);
}

function membership(role: "owner" | "admin" | "manager" | "operator" | "viewer", organizationId = 3) {
  return { organizationId, membership: { id: 9, organizationId, userId: 50, role, invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() }, organizationActive: true };
}

const INST = { "x-organization-id": "3", "x-licigov-workspace": "institutional" };

describe("ACCESS-UX-01 — resolveTenant com ambiente institucional", () => {
  beforeEach(() => { resolveMock.mockReset(); auditMock.mockClear(); });
  afterEach(() => { delete process.env.PLATFORM_ADMIN_MFA_REQUIRED; });

  it("A — conta de plataforma COM membership: resolvida pela membership real, papel global rebaixado, sem acesso técnico", async () => {
    resolveMock.mockResolvedValue(membership("manager"));
    const r = await caller("admin", INST).who();
    expect(r).toEqual({ globalRole: "user", organizationId: 3, orgRole: "manager", technical: false, institutionalWorkspace: true });
    expect(resolveMock).toHaveBeenCalledTimes(1);
    expect(auditMock).not.toHaveBeenCalled(); // não passa pelo acesso técnico (tenant.support)
  });

  it("B — conta de plataforma SEM membership: FORBIDDEN, sem cair no acesso técnico", async () => {
    resolveMock.mockRejectedValue(new TRPCError({ code: "FORBIDDEN", message: "Sem acesso à organização solicitada." }));
    await expect(caller("admin", INST).who()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auditMock).not.toHaveBeenCalled();
    expect(vi.mocked(db.getOrganizationById)).not.toHaveBeenCalled();
  });

  it("D — visualizador continua visualizador (papel de plataforma não supre o RBAC do órgão)", async () => {
    resolveMock.mockResolvedValue(membership("viewer"));
    await expect(caller("admin", INST).write()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("membership inativa ⇒ FORBIDDEN", async () => {
    const m = membership("operator");
    resolveMock.mockResolvedValue({ ...m, membership: { ...m.membership, ativo: false } });
    await expect(caller("admin", INST).who()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("sem o cabeçalho (ou com valor não exato) ⇒ acesso TÉCNICO preservado (tenant.support + auditoria)", async () => {
    for (const v of [undefined, "Institutional", "1", "institutional-x"]) {
      auditMock.mockClear();
      const headers: Record<string, string> = { "x-organization-id": "3" };
      if (v) headers["x-licigov-workspace"] = v;
      const r = await caller("admin", headers).who();
      expect(r).toMatchObject({ globalRole: "admin", technical: true, institutionalWorkspace: false });
      expect(auditMock).toHaveBeenCalledTimes(1);
    }
    expect(resolveMock).not.toHaveBeenCalled();
  });

  it("conta de órgão com o cabeçalho: nada muda (cabeçalho ignorado, membership como sempre)", async () => {
    resolveMock.mockResolvedValue(membership("operator"));
    const r = await caller("user", INST).who();
    expect(r).toEqual({ globalRole: "user", organizationId: 3, orgRole: "operator", technical: false, institutionalWorkspace: false });
  });

  it("H — MFA: com a política ligada, sessão só de senha da conta de plataforma é recusada também no ambiente institucional", async () => {
    process.env.PLATFORM_ADMIN_MFA_REQUIRED = "true";
    resolveMock.mockResolvedValue(membership("owner"));
    await expect(caller("admin", INST, "pwd").who()).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("MFA_REQUIRED") });
    expect(resolveMock).not.toHaveBeenCalled();
    const ok = await caller("admin", INST, "mfa").who();
    expect(ok.orgRole).toBe("owner");
  });
});
