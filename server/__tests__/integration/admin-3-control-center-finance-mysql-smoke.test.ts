/**
 * ADMIN-3 — Financeiro do fornecedor no LiciGov Control Center — smoke contra MySQL REAL (DESCARTÁVEL). Só roda com
 * DATABASE_URL. Dados 100% sintéticos (usuários `a3fin-*@teste.local`, clientes comerciais sem organização). Storage
 * simulado em memória. Para provar o modo governado, os admins de plataforma PRÉ-EXISTENTES do banco descartável são
 * rebaixados temporariamente e restaurados no afterAll. Nunca apontar para banco real. Rodar com `--no-file-parallelism`.
 *
 * Cobre: empenho só em contrato vigente; original/reforço/anulação em livro append-only, saldo calculado, anulação limitada
 * ao disponível (empenhado − faturado); nota por competência (vigência, mês corrente, retenções, líquido do servidor,
 * uma nota ativa por competência, número único, saldo do empenho); concorrência de faturamento; recebimentos limitados ao
 * líquido, estorno justificado; cancelamento de nota só sem recebimento confirmado (CAS) e refaturamento; idempotência com
 * hash do pedido; auditoria fail-closed; anexos financeiros; capacidades `finance.manage` no modo governado.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as Buffer)); return { key, url: `https://bucket.example/${key}` }; },
  storageSignedUrl: async (key: string, ttl = 3600) => ({ key, url: `https://signed.example/${key}?X-Amz-Expires=${ttl}` }),
  storageDelete: async (key: string) => { STORED.delete(key); return { key, deleted: true }; },
  storageObjectStatus: async (key: string) => (STORED.has(key) ? "exists" : "missing"),
}));

const DB = process.env.DATABASE_URL;
const AUDIT_BREAKING_IP = "x".repeat(60);
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n% financeiro sintetico\n"), Buffer.alloc(256, 0x20)]);
const b64 = (b: Buffer) => b.toString("base64");
const NO_W = { issReais: "", irrfReais: "", inssReais: "", csrfReais: "", otherWithholdingReais: "" };

describe.skipIf(!DB)("ADMIN-3 — financeiro do Control Center (MySQL real)", { timeout: 180000 }, () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const users: Record<string, number> = {};
  let preexistingAdmins: number[] = [];
  const clientIds: number[] = [];

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    const [mode] = await conn.query<mysql.RowDataPacket[]>("SELECT @@GLOBAL.sql_mode AS m");
    expect(String(mode[0].m)).toMatch(/STRICT_TRANS_TABLES|STRICT_ALL_TABLES/);
    const [admins] = await conn.query<mysql.RowDataPacket[]>("SELECT id FROM users WHERE role = 'admin'");
    preexistingAdmins = admins.map((r) => Number(r.id));
    if (preexistingAdmins.length) {
      await conn.query(`UPDATE users SET role = 'user' WHERE id IN (${preexistingAdmins.map(() => "?").join(",")})`, preexistingAdmins);
    }
    const [grants] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM platform_capability_grants WHERE active_key IS NOT NULL");
    expect(Number(grants[0].n)).toBe(0); // banco descartável começa em modo de transição
    for (const [tag, role] of [["tenantUser", "user"], ["adminA", "admin"], ["adminB", "admin"]] as const) {
      const [r] = await conn.execute<mysql.ResultSetHeader>(`INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, ?)`,
        [`a3fin-${tag}-${stamp}`, `Sintético ${tag}`, `a3fin-${tag}-${stamp}@teste.local`, role]);
      users[tag] = r.insertId;
    }
  });

  afterAll(async () => {
    if (!conn) return;
    const del = async (sql: string, p: unknown[]) => { await conn.execute(sql, p).catch(() => {}); };
    const ids = Object.values(users);
    const ph = (a: unknown[]) => a.map(() => "?").join(",");
    await del(`DELETE FROM platform_capability_grants WHERE user_id IN (${ph(ids)})`, ids);
    if (clientIds.length) {
      for (const t of ["commercial_receipts", "commercial_invoices", "commercial_commitment_movements", "commercial_commitments", "commercial_files", "commercial_contracts"]) {
        await del(`DELETE FROM ${t} WHERE client_id IN (${ph(clientIds)})`, clientIds);
      }
    }
    await del(`DELETE FROM commercial_clients WHERE created_by_user_id IN (${ph(ids)})`, ids);
    await del(`DELETE FROM audit_logs WHERE adminId IN (${ph(ids)})`, ids);
    await del(`DELETE FROM users WHERE id IN (${ph(ids)})`, ids);
    if (preexistingAdmins.length) await conn.query(`UPDATE users SET role = 'admin' WHERE id IN (${ph(preexistingAdmins)})`, preexistingAdmins);
    await conn.end();
  });

  async function makeCaller(userId: number, role: "user" | "admin", ip = "127.0.0.1") {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role, name: `Sintético ${userId}`, email: `u${userId}@teste.local` },
      req: { headers: {}, ip },
      res: {},
      correlationId: `test-a3fin-${userId}-${Math.random().toString(36).slice(2, 8)}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  const q = async (sql: string, p: unknown[] = []) => (await conn.execute<mysql.RowDataPacket[]>(sql, p))[0];
  const key = (tag: string) => `a3fin-${tag}-${stamp}-${Math.random().toString(36).slice(2, 10)}`;
  const admin = (tag: "adminA" | "adminB", ip?: string) => makeCaller(users[tag], "admin", ip);
  const auditCount = async (event: string) => Number((await q(`SELECT COUNT(*) n FROM audit_logs WHERE adminId IN (?, ?) AND details LIKE ?`, [users.adminA, users.adminB, `%"event":"${event}"%`]))[0].n);

  /** Cliente + contrato VIGENTE (assinado, com arquivo) de 2026-01-01 a 2027-12-31. */
  async function activeContract(tag: string, opts: { activate?: boolean } = {}) {
    const a = await admin("adminA");
    const client = (await a.controlCenter.clients.create({ legalName: `Cliente SINTÉTICO ADMIN-3 ${tag} ${stamp}`, idempotencyKey: key(`cl-${tag}`) })).client;
    clientIds.push(client.id);
    const c = (await a.controlCenter.contracts.create({
      clientId: client.id, contractNumber: `FIN-${tag}-${stamp}`, object: "Licenciamento sintético", signedOn: "2025-12-20", startsOn: "2026-01-01",
      endsOn: "2027-12-31", totalReais: "120.000,00", monthlyReais: "10.000,00", idempotencyKey: key(`ct-${tag}`),
    })).contract;
    if (opts.activate !== false) {
      await a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c.id, fileName: "assinado.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: key("sig") });
      await a.controlCenter.contracts.activate({ id: c.id, expectedRowVersion: c.rowVersion });
    }
    return { clientId: client.id, contractId: c.id };
  }

  it("acesso: usuário de órgão é recusado em todo o financeiro", async () => {
    const c = await makeCaller(users.tenantUser, "user");
    await expect(c.controlCenter.finance.catalog()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c.controlCenter.finance.contracts.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c.controlCenter.finance.contracts.get({ contractId: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c.controlCenter.finance.commitments.create({ contractId: 1, commitmentNumber: "X", issuedOn: "2026-01-10", originalReais: "1", idempotencyKey: key("x") }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("empenhos: só contrato vigente; livro original/reforço/anulação; saldo; idempotência; anulação limitada e justificada", async () => {
    const a = await admin("adminA");
    const draft = await activeContract("draft", { activate: false });
    await expect(a.controlCenter.finance.commitments.create({ contractId: draft.contractId, commitmentNumber: "NE-D", issuedOn: "2026-01-10", originalReais: "100", idempotencyKey: key("cm") }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    const { contractId } = await activeContract("cm");
    const k = key("cm");
    const input = { contractId, commitmentNumber: "2026NE000123", issuedOn: "2026-01-10", originalReais: "60.000,00", idempotencyKey: k };
    const r1 = await a.controlCenter.finance.commitments.create(input);
    expect(r1.replayed).toBe(false);
    expect(await a.controlCenter.finance.commitments.create(input)).toMatchObject({ replayed: true, commitmentId: r1.commitmentId });
    await expect(a.controlCenter.finance.commitments.create({ ...input, originalReais: "61.000,00" })).rejects.toMatchObject({ code: "CONFLICT" }); // chave reutilizada
    await expect(a.controlCenter.finance.commitments.create({ ...input, idempotencyKey: key("cm") })).rejects.toMatchObject({ code: "CONFLICT" }); // número repetido
    await expect(a.controlCenter.finance.commitments.create({ ...input, commitmentNumber: "NE-F", issuedOn: "2099-01-01", idempotencyKey: key("cm") })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(a.controlCenter.finance.commitments.create({ ...input, commitmentNumber: "NE-Z", originalReais: "0", idempotencyKey: key("cm") })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(a.controlCenter.finance.commitments.create({ ...input, commitmentNumber: "NE-E", originalReais: "1e5", idempotencyKey: key("cm") })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const [row] = await q("SELECT original_cents FROM commercial_commitments WHERE id = ?", [r1.commitmentId]);
    expect(Number(row.original_cents)).toBe(6_000_000);

    const cid = r1.commitmentId;
    await a.controlCenter.finance.commitments.adjust({ commitmentId: cid, kind: "reinforcement", amountReais: "10.000,00", occurredOn: "2026-03-01", idempotencyKey: key("mv") });
    await expect(a.controlCenter.finance.commitments.adjust({ commitmentId: cid, kind: "annulment", amountReais: "1,00", occurredOn: "2026-03-02", idempotencyKey: key("mv") }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" }); // anulação exige justificativa
    await expect(a.controlCenter.finance.commitments.adjust({ commitmentId: cid, kind: "annulment", amountReais: "70.000,01", occurredOn: "2026-03-02", reason: "redução sintética", idempotencyKey: key("mv") }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" }); // acima do disponível
    await expect(a.controlCenter.finance.commitments.adjust({ commitmentId: cid, kind: "reinforcement", amountReais: "1,00", occurredOn: "2026-01-01", idempotencyKey: key("mv") }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" }); // antes da emissão do empenho
    await a.controlCenter.finance.commitments.adjust({ commitmentId: cid, kind: "annulment", amountReais: "5.000,00", occurredOn: "2026-03-02", reason: "redução sintética", idempotencyKey: key("mv") });
    const view = await a.controlCenter.finance.contracts.get({ contractId });
    expect(view.commitments[0].balance).toEqual({ committedCents: 6_500_000, billedCents: 0, availableCents: 6_500_000 });
    expect(view.commitments[0].movements.map((m) => m.kind)).toEqual(["original", "reinforcement", "annulment"]);
    expect(await auditCount("commercial_commitment_registered")).toBeGreaterThanOrEqual(1);
    expect(await auditCount("commercial_commitment_adjusted")).toBeGreaterThanOrEqual(2);
  });

  it("faturamento: competência na vigência, retenções e líquido do servidor, uma nota ativa por competência, saldo do empenho, concorrência", async () => {
    const a = await admin("adminA");
    const { contractId } = await activeContract("inv");
    const cid = (await a.controlCenter.finance.commitments.create({ contractId, commitmentNumber: "NE-INV", issuedOn: "2026-01-05", originalReais: "65.000,00", idempotencyKey: key("cm") })).commitmentId;
    const base = { commitmentId: cid, invoiceNumber: `NF-1-${stamp}`, issuedOn: "2026-02-02", dueOn: "2026-03-02", grossReais: "10.000,00", ...NO_W };
    await expect(a.controlCenter.finance.invoices.create({ ...base, competence: "2025-12", idempotencyKey: key("in") })).rejects.toMatchObject({ code: "BAD_REQUEST" }); // antes da vigência
    await expect(a.controlCenter.finance.invoices.create({ ...base, competence: "2099-01", idempotencyKey: key("in") })).rejects.toMatchObject({ code: "BAD_REQUEST" }); // futura
    await expect(a.controlCenter.finance.invoices.create({ ...base, competence: "2026-01", issReais: "10.000,01", idempotencyKey: key("in") })).rejects.toMatchObject({ code: "BAD_REQUEST" }); // retenção > bruto
    await expect(a.controlCenter.finance.invoices.create({ ...base, competence: "2026-01", dueOn: "2026-01-01", idempotencyKey: key("in") })).rejects.toMatchObject({ code: "BAD_REQUEST" }); // vence antes de emitir

    const k1 = key("in");
    const inv1 = await a.controlCenter.finance.invoices.create({ ...base, competence: "2026-01", issReais: "200,00", irrfReais: "150,00", inssReais: "1.100,00", idempotencyKey: k1 });
    expect(inv1.replayed).toBe(false);
    const [r1] = await q("SELECT gross_cents, iss_cents, irrf_cents, inss_cents, net_cents, active_competence_key FROM commercial_invoices WHERE id = ?", [inv1.invoiceId]);
    expect({ g: Number(r1.gross_cents), n: Number(r1.net_cents), k: r1.active_competence_key }).toEqual({ g: 1_000_000, n: 855_000, k: `${contractId}:2026-01` });
    expect(await a.controlCenter.finance.invoices.create({ ...base, competence: "2026-01", issReais: "200,00", irrfReais: "150,00", inssReais: "1.100,00", idempotencyKey: k1 }))
      .toMatchObject({ replayed: true, invoiceId: inv1.invoiceId });
    await expect(a.controlCenter.finance.invoices.create({ ...base, competence: "2026-01", invoiceNumber: `NF-1b-${stamp}`, idempotencyKey: key("in") })).rejects.toMatchObject({ code: "CONFLICT" }); // competência já faturada
    await expect(a.controlCenter.finance.invoices.create({ ...base, competence: "2026-02", idempotencyKey: key("in") })).rejects.toMatchObject({ code: "CONFLICT" }); // número repetido
    await expect(a.controlCenter.finance.invoices.create({ ...base, competence: "2026-02", invoiceNumber: `NF-big-${stamp}`, grossReais: "55.000,01", idempotencyKey: key("in") })).rejects.toMatchObject({ code: "BAD_REQUEST" }); // acima do saldo

    // Concorrência: mesma competência com chaves diferentes ⇒ exatamente uma nota ativa.
    const sameComp = await Promise.allSettled([0, 1, 2].map((i) => a.controlCenter.finance.invoices.create({ ...base, competence: "2026-02", invoiceNumber: `NF-2-${i}-${stamp}`, idempotencyKey: key("in") })));
    expect(sameComp.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(Number((await q("SELECT COUNT(*) n FROM commercial_invoices WHERE contract_id = ? AND competence = '2026-02' AND status = 'issued'", [contractId]))[0].n)).toBe(1);
    // Concorrência: competências diferentes cuja soma supera o saldo (disponível 45.000,00) ⇒ só uma passa.
    const overBalance = await Promise.allSettled(["2026-03", "2026-04"].map((comp, i) => a.controlCenter.finance.invoices.create({ ...base, competence: comp, invoiceNumber: `NF-3-${i}-${stamp}`, grossReais: "30.000,00", idempotencyKey: key("in") })));
    expect(overBalance.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const view = await a.controlCenter.finance.contracts.get({ contractId });
    expect(view.commitments[0].balance).toEqual({ committedCents: 6_500_000, billedCents: 5_000_000, availableCents: 1_500_000 });
    // Anulação limitada ao disponível (empenhado − faturado).
    await expect(a.controlCenter.finance.commitments.adjust({ commitmentId: cid, kind: "annulment", amountReais: "15.000,01", occurredOn: "2026-04-01", reason: "teste de limite", idempotencyKey: key("mv") }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(view.totals).toMatchObject({ billedGrossCents: 5_000_000, receivedCents: 0 });
    expect(await auditCount("commercial_invoice_registered")).toBeGreaterThanOrEqual(3);
  });

  it("recebimentos e cancelamento: limite do líquido, estorno justificado, cancelamento só sem recebimento (CAS), refaturamento", async () => {
    const a = await admin("adminA");
    const { contractId } = await activeContract("rcv");
    const cid = (await a.controlCenter.finance.commitments.create({ contractId, commitmentNumber: "NE-RCV", issuedOn: "2026-01-05", originalReais: "30.000,00", idempotencyKey: key("cm") })).commitmentId;
    const inv = await a.controlCenter.finance.invoices.create({ commitmentId: cid, competence: "2026-05", invoiceNumber: `NF-R-${stamp}`, issuedOn: "2026-06-01", dueOn: "2026-06-30", grossReais: "10.000,00", ...NO_W, issReais: "500,00", idempotencyKey: key("in") });
    // Líquido = 9.500,00.
    await expect(a.controlCenter.finance.receipts.create({ invoiceId: inv.invoiceId, receivedOn: "2026-05-30", amountReais: "1,00", idempotencyKey: key("rc") })).rejects.toMatchObject({ code: "BAD_REQUEST" }); // antes da emissão
    await expect(a.controlCenter.finance.receipts.create({ invoiceId: inv.invoiceId, receivedOn: "2026-07-01", amountReais: "9.500,01", idempotencyKey: key("rc") })).rejects.toMatchObject({ code: "BAD_REQUEST" }); // acima do líquido
    const rk = key("rc");
    const rc1 = await a.controlCenter.finance.receipts.create({ invoiceId: inv.invoiceId, receivedOn: "2026-07-01", amountReais: "4.000,00", reference: "OB sintética 1", idempotencyKey: rk });
    expect(await a.controlCenter.finance.receipts.create({ invoiceId: inv.invoiceId, receivedOn: "2026-07-01", amountReais: "4.000,00", reference: "OB sintética 1", idempotencyKey: rk })).toMatchObject({ replayed: true, receiptId: rc1.receiptId });
    let v = await a.controlCenter.finance.contracts.get({ contractId });
    expect(v.invoices[0]).toMatchObject({ paymentState: "overdue", receivedCents: 400_000, outstandingCents: 550_000 }); // venceu em 30/06/2026
    // Concorrência no limite do líquido: 2 × 5.500,00 com saldo de 5.500,00 ⇒ só um.
    const conc = await Promise.allSettled([0, 1].map(() => a.controlCenter.finance.receipts.create({ invoiceId: inv.invoiceId, receivedOn: "2026-07-02", amountReais: "5.500,00", idempotencyKey: key("rc") })));
    expect(conc.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    v = await a.controlCenter.finance.contracts.get({ contractId });
    expect(v.invoices[0]).toMatchObject({ paymentState: "paid", outstandingCents: 0 });

    // Cancelamento com recebimento confirmado ⇒ recusado; estorno justificado; CAS; refaturamento da competência.
    await expect(a.controlCenter.finance.invoices.cancel({ id: inv.invoiceId, reason: "nota emitida com erro", expectedRowVersion: 0 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(a.controlCenter.finance.receipts.reverse({ id: rc1.receiptId, reason: "x" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    for (const r of v.invoices[0].receipts.filter((x) => x.status === "confirmed")) await a.controlCenter.finance.receipts.reverse({ id: r.id, reason: "crédito devolvido (sintético)" });
    await expect(a.controlCenter.finance.receipts.reverse({ id: rc1.receiptId, reason: "de novo, sintético" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(a.controlCenter.finance.invoices.cancel({ id: inv.invoiceId, reason: "nota emitida com erro", expectedRowVersion: 7 })).rejects.toMatchObject({ code: "CONFLICT" });
    await a.controlCenter.finance.invoices.cancel({ id: inv.invoiceId, reason: "nota emitida com erro", expectedRowVersion: 0 });
    await expect(a.controlCenter.finance.receipts.create({ invoiceId: inv.invoiceId, receivedOn: "2026-07-03", amountReais: "1,00", idempotencyKey: key("rc") })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    const [cancelled] = await q("SELECT status, active_competence_key, active_invoice_number_key, status_reason FROM commercial_invoices WHERE id = ?", [inv.invoiceId]);
    expect(cancelled).toMatchObject({ status: "cancelled", active_competence_key: null, active_invoice_number_key: null, status_reason: "nota emitida com erro" });
    // Correção de digitação: cancelado o registro, a MESMA nota real (mesmo número) é registrada de novo com os valores certos.
    // Retry concorrente com a MESMA chave ⇒ um registro só (o outro pedido vira replay, nunca erro de negócio).
    const reKey = key("in");
    const reInput = { commitmentId: cid, competence: "2026-05", invoiceNumber: `NF-R-${stamp}`, issuedOn: "2026-06-02", grossReais: "10.000,00", ...NO_W, idempotencyKey: reKey };
    const reBoth = await Promise.all([0, 1].map(() => a.controlCenter.finance.invoices.create(reInput)));
    expect(new Set(reBoth.map((r) => r.invoiceId)).size).toBe(1);
    expect(reBoth.map((r) => r.replayed).sort()).toEqual([false, true]);
    const re = reBoth[0];
    expect(Number((await q("SELECT COUNT(*) n FROM commercial_invoices WHERE invoice_number = ?", [`NF-R-${stamp}`]))[0].n)).toBe(2); // cancelada + ativa
    const rcKey = key("rc");
    const rcBoth = await Promise.all([0, 1].map(() => a.controlCenter.finance.receipts.create({ invoiceId: re.invoiceId, receivedOn: "2026-07-05", amountReais: "100,00", idempotencyKey: rcKey })));
    expect(new Set(rcBoth.map((r) => r.receiptId)).size).toBe(1);
    expect(rcBoth.map((r) => r.replayed).sort()).toEqual([false, true]);
    v = await a.controlCenter.finance.contracts.get({ contractId });
    expect(v.invoices.map((i) => i.status).sort()).toEqual(["cancelled", "issued"]);
    expect(v.commitments[0].balance.billedCents).toBe(1_000_000); // a nota cancelada devolveu o saldo
    expect(v.invoices.find((i) => i.id === re.invoiceId)?.paymentState).toBe("partially_paid");
    // Nada é apagado: os recebimentos estornados continuam no histórico.
    expect(Number((await q("SELECT COUNT(*) n FROM commercial_receipts WHERE invoice_id = ? AND status = 'reversed'", [inv.invoiceId]))[0].n)).toBe(2);
    const list = await a.controlCenter.finance.contracts.list();
    expect(list.find((c) => c.id === contractId)).toMatchObject({ committedCents: 3_000_000, billedGrossCents: 1_000_000, billedNetCents: 1_000_000, receivedCents: 10_000, outstandingCents: 990_000 });
    expect(list.some((c) => c.status === "draft")).toBe(false);
  });

  it("auditoria fail-closed e anexos financeiros governados", async () => {
    const a = await admin("adminA");
    const { clientId, contractId } = await activeContract("aud");
    const cid = (await a.controlCenter.finance.commitments.create({ contractId, commitmentNumber: "NE-AUD", issuedOn: "2026-01-05", originalReais: "10.000,00", idempotencyKey: key("cm") })).commitmentId;
    const broken = await admin("adminA", AUDIT_BREAKING_IP);
    const before = Number((await q("SELECT COUNT(*) n FROM commercial_invoices WHERE contract_id = ?", [contractId]))[0].n);
    await expect(broken.controlCenter.finance.invoices.create({ commitmentId: cid, competence: "2026-01", invoiceNumber: `NF-A-${stamp}`, issuedOn: "2026-02-01", grossReais: "1.000,00", ...NO_W, idempotencyKey: key("in") }))
      .rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    await expect(broken.controlCenter.finance.commitments.adjust({ commitmentId: cid, kind: "reinforcement", amountReais: "1,00", occurredOn: "2026-02-01", idempotencyKey: key("mv") }))
      .rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(Number((await q("SELECT COUNT(*) n FROM commercial_invoices WHERE contract_id = ?", [contractId]))[0].n)).toBe(before);
    expect(Number((await q("SELECT COUNT(*) n FROM commercial_commitment_movements WHERE commitment_id = ?", [cid]))[0].n)).toBe(1);

    const f = await a.controlCenter.files.upload({ entityType: "commercial_commitment", entityId: cid, fileName: "nota de empenho.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: key("f") });
    const [fr] = await q("SELECT file_key, client_id FROM commercial_files WHERE id = ?", [f.file.id]);
    expect(String(fr.file_key).startsWith(`commercial/${clientId}/commercial_commitment/${cid}/`)).toBe(true);
    expect(Number(fr.client_id)).toBe(clientId); // cliente derivado do registro no banco, não do pedido
    expect((await a.controlCenter.finance.contracts.get({ contractId })).commitments[0].files).toHaveLength(1);
    await expect(a.controlCenter.files.upload({ entityType: "commercial_invoice", entityId: 999_999_999, fileName: "x.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: key("f") }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("modo governado (somente neste banco descartável): financeiro exige finance.manage", async () => {
    const a = await admin("adminA");
    const { contractId } = await activeContract("gov");
    const cid = (await a.controlCenter.finance.commitments.create({ contractId, commitmentNumber: "NE-GOV", issuedOn: "2026-01-05", originalReais: "1.000,00", idempotencyKey: key("cm") })).commitmentId;
    const { bootstrapPlatformOwner } = await import("../../db/platformAuthority");
    expect(await bootstrapPlatformOwner({ email: `a3fin-adminA-${stamp}@teste.local`, correlationId: "t-a3fin", acknowledgedAffectedAdmins: ((await bootstrapPlatformOwner({ email: `a3fin-adminA-${stamp}@teste.local`, correlationId: "t-a3fin", dryRun: true })) as { affected?: unknown[] }).affected?.length ?? 0 })).toMatchObject({ kind: "ok", userId: users.adminA });
    await a.controlCenter.staff.grant({ userId: users.adminB, capability: "commercial.manage", reason: "delegação sintética" });
    const b = await admin("adminB");
    await expect(b.controlCenter.finance.contracts.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(b.controlCenter.finance.contracts.get({ contractId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(b.controlCenter.finance.commitments.adjust({ commitmentId: cid, kind: "reinforcement", amountReais: "1,00", occurredOn: "2026-02-01", idempotencyKey: key("mv") })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(b.controlCenter.files.upload({ entityType: "commercial_commitment", entityId: cid, fileName: "x.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: key("f") }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await (await admin("adminB")).controlCenter.contracts.list({ clientId: clientIds[clientIds.length - 1] })).toHaveLength(1); // comercial continua liberado
    await a.controlCenter.staff.grant({ userId: users.adminB, capability: "finance.manage", reason: "delegação financeira sintética" });
    const b2 = await admin("adminB");
    expect((await b2.controlCenter.finance.contracts.get({ contractId })).commitments).toHaveLength(1);
    await b2.controlCenter.finance.commitments.adjust({ commitmentId: cid, kind: "reinforcement", amountReais: "1,00", occurredOn: "2026-02-01", idempotencyKey: key("mv") });
    await a.controlCenter.staff.revoke({ userId: users.adminB, capability: "finance.manage", reason: "fim da delegação sintética" });
    await expect((await admin("adminB")).controlCenter.finance.contracts.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
