/**
 * COMMERCIAL-GOVERNANCE-FAST-01 / D3 — alertas informativos de coerência contrato comercial × cliente × licença.
 * Regras puras: sem banco, sem efeito sobre licença/cliente/contrato.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  computeCoherenceAlerts, computeControlCenterAlerts, type AlertSnapshot, type CoherenceOrganization,
} from "../../domain/controlCenterAlerts";
import { ALERT_CAPABILITY, PANEL_ONLY_ALERT_TYPES, alertsVisibleTo } from "../../services/controlCenterAlertsService";

const TODAY = "2026-12-20";
const lic = (over: Partial<CoherenceOrganization["licenses"][number]> = {}) =>
  ({ moduleCode: "licitacoes", moduleLabel: "Licitações", state: "active", plan: "pro", registeredReason: null, ...over });
const org = (over: Partial<CoherenceOrganization> = {}): CoherenceOrganization => ({
  organizationId: 10, organizationName: "Órgão Sintético", client: { id: 5, legalName: "Cliente Sintético", status: "active" },
  contracts: [{ id: 1, contractNumber: "C-1", status: "active", startsOn: "2026-01-01", endsOn: "2027-12-31" }],
  licenses: [lic()], ...over,
});
const run = (...o: CoherenceOrganization[]) => computeCoherenceAlerts(o, TODAY);

describe("D3 — coerência contrato × cliente × licença (puro)", () => {
  it("cenário coerente (cliente ativo, contrato vigente, licença ativa) não gera alerta", () => {
    expect(run(org())).toEqual([]);
  });

  it("contrato ativo sem término (prazo indeterminado) conta como vigente; contrato a vencer também", () => {
    expect(run(org({ contracts: [{ id: 1, contractNumber: "C", status: "active", startsOn: "2026-01-01", endsOn: null }] }))).toEqual([]);
    expect(run(org({ contracts: [{ id: 1, contractNumber: "C", status: "active", startsOn: "2026-01-01", endsOn: "2026-12-30" }] }))).toEqual([]);
  });

  it("licença ativa sem cliente comercial vinculado ⇒ alerta de atenção; exceção não é inferida do texto livre", () => {
    const [a] = run(org({ client: null, contracts: [], licenses: [lic({ registeredReason: "piloto deliberado combinado" })] }));
    expect(a.type).toBe("license_without_client");
    expect(a.severity).toBe("warning");
    expect(a.detail).toContain("não comprovada");
    expect(a.detail).toContain("piloto deliberado combinado"); // só contexto
    expect(a.href).toBe("/admin/licencas");
  });

  it("sem justificativa registrada, o texto diz explicitamente que a exceção não está comprovada", () => {
    const [a] = run(org({ client: null, contracts: [] }));
    expect(a.detail).toContain("Nenhuma justificativa registrada");
  });

  it("cliente ativo sem contrato cadastrado ⇒ 'nenhum'; agendado, rascunho, vencido e encerrado são descritos como tal", () => {
    const base = { id: 1, contractNumber: "C", startsOn: "2026-01-01" as string | null, endsOn: "2027-01-01" as string | null };
    const cases: Array<[CoherenceOrganization["contracts"], string]> = [
      [[], "nenhum"],
      [[{ ...base, status: "active", startsOn: "2027-02-01", endsOn: "2028-02-01" }], "agendado"],
      [[{ ...base, status: "draft" }], "rascunho"],
      [[{ ...base, status: "active", endsOn: "2026-06-30" }], "vencido"],
      [[{ ...base, status: "terminated" }], "encerrado"],
    ];
    for (const [contracts, subtype] of cases) {
      const [a] = run(org({ contracts }));
      expect(a.type).toBe("license_without_active_contract");
      expect(a.key).toContain(`:${subtype}:`);
      expect(a.severity).toBe("warning");
    }
  });

  it("cliente ainda em onboarding/prospect sem contrato ⇒ apenas informativo (não é falha)", () => {
    const [a] = run(org({ client: { id: 5, legalName: "C", status: "onboarding" }, contracts: [] }));
    expect(a.severity).toBe("info");
  });

  it("um contrato vigente entre vários inválidos basta (sem alerta)", () => {
    const contracts = [
      { id: 1, contractNumber: "A", status: "terminated", startsOn: null, endsOn: null },
      { id: 2, contractNumber: "B", status: "active", startsOn: "2026-02-01", endsOn: "2027-02-01" },
    ];
    expect(run(org({ contracts }))).toEqual([]);
  });

  it("cliente suspenso/encerrado com licença ativa ⇒ alerta próprio (crítico se encerrado), nunca silenciado por justificativa", () => {
    const [s] = run(org({ client: { id: 5, legalName: "C", status: "suspended" }, licenses: [lic({ registeredReason: "justificativa qualquer" })] }));
    expect(s.type).toBe("client_not_active_with_license");
    expect(s.severity).toBe("warning");
    const [t] = run(org({ client: { id: 5, legalName: "C", status: "terminated" } }));
    expect(t.severity).toBe("critical");
    expect(t.detail).toContain("Nada é alterado automaticamente");
    expect(t.href).toBe("/admin/clientes/5");
  });

  it("licença que não concede novas operações (agendada, suspensa, expirada, não contratada) não gera alerta; reativada e a vencer geram", () => {
    for (const state of ["scheduled", "suspended", "expired", "not_contracted"]) {
      expect(run(org({ client: null, contracts: [], licenses: [lic({ state })] }))).toEqual([]);
    }
    for (const state of ["reactivated", "expiring_soon"]) {
      expect(run(org({ client: null, contracts: [], licenses: [lic({ state })] })).map((a) => a.type)).toEqual(["license_without_client"]);
    }
  });

  it("isolamento: um alerta por órgão, com a chave do próprio órgão; órgão coerente não é afetado pelo vizinho", () => {
    const bad = org({ organizationId: 11, client: null, contracts: [] });
    const out = run(org({ organizationId: 10 }), bad);
    expect(out).toHaveLength(1);
    expect(out[0].entityId).toBe("11");
    expect(out[0].key.startsWith("license_without_client:11:")).toBe(true);
  });

  it("replay determinístico: mesma entrada ⇒ mesmas chaves e textos; vários módulos agrupam em um alerta por órgão/subtipo", () => {
    const o = org({ contracts: [], licenses: [lic(), lic({ moduleCode: "contratos", moduleLabel: "Contratos" })] });
    const a = run(o), b = run(o);
    expect(a).toEqual(b);
    expect(a).toHaveLength(1);
    expect(a[0].key).toBe("license_without_active_contract:10:nenhum:Contratos, Licitações");
  });

  it("integra ao motor existente: snapshot sem `coherence` mantém o comportamento anterior", () => {
    const empty: AlertSnapshot = { contracts: [], invoices: [], commitments: [], licenses: [] };
    expect(computeControlCenterAlerts(empty, TODAY)).toEqual([]);
    const withCoherence = computeControlCenterAlerts({ ...empty, coherence: [org({ client: null, contracts: [] })] }, TODAY);
    expect(withCoherence.map((a) => a.type)).toEqual(["license_without_client"]);
  });
});

describe("D3 — visibilidade e canais", () => {
  const alerts = computeControlCenterAlerts({
    contracts: [], invoices: [], commitments: [], licenses: [],
    coherence: [org({ client: null, contracts: [] })],
  }, TODAY);

  it("somente quem tem licensing.manage vê; financeiro não vê", () => {
    expect(alertsVisibleTo(alerts, (c) => c === "licensing.manage")).toHaveLength(1);
    expect(alertsVisibleTo(alerts, (c) => c === "finance.manage")).toHaveLength(0);
    expect(alertsVisibleTo(alerts, () => false)).toHaveLength(0);
  });

  it("alertas de coerência são exclusivos do painel: nenhum e-mail novo, nenhuma capacidade extra", () => {
    for (const t of ["license_without_client", "license_without_active_contract", "client_not_active_with_license"] as const) {
      expect(PANEL_ONLY_ALERT_TYPES.has(t)).toBe(true);
      expect(ALERT_CAPABILITY[t]).toBe("licensing.manage");
    }
    expect(PANEL_ONLY_ALERT_TYPES.has("license_expiring")).toBe(false);
  });

  it("o cálculo é somente leitura: sem escrita no banco, sem mutação de licença/cliente (licenseEffect: none preservado)", () => {
    const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");
    const domain = read("server/domain/controlCenterAlerts.ts");
    expect(domain).not.toMatch(/\bdb\.|insert\(|update\(|delete\(/);
    const insights = read("server/db/controlCenterInsights.ts");
    const fn = insights.slice(insights.indexOf("async function loadCoherenceSnapshot"), insights.indexOf("export async function getAlertSnapshot"));
    expect(fn).not.toMatch(/\.insert\(|\.update\(|\.delete\(/);
    expect(read("server/db/commercialClients.ts")).toContain("licenseEffect");
  });
});
