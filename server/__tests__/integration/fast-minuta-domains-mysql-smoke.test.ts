/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * LICIGOV-FAST MINUTA PRIMEIRO — Contratação Direta, contrato, aditivo, apostilamento e extinção contra MySQL real, pelas rotas reais: a primeira
 * minuta sai com um pedido, traz o que pessoas já registraram (com a origem), marca o que falta e não afirma fato sem registro. O registro
 * governado e a emissão continuam como estavam. Tenants SINTÉTICOS (998411 = A, 998412 = X). MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<any>()), assertStorageUsable: () => undefined,
  storagePut: async (k: string, d: any) => { STORED.set(k, Buffer.from(d)); return { key: k, url: `memory://${k}` }; },
  storageSignedUrl: async (k: string) => ({ key: k, url: `memory://${k}` }),
}));
const llm = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../../_core/llm", async (orig) => ({ ...(await orig<any>()), invokeLLM: async () => { llm.calls += 1; throw new Error("IA não pode ser acionada ao elaborar a minuta pelo modelo"); } }));

import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { draftContentHash } from "../../domain/generatedDocument";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { publishCandidateModel, syntheticCnpj } from "../helpers/institutionalTemplatesE2eWorld";
import { openMinutaWorld, type MinutaWorld } from "../helpers/minutaPrimeiroWorld";

const ORG = 998411;
const OTHER = 998412;
const SUPPLIER = "Fornecedora Sintética Ltda";
const REASON = "Razão sintética da escolha registrada (MECHANISM_ONLY).";
const DIRETA = { subjectKind: "direta" };
/** Fatos que o modelo afirma em texto fixo e que ninguém registrou. */
const UNPROVEN = ["Foram consultados", "sem registro de sanção", "emitidas as certidões", "O contratado declarou", "O contratado comprovou", "Não houve fracionamento", "A despesa é compatível", "A despesa foi estimada", "foi considerado o somatório"];

let w: MinutaWorld;
let number = 0;
const err = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message: string }) => e);
const catalogOf = (slug: string) => MODEL_PACKAGES.find((m) => m.slug === slug)!.catalog.version;
const contractNumber = () => `${String((Date.now() + ++number) % 100_000).padStart(5, "0")}/2026`;

useGlobalFixtureLock("legal_reference");

describe.skipIf(!process.env.DATABASE_URL)("minuta primeiro — Contratação Direta, contratos e termos", () => {
  beforeAll(async () => {
    w = await openMinutaWorld({ databaseUrl: process.env.DATABASE_URL!, tag: "fmd", orgs: [ORG, OTHER], stored: STORED });
    for (const slug of ["contrato-aquisicao-bens", "termo-aditivo", "termo-apostilamento", "termo-extincao-contratual"]) await publishCandidateModel(ORG, slug, w.key);
  }, 180_000);
  afterAll(async () => { await w?.close(); expect(llm.calls).toBe(0); });

  const decisions = async (): Promise<number> => Number((await w.rows("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ?", [ORG]))[0].n);
  const composition = (c: any, workspaceId: string): Promise<any> => c.directProcurement.getInstructionComposition({ workspaceId });
  const instruction = async (id: string): Promise<string> => (await w.draftOf(id, "instrucao_direta"))!.content;
  const composeDirect = async (c: any, id: string, current?: string): Promise<string> => { await w.compose(c, id, "contr_direta", "instrucao_direta", current); return instruction(id); };
  const recordProcess = async (id: string, slug: string, fields: Record<string, unknown>): Promise<unknown> => {
    const [r] = await w.rows("SELECT COALESCE(MAX(revision), 0) r FROM institutional_decisions WHERE organization_id = ? AND subject_id = ? AND subject_type LIKE 'template.%'", [ORG, id]).catch(() => [{ r: 0 }]);
    return (await w.caller("manager")).institutionalTemplates.governed.recordProcessFields({ processId: id, source: "PROCESS", catalogVersion: catalogOf(slug), fields, expectedRevision: Number(r.r), confirm: true, idempotencyKey: w.key("rec") });
  };
  /** Direta com fundamento, duas propostas, escolha e justificativa registradas pelas rotas reais. */
  const richDirect = async (p: { reference: number; document?: string }): Promise<string> => {
    const op = await w.caller("operator");
    const id = (await op.directProcurement.createProcess({ processNumber: contractNumber(), object: "Aquisição sintética de cadeiras", procurementType: "dispensa", startOption: "sem_dfd", legalBasis: "Art. 75, II" })).workspace.id as string;
    await op.directProcurement.registerProposal({ workspaceId: id, supplierName: "Concorrente Sintética Ltda", supplierDocument: syntheticCnpj(ORG + 5), proposalValue: 900 });
    await op.directProcurement.registerProposal({ workspaceId: id, supplierName: SUPPLIER, supplierDocument: p.document ?? syntheticCnpj(ORG + 6), proposalValue: 1234.56 });
    const [chosen] = await w.rows<{ id: string }>("SELECT id FROM proposal_collections WHERE organization_id = ? AND workspace_id = ? AND supplier_name = ?", [ORG, id, SUPPLIER]);
    await op.directProcurement.recordContractorChoice({ workspaceId: id, selectedProposalId: chosen.id, reason: REASON });
    await op.directProcurement.generatePriceJustification({ workspaceId: id, source: "manual", justification: "Justificativa sintética do preço.", referenceValue: p.reference, confirmOfficial: true });
    return id;
  };

  it("Direta escassa: um pedido, nenhuma afirmação sem registro na tela, no DOCX e no PDF, e emissão recusada", async () => {
    const op = await w.caller("operator");
    const id = await w.scarceDirect();
    const before = await decisions();
    const content = await composeDirect(op, id);
    expect(await decisions()).toBe(before);
    const { docx, pdf } = await w.exportDraft(op, id, "instrucao_direta", DIRETA);
    for (const [where, text] of [["tela", content], ["docx", docx], ["pdf", pdf]] as const) {
      for (const claim of [...UNPROVEN, "é compatível com o valor estimado"]) expect(text, `${where}: ${claim}`).not.toContain(claim);
      expect(text, where).toContain("REVISAR");
    }
    // O texto do ato fica no modelo, com lacunas, num arquivo rotulado como minuta.
    expect(content).toMatch(/AUTORIZO a contratação direta de \[REVISAR/);
    for (const text of [docx, pdf]) expect(text).toMatch(/minuta/i);
    expect(await w.tryIssue(await w.caller("manager"), id, "instrucao_direta", DIRETA)).not.toBeNull();
    expect(await w.issuedCount()).toBe(0);
  }, 120_000);

  it("Direta rica: contratado, valor, razão e preço entram sozinhos com a origem; nada é gravado e a emissão segue exigindo o registro", async () => {
    const [op, mgr] = [await w.caller("operator"), await w.caller("manager")];
    const id = await richDirect({ reference: 2000 });
    const before = await decisions();
    const pre = (await composition(op, id)).preflight;
    const used = Object.fromEntries(pre.draftFacts.map((f: any) => [f.variable, f.origin]));
    expect(used).toMatchObject({ "cd.contratadoRazaoSocial": expect.stringContaining("Razão da escolha"), "cd.valorContratacao": `Proposta escolhida — ${SUPPLIER}`, "cd.justificativaPreco": expect.any(String) });
    expect(Object.keys(used).some((v) => v.startsWith("decisao."))).toBe(false);
    const content = await composeDirect(op, id);
    expect(await decisions()).toBe(before);
    const { docx, pdf } = await w.exportDraft(op, id, "instrucao_direta", DIRETA);
    for (const text of [content, docx, pdf]) {
      for (const fact of [SUPPLIER, "1.234,56", REASON, "Justificativa sintética do preço"]) expect(text).toContain(fact);
      expect(text).not.toContain("é compatível com o valor estimado");                 // há justificativa, mas a pesquisa oficial ainda não existe
      expect(text).not.toContain("Concorrente Sintética");
      for (const claim of UNPROVEN) expect(text).not.toContain(claim);
    }
    expect(await w.tryIssue(mgr, id, "instrucao_direta", DIRETA)).not.toBeNull();
    // Pedir de novo sem mudança nos dados devolve a mesma minuta.
    expect(await composeDirect(op, id, content)).toBe(content);

    // Fonte sintética autorizada: o gestor registra as consultas ⇒ a afirmação volta ao texto do modelo, na tela e nos arquivos.
    const row = (documento: string) => ({ documento, emissor: "Portal sintético", numeroVerificacao: "V-1", emissao: "2026-12-10", validade: "2027-01-10", situacao: "Nada consta" });
    await recordProcess(id, "contratacao-direta", { "cd.quadroHabilitacao": [row("Consulta CEIS"), row("Consulta CNEP")] });
    // Os dados mudaram: recompor sobre texto que não é o atual é recusado (CAS) e a minuta fica como estava.
    expect(await err(w.compose(op, id, "contr_direta", "instrucao_direta", "texto que não é o atual"))).toMatchObject({ code: "CONFLICT" });
    expect(await instruction(id)).toBe(content);
    const proven = await composeDirect(op, id, content);
    expect(proven).toContain("Foram consultados o Cadastro Nacional de Empresas Inidôneas e Suspensas (CEIS)");
    for (const claim of ["emitidas as certidões", "O contratado declarou", "Não houve fracionamento"]) expect(proven).not.toContain(claim);
    expect(proven).toContain(SUPPLIER);
    const files = await w.exportDraft(op, id, "instrucao_direta", DIRETA);
    for (const text of [files.docx, files.pdf]) { expect(text).toContain("Foram consultados"); expect(text).not.toContain("emitidas as certidões"); }
  }, 120_000);

  it("preço acima da referência, CPF e fundamento contraditório não entram sozinhos na minuta", async () => {
    const op = await w.caller("operator");
    const above = await richDirect({ reference: 1000, document: "123.456.789-09" });
    const content = await composeDirect(op, above);
    expect(content).toContain(SUPPLIER);
    expect(content).not.toContain("é compatível com o valor estimado");
    expect(content).not.toContain("Justificativa sintética do preço.");
    expect(content).not.toMatch(/123\.?456\.?789/);
    const facts = (await composition(op, above)).registeredFacts.suggestions.map((s: any) => s.path);
    expect(facts).toEqual(expect.arrayContaining(["cd.justificativaPreco", "cd.contratadoDocumento"]));      // continuam oferecidos à pessoa
    await w.rows("UPDATE direct_procurement_workspaces SET legal_basis = 'Art. 74, I' WHERE organization_id = ? AND id = ?", [ORG, above]);
    expect((await composition(op, above)).preflight.draftFacts.map((f: any) => f.variable)).not.toContain("processo.fundamentoContratacaoDireta");
  }, 120_000);

  it("Visualizador não elabora; outro órgão não lê nem elabora", async () => {
    const id = await richDirect({ reference: 2000 });
    expect(await err(w.compose(await w.caller("viewer"), id, "contr_direta", "instrucao_direta"))).toMatchObject({ code: "FORBIDDEN" });
    const foreign = await w.caller("operator", OTHER);
    expect(await err(composition(foreign, id))).not.toBeNull();
    expect(await err(w.compose(foreign, id, "contr_direta", "instrucao_direta"))).not.toBeNull();
    expect(await w.draftOf(id, "instrucao_direta")).toBeUndefined();
  }, 60_000);

  /** Compõe pela rota comum e devolve o texto da minuta criada agora. */
  const draftFor = async (processId: string, contractId: string, kind: string, subjects: Record<string, string> = {}, documentType = kind): Promise<string> => {
    const list = () => w.rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ?", [ORG, processId]);
    const known = new Set((await list()).map((d) => d.id));
    await (await w.caller("operator")).institutionalTemplates.compose.generate({ processId, documentKind: kind, documentType, scope: {}, title: `${kind} sintético`, subjects: { contractId, ...subjects } });
    return (await list()).find((d) => !known.has(d.id))!.content;
  };
  const setContract = (id: string, set: string) => w.rows(`UPDATE contract_workspaces SET ${set} WHERE organization_id = ? AND id = ?`, [ORG, id]);

  it("contrato derivado da Direta: a primeira minuta traz contratado, prazo, gestor, fiscal e ato; o que falta fica marcado", async () => {
    const [op, mgr] = [await w.caller("operator"), await w.caller("manager")];
    const id = await richDirect({ reference: 2000 });
    await recordProcess(id, "dfd", { naturezaObjeto: "bem comum" });
    // Com a licença de Contratos o cadastro antecipado já era aceito: sem ratificação, a minuta não cita ato de autorização.
    const early = await richDirect({ reference: 2000 });
    await recordProcess(early, "dfd", { naturezaObjeto: "bem comum" });
    const e = await mgr.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: early, contractNumber: contractNumber(), contractor: SUPPLIER, value: 1234.56, term: "6 meses", idempotencyKey: w.key("no") });
    const unratified = await draftFor(early, (e.workspace ?? e).id, "contrato");
    expect(unratified).not.toMatch(/Despacho sintético|2026-12-01|01\/12\/2026/);
    expect(unratified).toMatch(/\[REVISAR:[^\]]*(ato|autoriza|ratifica)/i);

    const cur = await mgr.directProcurement.getRatificationDecision({ workspaceId: id });
    await mgr.directProcurement.ratify({ workspaceId: id, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01", basisReference: "Despacho sintético 9/2026", justification: "Registro sintético de teste (MECHANISM_ONLY).", expectedRevision: cur.currentRevision, idempotencyKey: w.key("rat") });
    const c = await mgr.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: id, contractNumber: contractNumber(), contractor: SUPPLIER, value: 1234.56, term: "6 meses", idempotencyKey: w.key("ct") });
    const contractId: string = (c.workspace ?? c).id;
    await setContract(contractId, "manager = 'Gestora Sintética', inspector = 'Fiscal Sintético'");
    const minute = await draftFor(id, contractId, "contrato");
    for (const fact of [SUPPLIER, "Gestora Sintética", "Fiscal Sintético", "Despacho sintético 9/2026", "6 meses", "[REVISAR:"]) expect(minute).toContain(fact);

    await setContract(contractId, "status = 'vigente'");
    const add = await mgr.contractWorkspace.createAddendum({ contractId, addendumType: "prazo", justification: "Motivo sintético.", newTerm: "Mais 3 meses", newEndDate: "2027-09-30", idempotencyKey: w.key("ad") });
    const state = await op.contractWorkspace.instrumentFieldsState({ contractId, addendumId: (add.addendum ?? add).id });
    expect(state).toMatchObject({ status: "UNAVAILABLE", reason: expect.stringContaining("Contratação Direta") });
    // Extinção: a troca de gestor sem ato de formalização não é usada; forma, motivo e valores ficam em aberto.
    await mgr.contractWorkspace.createApostille({ contractId, kind: "gestor", description: "Substituição do gestor.", newManager: "Novo Gestor Sintético", idempotencyKey: w.key("ap") });
    const ending = await draftFor(id, contractId, "extincao", {}, "rescisao");
    expect(ending).not.toContain("Novo Gestor Sintético");
    expect(ending).toContain("[REVISAR:");
    for (const claim of ["foi notificado em", "Não há, na data deste termo", "declara cumpridas"]) expect(ending).not.toContain(claim);
    expect(await w.issuedCount()).toBe(0);
  }, 180_000);

  it("aditivo e apostilamento de contrato da licitação: a primeira minuta parte do termo registrado, sem ato e sem mistura entre contratos", async () => {
    const [op, mgr] = [await w.caller("operator"), await w.caller("manager")];
    const contractOf = async () => {
      const processId = await w.richProcess();
      await recordProcess(processId, "dfd", { naturezaObjeto: "bem comum" });
      const c = await mgr.contractWorkspace.createFromProcurement({ processId, contractNumber: contractNumber(), contractor: SUPPLIER, value: 12000, term: "12 meses", idempotencyKey: w.key("lic") });
      return { processId, contractId: (c.workspace ?? c).id as string };
    };
    const { processId, contractId } = await contractOf();
    const other = await contractOf();
    await setContract(contractId, "manager = 'Gestora Sintética', inspector = 'Fiscal Sintético'");
    const minute = await draftFor(processId, contractId, "contrato");
    for (const fact of [SUPPLIER, "Gestora Sintética", "Fiscal Sintético", "12 meses"]) expect(minute).toContain(fact);
    await setContract(contractId, "status = 'vigente'");
    const add = await mgr.contractWorkspace.createAddendum({ contractId, addendumType: "prazo", justification: "Atraso sintético na entrega.", newTerm: "Mais 3 meses", newEndDate: "2027-09-30", idempotencyKey: w.key("ad") });
    const addendumId: string = (add.addendum ?? add).id;
    const snapshot = async () => JSON.stringify([await w.rows("SELECT status, value, term, manager FROM contract_workspaces WHERE id = ?", [contractId]), await w.rows("SELECT id, status FROM contract_addenda WHERE contract_id = ?", [contractId])]);
    const before = await snapshot();
    const addendum = await draftFor(processId, contractId, "aditivo", { addendumId });
    expect(addendum).toContain("prorrogação de prazo");
    expect(addendum).toContain("12.000,00");
    expect(addendum).toMatch(/\[REVISAR: Aditivos e apostilas anteriores[^\]]*\]/);                       // "não há" seria inferência: fica para a pessoa
    // Cláusula de prorrogação de contrato contínuo, sem demonstração registrada: a vantajosidade não é afirmada.
    const load = () => op.contractWorkspace.instrumentFieldsState({ contractId, addendumId });
    const state = await load();
    expect(state.draft.content).toBe(addendum);
    await mgr.institutionalTemplates.governed.recordInstrumentFields({ contractId, addendumId, source: "PROCESS", catalogVersion: state.catalogVersion, fields: { "decisoes.aditivoProrrogacaoVigencia": true, "decisoes.aditivoTipoProrrogacao": "continuo" }, expectedRevision: 0, confirm: true, idempotencyKey: w.key("if") });
    await op.institutionalTemplates.compose.generate({ processId, documentKind: "aditivo", documentType: "aditivo", scope: {}, title: "aditivo sintético", subjects: { contractId, addendumId }, recompose: { expectedContentHash: draftContentHash(addendum) } });
    const { content } = (await load()).draft;
    for (const pending of ["previsão da prorrogação no contrato", "ateste da autoridade competente a juntar", "vantajosidade da prorrogação ainda sem demonstração registrada", "concordância do CONTRATADO a juntar"]) expect(content).toContain(`[REVISAR: ${pending}`);
    for (const claim of ["a autoridade competente atestou", "está prevista no contrato", "manifestou concordância"]) expect(content).not.toContain(claim);
    expect(await snapshot()).toBe(before);

    // Troca de gestor: o modelo não tem campo próprio; a designação registrada entra na lista de registros da apostila.
    const ap = await mgr.contractWorkspace.createApostille({ contractId, kind: "gestor", description: "Substituição do gestor.", newManager: "Novo Gestor Sintético", idempotencyKey: w.key("ap") });
    const apostilleId: string = ap.apostille.id ?? ap.apostille.apostille.id;
    const apostille = await draftFor(processId, contractId, "apostilamento", { apostilleId });
    expect(apostille).toContain("Substituição do gestor.");
    expect(apostille).toContain("designação de Novo Gestor Sintético como gestor do contrato");
    // Termo de outro contrato: nada é lido nem elaborado.
    await setContract(other.contractId, "status = 'vigente'");
    expect(await err(op.institutionalTemplates.compose.generate({ processId: other.processId, documentKind: "aditivo", documentType: "aditivo", scope: {}, title: "x", subjects: { contractId: other.contractId, addendumId } }))).not.toBeNull();
    expect(await w.issuedCount()).toBe(0);
  }, 180_000);

  it("contrato avulso, sem processo de origem: o modelo não se aplica e a geração existente continua disponível", async () => {
    const op = await w.caller("operator");
    const created = await op.contractWorkspace.createManual({ idempotencyKey: w.key("man"), contractNumber: contractNumber(), contractor: SUPPLIER, object: "Objeto sintético avulso", value: 500, term: "3 meses" });
    const contractId: string = (created.workspace ?? created).id;
    const view = await op.contractWorkspace.templateComposition({ contractId, kind: "contrato" });
    expect(view.model.status).not.toBe("BOUND");
    expect(view.canCompose).toBe(false);
    expect((await op.contractWorkspace.contractFieldsState({ contractId, kind: "contrato" })).status).toBe("UNAVAILABLE");
  }, 60_000);
});
