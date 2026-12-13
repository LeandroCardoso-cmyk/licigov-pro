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
import { draftContentHash } from "../../domain/generatedDocument";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { isCanonicalProjection } from "../../domain/institutionalTemplates/canonicalProjectionPolicy";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { MODEL_PACKAGES, type ModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { cleanupOrgs, decision, publishCandidateModel, setFlag, syntheticCnpj } from "../helpers/institutionalTemplatesE2eWorld";
import { sampleValue } from "../helpers/institutionalTemplatesBllHarness";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG_A = 996461;
const ORG_X = 996462;
const ORGS = [ORG_A, ORG_X];
const OBJ = "Aquisição de material de expediente (sintético DOC-MODELS)";
const UNIT = "Secretaria Municipal Sintética de Administração";

/** Candidatos com consumidor de composição ancorado no processo (tipo oficial do Document Engine) e o tipo oficial composto. */
const COMPOSABLE: ReadonlyArray<{ slug: string; documentType: "dfd" | "etp" | "tr" | "edital"; decisions: Record<string, unknown> }> = [
  { slug: "dfd", documentType: "dfd", decisions: { "decisao.situacaoPca": "previsto", "decisao.dfdEstimativaValor": false, "decisao.dfdContratacoesVinculadas": false } },
];

let conn: mysql.Connection;
let installedReferenceSet = false;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `dmc-${p}-${RUN}-${++seq}`.slice(0, 120);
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
  for (const role of ["manager", "operator"] as const) {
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
    if (!conn) return;
    await cleanupOrgs(conn, ORGS);
    if (installedReferenceSet) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'dmc-synthetic'").catch(() => undefined);
    await conn.end();
  });

  for (const target of COMPOSABLE) {
    it(`${target.slug}: publica (descartável), registra campos humanos, compõe, reproduz e exporta — sem placeholders nem notas`, async () => {
      const pkg = MODEL_PACKAGES.find((p) => p.slug === target.slug && p.candidate)!;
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

      // C6 — outro órgão.
      const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
      expect((await err(xmgr.institutionalTemplates.compose.generate(input as any)))?.code).toBe("NOT_FOUND");
    }, 180_000);
  }
});
