/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * ADOPTION-FAST-01 — redação HUMANA de trecho pendente (`reviews.resolveSlot` com o TERMO como alvo) + adoção do contrato por natureza, do termo
 * de extinção e do apostilamento em MySQL real (banco descartável), tenant SINTÉTICO (996881 = A, 996882 = X), rotas
 * reais. Reaproveita o contrato comum do Edital (CAS por hash+revisão, idempotência, decisão no ledger, mesma transação da edição).
 *
 *  1  contrato: compõe → trechos pendentes visíveis na leitura → adoção segue BLOQUEADA → redação humana por trecho (MECHANISM_ONLY) →
 *     adoção com pin exato libera; resolução invalidada por edição posterior; recusas (papel, tenant, CAS, manifesto, alvo duplo, marcador no texto,
 *     DECLARED_NONE fora da política), replay idempotente, termo congelado fora de minuta, Edital inalterado.
 *  2  extinção: leitura/composição/adoção pela mesma via (o modelo atual não tem trecho de IA: resolução de slot inexistente é recusada).
 *  3  apostilamento: composição própria → leitura → adoção na linhagem do instrumento; termo formalizado não recebe versão nova.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (texto de trecho e preenchimentos são neutros e rotulados; nenhum ato humano/jurídico é simulado).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";
import { createHash } from "node:crypto";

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
  cleanupOrgs, decision, governedFieldsFor, instrumentFieldsFor, publishCandidateModel, seedCandidateGoverned, seedExtraProcess, setFlag, E2E_SCENARIO, syntheticCnpj, U_MANAGER,
} from "../helpers/institutionalTemplatesE2eWorld";
import { sampleValue } from "../helpers/institutionalTemplatesBllHarness";
import { createApostille, createFromProcurement } from "../../services/contractService";
import { requestInstitutionalReview } from "../../services/institutionalRequestService";
import { openWorkspaceFromRequest } from "../../services/legalOpinionWorkspaceService";
import { getDb } from "../../db/connection";
import { applyDraftContentMutationTx } from "../../db/procurement";

const aiCalls = vi.hoisted(() => ({ llm: 0 }));
vi.mock("../../_core/llm", async (orig) => {
  const actual = await orig<typeof import("../../_core/llm")>();
  return { ...actual, invokeLLM: (async () => { aiCalls.llm++; throw new Error("IA proibida neste smoke"); }) as typeof actual.invokeLLM };
});

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
// A formalização valida a data do registro no calendário de Brasília (não em UTC): entre 21h e 24h em Brasília o dia UTC já é o seguinte ("futura").
const TODAY_BRT = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const ORG = 996881;
const ORG_X = 996882;
const ORGS = [ORG, ORG_X];
const CONTRACT_ROW_PATHS = ["numero", "ano", "contratado.razaoSocial", "valorTotal"];

let conn: mysql.Connection;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `af1a-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `af1a-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-af1a-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética AF1A ${label}`, `af1a-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética AF1A ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`af1a-${org}-${role}-${RUN}`, `Sintético ${role}`, `af1a-${org}-${role}-${RUN}@teste.local`]);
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
      doc: { ...cur, id, processId, organizationId: org, kind, content: to, status: "rascunho", sources: typeof cur.sources === "string" ? JSON.parse(cur.sources) : cur.sources, correlationId: "af1a-edit", createdAt: "", updatedAt: "" } as any,
      expectedState: { type: "present", contentHash: draftContentHash(cur.content) }, idempotencyKey: key("edit"), correlationId: "af1a-edit", reason: "Preenchimento neutro de teste (MECHANISM_ONLY)",
    } as any);
  });
  return { id, content: to };
}

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("ADOPTION-FAST-01 — redação humana de trecho e adoção de contrato, extinção e apostilamento (MySQL real, tenant sintético)", () => {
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
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "af1a-synthetic" });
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
    if (installedReferenceSet) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'af1a-synthetic'").catch(() => undefined);
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`af1a-%-${RUN}`]).catch(() => {});
    await conn.end();
    expect(aiCalls.llm).toBe(0);
  });

  it("contrato por natureza, extinção e apostilamento: trecho resolvido por pessoa → adoção com pin exato; recusas, CAS, replay e tenant", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const opr = await caller(U[`${ORG}:operator`], ORG);
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    const w = await seedExtraProcess(ORG, `af1a-${RUN}`, 59);
    const pick = (slug: string) => MODEL_PACKAGES.find((x) => x.slug === slug && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    const ctr = pick("contrato-aquisicao-bens");
    const ext = pick("termo-extincao-contratual");
    const apo = pick("termo-apostilamento");

    await publishCandidateModel(ORG, ctr.slug, key);
    let revs = await seedCandidateGoverned(w, ctr.catalog as any, { tag: `af1a-ctr-${RUN}`, scenario: { ...E2E_SCENARIO } });
    await publishCandidateModel(ORG, ext.slug, key);
    revs = await seedCandidateGoverned(w, ext.catalog as any, { tag: `af1a-ext-${RUN}`, ...revs, scenario: { ...E2E_SCENARIO } });
    await publishCandidateModel(ORG, apo.slug, key);
    revs = await seedCandidateGoverned(w, apo.catalog as any, { tag: `af1a-apo-${RUN}`, ...revs, scenario: { ...E2E_SCENARIO } });
    const natRev = await recordNature(mgr, w.processId, "bem comum", revs.processRevision);
    await mgr.institutionalTemplates.governed.recordBudgetAllocation({
      confirm: true, idempotencyKey: key("alloc"), decision: decision(), expectedRevision: natRev, catalogVersion: ctr.catalog.version, processId: w.processId,
      dotacaoOrcamentaria: "02.001.04.122.0002.2.003 — 3.3.90.30 (sintética)", fonteRecursos: "Recursos ordinários livres — 1.500 (sintética)",
    } as any);
    const ws = await createFromProcurement({ organizationId: ORG, processId: w.processId, contractNumber: `${String(Date.now() % 100000).padStart(5, "0")}/2026`, contractor: "Fornecedora Sintética Ltda", value: 4567.89, correlationId: `af1a-ctr-${RUN}` });

    let ctrRev = 0;
    for (const pkg of [ctr, ext, apo]) {
      const cFields = governedFieldsFor("CONTRACT", {}, pkg.catalog as any);
      for (const v of (pkg.catalog as { vars: readonly VariableDef2[] }).vars) {
        if (v.source === "CONTRACT" && v.name.startsWith("pos.") && !CONTRACT_ROW_PATHS.includes(v.path)) cFields[v.path] = v.path === "contratado.cnpj" ? syntheticCnpj(ORG + 7) : sampleValue(v);
      }
      if (!Object.keys(cFields).length) continue;
      await mgr.institutionalTemplates.governed.recordContractFields({ contractId: ws.id, source: "CONTRACT", catalogVersion: pkg.catalog.version, fields: cFields, expectedRevision: ctrRev++, confirm: true, idempotencyKey: key(`ctr-${pkg.slug}`), decision: decision() } as any);
    }
    const rq = await requestInstitutionalReview({ organizationId: ORG, sourceDomain: "processo_licitatorio", destinationDomain: "parecer_juridico", requestType: "LEGAL_OPINION_INITIAL", referenceProcessId: w.processId, title: "Parecer sintético", requestedBy: U[`${ORG}:operator`], correlationId: `af1a-par-${RUN}` } as any);
    const op = await openWorkspaceFromRequest({ requestId: rq.request.id, organizationId: ORG, lawyerId: U[`${ORG}:manager`], correlationId: `af1a-par-ws-${RUN}` });
    let parRev = 0;
    for (const pkg of [ctr, ext, apo]) {
      const lFields = governedFieldsFor("LEGAL_OPINION", {}, pkg.catalog as any);
      if (Object.keys(lFields).length) await mgr.institutionalTemplates.governed.recordLegalOpinionFields({ legalOpinionId: op.id, source: "LEGAL_OPINION", catalogVersion: pkg.catalog.version, fields: lFields, expectedRevision: parRev++, confirm: true, idempotencyKey: key(`par-${pkg.slug}`), decision: decision() } as any);
    }
    const lineage = (kind: string, instrumentId?: string) => rows<{ id: string; version: number; metadata: unknown }>("SELECT id, version, metadata FROM official_documents WHERE tenant_id = ? AND lineage_id = ? ORDER BY version",
      [ORG, computeLineageId({ tenantId: ORG, businessDomain: "contratos", documentType: kind as any, origin: ws.id, ...(instrumentId ? { instrumentId } : {}) })]);
    const draftOf = async (kind: string, subject: string) => (await rows<{ id: string; content: string; sources: unknown }>("SELECT id, content, sources FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG, w.processId, kind]))
      .find((d) => JSON.stringify(d.sources).includes(subject))!;
    const editalBefore = (await rows("SELECT id FROM generated_documents WHERE organization_id = ? AND kind = 'edital'", [ORG])).length;
    /** Exportação EXATA (pin documento+revisão+hash) da minuta do termo pela rota comum — DOCX e PDF; um alvo por subject (contrato/extinção/apostilamento). */
    const exportExact = async (kind: string, subject: string, content: string) => {
      const targets: any = await opr.procurementProcess.draftExportTargets({ processId: w.processId });
      const t = targets.targets.find((x: any) => x.kind === kind && String(x.subject ?? "").includes(subject));
      expect(t, `alvo de exportação ${kind}/${subject}`).toBeTruthy();
      for (const f of ["docx", "pdf"] as const) {
        const exp: any = await opr.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind, pin: { documentId: t.documentId, revision: t.currentRevision, contentHash: draftContentHash(content) }, mode: "INDIVIDUAL", formats: [f] });
        expect(String(exp.url)).toMatch(/^memory:\/\//);
      }
      expect((await err(opr.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind, pin: { documentId: t.documentId, revision: t.currentRevision, contentHash: "0".repeat(64) }, mode: "INDIVIDUAL", formats: ["pdf"] } as any)))).not.toBeNull();   // hash que não confere ⇒ recusa
    };

    // ── 1 — CONTRATO: trechos pendentes → redação humana → adoção ───────────────────────────────────────────────────────────────────────
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "contrato", documentType: "contrato", scope: {}, title: "Minuta do Contrato (sintética)", subjects: { contractId: ws.id } } as any);
    const draft = await draftOf("contrato", `contract:${ws.id}`);
    const view0: any = await opr.contractWorkspace.contractComposedTerm({ contractId: ws.id, kind: "contrato" });
    expect(view0.draft).toMatchObject({ id: draft.id, processId: w.processId });
    const slots0 = view0.review.slots as Array<{ slotKey: string; state: string; revision: number; declaredNoneAllowed: boolean; context: unknown }>;
    expect(slots0.length).toBeGreaterThan(0);                                            // trechos de IA do modelo visíveis, com onde entram
    expect(slots0.every((s) => s.state === "PENDING" && s.revision === 0 && s.context !== null)).toBe(true);
    const manifestId: string = view0.draft.generationManifestId;
    expect(manifestId).toBeTruthy();
    const before = (await lineage("contrato")).length;
    const adoptC = (d: { id: string; content: string }, over: Record<string, unknown> = {}, as: any = mgr) => as.contractWorkspace.adoptComposedContractTerm({
      contractId: ws.id, generatedDocumentId: d.id, contentHash: draftContentHash(d.content), idempotencyKey: key("adopt-c"), ...over } as any) as Promise<any>;
    expect((await err(adoptC(draft)))?.message).toMatch(/UNRESOLVED_MARKERS/);          // ATO VINCULANTE continua travado

    const target = { kind: "contrato" as const, contractId: ws.id };
    const resolve = (over: Record<string, unknown> = {}, as: any = mgr) => as.institutionalTemplates.reviews.resolveSlot({
      target, manifestId, slotKey: slots0[0].slotKey, resolution: "HUMAN_TEXT", text: "Texto sintético de teste do trecho (MECHANISM_ONLY; sem revisão humana).",
      expectedContentHash: draftContentHash(draft.content), expectedRevision: 0, confirm: true, idempotencyKey: key("slot"), ...over } as any) as Promise<any>;
    // Recusas ANTES de qualquer escrita (conteúdo e ledger intactos).
    const snap = async () => JSON.stringify([(await rows("SELECT content FROM generated_documents WHERE id = ?", [draft.id])), (await rows("SELECT id FROM institutional_decisions WHERE organization_id = ?", [ORG])).length]);
    const s0 = await snap();
    expect((await err(resolve({ processId: w.processId })))?.code).toBe("BAD_REQUEST");                 // Edital OU termo (nunca ambos)
    expect((await err(resolve({ target: undefined })))?.code).toBe("BAD_REQUEST");                      // nem nenhum
    expect((await err(resolve({}, xmgr)))?.message).toMatch(/NOT_FOUND/);                               // outro órgão: contrato inexistente
    expect((await err(resolve({ target: { kind: "aditivo", contractId: ws.id, instrumentId: "adt-inexistente" } })))?.message).toMatch(/NOT_FOUND/);
    expect((await err(resolve({ manifestId: "m1-de-outra-composicao" })))?.message).toMatch(/STALE_STATE|NOT_FOUND|VALIDATION/);
    expect((await err(resolve({ expectedContentHash: "0".repeat(64) })))?.message).toMatch(/STALE_STATE/);
    expect((await err(resolve({ text: "[REVISAR: preenchi sozinho]" })))?.message).toMatch(/marcador/);   // marcador nunca vira "resolução"
    expect((await err(resolve({ text: "ab" })))?.message).toMatch(/VALIDATION_FAILED/);
    expect((await err(resolve({ slotKey: "trecho-que-nao-existe" })))?.message).toMatch(/VALIDATION_FAILED/);
    expect((await err(resolve({ confirm: false })))?.message).toMatch(/CONFIRMATION_REQUIRED/);
    const noneIneligible = slots0.find((s) => !s.declaredNoneAllowed);
    if (noneIneligible) expect((await err(resolve({ slotKey: noneIneligible.slotKey, resolution: "DECLARED_NONE", text: undefined })))?.message).toMatch(/VALIDATION_FAILED/);
    expect(await snap()).toBe(s0);

    // Redação humana, trecho a trecho (um ato por trecho; CAS pelo hash exibido e pela revisão do trecho). Sem LLM.
    let cur = draft;
    const decisionsBefore = (await rows("SELECT id FROM institutional_decisions WHERE organization_id = ?", [ORG])).length;
    let firstOut: any = null;
    for (const [i, sl] of slots0.entries()) {
      const k = key(`slot-${i}`);
      const useNone = sl.declaredNoneAllowed && i === 0;                                   // uma declaração "sem conteúdo adicional" (política versionada) e as demais redigidas
      const out = await resolve({ slotKey: sl.slotKey, expectedContentHash: draftContentHash(cur.content), idempotencyKey: k, ...(useNone ? { resolution: "DECLARED_NONE", text: undefined } : { text: `Texto sintético de teste para ${sl.slotKey} (MECHANISM_ONLY; sem revisão humana).` }) });
      if (i === 0) firstOut = { out, k, useNone, hash: draftContentHash(cur.content), slotKey: sl.slotKey };
      expect(out.documentChanged).toBe(true);
      expect(out.replayed).toBe(false);
      cur = { ...cur, content: (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE id = ?", [draft.id]))[0].content };
      expect(draftContentHash(cur.content)).toBe(out.contentHash);
    }
    expect((await rows("SELECT id FROM institutional_decisions WHERE organization_id = ?", [ORG])).length).toBe(decisionsBefore + slots0.length);   // decisão por trecho, mesma transação da edição
    // Replay da MESMA resolução (resposta perdida): devolve o resultado original, sem edição nem decisão novas.
    const replay = await resolve({ slotKey: firstOut.slotKey, expectedContentHash: firstOut.hash, idempotencyKey: firstOut.k, ...(firstOut.useNone ? { resolution: "DECLARED_NONE", text: undefined } : { text: `Texto sintético de teste para ${firstOut.slotKey} (MECHANISM_ONLY; sem revisão humana).` }) });
    expect(replay.replayed).toBe(true);
    expect((await rows("SELECT id FROM institutional_decisions WHERE organization_id = ?", [ORG])).length).toBe(decisionsBefore + slots0.length);
    // Ledger da edição humana: ator e hash; o histórico preserva o conteúdo anterior; a minuta continua composta pelo modelo (M1 intacto).
    const edits = await rows<{ operation: string; actor_user_id: number; reason: string }>("SELECT operation, actor_user_id, reason FROM generated_document_edits WHERE organization_id = ? AND generated_document_id = ? AND operation = 'human_edit'", [ORG, draft.id]);
    expect(edits.length).toBe(slots0.length);
    expect(edits.every((e) => e.actor_user_id === U[`${ORG}:manager`] && String(e.reason).includes("template_slot_resolution"))).toBe(true);
    const view1: any = await opr.contractWorkspace.contractComposedTerm({ contractId: ws.id, kind: "contrato" });
    expect(view1.review.slots.every((s: any) => s.state === "RESOLVED" && s.revision === 1)).toBe(true);
    expect(view1.draft.generationManifestId).toBe(manifestId);

    // Com os trechos de IA resolvidos por pessoa não resta marcador algum neste modelo: nada foi completado automaticamente.
    const filled = cur;
    expect(filled.content).not.toMatch(/\[REVISAR/);
    // Pin, papel e tenant da adoção (inalterados) e adoção STRICT liberada pelas resoluções humanas registradas.
    expect((await err(adoptC(filled, { contentHash: "0".repeat(64) })))?.message).toMatch(/COMPOSED_TERM_STALE/);
    expect((await err(adoptC(filled, {}, opr)))?.code).toBe("FORBIDDEN");
    expect((await err(adoptC(filled, {}, xmgr)))?.code).toBe("NOT_FOUND");
    expect((await lineage("contrato")).length).toBe(before);
    const k1 = key("adopt-c-ok");
    const adopted = await adoptC(filled, { idempotencyKey: k1 });
    expect(adopted.replayed).toBe(false);
    expect((await lineage("contrato")).length).toBe(before + 1);
    expect(String((await lineage("contrato")).at(-1)!.metadata)).toContain(draft.id);   // proveniência: rascunho + hash + M1/M2
    expect(((await adoptC(filled, { idempotencyKey: k1 })) as any).replayed).toBe(true);
    await exportExact("contrato", `contract:${ws.id}`, filled.content);   // DOCX/PDF da minuta adotada
    // Edição posterior do trecho resolvido o DESATUALIZA (nunca "resolvido" por texto alterado): leitura e adoção refletem.
    const tampered = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE id = ?", [draft.id]))[0].content.replace("Texto sintético de teste para", "Texto alterado depois para");
    expect(tampered).not.toBe(filled.content);
    const db = (await getDb())!;
    await db.transaction(async (tx) => {
      await applyDraftContentMutationTx(tx as any, { organizationId: ORG, processId: w.processId, kind: "contrato", actorUserId: U[`${ORG}:manager`], targetById: true, operation: "human_edit" as any,
        doc: { id: draft.id, processId: w.processId, organizationId: ORG, kind: "contrato", title: "t", content: tampered, status: "rascunho", sources: ["x"], correlationId: "af1a-tamper", createdAt: "", updatedAt: "" } as any,
        expectedState: { type: "present", contentHash: draftContentHash(filled.content) }, idempotencyKey: key("tamper"), correlationId: "af1a-tamper", reason: "alteração de teste (MECHANISM_ONLY)" } as any);
    });
    const viewT: any = await opr.contractWorkspace.contractComposedTerm({ contractId: ws.id, kind: "contrato" });
    expect(viewT.review.slots.some((s: any) => s.state === "STALE")).toBe(true);
    expect(viewT.review.status).toBe("BLOCKED");

    // Fora de minuta o termo fica congelado: a resolução não altera documento formalizado.
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE organization_id = ? AND id = ?", [ORG, ws.id]);
    expect((await err(resolve({ slotKey: slots0[0].slotKey, expectedContentHash: draftContentHash(tampered), expectedRevision: 1 })))?.message).toMatch(/COMPOSED_TERM_FROZEN/);
    // Resposta perdida + termo congelado antes do retry: a MESMA chave devolve o resultado original (replay), nunca erro de congelamento.
    const frozenReplay = await resolve({ slotKey: firstOut.slotKey, expectedContentHash: firstOut.hash, idempotencyKey: firstOut.k, ...(firstOut.useNone ? { resolution: "DECLARED_NONE", text: undefined } : { text: `Texto sintético de teste para ${firstOut.slotKey} (MECHANISM_ONLY; sem revisão humana).` }) });
    expect(frozenReplay.replayed).toBe(true);
    expect((await err(resolve({ slotKey: firstOut.slotKey, expectedContentHash: firstOut.hash, idempotencyKey: firstOut.k, resolution: "HUMAN_TEXT", text: "Outro texto qualquer de teste." })))?.message).toMatch(/outra decisão/);   // mesma chave, outro conteúdo ⇒ conflito

    // ── 2 — EXTINÇÃO ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "extincao", documentType: "rescisao", scope: {}, title: "Termo de Extinção (sintético)", subjects: { contractId: ws.id, legalOpinionId: op.id } } as any);
    const xdraft0 = await draftOf("rescisao", `contract:${ws.id}`);
    const xview0: any = await opr.contractWorkspace.contractComposedTerm({ contractId: ws.id, kind: "rescisao" });
    expect(xview0.draft).toMatchObject({ id: xdraft0.id, processId: w.processId, legalOpinionId: op.id });   // pins da composição visíveis para recompor
    // Alvo "rescisao" localizado pelo servidor; o modelo atual não tem trecho de IA ⇒ não há o que resolver (recusa estável, nada gravado).
    const xs = await snap();
    expect((await err(mgr.institutionalTemplates.reviews.resolveSlot({
      target: { kind: "rescisao", contractId: ws.id }, manifestId: xview0.draft.generationManifestId, slotKey: "obrigacoes-especificas-contratado", resolution: "HUMAN_TEXT",
      text: "Texto sintético de teste (MECHANISM_ONLY).", expectedContentHash: draftContentHash(xdraft0.content), expectedRevision: 0, confirm: true, idempotencyKey: key("slot-x") } as any)))?.message).toMatch(/VALIDATION_FAILED/);
    expect(await snap()).toBe(xs);
    const xdraft = await mechanismOnlyFillMarkers(ORG, w.processId, U[`${ORG}:manager`], "rescisao", xdraft0.id);
    const xbefore = (await lineage("rescisao")).length;
    const xad = await mgr.contractWorkspace.adoptComposedExtinctionTerm({ contractId: ws.id, generatedDocumentId: xdraft.id, contentHash: draftContentHash(xdraft.content), idempotencyKey: key("adopt-x") } as any) as any;
    await exportExact("rescisao", `contract:${ws.id}`, xdraft.content);   // DOCX/PDF do termo de extinção adotado
    expect((await lineage("rescisao")).length).toBe(xbefore + 1);
    const st: any = await opr.contractWorkspace.contractLifecycleState({ contractId: ws.id });
    expect(st.extinctionTerm).toMatchObject({ documentId: xad.termDocument.id, version: xad.termDocument.version });   // pin conferível na tela do ciclo de vida
    // A leitura de composição do termo de extinção (UI) reflete elegibilidade/minuta; o ATO de extinção não é praticado por este teste (decisão humana).
    const comp: any = await opr.contractWorkspace.templateComposition({ contractId: ws.id, kind: "rescisao" });
    expect(comp.documentKind).toBe("rescisao");
    expect(comp.draft).toMatchObject({ id: xdraft.id });
    expect(comp.legalOpinionId).toBe(op.id);
    expect((await rows("SELECT status FROM contract_workspaces WHERE id = ?", [ws.id]))[0].status).toBe("vigente");

    // ── 3 — APOSTILAMENTO ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
    const cmd = { organizationId: ORG, contractId: ws.id, actorUserId: U[`${ORG}:manager`] };
    const ap1 = await createApostille({ ...cmd, kind: "reajuste", newValue: 123456.78, description: "Registro sintético 1", correlationId: `af1a-ap1-${RUN}`, idempotencyKey: key("ap1") });
    await mgr.institutionalTemplates.governed.recordInstrumentFields({ contractId: ws.id, apostilleId: ap1.id, source: "PROCESS", catalogVersion: apo.catalog.version, fields: instrumentFieldsFor("apostilamento", {}, apo.catalog as any), expectedRevision: 0, confirm: true, idempotencyKey: key("inst-ap"), decision: decision() } as any);
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "apostilamento", documentType: "apostilamento", scope: {}, title: "Apostilamento (sintético)", subjects: { contractId: ws.id, legalOpinionId: op.id, apostilleId: ap1.id } } as any);
    const adraft0 = await draftOf("apostilamento", `apostille:${ap1.id}`);
    const aview0: any = await opr.contractWorkspace.apostilleComposedTerm({ contractId: ws.id, apostilleId: ap1.id });
    expect(aview0.draft).toMatchObject({ id: adraft0.id });
    expect(aview0.formalized).toBe(false);
    expect((await err(xmgr.contractWorkspace.apostilleComposedTerm({ contractId: ws.id, apostilleId: ap1.id })))?.code).toBe("NOT_FOUND");
    expect((await err(opr.contractWorkspace.apostilleComposedTerm({ contractId: ws.id, apostilleId: "apo-inexistente" })))?.code).toBe("NOT_FOUND");
    const adraft = await mechanismOnlyFillMarkers(ORG, w.processId, U[`${ORG}:manager`], "apostilamento" as any, adraft0.id);
    const abefore = (await lineage("apostilamento", ap1.id)).length;
    const adoptA = (over: Record<string, unknown> = {}, as: any = mgr) => as.contractWorkspace.adoptComposedApostilleTerm({
      contractId: ws.id, apostilleId: ap1.id, generatedDocumentId: adraft.id, contentHash: draftContentHash(adraft.content), idempotencyKey: key("adopt-a"), ...over } as any) as Promise<any>;
    expect((await err(adoptA({ contentHash: "0".repeat(64) })))?.message).toMatch(/COMPOSED_TERM_STALE/);
    expect((await err(adoptA({}, opr)))?.code).toBe("FORBIDDEN");
    expect((await err(adoptA({}, xmgr)))?.code).toBe("NOT_FOUND");
    expect((await err(adoptA({ generatedDocumentId: xdraft.id, contentHash: draftContentHash(xdraft.content) })))?.message).toMatch(/COMPOSED_TERM_SUBJECT_MISMATCH/);   // minuta de OUTRO tipo
    expect((await lineage("apostilamento", ap1.id)).length).toBe(abefore);
    const ak = key("adopt-a-ok");
    const aad = await adoptA({ idempotencyKey: ak });
    await exportExact("apostilamento", `apostille:${ap1.id}`, adraft.content);   // DOCX/PDF do apostilamento adotado
    expect(aad.replayed).toBe(false);
    expect((await lineage("apostilamento", ap1.id)).length).toBe(abefore + 1);
    expect(((await adoptA({ idempotencyKey: ak })) as any).replayed).toBe(true);
    expect(((await adoptA({ idempotencyKey: key("adopt-a-again") })) as any).resumed).toBe(true);
    const aview1: any = await opr.contractWorkspace.apostilleComposedTerm({ contractId: ws.id, apostilleId: ap1.id });
    expect(aview1.currentTerm).toMatchObject({ id: aad.termDocument.id, adoptedFromCurrentDraft: true });
    // Formalização governada do apostilamento (caminho real, MECHANISM_ONLY: registro sintético; nenhum ato real) sobre o pin exato do termo adotado ⇒ o termo congela.
    const pinT = (await rows<{ id: string; version: number; content: string }>("SELECT id, version, content FROM official_documents WHERE id = ?", [aad.termDocument.id]))[0];
    const fz = await mgr.contractWorkspace.formalizeApostille({ contractId: ws.id, apostilleId: ap1.id, signedOn: TODAY_BRT, actReference: "Registro sintético (MECHANISM_ONLY)", authorityName: "Autoridade Sintética", authorityRole: "Cargo sintético",
      termPin: { documentId: pinT.id, version: pinT.version, contentHash: createHash("sha256").update(pinT.content).digest("hex") }, idempotencyKey: key("apf") } as any) as any;
    expect(fz.replayed).toBe(false);
    expect((await err(adoptA({ idempotencyKey: key("adopt-a-after-formalize") })))?.message).toMatch(/COMPOSED_TERM_FROZEN/);
    const aview2: any = await opr.contractWorkspace.apostilleComposedTerm({ contractId: ws.id, apostilleId: ap1.id });
    expect(aview2.formalized).toBe(true);
    expect((await rows("SELECT id FROM generated_documents WHERE organization_id = ? AND kind = 'edital'", [ORG])).length).toBe(editalBefore);   // Edital intocado
  }, 600_000);
});
