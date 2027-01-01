/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * DIRECT-CONTRACT-MODEL-ADOPTION-01 — minuta CONTRATUAL (`contrato`, modelo por natureza) de contrato derivado de Contratação Direta RATIFICADA, em MySQL
 * real (banco descartável), tenant SINTÉTICO (998211 = A, 998212 = X), rotas reais. Cobre:
 *  - lacuna na base: o contrato de origem Direta ficava sem composição/leitura/exportação da minuta (âncora só na licitação) e os fatos pós-ratificação
 *    do contrato (gestor/fiscal, reajuste, garantia, origem) não tinham onde ser registrados (instrução ratificada protegida);
 *  - registro PRÓPRIO dos dados da minuta (`governed.recordContractMinuteFields`): CAS, idempotência, tenant, papel, caminhos reservados, contrato fora de
 *    minuta e de origem licitatória recusados; a instrução, suas decisões e seus documentos permanecem intactos;
 *  - composição pelo motor comum (sujeito = workspace da Direta + contrato pinado), pendências explícitas, leitura do pin, redação humana de trecho
 *    (MECHANISM_ONLY), adoção com pin exato/CAS/replay, exportação DOCX/PDF (storage em memória), sem duplicidade, adotar ≠ ativar.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (nenhum ato humano/jurídico é simulado; status por SQL só na fixture descartável).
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
  cleanupOrgs, ctxOf, decision, governedFieldsFor, publishCandidateModel, seedCandidateGoverned, seedExtraProcess, setFlag, E2E_SCENARIO, syntheticCnpj,
} from "../helpers/institutionalTemplatesE2eWorld";
import { sampleValue } from "../helpers/institutionalTemplatesBllHarness";
import { isContractMinutePath } from "../../domain/institutionalTemplates/governedSources";
import { createFromProcurement } from "../../services/contractService";
import { resolveSourcesV2 } from "../../services/institutionalTemplates/adapters/canonicalSources";
import { GovernedSourceService } from "../../services/institutionalTemplates/governedSourceService";

const aiCalls = vi.hoisted(() => ({ llm: 0 }));
vi.mock("../../_core/llm", async (orig) => {
  const actual = await orig<typeof import("../../_core/llm")>();
  return { ...actual, invokeLLM: (async () => { aiCalls.llm++; throw new Error("IA proibida neste smoke"); }) as typeof actual.invokeLLM };
});

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 998211;
const ORG_X = 998212;
const ORGS = [ORG, ORG_X];
const CONTRACT_ROW_PATHS = ["numero", "ano", "contratado.razaoSocial", "valorTotal"];

let conn: mysql.Connection;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `dcm-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `dcm-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-dcm-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1", [org, `Prefeitura Sintética DCM ${label}`, `dcm-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética DCM ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`dcm-${org}-${role}-${RUN}`, `Sintético ${role}`, `dcm-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
async function purgeResidue(c: mysql.Connection, orgs: number[]): Promise<void> {
  const [tabs] = await c.query<mysql.RowDataPacket[]>("SELECT DISTINCT table_name t FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'organization_id' AND table_name IN ('direct_procurement_workspaces','contracting_subjects')");
  await c.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of tabs) await c.query(`DELETE FROM \`${t.t}\` WHERE organization_id IN (${orgs.map(() => "?").join(",")})`, orgs).catch(() => {});
  await c.query("SET FOREIGN_KEY_CHECKS = 1");
}

useGlobalFixtureLock("legal_reference");





describe.skipIf(!DB)("DIRECT-CONTRACT-MODEL-ADOPTION-01 — minuta contratual de contrato de origem Direta (MySQL real, tenant sintético)", () => {
  let installedReferenceSet = false;
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await purgeResidue(conn, ORGS);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    const [active] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'");
    if (Number(active[0].n) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "dcm-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
  }, 120_000);

  afterAll(async () => {
    if (!conn) return;
    await purgeResidue(conn, ORGS);
    await cleanupOrgs(conn, ORGS);
    if (installedReferenceSet) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'dcm-synthetic'").catch(() => undefined);
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`dcm-%-${RUN}`]).catch(() => {});
    await conn.end();
    expect(aiCalls.llm).toBe(0);
  });

  it("Direta ratificada → contrato (minuta) → dados da minuta → composição → trechos → adoção → exportação; negativos; instrução intacta", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const opr = await caller(U[`${ORG}:operator`], ORG);
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    const ctr = MODEL_PACKAGES.find((x) => x.slug === "contrato-prestacao-servicos" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    await publishCandidateModel(ORG, ctr.slug, key);

    // Contratação Direta: fatos da INSTRUÇÃO (natureza, objeto, orçamento, TR…) registrados ANTES da ratificação, como no fluxo real; os fatos
    // pós-ratificação do contrato (gestor/fiscal, reajuste, garantia, origem) NÃO existem na instrução — são da minuta do contrato.
    const dws = (await opr.directProcurement.createProcess({ processNumber: `${String(Date.now() % 100000).padStart(5, "0")}/2026`, object: "Contratação direta sintética (MECHANISM_ONLY)", procurementType: "inexigibilidade", startOption: "sem_dfd", legalBasis: "Art. 74, III, f" } as never)).workspace.id as string;
    const minuteNames = (ctr.catalog as { vars: readonly VariableDef2[] }).vars.filter((v) => v.source === "PROCESS" && isContractMinutePath(v.path)).map((v) => v.name);
    expect(minuteNames.length).toBeGreaterThan(5);
    const scenario: Record<string, unknown> = { ...E2E_SCENARIO, "processo.naturezaObjeto": "serviço comum" };
    for (const n of minuteNames) scenario[n] = undefined;
    const revs: any = await seedCandidateGoverned({ org: ORG, processId: dws, items: [] } as any, ctr.catalog as any, { tag: `dcm-${RUN}`, scenario } as any);
    await mgr.institutionalTemplates.governed.recordBudgetAllocation({
      confirm: true, idempotencyKey: key("alloc"), decision: decision(), expectedRevision: revs.processRevision, catalogVersion: ctr.catalog.version, processId: dws,
      dotacaoOrcamentaria: "02.001.04.122.0002.2.003 — 3.3.90.30 (sintética)", fonteRecursos: "Recursos ordinários livres — 1.500 (sintética)",
    } as any);
    const cur: any = await mgr.directProcurement.getRatificationDecision({ workspaceId: dws } as never);
    await mgr.directProcurement.ratify({ workspaceId: dws, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01", basisReference: "Despacho sintético", justification: "Registro sintético de teste (MECHANISM_ONLY).", expectedRevision: cur.currentRevision, idempotencyKey: key("rat") } as never);
    const ws: any = await mgr.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: dws, contractNumber: `${String(Date.now() % 100000).padStart(5, "0")}/2026`, contractor: "Fornecedora Sintética Ltda", value: 4567.89, term: "12 meses", idempotencyKey: key("ctr") } as never);
    const contractId: string = (ws.workspace ?? ws).id;
    expect((await rows("SELECT origin_type, status FROM contract_workspaces WHERE id = ?", [contractId]))[0]).toMatchObject({ origin_type: "contratacao_direta", status: "minuta" });
    // Fatos do CONTRATO (sujeito próprio; pós-homologação, sintéticos) — o número, o contratado e o valor vêm da LINHA do contrato.
    const cFields = governedFieldsFor("CONTRACT", {}, ctr.catalog as any);
    for (const v of (ctr.catalog as { vars: readonly VariableDef2[] }).vars) {
      if (v.source === "CONTRACT" && v.name.startsWith("pos.") && !CONTRACT_ROW_PATHS.includes(v.path)) cFields[v.path] = v.path === "contratado.cnpj" ? syntheticCnpj(ORG + 7) : sampleValue(v);
    }
    await mgr.institutionalTemplates.governed.recordContractFields({ contractId, source: "CONTRACT", catalogVersion: ctr.catalog.version, fields: cFields, expectedRevision: 0, confirm: true, idempotencyKey: key("cf"), decision: decision() } as any);

    const pAll = governedFieldsFor("PROCESS", { ...E2E_SCENARIO, "processo.naturezaObjeto": "serviço comum" }, ctr.catalog as any);
    // A origem do contrato é a Contratação Direta e a forma é a do próprio processo (decisões coerentes com a origem canônica do contrato).
    const minuteFields = { ...Object.fromEntries(Object.entries(pAll).filter(([path]) => isContractMinutePath(path))), "decisoes.origemContratacao": "contratacao_direta", formaContratacaoDireta: "Inexigibilidade de licitação" };
    expect(Object.keys(minuteFields).length).toBeGreaterThan(5);
    const lineage = () => rows<{ id: string; version: number; metadata: unknown }>("SELECT id, version, metadata FROM official_documents WHERE tenant_id = ? AND lineage_id = ? ORDER BY version",
      [ORG, computeLineageId({ tenantId: ORG, businessDomain: "contratos", documentType: "contrato" as any, origin: contractId })]);
    const directSnap = async () => JSON.stringify([
      await rows("SELECT * FROM direct_procurement_workspaces WHERE organization_id = ? AND id = ?", [ORG, dws]),
      await rows("SELECT id, kind, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind NOT IN ('contrato') ORDER BY id", [ORG, dws]),
      await rows("SELECT id, outcome, revision FROM institutional_decisions WHERE organization_id = ? AND subject_id = ? ORDER BY id", [ORG, dws]),
    ]);
    const snap0 = await directSnap();
    const statusOf = async () => (await rows<{ status: string }>("SELECT status FROM contract_workspaces WHERE id = ?", [contractId]))[0].status;

    // ── Lacuna fechada: o contrato de origem Direta é lido/composto pelo motor comum; instrução ratificada continua protegida ──────────────
    const vPend: any = await opr.contractWorkspace.templateComposition({ contractId, kind: "contrato" } as any);
    expect(vPend.subjectKind).toBe("direta");
    expect(vPend.processId).toBe(dws);
    expect(vPend.documentKind).toBe("contrato");
    expect(vPend.model.status).not.toBe("UNAVAILABLE");
    expect(vPend.governedTarget).toEqual({ kind: "contract_minute", contractId });
    const gen = (as: any = mgr, over: Record<string, unknown> = {}) => as.institutionalTemplates.compose.generate({ processId: dws, documentKind: "contrato", documentType: "contrato", scope: {}, title: "Minuta do Contrato (sintética)", subjects: { contractId }, ...over } as any) as Promise<any>;
    const nDrafts = async () => (await rows("SELECT id FROM generated_documents WHERE organization_id = ? AND kind = 'contrato'", [ORG])).length;
    // Composição: negativos primeiro (nada é gravado).
    const w = await seedExtraProcess(ORG, `dcm-${RUN}`, 71);
    const lic = await createFromProcurement({ organizationId: ORG, processId: w.processId, contractNumber: `${String(Date.now() % 100000 + 1).padStart(5, "0")}/2026`, contractor: "Outra Fornecedora Ltda", value: 10, correlationId: `dcm-lic-${RUN}` });
    expect((await err(gen(xmgr)))?.code).toBe("NOT_FOUND");                                                         // outro tenant: indistinguível de inexistente
    expect((await err(gen(mgr, { subjects: undefined })))?.code).toBe("NOT_FOUND");                                  // sem o contrato pinado
    expect((await err(gen(mgr, { subjects: { contractId: "contrato-inexistente" } })))?.code).toBe("NOT_FOUND");     // contrato forjado
    expect((await err(gen(mgr, { subjects: { contractId: lic.id } })))?.code).toBe("NOT_FOUND");                     // contrato de origem licitatória vinculado à Direta
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE organization_id = ? AND id = ?", [ORG, contractId]);
    expect((await err(gen()))?.message).toMatch(/já não está em minuta/);                                            // fora de minuta: a minuta pelo modelo não é composta
    const vVig: any = await opr.contractWorkspace.templateComposition({ contractId, kind: "contrato" } as any);
    expect(vVig.canCompose).toBe(false);
    await conn.execute("UPDATE contract_workspaces SET status = 'minuta' WHERE organization_id = ? AND id = ?", [ORG, contractId]);
    expect(await nDrafts()).toBe(0);
    // Minuta progressiva (como na licitação): compõe com os fatos da instrução + da linha do contrato; o que ainda não foi informado fica como pendência visível.
    expect(vPend.canCompose).toBe(true);
    const c1 = await gen();
    expect(c1.replayed).toBe(false);
    const draft = (await rows<{ id: string; content: string; process_id: string; sources: unknown }>("SELECT id, content, process_id, sources FROM generated_documents WHERE organization_id = ? AND kind = 'contrato'", [ORG]));
    expect(draft).toHaveLength(1);
    expect(draft[0].process_id).toBe(dws);
    expect(JSON.stringify(draft[0].sources)).toContain(`contract:${contractId}`);
    expect(draft[0].content).toContain("Fornecedora Sintética Ltda");
    expect(draft[0].content).toContain("4.567,89");
    expect(draft[0].content).toMatch(/\[REVISAR/);                                                                  // fatos da minuta ainda não informados: pendência visível, nada inventado
    expect(draft[0].content).not.toMatch(/\{\{|\}\}|SYSTEM NOTE|Moreira Sales/);
    const draftId = draft[0].id;
    expect((await gen()).replayed).toBe(true);                                                                       // mesma composição ⇒ replay, sem duplicidade
    expect(await nDrafts()).toBe(1);
    expect(await directSnap()).toBe(snap0);                                                                          // instrução/ratificação da Direta intactas
    // A leitura oferece a entrada dos fatos PENDENTES no registro do CONTRATO (nunca no da instrução).
    const vGap: any = await opr.contractWorkspace.templateComposition({ contractId, kind: "contrato" } as any);
    const offered: string[] = (vGap.governed?.blockingFields ?? []).map((f: any) => f.path);
    expect(offered.length, "fatos da minuta pendentes oferecidos para registro").toBeGreaterThan(0);
    expect(offered.every((path) => isContractMinutePath(path))).toBe(true);                                          // só fatos da minuta; nenhum da instrução
    const protectedWrite = await err(mgr.institutionalTemplates.governed.recordProcessFields({ processId: dws, source: "PROCESS", catalogVersion: ctr.catalog.version, fields: minuteFields, expectedRevision: revs.processRevision + 1, confirm: true, idempotencyKey: key("pf-prot"), decision: decision() } as any));
    expect(protectedWrite?.message).toMatch(/DIRECT_INSTRUCTION_PROTECTED/);
    expect(await directSnap()).toBe(snap0);

    // ── Registro PRÓPRIO dos dados da minuta: negativos ─────────────────────────────────────────────────────────────────────────────────
    const rec = (as: any, over: Record<string, unknown> = {}) => as.institutionalTemplates.governed.recordContractMinuteFields({ contractId, source: "PROCESS", catalogVersion: ctr.catalog.version, fields: minuteFields, expectedRevision: 0, confirm: true, idempotencyKey: key("min"), decision: decision(), ...over } as any) as Promise<any>;
    expect((await err(rec(xmgr)))?.code).toBe("NOT_FOUND");
    expect((await err(rec(mgr, { contractId: "contrato-inexistente" })))?.code).toBe("NOT_FOUND");
    expect((await err(rec(opr)))?.code).toBe("FORBIDDEN");
    expect((await err(rec(mgr, { fields: { ...minuteFields, naturezaObjeto: "bem comum" } })))?.message).toMatch(/INSTRUMENT_FIELD_OWNED/);   // fato da instrução nunca entra aqui
    expect((await err(rec(mgr, { confirm: false })))).not.toBeNull();
    expect((await err(rec(mgr, { fields: { ...minuteFields, "decisoes.origemContratacao": "licitacao" } })))?.message).toMatch(/Contratação Direta/);   // origem contraditória recusada
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE organization_id = ? AND id = ?", [ORG, contractId]);
    expect((await err(rec(mgr, { idempotencyKey: key("min-vig") })))?.message).toMatch(/já não está em minuta/);                               // fora de minuta: não se elabora mais
    await conn.execute("UPDATE contract_workspaces SET status = 'minuta' WHERE organization_id = ? AND id = ?", [ORG, contractId]);
    expect(await directSnap()).toBe(snap0);                                                                           // nenhuma recusa tocou a instrução
    expect((await rows("SELECT id FROM institutional_decisions WHERE organization_id = ? AND subject_id = ?", [ORG, `${contractId}:contract`])).length).toBe(0);
    // Contrato de origem LICITATÓRIA: o registro da minuta da Direta é recusado (os dados dele seguem no registro do processo, inalterados).
    const refused = await err(rec(mgr, { contractId: lic.id, idempotencyKey: key("min-lic") }));
    expect(refused?.code).toBe("BAD_REQUEST");
    expect(refused?.message).toMatch(/Contratação Direta/);
    const kMin = key("min-ok");
    const okMin = await rec(mgr, { idempotencyKey: kMin });
    expect(okMin.replayed).toBe(false);
    expect((await rec(mgr, { idempotencyKey: kMin })).replayed).toBe(true);                                          // replay idempotente
    expect((await err(rec(mgr, { idempotencyKey: key("min-stale") })))?.message).toMatch(/revis|CONFLICT|STALE|outra pessoa/i);    // CAS: revisão 0 já consumida
    expect(await directSnap()).toBe(snap0);                                                                           // instrução, decisões e documentos da Direta intactos

    // ── Recomposição com os dados registrados: a MESMA minuta (versão nova), sem duplicidade e sem pendência de fato da minuta ─────────────
    const v0: any = await opr.contractWorkspace.templateComposition({ contractId, kind: "contrato" } as any);
    expect(v0.canCompose).toBe(true);
    expect((v0.governed?.blockingFields ?? []).length).toBe(0);
    const recomposed = await gen(mgr, { recompose: { expectedContentHash: draftContentHash(draft[0].content), confirmReplace: true } });
    expect(recomposed.replayed).toBe(false);
    expect(await nDrafts()).toBe(1);
    const gestor = String((minuteFields as any).gestorContrato);
    const redone = (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND kind = 'contrato'", [ORG]))[0];
    expect(redone.id).toBe(draftId);
    expect(redone.content).not.toBe(draft[0].content);
    expect(redone.content).toContain(gestor);                                                                         // o fato registrado entra na minuta
    expect(await directSnap()).toBe(snap0);
    draft[0].content = redone.content;

    // ── Leitura do pin e adoção (ato vinculante mantém as travas: trecho pendente ⇒ recusa; redação humana trecho a trecho) ───────────────
    const view: any = await opr.contractWorkspace.contractComposedTerm({ contractId, kind: "contrato" });
    expect(view.draft).toMatchObject({ id: draftId, processId: dws, subjectKind: "direta" });
    expect(view.formalized).toBe(false);
    expect((await err(xmgr.contractWorkspace.contractComposedTerm({ contractId, kind: "contrato" })))?.code).toBe("NOT_FOUND");
    const adopt = (d: { id: string; content: string }, over: Record<string, unknown> = {}, as: any = mgr) => as.contractWorkspace.adoptComposedContractTerm({
      contractId, generatedDocumentId: d.id, contentHash: draftContentHash(d.content), idempotencyKey: key("adopt"), ...over } as any) as Promise<any>;
    let current = { id: draftId, content: draft[0].content };
    const slots: any[] = (view.review?.slots ?? []) as any[];
    if (draft[0].content.match(/\[REVISAR/) || slots.length) {
      expect((await err(adopt(current)))?.message).toMatch(/UNRESOLVED_MARKERS|AI_SLOT_UNRESOLVED/);
      const target = { kind: "contrato" as const, contractId };
      for (const [i, sl] of slots.entries()) {
        const latest = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE id = ?", [draftId]))[0].content;
        const out: any = await (mgr as any).institutionalTemplates.reviews.resolveSlot({
          target, manifestId: view.draft.generationManifestId, slotKey: sl.slotKey, resolution: "HUMAN_TEXT",
          text: `Texto sintético de teste para ${sl.slotKey} (MECHANISM_ONLY; sem revisão humana).`, expectedContentHash: draftContentHash(latest), expectedRevision: 0, confirm: true, idempotencyKey: key(`slot-${i}`),
        });
        expect(out.documentChanged).toBe(true);
      }
      current = { id: draftId, content: (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE id = ?", [draftId]))[0].content };
    }
    expect(current.content).not.toMatch(/\[REVISAR/);
    expect((await err(adopt(current, { contentHash: "0".repeat(64) })))?.message).toMatch(/COMPOSED_TERM_STALE/);       // pin que não confere
    expect((await err(adopt(current, {}, opr)))?.code).toBe("FORBIDDEN");                                            // autorização insuficiente
    expect((await err(adopt(current, {}, xmgr)))?.code).toBe("NOT_FOUND");                                           // outro tenant
    expect((await lineage()).length).toBe(0);
    const k = key("adopt-ok");
    const adopted = await adopt(current, { idempotencyKey: k });
    expect(adopted.replayed).toBe(false);
    expect((await lineage()).length).toBe(1);
    expect(String((await lineage())[0].metadata)).toContain(draftId);                                                // proveniência: rascunho + hash
    // A minuta composta só afirma os dados que a adoção confere contra o registro (objeto e vigência do texto vêm de outras fontes).
    const facts = JSON.parse(String((await lineage())[0].metadata)).contractFacts;
    expect(Object.keys(facts).sort()).toEqual(["contractNumber", "contractor", "value"]);
    expect(facts.contractor).toBe("Fornecedora Sintética Ltda");
    expect(((await adopt(current, { idempotencyKey: k })) as any).replayed).toBe(true);                              // replay
    expect(await statusOf()).toBe("minuta");                                                                         // adotar ≠ ativar/formalizar/assinar
    expect(await directSnap()).toBe(snap0);
    const afterView: any = await opr.contractWorkspace.contractComposedTerm({ contractId, kind: "contrato" });
    expect(afterView.currentTerm).toMatchObject({ adoptedFromCurrentDraft: true });

    // ── Exportação exata (DOCX/PDF) pela rota comum, com a Direta como sujeito (storage em memória — sem S3) ─────────────────────────────
    const targets: any = await opr.procurementProcess.draftExportTargets({ processId: dws, subjectKind: "direta" });
    const t = targets.targets.find((x: any) => x.kind === "contrato");
    expect(t, "alvo de exportação do contrato (Direta)").toBeTruthy();
    for (const f of ["docx", "pdf"] as const) {
      const exp: any = await opr.procurementProcess.exportDraftSnapshot({ processId: dws, subjectKind: "direta", kind: "contrato", pin: { documentId: t.documentId, revision: t.currentRevision, contentHash: draftContentHash(current.content) }, mode: "INDIVIDUAL", formats: [f] });
      expect(String(exp.url)).toMatch(/^memory:\/\//);
    }
    expect((await err(xmgr.procurementProcess.exportDraftSnapshot({ processId: dws, subjectKind: "direta", kind: "contrato", pin: { documentId: t.documentId, revision: t.currentRevision, contentHash: draftContentHash(current.content) }, mode: "INDIVIDUAL", formats: ["pdf"] })))?.code).toBe("NOT_FOUND");
    // Os demais documentos ancorados no Processo Licitatório continuam recusados na Direta (aditivo/apostilamento/parecer).
    for (const [documentKind, documentType] of [["aditivo", "aditivo"], ["apostilamento", "apostilamento"], ["parecer", "parecer_inicial"]] as const) {
      expect((await err(gen(mgr, { documentKind, documentType, subjects: { contractId } })))?.code, documentKind).toBe("NOT_FOUND");
    }
    expect(await nDrafts()).toBe(1);
    expect(await directSnap()).toBe(snap0);
  }, 600_000);

  it("DOMAIN-ORIGIN-INTEGRITY-01 — origem registrada que contradiz o tipo do processo: recusada na rota, ignorada quando legada, nunca escolhe o ramo da minuta (Direta e Licitação)", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const opr = await caller(U[`${ORG}:operator`], ORG);
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    const ctr = MODEL_PACKAGES.find((x) => x.slug === "contrato-prestacao-servicos")!;
    const vars = (ctr.catalog as { vars: readonly VariableDef2[] }).vars;
    const minuteNames = vars.filter((v) => v.source === "PROCESS" && isContractMinutePath(v.path)).map((v) => v.name);
    const LICITACAO = /decorrente do Preg|e do edital|o edital do|20 \(vinte\) dias úteis/;
    const DIRETA = /decorrente de Dispensa|ato que autorizou a contratação direta|10 \(dez\) dias úteis/;
    const orgRevision = async () => Number((await rows("SELECT COALESCE(MAX(revision), 0) r FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'institutional.policy' AND subject_id = 'governed-fields'", [ORG]))[0].r);
    const record = async (processId: string) => {
      const d = (await rows<{ revision: number; evidence: unknown }>("SELECT revision, evidence FROM institutional_decisions WHERE organization_id = ? AND subject_id = ? AND subject_type = 'procurement.source_fields' ORDER BY revision DESC LIMIT 1", [ORG, processId]))[0];
      const ev = (typeof d.evidence === "string" ? JSON.parse(d.evidence) : d.evidence) as string[];
      return { revision: d.revision, fields: JSON.parse(ev.find((e) => e.startsWith("payload:"))!.slice(8)).sections.PROCESS as Record<string, unknown> };
    };
    const putProcess = (as: any, processId: string, r: { revision: number; fields: Record<string, unknown> }, origem: string, k = key("orig")) => as.institutionalTemplates.governed.recordProcessFields({
      processId, source: "PROCESS", catalogVersion: ctr.catalog.version, fields: { ...r.fields, "decisoes.origemContratacao": origem }, expectedRevision: r.revision, confirm: true, idempotencyKey: k, decision: decision(),
    } as any) as Promise<any>;
    // Registro LEGADO contraditório (gravado antes da recusa existir): só pelo serviço, na fixture descartável; a rota já não o aceita.
    const seedLegacy = async (processId: string, origem: string) => {
      const r = await record(processId);
      await new GovernedSourceService(createTemplateWorkflowPorts().catalog).recordProcessFields(ctxOf(ORG), {
        processId, source: "PROCESS", catalogVersion: ctr.catalog.version, fields: { ...r.fields, "decisoes.origemContratacao": origem }, expectedRevision: r.revision, confirm: true, idempotencyKey: key("legado"), decision: decision(),
      });
    };
    const minuta = async (processId: string) => (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'contrato'", [ORG, processId]))[0].content;
    const gen = (processId: string, contractId: string, over: Record<string, unknown> = {}) => mgr.institutionalTemplates.compose.generate({ processId, documentKind: "contrato", documentType: "contrato", scope: {}, title: "Minuta do Contrato (sintética)", subjects: { contractId }, ...over } as any) as Promise<any>;
    const recompose = async (processId: string, contractId: string) => gen(processId, contractId, { recompose: { expectedContentHash: draftContentHash(await minuta(processId)), confirmReplace: true } });

    // ── Contratação Direta ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
    const dws = (await opr.directProcurement.createProcess({ processNumber: `${String((Date.now() + 5) % 100000).padStart(5, "0")}/2026`, object: "Contratação direta sintética (MECHANISM_ONLY)", procurementType: "inexigibilidade", startOption: "sem_dfd", legalBasis: "Art. 74, III, f" } as never)).workspace.id as string;
    const scenario: Record<string, unknown> = { ...E2E_SCENARIO, "processo.naturezaObjeto": "serviço comum" };
    for (const n of minuteNames) scenario[n] = undefined;
    await seedCandidateGoverned({ org: ORG, processId: dws, items: [] } as any, ctr.catalog as any, { tag: `ori-d-${RUN}`, scenario, orgRevision: await orgRevision() } as any);
    const r0 = await record(dws);
    expect((await err(putProcess(mgr, dws, r0, "licitacao")))?.message).toMatch(/origem deste contrato é a Contratação Direta/);
    expect((await err(putProcess(opr, dws, r0, "contratacao_direta")))?.code).toBe("FORBIDDEN");
    expect((await err(putProcess(xmgr, dws, r0, "licitacao")))?.code).toBe("NOT_FOUND");                             // outro órgão: sem revelar o tipo do processo
    expect((await record(dws)).revision).toBe(r0.revision);                                                         // nenhuma recusa gravou
    await seedLegacy(dws, "licitacao");
    const cur: any = await mgr.directProcurement.getRatificationDecision({ workspaceId: dws } as never);
    await mgr.directProcurement.ratify({ workspaceId: dws, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01", basisReference: "Despacho sintético", justification: "Registro sintético de teste (MECHANISM_ONLY).", expectedRevision: cur.currentRevision, idempotencyKey: key("rat") } as never);
    const cws: any = await mgr.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: dws, contractNumber: `${String((Date.now() + 6) % 100000).padStart(5, "0")}/2026`, contractor: "Fornecedora Sintética Ltda", value: 4567.89, term: "12 meses", idempotencyKey: key("ctr") } as never);
    const contractId: string = (cws.workspace ?? cws).id;
    const ratified = JSON.stringify(await rows("SELECT id, outcome, revision, evidence FROM institutional_decisions WHERE organization_id = ? AND subject_id = ? ORDER BY id", [ORG, dws]));
    const view: any = await opr.contractWorkspace.templateComposition({ contractId, kind: "contrato" } as any);
    expect((view.governed?.blockingFields ?? []).map((f: any) => f.path)).toContain("decisoes.origemContratacao");  // pendência explícita, com lugar para registrar
    await gen(dws, contractId);
    const pend = await minuta(dws);
    expect(pend).not.toMatch(LICITACAO);
    expect(pend).not.toMatch(DIRETA);                                                                                // o sistema não preenche a origem
    expect(pend).toMatch(/\[REVISAR[^\]]*Origem do contrato/);
    const k = key("ori-min");
    const putMinute = (origem: string, idempotencyKey: string) => mgr.institutionalTemplates.governed.recordContractMinuteFields({ contractId, source: "PROCESS", catalogVersion: ctr.catalog.version, fields: { "decisoes.origemContratacao": origem }, expectedRevision: 0, confirm: true, idempotencyKey, decision: decision() } as any) as Promise<any>;
    expect((await err(putMinute("licitacao", key("ori-min-x"))))?.message).toMatch(/Contratação Direta/);
    expect((await putMinute("contratacao_direta", k)).replayed).toBe(false);
    expect((await putMinute("contratacao_direta", k)).replayed).toBe(true);
    await recompose(dws, contractId);
    expect(await minuta(dws)).toMatch(DIRETA);
    expect(await minuta(dws)).not.toMatch(LICITACAO);
    expect(JSON.stringify(await rows("SELECT id, outcome, revision, evidence FROM institutional_decisions WHERE organization_id = ? AND subject_id = ? ORDER BY id", [ORG, dws]))).toBe(ratified);   // ratificação e histórico intactos

    // ── Licitação (caso inverso) ────────────────────────────────────────────────────────────────────────────────────────────────────────
    const w = await seedExtraProcess(ORG, `ori-l-${RUN}`, 73);
    await seedCandidateGoverned(w, ctr.catalog as any, { tag: `ori-l-${RUN}`, scenario: { ...E2E_SCENARIO, "processo.naturezaObjeto": "serviço comum", "decisao.origemContratacao": undefined }, orgRevision: await orgRevision() } as any);
    expect((await err(putProcess(mgr, w.processId, await record(w.processId), "contratacao_direta")))?.message).toMatch(/processo é uma Licitação/);
    await seedLegacy(w.processId, "contratacao_direta");
    const lic = await createFromProcurement({ organizationId: ORG, processId: w.processId, contractNumber: `${String((Date.now() + 7) % 100000).padStart(5, "0")}/2026`, contractor: "Outra Fornecedora Ltda", value: 10, correlationId: `ori-lic-${RUN}` });
    await gen(w.processId, lic.id);
    expect(await minuta(w.processId)).not.toMatch(DIRETA);
    expect(await minuta(w.processId)).not.toMatch(LICITACAO);
    const kl = key("ori-lic");
    const rl = await record(w.processId);
    expect((await putProcess(mgr, w.processId, rl, "licitacao", kl)).replayed).toBe(false);                          // correção legítima pela mesma rota (nova revisão)
    expect((await putProcess(mgr, w.processId, rl, "licitacao", kl)).replayed).toBe(true);
    expect((await err(putProcess(mgr, w.processId, rl, "licitacao")))?.code).toBe("CONFLICT");                       // CAS
    await recompose(w.processId, lic.id);
    expect(await minuta(w.processId)).toMatch(LICITACAO);
    expect(await minuta(w.processId)).not.toMatch(DIRETA);
  }, 600_000);

  it.each([
    ["inexigibilidade", "Art. 74, III, f", "Inexigibilidade de licitação", "Dispensa de licitação"],
    ["dispensa", "Art. 75, II", "Dispensa de licitação", "Inexigibilidade de licitação"],
  ] as const)("DIRECT-FORM-INTEGRITY-01 — Direta por %s: forma contraditória é recusada na rota, vira pendência quando legada e nunca aparece na minuta", async (procurementType, legalBasis, canonical, wrong) => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const opr = await caller(U[`${ORG}:operator`], ORG);
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    const ctr = MODEL_PACKAGES.find((x) => x.slug === "contrato-prestacao-servicos")!;
    const instr = MODEL_PACKAGES.find((x) => x.slug === "contratacao-direta")!;
    const FORM = "formaContratacaoDireta";
    const anyForm = /decorrente de (Dispensa|Inexigibilidade) de licitação/;
    const act = { source: "PROCESS" as const, confirm: true as const, catalogVersion: ctr.catalog.version };
    const orgRevision = Number((await rows("SELECT COALESCE(MAX(revision), 0) r FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'institutional.policy' AND subject_id = 'governed-fields'", [ORG]))[0].r);
    const minuteNames = (ctr.catalog as { vars: readonly VariableDef2[] }).vars.filter((v) => v.source === "PROCESS" && (isContractMinutePath(v.path) || v.path === FORM)).map((v) => v.name);
    const dws = (await opr.directProcurement.createProcess({ processNumber: `${String((Date.now() + 11) % 100000).padStart(5, "0")}/2026`, object: "Contratação direta sintética (MECHANISM_ONLY)", procurementType, startOption: "sem_dfd", legalBasis } as never)).workspace.id as string;
    const scenario: Record<string, unknown> = { ...E2E_SCENARIO, "processo.naturezaObjeto": "serviço comum", ...Object.fromEntries(minuteNames.map((n) => [n, undefined])) };
    await seedCandidateGoverned({ org: ORG, processId: dws, items: [] } as any, ctr.catalog as any, { tag: `frm-${procurementType.slice(0, 4)}-${RUN}`, scenario, orgRevision } as any);
    const record = async () => {
      const d = (await rows<{ revision: number; evidence: unknown }>("SELECT revision, evidence FROM institutional_decisions WHERE organization_id = ? AND subject_id = ? AND subject_type = 'procurement.source_fields' ORDER BY revision DESC LIMIT 1", [ORG, dws]))[0];
      const ev = (typeof d.evidence === "string" ? JSON.parse(d.evidence) : d.evidence) as string[];
      return { revision: d.revision, fields: JSON.parse(ev.find((e) => e.startsWith("payload:"))!.slice(8)).sections.PROCESS as Record<string, unknown> };
    };
    const put = (as: any, r: Awaited<ReturnType<typeof record>>, form: string, idempotencyKey = key("frm")) =>
      as.institutionalTemplates.governed.recordProcessFields({ ...act, processId: dws, fields: { ...r.fields, [FORM]: form }, expectedRevision: r.revision, idempotencyKey, decision: decision() }) as Promise<any>;

    // ── Gravação antes da ratificação ───────────────────────────────────────────────────────────────────────────────────────────────────
    const r0 = await record();
    expect((await err(put(mgr, r0, wrong)))?.message).toMatch(/forma da contratação direta/);
    const instrVersion = (instr.catalog as { version: string }).version;
    expect((await err(mgr.institutionalTemplates.governed.recordProcessFields({ ...act, catalogVersion: instrVersion, processId: dws, fields: { "cd.formaContratacao": wrong }, expectedRevision: r0.revision, idempotencyKey: key("frm-i"), decision: decision() } as any)))?.message).toMatch(/forma da contratação direta/);
    expect((await err(put(opr, r0, canonical)))?.code).toBe("FORBIDDEN");
    expect((await err(put(xmgr, r0, wrong)))?.code).toBe("NOT_FOUND");                                                // outro órgão: sem revelar a forma do processo
    expect((await record()).revision).toBe(r0.revision);                                                              // nenhuma recusa gravou
    const k = key("frm-ok");
    expect((await put(mgr, r0, canonical, k)).replayed).toBe(false);
    expect((await put(mgr, r0, canonical, k)).replayed).toBe(true);
    expect((await err(put(mgr, r0, canonical)))?.code).toBe("CONFLICT");                                              // CAS
    // Registro LEGADO contraditório (anterior à recusa): só pelo serviço, na fixture descartável.
    const r1 = await record();
    await new GovernedSourceService(createTemplateWorkflowPorts().catalog).recordProcessFields(ctxOf(ORG), { ...act, processId: dws, fields: { ...r1.fields, [FORM]: wrong }, expectedRevision: r1.revision, idempotencyKey: key("frm-leg"), decision: decision() });

    // O mesmo vale para a INSTRUÇÃO (`cd.formaContratacao`): o legado contraditório não é lido; o coerente é.
    const service = new GovernedSourceService(createTemplateWorkflowPorts().catalog);
    const processSource = async (catalog: unknown, subjects?: { contractId: string }) =>
      ((await resolveSourcesV2({ organizationId: ORG, processId: dws, catalog: catalog as any, asOfDate: "2026-12-01", ...(subjects ? { subjects } : {}) }, ["PROCESS"])).PROCESS?.data ?? {}) as Record<string, any>;
    for (const [form, read] of [[canonical, canonical], [wrong, undefined]] as const) {
      await service.recordProcessFields(ctxOf(ORG), { ...act, catalogVersion: instrVersion, processId: dws, fields: { "cd.formaContratacao": form }, expectedRevision: (await record()).revision, idempotencyKey: key("frm-cd"), decision: decision() });
      expect((await processSource(instr.catalog)).cd?.formaContratacao).toBe(read);
    }
    expect((await record()).fields).toMatchObject({ [FORM]: wrong, "cd.formaContratacao": wrong });                   // o histórico continua como foi gravado

    // ── Ratificação e contrato ──────────────────────────────────────────────────────────────────────────────────────────────────────────
    const cur: any = await mgr.directProcurement.getRatificationDecision({ workspaceId: dws } as never);
    await mgr.directProcurement.ratify({ workspaceId: dws, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01", basisReference: "Despacho sintético", justification: "Registro sintético de teste (MECHANISM_ONLY).", expectedRevision: cur.currentRevision, idempotencyKey: key("rat") } as never);
    const cws: any = await mgr.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: dws, contractNumber: `${String((Date.now() + 12) % 100000).padStart(5, "0")}/2026`, contractor: "Fornecedora Sintética Ltda", value: 4567.89, term: "12 meses", idempotencyKey: key("ctr") } as never);
    const contractId: string = (cws.workspace ?? cws).id;
    const protectedSnap = async () => JSON.stringify([
      await rows("SELECT * FROM institutional_decisions WHERE organization_id = ? AND subject_id = ? ORDER BY id", [ORG, dws]),
      await rows("SELECT * FROM direct_procurement_workspaces WHERE organization_id = ? AND id = ?", [ORG, dws]),
    ]);
    const before = await protectedSnap();
    const putMinute = (as: any, fields: Record<string, unknown>, expectedRevision: number, idempotencyKey = key("frm-min")) =>
      as.institutionalTemplates.governed.recordContractMinuteFields({ ...act, contractId, fields, expectedRevision, idempotencyKey, decision: decision() }) as Promise<any>;
    const origin = { "decisoes.origemContratacao": "contratacao_direta" };
    await putMinute(mgr, origin, 0);

    // ── Leitura do legado: a forma errada não aparece e a certa não é inventada ─────────────────────────────────────────────────────────
    const minuta = async () => (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'contrato'", [ORG, dws]))[0].content;
    const gen = (over: Record<string, unknown> = {}) => mgr.institutionalTemplates.compose.generate({ processId: dws, documentKind: "contrato", documentType: "contrato", scope: {}, title: "Minuta do Contrato (sintética)", subjects: { contractId }, ...over } as any) as Promise<any>;
    await gen();
    expect(await minuta()).toContain("decorrente de ");
    expect(await minuta()).not.toContain(wrong);
    expect(await minuta()).not.toMatch(anyForm);
    const view: any = await opr.contractWorkspace.templateComposition({ contractId, kind: "contrato" } as any);
    expect((view.governed?.blockingFields ?? []).map((f: any) => f.path)).toContain(FORM);                            // pendência explícita, com lugar para registrar

    // ── Correção humana no registro do CONTRATO; a instrução ratificada não é tocada ────────────────────────────────────────────────────
    expect((await err(putMinute(mgr, { ...origin, [FORM]: wrong }, 1)))?.message).toMatch(/forma da contratação direta/);
    expect((await err(putMinute(opr, { ...origin, [FORM]: canonical }, 1)))?.code).toBe("FORBIDDEN");
    expect((await err(putMinute(xmgr, { ...origin, [FORM]: canonical }, 1)))?.code).toBe("NOT_FOUND");
    const km = key("frm-min-ok");
    expect((await putMinute(mgr, { ...origin, [FORM]: canonical }, 1, km)).replayed).toBe(false);
    expect((await putMinute(mgr, { ...origin, [FORM]: canonical }, 1, km)).replayed).toBe(true);
    // Mesmo no registro do contrato, uma forma contraditória gravada por fora da rota não é lida.
    await service.recordContractMinuteFields(ctxOf(ORG), { ...act, contractId, fields: { ...origin, [FORM]: wrong }, expectedRevision: 2, idempotencyKey: key("frm-min-leg"), decision: decision() });
    expect((await processSource(ctr.catalog, { contractId }))[FORM]).toBeUndefined();
    await putMinute(mgr, { ...origin, [FORM]: canonical }, 3);
    expect((await processSource(ctr.catalog, { contractId }))[FORM]).toBe(canonical);
    await gen({ recompose: { expectedContentHash: draftContentHash(await minuta()), confirmReplace: true } });
    expect(await minuta()).toContain(`decorrente de ${canonical} nº`);
    expect(await minuta()).not.toContain(wrong);
    expect(await protectedSnap()).toBe(before);                                                                      // ratificação, registro legado e processo intactos
  }, 600_000);
});
