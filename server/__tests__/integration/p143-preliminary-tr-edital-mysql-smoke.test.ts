/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PROMPT 14.3 — composição do Edital com a MINUTA EXATA do TR (referência PRELIMINAR) e substituição pela referência OFICIAL antes da
 * emissão. MySQL real (descartável), tenants SINTÉTICOS próprios, rotas reais (tRPC callers), provider de IA = mock da suíte.
 *
 * Fixture equivalente ao processo 004/2026: Notebook × 10, Monitor × 15, Mouse × 30 (preços sintéticos).
 *
 *  P1  R1 — cenários obrigatórios 1–7 da Frente C: compor com a minuta do TR → DOCX/PDF sem emissão → emissão RECUSADA enquanto preliminar →
 *      alteração posterior do TR detectada (desatualizada) → recomposição com a versão nova → TR emitido na fixture (MECHANISM_ONLY) →
 *      recomposição com a referência OFICIAL exata; replay/idempotência; outro tenant e outro processo; pin forjado (hash/versão/id).
 *  P2  R2 (CANDIDATA, só no banco local) — compõe com a minuta do TR SEM número/datas do pregão (publicação diferida), preenche depois e
 *      recompõe; nenhum conteúdo/hash do modelo alterado.
 *
 * Toda ação que, na vida real, é ato humano (edição/emissão do TR) é aqui executada pela AUTOMAÇÃO do teste com os textos
 * MECHANISM_ONLY de `scripts/homologation-e2e.ts`: evidência de MECANISMO, não de revisão humana (CLAUDE.md, regra P0).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import * as mammoth from "mammoth";
import { runMigrations } from "../../bootstrap";
import { draftContentHash } from "../../domain/generatedDocument";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts, templateIssuanceHook } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { pinPreliminaryDocuments } from "../../services/institutionalTemplates/preliminaryReferenceService";
import type { TemplatePorts } from "../../services/institutionalTemplates/ports";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { confirmCanonicalItemsFromResearch } from "../helpers/canonicalItems";
import { cleanupOrgs, decision, publishBllModel, setFlag, syntheticCnpj } from "../helpers/institutionalTemplatesE2eWorld";
import { completeProfile, fillTrParams, scenarioValueByName, setBudgetDisclosure, setItemsParticipation, type ReuseHarness } from "../helpers/contextReuseHelpers";
import { buildSavePlan, executeSavePlan, isStaleSave, livePendingItems, toFormValue, type PlannedWrite } from "../../../client/src/lib/editalPreparation";
import { MECHANISM_ONLY_EMISSION_REASON, assertNoFictitiousReviewClaim, replaceReviewMarkersForMechanismOnly } from "../../../scripts/homologation-e2e";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG_R1 = 996431;
const ORG_R2 = 996432;
const ORG_X = 996433; // outro órgão (adversário de tenant)
const ORG_C = 996434; // PROMPT 14.3.1 — concorrência/integridade da referência preliminar
const ORGS = [ORG_R1, ORG_R2, ORG_X, ORG_C];
const OBJ = "Aquisição de equipamentos de informática (sintético 004/2026)";
const WS = { modality: "pregao", form: "eletronico", platform: "bll" } as const;
const ITEMS = [
  { description: "Notebook", unit: "un", planned: 10, price: "4.500,00" },
  { description: "Monitor", unit: "un", planned: 15, price: "1.200,00" },
  { description: "Mouse", unit: "un", planned: 30, price: "80,00" },
];
const PUBLICATION_PLACEHOLDER = "A DEFINIR PARA PUBLICAÇÃO";
const EVIDENCE_DIR = process.env.P143_EVIDENCE_DIR;

let conn: mysql.Connection;
let installedReferenceSet = false;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `p143-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const n = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `p143-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
    correlationId: `corr-p143-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const docxText = async (b: Buffer) => (await mammoth.extractRawText({ buffer: b })).value;
const pdfText = async (b: Buffer) => {
  const { PDFParse } = (await import("pdf-parse")) as unknown as { PDFParse: new (o: { data: Uint8Array; verbosity?: number }) => { getText(): Promise<{ text: string; total?: number }>; destroy(): Promise<void> } };
  const p = new PDFParse({ data: new Uint8Array(b), verbosity: 0 });
  try { return (await p.getText()).text; } finally { await p.destroy(); }
};
const pdfPages = (b: Buffer) => (b.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const evidence: Record<string, unknown> = {};

async function setupOrg(org: number, rev: 1 | 2, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética P14.3 ${label}`, `p143-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética P14.3 ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["owner", "manager", "operator", "editor"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`p143-${org}-${role}-${RUN}`, `Sintético ${role}`, `p143-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role === "editor" ? "operator" : role]);
  }
  if (rev) await publishBllModel(org, rev, key);
}

/** Processo (fixture 004/2026) → pesquisa de preços → Itens canônicos → DFD → ETP → parâmetros do TR → minuta do TR (NÃO emitida). */
async function processWithTrDraft(org: number, seqNo: string) {
  const op = await caller(U[`${org}:operator`], org);
  const mgr = await caller(U[`${org}:manager`], org);
  const { process } = await op.procurementProcess.createProcess({ processNumber: `${seqNo}/2026`, object: OBJ, startOption: "iniciar_pesquisa", modality: "pregao", requestingUnit: "Secretaria Municipal de Administração" });
  const pid = process.id as string;
  await op.procurementProcess.importPriceResearch({ processId: pid, source: "colar",
    text: ITEMS.flatMap((r) => [`${r.description};${r.planned};${r.unit};R$ ${r.price};Fornecedor A`, `${r.description};${r.planned};${r.unit};R$ ${r.price};Fornecedor B`]).join("\n") });
  for (const it of (await op.procurementProcess.listItems({ processId: pid })).items) await op.procurementProcess.approveItem({ itemId: it.id });
  await confirmCanonicalItemsFromResearch({ organizationId: org, processId: pid, actorUserId: U[`${org}:operator`], idempotencyKey: key("items"), planned: Object.fromEntries(ITEMS.map((r) => [r.description, r.planned])) });
  await op.procurementProcess.generateDFD({ processId: pid, idempotencyKey: key("dfd") });
  await op.procurementProcess.generateETP({ processId: pid, object: OBJ, idempotencyKey: key("etp") });
  const h: ReuseHarness = { org, proc: () => op.procurementProcess, tpl: () => mgr.institutionalTemplates, ws: WS, processId: pid, key };
  await fillTrParams(h, {}, ["processo.objetoCompleto"]);
  const { document: tr } = await op.procurementProcess.generateTR({ processId: pid, object: OBJ, idempotencyKey: key("tr") });
  return { op, mgr, pid, h, tr };
}

/** Decisões do certame que a tela pede (mesmo plano de salvar da preparação), com o TR escolhido (oficial ou minuta). */
async function fillPreparation(h: ReuseHarness, mgr: any, pins: Record<string, unknown>) {
  const typed: string[] = [];
  for (let round = 1; round <= 8; round++) {
    const st = (await h.proc().editalTemplatePreparation({ processId: h.processId, ...WS, ...pins })) as any;
    expect(st.status).toBe("READY_FOR_PREPARATION");
    const pend = livePendingItems(st, {});
    if (pend.length === 0) return { st, typed };
    const edits: Record<string, Record<string, any>> = {};
    for (const { section, field } of pend) { (edits[section.source] ??= {})[field.path] = toFormValue(field, scenarioValueByName(field.name)); typed.push(field.name); }
    const plan = buildSavePlan(st, { edits: edits as any });
    expect(plan.errors).toEqual({});
    const out = await executeSavePlan(plan.writes, st.revisions, {
      async write(w: PlannedWrite, expectedRevision: number) {
        const base = { confirm: true as const, idempotencyKey: key(w.id), decision: decision(), expectedRevision, catalogVersion: st.catalogVersion, fields: w.fields ?? {} };
        const r: any = w.kind === "ORG"
          ? await mgr.institutionalTemplates.governed.recordOrganizationFields({ ...base, source: w.source as any })
          : await mgr.institutionalTemplates.governed.recordCertameConfig({ ...base, processId: h.processId, source: w.source as any });
        return { revision: r.decision.revision as number };
      },
    }, (e) => isStaleSave((e as any)?.data?.code, e instanceof Error ? e.message : String(e)));
    expect(out.failed, JSON.stringify(out.failed)).toBeNull();
  }
  throw new Error("preparação não convergiu");
}

const editalDraft = async (org: number, pid: string) =>
  (await rows<{ id: string; content: string; sources: string }>("SELECT id, content, sources FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'edital'", [org, pid]))[0];
const manifestBody = async (org: number, id: string) => {
  const r = (await rows<{ b: any }>("SELECT body_json b FROM document_composition_manifests WHERE organization_id = ? AND id = ?", [org, id]))[0];
  return typeof r.b === "string" ? JSON.parse(r.b) : r.b;
};

async function exportEdital(op: any, org: number, pid: string, label: string) {
  const out: Record<string, { sha256: string; bytes: number; pages?: number; text: string }> = {};
  for (const format of ["docx", "pdf"] as const) {
    await op.procurementProcess.exportDocument({ processId: pid, kind: "edital", format });
    const k = [...STORED.keys()].filter((x) => x.endsWith(`.${format}`) && x.includes(`/${org}/`)).pop()!;
    const buf = STORED.get(k)!;
    const text = format === "docx" ? await docxText(buf) : await pdfText(buf);
    out[format] = { sha256: sha(buf), bytes: buf.length, ...(format === "pdf" ? { pages: pdfPages(buf) } : {}), text };
    if (EVIDENCE_DIR) { mkdirSync(EVIDENCE_DIR, { recursive: true }); writeFileSync(path.join(EVIDENCE_DIR, `${label}.${format}`), buf); }
  }
  return out;
}

/** O MESMO hook de emissão que a promoção usa, chamado diretamente (a promoção pode recusar antes, por gates comuns de ordem/marcadores). */
async function issuanceHookError(org: number, pid: string, actor: number): Promise<string | null> {
  const d = await editalDraft(org, pid);
  try {
    await templateIssuanceHook().prepare({ organizationId: org, processId: pid, draftId: d.id, content: d.content, contentHash: draftContentHash(d.content), actorUserId: actor, correlationId: "corr-p143-hook" });
    return null;
  } catch (e: any) { return String(e?.message ?? e); }
}

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("PROMPT 14.3 — Edital composto com a minuta EXATA do TR (MySQL real, tenants sintéticos)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await n("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'")) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "p143-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG_R1, 1, "R1");
    await setupOrg(ORG_R2, 2, "R2");
    await setupOrg(ORG_X, 1, "X");
    await setupOrg(ORG_C, 1, "C");
  }, 600_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, ORGS).catch(() => {});
    for (const org of ORGS) {
      for (const t of ["process_timeline", "operational_events", "operational_timeline", "procurement_item_events", "procurement_item_source_links", "procurement_lots", "official_document_promotions", "official_document_timeline", "generated_document_edits"]) {
        await conn.execute(`DELETE FROM ${t} WHERE ${t.startsWith("official_document_t") ? "tenant_id" : "organization_id"} = ?`, [org]).catch(() => {});
      }
      await conn.execute("DELETE FROM organization_members WHERE organizationId = ?", [org]).catch(() => {});
      await conn.query("DELETE FROM organizations WHERE id = ?", [org]).catch(() => {});
    }
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`p143-%-${RUN}`]).catch(() => {});
    if (installedReferenceSet) for (const t of ["legal_reference_set_events", "legal_value_overrides", "legal_reference_entries", "legal_reference_sets"]) await conn.query(`DELETE FROM ${t}`).catch(() => {});
    await conn.end();
    if (EVIDENCE_DIR) writeFileSync(path.join(EVIDENCE_DIR, "evidence.json"), JSON.stringify(evidence, null, 2));
    // eslint-disable-next-line no-console
    console.log("[P143 EVIDENCE]", JSON.stringify(evidence));
  }, 120_000);

  it("P1 — R1: minuta do TR → minuta do Edital → emissão recusada → TR alterado (desatualizada) → recomposição → TR emitido → referência oficial", async () => {
    const { op, mgr, pid, h, tr } = await processWithTrDraft(ORG_R1, "0004");
    expect(tr.status).toBe("rascunho");
    expect(await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'tr' AND status = 'emitido'", [ORG_R1, pid])).toBe(0);

    // Candidatos: nenhum TR oficial; a minuta vigente do TR (versão/hash calculados no servidor).
    expect(await op.procurementProcess.editalTrCandidates({ processId: pid })).toEqual([]);
    const cand = (await op.procurementProcess.editalTrDraftCandidate({ processId: pid })) as any;
    expect(cand).toMatchObject({ documentId: tr.id, revision: 1, contentHash: draftContentHash(tr.content), draftStatus: "rascunho" });
    expect(cand.structuredParamsDigest).toMatch(/^[a-f0-9]{64}$/);
    const draftPin = { documentId: cand.documentId, revision: cand.revision, contentHash: cand.contentHash };
    const P = { preliminaryPins: { TR: draftPin } };

    // Sem nenhum TR: composição institucional recusada (nunca "o último" implícito).
    expect((await err(op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, idempotencyKey: key("no-tr") } as any)))?.message).toContain("TR_OFICIAL_EXATO_NECESSARIO");

    // Preparação com a minuta: estado PRELIMINARY, projeções do TR vindas da MINUTA (origem rotulada), parâmetros estruturados reaproveitados.
    await completeProfile(h);
    await setBudgetDisclosure(h);
    await setItemsParticipation(h);
    const { st, typed } = await fillPreparation(h, mgr, P);
    expect(st.trPin).toEqual({ state: "PRELIMINARY", ref: draftPin });
    const trObject = st.canonicalFields.find((f: any) => f.name === "processo.objetoCompleto") ?? st.sections.flatMap((s: any) => s.fields).find((f: any) => f.name === "processo.objetoCompleto");
    if (trObject?.origin?.label) expect(trObject.origin.label).toContain("minuta preliminar");
    evidence.R1_PREPARATION = { typedDecisions: typed.length, metrics: st.metrics };
    const pre = (await op.procurementProcess.editalTemplatePreflight({ processId: pid, ...WS, ...P })) as any;
    expect(pre.status, JSON.stringify(pre.issues ?? [])).toBe("READY_FOR_COMPOSITION");

    // Pins forjados: hash errado / versão errada / id de outro processo / oficial + preliminar juntos ⇒ recusa, zero escrita.
    const before = await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ?", [ORG_R1]);
    for (const bad of [
      { ...draftPin, contentHash: "0".repeat(64) },
      { ...draftPin, revision: 2 },
      { ...draftPin, documentId: "inexistente-000001" },
    ]) {
      const e = await err(op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, preliminaryPins: { TR: bad }, idempotencyKey: key("forged") } as any));
      expect(e?.message, JSON.stringify(bad)).toMatch(/PRELIMINARY_PIN_(MISMATCH|NOT_FOUND)/);
    }
    expect((await err(op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, officialPins: { TR: { documentId: "x", version: 1, contentHash: "a".repeat(64) } }, idempotencyKey: key("both") } as any)))?.message).toContain("OFFICIAL_AND_PRELIMINARY_PIN");
    expect(await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ?", [ORG_R1])).toBe(before);

    // 1) COMPOR com a minuta exata do TR.
    const genInput = { processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("edital-prelim") };
    const ed = (await op.procurementProcess.generateNotice(genInput as any)) as any;
    expect(ed.generationMode).toBe("INSTITUTIONAL_TEMPLATE");
    const d1 = await editalDraft(ORG_R1, pid);
    expect(d1.content).toContain("Termo de Referência — minuta preliminar, versão 1, ainda não emitida oficialmente (em elaboração).");
    expect(d1.content).not.toContain("Termo de Referência — versão oficial emitida no processo");
    expect(d1.content).toContain(OBJ);
    for (const it of ITEMS) expect(d1.content).toContain(it.description);
    expect(d1.content).not.toContain("valor total estimado diverge"); // caminho real: total = soma dos itens
    const body1 = await manifestBody(ORG_R1, ed.generationManifestId);
    expect(body1.preliminaryDocRefs).toEqual([expect.objectContaining({ referenceStatus: "PRELIMINARY", kind: "TR", documentId: tr.id, revision: 1, contentHash: draftPin.contentHash })]);
    expect(body1.officialDocRefs ?? []).toEqual([]);
    expect(await n("SELECT COUNT(*) n FROM document_composition_references WHERE organization_id = ? AND manifest_id = ?", [ORG_R1, ed.generationManifestId])).toBe(0);
    // Replay: mesma chave ⇒ mesmo M1, nenhum manifesto novo.
    const mCount = await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ?", [ORG_R1]);
    const again = (await op.procurementProcess.generateNotice(genInput as any)) as any;
    expect(again.generationManifestId).toBe(ed.generationManifestId);
    expect(await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ?", [ORG_R1])).toBe(mCount);
    // Contexto persistido: a minuta reabre com a minuta do TR exata.
    const rd = (await op.procurementProcess.reviewableDraft({ processId: pid, kind: "edital" })) as any;
    expect(rd.draft.composedContext?.trPreliminaryPin).toEqual(draftPin);

    // 2) DOCX/PDF permitidos (sem emissão).
    const exp1 = await exportEdital(op, ORG_R1, pid, "R1_preliminar");
    for (const f of ["docx", "pdf"] as const) expect(exp1[f].text.replace(/\s+/g, " "), f).toContain("minuta preliminar, versão 1");
    expect(await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'edital' AND status = 'emitido'", [ORG_R1, pid])).toBe(0);
    evidence.R1_PRELIMINARY = { manifestId: ed.generationManifestId, manifestHash: body1.manifestHash ?? null, composedOutputHash: sha(d1.content), sections: (d1.content.match(/^#{1,2} /gm) ?? []).length,
      annexes: (d1.content.match(/^## ANEXO [IVX]+/gm) ?? []), docx: { sha256: exp1.docx.sha256, bytes: exp1.docx.bytes }, pdf: { sha256: exp1.pdf.sha256, bytes: exp1.pdf.bytes, pages: exp1.pdf.pages } };

    // Revisão: pendência SÓ DE EMISSÃO (a minuta está correta e exportável).
    const review1 = (await op.procurementProcess.editalTemplateReviewState({ processId: pid })) as any;
    expect(review1.preliminaryReferences).toEqual([expect.objectContaining({ kind: "TR", revision: 1, stale: false })]);
    expect(review1.revalidation.issues.map((i: any) => i.code)).toContain("PRELIMINARY_REFERENCE_NOT_ISSUABLE");

    // 3) EMISSÃO recusada enquanto a referência for preliminar — zero mutação oficial.
    const promoErr = await err(mgr.procurementProcess.promoteOfficial({ processId: pid, kind: "edital", idempotencyKey: key("ed-promo-1"), expectedContentHash: draftContentHash(d1.content), reason: MECHANISM_ONLY_EMISSION_REASON }));
    // A promoção recusa já pelos gates comuns (TR não emitido / marcadores) E o hook do modelo recusa pela referência preliminar.
    expect(promoErr?.message).toMatch(/PRELIMINARY_REFERENCE_NOT_ISSUABLE|EMISSION_TR_NOT_EMITTED/);
    expect(await issuanceHookError(ORG_R1, pid, U[`${ORG_R1}:manager`])).toContain("PRELIMINARY_REFERENCE_NOT_ISSUABLE");
    expect(await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'edital' AND status = 'emitido'", [ORG_R1, pid])).toBe(0);
    expect(await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ? AND stage = 'ISSUANCE'", [ORG_R1])).toBe(0);

    // 4) ALTERAÇÃO posterior da minuta do TR (automação MECHANISM_ONLY) ⇒ minuta do Edital desatualizada; pin antigo recusado.
    const editor = await caller(U[`${ORG_R1}:editor`], ORG_R1);
    const trMech = replaceReviewMarkersForMechanismOnly(tr.content);
    const trV2 = trMech.replaced > 0 ? trMech.content : `${tr.content}\n\nNota técnica sintética da automação de teste (MECHANISM_ONLY).\n`;
    assertNoFictitiousReviewClaim(trV2.slice(tr.content.length > trV2.length ? 0 : tr.content.length), "acréscimo da automação no TR");
    await editor.procurementProcess.saveReviewableDraft({ processId: pid, kind: "tr", content: trV2, expectedContentHash: draftContentHash(tr.content), idempotencyKey: key("tr-edit") });
    const cand2 = (await op.procurementProcess.editalTrDraftCandidate({ processId: pid })) as any;
    expect(cand2).toMatchObject({ documentId: tr.id, revision: 2, contentHash: draftContentHash(trV2) });
    const review2 = (await op.procurementProcess.editalTemplateReviewState({ processId: pid })) as any;
    expect(review2.preliminaryReferences).toEqual([expect.objectContaining({ kind: "TR", revision: 1, stale: true })]);
    expect(review2.revalidation.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: "SOURCE_UNAVAILABLE", path: "preliminary:TR" })]));
    expect((await err(op.procurementProcess.generateNotice({ ...genInput, idempotencyKey: key("old-pin") } as any)))?.message).toContain("PRELIMINARY_PIN_MISMATCH");

    // 5) RECOMPOSIÇÃO com a versão nova da minuta (CAS pelo hash do rascunho visto; histórico preservado).
    const pin2 = { documentId: cand2.documentId, revision: cand2.revision, contentHash: cand2.contentHash };
    const ed2 = (await op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, preliminaryPins: { TR: pin2 }, expectedContentHash: draftContentHash(d1.content), idempotencyKey: key("edital-prelim-2") } as any)) as any;
    expect(ed2.generationManifestId).not.toBe(ed.generationManifestId);
    const d2 = await editalDraft(ORG_R1, pid);
    expect(d2.content).toContain("minuta preliminar, versão 2,");
    // Repetir a MESMA recomposição (mesma minuta exata) ⇒ replay convergente: mesmo M1, nenhum manifesto novo, rascunho intacto.
    const mc2 = await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ?", [ORG_R1]);
    const replay2 = (await op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, preliminaryPins: { TR: pin2 }, expectedContentHash: draftContentHash(d1.content), idempotencyKey: key("replay2") } as any)) as any;
    expect(replay2.generationManifestId).toBe(ed2.generationManifestId);
    expect(await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ?", [ORG_R1])).toBe(mc2);
    expect((await editalDraft(ORG_R1, pid)).content).toBe(d2.content);

    // 6) TR EMITIDO na fixture (promoção real; motivo MECHANISM_ONLY — não é revisão humana).
    const trNow = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND id = ?", [ORG_R1, tr.id]))[0].content;
    const promoted = await mgr.procurementProcess.promoteOfficial({ processId: pid, kind: "tr", idempotencyKey: key("tr-promo"), expectedContentHash: draftContentHash(trNow), reason: MECHANISM_ONLY_EMISSION_REASON });
    expect(promoted.promoted).toBe(true);
    // Sem promoção automática: a minuta do Edital continua referenciando a MINUTA do TR até a pessoa recompor.
    expect((await manifestBody(ORG_R1, ed2.generationManifestId)).preliminaryDocRefs).toHaveLength(1);
    const d2b = await editalDraft(ORG_R1, pid);
    // Com o TR JÁ emitido, a referência preliminar continua impedindo a emissão (hook), mesmo que os demais gates passassem.
    expect((await err(mgr.procurementProcess.promoteOfficial({ processId: pid, kind: "edital", idempotencyKey: key("ed-promo-2"), expectedContentHash: draftContentHash(d2b.content), reason: MECHANISM_ONLY_EMISSION_REASON })))).not.toBeNull();
    expect(await issuanceHookError(ORG_R1, pid, U[`${ORG_R1}:manager`])).toContain("PRELIMINARY_REFERENCE_NOT_ISSUABLE");
    expect(await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'edital' AND status = 'emitido'", [ORG_R1, pid])).toBe(0);

    // 7) RECOMPOSIÇÃO com a referência OFICIAL exata.
    const off = (await op.procurementProcess.editalTrCandidates({ processId: pid })) as any[];
    expect(off).toHaveLength(1);
    const trPin = { documentId: off[0].documentId, version: off[0].version, contentHash: off[0].contentHash };
    const pre2 = (await op.procurementProcess.editalTemplatePreflight({ processId: pid, ...WS, officialPins: { TR: trPin } })) as any;
    expect(pre2.status, JSON.stringify(pre2.issues ?? [])).toBe("READY_FOR_COMPOSITION");
    const ed3 = (await op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, officialPins: { TR: trPin }, expectedContentHash: draftContentHash(d2b.content), idempotencyKey: key("edital-official") } as any)) as any;
    const d3 = await editalDraft(ORG_R1, pid);
    expect(d3.content).toContain("Termo de Referência — versão oficial emitida no processo");
    expect(d3.content).not.toContain("minuta preliminar");
    const body3 = await manifestBody(ORG_R1, ed3.generationManifestId);
    expect(Object.prototype.hasOwnProperty.call(body3, "preliminaryDocRefs")).toBe(false);
    expect(await rows("SELECT document_id, version, content_hash FROM document_composition_references WHERE organization_id = ? AND manifest_id = ?", [ORG_R1, ed3.generationManifestId]))
      .toEqual([expect.objectContaining({ document_id: trPin.documentId, version: trPin.version, content_hash: trPin.contentHash })]);
    const review3 = (await op.procurementProcess.editalTemplateReviewState({ processId: pid })) as any;
    expect(review3.preliminaryReferences).toBeUndefined();
    expect(review3.revalidation.issues.map((i: any) => i.code)).not.toContain("PRELIMINARY_REFERENCE_NOT_ISSUABLE");
    // 8) A emissão agora depende SÓ dos controles comuns (trechos do modelo/marcadores/revisão humana) — a referência preliminar não é mais um deles.
    // Aqui a automação NÃO pratica a revisão humana: a pendência continua (BLOCKED_HUMAN_REVIEW) e a emissão segue recusada pelos controles comuns.
    const promo3 = await err(mgr.procurementProcess.promoteOfficial({ processId: pid, kind: "edital", idempotencyKey: key("ed-promo-3"), expectedContentHash: draftContentHash(d3.content), reason: MECHANISM_ONLY_EMISSION_REASON }));
    if (promo3) expect(promo3.message).not.toContain("PRELIMINARY_REFERENCE_NOT_ISSUABLE");
    const hook3 = await issuanceHookError(ORG_R1, pid, U[`${ORG_R1}:manager`]);
    if (hook3) expect(hook3).not.toContain("PRELIMINARY_REFERENCE_NOT_ISSUABLE");
    const exp3 = await exportEdital(op, ORG_R1, pid, "R1_oficial_recomposto");
    evidence.R1_OFFICIAL_RECOMPOSED = { manifestId: ed3.generationManifestId, composedOutputHash: sha(d3.content), sections: (d3.content.match(/^#{1,2} /gm) ?? []).length,
      annexes: (d3.content.match(/^## ANEXO [IVX]+/gm) ?? []), docx: { sha256: exp3.docx.sha256, bytes: exp3.docx.bytes }, pdf: { sha256: exp3.pdf.sha256, bytes: exp3.pdf.bytes, pages: exp3.pdf.pages },
      emissionAfterRecompose: promo3 ? `BLOCKED_HUMAN_REVIEW (${promo3.message.slice(0, 160)})` : "EMITTED" };

    // Tenant e processo: outro órgão não lê/compõe; minuta do TR de OUTRO processo do mesmo órgão é recusada.
    const x = await caller(U[`${ORG_X}:owner`], ORG_X);
    for (const call of [
      () => x.procurementProcess.editalTrDraftCandidate({ processId: pid }),
      () => x.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, preliminaryPins: { TR: pin2 }, idempotencyKey: key("x") } as any),
    ]) expect((await err(call()))?.code).toBe("NOT_FOUND");
    const other = await processWithTrDraft(ORG_R1, "0005");
    const e = await err(other.op.procurementProcess.generateNotice({ processId: other.pid, object: OBJ, ...WS, preliminaryPins: { TR: pin2 }, idempotencyKey: key("other-proc") } as any));
    expect(e?.message).toMatch(/PRELIMINARY_PIN_NOT_FOUND/);
    // Órgão adversário que conheça o id da minuta: tenant-scoped ⇒ indistinguível de inexistente.
    const xp = await processWithTrDraft(ORG_X, "0006");
    expect((await err(xp.op.procurementProcess.generateNotice({ processId: xp.pid, object: OBJ, ...WS, preliminaryPins: { TR: pin2 }, idempotencyKey: key("x-tenant") } as any)))?.message).toMatch(/PRELIMINARY_PIN_NOT_FOUND|TEMPLATE_/);
  }, 900_000);

  it("P2 — R2 candidata (banco local): minuta do Edital com a minuta do TR e publicação diferida; preenche depois e recompõe", async () => {
    const { op, mgr, pid, h } = await processWithTrDraft(ORG_R2, "0007");
    const cand = (await op.procurementProcess.editalTrDraftCandidate({ processId: pid })) as any;
    const P = { preliminaryPins: { TR: { documentId: cand.documentId, revision: cand.revision, contentHash: cand.contentHash } } };
    await completeProfile(h);
    await setBudgetDisclosure(h);
    await setItemsParticipation(h);
    const { st, typed } = await fillPreparation(h, mgr, P);
    for (const v of ["processo.numeroPregao", "processo.dataAbertura", "processo.horarioAbertura"]) expect(typed, v).not.toContain(v);
    expect(st.metrics.DEFERRED_PUBLICATION).toBeGreaterThan(0);
    const ed = (await op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("r2-prelim") } as any)) as any;
    const d1 = await editalDraft(ORG_R2, pid);
    expect(d1.content).toContain("minuta preliminar, versão 1,");
    expect(d1.content).toContain(PUBLICATION_PLACEHOLDER);
    const body = await manifestBody(ORG_R2, ed.generationManifestId);
    expect(body.deferredPublication.length).toBeGreaterThan(0);
    expect(body.preliminaryDocRefs).toHaveLength(1);
    const exp1 = await exportEdital(op, ORG_R2, pid, "R2_preliminar_diferida");
    expect(exp1.docx.text).toContain(PUBLICATION_PLACEHOLDER);

    // Preenche os dados de publicação depois (mesma rota governada da preparação) e recompõe a minuta (capability da R2).
    const st2 = (await op.procurementProcess.editalTemplatePreparation({ processId: pid, ...WS, ...P })) as any;
    const pubFields = st2.sections.flatMap((s: any) => s.fields.map((f: any) => ({ s, f }))).filter(({ f }: any) => f.name === "processo.numeroPregao");
    expect(pubFields.length).toBe(1);
    const { s: sec, f: fld } = pubFields[0];
    const plan = buildSavePlan(st2, { edits: { [sec.source]: { [fld.path]: toFormValue(fld, "0042") } } as any });
    expect(plan.errors).toEqual({});
    const out = await executeSavePlan(plan.writes, st2.revisions, {
      async write(w: PlannedWrite, expectedRevision: number) {
        const r: any = await mgr.institutionalTemplates.governed.recordCertameConfig({ confirm: true, idempotencyKey: key(w.id), decision: decision(), expectedRevision, catalogVersion: st2.catalogVersion, processId: pid, source: w.source as any, fields: w.fields ?? {} });
        return { revision: r.decision.revision as number };
      },
    }, (e) => isStaleSave((e as any)?.data?.code, e instanceof Error ? e.message : String(e)));
    expect(out.failed, JSON.stringify(out.failed)).toBeNull();
    const ed2 = (await op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, expectedContentHash: draftContentHash(d1.content), idempotencyKey: key("r2-recompose") } as any)) as any;
    expect(ed2.generationManifestId).not.toBe(ed.generationManifestId);
    const d2 = await editalDraft(ORG_R2, pid);
    expect(d2.content).toMatch(/0042\/2026/);
    expect(d2.content).toContain("minuta preliminar, versão 1,");
    const exp2 = await exportEdital(op, ORG_R2, pid, "R2_preliminar_preenchida");
    evidence.R2 = {
      deferred: { manifestId: ed.generationManifestId, composedOutputHash: sha(d1.content), deferredPublication: body.deferredPublication.map((x: any) => x.variable), docx: { sha256: exp1.docx.sha256 }, pdf: { sha256: exp1.pdf.sha256, pages: exp1.pdf.pages } },
      filled: { manifestId: ed2.generationManifestId, composedOutputHash: sha(d2.content), docx: { sha256: exp2.docx.sha256 }, pdf: { sha256: exp2.pdf.sha256, pages: exp2.pdf.pages } },
    };
    // Emissão segue recusada (referência preliminar), qualquer que seja o estado dos dados de publicação.
    expect((await err(mgr.procurementProcess.promoteOfficial({ processId: pid, kind: "edital", idempotencyKey: key("r2-promo"), expectedContentHash: draftContentHash(d2.content), reason: MECHANISM_ONLY_EMISSION_REASON })))?.message).toMatch(/PRELIMINARY_REFERENCE_NOT_ISSUABLE|EMISSION_TR_NOT_EMITTED/);
    expect(await issuanceHookError(ORG_R2, pid, U[`${ORG_R2}:manager`])).toContain("PRELIMINARY_REFERENCE_NOT_ISSUABLE");
  }, 900_000);

  /**
   * PROMPT 14.3.1 — PONTO DE CONSISTÊNCIA da referência preliminar (Frente A) com intercalações DETERMINÍSTICAS sobre os ports REAIS:
   *  - barreira `beforeTx`: roda DEPOIS da validação do pin e da composição e ANTES da transação de persistência (a janela do achado);
   *  - barreira `insideConfirm`: roda DENTRO da transação, com a minuta já travada — prova que a escrita real da minuta espera o commit (e que não há ciclo de locks).
   * As alterações do TR usam o caminho real (`saveReviewableDraft`) com textos MECHANISM_ONLY; estado/linhagem (sem rota de escrita direta)
   * são alterados por SQL de fixture no banco DESCARTÁVEL. Nenhuma revisão humana é simulada.
   */
  it("P3 — 14.3.1: alteração da minuta entre validação e persistência é recusada sem efeitos; lock respeitado; TR devolvido; concorrência e replay", async () => {
    const base = createTemplateCompositionPorts();
    let beforeTx: (() => Promise<void>) | null = null;
    let insideConfirm: (() => Promise<void>) | null = null;
    const barrier: TemplatePorts = {
      ...base,
      transactions: { ...base.transactions, run: async (label, org, corr, fn) => { const hk = beforeTx; beforeTx = null; if (hk) await hk(); return base.transactions.run(label, org, corr, fn); } },
      drafts: {
        ...base.drafts,
        confirmPreliminaryReferences: async (o, sub, refs, tx) => { await base.drafts.confirmPreliminaryReferences!(o, sub, refs, tx); const hk = insideConfirm; insideConfirm = null; if (hk) await hk(); },
      },
    };
    configureTemplateCompositionPorts(barrier);
    try {
      const { op, mgr, pid, h, tr } = await processWithTrDraft(ORG_C, "0005");
      const editor = await caller(U[`${ORG_C}:editor`], ORG_C);
      await completeProfile(h);
      await setBudgetDisclosure(h);
      await setItemsParticipation(h);
      const candOf = async () => (await op.procurementProcess.editalTrDraftCandidate({ processId: pid })) as any;
      const pinOf = (c: any, extra: Record<string, unknown> = {}) => ({ documentId: c.documentId, revision: c.revision, contentHash: c.contentHash, ...extra });
      const trContent = async () => (await rows<{ content: string; status: string; sources: string }>("SELECT content, status, sources FROM generated_documents WHERE organization_id = ? AND id = ?", [ORG_C, tr.id]))[0];
      const saveTr = async (content: string, from: string, tag: string) =>
        editor.procurementProcess.saveReviewableDraft({ processId: pid, kind: "tr", content, expectedContentHash: draftContentHash(from), idempotencyKey: key(tag) });
      const effects = async () => ({
        m1: await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ?", [ORG_C]),
        editalDrafts: await n("SELECT COUNT(*) n FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'edital'", [ORG_C, pid]),
        editalOfficial: await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'edital'", [ORG_C, pid]),
        editalEdits: await n("SELECT COUNT(*) n FROM generated_document_edits WHERE organization_id = ? AND process_id = ? AND kind = 'edital'", [ORG_C, pid]),
      });
      const compose = (pin: Record<string, unknown>, tag: string, extra: Record<string, unknown> = {}) =>
        op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, preliminaryPins: { TR: pin }, idempotencyKey: key(tag), ...extra } as any) as Promise<any>;
      const mech = (n2: number) => `\n\nNota técnica sintética ${n2} da automação de teste (MECHANISM_ONLY).\n`;

      const c1 = await candOf();
      const pin1 = pinOf(c1);
      await fillPreparation(h, mgr, { preliminaryPins: { TR: pin1 } });
      const e0 = await effects();
      const t0 = (await trContent()).content;

      // A) conteúdo alterado entre a validação e a persistência ⇒ recusa; H) nenhum efeito parcial.
      beforeTx = async () => { await saveTr(t0 + mech(1), t0, "c-a"); };
      const ea = await err(compose(pin1, "a"));
      expect(ea?.message).toContain("PRELIMINARY_SOURCE_CHANGED");
      expect(ea?.message).toContain("CONTENT_HASH");
      expect(await effects()).toEqual(e0);

      // B) versão alterada com RETORNO ao mesmo conteúdo (B → C → B): hash igual ao pin, versão diferente ⇒ recusa (não só pelo hash final).
      const c2 = await candOf();
      expect(c2).toMatchObject({ revision: 2, historyState: "VERIFIED" });
      const tB = (await trContent()).content;
      beforeTx = async () => { await saveTr(tB + mech(2), tB, "c-b1"); await saveTr(tB, tB + mech(2), "c-b2"); };
      const eb = await err(compose(pinOf(c2), "b"));
      expect(eb?.message).toContain("PRELIMINARY_SOURCE_CHANGED");
      expect(eb?.message).toContain("REVISION");
      expect(eb?.message).not.toContain("CONTENT_HASH");
      expect(await effects()).toEqual(e0);
      const c4 = await candOf();
      expect(c4).toMatchObject({ revision: 4, contentHash: c2.contentHash });

      // C) estado da minuta muda durante a composição (fixture SQL) ⇒ recusa; restaurado depois.
      beforeTx = async () => { await conn.execute("UPDATE generated_documents SET status = 'em_revisao' WHERE organization_id = ? AND id = ?", [ORG_C, tr.id]); };
      const ec = await err(compose(pinOf(c4), "c"));
      expect(ec?.message).toContain("STATUS");
      await conn.execute("UPDATE generated_documents SET status = 'rascunho' WHERE organization_id = ? AND id = ?", [ORG_C, tr.id]);
      expect(await effects()).toEqual(e0);

      // D) linhagem dos parâmetros estruturados troca com o MESMO texto (fixture SQL no marcador `trparams:`) ⇒ recusa.
      const srcBefore = (await trContent()).sources;
      expect(srcBefore).toMatch(/trparams:[a-f0-9]{64}/);
      beforeTx = async () => {
        await conn.execute("UPDATE generated_documents SET sources = ? WHERE organization_id = ? AND id = ?", [srcBefore.replace(/trparams:[a-f0-9]{64}/, `trparams:${"a".repeat(64)}`), ORG_C, tr.id]);
      };
      const ed = await err(compose(pinOf(c4), "d"));
      expect(ed?.message).toContain("STRUCTURED_PARAMS_LINEAGE");
      await conn.execute("UPDATE generated_documents SET sources = ? WHERE organization_id = ? AND id = ?", [srcBefore, ORG_C, tr.id]);
      expect(await effects()).toEqual(e0);

      // Lock RESPEITADO pelo caminho real de escrita: a edição iniciada DENTRO da transação espera (LOCK WAIT) até o commit da composição.
      let pendingEdit: Promise<unknown> | null = null;
      insideConfirm = async () => {
        pendingEdit = saveTr(tB + mech(3), tB, "c-lock").then((r) => r, (x) => x);
        const deadline = Date.now() + 15_000;
        // condição observável (não um sleep): a escrita real da minuta está parada no lock da linha travada por esta transação.
        while ((await n("SELECT COUNT(*) n FROM performance_schema.data_lock_waits w JOIN performance_schema.data_locks l ON l.ENGINE_LOCK_ID = w.BLOCKING_ENGINE_LOCK_ID WHERE l.OBJECT_NAME = 'generated_documents'")) === 0) {
          if (Date.now() > deadline) throw new Error("a escrita concorrente da minuta não ficou aguardando o lock");
          await new Promise((r) => setTimeout(r, 25));
        }
      };
      const composed = await compose(pinOf(c4), "lock");
      const editResult: any = await pendingEdit;
      expect(editResult instanceof Error ? `${editResult.message.slice(0, 60)} :: ${String((editResult as any).cause?.message ?? (editResult as any).cause?.cause?.message ?? "")}` : "ok").toBe("ok");
      const bodyLock = await manifestBody(ORG_C, composed.generationManifestId);
      expect(bodyLock.preliminaryDocRefs).toEqual([expect.objectContaining({ revision: 4, contentHash: c4.contentHash, structuredParamsDigest: c4.structuredParamsDigest })]);
      // A alteração legítima APÓS o commit é desatualização POSTERIOR (não corrupção retroativa).
      expect(await candOf()).toMatchObject({ revision: 5 });
      expect(((await op.procurementProcess.editalTemplateReviewState({ processId: pid })) as any).preliminaryReferences).toEqual([expect.objectContaining({ revision: 4, stale: true })]);
      const e1 = await effects();
      expect(e1.m1).toBe(e0.m1 + 1);

      // E) duas composições CONCORRENTES com a mesma minuta exata ⇒ no máximo um M1 novo e uma versão técnica nova; nenhuma duplicação.
      const c5 = await candOf();
      const draftBefore = await editalDraft(ORG_C, pid);
      const both = await Promise.allSettled([
        compose(pinOf(c5), "e1", { expectedContentHash: draftContentHash(draftBefore.content) }),
        compose(pinOf(c5), "e2", { expectedContentHash: draftContentHash(draftBefore.content) }),
      ]);
      const okE = both.filter((r): r is PromiseFulfilledResult<any> => r.status === "fulfilled");
      expect(okE.length).toBeGreaterThanOrEqual(1);
      for (const r of both) if (r.status === "rejected") expect(String((r.reason as Error).message)).toMatch(/CONFLICT|mudou/);
      expect(new Set(okE.map((r) => r.value.generationManifestId)).size).toBe(1);
      const e2 = await effects();
      expect(e2.m1).toBe(e1.m1 + 1);
      expect(e2.editalOfficial).toBe(e1.editalOfficial + 1);
      // F/G) resultado incerto (resposta perdida) ⇒ repetir o MESMO comando converge: mesmo M1, nenhuma linha nova.
      const replay = await compose(pinOf(c5), "e1", { expectedContentHash: draftContentHash(draftBefore.content) });
      expect(replay.generationManifestId).toBe(okE[0].value.generationManifestId);
      expect(await effects()).toEqual(e2);

      // N) a minuta passa a DEVOLVIDA depois da composição ⇒ a composição existente indica a mudança de autoridade (desatualizada).
      await conn.execute("UPDATE generated_documents SET status = 'rejeitado' WHERE organization_id = ? AND id = ?", [ORG_C, tr.id]);
      expect(((await op.procurementProcess.editalTemplateReviewState({ processId: pid })) as any).preliminaryReferences).toEqual([expect.objectContaining({ revision: 5, draftStatus: "rascunho", stale: true })]);

      // M) TR DEVOLVIDO para ajustes: sem ciência explícita ⇒ recusa sem efeitos; com ciência ⇒ minuta sinalizada; o TR não muda de estado.
      const cR = await candOf();
      expect(cR).toMatchObject({ revision: 5, draftStatus: "rejeitado" });
      const draftNow = await editalDraft(ORG_C, pid);
      const eNoAck = await err(compose(pinOf(cR), "m-noack", { expectedContentHash: draftContentHash(draftNow.content) }));
      expect(eNoAck?.message).toContain("PRELIMINARY_SOURCE_RETURNED_ACK_REQUIRED");
      expect(await effects()).toEqual(e2);
      const trBeforeAck = await trContent();
      const okAck = await compose(pinOf(cR, { acknowledgeReturnedForAdjustments: true }), "m-ack", { expectedContentHash: draftContentHash(draftNow.content) });
      expect((await editalDraft(ORG_C, pid)).content).toContain("minuta preliminar, versão 5, ainda não emitida oficialmente (devolvida para ajustes).");
      expect((await manifestBody(ORG_C, okAck.generationManifestId)).preliminaryDocRefs).toEqual([expect.objectContaining({ draftStatus: "rejeitado" })]);
      expect(await trContent()).toEqual(trBeforeAck);                 // usar como fonte NÃO altera o TR
      expect(((await op.procurementProcess.editalTemplateReviewState({ processId: pid })) as any).preliminaryReferences).toEqual([expect.objectContaining({ draftStatus: "rejeitado", stale: false })]);
      // O) emissão com referência preliminar segue recusada pelo hook do modelo.
      expect(await issuanceHookError(ORG_C, pid, U[`${ORG_C}:manager`])).toContain("PRELIMINARY_REFERENCE_NOT_ISSUABLE");

      // Q/S) outro tenant e tipo documental incorreto ⇒ NOT_FOUND (nada vaza; o servidor nunca escolhe outra minuta).
      expect((await err(pinPreliminaryDocuments(ORG_X, pid, ["TR"], { TR: pinOf(cR, { acknowledgeReturnedForAdjustments: true }) })))?.message).toMatch(/não encontrada/);
      const etpId = (await rows<{ id: string }>("SELECT id FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'etp'", [ORG_C, pid]))[0].id;
      expect((await err(pinPreliminaryDocuments(ORG_C, pid, ["TR"], { TR: { documentId: etpId, revision: 1, contentHash: cR.contentHash } })))?.message).toMatch(/não encontrada/);
      evidence.P1431_CONCURRENCY = { refusedBeforeCommit: ["CONTENT_HASH", "REVISION(B→C→B)", "STATUS", "STRUCTURED_PARAMS_LINEAGE"], lockWaitObserved: true, concurrentCompositions: both.map((r) => r.status), returnedDraftAckRequired: true };
    } finally {
      configureTemplateCompositionPorts(createTemplateCompositionPorts());
    }
  }, 600_000);
});
