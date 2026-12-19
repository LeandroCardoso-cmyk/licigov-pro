/**
 * PROMPT 14.1 / Frente C — o parecer jurídico só fundamenta a Contratação Direta ATUAL enquanto o estado material analisado
 * (enquadramento, objeto, contratado, preço, evidências) corresponder ao estado presente. MySQL REAL, pelo router real,
 * órgãos SINTÉTICOS 961411/961412 (nunca a organização 1). Fluxo do parecer pelo procurador designado (governado).
 *
 *  C1 parecer correspondente satisfaz o requisito; ajuste meramente formal do fundamento não o invalida;
 *  C2 alteração material (fundamento, contratado, evidência) ⇒ parecer preservado, mas "desatualizado": publicação recusada
 *     com zero efeitos; reverter ao estado analisado restabelece a correspondência;
 *  C3 nova manifestação pelo fluxo legítimo restabelece o requisito; solicitação idempotente; parecer anterior íntegro;
 *  C4 parecer anterior à verificação (sem vínculo material) não satisfaz automaticamente; nada é fabricado;
 *  C5 tenant: outro órgão não vê o acompanhamento; editar o texto da solicitação não altera a correspondência.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

vi.mock("../../storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../storage")>();
  return { ...actual, assertStorageUsable: () => undefined, storagePut: async (key: string) => ({ key, url: `mem://${key}` }) };
});

const DB = process.env.DATABASE_URL;
const ORG_A = 961411;
const ORG_B = 961412;
const ORG_TABLES: Array<[string, string]> = [
  ["direct_procurement_workspaces", "organization_id"], ["direct_procurement_procedures", "organization_id"], ["proposal_collections", "organization_id"],
  ["proposal_documents", "organization_id"], ["contract_justifications", "organization_id"], ["price_justifications", "organization_id"],
  ["required_documents", "organization_id"], ["ratifications", "organization_id"], ["generated_publications", "organization_id"],
  ["process_timeline", "organization_id"], ["institutional_decisions", "organization_id"], ["legal_opinion_workspaces", "organization_id"],
  ["legal_opinion_drafts", "organization_id"], ["legal_opinion_versions", "organization_id"], ["legal_opinion_history", "organization_id"],
  ["lawyer_assignments", "organization_id"], ["institutional_requests", "organization_id"], ["institutional_responses", "organization_id"],
  ["request_timelines", "organization_id"], ["request_notifications", "organization_id"], ["request_assignments", "organization_id"],
  ["document_references", "organization_id"], ["official_documents", "tenant_id"], ["official_document_timeline", "tenant_id"],
  ["idempotency_keys", "organizationId"], ["ai_execution_audits", "organization_id"],
];
const CNPJ_1 = "11.222.333/0001-81";
const CNPJ_2 = "11.444.777/0001-61";

describe.skipIf(!DB)("PROMPT 14.1 — parecer × estado material da Contratação Direta (MySQL real)", () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const U = { operator: 0, lawyer: 0, manager: 0, foreign: 0 };
  let seq = 0;

  async function caller(userId: number, org = ORG_A) {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role: "user", name: `Ator ${userId}`, email: `ator${userId}@teste.local` },
      req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
      correlationId: `p141-${userId}-${stamp}-${++seq}`,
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
  async function expectPublishRefused(wsId: string) {
    const before = await counts();
    const err = await (await caller(U.manager)).directProcurement.publish({ workspaceId: wsId }).then(() => null, (e: { code?: string; message?: string }) => e);
    expect(err).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("DIRECT_LEGAL_OPINION_REQUIRED") });
    expect(await counts()).toEqual(before);
  }
  const tracking = async (wsId: string) => (await caller(U.operator)).directProcurement.getLegalOpinionTracking({ workspaceId: wsId });

  /** Fluxo GOVERNADO do procurador designado (receber → elaborar → assinar → devolver). */
  async function governedOpinion(requestId: string) {
    const lo = (await caller(U.lawyer)).legalOpinionWorkspace;
    const { workspace } = await lo.receiveRequest({ requestId });
    await lo.createDraft({ workspaceId: workspace.id, opinionType: "LEGAL_OPINION_INITIAL", report: "Relatório sintético.", foundation: "Art. 72 da Lei 14.133/2021.", conclusion: "Texto sintético de teste.", conclusionType: "favoravel" });
    await lo.signOpinion({ workspaceId: workspace.id, method: "manual", idempotencyKey: `p141-sig-${requestId}` });
    await lo.returnOpinion({ workspaceId: workspace.id });
  }

  /** Checklist (inclusive itens acrescentados pela troca de hipótese) validado com a MESMA evidência sintética. */
  const validateAll = (ws: string) => conn.execute("UPDATE required_documents SET status = 'validado', content_hash = REPEAT('b', 64), document_reference = CONCAT('contratacao_direta/', workspace_id, '/1-doc.pdf') WHERE workspace_id = ?", [ws]);
  let rk = 0;
  let rx = 0;
  /** PROMPT 15.1 — ratificação (mecanismo de teste em banco descartável; não é decisão de autoridade real). */
  async function ratifyNow(ws: string) {
    const m = await caller(U.manager);
    const cur = await m.directProcurement.getRatificationDecision({ workspaceId: ws });
    await m.directProcurement.ratify({
      workspaceId: ws, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01",
      basisReference: "Despacho sintético", justification: "Registro sintético de teste.", expectedRevision: cur.currentRevision, idempotencyKey: `p141-rat-${stamp}-${++rx}`,
    });
  }
  /** PROMPT 15.1 / Frente D — depois da ratificação, corrigir fato material exige REABERTURA registrada (caminho legítimo). */
  async function reopenNow(ws: string) {
    const m = await caller(U.manager);
    const g = await m.directProcurement.getInstructionGovernance({ workspaceId: ws });
    await m.directProcurement.reopenInstruction({
      workspaceId: ws, decidedByName: "Responsável Sintético", decidedByRole: "Secretário(a)", decidedAt: "2026-12-02",
      basisReference: "Despacho sintético de reabertura", justification: "Reabertura sintética para correção de teste.",
      expectedRevision: g.currentReopeningRevision, idempotencyKey: `p141-reo-${stamp}-${++rx}`,
    });
  }
  async function readyWorkspace(): Promise<string> {
    const op = await caller(U.operator);
    const ws = (await op.directProcurement.createProcess({
      processNumber: `P141-${stamp}/${++rk}`, object: "Aquisição sintética de material de expediente", procurementType: "dispensa", startOption: "sem_dfd", legalBasis: "Art. 75, II",
    })).workspace.id;
    await op.directProcurement.validateDocuments({ workspaceId: ws });
    await validateAll(ws);
    await op.directProcurement.recordContractorChoice({ workspaceId: ws, contractorName: "Fornecedor Sintético A", contractorDocument: CNPJ_1, reason: "Menor preço entre as propostas sintéticas coletadas para o teste." });
    await ratifyNow(ws);
    return ws;
  }

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await cleanup();
    for (const org of [ORG_A, ORG_B]) {
      await conn.query("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [org, `Org SINTETICA P141 ${org}`, `p141-sintetica-${org}`]);
    }
    for (const k of Object.keys(U) as Array<keyof typeof U>) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, 'user')", [`p141-${k}-${stamp}`, `P141 ${k}`, `p141-${k}-${stamp}@teste.local`]);
      U[k] = r.insertId;
    }
    for (const [org, u, role] of [[ORG_A, U.operator, "operator"], [ORG_A, U.lawyer, "operator"], [ORG_A, U.manager, "manager"], [ORG_B, U.foreign, "manager"]] as const) {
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

  it("C1–C3, C5) correspondência, alteração formal × material, nova manifestação e idempotência", async () => {
    const ws = await readyWorkspace();
    const op = await caller(U.operator);
    const first = await op.directProcurement.requestLegalOpinion({ workspaceId: ws });
    expect((await op.directProcurement.requestLegalOpinion({ workspaceId: ws }))).toMatchObject({ requestId: first.requestId, replayed: true });
    const [refs] = await conn.query<mysql.RowDataPacket[]>("SELECT document_id FROM document_references WHERE organization_id = ? AND request_id = ?", [ORG_A, first.requestId]);
    expect(refs.map((r) => r.document_id)).toContain("dp-material-fp");
    await governedOpinion(first.requestId);
    expect(await tracking(ws)).toMatchObject({ state: "parecer_disponivel", requestId: first.requestId, canRequest: false });

    // PROMPT 15.1 — instrução protegida pela ratificação: alteração direta recusada sem efeito; correção exige reabertura.
    const blocked = await op.directProcurement.selectLegalBasis({ workspaceId: ws, legalBasis: "Art. 75, VIII" }).then(() => null, (x: { code?: string; message?: string }) => x);
    expect(blocked).toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("DIRECT_INSTRUCTION_PROTECTED") });
    expect((await tracking(ws)).state).toBe("parecer_disponivel");
    await reopenNow(ws);

    // Ajuste FORMAL (caixa, espaços, pontuação final) não invalida a manifestação.
    await op.directProcurement.selectLegalBasis({ workspaceId: ws, legalBasis: "art. 75,   ii." });
    expect((await tracking(ws)).state).toBe("parecer_disponivel");
    // C5 — editar o TEXTO da solicitação não muda a correspondência (o vínculo é o snapshot calculado pelo servidor).
    await conn.execute("UPDATE institutional_requests SET description = CONCAT(description, ' (editado)') WHERE id = ?", [first.requestId]);
    expect((await tracking(ws)).state).toBe("parecer_disponivel");

    // Alteração MATERIAL do fundamento ⇒ parecer preservado, mas não satisfaz o gate; publicação recusada sem efeitos.
    await op.directProcurement.selectLegalBasis({ workspaceId: ws, legalBasis: "Art. 75, VIII" });
    await validateAll(ws); // isola o gate do parecer (a troca de hipótese acrescenta requisitos ao checklist)
    await ratifyNow(ws);
    const stale = await tracking(ws);
    expect(stale).toMatchObject({ state: "parecer_desatualizado", requestId: first.requestId, canRequest: true });
    expect(stale.label).toMatch(/fundamento legal, objeto, contratado ou preço/);
    expect(stale.opinion?.legalOpinion.status).toBe("GOVERNED_LEGAL_OPINION"); // íntegro e disponível no histórico
    await expectPublishRefused(ws);
    // Reverter ao estado analisado restabelece a correspondência (é o MESMO estado material).
    await reopenNow(ws);
    await op.directProcurement.selectLegalBasis({ workspaceId: ws, legalBasis: "Art. 75, II" });
    expect((await tracking(ws)).state).toBe("parecer_disponivel");

    // Contratado diferente ⇒ divergência.
    await op.directProcurement.recordContractorChoice({ workspaceId: ws, contractorName: "Fornecedor Sintético B", contractorDocument: CNPJ_2, reason: "Nova escolha sintética para verificar a correspondência material do parecer." });
    await ratifyNow(ws);
    expect((await tracking(ws)).state).toBe("parecer_desatualizado");
    await expectPublishRefused(ws);

    // Nova manifestação pelo fluxo legítimo restabelece o requisito; o parecer anterior permanece íntegro.
    const second = await op.directProcurement.requestLegalOpinion({ workspaceId: ws });
    expect(second).toMatchObject({ replayed: false });
    expect(second.requestId).not.toBe(first.requestId);
    expect((await op.directProcurement.requestLegalOpinion({ workspaceId: ws }))).toMatchObject({ requestId: second.requestId, replayed: true });
    expect((await tracking(ws)).state).toBe("encaminhado"); // nova solicitação em andamento: nada presumido
    await expectPublishRefused(ws);
    await governedOpinion(second.requestId);
    expect(await tracking(ws)).toMatchObject({ state: "parecer_disponivel", requestId: second.requestId });
    const old = await (await caller(U.operator)).directProcurement.getLegalOpinion({ workspaceId: ws, requestId: first.requestId });
    expect(old.legalOpinion.status).toBe("GOVERNED_LEGAL_OPINION");

    // Evidência analisada substituída ⇒ divergência.
    await conn.execute("UPDATE required_documents SET content_hash = REPEAT('c', 64) WHERE workspace_id = ? LIMIT 1", [ws]);
    expect(await tracking(ws)).toMatchObject({ state: "parecer_desatualizado" });
    expect((await tracking(ws)).label).toMatch(/evidência documental/);
    await expectPublishRefused(ws);

    // C5 — outro órgão não vê.
    const e = await (await caller(U.foreign, ORG_B)).directProcurement.getLegalOpinionTracking({ workspaceId: ws }).then(() => null, (x: { code?: string }) => x);
    expect(e).toMatchObject({ code: "NOT_FOUND" });
  }, 240_000);

  it("C4) parecer anterior à verificação material (sem vínculo) não satisfaz automaticamente; nada é fabricado", async () => {
    const ws = await readyWorkspace();
    const op = await caller(U.operator);
    const r = await op.directProcurement.requestLegalOpinion({ workspaceId: ws });
    // Simula um pedido gravado ANTES desta verificação (sem a referência material).
    await conn.execute("DELETE FROM document_references WHERE organization_id = ? AND request_id = ? AND document_id = 'dp-material-fp'", [ORG_A, r.requestId]);
    await governedOpinion(r.requestId);
    const t = await tracking(ws);
    expect(t).toMatchObject({ state: "parecer_sem_vinculo_material", canRequest: true });
    expect(t.opinion?.legalOpinion.status).toBe("GOVERNED_LEGAL_OPINION");
    await expectPublishRefused(ws);
    const [refs] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM document_references WHERE organization_id = ? AND request_id = ? AND document_id = 'dp-material-fp'", [ORG_A, r.requestId]);
    expect(Number(refs[0].n)).toBe(0); // nenhum vínculo retroativo fabricado
    // Parecer não exigido (decisão explícita e auditada do gestor): o gate não se aplica.
    // PROMPT 15.1 — depois da ratificação, mudar a exigência exige reabertura e nova decisão (mecanismo de teste).
    await reopenNow(ws);
    await (await caller(U.manager)).directProcurement.configureFlags({ workspaceId: ws, requiresLegalOpinion: false });
    await ratifyNow(ws);
    const out = await (await caller(U.manager)).directProcurement.publish({ workspaceId: ws });
    expect(out.publications.length).toBeGreaterThan(0);
  }, 240_000);

  it("C1') parecer governado CORRESPONDENTE ao estado atual libera a publicação quando o fluxo o exige", async () => {
    const ws = await readyWorkspace();
    const r = await (await caller(U.operator)).directProcurement.requestLegalOpinion({ workspaceId: ws });
    await expectPublishRefused(ws);
    await governedOpinion(r.requestId);
    const out = await (await caller(U.manager)).directProcurement.publish({ workspaceId: ws });
    expect(out.publications.length).toBeGreaterThan(0);
  }, 240_000);
});
