/**
 * OPERATIONAL-READINESS-02 (Frente B) — envelope financeiro PREVENTIVO + idempotência da sugestão de justificativa da contratação direta,
 * contra MySQL REAL e pelo ROUTER real (tenant por organization_members; RBAC real). Só roda com DATABASE_URL.
 *
 * Provider SIMULADO (nome/modelo com tarifa reconhecida, nenhuma rede): nenhuma chamada paga. Fixtures sintéticas (orgs/usuários de teste).
 * Cobre: reserva anterior à chamada; recusa preventiva; modelo/tarifa não reconhecidos; falhas em todas as tentativas; timeout;
 * replay (mesma chave e payload ⇒ nenhuma nova execução); payload alterado ⇒ CONFLICT; concorrência com a mesma chave; tenant; RBAC;
 * fluxo existente preservado (nada persistido; aceite continua humano e separado). Inclui C6 (evento inicial do checklist, idempotente).
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import mysql from "mysql2/promise";

vi.mock("../../services/cognitiveCostBudget", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/cognitiveCostBudget")>();
  // Captura o envelope aberto pela operação para provar a reserva ANTES da chamada ao provedor.
  const opened: ReturnType<typeof actual.openCognitiveBudget>[] = [];
  return { ...actual, __opened: opened, openCognitiveBudget: vi.fn((p: Parameters<typeof actual.openCognitiveBudget>[0]) => { const b = actual.openCognitiveBudget(p); opened.push(b); return b; }) };
});

import { setActiveProvider } from "../../_core/ai/providerAdapter";
import type { AIProvider, AIGenerateOptions, AIGenerateResult } from "../../_core/ai/types";
import * as budgetMod from "../../services/cognitiveCostBudget";
import { COGNITIVE_OPERATION_BUDGETS_USD } from "../../config/ai";

const DB = process.env.DATABASE_URL;
const ORG_A = 960921;
const ORG_B = 960922;
const opened = (budgetMod as unknown as { __opened: budgetMod.CognitiveCostBudget[] }).__opened;

const ORG_TABLES = [
  "direct_procurement_workspaces", "direct_procurement_procedures", "proposal_collections", "proposal_documents",
  "contract_justifications", "price_justifications", "required_documents", "ratifications", "generated_publications",
  "price_research", "price_research_items", "process_timeline", "institutional_requests", "request_assignments",
  "request_timelines", "request_notifications", "ai_execution_audits", "institutional_decisions", "contract_workspaces",
] as const;

const VALID = JSON.stringify({
  need: "Necessidade sintética descrita para teste de mecanismo.", publicInterest: "Interesse público sintético do teste.",
  motivation: "Motivação sintética do teste de mecanismo.", legalFoundation: "Fundamento indicado para conferência humana.",
  benefits: "Benefícios sintéticos.", alternatives: "Alternativas sintéticas.", rationale: "Sugestão sintética.", pendingFacts: [],
});

type Behavior = "ok" | "transient" | "timeout";
function fakeProvider(opts: { modelId?: string; behavior?: Behavior; delayMs?: number } = {}) {
  const calls: { at: number; reservationsAtCall: number }[] = [];
  const provider: AIProvider = {
    name: "gemini", modelId: opts.modelId ?? "gemini-3.8-flash",
    generateText: async () => "",
    generate: async (o: AIGenerateOptions): Promise<AIGenerateResult> => {
      const b = opened[opened.length - 1];
      calls.push({ at: Date.now(), reservationsAtCall: b?.reservations.length ?? -1 });
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      if (opts.behavior === "transient") throw Object.assign(new Error("503 Service Unavailable"), { status: 503 });
      if (opts.behavior === "timeout") throw Object.assign(new Error("Request timed out"), { name: "AbortError" });
      void o;
      return { text: VALID, finishReason: "stop", usage: { inputTokens: 800, outputTokens: 300, totalTokens: 1100 } };
    },
  };
  return { provider, calls };
}

describe.skipIf(!DB)("OPERATIONAL-READINESS-02 — sugestão de justificativa da contratação direta: orçamento + replay (MySQL real)", { timeout: 60_000 }, () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  let manager: number, operator: number, viewer: number, foreignManager: number;
  let allUsers: number[] = [];

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await conn.execute(`INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1)`, [ORG_A, `Org A OR02 sintética ${stamp}`, `org-a-or02-${stamp}`]);
    await conn.execute(`INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1)`, [ORG_B, `Org B OR02 sintética ${stamp}`, `org-b-or02-${stamp}`]);
    const user = async (tag: string): Promise<number> => {
      const [r] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, 'user')`, [`or02-${tag}-${stamp}`, `OR02 ${tag}`, `or02-${tag}-${stamp}@teste.local`]);
      return r.insertId;
    };
    const member = (org: number, userId: number, role: string) =>
      conn.execute(`INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)`, [org, userId, role]);
    manager = await user("manager"); operator = await user("operator"); viewer = await user("viewer"); foreignManager = await user("fmanager");
    allUsers = [manager, operator, viewer, foreignManager];
    await member(ORG_A, manager, "manager"); await member(ORG_A, operator, "operator"); await member(ORG_A, viewer, "viewer");
    await member(ORG_B, foreignManager, "manager");
  }, 60_000);

  afterEach(() => { setActiveProvider(null); });

  afterAll(async () => {
    if (!conn) return;
    const del = async (sql: string, params: unknown[]) => { await conn.execute(sql, params).catch(() => {}); };
    for (const t of ORG_TABLES) await del(`DELETE FROM ${t} WHERE organization_id IN (?, ?)`, [ORG_A, ORG_B]);
    await del(`DELETE FROM idempotency_keys WHERE organizationId IN (?, ?)`, [ORG_A, ORG_B]);
    await del(`DELETE FROM ai_executions WHERE tenantId IN (?, ?)`, [ORG_A, ORG_B]);
    const inUsers = allUsers.map(() => "?").join(",");
    if (allUsers.length) {
      await del(`DELETE FROM notifications WHERE userId IN (${inUsers})`, allUsers);
      await del(`DELETE FROM audit_logs WHERE adminId IN (${inUsers})`, allUsers);
    }
    await del(`DELETE FROM organization_members WHERE organizationId IN (?, ?)`, [ORG_A, ORG_B]);
    if (allUsers.length) await del(`DELETE FROM users WHERE id IN (${inUsers})`, allUsers);
    await del(`DELETE FROM organizations WHERE id IN (?, ?)`, [ORG_A, ORG_B]);
    await conn.end();
  });

  async function caller(userId: number, org: number) {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role: "user", name: `Ator ${userId}`, email: `ator${userId}@teste.local` },
      req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" },
      res: {},
      correlationId: `or02-${userId}-${stamp}-${Math.random().toString(36).slice(2, 8)}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  const one = async (sql: string, params: unknown[]) => { const [r] = await conn.execute<mysql.RowDataPacket[]>(sql, params); return r[0]; };
  const errOf = async (fn: () => Promise<unknown>) => {
    try { await fn(); } catch (e) { const x = e as { code?: string; message?: string }; return { code: x.code ?? "?", message: x.message ?? "" }; }
    return { code: "RESOLVED", message: "" };
  };
  const recommendationEvents = async (wsId: string) => Number((await one(`SELECT COUNT(*) n FROM process_timeline WHERE organization_id = ? AND process_id = ? AND event_type = 'recommendation'`, [ORG_A, wsId])).n);
  let seq = 0;
  const key = (tag: string) => `or02-${tag}-${stamp}-${++seq}`;
  async function newWorkspace(): Promise<string> {
    const c = await caller(manager, ORG_A);
    const r = await c.directProcurement.createProcess({ processNumber: `OR02-${stamp}/${++seq}`, object: "Aquisição sintética de material de expediente", procurementType: "dispensa", startOption: "sem_dfd" });
    return r.workspace.id;
  }
  const gen = async (wsId: string, k: string, userId = operator, org = ORG_A) => (await caller(userId, org)).directProcurement.generateJustification({ workspaceId: wsId, idempotencyKey: k });

  it("B1) reserva ANTES da chamada ao provedor, dentro do envelope oficial (US$ 0,50); nada persistido (aceite segue humano)", async () => {
    const { provider, calls } = fakeProvider();
    setActiveProvider(provider);
    const wsId = await newWorkspace();
    opened.length = 0;
    const r = await gen(wsId, key("b1"));
    expect(r.suggestion).not.toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].reservationsAtCall).toBe(1); // a reserva síncrona existia no instante da chamada
    const b = opened.find((x) => x.operation === "direct_justification_suggestion")!;
    expect(b.limitMicroUsd).toBe(Math.round(COGNITIVE_OPERATION_BUDGETS_USD.direct_justification_suggestion * 1_000_000));
    expect(b.committedMicroUsd).toBeLessThanOrEqual(b.limitMicroUsd);
    expect(b.refusals).toHaveLength(0);
    // Sugestão ≠ confirmação: nenhuma justificativa registrada até o aceite humano (acceptJustification).
    expect(Number((await one(`SELECT COUNT(*) n FROM contract_justifications WHERE organization_id = ? AND workspace_id = ?`, [ORG_A, wsId])).n)).toBe(0);
  });

  it("B2) replay: mesma chave e mesmos fatos ⇒ mesma sugestão, ZERO nova execução cognitiva e nenhum evento duplicado", async () => {
    const { provider, calls } = fakeProvider();
    setActiveProvider(provider);
    const wsId = await newWorkspace();
    const k = key("b2");
    const first = await gen(wsId, k);
    const events = await recommendationEvents(wsId);
    const again = await gen(wsId, k);
    expect(calls).toHaveLength(1);
    expect(again.replayed).toBe(true);
    expect(again.suggestion).toEqual(first.suggestion);
    expect(await recommendationEvents(wsId)).toBe(events);
  });

  it("B3) payload alterado sob a mesma chave (fatos do processo mudaram) ⇒ CONFLICT, sem nova execução", async () => {
    const { provider, calls } = fakeProvider();
    setActiveProvider(provider);
    const wsId = await newWorkspace();
    const k = key("b3");
    await gen(wsId, k);
    await (await caller(operator, ORG_A)).directProcurement.importPriceResearch({ workspaceId: wsId, source: "colar", text: "Resma;10;un;25;Forn A\nResma;10;un;27;Forn B\nResma;10;un;29;Forn C", idempotencyKey: key("imp") });
    const e = await errOf(() => gen(wsId, k));
    expect(e.code).toBe("CONFLICT");
    expect(e.message).toMatch(/dados do processo diferentes/);
    expect(calls).toHaveLength(1);
  });

  it("B4) concorrência com a MESMA chave ⇒ exatamente UMA execução cognitiva; a outra recebe 'em processamento' ou o replay", async () => {
    const { provider, calls } = fakeProvider({ delayMs: 150 });
    setActiveProvider(provider);
    const wsId = await newWorkspace();
    const k = key("b4");
    const results = await Promise.allSettled([gen(wsId, k), gen(wsId, k)]);
    expect(calls).toHaveLength(1);
    const ok = results.filter((r) => r.status === "fulfilled");
    expect(ok.length).toBeGreaterThanOrEqual(1);
    for (const r of results) if (r.status === "rejected") expect(String((r.reason as Error).message)).toMatch(/em processamento/);
  });

  it("B5) recusa PREVENTIVA (orçamento inviável) ⇒ PRECONDITION_FAILED antes da IA; a chave é liberada para retomada legítima", async () => {
    const { provider, calls } = fakeProvider();
    setActiveProvider(provider);
    const wsId = await newWorkspace();
    const k = key("b5");
    const budgets = COGNITIVE_OPERATION_BUDGETS_USD as { direct_justification_suggestion: number };
    const original = budgets.direct_justification_suggestion;
    budgets.direct_justification_suggestion = 0.000001;
    try {
      const e = await errOf(() => gen(wsId, k));
      expect(e.code).toBe("PRECONDITION_FAILED");
      expect(e.message).toMatch(/Nenhuma chamada de IA foi feita/);
      expect(calls).toHaveLength(0);
    } finally { budgets.direct_justification_suggestion = original; }
    const retry = await gen(wsId, k); // mesma chave, retomada após a decisão de orçamento
    expect(retry.suggestion).not.toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("B6) modelo/tarifa NÃO reconhecidos ⇒ recusa por custo não demonstrável, sem chamada", async () => {
    const { provider, calls } = fakeProvider({ modelId: "gemini-9-ultra" });
    setActiveProvider(provider);
    const wsId = await newWorkspace();
    const e = await errOf(() => gen(wsId, key("b6")));
    expect(e.code).toBe("PRECONDITION_FAILED");
    expect(e.message).toMatch(/COGNITIVE_COST_UNPROVABLE|não demonstrável/);
    expect(calls).toHaveLength(0);
  });

  it("B7) falha transitória em TODAS as tentativas e timeout ⇒ sem sugestão, tentativas dentro do envelope; chave liberada (retomada)", async () => {
    for (const behavior of ["transient", "timeout"] as const) {
      const { provider, calls } = fakeProvider({ behavior });
      setActiveProvider(provider);
      const wsId = await newWorkspace();
      const k = key(`b7-${behavior}`);
      opened.length = 0;
      const r = await gen(wsId, k);
      expect(r.suggestion).toBeNull();
      const b = opened.find((x) => x.operation === "direct_justification_suggestion")!;
      expect(b.committedMicroUsd).toBeLessThanOrEqual(b.limitMicroUsd); // tentativas consumidas permanecem dentro do envelope
      expect(calls.length).toBeGreaterThanOrEqual(1);
      const before = calls.length;
      const okProvider = fakeProvider();
      setActiveProvider(okProvider.provider);
      const retry = await gen(wsId, k); // mesma chave: falha não fica "replayada"
      expect(retry.replayed).toBeUndefined();
      expect(retry.suggestion).not.toBeNull();
      expect(okProvider.calls).toHaveLength(1);
      expect(calls.length).toBe(before);
    }
  });

  it("B8) tenant e RBAC: outro órgão ⇒ NOT_FOUND; leitor ⇒ FORBIDDEN; chave obrigatória ⇒ BAD_REQUEST — sem chamada", async () => {
    const { provider, calls } = fakeProvider();
    setActiveProvider(provider);
    const wsId = await newWorkspace();
    expect((await errOf(() => gen(wsId, key("b8f"), foreignManager, ORG_B))).code).toBe("NOT_FOUND");
    expect((await errOf(() => gen(wsId, key("b8v"), viewer))).code).toBe("FORBIDDEN");
    const noKey = await errOf(async () => (await caller(operator, ORG_A)).directProcurement.generateJustification({ workspaceId: wsId } as never));
    expect(noKey.code).toBe("BAD_REQUEST");
    expect(calls).toHaveLength(0);
  });
  it("C6) 1ª geração determinística do checklist registra UM evento auditável; replay e 1ªs chamadas concorrentes não duplicam", async () => {
    const wsId = await newWorkspace();
    const op = await caller(operator, ORG_A);
    await op.directProcurement.selectLegalBasis({ workspaceId: wsId, legalBasis: "Lei 14.133/2021, art. 75, II" });
    const initialEvents = async () => Number((await one(`SELECT COUNT(*) n FROM process_timeline WHERE organization_id = ? AND process_id = ? AND summary LIKE 'Checklist inicial gerado%'`, [ORG_A, wsId])).n);
    expect(await initialEvents()).toBe(0);
    const [a, b] = await Promise.all([op.directProcurement.validateDocuments({ workspaceId: wsId }), (await caller(manager, ORG_A)).directProcurement.validateDocuments({ workspaceId: wsId })]);
    expect(a.documents.length).toBeGreaterThan(0);
    expect(b.documents.length).toBe(a.documents.length);
    expect(await initialEvents()).toBe(1);
    await op.directProcurement.validateDocuments({ workspaceId: wsId }); // replay: checklist já existe ⇒ nenhum evento novo
    expect(await initialEvents()).toBe(1);
    const ev = await one(`SELECT actor, summary, correlation_id FROM process_timeline WHERE organization_id = ? AND process_id = ? AND summary LIKE 'Checklist inicial gerado%'`, [ORG_A, wsId]);
    expect(String(ev.summary)).toMatch(new RegExp(`${a.documents.length} requisito\\(s\\)`));
    expect(String(ev.actor)).toMatch(/^\d+$/);
    expect(String(ev.correlation_id)).not.toBe("");
  });
});
