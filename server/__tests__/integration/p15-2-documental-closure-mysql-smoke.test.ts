/**
 * PROMPT 15.2 — fechamento do ciclo documental e integridade material residual. MySQL 8 descartável, órgãos SINTÉTICOS
 * 961531/961532 (nunca a organização 1). Toda emissão/decisão aqui é MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (fixtures).
 *
 *  K1  DFD oficial na Licitação 004/2026 (Notebook 10, Monitor 15, Mouse 30): marcador [REVISAR] bloqueia; operador não emite;
 *      hash divergente ⇒ CONFLICT; emissão com domínio/tenant/versão/hash corretos; replay idempotente; regeneração recusada;
 *      exportação DOCX da versão emitida; outro órgão ⇒ NOT_FOUND.
 *  K2  DFD oficial na Contratação Direta (antes de qualquer ratificação): domínio `contratacao_direta`; geração genérica nas
 *      linhagens governadas recusada; DFD importado emite como ato NOVO marcado `importedSource`.
 *  K3  Governança residual (Dispensa 002/2026): proposta, contratado, justificativas e retirada/substituição de evidência
 *      recusadas com a instrução protegida (zero efeito); primeiro anexo depois da ratificação é complementação permitida;
 *      concorrência ratificação × proposta/contratado: nada gravado depois da decisão.
 *  K4  Estado após reabertura (Inexigibilidade 003/2026): status não afirma ratificação vigente; histórico preservado; herança
 *      de contrato recusada até nova decisão; nova decisão restabelece.
 *  K5  Parecer: valor da proposta selecionada é material (fórmula v3).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

vi.mock("../../storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../storage")>();
  return {
    ...actual, assertStorageUsable: () => undefined, storagePut: async (key: string) => ({ key, url: `mem://${key}` }),
    storageGet: async (key: string) => ({ key, url: `mem://${key}` }), storageSignedUrl: async (key: string) => `mem://${key}`,
    storageDelete: async (key: string) => ({ key, deleted: true }),
  };
});

import { runMigrations } from "../../bootstrap";
import { draftContentHash } from "../../domain/generatedDocument";
import { statusBasisNote } from "../../../client/src/components/direct-procurement/labels";

const DB = process.env.DATABASE_URL;
const ORG = 961531;
const ORG_B = 961532;
const CNPJ = "11.222.333/0001-81";
const ORG_TABLES: Array<[string, string]> = [
  ["procurement_item_events", "organization_id"], ["procurement_item_source_links", "organization_id"], ["procurement_items", "organization_id"],
  ["procurement_lots", "organization_id"], ["procurement_context_facts", "organization_id"], ["intelligent_item_identity_aliases", "organization_id"],
  ["intelligent_items", "organization_id"], ["generated_document_edits", "organization_id"], ["generated_documents", "organization_id"],
  ["direct_procurement_workspaces", "organization_id"], ["direct_procurement_procedures", "organization_id"], ["proposal_collections", "organization_id"],
  ["proposal_documents", "organization_id"], ["contract_justifications", "organization_id"], ["price_justifications", "organization_id"],
  ["required_documents", "organization_id"], ["ratifications", "organization_id"], ["generated_publications", "organization_id"],
  ["process_timeline", "organization_id"], ["institutional_decisions", "organization_id"], ["legal_opinion_workspaces", "organization_id"],
  ["legal_opinion_drafts", "organization_id"], ["legal_opinion_versions", "organization_id"], ["legal_opinion_history", "organization_id"],
  ["lawyer_assignments", "organization_id"], ["institutional_requests", "organization_id"], ["institutional_responses", "organization_id"],
  ["request_timelines", "organization_id"], ["request_notifications", "organization_id"], ["request_assignments", "organization_id"],
  ["document_references", "organization_id"], ["official_document_promotions", "organization_id"], ["official_documents", "tenant_id"],
  ["official_document_timeline", "tenant_id"], ["procurement_processes", "organization_id"], ["idempotency_keys", "organizationId"],
  ["ai_execution_audits", "organization_id"], ["cognitive_provenance", "organization_id"], ["contracting_subjects", "organization_id"],
];
const WATCHED = ["procurement_items", "generated_documents", "generated_document_edits", "generated_publications", "direct_procurement_workspaces", "institutional_decisions"];

describe.skipIf(!DB)("PROMPT 15.2 — DFD oficial, governança material residual e estado após reabertura (MySQL real)", () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const U = { operator: 0, lawyer: 0, manager: 0, foreign: 0 };
  let seq = 0;

  async function caller(userId: number, org = ORG) {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role: "user", name: `Ator ${userId}`, email: `ator${userId}@teste.local` },
      req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
      correlationId: `p152-${userId}-${stamp}-${++seq}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  async function cleanup() {
    for (const org of [ORG, ORG_B]) {
      for (const [t, col] of ORG_TABLES) await conn.query(`DELETE FROM \`${t}\` WHERE \`${col}\` = ?`, [org]).catch(() => {});
      await conn.query("DELETE FROM organization_members WHERE organizationId = ?", [org]).catch(() => {});
    }
  }
  const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message?: string }) => e);
  async function counts(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const t of WATCHED) {
      const col = ORG_TABLES.find(([n]) => n === t)![1];
      const [r] = await conn.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) n FROM \`${t}\` WHERE \`${col}\` = ?`, [ORG]);
      out[t] = Number(r[0].n);
    }
    return out;
  }
  /** Recusa por instrução protegida/histórica com ZERO efeito nas tabelas observadas. */
  async function expectRefused(p: () => Promise<unknown>, code: "DIRECT_INSTRUCTION_PROTECTED" | "DIRECT_INSTRUCTION_HISTORICAL") {
    const before = await counts();
    expect(await errOf(p())).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining(code) });
    expect(await counts()).toEqual(before);
  }
  let rx = 0;
  async function ratifyNow(ws: string) {
    const m = await caller(U.manager);
    const cur = await m.directProcurement.getRatificationDecision({ workspaceId: ws });
    return m.directProcurement.ratify({
      workspaceId: ws, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01",
      basisReference: "Despacho sintético", justification: "Registro sintético de teste.", expectedRevision: cur.currentRevision, idempotencyKey: `p152-rat-${stamp}-${++rx}`,
    });
  }
  const reopenInput = (ws: string, expectedRevision: number, key: string) => ({
    workspaceId: ws, decidedByName: "Responsável Sintético", decidedByRole: "Secretário(a)", decidedAt: "2026-12-02",
    basisReference: "Despacho sintético de reabertura", justification: "Reabertura sintética para correção de teste.", expectedRevision, idempotencyKey: key,
  });
  const governance = async (ws: string) => (await caller(U.operator)).directProcurement.getInstructionGovernance({ workspaceId: ws });
  const tracking = async (ws: string) => (await caller(U.operator)).directProcurement.getLegalOpinionTracking({ workspaceId: ws });
  async function governedOpinion(requestId: string) {
    const lo = (await caller(U.lawyer)).legalOpinionWorkspace;
    const { workspace } = await lo.receiveRequest({ requestId });
    await lo.createDraft({ workspaceId: workspace.id, opinionType: "LEGAL_OPINION_INITIAL", report: "Relatório sintético.", foundation: "Art. 72 da Lei 14.133/2021.", conclusion: "Texto sintético de teste.", conclusionType: "favoravel" });
    await lo.signOpinion({ workspaceId: workspace.id, method: "manual", idempotencyKey: `p152-sig-${requestId}` });
    await lo.returnOpinion({ workspaceId: workspace.id });
  }
  async function newDirect(n: string, type: "dispensa" | "inexigibilidade", object: string, legalBasis: string) {
    return (await (await caller(U.operator)).directProcurement.createProcess({
      processNumber: `${n}-${stamp}`, object, procurementType: type, startOption: "sem_dfd", legalBasis,
    })).workspace.id;
  }
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanup();
    for (const org of [ORG, ORG_B]) {
      await conn.query("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [org, `Org SINTETICA P152 ${org}`, `p152-sintetica-${org}`]);
    }
    for (const k of Object.keys(U) as Array<keyof typeof U>) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, 'user')", [`p152-${k}-${stamp}`, `P152 ${k}`, `p152-${k}-${stamp}@teste.local`]);
      U[k] = r.insertId;
    }
    for (const [org, u, role] of [[ORG, U.operator, "operator"], [ORG, U.lawyer, "operator"], [ORG, U.manager, "manager"], [ORG_B, U.foreign, "manager"]] as const) {
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, u, role]);
    }
  }, 300_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanup();
    const ids = Object.values(U).filter(Boolean);
    if (ids.length) {
      await conn.query(`DELETE FROM notifications WHERE userId IN (${ids.map(() => "?").join(",")})`, ids).catch(() => {});
      await conn.query(`DELETE FROM users WHERE id IN (${ids.map(() => "?").join(",")})`, ids).catch(() => {});
    }
    for (const org of [ORG, ORG_B]) await conn.query("DELETE FROM organizations WHERE id = ?", [org]).catch(() => {});
    await conn.end();
  });


  const PDF = Buffer.from("%PDF-1.4\n% sintético P15.2\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n", "latin1").toString("base64");
  const PDF2 = Buffer.from("%PDF-1.4\n% sintético P15.2 substituto\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n", "latin1").toString("base64");
  async function dfdOf(pid: string, subjectKind: "licitacao" | "direta") {
    return (await (await caller(U.operator)).procurementProcess.loadDFD({ processId: pid, subjectKind })).document!;
  }
  async function writeDFD(pid: string, subjectKind: "licitacao" | "direta", content: string) {
    const d = await dfdOf(pid, subjectKind);
    await (await caller(U.operator)).procurementProcess.saveDFD({ processId: pid, subjectKind, content, expectedContentHash: d.contentHash, idempotencyKey: `p152-sv-${stamp}-${++seq}` });
    return dfdOf(pid, subjectKind);
  }
  const DFD_TEXT = (obj: string) => `# DFD — ${obj}\n\n## Necessidade\nDemanda sintética de teste, sem dados reais.\n\n## Quantidades\nConforme itens da contratação.`;
  const emit = async (pid: string, subjectKind: "licitacao" | "direta", hash: string, key: string, userId = U.manager, org = ORG) =>
    (await caller(userId, org)).procurementProcess.promoteOfficial({ processId: pid, subjectKind, kind: "dfd", idempotencyKey: key, expectedContentHash: hash });

  it("K1) Licitação 004/2026 — emissão oficial do DFD pelo pipeline governado comum", async () => {
    const op = await caller(U.operator);
    const { process } = await op.procurementProcess.createProcess({ processNumber: `004/2026-${stamp}`, object: "Aquisição de equipamentos de informática", startOption: "criar_dfd" });
    const pid = process.id;
    for (const [desc, unit, q] of [["Notebook 14 polegadas, 16 GB RAM", "UN", "10"], ["Monitor 24 polegadas", "UN", "15"], ["Mouse óptico USB", "UN", "30"]] as const) {
      await op.procurementItems.createManual({ processId: pid, subjectKind: "licitacao", description: desc, unit, plannedQuantity: q, idempotencyKey: `p152-l-${stamp}-${++seq}` });
    }
    await op.procurementProcess.generateDFD({ processId: pid, subjectKind: "licitacao", idempotencyKey: `p152-g-${stamp}` });
    // Revisão pendente: marcador [REVISAR] bloqueia (mesma regra de ETP/TR).
    const marked = await writeDFD(pid, "licitacao", `${DFD_TEXT("informática")}\n\n[REVISAR: justificativa]`);
    expect(await errOf(emit(pid, "licitacao", marked.contentHash, `p152-e0-${stamp}`))).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("EMISSION_REVIEW_MARKERS") });
    const ready = await writeDFD(pid, "licitacao", DFD_TEXT("informática"));
    // Permissão insuficiente (operador) e versão divergente da revisada.
    expect(await errOf(emit(pid, "licitacao", ready.contentHash, `p152-e1-${stamp}`, U.operator))).toMatchObject({ code: "FORBIDDEN" });
    expect(await errOf(emit(pid, "licitacao", draftContentHash("outro conteúdo"), `p152-e2-${stamp}`))).toMatchObject({ code: "CONFLICT" });
    // Outro órgão: o processo não existe para ele.
    expect(await errOf(emit(pid, "licitacao", ready.contentHash, `p152-e3-${stamp}`, U.foreign, ORG_B))).toMatchObject({ code: "NOT_FOUND" });

    const key = `p152-e-${stamp}`;
    const r = await emit(pid, "licitacao", ready.contentHash, key);
    expect(r).toMatchObject({ promoted: true, replayed: false, officialDocument: { status: "emitido", contentHash: ready.contentHash } });
    const [od] = await conn.query<mysql.RowDataPacket[]>("SELECT tenant_id, business_domain, document_type, origin, status, version FROM official_documents WHERE id = ?", [r.officialDocument.id]);
    expect(od[0]).toMatchObject({ tenant_id: ORG, business_domain: "processo_licitatorio", document_type: "dfd", origin: pid, status: "emitido" });
    const [led] = await conn.query<mysql.RowDataPacket[]>("SELECT document_kind, content_hash, actor_user_id FROM official_document_promotions WHERE organization_id = ? AND process_id = ?", [ORG, pid]);
    expect(led).toHaveLength(1);
    expect(led[0]).toMatchObject({ document_kind: "dfd", content_hash: ready.contentHash, actor_user_id: U.manager });
    // Replay: mesma chave ⇒ mesma versão, nenhum efeito novo; idêntico com chave nova ⇒ EMISSION_NO_CHANGES.
    expect(await emit(pid, "licitacao", ready.contentHash, key)).toMatchObject({ replayed: true, officialDocument: { id: r.officialDocument.id } });
    expect(await errOf(emit(pid, "licitacao", ready.contentHash, `p152-e4-${stamp}`))).toMatchObject({ message: expect.stringContaining("EMISSION_NO_CHANGES") });
    // Imutabilidade: regenerar o DFD emitido é recusado; editar o rascunho não altera a versão emitida.
    expect(await errOf(op.procurementProcess.generateDFD({ processId: pid, subjectKind: "licitacao", idempotencyKey: `p152-g2-${stamp}` })))
      .toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("OFFICIAL_DOCUMENT_REQUIRES_NEW_VERSION_CYCLE") });
    await writeDFD(pid, "licitacao", `${DFD_TEXT("informática")}\n\nAjuste posterior.`);
    const [after] = await conn.query<mysql.RowDataPacket[]>("SELECT CAST(content AS CHAR) c FROM official_documents WHERE id = ?", [r.officialDocument.id]);
    expect(draftContentHash(String(after[0].c))).toBe(ready.contentHash);
    const summary = await op.procurementProcess.officialSummary({ processId: pid, subjectKind: "licitacao", kind: "dfd" });
    expect(summary).toMatchObject({ diverged: true, latestOfficial: { officialDocumentId: r.officialDocument.id, emissionNumber: 1 } });
    // Exportação da versão emitida (DOCX/PDF) pelo núcleo institucional comum.
    for (const format of ["docx", "pdf"] as const) {
      expect(await op.documentEngine.exportInstitutional({ documentId: r.officialDocument.id, format })).toMatchObject({ format });
    }
  }, 300_000);

  it("K2) Contratação Direta — DFD oficial sem ratificação; geração genérica recusada; DFD importado é ato novo", async () => {
    const mgr = await caller(U.manager);
    const ws = await newDirect("002/2026", "dispensa", "Aquisição de materiais de limpeza", "Art. 75, II");
    await (await caller(U.operator)).procurementProcess.generateDFD({ processId: ws, subjectKind: "direta", idempotencyKey: `p152-gd-${stamp}` });
    const ready = await writeDFD(ws, "direta", DFD_TEXT("limpeza"));
    const r = await emit(ws, "direta", ready.contentHash, `p152-ed-${stamp}`);
    const [od] = await conn.query<mysql.RowDataPacket[]>("SELECT business_domain, document_type FROM official_documents WHERE id = ?", [r.officialDocument.id]);
    expect(od[0]).toMatchObject({ business_domain: "contratacao_direta", document_type: "dfd" });
    expect((await governance(ws)).state.state).toBe("em_elaboracao"); // emitir documento preparatório não é ratificação
    const prep = await (await caller(U.operator)).directProcurement.getPreparatoryDocuments({ workspaceId: ws });
    expect(prep.documents.find((d) => d.kind === "dfd")?.official).toMatchObject({ emissionNumber: 1 });
    // Edital continua inexistente na Direta.
    expect(await errOf(mgr.procurementProcess.promoteOfficial({ processId: ws, subjectKind: "direta", kind: "edital", idempotencyKey: `p152-ee-${stamp}`, expectedContentHash: "x" }))).toMatchObject({ code: "BAD_REQUEST" });
    // A geração genérica do motor não escreve nas linhagens governadas da Direta.
    for (const documentType of ["dfd", "etp", "tr", "justificativa_contratacao", "justificativa_preco", "ratificacao", "aviso"] as const) {
      expect(await errOf(mgr.documentEngine.generate({ businessDomain: "contratacao_direta", documentType, origin: ws, title: "x", content: "x" })))
        .toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("GOVERNED_LINEAGE") });
    }
    // DFD importado (minuta): só vira oficial por ato humano explícito, datado agora e marcado como de origem importada.
    const ws2 = await newDirect("002I/2026", "dispensa", "Aquisição sintética com DFD importado", "Art. 75, II");
    const content = `${DFD_TEXT("importado")}\n\n[REVISAR: conferir a necessidade]`;
    const gid = `p152dfd${String(stamp).slice(-8)}${++seq}`;
    await conn.execute("INSERT INTO generated_documents (id, organization_id, process_id, kind, title, content, status, author_user_id, sources) VALUES (?, ?, ?, 'dfd', 'DFD', ?, 'rascunho', ?, ?)",
      [gid, ORG, ws2, content, U.operator, JSON.stringify(["origem:import"])]);
    // Registro durável da importação no ledger de edições (o que o fluxo de importação grava).
    await conn.execute("INSERT INTO generated_document_edits (organization_id, process_id, generated_document_id, kind, actor_user_id, new_content_hash, operation, idempotency_key) VALUES (?, ?, ?, 'dfd', ?, ?, 'import_promote', ?)",
      [ORG, ws2, gid, U.operator, draftContentHash(content), `p152-imp-${stamp}`]);
    expect((await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ?", [ORG, ws2]))[0][0].n).toBe(0);
    // Caminho comum: o servidor resolve o [REVISAR] editando (o marcador `origem:import` some de `sources`) e emite.
    const edited = await writeDFD(ws2, "direta", DFD_TEXT("importado"));
    expect(edited.sources ?? []).not.toContain("origem:import");
    expect(edited).toMatchObject({ importedOrigin: true });
    const imp = await emit(ws2, "direta", edited.contentHash, `p152-ei-${stamp}`);
    const [meta] = await conn.query<mysql.RowDataPacket[]>("SELECT JSON_EXTRACT(metadata, '$.importedSource') s FROM official_documents WHERE id = ?", [imp.officialDocument.id]);
    expect(String(meta[0].s)).toBe("true");
    // DFD criado no sistema (K2 acima) não carrega a marca.
    const [own] = await conn.query<mysql.RowDataPacket[]>("SELECT JSON_EXTRACT(metadata, '$.importedSource') s FROM official_documents WHERE id = ?", [r.officialDocument.id]);
    expect(own[0].s).toBeNull();
  }, 300_000);

  it("K3) Dispensa — fatos materiais protegidos na transação; complementação permitida; substituição recusada", async () => {
    const op = await caller(U.operator);
    const mgr = await caller(U.manager);
    const ws = await newDirect("002G/2026", "dispensa", "Aquisição de materiais de limpeza (governança)", "Art. 75, II");
    const { proposal } = await op.directProcurement.registerProposal({ workspaceId: ws, supplierName: "Fornecedor Sintético A", supplierDocument: CNPJ, proposalValue: 1000 });
    await op.directProcurement.recordContractorChoice({ workspaceId: ws, selectedProposalId: proposal.id, reason: "Menor preço entre as propostas sintéticas coletadas para o teste." });
    await mgr.directProcurement.configureFlags({ workspaceId: ws, requiresLegalOpinion: false });
    const { documents } = await op.directProcurement.validateDocuments({ workspaceId: ws });
    const common = documents.filter((d) => d.name !== "Autorização da autoridade competente");
    const [docA, docB] = [common[0], common[1]];
    await op.directProcurement.attachRequiredDocument({ workspaceId: ws, documentId: docA.id, fileName: "a.pdf", fileBase64: PDF, mimeType: "application/pdf" });
    await op.directProcurement.validateDocuments({ workspaceId: ws, documentId: docA.id, status: "validado" });
    await ratifyNow(ws);

    await expectRefused(() => op.directProcurement.registerProposal({ workspaceId: ws, supplierName: "Fornecedor Sintético B", proposalValue: 900 }), "DIRECT_INSTRUCTION_PROTECTED");
    await expectRefused(() => op.directProcurement.recordContractorChoice({ workspaceId: ws, contractorName: "Outro Fornecedor", contractorDocument: CNPJ, reason: "Troca do contratado depois da ratificação (sintético)." }), "DIRECT_INSTRUCTION_PROTECTED");
    await expectRefused(() => op.directProcurement.acceptJustification({ workspaceId: ws, need: "Necessidade sintética alterada.", publicInterest: "", motivation: "Motivação sintética alterada.", legalFoundation: "Art. 75, II, sintético.", benefits: "", alternatives: "", basedOnSuggestion: false, confirmAccept: true }), "DIRECT_INSTRUCTION_PROTECTED");
    await expectRefused(() => op.directProcurement.generatePriceJustification({ workspaceId: ws, source: "manual", referenceValue: 800, justification: "Preço sintético alterado depois da decisão.", confirmOfficial: true }), "DIRECT_INSTRUCTION_PROTECTED");
    // Evidência: retirar validação e substituir anexo existente ⇒ recusados; o anexo original permanece.
    await expectRefused(() => op.directProcurement.validateDocuments({ workspaceId: ws, documentId: docA.id, status: "pendente" }), "DIRECT_INSTRUCTION_PROTECTED");
    const [h0] = await conn.query<mysql.RowDataPacket[]>("SELECT content_hash h FROM required_documents WHERE id = ?", [docA.id]);
    expect(await errOf(op.directProcurement.attachRequiredDocument({ workspaceId: ws, documentId: docA.id, fileName: "a2.pdf", fileBase64: PDF2, mimeType: "application/pdf" })))
      .toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("DIRECT_INSTRUCTION_PROTECTED") });
    expect((await conn.query<mysql.RowDataPacket[]>("SELECT content_hash h FROM required_documents WHERE id = ?", [docA.id]))[0][0].h).toBe(h0[0].h);
    // Complementação legítima: primeiro anexo de item ainda sem evidência, depois da ratificação.
    await op.directProcurement.attachRequiredDocument({ workspaceId: ws, documentId: docB.id, fileName: "b.pdf", fileBase64: PDF, mimeType: "application/pdf" });
    expect((await conn.query<mysql.RowDataPacket[]>("SELECT status FROM required_documents WHERE id = ?", [docB.id]))[0][0].status).toBe("anexado");
    // Dois "primeiros" anexos concorrentes no mesmo item depois da ratificação: um complementa; o outro, ao encontrar a
    // evidência já gravada (linha relida sob trava), é substituição e é recusado — nunca troca a evidência sem guarda.
    const docC = common[2];
    const race = await Promise.allSettled([PDF, PDF2].map((f, i) =>
      op.directProcurement.attachRequiredDocument({ workspaceId: ws, documentId: docC.id, fileName: `c${i}.pdf`, fileBase64: f, mimeType: "application/pdf" })));
    expect(race.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const rejected = race.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("DIRECT_INSTRUCTION_PROTECTED") });

    // Concorrência ratificação × proposta/contratado: aceitas só ANTES da decisão (serialização pela linha do workspace).
    for (let round = 0; round < 3; round++) {
      const w = await newDirect(`CC${round}/2026`, "dispensa", "Aquisição sintética concorrente", "Art. 75, II");
      const [rat, prop, choice] = await Promise.allSettled([
        ratifyNow(w),
        op.directProcurement.registerProposal({ workspaceId: w, supplierName: `Fornecedor Concorrente ${round}`, proposalValue: 500 + round }),
        op.directProcurement.recordContractorChoice({ workspaceId: w, contractorName: `Contratado Concorrente ${round}`, contractorDocument: CNPJ, reason: "Escolha sintética concorrente com a ratificação." }),
      ]);
      expect(rat.status).toBe("fulfilled");
      for (const x of [prop, choice]) {
        if (x.status === "rejected") expect(x.reason).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("DIRECT_INSTRUCTION_PROTECTED") });
      }
      const [dec] = await conn.query<mysql.RowDataPacket[]>("SELECT MIN(recorded_at) t FROM institutional_decisions WHERE organization_id = ? AND subject_id = ? AND subject_type = 'direct_procurement.ratification'", [ORG, w]);
      const [p] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM proposal_collections WHERE organization_id = ? AND workspace_id = ? AND created_at > ?", [ORG, w, dec[0].t]);
      const [c] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'razao_escolha' AND created_at > ?", [ORG, w, dec[0].t]);
      expect(Number(p[0].n) + Number(c[0].n)).toBe(0);
    }
  }, 300_000);

  it("K4) Inexigibilidade 003/2026 — status coerente após reabertura, histórico preservado, nova decisão", async () => {
    const op = await caller(U.operator);
    const mgr = await caller(U.manager);
    const ws = await newDirect("003/2026", "inexigibilidade", "Contratação de capacitação em contratações públicas", "Art. 74, III, f");
    const { proposal } = await op.directProcurement.registerProposal({ workspaceId: ws, supplierName: "Instituto Sintético", supplierDocument: CNPJ, proposalValue: 12000 });
    await op.directProcurement.recordContractorChoice({ workspaceId: ws, selectedProposalId: proposal.id, reason: "Notória especialização sintética para o teste (fixture)." });
    await ratifyNow(ws);
    const statusOf = async () => {
      const lp = await op.directProcurement.loadProcess({ workspaceId: ws });
      const row = (await op.directProcurement.listProcesses()).workspaces.find((w) => w.id === ws)!;
      return { status: lp.workspace!.status, basis: lp.statusBasis!.ratification, listStatus: row.status, listBasis: row.ratificationBasis };
    };
    expect(await statusOf()).toEqual({ status: "ratificado", basis: "RECORDED_RATIFIED", listStatus: "ratificado", listBasis: "RECORDED_RATIFIED" });
    expect((await op.contractWorkspace.proposeInheritance({ sourceType: "contratacao_direta", sourceId: ws })).kind).toBe("proposal");

    await mgr.directProcurement.reopenInstruction(reopenInput(ws, 0, `p152-reo-${stamp}`));
    expect(await statusOf()).toEqual({ status: "em_andamento", basis: "RECORDED_RATIFIED_REOPENED", listStatus: "em_andamento", listBasis: "RECORDED_RATIFIED_REOPENED" });
    // O ato existe (histórico): não é "ponteiro sem ato" — a tela mostra a nota de reabertura, não a de ausência de ato.
    const basis = (await op.directProcurement.loadProcess({ workspaceId: ws })).statusBasis!;
    expect(basis.unsupportedPointerClaims).toEqual([]);
    expect(statusBasisNote(basis)).toMatch(/instrução reaberta/);
    // Ato anterior preservado no ledger (não revogado, não anulado).
    expect((await mgr.directProcurement.getRatificationDecision({ workspaceId: ws })).current).toMatchObject({ outcome: "ratificado" });
    // Herança do contrato exige ratificação aplicável à instrução atual.
    expect((await op.contractWorkspace.proposeInheritance({ sourceType: "contratacao_direta", sourceId: ws })).kind).toBe("no_canonical_evidence");

    await ratifyNow(ws);
    expect(await statusOf()).toMatchObject({ status: "ratificado", basis: "RECORDED_RATIFIED" });
    const [n] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_id = ? AND subject_type = 'direct_procurement.ratification'", [ORG, ws]);
    expect(Number(n[0].n)).toBe(2);
    expect((await op.contractWorkspace.proposeInheritance({ sourceType: "contratacao_direta", sourceId: ws })).kind).toBe("proposal");
  }, 300_000);

  it("K5) Parecer — o valor da proposta selecionada é material (fórmula v3)", async () => {
    const op = await caller(U.operator);
    const ws = await newDirect("002P/2026", "dispensa", "Aquisição de materiais de limpeza (parecer)", "Art. 75, II");
    const reg = (value: number) => op.directProcurement.registerProposal({ workspaceId: ws, supplierName: "Fornecedor Sintético V", supplierDocument: CNPJ, proposalValue: value });
    const { proposal } = await reg(1000);
    await op.directProcurement.recordContractorChoice({ workspaceId: ws, selectedProposalId: proposal.id, reason: "Menor preço entre as propostas sintéticas coletadas para o teste." });
    const req = await op.directProcurement.requestLegalOpinion({ workspaceId: ws });
    const [refs] = await conn.query<mysql.RowDataPacket[]>("SELECT version FROM document_references WHERE organization_id = ? AND request_id = ? AND document_id = 'dp-material-fp'", [ORG, req.requestId]);
    expect(Number(refs[0].version)).toBe(3);
    await governedOpinion(req.requestId);
    expect((await tracking(ws)).state).toBe("parecer_disponivel");
    await reg(1200); // mesma proposta (fornecedor + índice) regravada com outro valor
    const stale = await tracking(ws);
    expect(stale.state).toBe("parecer_desatualizado");
    expect(stale.label).toMatch(/proposta selecionada/);
    await reg(1000);
    expect((await tracking(ws)).state).toBe("parecer_disponivel");
  }, 300_000);
});
