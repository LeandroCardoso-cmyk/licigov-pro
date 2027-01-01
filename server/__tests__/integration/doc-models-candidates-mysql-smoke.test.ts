/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * DOC-MODELS — pacotes CANDIDATOS curados compostos pelo motor compartilhado em MySQL real (descartável), tenant SINTÉTICO, rotas reais.
 *
 * Para cada candidato com consumidor de composição ancorado no processo:
 *   C1  publicação/vínculo do candidato SÓ no banco descartável (mecanismo de teste — não é promoção, não é revisão jurídica)
 *   C2  campos humanos registrados pela rota governada (`governed.recordProcessFields`) — valores sintéticos por tipo
 *   C3  composição pela rota real `institutionalTemplates.compose.generate` → rascunho + M1 + versão `gerado`
 *   C4  conteúdo: sem `{{ }}`, sem notas do sistema, projeções canônicas e identidade do órgão presentes; campos LIFECYCLE "a preencher"
 *   C5  replay idempotente (mesmo M1, sem nova versão) e exportação exata da minuta (DOCX/PDF) pela rota de exportação
 *   C6  isolamento: outro órgão não compõe nem exporta o processo
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import * as mammoth from "mammoth";
import { runMigrations } from "../../bootstrap";
import { neutralizePesquisaPending } from "../helpers/neutralizePendingText";
import { registerSyntheticAddendumDispensa, todaySaoPaulo } from "../helpers/addendumLegalControl";
import { draftContentHash } from "../../domain/generatedDocument";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts, getTemplateCompositionPorts } from "../../services/institutionalTemplates/portsRegistry";
import { createTemplateIssuanceHook, inspectTemplateReview } from "../../services/institutionalTemplates/templateCompositionService";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { isCanonicalProjection } from "../../domain/institutionalTemplates/canonicalProjectionPolicy";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { MODEL_PACKAGES, type ModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { cleanupOrgs, decision, governedFieldsFor, instrumentFieldsFor, seedCanonicalItems, publishCandidateModel, seedCandidateGoverned, seedExtraProcess, setFlag, E2E_SCENARIO, syntheticCnpj, U_MANAGER } from "../helpers/institutionalTemplatesE2eWorld";
import { createAddendum, createApostille, createFromProcurement } from "../../services/contractService";
import { computeLineageId } from "../../domain/officialDocument";
import { displayLateBoundForDraft } from "../../domain/institutionalTemplates/lifecycleLateBound";
import { requestInstitutionalReview } from "../../services/institutionalRequestService";
import { openWorkspaceFromRequest } from "../../services/legalOpinionWorkspaceService";
import { createDirectProcurementWorkspace } from "../../domain/directProcurementWorkspace";
import { createDirectProcurementWorkspaceWithInitialEvent } from "../../db/directProcurement";
import { recordContextAssertions } from "../../services/canonicalContextService";
import { sampleValue } from "../helpers/institutionalTemplatesBllHarness";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG_A = 996461;
const ORG_X = 996462;
const ORGS = [ORG_A, ORG_X];
const OBJ = "Aquisição de material de expediente (sintético DOC-MODELS)";
const UNIT = "Secretaria Municipal Sintética de Administração";

/**
 * Os mestres remetem a itens condicionais fora da condição do próprio item (achados registrados nos READMEs dos pacotes): 17.1.8 no
 * Pregão Compras.gov, 9.1.1 no Pregão Presencial e 14.1 com inversão de fases. O motor falha FECHADO (`XREF_TARGET_NOT_RENDERED`);
 * o cenário sintético mantém os alvos renderizados — nunca suprime a remissão.
 */
/** Cenário coerente com a Concorrência (bem especial; garantia de proposta no teto legal; protocolo antecipado antes da sessão). */
const CONCORRENCIA_OK = { "processo.naturezaObjeto": "bem especial", "habilitacao.percentualGarantiaProposta": 1, "processo.dataFimRecebimentoPropostas": "2026-11-04" } as const;
const XREF_SAFE = { "decisao.aceitaRegistroCadastral": true, "decisao.protocoloAntecipado": true, "decisao.inversaoFases": false } as const;

/** Candidatos com consumidor de composição ancorado no processo (tipo oficial do Document Engine) e o tipo oficial composto. */
const COMPOSABLE: ReadonlyArray<{ slug: string; documentType: "dfd" | "etp" | "tr" | "edital"; decisions: Record<string, unknown> }> = [
  { slug: "dfd", documentType: "dfd", decisions: { "decisao.situacaoPca": "previsto", "decisao.dfdEstimativaValor": false, "decisao.dfdContratacoesVinculadas": false } },
];

let conn: mysql.Connection;
let installedReferenceSet = false;
let seq = 0;
// Revisão ORG_SCOPE corrente do órgão sintético (CAS): avança a cada teste que registra campos do órgão.
let orgRev = 0;
const U: Record<string, number> = {};
const key = (p: string) => `dmc-${p}-${RUN}-${++seq}`.slice(0, 120);
/**
 * OPERATIONAL-CLOSURE-01 Frente A — natureza do objeto GOVERNADA do processo (campo humano `processo.naturezaObjeto`, declarado no
 * catálogo do DFD). Os modelos de contrato coexistem por natureza: a geração deriva o vínculo SÓ deste registro. Devolve a próxima revisão.
 */
async function recordNature(mgr: any, processId: string, naturezaObjeto: string, expectedRevision: number): Promise<number> {
  const dfd = MODEL_PACKAGES.find((x) => x.slug === "dfd" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
  const fields = governedFieldsFor("PROCESS", { ...E2E_SCENARIO, "processo.naturezaObjeto": naturezaObjeto }, dfd.catalog as any);
  delete fields.numeroProcesso; delete fields.ano;
  await mgr.institutionalTemplates.governed.recordProcessFields({ processId, source: "PROCESS", catalogVersion: dfd.catalog.version, fields, expectedRevision, confirm: true, idempotencyKey: key(`nat-${naturezaObjeto}`), decision: decision() } as any);
  return expectedRevision + 1;
}
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const n = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `dmc-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
    correlationId: `corr-dmc-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}

async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética DMC ${label}`, `dmc-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética DMC ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`dmc-${org}-${role}-${RUN}`, `Sintético ${role}`, `dmc-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}

/** Valores humanos SINTÉTICOS da fonte PROCESS (exceto projeções canônicas e número/ano, cuja autoridade é o próprio processo). */
function humanProcessFields(pkg: ModelPackage, decisions: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const v of pkg.catalog.vars as readonly VariableDef2[]) {
    if (v.source !== "PROCESS" || isCanonicalProjection(v.name) || v.path === "numeroProcesso" || v.path === "ano") continue;
    out[v.path] = Object.prototype.hasOwnProperty.call(decisions, v.name) ? decisions[v.name] : sampleValue(v);
  }
  return out;
}

const docxText = async (b: Buffer) => (await mammoth.extractRawText({ buffer: b })).value;

useGlobalFixtureLock("legal_reference");

/** OPERATIONAL-CLOSURE-01 (Frente D) — citação em linha no formato versionado `version_hash` dos candidatos: "versão N (SHA-256 <12 hex>)". */
const cite = (p: { version: number; contentHash: string }): string => `versão ${p.version} (SHA-256 ${p.contentHash.slice(0, 12)})`;

/**
 * OPERATIONAL-CLOSURE-01 (Frente D) — artefatos sintéticos por macrogrupo para inspeção HUMANA (DOCX + PDF + manifesto, pelo MESMO
 * exportador exato). Só com DOC_MODELS_ARTIFACT_DIR (fora do repositório): na CI nada é exportado a mais.
 */
const ARTIFACT_INDEX: Record<string, string> = {};
/**
 * MODEL-COMPLETION-BATCH-02 — paridade DOCX × PDF × minuta em TODOS os modelos compostos (não só com DOC_MODELS_ARTIFACT_DIR):
 * a exportação exata (rota real, pin por conteúdo) é feita nos dois formatos e cada trecho amostrado da minuta persistida precisa
 * aparecer no DOCX e no PDF, ambos marcados como MINUTA e sem marcador de template. Evidência MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
const PARITY_LOG: Array<{ label: string; docx: number; pdf: number; sampled: number }> = [];
const normText = (s: string) => s.normalize("NFD").replace(/\p{M}+/gu, "").replace(/[*_#>`|\\]/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
const pdfTextOf = async (b: Buffer) => {
  const { PDFParse } = (await import("pdf-parse")) as unknown as { PDFParse: new (o: { data: Uint8Array; verbosity?: number }) => { getText(): Promise<{ text: string }>; destroy(): Promise<void> } };
  const p = new PDFParse({ data: new Uint8Array(b), verbosity: 0 });
  try { return (await p.getText()).text; } finally { await p.destroy(); }
};
async function assertExportParity(label: string, processId: string, kind: string, documentId: string, subjectKind?: "direta"): Promise<void> {
  const opr = await caller(U[`${ORG_A}:operator`], ORG_A);
  const t = ((await opr.procurementProcess.draftExportTargets({ processId, ...(subjectKind ? { subjectKind } : {}) } as any)) as any).targets.find((x: any) => x.documentId === documentId);
  expect(t, `${label}: alvo de exportação`).toBeTruthy();
  const d = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE id = ?", [documentId]))[0];
  const pin = { documentId, revision: t.currentRevision ?? 1, contentHash: draftContentHash(d.content) };
  const out: Record<"docx" | "pdf", string> = { docx: "", pdf: "" };
  for (const fmt of ["docx", "pdf"] as const) {
    const ex = (await opr.procurementProcess.exportDraftSnapshot({ processId, ...(subjectKind ? { subjectKind } : {}), kind, pin, mode: "INDIVIDUAL", formats: [fmt] } as any)) as any;
    const buf = STORED.get(String(ex.url).replace(/^memory:\/\//, ""))!;
    expect(buf, `${label}: artefato ${fmt}`).toBeTruthy();
    if (fmt === "pdf") expect(buf.subarray(0, 5).toString("latin1"), `${label}: assinatura PDF`).toBe("%PDF-");
    const raw = fmt === "pdf" ? await pdfTextOf(buf) : await docxText(buf);
    expect(raw, `${label} ${fmt}: placeholder {{ }} ou nota do sistema`).not.toMatch(/\{\{|\}\}|SYSTEM NOTE|NÃO EXPORTAR|\[\[SYSTEM_LATE_BOUND/i);
    out[fmt] = normText(raw);
    expect(out[fmt], `${label} ${fmt}: marca de minuta`).toContain("minuta");
      }
  const lines = displayLateBoundForDraft(d.content).split("\n").map((l) => l.trim()).map((l) => l.replace(/^(?:\d+(?:\.\d+)*[.)]?|[a-z][.)]|[-*•])\s+/i, "")).filter((l) => l.length >= 28 && l.length <= 140 && !l.startsWith("|") && !/^[-*]{3,}$/.test(l));
  const step = Math.max(1, Math.floor(lines.length / 24));
  const sample = lines.filter((_, i) => i % step === 0).map(normText).filter((x) => x.length >= 20).slice(0, 24);
  expect(sample.length, `${label}: amostra mínima da minuta`).toBeGreaterThanOrEqual(5);
  const miss = (fmt: "docx" | "pdf") => sample.filter((x) => !out[fmt].includes(x));
  expect(miss("docx"), `${label}: trechos ausentes no DOCX`).toEqual([]);
  expect(miss("pdf"), `${label}: trechos ausentes no PDF`).toEqual([]);
  PARITY_LOG.push({ label, docx: sample.length - miss("docx").length, pdf: sample.length - miss("pdf").length, sampled: sample.length });
}
async function exportArtifact(label: string, processId: string, kind: string, documentId: string, subjectKind?: "direta"): Promise<void> {
  await assertExportParity(label, processId, kind, documentId, subjectKind);
  if (!process.env.DOC_MODELS_ARTIFACT_DIR) return;
  const opr = await caller(U[`${ORG_A}:operator`], ORG_A);
  const t = ((await opr.procurementProcess.draftExportTargets({ processId, ...(subjectKind ? { subjectKind } : {}) } as any)) as any).targets.find((x: any) => x.documentId === documentId);
  const d = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE id = ?", [documentId]))[0];
  const ex = (await opr.procurementProcess.exportDraftSnapshot({ processId, ...(subjectKind ? { subjectKind } : {}), kind, pin: { documentId, revision: t?.currentRevision ?? 1, contentHash: draftContentHash(d.content) }, mode: "ZIP", formats: ["docx", "pdf"] } as any)) as any;
  ARTIFACT_INDEX[label] = String(ex.url).replace(/^memory:\/\//, "");
}
const draftIdOf = async (processId: string, kind: string): Promise<string> => (await rows<{ id: string }>("SELECT id FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ? ORDER BY id LIMIT 1", [ORG_A, processId, kind]))[0].id;

describe.skipIf(!DB)("DOC-MODELS — candidatos curados compostos pelo motor compartilhado (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await n("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'")) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "dmc-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG_A, "A");
    await setupOrg(ORG_X, "X");
  }, 120_000);

  afterAll(async () => {
    // Inspeção técnica dos artefatos (CA-07): só com DOC_MODELS_ARTIFACT_DIR definido, fora do repositório. Dados 100% sintéticos.
    const dir = process.env.DOC_MODELS_ARTIFACT_DIR;
    if (dir) {
      const fs = await import("node:fs");
      fs.mkdirSync(dir, { recursive: true });
      for (const [k, v] of STORED) fs.writeFileSync(`${dir}/${k.replace(/[^\w.-]+/g, "_")}`, v);
      fs.writeFileSync(`${dir}/artifact-index.json`, JSON.stringify(Object.fromEntries(Object.entries(ARTIFACT_INDEX).map(([l, k]) => [l, k.replace(/[^\w.-]+/g, "_")])), null, 1));
    }
    if (!conn) return;
    await cleanupOrgs(conn, ORGS);
    if (installedReferenceSet) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'dmc-synthetic'").catch(() => undefined);
    await conn.end();
  });

  for (const target of COMPOSABLE) {
    it(`${target.slug}: publica (descartável), registra campos humanos, compõe, reproduz e exporta — sem placeholders nem notas`, async () => {
      const pkg = MODEL_PACKAGES.find((p) => p.slug === target.slug && !(p.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && p.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
      expect(pkg, target.slug).toBeTruthy();
      const { catalogVersion } = await publishCandidateModel(ORG_A, target.slug, key);   // C1

      const op = await caller(U[`${ORG_A}:operator`], ORG_A);
      const mgr = await caller(U[`${ORG_A}:manager`], ORG_A);
      const { process } = await op.procurementProcess.createProcess({ processNumber: `${String(++seq).padStart(4, "0")}/2026`, object: OBJ, startOption: "iniciar_pesquisa", modality: "pregao", requestingUnit: UNIT });
      const pid = process.id as string;

      // C2 — registro governado (decisão humana sintética; MECHANISM_ONLY).
      await mgr.institutionalTemplates.governed.recordProcessFields({
        processId: pid, source: "PROCESS", catalogVersion, fields: humanProcessFields(pkg, target.decisions), expectedRevision: 0,
        confirm: true, idempotencyKey: key("fields"), decision: decision({ reason: "Registro sintético de teste (MECHANISM_ONLY)." }),
      } as any);

      // C3 — composição pela rota real.
      const input = { processId: pid, documentKind: pkg.documentKind as any, documentType: target.documentType, scope: { ...pkg.declaredScope }, title: `${pkg.displayName} (sintético)` };
      const gen = (await mgr.institutionalTemplates.compose.generate(input as any)) as any;
      expect(gen.replayed).toBe(false);
      const draft = (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, pid, target.documentType]))[0];
      expect(draft?.id).toBe(gen.generatedDocumentId);

      // C4 — conteúdo.
      const text = draft.content;
      expect(text).not.toMatch(/\{\{|\}\}/);
      expect(text).not.toMatch(/SYSTEM NOTE|NÃO EXPORTAR/);
      expect(text).toContain(OBJ);
      expect(text).toContain("| Órgão | Município Sintético |");
      expect(text).toContain(UNIT);
      expect(text).toMatch(/Nº a preencher\/2026/);
      expect(text).not.toMatch(/Moreira Sales/i);
      const m1 = await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ? AND id = ?", [ORG_A, gen.generationManifestId]);
      expect(m1).toBe(1);

      // C5 — replay idempotente e exportação exata.
      const before = await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ?", [ORG_A]);
      const again = (await mgr.institutionalTemplates.compose.generate(input as any)) as any;
      expect(again.replayed).toBe(true);
      expect(again.generationManifestId).toBe(gen.generationManifestId);
      expect(await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ?", [ORG_A])).toBe(before);
      const pin = { documentId: draft.id, revision: 1, contentHash: draftContentHash(draft.content) };
      const exp = (await op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: target.documentType, pin, mode: "INDIVIDUAL", formats: ["docx"] } as any)) as any;
      const stored = STORED.get(String(exp.url).replace(/^memory:\/\//, ""))!;
      expect(stored, "artefato DOCX armazenado").toBeTruthy();
      const body = await docxText(stored);
      expect(body).toContain(OBJ);
      expect(body).not.toMatch(/\{\{/);
      await exportArtifact(`A-licitacao/01-${target.slug}`, pid, target.documentType, draft.id);

      // C6 — outro órgão.
      const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
      expect((await err(xmgr.institutionalTemplates.compose.generate(input as any)))?.code).toBe("NOT_FOUND");

      // MODEL-COMPLETION-BATCH-02 — caminhos negativos comuns à família (mesmo motor; um exemplar basta): RBAC e pin divergente (o CAS de recomposição tem cobertura própria no smoke templates-fast).
      const viewer = await caller(U[`${ORG_A}:viewer`], ORG_A);
      expect((await err(viewer.institutionalTemplates.compose.generate(input as any)))?.code).toBe("FORBIDDEN");
      const badPin = await err(op.procurementProcess.exportDraftSnapshot({ processId: pid, kind: target.documentType, pin: { ...pin, contentHash: "f".repeat(64) }, mode: "INDIVIDUAL", formats: ["pdf"] } as any));
      expect(badPin?.code).toBeTruthy();
      expect(badPin?.code).not.toBe("INTERNAL_SERVER_ERROR");   // recusa tipada, nunca falha genérica; pin divergente nunca vira "o último"
      const after = await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, pid, target.documentType]);
      expect(after).toHaveLength(1);
      expect(draftContentHash(after[0].content)).toBe(pin.contentHash);   // nada regravado
    }, 180_000);
  }
  it("cadeia Pesquisa → ETP → TR/PB → Edital: compõe e emite pelo motor compartilhado com citação exata do documento oficial", async () => {
    const pkg = MODEL_PACKAGES.find((p) => p.slug === "pesquisa-precos" && !(p.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && p.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    await publishCandidateModel(ORG_A, pkg.slug, key);
    // Emissor/registrador sintético (ctx do mundo E2E) é membro real e ativo do órgão.
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1", [ORG_A, U_MANAGER]);
    const w = await seedExtraProcess(ORG_A, `dmc-pesq-${RUN}`, 11);
    let revs = await seedCandidateGoverned(w, pkg.catalog as any, { tag: `pesq-${RUN}`, orgRevision: orgRev });

    const mgr = await caller(U[`${ORG_A}:manager`], ORG_A);
    const input = { processId: w.processId, documentKind: "pesquisa_precos", documentType: "pesquisa_precos", scope: {}, title: "Relatório de Pesquisa de Preços (sintético)" };
    const gen = (await mgr.institutionalTemplates.compose.generate(input as any)) as any;
    const draft = (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'pesquisa_precos'", [ORG_A, w.processId]))[0];
    expect(draft?.id).toBe(gen.generatedDocumentId);
    const text = draft.content;
    expect(text).not.toMatch(/\{\{|\}\}/);
    expect(text).not.toMatch(/SYSTEM NOTE|NÃO EXPORTAR/);
    expect(text).toContain("Papel sulfite A4 75g");            // quadro dos itens canônicos (ITEMS)
    expect(text).toMatch(/30\/09\/2026/);                       // data-base do orçamento (BUDGET, decisão registrada na origem)
    expect(text).not.toMatch(/Moreira Sales/i);
    expect((await mgr.institutionalTemplates.compose.generate(input as any) as any).replayed).toBe(true);
    const pin = { documentId: draft.id, revision: 1, contentHash: draftContentHash(draft.content) };
    const op = await caller(U[`${ORG_A}:operator`], ORG_A);
    const exp = (await op.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "pesquisa_precos", pin, mode: "INDIVIDUAL", formats: ["docx"] } as any)) as any;
    const body = await docxText(STORED.get(String(exp.url).replace(/^memory:\/\//, ""))!);
    expect(body).toContain("Papel sulfite A4 75g");
    await exportArtifact("A-licitacao/01b-pesquisa-precos", w.processId, "pesquisa_precos", draft.id);
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    expect((await err(xmgr.institutionalTemplates.compose.generate(input as any)))?.code).toBe("NOT_FOUND");

    // CADEIA — emissão oficial da Pesquisa (mesmo pipeline do DFD/ETP/TR: versão imutável `emitido`; MECHANISM_ONLY) e citação EXATA
    // dela no ETP; ETP emitido citado no TR e no Projeto Básico. Sem pin ⇒ falha fechada (o servidor nunca escolhe "o último").
    const emit = async (kind: string) => {
      const d = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, w.processId, kind]))[0];
      const r = (await mgr.procurementProcess.promoteOfficial({ processId: w.processId, kind, idempotencyKey: key(`emit-${kind}`), expectedContentHash: draftContentHash(await neutralizePesquisaPending(mgr, { processId: w.processId, kind, content: d.content, idempotencyKey: key(`edit-${kind}`) })), reason: "Versão preparatória sintética (MECHANISM_ONLY)." } as any)) as any;
      return { documentId: r.officialDocument.id as string, version: r.officialDocument.version as number, contentHash: r.officialDocument.contentHash as string };
    };
    const published = new Set<string>();
    const compose = async (slug: string, kind: string, pins?: Record<string, unknown>, scenario?: Record<string, unknown>) => {
      const p = MODEL_PACKAGES.find((x) => x.slug === slug && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
      if (!published.has(slug)) {
        published.add(slug);
        await publishCandidateModel(ORG_A, slug, key);
        revs = await seedCandidateGoverned(w, p.catalog as any, { tag: `${slug}-${RUN}`, ...revs, ...(scenario ? { scenario } : {}) });
      }
      const inp = { processId: w.processId, documentKind: kind, documentType: kind, scope: {}, title: `${p.displayName} (sintético)`, ...(pins ? { officialPins: pins } : {}) };
      // LICIGOV-FAST-UX-01 — minuta já composta (ex.: com lacuna de referência) é recomposta com o pino escolhido, por CAS do hash visto.
      const gen = async () => {
        const existing = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, w.processId, kind]))[0];
        return mgr.institutionalTemplates.compose.generate({ ...inp, ...(existing ? { recompose: { expectedContentHash: draftContentHash(existing.content) } } : {}) } as any) as Promise<any>;
      };
      return { inp, gen };
    };
    const contentOf = async (kind: string) => (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, w.processId, kind]))[0].content;

    const pesquisaPin = await emit("pesquisa_precos");
    // LICIGOV-FAST-UX-01 — sem a Pesquisa oficial a MINUTA do ETP compõe com lacuna explícita (nenhuma versão presumida); a emissão exige o pino exato.
    await (await compose("etp", "etp")).gen();
    expect(await contentOf("etp")).toMatch(/\[REVISAR: referência ao .*nenhuma versão foi presumida\]/);
    await (await compose("etp", "etp", { PESQUISA: pesquisaPin })).gen();
    const etpText = await contentOf("etp");
    expect(etpText).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    // Pin EXATO. Auditoria OPERATIONAL-CLOSURE-01 (P2): o texto do ETP diz só "no documento" ⇒ a citação mantém o TÍTULO (formato histórico).
    expect(etpText).toContain(`no documento Relatório de Pesquisa de Preços (sintético), versão ${pesquisaPin.version}`);
    expect(etpText).not.toContain(cite(pesquisaPin));
    expect(etpText).toContain("Papel sulfite A4 75g");
    await exportArtifact("A-licitacao/02-etp", w.processId, "etp", await draftIdOf(w.processId, "etp"));
    const etpPin = await emit("etp");
    await (await compose("tr-bens-servicos", "tr", { ETP: etpPin, PESQUISA: pesquisaPin })).gen();
    await exportArtifact("A-licitacao/03-tr", w.processId, "tr", await draftIdOf(w.processId, "tr"));
    const trText = await contentOf("tr");
    expect(trText).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    expect(trText).toContain(`Estudo Técnico Preliminar ${cite(etpPin)}`);
    // Edital candidato (Pregão Eletrônico — Compras.gov.br): docRef do TR EMITIDO, aplicabilidade pelo escopo declarado.
    const trPin = await emit("tr");
    // MODEL-PORTFOLIO-READINESS-03 — Projeto Básico é de ENGENHARIA: com a natureza "bem comum" do processo a composição é recusada pela regra
    // governada ANTES de compor (nada gravado); só com a natureza de obra REGISTRADA (decisão sintética) o modelo compõe.
    const pb = await compose("projeto-basico", "projeto_basico", { ETP: etpPin });
    const pbRows = () => n("SELECT COUNT(*) n FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'projeto_basico'", [ORG_A, w.processId]);
    expect((await err(pb.gen()))?.message).toMatch(/MODEL_RULE_VIOLATED/);
    expect(await pbRows()).toBe(0);
    revs = { ...revs, processRevision: await recordNature(mgr, w.processId, "obra", revs.processRevision) };
    await pb.gen();
    const pbText = await contentOf("projeto_basico");
    expect(pbText).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    expect(pbText).toContain(cite(etpPin));
    await exportArtifact("A-licitacao/03b-projeto-basico", w.processId, "projeto_basico", await draftIdOf(w.processId, "projeto_basico"));
    // A cadeia segue com o objeto original do processo sintético (bem comum), registrado de novo pela mesma rota governada.
    revs = { ...revs, processRevision: await recordNature(mgr, w.processId, "bem comum", revs.processRevision) };

    // Cenário coerente com as REGRAS governadas do Edital (datas em ordem, faixas legais) — o mesmo do piloto BLL.
    const ed = await compose("edital-pregao-eletronico-comprasgov", "edital", { TR: trPin, ETP: etpPin, PESQUISA: pesquisaPin },
      { ...E2E_SCENARIO, ...XREF_SAFE });
    (ed.inp as any).scope = { modality: "pregao", form: "eletronica", platform: "compras-gov" };
    await ed.gen();
    const edText = await contentOf("edital");
    expect(edText).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    expect(edText).toContain(`Termo de Referência`);
    await exportArtifact("A-licitacao/04-edital-pregao-eletronico-comprasgov", w.processId, "edital", await draftIdOf(w.processId, "edital"));

    // Demais editais candidatos: o MESMO processo e as MESMAS fontes; a aplicabilidade (modalidade/forma/plataforma) escolhe o modelo.
    for (const [slug, scope] of [
      ["edital-pregao-presencial", { modality: "pregao", form: "presencial" }],
      ["edital-concorrencia-eletronica-bll", { modality: "concorrencia", form: "eletronica", platform: "bll" }],
      ["edital-concorrencia-eletronica-comprasgov", { modality: "concorrencia", form: "eletronica", platform: "compras-gov" }],
      ["edital-concorrencia-presencial", { modality: "concorrencia", form: "presencial" }],
    ] as const) {
      const concorrencia = scope.modality === "concorrencia";
      const e = await compose(slug, "edital", { TR: trPin, ETP: etpPin, PESQUISA: pesquisaPin },
        { ...E2E_SCENARIO, ...XREF_SAFE, ...(concorrencia && slug !== "edital-concorrencia-eletronica-bll" ? CONCORRENCIA_OK : {}) });
      (e.inp as any).scope = scope;
      // Banco DESCARTÁVEL: o rascunho do modelo anterior é retirado para que o próximo modelo componha do zero (o motor nunca sobrescreve).
      await conn.execute("DELETE FROM generated_document_edits WHERE organization_id = ? AND process_id = ? AND kind = 'edital'", [ORG_A, w.processId]);
      await conn.execute("DELETE FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'edital'", [ORG_A, w.processId]);
      if (concorrencia && slug === "edital-concorrencia-eletronica-bll") {
        // Regra governada do modelo: Concorrência não serve a bem comum (art. 6º, XXXVIII/XLI) — recusa ANTES de compor, nada gravado.
        expect((await err(e.gen()))?.message).toMatch(/MODEL_RULE_VIOLATED/);
        // Decisão humana sintética coerente com a modalidade: bem especial, garantia de proposta no teto de 1% (art. 58).
        revs = await seedCandidateGoverned(w, MODEL_PACKAGES.find((x) => x.slug === slug && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!.catalog as any, {
          tag: `${slug}-esp-${RUN}`, ...revs,
          scenario: { ...E2E_SCENARIO, ...XREF_SAFE, "processo.naturezaObjeto": "bem especial", "habilitacao.percentualGarantiaProposta": 1 },
        });
      }
      const g = await e.gen().catch((x: any) => { throw new Error(`${slug}: ${x?.message}`); });
      expect(g.replayed, slug).toBe(false);
      const t = await contentOf("edital");
      expect(t, slug).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
      expect(t, slug).not.toMatch(/Moreira Sales/i);
      await exportArtifact(`A-licitacao/04-${slug}`, w.processId, "edital", await draftIdOf(w.processId, "edital"));
    }
    orgRev = revs.orgRevision;
  }, 240_000);

  it("Frente C — contrato e parecer como sujeitos documentais PINADOS: dados da própria linha + campos governados do sujeito", async () => {
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1", [ORG_A, U_MANAGER]);
    const w = await seedExtraProcess(ORG_A, `dmc-ctr-${RUN}`, 23);
    const other = await seedExtraProcess(ORG_A, `dmc-ctr2-${RUN}`, 29);
    const mgr = await caller(U[`${ORG_A}:manager`], ORG_A);
    const ctr = MODEL_PACKAGES.find((x) => x.slug === "contrato-aquisicao-bens" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    await publishCandidateModel(ORG_A, ctr.slug, key);
    const revs = await seedCandidateGoverned(w, ctr.catalog as any, { tag: `ctr-${RUN}`, orgRevision: orgRev, scenario: { ...E2E_SCENARIO } });
    orgRev = revs.orgRevision;
    const input = (subjects?: Record<string, string>) => ({ processId: w.processId, documentKind: "contrato", documentType: "contrato", scope: {}, title: "Minuta de contrato (sintética)", ...(subjects ? { subjects } : {}) });

    // Frente A — vínculos por natureza do objeto: sem a natureza GOVERNADA do processo, nenhum modelo é escolhido (falha fechada);
    // a natureza informada pelo cliente nunca prevalece sobre a registrada.
    expect((await err(mgr.institutionalTemplates.compose.generate(input() as any)))?.message).toMatch(/OBJECT_NATURE_NOT_CONFIRMED/);
    let revsCur = { ...revs, processRevision: await recordNature(mgr, w.processId, "bem comum", revs.processRevision) };
    const mismatch = await err(mgr.institutionalTemplates.compose.generate({ ...input(), scope: { nature: "servicos" } } as any));
    expect(mismatch?.code).toBe("CONFLICT");
    expect(mismatch?.message).toMatch(/OBJECT_NATURE_MISMATCH/);

    // Sem o contrato EXATO ⇒ falha fechada (o servidor nunca escolhe "o último contrato").
    expect((await err(mgr.institutionalTemplates.compose.generate(input() as any)))?.message).toMatch(/SUBJECT_PIN_REQUIRED/);

    // Contrato REAL do processo (serviço existente: nascimento a partir do Processo Licitatório) — dados sintéticos.
    const ws = await createFromProcurement({ organizationId: ORG_A, processId: w.processId, contractNumber: `${String(Date.now() % 100000).padStart(5, "0")}/2026`, contractor: "Fornecedora Sintética Ltda", value: 4567.89, correlationId: `dmc-ctr-${RUN}` });
    const wsOther = await createFromProcurement({ organizationId: ORG_A, processId: other.processId, contractNumber: `${String((Date.now() + 7) % 100000).padStart(5, "0")}/2026`, contractor: "Outra Sintética Ltda", value: 10, correlationId: `dmc-ctr2-${RUN}` });
    expect((await err(mgr.institutionalTemplates.compose.generate(input({ contractId: wsOther.id }) as any)))?.message).toMatch(/SUBJECT_NOT_LINKED/);
    expect((await err(mgr.institutionalTemplates.compose.generate(input({ contractId: "ctr_inexistente" }) as any)))?.message).toMatch(/SUBJECT_NOT_FOUND/);

    // Campos governados do CONTRATO (sujeito próprio); número/contratado/valor vêm da LINHA do contrato e são recusados como escrita humana.
    const contractFields = governedFieldsFor("CONTRACT", {}, ctr.catalog as any);
    expect(Object.keys(contractFields)).not.toContain("numero");
    const refused = await err(mgr.institutionalTemplates.governed.recordContractFields({ contractId: ws.id, source: "CONTRACT", catalogVersion: ctr.catalog.version, fields: { ...contractFields, valorTotal: 1 }, expectedRevision: 0, confirm: true, idempotencyKey: key("ctr-bad"), decision: decision() } as any));
    expect(refused?.code).toBe("BAD_REQUEST");
    await mgr.institutionalTemplates.governed.recordContractFields({ contractId: ws.id, source: "CONTRACT", catalogVersion: ctr.catalog.version, fields: contractFields, expectedRevision: 0, confirm: true, idempotencyKey: key("ctr-ok"), decision: decision() } as any);
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    expect((await err(xmgr.institutionalTemplates.governed.recordContractFields({ contractId: ws.id, source: "CONTRACT", catalogVersion: ctr.catalog.version, fields: contractFields, expectedRevision: 0, confirm: true, idempotencyKey: key("ctr-x"), decision: decision() } as any)))?.code).toBe("NOT_FOUND");

    const gen = (await mgr.institutionalTemplates.compose.generate(input({ contractId: ws.id }) as any)) as any;
    const text = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'contrato'", [ORG_A, w.processId]))[0].content;
    expect(text).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    expect(text).toContain("Fornecedora Sintética Ltda");                 // contratado = linha do contrato
    expect(text).toContain("4.567,89");                                    // valor = linha do contrato (centavos exatos)
    await exportArtifact("C-contratos/contrato-aquisicao-bens", w.processId, "contrato", await draftIdOf(w.processId, "contrato"));
    expect(text).not.toMatch(/Moreira Sales/i);
    expect((await mgr.institutionalTemplates.compose.generate(input({ contractId: ws.id }) as any) as any).replayed).toBe(true);
    // Frente E — exportação EXATA da minuta do contrato pelo MESMO renderer institucional (DOCX + PDF, pacote ZIP com manifesto).
    const ctrDraft = (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'contrato'", [ORG_A, w.processId]))[0];
    const opr = await caller(U[`${ORG_A}:operator`], ORG_A);
    const ctrExp = (await opr.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "contrato", pin: { documentId: ctrDraft.id, revision: 1, contentHash: draftContentHash(ctrDraft.content) }, mode: "ZIP", formats: ["docx", "pdf"] } as any)) as any;
    const zip = STORED.get(String(ctrExp.url).replace(/^memory:\/\//, ""))!;
    expect(zip.subarray(0, 2).toString("latin1")).toBe("PK");
    expect(((await opr.procurementProcess.draftExportTargets({ processId: w.processId } as any)) as any).targets.map((t: any) => t.kind)).toEqual(expect.arrayContaining(["contrato"]));
    // A instrução da Direta não se exporta como documento de Processo Licitatório (tipo × sujeito).
    expect((await err(opr.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "instrucao_direta", pin: { documentId: ctrDraft.id, revision: 1, contentHash: draftContentHash(ctrDraft.content) }, mode: "INDIVIDUAL", formats: ["docx"] } as any)))?.code).toBe("BAD_REQUEST");
    expect(gen.generationManifestId).toBeTruthy();

    // PARECER — pedido institucional real ao domínio Parecer Jurídico e recebimento pelo procurador (workspace real; MECHANISM_ONLY).
    const par = MODEL_PACKAGES.find((x) => x.slug === "parecer-juridico" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    await publishCandidateModel(ORG_A, par.slug, key);
    revsCur = await seedCandidateGoverned(w, par.catalog as any, { tag: `par-${RUN}`, ...revsCur, orgRevision: orgRev, scenario: { ...E2E_SCENARIO } });
    orgRev = revsCur.orgRevision;
    const rq = await requestInstitutionalReview({ organizationId: ORG_A, sourceDomain: "processo_licitatorio", destinationDomain: "parecer_juridico", requestType: "LEGAL_OPINION_INITIAL", referenceProcessId: w.processId, title: "Parecer sintético", requestedBy: U[`${ORG_A}:operator`], correlationId: `dmc-par-${RUN}` } as any);
    const op = await openWorkspaceFromRequest({ requestId: rq.request.id, organizationId: ORG_A, lawyerId: U[`${ORG_A}:manager`], correlationId: `dmc-par-ws-${RUN}` });
    await mgr.institutionalTemplates.governed.recordLegalOpinionFields({ legalOpinionId: op.id, source: "LEGAL_OPINION", catalogVersion: par.catalog.version, fields: governedFieldsFor("LEGAL_OPINION", {}, par.catalog as any), expectedRevision: 0, confirm: true, idempotencyKey: key("par-ok"), decision: decision() } as any);
    const pin = { processId: w.processId, documentKind: "parecer", documentType: "parecer_inicial", scope: {}, title: "Parecer jurídico (sintético)" };
    expect((await err(mgr.institutionalTemplates.compose.generate(pin as any)))?.message).toMatch(/SUBJECT_PIN_REQUIRED/);
    await mgr.institutionalTemplates.compose.generate({ ...pin, subjects: { legalOpinionId: op.id } } as any);
    const parText = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'parecer_inicial'", [ORG_A, w.processId]))[0].content;
    expect(parText).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    expect(parText).not.toMatch(/Moreira Sales/i);
    await exportArtifact("D-parecer/parecer-juridico", w.processId, "parecer_inicial", await draftIdOf(w.processId, "parecer_inicial"));
    // Demais modelos do macrogrupo contratual sobre o MESMO contrato real pinado (um rascunho por processo e tipo: o rascunho
    // `contrato` anterior é descartado no banco descartável antes do próximo modelo do mesmo tipo).
    const others: Array<[string, string, string]> = [["contrato-obras-engenharia", "contrato", "contrato"], ["contrato-prestacao-servicos", "contrato", "contrato"], ["termo-aditivo", "aditivo", "aditivo"], ["termo-apostilamento", "apostilamento", "apostilamento"], ["termo-extincao-contratual", "extincao", "rescisao"]];
    const composedOthers: string[] = [];
    // CONTRACTUAL-CLOSURE-01 (Frente B) — VÁRIOS aditivos e apostilamentos do MESMO contrato, criados pelos MESMOS comandos do Contract
    // Workspace (sequência alocada sob lock, idempotência). Fixture do banco DESCARTÁVEL: o contrato é posto em vigência por UPDATE — a
    // ativação real da minuta continua decisão humana/jurídica pendente (nada aqui a simula como ato).
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE organization_id = ? AND id = ?", [ORG_A, ws.id]);
    const cmd = { organizationId: ORG_A, contractId: ws.id, actorUserId: U[`${ORG_A}:manager`] };
    const ad1 = (await createAddendum({ ...cmd, addendumType: "prazo", justification: "Justificativa sintética 1", newTerm: "12 meses", correlationId: `dmc-ad1-${RUN}`, idempotencyKey: key("ad1") })).addendum;
    const ad2 = (await createAddendum({ ...cmd, addendumType: "valor", justification: "Justificativa sintética 2", newValue: 100, correlationId: `dmc-ad2-${RUN}`, idempotencyKey: key("ad2") })).addendum;
    const ap1 = await createApostille({ ...cmd, kind: "reajuste", description: "Registro sintético 1", correlationId: `dmc-ap1-${RUN}`, idempotencyKey: key("ap1") });
    const ap2 = await createApostille({ ...cmd, kind: "reajuste", description: "Registro sintético 2", correlationId: `dmc-ap2-${RUN}`, idempotencyKey: key("ap2") });
    expect([ad1.sequence, ad2.sequence, ap1.sequence, ap2.sequence]).toEqual([1, 2, 1, 2]);
    const CONTRACT_ROW_PATHS = ["numero", "ano", "contratado.razaoSocial", "valorTotal"] as const;   // vêm da linha do contrato
    const TERM_PINS: Record<string, Array<{ pin: Record<string, string>; key: string }>> = {
      aditivo: [{ pin: { addendumId: ad1.id }, key: `addendum:${ad1.id}` }, { pin: { addendumId: ad2.id }, key: `addendum:${ad2.id}` }],
      apostilamento: [{ pin: { apostilleId: ap1.id }, key: `apostille:${ap1.id}` }, { pin: { apostilleId: ap2.id }, key: `apostille:${ap2.id}` }],
    };
    const NATURE_OF: Record<string, string> = { "contrato-obras-engenharia": "obra", "contrato-prestacao-servicos": "serviço comum" };
    let ctrRev = 1;
    let parRev = 1;   // idem para o parecer   // revisão CAS do registro governado do contrato (1 após o primeiro registro acima)
    const frenteC = async () => {
      // CONTRACTUAL-CLOSURE-01 (Frente C) — ponte minuta composta → termo do PRÓPRIO aditivo (pin exato; mesma revalidação da emissão).
      const adDrafts = await rows<{ id: string; content: string; sources: unknown }>("SELECT id, content, sources FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'aditivo'", [ORG_A, w.processId]);
      const draftOf = (a: { id: string }) => adDrafts.find((d) => JSON.stringify(d.sources).includes(`addendum:${a.id}`))!;
      const d1a = draftOf(ad1);
      const d2a = draftOf(ad2);
      const adopt = (over: Record<string, unknown> = {}) => mgr.contractWorkspace.adoptComposedAddendumTerm({
        contractId: ws.id, addendumId: ad1.id, generatedDocumentId: d1a.id, contentHash: draftContentHash(d1a.content), idempotencyKey: key(`adopt-${JSON.stringify(over).length}-${Math.random()}`), ...over,
      } as any);
      const lineageOf = async (a: { id: string }) => rows<{ version: number; metadata: unknown }>("SELECT version, metadata FROM official_documents WHERE tenant_id = ? AND lineage_id = ? ORDER BY version",
        [ORG_A, computeLineageId({ tenantId: ORG_A, businessDomain: "contratos", documentType: "aditivo", origin: ws.id, instrumentId: a.id })]);
      const before1 = await lineageOf(ad1);
      expect(before1.length).toBeGreaterThanOrEqual(1);                                   // termo gerado na criação do aditivo (fluxo existente)
      // Minuta de OUTRO aditivo, hash divergente (versão livre/posterior), operador sem papel e outro órgão ⇒ recusados, nada gravado.
      expect((await err(adopt({ generatedDocumentId: d2a.id, contentHash: draftContentHash(d2a.content) })))?.message).toMatch(/COMPOSED_TERM_SUBJECT_MISMATCH/);
      expect((await err(adopt({ contentHash: "0".repeat(64) })))?.message).toMatch(/COMPOSED_TERM_STALE/);
      expect((await err(adopt({ addendumId: ad2.id })))?.message).toMatch(/COMPOSED_TERM_SUBJECT_MISMATCH/);
      expect((await err((await caller(U[`${ORG_A}:operator`], ORG_A)).contractWorkspace.adoptComposedAddendumTerm({ contractId: ws.id, addendumId: ad1.id, generatedDocumentId: d1a.id, contentHash: draftContentHash(d1a.content), idempotencyKey: key("adopt-op") } as any)))?.code).toBe("FORBIDDEN");
      expect((await err((await caller(U[`${ORG_X}:manager`], ORG_X)).contractWorkspace.adoptComposedAddendumTerm({ contractId: ws.id, addendumId: ad1.id, generatedDocumentId: d1a.id, contentHash: draftContentHash(d1a.content), idempotencyKey: key("adopt-x") } as any)))?.code).toBe("NOT_FOUND");
      // Pin exato e revalidação STRICT aprovados: nova versão "gerado" na linhagem do PRÓPRIO aditivo (não é formalização nem assinatura).
      const okKey = key("adopt-ok");
      const adopted = (await adopt({ idempotencyKey: okKey })) as any;
      expect(adopted.replayed).toBe(false);
      const after = await lineageOf(ad1);
      expect(after.length).toBe(before1.length + 1);
      expect(adopted.termDocument.version).toBe(after.at(-1)!.version);
      const meta = JSON.stringify(after.at(-1)!.metadata);
      expect(meta).toContain(d1a.id);                                                    // proveniência: rascunho + hash + M1/M2
      expect(meta).toContain(draftContentHash(d1a.content));
      expect(meta).toContain(adopted.issuanceManifestId);
      expect((await lineageOf(ad2)).length).toBe(1);                                     // o outro aditivo não é tocado
      // Replay da mesma chave e nova tentativa com a mesma minuta: nenhuma versão nova.
      expect(((await adopt({ idempotencyKey: okKey })) as any).replayed).toBe(true);
      expect(((await adopt({ idempotencyKey: key("adopt-again") })) as any).resumed).toBe(true);
      expect((await lineageOf(ad1)).length).toBe(after.length);
      // A formalização (fluxo PRÓPRIO, inalterado) recai sobre a versão adotada. MECHANISM_ONLY — banco descartável; não é assinatura real.
      // CONTRACTUAL-OPERATIONAL-FINAL-01 (ACT-D06) — o aditivo de prazo também exige controle jurídico: dispensa SINTÉTICA sobre a versão adotada.
      await registerSyntheticAddendumDispensa({ organizationId: ORG_A, contractId: ws.id, addendumId: ad1.id, actorUserId: U[`${ORG_A}:manager`], tag: "dmc" });
      const f = (await mgr.contractWorkspace.formalizeAddendum({ contractId: ws.id, addendumId: ad1.id, signedOn: todaySaoPaulo(), formalizationReference: "Referência sintética (MECHANISM_ONLY)", idempotencyKey: key("formalize-ad1") } as any)) as any;
      expect(f.termDocument).toEqual({ id: adopted.termDocument.id, version: adopted.termDocument.version });
      // Termo formalizado é congelado: nenhuma adoção posterior.
      expect((await err(adopt({ idempotencyKey: key("adopt-frozen") })))?.message).toMatch(/COMPOSED_TERM_FROZEN/);
      return { adopt, d2a, lineageOf };
    };
    let adoption: Awaited<ReturnType<typeof frenteC>> | undefined;
    for (const [slug, kind, type] of others) {
      const pkgO = MODEL_PACKAGES.find((x) => x.slug === slug && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"));
      expect(pkgO, slug).toBeTruthy();
      // Frente A — bens/obras/serviços COEXISTEM como vínculos `contrato` distintos (dimensão natureza do objeto): nenhum vínculo é
      // desativado; o modelo é escolhido pela natureza GOVERNADA do processo (decisão humana registrada, aqui alterada no banco descartável).
      if (!(await rows("SELECT id FROM institutional_template_identities WHERE organization_id = ? AND slug = ?", [ORG_A, slug])).length) await publishCandidateModel(ORG_A, slug, key);
      const r = await seedCandidateGoverned(w, pkgO!.catalog as any, { tag: `${slug}-${RUN}`, orgRevision: orgRev, processRevision: revsCur.processRevision, scenario: { ...E2E_SCENARIO } });
      orgRev = r.orgRevision; revsCur = r;
      if (NATURE_OF[slug]) revsCur = { ...revsCur, processRevision: await recordNature(mgr, w.processId, NATURE_OF[slug], revsCur.processRevision) };
      const cFields = governedFieldsFor("CONTRACT", {}, pkgO!.catalog as any);
      // Termos: os dados do contratado (fatos do contrato pós-homologação, não declaração de revisão) são informados pelo campo governado
      // do CONTRATO (CAS) — sem eles o termo carrega [REVISAR] e a adoção (Frente C) é bloqueada, corretamente.
      if (TERM_PINS[type]) {
        for (const v of (pkgO!.catalog as { vars: readonly VariableDef2[] }).vars) {
          if (v.source === "CONTRACT" && v.name.startsWith("pos.") && !(CONTRACT_ROW_PATHS as readonly string[]).includes(v.path)) cFields[v.path] = v.path === "contratado.cnpj" ? syntheticCnpj(ORG_A + 7) : sampleValue(v);
        }
      }
      const lFields = governedFieldsFor("LEGAL_OPINION", {}, pkgO!.catalog as any);
      if (Object.keys(lFields).length) {
        await mgr.institutionalTemplates.governed.recordLegalOpinionFields({ legalOpinionId: op.id, source: "LEGAL_OPINION", catalogVersion: pkgO!.catalog.version, fields: lFields, expectedRevision: parRev++, confirm: true, idempotencyKey: key(`par-${slug}`), decision: decision() } as any);
      }
      if (Object.keys(cFields).length) {
        await mgr.institutionalTemplates.governed.recordContractFields({ contractId: ws.id, source: "CONTRACT", catalogVersion: pkgO!.catalog.version, fields: cFields, expectedRevision: ctrRev++, confirm: true, idempotencyKey: key(`ctr-${slug}`), decision: decision() } as any);
      }
      // CONTRACTUAL-READINESS-01 (Frente A) — fatos de CADA termo no registro do PRÓPRIO instrumento (nunca no do processo).
      for (const [i, term] of (TERM_PINS[type] ?? []).entries()) {
        await mgr.institutionalTemplates.governed.recordInstrumentFields({ contractId: ws.id, ...term.pin, source: "PROCESS", catalogVersion: pkgO!.catalog.version, fields: instrumentFieldsFor(type === "aditivo" ? "aditivo" : "apostilamento", {}, pkgO!.catalog as any), expectedRevision: 0, confirm: true, idempotencyKey: key(`inst-${slug}-${i}`), decision: decision() } as any);
      }
      // Banco DESCARTÁVEL: o rascunho por sujeito tem id determinístico — o histórico de revisões do rascunho retirado sai junto (senão
      // a exportação exata recusaria corretamente o histórico como INCONSISTENT).
      await conn.execute("DELETE FROM generated_document_edits WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, w.processId, type]);
      await conn.execute("DELETE FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, w.processId, type]);
      const terms = TERM_PINS[type];
      const base = { processId: w.processId, documentKind: kind, documentType: type, scope: {}, title: `${pkgO!.displayName} (sintético)` };
      if (terms) {
        // Termo sem o instrumento EXATO ⇒ falha fechada (o servidor nunca escolhe "o último aditivo").
        expect((await err(mgr.institutionalTemplates.compose.generate({ ...base, subjects: { contractId: ws.id, legalOpinionId: op.id } } as any)))?.message, slug).toMatch(/SUBJECT_PIN_REQUIRED/);
      }
      for (const term of terms ?? [{ pin: {}, key: "" }]) {
        await mgr.institutionalTemplates.compose.generate({ ...base, subjects: { contractId: ws.id, legalOpinionId: op.id, ...term.pin } } as any)
          .catch((x: any) => { throw new Error(`${slug}: ${x?.message}`); });
      }
      const docs = await rows<{ id: string; content: string; sources: unknown }>("SELECT id, content, sources FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ? ORDER BY id", [ORG_A, w.processId, type]);
      expect(docs, slug).toHaveLength(terms?.length ?? 1);                           // um rascunho POR termo
      for (const d of docs) {
        expect(d.content, slug).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
        expect(d.content, slug).toContain("Fornecedora Sintética Ltda");
      }
      if (terms) {
        for (const [i, term] of terms.entries()) {
          const d = docs.find((x) => JSON.stringify(x.sources).includes(`sujeito:contract:${ws.id}:${term.key}`));
          expect(d, `${slug} ${term.key}`).toBeTruthy();
          const m1 = await getTemplateCompositionPorts().manifests.findGenerationManifestForDraft(ORG_A, d!.id);
          expect(m1?.subjects).toEqual({ contractId: ws.id, legalOpinionId: op.id, ...term.pin });
          await exportArtifact(`C-contratos/${slug}-${i + 1}`, w.processId, type, d!.id);
        }
        // Replay por termo: nenhum rascunho novo.
        const again = (await mgr.institutionalTemplates.compose.generate({ ...base, subjects: { contractId: ws.id, legalOpinionId: op.id, ...terms[0].pin } } as any)) as any;
        expect(again.replayed, slug).toBe(true);
        // Linhagens oficiais distintas por termo (instrumento = contrato + termo).
        const lin = await rows<{ lineage_id: string }>("SELECT DISTINCT lineage_id FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = ? AND status = 'gerado'", [ORG_A, w.processId, type]);
        expect(lin, slug).toHaveLength(2);
      } else {
        await exportArtifact(`C-contratos/${slug}`, w.processId, type, docs[0].id);
      }
      if (type === "aditivo") adoption = await frenteC();           // logo após a composição: as fontes ainda são as da minuta
      composedOthers.push(slug);
    }
    expect(composedOthers).toHaveLength(5);
    // Fonte alterada DEPOIS da composição (os campos governados do contrato foram regravados pelos modelos seguintes): a minuta do aditivo 2
    // não é adotada — a revalidação recompõe com as fontes atuais e bloqueia (nunca adota texto que as fontes já não sustentam).
    const drifted = await err(adoption!.adopt({ addendumId: ad2.id, generatedDocumentId: adoption!.d2a.id, contentHash: draftContentHash(adoption!.d2a.content) }));
    expect(drifted?.message).toMatch(/TEMPLATE_ISSUANCE_BLOCKED/);
    expect((await adoption!.lineageOf(ad2)).length).toBe(1);
    // Pins incoerentes são RECUSADOS (nunca ignorados): termo de outro contrato, termo em tipo que não o usa, aditivo + apostilamento.
    const termBase = { processId: w.processId, documentKind: "aditivo", documentType: "aditivo", scope: {}, title: "Termo aditivo (sintético)" };
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE organization_id = ? AND id = ?", [ORG_A, wsOther.id]);
    const ad3 = (await createAddendum({ organizationId: ORG_A, contractId: wsOther.id, actorUserId: U[`${ORG_A}:manager`], addendumType: "prazo", justification: "Outro contrato", newTerm: "6 meses", correlationId: `dmc-ad3-${RUN}`, idempotencyKey: key("ad3") })).addendum;
    expect((await err(mgr.institutionalTemplates.compose.generate({ ...termBase, subjects: { contractId: ws.id, legalOpinionId: op.id, addendumId: ad3.id } } as any)))?.message).toMatch(/SUBJECT_NOT_FOUND/);
    expect((await err(mgr.institutionalTemplates.compose.generate({ ...termBase, subjects: { contractId: ws.id, legalOpinionId: op.id, addendumId: "adt_inexistente" } } as any)))?.message).toMatch(/SUBJECT_NOT_FOUND/);
    expect((await err(mgr.institutionalTemplates.compose.generate({ ...termBase, subjects: { contractId: ws.id, legalOpinionId: op.id, apostilleId: ap1.id } } as any)))?.message).toMatch(/SUBJECT_PIN_NOT_APPLICABLE/);
    expect((await err(mgr.institutionalTemplates.compose.generate({ ...termBase, subjects: { contractId: ws.id, legalOpinionId: op.id, addendumId: ad1.id, apostilleId: ap1.id } } as any)))?.message).toMatch(/SUBJECT_PIN_NOT_APPLICABLE/);
    expect((await err(mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "contrato", documentType: "contrato", scope: {}, title: "Contrato", subjects: { contractId: ws.id, addendumId: ad1.id } } as any)))?.message).toMatch(/SUBJECT_PIN_NOT_APPLICABLE/);

    // Tenant cruzado: o termo de A não existe para B (o contrato já não existe).
    expect((await err((await caller(U[`${ORG_X}:manager`], ORG_X)).institutionalTemplates.compose.generate({ ...termBase, subjects: { contractId: ws.id, addendumId: ad1.id } } as any)))?.code).toBe("NOT_FOUND");
    // Os 3 modelos de contrato coexistem: 3 vínculos `contrato` ATIVOS no órgão, um por natureza, nenhum desativado.
    const ctrBindings = await rows<{ scope_nature: string }>("SELECT scope_nature FROM institutional_template_bindings WHERE organization_id = ? AND document_kind = 'contrato' AND active = 1", [ORG_A]);
    expect(ctrBindings.map((b) => b.scope_nature).sort()).toEqual(["bens", "obras-engenharia", "servicos"]);

  }, 240_000);

  it("OPERATIONAL-CLOSURE-01 Frente B — dois contratos do MESMO processo: identidade documental por sujeito (rascunho, linhagem, M1, revalidação, exportação)", async () => {
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1", [ORG_A, U_MANAGER]);
    const w = await seedExtraProcess(ORG_A, `dmc-multi-${RUN}`, 37);
    const mgr = await caller(U[`${ORG_A}:manager`], ORG_A);
    const ctr = MODEL_PACKAGES.find((x) => x.slug === "contrato-aquisicao-bens" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    if (!(await rows("SELECT id FROM institutional_template_identities WHERE organization_id = ? AND slug = ?", [ORG_A, ctr.slug])).length) await publishCandidateModel(ORG_A, ctr.slug, key);
    const revs = await seedCandidateGoverned(w, ctr.catalog as any, { tag: `multi-${RUN}`, orgRevision: orgRev, scenario: { ...E2E_SCENARIO } });
    orgRev = revs.orgRevision;
    let natRev = await recordNature(mgr, w.processId, "bem especial", revs.processRevision);
    // Dois contratos REAIS do mesmo processo (serviço existente), identificados pelos próprios ids — nenhum identificador fictício.
    const n = Date.now() % 100000;
    const c1 = await createFromProcurement({ organizationId: ORG_A, processId: w.processId, contractNumber: `${String(n).padStart(5, "0")}/2026`, contractor: "Primeira Sintética Ltda", value: 1111.11, correlationId: `dmc-m1-${RUN}` });
    const c2 = await createFromProcurement({ organizationId: ORG_A, processId: w.processId, contractNumber: `${String((n + 3) % 100000).padStart(5, "0")}/2026`, contractor: "Segunda Sintética Ltda", value: 2222.22, correlationId: `dmc-m2-${RUN}` });
    expect(c1.id).not.toBe(c2.id);
    const fields = governedFieldsFor("CONTRACT", {}, ctr.catalog as any);
    for (const c of [c1, c2]) await mgr.institutionalTemplates.governed.recordContractFields({ contractId: c.id, source: "CONTRACT", catalogVersion: ctr.catalog.version, fields, expectedRevision: 0, confirm: true, idempotencyKey: key(`multi-f-${c.id}`), decision: decision() } as any);
    // CAS: revisão esperada desatualizada é recusada (nada sobrescrito).
    expect((await err(mgr.institutionalTemplates.governed.recordContractFields({ contractId: c1.id, source: "CONTRACT", catalogVersion: ctr.catalog.version, fields, expectedRevision: 0, confirm: true, idempotencyKey: key("multi-f-stale"), decision: decision() } as any)))?.code).toBe("CONFLICT");
    const input = (contractId: string) => ({ processId: w.processId, documentKind: "contrato", documentType: "contrato", scope: {}, title: "Minuta de contrato (sintética)", subjects: { contractId } });

    // Sem pin ⇒ SUBJECT_PIN_REQUIRED (o servidor nunca escolhe "o último contrato"); composição CONCORRENTE dos dois sujeitos.
    expect((await err(mgr.institutionalTemplates.compose.generate({ ...input(c1.id), subjects: undefined } as any)))?.message).toMatch(/SUBJECT_PIN_REQUIRED/);
    const [g1, g2] = (await Promise.all([mgr.institutionalTemplates.compose.generate(input(c1.id) as any), mgr.institutionalTemplates.compose.generate(input(c2.id) as any)])) as any[];
    expect(g1.replayed).toBe(false);
    expect(g2.replayed).toBe(false);
    const drafts = await rows<{ id: string; content: string; sources: unknown }>("SELECT id, content, sources FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'contrato' ORDER BY id", [ORG_A, w.processId]);
    expect(drafts).toHaveLength(2);                                              // um rascunho por sujeito
    const byContractor = (name: string) => drafts.find((d) => d.content.includes(name))!;
    const d1 = byContractor("Primeira Sintética Ltda");
    const d2 = byContractor("Segunda Sintética Ltda");
    expect(d1.id).not.toBe(d2.id);
    expect(d1.content).toContain("1.111,11");
    expect(d2.content).toContain("2.222,22");
    expect(d1.content).not.toContain("Segunda Sintética Ltda");
    expect(JSON.stringify(d1.sources)).toContain(`sujeito:contract:${c1.id}`);
    expect(JSON.stringify(d2.sources)).toContain(`sujeito:contract:${c2.id}`);
    // Replay por sujeito (inclusive concorrente) — nenhum rascunho ou versão nova.
    const replays = (await Promise.all([mgr.institutionalTemplates.compose.generate(input(c1.id) as any), mgr.institutionalTemplates.compose.generate(input(c1.id) as any), mgr.institutionalTemplates.compose.generate(input(c2.id) as any)])) as any[];
    expect(replays.every((r) => r.replayed === true)).toBe(true);
    expect(await rows("SELECT id FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'contrato'", [ORG_A, w.processId])).toHaveLength(2);
    // Linhagens oficiais DISTINTAS (instrumento = sujeito), uma versão 'gerado' cada.
    const lineages = await rows<{ lineage_id: string }>("SELECT lineage_id FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'contrato' AND status = 'gerado'", [ORG_A, w.processId]);
    expect(lineages).toHaveLength(2);
    expect(new Set(lineages.map((l) => l.lineage_id)).size).toBe(2);
    // M1 pina o sujeito; revalidação (recomposição PROGRESSIVE) do rascunho NÃO cai em SUBJECT_PIN_REQUIRED.
    const ports = getTemplateCompositionPorts();
    for (const [d, c] of [[d1, c1], [d2, c2]] as const) {
      const m1 = await ports.manifests.findGenerationManifestForDraft(ORG_A, d.id);
      expect(m1?.subjects).toEqual({ contractId: c.id });
      const st = await inspectTemplateReview(ports, { organizationId: ORG_A, processId: w.processId, draftId: d.id, content: d.content });
      expect(st.composedByTemplate).toBe(true);
      expect(JSON.stringify(st.revalidation)).not.toMatch(/SUBJECT_PIN_REQUIRED/);
    }
    // Frente A — natureza CORRIGIDA depois da composição: a emissão (hook de serviço; contrato ainda não é roteável em promoteOfficial)
    // é bloqueada antes de qualquer outra checagem de conteúdo — nunca emite em silêncio com o modelo da natureza anterior.
    natRev = await recordNature(mgr, w.processId, "obra", natRev);
    const hook = createTemplateIssuanceHook(ports);
    const issue = { organizationId: ORG_A, processId: w.processId, draftId: d1.id, content: d1.content, contentHash: createHash("sha256").update(d1.content).digest("hex"), actorUserId: U[`${ORG_A}:manager`], correlationId: `dmc-nat-${RUN}` };
    expect((await err(hook.prepare(issue)))?.message).toMatch(/OBJECT_NATURE_CHANGED.*OBJECT_NATURE_MISMATCH/);
    await recordNature(mgr, w.processId, "bem especial", natRev);
    expect((await err(hook.prepare(issue)))?.message ?? "").not.toMatch(/OBJECT_NATURE/);   // natureza de volta: a guarda não interfere
    // Tenant cruzado: o contrato de A não existe para B.
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    expect((await err(xmgr.institutionalTemplates.compose.generate(input(c1.id) as any)))?.code).toBe("NOT_FOUND");
    // Exportação: um alvo POR rascunho, com o sujeito; snapshot exato de cada um, com o sujeito no manifesto do pacote.
    const opr = await caller(U[`${ORG_A}:operator`], ORG_A);
    const targets = ((await opr.procurementProcess.draftExportTargets({ processId: w.processId } as any)) as any).targets.filter((t: any) => t.kind === "contrato");
    expect(targets).toHaveLength(2);
    expect(new Set(targets.map((t: any) => t.subject))).toEqual(new Set([`contract:${c1.id}`, `contract:${c2.id}`]));
    for (const d of [d1, d2]) {
      const ex = (await opr.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "contrato", pin: { documentId: d.id, revision: 1, contentHash: draftContentHash(d.content) }, mode: "INDIVIDUAL", formats: ["docx"] } as any)) as any;
      const body = await docxText(STORED.get(String(ex.url).replace(/^memory:\/\//, ""))!);
      expect(body).toContain(d === d1 ? "Primeira Sintética Ltda" : "Segunda Sintética Ltda");
      await exportArtifact(`C-contratos/multiplos-contratos-${d === d1 ? "1" : "2"}`, w.processId, "contrato", d.id);
    }
  }, 300_000);

  it("Frente C — Contratação Direta: Pesquisa → ETP → TR → instrução compostos e emitidos sobre o workspace REAL da Direta (sem DFD/licitação)", async () => {
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1", [ORG_A, U_MANAGER]);
    const ws = await createDirectProcurementWorkspaceWithInitialEvent(
      createDirectProcurementWorkspace({ organizationId: ORG_A, processNumber: `2026/${String(Date.now() % 1000000).padStart(6, "0")}`, object: "Aquisição sintética de material de expediente", procurementType: "dispensa", startOption: "criar_dfd", responsibleUser: U[`${ORG_A}:manager`], correlationId: `dmc-cd-${RUN}` }),
      { actor: "e2e", summary: "workspace sintético", correlationId: `dmc-cd-${RUN}` },
    );
    // Itens da Direta pelos MESMOS serviços (pesquisa manual → aprovação → Itens canônicos), ancorados no workspace da Direta.
    await seedCanonicalItems(ORG_A, ws.id, `cd-${RUN}`, `cd-${RUN}`);
    // Unidade requisitante: fato canônico informado (fonte = sujeito), pelo MESMO serviço de contexto da Licitação/DFD.
    await recordContextAssertions({
      organizationId: ORG_A, processId: ws.id, correlationId: `dmc-cd-unit-${RUN}`,
      facts: [{ path: "demand.requestingUnit", value: "Secretaria Municipal de Administração", sourceType: "process", sourceId: ws.id, sourceVersion: "create", status: "confirmed", actorUserId: U[`${ORG_A}:manager`], basisValueHash: null }],
    });
    const w = { org: ORG_A, processId: ws.id } as Parameters<typeof seedCandidateGoverned>[0];
    const mgr = await caller(U[`${ORG_A}:manager`], ORG_A);
    let revs = { orgRevision: orgRev, processRevision: 0 };
    const seeded = new Set<string>();
    const compose = async (slug: string, kind: string, pins?: Record<string, unknown>) => {
      const p = MODEL_PACKAGES.find((x) => x.slug === slug && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
      if (!(await rows("SELECT id FROM institutional_template_identities WHERE organization_id = ? AND slug = ?", [ORG_A, slug])).length) await publishCandidateModel(ORG_A, slug, key);
      if (!seeded.has(slug)) {
        seeded.add(slug);
        revs = await seedCandidateGoverned(w, p.catalog as any, { tag: `cd-${slug}-${RUN}`, ...revs, scenario: { ...E2E_SCENARIO } });
        orgRev = revs.orgRevision;
      }
      const type = kind === "contr_direta" ? "instrucao_direta" : kind;
      const inp = { processId: ws.id, documentKind: kind, documentType: type, scope: {}, title: `${p.displayName} (sintético)`, ...(pins ? { officialPins: pins } : {}) };
      return { inp, gen: () => (mgr.institutionalTemplates.compose.generate(inp as any) as Promise<any>).catch((x: any) => { throw new Error(`${slug}: ${x?.message}`); }) };
    };
    const contentOf = async (kind: string) => (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, ws.id, kind]))[0].content;
    // Emissão pelo MESMO pipeline da Licitação, com o sujeito tipado da Direta (linhagem `contratacao_direta`; MECHANISM_ONLY).
    const emit = async (kind: string) => {
      const r = (await mgr.procurementProcess.promoteOfficial({ processId: ws.id, subjectKind: "direta", kind, idempotencyKey: key(`cd-emit-${kind}`), expectedContentHash: draftContentHash(await neutralizePesquisaPending(mgr, { processId: ws.id, subjectKind: "direta", kind, content: await contentOf(kind), idempotencyKey: key(`cd-edit-${kind}`) })), reason: "Versão preparatória sintética (MECHANISM_ONLY)." } as any)) as any;
      return { documentId: r.officialDocument.id as string, version: r.officialDocument.version as number, contentHash: r.officialDocument.contentHash as string };
    };

    await (await compose("pesquisa-precos", "pesquisa_precos")).gen();
    const pesquisaPin = await emit("pesquisa_precos");
    await (await compose("etp", "etp", { PESQUISA: pesquisaPin })).gen();
    expect(await contentOf("etp")).toContain(`Relatório de Pesquisa de Preços (sintético), versão ${pesquisaPin.version}`);
    const etpPin = await emit("etp");
    await (await compose("tr-bens-servicos", "tr", { ETP: etpPin, PESQUISA: pesquisaPin })).gen();
    const trPin = await emit("tr");
    const domains = await rows<{ business_domain: string; document_type: string }>("SELECT business_domain, document_type FROM official_documents WHERE tenant_id = ? AND origin = ? AND status = 'emitido'", [ORG_A, ws.id]);
    expect(new Set(domains.map((d) => d.business_domain))).toEqual(new Set(["contratacao_direta"]));   // nunca rotulado como Licitação

    // Âncora coerente: instrução da Direta nunca sobre processo licitatório; Edital nunca sobre a Direta; outro órgão ⇒ inexistente.
    const inst = await compose("contratacao-direta", "contr_direta", { ETP: etpPin, PESQUISA: pesquisaPin, TR: trPin });
    // Parecer da Direta (art. 72, III): pedido institucional real do domínio da Direta → workspace do procurador (MECHANISM_ONLY).
    const rq = await requestInstitutionalReview({ organizationId: ORG_A, sourceDomain: "contratacao_direta", destinationDomain: "parecer_juridico", requestType: "LEGAL_OPINION_INITIAL", referenceProcessId: ws.id, title: "Parecer sintético da Direta", requestedBy: U[`${ORG_A}:operator`], correlationId: `dmc-cd-par-${RUN}` } as any);
    const op = await openWorkspaceFromRequest({ requestId: rq.request.id, organizationId: ORG_A, lawyerId: U[`${ORG_A}:manager`], correlationId: `dmc-cd-par-ws-${RUN}` });
    const instCatalog = MODEL_PACKAGES.find((x) => x.slug === "contratacao-direta" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!.catalog as any;
    await mgr.institutionalTemplates.governed.recordLegalOpinionFields({ legalOpinionId: op.id, source: "LEGAL_OPINION", catalogVersion: instCatalog.version, fields: governedFieldsFor("LEGAL_OPINION", {}, instCatalog), expectedRevision: 0, confirm: true, idempotencyKey: key("cd-par"), decision: decision() } as any);
    (inst.inp as any).subjects = { legalOpinionId: op.id };
    const lic = await seedExtraProcess(ORG_A, `dmc-cdlic-${RUN}`, 31);
    expect((await err(mgr.institutionalTemplates.compose.generate({ ...inst.inp, processId: lic.processId } as any)))?.code).toBe("NOT_FOUND");
    expect((await err(mgr.institutionalTemplates.compose.generate({ ...inst.inp, documentKind: "edital", documentType: "edital" } as any)))?.code).toBe("NOT_FOUND");
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    expect((await err(xmgr.institutionalTemplates.compose.generate(inst.inp as any)))?.code).toBe("NOT_FOUND");

    // Auditoria P1-1 — a citação do ETP está SÓ no ramo «ETP elaborado»: o pin não é exigido por ramo não tomado (com a decisão
    // "elaborado" ativa e sem pin, o composer recusa com MISSING_REQUIRED — fail-closed).
    // Aqui a decisão sintética é «ETP NÃO elaborado» (caso comum da dispensa): a instrução compõe SEM pin do ETP.
    (inst.inp as any).officialPins = { PESQUISA: pesquisaPin, TR: trPin };
    const g = await inst.gen();
    expect(g.replayed).toBe(false);
    expect(await contentOf("instrucao_direta")).toContain("Não foi elaborado Estudo Técnico Preliminar");
    const text = await contentOf("instrucao_direta");
    expect(text).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    expect(text).not.toMatch(/Moreira Sales/i);
    expect(text).toContain(`Relatório de Pesquisa de Preços ${cite(pesquisaPin)}`);
    expect((await inst.gen()).replayed).toBe(true);
    // Frente E — exportação EXATA da instrução da Direta (sujeito tipado `direta`) pelo renderer institucional compartilhado.
    const instDraft = (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'instrucao_direta'", [ORG_A, ws.id]))[0];
    const opr = await caller(U[`${ORG_A}:operator`], ORG_A);
    const ie = (await opr.procurementProcess.exportDraftSnapshot({ processId: ws.id, subjectKind: "direta", kind: "instrucao_direta", pin: { documentId: instDraft.id, revision: 1, contentHash: draftContentHash(instDraft.content) }, mode: "INDIVIDUAL", formats: ["docx"] } as any)) as any;
    const ibody = await docxText(STORED.get(String(ie.url).replace(/^memory:\/\//, ""))!);
    expect(ibody).toContain(`Relatório de Pesquisa de Preços ${cite(pesquisaPin)}`);
    expect(ibody).not.toMatch(/\{\{/);
    await exportArtifact("B-direta/instrucao-contratacao-direta", ws.id, "instrucao_direta", instDraft.id, "direta");
    expect(await rows("SELECT id FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'instrucao_direta' AND business_domain = 'contratacao_direta' AND status = 'gerado'", [ORG_A, ws.id])).toHaveLength(1);
    // OPERATIONAL-CLOSURE-01 (Frente C) — o parecer é fonte CONDICIONAL (`requiredWhen decisao.parecerJuridico == "emitido"`): sem o pin
    // do parecer a composição NÃO é recusada estaticamente por SUBJECT_PIN_REQUIRED — o composer avalia a condição e marca a pendência
    // ([REVISAR]); nada é inferido nem fabricado. Aqui o rascunho já existe com o parecer pinado ⇒ o conteúdo diverge ⇒ CONFLICT, nada gravado.
    const noOpinion = await err(mgr.institutionalTemplates.compose.generate({ ...(inst.inp as any), subjects: undefined }));
    expect(noOpinion?.message).not.toMatch(/SUBJECT_PIN_REQUIRED/);
    expect(noOpinion?.message).toMatch(/CONFLICT|rascunho/);
    expect(await rows("SELECT id FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'instrucao_direta' AND status = 'gerado'", [ORG_A, ws.id])).toHaveLength(1);

    // Auditoria P0-1 — instrução PROTEGIDA (ato sintético de ratificação no banco descartável, mesmo padrão do smoke P15.1;
    // MECHANISM_ONLY): composição por modelo e fontes governadas da Direta são recusadas pela guarda compartilhada.
    const cur = await mgr.directProcurement.getRatificationDecision({ workspaceId: ws.id });
    await mgr.directProcurement.ratify({
      workspaceId: ws.id, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01",
      basisReference: "Despacho sintético", justification: "Registro sintético de teste.", expectedRevision: cur.currentRevision, idempotencyKey: key("cd-rat"),
    } as any);
    const before = await rows("SELECT id FROM generated_documents WHERE organization_id = ? AND process_id = ?", [ORG_A, ws.id]);
    const blocked = await err(mgr.institutionalTemplates.compose.generate({ ...(inst.inp as any), title: "Outra instrução (sintética)" }));
    expect(blocked?.message).toMatch(/ratificada|protegida/i);
    const blockedEtp = await err(mgr.institutionalTemplates.compose.generate({ processId: ws.id, documentKind: "etp", documentType: "etp", scope: {}, title: "ETP (sintético)", officialPins: { PESQUISA: pesquisaPin } } as any));
    expect(blockedEtp?.message).toMatch(/ratificada|protegida/i);
    const blockedFields = await err(mgr.institutionalTemplates.governed.recordBudgetDisclosure({ processId: ws.id, disclosure: "sigiloso", expectedRevision: 1, confirm: true, idempotencyKey: key("cd-disc-after"), decision: decision() } as any));
    expect(blockedFields?.message).toMatch(/ratificada|protegida/i);
    expect(await rows("SELECT id FROM generated_documents WHERE organization_id = ? AND process_id = ?", [ORG_A, ws.id])).toHaveLength(before.length);
    // Auditoria P1-2 — decisões do certame não existem na Direta.
    expect((await err(mgr.institutionalTemplates.governed.recordCertameConfig({ processId: ws.id, source: "CERTAME_CONFIG", catalogVersion: MODEL_PACKAGES.find((x) => x.slug === "edital-pregao-eletronico-bll" && !x.candidate)!.catalog.version, fields: governedFieldsFor("CERTAME_CONFIG", { ...E2E_SCENARIO }), expectedRevision: 0, confirm: true, idempotencyKey: key("cd-certame"), decision: decision() } as any)))?.code).toBe("NOT_FOUND");
  }, 300_000);

  it("MODEL-COMPLETION-BATCH-02 — paridade DOCX × PDF × minuta comprovada para os 13 candidatos do lote + instrução direta", () => {
    const labels = PARITY_LOG.map((x) => x.label).join(" | ");
    for (const slug of [
      "projeto-basico", "edital-pregao-eletronico-comprasgov", "edital-pregao-presencial", "edital-concorrencia-eletronica-bll",
      "edital-concorrencia-eletronica-comprasgov", "edital-concorrencia-presencial", "contrato-aquisicao-bens", "contrato-obras-engenharia",
      "contrato-prestacao-servicos", "parecer-juridico", "termo-aditivo", "termo-apostilamento", "termo-extincao-contratual", "instrucao-contratacao-direta",
    ]) expect(labels, `sem paridade exportada para ${slug}`).toContain(slug);
    expect(PARITY_LOG.every((x) => x.docx === x.sampled && x.pdf === x.sampled)).toBe(true);
    if (process.env.DOC_MODELS_ARTIFACT_DIR) {
      // evidência técnica agregada (sem dados reais) — fora do repositório
      mkdirSync(process.env.DOC_MODELS_ARTIFACT_DIR, { recursive: true });
      writeFileSync(`${process.env.DOC_MODELS_ARTIFACT_DIR}/paridade.json`, JSON.stringify(PARITY_LOG, null, 1));
    }
  });
});
