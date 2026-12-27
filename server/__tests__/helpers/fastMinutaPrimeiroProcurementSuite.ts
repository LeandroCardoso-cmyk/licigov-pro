/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * LICIGOV-FAST MINUTA PRIMEIRO (fatia DFD → ETP → Pesquisa de Preços → TR → Edital) — MySQL REAL DESCARTÁVEL, tenants SINTÉTICOS, rotas reais.
 *   MP-A  só o objeto: um pedido por documento chega ao Edital a partir da minuta do TR, sem item, preço nem dado inventado
 *   MP-B  o que o processo já registrou aparece na PRIMEIRA minuta do documento seguinte, com origem; dois parâmetros do TR chegam ao Edital
 *   MP-C  DFD trazido pronto ou completado no próprio texto; registro prevalece; conflito e pendência não entram
 *   MP-D  recusas: papel, outro órgão, versão vencida e emissão
 * Suíte carregada por `integration/dfd-ai-bridge-01-mysql-smoke.test.ts` (já na cadeia da CI), que fornece o storage em memória e o lock global.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (valores sintéticos; nenhuma revisão humana, ato de órgão ou aprovação jurídica).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setActiveProvider } from "../../_core/ai/providerAdapter";
import type { AIProvider } from "../../_core/ai/types";
import { draftContentHash } from "../../domain/generatedDocument";
import type { VariableCatalog2 } from "../../domain/institutionalTemplates";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { recordContextAssertions } from "../../services/canonicalContextService";
import { procurementDraftFacts } from "../../services/institutionalTemplates/draftFacts.procurement";
import { setBudgetDisclosure } from "./contextReuseHelpers";
import { publishBllModel } from "./institutionalTemplatesE2eWorld";
import { openMinutaWorld, SYNTHETIC_OBJECT, type MinutaWorld } from "./minutaPrimeiroWorld";

const ORG = 995521;
const OTHER = 995522;
const WS = { modality: "pregao", form: "eletronico", platform: "bll" } as const;
const EVIDENCE_DIR = process.env.MP02_EVIDENCE_DIR;
const NEED = "O estoque sintético de material de expediente não cobre as escolas municipais.";
const BASIS = "Consumo médio sintético das escolas no semestre anterior.";
const SPEC = "Material novo, embalado de fábrica, com identificação do lote.";
const DELIVERY = "Almoxarifado Central Sintético, Rua das Provas, 10";
const DFD_DRAFT = "texto da minuta do DFD";

const catalogOf = (documentKind: string) => MODEL_PACKAGES.find((m) => m.documentKind === documentKind)!.catalog as VariableCatalog2;
const err = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message: string }) => e);

export const fastMinutaPrimeiroProcurementSuite = (STORED: ReadonlyMap<string, Buffer>) => describe.skipIf(!process.env.DATABASE_URL)("LICIGOV-FAST MINUTA PRIMEIRO — DFD, ETP, Pesquisa de Preços, TR e Edital (MySQL real, tenants sintéticos)", () => {
  let w: MinutaWorld;
  let aiCalls = 0;
  const evidence: Record<string, unknown> = {};
  beforeAll(async () => {
    w = await openMinutaWorld({ databaseUrl: process.env.DATABASE_URL!, tag: "mp2", orgs: [ORG, OTHER], stored: STORED });
    await publishBllModel(ORG, 1, w.key);
    const refuse = async (): Promise<never> => { aiCalls += 1; throw new Error("IA não pode ser acionada ao elaborar a minuta pelo modelo"); };
    setActiveProvider({ name: "gemini", modelId: "teste", generateText: refuse, generate: refuse } as AIProvider);
  }, 300_000);
  afterAll(async () => {
    setActiveProvider(null);
    if (EVIDENCE_DIR) { mkdirSync(EVIDENCE_DIR, { recursive: true }); writeFileSync(path.join(EVIDENCE_DIR, "metricas.json"), JSON.stringify(evidence, null, 2)); }
    await w?.close();
  });

  const text = async (processId: string, kind: string) => (await w.draftOf(processId, kind))!.content;
  const gaps = (content: string) => (content.match(/\[REVISAR/g) ?? []).length;
  const origins = async (c: any, processId: string, kind: "dfd" | "etp" | "tr") =>
    Object.fromEntries(((await w.view(c, processId, kind)).preflight.draftFacts ?? []).map((f: any) => [f.variable, f.origin]));
  /** O que a tela anuncia como já presente está mesmo no texto elaborado. */
  const announcedIsWritten = async (processId: string, kind: "etp" | "tr", values: Record<string, string>) => {
    const announced = Object.keys(await origins(await w.caller("operator"), processId, kind)).sort();
    expect(announced).toEqual(Object.keys(values).sort());
    for (const value of Object.values(values)) expect(await text(processId, kind)).toContain(value);
  };
  const register = async (processId: string, kind: "dfd" | "etp" | "tr", fields: Record<string, unknown>) => {
    const mgr = await w.caller("manager");
    const g = (await w.view(mgr, processId, kind)).governed;
    await mgr.institutionalTemplates.governed.recordProcessFields({
      processId, source: "PROCESS", catalogVersion: g.catalogVersion, fields: { ...(g.currentBySource?.PROCESS ?? {}), ...fields }, expectedRevision: g.processRecordRevision, confirm: true, idempotencyKey: w.key("rec"),
    });
  };
  /** O pedido de um clique da tela do Edital: TR já selecionado por ser o único (minuta exata), nenhum dado digitado. */
  const composeEdital = async (c: any, processId: string) => {
    const t = await c.procurementProcess.editalTrDraftCandidate({ processId });
    const pins = { preliminaryPins: { TR: { documentId: t.documentId, revision: t.revision, contentHash: t.contentHash } } };
    expect((await c.procurementProcess.editalTemplatePreflight({ processId, ...WS, ...pins })).status).toBe("READY_FOR_COMPOSITION");
    expect((await c.procurementProcess.generateNotice({ processId, object: SYNTHETIC_OBJECT, ...WS, ...pins, idempotencyKey: w.key("edital") })).generationMode).toBe("INSTITUTIONAL_TEMPLATE");
  };
  const keep = (label: string, content: string) => { if (EVIDENCE_DIR) { mkdirSync(EVIDENCE_DIR, { recursive: true }); writeFileSync(path.join(EVIDENCE_DIR, `${label}.md`), content); } };

  it("MP-A — só o objeto: DFD, ETP, Pesquisa, TR e Edital saem com um pedido cada; o que falta fica marcado e nada é emitido", async () => {
    const op = await w.caller("operator"), mgr = await w.caller("manager");
    const p = await w.scarceProcess();
    for (const kind of ["dfd", "etp", "pesquisa_precos", "tr"] as const) {
      await w.compose(op, p, kind);
      expect(await origins(op, p, "etp")).toEqual({});   // nada escrito ainda: nenhum fato é presumido
    }
    await composeEdital(op, p);
    const edital = await text(p, "edital");
    expect(edital).toContain(SYNTHETIC_OBJECT);
    expect(edital).toContain("minuta preliminar");
    expect(edital).toContain("[REVISAR:");
    expect(edital).not.toMatch(/undefined|\[object Object\]/);
    for (const kind of ["dfd", "etp", "pesquisa_precos", "tr", "edital"]) {
      keep(`escasso-${kind}`, await text(p, kind));
      expect(await w.tryIssue(mgr, p, kind), kind).not.toBeNull();
    }
    const { docx, pdf } = await w.exportDraft(op, p, "edital");
    for (const file of [docx, pdf]) { expect(file).toMatch(/minuta|rascunho/i); expect(file).toContain("[REVISAR"); }
    expect(await w.issuedCount()).toBe(0);
    expect(aiCalls).toBe(0);
    evidence.escasso = { camposDigitados: 0, pedidos: 5, marcacoes: Object.fromEntries(await Promise.all(["dfd", "etp", "pesquisa_precos", "tr", "edital"].map(async (k) => [k, gaps(await text(p, k))]))) };
  }, 240_000);

  it("MP-B — processo com dados: o que já foi registrado entra na primeira minuta seguinte, com origem, e chega ao Edital sem nova digitação", async () => {
    const op = await w.caller("operator"), mgr = await w.caller("manager");
    const p = await w.richProcess();
    await recordContextAssertions({
      organizationId: ORG, processId: p, correlationId: w.key("facts"),
      facts: ([["demand.responsibleParty", "Servidora Sintética"], ["planning.priority", "Alta"], ["planning.desiredDate", "30/11/2027"]] as const).map(([factPath, value]) => ({
        path: factPath, value, sourceType: "user" as const, sourceId: "teste", sourceVersion: "1", status: "confirmed" as const, actorUserId: 7, basisValueHash: null,
      })),
    } as Parameters<typeof recordContextAssertions>[0]);
    await w.compose(op, p, "dfd");
    const dfd = await text(p, "dfd");
    for (const known of ["Servidora Sintética", "**alto**", "30/11/2027"]) expect(dfd).toContain(known);
    await register(p, "dfd", { "dfd.justificativaNecessidade": NEED, "dfd.baseEstimativaQuantidade": BASIS });

    expect(await origins(op, p, "etp")).toEqual({
      "etp.descricaoNecessidade": "justificativa da necessidade, no DFD", "etp.memoriaCalculoQuantidades": "base da estimativa de quantidade, no DFD",
    });
    await w.compose(op, p, "etp");
    const etp = await text(p, "etp");
    for (const reused of [NEED, BASIS, "Papel sulfite A4 75g", "Caneta esferográfica azul"]) expect(etp).toContain(reused);
    await announcedIsWritten(p, "etp", { "etp.descricaoNecessidade": NEED, "etp.memoriaCalculoQuantidades": BASIS });
    // A minuta mostra o texto; o registro continua sendo da pessoa: o campo segue na lista e a emissão o exige.
    expect((await w.view(op, p, "etp")).governed.blockingFields.map((f: any) => f.name)).toContain("etp.descricaoNecessidade");
    await register(p, "etp", { "etp.requisitosContratacao": SPEC, "etp.manutencaoAssistencia": "Troca em 5 dias (sintético)." });

    await op.procurementProcess.recordTrStructuredParams({ processId: p, ...WS, values: { "contratacao.formaFornecimento": "parcelada", "contratacao.localEntrega": DELIVERY } });
    expect((await origins(op, p, "tr"))["tr.especificacaoTecnicaDetalhada"]).toBe("requisitos da contratação, no ETP");
    await w.compose(op, p, "tr");
    const tr = await text(p, "tr");
    await announcedIsWritten(p, "tr", { "tr.especificacaoTecnicaDetalhada": SPEC });
    for (const reused of [SPEC, "por item", "Papel sulfite A4 75g", "parcelada", DELIVERY]) expect(tr).toContain(reused);
    await composeEdital(op, p);
    const edital = await text(p, "edital");
    for (const reused of ["Papel sulfite A4 75g", "parcelada", DELIVERY]) expect(edital).toContain(reused);
    for (const kind of ["dfd", "etp", "tr", "edital"]) { keep(`rico-${kind}`, await text(p, kind)); expect(await w.tryIssue(mgr, p, kind), kind).not.toBeNull(); }
    expect(await w.issuedCount()).toBe(0);
    expect(aiCalls).toBe(0);
    evidence.rico = { marcacoes: Object.fromEntries(await Promise.all(["dfd", "etp", "tr", "edital"].map(async (k) => [k, gaps(await text(p, k))]))) };
  }, 240_000);

  it("MP-B — Pesquisa de Preços: cotações cadastradas viram linhas, com preço só depois da divulgação pública; sem cotação, nada", async () => {
    const op = await w.caller("operator"), mgr = await w.caller("manager");
    const catalog = catalogOf("pesquisa_precos");
    const quotes = async (processId: string, organizationId = ORG) => (await procurementDraftFacts({ organizationId, subjectId: processId, documentKind: "pesquisa_precos", catalog }))[0]?.value as any[] | undefined;
    const p = await w.richProcess();
    const hidden = (await quotes(p))!;
    expect(hidden).toHaveLength(4);
    expect(hidden.map((r) => r.numero)).toEqual(["1", "2", "3", "4"]);
    expect(hidden.map((r) => `${r.item} — ${r.fonte}`).sort()).toEqual(["Caneta esferográfica azul — Fornecedor A", "Caneta esferográfica azul — Fornecedor B", "Papel sulfite A4 75g — Fornecedor A", "Papel sulfite A4 75g — Fornecedor B"]);
    for (const row of hidden) expect(Object.keys(row).sort()).toEqual(["fonte", "item", "numero"]);   // inciso, acesso, suporte, situação e preço não são presumidos
    await w.compose(op, p, "pesquisa_precos");
    const draft = await text(p, "pesquisa_precos");
    for (const row of hidden) expect(draft).toContain(row.fonte);
    expect(draft).toMatch(/\[REVISAR: [^\]]*\]/);
    expect(draft).not.toMatch(/25,50|1,75/);   // sem divulgação registrada, nenhum preço no texto
    expect(await w.tryIssue(mgr, p, "pesquisa_precos")).not.toBeNull();
    await setBudgetDisclosure({ org: ORG, proc: () => op.procurementProcess, tpl: () => mgr.institutionalTemplates, ws: WS, processId: p, key: w.key });
    expect((await quotes(p))!.map((r) => r.precoUnitario).sort()).toEqual([175, 175, 2550, 2550]);
    expect(await quotes(p, OTHER)).toBeUndefined();
    expect(await quotes(await w.scarceProcess())).toBeUndefined();
  }, 120_000);

  it("MP-C — DFD trazido pronto ou completado no próprio texto alimenta o ETP; valor registrado prevalece; pendência não entra", async () => {
    const op = await w.caller("operator");
    const p = await w.scarceProcess();
    await w.compose(op, p, "dfd");
    const composed = await text(p, "dfd");
    const complete = (content: string, label: string, value: string) => content.replace(new RegExp(`(\\*\\*${label}\\.\\*\\*) \\[REVISAR[^\\]]*\\]`), `$1 ${value}`);
    const edited = complete(composed, "Problema a ser resolvido", NEED);
    expect(edited).not.toBe(composed);
    await op.procurementProcess.saveDFD({ processId: p, content: edited, expectedContentHash: draftContentHash(composed), idempotencyKey: w.key("save") });
    expect(await origins(op, p, "etp")).toEqual({ "etp.descricaoNecessidade": DFD_DRAFT });
    await w.compose(op, p, "etp");
    expect(await text(p, "etp")).toContain(NEED);
    expect(await text(p, "etp")).toMatch(/\*\*Consequências do não atendimento\.\*\* \[REVISAR/);

    const registered = "Necessidade sintética registrada depois pela pessoa responsável.";
    await register(p, "etp", { "etp.descricaoNecessidade": registered });
    await w.compose(op, p, "etp", "etp", await text(p, "etp"));
    expect(await text(p, "etp")).toContain(registered);
    expect(await text(p, "etp")).not.toContain(NEED);

    const external = await w.scarceProcess();
    await w.compose(op, external, "dfd");
    const legacy = `DOCUMENTO DE FORMALIZAÇÃO DA DEMANDA\n1. OBJETO\n${SYNTHETIC_OBJECT}\n2. JUSTIFICATIVA DA NECESSIDADE\n${NEED}\n3. PRAZO\n30 dias`;
    await op.procurementProcess.saveDFD({ processId: external, content: legacy, expectedContentHash: draftContentHash(await text(external, "dfd")), idempotencyKey: w.key("save") });
    await w.compose(op, external, "etp");
    expect(await text(external, "etp")).toContain(NEED);
    expect(await text(external, "etp")).not.toContain("30 dias");
    // O TR recebe do ETP o que a pessoa escreveu no próprio ETP.
    const etp = await text(external, "etp");
    const solved = complete(etp, "Solução escolhida", "Compra parcelada sintética.");
    expect(solved).not.toBe(etp);
    await op.procurementProcess.saveReviewableDraft({ processId: external, kind: "etp", content: solved, expectedContentHash: draftContentHash(etp), idempotencyKey: w.key("save") });
    expect(await origins(op, external, "tr")).toMatchObject({ "etp.descricaoSolucao": "texto da minuta do ETP" });
    await w.compose(op, external, "tr");
    expect(await text(external, "tr")).toContain("Compra parcelada sintética.");
  }, 180_000);

  it("MP-C — dado da demanda em conflito, prioridade fora do modelo e data incompleta ficam para a pessoa", async () => {
    const p = await w.scarceProcess();
    const fact = (factPath: string, value: string, n: number, sourceType: string) => ({ path: factPath, value, sourceType, sourceId: `s${n}`, sourceVersion: "1", status: "confirmed", actorUserId: 7, basisValueHash: null });
    await recordContextAssertions({ organizationId: ORG, processId: p, correlationId: w.key("facts"), facts: [
      fact("planning.priority", "urgentíssima", 1, "user"), fact("planning.desiredDate", "até março", 1, "user"),
    ] } as Parameters<typeof recordContextAssertions>[0]);
    expect(await origins(await w.caller("operator"), p, "dfd")).toEqual({});
  }, 60_000);

  it("MP-D — Visualizador e outro órgão não elaboram; versão vencida é recusada; fato só da minuta não é emissível", async () => {
    const op = await w.caller("operator");
    const p = await w.richProcess();
    await register(p, "dfd", { "dfd.justificativaNecessidade": NEED });
    expect(await err(w.compose(await w.caller("viewer"), p, "etp"))).toMatchObject({ code: "FORBIDDEN" });
    expect(await err(w.compose(await w.caller("operator", OTHER), p, "etp"))).toMatchObject({ code: "NOT_FOUND" });
    const foreign = await procurementDraftFacts({ organizationId: OTHER, subjectId: p, documentKind: "etp", catalog: catalogOf("etp") });
    expect(foreign).toEqual([]);
    await w.compose(op, p, "etp");
    const seen = await text(p, "etp");
    await op.procurementProcess.saveReviewableDraft({ processId: p, kind: "etp", content: `${seen}\n\nAnotação da pessoa.`, expectedContentHash: draftContentHash(seen), idempotencyKey: w.key("save") });
    await register(p, "etp", { "etp.requisitosContratacao": SPEC });
    expect(await err(w.compose(op, p, "etp", "etp", seen))).toMatchObject({ code: "CONFLICT" });
    expect(await text(p, "etp")).toContain("Anotação da pessoa.");
    const issues = (await w.view(op, p, "etp")).review.issues.map((i: any) => i.code);
    expect(issues).toContain("DRAFT_FACT_NOT_REGISTERED");
    expect(await w.tryIssue(await w.caller("manager"), p, "etp")).not.toBeNull();
  }, 120_000);
});
