/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * RELEASE-READINESS-01 (B) — identificação do DFD na minuta e na emissão (MySQL REAL DESCARTÁVEL, tenant SINTÉTICO, rotas reais).
 *   RR-1  número do DFD ausente: a minuta compõe e exporta ("a preencher"), a data é campo de sistema atribuído na emissão (nunca "a preencher");
 *         o resumo oficial mostra o bloqueio e a emissão é recusada pelo servidor
 *   RR-2  número do DFD informado UMA vez (o mesmo que PP/ETP citam) vale para o PRÓPRIO DFD; a emissão materializa a data; o ETP nunca
 *         recebe o número do DFD como número próprio; outro processo não herda nada
 *   RR-3  "Exportar minuta exata" da Pesquisa de Preços: PDF e DOCX da revisão exata com bytes reais (o recibo vem com o arquivo)
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (valores sintéticos de teste; nenhuma revisão humana, ato de órgão ou aprovação jurídica).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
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
const ORG = 998861;
const ORG_X = 998862;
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
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `rr-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-rr-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética RR ${label}`, `rr-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética RR ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`rr-${org}-${role}-${RUN}`, `Sintético ${role}`, `rr-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
const neutral = decision({ decidedByName: "Ator sintético de teste", decidedByRole: "Perfil sintético", basisReference: "Execução sintética de teste (MECHANISM_ONLY)", reason: "Adoção de modelo em teste automatizado — não é ato de órgão real nem aprovação jurídica." });

/** Valor digitado por tipo — o que uma pessoa informaria (sintético, rotulado; nada vem de default do sistema). */
const typed = (f: { name: string; type: string; enumValues?: readonly string[] }): string => {
  if (f.name === "processo.naturezaObjeto") return "bem comum";
  if (f.name === "dfd.numeroDocumento") return "RR-77";
  if (f.type === "boolean") return "true";
  if (f.type === "enum") return f.enumValues![0];
  if (f.type === "date") return "2026-12-31";
  if (f.type === "integer" || f.type === "number") return "5";
  return `Informado em teste: ${f.name}`;
};

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("RELEASE-READINESS-01 (B) — identificação do DFD: minuta livre, emissão estrita (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, [ORG, ORG_X]);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await rows("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'"))[0].n === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "rr-synthetic" });
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const pv: any = await mgr.institutionalTemplates.derivation.adoptionPreview({ modelKeys: BATCH_KEYS, effects: { makeAvailable: true, bind: true } } as any);
    await mgr.institutionalTemplates.derivation.adoptCoordinated({ modelKeys: BATCH_KEYS, effects: { makeAvailable: true, bind: true }, expectedDigest: pv.digest, confirm: true, idempotencyKey: `rr-adopt-${RUN}`, decision: neutral } as any);
  }, 240_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, [ORG, ORG_X]);
    await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'rr-synthetic'").catch(() => undefined);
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
        await c.institutionalTemplates.governed.recordProcessFields({ processId, source: w.source, catalogVersion: v.governed.catalogVersion, fields: w.fields, expectedRevision: rev, confirm: true, idempotencyKey: `rr-${kind}-${w.source}-${processId}-${rev}` } as any);
        rev += 1;
      }
      all.push(...fields.map((f: any) => f.name as string));
    }
    return all;
  };

  const contentOf = async (processId: string, kind: string) => (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG, processId, kind]))[0]?.content;
  const LATE_DATE = "[[SYSTEM_LATE_BOUND:documento.dataEmissao]]";
  const emitDfd = (mgr: any, processId: string, content: string, tag: string) => mgr.procurementProcess.promoteOfficial({
    processId, kind: "dfd", idempotencyKey: `rr-emit-${tag}-${RUN}`, expectedContentHash: draftContentHash(content), reason: "Versão preparatória sintética (MECHANISM_ONLY).",
  } as any) as Promise<any>;

  it("RR-1 — sem número do DFD: minuta compõe e exporta; data atribuída na emissão; resumo mostra o bloqueio e o servidor recusa a emissão", async () => {
    const w = await seedExtraProcess(ORG, `rr1-${RUN}`, 71);
    const m = U[`${ORG}:manager`];
    const mgr = await caller(m, ORG);
    await captureLikeUi(m, ORG, w.processId, "dfd");
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "dfd", documentType: "dfd", scope: {}, title: "DFD (sintético)" } as any);
    const dfd = (await contentOf(w.processId, "dfd"))!;
    expect(dfd).toMatch(/FORMALIZAÇÃO DA DEMANDA Nº a preencher\//);
    expect(dfd).toContain(LATE_DATE);
    expect(dfd.match(/a preencher/g)).toHaveLength(1);                         // só o número; a data nunca é "a preencher"
    const summary: any = await mgr.procurementProcess.officialSummary({ processId: w.processId, kind: "dfd" } as any);
    expect(summary.blockers.map((b: any) => b.code)).toContain("EMISSION_DFD_IDENTIFICATION_PENDING");
    const before = Number((await rows("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ? AND status = 'emitido'", [ORG, w.processId]))[0].n);
    const refused = await err(emitDfd(mgr, w.processId, dfd, "rr1"));
    expect(refused?.message ?? "").toContain("EMISSION_DFD_IDENTIFICATION_PENDING");
    expect(Number((await rows("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ? AND status = 'emitido'", [ORG, w.processId]))[0].n)).toBe(before);
    // elaboração/exportação seguem livres: a minuta exporta, com texto legível no lugar do campo de sistema
    const d = (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'dfd'", [ORG, w.processId]))[0];
    const revision = 1 + Number((await rows("SELECT COUNT(*) n FROM generated_document_edits WHERE generated_document_id = ? AND previous_content_hash <> ''", [d.id]))[0].n);
    const docx: any = await mgr.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "dfd", pin: { documentId: d.id, revision, contentHash: draftContentHash(d.content) }, mode: "INDIVIDUAL", formats: ["docx"] } as any);
    const text = (await mammoth.extractRawText({ buffer: STORED.get(String(docx.url).replace(/^memory:\/\//, ""))! })).value;
    expect(text).toContain("(data atribuída automaticamente na emissão oficial)");
    expect(text).not.toContain("SYSTEM_LATE_BOUND");
  }, 300_000);

  it("RR-2 — número do DFD informado uma vez vale para o próprio DFD; emissão materializa a data; ETP não herda o número; outro processo não herda", async () => {
    const w = await seedExtraProcess(ORG, `rr2-${RUN}`, 72);
    const m = U[`${ORG}:manager`];
    const mgr = await caller(m, ORG);
    await captureLikeUi(m, ORG, w.processId, "dfd");
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "dfd", documentType: "dfd", scope: {}, title: "DFD (sintético)" } as any);
    const gap = (await contentOf(w.processId, "dfd"))!;
    // o número é pedido UMA vez nos dados do processo (mesmo campo que a Pesquisa de Preços/ETP citam)
    await captureLikeUi(m, ORG, w.processId, "pesquisa_precos");
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "dfd", documentType: "dfd", scope: {}, title: "DFD (sintético)", recompose: { expectedContentHash: draftContentHash(gap) } } as any);
    const dfd = (await contentOf(w.processId, "dfd"))!;
    expect(dfd).toMatch(/FORMALIZAÇÃO DA DEMANDA Nº RR-77\//);
    expect(dfd).not.toMatch(/a preencher/);
    expect(dfd).toContain(LATE_DATE);
    const summary: any = await mgr.procurementProcess.officialSummary({ processId: w.processId, kind: "dfd" } as any);
    expect(summary.blockers.map((b: any) => b.code)).not.toContain("EMISSION_DFD_IDENTIFICATION_PENDING");
    expect(dfd).not.toMatch(/\[REVISAR/);                                      // dados sintéticos completos: nada a revisar no DFD
    const r = await emitDfd(mgr, w.processId, dfd, "rr2");
    const official = (await rows<{ content: string }>("SELECT content FROM official_documents WHERE id = ?", [r.officialDocument.id]))[0].content;
    expect(official).not.toContain("SYSTEM_LATE_BOUND");
    expect(official).not.toMatch(/a preencher/);
    expect(official).toMatch(/Nº RR-77\//);
    expect(official).toMatch(/20\d\d/);
    // ETP: `numeroDocumento` é o número do PRÓPRIO ETP — nunca recebe o do DFD
    await captureLikeUi(m, ORG, w.processId, "etp");
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "etp", documentType: "etp", scope: {}, title: "ETP (sintético)" } as any);
    const etp = (await contentOf(w.processId, "etp"))!;
    expect(etp).not.toMatch(/PRELIMINAR Nº RR-77/);
    expect(etp).not.toContain("SYSTEM_LATE_BOUND");                           // data de sistema só no DFD
    // outro processo do mesmo órgão não herda o número
    const w2 = await seedExtraProcess(ORG, `rr2b-${RUN}`, 73);
    await captureLikeUi(m, ORG, w2.processId, "dfd");
    await mgr.institutionalTemplates.compose.generate({ processId: w2.processId, documentKind: "dfd", documentType: "dfd", scope: {}, title: "DFD (sintético)" } as any);
    expect(await contentOf(w2.processId, "dfd")).toMatch(/Nº a preencher\//);
    // outro órgão não lê o resumo do processo
    expect((await err((await caller(U[`${ORG_X}:manager`], ORG_X)).procurementProcess.officialSummary({ processId: w.processId, kind: "dfd" } as any)))?.code).toBe("NOT_FOUND");
  }, 400_000);

  it("RR-3 — exportação exata da Pesquisa de Preços: PDF e DOCX da revisão exata com bytes reais; hash divergente recusado", async () => {
    const w = await seedExtraProcess(ORG, `rr3-${RUN}`, 74);
    const m = U[`${ORG}:manager`];
    const mgr = await caller(m, ORG);
    await captureLikeUi(m, ORG, w.processId, "pesquisa_precos");
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "pesquisa_precos", documentType: "pesquisa_precos", scope: {}, title: "PP (sintético)" } as any);
    const d = (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'pesquisa_precos'", [ORG, w.processId]))[0];
    // a tela lista as revisões pelo mesmo contrato (draftExportTargets) e devolve o pin exato recebido
    const targets: any = await mgr.procurementProcess.draftExportTargets({ processId: w.processId } as any);
    const t = targets.targets.find((x: any) => x.kind === "pesquisa_precos");
    expect(t?.documentId).toBe(d.id);
    const sel = t.revisions.find((r: any) => r.revision === t.currentRevision);
    expect(sel.contentHash).toBe(draftContentHash(d.content));
    for (const fmt of ["pdf", "docx"] as const) {
      const r: any = await mgr.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "pesquisa_precos", pin: { documentId: d.id, revision: sel.revision, contentHash: sel.contentHash }, mode: "INDIVIDUAL", formats: [fmt] } as any);
      expect(r.packageContentId).toMatch(/^dpk_/);                                  // o recibo…
      expect(r.fileName).toMatch(new RegExp(`\\.${fmt}$`));
      const bytes = STORED.get(String(r.url).replace(/^memory:\/\//, ""))!;          // …vem com o arquivo
      expect(bytes.length).toBeGreaterThan(1000);
      expect(bytes.subarray(0, fmt === "pdf" ? 4 : 2).toString()).toBe(fmt === "pdf" ? "%PDF" : "PK");
      if (fmt === "docx") expect((await mammoth.extractRawText({ buffer: bytes })).value).toMatch(/MINUTA/);
    }
    expect((await err(mgr.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "pesquisa_precos", pin: { documentId: d.id, revision: sel.revision, contentHash: "0".repeat(64) }, mode: "INDIVIDUAL", formats: ["pdf"] } as any)))).not.toBeNull();
  }, 300_000);
});
