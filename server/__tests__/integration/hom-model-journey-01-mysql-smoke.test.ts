/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * HOM-MODEL-JOURNEY-01 (HOM-INTEGRATED-FAST-02-REMEDIATION, P1-C) — modelos institucionais vinculados REALMENTE utilizáveis nas jornadas
 * de DFD, Relatório de Pesquisa, ETP e Contrato, contra MySQL REAL descartável (tenant SINTÉTICO, rotas reais).
 *
 * Publicação/vínculo dos pacotes SÓ neste banco descartável (mecanismo de teste — não é promoção, revisão jurídica nem ato do órgão).
 *  - sem vínculo ⇒ condição explícita (TEMPLATE_NOT_BOUND) e nenhuma composição oferecida (jornada existente segue);
 *  - vínculo exato ⇒ modelo visível com a revisão fixada; composição pela rota comum; minuta legada adotada só com o hash visto (CAS);
 *    replay sem nova versão; edição governada (Pesquisa) com CAS; exportação exata;
 *  - ETP sem a versão oficial citada ⇒ bloqueio explicável (nenhum pin presumido);
 *  - Contrato: avulso ⇒ condição explícita; natureza não registrada ⇒ condição explícita; natureza registrada ⇒ modelo da natureza;
 *    contrato formalizado ⇒ a jornada não oferece a composição (motivo explícito; rota comum inalterada);
 *  - RBAC (viewer lê, não compõe), isolamento de tenant e ZERO chamadas de IA em consulta/composição.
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
const llm = { calls: 0 };
vi.mock("../../_core/llm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../_core/llm")>();
  return { ...actual, invokeLLM: vi.fn(async () => { llm.calls++; throw new Error("consulta/composição determinística não pode chamar IA"); }) };
});

import { runMigrations } from "../../bootstrap";
import { draftContentHash } from "../../domain/generatedDocument";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { cleanupOrgs, decision, governedFieldsFor, publishCandidateModel, seedCandidateGoverned, seedExtraProcess, setFlag, E2E_SCENARIO, syntheticCnpj, U_MANAGER } from "../helpers/institutionalTemplatesE2eWorld";
import { createFromProcurement, createManualContract } from "../../services/contractService";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG_A = 996871;
const ORG_X = 996872;
const ORGS = [ORG_A, ORG_X];

let conn: mysql.Connection;
let installedReferenceSet = false;
let seq = 0;
let orgRev = 0;
const U: Record<string, number> = {};
const key = (p: string) => `hmj-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const n = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `hmj-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-hmj-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética HMJ ${label}`, `hmj-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética HMJ ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`hmj-${org}-${role}-${RUN}`, `Sintético ${role}`, `hmj-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
async function recordNature(mgr: any, processId: string, naturezaObjeto: string, expectedRevision: number): Promise<number> {
  const dfd = MODEL_PACKAGES.find((x) => x.slug === "dfd" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
  const fields = governedFieldsFor("PROCESS", { ...E2E_SCENARIO, "processo.naturezaObjeto": naturezaObjeto }, dfd.catalog as any);
  delete fields.numeroProcesso; delete fields.ano;
  await mgr.institutionalTemplates.governed.recordProcessFields({ processId, source: "PROCESS", catalogVersion: dfd.catalog.version, fields, expectedRevision, confirm: true, idempotencyKey: key(`nat-${naturezaObjeto}`), decision: decision() } as any);
  return expectedRevision + 1;
}

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("HOM-MODEL-JOURNEY-01 — modelos vinculados nas jornadas (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await n("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'")) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "hmj-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG_A, "A");
    await setupOrg(ORG_X, "X");
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1", [ORG_A, U_MANAGER]);
    llm.calls = 0;
  }, 180_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, ORGS);
    if (installedReferenceSet) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'hmj-synthetic'").catch(() => undefined);
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`hmj-%-${RUN}`]).catch(() => {});
    await conn.end();
  });

  it("DFD: sem vínculo ⇒ condição explícita; com vínculo ⇒ modelo exato, adoção do rascunho legado só com CAS, replay, RBAC e tenant", async () => {
    const w = await seedExtraProcess(ORG_A, `hmj-dfd-${RUN}`, 41);
    const op = await caller(U[`${ORG_A}:operator`], ORG_A);
    const mgr = await caller(U[`${ORG_A}:manager`], ORG_A);
    const viewer = await caller(U[`${ORG_A}:viewer`], ORG_A);

    // Rascunho LEGADO (gerador determinístico existente), antes de qualquer modelo.
    await op.procurementProcess.generateDFD({ processId: w.processId, idempotencyKey: key("dfd-legacy") });
    const unbound: any = await op.procurementProcess.boundTemplateComposition({ processId: w.processId, documentKind: "dfd" });
    expect(unbound.model).toMatchObject({ status: "UNAVAILABLE", code: "TEMPLATE_NOT_BOUND" });
    expect(unbound.canCompose).toBe(false);
    expect(unbound.draft?.composedByTemplate).toBe(false);   // jornada existente preservada e identificada

    const pub = await publishCandidateModel(ORG_A, "dfd", key);
    // Campos humanos SINTÉTICOS da fonte PROCESS pela rota governada (mesmo padrão do smoke DOC-MODELS; MECHANISM_ONLY).
    const dfdPkg = MODEL_PACKAGES.find((p) => p.slug === "dfd" && !(p.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && p.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    const fields = governedFieldsFor("PROCESS", { ...E2E_SCENARIO, "decisao.situacaoPca": "previsto", "decisao.dfdEstimativaValor": false, "decisao.dfdContratacoesVinculadas": false }, dfdPkg.catalog as any);
    delete fields.numeroProcesso; delete fields.ano;
    await mgr.institutionalTemplates.governed.recordProcessFields({ processId: w.processId, source: "PROCESS", catalogVersion: dfdPkg.catalog.version, fields, expectedRevision: 0, confirm: true, idempotencyKey: key("dfd-f"), decision: decision() } as any);
    const bound: any = await viewer.procurementProcess.boundTemplateComposition({ processId: w.processId, documentKind: "dfd" });
    expect(bound.model).toMatchObject({ status: "BOUND", revisionId: pub.revisionId, identityId: pub.identityId });
    expect(bound.canCompose).toBe(true);
    const legacyHash = bound.draft.contentHash as string;

    const input = { processId: w.processId, documentKind: "dfd", documentType: "dfd", scope: {}, title: "DFD" } as const;
    // RBAC: viewer não compõe.
    expect((await err(viewer.institutionalTemplates.compose.generate(input as any)))?.code).toBe("FORBIDDEN");
    // Minuta legada: sem o hash visto nada é gravado.
    expect((await err(op.institutionalTemplates.compose.generate(input as any)))?.message).toMatch(/LEGACY_DRAFT_ADOPTION_REQUIRES_VIEWED_DRAFT/);
    // Adoção do modelo sobre a minuta legada: só com o hash que a pessoa viu (CAS); edição humana exige confirmação explícita.
    const adopt = await err(op.institutionalTemplates.compose.generate({ ...input, recompose: { expectedContentHash: legacyHash } } as any));
    if (adopt) {
      expect(adopt.message).toMatch(/HUMAN_EDIT_WOULD_BE_OVERWRITTEN/);
      await op.institutionalTemplates.compose.generate({ ...input, recompose: { expectedContentHash: legacyHash, confirmReplace: true } } as any);
    }
    const after: any = await op.procurementProcess.boundTemplateComposition({ processId: w.processId, documentKind: "dfd" });
    expect(after.draft.composedByTemplate).toBe(true);
    expect(after.draft.templateRevisionId).toBe(pub.revisionId);
    expect(after.draft.content).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    // Histórico preservado: a minuta legada continua no ledger.
    expect(await n("SELECT COUNT(*) n FROM generated_document_edits WHERE organization_id = ? AND process_id = ? AND kind = 'dfd' AND previous_content_hash = ? AND previous_content IS NOT NULL", [ORG_A, w.processId, legacyHash])).toBe(1);
    // Replay: mesmo contexto ⇒ nenhuma versão nova.
    const before = await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ?", [ORG_A]);
    const again: any = await op.institutionalTemplates.compose.generate({ ...input, recompose: { expectedContentHash: after.draft.contentHash } } as any);
    expect(again.replayed).toBe(true);
    expect(await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ?", [ORG_A])).toBe(before);
    // O gerador determinístico legado ("Criar DFD do zero") nunca troca em silêncio a minuta composta pelo modelo.
    expect((await err(op.procurementProcess.generateDFD({ processId: w.processId, idempotencyKey: key("dfd-legacy-2") })))?.message).toMatch(/DFD_HAS_HUMAN_CONTENT/);
    expect(((await op.procurementProcess.boundTemplateComposition({ processId: w.processId, documentKind: "dfd" })) as any).draft.contentHash).toBe(after.draft.contentHash);
    // Composição nunca emite: nenhuma versão `emitido`.
    expect(await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ? AND status = 'emitido'", [ORG_A, w.processId])).toBe(0);
    // Tenant: outro órgão não lê o estado.
    const xop = await caller(U[`${ORG_X}:operator`], ORG_X);
    expect((await err(xop.procurementProcess.boundTemplateComposition({ processId: w.processId, documentKind: "dfd" })))?.code).toBe("NOT_FOUND");
    expect(llm.calls).toBe(0);
  }, 240_000);

  it("Relatório de Pesquisa: compõe sobre itens existentes, edição governada com CAS, exportação exata; ETP sem versão oficial citada ⇒ minuta com lacuna explícita", async () => {
    const w = await seedExtraProcess(ORG_A, `hmj-pp-${RUN}`, 43);
    const op = await caller(U[`${ORG_A}:operator`], ORG_A);
    const pp = MODEL_PACKAGES.find((p) => p.slug === "pesquisa-precos" && !(p.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && p.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    await publishCandidateModel(ORG_A, pp.slug, key);
    let revs = await seedCandidateGoverned(w, pp.catalog as any, { tag: `pp-${RUN}`, orgRevision: orgRev });
    orgRev = revs.orgRevision;
    const st: any = await op.procurementProcess.boundTemplateComposition({ processId: w.processId, documentKind: "pesquisa_precos" });
    expect(st.model.status).toBe("BOUND");
    expect(st.draft).toBeNull();
    await op.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "pesquisa_precos", documentType: "pesquisa_precos", scope: {}, title: "Relatório de Pesquisa de Preços" } as any);
    const s2: any = await op.procurementProcess.boundTemplateComposition({ processId: w.processId, documentKind: "pesquisa_precos" });
    expect(s2.draft.composedByTemplate).toBe(true);
    expect(s2.draft.content).toContain("Papel sulfite A4 75g");   // itens canônicos existentes (nenhum inventado)
    // Edição humana governada (CAS + idempotência): hash antigo ⇒ CONFLICT; hash visto ⇒ grava.
    const edited = `${s2.draft.content}\n\nObservação sintética do servidor (teste).`;
    expect((await err(op.procurementProcess.saveReviewableDraft({ processId: w.processId, kind: "pesquisa_precos", content: edited, expectedContentHash: "0".repeat(64), idempotencyKey: key("pp-bad") })))?.code).toBe("CONFLICT");
    await op.procurementProcess.saveReviewableDraft({ processId: w.processId, kind: "pesquisa_precos", content: edited, expectedContentHash: s2.draft.contentHash, idempotencyKey: key("pp-ok") });
    const s3: any = await op.procurementProcess.boundTemplateComposition({ processId: w.processId, documentKind: "pesquisa_precos" });
    expect(s3.draft.content).toBe(edited);
    // Recompor sem confirmação nunca sobrescreve a edição humana em silêncio (recusa explícita ou replay que a preserva).
    const re = await err(op.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "pesquisa_precos", documentType: "pesquisa_precos", scope: {}, title: "Relatório de Pesquisa de Preços", recompose: { expectedContentHash: s3.draft.contentHash } } as any));
    if (re) expect(re.message).toMatch(/HUMAN_EDIT_WOULD_BE_OVERWRITTEN|CONFLICT|conte/);
    expect(((await op.procurementProcess.boundTemplateComposition({ processId: w.processId, documentKind: "pesquisa_precos" })) as any).draft.content).toBe(edited);
    // Exportação exata pela rota comum.
    const targets: any = await op.procurementProcess.draftExportTargets({ processId: w.processId });
    const t = targets.targets.find((x: any) => x.kind === "pesquisa_precos");
    const exp: any = await op.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "pesquisa_precos", pin: { documentId: t.documentId, revision: t.currentRevision, contentHash: draftContentHash(edited) }, mode: "INDIVIDUAL", formats: ["docx"] });
    expect(STORED.get(String(exp.url).replace(/^memory:\/\//, ""))).toBeTruthy();

    // ETP com modelo vinculado, sem a versão oficial da Pesquisa ⇒ condição explícita (nenhuma versão presumida).
    const etp = MODEL_PACKAGES.find((p) => p.slug === "etp" && !(p.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && p.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    await publishCandidateModel(ORG_A, etp.slug, key);
    revs = await seedCandidateGoverned(w, etp.catalog as any, { tag: `etp-${RUN}`, ...revs });
    orgRev = revs.orgRevision;
    const e: any = await op.procurementProcess.boundTemplateComposition({ processId: w.processId, documentKind: "etp" });
    expect(e.model.status).toBe("BOUND");
    expect(e.references.find((r: any) => r.kind === "PESQUISA")).toMatchObject({ current: null });
    // LICIGOV-FAST-UX-01: a MINUTA do ETP é elaborável sem a Pesquisa oficial (lacuna explícita, nenhuma versão presumida); a emissão exige o pino exato.
    expect(e.preflight.status).toBe("READY_FOR_COMPOSITION");
    expect(e.canCompose).toBe(true);
    expect(llm.calls).toBe(0);
  }, 240_000);

  it("Contrato: avulso e natureza não registrada ⇒ condição explícita; natureza registrada ⇒ modelo da natureza; formalizado ⇒ composição não oferecida", async () => {
    const avulso = await createManualContract({ organizationId: ORG_A, contractNumber: `HMJ-AV-${RUN}`, contractor: "Fornecedor Sintético", object: "[SINTÉTICO] avulso", value: 100, term: "30 dias", correlationId: "hmj-av", createdBy: U[`${ORG_A}:operator`] });
    const op = await caller(U[`${ORG_A}:operator`], ORG_A);
    const mgr = await caller(U[`${ORG_A}:manager`], ORG_A);
    const av: any = await op.contractWorkspace.templateComposition({ contractId: avulso.id });
    expect(av.model).toMatchObject({ status: "UNAVAILABLE", code: "CONTRACT_WITHOUT_PROCUREMENT_ORIGIN" });
    expect(av.canCompose).toBe(false);

    const w = await seedExtraProcess(ORG_A, `hmj-ct-${RUN}`, 47);
    const ctr = MODEL_PACKAGES.find((x) => x.slug === "contrato-aquisicao-bens" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    const pub = await publishCandidateModel(ORG_A, ctr.slug, key);
    const revs = await seedCandidateGoverned(w, ctr.catalog as any, { tag: `ct-${RUN}`, orgRevision: orgRev, scenario: { ...E2E_SCENARIO } });
    orgRev = revs.orgRevision;
    const ws = await createFromProcurement({ organizationId: ORG_A, processId: w.processId, contractNumber: `${String(Date.now() % 100000).padStart(5, "0")}/2026`, contractor: "Fornecedora Sintética Ltda", value: 4567.89, correlationId: `hmj-ct-${RUN}` });
    const noNature: any = await op.contractWorkspace.templateComposition({ contractId: ws.id });
    expect(noNature.model).toMatchObject({ status: "UNAVAILABLE", code: "OBJECT_NATURE_NOT_CONFIRMED" });   // nunca inferida do objeto

    await recordNature(mgr, w.processId, "bem comum", revs.processRevision);
    const st: any = await op.contractWorkspace.templateComposition({ contractId: ws.id });
    expect(st.model).toMatchObject({ status: "BOUND", revisionId: pub.revisionId });
    expect(st.processId).toBe(w.processId);
    const contractFields = governedFieldsFor("CONTRACT", {}, ctr.catalog as any);
    await mgr.institutionalTemplates.governed.recordContractFields({ contractId: ws.id, source: "CONTRACT", catalogVersion: ctr.catalog.version, fields: contractFields, expectedRevision: 0, confirm: true, idempotencyKey: key("ct-f"), decision: decision() } as any);
    const input = { processId: w.processId, documentKind: "contrato", documentType: "contrato", scope: {}, title: "Minuta do Contrato", subjects: { contractId: ws.id } };
    await op.institutionalTemplates.compose.generate(input as any);
    const s2: any = await op.contractWorkspace.templateComposition({ contractId: ws.id });
    expect(s2.draft.composedByTemplate).toBe(true);
    expect(s2.draft.content).toContain("Fornecedora Sintética Ltda");   // contratado da linha do contrato
    expect(s2.draft.content).toContain("4.567,89");                      // valor exato da linha do contrato
    expect((await rows("SELECT status FROM contract_workspaces WHERE id = ?", [ws.id]))[0].status).toBe("minuta");   // compor não formaliza

    // Formalização simulada SÓ no banco descartável ⇒ a jornada deixa de oferecer a composição, com o motivo explícito.
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE id = ? AND organization_id = ?", [ws.id, ORG_A]);
    const s3: any = await op.contractWorkspace.templateComposition({ contractId: ws.id });
    expect(s3.canCompose).toBe(false);
    expect(s3.compositionBlockedReason).toMatch(/já não está em minuta/);
    expect(s3.draft.contentHash).toBe(s2.draft.contentHash);   // a minuta existente continua legível/exportável
    // Tenant.
    const xop = await caller(U[`${ORG_X}:operator`], ORG_X);
    expect((await err(xop.contractWorkspace.templateComposition({ contractId: ws.id })))?.code).toBe("NOT_FOUND");
    expect(llm.calls).toBe(0);
  }, 240_000);
});
