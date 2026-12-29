/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * OPERATIONAL-STABILIZATION-01 (A) — parecer jurídico INTERNO sobre a versão EXATA da minuta do contrato satisfaz o controle jurídico da
 * formalização (ativação), em MySQL real descartável, tenant SINTÉTICO, rotas reais (contractWorkspace + legalOpinionWorkspace).
 *
 *  1  a solicitação fixa, no servidor, a versão vigente da minuta (id + versão + hash do conteúdo); documentos informados pelo cliente são ignorados
 *  2  parecer não governado/pendente, desfavorável ou com ressalvas não atendidas ⇒ recusa
 *  3  parecer sobre versão anterior ⇒ CONTRACT_ACTIVATION_TERM_STALE (obsoleto); solicitação sem o hash (padrão anterior) ⇒ recusa
 *  4  parecer de OUTRO contrato e outro órgão ⇒ recusa; mesmo correlationId não reabre a solicitação vinculada
 *  5  parecer governado sobre a versão vigente ⇒ formaliza; a minuta NÃO é alterada; o ato fixa versão, solicitação e resposta; replay idempotente
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (pareceres sintéticos emitidos por usuário sintético em banco descartável).
 */
import { createHash } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string) => ({ key, url: `memory://${key}` }),
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { runMigrations } from "../../bootstrap";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { generateOfficialDocument } from "../../services/documentEngineService";
import { requestInstitutionalReview } from "../../services/institutionalRequestService";
import { documentReferenceSnapshot } from "../../domain/documentReference";
import { contractTermSnapshotSource } from "../../domain/contractLifecycle";
import { todaySaoPaulo } from "../helpers/addendumLegalControl";
import { syntheticCnpj } from "../helpers/institutionalTemplatesE2eWorld";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 996511;
const ORG_X = 996512;
const TODAY = todaySaoPaulo();
const day = (d: number) => { const t = new Date(`${TODAY}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };

let conn: mysql.Connection;
let seq = 0;
const U = { manager: 0, operator: 0, lawyer: 0, managerX: 0 };
const key = (p: string) => `os1-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const count = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org = ORG, correlationId = `corr-os1-${++seq}`) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `os1-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function cleanup() {
  for (const org of [ORG, ORG_X]) {
    for (const [t, col] of [
      ["official_document_artifacts", "tenant_id"], ["official_document_timeline", "tenant_id"], ["official_documents", "tenant_id"],
      ["contract_workspaces", "organization_id"], ["contract_ws_documents", "organization_id"], ["operational_events", "organization_id"], ["operational_timeline", "organization_id"],
      ["legal_opinion_workspaces", "organization_id"], ["legal_opinion_drafts", "organization_id"], ["legal_opinion_versions", "organization_id"],
      ["legal_opinion_history", "organization_id"], ["lawyer_assignments", "organization_id"], ["institutional_requests", "organization_id"],
      ["institutional_responses", "organization_id"], ["request_assignments", "organization_id"], ["request_timelines", "organization_id"],
      ["request_notifications", "organization_id"], ["document_references", "organization_id"], ["institutional_decisions", "organization_id"],
      ["ai_execution_audits", "organization_id"], ["process_timeline", "organization_id"], ["idempotency_keys", "organizationId"], ["organization_members", "organizationId"],
    ] as const) {
      await conn.execute(`DELETE FROM ${t} WHERE ${col} = ?`, [org]).catch(() => {});
    }
  }
}

describe.skipIf(!DB)("OPERATIONAL-STABILIZATION-01 — parecer interno vinculado à versão exata da minuta do contrato (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanup();
    for (const org of [ORG, ORG_X]) {
      await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
        [org, `Órgão Sintético OS1 ${org}`, `os1-sintetico-${org}`]);
      await saveInstitutionalIdentity(org, { organizationName: `Órgão Sintético OS1 ${org}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 1", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
    }
    for (const k of Object.keys(U) as Array<keyof typeof U>) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`os1-${k}-${RUN}`, `Sintético ${k}`, `os1-${k}-${RUN}@teste.local`]);
      U[k] = r.insertId;
    }
    for (const [org, u, role] of [[ORG, U.manager, "manager"], [ORG, U.operator, "operator"], [ORG, U.lawyer, "operator"], [ORG_X, U.managerX, "manager"]] as const) {
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, u, role]);
    }
  }, 300_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanup();
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`os1-%-${RUN}`]).catch(() => {});
    await conn.query("DELETE FROM organizations WHERE id IN (?, ?)", [ORG, ORG_X]).catch(() => {});
    await conn.end();
  });

  /** Fluxo governado do Parecer Jurídico (procurador sintético; evidência de mecanismo — não é parecer real). */
  async function issueOpinion(requestId: string, conclusionType: "favoravel" | "desfavoravel" | "com_ressalvas") {
    const lo = (await caller(U.lawyer)).legalOpinionWorkspace;
    const { workspace } = await lo.receiveRequest({ requestId });
    await lo.createDraft({ workspaceId: workspace.id, opinionType: "LEGAL_OPINION_INITIAL", report: "Relatório sintético.", foundation: "Art. 53 da Lei 14.133/2021 (texto sintético de teste).", conclusion: `Conclusão sintética (${conclusionType}).`, conclusionType });
    await lo.signOpinion({ workspaceId: workspace.id, method: "manual", idempotencyKey: key("sig") });
    await lo.returnOpinion({ workspaceId: workspace.id });
  }
  async function newMinutaContract(tag: string) {
    const r = (await (await caller(U.operator)).contractWorkspace.createManual({
      idempotencyKey: key(`ct-${tag}`), contractNumber: `OS1-${tag}-${RUN}`, contractor: "Fornecedora Sintética Ltda", object: `Objeto sintético ${tag}`, value: 1000, term: "12 meses",
    } as any)) as any;
    const ws = r.workspace ?? r;
    expect(ws.status).toBe("minuta");
    return ws as { id: string; contractNumber: string };
  }
  const minuta = (contractId: string, content: string) => generateOfficialDocument({ organizationId: ORG, businessDomain: "contratos", documentType: "contrato", origin: contractId, title: "Minuta sintética", content, author: String(U.manager), correlationId: key("doc") } as any) as Promise<any>;
  const signature = { signedOn: day(-1), signedInstrumentReference: "Contrato sintético assinado nº 1/2026", signatories: [{ name: "Autoridade Sintética", role: "Prefeito(a) — sintético" }, { name: "Representante Sintético", role: "Sócio — sintético" }] };

  it("1–5: vínculo fixado pelo servidor, recusas (pendente, desfavorável, ressalvas, obsoleto, sem hash, outro contrato/órgão) e formalização pela versão exata", async () => {
    const mgr = await caller(U.manager);
    const opr = await caller(U.operator);
    const ws = await newMinutaContract("a");
    const v1 = await minuta(ws.id, "CONTRATO — minuta sintética v1");
    const activate = (over: Record<string, unknown>, as = mgr) => as.contractWorkspace.activateContract({
      contractId: ws.id, mode: "interno", authorityName: "Autoridade Sintética", authorityRole: "Prefeito(a) — sintético", signature, idempotencyKey: key("act"), ...over,
    } as any) as Promise<any>;
    const pin = (d: any) => ({ documentId: d.id, version: d.version, contentHash: sha(d.content) });
    const refsOf = (requestId: string) => rows<{ document_id: string; version: number; snapshot: string; origin_domain: string }>("SELECT document_id, version, snapshot, origin_domain FROM document_references WHERE request_id = ? AND organization_id = ?", [requestId, ORG]);

    // 1) Pedido pela rota real: o servidor ignora os documentos do cliente e fixa a versão vigente (id + versão + hash).
    const r0 = await opr.contractWorkspace.requestLegalOpinion({ contractId: ws.id, documents: [{ documentId: "documento-forjado", version: 99 }] } as any);
    const [req0] = await rows<{ reference_document_id: string; title: string }>("SELECT reference_document_id, title FROM institutional_requests WHERE id = ? AND organization_id = ?", [r0.requestId, ORG]);
    expect(req0.reference_document_id).toBe(ws.id);
    expect(req0.title).toContain(`(v${v1.version})`);
    expect(await refsOf(r0.requestId)).toEqual([{ document_id: v1.id, version: v1.version, origin_domain: "contratos",
      snapshot: documentReferenceSnapshot("contratos", v1.id, v1.version, contractTermSnapshotSource(sha(v1.content))) }]);
    let st = (await opr.contractWorkspace.contractLifecycleState({ contractId: ws.id } as any)) as any;
    expect(st.internalOpinions.map((o: any) => [o.requestId, o.binding, o.eligible])).toEqual([[r0.requestId, "corresponde", false]]);

    // 2) Ainda sem parecer governado ⇒ recusa; desfavorável ⇒ recusa; com ressalvas sem registro do atendimento ⇒ recusa.
    expect((await err(activate({ termPin: pin(v1), legalControl: { legalOpinionRequestId: r0.requestId } })))?.message).toMatch(/CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED/);
    await issueOpinion(r0.requestId, "desfavoravel");
    expect((await err(activate({ termPin: pin(v1), legalControl: { legalOpinionRequestId: r0.requestId } })))?.message).toMatch(/CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED.*desfavoravel/);
    const r1 = await (await caller(U.operator)).contractWorkspace.requestLegalOpinion({ contractId: ws.id }); // cada requisição tem seu correlationId
    await issueOpinion(r1.requestId, "favoravel");

    // 3) Nova versão da minuta depois do parecer favorável ⇒ o parecer da v1 é OBSOLETO para a v2.
    const v2 = await minuta(ws.id, "CONTRATO — minuta sintética v2");
    expect((await err(activate({ termPin: pin(v2), legalControl: { legalOpinionRequestId: r1.requestId } })))?.message).toMatch(/CONTRACT_ACTIVATION_TERM_STALE.*outra versão/);
    // Solicitação no padrão ANTERIOR (documentos informados, sem o hash) sobre a v2, mesmo governada e favorável ⇒ sem vínculo verificável.
    const legacy = await requestInstitutionalReview({ organizationId: ORG, sourceDomain: "contratos", destinationDomain: "parecer_juridico", requestType: "LEGAL_OPINION_INITIAL",
      referenceProcessId: ws.id, title: "Parecer — padrão anterior (sintético)", requestedBy: U.operator, documents: [{ documentId: v2.id, version: v2.version }], correlationId: key("legacy") });
    await issueOpinion(legacy.request.id, "favoravel");
    expect((await err(activate({ termPin: pin(v2), legalControl: { legalOpinionRequestId: legacy.request.id } })))?.message).toMatch(/CONTRACT_ACTIVATION_TERM_STALE.*não fixou a versão exata/);

    // 4) Parecer vinculado à v2, com ressalvas.
    const sameCorr = await caller(U.operator, ORG, `corr-os1-fixed-${RUN}`);
    const r2 = await sameCorr.contractWorkspace.requestLegalOpinion({ contractId: ws.id });
    // mesmo correlationId não reabre nem estende a solicitação vinculada à versão
    expect((await err(sameCorr.contractWorkspace.requestLegalOpinion({ contractId: ws.id })))?.message).toMatch(/REQUEST_ALREADY_REGISTERED/);
    expect((await refsOf(r2.requestId)).map((r) => [r.document_id, r.version])).toEqual([[v2.id, v2.version]]);
    await issueOpinion(r2.requestId, "com_ressalvas");
    expect((await err(activate({ termPin: pin(v2), legalControl: { legalOpinionRequestId: r2.requestId } })))?.message).toMatch(/CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED.*ressalvas/);
    st = (await opr.contractWorkspace.contractLifecycleState({ contractId: ws.id } as any)) as any;
    expect(st.internalOpinions.filter((o: any) => o.eligible).map((o: any) => o.requestId)).toEqual([r2.requestId]);
    expect(st.internalOpinions.find((o: any) => o.requestId === r1.requestId).binding).toBe("outra_versao");
    // Parecer deste contrato não serve a outro contrato; outro órgão não enxerga; operador não formaliza.
    const other = await newMinutaContract("b");
    const o1 = await minuta(other.id, "CONTRATO B — minuta sintética v1");
    expect((await err(mgr.contractWorkspace.activateContract({ contractId: other.id, mode: "interno", authorityName: "Autoridade Sintética", authorityRole: "Cargo sintético", signature, termPin: pin(o1),
      legalControl: { legalOpinionRequestId: r2.requestId, reservationsAddressed: "Ressalva atendida (sintético) na cláusula indicada." }, idempotencyKey: key("act-b") } as any)))?.message).toMatch(/CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED.*não é um parecer jurídico governado deste contrato/);
    const reserved = { legalOpinionRequestId: r2.requestId, reservationsAddressed: "Ressalva atendida (sintético) na cláusula indicada." };
    expect((await err(activate({ termPin: pin(v2), legalControl: reserved }, await caller(U.managerX, ORG_X))))?.code).toBe("NOT_FOUND");
    expect((await err(activate({ termPin: pin(v2), legalControl: reserved }, opr)))?.code).toBe("FORBIDDEN");
    expect(await count("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'contract.activation' AND subject_id = ?", [ORG, ws.id])).toBe(0);

    // 5) Parecer governado sobre a versão vigente + ressalvas atendidas ⇒ formaliza; replay da mesma chave não grava de novo.
    const kAct = key("act-ok");
    const ok = await activate({ termPin: pin(v2), legalControl: reserved, idempotencyKey: kAct });
    expect(ok.replayed).toBe(false);
    expect((await activate({ termPin: pin(v2), legalControl: reserved, idempotencyKey: kAct })).replayed).toBe(true);
    expect((await rows<{ status: string }>("SELECT status FROM contract_workspaces WHERE id = ? AND organization_id = ?", [ws.id, ORG]))[0].status).toBe("vigente");
    st = (await opr.contractWorkspace.contractLifecycleState({ contractId: ws.id } as any)) as any;
    expect(st.activation.payload.term).toEqual({ documentId: v2.id, version: v2.version, contentHash: sha(v2.content) });
    expect(st.activation.payload.legalControl).toMatchObject({ kind: "parecer_interno", recordId: r2.requestId, conclusion: "com_ressalvas", verification: "PARECER_GOVERNADO_NO_SISTEMA" });
    expect(typeof st.activation.payload.legalControl.responseId).toBe("string");
    // A minuta examinada NÃO foi alterada para citar o parecer: nenhuma versão nova, conteúdo intacto.
    expect((await rows<{ version: number; content: string }>("SELECT version, content FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'contrato' ORDER BY version", [ORG, ws.id]))
      .map((d) => [d.version, d.content])).toEqual([[v1.version, "CONTRATO — minuta sintética v1"], [v2.version, "CONTRATO — minuta sintética v2"]]);
    expect(await count("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'contract.activation' AND subject_id = ?", [ORG, ws.id])).toBe(1);
  }, 300_000);
});
