/**
 * HOM-INTEGRATED-FAST-02-REMEDIATION — P1-B (progresso da Direta no CO) e P1-D (elegibilidade do termo de extinção): regras puras
 * e proporcionalidade das consultas (lote; sem N+1).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const calls = { drafted: 0, promoted: 0, emittedTypes: 0 };
vi.mock("../../db/procurement", async (orig) => ({
  ...(await orig<typeof import("../../db/procurement")>()),
  listProcesses: async () => [],
  listDraftedDocumentKindsByProcess: async (_org: number, ids: readonly string[]) => {
    calls.drafted++;
    return new Map(ids.map((i) => [i, ["dfd", "instrucao_direta", "contrato"]]));
  },
}));
vi.mock("../../db/officialDocumentPromotions", async (orig) => ({
  ...(await orig<typeof import("../../db/officialDocumentPromotions")>()),
  listLatestOfficialEmissions: async () => { calls.promoted++; return new Map(); },
}));
vi.mock("../../db/officialDocuments", async (orig) => ({
  ...(await orig<typeof import("../../db/officialDocuments")>()),
  listEmittedDocumentTypesByOrigins: async () => { calls.emittedTypes++; return new Map(); },
}));
vi.mock("../../db/directProcurement", async (orig) => ({
  ...(await orig<typeof import("../../db/directProcurement")>()),
  listDirectProcurementWorkspaces: async () => Array.from({ length: 40 }, (_, i) => ({
    id: `ws${i}`, processNumber: `CD-${i}`, object: "x", procurementType: "dispensa", procedureType: "indefinido", currentStage: "NEW", status: "rascunho", updatedAt: "",
  })),
}));
vi.mock("../../db/contractWorkspace", async (orig) => ({ ...(await orig<typeof import("../../db/contractWorkspace")>()), listContractWorkspaces: async () => [], countContractAddendaByOrg: async () => 0 }));
vi.mock("../../db/legalOpinionWorkspace", async (orig) => ({ ...(await orig<typeof import("../../db/legalOpinionWorkspace")>()), listLegalOpinionWorkspaces: async () => [] }));
vi.mock("../../db/institutionalRequests", async (orig) => ({ ...(await orig<typeof import("../../db/institutionalRequests")>()), listPendingForDomain: async () => [] }));
vi.mock("../../db/departmentOperation", async (orig) => ({
  ...(await orig<typeof import("../../db/departmentOperation")>()),
  listOperationRecords: async () => [], countCompletedOperationRecords: async () => 0,
}));

import { directDocumentProgress, getMonitoringPanel, DIRECT_ELABORATION_KINDS } from "../../services/departmentOperationService";
import { extinctionTermEligibility, instrumentEligibility, type ContractStatus } from "../../domain/contractWorkspace";
import { documentProgressLabel, situationLabel } from "../../../client/src/components/department-operation/labels";

describe("P1-B — progresso documental da Contratação Direta (puro)", () => {
  it("conta por TIPO documental da elaboração; atos e contratos fora; emissão por ledger OU versão oficial", () => {
    expect(directDocumentProgress(undefined, undefined, undefined)).toEqual({ drafted: 0, emitted: 0 });
    expect(directDocumentProgress(["dfd", "instrucao_direta", "dfd"], {}, [])).toEqual({ drafted: 2, emitted: 0 });
    expect(directDocumentProgress(["dfd", "contrato", "rescisao"], undefined, ["ratificacao", "aviso"])).toEqual({ drafted: 1, emitted: 0 });
    expect(directDocumentProgress(["dfd", "tr"], { dfd: { version: 2 } }, ["dfd", "instrucao_direta"])).toEqual({ drafted: 2, emitted: 2 });
    expect(DIRECT_ELABORATION_KINDS).toContain("instrucao_direta");
  });
  it("rótulos existentes: vazio ⇒ sem progresso (Não iniciado); elaboração ⇒ 'Em elaboração (sem marco formal)'", () => {
    expect(documentProgressLabel({ drafted: 0, emitted: 0 })).toBeNull();
    expect(documentProgressLabel({ drafted: 2, emitted: 0 })).toBe("2 minutas elaboradas · nenhuma emitida");
    expect(situationLabel("cinza", { drafted: 2, emitted: 0 })).toBe("Em elaboração (sem marco formal)");
  });
});

describe("P1-B — consultas em lote (sem N+1)", () => {
  beforeEach(() => { calls.drafted = 0; calls.promoted = 0; calls.emittedTypes = 0; });
  it("40 Diretas ⇒ número FIXO de leituras (2 de rascunho, 2 de ledger, 1 de versão oficial)", async () => {
    const panel = await getMonitoringPanel({ organizationId: 3, today: "2026-12-17" });
    expect(panel.filter((r) => r.origin === "contratacao_direta")).toHaveLength(40);
    expect(panel[0].documentProgress).toEqual({ drafted: 2, emitted: 0 });
    expect(calls).toEqual({ drafted: 2, promoted: 2, emittedTypes: 1 });
  });
});

describe("P1-D — elegibilidade da minuta do termo de extinção (puro)", () => {
  const ALL: ContractStatus[] = ["minuta", "vigente", "aditado", "apostilado", "encerrado", "rescindido", "arquivado"];
  it("só contrato formalizado em efeitos; fail-closed nos demais e em status desconhecido", () => {
    const eligible = ALL.filter((s) => extinctionTermEligibility(s).eligible);
    expect(eligible).toEqual(["vigente", "aditado", "apostilado"]);
    for (const s of ALL.filter((x) => !eligible.includes(x))) expect(extinctionTermEligibility(s).reason).toBeTruthy();
    expect(extinctionTermEligibility("minuta").reason).toMatch(/não formalizado/);
    expect(extinctionTermEligibility("desconhecido" as ContractStatus)).toEqual({ eligible: false, reason: expect.any(String) });
  });
  it("não altera a elegibilidade de aditivo/apostilamento (regra existente)", () => {
    expect(instrumentEligibility("minuta").aditivo.eligible).toBe(false);
    expect(instrumentEligibility("vigente").apostilamento.eligible).toBe(true);
  });
});
