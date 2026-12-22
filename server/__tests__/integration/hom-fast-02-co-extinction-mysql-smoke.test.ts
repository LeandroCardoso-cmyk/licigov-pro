/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * HOM-INTEGRATED-FAST-02-REMEDIATION — P1-B (HOM-CO-CD-01) e P1-D (HOM-CT-EXT-01) contra MySQL REAL descartável (tenant SINTÉTICO).
 *
 * P1-B — o Painel de Acompanhamento do Centro de Operações passa a mostrar o progresso documental da Contratação Direta pelas
 * MESMAS fontes canônicas da Licitação (rascunho por workspace; ledger de emissão; versão oficial emitida da origem):
 *  - Direta vazia ⇒ sem progresso ("Não iniciado"); DFD + instrução em elaboração ⇒ 2 minutas, 0 emitidas, etapa formal NEW;
 *  - versão oficial EMITIDA é distinguida de minuta e de versão apenas "gerada"; contagem por TIPO (nunca por versões);
 *  - nada de outro órgão entra na contagem.
 * P1-D — minuta do termo de extinção: contrato em minuta (não formalizado) é recusado ANTES de qualquer IA/artefato, pelo router
 * real (RBAC/tenant preservados); contrato formalizado em efeitos mantém a minuta governada sem mudar o status.
 * Provider simulado (seam `invoke`); nenhuma chamada paga. Só roda com DATABASE_URL.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string) => ({ key, url: `memory://${key}` }),
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { runMigrations } from "../../bootstrap";
import { getMonitoringPanel } from "../../services/departmentOperationService";
import { createManualContract, generateContractDocument } from "../../services/contractService";
import { CONTRACT_EXTINCTION_TERM_NOT_ELIGIBLE } from "../../domain/contractWorkspace";

const DB = process.env.DATABASE_URL;
const ORG = 996851;
const ORG_B = 996852;
const RUN = Date.now().toString(36).slice(-6);
const U = { operator: 0, viewer: 0, operatorB: 0 };
let conn: mysql.Connection;
let seq = 0;

async function caller(userId: number, org = ORG) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `hf02-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-hf02-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}

async function cleanup() {
  for (const org of [ORG, ORG_B]) {
    for (const [t, col] of [
      ["official_document_artifacts", "tenant_id"], ["official_document_timeline", "tenant_id"], ["official_documents", "tenant_id"],
      ["official_document_promotions", "organization_id"], ["generated_documents", "organization_id"],
      ["direct_procurement_workspaces", "organization_id"],
      ["contract_ws_documents", "organization_id"], ["contract_workspaces", "organization_id"], ["operational_events", "organization_id"],
      ["process_timeline", "organization_id"], ["activity_logs", "organizationId"], ["idempotency_keys", "organizationId"],
      ["organization_members", "organizationId"],
    ] as const) {
      await conn.execute(`DELETE FROM ${t} WHERE ${col} = ?`, [org]).catch(() => {});
    }
  }
}

const id = (p: string) => `${p}${RUN}`.slice(0, 20);
let fx = 0;
const fxId = (p: string) => `${p}${RUN}${(++fx).toString(36)}`.slice(0, 20);
async function direct(org: number, wsId: string, num: string) {
  await conn.execute("INSERT INTO direct_procurement_workspaces (id, organization_id, process_number, object, procurement_type, current_stage, status) VALUES (?, ?, ?, ?, 'dispensa', 'NEW', 'rascunho')",
    [wsId, org, num, `[SINTÉTICO HF02] ${num}`]);
}
async function draft(org: number, processId: string, kind: string, content = "Minuta sintética em elaboração.") {
  await conn.execute("INSERT INTO generated_documents (id, organization_id, process_id, kind, title, content, status) VALUES (?, ?, ?, ?, ?, ?, 'rascunho')",
    [fxId("hfg"), org, processId, kind, `${kind} sintético`, content]);
}
async function official(org: number, origin: string, type: string, status: string, version = 1) {
  await conn.execute("INSERT INTO official_documents (id, tenant_id, business_domain, document_type, origin, title, version, status, content) VALUES (?, ?, 'contratacao_direta', ?, ?, ?, ?, ?, 'x')",
    [fxId("hfo"), org, type, origin, `${type} oficial sintético`, version, status]);
}

describe.skipIf(!DB)("HOM-FAST-02 — P1-B progresso da Direta no CO e P1-D termo de extinção (MySQL real)", { timeout: 120_000 }, () => {
  const EMPTY = id("hfE");
  const DRAFTED = id("hfD");
  const EMITTED = id("hfX");
  const OTHER = id("hfB");

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanup();
    for (const org of [ORG, ORG_B]) {
      await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [org, `Prefeitura Sintética HF02 ${org}`, `hf02-sintetica-${org}`]);
    }
    for (const k of Object.keys(U) as Array<keyof typeof U>) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`hf02-${k}-${RUN}`, `Sintético ${k}`, `hf02-${k}-${RUN}@teste.local`]);
      U[k] = r.insertId;
    }
    for (const [org, u, role] of [[ORG, U.operator, "operator"], [ORG, U.viewer, "viewer"], [ORG_B, U.operatorB, "operator"]] as const) {
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, u, role]);
    }
    // P1-B — fixtures SINTÉTICAS (equivalentes a CD01: DFD + instrução persistidos, etapa NEW, nada emitido).
    await direct(ORG, EMPTY, "HF02-CD-VAZIA");
    await direct(ORG, DRAFTED, "HF02-CD01-EQ");
    await draft(ORG, DRAFTED, "dfd");
    await draft(ORG, DRAFTED, "instrucao_direta");
    await draft(ORG, DRAFTED, "etp", "   "); // rascunho vazio não é minuta elaborada
    await direct(ORG, EMITTED, "HF02-CD-EMITIDA");
    await draft(ORG, EMITTED, "dfd");
    await draft(ORG, EMITTED, "tr");
    await official(ORG, EMITTED, "dfd", "emitido", 1);
    await official(ORG, EMITTED, "dfd", "emitido", 2); // 2ª versão do MESMO tipo não conta duas vezes
    await official(ORG, EMITTED, "tr", "gerado", 1);   // versão só "gerada" (composição) não é emissão
    await official(ORG, EMITTED, "ratificacao", "emitido", 1); // ato tem acompanhamento próprio: fora da elaboração
    // Outro órgão: mesma natureza de dados apontando para o id da Direta do ORG ⇒ nunca contado.
    await direct(ORG_B, OTHER, "HF02-OUTRO-ORGAO");
    await draft(ORG_B, DRAFTED, "tr");
    await official(ORG_B, DRAFTED, "tr", "emitido", 1);
  }, 300_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanup().catch(() => {});
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`hf02-%-${RUN}`]).catch(() => {});
    await conn.query("DELETE FROM organizations WHERE id IN (?, ?)", [ORG, ORG_B]).catch(() => {});
    await conn.end();
  });

  it("P1-B — Direta vazia sem progresso; DFD + instrução ⇒ 2 minutas/0 emitidas com etapa NEW; emitida distinguida; isolamento", async () => {
    const panel = await getMonitoringPanel({ organizationId: ORG, today: "2026-12-17" });
    const row = (wsId: string) => panel.find((r) => r.origin === "contratacao_direta" && r.processId === wsId)!;
    expect(row(EMPTY).documentProgress).toEqual({ drafted: 0, emitted: 0 });
    expect(row(EMPTY).situation).toBe("cinza");
    expect(row(DRAFTED).documentProgress).toEqual({ drafted: 2, emitted: 0 });
    expect(row(DRAFTED).currentStage).toBe("NEW");
    expect(row(DRAFTED).situation).toBe("cinza"); // marco formal preservado (a tela explicita "Em elaboração (sem marco formal)")
    expect(row(EMITTED).documentProgress).toEqual({ drafted: 2, emitted: 1 });
    expect(panel.some((r) => r.processId === OTHER)).toBe(false);
    const other = await getMonitoringPanel({ organizationId: ORG_B, today: "2026-12-17" });
    expect(other.find((r) => r.processId === OTHER)!.documentProgress).toEqual({ drafted: 0, emitted: 0 });
  });

  it("P1-D — contrato em minuta: router recusa o termo de extinção ANTES de IA/artefato; RBAC e tenant preservados", async () => {
    const ct = await createManualContract({
      organizationId: ORG, contractNumber: `HF02-CT01-${RUN}`, contractor: "Fornecedor Sintético HF02",
      object: "[SINTÉTICO HF02] Contrato em minuta, sem formalização.", value: 100, term: "Prazo sintético: 30 dias",
      correlationId: "hf02-ct01", createdBy: U.operator,
    });
    const before = await rows("SELECT id FROM official_documents WHERE tenant_id = ? AND origin = ?", [ORG, ct.id]);

    const op = await caller(U.operator);
    const loaded: any = await op.contractWorkspace.loadContract({ contractId: ct.id });
    expect(loaded.extinctionTermEligibility).toEqual({ eligible: false, reason: expect.stringContaining("não formalizado") });

    const refused = await err(op.contractWorkspace.generateDocuments({ contractId: ct.id, kind: "rescisao" }));
    expect(refused?.code).toBe("PRECONDITION_FAILED");
    expect(refused?.message).toContain(CONTRACT_EXTINCTION_TERM_NOT_ELIGIBLE);
    // Seam de IA: a recusa acontece antes de qualquer execução cognitiva.
    const calls: string[] = [];
    const svc = await err(generateContractDocument({ organizationId: ORG, contractId: ct.id, kind: "rescisao", correlationId: "hf02-direct", actorUserId: U.operator, invoke: async (p) => { calls.push(p); return "x"; } }));
    expect(svc?.message).toContain(CONTRACT_EXTINCTION_TERM_NOT_ELIGIBLE);
    expect(calls).toHaveLength(0);
    expect(await rows("SELECT id FROM contract_ws_documents WHERE organization_id = ? AND contract_id = ?", [ORG, ct.id])).toHaveLength(0);
    expect(await rows("SELECT id FROM official_documents WHERE tenant_id = ? AND origin = ?", [ORG, ct.id])).toHaveLength(before.length);
    expect((await rows("SELECT status FROM contract_workspaces WHERE id = ?", [ct.id]))[0].status).toBe("minuta");

    // RBAC (viewer) e outro órgão continuam recusados antes de tudo.
    expect((await err((await caller(U.viewer)).contractWorkspace.generateDocuments({ contractId: ct.id, kind: "rescisao" })))?.code).toBe("FORBIDDEN");
    expect((await err((await caller(U.operatorB, ORG_B)).contractWorkspace.generateDocuments({ contractId: ct.id, kind: "rescisao" })))?.code).toBe("NOT_FOUND");
  });

  it("P1-D — contrato formalizado em efeitos (simulado no banco descartável): minuta governada do termo, sem mudar o status", async () => {
    const ct = await createManualContract({
      organizationId: ORG, contractNumber: `HF02-CT02-${RUN}`, contractor: "Fornecedor Sintético HF02",
      object: "[SINTÉTICO HF02] Contrato vigente simulado.", value: 100, term: "Prazo sintético: 30 dias",
      correlationId: "hf02-ct02", createdBy: U.operator,
    });
    // Somente no banco descartável: estado formalizado simulado (nunca em staging).
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE id = ? AND organization_id = ?", [ct.id, ORG]);
    const calls: string[] = [];
    const out = await generateContractDocument({ organizationId: ORG, contractId: ct.id, kind: "rescisao", correlationId: "hf02-ct02-gen", actorUserId: U.operator, invoke: async (p) => { calls.push(p); return "Análise de apoio (simulada)."; } });
    expect(calls.length).toBeGreaterThan(0);
    expect(out.document?.kind).toBe("rescisao");
    const off = await rows<{ status: string; document_type: string }>("SELECT status, document_type FROM official_documents WHERE id = ?", [out.officialDocumentId]);
    expect(off[0]).toEqual({ status: "gerado", document_type: "rescisao" }); // minuta revisável; nenhuma emissão
    expect((await rows("SELECT status FROM contract_workspaces WHERE id = ?", [ct.id]))[0].status).toBe("vigente"); // nenhum ato autônomo
  });
});
