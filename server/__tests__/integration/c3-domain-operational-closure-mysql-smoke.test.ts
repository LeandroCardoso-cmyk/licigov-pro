/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * C3 DOMAIN-OPERATIONAL-CLOSURE-01 — fechamento operacional de Contratos e Parecer em MySQL real (descartável), tenant SINTÉTICO, rotas reais.
 * Nenhum status é alterado por SQL: o contrato entra em vigência pela ação governada de formalização/ingresso.
 *
 *  1  formalização com término informado agenda vencimento/alertas; extinção os encerra (mesma transação)
 *  2  editor genérico não estampa aditado/apostilado
 *  3  formalização exige lastro da ORIGEM (processo/direta inexistente ou não ratificada ⇒ recusa)
 *  4  legado registra a divulgação declarada
 *  5  parecer: autorrevisão proibida, assinatura só completa, trabalho arquivado não assina, arquivar fecha a solicitação
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (atos e pareceres sintéticos em banco descartável; nada simula ato real).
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
import { cleanupOrgs, seedExtraProcess, setFlag, syntheticCnpj } from "../helpers/institutionalTemplatesE2eWorld";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 996591;
const ORG_X = 996592;
const ORGS = [ORG, ORG_X];
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const day = (d: number) => { const t = new Date(`${TODAY}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };

let conn: mysql.Connection;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `c3c-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const count = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `c3c-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-c3c-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética C3C ${label}`, `c3c-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética C3C ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`c3c-${org}-${role}-${RUN}`, `Sintético ${role}`, `c3c-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const signature = (ref: string) => ({
  signedOn: day(-1), signedInstrumentReference: ref,
  signatories: [{ name: "Autoridade Sintética", role: "Prefeito(a) — sintético" }, { name: "Representante Sintético", role: "Sócio-administrador — sintético" }],
});

useGlobalFixtureLock("legal_reference");


const events = (ref: string) => rows<{ event_date: string; alert_offset_days: number }>("SELECT event_date, alert_offset_days FROM operational_events WHERE organization_id = ? AND reference_type = 'contrato' AND reference_id = ?", [ORG, ref]);



describe.skipIf(!DB)("C3 DOMAIN-OPERATIONAL-CLOSURE-01 — Contratos e Parecer (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, ORGS);
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
  }, 120_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, ORGS);
    await conn.end();
  });

  it("vigência e alertas nascem na formalização; extinção os encerra; editor genérico não estampa aditado; lastro da origem", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const w = await seedExtraProcess(ORG, `c3c-${RUN}`, 61);
    const number = (d: number) => `${String((Date.now() + d) % 100000).padStart(5, "0")}/2026`;
    const created = (await mgr.contractWorkspace.createFromProcurement({ processId: w.processId, contractNumber: number(3), contractor: "Fornecedora Sintética Ltda", value: 1000, term: "12 meses" } as any)) as any;
    const ws = created.workspace ?? created;
    const t = await generateOfficialDocument({ organizationId: ORG, businessDomain: "contratos", documentType: "contrato", origin: ws.id, title: "Contrato C3", content: "CONTRATO C3 — sintético", author: "1", correlationId: key("doc") } as any);
    await mgr.contractWorkspace.recordContractExternalLegalOpinion({ contractId: ws.id, outcome: "analise_dispensada", reference: "Ato sintético nº 3/2026", authorName: "Autoridade jurídica sintética", authorRole: "Procurador(a)-Geral — sintético", actDate: day(-2), notes: "Fundamento sintético de dispensa para teste MECHANISM_ONLY (art. 53, § 5º).", expectedRevision: 0, idempotencyKey: key("disp") } as any);
    const activate = (over: Record<string, unknown>) => mgr.contractWorkspace.activateContract({
      contractId: ws.id, mode: "interno", authorityName: "Autoridade Sintética", authorityRole: "Cargo sintético", signature: signature("Contrato C3 assinado (sintético)"),
      termPin: { documentId: t.id, version: t.version, contentHash: sha(t.content) }, idempotencyKey: key("act"), ...over,
    } as any) as Promise<any>;
    // término inválido ou anterior à assinatura ⇒ recusa, nada gravado
    expect((await err(activate({ endDate: day(-30) })))?.message).toMatch(/CONTRACT_ACTIVATION_EVIDENCE_REQUIRED/);
    expect((await err(activate({ endDate: "2026-02-30" })))?.message).toMatch(/CONTRACT_ACTIVATION_EVIDENCE_REQUIRED/);
    expect((await events(ws.id)).length).toBe(0);
    // formalização com término: agenda vencimento + alertas (mesma transação do ato)
    await activate({ endDate: day(400) });
    const ev = await events(ws.id);
    expect(ev.length).toBeGreaterThanOrEqual(2);
    expect(ev.some((e) => e.event_date === day(400))).toBe(true);
    // editor genérico: vigente→aditado/apostilado recusado (efeito de instrumento formalizado); status inalterado
    for (const status of ["aditado", "apostilado"]) {
      expect((await err(mgr.contractWorkspace.updateContract({ contractId: ws.id, status, expectedUpdatedAt: new Date().toISOString() } as any)))?.message).toMatch(/CONTRACT_STATUS_REQUIRES_INSTRUMENT/);
    }
    expect((await rows<{ status: string }>("SELECT status FROM contract_workspaces WHERE id = ?", [ws.id]))[0].status).toBe("vigente");
    // extinção encerra vencimento e alertas
    await mgr.contractWorkspace.extinguishContract({ contractId: ws.id, extinction: { hypothesis: "conclusao_objeto", effectiveOn: day(0), reason: "Motivação sintética da extinção para teste.", authorityName: "Autoridade Sintética", authorityRole: "Prefeito(a) — sintético", references: { completionReference: "Termo de recebimento sintético" } }, idempotencyKey: key("ext") } as any);
    expect((await events(ws.id)).length).toBe(0);
    expect(await count("SELECT COUNT(*) n FROM operational_timeline WHERE organization_id = ? AND reference_id = ? AND action = 'vigencia_encerrada'", [ORG, ws.id]))
      .toBeGreaterThanOrEqual(1);

    // lastro da origem: contrato de Direta inexistente é recusado na formalização (minuta livre)
    const fromDirect = (await mgr.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: `inexistente-${RUN}`, contractNumber: number(4), contractor: "X Ltda", value: 10, term: "6 meses" } as any).catch((e: any) => ({ __err: e }))) as any;
    expect(fromDirect.__err).toBeUndefined(); // a minuta nasce livre; a trava é na formalização
    {
      const d = fromDirect.workspace ?? fromDirect;
      const dt = await generateOfficialDocument({ organizationId: ORG, businessDomain: "contratos", documentType: "contrato", origin: d.id, title: "Contrato D", content: "CONTRATO D — sintético", author: "1", correlationId: key("docd") } as any);
      await mgr.contractWorkspace.recordContractExternalLegalOpinion({ contractId: d.id, outcome: "analise_dispensada", reference: "Ato sintético nº 4/2026", authorName: "Autoridade jurídica sintética", authorRole: "Procurador(a)-Geral — sintético", actDate: day(-2), notes: "Fundamento sintético de dispensa para teste MECHANISM_ONLY (art. 53, § 5º).", expectedRevision: 0, idempotencyKey: key("dispd") } as any);
      const e = await err(mgr.contractWorkspace.activateContract({ contractId: d.id, mode: "interno", authorityName: "A", authorityRole: "B", signature: signature("Contrato D"), termPin: { documentId: dt.id, version: dt.version, contentHash: sha(dt.content) }, idempotencyKey: key("actd") } as any));
      expect(e?.code).toMatch(/NOT_FOUND|PRECONDITION_FAILED/);
      expect((await rows<{ status: string }>("SELECT status FROM contract_workspaces WHERE id = ?", [d.id]))[0].status).toBe("minuta");
    }
  }, 300_000);

  it("contrato legado em vigor pode ter a divulgação declarada (sem formalização retroativa)", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const leg = (await mgr.contractWorkspace.registerInForceContract({ idempotencyKey: key("leg"), contractNumber: `LEG-${String((Date.now() + 9) % 100000).padStart(5, "0")}`, contractor: "Legado Sintético Ltda", object: "Objeto legado sintético", term: "24 meses", value: 1000 } as any)) as any;
    await mgr.contractWorkspace.registerContractPublication({ contractId: leg.workspace.id, authorityName: "Autoridade Sintética", authorityRole: "Cargo sintético", publication: { kind: "pncp", reference: "PNCP sintético legado 0001-2026", publishedOn: day(-1) }, expectedRevision: 0, idempotencyKey: key("legpub") } as any);
    const st = (await mgr.contractWorkspace.contractLifecycleState({ contractId: leg.workspace.id } as any)) as any;
    expect(st.effectiveness).toBe("DIVULGACAO_PNCP_REGISTRADA");
    expect(await count("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'contract.activation' AND subject_id = ?", [ORG, leg.workspace.id])).toBe(0); // nenhum ato retroativo fabricado
  }, 120_000);

  it("parecer: autorrevisão proibida; assinatura só de parecer completo; trabalho arquivado não assina; arquivar fecha a solicitação", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const opr = await caller(U[`${ORG}:operator`], ORG);
    const w = await seedExtraProcess(ORG, `c3c-par-${RUN}`, 62);
    const created = (await mgr.contractWorkspace.createFromProcurement({ processId: w.processId, contractNumber: `${String((Date.now() + 5) % 100000).padStart(5, "0")}/2026`, contractor: "Fornecedora Sintética Ltda", value: 1000, term: "12 meses" } as any)) as any;
    const ws = created.workspace ?? created;
    await generateOfficialDocument({ organizationId: ORG, businessDomain: "contratos", documentType: "contrato", origin: ws.id, title: "Contrato P", content: "CONTRATO P — sintético", author: "1", correlationId: key("docp") } as any);
    const { requestId } = (await (mgr.contractWorkspace as any).requestLegalOpinion({ contractId: ws.id })) as any;
    // quem pediu (gestor) não pode receber
    const self = await err((mgr.legalOpinionWorkspace as any).receiveRequest({ requestId }));
    expect(self?.message).toMatch(/LEGAL_OPINION_SELF_REQUEST/);
    // outro responsável recebe; rascunho incompleto não assina
    const lo = opr.legalOpinionWorkspace as any;
    const { workspace } = await lo.receiveRequest({ requestId });
    await lo.createDraft({ workspaceId: workspace.id, opinionType: "LEGAL_OPINION_INITIAL", report: "Relatório sintético.", foundation: "Art. 53 da Lei 14.133/2021.", conclusion: "Texto sintético.", conclusionType: undefined });
    const inc = await err(lo.signOpinion({ workspaceId: workspace.id, method: "manual", idempotencyKey: `c3sinc${RUN}`.slice(0, 60) }));
    expect(inc?.message).toMatch(/LEGAL_OPINION_INCOMPLETE/);
    expect(await count("SELECT COUNT(*) n FROM legal_opinion_drafts WHERE organization_id = ? AND workspace_id = ? AND signed = 1", [ORG, workspace.id])).toBe(0);
    // arquivar fecha a solicitação e depois não assina nem edita
    await lo.archiveOpinion({ workspaceId: workspace.id });
    expect((await rows<{ status: string }>("SELECT status FROM institutional_requests WHERE organization_id = ? AND id = ?", [ORG, requestId]))[0].status).toBe("ARCHIVED");
    expect((await err(lo.signOpinion({ workspaceId: workspace.id, method: "manual", idempotencyKey: `c3sarc${RUN}`.slice(0, 60) })))?.message).toMatch(/LEGAL_OPINION_WORKSPACE_CLOSED/);
    expect((await err(lo.updateOpinion({ workspaceId: workspace.id, conclusionType: "favoravel" })))?.message).toMatch(/LEGAL_OPINION_WORKSPACE_CLOSED/);
  }, 300_000);
});
