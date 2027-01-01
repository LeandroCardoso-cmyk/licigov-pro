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
    const none = { declared: 0, recovered: 0, not_applicable: 0, none: 0 };
    const d: AiUsageBreakdown = {
      month: "2026-12", total: usage, history: [{ month: "2026-11", usage, uncovered: { missing: 0, failed: 0 } }, { month: "2026-12", usage, uncovered: { missing: 2, failed: 3 } }], byTask: [], byModule: [], byStage: [], byModel: [], linkedProcesses: null, metering: { executions: 5, missing: 2, beforeMeter: 1, failedUnmetered: 3, extraAttempts: 0 }, meteringGaps: [],
      attribution: { module: none, stage: none, process: none }, tariffChanges: [],
    };
    const html = (singleOrganization: boolean) => renderToStaticMarkup(createElement(AiBreakdownView, { d, singleOrganization }));
    expect(html(true)).toContain("de 5 concluídas no mês, neste órgão");
    expect(html(true)).not.toMatch(/todos os órgãos|Por órgão/);
    expect(html(true)).toContain("1 de antes do início da medição");
    expect(html(true)).toContain("O custo do mês é desconhecido: 2 execução(ões) sem registro de consumo e 3 falha(s) na chamada ao provedor");
    expect(html(true)).toContain("sem comparação com o mês anterior: há custo desconhecido");
    expect(html(true)).not.toContain("sem custo");
    expect(html(true)).not.toMatch(/tentativa\(s\) a mais|A tarifa de|Vínculo das chamadas/); // o que é zero não ocupa a tela
    const measured = { calls: 2, costMicroUsd: 1_000_000, unpricedCalls: 0, unmeteredCalls: 0 };
    const clear = { missing: 0, failed: 0 };
    const covered = { ...d, total: measured, metering: { ...d.metering, missing: 0, failedUnmetered: 0 }, history: [{ month: "2026-11", usage: measured, uncovered: clear }, { month: "2026-12", usage: measured, uncovered: clear }] };
    const view = (x: AiUsageBreakdown) => renderToStaticMarkup(createElement(AiBreakdownView, { d: x, singleOrganization: true }));
    expect(view(covered)).not.toMatch(/\(parcial\)|há custo desconhecido/);
    expect(view({ ...covered, metering: { ...covered.metering, failedUnmetered: 1 } })).toContain("(parcial)");
    expect(view({ ...covered, total: { ...measured, unpricedCalls: 2 } })).toContain("há custo desconhecido"); // sem tarifa também não se compara
    const changed = { ...d, tariffChanges: [{ model: "gemini · x", effectiveFrom: "2027-01-01T00:00:00Z", input: { before: 750, after: 1500 }, output: { before: 3750, after: 7500 } }] };
    expect(renderToStaticMarkup(createElement(AiBreakdownView, { d: changed, singleOrganization: true }))).toMatch(/mudou em 01\/01\/2027: entrada de US\$ 0,75 para US\$ 1,50 e saída de US\$ 3,75 para US\$ 7,50 por milhão/);
    expect(html(false)).toContain("de 5 concluídas no mês, em todos os órgãos");
  });
});
