/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * HOM-INTEGRATED-FAST-02-CLOSURE-02 (Escopo A) — invariante da extinção no módulo LEGADO de contratos, contra MySQL REAL descartável (router real,
 * tenant sintético). Escritores genéricos de `contracts.status`: `contracts.create` e `contracts.update` (o gerador de rescisão já é coberto pela
 * CLOSURE-01). Prova:
 *  - update draft/active/suspended/expired/completed → terminated: recusado após tenant/RBAC, antes de gravar (situação, `updatedAt`, logs intactos);
 *  - terminated → outra situação (reconstituição editorial): recusado; terminated → terminated: no-op sem ato novo;
 *  - edição neutra (sem status) e mudança não relacionada (active → suspended) seguem as regras vigentes;
 *  - create com terminated: recusado sem registro; create legítimo segue;
 *  - outro órgão (NOT_FOUND) e papel insuficiente (FORBIDDEN) recusados sem efeito.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";
import { runMigrations } from "../../bootstrap";
import { LEGACY_EXTINCTION_STATUS_CHANGE_REFUSED } from "../../../shared/legacyContractRescission";

const DB = process.env.DATABASE_URL;
const ORG = 996941;
const ORG_B = 996942;
const RUN = Date.now().toString(36);
const U = { manager: 0, operator: 0, managerB: 0 };
let conn: mysql.Connection;
let seq = 0;

async function caller(userId: number, org = ORG) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `cl02-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-cl02-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function contract(status: string, org = ORG): Promise<number> {
  const [r] = await conn.execute<mysql.ResultSetHeader>(
    `INSERT INTO contracts (organizationId, number, year, object, type, contractorName, value, currentValue, startDate, endDate, status, createdBy, updatedAt)
     VALUES (?, ?, 2026, '[SINTÉTICO CL02] Objeto', 'servico', 'Fornecedor Sintético', 1000, 1000, NOW(), DATE_ADD(NOW(), INTERVAL 1 YEAR), ?, ?, '2026-01-01 00:00:00')`,
    [org, `CL02-${status}-${RUN}-${++seq}`, status, U.manager]);
  return r.insertId;
}
const snap = async (id: number) => {
  const c = (await rows<{ status: string; updatedAt: string; notes: string | null }>("SELECT status, updatedAt, notes FROM contracts WHERE id = ?", [id]))[0];
  const logs = (await rows<{ action: string }>("SELECT action FROM contract_audit_logs WHERE contractId = ? ORDER BY id", [id])).map((r) => r.action);
  const docs = (await rows<{ n: number }>("SELECT COUNT(*) n FROM contract_documents WHERE contractId = ?", [id]))[0].n;
  return { status: c.status, updatedAt: String(c.updatedAt), notes: c.notes, logs, docs };
};

describe.skipIf(!DB)("CLOSURE-02 — invariante da extinção nas escritas genéricas do legado (MySQL real)", { timeout: 120_000 }, () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    for (const org of [ORG, ORG_B]) {
      await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [org, `Prefeitura Sintética CL02 ${org}`, `cl02-${org}`]);
    }
    for (const k of Object.keys(U) as Array<keyof typeof U>) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`cl02-${k}-${RUN}`, `Sintético ${k}`, `cl02-${k}-${RUN}@teste.local`]);
      U[k] = r.insertId;
    }
    for (const [org, u, role] of [[ORG, U.manager, "manager"], [ORG, U.operator, "operator"], [ORG_B, U.managerB, "manager"]] as const) {
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, u, role]);
    }
  }, 300_000);

  afterAll(async () => {
    if (!conn) return;
    const ids = (await rows<{ id: number }>("SELECT id FROM contracts WHERE organizationId IN (?, ?)", [ORG, ORG_B])).map((r) => r.id);
    if (ids.length) {
      await conn.query("DELETE FROM contract_audit_logs WHERE contractId IN (?)", [ids]).catch(() => {});
      await conn.query("DELETE FROM contract_documents WHERE contractId IN (?)", [ids]).catch(() => {});
    }
    await conn.query("DELETE FROM contracts WHERE organizationId IN (?, ?)", [ORG, ORG_B]).catch(() => {});
    await conn.query("DELETE FROM organization_members WHERE organizationId IN (?, ?)", [ORG, ORG_B]).catch(() => {});
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`cl02-%-${RUN}`]).catch(() => {});
    await conn.query("DELETE FROM organizations WHERE id IN (?, ?)", [ORG, ORG_B]).catch(() => {});
    await conn.end();
  });

  it("update de qualquer situação não extinta → terminated: recusado antes de gravar (situação, updatedAt e logs intactos)", async () => {
    const mgr = await caller(U.manager);
    for (const status of ["draft", "active", "suspended", "expired", "completed"]) {
      const id = await contract(status);
      const before = await snap(id);
      const r = await err(mgr.contracts.update({ id, status: "terminated", notes: "tentativa sintética" }));
      expect(r?.code, status).toBe("PRECONDITION_FAILED");
      expect(r?.message, status).toContain(LEGACY_EXTINCTION_STATUS_CHANGE_REFUSED);
      expect(await snap(id), status).toEqual(before);
    }
  });

  it("terminated → outra situação recusado (sem reconstituição); terminated → terminated é no-op sem ato novo; edição neutra preservada", async () => {
    const mgr = await caller(U.manager);
    const id = await contract("terminated");
    const before = await snap(id);
    for (const to of ["active", "draft", "suspended", "expired", "completed"] as const) {
      expect((await err(mgr.contracts.update({ id, status: to })))?.message, to).toContain(LEGACY_EXTINCTION_STATUS_CHANGE_REFUSED);
    }
    expect(await snap(id)).toEqual(before);
    await mgr.contracts.update({ id, status: "terminated" });                                   // mesma situação: nada a gravar
    expect(await snap(id)).toEqual(before);
    await mgr.contracts.update({ id, status: "terminated", notes: "anotação sintética" });     // edição neutra: grava a nota, nunca a situação como ato
    const after = await snap(id);
    expect(after.status).toBe("terminated");
    expect(after.notes).toBe("anotação sintética");
    expect(after.logs).toEqual([...before.logs, "updated"]);
    expect(after.logs).not.toContain("terminated");
  });

  it("mudanças não relacionadas à extinção seguem as regras vigentes (active → suspended por gestor)", async () => {
    const id = await contract("active");
    await (await caller(U.manager)).contracts.update({ id, status: "suspended" });
    expect((await snap(id)).status).toBe("suspended");
  });

  it("create com terminated: recusado sem registro; create legítimo (rascunho) segue", async () => {
    const mgr = await caller(U.manager);
    const before = (await rows<{ n: number }>("SELECT COUNT(*) n FROM contracts WHERE organizationId = ?", [ORG]))[0].n;
    const base = { number: `CL02-NEW-${RUN}`, year: 2026, object: "[SINTÉTICO] novo", type: "servico" as const, contractorName: "Fornecedor", value: 10, currentValue: 10, startDate: new Date("2026-01-01"), endDate: new Date("2026-12-31") };
    const r = await err(mgr.contracts.create({ ...base, status: "terminated" }));
    expect(r?.code).toBe("PRECONDITION_FAILED");
    expect(r?.message).toContain(LEGACY_EXTINCTION_STATUS_CHANGE_REFUSED);
    expect((await rows<{ n: number }>("SELECT COUNT(*) n FROM contracts WHERE organizationId = ?", [ORG]))[0].n).toBe(before);
    const ok: any = await (await caller(U.operator)).contracts.create({ ...base, number: `CL02-OK-${RUN}` });
    expect(ok.status).toBe("draft");
  });

  it("tenant e RBAC: outro órgão NOT_FOUND; operator em contrato formalizado FORBIDDEN; nada gravado", async () => {
    const id = await contract("active");
    const before = await snap(id);
    expect((await err((await caller(U.managerB, ORG_B)).contracts.update({ id, status: "terminated" })))?.code).toBe("NOT_FOUND");
    expect((await err((await caller(U.operator)).contracts.update({ id, status: "terminated" })))?.code).toBe("FORBIDDEN");
    expect(await snap(id)).toEqual(before);
  });
});
