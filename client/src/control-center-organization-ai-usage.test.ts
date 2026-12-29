/** CONTROL-CENTER-SCOPE-01 — a página de um órgão não tem caminho, no navegador, para a visão de todos os órgãos. */
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loginAddress } from "./components/control-center/PlatformAdminRoute";
import { parseOrganizationId } from "./pages/control-center/ControlCenterOrganizationAiUsage";
import { type AiUsageBreakdown, AiBreakdownView } from "./pages/control-center/economics/AiBreakdownView";
import { isSafeReturnTo } from "./utils/safeReturnTo";

(globalThis as { React?: typeof React }).React = React;
const code = (p: string) => readFileSync(`client/src/${p}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const PAGE = "pages/control-center/ControlCenterOrganizationAiUsage.tsx";

describe("consumo de IA de um órgão", () => {
  it("só aceita número inteiro positivo no endereço", () => {
    expect(parseOrganizationId("3")).toBe(3);
    for (const v of [undefined, "", "0", "03", "-3", "3abc", "3.5", " 3", "todos", "12345678901"]) expect(parseOrganizationId(v), String(v)).toBeNull();
  });

  it("a página faz uma única consulta, a do órgão, e nunca reaproveita dado de outra chave", () => {
    const src = code(PAGE);
    expect(src.match(/trpc\.[\w.]+/g)).toEqual(["trpc.controlCenter.economics.organizationAiUsage.useQuery"]);
    expect(src).toMatch(/enabled: organizationId !== null && validMonth/);
    expect(src).not.toMatch(/placeholderData|keepPreviousData|aiBreakdown/);
    expect(code("pages/control-center/economics/AiBreakdownView.tsx")).not.toMatch(/trpc\.|useQuery/);
  });

  it("a rota não monta o seletor de órgãos e volta ao mesmo endereço depois do login", () => {
    expect(code("App.tsx")).toContain("withPlatformAdmin(ControlCenterOrganizationAiUsage, { singleOrganization: true })");
    expect(code("components/control-center/PlatformAdminRoute.tsx")).toMatch(/workspaceSwitch=\{!singleOrganization\}/);
    const layout = code("components/control-center/AdminLayout.tsx");
    expect(layout.match(/<ControlCenterWorkspaceSwitch/g)).toHaveLength(2);
    expect(layout.match(/\{workspaceSwitch && <ControlCenterWorkspaceSwitch/g)).toHaveLength(2);
    const here = "/admin/financeiro/consumo-ia/3?mes=2026-12";
    const returnTo = new URLSearchParams(loginAddress(true, here).split("?")[1]).get("returnTo");
    expect(returnTo).toBe(here);
    expect(isSafeReturnTo(returnTo)).toBe(true);
    expect(loginAddress(false, "/admin/clientes")).toBe("/login"); // demais telas seguem como estavam
    expect(code("components/control-center/PlatformAdminRoute.tsx")).toMatch(/navigate\(loginAddress\(singleOrganization, window\.location\.pathname \+ window\.location\.search\)\)/);
  });

  it("o cartão de execuções sem medição diz a quem se refere", () => {
    const usage = { calls: 0, costMicroUsd: 0, unpricedCalls: 0, unmeteredCalls: 0 };
    const d: AiUsageBreakdown = {
      month: "2026-12", total: usage, history: [{ month: "2026-11", usage }, { month: "2026-12", usage }], byTask: [], byModule: [], byStage: [], byModel: [], linkedProcesses: null, metering: { executions: 5, missing: 2 }, meteringGaps: [],
    };
    const html = (singleOrganization: boolean) => renderToStaticMarkup(createElement(AiBreakdownView, { d, singleOrganization }));
    expect(html(true)).toContain("de 5 concluídas no mês, neste órgão");
    expect(html(true)).not.toMatch(/todos os órgãos|Por órgão/);
    expect(html(false)).toContain("de 5 concluídas no mês, em todos os órgãos");
  });
});
