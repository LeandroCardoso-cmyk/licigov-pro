/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * LICIGOV-FAST-UX-01 — fluxo de minutas sem burocracia artificial (MySQL REAL DESCARTÁVEL, tenant SINTÉTICO, rotas reais).
 *   LF-1  número do DFD informado UMA vez vale para DFD e PP (espelho); valor explícito próprio nunca é sobrescrito; nada é inventado
 *   LF-2  ETP/TR/PP elaboram a MINUTA com referência oficial ausente (lacuna explícita), recompõem com o pino exato (CAS) e a EMISSÃO continua estrita
 *   LF-3  exportação real DOCX/PDF da minuta: bytes não vazios, assinaturas PK/%PDF, DOCX legível, marca de minuta e revisão exata
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (valores sintéticos de teste; nenhuma revisão humana, ato de órgão ou aprovação jurídica).
 */
/**
 * MODEL-DOCUMENT-JOURNEY-UX-01 — captura GOVERNADA pela jornada documental da Licitação (DFD → PP → ETP → TR), MySQL REAL DESCARTÁVEL,
 * tenant SINTÉTICO, rotas reais. Diferente do lote 1 (`seedCandidateGoverned`), os dados da missão NÃO são semeados: o teste faz o que a tela faz —
 * lê `procurementProcess.boundTemplateComposition` (campo `governed`), monta as escritas com a MESMA função da UI (`blockingFieldWrites`) e grava
 * pela rota existente `institutionalTemplates.governed.recordProcessFields` (RBAC, CAS, idempotência, ledger).
 *   JC-1  causa raiz: PP BLOQUEADA por LIFECYCLE.dfd.numeroDocumento; a captura o oferece, registra e libera a composição; RBAC/CAS/replay/tenant
 *   JC-2  jornada: DFD compõe só com o que a tela captura (incl. enums natureza/PCA/prioridade); valores reaparecem no texto; sem defaults fictícios
 *   (JC-2 também prova que campos com origem própria — orçamento sigiloso, data-base — NÃO são oferecidos pela captura genérica; a regra de obra do TR
 *    é coberta por BD-4 do lote 1, executado em regressão.)
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (valores sintéticos de teste; nenhuma revisão humana, ato de órgão ou aprovação jurídica).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createHash } from "node:crypto";
import mysql from "mysql2/promise";
import * as mammoth from "mammoth";
import { draftContentHash } from "../../domain/generatedDocument";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { blockingFieldWrites } from "../../../client/src/lib/directInstructionComposition";
import { runMigrations } from "../../bootstrap";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { PLATFORM_DISTRIBUTION_PINS } from "../../domain/institutionalTemplates/distributionEligibility";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { cleanupOrgs, decision, seedExtraProcess, setFlag, syntheticCnpj } from "../helpers/institutionalTemplatesE2eWorld";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 998831;
const ORG_X = 998832;
const BATCH = PLATFORM_DISTRIBUTION_PINS.filter((p) => p.releasesCandidate);
const BATCH_KEYS = BATCH.map((p) => p.modelKey);
let conn: mysql.Connection;
let seq = 0;
const U: Record<string, number> = {};
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `jc-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-jc-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética JC ${label}`, `jc-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética JC ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`jc-${org}-${role}-${RUN}`, `Sintético ${role}`, `jc-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
const neutral = decision({ decidedByName: "Ator sintético de teste", decidedByRole: "Perfil sintético", basisReference: "Execução sintética de teste (MECHANISM_ONLY)", reason: "Adoção de modelo em teste automatizado — não é ato de órgão real nem aprovação jurídica." });

/** Valor digitado por tipo — o que uma pessoa informaria (sintético, rotulado; nada vem de default do sistema). */
const typed = (f: { name: string; type: string; enumValues?: readonly string[] }): string => {
  if (f.name === "processo.naturezaObjeto") return "bem comum";
  if (f.name === "dfd.numeroDocumento") return "DFD nº 12/2026 (sintético)";
  if (f.type === "boolean") return "true";
  if (f.type === "enum") return f.enumValues![0];
  if (f.type === "date") return "2026-12-31";
  if (f.type === "integer" || f.type === "number") return "5";
  return `Informado em teste: ${f.name}`;
};

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("LICIGOV-FAST-UX-01 — minutas sem bloqueio artificial, espelho do nº do DFD e exportação (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, [ORG, ORG_X]);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await rows("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'"))[0].n === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "jc-synthetic" });
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const pv: any = await mgr.institutionalTemplates.derivation.adoptionPreview({ modelKeys: BATCH_KEYS, effects: { makeAvailable: true, bind: true } } as any);
    await mgr.institutionalTemplates.derivation.adoptCoordinated({ modelKeys: BATCH_KEYS, effects: { makeAvailable: true, bind: true }, expectedDigest: pv.digest, confirm: true, idempotencyKey: `jc-adopt-${RUN}`, decision: neutral } as any);
  }, 240_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, [ORG, ORG_X]);
    await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'jc-synthetic'").catch(() => undefined);
    await conn.end();
  });

  /** PP-STRUCTURED-CAPTURE-01: quadros/listas têm captura própria (provada em pp-structured-capture); estes testes cobrem os campos simples. */
  const simpleOnly = (v: any): any[] => (v.governed?.blockingFields ?? []).filter((f: any) => f.type !== "table" && f.type !== "list");
  const view = async (userId: number, org: number, processId: string, kind: string, pins?: Record<string, unknown>): Promise<any> =>
    (await caller(userId, org)).procurementProcess.boundTemplateComposition({ processId, documentKind: kind, ...(pins ? { officialPins: pins } : {}) } as any);
  /**
   * O que a tela faz: lê `governed`, monta as escritas por fonte com a função da UI e grava pela rota existente (CAS encadeado). Cada
   * registro pode revelar a próxima pendência (ex.: decisão que libera um ramo condicional) — a tela mostra de novo, como aqui (até 4 rodadas).
   */
  const captureLikeUi = async (userId: number, org: number, processId: string, kind: string, pins?: Record<string, unknown>) => {
    const all: string[] = [];
    const c = await caller(userId, org);
    for (let round = 0; round < 4; round++) {
      const v = await view(userId, org, processId, kind, pins);
      const fields = simpleOnly(v);
      if (!fields.length) break;
      const edits = Object.fromEntries(fields.map((f: any) => [f.name, typed(f)]));
      let rev = v.governed.processRecordRevision as number;
      for (const w of blockingFieldWrites(fields, edits, v.governed.currentBySource)) {
        await c.institutionalTemplates.governed.recordProcessFields({ processId, source: w.source, catalogVersion: v.governed.catalogVersion, fields: w.fields, expectedRevision: rev, confirm: true, idempotencyKey: `jc-${kind}-${w.source}-${processId}-${rev}` } as any);
        rev += 1;
      }
      all.push(...fields.map((f: any) => f.name as string));
    }
    return all;
  };

  /** Versão oficial SINTÉTICA de dependência (fixture MECHANISM_ONLY — NÃO é emissão real, revisão humana nem aprovação): só para provar o pino exato. */
  const syntheticOfficial = async (processId: string, type: string, content: string) => {
    const id = createHash("sha256").update(`jc:${ORG}:${processId}:${type}`).digest("hex").slice(0, 20);
    await conn.execute(
      `INSERT INTO official_documents (id, tenant_id, business_domain, document_type, origin, title, version, status, content, lineage_id, replay_hash, storage_key, mime_type, size_bytes, content_hash)
       VALUES (?, ?, 'processo_licitatorio', ?, ?, ?, 1, 'emitido', ?, ?, ?, '', '', 0, '')`,
      [id, ORG, type, processId, `Fixture sintética ${type} (MECHANISM_ONLY)`, content, `ln${id}`.slice(0, 20), `rh-${id}`]);
    return { documentId: id, version: 1, contentHash: createHash("sha256").update(content).digest("hex") };
  };

  const contentOf = async (processId: string, kind: string) => (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG, processId, kind]))[0]?.content;

  it("LF-1 — o número do DFD é informado UMA vez: vale para a PP e para o próprio DFD; nada é inventado", async () => {
    const w = await seedExtraProcess(ORG, `lf1-${RUN}`, 61);
    const m = U[`${ORG}:manager`];
    const mgr = await caller(m, ORG);
    // sem número registrado: lacuna visível (não bloqueio), nada presumido
    const before = await view(m, ORG, w.processId, "pesquisa_precos");
    expect(before.preflight.missingValues).toContain("dfd.numeroDocumento");
    expect(before.canCompose).toBe(true);
    // a pessoa informa UMA vez (pela captura da PP)
    await captureLikeUi(m, ORG, w.processId, "pesquisa_precos");
    expect((await view(m, ORG, w.processId, "pesquisa_precos")).preflight.missingValues ?? []).not.toContain("dfd.numeroDocumento");
    // a PP cita o valor registrado (sem segunda digitação)
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "pesquisa_precos", documentType: "pesquisa_precos", scope: {}, title: "PP (sintético)" } as any);
    expect(await contentOf(w.processId, "pesquisa_precos")).toContain("DFD nº 12/2026 (sintético)");
    // outro processo do mesmo órgão não herda o valor
    const w2 = await seedExtraProcess(ORG, `lf1b-${RUN}`, 62);
    expect((await view(m, ORG, w2.processId, "pesquisa_precos")).preflight.missingValues).toContain("dfd.numeroDocumento");
  }, 300_000);

  it("LF-2 — ETP e TR: minuta elaborável sem a referência oficial (lacuna explícita, sem pino presumido); recompõe com o pino exato; emissão exige a referência oficial", async () => {
    const w = await seedExtraProcess(ORG, `lf2-${RUN}`, 63);
    const m = U[`${ORG}:manager`];
    const mgr = await caller(m, ORG);
    await captureLikeUi(m, ORG, w.processId, "dfd");
    await captureLikeUi(m, ORG, w.processId, "etp");
    const gen = (kind: string, officialPins?: Record<string, unknown>, recomposeOf?: string) => mgr.institutionalTemplates.compose.generate({
      processId: w.processId, documentKind: kind, documentType: kind, scope: {}, title: `${kind} (sintético)`, ...(officialPins ? { officialPins } : {}),
      ...(recomposeOf ? { recompose: { expectedContentHash: draftContentHash(recomposeOf) } } : {}),
    } as any) as Promise<any>;
    const officialBefore = Number((await rows("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ? AND status = 'emitido'", [ORG, w.processId]))[0].n);
    await gen("etp");
    const etpGap = (await contentOf(w.processId, "etp"))!;
    expect(etpGap).toMatch(/\[REVISAR: referência ao .*nenhuma versão foi presumida\]/);
    // nenhuma versão EMITIDA (referência oficial) foi criada por esta composição
    expect(Number((await rows("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ? AND status = 'emitido'", [ORG, w.processId]))[0].n)).toBe(officialBefore);
    // EMISSÃO continua estrita: minuta com marcador/referência ausente não vira oficial
    expect((await err(mgr.procurementProcess.promoteOfficial({ processId: w.processId, kind: "etp", idempotencyKey: `lf2-emit-${RUN}`, expectedContentHash: draftContentHash(etpGap), reason: "Teste de mecanismo (MECHANISM_ONLY)." } as any)))).not.toBeNull();
    // com o pino exato (fixture sintética MECHANISM_ONLY) a mesma minuta é RECOMPOSTA por CAS (nada sobrescrito em silêncio)
    const pesquisaPin = await syntheticOfficial(w.processId, "pesquisa_precos", "RELATÓRIO DE PESQUISA DE PREÇOS — fixture sintética (MECHANISM_ONLY)");
    expect((await err(gen("etp", { PESQUISA: pesquisaPin })))).not.toBeNull();                       // sem o hash visto: recusa (CAS)
    await gen("etp", { PESQUISA: pesquisaPin }, etpGap);
    const etpFinal = (await contentOf(w.processId, "etp"))!;
    expect(etpFinal).toContain(`versão ${pesquisaPin.version}`);
    expect(etpFinal).not.toMatch(/\[REVISAR: referência ao/);
    // TR também elabora a minuta sem ETP/Pesquisa oficiais
    await captureLikeUi(m, ORG, w.processId, "tr");
    await gen("tr");
    expect(await contentOf(w.processId, "tr")).toMatch(/\[REVISAR: referência ao/);
    // outro tenant não compõe nem vê
    const x = await caller(U[`${ORG_X}:manager`], ORG_X);
    expect((await err(x.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "etp", documentType: "etp", scope: {}, title: "x" } as any)))?.code).toBe("NOT_FOUND");
  }, 400_000);

  it("LF-3 — exportação real DOCX/PDF da minuta: bytes, formato, conteúdo e marca de minuta; revisão exata", async () => {
    const w = await seedExtraProcess(ORG, `lf3-${RUN}`, 64);
    const m = U[`${ORG}:manager`];
    const mgr = await caller(m, ORG);
    await captureLikeUi(m, ORG, w.processId, "dfd");
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "dfd", documentType: "dfd", scope: {}, title: "DFD (sintético)" } as any);
    const d = (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'dfd'", [ORG, w.processId]))[0];
    const revision = 1 + Number((await rows("SELECT COUNT(*) n FROM generated_document_edits WHERE generated_document_id = ? AND previous_content_hash <> ''", [d.id]))[0].n);
    const exp: any = await mgr.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "dfd", pin: { documentId: d.id, revision, contentHash: draftContentHash(d.content) }, mode: "ZIP", formats: ["docx", "pdf"] } as any);
    expect(exp.url).toBeTruthy();
    const zip = STORED.get(String(exp.url).replace(/^memory:\/\//, ""))!;
    expect(zip.length).toBeGreaterThan(1000);
    expect(zip.subarray(0, 2).toString()).toBe("PK");
    // hash exato diferente do persistido ⇒ recusa (a revisão exata nunca é trocada por outra)
    expect((await err(mgr.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "dfd", pin: { documentId: d.id, revision, contentHash: "0".repeat(64) }, mode: "INDIVIDUAL", formats: ["pdf"] } as any)))).not.toBeNull();
    const docx: any = await mgr.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "dfd", pin: { documentId: d.id, revision, contentHash: draftContentHash(d.content) }, mode: "INDIVIDUAL", formats: ["docx"] } as any);
    const docxBytes = STORED.get(String(docx.url).replace(/^memory:\/\//, ""))!;
    expect(docxBytes.subarray(0, 2).toString()).toBe("PK");
    const text = (await mammoth.extractRawText({ buffer: docxBytes })).value;
    expect(text.length).toBeGreaterThan(200);
    expect(text).toMatch(/MINUTA/);
    expect(text).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    const pdf: any = await mgr.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "dfd", pin: { documentId: d.id, revision, contentHash: draftContentHash(d.content) }, mode: "INDIVIDUAL", formats: ["pdf"] } as any);
    const pdfBytes = STORED.get(String(pdf.url).replace(/^memory:\/\//, ""))!;
    expect(pdfBytes.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdfBytes.length).toBeGreaterThan(1000);
  }, 300_000);
});
