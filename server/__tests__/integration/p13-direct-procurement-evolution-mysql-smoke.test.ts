/**
 * PROMPT 13 — evolução integrada da Contratação Direta contra MySQL REAL, pelo ROUTER real (tenant por organization_members,
 * RBAC real). Órgãos SINTÉTICOS 960931/960932. Só roda com DATABASE_URL. Storage (S3) substituído por memória.
 *
 *  P13-1  parecer: solicitação idempotente (mesmo id, uma linha), acompanhamento, sem regressão de etapa;
 *  P13-2  publicação bloqueada sem parecer GOVERNADO quando o fluxo o exige (zero escrita); dispensa registrada libera;
 *  P13-3  item "Autorização da autoridade competente" só é validado após a decisão "ratificado";
 *  P13-4  forma de condução: reenvio idêntico não grava nem registra evento; mudança registra;
 *  P13-5  fundamento por hipótese: checklist contextual ADITIVO (preserva itens, sem duplicar, idempotente);
 *  P13-6  razão da escolha do contratado: validação de CPF/CNPJ, proposta de outro processo, versões, RBAC e tenant;
 *  P13-7  justificativa do preço por "documento" exige evidência REAL anexada ao checklist deste processo;
 *  P13-8  15.5 — valor histórico de pesquisa suspenso quando a proveniência atual não o sustenta;
 *  P13-9  download do anexo: só com arquivo real; outro órgão ⇒ NOT_FOUND; substituição preserva histórico na timeline;
 *  P13-10 proposta com CNPJ inválido ⇒ recusa sem efeito.
 *  P13-11 (auditoria) troca de hipótese: requisitos anteriores viram opcionais e não bloqueiam a publicação; a razão da
 *         escolha registrada atende o item do checklist; proposta escolhida prevalece sobre nome digitado; evidência do
 *         preço substituída ⇒ valor suspenso; parecer: duas solicitações concorrentes ⇒ uma linha.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

const mem = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("../../storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../storage")>();
  return {
    ...actual,
    assertStorageUsable: () => undefined,
    storagePut: async (key: string, data: Buffer) => { mem.set(key, Buffer.from(data)); return { key, url: `mem://${key}` }; },
    storageDelete: async (key: string) => ({ key, deleted: mem.delete(key) }),
    storageSignedUrl: async (key: string) => ({ key, url: `mem://${key}?signed=1` }),
  };
});

const DB = process.env.DATABASE_URL;
const ORG_A = 960931;
const ORG_B = 960932;
const ORG_TABLES = [
  "direct_procurement_workspaces", "direct_procurement_procedures", "proposal_collections", "proposal_documents",
  "contract_justifications", "price_justifications", "required_documents", "ratifications", "generated_publications",
  "price_research", "price_research_items", "process_timeline", "institutional_requests", "request_assignments",
  "request_timelines", "request_notifications", "ai_execution_audits", "institutional_decisions",
] as const;
const PDF = Buffer.from("%PDF-1.4\n% documento sintetico P13\n%%EOF\n");

describe.skipIf(!DB)("PROMPT 13 — Contratação Direta evoluída (MySQL real, pelo router)", () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  let manager: number, operator: number, viewer: number, foreignManager: number;
  let allUsers: number[] = [];

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await conn.execute(`INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1)`, [ORG_A, `Org A P13 SINTETICA ${stamp}`, `org-a-p13-${stamp}`]);
    await conn.execute(`INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1)`, [ORG_B, `Org B P13 SINTETICA ${stamp}`, `org-b-p13-${stamp}`]);
    const user = async (tag: string): Promise<number> => {
      const [r] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, 'user')`, [`p13-${tag}-${stamp}`, `P13 ${tag}`, `p13-${tag}-${stamp}@teste.local`]);
      return r.insertId;
    };
    const member = (org: number, userId: number, role: string) =>
      conn.execute(`INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)`, [org, userId, role]);
    manager = await user("manager"); operator = await user("operator"); viewer = await user("viewer"); foreignManager = await user("fmanager");
    allUsers = [manager, operator, viewer, foreignManager];
    await member(ORG_A, manager, "manager"); await member(ORG_A, operator, "operator"); await member(ORG_A, viewer, "viewer");
    await member(ORG_B, foreignManager, "manager");
  }, 60_000);

  afterAll(async () => {
    if (!conn) return;
    const del = async (sql: string, params: unknown[]) => { await conn.execute(sql, params).catch(() => {}); };
    for (const t of ORG_TABLES) await del(`DELETE FROM ${t} WHERE organization_id IN (?, ?)`, [ORG_A, ORG_B]);
    await del(`DELETE FROM official_document_timeline WHERE tenant_id IN (?, ?)`, [ORG_A, ORG_B]);
    await del(`DELETE FROM official_documents WHERE tenant_id IN (?, ?)`, [ORG_A, ORG_B]);
    const inUsers = allUsers.map(() => "?").join(",");
    if (allUsers.length) {
      await del(`DELETE FROM notifications WHERE userId IN (${inUsers})`, allUsers);
      await del(`DELETE FROM audit_logs WHERE adminId IN (${inUsers})`, allUsers);
    }
    await del(`DELETE FROM organization_members WHERE organizationId IN (?, ?)`, [ORG_A, ORG_B]);
    if (allUsers.length) await del(`DELETE FROM users WHERE id IN (${inUsers})`, allUsers);
    await del(`DELETE FROM organizations WHERE id IN (?, ?)`, [ORG_A, ORG_B]);
    await conn.end();
  });

  async function caller(userId: number, org = ORG_A, correlationId = `p13-${userId}-${stamp}`) {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role: "user", name: `Ator ${userId}`, email: `ator${userId}@teste.local` },
      req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" },
      res: {},
      correlationId,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  const rows = async (sql: string, params: unknown[]) => { const [r] = await conn.execute<mysql.RowDataPacket[]>(sql, params); return r; };
  const one = async (sql: string, params: unknown[]) => (await rows(sql, params))[0];
  async function snapshot(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const t of ORG_TABLES) out[t] = Number((await one(`SELECT COUNT(*) n FROM ${t} WHERE organization_id IN (?, ?)`, [ORG_A, ORG_B])).n);
    out.official_documents = Number((await one(`SELECT COUNT(*) n FROM official_documents WHERE tenant_id IN (?, ?)`, [ORG_A, ORG_B])).n);
    return out;
  }
  const errOf = async (fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { const x = e as { code?: string; message?: string }; return { code: x.code ?? "?", message: x.message ?? "" }; }
    return { code: "RESOLVED", message: "" };
  };
  async function expectRefused(label: string, fn: () => Promise<unknown>, code: string, token: string | RegExp) {
    const before = await snapshot();
    const e = await errOf(fn);
    expect(e.code, `${label}: ${e.message}`).toBe(code);
    expect(e.message, label).toMatch(token);
    expect(await snapshot(), `${label} — efeitos`).toEqual(before);
  }
  const events = async (wsId: string, like: string) =>
    rows(`SELECT summary FROM process_timeline WHERE process_id = ? AND organization_id = ? AND summary LIKE ?`, [wsId, ORG_A, like]);

  let seq = 0;
  async function newWorkspace(procurementType: "dispensa" | "inexigibilidade" = "dispensa", legalBasis?: string): Promise<string> {
    const r = await (await caller(operator)).directProcurement.createProcess({
      processNumber: `P13-${stamp}/${++seq}`, object: "Objeto sintético P13", procurementType, startOption: "sem_dfd", ...(legalBasis ? { legalBasis } : {}),
    });
    return r.workspace.id;
  }
  let rk = 0;
  const ratify = async (wsId: string) => (await caller(manager)).directProcurement.ratify({
    workspaceId: wsId, decision: "ratificado", decidedByName: "Autoridade Sintética P13", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01",
    basisReference: "Despacho sintético P13", justification: "Registro sintético de teste P13.", expectedRevision: 0, idempotencyKey: `p13-rat-${stamp}-${++rk}`,
  });
  /** PROMPT 15.1 — depois da ratificação, mudar exigência do fluxo exige reabertura e nova decisão (mecanismo de teste). */
  const waiveOpinionAfterRatification = async (wsId: string) => {
    const mg = await caller(manager);
    const g = await mg.directProcurement.getInstructionGovernance({ workspaceId: wsId });
    await mg.directProcurement.reopenInstruction({
      workspaceId: wsId, decidedByName: "Responsável Sintético P13", decidedByRole: "Secretário(a)", decidedAt: "2026-12-02",
      basisReference: "Despacho sintético de reabertura P13", justification: "Reabertura sintética para dispensar o parecer no teste.",
      expectedRevision: g.currentReopeningRevision, idempotencyKey: `p13-reo-${stamp}-${++rk}`,
    });
    await mg.directProcurement.configureFlags({ workspaceId: wsId, requiresLegalOpinion: false });
    const cur = await mg.directProcurement.getRatificationDecision({ workspaceId: wsId });
    await mg.directProcurement.ratify({
      workspaceId: wsId, decision: "ratificado", decidedByName: "Autoridade Sintética P13", decidedByRole: "Secretário(a)", decidedAt: "2026-12-03",
      basisReference: "Despacho sintético P13 (nova decisão)", justification: "Nova decisão sintética após a reabertura.", expectedRevision: cur.currentRevision, idempotencyKey: `p13-rat2-${stamp}-${++rk}`,
    });
  };
  const checklist = async (wsId: string) => (await caller(operator)).directProcurement.validateDocuments({ workspaceId: wsId });
  const attach = async (wsId: string, documentId: string, fileName = "evidencia.pdf", content = PDF) =>
    (await caller(operator)).directProcurement.attachRequiredDocument({ workspaceId: wsId, documentId, fileName, fileBase64: content.toString("base64"), mimeType: "application/pdf" });

  it("P13-1) solicitação de parecer idempotente, com acompanhamento e sem regressão de etapa", async () => {
    const wsId = await newWorkspace();
    await conn.execute(`UPDATE direct_procurement_workspaces SET current_stage = 'RATIFICATION' WHERE id = ?`, [wsId]);
    const op = await caller(operator);
    expect((await op.directProcurement.getLegalOpinionTracking({ workspaceId: wsId })).state).toBe("nao_solicitado");
    const r1 = await op.directProcurement.requestLegalOpinion({ workspaceId: wsId, purpose: "Análise do enquadramento (teste sintético)." });
    const r2 = await op.directProcurement.requestLegalOpinion({ workspaceId: wsId });
    expect(r1.replayed).toBe(false);
    expect(r2).toMatchObject({ requestId: r1.requestId, replayed: true });
    expect(Number((await one(`SELECT COUNT(*) n FROM institutional_requests WHERE organization_id = ? AND reference_process_id = ?`, [ORG_A, wsId])).n)).toBe(1);
    const t = await (await caller(viewer)).directProcurement.getLegalOpinionTracking({ workspaceId: wsId });
    expect(t).toMatchObject({ state: "encaminhado", requestId: r1.requestId, canRequest: false, totalRequests: 1 });
    expect((await one(`SELECT current_stage s FROM direct_procurement_workspaces WHERE id = ?`, [wsId])).s).toBe("RATIFICATION");
    await expectRefused("viewer", async () => (await caller(viewer)).directProcurement.requestLegalOpinion({ workspaceId: wsId }), "FORBIDDEN", /papel mínimo/);
    await expectRefused("outro órgão", async () => (await caller(foreignManager, ORG_B)).directProcurement.getLegalOpinionTracking({ workspaceId: wsId }), "NOT_FOUND", /não encontrado/);
  }, 120_000);

  it("P13-2) publicação exige parecer GOVERNADO quando o fluxo o exige; dispensa registrada pelo gestor libera", async () => {
    const wsId = await newWorkspace();
    await ratify(wsId);
    await checklist(wsId);
    await conn.execute("UPDATE required_documents SET status = 'validado', content_hash = REPEAT('b', 64), document_reference = CONCAT('contratacao_direta/', workspace_id, '/1-doc.pdf') WHERE workspace_id = ?", [wsId]);
    const mg = await caller(manager);
    await expectRefused("sem parecer", () => mg.directProcurement.publish({ workspaceId: wsId }), "PRECONDITION_FAILED", /DIRECT_LEGAL_OPINION_REQUIRED/);
    // Solicitação encaminhada (não respondida) também não libera.
    await (await caller(operator)).directProcurement.requestLegalOpinion({ workspaceId: wsId });
    await expectRefused("parecer apenas solicitado", () => mg.directProcurement.publish({ workspaceId: wsId }), "PRECONDITION_FAILED", /DIRECT_LEGAL_OPINION_REQUIRED/);
    // PROMPT 15.1 — dispensar o parecer depois da ratificação: direto é recusado; reabertura → dispensa → nova decisão libera.
    await expectRefused("flags com instrução protegida", () => mg.directProcurement.configureFlags({ workspaceId: wsId, requiresLegalOpinion: false }), "PRECONDITION_FAILED", /DIRECT_INSTRUCTION_PROTECTED/);
    await waiveOpinionAfterRatification(wsId);
    const out = await mg.directProcurement.publish({ workspaceId: wsId });
    expect(out.publications.length).toBeGreaterThan(0);
  }, 120_000);

  it("P13-3) 'Autorização da autoridade competente' só é validada após a decisão 'ratificado'", async () => {
    const wsId = await newWorkspace();
    const docs = (await checklist(wsId)).documents;
    const auth = docs.find((d) => d.name === "Autorização da autoridade competente")!;
    expect(auth).toBeTruthy();
    await attach(wsId, auth.id, "autorizacao.pdf");
    const op = await caller(operator);
    const before = await snapshot();
    const e = await errOf(() => op.directProcurement.validateDocuments({ workspaceId: wsId, documentId: auth.id, status: "validado" }));
    expect(e.code).toBe("PRECONDITION_FAILED");
    expect(e.message).toMatch(/AUTHORIZATION_DECISION_REQUIRED/);
    expect(await snapshot()).toEqual(before);
    await ratify(wsId);
    const after = await op.directProcurement.validateDocuments({ workspaceId: wsId, documentId: auth.id, status: "validado" });
    expect(after.documents.find((d) => d.id === auth.id)?.status).toBe("validado");
  }, 120_000);

  it("P13-4) forma de condução: reenvio idêntico não grava nem registra; mudança registra com rótulo legível", async () => {
    const wsId = await newWorkspace();
    const op = await caller(operator);
    await op.directProcurement.configureProcedure({ workspaceId: wsId, procedureType: "eletronico", platform: "bll" });
    const again = await op.directProcurement.configureProcedure({ workspaceId: wsId, procedureType: "eletronico", platform: "bll" });
    expect(again.unchanged).toBe(true);
    expect(await events(wsId, "Forma de condução definida%")).toHaveLength(1);
    expect(String((await events(wsId, "Forma de condução definida%"))[0].summary)).toMatch(/BLL/);
    await op.directProcurement.configureProcedure({ workspaceId: wsId, procedureType: "presencial", receiptMethod: "protocolo" });
    expect(await events(wsId, "Forma de condução definida%")).toHaveLength(2);
    expect((await op.directProcurement.loadProcess({ workspaceId: wsId })).procedure?.procedureType).toBe("presencial");
  }, 120_000);

  it("P13-5) fundamento por hipótese: checklist contextual aditivo, sem duplicar, idempotente; orientação do limite", async () => {
    const wsId = await newWorkspace("inexigibilidade");
    const base = (await checklist(wsId)).documents;
    const baseNames = base.map((d) => d.name);
    const op = await caller(operator);
    await op.directProcurement.selectLegalBasis({ workspaceId: wsId, legalBasis: "Art. 74, III, f" });
    const names1 = (await op.directProcurement.validateDocuments({ workspaceId: wsId })).documents.map((d) => d.name);
    expect(names1).toEqual(expect.arrayContaining(baseNames));
    expect(names1).toEqual(expect.arrayContaining(["Comprovação da notória especialização do profissional ou da empresa (art. 74, § 3º)", "Conteúdo programático e características do curso"]));
    expect(new Set(names1).size).toBe(names1.length);
    await op.directProcurement.selectLegalBasis({ workspaceId: wsId, legalBasis: "Art. 74, III, f" });
    const names2 = (await op.directProcurement.validateDocuments({ workspaceId: wsId })).documents.map((d) => d.name);
    expect(names2.length).toBe(names1.length);
    const g = await (await caller(viewer)).directProcurement.getLegalBasisGuidance({ workspaceId: wsId });
    expect(g.selected?.id).toBe("art74-III-f");
    expect(g.hypotheses.every((h) => h.type === "inexigibilidade")).toBe(true);
    expect(g.limitCheck).toBeNull(); // inexigibilidade não tem limite de valor
    expect(String((await events(wsId, "Fundamento legal preliminar%"))[0]?.summary ?? "")).toMatch(/a confirmar pela autoridade competente/);
  }, 120_000);

  it("P13-6) razão da escolha do contratado: validações, versões, RBAC e isolamento", async () => {
    const wsId = await newWorkspace();
    const otherWs = await newWorkspace();
    const op = await caller(operator);
    const foreignProposal = (await op.directProcurement.registerProposal({ workspaceId: otherWs, supplierName: "Fornecedor de outro processo" })).proposal;
    const REASON = "Menor preço entre as propostas válidas recebidas, com prazo compatível (teste sintético).";
    await expectRefused("CNPJ inválido", () => op.directProcurement.recordContractorChoice({ workspaceId: wsId, contractorName: "Empresa Sintética", contractorDocument: "11.222.333/0001-82", reason: REASON }), "BAD_REQUEST", /CONTRACTOR_CHOICE_INVALID/);
    await expectRefused("razão curta", () => op.directProcurement.recordContractorChoice({ workspaceId: wsId, contractorName: "Empresa Sintética", reason: "curta" }), "BAD_REQUEST", /CONTRACTOR_CHOICE_INVALID/);
    await expectRefused("proposta de outro processo", () => op.directProcurement.recordContractorChoice({ workspaceId: wsId, selectedProposalId: foreignProposal.id, reason: REASON }), "NOT_FOUND", /CONTRACTOR_CHOICE_INVALID/);
    await expectRefused("viewer", async () => (await caller(viewer)).directProcurement.recordContractorChoice({ workspaceId: wsId, contractorName: "X Ltda", reason: REASON }), "FORBIDDEN", /papel mínimo/);
    await expectRefused("outro órgão", async () => (await caller(foreignManager, ORG_B)).directProcurement.recordContractorChoice({ workspaceId: wsId, contractorName: "X Ltda", reason: REASON }), "NOT_FOUND", /não encontrado/);

    const p = (await op.directProcurement.registerProposal({ workspaceId: wsId, supplierName: "Empresa Sintética Ltda", supplierDocument: "11222333000181", proposalValue: 1200 })).proposal;
    expect(p.supplierDocument).toBe("11.222.333/0001-81");
    const v1 = await op.directProcurement.recordContractorChoice({ workspaceId: wsId, selectedProposalId: p.id, reason: REASON });
    expect(v1.choice).toMatchObject({ version: 1, contractorName: "Empresa Sintética Ltda", contractorDocument: "11.222.333/0001-81", selectedProposalId: p.id });
    const v2 = await op.directProcurement.recordContractorChoice({ workspaceId: wsId, contractorName: "Profissional Sintético", contractorDocument: "529.982.247-25", reason: REASON });
    expect(v2.choice.version).toBe(2);
    const read = await (await caller(viewer)).directProcurement.getContractorChoice({ workspaceId: wsId });
    expect(read.choice).toMatchObject({ version: 2, contractorName: "Profissional Sintético", contractorDocument: "529.982.247-25", reason: REASON });
    const docs = await rows(`SELECT status, version FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'razao_escolha' ORDER BY version`, [ORG_A, wsId]);
    expect(docs.map((d) => Number(d.version))).toEqual([1, 2]);
    expect(docs.every((d) => d.status !== "emitido")).toBe(true);
    expect(await events(wsId, "Razão da escolha do contratado registrada%")).toHaveLength(2);
  }, 120_000);

  it("P13-7) justificativa do preço por 'documento' exige evidência real anexada ao checklist deste processo", async () => {
    const wsId = await newWorkspace();
    const docs = (await checklist(wsId)).documents;
    const prop = docs.find((d) => d.name === "Proposta do fornecedor")!;
    const op = await caller(operator);
    const base = { workspaceId: wsId, source: "documento" as const, justification: "Valor da proposta anexada (teste sintético).", referenceValue: 980, confirmOfficial: true };
    await expectRefused("sem documento", () => op.directProcurement.generatePriceJustification(base), "BAD_REQUEST", /PRICE_EVIDENCE_REQUIRED/);
    await expectRefused("item sem arquivo", () => op.directProcurement.generatePriceJustification({ ...base, documentReferences: [prop.id] }), "BAD_REQUEST", /PRICE_EVIDENCE_REQUIRED/);
    await expectRefused("referência arbitrária", () => op.directProcurement.generatePriceJustification({ ...base, documentReferences: ["s3://qualquer"] }), "BAD_REQUEST", /PRICE_EVIDENCE_REQUIRED/);
    const { contentHash } = await attach(wsId, prop.id, "proposta.pdf");
    await op.directProcurement.generatePriceJustification({ ...base, documentReferences: [prop.id] });
    const j = await op.directProcurement.getJustifications({ workspaceId: wsId });
    expect(j.price?.documentReferences).toEqual(expect.arrayContaining([`evidencia-checklist:${prop.id}:${contentHash}`]));
    expect(j.priceReuse).toMatchObject({ status: "declarada", value: 980 });
  }, 120_000);

  it("P13-8) 15.5 — valor de pesquisa histórica fica SUSPENSO quando a proveniência atual não o sustenta", async () => {
    const wsId = await newWorkspace();
    const op = await caller(operator);
    const imp = await op.directProcurement.importPriceResearch({ workspaceId: wsId, source: "colar", text: "Cadeira;1;un;100;Forn A\nCadeira;1;un;200;Forn B\nCadeira;1;un;300;Forn C", idempotencyKey: `p13-imp-${stamp}` });
    await op.directProcurement.generatePriceJustification({ workspaceId: wsId, source: "pesquisa", researchId: imp.researchId, method: "mediana", justification: "Mediana das cotações (teste sintético).", confirmOfficial: true });
    expect((await op.directProcurement.getJustifications({ workspaceId: wsId })).priceReuse).toMatchObject({ status: "vigente", value: 200 });
    // Identificação posterior de cotação fictícia (proveniência não entra no hash): a mediana passa a 150 e o valor 200 deixa de se sustentar.
    const [upd] = await conn.execute<mysql.ResultSetHeader>(`UPDATE price_research_items SET provenance_kind = 'ficticia' WHERE organization_id = ? AND research_id = ? AND CAST(value AS DECIMAL(15,2)) = 300`, [ORG_A, imp.researchId]);
    expect(upd.affectedRows).toBe(1);
    const reuse = (await op.directProcurement.getJustifications({ workspaceId: wsId })).priceReuse;
    expect(reuse.status).toBe("suspensa");
    expect(reuse.value).toBeNull();
    expect(reuse).toMatchObject({ historicalValue: 200 });
  }, 120_000);

  it("P13-9) download do anexo: só arquivo real; outro órgão ⇒ NOT_FOUND; substituição deixa o hash anterior na timeline", async () => {
    const wsId = await newWorkspace();
    const doc = (await checklist(wsId)).documents[0];
    const v = await caller(viewer);
    await expectRefused("sem arquivo", () => v.directProcurement.getRequiredDocumentDownload({ workspaceId: wsId, documentId: doc.id }), "PRECONDITION_FAILED", /não tem arquivo/);
    const first = await attach(wsId, doc.id, "certidao v1.pdf");
    const dl = await v.directProcurement.getRequiredDocumentDownload({ workspaceId: wsId, documentId: doc.id });
    expect(dl.fileName).toMatch(/certidao/);
    expect(dl.url).toMatch(/^mem:\/\/contratacao_direta\//);
    await expectRefused("outro órgão", async () => (await caller(foreignManager, ORG_B)).directProcurement.getRequiredDocumentDownload({ workspaceId: wsId, documentId: doc.id }), "NOT_FOUND", /não encontrado/);
    const firstKey = String((await one(`SELECT document_reference r FROM required_documents WHERE id = ?`, [doc.id])).r);
    await attach(wsId, doc.id, "certidao v2.pdf", Buffer.from("%PDF-1.4\n% segunda versao\n%%EOF\n"));
    expect(mem.has(firstKey)).toBe(true); // objeto anterior preservado
    const ev = await events(wsId, `Documento obrigatório "${doc.name}" anexado%`);
    expect(ev).toHaveLength(2);
    expect(String(ev[1].summary)).toContain(first.contentHash.slice(0, 12));
    const listed = (await v.directProcurement.loadProcess({ workspaceId: wsId })).requiredDocuments.find((d) => d.id === doc.id);
    expect(listed?.fileName).toMatch(/v2/);
  }, 120_000);

  it("P13-10) proposta com CNPJ inválido ⇒ recusa sem efeito", async () => {
    const wsId = await newWorkspace();
    await expectRefused("CNPJ inválido", async () => (await caller(operator)).directProcurement.registerProposal({ workspaceId: wsId, supplierName: "Fornecedor", supplierDocument: "00.000.000/0001-00" }), "BAD_REQUEST", /CNPJ/);
  }, 60_000);

  it("P13-11) auditoria: troca de hipótese, razão da escolha no gate, proposta prevalece, evidência substituída, concorrência", async () => {
    const op = await caller(operator);
    const mg = await caller(manager);
    // (a) troca de hipótese ⇒ requisitos da anterior opcionais; publicação não fica bloqueada por eles
    const wsId = await newWorkspace("inexigibilidade");
    await op.directProcurement.selectLegalBasis({ workspaceId: wsId, legalBasis: "Art. 74, I" });
    await checklist(wsId);
    await op.directProcurement.selectLegalBasis({ workspaceId: wsId, legalBasis: "Art. 74, III, c" });
    const docs = (await checklist(wsId)).documents;
    const vedacao = docs.find((d) => d.name.startsWith("Vedação de preferência por marca"))!;
    expect(vedacao.required).toBe(false);
    expect(docs.find((d) => d.name.startsWith("Comprovação da notória especialização"))?.required).toBe(true);
    // (b) razão da escolha registrada atende o item; demais exigidos validados por fixture; o opcional fica pendente
    const REASON = "Única empresa com notória especialização comprovada para o serviço (teste sintético).";
    await op.directProcurement.recordContractorChoice({ workspaceId: wsId, contractorName: "Consultoria Sintética", reason: REASON });
    await conn.execute(
      "UPDATE required_documents SET status = 'validado', content_hash = REPEAT('c', 64), document_reference = CONCAT('contratacao_direta/', workspace_id, '/1-doc.pdf') WHERE workspace_id = ? AND required = 1 AND name <> 'Razão da escolha do contratado (art. 72, VI)'",
      [wsId]);
    await mg.directProcurement.configureFlags({ workspaceId: wsId, requiresLegalOpinion: false }); // PROMPT 15.1 — antes da ratificação
    await ratify(wsId);
    expect((await mg.directProcurement.publish({ workspaceId: wsId })).publications.length).toBeGreaterThan(0);

    // (c) proposta escolhida prevalece sobre nome/documento digitados
    const ws2 = await newWorkspace();
    const p = (await op.directProcurement.registerProposal({ workspaceId: ws2, supplierName: "Fornecedor Real Sintético", supplierDocument: "11.222.333/0001-81" })).proposal;
    const c = await op.directProcurement.recordContractorChoice({ workspaceId: ws2, selectedProposalId: p.id, contractorName: "Outro Nome", contractorDocument: "529.982.247-25", reason: REASON });
    expect(c.choice).toMatchObject({ contractorName: "Fornecedor Real Sintético", contractorDocument: "11.222.333/0001-81" });
    expect(await events(ws2, "Razão da escolha%")).toHaveLength(1);
    expect(String((await one(`SELECT event_type t FROM process_timeline WHERE process_id = ? AND summary LIKE 'Razão da escolha%'`, [ws2])).t)).toBe("change");

    // (d) evidência do preço substituída ⇒ valor declarado suspenso
    const ws3 = await newWorkspace();
    const prop = (await checklist(ws3)).documents.find((d) => d.name === "Proposta do fornecedor")!;
    await attach(ws3, prop.id, "proposta.pdf");
    await op.directProcurement.generatePriceJustification({ workspaceId: ws3, source: "documento", justification: "Valor da proposta anexada (teste sintético).", referenceValue: 500, confirmOfficial: true, documentReferences: [prop.id] });
    expect((await op.directProcurement.getJustifications({ workspaceId: ws3 })).priceReuse.status).toBe("declarada");
    await attach(ws3, prop.id, "proposta-v2.pdf", Buffer.from("%PDF-1.4\n% outra versao\n%%EOF\n"));
    expect((await op.directProcurement.getJustifications({ workspaceId: ws3 })).priceReuse.status).toBe("suspensa");
    // referência reservada forjada em outra fonte ⇒ recusa
    await expectRefused("prefixo reservado", () => op.directProcurement.generatePriceJustification({ workspaceId: ws3, source: "manual", justification: "Manual (teste sintético).", referenceValue: 10, confirmOfficial: true, documentReferences: [`evidencia-checklist:${prop.id}:${"d".repeat(64)}`] }), "BAD_REQUEST", /prefixo reservado/);

    // (e) duas solicitações de parecer concorrentes ⇒ uma única solicitação
    const ws4 = await newWorkspace();
    const [r1, r2] = await Promise.all([op.directProcurement.requestLegalOpinion({ workspaceId: ws4 }), op.directProcurement.requestLegalOpinion({ workspaceId: ws4 })]);
    expect(r1.requestId).toBe(r2.requestId);
    expect(Number((await one(`SELECT COUNT(*) n FROM institutional_requests WHERE organization_id = ? AND reference_process_id = ?`, [ORG_A, ws4])).n)).toBe(1);
  }, 180_000);
});
