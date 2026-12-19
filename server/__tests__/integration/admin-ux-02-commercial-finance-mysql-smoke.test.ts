/**
 * ADMIN-UX-02 — smoke contra MySQL REAL (DESCARTÁVEL). Só roda com DATABASE_URL. Dados 100% sintéticos (usuários
 * `aux02-*@teste.local`, clientes comerciais sem organização). Storage simulado em memória; consulta de CNPJ sem rede
 * (fetch global substituído). Admins pré-existentes do banco descartável são rebaixados e restaurados (modo governado).
 * Nunca apontar para banco real. Rodar com `--no-file-parallelism`.
 *
 * Cobre:
 *  - UX-20: cenário de referência (empenhado 10.503,50; saldo 9.003,00; bruto 1.500,50; retenções 52,52; líquido 1.447,98;
 *    recebido 0; a receber 1.447,98; vencido 0) na página do contrato, na carteira e no painel do Owner; vários contratos,
 *    nota cancelada e recebimento estornado fora dos totais; vencido pela mesma regra da página do contrato.
 *  - UX-09/UX-10: módulos ofertados persistidos (catálogo canônico) e valor global do servidor; proposta legada sem módulos.
 *  - UX-11: PDF não altera situação/versão da proposta nem grava auditoria; arquivo PDF válido.
 *  - UX-06: consulta de CNPJ não grava nada, exige capacidade comercial e não chama a rede com CNPJ inválido.
 *  - UX-07: rótulo "Prospecção" servido pelo catálogo; valor persistido continua `prospect`.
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
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n% ux02 sintetico\n"), Buffer.alloc(256, 0x20)]);
const b64 = (b: Buffer) => b.toString("base64");
const NO_W = { issReais: "", irrfReais: "", inssReais: "", csrfReais: "", otherWithholdingReais: "" };

describe.skipIf(!DB)("ADMIN-UX-02 — comercial e financeiro (MySQL real)", { timeout: 180000 }, () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const users: Record<string, number> = {};
  let preexistingAdmins: number[] = [];
  const clientIds: number[] = [];

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    const [admins] = await conn.query<mysql.RowDataPacket[]>("SELECT id FROM users WHERE role = 'admin'");
    preexistingAdmins = admins.map((r) => Number(r.id));
    if (preexistingAdmins.length) {
      await conn.query(`UPDATE users SET role = 'user' WHERE id IN (${preexistingAdmins.map(() => "?").join(",")})`, preexistingAdmins);
    }
    for (const [tag, role] of [["tenantUser", "user"], ["adminA", "admin"]] as const) {
      const [r] = await conn.execute<mysql.ResultSetHeader>(`INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, ?)`,
        [`aux02-${tag}-${stamp}`, `Sintético ${tag}`, `aux02-${tag}-${stamp}@teste.local`, role]);
      users[tag] = r.insertId;
    }
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (!conn) return;
    const del = async (sql: string, p: unknown[]) => { await conn.execute(sql, p).catch(() => {}); };
    const ids = Object.values(users);
    const ph = (a: unknown[]) => a.map(() => "?").join(",");
    if (clientIds.length) {
      for (const t of ["commercial_receipts", "commercial_invoices", "commercial_commitment_movements", "commercial_commitments", "commercial_files", "commercial_contracts", "commercial_proposals"]) {
        await del(`DELETE FROM ${t} WHERE client_id IN (${ph(clientIds)})`, clientIds);
      }
    }
    await del(`DELETE FROM commercial_clients WHERE created_by_user_id IN (${ph(ids)})`, ids);
    await del(`DELETE FROM audit_logs WHERE adminId IN (${ph(ids)})`, ids);
    await del(`DELETE FROM users WHERE id IN (${ph(ids)})`, ids);
    if (preexistingAdmins.length) await conn.query(`UPDATE users SET role = 'admin' WHERE id IN (${ph(preexistingAdmins)})`, preexistingAdmins);
    await conn.end();
  });

  async function makeCaller(userId: number, role: "user" | "admin") {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role, name: `Sintético ${userId}`, email: `u${userId}@teste.local` },
      req: { headers: {}, ip: "127.0.0.1" },
      res: {},
      correlationId: `test-aux02-${userId}-${Math.random().toString(36).slice(2, 8)}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  const q = async (sql: string, p: unknown[] = []) => (await conn.execute<mysql.RowDataPacket[]>(sql, p))[0];
  const key = (tag: string) => `aux02-${tag}-${stamp}-${Math.random().toString(36).slice(2, 10)}`;
  const admin = () => makeCaller(users.adminA, "admin");

  async function activeContract(tag: string, clientId?: number) {
    const a = await admin();
    const cid = clientId ?? (await a.controlCenter.clients.create({ legalName: `Cliente SINTÉTICO UX-02 ${tag} ${stamp}`, idempotencyKey: key(`cl-${tag}`) })).client.id;
    if (!clientIds.includes(cid)) clientIds.push(cid);
    const c = (await a.controlCenter.contracts.create({
      clientId: cid, contractNumber: `UX02-${tag}-${stamp}`, object: "Licenciamento sintético", signedOn: "2025-12-20", startsOn: "2026-01-01",
      endsOn: "2027-12-31", totalReais: "18.006,00", monthlyReais: "1.500,50", idempotencyKey: key(`ct-${tag}`),
    })).contract;
    await a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c.id, fileName: "assinado.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: key("sig") });
    await a.controlCenter.contracts.activate({ id: c.id, expectedRowVersion: c.rowVersion });
    return { clientId: cid, contractId: c.id };
  }

  it("UX-20: cenário de referência — contrato, carteira e painel com bruto, retenções e líquido coerentes", async () => {
    const a = await admin();
    const { contractId } = await activeContract("ref");
    const cm = await a.controlCenter.finance.commitments.create({ contractId, commitmentNumber: `NE-REF-${stamp}`, issuedOn: "2026-11-02", originalReais: "10.503,50", idempotencyKey: key("cm") });
    await a.controlCenter.finance.invoices.create({
      commitmentId: cm.commitmentId, competence: "2026-11", invoiceNumber: `NF-REF-${stamp}`, issuedOn: "2026-11-30", dueOn: "2099-01-10",
      grossReais: "1.500,50", ...NO_W, issReais: "30,01", irrfReais: "22,51", idempotencyKey: key("in"),
    });

    const fin = await a.controlCenter.finance.contracts.get({ contractId });
    expect(fin.totals).toEqual({
      committedCents: 1_050_350, availableCents: 900_300, billedGrossCents: 150_050, billedWithheldCents: 5_252,
      billedNetCents: 144_798, receivedCents: 0, outstandingCents: 144_798, overdueCents: 0,
    });

    const row = (await a.controlCenter.finance.contracts.list()).find((r) => r.id === contractId)!;
    expect(row).toMatchObject({
      committedCents: 1_050_350, availableCents: 900_300, billedGrossCents: 150_050, billedWithheldCents: 5_252,
      billedNetCents: 144_798, receivedCents: 0, outstandingCents: 144_798, overdueCents: 0,
    });

    const dash = await a.controlCenter.dashboard.finance();
    expect(dash.receivables.billedWithheldCents).toBe(dash.receivables.billedGrossCents - dash.receivables.billedNetCents);
    expect(dash.receivables.billedGrossCents).toBeGreaterThanOrEqual(150_050);
    expect(dash.receivables.outstandingCents).toBe(dash.receivables.billedNetCents - dash.receivables.receivedCents);
  });

  it("UX-20: vários contratos; nota cancelada e recebimento estornado ficam fora; vencido pela regra da página do contrato", async () => {
    const a = await admin();
    const { contractId } = await activeContract("multi");
    const cm = (await a.controlCenter.finance.commitments.create({ contractId, commitmentNumber: `NE-M-${stamp}`, issuedOn: "2026-09-01", originalReais: "10.000,00", idempotencyKey: key("cm") })).commitmentId;
    // Nota vencida (vencimento passado), parcialmente recebida, com um recebimento estornado.
    const overdue = await a.controlCenter.finance.invoices.create({
      commitmentId: cm, competence: "2026-09", invoiceNumber: `NF-OV-${stamp}`, issuedOn: "2026-09-30", dueOn: "2026-10-15",
      grossReais: "1.000,00", ...NO_W, issReais: "50,00", idempotencyKey: key("in"),
    });
    const rcOk = await a.controlCenter.finance.receipts.create({ invoiceId: overdue.invoiceId, receivedOn: "2026-10-20", amountReais: "100,00", reference: "OB sintética parcial", idempotencyKey: key("rc") });
    const rcRev = await a.controlCenter.finance.receipts.create({ invoiceId: overdue.invoiceId, receivedOn: "2026-10-21", amountReais: "200,00", reference: "OB sintética estornada", idempotencyKey: key("rc") });
    await a.controlCenter.finance.receipts.reverse({ id: rcRev.receiptId, reason: "Estorno sintético de teste" });
    await expect(a.controlCenter.finance.receipts.reverse({ id: rcRev.receiptId, reason: "Estorno repetido" })).rejects.toBeTruthy();
    expect(rcOk.receiptId).toBeGreaterThan(0);
    // Nota cancelada (sem recebimento) e a substituta da mesma competência.
    const toCancel = await a.controlCenter.finance.invoices.create({
      commitmentId: cm, competence: "2026-10", invoiceNumber: `NF-CA-${stamp}`, issuedOn: "2026-10-31", dueOn: "2099-12-01",
      grossReais: "700,00", ...NO_W, idempotencyKey: key("in"),
    });
    const [inv] = await q("SELECT row_version FROM commercial_invoices WHERE id = ?", [toCancel.invoiceId]);
    await a.controlCenter.finance.invoices.cancel({ id: toCancel.invoiceId, reason: "Cancelamento sintético", expectedRowVersion: Number(inv.row_version) });
    await a.controlCenter.finance.invoices.create({
      commitmentId: cm, competence: "2026-10", invoiceNumber: `NF-SUB-${stamp}`, issuedOn: "2026-10-31", dueOn: "2099-12-01",
      grossReais: "600,00", ...NO_W, irrfReais: "9,00", idempotencyKey: key("in"),
    });

    const fin = await a.controlCenter.finance.contracts.get({ contractId });
    // bruto = 1.000 + 600 (cancelada fora); retenções = 50 + 9; líquido = 950 + 591; recebido = 100 (estorno fora).
    expect(fin.totals).toEqual({
      committedCents: 1_000_000, availableCents: 1_000_000 - 160_000, billedGrossCents: 160_000, billedWithheldCents: 5_900,
      billedNetCents: 154_100, receivedCents: 10_000, outstandingCents: 144_100, overdueCents: 85_000,
    });
    const cancelled = fin.invoices.find((i) => i.id === toCancel.invoiceId)!;
    expect(cancelled).toMatchObject({ status: "cancelled", paymentState: "cancelled", outstandingCents: 0, statusReason: "Cancelamento sintético" });
    const ov = fin.invoices.find((i) => i.id === overdue.invoiceId)!;
    expect(ov.receipts.map((r) => r.status).sort()).toEqual(["confirmed", "reversed"]);

    const rows = await a.controlCenter.finance.contracts.list();
    const row = rows.find((r) => r.id === contractId)!;
    expect(row).toMatchObject({
      billedGrossCents: fin.totals.billedGrossCents, billedWithheldCents: fin.totals.billedWithheldCents, billedNetCents: fin.totals.billedNetCents,
      receivedCents: fin.totals.receivedCents, outstandingCents: fin.totals.outstandingCents, overdueCents: fin.totals.overdueCents,
      availableCents: fin.totals.availableCents,
    });
    for (const r of rows) expect(r.billedWithheldCents).toBe(r.billedGrossCents - r.billedNetCents);
  });

  it("UX-09/UX-10/UX-11: módulos persistidos, valor global do servidor, PDF somente leitura", async () => {
    const a = await admin();
    const client = (await a.controlCenter.clients.create({ legalName: `Prefeitura SINTÉTICA UX-02 ${stamp}`, uf: "PR", municipio: "Curitiba", idempotencyKey: key("cl") })).client;
    clientIds.push(client.id);
    expect(client.commercialStatus).toBe("prospect");
    expect((await a.controlCenter.clients.statuses()).labels.prospect).toBe("Prospecção");

    const created = await a.controlCenter.proposals.create({
      clientId: client.id, title: "Licenciamento sintético", scope: "Escopo complementar sintético", modules: ["processo_licitatorio", "contratos"],
      amountReais: "1.500,50", billingPeriod: "monthly", termMonths: 12, validUntil: null, idempotencyKey: key("pr"),
    });
    expect(created.proposal.modules).toEqual(["contratos", "processo_licitatorio"]);
    expect(created.proposal.globalCents).toBe(1_800_600);
    await expect(a.controlCenter.proposals.create({
      clientId: client.id, title: "Módulo inexistente", modules: ["modulo_inventado"], amountReais: "1,00", billingPeriod: "one_time", idempotencyKey: key("pr"),
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const annual = await a.controlCenter.proposals.create({
      clientId: client.id, title: "Anual 18 meses", amountReais: "12.000,00", billingPeriod: "annual", termMonths: 18, idempotencyKey: key("pr"),
    });
    expect(annual.proposal.globalCents).toBeNull();
    expect(annual.proposal.modules).toEqual([]);

    const sent = await a.controlCenter.proposals.transition({ id: created.proposal.id, to: "sent", expectedRowVersion: created.proposal.rowVersion });
    const before = (await q("SELECT status, row_version FROM commercial_proposals WHERE id = ?", [created.proposal.id]))[0];
    const auditBefore = Number((await q("SELECT COUNT(*) n FROM audit_logs WHERE adminId = ?", [users.adminA]))[0].n);
    const pdf = await a.controlCenter.proposals.pdf({ id: created.proposal.id });
    expect(pdf.mimeType).toBe("application/pdf");
    expect(pdf.fileName).toBe(`proposta-comercial-${created.proposal.sequenceNo}.pdf`);
    expect(Buffer.from(pdf.base64, "base64").subarray(0, 5).toString()).toBe("%PDF-");
    const after = (await q("SELECT status, row_version FROM commercial_proposals WHERE id = ?", [created.proposal.id]))[0];
    expect(after).toEqual(before);
    expect(after.status).toBe("sent");
    expect(sent?.status).toBe("sent");
    expect(Number((await q("SELECT COUNT(*) n FROM audit_logs WHERE adminId = ?", [users.adminA]))[0].n)).toBe(auditBefore);
    // Sem licença/organização: o cliente segue sem organização vinculada.
    expect((await q("SELECT organization_id FROM commercial_clients WHERE id = ?", [client.id]))[0].organization_id).toBeNull();

    const tenant = await makeCaller(users.tenantUser, "user");
    await expect(tenant.controlCenter.proposals.pdf({ id: created.proposal.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("UX-06: consulta de CNPJ não grava nada, exige capacidade comercial e não chama a rede com CNPJ inválido", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      cnpj: "11222333000181", razao_social: "EMPRESA SINTETICA LTDA", nome_fantasia: "SINTETICA", descricao_situacao_cadastral: "ATIVA",
      uf: "PR", municipio: "CURITIBA", qsa: [{ nome_socio: "PESSOA SINTETICA" }], email: "contato@sintetica.test", ddd_telefone_1: "4100000000",
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const a = await admin();
    const clientsBefore = Number((await q("SELECT COUNT(*) n FROM commercial_clients"))[0].n);
    const res = await a.controlCenter.clients.lookupCnpj({ cnpj: "11.222.333/0001-81" });
    expect(res).toMatchObject({ status: "found", data: { legalName: "EMPRESA SINTETICA LTDA", uf: "PR", municipio: "Curitiba", municipioMatchesIbge: true } });
    expect(JSON.stringify(res)).not.toMatch(/PESSOA SINTETICA|contato@sintetica|4100000000/);
    expect(Number((await q("SELECT COUNT(*) n FROM commercial_clients"))[0].n)).toBe(clientsBefore);
    fetchMock.mockClear();
    expect(await a.controlCenter.clients.lookupCnpj({ cnpj: "11.222.333/0001-00" })).toMatchObject({ status: "invalid" });
    expect(fetchMock).not.toHaveBeenCalled();
    const tenant = await makeCaller(users.tenantUser, "user");
    await expect(tenant.controlCenter.clients.lookupCnpj({ cnpj: "11222333000181" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
