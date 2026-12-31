/**
 * EXP-V21 (E) — Tira Dúvidas em conversa contínua contra MySQL REAL e descartável, pelo router e pela rota de upload.
 *
 * Prova: persistência e reabertura, isolamento por pessoa/órgão/revogação, concorrência, órgão desativado e — comparando a contagem e o
 * checksum de TODAS as tabelas — que uma conversa não cria nem altera nada fora da própria consulta. Provider espião: nenhuma IA real.
 */
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import mysql, { type Connection, type RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { COOKIE_NAME } from "@shared/const";
import { sdk } from "../../_core/sdk";
import { setActiveProvider } from "../../_core/ai/providerAdapter";
import { createProcurementWorkspace } from "../../domain/procurementProcess";
import { insertProcess } from "../../db/procurement";
import { CONSULTATION_TEMPORARY_LIMIT_FLAG as TEMP_FLAG, COST_REFUSAL_MESSAGES } from "../../domain/consultationCostGuard";
import { setConsultationCostLimitsForTests } from "../../services/institutionalConsultationService";
import { resolveTenantFlag, setTenantFlag } from "../../services/featureFlagAdminService";
import { registerAssistantAttachmentRoute } from "../../routes/assistantAttachmentRoute";
import { spyProvider, textPdf, type SpyProvider } from "../helpers/assistantFixtures";

const DB = process.env.DATABASE_URL;
const ORG = 953_301, ORG_B = 953_302;
const ANA = 953_311, BETO = 953_312, CARLA = 953_313;
const RUN = Date.now().toString(36);
/** O que uma conversa pode escrever: a própria consulta e as trilhas técnicas da execução. */
const ALLOWED = new Set(["consultation_conversations", "consultation_attachments", "institutional_consultations", "institutional_consultation_sources", "ai_usage_ledger", "cognitive_provenance", "cognitive_observability"]);

let conn: Connection, server: Server, base: string, ai: SpyProvider;
let n = 0;
const key = () => `smoke-${RUN}-${String(++n).padStart(8, "0")}`;

async function cleanup() {
  for (const t of ["consultation_conversations", "consultation_attachments", "institutional_consultations", "institutional_consultation_sources", "procurement_processes"]) await conn.query(`DELETE FROM \`${t}\` WHERE organization_id IN (?, ?)`, [ORG, ORG_B]);
  await conn.query("DELETE FROM tenant_feature_flags WHERE organizationId IN (?, ?)", [ORG, ORG_B]);
  await conn.query("DELETE FROM feature_flags WHERE name = ?", [TEMP_FLAG]);
  await conn.query("DELETE FROM organization_members WHERE organizationId IN (?, ?)", [ORG, ORG_B]);
  await conn.query("DELETE FROM users WHERE id IN (?, ?, ?)", [ANA, BETO, CARLA]);
  await conn.query("DELETE FROM organizations WHERE id IN (?, ?)", [ORG, ORG_B]);
}
async function caller(userId: number, org = ORG, correlationId = `smoke-e-${RUN}-${++n}`) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: "Pessoa Sintética", email: `u${userId}@teste.local` }, req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
    sessionAmr: "pwd", correlationId,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function upload(userId: number, file: Buffer, name: string, org = ORG) {
  const token = await sdk.signSession({ openId: `open-${userId}`, appId: "teste", name: "Pessoa Sintética" } as Parameters<typeof sdk.signSession>[0]);
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(file)], { type: "application/pdf" }), name);
  const res = await fetch(`${base}/api/assistant/attachments`, { method: "POST", body: form, headers: { cookie: `${COOKIE_NAME}=${token}`, "x-organization-id": String(org) } });
  return { status: res.status, body: await res.json() as { attachment?: { id: string; status: string; fileName: string }; error?: string } };
}
async function snapshot(): Promise<Map<string, string>> {
  const [tables] = await conn.query<RowDataPacket[]>("SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'");
  const names = tables.map((r) => String(r.t));
  const [sums] = await conn.query<RowDataPacket[]>(`CHECKSUM TABLE ${names.map((t) => `\`${t}\``).join(", ")}`);
  return new Map(sums.map((r) => [String(r.Table).split(".")[1]!, String(r.Checksum)]));
}

describe.skipIf(!DB)("Smoke MySQL real — Tira Dúvidas em conversa contínua", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await cleanup();
    for (const id of [ORG, ORG_B]) await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1)", [id, `Órgão Sintético ${id}`, `sintetico-${id}`]);
    for (const id of [ANA, BETO, CARLA]) await conn.execute("INSERT INTO users (id, openId, name, email, role) VALUES (?, ?, 'Pessoa Sintética', ?, 'user')", [id, `open-${id}`, `u${id}@teste.local`]);
    for (const [org, user] of [[ORG, ANA], [ORG, BETO], [ORG_B, CARLA], [ORG_B, ANA]]) await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'operator', 1)", [org!, user!]);
    const app = express();
    registerAssistantAttachmentRoute(app);
    server = await new Promise<Server>((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);
  beforeEach(() => { ai = spyProvider(); setActiveProvider(ai); });
  afterAll(async () => { setActiveProvider(null); setConsultationCostLimitsForTests(null); server?.close(); await cleanup(); await conn.end(); });

  it("conversa completa com anexo e processo: persiste, reabre sem IA e não altera nenhuma outra tabela", async () => {
    const process = createProcurementWorkspace({ organizationId: ORG, processNumber: "331/2026", object: "Aquisição sintética de cadeiras", startOption: "criar_dfd", responsibleUser: ANA, correlationId: key() });
    await insertProcess(process);
    const api = await caller(ANA);
    await api.assistant.list(); // carrega o que a primeira chamada inicializa
    const before = await snapshot();

    const up = await upload(ANA, await textPdf([["Prazo de entrega: 15 dias."]]), "Declaração de prazo.pdf");
    expect(up).toMatchObject({ status: 200, body: { attachment: { status: "ready", fileName: "Declaração de prazo.pdf" } } });
    const a = await api.assistant.send({ message: "Quando é cabível a dispensa de licitação por valor?\nTenho um prazo de entrega no anexo.", clientKey: key(), attachmentIds: [up.body.attachment!.id], processId: process.id });
    expect(a.turn).toMatchObject({ state: "answered", turn: 1 });
    await api.assistant.send({ message: "E se for uma obra?", clientKey: key(), conversationId: a.conversation.id });
    await api.assistant.send({ message: "Analise todos os documentos desta empresa", clientKey: key(), conversationId: a.conversation.id });
    await api.assistant.send({ message: "Elabore o ETP deste processo", clientKey: key(), conversationId: a.conversation.id });
    const calls = ai.calls.length;
    expect(calls).toBe(2);

    const v = await api.assistant.open({ id: a.conversation.id });
    expect(v.turns.map((t) => [t.turn, t.kind])).toEqual([[1, "answer"], [2, "answer"], [3, "handoff"], [4, "handoff"]]);
    expect(v.turns[0]).toEqual(a.turn);
    expect(v.turns[0]!.question).toContain("\n");
    expect(v.turns[0]!.references.map((r) => r.kind)).toEqual(["attachment", "process"]);
    expect(v.process).toMatchObject({ id: process.id, available: true });
    expect(ai.calls).toHaveLength(calls);

    const after = await snapshot();
    const changed = [...after].filter(([t, sum]) => before.get(t) !== sum).map(([t]) => t);
    expect(changed.filter((t) => !ALLOWED.has(t))).toEqual([]);
    expect(changed).toEqual(expect.arrayContaining(["consultation_conversations", "institutional_consultations"]));
  }, 60_000);

  it("envios simultâneos: mesma chave dá um turno; chaves diferentes não furam a ordem", async () => {
    const api = await caller(ANA);
    const k = key();
    const same = await Promise.all([1, 2, 3].map(() => api.assistant.send({ message: "Quando devo utilizar pregão?", clientKey: k })));
    expect(new Set(same.map((r) => r.turn.id)).size).toBe(1);
    expect(ai.calls).toHaveLength(1);
    const id = same[0]!.conversation.id;
    const race = await Promise.allSettled(["E o prazo do edital?", "E a habilitação?"].map((message) => api.assistant.send({ message, clientKey: key(), conversationId: id })));
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((race.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ code: "CONFLICT" });
    const [rows] = await conn.query<RowDataPacket[]>("SELECT conversation_turn AS t FROM institutional_consultations WHERE conversation_id = ? ORDER BY 1", [id]);
    expect(rows.map((r) => r.t)).toEqual([1, 2]);
  }, 60_000);

  it("isolamento: colega, outro órgão e a mesma pessoa em outro órgão", async () => {
    const a = await (await caller(ANA)).assistant.send({ message: "Quando devo utilizar pregão?", clientKey: key() });
    const file = await upload(ANA, await textPdf([["Texto sintetico"]]), "a.pdf");
    for (const [user, org] of [[BETO, ORG], [CARLA, ORG_B], [ANA, ORG_B]] as const) {
      const api = await caller(user, org);
      await expect(api.assistant.open({ id: a.conversation.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(api.assistant.openPrevious({ id: a.turn.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(api.institutionalConsultation.get({ id: a.turn.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect((await api.institutionalConsultation.sources({ id: a.turn.id })).sources).toEqual([]);
      expect((await api.institutionalConsultation.history()).entries.some((e) => e.id === a.turn.id)).toBe(false);
      await expect(api.assistant.send({ message: "Resuma o anexo", clientKey: key(), attachmentIds: [file.body.attachment!.id] })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(api.assistant.removeAttachment({ id: file.body.attachment!.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
  }, 60_000);

  it("órgão desativado só lê; vínculo revogado perde o acesso, inclusive no upload", async () => {
    const api = await caller(ANA);
    const a = await api.assistant.send({ message: "Quando devo utilizar pregão?", clientKey: key() });
    const pdf = await textPdf([["Texto sintetico"]]);
    await conn.execute("UPDATE organizations SET ativo = 0 WHERE id = ?", [ORG]);
    try {
      expect((await api.assistant.open({ id: a.conversation.id })).turns).toHaveLength(1);
      await expect(api.assistant.send({ message: "E o prazo?", clientKey: key(), conversationId: a.conversation.id })).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|PRECONDITION_FAILED/) });
      expect((await upload(ANA, pdf, "a.pdf")).status).toBe(403);
    } finally { await conn.execute("UPDATE organizations SET ativo = 1 WHERE id = ?", [ORG]); }
    await conn.execute("UPDATE organization_members SET ativo = 0 WHERE organizationId = ? AND userId = ?", [ORG, ANA]);
    try {
      await expect(api.assistant.open({ id: a.conversation.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect((await upload(ANA, pdf, "a.pdf")).status).toBe(403);
    } finally { await conn.execute("UPDATE organization_members SET ativo = 1 WHERE organizationId = ? AND userId = ?", [ORG, ANA]); }
    expect((await fetch(`${base}/api/assistant/attachments`, { method: "POST" })).status).toBe(401);
  }, 60_000);

  it("migration 0329 é repetível e consultas avulsas seguem sem conversa", async () => {
    const { readFileSync } = await import("node:fs");
    for (const stmt of readFileSync("drizzle/0329_consultation_conversations.sql", "utf8").split("--> statement-breakpoint")) if (stmt.trim()) await conn.query(stmt);
    const [idx] = await conn.query<RowDataPacket[]>("SELECT COUNT(*) AS n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME = 'uq_institutional_consultations_turn'");
    expect(Number(idx[0]!.n)).toBe(2);
    const api = await caller(BETO);
    const { answer } = await api.institutionalConsultation.ask({ question: "Quando devo utilizar pregão?" });
    expect((await api.assistant.previous()).consultations).toMatchObject([{ id: answer.executionId }]);
    expect((await (await caller(ANA)).institutionalConsultation.get({ id: answer.executionId })).consultation.conversationId).toBeNull();
  }, 60_000);

  // TIRA-DUVIDAS-COST-GUARD-01 — a reserva é durável e serializada pela linha do órgão (conexões reais e distintas do pool).
  describe("limite de custo do órgão", () => {
    const Q = "Quando devo utilizar pregão?";
    const guards = async (org: number) => (await conn.query<RowDataPacket[]>("SELECT JSON_EXTRACT(context_snapshot, '$.costGuard') AS g FROM institutional_consultations WHERE organization_id = ? AND JSON_EXTRACT(context_snapshot, '$.costGuard') IS NOT NULL", [org]))[0].map((r) => (typeof r.g === "string" ? JSON.parse(r.g) : r.g) as { state: string; committedMicroUsd: number; billedMicroUsd: null });
    beforeEach(async () => {
      await conn.query("DELETE FROM institutional_consultations WHERE organization_id IN (?, ?)", [ORG, ORG_B]);
      setConsultationCostLimitsForTests({ messageMicroUsd: 500_000, orgWindowMicroUsd: 500_000 });
    });

    it("simultâneas por conversas, pessoas e rotas diferentes: só uma reserva o saldo; o outro órgão não é afetado", async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      ai.reply = async () => { await gate; return "Use pregão conforme o art. 29 da Lei nº 14.133/2021."; };
      const [ana, beto, carla] = await Promise.all([caller(ANA), caller(BETO), caller(CARLA, ORG_B)]);
      const refused: string[] = [];
      const note = (text: string) => { refused.push(text); if (refused.length === 5) release(); };
      const send = async (api: typeof ana) => { const r = await api.assistant.send({ message: Q, clientKey: key() }); if (r.turn.state === "failed") note(r.turn.answer); return r.turn.state; };
      const askOld = async () => (await caller(BETO)).institutionalConsultation.ask({ question: Q }).then(() => "answered", (e: { code: string; message: string }) => { expect(e.code).toBe("PRECONDITION_FAILED"); note(e.message); return "failed"; });
      const other = carla.assistant.send({ message: Q, clientKey: key() });
      const states = await Promise.all([send(ana), send(ana), send(beto), send(beto), askOld(), askOld()]);
      expect(states.filter((x) => x === "answered")).toHaveLength(1);
      expect(new Set(refused)).toEqual(new Set([COST_REFUSAL_MESSAGES.in_flight]));
      expect((await other).turn.state).toBe("answered");
      expect(ai.calls).toHaveLength(2); // uma por órgão
      const [g, ...rest] = await guards(ORG);
      expect(rest).toEqual([]);
      expect(g).toMatchObject({ state: "settled", billedMicroUsd: null });
      expect(g!.committedMicroUsd).toBeGreaterThan(0);
      expect(g!.committedMicroUsd).toBeLessThan(500_000);
    }, 60_000);

    it("reserva interrompida por queda do servidor continua debitada; registro ilegível bloqueia; o histórico permanece", async () => {
      const api = await caller(ANA);
      const a = await api.assistant.send({ message: Q, clientKey: key() });
      expect(a.turn.state).toBe("answered");
      const put = (guard: unknown) => conn.execute("UPDATE institutional_consultations SET context_snapshot = JSON_SET(context_snapshot, '$.costGuard', CAST(? AS JSON)) WHERE id = ?", [JSON.stringify(guard), a.turn.id]);
      await put({ v: 1, state: "reserved", at: new Date(Date.now() - 3_600_000).toISOString(), committedMicroUsd: 500_000 });
      expect((await api.assistant.send({ message: Q, clientKey: key() })).turn.answer).toBe(COST_REFUSAL_MESSAGES.org_limit);
      await put({ v: 1, state: "settled", at: "ontem", committedMicroUsd: 1 });
      expect((await api.assistant.send({ message: Q, clientKey: key() })).turn.answer).toBe(COST_REFUSAL_MESSAGES.inconsistent);
      await put({ v: 1, state: "settled", at: new Date(Date.now() - 24 * 3_600_000).toISOString(), committedMicroUsd: 500_000 });
      expect((await api.assistant.send({ message: Q, clientKey: key() })).turn.state).toBe("answered"); // saiu da janela
      expect(ai.calls).toHaveLength(2);
      expect((await api.assistant.open({ id: a.conversation.id })).turns[0]).toEqual(a.turn);
    }, 60_000);

    it("rota avulsa com o mesmo correlationId: uma execução, resposta e débito preservados, custo fora do retorno", async () => {
      const fixed = `fixo-${RUN}`;
      const { answer } = await (await caller(ANA, ORG, fixed)).institutionalConsultation.ask({ question: Q });
      const before = await guards(ORG);
      await expect((await caller(BETO, ORG, fixed)).institutionalConsultation.ask({ question: Q })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(ai.calls).toHaveLength(1);
      expect(await guards(ORG)).toEqual(before);
      // Simultâneas com o mesmo id, uma clara e uma ambígua (que não chama a IA): só uma existe, e o débito não se perde.
      const race = `corrida-${RUN}`;
      const both = await Promise.allSettled([Q, "o que diz a legislação municipal sobre o tema?"].map(async (question) => (await caller(ANA, ORG, race)).institutionalConsultation.ask({ question })));
      expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect((both.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ code: "CONFLICT" });
      expect(await guards(ORG)).toHaveLength(ai.calls.length);
      const api = await caller(ANA);
      const { consultation } = await api.institutionalConsultation.get({ id: answer.executionId });
      expect(consultation).toMatchObject({ status: "completed", answer: answer.answer });
      expect(JSON.stringify([consultation, await api.institutionalConsultation.history(), await api.institutionalConsultation.myHistory()])).not.toContain("costGuard");
    }, 60_000);

    describe("limite temporário de um só órgão (flag governada)", () => {
      const set = (enabled: boolean, organizationId = ORG) => setTenantFlag({ organizationId, flagName: TEMP_FLAG, enabled, reason: "ensaio em banco descartável", idempotencyKey: key(), actorUserId: ANA, correlationId: key() });
      const spend = (org: number, hoursAgo: number, committedMicroUsd: number) => conn.execute(
        "UPDATE institutional_consultations SET created_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ? HOUR), context_snapshot = JSON_SET(context_snapshot, '$.costGuard', CAST(? AS JSON)) WHERE organization_id = ?",
        [hoursAgo, JSON.stringify({ v: 1, state: "settled", at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(), committedMicroUsd }), org]);
      const ask = async (user: number, org: number) => (await (await caller(user, org)).assistant.send({ message: Q, clientKey: key() })).turn;
      beforeEach(async () => {
        await conn.query("DELETE FROM tenant_feature_flags WHERE organizationId IN (?, ?)", [ORG, ORG_B]);
        await conn.query("DELETE FROM feature_flags WHERE name = ?", [TEMP_FLAG]);
        setConsultationCostLimitsForTests(null); // limites gerais padrão: 0,50 por mensagem e 10,00 por órgão
      });

      it("liga só no órgão escolhido, soma dias anteriores e só termina quando desligado", async () => {
        expect((await ask(ANA, ORG)).state).toBe("answered");
        expect((await ask(CARLA, ORG_B)).state).toBe("answered");
        for (const org of [ORG, ORG_B]) await spend(org, 72, 500_000);
        await set(true);
        expect(await resolveTenantFlag(TEMP_FLAG, ORG)).toMatchObject({ effectiveValue: true, origin: "tenant" });
        expect(await resolveTenantFlag(TEMP_FLAG, ORG_B)).toMatchObject({ effectiveValue: false, override: null });
        ai.calls.length = 0;
        expect((await ask(ANA, ORG)).answer).toBe(COST_REFUSAL_MESSAGES.temporary_limit);
        expect((await ask(CARLA, ORG_B)).state).toBe("answered");
        // Expiração ou percentual gravados direto no banco não devolvem saldo.
        await conn.execute("UPDATE tenant_feature_flags SET expiresAt = DATE_SUB(NOW(), INTERVAL 1 DAY), percentage = 0 WHERE organizationId = ? AND flagName = ?", [ORG, TEMP_FLAG]);
        expect((await ask(BETO, ORG)).answer).toBe(COST_REFUSAL_MESSAGES.temporary_limit);
        expect(await resolveTenantFlag(TEMP_FLAG, ORG)).toMatchObject({ effectiveValue: true, origin: "tenant" }); // a consulta mostra o que vale
        expect(ai.calls).toHaveLength(1);
        await set(false);
        expect((await ask(ANA, ORG)).state).toBe("answered");
        const [audit] = await conn.query<RowDataPacket[]>("SELECT action FROM activity_logs WHERE organizationId = ? AND details LIKE ? ORDER BY id", [ORG, `%${TEMP_FLAG}%`]);
        expect(audit.slice(-2).map((r) => r.action)).toEqual(["feature_flag_enabled", "feature_flag_disabled"]);
      }, 60_000);

      it("a flag global não liga o limite em nenhum órgão", async () => {
        expect((await ask(ANA, ORG)).state).toBe("answered");
        await spend(ORG, 1, 500_000);
        await conn.execute("INSERT INTO feature_flags (name, enabled) VALUES (?, 1)", [TEMP_FLAG]);
        expect(await resolveTenantFlag(TEMP_FLAG, ORG)).toMatchObject({ effectiveValue: false, origin: "default", global: { enabled: true } });
        expect((await ask(ANA, ORG)).state).toBe("answered");
      }, 60_000);

      it("simultâneas com o limite geral folgado: só uma reserva o saldo temporário", async () => {
        await set(true);
        let release!: () => void;
        const gate = new Promise<void>((r) => { release = r; });
        ai.reply = async () => { await gate; return "Use pregão conforme o art. 29 da Lei nº 14.133/2021."; };
        let failed = 0;
        const turns = await Promise.all([ANA, ANA, BETO, BETO].map(async (u) => { const t = await ask(u, ORG); if (t.state === "failed" && ++failed === 3) release(); return t; }));
        expect(turns.filter((t) => t.state === "answered")).toHaveLength(1);
        expect(new Set(turns.filter((t) => t.state === "failed").map((t) => t.answer))).toEqual(new Set([COST_REFUSAL_MESSAGES.in_flight]));
        expect(ai.calls).toHaveLength(1);
      }, 60_000);

      it("flag ilegível recusa antes da IA", async () => {
        await conn.query("RENAME TABLE tenant_feature_flags TO tenant_feature_flags_fora");
        try { expect((await ask(ANA, ORG)).answer).toBe(COST_REFUSAL_MESSAGES.unavailable); }
        finally { await conn.query("RENAME TABLE tenant_feature_flags_fora TO tenant_feature_flags"); }
        expect(ai.calls).toHaveLength(0);
      }, 60_000);
    });
  });
});
