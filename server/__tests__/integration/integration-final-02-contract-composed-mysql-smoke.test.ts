/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * INTEGRATION-FINAL-02 (B) — minuta de CONTRATO por natureza e TERMO DE EXTINÇÃO compostos e fixados (pin exato) em MySQL real (descartável),
 * tenant SINTÉTICO, rotas reais. Reaproveita o motor documental único: M1/M2, revalidação STRICT, linhagem oficial por contrato.
 *
 *  1  contrato: composição pela natureza do processo → adoção (pin rascunho+hash) → versão na MESMA linhagem do termo do contrato;
 *     recusas (hash divergente, papel, tenant, contrato fora de minuta), replay e retomada sem versão nova.
 *  2  extinção: composição → adoção → ato de extinção com o termo conferido (pin), pin obsoleto recusado, ato sem pin segue possível.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (contrato posto em vigência por UPDATE no banco descartável; nenhum ato humano/jurídico é simulado).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string) => ({ key, url: `memory://${key}` }),
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { runMigrations } from "../../bootstrap";
import { draftContentHash } from "../../domain/generatedDocument";
import { computeLineageId } from "../../domain/officialDocument";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import {
  cleanupOrgs, decision, governedFieldsFor, publishCandidateModel, seedCandidateGoverned, seedExtraProcess, setFlag, E2E_SCENARIO, syntheticCnpj, U_MANAGER,
} from "../helpers/institutionalTemplatesE2eWorld";
import { sampleValue } from "../helpers/institutionalTemplatesBllHarness";
import { createFromProcurement } from "../../services/contractService";
import { requestInstitutionalReview } from "../../services/institutionalRequestService";
import { openWorkspaceFromRequest } from "../../services/legalOpinionWorkspaceService";
import { getDb } from "../../db/connection";
import { applyDraftContentMutationTx } from "../../db/procurement";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 996821;
const ORG_X = 996822;
const ORGS = [ORG, ORG_X];
const CONTRACT_ROW_PATHS = ["numero", "ano", "contratado.razaoSocial", "valorTotal"];
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

let conn: mysql.Connection;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `if2c-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `if2c-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-if2c-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética IF2C ${label}`, `if2c-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética IF2C ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`if2c-${org}-${role}-${RUN}`, `Sintético ${role}`, `if2c-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
/** Natureza do objeto governada no registro do processo (decisão registrada no banco descartável; nunca inferida do objeto). */
async function recordNature(mgr: any, processId: string, naturezaObjeto: string, expectedRevision: number): Promise<number> {
  const dfd = MODEL_PACKAGES.find((x) => x.slug === "dfd" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
  const fields = governedFieldsFor("PROCESS", { ...E2E_SCENARIO, "processo.naturezaObjeto": naturezaObjeto }, dfd.catalog as any);
  delete fields.numeroProcesso; delete fields.ano;
  await mgr.institutionalTemplates.governed.recordProcessFields({ processId, source: "PROCESS", catalogVersion: dfd.catalog.version, fields, expectedRevision, confirm: true, idempotencyKey: key(`nat-${naturezaObjeto}`), decision: decision() } as any);
  return expectedRevision + 1;
}
/** Purga resíduos de execuções anteriores (ids de órgão fixos): solicitações, referências e pareceres do domínio. */
async function purgeInstitutionalResidue(c: mysql.Connection, orgs: number[]): Promise<void> {
  const [tabs] = await c.query<mysql.RowDataPacket[]>("SELECT DISTINCT table_name t FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'organization_id' AND (table_name LIKE 'legal\\_opinion%' OR table_name IN ('institutional_requests','document_references','request_assignments','request_timelines','request_notifications','lawyer_assignments','institutional_responses'))");
  await c.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of tabs) await c.query(`DELETE FROM \`${t.t}\` WHERE organization_id IN (${orgs.map(() => "?").join(",")})`, orgs).catch(() => {});
  await c.query("SET FOREIGN_KEY_CHECKS = 1");
}

/**
 * MECHANISM_ONLY — troca os marcadores [REVISAR] por texto NEUTRO de teste na minuta (banco descartável). Não é revisão humana, não declara
 * conferência e não substitui a redação supervisionada: apenas permite exercitar o mecanismo de pin/adoção, que corretamente bloqueia marcadores.
 */
async function mechanismOnlyFillMarkers(org: number, processId: string, actor: number, kind: "contrato" | "rescisao", id: string): Promise<{ id: string; content: string }> {
  const cur = (await rows<any>("SELECT * FROM generated_documents WHERE id = ? AND organization_id = ?", [id, org]))[0];
  const to = String(cur.content).replace(/\[REVISAR[^\]]*\]/g, "Texto sintético de teste (MECHANISM_ONLY; sem revisão humana)");
  if (to === cur.content) return { id, content: cur.content };
  const db = (await getDb())!;
  await db.transaction(async (tx) => {
    await applyDraftContentMutationTx(tx as any, {
      organizationId: org, processId, kind: kind as any, actorUserId: actor, targetById: true, operation: "human_edit" as any,
      doc: { ...cur, id, processId, organizationId: org, kind, content: to, status: "rascunho", sources: typeof cur.sources === "string" ? JSON.parse(cur.sources) : cur.sources, correlationId: "if2c-edit", createdAt: "", updatedAt: "" } as any,
      expectedState: { type: "present", contentHash: draftContentHash(cur.content) }, idempotencyKey: key("edit"), correlationId: "if2c-edit", reason: "Preenchimento neutro de teste (MECHANISM_ONLY)",
    } as any);
  });
  return { id, content: to };
}

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("INTEGRATION-FINAL-02 (B) — contrato por natureza e termo de extinção compostos e fixados (MySQL real, tenant sintético)", () => {
  let installedReferenceSet = false;
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await purgeInstitutionalResidue(conn, ORGS);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    const [active] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'");
    if (Number(active[0].n) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "if2c-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1", [ORG, U_MANAGER]);
  }, 120_000);

  afterAll(async () => {
    if (!conn) return;
    await purgeInstitutionalResidue(conn, ORGS);
    await cleanupOrgs(conn, ORGS);
    if (installedReferenceSet) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'if2c-synthetic'").catch(() => undefined);
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`if2c-%-${RUN}`]).catch(() => {});
    await conn.end();
  });

  it("contrato (bens) e extinção: composição → adoção com pin exato → ato com termo conferido; recusas, replay e tenant", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const opr = await caller(U[`${ORG}:operator`], ORG);
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    const w = await seedExtraProcess(ORG, `if2c-${RUN}`, 53);
    const pick = (slug: string) => MODEL_PACKAGES.find((x) => x.slug === slug && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    const ctr = pick("contrato-aquisicao-bens");
    const ext = pick("termo-extincao-contratual");

    await publishCandidateModel(ORG, ctr.slug, key);
    let revs = await seedCandidateGoverned(w, ctr.catalog as any, { tag: `if2c-ctr-${RUN}`, scenario: { ...E2E_SCENARIO } });
    await publishCandidateModel(ORG, ext.slug, key);
    revs = await seedCandidateGoverned(w, ext.catalog as any, { tag: `if2c-ext-${RUN}`, ...revs, scenario: { ...E2E_SCENARIO } });
    const natRev = await recordNature(mgr, w.processId, "bem comum", revs.processRevision);
    // Dados orçamentários do PROCESSO (declarados UMA vez, sintéticos): exigidos pela recomposição STRICT que a adoção repete.
    await mgr.institutionalTemplates.governed.recordBudgetAllocation({
      confirm: true, idempotencyKey: key("alloc"), decision: decision(), expectedRevision: natRev, catalogVersion: ctr.catalog.version, processId: w.processId,
      dotacaoOrcamentaria: "02.001.04.122.0002.2.003 — 3.3.90.30 (sintética)", fonteRecursos: "Recursos ordinários livres — 1.500 (sintética)",
    } as any);
    const ws = await createFromProcurement({ organizationId: ORG, processId: w.processId, contractNumber: `${String(Date.now() % 100000).padStart(5, "0")}/2026`, contractor: "Fornecedora Sintética Ltda", value: 4567.89, correlationId: `if2c-ctr-${RUN}` });

    // Fatos do CONTRATO (sujeito próprio) para os dois catálogos — sem [REVISAR] (dados do contratado pós-homologação, sintéticos).
    let ctrRev = 0;
    for (const pkg of [ctr, ext]) {
      const cFields = governedFieldsFor("CONTRACT", {}, pkg.catalog as any);
      for (const v of (pkg.catalog as { vars: readonly VariableDef2[] }).vars) {
        if (v.source === "CONTRACT" && v.name.startsWith("pos.") && !CONTRACT_ROW_PATHS.includes(v.path)) cFields[v.path] = v.path === "contratado.cnpj" ? syntheticCnpj(ORG + 7) : sampleValue(v);
      }
      if (!Object.keys(cFields).length) continue;
      await mgr.institutionalTemplates.governed.recordContractFields({ contractId: ws.id, source: "CONTRACT", catalogVersion: pkg.catalog.version, fields: cFields, expectedRevision: ctrRev++, confirm: true, idempotencyKey: key(`ctr-${pkg.slug}`), decision: decision() } as any);
    }
    // Parecer-fonte da extinção (fatos do parecer exigidos pelo catálogo, quando houver) — fixture sintética do banco descartável.
    const rq = await requestInstitutionalReview({ organizationId: ORG, sourceDomain: "processo_licitatorio", destinationDomain: "parecer_juridico", requestType: "LEGAL_OPINION_INITIAL", referenceProcessId: w.processId, title: "Parecer sintético", requestedBy: U[`${ORG}:operator`], correlationId: `if2c-par-${RUN}` } as any);
    const op = await openWorkspaceFromRequest({ requestId: rq.request.id, organizationId: ORG, lawyerId: U[`${ORG}:manager`], correlationId: `if2c-par-ws-${RUN}` });
    for (const pkg of [ctr, ext]) {
      const lFields = governedFieldsFor("LEGAL_OPINION", {}, pkg.catalog as any);
      if (Object.keys(lFields).length) await mgr.institutionalTemplates.governed.recordLegalOpinionFields({ legalOpinionId: op.id, source: "LEGAL_OPINION", catalogVersion: pkg.catalog.version, fields: lFields, expectedRevision: pkg === ctr ? 0 : 1, confirm: true, idempotencyKey: key(`par-${pkg.slug}`), decision: decision() } as any);
    }

    // ── 1 — CONTRATO ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "contrato", documentType: "contrato", scope: {}, title: "Minuta do Contrato (sintética)", subjects: { contractId: ws.id } } as any);
    const draft = (await rows<{ id: string; content: string; sources: unknown }>("SELECT id, content, sources FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'contrato'", [ORG, w.processId]))
      .find((d) => JSON.stringify(d.sources).includes(`contract:${ws.id}`))!;
    // Minuta progressiva: compõe, pré-visualiza e exporta com pendências visíveis ([REVISAR]) — dados do contrato da LINHA, sem marcador de motor.
    expect(draft.content).toContain("Fornecedora Sintética Ltda");
    expect(draft.content).toContain("4.567,89");
    expect(draft.content).toMatch(/\[REVISAR/);
    expect(draft.content).not.toMatch(/\{\{|\}\}|SYSTEM NOTE|Moreira Sales/);
    const lineage = (kind: string) => rows<{ id: string; version: number; metadata: unknown }>("SELECT id, version, metadata FROM official_documents WHERE tenant_id = ? AND lineage_id = ? ORDER BY version",
      [ORG, computeLineageId({ tenantId: ORG, businessDomain: "contratos", documentType: kind as any, origin: ws.id })]);
    const before = (await lineage("contrato")).length;
    const adoptC = (over: Record<string, unknown> = {}, as: any = mgr) => as.contractWorkspace.adoptComposedContractTerm({
      contractId: ws.id, generatedDocumentId: draft.id, contentHash: draftContentHash(draft.content), idempotencyKey: key("adopt-c"), ...over } as any) as Promise<any>;

    // ATO VINCULANTE mantém as travas: pendência visível ⇒ recusa estável; marcador removido SEM resolução humana registrada ⇒ recusa (nunca "conserta" em silêncio).
    expect((await err(adoptC()))?.message).toMatch(/UNRESOLVED_MARKERS/);
    const filled = await mechanismOnlyFillMarkers(ORG, w.processId, U[`${ORG}:manager`], "contrato", draft.id);
    expect(filled.content).not.toMatch(/\[REVISAR/);
    expect((await err(adoptC({ contentHash: draftContentHash(filled.content), idempotencyKey: key("adopt-c-noslot") })))?.message).toMatch(/AI_SLOT_UNRESOLVED/);
    // Pin, papel e tenant.
    expect((await err(adoptC({ contentHash: "0".repeat(64) })))?.message).toMatch(/COMPOSED_TERM_STALE/);
    expect((await err(adoptC({ contentHash: draftContentHash(filled.content) }, opr)))?.code).toBe("FORBIDDEN");
    expect((await err(adoptC({ contentHash: draftContentHash(filled.content) }, xmgr)))?.code).toBe("NOT_FOUND");
    expect((await err(adoptC({ generatedDocumentId: "naoexiste000000000000", contentHash: draftContentHash(filled.content) })))?.message).toMatch(/COMPOSED_TERM_NOT_FOUND|COMPOSED_TERM_SUBJECT_MISMATCH/);
    expect((await lineage("contrato")).length).toBe(before);                                  // nenhuma recusa grava versão
    // A consulta do Contract Workspace enxerga a minuta exata e a versão vigente do termo; adoção ≠ ativação ≠ assinatura (contrato segue em minuta).
    const view: any = await opr.contractWorkspace.contractComposedTerm({ contractId: ws.id, kind: "contrato" });
    expect(view.draft).toMatchObject({ id: draft.id });
    expect(view.formalized).toBe(false);
    expect((await err(opr.contractWorkspace.contractComposedTerm({ contractId: ws.id, kind: "contrato", extra: 1 } as any)))?.code).toBe("BAD_REQUEST");
    expect((await err(xmgr.contractWorkspace.contractComposedTerm({ contractId: ws.id, kind: "contrato" })))?.code).toBe("NOT_FOUND");
    expect((await rows("SELECT status FROM contract_workspaces WHERE id = ?", [ws.id]))[0].status).toBe("minuta");

    // ── 2 — EXTINÇÃO ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    // Fixture do banco DESCARTÁVEL: contrato posto em vigência por UPDATE (a formalização real segue ato humano/jurídico, não simulado aqui).
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE organization_id = ? AND id = ?", [ORG, ws.id]);
    // Fora de minuta: o termo do CONTRATO fica congelado — nova adoção recusada (recusa de domínio, sem efeito).
    expect((await err(adoptC({ contentHash: draftContentHash(filled.content), idempotencyKey: key("adopt-c-frozen") })))?.message).toMatch(/COMPOSED_TERM_FROZEN|COMPOSED_TERM_NOT_OPEN/);

    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "extincao", documentType: "rescisao", scope: {}, title: "Termo de Extinção (sintético)", subjects: { contractId: ws.id, legalOpinionId: op.id } } as any);
    const xcomposed = (await rows<{ id: string; content: string; sources: unknown }>("SELECT id, content, sources FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'rescisao'", [ORG, w.processId]))
      .find((d) => JSON.stringify(d.sources).includes(`contract:${ws.id}`))!;
    const xdraft = await mechanismOnlyFillMarkers(ORG, w.processId, U[`${ORG}:manager`], "rescisao", xcomposed.id);
    expect(xdraft.content).toContain("Fornecedora Sintética Ltda");
    expect(xdraft.content).not.toMatch(/\{\{|\}\}|SYSTEM NOTE|Moreira Sales/);
    const xbefore = (await lineage("rescisao")).length;
    const adoptX = (over: Record<string, unknown> = {}, as: any = mgr) => as.contractWorkspace.adoptComposedExtinctionTerm({
      contractId: ws.id, generatedDocumentId: xdraft.id, contentHash: draftContentHash(xdraft.content), idempotencyKey: key("adopt-x"), ...over } as any) as Promise<any>;
    expect((await err(adoptX({ contentHash: "f".repeat(64) })))?.message).toMatch(/COMPOSED_TERM_STALE/);
    expect((await err(adoptX({}, opr)))?.code).toBe("FORBIDDEN");
    expect((await err(adoptX({}, xmgr)))?.code).toBe("NOT_FOUND");
    expect((await err(adoptX({ generatedDocumentId: draft.id, contentHash: draftContentHash(filled.content) })))?.message).toMatch(/COMPOSED_TERM_SUBJECT_MISMATCH|COMPOSED_TERM_NOT_FOUND|COMPOSED_TERM_STALE/);   // minuta de OUTRO tipo
    expect((await lineage("rescisao")).length).toBe(xbefore);

    // Sem termo adotado o ato com pin é recusado de forma estável (nunca "o mais recente").
    const day = (d: number) => { const t = new Date(`${TODAY}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
    const extinction = { hypothesis: "conclusao_objeto", effectiveOn: day(0), reason: "Motivação sintética da extinção para teste.", authorityName: "Autoridade Sintética", authorityRole: "Prefeito(a) — sintético", references: { completionReference: "Termo de recebimento sintético" } };
    expect((await err(mgr.contractWorkspace.extinguishContract({ contractId: ws.id, extinction, termPin: { documentId: "x".repeat(10), version: 1, contentHash: "a".repeat(64) }, idempotencyKey: key("ext-nopin") } as any)))?.message).toMatch(/CONTRACT_EXTINCTION_TERM_STALE/);

    const xk = key("adopt-x-ok");
    const xad = await adoptX({ idempotencyKey: xk });
    expect(xad.replayed).toBe(false);
    expect((await lineage("rescisao")).length).toBe(xbefore + 1);
    expect(((await adoptX({ idempotencyKey: xk })) as any).replayed).toBe(true);
    const st2: any = await opr.contractWorkspace.contractLifecycleState({ contractId: ws.id });
    expect(st2.extinctionTerm).toMatchObject({ documentId: xad.termDocument.id, version: xad.termDocument.version });
    const pin = st2.extinctionTerm as { documentId: string; version: number; contentHash: string };
    const xview: any = await opr.contractWorkspace.contractComposedTerm({ contractId: ws.id, kind: "rescisao" });
    expect(xview.currentTerm).toMatchObject({ id: xad.termDocument.id, version: xad.termDocument.version, adoptedFromCurrentDraft: true });

    // Pin obsoleto (hash/versão que não é a vigente) ⇒ recusa de domínio, contrato continua vigente, nenhuma decisão gravada.
    expect((await err(mgr.contractWorkspace.extinguishContract({ contractId: ws.id, extinction, termPin: { ...pin, contentHash: "b".repeat(64) }, idempotencyKey: key("ext-stale") } as any)))?.message).toMatch(/CONTRACT_EXTINCTION_TERM_STALE/);
    expect((await err(opr.contractWorkspace.extinguishContract({ contractId: ws.id, extinction, termPin: pin, idempotencyKey: key("ext-op") } as any)))?.code).toBe("FORBIDDEN");
    expect((await rows("SELECT status FROM contract_workspaces WHERE id = ?", [ws.id]))[0].status).toBe("vigente");
    expect((await rows("SELECT id FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'contract.extinction' AND subject_id = ?", [ORG, ws.id])).length).toBe(0);
    // Ato com o termo conferido: o registro do ato guarda o termo exato (documento + versão + hash).
    const ek = key("ext-ok");
    const done: any = await mgr.contractWorkspace.extinguishContract({ contractId: ws.id, extinction, termPin: pin, idempotencyKey: ek } as any);
    expect(done).toBeTruthy();
    const dec = await rows<{ evidence: string }>("SELECT evidence FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'contract.extinction' AND subject_id = ?", [ORG, ws.id]);
    expect(dec).toHaveLength(1);
    expect(String(dec[0].evidence)).toContain(pin.documentId);
    expect(String(dec[0].evidence)).toContain(pin.contentHash.toLowerCase());
    expect((await rows("SELECT status FROM contract_workspaces WHERE id = ?", [ws.id]))[0].status).toBe("encerrado");
    // Replay do mesmo ato: sem segunda decisão.
    await mgr.contractWorkspace.extinguishContract({ contractId: ws.id, extinction, termPin: pin, idempotencyKey: ek } as any).catch(() => undefined);
    expect((await rows("SELECT id FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'contract.extinction' AND subject_id = ?", [ORG, ws.id])).length).toBe(1);
  }, 300_000);
});
