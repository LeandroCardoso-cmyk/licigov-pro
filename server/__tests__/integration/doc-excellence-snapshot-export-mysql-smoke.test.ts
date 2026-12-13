/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * DOC-EXCELLENCE-01 — DOC-EXPORT-01 · DOC-PACK-01 · DOC-TRACE-01 em MySQL real (descartável), tenants SINTÉTICOS próprios, rotas reais.
 *
 * Fixture equivalente à HOM-20 (Edital BLL composto com a MINUTA EXATA do TR; TR alterado depois ⇒ a revisão 1 do TR passa a ser
 * HISTÓRICA). Nada aqui acessa tenant real nem staging; a "edição" do TR é automação MECHANISM_ONLY (não é revisão humana).
 *
 *  S1  snapshot exato (INDIVIDUAL, PDF/DOCX): conteúdo = revisão pedida; marca de minuta; NENHUMA escrita documental (ledger, M1, oficial)
 *  S2  consolidado: o Anexo I recebe o TR da revisão FIXADA no M1 (v1 histórica), nunca o TR vigente (v2)
 *  S3  ZIP: artefatos separados + consolidado + manifest.json + LEIA-ME; hashes do manifesto conferem com os bytes; nomes seguros
 *  S4  DOC-TRACE: nova renderização ⇒ bytes novos (hash binário ≠), mesmo hash de conteúdo e mesma identidade de pacote
 *  S5  adversarial: pin divergente, revisão inexistente, outro tenant, não membro, outro processo, tipo trocado
 *  S6  integridade: conteúdo histórico do TR adulterado ⇒ consolidado recusado; ZIP INCOMPLETO com pendência; individual continua exportável
 *  S7  minuta alterada depois da composição: origem de composição verificada (revisão de origem + changedAfterComposition)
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
import { inflateRawSync } from "node:zlib";
import path from "node:path";
import * as mammoth from "mammoth";
import { runMigrations } from "../../bootstrap";
import { draftContentHash } from "../../domain/generatedDocument";
import { verifyPackageArtifacts } from "../../domain/draftSnapshotPackage";
import { resolveSourcesV2, type SourceReadContext } from "../../services/institutionalTemplates/adapters/canonicalSources";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { confirmCanonicalItemsFromResearch } from "../helpers/canonicalItems";
import { cleanupOrgs, decision, publishBllModel, setFlag, syntheticCnpj } from "../helpers/institutionalTemplatesE2eWorld";
import { completeProfile, fillTrParams, scenarioValueByName, setBudgetDisclosure, setItemsParticipation, type ReuseHarness } from "../helpers/contextReuseHelpers";
import { buildSavePlan, executeSavePlan, isStaleSave, livePendingItems, toFormValue, type PlannedWrite } from "../../../client/src/lib/editalPreparation";
import { replaceReviewMarkersForMechanismOnly } from "../../../scripts/homologation-e2e";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG_A = 996451;
const ORG_X = 996452; // outro órgão (adversário de tenant)
const ORGS = [ORG_A, ORG_X];
const OBJ = "Aquisição de equipamentos de informática (sintético DOC-EXCELLENCE)";
const WS = { modality: "pregao", form: "eletronico", platform: "bll" } as const;
const ITEMS = [
  { description: "Notebook", unit: "un", planned: 10, price: "4.500,00" },
  { description: "Monitor", unit: "un", planned: 15, price: "1.200,00" },
];
const EVIDENCE_DIR = process.env.DOC_EXCELLENCE_EVIDENCE_DIR;
const TR_V2_MARK = "Nota técnica sintética da automação de teste (MECHANISM_ONLY) — revisão 2 do TR.";

let conn: mysql.Connection;
let installedReferenceSet = false;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `dex-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const n = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `dex-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
    correlationId: `corr-dex-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const docxText = async (b: Buffer) => (await mammoth.extractRawText({ buffer: b })).value;
const pdfText = async (b: Buffer) => {
  const { PDFParse } = (await import("pdf-parse")) as unknown as { PDFParse: new (o: { data: Uint8Array; verbosity?: number }) => { getText(): Promise<{ text: string }>; destroy(): Promise<void> } };
  const p = new PDFParse({ data: new Uint8Array(b), verbosity: 0 });
  try { return (await p.getText()).text; } finally { await p.destroy(); }
};
const flat = (s: string) => s.replace(/\s+/g, " ");
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const evidence: Record<string, unknown> = {};
const lastStored = (ext: string) => { const k = [...STORED.keys()].filter((x) => x.endsWith(`.${ext}`)).pop()!; return STORED.get(k)!; };

/** Leitor mínimo de ZIP (diretório central; stored/deflate) — sem dependência nova. */
function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("ZIP sem EOCD");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
    const lstart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(lstart, lstart + csize);
    out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética DEX ${label}`, `dex-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética DEX ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["owner", "manager", "operator", "editor", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`dex-${org}-${role}-${RUN}`, `Sintético ${role}`, `dex-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role === "editor" ? "operator" : role]);
  }
  await publishBllModel(org, 1, key);
}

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

async function fillPreparation(h: ReuseHarness, mgr: any, pins: Record<string, unknown>) {
  for (let round = 1; round <= 8; round++) {
    const st = (await h.proc().editalTemplatePreparation({ processId: h.processId, ...WS, ...pins })) as any;
    const pend = livePendingItems(st, {});
    if (pend.length === 0) return st;
    const edits: Record<string, Record<string, any>> = {};
    for (const { section, field } of pend) (edits[section.source] ??= {})[field.path] = toFormValue(field, scenarioValueByName(field.name));
    const plan = buildSavePlan(st, { edits: edits as any });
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

const draftOf = async (org: number, pid: string, kind: string) =>
  (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [org, pid, kind]))[0];
const writeCounts = async (org: number) => ({
  edits: await n("SELECT COUNT(*) n FROM generated_document_edits WHERE organization_id = ?", [org]),
  manifests: await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ?", [org]),
  official: await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ?", [org]),
  drafts: await n("SELECT COUNT(*) n FROM generated_documents WHERE organization_id = ?", [org]),
});
const save = (name: string, b: Buffer) => { if (EVIDENCE_DIR) { mkdirSync(EVIDENCE_DIR, { recursive: true }); writeFileSync(path.join(EVIDENCE_DIR, name), b); } };

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("DOC-EXCELLENCE-01 — snapshot exato, pacote com anexos e manifesto (MySQL real, tenants sintéticos)", () => {
  let ctx: { op: any; mgr: any; pid: string; tr: any; trV2: string; editalPin: { documentId: string; revision: number; contentHash: string }; edital1: string };

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await n("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'")) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "dex-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG_A, "A");
    await setupOrg(ORG_X, "X");

    // Edital composto com a minuta EXATA do TR v1; depois o TR muda (v2) ⇒ v1 é revisão HISTÓRICA referenciada pelo M1.
    const { op, mgr, pid, h, tr } = await processWithTrDraft(ORG_A, "0101");
    const cand = (await op.procurementProcess.editalTrDraftCandidate({ processId: pid })) as any;
    const P = { preliminaryPins: { TR: { documentId: cand.documentId, revision: cand.revision, contentHash: cand.contentHash } } };
    await completeProfile(h);
    await setBudgetDisclosure(h);
    await setItemsParticipation(h);
    await fillPreparation(h, mgr, P);
    const ed = (await op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("edital") } as any)) as any;
    expect(ed.generationMode).toBe("INSTITUTIONAL_TEMPLATE");
    const edital1 = (await draftOf(ORG_A, pid, "edital")).content;
    expect(edital1).toContain("minuta preliminar, versão 1");
    const editor = await caller(U[`${ORG_A}:editor`], ORG_A);
    const mech = replaceReviewMarkersForMechanismOnly(tr.content);
    const trV2 = `${mech.replaced > 0 ? mech.content : tr.content}\n\n${TR_V2_MARK}\n`;
    await editor.procurementProcess.saveReviewableDraft({ processId: pid, kind: "tr", content: trV2, expectedContentHash: draftContentHash(tr.content), idempotencyKey: key("tr-edit") });
    const editalDraft = await draftOf(ORG_A, pid, "edital");
    ctx = { op, mgr, pid, tr, trV2, edital1, editalPin: { documentId: editalDraft.id, revision: 1, contentHash: draftContentHash(edital1) } };
  }, 900_000);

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
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`dex-%-${RUN}`]).catch(() => {});
    if (installedReferenceSet) for (const t of ["legal_reference_set_events", "legal_value_overrides", "legal_reference_entries", "legal_reference_sets"]) await conn.query(`DELETE FROM ${t}`).catch(() => {});
    await conn.end();
    if (EVIDENCE_DIR) writeFileSync(path.join(EVIDENCE_DIR, "evidence.json"), JSON.stringify(evidence, null, 2));
    // eslint-disable-next-line no-console
    console.log("[DOC-EXCELLENCE EVIDENCE]", JSON.stringify(evidence));
  }, 120_000);

  it("S1 — snapshot exato INDIVIDUAL (TR histórico v1 e Edital v1): conteúdo da revisão pedida, marca de minuta, nenhuma escrita documental", async () => {
    const { op, pid, tr } = ctx;
    const before = await writeCounts(ORG_A);
    const trDraftBefore = (await draftOf(ORG_A, pid, "tr")).content;
    const trPin = { documentId: tr.id, revision: 1, contentHash: draftContentHash(tr.content) };
    for (const fmt of ["pdf", "docx"] as const) {
      const r = (await op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: "tr", pin: trPin, mode: "INDIVIDUAL", formats: [fmt] })) as any;
      expect(r).toMatchObject({ revision: 1, currentRevision: 2, format: fmt, completeness: "COMPLETE" });
      const buf = lastStored(fmt);
      expect(sha(buf)).toBe(r.artifactHash);
      const text = flat(fmt === "pdf" ? await pdfText(buf) : await docxText(buf));
      expect(text).toContain("MINUTA — NÃO EMITIDA OFICIALMENTE");
      expect(text).not.toContain("revisão 2 do TR"); // v1 exata (a v2 tem a nota)
      save(`TR_r1_historica.${fmt}`, buf);
    }
    const ed = (await op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: "edital", pin: ctx.editalPin, mode: "INDIVIDUAL", formats: ["pdf"] })) as any;
    expect(ed.completeness).toBe("COMPLETE");
    const edText = flat(await pdfText(lastStored("pdf")));
    expect(edText).toContain("minuta preliminar, versão 1");
    save("EDITAL_r1_individual.pdf", lastStored("pdf"));
    // Nenhuma escrita documental: ledger, M1, documentos oficiais e rascunhos idênticos; conteúdo vigente intacto.
    expect(await writeCounts(ORG_A)).toEqual(before);
    expect((await draftOf(ORG_A, pid, "tr")).content).toBe(trDraftBefore);
    const audit = await rows<{ details: any }>("SELECT details FROM activity_logs WHERE organizationId = ? AND action = 'draft_snapshot_exported' ORDER BY id DESC LIMIT 1", [ORG_A]);
    const det = typeof audit[0].details === "string" ? JSON.parse(audit[0].details) : audit[0].details;
    expect(det).toMatchObject({ processId: pid, revision: 1, mode: "INDIVIDUAL", artifactHash: ed.artifactHash });
    evidence.S1 = { trRevision1: trPin, editalPin: ctx.editalPin, writesUnchanged: true };
  }, 300_000);

  it("S2 — CONSOLIDATED: o Anexo I recebe o TR da revisão FIXADA no M1 (v1 histórica), nunca o TR vigente (v2)", async () => {
    const { op, pid } = ctx;
    for (const fmt of ["pdf", "docx"] as const) {
      const r = (await op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: "edital", pin: ctx.editalPin, mode: "CONSOLIDATED", formats: [fmt] })) as any;
      expect(r.completeness).toBe("COMPLETE");
      const buf = lastStored(fmt);
      const text = flat(fmt === "pdf" ? await pdfText(buf) : await docxText(buf));
      expect(text).toContain("Conteúdo incorporado integralmente a esta exportação: minuta preliminar, versão 1");
      if (fmt === "docx") expect(text).toContain(draftContentHash(ctx.tr.content)); // linha de integridade (no PDF o hash pode quebrar linha)
      expect(text).not.toContain("revisão 2 do TR");
      expect(text).not.toContain("— minuta preliminar, versão 1, ainda não emitida oficialmente (em elaboração). A versão oficial");
      save(`EDITAL_r1_consolidado.${fmt}`, buf);
      evidence[`S2_${fmt}`] = { sha256: r.artifactHash, bytes: buf.length };
    }
  }, 300_000);

  it("S3/S4 — ZIP com manifesto verificável; nova renderização ⇒ bytes novos, mesma identidade de conteúdo", async () => {
    const { op, pid } = ctx;
    const r1 = (await op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: "edital", pin: ctx.editalPin, mode: "ZIP", formats: ["pdf", "docx"] })) as any;
    const zip1 = lastStored("zip");
    expect(sha(zip1)).toBe(r1.artifactHash);
    const files = unzip(zip1);
    const manifest = JSON.parse(files.get("manifest.json")!.toString("utf8"));
    expect(manifest).toMatchObject({ format: "licigov-doc-package/1", mode: "ZIP", completeness: "COMPLETE", organizationId: ORG_A, condition: "MINUTA — NÃO EMITIDA OFICIALMENTE" });
    expect(manifest.principal).toMatchObject({ kind: "edital", revision: 1, contentSha256: ctx.editalPin.contentHash });
    expect(manifest.principal.composition).toMatchObject({ originRevision: 1, changedAfterComposition: false, platformPackage: { modelKey: "EDITAL_PREGAO_ELETRONICO_BLL", sourceLogicalVersion: "1.0.1-draft", candidate: false } });
    expect(manifest.principal.composition.generationManifestId).toMatch(/^tplm1_/);
    expect(manifest.dependencies).toEqual([expect.objectContaining({ kindLabel: "Termo de Referência", referenceStatus: "PRELIMINARY", revision: 1, availability: "INCLUDED", contentHash: draftContentHash(ctx.tr.content) })]);
    expect(verifyPackageArtifacts(manifest, files)).toEqual([]);
    const roles = manifest.artifacts.map((a: any) => a.role).sort();
    expect(roles).toEqual(["PRINCIPAL", "PRINCIPAL", "PRINCIPAL_CONSOLIDATED", "PRINCIPAL_CONSOLIDATED", "REFERENCED_DOCUMENT", "REFERENCED_DOCUMENT"]);
    for (const name of files.keys()) expect(name, name).toMatch(/^[A-Za-z0-9_.\-]+$/); // nomes seguros (sem diretório/traversal)
    expect(files.get("LEIA-ME.txt")!.toString("utf8")).toContain("COMPLETO");
    save("EDITAL_r1_pacote.zip", zip1);
    // DOC-TRACE: re-renderizar o MESMO snapshot ⇒ identidade de conteúdo e de pacote iguais; bytes do PDF diferentes (metadados de criação).
    await new Promise((r) => setTimeout(r, 1100));
    const r2 = (await op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: "edital", pin: ctx.editalPin, mode: "ZIP", formats: ["pdf", "docx"] })) as any;
    const manifest2 = JSON.parse(unzip(lastStored("zip")).get("manifest.json")!.toString("utf8"));
    expect(r2.packageContentId).toBe(r1.packageContentId);
    const pdfA = manifest.artifacts.find((a: any) => a.role === "PRINCIPAL" && a.format === "pdf");
    const pdfB = manifest2.artifacts.find((a: any) => a.role === "PRINCIPAL" && a.format === "pdf");
    expect(pdfB.renderedFromContentSha256).toBe(pdfA.renderedFromContentSha256);
    evidence.S4_RENDER_IDENTITY = { packageContentId: r1.packageContentId, contentSha256: pdfA.renderedFromContentSha256, pdfSha256_render1: pdfA.sha256, pdfSha256_render2: pdfB.sha256, pdfBytesEqual: pdfA.sha256 === pdfB.sha256 };
    expect(pdfB.sha256).not.toBe(pdfA.sha256);
  }, 300_000);

  it("S5 — adversarial: pin divergente, revisão inexistente, outro tenant, não membro, outro processo, tipo trocado (nunca substitui por latest)", async () => {
    const { op, pid, tr } = ctx;
    const trPin = { documentId: tr.id, revision: 1, contentHash: draftContentHash(tr.content) };
    const base = { processId: pid, kind: "tr" as const, mode: "INDIVIDUAL" as const, formats: ["pdf" as const] };
    expect((await err(op.procurementProcess.exportDraftSnapshot({ ...base, pin: { ...trPin, contentHash: draftContentHash(ctx.trV2) } })))?.code).toBe("CONFLICT");
    expect((await err(op.procurementProcess.exportDraftSnapshot({ ...base, pin: { ...trPin, revision: 9 } })))?.code).toBe("NOT_FOUND");
    expect((await err(op.procurementProcess.exportDraftSnapshot({ ...base, kind: "edital", pin: trPin })))?.code).toBe("NOT_FOUND");
    const x = await caller(U[`${ORG_X}:owner`], ORG_X);
    expect((await err(x.procurementProcess.exportDraftSnapshot({ ...base, pin: trPin })))?.code).toBe("NOT_FOUND");
    // Mesmo órgão, outro processo: o id da minuta de outro processo é recusado.
    const other = await processWithTrDraft(ORG_A, "0102");
    expect((await err(other.op.procurementProcess.exportDraftSnapshot({ ...base, processId: other.pid, pin: trPin })))?.code).toBe("NOT_FOUND");
    // Não membro do órgão: sem acesso.
    const outsider = await caller(U[`${ORG_X}:viewer`], ORG_A);
    expect((await err(outsider.procurementProcess.exportDraftSnapshot({ ...base, pin: trPin })))?.code).toMatch(/FORBIDDEN|UNAUTHORIZED|NOT_FOUND/);
    // Viewer do órgão: leitura permitida — paridade com a exportação existente (não amplia nem restringe acesso).
    const viewer = await caller(U[`${ORG_A}:viewer`], ORG_A);
    expect((await viewer.procurementProcess.exportDraftSnapshot({ ...base, pin: trPin }) as any).revision).toBe(1);
  }, 600_000);

  it("S6 — integridade: conteúdo histórico do TR adulterado ⇒ consolidado recusado, ZIP INCOMPLETO, individual exportável com pendência", async () => {
    const { op, pid, tr } = ctx;
    // Adulteração SÓ no banco descartável e tenant sintético (simula corrupção de armazenamento).
    const [edit] = await rows<{ id: number; previous_content: string }>("SELECT id, previous_content FROM generated_document_edits WHERE organization_id = ? AND generated_document_id = ? AND previous_content_hash <> '' ORDER BY id LIMIT 1", [ORG_A, tr.id]);
    await conn.execute("UPDATE generated_document_edits SET previous_content = ? WHERE id = ?", [`${edit.previous_content} adulterado`, edit.id]);
    try {
      const trPin = { documentId: tr.id, revision: 1, contentHash: draftContentHash(tr.content) };
      const e = await err(op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: "tr", pin: trPin, mode: "INDIVIDUAL", formats: ["pdf"] }));
      expect(e?.code).toBe("PRECONDITION_FAILED");
      expect(e?.message).toContain("SNAPSHOT_INTEGRITY_FAILURE");
      const c = await err(op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: "edital", pin: ctx.editalPin, mode: "CONSOLIDATED", formats: ["pdf"] }));
      expect(c?.message).toContain("PACKAGE_INCOMPLETE");
      const z = (await op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: "edital", pin: ctx.editalPin, mode: "ZIP", formats: ["pdf"] })) as any;
      expect(z.completeness).toBe("INCOMPLETE");
      expect(z.pendingDependencies.join(" ")).toContain("INTEGRITY_FAILURE");
      const files = unzip(lastStored("zip"));
      const manifest = JSON.parse(files.get("manifest.json")!.toString("utf8"));
      expect(manifest.artifacts.map((a: any) => a.role)).toEqual(["PRINCIPAL"]); // nada do TR adulterado entra; nenhum consolidado
      expect(files.get("LEIA-ME.txt")!.toString("utf8")).toContain("INCOMPLETO");
      const ind = (await op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: "edital", pin: ctx.editalPin, mode: "INDIVIDUAL", formats: ["pdf"] })) as any;
      expect(ind.completeness).toBe("INCOMPLETE");
      evidence.S6 = { consolidated: "REFUSED", zip: "INCOMPLETE", individual: "EXPORTED_WITH_PENDING" };
    } finally {
      await conn.execute("UPDATE generated_document_edits SET previous_content = ? WHERE id = ?", [edit.previous_content, edit.id]);
    }
  }, 300_000);

  it("S7 — Edital alterado depois da composição: revisão 2 exporta com origem de composição verificada (r1) e referências do M1 de origem", async () => {
    const { pid } = ctx;
    const editor = await caller(U[`${ORG_A}:editor`], ORG_A);
    const cur = await draftOf(ORG_A, pid, "edital");
    const v2 = `${cur.content}\n\nParágrafo sintético acrescentado pela automação de teste (MECHANISM_ONLY).\n`;
    await editor.procurementProcess.saveReviewableDraft({ processId: pid, kind: "edital", content: v2, expectedContentHash: draftContentHash(cur.content), idempotencyKey: key("ed-edit") });
    const z = (await ctx.op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: "edital", pin: { documentId: cur.id, revision: 2, contentHash: draftContentHash(v2) }, mode: "ZIP", formats: ["pdf"] })) as any;
    const manifest = JSON.parse(unzip(lastStored("zip")).get("manifest.json")!.toString("utf8"));
    expect(z).toMatchObject({ revision: 2, currentRevision: 2, completeness: "COMPLETE" });
    expect(manifest.principal.composition).toMatchObject({ originRevision: 1, changedAfterComposition: true });
    expect(manifest.dependencies[0]).toMatchObject({ revision: 1, availability: "INCLUDED" });
    // A revisão 1 continua exportável exatamente (histórica) com o mesmo hash.
    const r1 = (await ctx.op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: "edital", pin: ctx.editalPin, mode: "INDIVIDUAL", formats: ["docx"] })) as any;
    expect(r1).toMatchObject({ revision: 1, currentRevision: 2 });
    evidence.S7 = { originRevision: 1, changedAfterComposition: true };
  }, 300_000);

  it("S9 — alvos de exportação (tela): pins exatos por revisão, histórica identificada, referências, nenhuma escrita; outro órgão não enxerga", async () => {
    const before = await writeCounts(ORG_A);
    const { targets } = (await ctx.op.procurementProcess.draftExportTargets({ processId: ctx.pid })) as any;
    const tr = targets.find((t: any) => t.kind === "tr");
    const ed = targets.find((t: any) => t.kind === "edital");
    expect(tr.currentRevision).toBeGreaterThanOrEqual(2);
    const trR1 = tr.revisions.find((r: any) => r.revision === 1);
    expect(trR1).toMatchObject({ isCurrent: false, contentAvailable: true });
    expect(trR1.contentHash).toBe(ctx.tr.contentHash ?? trR1.contentHash);
    const edCur = ed.revisions.find((r: any) => r.isCurrent);
    expect(edCur.referenceCount).toBeGreaterThanOrEqual(1);
    expect(ed.revisions.find((r: any) => r.revision === 1).contentHash).toBe(ctx.editalPin.contentHash);
    // O pin devolvido pela tela é aceito exatamente pela exportação.
    const r = (await ctx.op.procurementProcess.exportDraftSnapshot({ processId: ctx.pid, kind: "tr", pin: { documentId: tr.documentId, revision: 1, contentHash: trR1.contentHash }, mode: "INDIVIDUAL", formats: ["docx"] })) as any;
    expect(r).toMatchObject({ revision: 1 });
    const after = await writeCounts(ORG_A);
    expect(after).toEqual(before);
    const xop = await caller(U[`${ORG_X}:operator`], ORG_X);
    await expect(xop.procurementProcess.draftExportTargets({ processId: ctx.pid })).rejects.toMatchObject({ code: "NOT_FOUND" });
  }, 120_000);

  it("S8 — fonte PRICE_RESEARCH: quadro da pesquisa a partir dos Itens canônicos + preço governado; tenant isolado; sujeito contrato/parecer recusado", async () => {
    const catalog = { format: "tpl-catalog/2", version: "dex-price/1", vars: [
      { name: "pesquisa.quadro", type: "table", source: "PRICE_RESEARCH", path: "quadroPesquisaPrecos", required: false, renderable: true, columns: [] },
    ] } as unknown as SourceReadContext["catalog"];
    const before = await writeCounts(ORG_A);
    const rc = { organizationId: ORG_A, processId: ctx.pid, catalog, asOfDate: "2026-12-13" } as SourceReadContext;
    const out = await resolveSourcesV2(rc, ["PRICE_RESEARCH"]);
    const quadro = (out.PRICE_RESEARCH?.data as { quadroPesquisaPrecos?: Array<Record<string, unknown>> } | undefined)?.quadroPesquisaPrecos ?? [];
    expect(quadro).toHaveLength(ITEMS.length);
    for (const row of quadro) {
      expect(["REFERENCIA_GOVERNADA", "PENDENTE"]).toContain(row.situacaoPreco); // orçamento público (setBudgetDisclosure)
      if (row.situacaoPreco === "REFERENCIA_GOVERNADA") expect(Number(row.precoReferenciaUnitario)).toBeGreaterThan(0);
      else expect(row.precoReferenciaUnitario).toBeUndefined();
    }
    expect(await writeCounts(ORG_A)).toEqual(before); // leitura pura
    await expect(resolveSourcesV2({ ...rc, organizationId: ORG_X }, ["PRICE_RESEARCH"])).rejects.toMatchObject({ source: "PRICE_RESEARCH" });
    for (const s of ["CONTRACT", "LEGAL_OPINION"] as const) await expect(resolveSourcesV2(rc, [s])).rejects.toMatchObject({ reason: "SUBJECT_NOT_SUPPORTED" });
    evidence.S8 = { rows: quadro.length, situacoes: quadro.map((r) => r.situacaoPreco) };
  }, 120_000);
});
