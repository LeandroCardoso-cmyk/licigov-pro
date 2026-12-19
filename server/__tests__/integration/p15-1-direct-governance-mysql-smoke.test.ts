/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PROMPT 15.1 — governança material da Contratação Direta e fechamento documental. MySQL REAL, router real, órgãos
 * SINTÉTICOS 961521/961522 (nunca a organização 1). Sem IA paga. Toda ratificação, reabertura, parecer e emissão feita aqui é
 * MECANISMO de teste em banco descartável — não é decisão de autoridade nem revisão humana (MECHANISM_ONLY).
 *
 *  J1  Dispensa 002/2026 (materiais de limpeza): quantidade prevista alterada depois do pedido ⇒ parecer desatualizado
 *      (fingerprint material v2); reverter restabelece a correspondência; parecer de OUTRO workspace ⇒ NOT_FOUND.
 *  J2  Inexigibilidade 003/2026 (capacitação): ratificação protege a instrução (itens, fundamento, rascunhos) com zero
 *      efeitos; reabertura governada (manager, CAS, idempotência); publicação recusada enquanto reaberta; nova ratificação;
 *      publicação ⇒ histórica (nem edição nem reabertura).
 *  J3  Concorrência: ratificação × criação de item — só dois desfechos possíveis, nunca item gravado depois da proteção.
 *  J4  Emissão/exportação da Direta pelo pipeline comum: ETP emitido com domínio `contratacao_direta`; Edital recusado;
 *      exportação DOCX da minuta e da versão emitida.
 *  J5  Licitação 004/2026 (Notebook 10, Monitor 15, Mouse 30): a guarda da Direta é no-op na Licitação.
 *  J6  Reconciliação: organização 1 e escopo inválido recusados antes de qualquer leitura de escrita.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

vi.mock("../../storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../storage")>();
  return {
    ...actual, assertStorageUsable: () => undefined, storagePut: async (key: string) => ({ key, url: `mem://${key}` }),
    storageGet: async (key: string) => ({ key, url: `mem://${key}` }), storageSignedUrl: async (key: string) => `mem://${key}`,
  };
});

import { runMigrations } from "../../bootstrap";
import { getDb } from "../../db/connection";
import { draftContentHash } from "../../domain/generatedDocument";
import { applyContractingSubjectReconciliation } from "../../services/contractingSubjectReconciliationService";

const DB = process.env.DATABASE_URL;
const ORG = 961521;
const ORG_B = 961522;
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

describe.skipIf(!DB)("PROMPT 15.1 — governança material da Contratação Direta (MySQL real)", () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const U = { operator: 0, lawyer: 0, manager: 0, foreign: 0 };
  let seq = 0;

  async function caller(userId: number, org = ORG) {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role: "user", name: `Ator ${userId}`, email: `ator${userId}@teste.local` },
      req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
      correlationId: `p151-${userId}-${stamp}-${++seq}`,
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
      basisReference: "Despacho sintético", justification: "Registro sintético de teste.", expectedRevision: cur.currentRevision, idempotencyKey: `p151-rat-${stamp}-${++rx}`,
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
    await lo.signOpinion({ workspaceId: workspace.id, method: "manual", idempotencyKey: `p151-sig-${requestId}` });
    await lo.returnOpinion({ workspaceId: workspace.id });
  }
  async function newDirect(n: string, type: "dispensa" | "inexigibilidade", object: string, legalBasis: string) {
    return (await (await caller(U.operator)).directProcurement.createProcess({
      processNumber: `${n}-${stamp}`, object, procurementType: type, startOption: "sem_dfd", legalBasis,
    })).workspace.id;
  }
  const item = async (ws: string, description: string, unit: string, qty: string) =>
    (await caller(U.operator)).procurementItems.createManual({ processId: ws, subjectKind: "direta", description, unit, plannedQuantity: qty, idempotencyKey: `p151-it-${stamp}-${++seq}` });
  /** Rascunho de teste com origem de IMPORTAÇÃO (fixture direta no banco descartável — sem IA). */
  async function seedDraft(ws: string, kind: "etp" | "tr", content: string) {
    await conn.execute("INSERT INTO generated_documents (id, organization_id, process_id, kind, title, content, status, author_user_id, sources) VALUES (?, ?, ?, ?, ?, ?, 'rascunho', ?, ?)",
      [`p151${kind}${String(stamp).slice(-8)}${++seq}`, ORG, ws, kind, kind.toUpperCase(), content, U.operator, JSON.stringify(["origem:import"])]);
  }

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanup();
    for (const org of [ORG, ORG_B]) {
      await conn.query("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [org, `Org SINTETICA P151 ${org}`, `p151-sintetica-${org}`]);
    }
    for (const k of Object.keys(U) as Array<keyof typeof U>) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, 'user')", [`p151-${k}-${stamp}`, `P151 ${k}`, `p151-${k}-${stamp}@teste.local`]);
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

  it("J1) Dispensa 002/2026 — quantidade prevista é material (fingerprint v2); parecer de outro workspace ⇒ NOT_FOUND", async () => {
    const op = await caller(U.operator);
    const ws = await newDirect("002/2026", "dispensa", "Aquisição de materiais de limpeza", "Art. 75, II");
    const det = await item(ws, "Detergente líquido neutro, frasco 500 ml", "Frasco", "120");
    await item(ws, "Água sanitária 2%, frasco 1 L", "Frasco", "80");
    await op.directProcurement.recordContractorChoice({ workspaceId: ws, contractorName: "Fornecedor Sintético A", contractorDocument: CNPJ, reason: "Menor preço entre as propostas sintéticas coletadas para o teste." });
    const req = await op.directProcurement.requestLegalOpinion({ workspaceId: ws });
    const [refs] = await conn.query<mysql.RowDataPacket[]>("SELECT version FROM document_references WHERE organization_id = ? AND request_id = ? AND document_id = 'dp-material-fp'", [ORG, req.requestId]);
    expect(Number(refs[0].version)).toBe(3); // pedido novo grava a fórmula vigente (v3 desde o PROMPT 15.2; inclui a quantidade da v2)
    await governedOpinion(req.requestId);
    expect((await tracking(ws)).state).toBe("parecer_disponivel");

    const revOf = async () => Number(((await conn.query<mysql.RowDataPacket[]>("SELECT revision FROM procurement_items WHERE id = ?", [det.itemId]))[0][0] as any).revision);
    const qty = async (q: string) => op.procurementItems.setQuantities({
      processId: ws, subjectKind: "direta", idempotencyKey: `p151-q-${stamp}-${++seq}`, changes: [{ itemId: det.itemId, expectedRevision: await revOf(), mode: "informed", quantity: q }],
    });
    await qty("150");
    const stale = await tracking(ws);
    expect(stale).toMatchObject({ state: "parecer_desatualizado", canRequest: true });
    expect(stale.label).toMatch(/quantidade prevista/);
    await qty("120");
    expect((await tracking(ws)).state).toBe("parecer_disponivel"); // mesmo estado material ⇒ correspondência restabelecida

    // Frente J — o parecer só é lido pelo workspace de origem (mesmo órgão, outro workspace ⇒ NOT_FOUND; outro órgão idem).
    const other = await newDirect("002B/2026", "dispensa", "Outra aquisição sintética", "Art. 75, II");
    expect(await errOf(op.directProcurement.getLegalOpinion({ workspaceId: other, requestId: req.requestId }))).toMatchObject({ code: "NOT_FOUND" });
    expect((await op.directProcurement.getLegalOpinion({ workspaceId: ws, requestId: req.requestId })).legalOpinion.status).toBe("GOVERNED_LEGAL_OPINION");
    expect(await errOf((await caller(U.foreign, ORG_B)).directProcurement.getLegalOpinion({ workspaceId: ws, requestId: req.requestId }))).toMatchObject({ code: "NOT_FOUND" });
  }, 240_000);

  it("J2) Inexigibilidade 003/2026 — proteção, reabertura governada, nova ratificação, publicação e estado histórico", async () => {
    const op = await caller(U.operator);
    const mgr = await caller(U.manager);
    const ws = await newDirect("003/2026", "inexigibilidade", "Contratação de capacitação em contratações públicas", "Art. 74, III, f");
    await item(ws, "Curso de capacitação em Lei 14.133/2021, 40 horas", "Turma", "1");
    await seedDraft(ws, "etp", "# ETP\n\nConteúdo sintético do estudo técnico preliminar.");
    await op.directProcurement.recordContractorChoice({ workspaceId: ws, contractorName: "Instituto Sintético", contractorDocument: CNPJ, reason: "Notória especialização sintética para o teste (fixture)." });
    await mgr.directProcurement.configureFlags({ workspaceId: ws, requiresLegalOpinion: false });
    await op.directProcurement.validateDocuments({ workspaceId: ws });
    await conn.execute("UPDATE required_documents SET status = 'validado', content_hash = REPEAT('b', 64), document_reference = CONCAT('contratacao_direta/', workspace_id, '/1-doc.pdf') WHERE workspace_id = ?", [ws]);
    expect((await governance(ws)).state).toMatchObject({ state: "em_elaboracao", materialEditable: true });

    await ratifyNow(ws);
    expect((await governance(ws)).state).toMatchObject({ state: "protegida", materialEditable: false, reopenable: true });
    // Alterações materiais diretas: recusadas no backend, zero efeitos.
    await expectRefused(() => item(ws, "Material didático", "Kit", "30"), "DIRECT_INSTRUCTION_PROTECTED");
    await expectRefused(() => op.directProcurement.selectLegalBasis({ workspaceId: ws, legalBasis: "Art. 74, I" }), "DIRECT_INSTRUCTION_PROTECTED");
    const [d] = await conn.query<mysql.RowDataPacket[]>("SELECT CAST(content AS CHAR) c FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'etp'", [ORG, ws]);
    await expectRefused(() => op.procurementProcess.saveReviewableDraft({
      processId: ws, subjectKind: "direta", kind: "etp", content: "# ETP\n\nAlterado depois da ratificação.", expectedContentHash: draftContentHash(String(d[0].c)), idempotencyKey: `p151-ed-${stamp}`,
    }), "DIRECT_INSTRUCTION_PROTECTED");

    // Auditoria P15.1 — exigências do fluxo (gate da publicação) também ficam protegidas; reenvio sem mudança não escreve.
    await expectRefused(() => mgr.directProcurement.configureFlags({ workspaceId: ws, requiresLegalOpinion: true }), "DIRECT_INSTRUCTION_PROTECTED");
    expect(await mgr.directProcurement.configureFlags({ workspaceId: ws, requiresLegalOpinion: false })).toMatchObject({ changed: false });

    // Reabertura: operador não registra; responsável/justificativa obrigatórios; CAS; idempotência.
    expect(await errOf(op.directProcurement.reopenInstruction(reopenInput(ws, 0, `p151-reo-op-${stamp}`)))).toMatchObject({ code: "FORBIDDEN" });
    expect((await errOf(mgr.directProcurement.reopenInstruction({ ...reopenInput(ws, 0, `p151-reo-bad-${stamp}`), justification: "curta" })))?.code).toMatch(/BAD_REQUEST|PRECONDITION_FAILED/);
    expect(await errOf(mgr.directProcurement.reopenInstruction(reopenInput(ws, 5, `p151-reo-cas-${stamp}`)))).toMatchObject({ code: "CONFLICT" });
    const key = `p151-reo-${stamp}`;
    const first = await mgr.directProcurement.reopenInstruction(reopenInput(ws, 0, key));
    expect(first.replayed).toBe(false);
    expect((await mgr.directProcurement.reopenInstruction(reopenInput(ws, 0, key))).replayed).toBe(true);
    // Mesma chave com evidência diferente ⇒ conflito (nunca replay silencioso).
    expect((await errOf(mgr.directProcurement.reopenInstruction({ ...reopenInput(ws, 0, key), evidence: ["outra evidência sintética"] })))?.code).toMatch(/CONFLICT/);
    const g = await governance(ws);
    expect(g.state).toMatchObject({ state: "reaberta", materialEditable: true, ratificationApplies: false });
    expect(g.reopenings).toHaveLength(1);
    // Reaberta não se reabre de novo (nada a reabrir).
    expect(await errOf(mgr.directProcurement.reopenInstruction(reopenInput(ws, 1, `p151-reo2-${stamp}`)))).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("DIRECT_REOPENING_NOT_APPLICABLE") });
    // A ratificação anterior continua no ledger (preservada), mas não fundamenta a publicação.
    expect((await mgr.directProcurement.getRatificationDecision({ workspaceId: ws })).current).toMatchObject({ outcome: "ratificado" });
    const before = await counts();
    expect(await errOf(mgr.directProcurement.publish({ workspaceId: ws }))).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("reaberta") });
    expect(await counts()).toEqual(before);

    // Correção legítima, nova decisão da autoridade e publicação.
    await item(ws, "Material didático", "Kit", "30");
    await ratifyNow(ws);
    expect((await governance(ws)).state).toMatchObject({ state: "protegida", ratificationApplies: true });
    const pub = await mgr.directProcurement.publish({ workspaceId: ws });
    expect(pub.publications.length).toBeGreaterThan(0);
    expect((await governance(ws)).state).toMatchObject({ state: "historica", materialEditable: false, reopenable: false });
    await expectRefused(() => item(ws, "Certificados", "UN", "30"), "DIRECT_INSTRUCTION_HISTORICAL");
    const g2 = await governance(ws);
    expect(await errOf(mgr.directProcurement.reopenInstruction(reopenInput(ws, g2.currentReopeningRevision, `p151-reo3-${stamp}`)))).toMatchObject({ code: "PRECONDITION_FAILED" });
  }, 300_000);

  it("J3) concorrência ratificação × criação de item: nenhum item gravado depois da proteção", async () => {
    for (let round = 0; round < 3; round++) {
      const ws = await newDirect(`CC${round}/2026`, "dispensa", "Aquisição sintética concorrente", "Art. 75, II");
      const [rat, it1, it2] = await Promise.allSettled([
        ratifyNow(ws),
        item(ws, `Item concorrente A${round}`, "UN", "5"),
        item(ws, `Item concorrente B${round}`, "UN", "7"),
      ]);
      expect(rat.status).toBe("fulfilled");
      for (const r of [it1, it2]) {
        if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("DIRECT_INSTRUCTION_PROTECTED") });
      }
      const ok = [it1, it2].filter((r) => r.status === "fulfilled").length;
      const [rows] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM procurement_items WHERE organization_id = ? AND process_id = ?", [ORG, ws]);
      expect(Number(rows[0].n)).toBe(ok);
      // Itens aceitos foram gravados ANTES da decisão (serialização pela linha do workspace).
      const [dec] = await conn.query<mysql.RowDataPacket[]>("SELECT MIN(recorded_at) t FROM institutional_decisions WHERE organization_id = ? AND subject_id = ? AND subject_type = 'direct_procurement.ratification'", [ORG, ws]);
      const [after] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM procurement_items WHERE organization_id = ? AND process_id = ? AND created_at > ?", [ORG, ws, dec[0].t]);
      expect(Number(after[0].n)).toBe(0);
      expect((await governance(ws)).state.state).toBe("protegida");
    }
  }, 240_000);

  it("J4) emissão e exportação de ETP/TR da Direta pelo pipeline comum; Edital recusado", async () => {
    const op = await caller(U.operator);
    const mgr = await caller(U.manager);
    const ws = await newDirect("004D/2026", "dispensa", "Aquisição sintética com estudo técnico", "Art. 75, II");
    await seedDraft(ws, "etp", "# ETP\n\nEstudo técnico preliminar sintético para emissão.");
    const minuta = await op.procurementProcess.exportDocument({ processId: ws, subjectKind: "direta", kind: "etp", format: "docx" });
    expect(minuta).toMatchObject({ format: "docx" });
    expect(JSON.stringify(minuta)).toMatch(/ETP_004D/);
    const [d] = await conn.query<mysql.RowDataPacket[]>("SELECT CAST(content AS CHAR) c FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'etp'", [ORG, ws]);
    const hash = draftContentHash(String(d[0].c));
    // Operador não emite (competência mínima manager com vínculo real).
    expect(await errOf(op.procurementProcess.promoteOfficial({ processId: ws, subjectKind: "direta", kind: "etp", idempotencyKey: `p151-em-op-${stamp}`, expectedContentHash: hash }))).toMatchObject({ code: "FORBIDDEN" });
    const em = await mgr.procurementProcess.promoteOfficial({ processId: ws, subjectKind: "direta", kind: "etp", idempotencyKey: `p151-em-${stamp}`, expectedContentHash: hash });
    expect(em).toBeTruthy();
    const [od] = await conn.query<mysql.RowDataPacket[]>("SELECT business_domain FROM official_documents WHERE tenant_id = ? AND status = 'emitido' AND document_type = 'etp' ORDER BY created_at DESC LIMIT 1", [ORG]);
    expect(od[0]?.business_domain).toBe("contratacao_direta");
    const summary = await op.procurementProcess.officialSummary({ processId: ws, subjectKind: "direta", kind: "etp" });
    expect(JSON.stringify(summary)).toMatch(/emitid|version/i);
    const prep = await op.directProcurement.getPreparatoryDocuments({ workspaceId: ws });
    expect(prep.documents.find((x: any) => x.kind === "etp")?.official).toMatchObject({ version: expect.any(Number) });
    expect(await errOf(mgr.procurementProcess.promoteOfficial({ processId: ws, subjectKind: "direta", kind: "edital", idempotencyKey: `p151-ed-${stamp}`, expectedContentHash: hash }))).toMatchObject({ code: expect.stringMatching(/BAD_REQUEST|PRECONDITION_FAILED/) });
    // Sujeito com o tipo errado (Direta pedida como Licitação) ⇒ não resolve.
    expect((await errOf(mgr.procurementProcess.promoteOfficial({ processId: ws, subjectKind: "licitacao", kind: "etp", idempotencyKey: `p151-em-l-${stamp}`, expectedContentHash: hash })))?.code).toMatch(/NOT_FOUND|BAD_REQUEST/);
    // Outro órgão não emite nem exporta.
    expect(await errOf((await caller(U.foreign, ORG_B)).procurementProcess.exportDocument({ processId: ws, subjectKind: "direta", kind: "etp", format: "docx" }))).toMatchObject({ code: "NOT_FOUND" });
  }, 240_000);

  it("J5) Licitação 004/2026 (Notebook 10, Monitor 15, Mouse 30): a guarda da Direta não interfere", async () => {
    const op = await caller(U.operator);
    const { process } = await op.procurementProcess.createProcess({ processNumber: `004/2026-${stamp}`, object: "Aquisição de equipamentos de informática", startOption: "criar_dfd" });
    const pid = process.id;
    for (const [desc, unit, q] of [["Notebook 14 polegadas, 16 GB RAM", "UN", "10"], ["Monitor 24 polegadas", "UN", "15"], ["Mouse óptico USB", "UN", "30"]] as const) {
      await op.procurementItems.createManual({ processId: pid, subjectKind: "licitacao", description: desc, unit, plannedQuantity: q, idempotencyKey: `p151-l-${stamp}-${++seq}` });
    }
    const [rows] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM procurement_items WHERE organization_id = ? AND process_id = ? AND status = 'active'", [ORG, pid]);
    expect(Number(rows[0].n)).toBe(3);
    expect(await errOf(op.directProcurement.getInstructionGovernance({ workspaceId: pid }))).toMatchObject({ code: "NOT_FOUND" });
  }, 120_000);

  it("J6) reconciliação: organização 1 e escopo inválido recusados (nada lido para escrita)", async () => {
    const db = (await getDb())! as any;
    await expect(applyContractingSubjectReconciliation(db, { expectedDigest: "x", correlationId: "p151", organizationId: 1 })).rejects.toThrow(/RECONCILIATION_ORG_PROTECTED/);
    await expect(applyContractingSubjectReconciliation(db, { expectedDigest: "x", correlationId: "p151", organizationId: 0 })).rejects.toThrow(/RECONCILIATION_SCOPE_INVALID/);
    await expect(applyContractingSubjectReconciliation(db, { expectedDigest: "x", correlationId: "p151", organizationId: ORG })).rejects.toThrow(/RECONCILIATION_PLAN_CHANGED/);
  }, 60_000);
});
