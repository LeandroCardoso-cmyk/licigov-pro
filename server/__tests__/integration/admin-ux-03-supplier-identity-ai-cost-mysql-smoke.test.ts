/**
 * ADMIN-UX-03 — smoke contra MySQL REAL (DESCARTÁVEL). Só roda com DATABASE_URL. Dados 100% sintéticos (usuários
 * `aux03-*@teste.local`, clientes comerciais sem organização, empresa fornecedora fictícia, uso de IA atribuído a ids
 * de organização INEXISTENTES — nunca a organização 1). Storage simulado em memória. Se o banco descartável já tiver o
 * cadastro da empresa, ele é guardado e restaurado no fim. Admins pré-existentes são rebaixados e restaurados.
 * Nunca apontar para banco real. Rodar com `--no-file-parallelism`.
 *
 * Cobre:
 *  - Frente A: cadastro único com CAS (primeiro cadastro, conflito, edição), validação no servidor, auditoria SEM
 *    valores pessoais, negação ao usuário institucional; logotipo (assinatura de bytes, compensação do storage em
 *    conflito, prévia com integridade); condições padrão copiadas na criação da proposta (sem sobrescrever as
 *    explícitas nem as já criadas); snapshot no envio + impressão digital; PDF do rascunho com dados vigentes, da
 *    enviada com os congelados (editar o cadastro não altera), da legada sem preenchimento retroativo; logotipo ausente
 *    no storage vira aviso, nunca falha.
 *  - Frente B: medidor grava raciocínio/cache e custo pela tarifa vigente; estimativa retrospectiva SEPARADA, sem UPDATE
 *    no medidor e respeitando a virada de vigência; custo desconhecido e sem medição por organização (isolamento);
 *    painel com tarifa vigente e próxima.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";
import { createHash } from "node:crypto";
import { buildPng, tinyPng } from "../fixtures/tinyPng";

const { STORED, CAPTURED } = vi.hoisted(() => ({
  STORED: new Map<string, Buffer>(),
  CAPTURED: [] as Array<{ content: string; meta: { organizationName?: string; logo?: Buffer; notices?: string[] } }>,
}));
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as Buffer)); return { key, url: `https://bucket.example/${key}` }; },
  storageDelete: async (key: string) => { STORED.delete(key); return { key, deleted: true }; },
  storageObjectStatus: async (key: string) => (STORED.has(key) ? "exists" : "missing"),
  storageGetBytes: async (key: string) => { const b = STORED.get(key); if (!b) throw new Error("NoSuchKey"); return b; },
}));
vi.mock("../../services/documentEngineService", async (orig) => {
  const real = await orig<typeof import("../../services/documentEngineService")>();
  return {
    ...real,
    renderInstitutionalContent: async (p: Parameters<typeof real.renderInstitutionalContent>[0]) => {
      CAPTURED.push({ content: p.content, meta: p.meta });
      return real.renderInstitutionalContent(p);
    },
  };
});

const DB = process.env.DATABASE_URL;

const EMPRESA = {
  legalName: "Empresa Sintética Fornecedora de Homologação Ltda", tradeName: "Fornecedora Sintética", cnpj: "11.222.333/0001-81",
  legalRepName: "Representante Fictício", legalRepRole: "Sócio-administrador", cep: "80000-000", street: "Rua Fictícia",
  streetNumber: "100", complement: "Sala 1", district: "Centro", city: "Cidade Sintética", uf: "PR",
  commercialEmail: "comercial@empresa-sintetica.example", phone: "(41) 3333-4444", website: "www.empresa-sintetica.example",
  defaultConditions: { payment: "Pagamento mensal em até 30 dias (sintético).", support: "Suporte em horário comercial (sintético).", implementation: null, training: null, maintenance: null, notes: null },
};

describe.skipIf(!DB)("ADMIN-UX-03 — identidade do fornecedor e custos de IA (MySQL real)", { timeout: 180000 }, () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const users: Record<string, number> = {};
  let preexistingAdmins: number[] = [];
  let savedProfile: mysql.RowDataPacket | null = null;
  const clientIds: number[] = [];
  const ORG_A = 900_000 + (stamp % 50_000);
  const ORG_B = ORG_A + 1;
  const ORG_C = ORG_A + 2;

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    const [admins] = await conn.query<mysql.RowDataPacket[]>("SELECT id FROM users WHERE role = 'admin'");
    preexistingAdmins = admins.map((r) => Number(r.id));
    if (preexistingAdmins.length) {
      await conn.query(`UPDATE users SET role = 'user' WHERE id IN (${preexistingAdmins.map(() => "?").join(",")})`, preexistingAdmins);
    }
    const [orgs] = await conn.query<mysql.RowDataPacket[]>("SELECT id FROM organizations WHERE id IN (?, ?, ?)", [ORG_A, ORG_B, ORG_C]);
    expect(orgs).toHaveLength(0); // ids sintéticos inexistentes (nunca a organização 1)
    const [prof] = await conn.query<mysql.RowDataPacket[]>("SELECT * FROM platform_company_profile WHERE id = 1");
    savedProfile = prof[0] ?? null;
    await conn.query("DELETE FROM platform_company_profile WHERE id = 1");
    for (const [tag, role] of [["tenantUser", "user"], ["adminA", "admin"]] as const) {
      const [r] = await conn.execute<mysql.ResultSetHeader>(`INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, ?)`,
        [`aux03-${tag}-${stamp}`, `Sintético ${tag}`, `aux03-${tag}-${stamp}@teste.local`, role]);
      users[tag] = r.insertId;
    }
  });

  afterAll(async () => {
    if (!conn) return;
    const del = async (sql: string, p: unknown[]) => { await conn.execute(sql, p).catch(() => {}); };
    const ids = Object.values(users);
    const ph = (a: unknown[]) => a.map(() => "?").join(",");
    if (clientIds.length) await del(`DELETE FROM commercial_proposals WHERE client_id IN (${ph(clientIds)})`, clientIds);
    await del(`DELETE FROM commercial_clients WHERE created_by_user_id IN (${ph(ids)})`, ids);
    await del("DELETE FROM ai_usage_ledger WHERE correlation_id LIKE ?", [`aux03-${stamp}%`]);
    await del(`DELETE FROM audit_logs WHERE adminId IN (${ph(ids)})`, ids);
    await conn.query("DELETE FROM platform_company_profile WHERE id = 1").catch(() => {});
    if (savedProfile) {
      const cols = Object.keys(savedProfile);
      await conn.query(`INSERT INTO platform_company_profile (${cols.map((c) => `\`${c}\``).join(",")}) VALUES (${ph(cols)})`, cols.map((c) => savedProfile![c]));
    }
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
      correlationId: `test-aux03-${userId}-${Math.random().toString(36).slice(2, 8)}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  const q = async (sql: string, p: unknown[] = []) => (await conn.execute<mysql.RowDataPacket[]>(sql, p))[0];
  const key = (tag: string) => `aux03-${tag}-${stamp}-${Math.random().toString(36).slice(2, 10)}`;
  const admin = () => makeCaller(users.adminA, "admin");
  const lastPdf = () => CAPTURED[CAPTURED.length - 1];

  it("Frente A — cadastro: usuário institucional negado; validação no servidor; CAS; auditoria sem valores pessoais", async () => {
    const tenant = await makeCaller(users.tenantUser, "user");
    await expect(tenant.controlCenter.companyProfile.get()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(tenant.controlCenter.companyProfile.save({ ...EMPRESA, expectedRowVersion: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await q("SELECT id FROM platform_company_profile")).toHaveLength(0);

    const a = await admin();
    expect((await a.controlCenter.companyProfile.get()).profile).toBeNull();
    await expect(a.controlCenter.companyProfile.save({ ...EMPRESA, cnpj: "11.222.333/0001-82", expectedRowVersion: null })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(a.controlCenter.companyProfile.save({ ...EMPRESA, legalName: "  ", expectedRowVersion: null })).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const created = (await a.controlCenter.companyProfile.save({ ...EMPRESA, expectedRowVersion: null }))!;
    expect(created).toMatchObject({ rowVersion: 0, cnpj: "11222333000181", cep: "80000000", phone: "4133334444", website: "https://www.empresa-sintetica.example", logo: null });
    expect(created.defaultConditions).toMatchObject({ payment: EMPRESA.defaultConditions.payment, implementation: null });
    // Primeiro cadastro concorrente (ainda achando que não existe) ⇒ conflito, nada sobrescrito.
    await expect(a.controlCenter.companyProfile.save({ ...EMPRESA, legalName: "Outra Empresa Sintética", expectedRowVersion: null })).rejects.toMatchObject({ code: "CONFLICT" });
    const updated = (await a.controlCenter.companyProfile.save({ ...EMPRESA, legalRepRole: "Diretor (sintético)", expectedRowVersion: 0 }))!;
    expect(updated.rowVersion).toBe(1);
    await expect(a.controlCenter.companyProfile.save({ ...EMPRESA, expectedRowVersion: 0 })).rejects.toMatchObject({ code: "CONFLICT" });

    const audits = await q("SELECT details FROM audit_logs WHERE adminId = ? AND details LIKE '%supplier_company_profile%' ORDER BY id", [users.adminA]);
    expect(audits).toHaveLength(2);
    const d0 = JSON.parse(String(audits[0].details));
    const d1 = JSON.parse(String(audits[1].details));
    expect(d0).toMatchObject({ event: "supplier_company_profile_created", rowVersion: 0 });
    expect(d1).toMatchObject({ event: "supplier_company_profile_updated", changedFields: ["legalRepRole"], rowVersion: 1 });
    for (const a2 of audits) expect(String(a2.details)).not.toContain("Representante Fictício");
  });

  it("Frente A — logotipo: assinatura de bytes, compensação em conflito, prévia com integridade, objeto anterior preservado", async () => {
    const a = await admin();
    const png = tinyPng();
    const before = STORED.size;
    await expect(a.controlCenter.companyProfile.uploadLogo({ mimeType: "image/png", fileBase64: Buffer.from("%PDF-1.7 não é imagem").toString("base64"), expectedRowVersion: 1 }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(STORED.size).toBe(before);
    // PNG corrompido (assinatura válida, dados ilegíveis) é recusado no upload — nada vai ao storage nem ao cadastro.
    const storedBefore = STORED.size;
    await expect(a.controlCenter.companyProfile.uploadLogo({ mimeType: "image/png", fileBase64: buildPng({ width: 2, height: 2, idat: Buffer.from([0x78, 0x9c, 0xff, 0x00]) }).toString("base64"), expectedRowVersion: 1 }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(STORED.size).toBe(storedBefore);
    await expect(a.controlCenter.companyProfile.uploadLogo({ mimeType: "image/png", fileBase64: png.toString("base64"), expectedRowVersion: 0 }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(STORED.size).toBe(before); // objeto recém-gravado removido (compensação)

    const withLogo = (await a.controlCenter.companyProfile.uploadLogo({ mimeType: "image/png", fileBase64: png.toString("base64"), expectedRowVersion: 1 }))!;
    expect(withLogo.logo).toMatchObject({ sha256: createHash("sha256").update(png).digest("hex"), mimeType: "image/png", size: png.length });
    expect(withLogo.rowVersion).toBe(2);
    const [row] = await q("SELECT logo_file_key k FROM platform_company_profile WHERE id = 1");
    expect(String(row.k)).toMatch(/^company-profile\/logo\/\d+_[0-9a-f]{8}\.png$/);
    expect(await a.controlCenter.companyProfile.logoPreview()).toMatchObject({ status: "ok", dataUrl: `data:image/png;base64,${png.toString("base64")}` });
    expect(JSON.stringify(await a.controlCenter.companyProfile.get())).not.toContain("company-profile/logo/"); // chave nunca vai à tela
  });

  it("Frente A — proposta: padrões copiados na criação; snapshot no envio; PDF vigente × congelado × legado; logotipo ausente vira aviso", async () => {
    const a = await admin();
    const cl = (await a.controlCenter.clients.create({ legalName: `Cliente SINTÉTICO UX-03 ${stamp}`, idempotencyKey: key("cl") })).client;
    clientIds.push(cl.id);
    const base = { clientId: cl.id, title: "Licenciamento sintético UX-03", amountReais: "1.500,50", billingPeriod: "monthly" as const, termMonths: 12 };
    const p1 = (await a.controlCenter.proposals.create({ ...base, idempotencyKey: key("p1") })).proposal;
    expect(p1.conditions).toMatchObject({ payment: EMPRESA.defaultConditions.payment, support: EMPRESA.defaultConditions.support, notes: null });
    const p2 = (await a.controlCenter.proposals.create({ ...base, conditions: { payment: "Condição específica desta proposta." }, idempotencyKey: key("p2") })).proposal;
    expect(p2.conditions).toMatchObject({ payment: "Condição específica desta proposta.", support: null });
    expect(JSON.stringify(p1)).not.toContain("issuerSnapshotJson");

    // Rascunho ⇒ PDF com dados VIGENTES e logotipo.
    await a.controlCenter.proposals.pdf({ id: p1.id });
    expect(lastPdf().content).toContain("Empresa Sintética Fornecedora de Homologação Ltda");
    expect(lastPdf().content).toContain("Dados vigentes do cadastro");
    expect(lastPdf().content).toContain("Pagamento mensal em até 30 dias");
    expect(lastPdf().meta.organizationName).toBe("Fornecedora Sintética");
    expect(Buffer.isBuffer(lastPdf().meta.logo)).toBe(true);

    // Envio ⇒ snapshot + impressão digital, auditados.
    const sent = (await a.controlCenter.proposals.transition({ id: p1.id, to: "sent", expectedRowVersion: p1.rowVersion }))!;
    expect(sent.issuerSnapshot).toMatchObject({ registered: true });
    const [snap] = await q("SELECT issuer_snapshot_json j, issuer_snapshot_sha256 s FROM commercial_proposals WHERE id = ?", [p1.id]);
    expect(createHash("sha256").update(String(snap.j)).digest("hex")).toBe(snap.s);
    expect(JSON.parse(String(snap.j))).toMatchObject({ schema: 1, profile: { legalName: EMPRESA.legalName, cnpj: "11222333000181" }, profileRowVersion: 2 });
    const [audit] = await q("SELECT details FROM audit_logs WHERE adminId = ? AND details LIKE ? ORDER BY id DESC LIMIT 1", [users.adminA, `%"proposalId":${p1.id}%"to":"sent"%`]);
    expect(JSON.parse(String(audit.details)).issuerSnapshotSha256).toBe(snap.s);

    // Editar o cadastro (nome e condições padrão) NÃO altera a proposta enviada nem as condições já gravadas.
    const cur = (await a.controlCenter.companyProfile.get()).profile!;
    await a.controlCenter.companyProfile.save({ ...EMPRESA, legalName: "Empresa Sintética RENOMEADA Ltda", defaultConditions: { payment: "Novo padrão sintético." }, expectedRowVersion: cur.rowVersion });
    await a.controlCenter.proposals.pdf({ id: p1.id });
    expect(lastPdf().content).toContain("Empresa Sintética Fornecedora de Homologação Ltda");
    expect(lastPdf().content).not.toContain("RENOMEADA");
    expect(lastPdf().content).toContain("congelados no envio");
    expect(lastPdf().content).toContain("Pagamento mensal em até 30 dias");
    expect((await a.controlCenter.proposals.list({ clientId: cl.id })).find((p) => p.id === p2.id)?.conditions?.payment).toBe("Condição específica desta proposta.");

    // Logotipo congelado some do storage ⇒ PDF segue, com aviso (nunca outra imagem).
    const [snapLogo] = await q("SELECT issuer_snapshot_json j FROM commercial_proposals WHERE id = ?", [p1.id]);
    STORED.delete(JSON.parse(String(snapLogo.j)).logo.fileKey);
    await a.controlCenter.proposals.pdf({ id: p1.id });
    expect(lastPdf().meta.logo).toBeUndefined();
    expect(lastPdf().meta.notices?.join(" ")).toContain("não está mais no armazenamento");

    // Snapshot adulterado no banco (descartável) ⇒ FALHA DE INTEGRIDADE explícita; nunca "anterior ao cadastro" nem dado substituto.
    await conn.execute("UPDATE commercial_proposals SET issuer_snapshot_json = REPLACE(issuer_snapshot_json, 'Homologação', 'Adulterada') WHERE id = ?", [p1.id]);
    await a.controlCenter.proposals.pdf({ id: p1.id });
    expect(lastPdf().content).toContain("FALHA DE INTEGRIDADE");
    expect(lastPdf().content).not.toContain("Adulterada");
    expect(lastPdf().content).not.toContain("RENOMEADA");
    await conn.execute("UPDATE commercial_proposals SET issuer_snapshot_json = ? WHERE id = ?", [String(snapLogo.j), p1.id]);

    // Proposta LEGADA (enviada antes do cadastro, sem snapshot nem condições): lacuna explícita, dados atuais NÃO aplicados.
    const [legacy] = await conn.execute<mysql.ResultSetHeader>(
      `INSERT INTO commercial_proposals (client_id, sequence_no, title, amount_cents, billing_period, status, sent_at, created_by_user_id, idempotency_key, request_hash)
       VALUES (?, 99, 'Proposta legada sintética', 100000, 'monthly', 'sent', CURRENT_TIMESTAMP(3), ?, ?, ?)`,
      [cl.id, users.adminA, key("legacy"), "d".repeat(64)],
    );
    await a.controlCenter.proposals.pdf({ id: legacy.insertId });
    expect(lastPdf().content).toContain("não registrada nesta proposta");
    expect(lastPdf().content).toContain("Condições comerciais não registradas nesta proposta");
    expect(lastPdf().content).not.toContain("RENOMEADA");
    expect(lastPdf().meta.organizationName).toBeUndefined();
    const [legacyRow] = await q("SELECT issuer_snapshot_json j, conditions_json c, row_version v FROM commercial_proposals WHERE id = ?", [legacy.insertId]);
    expect(legacyRow).toMatchObject({ j: null, c: null, v: 0 }); // gerar PDF não grava nada
  });

  it("Frente B — medidor: raciocínio e cache à parte, custo pela tarifa vigente; retrospectiva separada sem UPDATE; isolamento por organização", async () => {
    const { recordAiUsage, aiUsageRow } = await import("../../services/aiUsageMeter");
    const { AI_PRICE_TABLE_VERSION } = await import("../../domain/aiCostMethodology");
    const { getAiUsageSummary } = await import("../../db/controlCenterInsights");
    const corr = (s: string) => `aux03-${stamp}-${s}`;
    const at = new Date();
    // A tarifa do gemini-3.8-flash dobrou em 01/01/2027 (UTC): o valor esperado segue a vigência no instante da chamada, com números literais.
    const turned = at.getTime() >= Date.parse("2027-01-01T00:00:00Z");
    await recordAiUsage({
      source: "ai_task", organizationId: ORG_A, provider: "gemini", model: "gemini-3.8-flash",
      usage: { inputTokens: 1000, cachedInputTokens: 400, outputTokens: 500, reasoningTokens: 100 }, correlationId: corr("priced"),
    });
    const [rec] = await q("SELECT input_tokens i, output_tokens o, reasoning_tokens r, cached_input_tokens c, cost_micro_usd m, price_version v, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s.%f') t FROM ai_usage_ledger WHERE correlation_id = ?", [corr("priced")]);
    const expected = aiUsageRow({ source: "ai_task", provider: "gemini", model: "gemini-3.8-flash", usage: { inputTokens: 1000, cachedInputTokens: 400, outputTokens: 500, reasoningTokens: 100 } }, at).costMicroUsd;
    expect(rec).toMatchObject({ i: 1000, o: 600, r: 100, c: 400, v: AI_PRICE_TABLE_VERSION });
    expect(Number(rec.m)).toBe(expected);
    expect(Math.abs(Date.parse(`${String(rec.t).slice(0, 23).replace(" ", "T")}Z`) - at.getTime())).toBeLessThan(60_000); // gravado em UTC

    // Linhas "antigas" (gravadas sem preço) — simulam o período em que o modelo não tinha tarifa na tabela.
    const legacy = (org: number, model: string, when: string, s: string, reported = 1) => conn.execute(
      `INSERT INTO ai_usage_ledger (organization_id, source, provider, model, usage_reported, input_tokens, output_tokens, correlation_id, created_at)
       VALUES (?, 'ai_task', 'gemini', ?, ?, ?, ?, ?, ?)`,
      [org, model, reported, reported ? 1000 : null, reported ? 1000 : null, corr(s), when]);
    const nowUtc = new Date().toISOString().slice(0, 23).replace("T", " ");
    await legacy(ORG_A, "gemini-3.8-flash", nowUtc, "legacy-a");
    await legacy(ORG_B, "modelo-sem-tarifa", nowUtc, "unknown-b");
    await legacy(ORG_B, "gemini-3.8-flash", nowUtc, "unmetered-b", 0);
    await legacy(ORG_C, "gemini-3.8-flash", "2026-12-31 23:30:00.000", "before-turn");
    await legacy(ORG_C, "gemini-3.8-flash", "2027-01-01 00:30:00.000", "after-turn");

    const usage = await (await admin()).controlCenter.dashboard.aiUsage();
    const orgA = usage.byOrganization.find((o) => o.organizationId === ORG_A)!;
    expect(orgA).toMatchObject({ calls: 2, unpricedCalls: 1, retroCalls: 1, retroCostMicroUsd: turned ? 9000 : 4500, unknownCostCalls: 0, costMicroUsd: expected, pricedTokens: 1600, reasoningTokens: 100, cachedInputTokens: 400 });
    const orgB = usage.byOrganization.find((o) => o.organizationId === ORG_B)!;
    expect(orgB).toMatchObject({ calls: 2, unmeteredCalls: 1, unpricedCalls: 1, unknownCostCalls: 1, retroCalls: 0, retroCostMicroUsd: 0, costMicroUsd: 0 });
    expect(orgA.organizationName).toBe(`Organização ${ORG_A}`);
    if (usage.configured.model === "gemini-3.8-flash") {
      expect(usage.configured.currentPrice).toMatchObject(turned ? { inputMicroUsdPerKTok: 1500, outputMicroUsdPerKTok: 7500, currency: "USD" } : { inputMicroUsdPerKTok: 750, outputMicroUsdPerKTok: 3750, currency: "USD" });
      if (turned) expect(usage.configured.nextPrice).toBeNull();
      else expect(usage.configured.nextPrice).toMatchObject({ effectiveFrom: "2027-01-01T00:00:00Z", inputMicroUsdPerKTok: 1500 });
    }
    expect(usage.priceSchedule.some((e) => e.model === "gemini-3.8-flash" && e.effectiveUntil === "2027-01-01T00:00:00Z")).toBe(true);

    // Virada de vigência na retrospectiva: 23h30 de 31/12 pela tarifa vigente; 00h30 de 01/01 pela nova.
    const jan = await getAiUsageSummary(new Date("2027-01-15T12:00:00Z"));
    expect(jan.byOrganization.find((o) => o.organizationId === ORG_C)).toMatchObject({ retroCalls: 2, retroCostMicroUsd: 4500 + 9000, costMicroUsd: 0 });

    // Sem UPDATE no medidor: as linhas antigas continuam sem custo gravado.
    const after = await q("SELECT cost_micro_usd m, price_version v FROM ai_usage_ledger WHERE correlation_id IN (?, ?, ?)", [corr("legacy-a"), corr("before-turn"), corr("after-turn")]);
    expect(after.every((r) => r.m === null && r.v === null)).toBe(true);
  });
});
