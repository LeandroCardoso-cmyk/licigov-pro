/**
 * PROMPT 16 / LICIGOV-MODULAR — a exigência JURÍDICA do parecer na Contratação Direta é atendida sem o módulo Parecer Jurídico:
 * parecer EXTERNO anexado/referenciado ou DISPENSA fundamentada, registrados no próprio processo. MySQL REAL, router real,
 * órgãos SINTÉTICOS 961611/961612 (nunca a organização 1). Fixtures automatizadas: NÃO são homologação humana nem parecer real.
 *
 *  M1 sem módulo jurídico (nenhum `licensed_modules`): pendência proporcional, registro externo anexado libera a publicação sem
 *     solicitação interna; `requiresLegalOpinion` intocado; registro não é parecer do sistema (autor ≠ quem registrou, sem
 *     assinatura/conteúdo verificados), arquivo com hash do servidor;
 *  M2 referência genérica recusada sem escrita; referência específica registrada como "conteúdo não verificado" (sem hash fictício);
 *  M3 alteração material posterior ⇒ registro preservado, mas divergente: publicação recusada; superar registro com a instrução
 *     protegida é recusado; com reabertura, novo registro supera o anterior (histórico preservado);
 *  M4 dispensa fundamentada: piso manager; fundamento obrigatório; nunca automática;
 *  M5 segurança: cross-tenant, viewer, download de outro órgão, idempotência (replay/conflito) e CAS de revisão;
 *  A1 aditivo de valor sem módulo jurídico: parecer externo sobre a versão VIGENTE do termo atende à exigência (mesmas regras de
 *     conclusão do parecer interno); termo regerado ⇒ registro anterior não serve; aditivo formalizado não aceita novo registro;
 *  J3 rebaixamento de exigência do checklist depois da ratificação é recusado (exigência preservada).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

const storageLog = vi.hoisted(() => ({ put: [] as string[], deleted: [] as string[] }));
vi.mock("../../storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../storage")>();
  return {
    ...actual, assertStorageUsable: () => undefined,
    storagePut: async (key: string) => { storageLog.put.push(key); return { key, url: `mem://${key}` }; },
    storageDelete: async (key: string) => { storageLog.deleted.push(key); },
    storageSignedUrl: async (key: string) => ({ url: `mem://signed/${key}` }),
  };
});

const DB = process.env.DATABASE_URL;
const ORG_A = 961611;
const ORG_B = 961612;
const ORG_TABLES: Array<[string, string]> = [
  ["direct_procurement_workspaces", "organization_id"], ["direct_procurement_procedures", "organization_id"], ["proposal_collections", "organization_id"],
  ["proposal_documents", "organization_id"], ["contract_justifications", "organization_id"], ["price_justifications", "organization_id"],
  ["required_documents", "organization_id"], ["ratifications", "organization_id"], ["generated_publications", "organization_id"],
  ["process_timeline", "organization_id"], ["institutional_decisions", "organization_id"], ["institutional_requests", "organization_id"],
  ["document_references", "organization_id"], ["official_documents", "tenant_id"], ["official_document_timeline", "tenant_id"],
  ["idempotency_keys", "organizationId"], ["ai_execution_audits", "organization_id"], ["licensed_modules", "organization_id"],
  ["official_document_artifacts", "tenant_id"], ["contract_addenda", "organization_id"], ["contract_ws_apostilles", "organization_id"],
  ["contract_ws_documents", "organization_id"], ["contract_workspaces", "organization_id"], ["operational_events", "organization_id"],
  ["operational_timeline", "organization_id"], ["operation_records", "organization_id"],
];
const CNPJ_1 = "11.222.333/0001-81";
const CNPJ_2 = "11.444.777/0001-61";
const PDF = Buffer.from("%PDF-1.4\n% parecer sintetico de teste - nao e parecer real\n%%EOF\n");

type Err = { code?: string; message?: string };
const fail = (e: Err) => e;

describe.skipIf(!DB)("PROMPT 16 — LICIGOV-MODULAR: parecer externo × Contratação Direta (MySQL real)", () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const U = { operator: 0, manager: 0, viewer: 0, foreign: 0 };
  let seq = 0;
  let rk = 0;
  let rx = 0;

  async function caller(userId: number, org = ORG_A) {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role: "user", name: `Ator ${userId}`, email: `ator${userId}@teste.local` },
      req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
      correlationId: `p16-${userId}-${stamp}-${++seq}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  async function cleanup() {
    for (const org of [ORG_A, ORG_B]) {
      for (const [t, col] of ORG_TABLES) await conn.query(`DELETE FROM \`${t}\` WHERE \`${col}\` = ?`, [org]).catch(() => {});
      await conn.query("DELETE FROM organization_members WHERE organizationId = ?", [org]).catch(() => {});
    }
  }
  async function counts(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const [t, col] of ORG_TABLES) {
      const [r] = await conn.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) n FROM \`${t}\` WHERE \`${col}\` IN (?, ?)`, [ORG_A, ORG_B]);
      out[t] = Number(r[0].n);
    }
    return out;
  }
  async function expectPublishRefused(wsId: string, pattern?: RegExp) {
    const before = await counts();
    const err = await (await caller(U.manager)).directProcurement.publish({ workspaceId: wsId }).then(() => null, fail);
    expect(err).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("DIRECT_LEGAL_OPINION_REQUIRED") });
    if (pattern) expect(err?.message).toMatch(pattern);
    // Nunca mensagem comercial como condição de continuidade.
    expect(err?.message).not.toMatch(/contrat(e|ar) o m[óo]dulo/i);
    expect(await counts()).toEqual(before);
  }
  const validateAll = (ws: string) => conn.execute("UPDATE required_documents SET status = 'validado', content_hash = REPEAT('b', 64), document_reference = CONCAT('contratacao_direta/', workspace_id, '/1-doc.pdf') WHERE workspace_id = ?", [ws]);
  /** Ratificação — mecanismo de teste em banco descartável; não é decisão de autoridade real. */
  async function ratifyNow(ws: string) {
    const m = await caller(U.manager);
    const cur = await m.directProcurement.getRatificationDecision({ workspaceId: ws });
    await m.directProcurement.ratify({
      workspaceId: ws, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01",
      basisReference: "Despacho sintético", justification: "Registro sintético de teste.", expectedRevision: cur.currentRevision, idempotencyKey: `p16-rat-${stamp}-${++rx}`,
    });
  }
  async function reopenNow(ws: string) {
    const m = await caller(U.manager);
    const g = await m.directProcurement.getInstructionGovernance({ workspaceId: ws });
    await m.directProcurement.reopenInstruction({
      workspaceId: ws, decidedByName: "Responsável Sintético", decidedByRole: "Secretário(a)", decidedAt: "2026-12-02",
      basisReference: "Despacho sintético de reabertura", justification: "Reabertura sintética para correção de teste.",
      expectedRevision: g.currentReopeningRevision, idempotencyKey: `p16-reo-${stamp}-${++rx}`,
    });
  }
  async function newWorkspace(opts: { type?: "dispensa" | "inexigibilidade"; legalBasis?: string } = {}): Promise<string> {
    const op = await caller(U.operator);
    const ws = (await op.directProcurement.createProcess({
      processNumber: `P16-${stamp}/${++rk}`, object: "Aquisição sintética de materiais de limpeza", procurementType: opts.type ?? "dispensa",
      startOption: "sem_dfd", legalBasis: opts.legalBasis ?? "Art. 75, II",
    })).workspace.id;
    await op.directProcurement.validateDocuments({ workspaceId: ws });
    await validateAll(ws);
    await op.directProcurement.recordContractorChoice({ workspaceId: ws, contractorName: "Fornecedor Sintético A", contractorDocument: CNPJ_1, reason: "Menor preço entre as propostas sintéticas coletadas para o teste." });
    return ws;
  }
  const compliance = async (ws: string) => (await caller(U.operator)).directProcurement.getLegalOpinionCompliance({ workspaceId: ws });
  const pdf = () => ({ fileName: "parecer-sintetico.pdf", fileBase64: PDF.toString("base64"), mimeType: "application/pdf" });
  let kk = 0;
  const key = () => `p16-ext-${stamp}-${++kk}`;

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await cleanup();
    for (const org of [ORG_A, ORG_B]) {
      await conn.query("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [org, `Org SINTETICA P16 ${org}`, `p16-sintetica-${org}`]);
    }
    for (const k of Object.keys(U) as Array<keyof typeof U>) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, 'user')", [`p16-${k}-${stamp}`, `P16 ${k}`, `p16-${k}-${stamp}@teste.local`]);
      U[k] = r.insertId;
    }
    for (const [org, u, role] of [[ORG_A, U.operator, "operator"], [ORG_A, U.manager, "manager"], [ORG_A, U.viewer, "viewer"], [ORG_B, U.foreign, "manager"]] as const) {
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, u, role]);
    }
  }, 60_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanup();
    const ids = Object.values(U).filter(Boolean);
    if (ids.length) {
      await conn.query(`DELETE FROM notifications WHERE userId IN (${ids.map(() => "?").join(",")})`, ids).catch(() => {});
      await conn.query(`DELETE FROM users WHERE id IN (${ids.map(() => "?").join(",")})`, ids).catch(() => {});
    }
    for (const org of [ORG_A, ORG_B]) await conn.query("DELETE FROM organizations WHERE id = ?", [org]).catch(() => {});
    await conn.end();
  });

  it("M1) sem módulo jurídico: pendência proporcional e parecer EXTERNO anexado libera a publicação sem solicitação interna", async () => {
    const [lic] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM licensed_modules WHERE organization_id = ?", [ORG_A]);
    expect(Number(lic[0].n)).toBe(0); // órgão sem nenhum módulo licenciado (Parecer Jurídico incluso)
    const ws = await newWorkspace();
    await ratifyNow(ws);
    const pending = await compliance(ws);
    expect(pending.compliance).toMatchObject({ required: true, satisfied: false, path: "pendente" });
    expect(pending.compliance.message).toMatch(/continuar elaborando os documentos preparatórios/);
    await expectPublishRefused(ws, /internamente ou externamente/);

    // Primeiro registro com a instrução protegida = complementação (registro de fato existente).
    const op = await caller(U.operator);
    const r = await op.directProcurement.recordExternalLegalOpinion({
      workspaceId: ws, outcome: "parecer_externo_anexado", reference: "Parecer nº 45/2026 — Proc. sintético 123/2026",
      authorName: "Procuradoria Municipal Sintética", actDate: "2026-11-30", conclusion: "favoravel", file: pdf(), expectedRevision: 0, idempotencyKey: key(),
    });
    expect(r.replayed).toBe(false);
    expect(r.decision).toMatchObject({
      subjectType: "direct_procurement.legal_opinion", decisionType: "legal_opinion_record", outcome: "parecer_externo_anexado", revision: 1,
      decidedByUserId: null, recordedByUserId: U.operator, decidedByRole: "não informado no documento externo",
      authorityValidation: "NOT_VALIDATED_POLICY_PENDING",
    });
    const sha = (await import("crypto")).createHash("sha256").update(PDF).digest("hex");
    expect(r.decision.evidence).toEqual(expect.arrayContaining(["origin:external", `file-sha256:${sha}`, "correspondence:declared_by_recorder", "conclusion:favoravel"]));
    expect(r.decision.evidence.find((e) => e.startsWith("file-key:"))).toMatch(new RegExp(`^file-key:contratacao_direta/${ws}/\\d+-parecer-externo-`));
    expect(r.decision.evidence).not.toContain("content:not_verified");

    const ok = await compliance(ws);
    expect(ok.compliance).toMatchObject({ satisfied: true, path: "parecer_externo_anexado", externalRecordId: r.decision.id });
    expect(ok.external).toMatchObject({ correspondence: "corresponde", view: { contentVerified: false, signatureVerified: false } });
    expect(ok.internalState).toBe("nao_solicitado"); // nenhuma solicitação interna foi exigida nem criada

    const out = await (await caller(U.manager)).directProcurement.publish({ workspaceId: ws });
    expect(out.publications.length).toBeGreaterThan(0);
    const [reqs] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM institutional_requests WHERE organization_id = ? AND reference_process_id = ?", [ORG_A, ws]);
    expect(Number(reqs[0].n)).toBe(0);
    const [flags] = await conn.query<mysql.RowDataPacket[]>("SELECT flags FROM direct_procurement_workspaces WHERE id = ?", [ws]);
    const f = typeof flags[0].flags === "string" ? JSON.parse(flags[0].flags) : flags[0].flags;
    expect(f.requiresLegalOpinion).toBe(true); // exigência jurídica nunca alterada por motivo comercial
    const [tl] = await conn.query<mysql.RowDataPacket[]>("SELECT summary, actor FROM process_timeline WHERE organization_id = ? AND process_id = ? AND ref_id = ?", [ORG_A, ws, r.decision.id]);
    expect(tl).toHaveLength(1);
    expect(String(tl[0].summary)).toMatch(/não é parecer produzido pelo sistema; assinatura e conteúdo não verificados/);
    expect(String(tl[0].actor)).toBe(String(U.operator));

    const dl = await op.directProcurement.getExternalLegalOpinionDownload({ workspaceId: ws, decisionId: r.decision.id });
    expect(dl).toMatchObject({ sha256: sha });
  }, 240_000);

  it("M2) referência genérica recusada sem escrita; referência específica = conteúdo não verificado, sem hash fictício", async () => {
    const ws = await newWorkspace();
    const op = await caller(U.operator);
    const before = await counts();
    for (const reference of ["parecer", "s/n", "ver anexo", "Parecer da Procuradoria"]) {
      const e = await op.directProcurement.recordExternalLegalOpinion({
        workspaceId: ws, outcome: "parecer_externo_referenciado", reference, authorName: "Procuradoria Sintética", actDate: "2026-11-30", expectedRevision: 0, idempotencyKey: key(),
      }).then(() => null, fail);
      expect(e).toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("EXTERNAL_LEGAL_REFERENCE_GENERIC") });
    }
    // Anexado sem arquivo é recusado (nada é afirmado sem o documento).
    const noFile = await op.directProcurement.recordExternalLegalOpinion({
      workspaceId: ws, outcome: "parecer_externo_anexado", reference: "Parecer nº 7/2026", authorName: "Procuradoria Sintética", actDate: "2026-11-30", expectedRevision: 0, idempotencyKey: key(),
    }).then(() => null, fail);
    expect(noFile).toMatchObject({ code: "BAD_REQUEST" });
    expect(await counts()).toEqual(before);

    const r = await op.directProcurement.recordExternalLegalOpinion({
      workspaceId: ws, outcome: "parecer_externo_referenciado", reference: "Parecer nº 46/2026 — Protocolo sintético 9988", authorName: "Procurador(a) Sintético(a)",
      authorRole: "Procurador(a) do Município", actDate: "2026-11-29", expectedRevision: 0, idempotencyKey: key(),
    });
    expect(r.decision.evidence).toEqual(expect.arrayContaining(["origin:external", "content:not_verified", "conclusion:nao_informada"]));
    expect(r.decision.evidence.some((e) => e.startsWith("file-sha256:"))).toBe(false);
    const c = await compliance(ws);
    expect(c.compliance).toMatchObject({ satisfied: true, path: "parecer_externo_referenciado" });
    expect(c.compliance.message).toMatch(/não verificada pelo sistema/);
    expect(c.external?.view.file).toBeNull();
  }, 240_000);

  it("M3) alteração material posterior ⇒ registro preservado e divergente; superação só com instrução editável", async () => {
    const ws = await newWorkspace();
    const op = await caller(U.operator);
    const first = await op.directProcurement.recordExternalLegalOpinion({
      workspaceId: ws, outcome: "parecer_externo_anexado", reference: "Parecer nº 47/2026", authorName: "Procuradoria Sintética", actDate: "2026-11-28",
      conclusion: "com_ressalvas", file: pdf(), expectedRevision: 0, idempotencyKey: key(),
    });
    await ratifyNow(ws);
    expect((await compliance(ws)).compliance.satisfied).toBe(true);

    // Correção material legítima (reabertura) — contratado diferente.
    await reopenNow(ws);
    await op.directProcurement.recordContractorChoice({ workspaceId: ws, contractorName: "Fornecedor Sintético B", contractorDocument: CNPJ_2, reason: "Nova escolha sintética para verificar a correspondência material do registro." });
    await ratifyNow(ws);
    const stale = await compliance(ws);
    expect(stale.compliance).toMatchObject({ satisfied: false, path: "pendente" });
    expect(stale.external).toMatchObject({ id: first.decision.id, correspondence: "divergente" });
    expect(stale.compliance.message).toMatch(/reavaliação jurídica necessária/);
    await expectPublishRefused(ws, /mudou depois do registro/);

    // Registro corrente DIVERGENTE não atende: substituí-lo pelo parecer sobre o estado atual é complementação — permitido mesmo com
    // a instrução protegida (não troca uma base jurídica válida).
    const second = await op.directProcurement.recordExternalLegalOpinion({
      workspaceId: ws, outcome: "parecer_externo_referenciado", reference: "Parecer nº 48/2026", authorName: "Procuradoria Sintética", actDate: "2026-12-03",
      conclusion: "favoravel", expectedRevision: 1, idempotencyKey: key(),
    });
    expect(second.decision).toMatchObject({ revision: 2, supersedesDecisionId: first.decision.id });
    const now = await compliance(ws);
    expect(now.compliance).toMatchObject({ satisfied: true, externalRecordId: second.decision.id });
    expect(now.externalHistory.map((d) => d.id)).toEqual([first.decision.id, second.decision.id]); // histórico preservado

    // Instrução protegida + registro CORRESPONDENTE: superá-lo trocaria a base jurídica considerada ⇒ recusado sem efeito.
    const before = await counts();
    const blocked = await op.directProcurement.recordExternalLegalOpinion({
      workspaceId: ws, outcome: "parecer_externo_referenciado", reference: "Parecer nº 50/2026", authorName: "Procuradoria Sintética", actDate: "2026-12-04",
      conclusion: "desfavoravel", expectedRevision: 2, idempotencyKey: key(),
    }).then(() => null, fail);
    expect(blocked).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("EXTERNAL_LEGAL_SUPERSEDE_PROTECTED") });
    expect(await counts()).toEqual(before);
    const out = await (await caller(U.manager)).directProcurement.publish({ workspaceId: ws });
    expect(out.publications.length).toBeGreaterThan(0);
  }, 240_000);

  it("M4) dispensa da análise: piso manager, fundamento obrigatório, nunca automática por licença", async () => {
    const ws = await newWorkspace();
    await ratifyNow(ws);
    const base = { workspaceId: ws, outcome: "analise_dispensada" as const, reference: "Decreto municipal sintético nº 12/2026, art. 3º", authorName: "Autoridade Sintética", authorRole: "Secretário(a) Municipal", actDate: "2026-11-27" };
    const byOperator = await (await caller(U.operator)).directProcurement.recordExternalLegalOpinion({ ...base, notes: "Fundamento sintético de dispensa da análise jurídica para teste.", expectedRevision: 0, idempotencyKey: key() }).then(() => null, fail);
    expect(byOperator).toMatchObject({ code: "FORBIDDEN" });
    const m = await caller(U.manager);
    const noBasis = await m.directProcurement.recordExternalLegalOpinion({ ...base, notes: "curto", expectedRevision: 0, idempotencyKey: key() }).then(() => null, fail);
    expect(noBasis).toMatchObject({ code: "BAD_REQUEST" });
    // Sem registro, a ausência de licença NÃO dispensa: continua pendente.
    expect((await compliance(ws)).compliance.satisfied).toBe(false);
    const r = await m.directProcurement.recordExternalLegalOpinion({ ...base, notes: "Fundamento sintético de dispensa da análise jurídica para teste.", expectedRevision: 0, idempotencyKey: key() });
    expect(r.decision).toMatchObject({ outcome: "analise_dispensada", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a) Municipal", recordedByUserId: U.manager, decidedByUserId: null });
    expect(r.decision.reason).toMatch(/^Dispensa da análise jurídica — fundamento informado:/);
    expect((await compliance(ws)).compliance).toMatchObject({ satisfied: true, path: "analise_dispensada" });
  }, 240_000);

  it("M5) segurança: cross-tenant, viewer, download alheio, idempotência e CAS", async () => {
    const ws = await newWorkspace();
    const args = { workspaceId: ws, outcome: "parecer_externo_referenciado" as const, reference: "Parecer nº 49/2026", authorName: "Procuradoria Sintética", actDate: "2026-11-26", expectedRevision: 0 };
    const before = await counts();
    const foreign = await (await caller(U.foreign, ORG_B)).directProcurement.recordExternalLegalOpinion({ ...args, idempotencyKey: key() }).then(() => null, fail);
    expect(foreign).toMatchObject({ code: "NOT_FOUND" });
    const viewer = await (await caller(U.viewer)).directProcurement.recordExternalLegalOpinion({ ...args, idempotencyKey: key() }).then(() => null, fail);
    expect(viewer).toMatchObject({ code: "FORBIDDEN" });
    expect(await counts()).toEqual(before);

    const op = await caller(U.operator);
    const k = key();
    const r = await op.directProcurement.recordExternalLegalOpinion({ ...args, idempotencyKey: k });
    expect(await op.directProcurement.recordExternalLegalOpinion({ ...args, idempotencyKey: k })).toMatchObject({ replayed: true, decision: { id: r.decision.id } });
    const conflict = await op.directProcurement.recordExternalLegalOpinion({ ...args, reference: "Parecer nº 50/2026", idempotencyKey: k }).then(() => null, fail);
    expect(conflict).toMatchObject({ code: "CONFLICT" });
    // Mesma chave corrigindo só a conclusão (ou o cargo) ⇒ CONFLICT, nunca "sucesso" que devolve o registro antigo.
    for (const change of [{ conclusion: "favoravel" as const }, { authorRole: "Procurador(a) Sintético(a)" }]) {
      expect(await op.directProcurement.recordExternalLegalOpinion({ ...args, ...change, idempotencyKey: k }).then(() => null, fail)).toMatchObject({ code: "CONFLICT" });
    }
    const stale = await op.directProcurement.recordExternalLegalOpinion({ ...args, reference: "Parecer nº 51/2026", expectedRevision: 0, idempotencyKey: key() }).then(() => null, fail);
    expect(stale).toMatchObject({ code: "CONFLICT" });
    // Anexo recusado pelo CAS: o arquivo enviado é descartado (nenhum objeto órfão no storage).
    const putsBefore = storageLog.put.length;
    const staleFile = await op.directProcurement.recordExternalLegalOpinion({ ...args, outcome: "parecer_externo_anexado", reference: "Parecer nº 52/2026", file: pdf(), expectedRevision: 0, idempotencyKey: key() }).then(() => null, fail);
    expect(staleFile).toMatchObject({ code: "CONFLICT" });
    const uploaded = storageLog.put.slice(putsBefore);
    expect(uploaded).toHaveLength(1);
    expect(storageLog.deleted).toContain(uploaded[0]);

    const crossRead = await (await caller(U.foreign, ORG_B)).directProcurement.getLegalOpinionCompliance({ workspaceId: ws }).then(() => null, fail);
    expect(crossRead).toMatchObject({ code: "NOT_FOUND" });
    const crossDl = await (await caller(U.foreign, ORG_B)).directProcurement.getExternalLegalOpinionDownload({ workspaceId: ws, decisionId: r.decision.id }).then(() => null, fail);
    expect(crossDl).toMatchObject({ code: "NOT_FOUND" });
    // Registro de OUTRO processo do mesmo órgão não é aceito como deste.
    const other = await newWorkspace();
    const wrongWs = await op.directProcurement.getExternalLegalOpinionDownload({ workspaceId: other, decisionId: r.decision.id }).then(() => null, fail);
    expect(wrongWs).toMatchObject({ code: "NOT_FOUND" });
    expect((await compliance(other)).compliance.satisfied).toBe(false);
  }, 240_000);

  it("A1) aditivo de valor sem módulo jurídico: parecer externo vinculado ao termo vigente atende à exigência", async () => {
    const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    const day = (d: number) => { const t = new Date(`${TODAY}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
    const mgr = await caller(U.manager);
    const op = await caller(U.operator);
    const cid = (await mgr.contractWorkspace.registerInForceContract({
      idempotencyKey: key(), contractNumber: `CT-P16-${stamp}`, contractor: "Fornecedor Sintético P16", object: "Objeto sintético P16", term: "12 meses", value: 100000, endDate: day(200),
    })).workspace.id as string;
    const ad = (await mgr.contractWorkspace.createAddendum({ idempotencyKey: key(), contractId: cid, addendumType: "valor", justification: "Aditivo sintético de valor.", newValue: 110000 })).addendum as { id: string; status: string };
    expect(ad.status).toBe("aguardando_parecer");
    const form = { contractId: cid, addendumId: ad.id, signedOn: day(-1), formalizationReference: "Termo Aditivo nº 1 (sintético)" };
    const refused = await mgr.contractWorkspace.formalizeAddendum({ ...form, idempotencyKey: key() }).then(() => null, fail);
    expect(refused?.message).toMatch(/ADDENDUM_LEGAL_OPINION_REQUIRED/);
    expect(refused?.message).toMatch(/internamente .* ou externamente/);

    const base = { contractId: cid, addendumId: ad.id, outcome: "parecer_externo_anexado" as const, reference: "Parecer nº 60/2026 — aditivo sintético", authorName: "Procuradoria Sintética", actDate: day(-2), file: pdf() };
    // Conclusão não informada não libera a formalização (nunca presumida favorável).
    const r0 = await op.contractWorkspace.recordAddendumExternalLegalOpinion({ ...base, expectedRevision: 0, idempotencyKey: key() });
    expect((await mgr.contractWorkspace.formalizeAddendum({ ...form, idempotencyKey: key() }).then(() => null, fail))?.message).toMatch(/ADDENDUM_LEGAL_OPINION_UNFAVORABLE/);
    // Com ressalvas exige o registro do atendimento.
    await op.contractWorkspace.recordAddendumExternalLegalOpinion({ ...base, conclusion: "com_ressalvas", expectedRevision: 1, idempotencyKey: key() });
    expect((await mgr.contractWorkspace.formalizeAddendum({ ...form, idempotencyKey: key() }).then(() => null, fail))?.message).toMatch(/ADDENDUM_OPINION_RESERVATIONS_UNADDRESSED/);
    // Termo regerado ⇒ o registro declarou outra versão: não serve.
    await op.contractWorkspace.generateDocuments({ contractId: cid, kind: "aditivo", refId: ad.id });
    const st = await mgr.contractWorkspace.getAddendumExternalLegalOpinion({ contractId: cid, addendumId: ad.id });
    expect(st.current).toMatchObject({ correspondence: "divergente", revision: 2 });
    expect((await mgr.contractWorkspace.formalizeAddendum({ ...form, reservationsAddressed: "Cláusula ajustada (sintético).", idempotencyKey: key() }).then(() => null, fail))?.message).toMatch(/ADDENDUM_LEGAL_OPINION_STALE_TERM/);
    // Outro órgão não registra nem lê.
    expect(await (await caller(U.foreign, ORG_B)).contractWorkspace.recordAddendumExternalLegalOpinion({ ...base, conclusion: "favoravel", expectedRevision: 2, idempotencyKey: key() }).then(() => null, fail)).toMatchObject({ code: "NOT_FOUND" });
    // Registro sobre a versão vigente, favorável ⇒ formaliza; evento fixa a natureza externa.
    const r3 = await op.contractWorkspace.recordAddendumExternalLegalOpinion({ ...base, conclusion: "favoravel", expectedRevision: 2, idempotencyKey: key() });
    expect(r3.decision.supersedesDecisionId).not.toBeNull();
    const ok = await mgr.contractWorkspace.formalizeAddendum({ ...form, idempotencyKey: key() });
    expect(ok.addendum.status).toBe("finalizado");
    const [ev] = await conn.query<mysql.RowDataPacket[]>("SELECT summary FROM process_timeline WHERE organization_id = ? AND ref_id = ? AND summary LIKE '%FORMALIZADO%'", [ORG_A, ad.id]);
    expect(String(ev[0].summary)).toContain(`parecer jurídico externo Parecer nº 60/2026 — aditivo sintético (registro ${r3.decision.id}; conclusão informada: favoravel; não verificado pelo sistema)`);
    const [reqs] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM institutional_requests WHERE organization_id = ? AND reference_process_id = ?", [ORG_A, cid]);
    expect(Number(reqs[0].n)).toBe(0);
    // Formalizado: novo registro recusado (o parecer que fundamentou fica fixado); histórico com 3 revisões preservado.
    expect(await op.contractWorkspace.recordAddendumExternalLegalOpinion({ ...base, conclusion: "favoravel", reference: "Parecer nº 61/2026", expectedRevision: 3, idempotencyKey: key() }).then(() => null, fail))
      .toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("EXTERNAL_LEGAL_ADDENDUM_CLOSED") });
    expect((await mgr.contractWorkspace.getAddendumExternalLegalOpinion({ contractId: cid, addendumId: ad.id })).history.map((d) => d.id)[0]).toBe(r0.decision.id);
    const dl = await op.contractWorkspace.getAddendumExternalLegalOpinionDownload({ contractId: cid, addendumId: ad.id, decisionId: r3.decision.id });
    expect(dl.fileName).toMatch(/parecer-sintetico\.pdf$/);
  }, 240_000);

  it("J3) depois da ratificação, a sincronização do checklist não rebaixa exigências (complementação preservada)", async () => {
    const ws = await newWorkspace({ type: "inexigibilidade", legalBasis: "Art. 74, III, f" });
    const required = async () => {
      const [rows] = await conn.query<mysql.RowDataPacket[]>("SELECT name FROM required_documents WHERE workspace_id = ? AND required = 1 ORDER BY name", [ws]);
      return rows.map((x) => String(x.name));
    };
    const hypothesisItems = await required();
    await ratifyNow(ws);
    // Fundamento alterado por fora (ex.: objeto desatualizado de outra requisição) — a sincronização relê o fundamento atual.
    await conn.execute("UPDATE direct_procurement_workspaces SET legal_basis = 'Art. 74, I' WHERE id = ?", [ws]);
    await (await caller(U.operator)).directProcurement.validateDocuments({ workspaceId: ws });
    const after = await required();
    for (const n of hypothesisItems) expect(after).toContain(n); // nenhuma exigência rebaixada com a instrução protegida
    // Com a instrução reaberta, o ajuste ao fundamento atual volta a ser aplicado.
    await reopenNow(ws);
    await (await caller(U.operator)).directProcurement.validateDocuments({ workspaceId: ws });
    const reopened = await required();
    expect(hypothesisItems.some((n) => !reopened.includes(n))).toBe(true);
  }, 240_000);
});
