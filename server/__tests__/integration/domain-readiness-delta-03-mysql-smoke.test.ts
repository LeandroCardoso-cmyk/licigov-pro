/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * DOMAIN-READINESS-DELTA-03 — Contratação Direta, Contratos/Aditivos e Parecer em MySQL real (descartável), órgãos SINTÉTICOS, rotas reais e
 * provedor de IA simulado. Cada cenário prova uma regra que faltava:
 *  C1 datas inexistentes no calendário recusadas; C2 minuta × registro divergentes exigem confirmação registrada; C3 minuta congelada após a
 *  formalização; C4 cronologia (divulgação, apostila, aditivo e extinção não antecedem a assinatura); C5 apostila formalizada não é regerada;
 *  D1 atos futuros recusados e divulgação não antecede a ratificação; P1 painel e acompanhamento só do próprio usuário; P2 versão completa no
 *  histórico e assinatura sobre a versão conferida.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (nenhum registro daqui representa ato, parecer ou revisão de pessoa real).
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
import { getOfficialDocument } from "../../db/officialDocuments";

const DB = process.env.DATABASE_URL;
const ORG = 997301;
const ORG_X = 997302;
const ORGS = [ORG, ORG_X];
const RUN = `${Date.now()}`;
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const day = (d: number) => { const t = new Date(`${TODAY}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

let conn: mysql.Connection;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `drd3-${p}-${RUN}-${++seq}`.slice(0, 60);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const count = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function as(actor: string): Promise<any> {
  const { appRouter } = await import("../../routers");
  const [org] = actor.split(":"); const userId = U[actor];
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `drd3-${userId}@teste.local` },
    req: { headers: { "x-organization-id": org }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-drd3-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const MGR = `${ORG}:manager`; const OPR = `${ORG}:operator`; const LAW = `${ORG}:lawyer`; const XMGR = `${ORG_X}:manager`;
async function cleanup() {
  const [tabs] = await conn.query<mysql.RowDataPacket[]>(
    "SELECT table_name t, column_name c FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name IN ('organization_id','organizationId','tenant_id')");
  await conn.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const r of tabs) await conn.query(`DELETE FROM \`${r.t ?? r.T}\` WHERE \`${r.c ?? r.C}\` IN (?, ?)`, ORGS).catch(() => {});
  await conn.query("SET FOREIGN_KEY_CHECKS = 1");
}
const activations = (id: string) => count("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'contract.activation' AND subject_id = ?", [ORG, id]);

/** Contrato avulso sintético com minuta gerada (IA simulada) e dispensa de análise declarada sobre a versão vigente. */
async function contractWithDraft(n: string) {
  const mgr = await as(MGR);
  const created = await mgr.contractWorkspace.createManual({ idempotencyKey: key("new"), contractNumber: `DRD3-${n}-${RUN}`, contractor: "Fornecedora Sintética Ltda", object: "Objeto sintético de teste", value: 1000, term: "12 meses" });
  const id: string = (created.workspace ?? created).id;
  await generate(id);
  return id;
}
async function generate(id: string) {
  const mgr = await as(MGR);
  const g = await mgr.contractWorkspace.generateDocuments({ contractId: id, kind: "contrato" });
  const st = await mgr.contractWorkspace.contractLifecycleState({ contractId: id });
  await mgr.contractWorkspace.recordContractExternalLegalOpinion({
    contractId: id, outcome: "analise_dispensada", reference: `Ato sintético nº ${seq}/2026`, authorName: "Autoridade jurídica sintética", authorRole: "Cargo sintético",
    actDate: day(-20), notes: "Fundamento sintético de dispensa, somente para o mecanismo de teste.", expectedRevision: st.legalControl.revision, idempotencyKey: key("lc"),
  });
  return g;
}
async function activation(id: string, over: Record<string, unknown> = {}) {
  const mgr = await as(MGR);
  const st = await mgr.contractWorkspace.contractLifecycleState({ contractId: id });
  return mgr.contractWorkspace.activateContract({
    contractId: id, mode: "interno", authorityName: "Autoridade Sintética", authorityRole: "Cargo sintético",
    signature: { signedOn: day(-10), signedInstrumentReference: "Instrumento sintético", signatories: [{ name: "Autoridade Sintética", role: "Cargo sintético" }, { name: "Representante Sintético", role: "Sócio sintético" }] },
    termPin: st.term, idempotencyKey: key("act"), ...over,
  });
}
async function direct(n: string) {
  return (await (await as(OPR)).directProcurement.createProcess({ processNumber: `DRD3-${n}-${RUN}`, object: "Capacitação sintética", procurementType: "inexigibilidade", startOption: "sem_dfd", legalBasis: "Art. 74, III, f" })).workspace.id as string;
}
const ratify = async (ws: string, decidedAt: string) => (await as(MGR)).directProcurement.ratify({
  workspaceId: ws, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt, basisReference: "Despacho sintético",
  justification: "Registro sintético de teste.", expectedRevision: 0, idempotencyKey: key("rat"),
});

describe.skipIf(!DB)("DOMAIN-READINESS-DELTA-03 — Direta, Contratos e Parecer (MySQL real, órgãos sintéticos)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanup();
    for (const org of ORGS) await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [org, `Prefeitura Sintética DRD3 ${org}`, `drd3-${org}`]);
    for (const [org, name, role] of [[ORG, "manager", "manager"], [ORG, "operator", "operator"], [ORG, "lawyer", "operator"], [ORG_X, "manager", "manager"]] as const) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`drd3-${org}-${name}-${RUN}`, `Sintético ${name}`, `drd3-${org}-${name}-${RUN}@teste.local`]);
      U[`${org}:${name}`] = r.insertId;
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
    }
  }, 300_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanup();
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`drd3-%-${RUN}`]).catch(() => {});
    await conn.query("DELETE FROM organizations WHERE id IN (?, ?)", ORGS).catch(() => {});
    await conn.end();
  });

  it("C1 — data que não existe no calendário é recusada na formalização e no registro jurídico, sem escrita", async () => {
    const id = await contractWithDraft("C1");
    const signatories = [{ name: "Autoridade Sintética", role: "Cargo sintético" }, { name: "Representante Sintético", role: "Sócio sintético" }];
    const bad = await err(activation(id, { signature: { signedOn: "2026-02-30", signedInstrumentReference: "Instrumento sintético", signatories } }));
    expect(bad).toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("CONTRACT_ACTIVATION_EVIDENCE_REQUIRED") });
    expect(await activations(id)).toBe(0);
    const mgr = await as(MGR);
    for (const actDate of ["2026-02-30", day(1)]) {
      expect((await err(mgr.contractWorkspace.recordContractExternalLegalOpinion({
        contractId: id, outcome: "parecer_externo_referenciado", reference: "Parecer sintético nº 9/2026", authorName: "Procuradoria sintética", actDate, conclusion: "favoravel", expectedRevision: 1, idempotencyKey: key("lcb"),
      })))?.code, actDate).toBe("BAD_REQUEST");
    }
  }, 120_000);

  it("C2 — dados alterados depois da minuta: a formalização recusa sem confirmação, registra a divergência com ela, e minuta nova a elimina", async () => {
    const mgr = await as(MGR);
    const id = await contractWithDraft("C2");
    const before = await mgr.contractWorkspace.loadContract({ contractId: id });
    await mgr.contractWorkspace.updateContract({ contractId: id, value: 2000, expectedUpdatedAt: before.workspace.updatedAt });
    const st = await mgr.contractWorkspace.contractLifecycleState({ contractId: id });
    expect(st.termDivergence).toEqual([{ field: "valor", inTerm: "1000.00", inRecord: "2000.00" }]);
    expect(await err(activation(id))).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("CONTRACT_TERM_FACTS_DIVERGED") });
    expect(await activations(id)).toBe(0);
    // minuta regerada com os dados atuais: sem divergência a confirmar
    await generate(id);
    expect((await mgr.contractWorkspace.contractLifecycleState({ contractId: id })).termDivergence).toEqual([]);
    // divergência confirmada por quem registra: o ato guarda os dois valores; replay devolve o mesmo ato
    const again = await mgr.contractWorkspace.loadContract({ contractId: id });
    await mgr.contractWorkspace.updateContract({ contractId: id, value: 3000, expectedUpdatedAt: again.workspace.updatedAt });
    const k = key("act-ok");
    const first = await activation(id, { termDivergenceConfirmed: true, idempotencyKey: k });
    expect(JSON.stringify(first.activation.evidence)).toContain("termDivergenceConfirmed");
    expect(JSON.stringify(first.activation.evidence)).toContain("3000.00");
    expect((await activation(id, { termDivergenceConfirmed: true, idempotencyKey: k })).replayed).toBe(true);
    expect(await activations(id)).toBe(1);
    expect((await mgr.contractWorkspace.contractLifecycleState({ contractId: id })).termDivergence).toEqual([]);
  }, 180_000);

  it("C3/C4/C5 — contrato formalizado: minuta congelada, atos não antecedem a assinatura, apostila formalizada não é regerada", async () => {
    const mgr = await as(MGR);
    const id = await contractWithDraft("C3");
    await activation(id);
    const pinned = (await mgr.contractWorkspace.contractLifecycleState({ contractId: id })).term;
    expect(await err(mgr.contractWorkspace.generateDocuments({ contractId: id, kind: "contrato" }))).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("CONTRACT_DRAFT_FROZEN") });
    expect((await mgr.contractWorkspace.contractLifecycleState({ contractId: id })).term).toEqual(pinned);
    const early = day(-15); // a assinatura registrada é day(-10)
    const publish = (publishedOn: string, who = mgr) => who.contractWorkspace.registerContractPublication({ contractId: id, authorityName: "Autoridade Sintética", authorityRole: "Cargo sintético", publication: { kind: "pncp", reference: "PNCP sintético 1", publishedOn }, expectedRevision: 0, idempotencyKey: key("pub") });
    expect((await err(publish(early)))?.message).toMatch(/CONTRACT_PUBLICATION_EVIDENCE_REQUIRED.*anterior à assinatura/);
    expect((await err(publish(day(-9), await as(XMGR))))?.code).toBe("NOT_FOUND");
    expect((await err(publish(day(-9), await as(OPR))))?.code).toBe("FORBIDDEN");
    await publish(day(-10)); // no mesmo dia da assinatura é legítimo

    const ap = (await mgr.contractWorkspace.createApostille({ contractId: id, kind: "gestor", newManager: "Gestora Sintética", idempotencyKey: key("ap") })).apostille;
    const apTerm = async () => (await mgr.contractWorkspace.contractLifecycleState({ contractId: id })).apostilleTerms.find((a: any) => a.apostilleId === (ap.apostille ?? ap).id);
    const apId: string = (ap.apostille ?? ap).id;
    if (!(await apTerm())?.term) await mgr.contractWorkspace.generateDocuments({ contractId: id, kind: "apostilamento", refId: apId });
    const formalize = async (signedOn: string) => mgr.contractWorkspace.formalizeApostille({ contractId: id, apostilleId: apId, signedOn, actReference: "Apostila sintética nº 1", authorityName: "Autoridade Sintética", authorityRole: "Cargo sintético", termPin: (await apTerm()).term, idempotencyKey: key("apf") });
    expect((await err(formalize(early)))?.message).toMatch(/APOSTILLE_FORMALIZATION_EVIDENCE_REQUIRED.*anterior à assinatura/);
    expect((await err(formalize("2026-02-30")))?.code).toBe("BAD_REQUEST");
    await formalize(day(-5));
    const signedTerm = (await apTerm()).term;
    expect(await err(mgr.contractWorkspace.generateDocuments({ contractId: id, kind: "apostilamento", refId: apId }))).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("APOSTILLE_TERM_FROZEN") });
    expect((await apTerm()).term).toEqual(signedTerm);

    const ad = await mgr.contractWorkspace.createAddendum({ contractId: id, addendumType: "prazo", justification: "Prorrogação sintética de teste", newTerm: "mais 6 meses", idempotencyKey: key("ad") });
    const adId: string = (ad.addendum ?? ad).id;
    expect(await err(mgr.contractWorkspace.formalizeAddendum({ contractId: id, addendumId: adId, signedOn: early, formalizationReference: "Aditivo sintético", idempotencyKey: key("adf") })))
      .toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("ADDENDUM_BEFORE_CONTRACT_SIGNATURE") });

    const extinguish = (effectiveOn: string) => mgr.contractWorkspace.extinguishContract({ contractId: id, extinction: { hypothesis: "conclusao_objeto", effectiveOn, reason: "Motivação sintética para o teste.", authorityName: "Autoridade Sintética", authorityRole: "Cargo sintético", references: { completionReference: "Recebimento sintético" } }, idempotencyKey: key("ext") });
    expect((await err(extinguish(early)))?.message).toMatch(/CONTRACT_EXTINCTION_EVIDENCE_REQUIRED.*anterior à assinatura/);
    await extinguish(day(0));
    expect((await mgr.contractWorkspace.contractLifecycleState({ contractId: id })).status).not.toBe("vigente");
  }, 240_000);

  it("D1 — Direta: ato futuro recusado; divulgação anterior à ratificação corrente recusada; extrato informa a assinatura declarada", async () => {
    const mgr = await as(MGR);
    const ws = await direct("D1");
    expect(await err(ratify(ws, day(1)))).toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("DIRECT_ACT_DATE_IN_FUTURE") });
    expect((await err(ratify(ws, "2026-02-30")))?.code).toBe("BAD_REQUEST");
    expect(await count("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_id = ?", [ORG, ws])).toBe(0);
    expect((await err((await as(OPR)).directProcurement.recordExternalLegalOpinion({ workspaceId: ws, outcome: "parecer_externo_referenciado", reference: "Parecer sintético nº 7/2026", authorName: "Procuradoria sintética", actDate: day(1), conclusion: "favoravel", expectedRevision: 0, idempotencyKey: key("dlo") })))?.code).toBe("BAD_REQUEST");
    // requisitos da divulgação preparados por fixture (o checklist e o parecer têm smokes próprios)
    await mgr.directProcurement.validateDocuments({ workspaceId: ws });
    await conn.execute("UPDATE required_documents SET status = 'validado', content_hash = REPEAT('a', 64), document_reference = CONCAT('contratacao_direta/', workspace_id, '/1-doc.pdf') WHERE workspace_id = ? AND organization_id = ?", [ws, ORG]);
    await mgr.directProcurement.configureFlags({ workspaceId: ws, requiresLegalOpinion: false });
    await ratify(ws, day(-3));
    const pub = (publishedOn: string) => mgr.directProcurement.recordPublicity({ workspaceId: ws, authorityName: "Servidor Sintético", authorityRole: "Agente de contratação", reference: "PNCP sintético 0001", publishedOn, expectedRevision: 0, idempotencyKey: key("dpub") });
    expect(await err(pub(day(-4)))).toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("DIRECT_PUBLICITY_BEFORE_RATIFICATION") });
    expect((await pub(day(-3))).decision.revision).toBe(1);
    expect((await err(mgr.directProcurement.reopenInstruction({ workspaceId: ws, decidedByName: "Responsável Sintético", decidedByRole: "Secretário(a)", decidedAt: day(1), basisReference: "Despacho sintético", justification: "Reabertura sintética de teste.", expectedRevision: 0, idempotencyKey: key("reo") })))?.message).toMatch(/DIRECT_ACT_DATE_IN_FUTURE/);
    // contrato derivado, formalizado, e extrato com a data e o instrumento DECLARADOS
    const c = await mgr.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: ws, contractNumber: `DRD3-D-${RUN}`, contractor: "Fornecedora Sintética Ltda", value: 500, term: "12 meses", idempotencyKey: key("dctr") });
    const cid: string = (c.workspace ?? c).id;
    await generate(cid);
    await activation(cid, { signature: { signedOn: day(-2), signedInstrumentReference: "Instrumento sintético", signatories: [{ name: "Autoridade Sintética", role: "Cargo sintético" }, { name: "Representante Sintético", role: "Sócio sintético" }] } });
    await mgr.directProcurement.publish({ workspaceId: ws, includeContractExtract: true });
    const ext = (await rows<{ content: string }>("SELECT content FROM generated_publications WHERE workspace_id = ? AND kind = 'extrato_contrato'", [ws]))[0].content;
    expect(ext).toContain(`Assinatura: ${day(-2).split("-").reverse().join("/")} · Instrumento: Instrumento sintético`);
  }, 180_000);

  it("P1/P2 — Parecer: painel e pedidos só do próprio usuário; versão completa no histórico; assinatura sobre a versão conferida; conclusão só após devolução", async () => {
    const opr = (await as(OPR)).legalOpinionWorkspace; const law = (await as(LAW)).legalOpinionWorkspace; const mgr = (await as(MGR)).legalOpinionWorkspace;
    const { requestId } = await opr.requestStandalone({ title: "Consulta sintética", question: "Questão jurídica sintética para o teste." });
    const mine = async () => (await opr.listMyRequests()).find((r: any) => r.id === requestId);
    expect(await mine()).toMatchObject({ status: "PENDING", stage: null, conclusion: null, workspaceId: null });
    expect(await mgr.listMyRequests()).toEqual([]);                                  // pedido de outra pessoa do mesmo órgão
    expect(await (await as(XMGR)).legalOpinionWorkspace.listMyRequests()).toEqual([]); // outro órgão
    expect((await mgr.listInbox()).requests.find((r: any) => r.id === requestId)?.requestedBy).toBe(U[OPR]);
    const { workspace } = await law.receiveRequest({ requestId });
    expect((await law.lawyerDashboard()).workspaces.map((w: any) => w.id)).toContain(workspace.id);
    expect((await mgr.lawyerDashboard()).workspaces).toEqual([]);                    // trabalho de outro procurador não é "meu"
    await law.createDraft({ workspaceId: workspace.id, opinionType: "LEGAL_OPINION_INITIAL", report: "Relatório sintético.", foundation: "Fundamentação sintética v1.", conclusion: "Conclusão sintética.", conclusionType: "com_ressalvas" });
    const v2 = (await law.updateOpinion({ workspaceId: workspace.id, expectedVersion: 1, foundation: "Fundamentação sintética v2.", reservations: ["Ressalva sintética"] })).draft;
    const snaps = (await rows<{ snapshot: string }>("SELECT snapshot FROM legal_opinion_versions WHERE organization_id = ? AND workspace_id = ? ORDER BY version", [ORG, workspace.id])).map((r) => JSON.parse(r.snapshot));
    expect(snaps.map((s) => s.foundation)).toEqual(["Fundamentação sintética v1.", "Fundamentação sintética v2."]);
    expect(snaps[1]).toMatchObject({ conclusionType: "com_ressalvas", reservations: ["Ressalva sintética"] });
    expect(await mine()).toMatchObject({ stage: "DRAFT", conclusion: null, workspaceId: null }); // minuta não vira conclusão
    const sign = (expectedVersion: number, idempotencyKey = key("sig")) => law.signOpinion({ workspaceId: workspace.id, method: "manual", expectedVersion, idempotencyKey });
    expect(await err(sign(1))).toMatchObject({ code: "CONFLICT", message: expect.stringContaining("LEGAL_OPINION_STALE_VERSION") });
    expect(await count("SELECT COUNT(*) n FROM legal_opinion_drafts WHERE organization_id = ? AND workspace_id = ? AND signed = 1", [ORG, workspace.id])).toBe(0);
    const k = key("sig-ok");
    await sign(v2.version, k);
    expect((await sign(v2.version, k)).replayed).toBe(true);
    expect(await mine()).toMatchObject({ stage: "SIGNED", conclusion: null, workspaceId: null }); // assinado e ainda não devolvido
    await law.returnOpinion({ workspaceId: workspace.id });
    expect(await mine()).toMatchObject({ conclusion: "com_ressalvas", workspaceId: workspace.id });
  }, 180_000);

  it("P3 — parecer longo é criado e salvo; o campo que não cabe no histórico fica marcado com tamanho e hash, nunca cortado", async () => {
    const opr = (await as(OPR)).legalOpinionWorkspace; const law = (await as(LAW)).legalOpinionWorkspace;
    const { requestId } = await opr.requestStandalone({ title: "Consulta sintética longa", question: "Questão jurídica sintética para o teste." });
    const { workspace } = await law.receiveRequest({ requestId });
    const report = "r".repeat(30_000); const foundation = "f".repeat(40_000);
    await law.createDraft({ workspaceId: workspace.id, opinionType: "LEGAL_OPINION_INITIAL", report, foundation: "curta", conclusion: "Conclusão sintética.", conclusionType: "favoravel" });
    expect((await law.updateOpinion({ workspaceId: workspace.id, expectedVersion: 1, foundation })).draft.version).toBe(2);
    const snaps = (await rows<{ snapshot: string }>("SELECT snapshot FROM legal_opinion_versions WHERE organization_id = ? AND workspace_id = ? ORDER BY version", [ORG, workspace.id])).map((r) => JSON.parse(r.snapshot));
    expect(snaps).toHaveLength(2);
    expect(snaps[0]).toMatchObject({ report, foundation: "curta" });
    expect(snaps[1]).toMatchObject({ foundation, conclusion: "Conclusão sintética.", report: { omitted: true, bytes: 30_002, sha256: sha(JSON.stringify(report)) } });
  }, 120_000);

  it("C6 — contrato alterado entre a conferência e a trava: a formalização recusa (CONFLICT) e nada é registrado", async () => {
    const id = await contractWithDraft("C6");
    const other = await mysql.createConnection(DB!);
    try {
      await other.beginTransaction();
      await other.execute("UPDATE contract_workspaces SET value = 5000, updated_at = DATE_ADD(updated_at, INTERVAL 1 SECOND) WHERE id = ? AND organization_id = ?", [id, ORG]);
      const pending = err(activation(id));      // lê a versão anterior e espera a trava da linha
      await vi.waitFor(async () => {
        const [w] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM performance_schema.data_lock_waits");
        expect(Number(w[0].n)).toBeGreaterThan(0);
      }, { timeout: 20_000, interval: 100 });
      await other.commit();
      expect(await pending).toMatchObject({ code: "CONFLICT", message: expect.stringContaining("CONTRACT_REVISION_CONFLICT") });
    } finally { await other.rollback().catch(() => {}); await other.end(); }
    expect(await activations(id)).toBe(0);
    expect((await (await as(MGR)).contractWorkspace.contractLifecycleState({ contractId: id })).status).toBe("minuta");
  }, 120_000);

  it("os metadados da minuta guardam os dados do contrato usados nela", async () => {
    const mgr = await as(MGR);
    const id = await contractWithDraft("M1");
    const term = (await mgr.contractWorkspace.contractLifecycleState({ contractId: id })).term;
    const doc = (await getOfficialDocument(term.documentId, ORG))!;
    expect(sha(doc.content)).toBe(term.contentHash);
    expect((doc.metadata as any).contractFacts).toMatchObject({ contractor: "Fornecedora Sintética Ltda", value: "1000.00", term: "12 meses" });
  }, 120_000);
});
