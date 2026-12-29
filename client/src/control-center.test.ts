/**
 * ADMIN-1 — LiciGov Control Center (frontend): shell próprio sem contexto de tenant, rotas protegidas por admin de
 * plataforma, nenhuma funcionalidade fictícia e cabeçalho de organização omitido em lotes só de plataforma.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { isPlatformOrSessionPath, shouldSendOrganizationHeader } from "./lib/controlCenterRequests";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
/** Código sem comentários (documentação pode citar o que o código NÃO faz). */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const PAGES_DIR = "client/src/pages/control-center";
const SHELL_DIR = "client/src/components/control-center";
// Recursivo: as seções do detalhe do cliente (ADMIN-2) ficam em subpasta e seguem as mesmas regras.
const pageFiles = (readdirSync(path.join(ROOT, PAGES_DIR), { recursive: true }) as string[])
  .filter((f) => /\.tsx?$/.test(f)).map((f) => `${PAGES_DIR}/${f}`);
const shellFiles = readdirSync(path.join(ROOT, SHELL_DIR)).map((f) => `${SHELL_DIR}/${f}`);

describe("cabeçalho x-organization-id", () => {
  it("lote só de plataforma/sessão não envia a organização selecionada; lote misto envia", () => {
    expect(shouldSendOrganizationHeader(["controlCenter.overview", "controlCenter.me", "auth.me"])).toBe(false);
    expect(shouldSendOrganizationHeader(["controlCenter.overview", "processes.list"])).toBe(true);
    expect(shouldSendOrganizationHeader(["procurementProcess.list"])).toBe(true);
    expect(shouldSendOrganizationHeader([])).toBe(true);
    expect(isPlatformOrSessionPath("controlCenterX.list")).toBe(false);
  });

  it("main.tsx usa o utilitário no httpBatchLink", () => {
    const main = read("client/src/main.tsx");
    expect(main).toMatch(/headers\(\{ opList \}\)/);
    expect(main).toMatch(/shouldSendOrganizationHeader\(opList\.map\(\(op\) => op\.path\)\)/);
  });
});

describe("shell do Control Center", () => {
  it("AdminLayout e páginas não montam consultas nem contexto de tenant", () => {
    for (const f of [...shellFiles, ...pageFiles]) {
      const src = code(f);
      expect(src, f).not.toMatch(/useOrgRole|SELECTED_ORGANIZATION_ID_STORAGE_KEY|DashboardLayout|institutionalTemplates\.|departmentOperation\.|procurementProcess\.|processes\./);
    }
  });

  it("páginas do Control Center só usam procedures de plataforma (controlCenter.*, admin.* da equipe)", () => {
    for (const f of [...pageFiles, ...shellFiles]) {
      const calls = code(f).match(/trpc\.([a-zA-Z]+)\./g) ?? [];
      for (const c of calls) expect(["trpc.controlCenter.", "trpc.admin."], `${f}: ${c}`).toContain(c);
    }
  });

  it("identidade própria e nenhuma funcionalidade fictícia ('Em breve')", () => {
    expect(read(`${SHELL_DIR}/AdminLayout.tsx`)).toContain("Control Center");
    for (const f of [...shellFiles, ...pageFiles]) expect(read(f), f).not.toMatch(/Em [Bb]reve|toast\.info\("Em breve/);
  });

  it("rotas /admin* do back-office usam withPlatformAdmin (gate de admin de plataforma)", () => {
    const app = read("client/src/App.tsx");
    for (const [route, comp] of [
      ["/admin", "ControlCenterOverviewRoute"],
      ["/admin/clientes", "ControlCenterClientsRoute"],
      ["/admin/clientes/:id", "ControlCenterClientDetailRoute"],
      ["/admin/propostas", "ControlCenterRequestsRoute"],
      ["/admin/licencas", "ControlCenterLicensesRoute"],
      ["/admin/organizacoes", "ControlCenterOrganizationsRoute"],
      ["/admin/equipe", "ControlCenterStaffRoute"],
      ["/admin/documentos", "ControlCenterCompanyDocumentsRoute"], ["/admin/financeiro", "ControlCenterFinanceRoute"], ["/admin/financeiro/contratos/:id", "ControlCenterFinanceContractRoute"],
      ["/admin/financeiro/consumo-ia/:organizationId", "ControlCenterOrganizationAiUsageRoute"],
      ["/admin/seguranca", "ControlCenterSecurityRoute"],
      ["/admin/recuperacao-acesso", "ControlCenterAccessRecoveryRoute"],
    ] as const) {
      expect(app).toContain(`<Route path={"${route}"} component={${comp}} />`);
      expect(app).toMatch(new RegExp(`const ${comp} = withPlatformAdmin\\(`));
    }
    // ADMIN-2 — a tela legada de upload com chave livre foi removida; a rota usa o upload governado.
    expect(app).not.toMatch(/AdminDocuments/);
    expect(app).not.toMatch(/import Admin from "\.\/pages\/Admin"/);
  });

  it("PlatformAdminRoute recusa contas não-admin (inclusive owner institucional) sem consultar dados", () => {
    const src = read(`${SHELL_DIR}/PlatformAdminRoute.tsx`);
    expect(src).toMatch(/user\?\.role !== "admin"/);
    expect(src.indexOf('user?.role !== "admin"')).toBeLessThan(src.indexOf("<AdminLayout "));
    expect(src).not.toMatch(/trpc\./);
  });

  it("enforcement e bootstrap do Owner não são acionáveis pela interface", () => {
    for (const f of [...shellFiles, ...pageFiles]) {
      const src = read(f);
      expect(src, f).not.toMatch(/MODULE_LICENSE_ENFORCEMENT|bootstrapPlatformOwner|platform:owner:bootstrap"\)/);
    }
  });
});

describe("ADMIN-4 — painel do Owner, alertas e segurança", () => {
  it("formata mês, micro-dólares e custo sem converter 'não estimado' em zero", async () => {
    const { costLabel, formatMicroUsd, formatMonth } = await import("./components/control-center/OwnerInsights");
    expect(formatMonth("2026-12")).toBe("dez/2026");
    expect(formatMonth("2026-01")).toBe("jan/2026");
    expect(formatMicroUsd(12_345)).toMatch(/^US\$ 0[.,]0123$/);
    expect(costLabel({ calls: 0, unmeteredCalls: 0, unpricedCalls: 0, costMicroUsd: 0 })).toBe("—");
    expect(costLabel({ calls: 3, unmeteredCalls: 0, unpricedCalls: 3, costMicroUsd: 0 })).toBe("não estimado");
    expect(costLabel({ calls: 2, unmeteredCalls: 2, unpricedCalls: 0, costMicroUsd: 0 })).toBe("não estimado");
    expect(costLabel({ calls: 4, unmeteredCalls: 0, unpricedCalls: 1, costMicroUsd: 500 })).toMatch(/\(parcial\)$/);
    expect(costLabel({ calls: 4, unmeteredCalls: 0, unpricedCalls: 0, costMicroUsd: 500 })).not.toMatch(/parcial|não estimado/);
  });

  it("bloqueio de MFA no shell: só com a política ligada, sessão sem MFA e fora de Segurança", async () => {
    const { mfaGateActive, CONTROL_CENTER_NAV, CONTROL_CENTER_SECURITY_PATH } = await import("./components/control-center/AdminLayout");
    expect(mfaGateActive(undefined, "/admin")).toBe(false);
    expect(mfaGateActive({ mfaRequired: false, sessionAmr: "pwd" }, "/admin")).toBe(false);
    expect(mfaGateActive({ mfaRequired: true, sessionAmr: "mfa" }, "/admin")).toBe(false);
    expect(mfaGateActive({ mfaRequired: true, sessionAmr: "pwd" }, "/admin")).toBe(true);
    expect(mfaGateActive({ mfaRequired: true, sessionAmr: "pwd" }, "/admin/financeiro")).toBe(true);
    expect(mfaGateActive({ mfaRequired: true, sessionAmr: "pwd" }, CONTROL_CENTER_SECURITY_PATH)).toBe(false);
    const security = CONTROL_CENTER_NAV.find((i) => i.path === CONTROL_CENTER_SECURITY_PATH);
    expect(security?.capability).toBeUndefined();
  });

  it("segredo TOTP agrupado para digitação manual", async () => {
    const { groupSecret } = await import("./pages/control-center/ControlCenterSecurity");
    expect(groupSecret("ABCDEFGHIJKLMNOP")).toBe("ABCD EFGH IJKL MNOP");
    expect(groupSecret("ABCDEF")).toBe("ABCD EF");
  });

  it("login trata a segunda etapa sem criar sessão antes do código", () => {
    const src = code("client/src/pages/Login.tsx");
    expect(src).toMatch(/trpc\.auth\.verifyMfa\.useMutation/);
    expect(src).toMatch(/"mfaRequired" in data && data\.mfaRequired/);
    // ADMIN-UX-01 — o atributo vem do modo de apresentação; o autenticador (modo inicial) mantém "one-time-code".
    expect(src).toMatch(/autoComplete=\{mfaCopy\.autoComplete\}/);
    expect(read("client/src/lib/mfaLoginModes.ts")).toMatch(/autoComplete: "one-time-code"/);
  });

  it("a interface não liga a política de MFA nem o envio de alertas (configuração do ambiente)", () => {
    for (const f of [...shellFiles, ...pageFiles]) {
      const src = code(f);
      expect(src, f).not.toMatch(/PLATFORM_ADMIN_MFA_REQUIRED\s*=|setVariable|alertEmailsEnabled\s*:/);
    }
  });
});
