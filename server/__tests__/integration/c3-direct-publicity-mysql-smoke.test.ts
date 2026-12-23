/**
 * C3 DOMAIN-OPERATIONAL-CLOSURE-01 — divulgação DECLARADA da Contratação Direta (MySQL real, órgãos SINTÉTICOS 961621/961622). Registro de ato
 * externo declarado: o sistema não publica nem verifica o portal. Nenhuma ratificação aqui é decisão de autoridade (MECHANISM_ONLY).
 *  P1  exige ratificação corrente; operador recusado (manager+); outro órgão ⇒ NOT_FOUND; dados inválidos ⇒ BAD_REQUEST sem escrita
 *  P2  registro, replay idempotente, CAS por revisão, nova divulgação supera a anterior (histórico preservado); `loadProcess` expõe `linkedContracts`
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

const DB = process.env.DATABASE_URL;
const ORG = 961621;
const ORG_B = 961622;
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

describe.skipIf(!DB)("C3 — divulgação declarada da Contratação Direta (MySQL real)", () => {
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
  let rx = 0;
  async function ratifyNow(ws: string) {
    const m = await caller(U.manager);
    const cur = await m.directProcurement.getRatificationDecision({ workspaceId: ws });
    return m.directProcurement.ratify({
      workspaceId: ws, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01",
      basisReference: "Despacho sintético", justification: "Registro sintético de teste.", expectedRevision: cur.currentRevision, idempotencyKey: `p151-rat-${stamp}-${++rx}`,
    });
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

  it("P1) divulgação exige ratificação; RBAC; tenant; dados inválidos sem escrita", async () => {
    const op = await caller(U.operator);
    const mgr = await caller(U.manager);
    const ws = await newDirect("101/2026", "inexigibilidade", "Contratação de capacitação em contratações públicas", "Art. 74, III, f");
    const input = (over: Record<string, unknown> = {}) => ({ workspaceId: ws, authorityName: "Servidor Sintético", authorityRole: "Agente de contratação", reference: "PNCP sintético 0001-2026", publishedOn: "2026-12-01", expectedRevision: 0, idempotencyKey: `c3-pub-${stamp}-${++seq}`, ...over });
    // sem ratificação ⇒ recusa
    expect(await errOf(mgr.directProcurement.recordPublicity(input()))).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("DIRECT_PUBLICITY_REQUIRES_RATIFICATION") });
    await ratifyNow(ws);
    expect(await errOf(op.directProcurement.recordPublicity(input()))).toMatchObject({ code: "FORBIDDEN" });
    expect(await errOf((await caller(U.foreign, ORG_B)).directProcurement.recordPublicity(input()))).toMatchObject({ code: "NOT_FOUND" });
    expect(await errOf(mgr.directProcurement.recordPublicity(input({ reference: "x" })))).toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("DIRECT_PUBLICITY_EVIDENCE_REQUIRED") });
    expect(await errOf(mgr.directProcurement.recordPublicity(input({ publishedOn: "2999-01-01" })))).toMatchObject({ code: "BAD_REQUEST" });
    const [n] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'direct_procurement.publicity'", [ORG]);
    expect(Number(n[0].n)).toBe(0);
  }, 120_000);

  it("P2) registro, replay, CAS e nova divulgação supera a anterior; linkedContracts exposto", async () => {
    const mgr = await caller(U.manager);
    const op = await caller(U.operator);
    const ws = await newDirect("102/2026", "inexigibilidade", "Contratação de capacitação em contratações públicas", "Art. 74, III, f");
    await ratifyNow(ws);
    const k1 = `c3-pub-${stamp}-${++seq}`;
    const base = { workspaceId: ws, authorityName: "Servidor Sintético", authorityRole: "Agente de contratação", reference: "PNCP sintético 0002-2026", publishedOn: "2026-12-01", expectedRevision: 0, idempotencyKey: k1 };
    const first = await mgr.directProcurement.recordPublicity(base);
    expect(first.replayed).toBe(false);
    expect(first.decision).toMatchObject({ revision: 1, outcome: "divulgacao_declarada", decidedByUserId: null });
    expect((await mgr.directProcurement.recordPublicity(base)).replayed).toBe(true);                               // resposta perdida ⇒ mesmo ato
    expect(await errOf(mgr.directProcurement.recordPublicity({ ...base, idempotencyKey: `c3-pub-${stamp}-${++seq}` }))).toMatchObject({ code: "CONFLICT" }); // CAS: revisão velha
    const second = await mgr.directProcurement.recordPublicity({ ...base, reference: "PNCP sintético 0002-2026 (retificação de data)", expectedRevision: 1, idempotencyKey: `c3-pub-${stamp}-${++seq}` });
    expect(second.decision.revision).toBe(2);
    const pubs = await op.directProcurement.getPublicity({ workspaceId: ws });
    expect(pubs.history.length).toBe(2);                                                                           // histórico preservado
    expect(pubs.current?.revision).toBe(2);
    const loaded = await op.directProcurement.loadProcess({ workspaceId: ws });
    expect(loaded.linkedContracts).toEqual([]);
    // INTEGRATION-FINAL-02 — a divulgação DECLARADA (e só ela) deriva "publicado", sem documentos gerados
    expect(loaded.workspace?.status).toBe("publicado");
    expect(loaded.statusBasis).toMatchObject({ publication: "NO_RECORDED_ACT", publicity: "DECLARED" });
    // instrução REABERTA: a ratificação deixa de se aplicar ⇒ divulgação recusada até nova decisão (auditoria C3 P1-1)
    await mgr.directProcurement.reopenInstruction({ workspaceId: ws, decidedByName: "Responsável Sintético", decidedByRole: "Secretário(a)", decidedAt: "2026-12-02", basisReference: "Despacho sintético de reabertura", justification: "Reabertura sintética para correção de teste.", expectedRevision: 0, idempotencyKey: `c3-reo-${stamp}-${++seq}` });
    expect(await errOf(mgr.directProcurement.recordPublicity({ ...base, reference: "PNCP sintético reaberta", expectedRevision: 2, idempotencyKey: `c3-pub-${stamp}-${++seq}` }))).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("DIRECT_PUBLICITY_REQUIRES_RATIFICATION") });
    // reaberta ⇒ o status deixa de afirmar a divulgação (o ato fica no histórico; a instrução precisa de nova decisão)
    expect((await op.directProcurement.loadProcess({ workspaceId: ws })).workspace?.status).toBe("em_andamento");
    // Auditoria INTEGRATION-FINAL-02 (P1): nova ratificação após a reabertura NÃO herda a divulgação antiga — fica "ratificado" até nova declaração.
    await ratifyNow(ws);
    const again = await op.directProcurement.loadProcess({ workspaceId: ws });
    expect(again.workspace?.status).toBe("ratificado");
    expect(again.statusBasis).toMatchObject({ publicity: "NOT_DECLARED" });
    await mgr.directProcurement.recordPublicity({ ...base, reference: "PNCP sintético após nova ratificação", expectedRevision: 2, idempotencyKey: `c3-pub-${stamp}-${++seq}` });
    expect((await op.directProcurement.loadProcess({ workspaceId: ws })).workspace?.status).toBe("publicado");
    // gerar documentos não é divulgar: nenhuma publicação gerada foi criada pelo registro
    const [g] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM generated_publications WHERE organization_id = ? AND workspace_id = ?", [ORG, ws]);
    expect(Number(g[0].n)).toBe(0);
  }, 120_000);
});
