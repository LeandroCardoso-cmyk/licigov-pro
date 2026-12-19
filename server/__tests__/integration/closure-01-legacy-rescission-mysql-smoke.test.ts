/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * HOM-INTEGRATED-FAST-02-CLOSURE-01 — rota LEGADA `contracts.generation.generateRescission` contra MySQL REAL descartável (tenant
 * SINTÉTICO, router real). Prova que a geração da minuta nunca pratica/registra a extinção:
 *  - rascunho / encerrados: recusa ANTES de qualquer gravação (nenhum documento, nenhuma mudança de situação, nenhum log);
 *  - formalizado em efeitos: minuta sem efeito (documento `draft`, situação inalterada, log `document_generated`, nunca `terminated`);
 *  - gestor real por chamada direta não transforma geração em ato; RBAC (operator recusado) e outro órgão (NOT_FOUND) preservados;
 *  - histórico já existente intacto. Só roda com DATABASE_URL.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";
import { runMigrations } from "../../bootstrap";
import { LEGACY_RESCISSION_DRAFT_NOT_ELIGIBLE } from "../../../shared/legacyContractRescission";

const DB = process.env.DATABASE_URL;
const ORG = 996891;
const ORG_B = 996892;
const RUN = Date.now().toString(36);
const U = { manager: 0, operator: 0, managerB: 0 };
let conn: mysql.Connection;
let seq = 0;

async function caller(userId: number, org = ORG) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `cl01-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-cl01-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function contract(org: number, status: string, createdBy: number): Promise<number> {
  const [r] = await conn.execute<mysql.ResultSetHeader>(
    `INSERT INTO contracts (organizationId, number, year, object, type, contractorName, value, currentValue, startDate, endDate, status, createdBy)
     VALUES (?, ?, 2026, '[SINTÉTICO CL01] Objeto', 'servico', 'Fornecedor Sintético', 1000, 1000, NOW(), DATE_ADD(NOW(), INTERVAL 1 YEAR), ?, ?)`,
    [org, `CL01-${status}-${RUN}-${++seq}`, status, createdBy]);
  return r.insertId;
}
const input = (contractId: number) => ({ contractId, type: "bilateral" as const, reason: "Motivo sintético de teste", effectiveDate: new Date("2026-12-31T00:00:00Z") });
const state = async (id: number) => ({
  status: (await rows<{ status: string }>("SELECT status FROM contracts WHERE id = ?", [id]))[0].status,
  docs: (await rows<{ n: number }>("SELECT COUNT(*) n FROM contract_documents WHERE contractId = ?", [id]))[0].n,
  logs: (await rows<{ action: string }>("SELECT action FROM contract_audit_logs WHERE contractId = ? ORDER BY id", [id])).map((r) => r.action),
});

describe.skipIf(!DB)("CLOSURE-01 — rescisão legada: minuta nunca pratica a extinção (MySQL real)", { timeout: 120_000 }, () => {
  const ids: number[] = [];
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    for (const org of [ORG, ORG_B]) {
      await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [org, `Prefeitura Sintética CL01 ${org}`, `cl01-${org}`]);
    }
    for (const k of Object.keys(U) as Array<keyof typeof U>) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`cl01-${k}-${RUN}`, `Sintético ${k}`, `cl01-${k}-${RUN}@teste.local`]);
      U[k] = r.insertId;
    }
    for (const [org, u, role] of [[ORG, U.manager, "manager"], [ORG, U.operator, "operator"], [ORG_B, U.managerB, "manager"]] as const) {
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, u, role]);
    }
  }, 300_000);

  afterAll(async () => {
    if (!conn) return;
    if (ids.length) {
      await conn.query("DELETE FROM contract_audit_logs WHERE contractId IN (?)", [ids]).catch(() => {});
      await conn.query("DELETE FROM contract_documents WHERE contractId IN (?)", [ids]).catch(() => {});
    }
    await conn.query("DELETE FROM contracts WHERE organizationId IN (?, ?)", [ORG, ORG_B]).catch(() => {});
    await conn.query("DELETE FROM organization_members WHERE organizationId IN (?, ?)", [ORG, ORG_B]).catch(() => {});
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`cl01-%-${RUN}`]).catch(() => {});
    await conn.query("DELETE FROM organizations WHERE id IN (?, ?)", [ORG, ORG_B]).catch(() => {});
    await conn.end();
  });

  it("rascunho e contratos sem efeitos: recusa antes de qualquer gravação, situação e histórico intactos", async () => {
    const mgr = await caller(U.manager);
    for (const status of ["draft", "terminated", "expired", "completed"]) {
      const id = await contract(ORG, status, U.manager);
      ids.push(id);
      await conn.execute("INSERT INTO contract_audit_logs (contractId, action, userId, userName) VALUES (?, 'created', ?, 'Sintético')", [id, U.manager]);
      const before = await state(id);
      const r = await err(mgr.contracts.generation.generateRescission(input(id)));
      if (r?.code === "FORBIDDEN" && /licen/i.test(r.message)) throw new Error(`módulo não licenciado no banco descartável: ${r.message}`);
      expect(r?.code, status).toBe("PRECONDITION_FAILED");
      expect(r?.message, status).toContain(LEGACY_RESCISSION_DRAFT_NOT_ELIGIBLE);
      expect(await state(id), status).toEqual(before);   // nenhum documento, nenhuma situação, nenhum log novo
    }
  });

  it("formalizado em efeitos: minuta SEM efeito — documento draft, situação inalterada, nunca log `terminated`; replay também sem efeito", async () => {
    const mgr = await caller(U.manager);
    for (const status of ["active", "suspended"]) {
      const id = await contract(ORG, status, U.manager);
      ids.push(id);
      const out: any = await mgr.contracts.generation.generateRescission(input(id));
      expect(out.contractStatusChanged).toBe(false);
      expect(out.notice).toMatch(/nenhuma situação do contrato foi alterada/);
      expect(out.content).toBeTruthy();
      const s1 = await state(id);
      expect(s1.status, status).toBe(status);
      expect(s1.docs).toBe(1);
      expect(s1.logs).toEqual(["document_generated"]);
      const doc = (await rows<{ type: string; status: string }>("SELECT type, status FROM contract_documents WHERE contractId = ?", [id]))[0];
      expect(doc).toEqual({ type: "rescisao", status: "draft" });
      // Chamada repetida (replay do cliente): nova minuta revisável, ainda sem efeito algum.
      await mgr.contracts.generation.generateRescission(input(id));
      const s2 = await state(id);
      expect(s2.status).toBe(status);
      expect(s2.logs).not.toContain("terminated");
    }
  });

  it("RBAC e tenant: operator recusado; gestor de outro órgão não encontra o contrato; nada gravado", async () => {
    const id = await contract(ORG, "active", U.manager);
    ids.push(id);
    const before = await state(id);
    expect((await err((await caller(U.operator)).contracts.generation.generateRescission(input(id))))?.code).toBe("FORBIDDEN");
    expect((await err((await caller(U.managerB, ORG_B)).contracts.generation.generateRescission(input(id))))?.code).toBe("NOT_FOUND");
    expect(await state(id)).toEqual(before);
  });
});
