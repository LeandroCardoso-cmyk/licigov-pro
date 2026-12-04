/**
 * Prompt 12 — INTEGRIDADE COGNITIVA E PROVENIÊNCIA INSTITUCIONAL (GOV-017..020, IA-024..026).
 *
 * Tenants SINTÉTICOS locais (960903/960904) — nenhum dado real. O provider de IA é substituído por um dublê
 * (executeCognitiveTask) para provar o MECANISMO; a qualidade substantiva da IA real não é avaliada aqui.
 * A base normativa é o Official Knowledge Corpus real do repositório (`data/`), ou um corpus vazio injetado.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

// ─── Dublês: Knowledge Graph (por tenant), engine cognitivo, persistência da Contratação Direta ─────────────
const kg = vi.hoisted(() => ({
  nodes: [] as Array<Record<string, unknown>>,
  /** Simula uma camada de dados defeituosa que ignora o filtro de tenant (defesa em profundidade). */
  leakAllTenants: false,
}));
vi.mock("../../db/knowledgeGraph", async (orig) => ({
  ...(await orig<typeof import("../../db/knowledgeGraph")>()),
  searchKnowledgeNodes: vi.fn(async (orgId: number) => kg.nodes.filter((n) => kg.leakAllTenants || n.organizationId === orgId)),
  getEdgesForNodes: vi.fn(async () => []),
  getNodesByIds: vi.fn(async () => []),
}));

const engine = vi.hoisted(() => ({ exec: vi.fn() }));
vi.mock("../../services/aiExecutionEngine", async (orig) => ({
  ...(await orig<typeof import("../../services/aiExecutionEngine")>()),
  executeCognitiveTask: engine.exec,
}));

const dp = vi.hoisted(() => ({
  workspaces: new Map<string, Record<string, unknown>>(),
  upsertContractJustification: vi.fn(),
  generateOfficialDocument: vi.fn(),
  recordProcessEvent: vi.fn(async () => undefined),
}));
vi.mock("../../db/directProcurement", async (orig) => ({
  ...(await orig<typeof import("../../db/directProcurement")>()),
  getDirectProcurementWorkspace: vi.fn(async (id: string, orgId: number) => {
    const ws = dp.workspaces.get(id);
    return ws && ws.organizationId === orgId ? ws : null;
  }),
  getPriceJustification: vi.fn(async () => null),
  listProposalCollections: vi.fn(async () => []),
  getContractJustification: vi.fn(async () => null),
  upsertContractJustification: dp.upsertContractJustification,
}));
vi.mock("../../services/documentEngineService", async (orig) => ({
  ...(await orig<typeof import("../../services/documentEngineService")>()),
  generateOfficialDocument: dp.generateOfficialDocument,
}));
vi.mock("../../db/procurement", async (orig) => ({
  ...(await orig<typeof import("../../db/procurement")>()),
  recordProcessEvent: dp.recordProcessEvent,
}));

import { retrieveAll, retrieveFromLegal, retrieveFromHistory, retrieveFromTRs, retrieveFromDocuments, retrieveFromTemplates, retrieveFromKnowledgeGraph } from "../../services/institutionalRetrievalService";
import { buildCopilotContext, renderContextBlock } from "../../services/copilotContextEngineService";
import { orchestrateMultiCopilot } from "../../services/workspaceOrchestratorService";
import { generateContractJustification } from "../../services/directProcurementService";
import { getAuthoringCorpus, __setAuthoringCorpusForTests } from "../../services/authoring/authoringCorpus";
import { buildOfficialKnowledgeCorpus } from "../../services/officialCorpus/officialCorpusBuilder";
import { flagUndeclaredFacts, removeRejectedReferences, canonicalizeCitationsForValidation, parseJustificationSuggestionOutput, JustificationSuggestionContractError, type JustificationProcessFacts } from "../../domain/directProcurementJustificationSuggestion";
import { deriveCopilotAnalysisState, copilotAnalysisLabel } from "@shared/copilotAnalysis";

const ORG_A = 960903; // tenant sintético A (cenário da homologação: contratação direta 002/2026)
const ORG_B = 960904; // tenant sintético B (adversário)
const CORR = "prompt12-corr";
const FICTITIOUS = ["2024/0042", "2024/0078", "TR-2024/0001", "TR-2024/0015", "equipamentos de informática concluído com sucesso"];

const WS_A = {
  id: "ws-p12-a", organizationId: ORG_A, processNumber: "002/2026", object: "Aquisição de materiais de limpeza e higiene",
  procurementType: "dispensa", procedureType: "eletronico", legalBasis: "Art. 75, II, da Lei nº 14.133/2021",
  startOption: "sem_dfd", currentStage: "planejamento", status: "em_andamento", responsibleUser: 7, participants: [],
  activeCopilots: [], flags: {}, correlationId: CORR, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
};

function execOk(content: string) {
  return { response: { content }, context: { id: "exec-p12", outcome: { provider: "dublê", model: "teste" } } };
}
const allText = (v: unknown) => JSON.stringify(v);

beforeEach(() => {
  kg.nodes = [];
  kg.leakAllTenants = false;
  engine.exec.mockReset();
  dp.upsertContractJustification.mockReset();
  dp.generateOfficialDocument.mockReset();
  dp.recordProcessEvent.mockClear();
  dp.workspaces.clear();
  dp.workspaces.set(WS_A.id, WS_A);
});
afterEach(() => __setAuthoringCorpusForTests(null));

describe("GOV-017 — nenhuma evidência fictícia nos fluxos operacionais", () => {
  it("reprodução: as fontes sem implementação real devolvem AUSÊNCIA explícita (antes: 2024/0042 etc.)", async () => {
    expect(retrieveFromHistory("processo", ORG_A)).toEqual([]);
    expect(retrieveFromTRs("equipamento", ORG_A)).toEqual([]);
    expect(retrieveFromDocuments("compra", ORG_A)).toEqual([]);
    expect(retrieveFromTemplates("modelo", ORG_A)).toEqual([]);
    const all = await retrieveAll("aquisição de materiais de limpeza", ORG_A);
    for (const f of FICTITIOUS) expect(allText(all)).not.toContain(f);
  });

  it("organização SEM histórico não recebe histórico inventado; o contexto declara a ausência ao provider", async () => {
    const ctx = await buildCopilotContext({ organizationId: ORG_A, copilotType: "pesquisa_precos", query: "Justificativa de contratação direta por dispensa", correlationId: CORR });
    expect(ctx.evidences.filter((e) => e.evidenceClass === "conhecimento_institucional")).toEqual([]);
    const block = renderContextBlock(ctx);
    expect(block).toContain("Nenhuma evidência institucional do órgão foi encontrada");
    for (const f of FICTITIOUS) expect(block).not.toContain(f);
  });

  it("base normativa vem do corpus oficial e é pertinente à contratação direta (não mais sempre Art. 18 / 6º XXIII)", () => {
    const refs = retrieveFromLegal("Justificativa de contratação direta por dispensa de licitação para aquisição de materiais de limpeza", ORG_A);
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.every((r) => r.source.startsWith("corpus_oficial:") && r.evidenceClass === "norma_oficial")).toBe(true);
    expect(refs.some((r) => r.source === "corpus_oficial:lei-14133-2021" && /Art\. 75/.test(r.article))).toBe(true);
    // Trecho verbatim do corpus (não paráfrase fixa).
    expect(refs.find((r) => /Art\. 75/.test(r.article))?.text).toContain("dispensável a licitação");
  });

  it("norma municipal de outro tenant (Moreira Sales, tenant do corpus) não entra no escopo de um tenant sintético", () => {
    const refs = retrieveFromLegal("lei municipal licitações contratação direta Moreira Sales", ORG_A);
    expect(refs.some((r) => r.jurisdiction === "municipal")).toBe(false);
  });

  it("corpus indisponível/vazio ⇒ nenhuma referência legal (nunca referência inventada)", () => {
    __setAuthoringCorpusForTests(buildOfficialKnowledgeCorpus({ correlationId: "empty", dataDir: mkdtempSync(join(tmpdir(), "p12-empty-")) }));
    expect(retrieveFromLegal("contratação direta dispensa", ORG_A)).toEqual([]);
  });
});

describe("Isolamento multi-tenant do Knowledge Graph (adversarial, 2 tenants sintéticos)", () => {
  const node = (organizationId: number, id: string, title: string) => ({ id, organizationId, nodeType: "processo", title, description: "", confidence: 0.9 });

  it("cada tenant recebe só o próprio conhecimento institucional", async () => {
    kg.nodes = [node(ORG_A, "n-a", "Contrato de limpeza do tenant A"), node(ORG_B, "n-b", "Processo 2025/0999 do tenant B")];
    const a = await retrieveFromKnowledgeGraph("limpeza", ORG_A);
    const b = await retrieveFromKnowledgeGraph("limpeza", ORG_B);
    expect(allText(a)).toContain("tenant A");
    expect(allText(a)).not.toContain("tenant B");
    expect(allText(b)).toContain("tenant B");
    expect(allText(b)).not.toContain("tenant A");
    expect(a.every((c) => c.evidenceClass === "conhecimento_institucional")).toBe(true);
  });

  it("defesa em profundidade: mesmo se a camada de dados devolver nó de outro tenant, ele é descartado", async () => {
    kg.nodes = [node(ORG_A, "n-a", "Conhecimento do tenant A"), node(ORG_B, "n-b", "Segredo do tenant B")];
    kg.leakAllTenants = true;
    const a = await retrieveFromKnowledgeGraph("x", ORG_A);
    expect(allText(a)).not.toContain("tenant B");
    expect(a).toHaveLength(1);
  });

  it("evidência institucional REAL (fixture isolada do tenant) chega ao contexto rotulada como do órgão", async () => {
    kg.nodes = [node(ORG_A, "n-a", "Contratação direta")];
    const ctx = await buildCopilotContext({ organizationId: ORG_A, copilotType: "juridico", query: "Contratação direta", correlationId: CORR });
    expect(ctx.evidences.some((e) => e.evidenceClass === "conhecimento_institucional" && e.content.includes("Contratação direta"))).toBe(true);
    expect(renderContextBlock(ctx)).not.toContain("Nenhuma evidência institucional do órgão foi encontrada");
  });
});

describe("GOV-018 / GOV-019 / IA-024 / IA-025 — orquestração veraz", () => {
  it("sem percentual de confiança; estado e cobertura de evidências reais", async () => {
    engine.exec.mockResolvedValue(execOk("Análise efetiva."));
    const r = await orchestrateMultiCopilot({ organizationId: ORG_A, request: "contratação direta por dispensa", copilotTypes: ["juridico"], correlationId: CORR });
    expect(r.consolidated).not.toHaveProperty("confidence");
    expect(r.consolidated.analysis).toMatchObject({ state: "completed", copilotsRequested: 1, copilotsCompleted: 1, copilotsFailed: 0 });
    expect(r.consolidated.analysis.evidence.institutional).toBe(0);
    expect(r.consolidated.analysis.evidence.normative).toBeGreaterThan(0);
    expect(r.consolidated.summary).toBe("Análise efetiva.");
  });

  it("falha TOTAL do provider é explicitada (sem 'análise' de fallback; sem evidência inventada)", async () => {
    engine.exec.mockRejectedValue(Object.assign(new Error("provider fora"), { name: "NoRealAIProviderError" }));
    const r = await orchestrateMultiCopilot({ organizationId: ORG_A, request: "contratação direta por dispensa", copilotTypes: ["juridico", "contratos"], correlationId: CORR });
    expect(r.perCopilot.every((p) => p.execution.status === "failed" && p.execution.errorCode === "NoRealAIProviderError")).toBe(true);
    expect(r.consolidated.analysis.state).toBe("evidence_only");
    expect(r.consolidated.participatingCopilots).toEqual([]);
    expect(r.consolidated.summary).toContain("Nenhuma análise da IA foi concluída");
    for (const f of FICTITIOUS) expect(allText(r)).not.toContain(f);
  });

  it("falha total + nenhuma evidência ⇒ estado 'failed'", async () => {
    __setAuthoringCorpusForTests(buildOfficialKnowledgeCorpus({ correlationId: "empty", dataDir: mkdtempSync(join(tmpdir(), "p12-empty-")) }));
    engine.exec.mockRejectedValue(new Error("x"));
    const r = await orchestrateMultiCopilot({ organizationId: ORG_A, request: "qualquer", copilotTypes: ["juridico"], correlationId: CORR });
    expect(r.consolidated.analysis.state).toBe("failed");
  });

  it("falha PARCIAL: só as respostas efetivas entram na síntese; estado 'partial'", async () => {
    engine.exec.mockImplementation(async (input: { task: string }) => {
      if (input.task === "LEGAL_REASONING") throw new Error("falha jurídica");
      return execOk("Resposta efetiva do copiloto de contratos.");
    });
    const r = await orchestrateMultiCopilot({ organizationId: ORG_A, request: "minuta de contrato", copilotTypes: ["juridico", "contratos"], correlationId: CORR });
    expect(r.consolidated.analysis).toMatchObject({ state: "partial", copilotsCompleted: 1, copilotsFailed: 1 });
    expect(r.consolidated.participatingCopilots).toEqual(["contratos"]);
    expect(r.consolidated.summary).toContain("Resposta efetiva do copiloto de contratos.");
    expect(copilotAnalysisLabel(r.consolidated.analysis)).toContain("1 de 2");
  });

  it("IA-025: ContextPackage, instruções, schema e ator chegam ao engine; instruções não poluem a recuperação", async () => {
    engine.exec.mockResolvedValue(execOk("ok"));
    await orchestrateMultiCopilot({
      organizationId: ORG_A, request: "contratação direta dispensa", copilotTypes: ["agente_contratacao"], correlationId: CORR,
      instructions: "INSTRUÇÃO-XYZ", responseSchema: { name: "s", schema: { type: "object" } }, maxOutputTokens: 123, actorUserId: 77,
      institutional: { corpus: getAuthoringCorpus(), tenantId: ORG_A, taskType: "justificativa" },
    });
    const call = engine.exec.mock.calls[0][0];
    expect(call.contextPackage?.tenantId).toBe(ORG_A);
    expect(call.query).toContain("INSTRUÇÃO-XYZ");
    expect(call.responseSchema).toEqual({ name: "s", schema: { type: "object" } });
    expect(call.maxOutputTokens).toBe(123);
    expect(call.userId).toBe("77");
    expect(call.groundingBlock).not.toContain("INSTRUÇÃO-XYZ");
    expect(call.tenantId).toBe(ORG_A);
  });
  it("ContextPackage de OUTRO órgão é recusado antes de qualquer IA (fail-closed)", async () => {
    await expect(orchestrateMultiCopilot({
      organizationId: ORG_A, request: "x", copilotTypes: ["agente_contratacao"], correlationId: CORR,
      institutional: { corpus: getAuthoringCorpus(), tenantId: ORG_A + 1, taskType: "justificativa" },
    })).rejects.toThrow(/outro órgão/);
    expect(engine.exec).not.toHaveBeenCalled();
  });
});

describe("Contratação Direta — sugestão de justificativa (GOV-020, IA-024, IA-026)", () => {
  const VALID = {
    need: "Necessidade de materiais de limpeza e higiene para as unidades, conforme o processo 002/2026; histórico do processo 2024/0042.",
    publicInterest: "Manutenção da salubridade dos prédios públicos.",
    motivation: "Reposição de estoque estimada em R$ 5.000,00. [REVISAR: quantidades por unidade]",
    legalFoundation: "Art. 75, II, da Lei nº 14.133/2021. Também o art. 999 da Lei nº 14.133/2021.",
    benefits: "Continuidade da limpeza.",
    alternatives: "[REVISAR: alternativas avaliadas]",
    rationale: "Sugestão baseada nos dados declarados e no art. 75 recuperado.",
    pendingFacts: ["Quantidades por unidade", "Alternativas avaliadas"],
  };

  it("UMA execução cognitiva com fatos declarados, base normativa real e ausência institucional declarada", async () => {
    engine.exec.mockResolvedValue(execOk(JSON.stringify(VALID)));
    await generateContractJustification({ workspaceId: WS_A.id, organizationId: ORG_A, correlationId: CORR, actorUserId: 7 });
    expect(engine.exec).toHaveBeenCalledTimes(1); // IA-026: antes 3 execuções cujas respostas eram descartadas
    const call = engine.exec.mock.calls[0][0];
    expect(call.tenantId).toBe(ORG_A);
    expect(call.query).toContain("Processo nº 002/2026");
    expect(call.query).toContain("Aquisição de materiais de limpeza e higiene");
    expect(call.query).toContain("Art. 75, II, da Lei nº 14.133/2021");
    expect(call.query).toContain("NÃO invente");
    expect(call.responseSchema?.name).toBe("direct_procurement_justification_suggestion");
    expect(call.groundingBlock).toContain("Nenhuma evidência institucional do órgão foi encontrada");
    expect(call.groundingBlock).toMatch(/Art\. 75/);
    for (const f of FICTITIOUS) {
      expect(call.groundingBlock).not.toContain(f);
      expect(call.query).not.toContain(f);
    }
  });

  it("a resposta EFETIVA da IA vira a sugestão, saneada: citação inexistente removida, nº/valor não declarados marcados", async () => {
    engine.exec.mockResolvedValue(execOk(JSON.stringify(VALID)));
    const r = await generateContractJustification({ workspaceId: WS_A.id, organizationId: ORG_A, correlationId: CORR });
    expect(r.suggestion).not.toBeNull();
    const s = r.suggestion!;
    expect(s.publicInterest).toBe(VALID.publicInterest);
    expect(s.need).toContain("processo 002/2026;"); // declarado ⇒ intacto
    expect(s.need).toContain("2024/0042 [REVISAR: número não consta do processo]");
    expect(s.motivation).toContain("R$ 5.000,00 [REVISAR: valor não consta do processo]");
    expect(s.legalFoundation).toContain("Art. 75, II, da Lei nº 14.133/2021");
    expect(s.legalFoundation).not.toContain("art. 999");
    expect(s.legalFoundation).toContain("[referência não verificada removida]");
    expect(r.recommendation.pendingFacts).toEqual(VALID.pendingFacts);
    expect(r.recommendation.reasoning).toBe(VALID.rationale);
    expect(r.recommendation).not.toHaveProperty("confidence");
    expect(r.recommendation.analysis.state).toBe("completed");
    expect(r.recommendation.sources.some((x) => /Art\. 75/.test(x))).toBe(true);
    expect(r.recommendation.explainability).toContain("Nenhuma evidência institucional do órgão");
  });

  it("citação correta em forma variada é mantida; falsa em forma variada é removida (P1 auditoria)", async () => {
    engine.exec.mockResolvedValue(execOk(JSON.stringify({ ...VALID,
      legalFoundation: "Art. 75, inciso II, da Lei nº 14.133, de 1º de abril de 2021. Também o art. 72 da Lei 14.133. E o art. 999 da Lei Federal nº 14.133/2021, que trata do tema.",
    })));
    const r = await generateContractJustification({ workspaceId: WS_A.id, organizationId: ORG_A, correlationId: CORR });
    const f = r.suggestion!.legalFoundation;
    expect(f).toContain("Art. 75, inciso II, da Lei nº 14.133, de 1º de abril de 2021.");
    expect(f).toContain("art. 72 da Lei 14.133.");
    expect(f).not.toContain("art. 999");
    expect(f).toContain("E o [referência não verificada removida] da Lei Federal nº 14.133/2021, que trata do tema.");
  });

  it("aceite humano preservado: gerar NUNCA persiste justificativa nem gera documento oficial", async () => {
    engine.exec.mockResolvedValue(execOk(JSON.stringify(VALID)));
    await generateContractJustification({ workspaceId: WS_A.id, organizationId: ORG_A, correlationId: CORR, actorUserId: 7 });
    expect(dp.upsertContractJustification).not.toHaveBeenCalled();
    expect(dp.generateOfficialDocument).not.toHaveBeenCalled();
    expect(dp.recordProcessEvent).toHaveBeenCalledWith(expect.objectContaining({ eventType: "recommendation", summary: expect.stringContaining("não aceita; nada foi registrado") }));
  });

  it("resposta fora do contrato (JSON inválido/campo extra) ⇒ fail-closed: sem sugestão, estado explícito", async () => {
    engine.exec.mockResolvedValue(execOk("texto livre que não é JSON"));
    const r1 = await generateContractJustification({ workspaceId: WS_A.id, organizationId: ORG_A, correlationId: CORR });
    expect(r1.suggestion).toBeNull();
    expect(r1.recommendation.analysis.copilotsCompleted).toBe(0);
    expect(["evidence_only", "failed"]).toContain(r1.recommendation.analysis.state);
    expect(r1.recommendation.reasoning).toContain("fora do formato esperado");

    engine.exec.mockResolvedValue(execOk(JSON.stringify({ ...VALID, decisao: "aprovado" })));
    const r2 = await generateContractJustification({ workspaceId: WS_A.id, organizationId: ORG_A, correlationId: CORR });
    expect(r2.suggestion).toBeNull();
    expect(dp.upsertContractJustification).not.toHaveBeenCalled();
  });

  it("falha da IA ⇒ sem sugestão e sem evidência inventada como fallback", async () => {
    engine.exec.mockRejectedValue(new Error("timeout"));
    const r = await generateContractJustification({ workspaceId: WS_A.id, organizationId: ORG_A, correlationId: CORR });
    expect(r.suggestion).toBeNull();
    expect(r.recommendation.analysis.state).toBe("evidence_only");
    expect(r.recommendation.reasoning).toContain("não foi concluída");
    for (const f of FICTITIOUS) expect(allText(r)).not.toContain(f);
    expect(dp.recordProcessEvent).toHaveBeenCalledWith(expect.objectContaining({ summary: expect.stringContaining("sem análise concluída") }));
  });

  it("tenant: workspace de outro tenant é recusado antes de qualquer IA", async () => {
    await expect(generateContractJustification({ workspaceId: WS_A.id, organizationId: ORG_B, correlationId: CORR })).rejects.toThrow("não encontrado");
    expect(engine.exec).not.toHaveBeenCalled();
  });
});

describe("Guardas determinísticas e contrato compartilhado", () => {
  const facts: JustificationProcessFacts = {
    processNumber: "002/2026", object: "x", procurementType: "dispensa", procedureType: "eletronico", legalBasis: "",
    referenceValue: 1234.5, referenceValueOrigin: "valor declarado pelo servidor", proposalCount: 0,
  };
  it("flagUndeclaredFacts: preserva normas, datas, nº e valor declarados; marca o resto", () => {
    const t = "Lei nº 14.133/2021, LC nº 123/2006, Decreto nº 11.462/2023, em 15/03/2026, processo 002/2026, R$ 1.234,50; processo 2024/0042 e R$ 9,99.";
    const out = flagUndeclaredFacts(t, facts);
    expect(out.flagged).toBe(2);
    expect(out.text).toContain("14.133/2021,");
    expect(out.text).toContain("123/2006,");
    expect(out.text).toContain("15/03/2026,");
    expect(out.text).toContain("processo 002/2026,");
    expect(out.text).toContain("R$ 1.234,50;");
    expect(out.text).toContain("2024/0042 [REVISAR");
    expect(out.text).toContain("R$ 9,99 [REVISAR");
  });
  it("parse governado: aceita cerca ```json, rejeita campos ausentes/extras", () => {
    const ok = { need: "a", publicInterest: "", motivation: "m", legalFoundation: "f", benefits: "", alternatives: "", rationale: "", pendingFacts: [] };
    expect(parseJustificationSuggestionOutput("```json\n" + JSON.stringify(ok) + "\n```").need).toBe("a");
    expect(() => parseJustificationSuggestionOutput(JSON.stringify({ need: "a" }))).toThrow(JustificationSuggestionContractError);
    // Resposta com os campos essenciais vazios não vira "sugestão" (botão de usar não preencheria nada).
    expect(() => parseJustificationSuggestionOutput(JSON.stringify({ ...ok, motivation: " ", legalFoundation: "" }))).toThrow(JustificationSuggestionContractError);
  });
  it("MONEY_RE: valor sem separador de milhar é tratado inteiro", () => {
    const facts: JustificationProcessFacts = { processNumber: "002/2026", object: "x", procurementType: "dispensa", procedureType: "", legalBasis: "", referenceValue: 10000, referenceValueOrigin: null, proposalCount: 0 };
    expect(flagUndeclaredFacts("Estimado em R$ 10000,00 no total.", facts).text).toBe("Estimado em R$ 10000,00 no total.");
    expect(flagUndeclaredFacts("Estimado em R$ 20000,00.", facts).text).toBe("Estimado em R$ 20000,00 [REVISAR: valor não consta do processo].");
  });
  it("remoção de citação rejeitada apaga só o localizador, nunca o texto em volta", () => {
    const t = "Conforme a Lei nº 14.133/2021, art. 999, a contratação atende ao interesse público e deve ser formalizada pelo setor competente.";
    const out = removeRejectedReferences(t, [{ raw: "Lei nº 14.133/2021, art. 999, a contratação atende ao interesse público e deve ser forma" }]);
    expect(out).toBe("Conforme a Lei nº 14.133/2021, [referência não verificada removida], a contratação atende ao interesse público e deve ser formalizada pelo setor competente.");
    expect(removeRejectedReferences("art. 9999 e art. 99, § 2º, inciso IV da Lei", [{ raw: "art. 99" }])).toBe("art. 9999 e [referência não verificada removida] da Lei");
  });
  it("forma canônica para conferência: Lei Federal, data por extenso e número sem ano", () => {
    const ids = ["lei-14133-2021", "lc-123-2006"];
    expect(canonicalizeCitationsForValidation("art. 75 da Lei Federal nº 14.133/2021", ids)).toBe("art. 75 da Lei nº 14.133/2021");
    expect(canonicalizeCitationsForValidation("art. 75, II, da Lei nº 14.133, de 1º de abril de 2021", ids)).toBe("art. 75, II, da Lei nº 14.133/2021");
    expect(canonicalizeCitationsForValidation("art. 72 da Lei 14.133.", ids)).toBe("art. 72 da Lei 14.133/2021.");
    expect(canonicalizeCitationsForValidation("art. 3º da Lei Complementar nº 123", ids)).toBe("art. 3º da Lei Complementar nº 123/2006");
    expect(canonicalizeCitationsForValidation("art. 5 da Lei nº 8.888", ids)).toBe("art. 5 da Lei nº 8.888"); // sem resolução inequívoca
    expect(canonicalizeCitationsForValidation("Lei nº 14.133/2021", ids)).toBe("Lei nº 14.133/2021");
  });
  it("deriveCopilotAnalysisState", () => {
    const ev0 = { normative: 0, institutional: 0 };
    expect(deriveCopilotAnalysisState({ requested: 3, completed: 3, evidence: ev0 })).toBe("completed");
    expect(deriveCopilotAnalysisState({ requested: 3, completed: 1, evidence: ev0 })).toBe("partial");
    expect(deriveCopilotAnalysisState({ requested: 3, completed: 0, evidence: { normative: 1, institutional: 0 } })).toBe("evidence_only");
    expect(deriveCopilotAnalysisState({ requested: 3, completed: 0, evidence: ev0 })).toBe("failed");
  });
});
