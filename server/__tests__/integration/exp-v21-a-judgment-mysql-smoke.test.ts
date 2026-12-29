/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Central de Julgamento Inteligente — jornada integrada (MySQL REAL DESCARTÁVEL, órgãos e empresas SINTÉTICOS).
 *   J1 legado: instrumento importado na etapa atual, sem DFD/ETP/TR; matriz, revisão em conjunto e análise
 *   J2 PDF de 240 páginas (texto, digitalizadas e ilegíveis): OCR só onde precisa, retomada, cancelamento e troca de bytes
 *   J3 reapresentação e retificação: histórico preservado, pendência com o mesmo número, análise desatualizada
 *   J4 isolamento entre órgãos e entre licitantes; papéis; concorrência
 *   J5 análise assistida com resposta substituída (nenhuma chamada a provedor); J6 proposta, planilha, minutas, relatório e leitura
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED. As "conferências" abaixo exercitam o mecanismo; nenhuma pessoa revisou nada.
 */
import { createHash } from "crypto";
import { readFileSync } from "fs";
import path from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
  storageGetBytes: async (key: string) => { const b = STORED.get(key); if (!b) throw new Error("ausente"); return b; },
}));

import { runMigrations } from "../../bootstrap";
import { setOcrAdapterForTesting } from "../../providers/ocr";
import { createProcurementWorkspace } from "../../domain/procurementProcess";
import { insertProcess } from "../../db/procurement";
import { attachStoredFile, createImportSession } from "../../services/fileIngestionService";
import { readNextBatch } from "../../services/bidJudgment/documentReading";
import { assistBidder } from "../../services/bidJudgment/assistedAnalysisService";
import { appendRecords } from "../../db/bidJudgmentRepository";
import { judgmentRouter } from "../../routers/bidJudgmentRouter";
import { invalidateFlagCache } from "../../services/featureFlagService";
import { FF_JUDGMENT_CENTRAL } from "../../services/bidJudgment/availability";
import { cleanupOrgs } from "../helpers/institutionalTemplatesE2eWorld";
import { docxOf, fakeOcr, pdfOf, pdfWithLogo, pdfWithScan, scanImage, SCAN, UNREADABLE } from "../helpers/exp-v21-a-pdf";
import { fmt, ALFA, attestation, balanceSheet, BETA, cndFederal, crf, NOTICE } from "../helpers/exp-v21-a-fixtures";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 998871, ORG_X = 998872;
const U: Record<string, number> = {};
let conn: mysql.Connection, seq = 0;
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
/** Todas partem juntas: cada recusa é tratada na hora. */
const fails = (ps: Promise<unknown>[]): Promise<string[]> => Promise.all(ps.map(fail));
const fail = async (p: Promise<unknown>): Promise<string> => { try { await p; return "SEM_ERRO"; } catch (e: any) { return e?.code ?? "ERR"; } };
const as = (role: "operator" | "viewer", org = ORG) => judgmentRouter.createCaller({
  user: { id: U[`${org}:${role}`], role: "user", name: "Ator sintético", email: `jul-${org}-${role}-${RUN}@teste.local` }, req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-jul-${++seq}`,
} as any);
const TABLES = ["judgment_document_pages", "judgment_documents", "judgment_records", "judgment_workspaces"];

async function setCentral(org: number, on: boolean): Promise<void> {
  await conn.execute("INSERT INTO tenant_feature_flags (organizationId, flagName, enabled, percentage) VALUES (?, ?, ?, 100) ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), percentage = 100", [org, FF_JUDGMENT_CENTRAL, on ? 1 : 0]); invalidateFlagCache(FF_JUDGMENT_CENTRAL, org);
}
async function newProcess(org: number, n: string): Promise<string> {
  const p = createProcurementWorkspace({ organizationId: org, processNumber: n, object: "Pavimentação sintética em blocos", modality: "pregao", startOption: "importar_tr", responsibleUser: U[`${org}:operator`], correlationId: `jul-${n}` });
  await insertProcess(p); return p.id;
}
/** Mesmo caminho da rota de envio: sessão da importação comum + arquivo gravado + hash do servidor. */
async function upload(org: number, processId: string, name: string, bytes: Buffer, mime = "application/pdf"): Promise<number> {
  const key = `imports/${org}/${RUN}-${++seq}-${name}`; STORED.set(key, bytes);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const s = await createImportSession({ sourceFileName: name, sourceMimeType: mime, sourceSize: bytes.length, sourceFileId: key, importType: "generic", procurementProcessId: processId, importPurpose: "julgamento", checksum: sha },
    { organizationId: org, user: { id: U[`${org}:operator`], name: "x", email: "x@teste.local" }, correlationId: "up", requestId: "up" } as any);
  await attachStoredFile(s.id, org, { sourceSize: bytes.length, checksum: sha }); return s.id;
}
async function readAll(ws: string, documentId: string) { let p = await as("operator").readDocument({ workspaceId: ws, documentId }); for (let i = 0; i < 60 && !p.done && p.status !== "falhou"; i++) p = await as("operator").readDocument({ workspaceId: ws, documentId }); return p; }
async function attach(ws: string, processId: string, name: string, bytes: Buffer, role: any, bidderKey = "", supersedesId: string | null = null, answers?: string[]) {
  const { documentId } = await as("operator").attachDocument({ workspaceId: ws, sessionId: await upload(ORG, processId, name, bytes), role, bidderKey, lot: "", supersedesId, answers }); return documentId;
}
const A = `L${ALFA}`, B = `L${BETA}`;
const good = { ac: "500.000,00", rlp: "100.000,00", at: "1.000.000,00", pc: "200.000,00", pnc: "100.000,00", pl: "700.000,00" };
let processId = "", ws = "", notice = "", volume = "";
const finding = async (key: string, kind: string) => (await as("viewer").bidder({ workspaceId: ws, bidderKey: key })).findings.find((f) => f.requirement.kind === kind)!;

describe.skipIf(!DB)("Central de Julgamento — jornada integrada (MySQL real, órgão sintético)", () => {
  beforeAll(async () => {
    if (!/@(127\.0\.0\.1|localhost|mysql)[:/]/.test(DB!)) throw new Error("Esta suíte cria tabelas: só roda em banco descartável local ou da CI.");
    conn = await mysql.createConnection({ uri: DB!, multipleStatements: true });
    await runMigrations(conn);
    for (const t of TABLES) await conn.query(`DELETE FROM ${t} WHERE organization_id IN (${ORG},${ORG_X})`);
    await cleanupOrgs(conn, [ORG, ORG_X]);
    for (const org of [ORG, ORG_X]) {
      await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1", [org, `Prefeitura Sintética ${org}`, `jul-${org}`]);
      for (const role of ["operator", "viewer"]) {
        const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`jul-${org}-${role}-${RUN}`, "Sintético", `jul-${org}-${role}-${RUN}@teste.local`]);
        U[`${org}:${role}`] = r.insertId; await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
      }
    }
    processId = await newProcess(ORG, "2027/0901");
  }, 180_000);
  afterAll(async () => {
    setOcrAdapterForTesting(undefined); if (!conn) return;
    await conn.query(`DELETE FROM tenant_feature_flags WHERE flagName = '${FF_JUDGMENT_CENTRAL}' AND organizationId IN (${ORG},${ORG_X})`);
    for (const t of [...TABLES, "consultation_conversations"]) await conn.query(`DELETE FROM ${t} WHERE organization_id IN (${ORG},${ORG_X})`);
    await conn.query(`DELETE FROM import_sessions WHERE organizationId IN (${ORG},${ORG_X})`);
    await cleanupOrgs(conn, [ORG, ORG_X]); await conn.end();
  });

  it("J0 — nasce desligada: sem liberação ninguém lê nem grava", async () => {
    await conn.query(`DELETE FROM tenant_feature_flags WHERE flagName = '${FF_JUDGMENT_CENTRAL}' AND organizationId IN (${ORG},${ORG_X})`); invalidateFlagCache(FF_JUDGMENT_CENTRAL, ORG);
    expect(await as("viewer").availability()).toEqual({ enabled: false, canWrite: false });
    expect(new Set(await fails([as("operator").open({ processId }), as("viewer").find({ processId }), as("viewer").summary({ processId }), as("operator").processes()]))).toEqual(new Set(["FORBIDDEN"]));
    await setCentral(ORG, true); await setCentral(ORG_X, true);
    expect(await as("operator").availability()).toEqual({ enabled: true, canWrite: true });
    expect((await as("viewer").processes()).map((p) => p.processId)).toEqual([processId]);
  });

  it("J1 — processo legado: importa só o instrumento vigente e monta a matriz, sem documento anterior fictício", async () => {
    ws = (await as("operator").open({ processId })).workspaceId;
    expect(await as("operator").open({ processId })).toEqual({ workspaceId: ws, created: false });
    expect(await fail(as("operator").attachOfficialNotice({ workspaceId: ws, supersedesId: null }))).toBe("PRECONDITION_FAILED");
    expect(await fail(as("operator").buildMatrix({ workspaceId: ws, expectedRevision: 0 }))).toBe("PRECONDITION_FAILED");
    notice = await attach(ws, processId, "edital.pdf", await pdfOf([NOTICE]), "instrumento");
    expect((await readAll(ws, notice)).done).toBe(true);
    await as("operator").saveSettings({ workspaceId: ws, expectedRevision: 0, value: { instrumentTitle: "Edital", noticeNumber: "Pregão 90/2027", referenceDate: "2027-03-10", engineeringWork: true, estimatedValueCents: 500_000_000, messageLimit: 900, messageLimitSource: "Informado pelo órgão", toleranceCents: 1 } });
    const m = await as("operator").buildMatrix({ workspaceId: ws, expectedRevision: 0 });
    expect(m).toMatchObject({ revision: 1, requirements: 11 }); expect(m.toReview).toBeGreaterThan(0);
    const st = await as("viewer").state({ workspaceId: ws });
    expect(st).toMatchObject({ origin: "legado", matrix: { value: { reviewed: false } } });
    const requirements = st.matrix!.value.requirements.map((r) => ({ ...r, applicability: "aplicavel" as const }));
    expect(await fail(as("operator").reviewMatrix({ workspaceId: ws, expectedRevision: 1, requirements: requirements.slice(1) }))).toBe("BAD_REQUEST");
    expect(await fail(as("operator").reviewMatrix({ workspaceId: ws, expectedRevision: 1, requirements: requirements.map((r, i) => (i ? r : { ...r, excerpt: "outro texto" })) }))).toBe("BAD_REQUEST");
    expect(await as("operator").reviewMatrix({ workspaceId: ws, expectedRevision: 1, requirements })).toEqual({ revision: 2 });
    expect((await rows("SELECT COUNT(*) n FROM generated_documents WHERE organization_id = ?", [ORG]))[0].n).toBe(0);
  }, 60_000);

  it("J2 — 240 páginas: OCR seletivo, interrupção e retomada, página ilegível, sem conclusão com leitura incompleta", async () => {
    await as("operator").saveBidder({ workspaceId: ws, bidderKey: null, expectedRevision: 0, value: { name: "Alfa Sintética Ltda", cnpj: ALFA, size: "me_epp", lots: [], recentCompany: false } });
    const pages = Array.from({ length: 240 }, (_, i) => `Folha ${i + 1} do volume sintético de documentos do licitante, sem certidão nesta página.`);
    pages[9] = cndFederal(); pages[119] = SCAN; pages[120] = SCAN; pages[199] = UNREADABLE; pages[209] = attestation("2.000 m²"); pages[219] = balanceSheet(2026, good); pages[220] = balanceSheet(2025, good);
    const ocr = fakeOcr({ 120: { text: crf("01/01/2027", "30/01/2027"), confidence: 93 }, 121: { text: "Declaração sintética lida por reconhecimento ótico, com texto suficiente.", confidence: 90 } }); setOcrAdapterForTesting(ocr.port);
    volume = await attach(ws, processId, "volume.pdf", await pdfOf(pages), "habilitacao", A);
    const t0 = Date.now(), first = await readNextBatch({ organizationId: ORG, workspaceId: ws }, volume, 0);
    expect(first).toMatchObject({ status: "pendente", pagesTotal: 240, done: false }); expect(first.pagesRead).toBeGreaterThan(0); expect(first.pagesRead).toBeLessThan(240);
    // Leitura incompleta nunca vira "documento ausente".
    await as("operator").analyze({ workspaceId: ws, bidderKey: A }); expect((await finding(A, "cndt")).effective).toBe("inconclusivo");
    await as("operator").cancelReading({ workspaceId: ws, documentId: volume, cancel: true });
    expect(await as("operator").readDocument({ workspaceId: ws, documentId: volume })).toMatchObject({ status: "cancelado", pagesRead: first.pagesRead });
    await as("operator").cancelReading({ workspaceId: ws, documentId: volume, cancel: false });
    expect(await readAll(ws, volume)).toMatchObject({ done: true, pagesRead: 240 });
    console.info(`[medida] 240 páginas lidas em ${Date.now() - t0} ms, OCR substituído em ${ocr.asked.length} página(s)`);
    expect(ocr.asked.sort((a, b) => a - b)).toEqual([120, 121, 200]);
    const d = (await as("viewer").state({ workspaceId: ws })).documents.find((x) => x.id === volume)!;
    expect(d).toMatchObject({ ocrPages: 2, unread: [{ page: 200, state: "ilegivel" }] });
  }, 120_000);

  it("J2 — bytes trocados no armazenamento e PDF corrompido falham de forma explícita", async () => {
    const id = await attach(ws, processId, "troca.pdf", await pdfOf(["um documento qualquer com texto suficiente"]), "termo_referencia");
    const key = (await rows("SELECT storage_key k FROM judgment_documents WHERE id = ?", [id]))[0].k; STORED.set(key, Buffer.from("outro conteúdo"));
    expect(await readAll(ws, id)).toMatchObject({ status: "falhou", failureCode: "HASH_DIVERGENTE" });
    const bad = await attach(ws, processId, "quebrado.pdf", Buffer.from("%PDF-1.4 quebrado"), "orcamento"); expect(await readAll(ws, bad)).toMatchObject({ status: "falhou" });
  }, 60_000);

  it("J3 — análise com evidência, página conferida por pessoa, reapresentação e mesma numeração", async () => {
    await as("operator").analyze({ workspaceId: ws, bidderKey: A });
    expect((await finding(A, "cnd_federal"))).toMatchObject({ effective: "conforme", finding: { evidences: [{ page: 10, fileName: "volume.pdf" }, { page: 10 }] } });
    expect((await finding(A, "crf_fgts"))).toMatchObject({ effective: "divergencia", finding: { recommendation: "regularizacao_me_epp", evidences: [{ page: 120, viaOcr: true }, {}] } });
    expect((await finding(A, "cndt")).effective).toBe("inconclusivo");
    await as("operator").acknowledgePage({ workspaceId: ws, documentId: volume, page: 200, note: "Verso em branco" });
    expect((await finding(A, "cndt")).stale).toBe(true);
    await as("operator").analyze({ workspaceId: ws, bidderKey: A }); expect((await finding(A, "cndt")).effective).toBe("nao_localizado");
    const before = await as("viewer").bidder({ workspaceId: ws, bidderKey: A }), fgts = before.pendings.find((p) => p.value.requirementTitle.includes("FGTS"))!;
    expect(fgts.value.state).toBe("aberta");
    expect(await as("operator").analyze({ workspaceId: ws, bidderKey: A })).toMatchObject({ changed: 0, pendingChanges: 0 });

    const again = await attach(ws, processId, "reapresentacao.pdf", await pdfOf([crf()]), "reapresentacao", A, null, [fgts.value.code]); await readAll(ws, again);
    expect((await finding(A, "crf_fgts")).stale).toBe(true);
    await as("operator").analyze({ workspaceId: ws, bidderKey: A });
    const after = (await as("viewer").bidder({ workspaceId: ws, bidderKey: A })).pendings.find((p) => p.value.code === fgts.value.code)!;
    expect(after.value).toMatchObject({ state: "sanada", problem: fgts.value.problem, round: 2 });
    const h = await as("viewer").findingHistory({ workspaceId: ws, bidderKey: A, requirementKey: fgts.value.requirementKey });
    expect(h.findings.length).toBeGreaterThanOrEqual(3); expect(h.findings.map((f) => f.value.result)).toContain("divergencia"); expect(h.findings.at(-1)!.delta[0]).toContain("Conforme");
    expect(await as("viewer").pendingHistory({ workspaceId: ws, bidderKey: A, code: fgts.value.code })).toHaveLength(2);
  }, 90_000);

  it("J3 — retificação do edital desatualiza só o que mudou e mantém as chaves", async () => {
    const key = (await finding(A, "cnd_federal")).requirement.key, revised = await attach(ws, processId, "edital-retificado.pdf", await pdfOf([NOTICE.replace("1.500 m²", "2.500 m²")]), "retificacao", "", notice); await readAll(ws, revised);
    expect((await as("viewer").state({ workspaceId: ws })).matrix!.outdated).toBe(true);
    const m = await as("operator").buildMatrix({ workspaceId: ws, expectedRevision: 2 }); expect(m.diff).toMatchObject({ added: [], removed: [] }); expect(m.diff!.changed).toHaveLength(1);
    expect(await finding(A, "cnd_federal")).toMatchObject({ stale: false, requirement: { key } }); expect((await finding(A, "atestado")).stale).toBe(true);
    await as("operator").analyze({ workspaceId: ws, bidderKey: A }); expect((await finding(A, "atestado")).effective).toBe("divergencia");
    expect((await rows("SELECT COUNT(*) n FROM judgment_records WHERE workspace_id = ? AND kind = 'matrix'", [ws]))[0].n).toBe(3);
    expect(await fail(as("operator").attachDocument({ workspaceId: ws, sessionId: await upload(ORG, processId, "outra.pdf", await pdfOf(["terceira versão do edital sintético"])), role: "instrumento", bidderKey: "", lot: "", supersedesId: notice }))).toBe("CONFLICT");
  }, 60_000);

  it("J4 — outro órgão não lê, não grava e não usa arquivo alheio; licitantes não se misturam", async () => {
    const other = await newProcess(ORG_X, "2027/0902"), x = as("operator", ORG_X), wsX = (await x.open({ processId: other })).workspaceId;
    expect(await fail(x.open({ processId }))).toBe("NOT_FOUND");
    expect(new Set(await fails([x.state({ workspaceId: ws }), x.bidder({ workspaceId: ws, bidderKey: A }), x.page({ workspaceId: ws, documentId: volume, page: 10 }), x.originalUrl({ workspaceId: ws, documentId: volume }), x.readDocument({ workspaceId: ws, documentId: volume }), x.analyze({ workspaceId: ws, bidderKey: A }),
      x.exportJudgment({ workspaceId: ws, bidderKey: A, what: "relatorio", format: "docx" }), x.page({ workspaceId: wsX, documentId: volume, page: 10 }), x.readDocument({ workspaceId: wsX, documentId: volume }), x.summary({ processId }).then((s) => { if (!s.exists) throw Object.assign(new Error(), { code: "NOT_FOUND" }); })]))).toEqual(new Set(["NOT_FOUND"]));
    const mine = await upload(ORG, processId, "meu.pdf", await pdfOf(["arquivo do primeiro órgão, sintético"])); expect(await fail(x.attachDocument({ workspaceId: wsX, sessionId: mine, role: "instrumento", bidderKey: "", lot: "", supersedesId: null }))).toBe("NOT_FOUND");
    // Mesmo órgão, outro processo: o envio também não serve.
    const p2 = await newProcess(ORG, "2027/0903"), ws2 = (await as("operator").open({ processId: p2 })).workspaceId; expect(await fail(as("operator").attachDocument({ workspaceId: ws2, sessionId: mine, role: "instrumento", bidderKey: "", lot: "", supersedesId: null }))).toBe("NOT_FOUND");
    expect(await as("viewer").page({ workspaceId: ws, documentId: volume, page: 10 })).toMatchObject({ state: "texto_nativo" });

    await as("operator").saveBidder({ workspaceId: ws, bidderKey: null, expectedRevision: 0, value: { name: "Beta Sintética Ltda", cnpj: BETA, size: "demais", lots: [], recentCompany: false } });
    await as("operator").analyze({ workspaceId: ws, bidderKey: B }); expect((await as("viewer").bidder({ workspaceId: ws, bidderKey: B })).findings.every((f) => f.finding.result === "nao_analisado" && f.finding.evidences.length === 0)).toBe(true);
    const wrong = await attach(ws, processId, "beta.pdf", await pdfOf([cndFederal(ALFA)]), "habilitacao", B); await readAll(ws, wrong); await as("operator").analyze({ workspaceId: ws, bidderKey: B });
    expect(await finding(B, "cnd_federal")).toMatchObject({ effective: "divergencia" });
    expect(await fail(as("operator").attachDocument({ workspaceId: ws, sessionId: mine, role: "reapresentacao", bidderKey: B, lot: "", supersedesId: volume }))).toBe("CONFLICT");
    expect(await fail(as("operator").saveBidder({ workspaceId: ws, bidderKey: null, expectedRevision: 0, value: { name: "Repetida", cnpj: BETA, size: "demais", lots: [], recentCompany: false } }))).toBe("CONFLICT");
  }, 90_000);

  it("J4 — visualizador só lê; quem partiu de versão antiga recebe conflito; duas gravações iguais não passam juntas", async () => {
    const v = as("viewer"); expect(new Set(await fails([v.analyze({ workspaceId: ws, bidderKey: A }), v.open({ processId }), v.readDocument({ workspaceId: ws, documentId: volume }), v.exportJudgment({ workspaceId: ws, bidderKey: A, what: "relatorio", format: "pdf" })]))).toEqual(new Set(["FORBIDDEN"]));
    const st = await v.state({ workspaceId: ws }), save = () => as("operator").saveSettings({ workspaceId: ws, expectedRevision: st.settings.revision, value: st.settings.value });
    const both = await Promise.all([fail(save()), fail(save())]); expect(both.sort()).toEqual(["CONFLICT", "SEM_ERRO"]);
    const scope = { organizationId: ORG, workspaceId: ws }, actor = { userId: 1, correlationId: "x" };
    expect(await fail(appendRecords(scope, [{ kind: "page_ack", entityKey: "atomico", expectedRevision: 0, payload: { note: "a" }, origin: "pessoa" }, { kind: "settings", entityKey: "main", expectedRevision: 0, payload: {}, origin: "pessoa" }], actor))).toBe("CONFLICT");
    expect((await rows("SELECT COUNT(*) n FROM judgment_records WHERE entity_key = 'atomico'"))[0].n).toBe(0);
    const f = await finding(A, "atestado"); expect(await fail(as("operator").review({ workspaceId: ws, bidderKey: A, items: [{ requirementKey: f.requirement.key, findingRevision: 1, result: "conforme", note: "versão antiga" }] }))).toBe("CONFLICT");
    expect(await fail(as("operator").review({ workspaceId: ws, bidderKey: A, items: [{ requirementKey: f.requirement.key, findingRevision: f.findingRevision, result: "conforme", note: "" }] }))).toBe("BAD_REQUEST");
  }, 60_000);

  it("J5 — análise assistida: resposta conferida, replay sem nova chamada e nada vira conforme sem pessoa", async () => {
    const third = await attach(ws, processId, "atestado-novo.pdf", await pdfOf([attestation("3.000 m²")]), "reapresentacao", A); await readAll(ws, third); await as("operator").analyze({ workspaceId: ws, bidderKey: A });
    const f = await finding(A, "atestado"); expect(f.effective).toBe("inconclusivo"); let calls = 0;
    const invoke = async (prompt: string) => { calls++; const m = /- documento (D\d+), página 1: "(?:[^"\\]|\\.)*3\.000/.exec(prompt)!; return JSON.stringify({ analises: [{ requisito: f.requirement.key, resultado: "conforme", justificativa: "O serviço atestado é de pavimentação, como o exigido.", evidencias: [{ documento: m[1], pagina: 1, trecho: "serviço de pavimentação em blocos" }] }] }); };
    const go = () => assistBidder({ organizationId: ORG, workspaceId: ws }, { bidderKey: A, idempotencyKey: `ia-${RUN}-1`, invoke }, { userId: U[`${ORG}:operator`], correlationId: "ia" });
    expect(await go()).toMatchObject({ suggested: 1, replayed: false }); const ia = await finding(A, "atestado");
    expect(ia).toMatchObject({ effective: "inconclusivo", reviewed: false, finding: { origin: "ia", result: "conforme" } }); expect(calls).toBe(1);
    expect(await go()).toMatchObject({ suggested: 1, replayed: true }); expect(calls).toBe(1);
    expect((await as("viewer").bidder({ workspaceId: ws, bidderKey: A })).assistable).not.toContain(f.requirement.key);
    await as("operator").analyze({ workspaceId: ws, bidderKey: A }); expect((await finding(A, "atestado")).findingRevision).toBe(ia.findingRevision);
    await as("operator").review({ workspaceId: ws, bidderKey: A, items: [{ requirementKey: f.requirement.key, findingRevision: ia.findingRevision, result: "conforme", note: "Mecanismo de teste; nenhuma pessoa conferiu." }] });
    expect(await finding(A, "atestado")).toMatchObject({ effective: "conforme", reviewed: true });
    const n = (await rows("SELECT COUNT(*) n FROM judgment_records WHERE kind = 'decision'"))[0].n; expect(n).toBe(0);
  }, 60_000);

  it("J6 — proposta, planilha, minuta com limite, relatório em DOCX e PDF e contrato de leitura", async () => {
    const terms = { processNumber: "Pregão 90/2027", deliveryDays: 30, warrantyMonths: 12, validityDays: 60, packaging: "" };
    const sheet = await as("operator").previewItems({ workspaceId: ws, stage: "referencia", bidderKey: "", documentId: null, pasted: "Item;Descrição;Unidade;Qtd;Valor unitário;Valor total\n1;Bloco;m2;100;50,00;5.000,00" });
    const save = (stage: any, bidderKey: string, items: any[]) => as("operator").saveProposal({ workspaceId: ws, stage, bidderKey, expectedRevision: 0, value: { items, terms, declaredTotalCents: null, lotTotals: [], origin: "importado", sourceDocumentId: "", notes: [] } });
    await save("referencia", "", sheet.items); await save("inicial", A, sheet.items.map((i) => ({ ...i, brand: "Marca A" }))); await save("ajustada", A, sheet.items.map((i) => ({ ...i, brand: "Marca B", unitCents: 4500, totalCents: 450_000 })));
    await as("operator").declareFact({ workspaceId: ws, expectedRevision: 0, fact: { type: "lance_final", bidderKey: A, lot: "", authority: "Agente sintético", date: "2027-03-10", reference: "Ata sintética, item 4", valueCents: 440_000 } });
    const eng = (v: number[]) => ({ lines: [{ code: "1", description: "Bloco", unit: "m2", quantity: "100", costCents: null, priceCents: 5000, totalCents: 500_000, isGroup: false }], declaredTotalCents: 500_000, bdiPercent: null, bdiParts: null, chargesHourPercent: null, chargesMonthPercent: null, schedule: { rows: [{ name: "Obra", values: v }] }, priceBase: "SINAPI 01/2027", taxRegime: "nao_desonerado" as const });
    await as("operator").saveEngineering({ workspaceId: ws, bidderKey: "", expectedRevision: 0, value: eng([23_850, 476_150]) }); await as("operator").saveEngineering({ workspaceId: ws, bidderKey: A, expectedRevision: 0, value: eng([54_350, 445_650]) });
    const b = await as("viewer").bidder({ workspaceId: ws, bidderKey: A });
    expect(b.comparison!.points.filter((p) => p.severity === "divergencia").map((p) => p.field)).toEqual(["Marca", "Lance final"]); expect(b.engineering!.curve[0].deviationPp).toBe("6.10");

    const g = await as("operator").generateDraft({ workspaceId: ws, bidderKey: A, kind: "diligencia", codes: null, expectedRevision: 0, replaceEdited: false });
    expect((await as("viewer").bidder({ workspaceId: ws, bidderKey: A })).drafts[0].lengths.every((l) => !l.exceeds)).toBe(true);
    await as("operator").saveDraft({ workspaceId: ws, bidderKey: A, kind: "diligencia", full: g.draft.full, short: "x".repeat(901), expectedRevision: 1 }); expect((await as("viewer").bidder({ workspaceId: ws, bidderKey: A })).drafts[0].lengths[0]).toEqual({ length: 901, limit: 900, exceeds: true });
    expect(await fail(as("operator").generateDraft({ workspaceId: ws, bidderKey: A, kind: "diligencia", codes: null, expectedRevision: 2, replaceEdited: false }))).toBe("CONFLICT");
    for (const [what, format] of [["relatorio", "docx"], ["relatorio", "pdf"], ["diligencia", "docx"]] as const) { const e = await as("operator").exportJudgment({ workspaceId: ws, bidderKey: A, what, format }); const bytes = STORED.get(e.url.replace("memory://", ""))!; expect(bytes.subarray(0, format === "pdf" ? 4 : 2).toString()).toBe(format === "pdf" ? "%PDF" : "PK"); }

    const s = await as("viewer").summary({ processId }), alfa = s.bidders.find((x) => x.key === A)!; expect(s).toMatchObject({ contract: "julgamento-leitura-1", exists: true, link: `/central-julgamento/${encodeURIComponent(processId)}` });
    expect(alfa.proposalPoints).toBe(2); expect(alfa.results.conforme).toBeGreaterThan(0); expect(JSON.stringify(s)).not.toContain("excerpt");
    const ex = await as("viewer").explain({ processId, bidderKey: A, requirementKey: (await finding(A, "cnd_federal")).requirement.key }); expect(ex).toMatchObject({ result: "Conforme", confirmedByPerson: false, where: ["volume.pdf, página 10", "volume.pdf, página 10"] });
  }, 90_000);

  it("J7 — documento alheio não derruba conferência; matriz, minutas e substituição respeitam o que foi verificado", async () => {
    const op = as("operator"), look = async (k: string) => as("viewer").bidder({ workspaceId: ws, bidderKey: k }), cnd = await finding(A, "cnd_federal");
    await op.review({ workspaceId: ws, bidderKey: A, items: [{ requirementKey: cnd.requirement.key, findingRevision: cnd.findingRevision, result: "conforme", note: "Mecanismo de teste; nenhuma pessoa conferiu." }] });
    const extra = await attach(ws, processId, "catalogo.pdf", await pdfOf(["Folheto sintético com fotografias da sede e telefones de contato."]), "habilitacao", A); await readAll(ws, extra);
    expect(await finding(A, "cnd_federal")).toMatchObject({ stale: true }); await op.analyze({ workspaceId: ws, bidderKey: A });
    expect(await finding(A, "cnd_federal")).toMatchObject({ stale: false, reviewed: true, findingRevision: cnd.findingRevision }); expect(await finding(A, "atestado")).toMatchObject({ reviewed: true, effective: "conforme" });

    // Papel diferente não substitui; pendência de outro licitante não é respondida.
    expect(await fail(attach(ws, processId, "p.pdf", await pdfOf(["proposta sintética do primeiro licitante"]), "proposta", A, extra))).toBe("BAD_REQUEST");
    expect(await fail(attach(ws, processId, "r.pdf", await pdfOf(["reapresentação sintética sem pendência"]), "reapresentacao", B, null, ["P-99"]))).toBe("BAD_REQUEST");

    // Exigência que deixa de valer encerra a pendência em todos os licitantes, sem nova análise.
    const before = (await look(B)).pendings.find((p) => p.value.state === "aberta")!, st = await as("viewer").state({ workspaceId: ws }), m = st.matrix!;
    const manual = { ...m.value.requirements[0], key: `R-${String(m.value.lastKey + 1).padStart(3, "0")}`, kind: "outro" as const, title: "Exigência incluída por pessoa", excerpt: "Texto sintético copiado do edital.", origin: "manual" as const, params: {}, ambiguities: [], applicability: "aplicavel" as const };
    const requirements = [...m.value.requirements.map((r) => ({ ...r, applicability: r.key === before.value.requirementKey ? "nao_aplicavel" as const : "aplicavel" as const })), manual];
    await op.reviewMatrix({ workspaceId: ws, expectedRevision: m.revision, requirements });
    expect((await look(B)).pendings.find((p) => p.value.code === before.value.code)!.value).toMatchObject({ state: "encerrada", problem: before.value.problem });
    expect((await look(A)).notAnalyzed).toContain(manual.key);

    // Minuta de habilitação expõe o que falta; sem proposta não há minuta de aceitação.
    const h = await op.generateDraft({ workspaceId: ws, bidderKey: A, kind: "habilitacao", codes: null, expectedRevision: 0, replaceEdited: false }); expect(h.draft.full).toContain("A verificação não está concluída"); expect(h.draft.full).toMatch(/exigências? não analisadas?/);
    expect(await fail(op.generateDraft({ workspaceId: ws, bidderKey: B, kind: "aceitacao", codes: null, expectedRevision: 0, replaceEdited: false }))).toBe("PRECONDITION_FAILED");
    const d = await op.generateDraft({ workspaceId: ws, bidderKey: A, kind: "desclassificacao", codes: null, expectedRevision: 0, replaceEdited: false }); expect(d.draft.pendingCodes.every((c) => /^[VE]-/.test(c))).toBe(true); expect(d.draft.pendingCodes.length).toBeGreaterThan(0);

    // Processo sem licitante analisado: matriz vazia admite inclusão manual e a tabela pode vir do próprio edital.
    const other = await newProcess(ORG, "2027/0904"), w = (await op.open({ processId: other })).workspaceId, doc = await attach(w, other, "aviso.pdf", await pdfOf(["Aviso sintético.\nItem;Descrição;Unidade;Qtd;Valor unitário;Valor total\n1;Bloco;m2;100;50,00;5.000,00"]), "instrumento"); await readAll(w, doc);
    expect(await op.buildMatrix({ workspaceId: w, expectedRevision: 0 })).toMatchObject({ revision: 1, requirements: 0 });
    expect(await op.reviewMatrix({ workspaceId: w, expectedRevision: 1, requirements: [{ ...manual, key: "R-001", documentId: doc, page: 1 }] })).toEqual({ revision: 2 });
    expect((await op.previewItems({ workspaceId: w, stage: "referencia", bidderKey: "", documentId: doc, pasted: null })).items).toHaveLength(1);
    // Relatório de quem só tem proposta.
    await op.saveBidder({ workspaceId: w, bidderKey: null, expectedRevision: 0, value: { name: "Alfa Sintética Ltda", cnpj: ALFA, size: "me_epp", lots: [], recentCompany: false } });
    expect((await op.exportJudgment({ workspaceId: w, bidderKey: A, what: "relatorio", format: "docx" })).url).toContain("memory://");
  }, 90_000);

  it("J8 — mudar o marco derruba a conferência que dependia dele; reaplicar a 0332 não muda nada", async () => {
    const op = as("operator"), p = await newProcess(ORG, "2027/0908"), w = (await op.open({ processId: p })).workspaceId;
    const save = (referenceDate: string, expectedRevision: number) => op.saveSettings({ workspaceId: w, expectedRevision, value: { instrumentTitle: "Edital", noticeNumber: "Pregão 91/2027", referenceDate, engineeringWork: false, estimatedValueCents: null, messageLimit: 900, messageLimitSource: "", toleranceCents: 1 } });
    await save("2027-03-10", 0);
    await readAll(w, await attach(w, p, "edital.pdf", await pdfOf(["16. DA HABILITAÇÃO\n16.1. Certidão Negativa de Débitos Trabalhistas (CNDT).\n16.2. Contrato social em vigor, devidamente registrado."]), "instrumento"));
    await op.buildMatrix({ workspaceId: w, expectedRevision: 0 }); await op.reviewMatrix({ workspaceId: w, expectedRevision: 1, requirements: (await op.state({ workspaceId: w })).matrix!.value.requirements.map((r) => ({ ...r, applicability: "aplicavel" as const })) });
    await op.saveBidder({ workspaceId: w, bidderKey: null, expectedRevision: 0, value: { name: "Alfa Sintética Ltda", cnpj: ALFA, size: "demais", lots: [], recentCompany: false } });
    await readAll(w, await attach(w, p, "cndt.pdf", await pdfOf([`PODER JUDICIÁRIO\nCERTIDÃO NEGATIVA DE DÉBITOS TRABALHISTAS\nNome: ALFA SINTETICA LTDA\nCNPJ: ${ALFA}\nEmitida em 02/03/2027.`, `CONTRATO SOCIAL\nALFA SINTETICA LTDA, CNPJ ${ALFA}`]), "habilitacao", A));
    await op.analyze({ workspaceId: w, bidderKey: A }); const look = async (kind: string) => (await op.bidder({ workspaceId: w, bidderKey: A })).findings.find((f) => f.requirement.kind === kind)!;
    for (const kind of ["cndt", "ato_constitutivo"]) { const f = await look(kind); await op.review({ workspaceId: w, bidderKey: A, items: [{ requirementKey: f.requirement.key, findingRevision: f.findingRevision, result: "conforme", note: "Mecanismo de teste; nenhuma pessoa conferiu." }] }); }
    expect(await look("cndt")).toMatchObject({ reviewed: true, effective: "conforme" });
    await save("2027-09-10", 1); await op.analyze({ workspaceId: w, bidderKey: A });
    expect(await look("cndt")).toMatchObject({ reviewed: false, effective: "inconclusivo", stale: false }); expect(await look("ato_constitutivo")).toMatchObject({ reviewed: true, stale: false });

    const shape = () => rows("SELECT TABLE_NAME t, COLUMN_NAME n, COLUMN_TYPE y, IS_NULLABLE u FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE 'judgment\\_%' ORDER BY 1, ORDINAL_POSITION"), before = await shape(), [{ n }] = await rows("SELECT COUNT(*) n FROM judgment_records");
    await conn.query(readFileSync(path.resolve(import.meta.dirname, "../../../drizzle/0332_judgment_central.sql"), "utf8").replace(/--> statement-breakpoint/g, ""));
    expect(await shape()).toEqual(before); expect((await rows("SELECT COUNT(*) n FROM judgment_records"))[0].n).toBe(n);
  }, 60_000);

  it("J9 — chat encaminha só onde a Central está liberada; assistente conectado consulta e prepara a primeira minuta, sem substituir", async () => {
    const { findTool } = await import("../../mcp/tools"), { assistantRouter } = await import("../../routers/assistantRouter");
    const ctx = (org: number, role: "operator" | "viewer") => ({ user: { id: U[`${org}:${role}`], role: "user", name: "Ator sintético", email: "a@teste.local" }, req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-j9-${++seq}` }) as any;
    const use = (name: string, args: Record<string, unknown>, org = ORG, role: "operator" | "viewer" = "operator") => findTool(name)!.run({ args, ctx: ctx(org, role), userId: U[`${org}:${role}`], clientName: "Claude", scopes: [], innerKey: "k" }) as Promise<any>;
    const ask = async () => (await assistantRouter.createCaller(ctx(ORG, "viewer")).send({ message: "Analise todos os documentos desta empresa", clientKey: `j9-${RUN}-${String(++seq).padStart(16, "0")}` })).turn.handoff;
    expect(await ask()).toMatchObject({ targetId: "judgment_central", href: "/central-julgamento", available: true });

    const p = processId;
    await conn.execute("DELETE FROM judgment_records WHERE organization_id = ? AND workspace_id = ? AND kind = 'draft' AND entity_key = ?", [ORG, ws, `${A}:diligencia`]);
    const seen = (await use("consultar_analise", { processo_id: p }, ORG, "viewer")).data;
    expect(JSON.stringify(seen)).not.toContain("storage");
    expect(seen.licitantes.find((l: any) => l.licitante === A).total_de_pendencias).toBeGreaterThan(0);
    expect(await fails([use("consultar_analise", { processo_id: p }, ORG_X), use("preparar_diligencia", { processo_id: p, licitante: A }, ORG_X), use("preparar_diligencia", { processo_id: p, licitante: A }, ORG, "viewer")])).toEqual(["NOT_FOUND", "NOT_FOUND", "FORBIDDEN"]);
    const made = (await use("preparar_diligencia", { processo_id: p, licitante: A })).data;
    expect(made.pendencias_incluidas.length).toBeGreaterThan(0); expect(made.pontos_a_revisar).toBeGreaterThan(0);
    expect(await fail(use("preparar_diligencia", { processo_id: p, licitante: A }))).toBe("CONFLICT");
    await setCentral(ORG, false);
    try { expect(await ask()).toMatchObject({ href: null, available: false }); expect(await fail(use("consultar_analise", { processo_id: p }))).toBe("FORBIDDEN"); } finally { await setCentral(ORG, true); }
  }, 60_000);

  it("J10 — edital retificado ou ilegível chega à minuta, ao relatório e ao resumo; imagem com texto não conta como lida; arquivo hostil é recusado", async () => {
    const op = as("operator"), p = await newProcess(ORG, "2027/0910"), w = (await op.open({ processId: p })).workspaceId, W = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    await op.saveSettings({ workspaceId: w, expectedRevision: 0, value: { instrumentTitle: "Edital", noticeNumber: "Pregão 92/2027", referenceDate: "2027-03-10", engineeringWork: false, estimatedValueCents: null, messageLimit: 900, messageLimitSource: "", toleranceCents: 1 } });
    const text = "16. DA HABILITAÇÃO\n16.1. Certidão Negativa de Débitos Trabalhistas (CNDT).", first = await attach(w, p, "edital.pdf", await pdfOf([text, UNREADABLE]), "instrumento");
    await readAll(w, first); await op.buildMatrix({ workspaceId: w, expectedRevision: 0 }); await op.reviewMatrix({ workspaceId: w, expectedRevision: 1, requirements: (await op.state({ workspaceId: w })).matrix!.value.requirements.map((r) => ({ ...r, applicability: "aplicavel" as const })) });
    await op.saveBidder({ workspaceId: w, bidderKey: null, expectedRevision: 0, value: { name: "Alfa Sintética Ltda", cnpj: ALFA, size: "demais", lots: [], recentCompany: false } });
    const cndt = `PODER JUDICIÁRIO\nJUSTIÇA DO TRABALHO\nCERTIDÃO NEGATIVA DE DÉBITOS TRABALHISTAS\nNome: ALFA SINTETICA LTDA\nCNPJ: ${fmt(ALFA)}\nCertifica-se que a empresa não consta do Banco Nacional de Devedores Trabalhistas.\nEmitida em 02/03/2027.\nVálida até 20/08/2027.`;
    await readAll(w, await attach(w, p, "cndt.pdf", await pdfOf([cndt]), "habilitacao", A)); await op.analyze({ workspaceId: w, bidderKey: A });
    const look = async () => (await op.bidder({ workspaceId: w, bidderKey: A })).findings.find((f) => f.requirement.kind === "cndt")!;
    const f = await look(); expect(f.finding.checks.filter((c) => c.outcome !== "ok")).toEqual([]); expect(f.effective).toBe("conforme");
    expect(await fail(op.review({ workspaceId: w, bidderKey: A, items: [{ requirementKey: f.requirement.key, findingRevision: f.findingRevision, result: "nao_analisado", note: "texto neutro de teste" }] }))).toBe("BAD_REQUEST");
    let draft = (await op.generateDraft({ workspaceId: w, bidderKey: A, kind: "habilitacao", codes: null, expectedRevision: 0, replaceEdited: false })).draft.full;
    expect(draft).toContain("1 página(s) do edital sem leitura"); expect(await op.summary({ processId: p })).toMatchObject({ noticeUnreadPages: 1, matrixOutdated: false });

    await readAll(w, await attach(w, p, "retificacao.pdf", await pdfOf(["16. DA HABILITAÇÃO\n16.2. Certidão Negativa de Falência."]), "retificacao"));
    expect(await look()).toMatchObject({ stale: true }); await op.analyze({ workspaceId: w, bidderKey: A }); expect(await look()).toMatchObject({ stale: false, effective: "inconclusivo" });
    draft = (await op.generateDraft({ workspaceId: w, bidderKey: A, kind: "habilitacao", codes: null, expectedRevision: 1, replaceEdited: false })).draft.full;
    expect(draft).toContain("o edital mudou e a matriz de requisitos ainda não foi remontada"); expect(await op.summary({ processId: p })).toMatchObject({ matrixOutdated: true });
    expect((await (await import("../../services/bidJudgment/judgmentService")).reportMarkdown({ organizationId: ORG, workspaceId: w }, A)).content).toContain("o edital mudou");

    const extra = await attach(w, p, "nova.pdf", await pdfOf(["documento sintético ainda não lido"]), "habilitacao", A); expect((await op.summary({ processId: p })).bidders[0].pendingDocuments).toBe(1); await readAll(w, extra);
    const unreadOf = async (id: string) => (await op.state({ workspaceId: w })).documents.find((d) => d.id === id)!;
    const { port, asked } = fakeOcr({ 1: { text: cndt, confidence: 93 } }); setOcrAdapterForTesting(port);
    const mixed = await attach(w, p, "misto.pdf", await pdfWithScan("Prefeitura Sintética, processo de habilitação, documento anexado pelo licitante."), "habilitacao", A); await readAll(w, mixed);
    expect(asked).toEqual([1]); expect(await unreadOf(mixed)).toMatchObject({ ocrPages: 1, unread: [] });
    // OCR que só relê o cabeçalho não prova que a imagem foi lida.
    const header = "Prefeitura Sintética, processo de habilitação, documento anexado pelo licitante."; setOcrAdapterForTesting(fakeOcr({ 1: { text: header, confidence: 95 } }).port);
    const blurred = await attach(w, p, "borrado.pdf", await pdfWithScan(`${header} Via 2.`), "habilitacao", A); await readAll(w, blurred); expect((await unreadOf(blurred)).unread).toEqual([{ page: 1, state: "ilegivel" }]);
    // Logotipo repetido não trava a leitura nem manda página ao OCR; imagem corrompida não derruba o arquivo; texto com corpo sobrevive ao OCR ruim.
    const silent = fakeOcr({}); setOcrAdapterForTesting(silent.port); const began = Date.now();
    const letterhead = await attach(w, p, "timbrado.pdf", await pdfWithLogo([1, 2].map((n) => `Declaração sintética, página ${n}. ${"Texto neutro de teste para a leitura do papel timbrado. ".repeat(4)}`)), "habilitacao", A); await readAll(w, letterhead);
    expect(await unreadOf(letterhead)).toMatchObject({ status: "lido", ocrPages: 0, unread: [] }); expect(silent.asked).toEqual([]); expect(Date.now() - began).toBeLessThan(15_000);
    const broken = await pdfWithScan(`${header} Via 3.`), middle = broken.indexOf("/Subtype /Image") + 4000; broken.fill(7, middle, middle + 4000);
    const damaged = await attach(w, p, "corrompido.pdf", broken, "habilitacao", A); await readAll(w, damaged); expect(await unreadOf(damaged)).toMatchObject({ status: "lido", unread: [{ page: 1, state: "ilegivel" }] });
    const long = await attach(w, p, "texto-e-imagem.pdf", await pdfWithScan("Declaração sintética do licitante para fins de teste. ".repeat(8)), "habilitacao", A); await readAll(w, long); expect(await unreadOf(long)).toMatchObject({ status: "lido", ocrPages: 0, unread: [{ page: 1, state: "ilegivel" }] });
    expect((await (await import("../../services/bidJudgment/judgmentService")).pageForViewing({ organizationId: ORG, workspaceId: w }, long, 1))?.text).toContain("Declaração sintética do licitante");
    const word = async (name: string, bytes: Buffer) => (await op.attachDocument({ workspaceId: w, sessionId: await upload(ORG, p, name, bytes, W), role: "habilitacao", bidderKey: A, lot: "", supersedesId: null })).documentId;
    const line = "<w:p><w:r><w:t>Segue a certidão digitalizada abaixo.</w:t></w:r></w:p>", scanned = await word("imagem.docx", await docxOf(line, scanImage())); await readAll(w, scanned);
    expect((await unreadOf(scanned)).unread).toEqual([{ page: 2, state: "ilegivel" }]);
    const heavy = await word("pesado.docx", await docxOf("<w:p><w:r><w:t>a</w:t></w:r></w:p>".repeat(1_000_000))), t = Date.now();
    expect(await readAll(w, heavy)).toMatchObject({ status: "falhou", failureCode: "ARQUIVO_PESADO" }); expect(Date.now() - t).toBeLessThan(5000);
  }, 120_000);

  describe("J11 — republicação, retificação parcial e dados reaproveitados", () => {
    const ACK = "texto neutro de teste";
    /** Edital lido e matriz conferida, um licitante com certidão boa e FGTS vencido e depois reapresentado. */
    async function world(n: string) {
      const op = as("operator"), p = await newProcess(ORG, n), w = (await op.open({ processId: p })).workspaceId;
      await op.saveSettings({ workspaceId: w, expectedRevision: 0, value: { instrumentTitle: "Edital", noticeNumber: "Pregão 93/2027", referenceDate: "2027-03-10", engineeringWork: false, estimatedValueCents: null, messageLimit: 900, messageLimitSource: "", toleranceCents: 1 } });
      const edital = await attach(w, p, "edital.pdf", await pdfOf([NOTICE]), "instrumento"); await readAll(w, edital); await op.buildMatrix({ workspaceId: w, expectedRevision: 0 });
      await op.reviewMatrix({ workspaceId: w, expectedRevision: 1, requirements: (await op.state({ workspaceId: w })).matrix!.value.requirements.map((r) => ({ ...r, applicability: "aplicavel" as const, ambiguities: [] })) });
      await op.saveBidder({ workspaceId: w, bidderKey: null, expectedRevision: 0, value: { name: "Alfa Sintética Ltda", cnpj: ALFA, size: "demais", lots: [], recentCompany: false } });
      await readAll(w, await attach(w, p, "habilitacao.pdf", await pdfOf([cndFederal(), crf("01/01/2027", "30/01/2027"), attestation("2.000 m²")]), "habilitacao", A)); await op.analyze({ workspaceId: w, bidderKey: A });
      const look = () => op.bidder({ workspaceId: w, bidderKey: A }), fgts = (await look()).pendings.find((x) => x.value.requirementTitle.includes("FGTS"))!;
      await readAll(w, await attach(w, p, "crf-novo.pdf", await pdfOf([crf()]), "reapresentacao", A, null, [fgts.value.code])); await op.analyze({ workspaceId: w, bidderKey: A });
      const of = async (kind: string) => (await look()).findings.find((f) => f.requirement.kind === kind)!, state = () => op.state({ workspaceId: w });
      expect((await look()).pendings.find((x) => x.value.code === fgts.value.code)!.value.state).toBe("sanada"); expect((await of("cnd_federal")).effective).toBe("conforme");
      return { op, p, w, edital, look, of, state, code: fgts.value.code, count: (await state()).matrix!.value.requirements.length };
    }

    it("edital republicado por inteiro, enviado só como retificação: não duplica, só o item mudado volta à conferência e a pendência sanada não reabre", async () => {
      const { op, p, w, edital, look, of, state, code, count } = await world("2027/0911");
      const conferido = await of("cnd_federal"); await op.review({ workspaceId: w, bidderKey: A, items: [{ requirementKey: conferido.requirement.key, findingRevision: conferido.findingRevision, result: "conforme", note: ACK }] });
      const again = await attach(w, p, "edital-republicado.pdf", await pdfOf([NOTICE.replace("1.500 m²", "2.500 m²")]), "retificacao"); await readAll(w, again);
      const m = await op.buildMatrix({ workspaceId: w, expectedRevision: 2 });
      expect(m).toMatchObject({ revision: 3, requirements: count, question: null, replaced: ["edital-republicado.pdf"] }); expect(m.diff).toMatchObject({ added: [], removed: [] }); expect(m.diff!.changed).toHaveLength(1);
      expect(await state()).toMatchObject({ notices: [{ documentId: again, relation: "substitui", replaces: [edital], byPerson: false }], matrix: { outdated: false } }); expect((await state()).documents.find((d) => d.id === edital)).toMatchObject({ superseded: true, status: "lido" });
      expect((await look()).findings.filter((f) => f.stale).map((f) => f.requirement.kind)).toEqual(["atestado"]);
      await op.analyze({ workspaceId: w, bidderKey: A });
      expect(await of("atestado")).toMatchObject({ effective: "divergencia" }); expect(await of("cnd_federal")).toMatchObject({ effective: "conforme", review: { note: ACK } }); expect((await look()).pendings.find((x) => x.value.code === code)!.value.state).toBe("sanada");
      // Histórico: as três versões da matriz e a página do edital anterior continuam acessíveis.
      expect((await rows("SELECT COUNT(*) n FROM judgment_records WHERE workspace_id = ? AND kind = 'matrix'", [w]))[0].n).toBe(3); expect((await op.page({ workspaceId: w, documentId: edital, page: 1 })).text).toContain("1.500 m²");
      expect(await op.buildMatrix({ workspaceId: w, expectedRevision: 3 })).toMatchObject({ revision: 3, replaced: [] });
      // Uma pessoa pode desfazer; quem partiu de versão antiga recebe conflito.
      expect(await fail(op.relateNotice({ workspaceId: w, documentId: again, relation: "complementa", expectedRevision: 0 }))).toBe("CONFLICT");
      await op.relateNotice({ workspaceId: w, documentId: again, relation: "complementa", expectedRevision: 1 }); expect(await state()).toMatchObject({ notices: [{ relation: "complementa", byPerson: true, revision: 2 }], matrix: { outdated: true } });
      expect((await of("cnd_federal")).stale).toBe(true);
      await op.relateNotice({ workspaceId: w, documentId: again, relation: "substitui", expectedRevision: 2 }); expect((await state()).notices[0]).toMatchObject({ relation: "substitui", replaces: [edital], byPerson: true });
      await op.buildMatrix({ workspaceId: w, expectedRevision: 3 }); expect((await state()).matrix!.value.requirements).toHaveLength(count);
    }, 90_000);

    it("retificação de um item: só ele fica por conferir; alcance desconhecido segura tudo; sanada não reabre em nenhum caso", async () => {
      const { op, p, w, look, of, state, code, count } = await world("2027/0912"), effect = async () => Object.fromEntries((await look()).findings.map((f) => [f.requirement.kind, f.effective]));
      await readAll(w, await attach(w, p, "errata-1.pdf", await pdfOf(["ERRATA Nº 01\n16.7. Atestado de capacidade técnica que comprove a execução de no mínimo 1.800 m² de pavimentação, admitido o somatório de atestados."]), "retificacao"));
      expect(await op.buildMatrix({ workspaceId: w, expectedRevision: 2 })).toMatchObject({ requirements: count, question: null, replaced: [], diff: { added: [], removed: [] } });
      expect((await look()).findings.filter((f) => f.stale).map((f) => f.requirement.kind)).toEqual(["atestado"]); await op.analyze({ workspaceId: w, bidderKey: A });
      expect(await effect()).toMatchObject({ cnd_federal: "conforme", crf_fgts: "conforme", atestado: "inconclusivo" }); expect((await of("atestado")).finding.checks.some((c) => c.outcome === "duvida" && c.detail.includes("A retificação trocou o texto deste item"))).toBe(true); expect((await look()).pendings.find((x) => x.value.code === code)!.value.state).toBe("sanada");
      await readAll(w, await attach(w, p, "errata-2.pdf", await pdfOf(["ERRATA Nº 02\nFicam alterados todos os prazos de validade das certidões, onde couber."]), "retificacao")); await op.buildMatrix({ workspaceId: w, expectedRevision: 3 }); await op.analyze({ workspaceId: w, bidderKey: A });
      expect(Object.values(await effect())).not.toContain("conforme"); expect((await look()).pendings.find((x) => x.value.code === code)!.value.state).toBe("sanada");
      await op.reviewMatrix({ workspaceId: w, expectedRevision: 4, requirements: (await state()).matrix!.value.requirements.map((r) => ({ ...r, ambiguities: [] })) }); await op.analyze({ workspaceId: w, bidderKey: A });
      // Resta só a semelhança do objeto, que sempre depende de pessoa.
      expect(await effect()).toMatchObject({ cnd_federal: "conforme", crf_fgts: "conforme" }); expect((await of("atestado")).finding.checks.filter((c) => c.outcome !== "ok").map((c) => c.label)).toEqual(["Semelhança do objeto"]); expect((await look()).pendings.find((x) => x.value.code === code)!.value.state).toBe("sanada");
    }, 90_000);

    it("caso duvidoso: pergunta uma vez, não grava nada antes da resposta e a resposta vale para as próximas montagens", async () => {
      const { op, p, w, state, count } = await world("2027/0913"), half = await attach(w, p, "edital-parte.pdf", await pdfOf([NOTICE.split("\n").slice(0, 10).join("\n")]), "retificacao"); await readAll(w, half);
      const before = (await rows("SELECT COUNT(*) n FROM judgment_records WHERE workspace_id = ?", [w]))[0].n, asked = await op.buildMatrix({ workspaceId: w, expectedRevision: 2 });
      expect(asked).toMatchObject({ revision: 2, question: { documentId: half, fileName: "edital-parte.pdf", replaces: [{ fileName: "edital.pdf" }], revision: 0 } }); expect((await rows("SELECT COUNT(*) n FROM judgment_records WHERE workspace_id = ?", [w]))[0].n).toBe(before);
      const both = await Promise.all((["complementa", "substitui"] as const).map((relation) => fail(op.relateNotice({ workspaceId: w, documentId: half, relation, expectedRevision: 0 })))); expect(both.sort()).toEqual(["CONFLICT", "SEM_ERRO"]);
      if ((await state()).notices[0].relation === "substitui") await op.relateNotice({ workspaceId: w, documentId: half, relation: "complementa", expectedRevision: 1 });
      expect(await op.buildMatrix({ workspaceId: w, expectedRevision: 2 })).toMatchObject({ question: null, requirements: count });
    }, 90_000);

    it("edital inteiro depois de uma errata é pergunta; reanalisar antes de remontar a lista não apaga a conferência", async () => {
      const { op, p, w, state, of } = await world("2027/0915"), conferido = await of("cnd_federal"); await op.review({ workspaceId: w, bidderKey: A, items: [{ requirementKey: conferido.requirement.key, findingRevision: conferido.findingRevision, result: "conforme", note: ACK }] });
      await readAll(w, await attach(w, p, "errata.pdf", await pdfOf(["ERRATA Nº 01\nNo item 16.7, onde se lê 1.500 m², leia-se 1.800 m²."]), "retificacao"));
      await op.analyze({ workspaceId: w, bidderKey: A }); expect(await of("cnd_federal")).toMatchObject({ stale: true, findingRevision: conferido.findingRevision, review: { note: ACK } }); expect((await state()).matrix!.outdated).toBe(true);
      await op.buildMatrix({ workspaceId: w, expectedRevision: 2 }); await op.analyze({ workspaceId: w, bidderKey: A }); expect(await of("cnd_federal")).toMatchObject({ stale: false, effective: "conforme", review: { note: ACK } });
      const again = await attach(w, p, "edital-de-novo.pdf", await pdfOf([NOTICE]), "retificacao"); await readAll(w, again);
      expect(await op.buildMatrix({ workspaceId: w, expectedRevision: 3 })).toMatchObject({ revision: 3, question: { documentId: again } }); expect((await state()).notices).toEqual([]);
    }, 90_000);

    it("sugestões com origem não gravam nada; rotas novas respeitam papel, órgão e licitante", async () => {
      const { op, p, w, edital } = await world("2027/0914"), v = as("viewer"), x = as("operator", ORG_X), cover = "EDITAL DE CONCORRÊNCIA ELETRÔNICA Nº 07/2027\nObjeto: execução de obra de pavimentação por empreitada por preço unitário.\nAbertura da sessão pública: 10/03/2027 às 9h.\nValor total estimado: R$ 260.000,00.";
      await op.saveBidder({ workspaceId: w, bidderKey: null, expectedRevision: 0, value: { name: "Beta Sintética Ltda", cnpj: BETA, size: "demais", lots: [], recentCompany: false } });
      await readAll(w, await attach(w, p, "edital-capa.pdf", await pdfOf([cover, NOTICE]), "instrumento", "", edital)); await readAll(w, await attach(w, p, "orcamento.pdf", await pdfOf(["Orçamento sintético de referência do certame.\nBDI: 25,00%\nData-base: SINAPI 10/2026"]), "orcamento")); await readAll(w, await attach(w, p, "planilha-alfa.pdf", await pdfOf(["Planilha orçamentária sintética do licitante, sem valor real.\nBDI: 28,00%"]), "planilha", A));
      const before = (await rows("SELECT COUNT(*) n FROM judgment_records WHERE workspace_id = ?", [w]))[0].n;
      const s = await v.settingsSuggestions({ workspaceId: w }); expect(Object.fromEntries(s.map((f) => [f.field, f.sure && f.options[0].value]))).toEqual({ noticeNumber: "Concorrência 07/2027", referenceDate: "2027-03-10", estimatedValueCents: 26_000_000, engineeringWork: true });
      expect(await v.sheetFacts({ workspaceId: w, bidderKey: "" })).toMatchObject({ bdiPercent: { sure: true, options: [{ value: "25", source: { fileName: "orcamento.pdf", page: 1 } }] }, priceBase: { options: [{ value: "SINAPI 10/2026" }] } });
      expect((await v.sheetFacts({ workspaceId: w, bidderKey: A })).bdiPercent!.options.map((o) => o.value)).toEqual(["28"]); expect((await v.sheetFacts({ workspaceId: w, bidderKey: B })).bdiPercent).toBeUndefined();
      expect((await rows("SELECT COUNT(*) n FROM judgment_records WHERE workspace_id = ?", [w]))[0].n).toBe(before);
      expect(await fail(v.relateNotice({ workspaceId: w, documentId: edital, relation: "substitui", expectedRevision: 0 }))).toBe("FORBIDDEN");
      expect(new Set(await fails([x.settingsSuggestions({ workspaceId: w }), x.sheetFacts({ workspaceId: w, bidderKey: "" }), x.sheetFacts({ workspaceId: w, bidderKey: A }), x.relateNotice({ workspaceId: w, documentId: edital, relation: "substitui", expectedRevision: 0 }), op.relateNotice({ workspaceId: w, documentId: edital, relation: "substitui", expectedRevision: 0 }), op.sheetFacts({ workspaceId: w, bidderKey: "L99999999999999" })]))).toEqual(new Set(["NOT_FOUND"]));
    }, 90_000);
  });

  describe("J12 — ordem das fases, regularidade fiscal posterior e valores de terceiro", () => {
    const INVERTS = "9.1. Nesta licitação, a fase de habilitação antecederá as fases de apresentação de propostas e lances e de julgamento, conforme justificativa constante do processo.";
    /** Legado: processo só com o edital anexado, um licitante e uma certidão federal ausente e FGTS vencido. */
    async function legacy(n: string, text: string) {
      const op = as("operator"), p = await newProcess(ORG, n), w = (await op.open({ processId: p })).workspaceId;
      await op.saveSettings({ workspaceId: w, expectedRevision: 0, value: { instrumentTitle: "Edital", noticeNumber: "Pregão 94/2027", referenceDate: "2027-03-10", engineeringWork: false, estimatedValueCents: null, messageLimit: 900, messageLimitSource: "", toleranceCents: 1 } });
      const edital = await attach(w, p, "edital.pdf", await pdfOf([text]), "instrumento"); await readAll(w, edital); await op.buildMatrix({ workspaceId: w, expectedRevision: 0 });
      await op.reviewMatrix({ workspaceId: w, expectedRevision: 1, requirements: (await op.state({ workspaceId: w })).matrix!.value.requirements.map((r) => ({ ...r, applicability: "aplicavel" as const, ambiguities: [] })) });
      await op.saveBidder({ workspaceId: w, bidderKey: null, expectedRevision: 0, value: { name: "Alfa Sintética Ltda", cnpj: ALFA, size: "demais", lots: [], recentCompany: false } });
      await readAll(w, await attach(w, p, "habilitacao.pdf", await pdfOf([crf("01/01/2027", "30/01/2027"), attestation("2.000 m²")]), "habilitacao", A)); await op.analyze({ workspaceId: w, bidderKey: A });
      const pend = (await op.bidder({ workspaceId: w, bidderKey: A })).pendings.filter((x) => x.value.state === "aberta").map((x) => x.value), fiscal = (await op.sequence({ workspaceId: w })).fiscal;
      return { op, p, w, edital, early: pend.filter((x) => fiscal.includes(x.requirementKey)).map((x) => x.code), other: pend.filter((x) => !fiscal.includes(x.requirementKey)).map((x) => x.code) };
    }
    const count = async (w: string) => (await rows("SELECT COUNT(*) n FROM judgment_records WHERE workspace_id = ?", [w]))[0].n;
    const draft = (op: ReturnType<typeof as>, w: string, codes: string[] | null, expectedRevision: number) => op.generateDraft({ workspaceId: w, bidderKey: A, kind: "diligencia", codes, expectedRevision, replaceEdited: false });

    it("sem previsão de inversão vale a regra geral, nada é gravado, a repetição é igual e outro órgão não enxerga", async () => {
      const { op, w, early, other } = await legacy("2027/0921", NOTICE), before = await count(w), s = await as("viewer").sequence({ workspaceId: w });
      expect(s).toMatchObject({ order: "convencional", status: "regra_geral" }); expect(s.fiscal.length).toBeGreaterThan(0); expect(await op.sequence({ workspaceId: w })).toEqual(s); expect(await count(w)).toBe(before);
      expect(await fail(as("operator", ORG_X).sequence({ workspaceId: w }))).toBe("NOT_FOUND");
      expect(early.length).toBeGreaterThan(0); expect(other.length).toBeGreaterThan(0); 
      // Art. 63, III vale também na ordem geral: a regularidade fiscal não entra sozinha no pedido, mas a pessoa pode escolher.
      expect(s.fiscalNotes[A]).toContain("Em qualquer ordem de fases"); expect(s.fiscalNotes[A]).toContain("Nenhuma aceitação"); expect((await draft(op, w, null, 0)).draft.pendingCodes.sort()).toEqual([...other].sort());
      expect((await draft(op, w, [...early, ...other], 1)).draft.pendingCodes.sort()).toEqual([...early, ...other].sort());
      for (const kind of ["inabilitacao", "convocacao", "suspensao", "habilitacao"] as const) { const { draft: d } = await op.generateDraft({ workspaceId: w, bidderKey: A, kind, codes: null, expectedRevision: 0, replaceEdited: false }); expect(d.full).toContain("Em qualquer ordem de fases"); expect(d.short).toContain("art. 63, III"); expect(d.short).not.toContain("Em qualquer ordem"); expect(d.short.split("\n---\n").every((x) => x.length <= 900)).toBe(true); expect(d.pendingCodes.some((x) => early.includes(x))).toBe(kind === "habilitacao"); }
      expect((await op.bidder({ workspaceId: w, bidderKey: A })).pendings.filter((x) => early.includes(x.value.code)).every((x) => x.value.state === "aberta")).toBe(true);
    }, 90_000);

    it("dois licitantes e dois lotes: aceitação de um lote não vale para o outro lote nem para o outro licitante, e não vira classificação", async () => {
      const { op, w, early, other } = await legacy("2027/0924", NOTICE), lots = ["Lote 1", "Lote 2"], saved = (await op.state({ workspaceId: w })).bidders.find((x) => x.key === A)!;
      await op.saveBidder({ workspaceId: w, bidderKey: A, expectedRevision: saved.revision, value: { ...saved.value, lots } }); await op.saveBidder({ workspaceId: w, bidderKey: null, expectedRevision: 0, value: { name: "Beta Sintética Ltda", cnpj: BETA, size: "demais", lots, recentCompany: false } });
      const declare = (type: "aceitacao" | "desclassificacao", bidderKey: string, lot: string) => op.declareFact({ workspaceId: w, expectedRevision: 0, fact: { type, bidderKey, lot, authority: "Agente sintético", date: "2027-03-11", reference: "Ata sintética, item 5", valueCents: null } });
      await declare("aceitacao", A, "Lote 1"); await declare("desclassificacao", A, "Lote 2"); await declare("aceitacao", B, "Lote 2");
      const { fiscalNotes: n } = await op.sequence({ workspaceId: w });
      expect(n[A]).toContain("registrada para: Lote 1. Sem aceitação registrada especificamente para: Lote 2."); expect(n[A]).toContain("desclassificação registrada (Lote 2)"); expect(n[B]).toContain("registrada para: Lote 2. Sem aceitação registrada especificamente para: Lote 1.");
      for (const k of [A, B]) expect(n[k]).toContain("Aceitação não comprova a classificação final.");
      const auto = (await draft(op, w, null, 0)).draft.pendingCodes; expect(auto.some((x) => early.includes(x))).toBe(false); expect(auto.length).toBe(other.length);
    }, 90_000);

    it("assistente conectado: avisa o ponto fiscal que ficou de fora, por licitante e lote, e a repetição devolve o mesmo aviso", async () => {
      const { op, p, w, early, other } = await legacy("2027/0925", NOTICE), { findTool } = await import("../../mcp/tools"), { executeTool, defaultIdempotency } = await import("../../services/mcp/toolExecutor"), tool = findTool("preparar_diligencia")!;
      const saved = (await op.state({ workspaceId: w })).bidders.find((x) => x.key === A)!; await op.saveBidder({ workspaceId: w, bidderKey: A, expectedRevision: saved.revision, value: { ...saved.value, lots: ["Lote 1", "Lote 2"] } });
      const fact = (bidderKey: string, lot: string) => op.declareFact({ workspaceId: w, expectedRevision: 0, fact: { type: "aceitacao", bidderKey, lot, authority: "Agente sintético", date: "2027-03-11", reference: "Ata sintética, item 5", valueCents: null } });
      await op.saveBidder({ workspaceId: w, bidderKey: null, expectedRevision: 0, value: { name: "Beta Sintética Ltda", cnpj: BETA, size: "demais", lots: ["Lote 2"], recentCompany: false } }); await fact(A, "Lote 1"); await fact(B, "Lote 2");
      const run = (role: "operator" | "viewer", org: number, chave: string) => { const id = U[`${org}:${role}`]; return executeTool({ store: { appendLog: async () => undefined, touchConnection: async () => undefined }, idempotency: defaultIdempotency }, { user: { id, role: "user", name: "Ator sintético", email: "a@teste.local" }, connection: { id: `c-${id}`, organizationId: org, userId: id, clientId: "teste", clientName: "Teste" }, scopes: ["processos:preparar"] } as any, tool, { processo_id: p, licitante: A, chave_idempotencia: chave }, { correlationId: `corr-j12-${++seq}` }); };
      const key = `j12-${RUN}-aviso-fiscal`;
      expect([(await run("operator", ORG_X, `${key}-x`)).content.erro, (await run("viewer", ORG, `${key}-v`)).content.erro]).toEqual(["NOT_FOUND", "FORBIDDEN"]);
      const first = await run("operator", ORG, key), again = await run("operator", ORG, key), c = first.content as any;
      expect(first.isError, JSON.stringify(c)).toBe(false); expect(c).toMatchObject({ licitante: A, pendencias_fiscais_fora: early, repetida: false }); expect([...c.pendencias_incluidas].sort()).toEqual([...other].sort());
      // O aviso é o texto da própria Central, inteiro: nada de regra jurídica escrita de novo aqui.
      expect(c.aviso_regularidade_fiscal).toBe((await op.sequence({ workspaceId: w })).fiscalNotes[A]); expect(c.aviso_regularidade_fiscal).toContain("registrada para: Lote 1. Sem aceitação registrada especificamente para: Lote 2."); expect(c.orientacao).toContain("pendência fiscal fora");
      expect(again.content).toEqual({ ...c, repetida: true }); expect((await run("operator", ORG, `${key}-2`)).content.erro).toBe("CONFLICT");
      const after = await op.bidder({ workspaceId: w, bidderKey: A }); expect(after.pendings.filter((x) => early.includes(x.value.code)).every((x) => x.value.state === "aberta")).toBe(true);
      const mine = after.drafts.find((d) => d.value.kind === "diligencia")!; expect(mine.revision).toBe(1);
      expect((await op.generateDraft({ workspaceId: w, bidderKey: A, kind: "diligencia", codes: [...early, ...other], expectedRevision: 1, replaceEdited: false })).fiscalHeld).toBeNull();
    }, 90_000);

    it("inversão prevista no edital: habilitação primeiro, regularidade fiscal só por escolha da pessoa", async () => {
      const { op, p, w, edital, early, other } = await legacy("2027/0922", `${NOTICE}\n${INVERTS}`), s = await op.sequence({ workspaceId: w });
      expect(s).toMatchObject({ order: "invertida", status: "definida", sources: [{ documentId: edital, page: 1 }] });
      expect((await draft(op, w, null, 0)).draft.pendingCodes.sort()).toEqual([...other].sort());
      const chosen = await draft(op, w, early, 1); expect(chosen.draft.pendingCodes).toEqual(early);
      expect((await op.generateDraft({ workspaceId: w, bidderKey: A, kind: "inabilitacao", codes: null, expectedRevision: 0, replaceEdited: false })).draft.full).toContain("art. 63, III");
      // A pendência fiscal continua aberta e visível: só sai do pedido montado sem escolha.
      expect((await op.bidder({ workspaceId: w, bidderKey: A })).pendings.filter((x) => early.includes(x.value.code)).every((x) => x.value.state === "aberta")).toBe(true);
      await op.declareFact({ workspaceId: w, expectedRevision: 0, fact: { type: "aceitacao", bidderKey: A, lot: "", authority: "Agente sintético", date: "2027-03-11", reference: "Ata sintética, item 5", valueCents: null } });
      expect((await op.sequence({ workspaceId: w })).fiscalNotes[A]).toContain("sem indicar lote ou item"); expect((await draft(op, w, null, 2)).draft.pendingCodes.sort()).toEqual([...other].sort());
      // Retificação que mexe no item: volta à ordem geral, a confirmar, sem apagar o histórico.
      const kept = await count(w); await readAll(w, await attach(w, p, "errata.pdf", await pdfOf(["ERRATA Nº 01\nFica suprimido o item 9.1 do edital."]), "retificacao"));
      expect(await op.sequence({ workspaceId: w })).toMatchObject({ order: "convencional", status: "a_confirmar" }); expect(await count(w)).toBe(kept);
    }, 120_000);

    it("percentual de referência e prazo de outra entrega não preenchem a proposta do licitante (E1 a E3)", async () => {
      const { op, p, w } = await legacy("2027/0923", NOTICE), of = async () => op.sheetFacts({ workspaceId: w, bidderKey: A });
      const sheet = await attach(w, p, "planilha.pdf", await pdfOf(["PLANILHA SINTÉTICA\nReferência do TCU:\nBDI 26,00%"]), "planilha", A); await readAll(w, sheet); expect((await of()).bdiPercent).toBeUndefined();
      await readAll(w, await attach(w, p, "planilha-2.pdf", await pdfOf(["PLANILHA SINTÉTICA\nReferência do TCU:\nBDI 26,00%\nComposição do BDI da proposta:\nBDI 22,50%"]), "planilha", A, sheet)); expect((await of()).bdiPercent).toMatchObject({ sure: true, options: [{ value: "22.5" }] });
      const terms = async (name: string, text: string) => { const id = await attach(w, p, name, await pdfOf([`PROPOSTA COMERCIAL SINTÉTICA\nObjeto: fornecimento sintético para teste de leitura.\n${text}`]), "proposta", A); await readAll(w, id); return (await op.previewItems({ workspaceId: w, stage: "inicial", bidderKey: A, documentId: id, pasted: "" })).terms?.deliveryDays; };
      expect(await terms("e2.pdf", "Prazo de entrega de material de divulgação: 5 dias.")).toBeUndefined(); expect(await terms("e3.pdf", "Prazo de entrega da garantia contratual: 10 dias.")).toBeUndefined();
      expect(await terms("objeto.pdf", "Prazo de entrega: 30 dias.")).toMatchObject({ sure: true, options: [{ value: 30 }] });
    }, 90_000);
  });
});
