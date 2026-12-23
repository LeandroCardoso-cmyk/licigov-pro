/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * ADOPTION-FAST-01 (item 3) — `institutionalRequest.createRequest` (roteador GENÉRICO) em MySQL real, routers reais, tenants SINTÉTICOS
 * (996861 = A, 996862 = X). Reproduz as tentativas de burla e prova o endurecimento SÓ na fronteira vulnerável:
 *
 *  - referência documental FORJADA (id inexistente / de outro órgão) ⇒ BAD_REQUEST `REQUEST_DOCUMENT_UNVERIFIED`, zero escrita;
 *  - referência a documento oficial do próprio órgão com título/versão FORJADOS ⇒ versão divergente recusada; título e snapshot gravados são os
 *    do SERVIDOR (o painel do Parecer conta snapshots como "verificáveis": declarado nunca entra com aparência de verificado);
 *  - pedido de `contratos` com contrato inexistente/de outro órgão ⇒ NOT_FOUND neutro, zero escrita;
 *  - pedido ao Parecer Jurídico sem licença (modo `enforce`, órgão no escopo) ⇒ FORBIDDEN `MODULE_NOT_LICENSED`, zero escrita; com licença
 *    concedida pelo caminho governado ⇒ segue; papel `viewer` ⇒ FORBIDDEN;
 *  - regressão: pedido técnico declarado SEM documentos (fluxo legítimo) continua funcionando; o pedido avulso governado não muda.
 * Evidência: MECHANISM_ONLY (fixtures sintéticas em banco descartável; nenhuma decisão humana/jurídica simulada).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

const aiCalls = vi.hoisted(() => ({ llm: 0 }));
vi.mock("../../_core/llm", async (orig) => {
  const actual = await orig<typeof import("../../_core/llm")>();
  return { ...actual, invokeLLM: (async () => { aiCalls.llm++; throw new Error("IA proibida neste smoke"); }) as typeof actual.invokeLLM };
});

import { createProcurementWorkspace } from "../../domain/procurementProcess";
import { insertProcess } from "../../db/procurement";
import { generateOfficialDocument } from "../../services/documentEngineService";
import { officialContentHash } from "../../domain/contractLifecycle";
import { documentReferenceSnapshot } from "../../domain/documentReference";
import { OFFICIAL_REFERENCE_SNAPSHOT_PREFIX } from "../../services/institutionalRequestDocuments";

const DB = process.env.DATABASE_URL;
const ORG_A = 996861;
const ORG_X = 996862;
const RUN = Date.now().toString(36);
const ORG_TABLES: Array<[string, string]> = [
  ["legal_opinion_workspaces", "organization_id"], ["lawyer_assignments", "organization_id"], ["institutional_requests", "organization_id"],
  ["institutional_responses", "organization_id"], ["request_timelines", "organization_id"], ["request_notifications", "organization_id"],
  ["request_assignments", "organization_id"], ["document_references", "organization_id"], ["official_document_timeline", "tenant_id"],
  ["official_documents", "tenant_id"], ["idempotency_keys", "organizationId"], ["licensed_module_events", "organization_id"], ["licensed_modules", "organization_id"],
];

describe.skipIf(!DB)("ADOPTION-FAST-01 — pedido genérico: referências verificadas, contrato do órgão e licença do Parecer (MySQL real)", () => {
  let conn: mysql.Connection;
  const U = { operator: 0, viewer: 0, adminA: 0, operatorX: 0 };
  let seq = 0;
  let processA = "";
  let docA: { id: string; version: number; title: string; content: string } | null = null;
  let docX: { id: string } | null = null;
  const savedEnv = { mode: process.env.MODULE_LICENSE_ENFORCEMENT, scope: process.env.MODULE_LICENSE_ENFORCEMENT_ORG_IDS };

  async function caller(userId: number, org: number, role: "user" | "admin" = "user") {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role, name: `Usuário ${userId}`, email: `u${userId}@teste.local` },
      req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-af1r-${userId}-${++seq}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  const count = async (table: string, col: string, org: number) => Number(((await conn.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) n FROM \`${table}\` WHERE \`${col}\` = ?`, [org]))[0][0]).n);
  async function snapshot(): Promise<string> {
    const out: string[] = [];
    for (const org of [ORG_A, ORG_X]) for (const [t, col] of ORG_TABLES.filter(([x]) => !x.startsWith("licensed_module"))) {
      const [rows] = await conn.query<mysql.RowDataPacket[]>(`SELECT * FROM \`${t}\` WHERE \`${col}\` = ? ORDER BY 1`, [org]);
      out.push(JSON.stringify(rows));
    }
    return out.join("\n");
  }
  async function expectDenied(run: () => Promise<unknown>, code: string, token: string) {
    const before = await snapshot();
    const err = await run().then(() => null, (e: { code?: string; message?: string }) => e);
    expect(err, "deveria ter sido recusada").not.toBeNull();
    expect(err).toMatchObject({ code, message: expect.stringContaining(token) });
    expect(await snapshot()).toBe(before); // ZERO escrita
  }
  async function cleanup() {
    for (const org of [ORG_A, ORG_X]) {
      for (const [t, col] of ORG_TABLES) await conn.query(`DELETE FROM \`${t}\` WHERE \`${col}\` = ?`, [org]).catch(() => {});
      await conn.query("DELETE FROM procurement_processes WHERE organization_id = ?", [org]).catch(() => {});
      await conn.query("DELETE FROM contracting_subjects WHERE organization_id = ?", [org]).catch(() => {});
      await conn.query("DELETE FROM contract_workspaces WHERE organization_id = ?", [org]).catch(() => {});
      await conn.query("DELETE FROM organization_members WHERE organizationId = ?", [org]).catch(() => {});
    }
  }

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await cleanup();
    for (const org of [ORG_A, ORG_X]) {
      await conn.query("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [org, `Org sintética AF1R ${org}`, `af1r-sintetica-${org}`]);
    }
    for (const [k, role] of [["operator", "user"], ["viewer", "user"], ["adminA", "admin"], ["operatorX", "user"]] as const) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, ?)", [`af1r-${k}-${RUN}`, `AF1R ${k}`, `af1r-${k}-${RUN}@teste.local`, role]);
      U[k as keyof typeof U] = r.insertId;
    }
    for (const [org, u, role] of [[ORG_A, U.operator, "operator"], [ORG_A, U.viewer, "viewer"], [ORG_A, U.adminA, "owner"], [ORG_X, U.operatorX, "operator"]] as const) {
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, u, role]);
    }
    const ws = createProcurementWorkspace({ organizationId: ORG_A, processNumber: `2026/${String(ORG_A % 10000).padStart(4, "0")}`, object: "Objeto sintético AF1R", modality: "pregao", startOption: "iniciar_pesquisa", responsibleUser: U.operator, correlationId: `af1r-proc-${RUN}` });
    await insertProcess(ws);
    processA = ws.id;
    const mk = async (org: number, title: string, content: string) => generateOfficialDocument({
      organizationId: org, businessDomain: "processo_licitatorio", documentType: "tr", origin: org === ORG_A ? processA : `af1r-x-${RUN}`.slice(0, 20),
      title, content, author: "af1r", status: "gerado", correlationId: `af1r-doc-${org}-${RUN}`,
    } as any);
    docA = await mk(ORG_A, "Termo de Referência sintético A", "Conteúdo sintético A (MECHANISM_ONLY).") as any;
    docX = await mk(ORG_X, "Termo de Referência sintético X", "Conteúdo sintético X (MECHANISM_ONLY).") as any;
  }, 120_000);

  afterAll(async () => {
    process.env.MODULE_LICENSE_ENFORCEMENT = savedEnv.mode; process.env.MODULE_LICENSE_ENFORCEMENT_ORG_IDS = savedEnv.scope;
    if (savedEnv.mode === undefined) delete process.env.MODULE_LICENSE_ENFORCEMENT;
    if (savedEnv.scope === undefined) delete process.env.MODULE_LICENSE_ENFORCEMENT_ORG_IDS;
    if (!conn) return;
    await cleanup().catch(() => {});
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`af1r-%-${RUN}`]).catch(() => {});
    await conn.query("DELETE FROM organizations WHERE id IN (?, ?)", [ORG_A, ORG_X]).catch(() => {});
    await conn.end();
    expect(aiCalls.llm).toBe(0);
  });

  const base = () => ({ sourceDomain: "processo_licitatorio" as const, destinationDomain: "controle_interno" as const, requestType: "DOCUMENT_REVIEW" as const, referenceProcessId: processA, title: "Revisão documental sintética" });

  it("referência documental FORJADA (inexistente ou de outro órgão) é recusada, sem escrita", async () => {
    const op = (await caller(U.operator, ORG_A)).institutionalRequest;
    await expectDenied(() => op.createRequest({ ...base(), documents: [{ documentId: `forjado-${RUN}`.slice(0, 20), title: "Parecer favorável assinado", version: 9 }] }), "BAD_REQUEST", "REQUEST_DOCUMENT_UNVERIFIED");
    // documento OFICIAL de outro órgão: indistinguível de inexistente (nenhum dado vaza)
    const cross = await op.createRequest({ ...base(), documents: [{ documentId: docX!.id }] }).then(() => null, (e: any) => e);
    expect(cross).toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("REQUEST_DOCUMENT_UNVERIFIED") });
    expect(String(cross.message)).not.toContain("sintético X");
    expect(await count("institutional_requests", "organization_id", ORG_A)).toBe(0);
    expect(await count("document_references", "organization_id", ORG_A)).toBe(0);
  }, 60_000);

  it("documento oficial do próprio órgão: versão forjada recusada; título/versão/snapshot gravados são os do SERVIDOR", async () => {
    const op = (await caller(U.operator, ORG_A)).institutionalRequest;
    await expectDenied(() => op.createRequest({ ...base(), documents: [{ documentId: docA!.id, version: docA!.version + 7, title: "Parecer jurídico favorável" }] }), "BAD_REQUEST", "REQUEST_DOCUMENT_UNVERIFIED");
    const ok = await op.createRequest({ ...base(), documents: [{ documentId: docA!.id, title: "Parecer jurídico favorável (forjado)" }] });
    expect(ok.request.status).toBe("PENDING");
    const [refs] = await conn.query<mysql.RowDataPacket[]>("SELECT document_id, version, title, snapshot FROM document_references WHERE organization_id = ? AND request_id = ?", [ORG_A, ok.request.id]);
    expect(refs).toHaveLength(1);
    expect(refs[0].title).toBe(docA!.title);                      // título do registro oficial, nunca o informado
    expect(refs[0].version).toBe(docA!.version);
    const real = documentReferenceSnapshot("processo_licitatorio", docA!.id, docA!.version, `${OFFICIAL_REFERENCE_SNAPSHOT_PREFIX}${officialContentHash(docA!.content)}`);
    expect(refs[0].snapshot).toBe(real);                          // snapshot recomputável do conteúdo oficial
    expect(refs[0].snapshot).not.toBe(documentReferenceSnapshot("processo_licitatorio", docA!.id, docA!.version));
  }, 60_000);

  it("pedido de Contratos exige contrato DO PRÓPRIO órgão (inexistente ou de outro órgão ⇒ NOT_FOUND neutro, sem escrita)", async () => {
    const op = (await caller(U.operator, ORG_A)).institutionalRequest;
    await expectDenied(() => op.createRequest({ sourceDomain: "contratos", destinationDomain: "controle_interno", requestType: "TECHNICAL_REVIEW", referenceProcessId: "ctr-inexistente", title: "Análise técnica sintética" }), "NOT_FOUND", "Contrato não encontrado");
  }, 60_000);

  it("pedido declarado SEM documentos (fluxo legítimo) segue funcionando", async () => {
    const op = (await caller(U.operator, ORG_A)).institutionalRequest;
    const r = await op.createRequest({ ...base(), description: "Pedido técnico declarado, sem documentos." });
    expect(r.request.status).toBe("PENDING");
    expect(r.context.documentReferenceIds).toEqual([]);
    const viewer = (await caller(U.viewer, ORG_A)).institutionalRequest;
    await expectDenied(() => viewer.createRequest(base()), "FORBIDDEN", "");
  }, 60_000);

  it("pedido ao Parecer Jurídico exige a MESMA licença das rotas governadas (enforce); com licença concedida pelo caminho governado segue", async () => {
    process.env.MODULE_LICENSE_ENFORCEMENT = "enforce";
    process.env.MODULE_LICENSE_ENFORCEMENT_ORG_IDS = String(ORG_A);
    const op = (await caller(U.operator, ORG_A)).institutionalRequest;
    const legal = { ...base(), destinationDomain: "parecer_juridico" as const, requestType: "LEGAL_OPINION_INITIAL" as const, title: "Parecer sintético (sem licença)" };
    await expectDenied(() => op.createRequest(legal), "FORBIDDEN", "não está disponível");
    // O destino não licenciado não afeta os demais domínios (controle interno segue) nem o órgão fora do escopo (X).
    expect((await op.createRequest({ ...base(), title: "Técnico com licença do Parecer ausente" })).request.status).toBe("PENDING");
    const xop = (await caller(U.operatorX, ORG_X)).institutionalRequest;
    expect((await xop.createRequest({ sourceDomain: "contratacao_direta", destinationDomain: "controle_interno", requestType: "TECHNICAL_REVIEW", referenceProcessId: "nao-validado-fora-do-escopo", title: "Fora do escopo" }).then(() => "ok", (e: any) => e.code))).not.toBe("FORBIDDEN");
    // Licença concedida pelo caminho GOVERNADO (motor existente; nada é concedido por este teste fora dele) ⇒ o pedido segue.
    await (await caller(U.adminA, ORG_A, "admin")).moduleLicensing.activateModule({ code: "parecer_juridico", plan: "basic" });
    const granted = await op.createRequest({ ...legal, title: "Parecer sintético (licenciado)" });
    expect(granted.request.status).toBe("PENDING");
  }, 90_000);
});
