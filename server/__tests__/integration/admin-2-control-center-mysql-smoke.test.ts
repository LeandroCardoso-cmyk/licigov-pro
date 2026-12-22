/**
 * ADMIN-2 — Gestão comercial do LiciGov Control Center — smoke contra MySQL REAL (DESCARTÁVEL). Só roda com DATABASE_URL.
 *
 * Dados 100% sintéticos (usuários `a2cc-*@teste.local`, clientes comerciais sem organização, CNPJs de teste). O storage
 * é simulado em memória (nenhum S3 real). Para provar o modo governado, os administradores de plataforma PRÉ-EXISTENTES
 * no banco descartável são rebaixados temporariamente e as concessões criadas aqui são removidas no afterAll (o banco
 * volta ao modo de transição). Nunca apontar para banco real. Rodar ISOLADO ou com `--no-file-parallelism`.
 *
 * Cobre: CRM append-only e idempotente; propostas (valor explícito em centavos, sequência por cliente, CAS, edição só em
 * rascunho, transições, idempotência com hash do pedido, concorrência); contratos comerciais (a partir de proposta aceita,
 * 1 por proposta, ativação exige o contrato assinado, encerramento justificado, separados de `contracts`); arquivos e
 * documentos da empresa (chave do servidor, assinatura de bytes, SHA-256, replay, compensação do storage, versionamento
 * concorrente, arquivamento lógico, download assinado só de registro governado); auditoria fail-closed; legado desativado
 * sem escrita; capacidades no modo governado.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";
import { createHash } from "node:crypto";

const STORED = new Map<string, Buffer>();
const SIGNED: Array<{ key: string; ttl: number }> = [];
const DELETED: string[] = [];
const PUT_KEYS: string[] = [];
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { PUT_KEYS.push(key); STORED.set(key, Buffer.from(data as Buffer)); return { key, url: `https://bucket.example/${key}` }; },
  storageSignedUrl: async (key: string, ttl = 3600) => { SIGNED.push({ key, ttl }); return { key, url: `https://signed.example/${key}?X-Amz-Expires=${ttl}` }; },
  storageDelete: async (key: string) => { DELETED.push(key); STORED.delete(key); return { key, deleted: true }; },
  storageObjectStatus: async (key: string) => (STORED.has(key) ? "exists" : "missing"),
}));

const DB = process.env.DATABASE_URL;
/** `audit_logs.ipAddress` é VARCHAR(45): em modo estrito o INSERT da auditoria FALHA ⇒ prova do fail-closed. */
const AUDIT_BREAKING_IP = "x".repeat(60);
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n% contrato sintetico\n"), Buffer.alloc(256, 0x20)]);
const PDF2 = Buffer.concat([Buffer.from("%PDF-1.7\n% versao 2\n"), Buffer.alloc(256, 0x21)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const b64 = (b: Buffer) => b.toString("base64");
const LEGACY_DOC_TYPE = "alvara_funcionamento";

describe.skipIf(!DB)("ADMIN-2 — gestão comercial do Control Center (MySQL real)", { timeout: 120000 }, () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const users: Record<string, number> = {};
  let preexistingAdmins: number[] = [];
  const clientIds: number[] = [];
  const legacyDocIds: number[] = [];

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
    const insertUser = async (tag: string, role: "user" | "admin") => {
      const [r] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, ?)`,
        [`a2cc-${tag}-${stamp}`, `Sintético ${tag}`, `a2cc-${tag}-${stamp}@teste.local`, role],
      );
      users[tag] = r.insertId;
    };
    await insertUser("tenantUser", "user");
    await insertUser("adminA", "admin");
    await insertUser("adminB", "admin");
    // Documento LEGADO com chave livre apontando para objeto de outro domínio (o upload antigo aceitava qualquer chave).
    const [legacy] = await conn.execute<mysql.ResultSetHeader>(
      `INSERT INTO company_documents (type, name, fileUrl, fileKey, fileName, fileSize, mimeType, status, version, uploadedBy)
       VALUES (?, 'Alvará legado sintético', 'tasks/1/arquivo-de-tenant.pdf', 'tasks/1/arquivo-de-tenant.pdf', 'alvara.pdf', 10, 'application/pdf', 'valid', 1, ?)`,
      [LEGACY_DOC_TYPE, users.adminA],
    );
    legacyDocIds.push(legacy.insertId);
  });

  afterAll(async () => {
    if (!conn) return;
    const del = async (q: string, p: unknown[]) => { await conn.execute(q, p).catch(() => {}); };
    const ids = Object.values(users);
    const ph = (a: unknown[]) => a.map(() => "?").join(",");
    await del(`DELETE FROM platform_capability_grants WHERE user_id IN (${ph(ids)})`, ids);
    if (clientIds.length) {
      await del(`DELETE FROM commercial_files WHERE client_id IN (${ph(clientIds)})`, clientIds);
      await del(`DELETE FROM commercial_contracts WHERE client_id IN (${ph(clientIds)})`, clientIds);
      await del(`DELETE FROM commercial_proposals WHERE client_id IN (${ph(clientIds)})`, clientIds);
      await del(`DELETE FROM commercial_client_interactions WHERE client_id IN (${ph(clientIds)})`, clientIds);
    }
    await del(`DELETE FROM commercial_clients WHERE created_by_user_id IN (${ph(ids)})`, ids);
    await del(`DELETE FROM company_documents WHERE uploadedBy IN (${ph(ids)})`, ids);
    await del(`DELETE FROM audit_logs WHERE adminId IN (${ph(ids)})`, ids);
    await del(`DELETE FROM users WHERE id IN (${ph(ids)})`, ids);
    if (preexistingAdmins.length) {
      await conn.query(`UPDATE users SET role = 'admin' WHERE id IN (${ph(preexistingAdmins)})`, preexistingAdmins);
    }
    await conn.end();
  });

  async function makeCaller(userId: number, role: "user" | "admin", ip = "127.0.0.1") {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role, name: `Sintético ${userId}`, email: `u${userId}@teste.local` },
      req: { headers: {}, ip },
      res: {},
      correlationId: `test-a2cc-${userId}-${Math.random().toString(36).slice(2, 8)}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  const q = async (sql: string, p: unknown[] = []) => (await conn.execute<mysql.RowDataPacket[]>(sql, p))[0];
  const key = (tag: string) => `a2cc-${tag}-${stamp}-${Math.random().toString(36).slice(2, 10)}`;
  const admin = (tag: "adminA" | "adminB", ip?: string) => makeCaller(users[tag], "admin", ip);
  const auditCount = async (event: string) => Number((await q(`SELECT COUNT(*) n FROM audit_logs WHERE adminId IN (?, ?) AND details LIKE ?`, [users.adminA, users.adminB, `%"event":"${event}"%`]))[0].n);
  async function newClient(tag: string): Promise<number> {
    const a = await admin("adminA");
    const r = await a.controlCenter.clients.create({ legalName: `Cliente SINTÉTICO ADMIN-2 ${tag} ${stamp}`, idempotencyKey: key(`cl-${tag}`) });
    clientIds.push(r.client.id);
    return r.client.id;
  }

  describe("acesso", () => {
    it("usuário de órgão é recusado em todas as superfícies do ADMIN-2", async () => {
      const c = await makeCaller(users.tenantUser, "user");
      await expect(c.controlCenter.commercialCatalog()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(c.controlCenter.proposals.list({ clientId: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(c.controlCenter.companyDocuments.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(c.controlCenter.files.downloadUrl({ id: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
  });

  describe("relacionamento (CRM)", () => {
    it("registro append-only, idempotente, sem data futura; auditoria sem o texto livre", async () => {
      const clientId = await newClient("crm");
      const a = await admin("adminA");
      const k = key("cci");
      const input = { clientId, kind: "meeting" as const, occurredOn: "2026-11-20", summary: "Reunião de apresentação (sintética)", nextStep: "Enviar proposta", nextStepOn: "2026-12-20", idempotencyKey: k };
      const r1 = await a.controlCenter.interactions.create(input);
      expect(r1.replayed).toBe(false);
      expect((await a.controlCenter.interactions.create(input)).replayed).toBe(true);
      await expect(a.controlCenter.interactions.create({ ...input, summary: "outra coisa" })).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(a.controlCenter.interactions.create({ ...input, idempotencyKey: key("cci"), occurredOn: "2099-01-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(a.controlCenter.interactions.create({ ...input, idempotencyKey: key("cci"), nextStepOn: "2026-11-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(a.controlCenter.interactions.create({ ...input, idempotencyKey: key("cci"), clientId: 999999999 })).rejects.toMatchObject({ code: "NOT_FOUND" });
      const list = await a.controlCenter.interactions.list({ clientId });
      expect(list).toHaveLength(1);
      const [audit] = await q(`SELECT details FROM audit_logs WHERE adminId = ? AND details LIKE '%commercial_interaction_recorded%' AND details LIKE ?`, [users.adminA, `%"clientId":${clientId},%`]);
      expect(String(audit.details)).not.toContain("apresentação");
      expect(JSON.parse(String(audit.details))).toMatchObject({ kind: "meeting", hasNextStep: true, nextStepOn: "2026-12-20" });
    });
  });

  describe("propostas — valor explícito", () => {
    it("valor em reais vira centavos inteiros; sequência por cliente; edição só em rascunho com CAS", async () => {
      const clientId = await newClient("prop");
      const a = await admin("adminA");
      const p1 = (await a.controlCenter.proposals.create({ clientId, title: "Licença anual LiciGov", amountReais: "1.500,50", billingPeriod: "monthly", termMonths: 12, validUntil: "2099-12-31", modules: ["contratos", "processo_licitatorio"], idempotencyKey: key("p") })).proposal;
      expect(p1).toMatchObject({ sequenceNo: 1, amountCents: 150050, status: "draft", displayState: "draft", modules: ["contratos", "processo_licitatorio"] });
      const [row] = await q(`SELECT amount_cents FROM commercial_proposals WHERE id = ?`, [p1.id]);
      expect(Number(row.amount_cents)).toBe(150050);
      const big = (await a.controlCenter.proposals.create({ clientId, title: "Proposta acima do INT do empenho", amountReais: "21.474.836,48", billingPeriod: "one_time", idempotencyKey: key("p") })).proposal;
      expect(big).toMatchObject({ sequenceNo: 2, amountCents: 2147483648 });
      await expect(a.controlCenter.proposals.create({ clientId, title: "Inválida", amountReais: "10,505", billingPeriod: "monthly", idempotencyKey: key("p") })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(a.controlCenter.proposals.create({ clientId, title: "Inválida", amountReais: "0", billingPeriod: "monthly", idempotencyKey: key("p") })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(a.controlCenter.proposals.create({ clientId, title: "Módulo inexistente", amountReais: "10", billingPeriod: "monthly", modules: ["erp"], idempotencyKey: key("p") })).rejects.toMatchObject({ code: "BAD_REQUEST" });

      const edited = await a.controlCenter.proposals.update({ id: p1.id, expectedRowVersion: 0, amountReais: "1600" });
      expect(edited).toMatchObject({ amountCents: 160000, rowVersion: 1 });
      await expect(a.controlCenter.proposals.update({ id: p1.id, expectedRowVersion: 0, amountReais: "1700" })).rejects.toMatchObject({ code: "CONFLICT" });
      await a.controlCenter.proposals.transition({ id: p1.id, to: "sent", expectedRowVersion: 1 });
      await expect(a.controlCenter.proposals.update({ id: p1.id, expectedRowVersion: 2, amountReais: "1" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(a.controlCenter.proposals.transition({ id: p1.id, to: "rejected", expectedRowVersion: 2 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(a.controlCenter.proposals.transition({ id: big.id, to: "accepted", expectedRowVersion: 0 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      const accepted = await a.controlCenter.proposals.transition({ id: p1.id, to: "accepted", expectedRowVersion: 2 });
      expect(accepted).toMatchObject({ status: "accepted", displayState: "accepted" });
      expect(accepted!.sentAt).toBeTruthy();
      expect(accepted!.decidedAt).toBeTruthy();
      await expect(a.controlCenter.proposals.transition({ id: p1.id, to: "withdrawn", reason: "tentativa após aceite", expectedRowVersion: 3 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(await auditCount("commercial_proposal_status_changed")).toBeGreaterThanOrEqual(2);
    });

    it("idempotência com hash do pedido e sequência sem duplicidade sob concorrência", async () => {
      const clientId = await newClient("prop-conc");
      const a = await admin("adminA");
      const k = key("p-idem");
      const base = { clientId, title: "Proposta idempotente", amountReais: "100", billingPeriod: "annual" as const, idempotencyKey: k };
      const first = await a.controlCenter.proposals.create(base);
      const again = await a.controlCenter.proposals.create(base);
      expect(again).toMatchObject({ replayed: true, proposal: { id: first.proposal.id } });
      await expect(a.controlCenter.proposals.create({ ...base, amountReais: "200" })).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("diferente") });
      // 6 criações concorrentes (chaves distintas) no mesmo cliente: sequências 2..7, sem colisão.
      const res = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => a.controlCenter.proposals.create({ ...base, title: `Concorrente ${i}`, idempotencyKey: key(`p-c${i}`) })));
      expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(6);
      const seqs = (await q(`SELECT sequence_no s FROM commercial_proposals WHERE client_id = ? ORDER BY sequence_no`, [clientId])).map((r) => Number(r.s));
      expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7]);
      // A mesma chave disparada em paralelo ⇒ uma única proposta.
      const k2 = key("p-par");
      const par = await Promise.allSettled(Array.from({ length: 4 }, () => a.controlCenter.proposals.create({ ...base, title: "Paralela", idempotencyKey: k2 })));
      expect(par.every((r) => r.status === "fulfilled")).toBe(true);
      expect(Number((await q(`SELECT COUNT(*) n FROM commercial_proposals WHERE idempotency_key = ?`, [k2]))[0].n)).toBe(1);
    });

    it("auditoria fail-closed: falha da auditoria desfaz a criação", async () => {
      const clientId = await newClient("prop-audit");
      const broken = await admin("adminA", AUDIT_BREAKING_IP);
      await expect(broken.controlCenter.proposals.create({ clientId, title: "Não pode existir", amountReais: "10", billingPeriod: "monthly", idempotencyKey: key("p-fail") }))
        .rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
      expect(Number((await q(`SELECT COUNT(*) n FROM commercial_proposals WHERE client_id = ?`, [clientId]))[0].n)).toBe(0);
    });
  });

  describe("contratos comerciais e arquivos governados", () => {
    it("contrato a partir de proposta aceita (1 por proposta), ativação exige o assinado, encerramento justificado; nada em `contracts`", async () => {
      const clientId = await newClient("ctr");
      const otherClient = await newClient("ctr-other");
      const a = await admin("adminA");
      const prop = (await a.controlCenter.proposals.create({ clientId, title: "Proposta para contrato", amountReais: "1.000,00", billingPeriod: "monthly", termMonths: 12, idempotencyKey: key("pc") })).proposal;
      const draftProp = (await a.controlCenter.proposals.create({ clientId, title: "Ainda rascunho", amountReais: "10", billingPeriod: "monthly", idempotencyKey: key("pc") })).proposal;
      await a.controlCenter.proposals.transition({ id: prop.id, to: "sent", expectedRowVersion: 0 });
      await a.controlCenter.proposals.transition({ id: prop.id, to: "accepted", expectedRowVersion: 1 });
      const contractsBefore = Number((await q(`SELECT COUNT(*) n FROM contracts`))[0].n);

      const fields = { contractNumber: `CT-${stamp}`, object: "Licenciamento do LiciGov Pro (sintético)", totalReais: "12.000,00", monthlyReais: "1.000,00" };
      await expect(a.controlCenter.contracts.create({ ...fields, clientId, proposalId: draftProp.id, idempotencyKey: key("c") })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(a.controlCenter.contracts.create({ ...fields, clientId: otherClient, proposalId: prop.id, idempotencyKey: key("c") })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(a.controlCenter.contracts.create({ ...fields, monthlyReais: "13.000,00", clientId, idempotencyKey: key("c") })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      const ck = key("c");
      const c1 = (await a.controlCenter.contracts.create({ ...fields, clientId, proposalId: prop.id, idempotencyKey: ck })).contract;
      expect(c1).toMatchObject({ totalCents: 1200000, monthlyCents: 100000, status: "draft", proposalId: prop.id, files: [] });
      expect((await a.controlCenter.contracts.create({ ...fields, clientId, proposalId: prop.id, idempotencyKey: ck })).replayed).toBe(true);
      await expect(a.controlCenter.contracts.create({ ...fields, contractNumber: `CT2-${stamp}`, clientId, proposalId: prop.id, idempotencyKey: key("c") })).rejects.toMatchObject({ code: "CONFLICT" });
      await expect(a.controlCenter.contracts.create({ ...fields, clientId, idempotencyKey: key("c") })).rejects.toMatchObject({ code: "CONFLICT" }); // mesmo número no cliente
      expect(Number((await q(`SELECT COUNT(*) n FROM contracts`))[0].n)).toBe(contractsBefore);

      // Ativação sem datas / sem arquivo é recusada.
      await expect(a.controlCenter.contracts.activate({ id: c1.id, expectedRowVersion: 0 })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("assinatura") });
      const dated = await a.controlCenter.contracts.update({ id: c1.id, expectedRowVersion: 0, signedOn: "2026-11-30", startsOn: "2026-12-01", endsOn: "2027-11-30" });
      expect(dated).toMatchObject({ rowVersion: 1, endsOn: "2027-11-30" });
      await expect(a.controlCenter.contracts.update({ id: c1.id, expectedRowVersion: 1, endsOn: "2026-01-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(a.controlCenter.contracts.activate({ id: c1.id, expectedRowVersion: 1 })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("Anexe") });

      // Upload governado: tipo pelo conteúdo, chave do servidor, SHA-256, replay e conflito de chave.
      await expect(a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c1.id, fileName: "falso.pdf", mimeType: "application/pdf", fileBase64: b64(PNG), idempotencyKey: key("f") }))
        .rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c1.id, fileName: "../../x.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: key("f") }))
        .rejects.toMatchObject({ code: "BAD_REQUEST" }); // caminho no nome é recusado na entrada
      const fk = key("f");
      const up = await a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c1.id, fileName: "..contrato assinado (final)$.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: fk });
      expect(up).toMatchObject({ replayed: false, file: { fileSha256: sha(PDF), fileSize: PDF.length, mimeType: "application/pdf" } });
      expect(up.file).not.toHaveProperty("fileKey");
      const [frow] = await q(`SELECT file_key, file_name, client_id FROM commercial_files WHERE id = ?`, [up.file.id]);
      expect(String(frow.file_key).startsWith(`commercial/${clientId}/commercial_contract/${c1.id}/`)).toBe(true);
      expect(String(frow.file_name)).toBe("_contrato assinado _final__.pdf"); // sanitizado pela política existente (".." → "_")
      expect(Number(frow.client_id)).toBe(clientId);
      const putsBefore = PUT_KEYS.length;
      expect(await a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c1.id, fileName: "..contrato assinado (final)$.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: fk }))
        .toMatchObject({ replayed: true, file: { id: up.file.id } });
      // Replay exige o MESMO pedido: mesmo conteúdo com outro nome ⇒ conflito (não devolve o registro antigo como se fosse este).
      await expect(a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c1.id, fileName: "contrato.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: fk }))
        .rejects.toMatchObject({ code: "CONFLICT" });
      expect(PUT_KEYS.length).toBe(putsBefore); // replay/conflito não gravam objeto novo
      await expect(a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c1.id, fileName: "outro.pdf", mimeType: "application/pdf", fileBase64: b64(PDF2), idempotencyKey: fk }))
        .rejects.toMatchObject({ code: "CONFLICT" });

      // Download: URL assinada de curta duração, emissão auditada; objeto ausente ⇒ NOT_FOUND.
      const dl = await a.controlCenter.files.downloadUrl({ id: up.file.id });
      expect(dl.expiresInSeconds).toBe(300);
      expect(SIGNED.at(-1)).toEqual({ key: String(frow.file_key), ttl: 300 });
      expect(await auditCount("commercial_file_download_issued")).toBeGreaterThanOrEqual(1);

      const activated = await a.controlCenter.contracts.activate({ id: c1.id, expectedRowVersion: 1 });
      expect(activated).toMatchObject({ status: "active", rowVersion: 2 });
      expect(activated!.files).toHaveLength(1);
      // Contrato vigente não perde o único assinado; com uma segunda versão, arquivar a primeira é permitido.
      await expect(a.controlCenter.files.archive({ id: up.file.id, reason: "versão errada" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      const up2 = await a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c1.id, fileName: "contrato-v2.pdf", mimeType: "application/pdf", fileBase64: b64(PDF2), idempotencyKey: key("f") });
      expect(await a.controlCenter.files.archive({ id: up.file.id, reason: "substituído pela versão correta" })).toEqual({ changed: true });
      expect(await a.controlCenter.files.archive({ id: up.file.id, reason: "substituído pela versão correta" })).toEqual({ changed: false });
      expect(Number((await q(`SELECT COUNT(*) n FROM commercial_files WHERE id = ?`, [up.file.id]))[0].n)).toBe(1); // arquivamento lógico
      expect((await a.controlCenter.files.list({ entityType: "commercial_contract", entityId: c1.id })).map((f) => f.id)).toEqual([up2.file.id]);
      expect(await a.controlCenter.files.list({ entityType: "commercial_contract", entityId: c1.id, includeArchived: true })).toHaveLength(2);
      STORED.delete(String((await q(`SELECT file_key FROM commercial_files WHERE id = ?`, [up2.file.id]))[0].file_key));
      await expect(a.controlCenter.files.downloadUrl({ id: up2.file.id })).rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(a.controlCenter.contracts.update({ id: c1.id, expectedRowVersion: 2, object: "mudança indevida" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(a.controlCenter.contracts.terminate({ id: c1.id, reason: "x", expectedRowVersion: 2 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      const ended = await a.controlCenter.contracts.terminate({ id: c1.id, reason: "Encerramento sintético do teste", expectedRowVersion: 2 });
      expect(ended).toMatchObject({ status: "terminated", statusReason: "Encerramento sintético do teste" });
      await expect(a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c1.id, fileName: "x.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: key("f") }))
        .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      const [stAudit] = await q(`SELECT details FROM audit_logs WHERE adminId = ? AND details LIKE '%commercial_contract_status_changed%' AND details LIKE '%"to":"active"%' AND details LIKE ?`, [users.adminA, `%"contractId":${c1.id},%`]);
      expect(JSON.parse(String(stAudit.details))).toMatchObject({ from: "draft", to: "active", signedFiles: 1 });
    });

    it("falha da transação do registro remove o objeto recém-gravado (compensação) e nada é registrado", async () => {
      const clientId = await newClient("ctr-comp");
      const a = await admin("adminA");
      const c = (await a.controlCenter.contracts.create({ clientId, contractNumber: `CP-${stamp}`, object: "Contrato para compensação", totalReais: "100", idempotencyKey: key("c") })).contract;
      const broken = await admin("adminA", AUDIT_BREAKING_IP);
      const putsBefore = PUT_KEYS.length;
      await expect(broken.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c.id, fileName: "c.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: key("f") }))
        .rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
      expect(PUT_KEYS.length).toBe(putsBefore + 1);
      const orphan = PUT_KEYS.at(-1)!;
      expect(DELETED).toContain(orphan);
      expect(STORED.has(orphan)).toBe(false);
      expect(Number((await q(`SELECT COUNT(*) n FROM commercial_files WHERE entity_id = ? AND entity_type = 'commercial_contract'`, [c.id]))[0].n)).toBe(0);
    });
  });

  describe("documentos da empresa", () => {
    it("upload governado com versão por tipo, validade calculada, arquivamento lógico e download só do governado", async () => {
      const a = await admin("adminA");
      const type = "certidao_fgts" as const;
      const up1 = await a.controlCenter.companyDocuments.upload({ type, name: "CRF FGTS", validUntil: "2099-01-31", fileName: "crf.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: key("cd") });
      expect(up1.document).toMatchObject({ type, governed: true, validity: "valid", validUntil: "2099-01-31", fileSha256: sha(PDF) });
      const v1 = up1.document.version;
      const [r1] = await q(`SELECT fileKey, fileUrl, version_key, previousVersionId FROM company_documents WHERE id = ?`, [up1.document.id]);
      expect(String(r1.fileKey).startsWith(`company-documents/${type}/`)).toBe(true);
      expect(r1.fileUrl).toBe(r1.fileKey); // chave interna, nunca URL pública
      expect(r1.version_key).toBe(`${type}:${v1}`);
      const up2 = await a.controlCenter.companyDocuments.upload({ type, name: "CRF FGTS", validUntil: "2020-01-31", fileName: "crf2.pdf", mimeType: "application/pdf", fileBase64: b64(PDF2), idempotencyKey: key("cd") });
      expect(up2.document).toMatchObject({ version: v1 + 1, previousVersionId: up1.document.id, validity: "expired" });
      // Concorrência: 4 envios simultâneos do mesmo tipo ⇒ versões distintas e consecutivas (UNIQUE version_key).
      const conc = await Promise.allSettled(Array.from({ length: 4 }, (_, i) => a.controlCenter.companyDocuments.upload({
        type, name: `CRF concorrente ${i}`, fileName: `c${i}.pdf`, mimeType: "application/pdf", fileBase64: b64(Buffer.concat([PDF, Buffer.from(String(i))])), idempotencyKey: key(`cdc${i}`),
      })));
      const ok = conc.filter((r) => r.status === "fulfilled").length;
      expect(ok).toBeGreaterThanOrEqual(1);
      const versions = (await q(`SELECT version FROM company_documents WHERE type = ? AND version_key IS NOT NULL ORDER BY version`, [type])).map((r) => Number(r.version));
      expect(new Set(versions).size).toBe(versions.length);
      expect(versions).toHaveLength(2 + ok);
      // Conteúdo inválido e replay.
      await expect(a.controlCenter.companyDocuments.upload({ type, name: "Falso", fileName: "x.pdf", mimeType: "application/pdf", fileBase64: b64(PNG), idempotencyKey: key("cd") })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      const rk = key("cd");
      const rep1 = await a.controlCenter.companyDocuments.upload({ type: "cartao_cnpj", name: "Cartão CNPJ", fileName: "cnpj.png", mimeType: "image/png", fileBase64: b64(PNG), idempotencyKey: rk });
      expect((await a.controlCenter.companyDocuments.upload({ type: "cartao_cnpj", name: "Cartão CNPJ", fileName: "cnpj.png", mimeType: "image/png", fileBase64: b64(PNG), idempotencyKey: rk })))
        .toMatchObject({ replayed: true, document: { id: rep1.document.id } });
      await expect(a.controlCenter.companyDocuments.upload({ type: "cartao_cnpj", name: "Cartão CNPJ", validUntil: "2099-12-31", fileName: "cnpj.png", mimeType: "image/png", fileBase64: b64(PNG), idempotencyKey: rk }))
        .rejects.toMatchObject({ code: "CONFLICT" }); // mesma chave com validade diferente ⇒ conflito, não replay

      // Download assinado e auditado; legado com chave livre NUNCA vira URL assinada.
      const dl = await a.controlCenter.companyDocuments.downloadUrl({ id: up1.document.id });
      expect(dl.url).toContain(String(r1.fileKey));
      const signedBefore = SIGNED.length;
      await expect(a.controlCenter.companyDocuments.downloadUrl({ id: legacyDocIds[0] })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("legado") });
      expect(SIGNED.length).toBe(signedBefore);
      const listed = await a.controlCenter.companyDocuments.list();
      expect(listed.find((d) => d.id === legacyDocIds[0])).toMatchObject({ governed: false });
      expect(listed.find((d) => d.id === up1.document.id)).not.toHaveProperty("fileKey");

      // Arquivamento lógico com justificativa e auditoria.
      await expect(a.controlCenter.companyDocuments.archive({ id: up2.document.id, reason: "x" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await a.controlCenter.companyDocuments.archive({ id: up2.document.id, reason: "Certidão vencida substituída" })).toEqual({ changed: true });
      expect(await a.controlCenter.companyDocuments.archive({ id: up2.document.id, reason: "Certidão vencida substituída" })).toEqual({ changed: false });
      expect((await a.controlCenter.companyDocuments.list()).some((d) => d.id === up2.document.id)).toBe(false);
      expect((await a.controlCenter.companyDocuments.list({ includeArchived: true })).find((d) => d.id === up2.document.id)).toMatchObject({ archiveReason: "Certidão vencida substituída" });
      expect(Number((await q(`SELECT COUNT(*) n FROM company_documents WHERE id = ?`, [up2.document.id]))[0].n)).toBe(1);
      expect(await auditCount("company_document_archived")).toBeGreaterThanOrEqual(1);
    });

    it("superfícies legadas de chave livre: recusadas sem nenhuma escrita (inclusive com chave de outro domínio)", async () => {
      const a = await admin("adminA");
      const before = Number((await q(`SELECT COUNT(*) n FROM company_documents`))[0].n);
      await expect(a.companyDocuments.create({ type: "outros", name: "x", fileUrl: "tasks/1/x.pdf", fileKey: "tasks/1/x.pdf", fileName: "x.pdf", fileSize: 1, mimeType: "application/pdf" } as never))
        .rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("LEGACY_ENDPOINT_DISABLED") });
      await expect(a.companyDocuments.delete({ docId: legacyDocIds[0] } as never)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(a.companyDocuments.updateStatus({ docId: legacyDocIds[0], status: "expired" } as never)).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(Number((await q(`SELECT COUNT(*) n FROM company_documents`))[0].n)).toBe(before);
      expect(Number((await q(`SELECT COUNT(*) n FROM company_documents WHERE id = ?`, [legacyDocIds[0]]))[0].n)).toBe(1);
      await expect(a.commercial.uploadEmpenho({ proposalId: 1, fileUrl: "tasks/1/x.pdf", fileKey: "tasks/1/x.pdf" } as never))
        .rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("LEGACY_ENDPOINT_DISABLED") });
      await expect(a.commercial.uploadContrato({ proposalId: 1, fileUrl: "x", fileKey: "x" } as never))
        .rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("LEGACY_ENDPOINT_DISABLED") });
    });
  });

  describe("modo governado (somente neste banco descartável)", () => {
    it("admin sem commercial.manage perde CRM, propostas, contratos, arquivos e documentos; concessão vale na requisição seguinte", async () => {
      const clientId = await newClient("gov");
      const a = await admin("adminA");
      const c = (await a.controlCenter.contracts.create({ clientId, contractNumber: `GV-${stamp}`, object: "Contrato modo governado", totalReais: "100", idempotencyKey: key("c") })).contract;
      const f = await a.controlCenter.files.upload({ entityType: "commercial_contract", entityId: c.id, fileName: "g.pdf", mimeType: "application/pdf", fileBase64: b64(PDF), idempotencyKey: key("f") });
      const { bootstrapPlatformOwner } = await import("../../db/platformAuthority");
      expect(await bootstrapPlatformOwner({ email: `a2cc-adminA-${stamp}@teste.local`, correlationId: "t-a2cc", acknowledgedAffectedAdmins: ((await bootstrapPlatformOwner({ email: `a2cc-adminA-${stamp}@teste.local`, correlationId: "t-a2cc", dryRun: true })) as { affected?: unknown[] }).affected?.length ?? 0 })).toMatchObject({ kind: "ok", userId: users.adminA });
      const b = await admin("adminB");
      await expect(b.controlCenter.interactions.list({ clientId })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.controlCenter.proposals.create({ clientId, title: "Sem capacidade", amountReais: "1", billingPeriod: "monthly", idempotencyKey: key("p") })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.controlCenter.contracts.list({ clientId })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.controlCenter.files.downloadUrl({ id: f.file.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.controlCenter.files.archive({ id: f.file.id, reason: "sem capacidade" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.controlCenter.companyDocuments.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.companyDocuments.list()).rejects.toMatchObject({ code: "FORBIDDEN" }); // leitura legada também
      expect(await a.controlCenter.staff.grant({ userId: users.adminB, capability: "commercial.manage", reason: "delegação sintética" })).toEqual({ success: true, changed: true });
      expect(await (await admin("adminB")).controlCenter.contracts.list({ clientId })).toHaveLength(1);
      expect((await (await admin("adminB")).controlCenter.files.downloadUrl({ id: f.file.id })).expiresInSeconds).toBe(300);
      await a.controlCenter.staff.revoke({ userId: users.adminB, capability: "commercial.manage", reason: "fim da delegação sintética" });
      await expect((await admin("adminB")).controlCenter.contracts.list({ clientId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
  });
});
