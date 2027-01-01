/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * MEI-DOC-JOURNEY-01 — jornada do servidor em MySQL REAL e DESCARTÁVEL, dados SINTÉTICOS, pelas rotas da tela:
 * Itens (regime por item/lote) → pendências → minuta do Edital → mudança do valor → minuta desatualizada → nova decisão → recomposição → DOCX/PDF.
 * Modelos candidatos registrados só neste banco, pela opção explícita de teste. Nenhuma emissão oficial, IA real ou órgão real.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import * as mammoth from "mammoth";
import mysql from "mysql2/promise";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";

const tenant = vi.hoisted(() => ({ org: 1, role: "owner" as string }));
vi.mock("../../services/tenantService", () => ({
  getMembership: vi.fn(async (userId: number, organizationId: number) => ({ id: 1, organizationId, userId, role: tenant.role, invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() })),
  resolveTenantForUser: vi.fn(async () => ({
    organizationId: tenant.org,
    membership: { id: 1, organizationId: tenant.org, userId: 1, role: tenant.role, invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() },
  })),
}));

const STORED = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storageGetBytes: async (k: string) => { const b = STORED.get(k); if (!b) throw new Error(`storage vazio: ${k}`); return b; },
  storagePut: async (k: string, data: Buffer | Uint8Array | string) => { STORED.set(k, Buffer.from(data as any)); return { key: k, url: `memory://${k}` }; },
  storageSignedUrl: async (k: string) => ({ key: k, url: `memory://${k}` }),
}));

import { runMigrations, validateSchema } from "../../bootstrap";
import { approveAndActivateReferenceSet, installGovernedLegalReferenceV1, installGovernedLegalReferenceV2 } from "../../db/legalReference";
import { draftContentHash } from "../../domain/generatedDocument";
import { MEI_EXCLUSIVE_REGIME as MEI, ME_EPP_EXCLUSIVE_REGIME as MEEPP, RESERVED_QUOTA_REGIME } from "../../domain/institutionalTemplates/meiExclusivity";
import { PARTICIPATION_CHECK_PATH } from "../../domain/institutionalTemplates/participationGovernance";
import { GOVERNED_FIELDS_SCHEMA, encodeGovernedPayload } from "../../domain/institutionalTemplates/governedSources";
import { recordHumanDecision } from "../../services/institutionalTemplates/decisionRecorder";
import { GOVERNED_DECISION_TYPE, GOVERNED_OUTCOME, GOVERNED_SUBJECT_TYPE, readGovernedRecord } from "../../services/institutionalTemplates/governedFieldsStore";
import { computeManifestHashesV2, LEGAL_REFERENCE_V2_META } from "../../domain/legalReference/manifestV2";
import { institutionalTemplatesRouter } from "../../routers/institutionalTemplatesRouter";
import { procurementItemsRouter } from "../../routers/procurementItemsRouter";
import { procurementProcessRouter } from "../../routers/procurementProcessRouter";
import { TemplateGovernanceService } from "../../services/institutionalTemplates/governanceService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { MEI01_CLAUSE_TITLE } from "../../services/institutionalTemplates/meiClauseCandidates";
import { getModelPackageVersion, type ModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { ModelRegistrationService } from "../../services/institutionalTemplates/modelRegistrationService";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts, getTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { InstitutionalTemplatesWorkflow } from "../../services/institutionalTemplates/workflowService";
import { buildSavePlan, executeSavePlan, isStaleSave, livePendingItems, toFormValue } from "../../../client/src/lib/editalPreparation";
import { profileAsPrepView } from "../../../client/src/lib/contextReuse";
import { completeProfile, fillTrParams, scenarioValueByName, setBudgetDisclosure, stampTrLineage, type ReuseHarness } from "../helpers/contextReuseHelpers";
import { makeContext, mockUser } from "../helpers/fixtures";
import { resolvePendingSlotsForTest } from "../helpers/slotResolutionFixture";
import { U_EDITOR, U_MANAGER, cleanupOrgs, ctxOf, decision, seedOfficialTr, seedWorld, type World } from "../helpers/institutionalTemplatesE2eWorld";
import { sampleValue } from "../helpers/institutionalTemplatesBllHarness";

const DB = process.env.DATABASE_URL;
const STAMP = Date.now() % 1_000_000;
const BASE_ORG = 995_000_000 + (STAMP % 20_000) * 50;
let orgSeq = 0, keySeq = 0;
const ORGS: number[] = [];
const newOrg = () => { const o = BASE_ORG + orgSeq++; ORGS.push(o); return o; };
const key = (p: string) => `${p}-${STAMP.toString(36)}-${++keySeq}-mei`;
const OPEN = "Ampla participação, com os benefícios da LC nº 123/2006";
const WHY = "Justificativa sintética: política local de estímulo ao microempreendedor individual.";
const DATES: Record<string, unknown> = {
  "controle.dataDivulgacaoPrevista": "2027-02-01", "processo.dataInicioRecebimentoPropostas": "2027-02-02T09:00", "processo.dataFimRecebimentoPropostas": "2027-02-19", "processo.dataAbertura": "2027-02-20",
};

/** Concorrência para bem especial, definida por Termo de Referência (combinação coerente com as regras do modelo). */
const CONCORRENCIA: Record<string, unknown> = {
  "processo.naturezaObjeto": "bem especial", "controle.documentoDefinicaoObjeto": "Termo de Referência", "decisao.inversaoFases": false, "decisao.recursosUniao": false,
  "decisao.protocoloAntecipado": true, "decisao.aceitaRegistroCadastral": true, "habilitacao.percentualGarantiaProposta": 1,
};

let conn: mysql.Connection;
let installed = false;
const REF_TABLES = ["legal_reference_set_events", "legal_value_overrides", "legal_reference_entries", "legal_reference_sets"];
const rows = async (sql: string, args: unknown[] = []): Promise<any[]> => (await conn.execute(sql, args as never))[0] as any[];
const ctx = (org: number, role: string, userId: number) => {
  tenant.org = org; tenant.role = role;
  return { ...makeContext({ ...mockUser, id: userId }), correlationId: `corr-mei-${org}-${userId}`, requestId: `req-mei-${org}` } as any;
};
const proc = (org: number, role = "manager") => procurementProcessRouter.createCaller(ctx(org, role, 101));
const tpl = (org: number, role = "manager") => institutionalTemplatesRouter.createCaller(ctx(org, role, U_MANAGER));
const itemsApi = (org: number) => procurementItemsRouter.createCaller(ctx(org, "operator", 101));

interface P extends World { ws: { modality: "pregao" | "concorrencia"; form: string; platform?: string }; h: ReuseHarness; tr: { documentId: string; version: number; contentHash: string }; pb?: { documentId: string; version: number; contentHash: string } }

async function bind(org: number, pkg: ModelPackage): Promise<void> {
  const ports = getTemplateWorkflowPorts();
  const src = { sourceLogicalVersion: pkg.provenance.sourceLogicalVersion, sourceSha256: pkg.provenance.sourceSha256 };
  const act = (k: string) => ({ confirm: true as const, idempotencyKey: key(k), decision: decision({ basisReference: "Ato sintético de teste", reason: "Registro sintético de teste." }) });
  const kind = pkg.documentKind;
  const reg = await new ModelRegistrationService(ports, { allowCandidatePackages: true } as any).register(ctxOf(org), {
    ...act("reg"), target: { kind: "NEW_IDENTITY", documentKind: kind, slug: pkg.slug }, templateKey: pkg.modelKey, displayName: pkg.displayName, declaredScope: pkg.declaredScope,
    source: { kind: "MODEL_PACKAGE", modelKey: pkg.modelKey, packageVersion: pkg.provenance.sourceLogicalVersion }, ...src,
  } as any);
  await new TemplateGovernanceService(ports).recordLegalEvidence(ctxOf(org), { ...act("ev"), revisionId: reg.revision.id, expectedVersion: 0, evidence: src });
  const wf = new InstitutionalTemplatesWorkflow(ports);
  await wf.approve(ctxOf(org), { ...act("ap"), revisionId: reg.revision.id, expectedStatus: "DRAFT" });
  await wf.publish(ctxOf(org), { ...act("pb"), revisionId: reg.revision.id, expectedStatus: "APPROVED" }).catch((e: any) => { throw new Error(`${e.message} ${JSON.stringify(e.issues)}`); });
  await wf.setBinding(ctxOf(org), { documentKind: kind, scope: { ...pkg.declaredScope } as any, identityId: reg.identity.id, pinnedRevisionId: reg.revision.id, effectiveFrom: "2026-01-01T00:00:00Z", confirm: true });
}

const ITEMS = [
  { description: "Manutenção sintética de jardins", unit: "serviço", planned: 1, price: "34.408,59" },
  { description: "Mesas sintéticas", unit: "un", planned: 100, price: "850,00" },
  { description: "Veículo sintético", unit: "un", planned: 1, price: "137.634,37" },
];
/** Processo sintético com o modelo candidato vinculado, perfil, TR e orçamento; SEM regime de participação nem decisões do certame. */
async function prepare(label: string, pkg: ModelPackage, ws: P["ws"], opts: { items?: typeof ITEMS; adjudication?: "item" | null } = {}): Promise<P> {
  const org = newOrg();
  const w = await seedWorld(conn, org, label, { flagOn: true, items: opts.items ?? ITEMS, adjudication: opts.adjudication === undefined ? "item" : opts.adjudication });
  const tr = await seedOfficialTr(conn, w, 1, "TERMO DE REFERÊNCIA — conteúdo sintético v1", { object: "Contratação sintética (objeto estruturado do TR)" });
  await bind(org, pkg);
  const h: ReuseHarness = { org, proc: () => proc(org), tpl: () => tpl(org), ws: ws as any, processId: w.processId, key };
  await completeProfile(h);
  await fillTrParams(h, {}, ["processo.objetoCompleto"]);
  await stampTrLineage(conn, h, tr.documentId);
  await setBudgetDisclosure(h);
  return { ...w, ws, h, tr };
}
/** Projeto Básico oficial sintético do mesmo processo: linha própria, clonada da do TR só neste banco descartável. */
async function seedOfficialPb(p: P): Promise<NonNullable<P["pb"]>> {
  const cols = (await rows("SELECT column_name c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'official_documents'")).map((x) => String(x.c ?? x.COLUMN_NAME));
  const id = `pb${p.tr.documentId}`.slice(0, 20);
  const select = cols.map((c) => (c === "id" || c === "lineage_id" ? "?" : c === "document_type" ? "'projeto_basico'" : `\`${c}\``)).join(", ");
  await conn.execute(`INSERT INTO official_documents (${cols.map((c) => `\`${c}\``).join(", ")}) SELECT ${select} FROM official_documents WHERE tenant_id = ? AND id = ?`, [id, id, p.org, p.tr.documentId] as never);
  return { ...p.tr, documentId: id };
}
const pins = (p: P) => p.pb ? { officialPins: { PROJETO_BASICO: p.pb } } : ({ officialPins: { TR: { documentId: p.tr.documentId, version: p.tr.version, contentHash: p.tr.contentHash } } });
const preparation = (p: P): Promise<any> => proc(p.org).editalTemplatePreparation({ processId: p.processId, ...p.ws, ...pins(p) } as any);
/** Grava pelo MESMO plano de salvar da tela (campos já registrados são preservados por ele). */
async function savePlan(p: P, st: any, edits: Record<string, Record<string, any>>): Promise<void> {
  const plan = buildSavePlan(st, { edits: edits as any });
  expect(plan.errors, JSON.stringify(plan.errors) + JSON.stringify(edits)).toEqual({});
  const out = await executeSavePlan(plan.writes, st.revisions, { async write(w, expectedRevision) {
    const b = { confirm: true as const, idempotencyKey: key(w.id), decision: decision(), expectedRevision, catalogVersion: st.catalogVersion, source: w.source as any, fields: w.fields ?? {} };
    const r: any = w.kind === "ORG" ? await tpl(p.org).governed.recordOrganizationFields(b) : await tpl(p.org).governed.recordProcessFields({ ...b, processId: p.processId });
    return { revision: r.decision.revision as number };
  } }, (e: any) => isStaleSave(e?.data?.code, e instanceof Error ? e.message : String(e)));
  expect(out.failed, JSON.stringify(out.failed)).toBeNull();
}
/** Decisões próprias do certame, pelo plano de salvar da tela (o regime de participação fica de fora: é dos Itens). */
async function certame(p: P, over: Record<string, unknown> = {}): Promise<void> {
  const value = (name: string, st: any) => {
    if (name in over) return over[name];
    if (name in DATES) return DATES[name];
    try { return scenarioValueByName(name); } catch { return sampleValue(st); }
  };
  for (let round = 0; round < 8; round++) {
    const st = await preparation(p);
    const pend = livePendingItems(st, {}).filter((i: any) => i.field.name !== "julgamento.regimeParticipacao");
    if (pend.length === 0) return;
    const edits: Record<string, Record<string, any>> = {};
    for (const { section, field } of pend) (edits[section.source] ??= {})[field.path] = toFormValue(field, value(field.name, field) as any);
    await savePlan(p, st, edits);
  }
  throw new Error("decisões do certame não convergiram");
}
/** Troca UM campo do certame, pelo plano de salvar da tela. */
async function setField(p: P, name: string, value: unknown): Promise<void> {
  const st = await preparation(p);
  const section = st.sections.find((s: any) => s.fields.some((x: any) => x.name === name)), f = section.fields.find((x: any) => x.name === name);
  await savePlan(p, st, { [section.source]: { [f.path]: toFormValue(f, value as any) } });
}
const state = (p: P, role = "manager"): Promise<any> => proc(p.org, role).itemsParticipation({ processId: p.processId, ...p.ws } as any);
async function record(p: P, participation: Record<string, unknown>, o: { note?: string; role?: string; org?: number; revision?: number; idem?: string; extra?: object } = {}): Promise<any> {
  const st = await state(p);
  return tpl(o.org ?? p.org, o.role).governed.recordItemsParticipation({
    confirm: true, idempotencyKey: o.idem ?? key("part"), expectedRevision: o.revision ?? st.revision, catalogVersion: st.catalogVersion, processId: p.processId, participation, ...(o.note === undefined ? {} : { note: o.note, rationale: o.note }), ...(o.extra ?? {}),
  } as any);
}
/** Compõe; havendo minuta, RECOMPÕE com o hash exato do texto visto (como a tela faz). */
async function generate(p: P): Promise<any> {
  const current = await draft(p);
  return proc(p.org).generateNotice({ processId: p.processId, object: "Contratação sintética", ...p.ws, ...pins(p), idempotencyKey: key("gen"), ...(current ? { expectedContentHash: draftContentHash(current), confirmReplace: true } : {}) } as any);
}
const draft = async (p: P, kind = "edital"): Promise<string> => (await rows("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [p.org, p.processId, kind]))[0]?.content;
const review = async (p: P): Promise<any> => (await proc(p.org).editalTemplateReviewState({ processId: p.processId }) as any).revalidation;
/** Tenta a emissão e devolve a recusa (ou o resultado). Ator e processo sintéticos, em banco descartável: prova a trava, não um ato de pessoa. */
const emit = async (p: P): Promise<any> => {
  await resolvePendingSlotsForTest(p.org, p.processId, U_EDITOR, key("slots"));
  return procurementProcessRouter.createCaller(ctx(p.org, "manager", U_MANAGER)).promoteOfficial({ processId: p.processId, kind: "edital", idempotencyKey: key("promo"), expectedContentHash: draftContentHash(await draft(p)), reason: "Tentativa sintética de emissão." } as any)
    .then((ok: any) => (ok.promoted ? "EMITIDO" : JSON.stringify(ok)), (e: any) => `${e.code}: ${e.message}`);
};
/** Item pela posição em ITEMS (a ordem canônica é a da pesquisa, não a do texto). */
const itemKey = async (p: P, n: number): Promise<string> => (await state(p)).items.find((i: any) => i.description === ITEMS[n - 1].description).key;
/** Muda a quantidade de um item pela rota da tela. */
async function setQty(p: P, n: number, quantity: number): Promise<void> {
  const ws: any = await itemsApi(p.org).workspace({ processId: p.processId } as any);
  const it = ws.items.find((i: any) => i.description === ITEMS[n - 1].description);
  await itemsApi(p.org).setQuantities({ processId: p.processId, reason: "Ajuste sintético", idempotencyKey: key("qty"), changes: [{ itemId: it.id, expectedRevision: it.revision, mode: "informed", quantity }] } as any);
}
const rawRecord = (p: P) => readGovernedRecord(p.org, "PROCESS", p.processId, BLL.catalog as any) as Promise<any>;
/** Registro como o build ANTERIOR gravava: marcações do certame e regime, sem a conferência do servidor. */
async function recordLegacy(p: P, marks: Record<string, unknown>, participation: Record<string, unknown>): Promise<void> {
  const cur = await rawRecord(p);
  const { [PARTICIPATION_CHECK_PATH]: _check, ...items } = cur.raw.sections?.ITEMS ?? {};
  const { evidence } = encodeGovernedPayload(GOVERNED_FIELDS_SCHEMA, { ...cur.raw, sections: { ...cur.raw.sections, ITEMS: { ...items, ...marks } }, participation } as any);
  await recordHumanDecision(ctxOf(p.org), {
    subjectType: GOVERNED_SUBJECT_TYPE.PROCESS, decisionType: GOVERNED_DECISION_TYPE.PROCESS, outcome: GOVERNED_OUTCOME.PROCESS, mode: "revision",
    subjectId: p.processId, evidence, act: { confirm: true, idempotencyKey: key("leg"), decision: decision() } as any, expectedRevision: cur.revision,
  } as any);
}
const flat = (s: string) => s.replace(/\*\*/g, "").replace(/\s+/g, " ");

const BLL = getModelPackageVersion("EDITAL_PREGAO_ELETRONICO_BLL", "1.0.1-draft.mei1")!;
const WS_BLL = { modality: "pregao", form: "eletronico", platform: "bll" } as const;

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("MEI-DOC-JOURNEY-01 — decisão única em Itens até o Edital (MySQL real)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await validateSchema(conn);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    // Banco descartável, sob o lock de fixture: parte sem referência instalada, como os demais smokes que a controlam.
    for (const t of REF_TABLES) await conn.query(`DELETE FROM ${t}`);
    await installGovernedLegalReferenceV1();
    await installGovernedLegalReferenceV2();   // fica em rascunho até o teste ativá-la NESTE banco
    installed = true;
  }, 300_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, ORGS).catch(() => {});
    if (ORGS.length) await conn.query(`DELETE FROM procurement_context_facts WHERE organization_id IN (${ORGS.map(() => "?").join(",")})`, ORGS).catch(() => {});
    if (installed) for (const t of REF_TABLES) await conn.query(`DELETE FROM ${t}`).catch(() => {});
    await conn.end();
  }, 120_000);

  let a: P;
  it("nada vem escolhido; sem data e com a referência de 2027 em rascunho, MEI é recusada com o motivo; ME/EPP continua possível", async () => {
    a = await prepare("mei-a", BLL, WS_BLL);
    const st = await state(a);
    expect(st).toMatchObject({ participation: null, dispute: { unit: "item" }, mei: { regime: MEI, state: "NOT_USED" } });
    expect(st.derived.regime.state).toBe("MISSING");
    const k1 = await itemKey(a, 1);
    await expect(record(a, { default: OPEN, byItem: { [k1]: MEI } }, { note: WHY })).rejects.toThrow(/data prevista de divulgação/);
    await certame(a);
    await expect(record(a, { default: OPEN, byItem: { [k1]: MEI } }, { note: WHY })).rejects.toThrow(/não verificado/);
    expect((await state(a)).participation).toBeNull();
    await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V2_META.version, expectedReferenceHash: computeManifestHashesV2().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "mei-doc-journey-synthetic" });
  }, 180_000);

  it("servidor recusa: acima do limite, item inexistente, sem fundamento, conferência forjada, caminho genérico, Operador, Visualizador e outro órgão", async () => {
    const [k1, k2, k3] = [await itemKey(a, 1), await itemKey(a, 2), await itemKey(a, 3)];
    const ok = { default: OPEN, byItem: { [k1]: MEI, [k2]: MEEPP } };
    await expect(record(a, { default: OPEN, byItem: { [k3]: MEI } }, { note: WHY })).rejects.toThrow(/Item \d: valor de R\$ 137\.634,37 acima do limite de R\$ 34\.408,59/);
    await expect(record(a, { ...ok, byItem: { ...ok.byItem, forjado: MEI } }, { note: WHY })).rejects.toThrow(/não existe mais/);
    await expect(record(a, ok)).rejects.toThrow(/explique por que reservar a MEI/);
    await expect(record(a, ok, { note: "curto" })).rejects.toThrow(/explique/);
    await expect(record(a, { ...ok, meiBasis: { unit: "item", legalDate: "2027-02-01", limitCents: 1, source: "x", units: [{ ref: k1, valueCents: 1 }] } }, { note: WHY })).rejects.toThrow();
    await expect(record(a, { default: OPEN }, {})).rejects.toThrow(/art\. 49/);   // itens 1 e 2 dentro do limite obrigatório
    await expect(record(a, ok, { note: WHY, role: "operator" })).rejects.toThrow();
    await expect(record(a, ok, { note: WHY, role: "viewer" })).rejects.toThrow();
    const other = await prepare("mei-x", BLL, WS_BLL);
    await expect(record(a, ok, { note: WHY, org: other.org })).rejects.toThrow();
    expect((await state(a)).participation).toBeNull();
    expect((await state(a, "viewer")).status).toBe("READY");   // consulta liberada ao Visualizador
  }, 180_000);

  it("registro válido grava a conferência do servidor e o fundamento; duas abas e repetição não duplicam", async () => {
    const [k1, k2] = [await itemKey(a, 1), await itemKey(a, 2)];
    const choice = { default: OPEN, byItem: { [k1]: MEI, [k2]: MEEPP } };
    const revision = (await state(a)).revision, idem = key("once");
    const first = await record(a, choice, { note: WHY, revision, idem });
    expect((await record(a, choice, { note: WHY, revision, idem })).decision.id).toBe(first.decision.id);
    await expect(record(a, { ...choice, byItem: { [k1]: MEEPP, [k2]: MEEPP } }, { revision })).rejects.toMatchObject({ code: "CONFLICT" });
    const st = await state(a);
    expect(st.revision).toBe(revision + 1);
    expect(st.mei.state).toBe("OK");
    expect(st.participation.meiBasis).toMatchObject({ unit: "item", limitCents: 3_440_859, units: [{ ref: k1, valueCents: 3_440_859 }] });
    expect(Object.fromEntries(st.items.map((i: any) => [i.description, i.regime]))).toEqual({ [ITEMS[0].description]: MEI, [ITEMS[1].description]: MEEPP, [ITEMS[2].description]: OPEN });
    expect(JSON.stringify(first.decision)).toContain(WHY);
  }, 120_000);

  it("Edital: quadro por item e as duas cláusulas de exclusividade saem da mesma decisão, sem segunda marcação no certame", async () => {
    const st = await preparation(a);
    expect(JSON.stringify(st.sections), "nenhum campo editável repete a decisão de Itens").not.toMatch(/"name":"(decisao\.exclusivoMeEpp|decisao\.cotaReservada|participacao\.abrangenciaExclusividadeMeEpp)"/);
    const g = await generate(a);
    expect(g.generationMode).toBe("INSTITUTIONAL_TEMPLATE");
    const t = flat(await draft(a));
    expect(t).toContain(MEI01_CLAUSE_TITLE);
    expect(t).toContain("art. 48, inciso IV, da Lei Complementar nº 123/2006, incluído pela Lei Complementar nº 238/2026");
    for (const r of [MEI, MEEPP, OPEN]) expect(t).toContain(r);
    expect(t).toContain(`nos itens identificados no quadro de itens como "${MEEPP}"`);
    expect(await review(a)).toMatchObject({ status: "PASSED", issues: [] });
  }, 180_000);

  it("DOCX e PDF reais da minuta trazem a cláusula e os regimes, sem identificadores internos", async () => {
    const out: Record<string, string> = {};
    for (const format of ["docx", "pdf"] as const) {
      const before = new Set(STORED.keys());
      await proc(a.org).exportDocument({ processId: a.processId, kind: "edital", format } as any);
      const buf = STORED.get([...STORED.keys()].find((k) => !before.has(k) && k.endsWith(`.${format}`))!)!;
      if (process.env.MEI_EVIDENCE_DIR) { mkdirSync(process.env.MEI_EVIDENCE_DIR, { recursive: true }); writeFileSync(`${process.env.MEI_EVIDENCE_DIR}/minuta-edital-mei-sintetica.${format}`, buf); }
      if (format === "docx") out.docx = (await mammoth.extractRawText({ buffer: buf })).value;
      else {
        const { PDFParse } = (await import("pdf-parse")) as unknown as { PDFParse: new (o: { data: Uint8Array; verbosity?: number }) => { getText(): Promise<{ text: string }>; destroy(): Promise<void> } };
        const pdf = new PDFParse({ data: new Uint8Array(buf), verbosity: 0 });
        out.pdf = (await pdf.getText()).text; await pdf.destroy();
      }
    }
    for (const [fmt, raw] of Object.entries(out)) {
      const t = flat(raw);
      expect(t, fmt).toContain("Participação exclusiva de MEI.");
      expect(t, fmt).toMatch(/quadro do item 1\.3 como/);
      expect(t.replace(/\s/g, ""), fmt).toContain("ExclusivaparaMEI(art.48,IV,daLCnº123/2006)");
      for (const internal of ["decisao.exclusivoMei", "edital.item.", "meiBasis", "MEI-DOC-JOURNEY"]) expect(t, `${fmt}: ${internal}`).not.toContain(internal);
    }
  }, 180_000);

  it("ETP e TR já distribuídos mostram o regime decidido no quadro que já tinham, sem texto novo e sem segunda pergunta", async () => {
    for (const [k, version, kind] of [["ETP_ESTUDO_TECNICO_PRELIMINAR", "1.0.0-draft", "etp"], ["TR_TERMO_REFERENCIA_BENS_SERVICOS", "1.0.0-draft.dr01", "tr"]] as const) {
      await bind(a.org, getModelPackageVersion(k, version)!);
      await tpl(a.org).compose.generate({ processId: a.processId, documentKind: kind, documentType: kind, scope: {}, title: `${kind} sintético` } as any);
      const t = flat(await draft(a, kind));
      for (const r of [MEI, MEEPP, OPEN]) expect(t, `${kind}: ${r}`).toContain(r);
      expect(t, kind).not.toContain(MEI01_CLAUSE_TITLE);
    }
  }, 180_000);

  it("mudou a quantidade do item ⇒ decisão pede nova conferência, minuta fica desatualizada e a emissão é barrada; decidir de novo e recompor resolve", async () => {
    const k1 = await itemKey(a, 1), k2 = await itemKey(a, 2);
    const ws: any = await itemsApi(a.org).workspace({ processId: a.processId } as any);
    const it1 = (ws.items ?? ws.groups?.flatMap((g: any) => g.items)).find((i: any) => i.id === k1);
    await itemsApi(a.org).setQuantities({ processId: a.processId, reason: "Ajuste sintético", idempotencyKey: key("qty"), changes: [{ itemId: it1.id, expectedRevision: it1.revision, mode: "informed", quantity: 2 }] } as any);
    const st = await state(a);
    expect(st.mei.state, JSON.stringify(st.lc123?.items)).toBe("BLOCKED");
    expect(st.mei.issues.join(" ")).toMatch(/acima do limite/);
    expect((await review(a)).status).toBe("BLOCKED");
    const stale = await emit(a);   // minuta ANTERIOR, completa e com a cláusula: a revalidação na emissão recusa
    expect(stale).toMatch(/PRECONDITION_FAILED.*COMPOSITION_DRIFT.*regimeParticipacao/);
    const prep = await preparation(a);
    expect(livePendingItems(prep, {}).map((i: any) => i.field.name)).toEqual([]);   // pendência na ORIGEM, não campo do Edital
    expect(prep.participationPending).toBe(true);
    await generate(a);
    const pendingDraft = flat(await draft(a));
    expect(pendingDraft).not.toContain(MEI01_CLAUSE_TITLE);   // não confirmada ⇒ não entra como se valesse
    expect(pendingDraft).toContain("[REVISAR: Regime de participação não informado]");
    expect(await emit(a)).toMatch(/PRECONDITION_FAILED.*EMISSION_REVIEW_MARKERS/);   // a lacuna do regime segue no texto
    await record(a, { default: OPEN, byItem: { [k1]: MEEPP, [k2]: MEEPP } });   // sem MEI e sem exceção: não pede texto
    await generate(a);
    const t = flat(await draft(a));
    expect(t).not.toContain(MEI01_CLAUSE_TITLE);
    expect(t).not.toContain(MEI);
    expect(await review(a)).toMatchObject({ status: "PASSED", issues: [] });
  }, 180_000);

  it("disputa por lote: vale a soma do lote, um regime por lote", async () => {
    const p = await prepare("mei-l", BLL, WS_BLL, { adjudication: null, items: [{ ...ITEMS[0], price: "20.000,00" }, { ...ITEMS[1], planned: 1, price: "20.000,00" }, { ...ITEMS[2], price: "10.000,00" }] });
    const w: any = await itemsApi(p.org).workspace({ processId: p.processId } as any);
    const lot = async (code: string, names: string[]) => {
      const l: any = await itemsApi(p.org).createLot({ processId: p.processId, code, name: `Lote sintético ${code}`, idempotencyKey: key("lot") } as any);
      for (const n of names) { const it = w.items.find((i: any) => i.description === n); await itemsApi(p.org).assignLot({ processId: p.processId, itemId: it.id, expectedRevision: it.revision, lotId: l.lotId ?? l.id, idempotencyKey: key("asg") } as any); }
    };
    await lot("1", [ITEMS[0].description, ITEMS[1].description]);
    await lot("2", [ITEMS[2].description]);
    await certame(p);
    expect((await state(p)).dispute).toMatchObject({ unit: "lote" });
    await expect(record(p, { default: MEEPP, byLot: { "1": MEI } }, { note: WHY })).rejects.toThrow(/Lote 1: valor de R\$ 40\.000,00 acima/);
    await expect(record(p, { default: MEEPP, byItem: { [await itemKey(p, 1)]: MEI } }, { note: WHY })).rejects.toThrow(/único regime para cada lote/);
    await record(p, { default: MEEPP, byLot: { "2": MEI } }, { note: WHY });
    const st = await state(p);
    expect(st.mei.state).toBe("OK");
    expect(st.participation.meiBasis).toMatchObject({ unit: "lote", units: [{ ref: "2", valueCents: 1_000_000 }] });
    await generate(p);
    expect(flat(await draft(p))).toContain(MEI01_CLAUSE_TITLE);
    // Quantidade mudou e o lote AINDA cabe: pede nova conferência, e a MESMA escolha é aceita de novo com o valor atual.
    const now: any = (await itemsApi(p.org).workspace({ processId: p.processId } as any) as any).items.find((i: any) => i.description === ITEMS[2].description);
    await itemsApi(p.org).setQuantities({ processId: p.processId, reason: "Ajuste sintético", idempotencyKey: key("qty"), changes: [{ itemId: now.id, expectedRevision: now.revision, mode: "informed", quantity: 2 }] } as any);
    const moved = await state(p);
    expect(moved.mei).toMatchObject({ state: "BLOCKED" });
    expect(moved.mei.issues.join(" ")).toMatch(/Lote 2: o valor mudou/);
    await record(p, { default: MEEPP, byLot: { "2": MEI } }, { note: WHY });
    expect((await state(p)).participation.meiBasis.units).toEqual([{ ref: "2", valueCents: 2_000_000 }]);
  }, 180_000);

  it("as seis famílias de Edital compõem a mesma cláusula e a emissão estrita passa, inclusive obra com Projeto Básico", async () => {
    for (const [k, version, ws, obra] of [["EDITAL_PREGAO_ELETRONICO_BLL", "1.0.1-draft.mei1", WS_BLL], ["EDITAL_PREGAO_ELETRONICO_COMPRASGOV", "1.0.0-draft.dr01.mei1", { modality: "pregao", form: "eletronico", platform: "compras_gov" }], ["EDITAL_PREGAO_PRESENCIAL", "1.0.0-draft.dr01.mei1", { modality: "pregao", form: "presencial" }],
      ["EDITAL_CONCORRENCIA_ELETRONICA_BLL", "1.0.1-draft.dr01.port04.mei1", { modality: "concorrencia", form: "eletronico", platform: "bll" }],
      ["EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV", "1.0.1-draft.dr01.port04.mei1", { modality: "concorrencia", form: "eletronico", platform: "compras_gov" }],
      ["EDITAL_CONCORRENCIA_PRESENCIAL", "1.0.1-draft.dr01.port04.mei1", { modality: "concorrencia", form: "presencial" }],
      ["EDITAL_CONCORRENCIA_PRESENCIAL", "1.0.1-draft.dr01.port04.mei1", { modality: "concorrencia", form: "presencial" }, true]] as [string, string, P["ws"], true?][]) {
      const p = await prepare(`mei-${k.slice(-6).toLowerCase()}${obra ? "-pb" : ""}`, getModelPackageVersion(k, version)!, ws);
      if (obra) p.pb = await seedOfficialPb(p);
      await certame(p, k.startsWith("EDITAL_CONCORRENCIA") ? { ...CONCORRENCIA, ...(obra ? { "processo.naturezaObjeto": "obra", "controle.documentoDefinicaoObjeto": "Projeto Básico" } : {}) } : {});
      // Nas Concorrências as datas de publicação são opcionais na minuta: sem elas a MEI é recusada; com a data prevista, é aceita.
      if (k.startsWith("EDITAL_CONCORRENCIA")) {
        await expect(record(p, { default: MEI }, { note: WHY }), k).rejects.toThrow(/data prevista de divulgação/);
        await setField(p, "controle.dataDivulgacaoPrevista", "2027-02-01");
        const profile: any = await proc(p.org).licitacoesProfile({ processId: p.processId, ...p.ws } as any);   // campo opcional do órgão, citado no preâmbulo
        await savePlan(p, { ...profileAsPrepView(profile), catalogVersion: profile.catalogVersion }, {
          IDENTITY: { agenteContratacaoNome: "Agente Sintético Lima" }, ...(obra ? { POLICY: { prazoPlanilhasReadequadas: { amount: "2", unit: "businessDay" } } } : {}),   // prazo próprio de obra, do Perfil do órgão
        });
      }
      await record(p, { default: OPEN, byItem: { [await itemKey(p, 1)]: MEI, [await itemKey(p, 2)]: MEEPP } }, { note: WHY });
      await generate(p);
      const t = flat(await draft(p));
      expect(t, k).toContain(MEI01_CLAUSE_TITLE);
      for (const r of [MEI, MEEPP, OPEN]) expect(t, `${k}: ${r}`).toContain(r);
      expect(t, k).toContain(`nos itens identificados no quadro de itens como "${MEEPP}"`);   // alcance derivado de Itens
      if (k.startsWith("EDITAL_CONCORRENCIA")) expect(t, k).toContain(`ANEXO I — ${obra ? "PROJETO BÁSICO" : "TERMO DE REFERÊNCIA"}`);   // Anexo I da PORT-04 intacto
      const out = await emit(p);   // decisão vigente, quadro e cláusula coerentes: a emissão estrita passa neste banco sintético
      expect(out, `${k} ${((await draft(p)).match(/\[REVISAR[^\]]*\]/g) ?? []).join(" | ")}`).toBe("EMITIDO");
    }
  }, 240_000);

  // ── PARTICIPATION-GOVERNANCE-CLOSURE-01 ────────────────────────────────────────────────────────────────────────────────────────────────
  let d: P;
  it("modelo BLL distribuído (1.0.1): sem marcação no certame, regime só de Itens, emissão estrita passa", async () => {
    d = await prepare("gov-d", getModelPackageVersion("EDITAL_PREGAO_ELETRONICO_BLL", "1.0.1-draft")!, WS_BLL);
    await certame(d);
    await record(d, { default: OPEN, byItem: { [await itemKey(d, 1)]: MEEPP, [await itemKey(d, 2)]: MEEPP } });   // item 3 acima do limite: aberta não pede texto
    await generate(d);
    const t = flat(await draft(d));
    expect(t).toContain(`nos itens identificados no quadro de itens como "${MEEPP}"`);
    expect(t).not.toMatch(/\[REVISAR: (?!narrativa)/);   // só os trechos redigidos pela pessoa, como antes
    expect(await review(d)).toMatchObject({ status: "PASSED", issues: [] });
    expect(await emit(d)).toBe("EMITIDO");
  }, 180_000);

  it("resíduo (a): item aberto que passou a caber no limite pede o fundamento; a mesma opção é aceita de novo e nada se perde", async () => {
    const p = await prepare("gov-a", getModelPackageVersion("EDITAL_PREGAO_ELETRONICO_BLL", "1.0.1-draft")!, WS_BLL);
    await certame(p);
    await setQty(p, 3, 2);
    const choice = { default: OPEN, byItem: { [await itemKey(p, 1)]: MEEPP, [await itemKey(p, 2)]: MEEPP } };
    await record(p, choice);
    await generate(p);
    await setQty(p, 3, 3);   // continua acima do limite: mudança que não altera a decisão
    expect((await state(p)).review).toMatchObject({ issues: [], warnings: [] });
    // Dentro do limite: preço de 137.634,37 não cabe; o item 2 (850,00 × 100) aberto é que passa a caber.
    await setQty(p, 2, 200);   // 170.000,00: exclusiva acima do limite — resíduo (b)
    const over = await state(p);
    expect(over.review.issues.join(" ")).toMatch(/170\.000,00 acima do limite de R\$ 137\.634,36/);
    expect(over.participation).toMatchObject(choice);   // a decisão anterior não é apagada nem trocada
    expect(await emit(p)).toMatch(/PRECONDITION_FAILED.*regimeParticipacao/);
    await expect(record(p, choice)).rejects.toThrow(/acima do limite/);
    await expect(record(p, { default: OPEN, byItem: { [await itemKey(p, 1)]: MEEPP } })).resolves.toBeTruthy();   // aberta acima do limite: sem texto
    expect((await state(p)).review.issues).toEqual([]);
    await setQty(p, 2, 100);   // voltou a caber
    const st = await state(p);
    expect(st.review.issues).toHaveLength(1);
    expect(st.review.issues[0]).toMatch(/85\.000,00 está dentro do limite.*art\. 49/);
    await generate(p);   // pendência não impede a minuta nem a exportação
    expect(flat(await draft(p))).toContain("[REVISAR: Regime de participação (derivado) não informado]");
    await proc(p.org).exportDocument({ processId: p.processId, kind: "edital", format: "docx" } as any);
    expect(await emit(p)).toMatch(/PRECONDITION_FAILED/);
    const same = { default: OPEN, byItem: { [await itemKey(p, 1)]: MEEPP } };
    await expect(record(p, same)).rejects.toThrow(/art\. 49/);
    await expect(record(p, same, { extra: { note: "Observação comum com mais de vinte caracteres." } })).rejects.toThrow(/art\. 49/);
    await expect(record(p, same, { extra: { decision: decision({ reason: "Registro conforme despacho administrativo sintético." }) } })).rejects.toThrow(/art\. 49/);
    await record(p, same, { note: WHY });
    const ok = await state(p);
    expect(ok.review).toMatchObject({ issues: [], rationale: WHY });
    await generate(p);
    expect(await review(p)).toMatchObject({ status: "PASSED", issues: [] });
    expect(await emit(p)).toBe("EMITIDO");
  }, 240_000);

  it("resíduo (c): modelo forjado, antigo ou inexistente, rota comum, campo derivado e conferência forjada são recusados; duas gravações simultâneas, uma vale", async () => {
    const p = await prepare("gov-c", getModelPackageVersion("EDITAL_PREGAO_ELETRONICO_BLL", "1.0.1-draft")!, WS_BLL);
    await certame(p);
    const st = await state(p), before = (await rawRecord(p)).revision;
    const base = () => ({ confirm: true as const, idempotencyKey: key("forja"), expectedRevision: before, processId: p.processId, note: WHY });
    for (const v of [BLL.catalog.version, "catalogo-inexistente"]) {
      await expect(tpl(p.org).governed.recordItemsParticipation({ ...base(), catalogVersion: v, participation: { default: OPEN }, rationale: WHY } as any), v).rejects.toThrow(/EDITAL_MODEL_MISMATCH/);
    }
    const generic = (extra: object) => tpl(p.org).governed.recordProcessFields({ ...base(), catalogVersion: st.catalogVersion, decision: decision(), source: "ITEMS", fields: {}, ...extra } as any);
    await expect(generic({ participation: { default: OPEN } })).rejects.toThrow();
    for (const f of ["decisoes.exclusivoMeEpp", "decisoes.cotaReservada", PARTICIPATION_CHECK_PATH]) await expect(generic({ fields: { [f]: true } }), f).rejects.toThrow();
    for (const role of ["operator", "viewer"]) await expect(record(p, { default: OPEN }, { note: WHY, role })).rejects.toThrow();
    expect((await rawRecord(p)).revision).toBe(before);
    const both = await Promise.allSettled([record(p, { default: OPEN }, { note: WHY, revision: before }), record(p, { default: OPEN, byItem: { [await itemKey(p, 1)]: MEEPP } }, { note: WHY, revision: before })]);
    expect(both.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await rawRecord(p)).revision).toBe(before + 1);
  }, 180_000);

  it("registro antigo com marcações divergentes: nada é escolhido, minuta sai, emissão espera; decidir em Itens resolve e o antigo fica no histórico", async () => {
    const p = await prepare("gov-l", getModelPackageVersion("EDITAL_PREGAO_ELETRONICO_BLL", "1.0.1-draft")!, WS_BLL);
    await certame(p);
    const choice = { default: OPEN, byItem: { [await itemKey(p, 1)]: MEEPP, [await itemKey(p, 2)]: MEEPP } };
    await recordLegacy(p, { "decisoes.exclusivoMeEpp": false, "decisoes.cotaReservada": false }, choice);
    const st = await state(p);
    expect(st.review.issues).toEqual([expect.stringMatching(/decisões antigas do certame diziam que não/)]);
    await generate(p);
    expect(flat(await draft(p))).toContain("[REVISAR: Regime de participação (derivado) não informado]");
    expect(await emit(p)).toMatch(/PRECONDITION_FAILED/);
    await record(p, choice);
    expect((await state(p)).review.issues).toEqual([]);
    expect((await rawRecord(p)).raw.sections.ITEMS).toMatchObject({ "decisoes.exclusivoMeEpp": false });   // dado antigo preservado, sem efeito
    await generate(p);
    expect(await emit(p)).toBe("EMITIDO");
    // Antigo e coerente: segue valendo sem pedir nada.
    const q = await prepare("gov-k", getModelPackageVersion("EDITAL_PREGAO_ELETRONICO_BLL", "1.0.1-draft")!, WS_BLL);
    await certame(q);
    await recordLegacy(q, { "decisoes.exclusivoMeEpp": true, "decisoes.cotaReservada": false }, { default: OPEN, byItem: { [await itemKey(q, 1)]: MEEPP, [await itemKey(q, 2)]: MEEPP } });
    expect((await state(q)).review.issues).toEqual([]);
    await generate(q);
    expect(await emit(q)).toBe("EMITIDO");
  }, 240_000);

  it("cota reservada escolhida em Itens acende a própria cláusula e mantém a trava de divisibilidade que o modelo já tinha", async () => {
    const p = await prepare("gov-q", getModelPackageVersion("EDITAL_PREGAO_ELETRONICO_BLL", "1.0.1-draft")!, WS_BLL);
    await record(p, { default: RESERVED_QUOTA_REGIME }, { note: WHY });
    const st = await preparation(p);
    expect(JSON.stringify(st)).toMatch(/percentualCotaReservada|divis[ií]vel/i);
  }, 120_000);
});
