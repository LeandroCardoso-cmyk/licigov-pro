/**
 * ACCESS-UX-01 — alternância Control Center × ambiente institucional (frontend, lógica pura + contratos de composição).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  WORKSPACE_MODE_STORAGE_KEY,
  activeWorkspaceStillAuthorized,
  applyTechnicalAccess,
  applyWorkspace,
  initialWorkspace,
  needsWorkspaceChoice,
  readActiveWorkspace,
  readLastWorkspace,
  rememberLastWorkspace,
  workspaceRequestHeaders,
} from "./lib/workspaceContext";
import { SESSION_SCOPED_STORAGE_KEYS, clearSessionScopedState } from "./_core/sessionState";
import { shouldSendOrganizationHeader } from "./lib/controlCenterRequests";
import { SELECTED_ORGANIZATION_ID_STORAGE_KEY } from "./const";
import { canSeeTemplatesFlagControl } from "./lib/featureFlags/templatesFlagSurface";

function memStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
    dump: () => Object.fromEntries(m),
  };
}

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");
const WS = (orgs: Array<[number, string]>, controlCenter = true) => ({
  controlCenter,
  organizations: orgs.map(([id, role]) => ({ id, nome: `Org ${id}`, role })),
});

describe("estado do ambiente e cabeçalhos", () => {
  it("institucional envia organização + x-licigov-workspace; Control Center não envia nada", () => {
    const s = memStorage();
    applyWorkspace(s, { target: "institutional", organizationId: 3 });
    expect(readActiveWorkspace(s)).toEqual({ kind: "institutional", organizationId: 3 });
    expect(workspaceRequestHeaders(s)).toEqual({ "x-organization-id": "3", "x-licigov-workspace": "institutional" });
    applyWorkspace(s, { target: "control_center" });
    expect(readActiveWorkspace(s)).toEqual({ kind: "none" });
    expect(workspaceRequestHeaders(s)).toEqual({});
  });

  it("acesso técnico (gerenciar órgão no Control Center) nunca liga o modo institucional", () => {
    const s = memStorage({ [WORKSPACE_MODE_STORAGE_KEY]: "institutional" });
    applyTechnicalAccess(s, 7);
    expect(readActiveWorkspace(s)).toEqual({ kind: "organization", organizationId: 7 });
    expect(workspaceRequestHeaders(s)).toEqual({ "x-organization-id": "7" });
  });

  it("valor de organização inválido no storage não vira cabeçalho", () => {
    for (const bad of ["abc", "0", "-1", "1.5", "1e3", ""]) {
      expect(workspaceRequestHeaders(memStorage({ [SELECTED_ORGANIZATION_ID_STORAGE_KEY]: bad }))).toEqual({});
    }
  });

  it("modo do ambiente é estado de SESSÃO (some no logout/login); preferência do dispositivo permanece", () => {
    expect(SESSION_SCOPED_STORAGE_KEYS).toContain(WORKSPACE_MODE_STORAGE_KEY);
    const s = memStorage();
    applyWorkspace(s, { target: "institutional", organizationId: 3 });
    rememberLastWorkspace(s, 42, { target: "institutional", organizationId: 3 });
    clearSessionScopedState(s);
    expect(readActiveWorkspace(s)).toEqual({ kind: "none" });
    expect(readLastWorkspace(s, 42)).toEqual({ target: "institutional", organizationId: 3 });
    expect(readLastWorkspace(s, 43)).toBeNull(); // outro usuário na mesma estação não herda
  });

  it("seletor de ambiente (myWorkspaces / recordWorkspaceSwitch) não carrega a organização do ambiente anterior", () => {
    expect(shouldSendOrganizationHeader(["organizations.myWorkspaces"])).toBe(false);
    expect(shouldSendOrganizationHeader(["organizations.recordWorkspaceSwitch", "auth.me"])).toBe(false);
    expect(shouldSendOrganizationHeader(["organizations.getCurrent"])).toBe(true);
  });
});

describe("decisões de ambiente (sempre reconferidas contra os vínculos do servidor)", () => {
  it("ambiente inicial: último institucional só se ainda autorizado; senão Control Center para conta de plataforma", () => {
    const last = { target: "institutional" as const, organizationId: 3 };
    expect(initialWorkspace(WS([[3, "manager"]]), last)).toEqual(last);
    expect(initialWorkspace(WS([[4, "manager"]]), last)).toEqual({ target: "control_center" }); // vínculo revogado
    expect(initialWorkspace(WS([]), null)).toEqual({ target: "control_center" });
    expect(initialWorkspace(WS([[3, "viewer"]], false), null)).toBeNull(); // servidor: servidor resolve
  });

  it("conta de plataforma sem órgão escolhido ⇒ escolha de ambiente; servidor com 1 vínculo ⇒ não", () => {
    expect(needsWorkspaceChoice({ kind: "none" }, WS([]), true)).toBe(true);
    expect(needsWorkspaceChoice({ kind: "none" }, WS([[1, "viewer"]], false), false)).toBe(false);
    expect(needsWorkspaceChoice({ kind: "none" }, WS([[1, "viewer"], [2, "viewer"]], false), false)).toBe(true);
    expect(needsWorkspaceChoice({ kind: "institutional", organizationId: 1 }, WS([[1, "viewer"]]), true)).toBe(false);
  });

  it("revogação: órgão institucional fora da lista ⇒ não autorizado; acesso técnico não depende de vínculo", () => {
    expect(activeWorkspaceStillAuthorized({ kind: "institutional", organizationId: 9 }, WS([[3, "manager"]]), true)).toBe(false);
    expect(activeWorkspaceStillAuthorized({ kind: "institutional", organizationId: 3 }, WS([[3, "manager"]]), true)).toBe(true);
    expect(activeWorkspaceStillAuthorized({ kind: "organization", organizationId: 9 }, WS([]), true)).toBe(true);
    expect(activeWorkspaceStillAuthorized({ kind: "organization", organizationId: 9 }, WS([[3, "viewer"]], false), false)).toBe(false);
  });
});

describe("composição da interface", () => {
  it("main.tsx injeta os cabeçalhos pelo utilitário do ambiente (sem ler a organização diretamente)", () => {
    const main = read("client/src/main.tsx");
    expect(main).toMatch(/workspaceRequestHeaders\(browserStorage\(\)\)/);
    expect(main).not.toMatch(/localStorage\.getItem\(SELECTED_ORGANIZATION_ID_STORAGE_KEY\)/);
  });

  it("alternância: servidor valida antes; cache cancelado e descartado; recarga completa no destino", () => {
    const hook = read("client/src/components/environment/useWorkspaceSwitch.ts");
    const order = ["confirmPendingLeave()", "record.mutateAsync(ws)", "queryClient.cancelQueries()", "queryClient.clear()", "applyWorkspace(storage, ws)", "window.location.assign("];
    const idx = order.map((s) => hook.indexOf(s));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });

  it("shell do órgão: escolha de ambiente antes do shell; atalhos de plataforma ocultos no ambiente institucional", () => {
    const layout = read("client/src/components/DashboardLayout.tsx");
    expect(layout).toMatch(/<WorkspaceGate /);
    expect(layout).toMatch(/!item\.adminOnly \|\| showPlatformItems/);
    expect(layout).toMatch(/<WorkspaceMenuItems /);
    expect(layout).toMatch(/data-testid="active-workspace-label"/);
  });

  it("Control Center oferece o caminho ao ambiente institucional; 'gerenciar órgão' continua acesso técnico", () => {
    expect(read("client/src/components/control-center/AdminLayout.tsx")).toMatch(/<ControlCenterWorkspaceSwitch /);
    const orgs = read("client/src/pages/AdminOrganizacoes.tsx");
    expect(orgs).toMatch(/applyTechnicalAccess\(browserStorage\(\), organizationId\)/);
  });

  it("autoridades separadas: controle de plataforma (flag de Modelos) não aparece no ambiente institucional", () => {
    expect(canSeeTemplatesFlagControl("admin", false)).toBe(true);
    expect(canSeeTemplatesFlagControl("admin", true)).toBe(false);
    expect(canSeeTemplatesFlagControl("user", false)).toBe(false);
    expect(read("client/src/components/institutionalTemplates/TemplateActivationCard.tsx"))
      .toMatch(/canSeeTemplatesFlagControl\(user\?\.role, readActiveWorkspace\(browserStorage\(\)\)\.kind === "institutional"\)/);
  });
});
