/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * INTEGRATION-FINAL-02 (A) — parecer jurídico do PROCESSO LICITATÓRIO vinculado à versão exata do documento emitido e pedido AVULSO,
 * contra MySQL REAL descartável (tenant SINTÉTICO, rotas reais). Nenhum parecer é produzido pelo teste como "humano": a elaboração/assinatura
 * usa o fluxo governado com contas técnicas distintas (solicitante ≠ procurador) — evidência MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 *
 *  1  sem emissão oficial ⇒ recusa estável, zero solicitações; RBAC (viewer), tenant, licença não alterada
 *  2  pedido grava documento + versão + hash (servidor), é idempotente por documento emitido; cliente não informa documentos
 *  3  rastreio: sem parecer ⇒ vínculo exato mas não satisfaz; parecer governado assinado ⇒ satisfaz (corresponde)
 *  4  nova emissão do documento ⇒ o parecer anterior fica "referência obsoleta" (preservado), novo pedido abre novo ciclo
 *  5  pedido avulso: sem vínculo inventado, origem apenas declarada, rótulo explícito, idempotente; fluxo governado até a caixa
 *  6  apoio de IA ancorado à versão exata (instruções com id/versão/snapshot; sem referência ⇒ lacuna declarada)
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
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { generateOfficialDocument } from "../../services/documentEngineService";
import { insertOfficialPromotion } from "../../db/officialDocumentPromotions";
import { draftContentHash } from "../../domain/generatedDocument";
import { computeLineageId } from "../../domain/officialDocument";
import { cleanupOrgs, seedExtraProcess, setFlag, syntheticCnpj } from "../helpers/institutionalTemplatesE2eWorld";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { loadWorkspaceReasoning } from "../../services/legalOpinionWorkspaceService";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 996831;
const ORG_X = 996832;
const ORGS = [ORG, ORG_X];

let conn: mysql.Connection;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `if2p-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const count = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `if2p-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-if2p-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética IF2P ${label}`, `if2p-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética IF2P ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`if2p-${org}-${role}-${RUN}`, `Sintético ${role}`, `if2p-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
/** Emissão oficial SINTÉTICA (fixture do banco descartável: versão `emitido` + linha no ledger de emissões, como a emissão governada grava). */
async function emit(processId: string, kind: "tr" | "edital", content: string): Promise<{ id: string; version: number; hash: string }> {
  const doc = await generateOfficialDocument({
    organizationId: ORG, businessDomain: "processo_licitatorio", documentType: kind, origin: processId, title: `${kind.toUpperCase()} sintético`, content,
    author: String(U[`${ORG}:manager`]), status: "emitido", correlationId: key("emit"),
  } as any);
  await insertOfficialPromotion({
    organizationId: ORG, processId, officialDocumentId: doc.id, lineageId: computeLineageId({ tenantId: ORG, businessDomain: "processo_licitatorio", documentType: kind, origin: processId }),
    documentKind: kind, version: doc.version, contentHash: draftContentHash(content), actorUserId: U[`${ORG}:manager`], authorUserId: null,
    previousStatus: "gerado", nextStatus: "emitido", reason: null, correlationId: key("prom"), idempotencyKey: key("prom-idem"),
  });
  return { id: doc.id, version: doc.version, hash: draftContentHash(content) };
}

/** Purga resíduos de execuções anteriores (ids de órgão fixos): solicitações, referências e pareceres do domínio. */
async function purgeInstitutionalResidue(c: mysql.Connection, orgs: number[]): Promise<void> {
  const [tabs] = await c.query<mysql.RowDataPacket[]>("SELECT DISTINCT table_name t FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'organization_id' AND (table_name LIKE 'legal\\_opinion%' OR table_name IN ('institutional_requests','document_references','request_assignments','request_timelines','request_notifications','lawyer_assignments','institutional_responses'))");
  await c.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of tabs) await c.query(`DELETE FROM \`${t.t}\` WHERE organization_id IN (${orgs.map(() => "?").join(",")})`, orgs).catch(() => {});
  await c.query("SET FOREIGN_KEY_CHECKS = 1");
}

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("INTEGRATION-FINAL-02 (A) — parecer do processo licitatório e avulso (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await purgeInstitutionalResidue(conn, ORGS);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
  }, 120_000);

  afterAll(async () => {
    if (!conn) return;
    await purgeInstitutionalResidue(conn, ORGS);
    await cleanupOrgs(conn, ORGS);
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`if2p-%-${RUN}`]).catch(() => {});
    await conn.end();
  });

  it("pedido sobre o documento emitido (servidor fixa versão/hash), idempotência, parecer governado, referência obsoleta e RBAC/tenant", async () => {
    const opr = await caller(U[`${ORG}:operator`], ORG);
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const viewer = await caller(U[`${ORG}:viewer`], ORG);
    const xop = await caller(U[`${ORG_X}:operator`], ORG_X);
    const w = await seedExtraProcess(ORG, `if2p-${RUN}`, 71);

    // 1 — sem emissão oficial: recusa estável, nenhuma solicitação; viewer não pede; outro órgão não vê o processo.
    expect((await err(opr.procurementProcess.requestLegalOpinion({ processId: w.processId, determinantKind: "tr" } as any)))?.message).toMatch(/PROCESS_OPINION_DOCUMENT_NOT_EMITTED/);
    expect((await err(viewer.procurementProcess.requestLegalOpinion({ processId: w.processId, determinantKind: "tr" } as any)))?.code).toBe("FORBIDDEN");
    expect((await err(xop.procurementProcess.requestLegalOpinion({ processId: w.processId, determinantKind: "tr" } as any)))?.code).toBe("NOT_FOUND");
    expect((await err((opr.procurementProcess as any).requestLegalOpinion({ processId: w.processId, determinantKind: "tr", documents: [{ documentId: "x", version: 9 }] })))?.code).toBe("BAD_REQUEST"); // o cliente não informa documentos
    expect(await count("SELECT COUNT(*) n FROM institutional_requests WHERE organization_id = ? AND reference_process_id = ? AND correlation_id LIKE 'proc-legal:%'", [ORG, w.processId])).toBe(0);

    // 2 — com emissão: o servidor grava documento + versão + snapshot do hash; clique repetido ⇒ o mesmo pedido.
    const tr1 = await emit(w.processId, "tr", "TERMO DE REFERÊNCIA v1 — conteúdo sintético");
    const r1: any = await opr.procurementProcess.requestLegalOpinion({ processId: w.processId, determinantKind: "tr", purpose: "Conferência jurídica sintética." } as any);
    expect(r1).toMatchObject({ replayed: false, document: { kind: "tr", officialDocumentId: tr1.id, version: tr1.version } });
    const again: any = await opr.procurementProcess.requestLegalOpinion({ processId: w.processId, determinantKind: "tr" } as any);
    expect(again).toMatchObject({ requestId: r1.requestId, replayed: true });
    expect(await count("SELECT COUNT(*) n FROM institutional_requests WHERE organization_id = ? AND correlation_id LIKE 'proc-legal:%'", [ORG])).toBe(1);
    const refs = await rows("SELECT document_id, version FROM document_references WHERE organization_id = ? AND request_id = ?", [ORG, r1.requestId]);
    expect(refs).toEqual([{ document_id: tr1.id, version: tr1.version }]);
    const req = (await rows("SELECT reference_document_id, request_type, destination_domain, requested_by FROM institutional_requests WHERE organization_id = ? AND id = ?", [ORG, r1.requestId]))[0];
    expect(req).toMatchObject({ reference_document_id: tr1.id, request_type: "LEGAL_OPINION_INITIAL", destination_domain: "parecer_juridico", requested_by: U[`${ORG}:operator`] });

    // 3 — rastreio: vínculo exato; sem parecer assinado não satisfaz. Solicitante não recebe o próprio pedido (separação de competência).
    let t: any = await mgr.procurementProcess.legalOpinionTracking({ processId: w.processId });
    expect(t.determinants.map((d: any) => d.kind)).toEqual(["tr"]);
    expect(t.requests).toHaveLength(1);
    expect(t.requests[0]).toMatchObject({ kind: "tr", binding: "corresponde", governed: false, current: false, documentVersion: tr1.version });
    expect((await err((opr.legalOpinionWorkspace as any).receiveRequest({ requestId: r1.requestId })))?.message).toMatch(/LEGAL_OPINION_SELF_REQUEST/);
    // O procurador (outra conta) recebe, elabora (fluxo governado) e assina.
    const lo = mgr.legalOpinionWorkspace as any;
    const { workspace } = await lo.receiveRequest({ requestId: r1.requestId });
    await lo.createDraft({ workspaceId: workspace.id, opinionType: "LEGAL_OPINION_INITIAL", report: "Relatório sintético.", foundation: "Art. 53 da Lei 14.133/2021.", conclusion: "Pela regularidade (sintético).", conclusionType: "favoravel" });
    // 6 — apoio de IA ancorado: as instruções citam a versão exata e o conteúdo da emissão; o apoio nunca conclui.
    const seen: string[] = [];
    const reasoning = await loadWorkspaceReasoning({
      workspaceId: workspace.id, organizationId: ORG, correlationId: key("reason"), actorUserId: U[`${ORG}:manager`],
      invoke: async (prompt: string) => { seen.push(prompt); return JSON.stringify({ summary: "apoio sintético", suggestions: [], legalBasis: [] }); },
    });
    expect(reasoning).toBeTruthy();
    const prompt = seen.join("\n");
    expect(prompt).toContain(tr1.id);
    expect(prompt).toContain(`versão ${tr1.version}`);
    expect(prompt).toContain("TERMO DE REFERÊNCIA v1 — conteúdo sintético");
    expect(prompt).toMatch(/não conclua|não decida/i);
    await lo.signOpinion({ workspaceId: workspace.id, idempotencyKey: `if2p-sign-${RUN}`.slice(0, 64) });
    await lo.returnOpinion({ workspaceId: workspace.id });
    t = await mgr.procurementProcess.legalOpinionTracking({ processId: w.processId });
    expect(t.requests[0]).toMatchObject({ binding: "corresponde", governed: true, current: true, conclusion: "favoravel" });
    expect(t.requests[0].opinion).toMatchObject({ conclusionType: "favoravel", version: expect.any(Number), contentHash: expect.stringMatching(/^[0-9a-f]{32,64}$/) });

    // 4 — NOVA emissão do documento: o parecer anterior é preservado como referência obsoleta; novo pedido ⇒ novo ciclo (outra emissão).
    const tr2 = await emit(w.processId, "tr", "TERMO DE REFERÊNCIA v2 — conteúdo sintético alterado");
    expect(tr2.version).toBeGreaterThan(tr1.version);
    t = await mgr.procurementProcess.legalOpinionTracking({ processId: w.processId });
    expect(t.requests[0]).toMatchObject({ binding: "outra_versao", governed: true, current: false, documentVersion: tr1.version });
    expect(t.requests[0].bindingLabel).toMatch(/obsoleta/);
    const r2: any = await opr.procurementProcess.requestLegalOpinion({ processId: w.processId, determinantKind: "tr" } as any);
    expect(r2.replayed).toBe(false);
    expect(r2.requestId).not.toBe(r1.requestId);
    expect(r2.document).toMatchObject({ officialDocumentId: tr2.id, version: tr2.version });
    expect(await count("SELECT COUNT(*) n FROM institutional_requests WHERE organization_id = ? AND correlation_id LIKE 'proc-legal:%'", [ORG])).toBe(2);
    // O Edital (outro documento) não é confundido com o TR.
    expect((await err(opr.procurementProcess.requestLegalOpinion({ processId: w.processId, determinantKind: "edital" } as any)))?.message).toMatch(/PROCESS_OPINION_DOCUMENT_NOT_EMITTED/);
    // Outro órgão não lê o rastreio do processo.
    expect((await err(xop.procurementProcess.legalOpinionTracking({ processId: w.processId })))?.code).toBe("NOT_FOUND");
  }, 300_000);

  it("pedido AVULSO: sem vínculo inventado, origem apenas declarada, idempotente, entra na caixa governada", async () => {
    const opr = await caller(U[`${ORG}:operator`], ORG);
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const viewer = await caller(U[`${ORG}:viewer`], ORG);
    const input = { title: "Consulta sobre prazo de resposta", question: "Qual o prazo para resposta a pedido de esclarecimento? (consulta sintética)", declaredOrigin: "Ofício sintético 12/2026" };
    expect((await err(viewer.legalOpinionWorkspace.requestStandalone(input as any)))?.code).toBe("FORBIDDEN");
    expect((await err(opr.legalOpinionWorkspace.requestStandalone({ title: "x", question: "curta" } as any)))?.code).toBe("BAD_REQUEST");
    const a: any = await opr.legalOpinionWorkspace.requestStandalone(input as any);
    const b: any = await opr.legalOpinionWorkspace.requestStandalone(input as any);
    expect(b.requestId).toBe(a.requestId);                                   // reenvio ⇒ o mesmo pedido
    const req = (await rows("SELECT source_domain, reference_process_id, reference_document_id, description FROM institutional_requests WHERE organization_id = ? AND id = ?", [ORG, a.requestId]))[0];
    expect(req.source_domain).toBe("gestao_departamento");
    expect(req.reference_process_id).toMatch(/^standalone:/);               // nunca id de processo/contrato
    expect(req.reference_document_id).toBe("");
    expect(req.description).toContain("não verificada pelo sistema");
    expect(req.description).toContain("Ofício sintético 12/2026");
    expect(await count("SELECT COUNT(*) n FROM document_references WHERE organization_id = ? AND request_id = ?", [ORG, a.requestId])).toBe(0);
    // Sem origem declarada: a ausência é dita, nada presumido.
    const c: any = await opr.legalOpinionWorkspace.requestStandalone({ title: "Consulta sem origem", question: "Questão jurídica sintética sem qualquer origem declarada." } as any);
    expect((await rows("SELECT description FROM institutional_requests WHERE organization_id = ? AND id = ?", [ORG, c.requestId]))[0].description).toContain("não informada");
    // Entra na caixa; o procurador (outra conta) recebe e vê a origem como "avulso", sem vínculo.
    const { workspace } = await (mgr.legalOpinionWorkspace as any).receiveRequest({ requestId: a.requestId });
    const ctx: any = await mgr.legalOpinionWorkspace.loadContext({ workspaceId: workspace.id } as any);
    expect(ctx.reference.label).toMatch(/avulso/i);
    expect(ctx.documents).toEqual([]);
    // Sem referência documental, o apoio de IA declara a lacuna e não conclui.
    const seen: string[] = [];
    await loadWorkspaceReasoning({ workspaceId: workspace.id, organizationId: ORG, correlationId: key("r2"), invoke: async (p: string) => { seen.push(p); return JSON.stringify({ summary: "x", suggestions: [], legalBasis: [] }); } });
    expect(seen.join("\n")).toMatch(/NÃO há documento referenciado/);
    // Auditoria (P0): reenvio da MESMA pergunta DEPOIS de recebida pelo procurador não reabre nem reatribui o pedido.
    const stBefore = (await rows("SELECT status, assigned_to FROM institutional_requests WHERE id = ?", [a.requestId]))[0];
    expect(stBefore.status).not.toBe("PENDING");
    const resend: any = await opr.legalOpinionWorkspace.requestStandalone(input as any);
    expect(resend.requestId).toBe(a.requestId);
    expect((await rows("SELECT status, assigned_to FROM institutional_requests WHERE id = ?", [a.requestId]))[0]).toEqual(stBefore);
    // Outro órgão não enxerga o pedido.
    const xop = await caller(U[`${ORG_X}:operator`], ORG_X);
    expect(((await xop.legalOpinionWorkspace.listInbox()).requests as any[]).some((r: any) => r.id === a.requestId)).toBe(false);
  }, 180_000);
});
