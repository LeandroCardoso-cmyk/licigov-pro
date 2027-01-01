/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * DIRECT-CONTRACT-EXTINCTION-DELTA-01 — termo de extinção (rescisao) de contrato derivado de Contratação Direta RATIFICADA, em MySQL real
 * (banco descartável), tenant SINTÉTICO (998201 = A, 998202 = X), rotas reais. Cobre:
 *  - lacuna na base: a instrução ratificada recusa fatos pós-contratuais (DIRECT_INSTRUCTION_PROTECTED) e a composição do contrato de origem Direta
 *    ficava ancorada só na licitação (leitura indisponível, composição/exportação NOT_FOUND);
 *  - registro PRÓPRIO da extinção do contrato (`governed.recordContractExtinctionFields`): CAS, idempotência, tenant, papel, caminhos reservados,
 *    contrato de origem licitatória recusado; a instrução, suas decisões e seus documentos permanecem intactos;
 *  - composição pelo motor comum (sujeito = workspace da Direta + contrato pinado), leitura do pin, adoção com pin exato/CAS/replay, exportação
 *    DOCX/PDF (storage em memória), elegibilidade do ciclo de vida (minuta não compõe), sem duplicidade, adotar ≠ extinguir.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (nenhum ato humano/jurídico é simulado; status `vigente` por SQL só na fixture descartável).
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
  cleanupOrgs, decision, governedFieldsFor, publishCandidateModel, seedExtraProcess, setFlag, E2E_SCENARIO, syntheticCnpj,
} from "../helpers/institutionalTemplatesE2eWorld";
import { sampleValue } from "../helpers/institutionalTemplatesBllHarness";
import { createFromProcurement } from "../../services/contractService";
import { isExtinctionPath } from "../../domain/institutionalTemplates/governedSources";
import { processNumberParts } from "../../domain/institutionalTemplates/processYear";

const aiCalls = vi.hoisted(() => ({ llm: 0 }));
vi.mock("../../_core/llm", async (orig) => {
  const actual = await orig<typeof import("../../_core/llm")>();
  return { ...actual, invokeLLM: (async () => { aiCalls.llm++; throw new Error("IA proibida neste smoke"); }) as typeof actual.invokeLLM };
});

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
/**
 * Número do processo com a sequência SEMPRE numérica: o sufixo do relógio em base 36 pode sair só com letras, e aí o número não tem exercício
 * reconhecido (`processNumberParts`), o que reprovava a composição conforme o instante da execução.
 */
const processNumberAt = (ms: number) => `DDE-${ms}/2026`;
const ORG = 998201;
const ORG_X = 998202;
const ORGS = [ORG, ORG_X];

let conn: mysql.Connection;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `dde-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `dde-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-dde-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1", [org, `Prefeitura Sintética DDE ${label}`, `dde-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética DDE ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`dde-${org}-${role}-${RUN}`, `Sintético ${role}`, `dde-${org}-${role}-${RUN}@teste.local`]);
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

describe.skipIf(!DB)("DIRECT-CONTRACT-EXTINCTION-DELTA-01 — termo de extinção de contrato de origem Direta (MySQL real, tenant sintético)", () => {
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
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "dde-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
  }, 120_000);

  afterAll(async () => {
    if (!conn) return;
    await purgeResidue(conn, ORGS);
    await cleanupOrgs(conn, ORGS);
    if (installedReferenceSet) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'dde-synthetic'").catch(() => undefined);
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`dde-%-${RUN}`]).catch(() => {});
    await conn.end();
    expect(aiCalls.llm).toBe(0);
  });

  it("número do processo da fixture tem exercício em qualquer instante, inclusive nos que reprovavam antes", () => {
    const onlyLetters = parseInt("mkabcdef", 36);                                                                     // relógio cujo sufixo em base 36 não tem algarismo
    expect(processNumberParts(`DDE${onlyLetters.toString(36)}/2026`).year).toBeNull();                                // a causa: número montado como antes
    for (const ms of [onlyLetters, onlyLetters + 1, Date.parse("2026-12-31T23:59:59.999-03:00"), Date.parse("2027-01-01T00:00:00Z"), Date.now()]) {
      const number = processNumberAt(ms);
      expect(number.length).toBeLessThanOrEqual(60);                                                                     // process_number varchar(60)
      expect(processNumberParts(number)).toEqual({ year: 2026, sequence: `DDE-${ms}` });
    }
  });

  it("Direta ratificada → contrato → composição do termo de extinção → pin/adoção; negativos; instrução da Direta intacta", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const opr = await caller(U[`${ORG}:operator`], ORG);
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    const ext = MODEL_PACKAGES.find((x) => x.slug === "termo-extincao-contratual" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    await publishCandidateModel(ORG, ext.slug, key);
    // Identidade institucional do órgão (autoridade que assina o termo): dado do ÓRGÃO, registrado uma vez (mesma rota do fluxo licitatório).
    await mgr.institutionalTemplates.governed.recordOrganizationFields({ source: "IDENTITY", catalogVersion: ext.catalog.version, fields: governedFieldsFor("IDENTITY", {}, ext.catalog as any), expectedRevision: 0, confirm: true, idempotencyKey: key("org-id"), decision: decision() } as any);

    // Contratação Direta: fatos da INSTRUÇÃO (natureza do objeto, objeto resumido) registrados ANTES da ratificação, como no fluxo real.
    const dws = (await opr.directProcurement.createProcess({ processNumber: processNumberAt(Date.now()), object: "Contratação direta sintética (MECHANISM_ONLY)", procurementType: "inexigibilidade", startOption: "sem_dfd", legalBasis: "Art. 74, III, f" } as never)).workspace.id as string;
    const pf = governedFieldsFor("PROCESS", { ...E2E_SCENARIO, "processo.naturezaObjeto": "serviço comum" }, ext.catalog as any);
    delete pf.numeroProcesso; delete pf.ano;
    const extinctionFields = Object.fromEntries(Object.entries(pf).filter(([path]) => isExtinctionPath(path)));
    const instructionFields = Object.fromEntries(Object.entries(pf).filter(([path]) => !isExtinctionPath(path)));
    expect(Object.keys(extinctionFields).length).toBeGreaterThan(5);
    await mgr.institutionalTemplates.governed.recordProcessFields({ processId: dws, source: "PROCESS", catalogVersion: ext.catalog.version, fields: instructionFields, expectedRevision: 0, confirm: true, idempotencyKey: key("pf"), decision: decision() } as any);
    // RATIFICADA (decisão real do servidor sobre o workspace sintético) e contrato derivado dela.
    const cur: any = await mgr.directProcurement.getRatificationDecision({ workspaceId: dws } as never);
    await mgr.directProcurement.ratify({ workspaceId: dws, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01", basisReference: "Despacho sintético", justification: "Registro sintético de teste (MECHANISM_ONLY).", expectedRevision: cur.currentRevision, idempotencyKey: key("rat") } as never);
    const ws: any = await mgr.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: dws, contractNumber: `${String(Date.now() % 100000).padStart(5, "0")}/2026`, contractor: "Fornecedora Sintética Ltda", value: 4567.89, term: "12 meses", idempotencyKey: key("ctr") } as never);
    const contractId: string = (ws.workspace ?? ws).id;
    expect((await rows("SELECT origin_type FROM contract_workspaces WHERE id = ?", [contractId]))[0].origin_type).toBe("contratacao_direta");
    const cFields = governedFieldsFor("CONTRACT", {}, ext.catalog as any);
    for (const v of (ext.catalog as { vars: readonly VariableDef2[] }).vars) {
      if (v.source === "CONTRACT" && v.name.startsWith("pos.") && !["numero", "ano", "contratado.razaoSocial", "valorTotal"].includes(v.path)) cFields[v.path] = v.path === "contratado.cnpj" ? syntheticCnpj(ORG + 7) : sampleValue(v);
    }
    await mgr.institutionalTemplates.governed.recordContractFields({ contractId, source: "CONTRACT", catalogVersion: ext.catalog.version, fields: cFields, expectedRevision: 0, confirm: true, idempotencyKey: key("cf"), decision: decision() } as any);

    const lineage = () => rows<{ id: string; version: number; metadata: unknown }>("SELECT id, version, metadata FROM official_documents WHERE tenant_id = ? AND lineage_id = ? ORDER BY version",
      [ORG, computeLineageId({ tenantId: ORG, businessDomain: "contratos", documentType: "rescisao" as any, origin: contractId })]);
    const directSnap = async () => JSON.stringify([
      await rows("SELECT * FROM direct_procurement_workspaces WHERE organization_id = ? AND id = ?", [ORG, dws]),
      await rows("SELECT id, kind, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind <> 'rescisao' ORDER BY id", [ORG, dws]),
      await rows("SELECT id, outcome, revision FROM institutional_decisions WHERE organization_id = ? AND subject_id = ? ORDER BY id", [ORG, dws]),
    ]);
    const snap0 = await directSnap();
    const statusOf = async () => (await rows<{ status: string }>("SELECT status FROM contract_workspaces WHERE id = ?", [contractId]))[0].status;

    // ── Lacuna reproduzida na base: fatos da extinção no registro da INSTRUÇÃO ratificada são recusados (proteção preservada) ─────────────
    const protectedWrite = await err(mgr.institutionalTemplates.governed.recordProcessFields({ processId: dws, source: "PROCESS", catalogVersion: ext.catalog.version, fields: { ...instructionFields, ...extinctionFields }, expectedRevision: 1, confirm: true, idempotencyKey: key("pf-prot"), decision: decision() } as any));
    expect(protectedWrite?.message).toMatch(/DIRECT_INSTRUCTION_PROTECTED/);
    // Enquanto a extinção não tem registro próprio, a leitura aponta a pendência (e oferece a entrada NO REGISTRO DO CONTRATO, não no da instrução).
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE organization_id = ? AND id = ?", [ORG, contractId]);
    const vPend: any = await opr.contractWorkspace.templateComposition({ contractId, kind: "rescisao" } as any);
    expect(vPend.subjectKind).toBe("direta");
    expect(vPend.preflight?.missingValues?.length, "lacunas explícitas (nada inventado)").toBeGreaterThan(0);
    expect(vPend.governedTarget).toEqual({ kind: "contract_extinction", contractId });
    const offered: string[] = (vPend.governed?.blockingFields ?? []).map((f: any) => f.path);
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.every((path) => isExtinctionPath(path))).toBe(true);                                              // só fatos da extinção; nenhum da instrução
    // Registro próprio da extinção do CONTRATO: negativos (órgão alheio, contrato inexistente, caminho da instrução, sem confirmação, papel insuficiente).
    const recExt = (as: any, over: Record<string, unknown> = {}) => as.institutionalTemplates.governed.recordContractExtinctionFields({ contractId, source: "PROCESS", catalogVersion: ext.catalog.version, fields: extinctionFields, expectedRevision: 0, confirm: true, idempotencyKey: key("ext"), decision: decision(), ...over } as any) as Promise<any>;
    expect((await err(recExt(xmgr)))?.code).toBe("NOT_FOUND");
    expect((await err(recExt(mgr, { contractId: "contrato-inexistente" })))?.code).toBe("NOT_FOUND");
    expect((await err(recExt(opr)))?.code).toBe("FORBIDDEN");
    expect((await err(recExt(mgr, { fields: { ...extinctionFields, naturezaObjeto: "bem comum" } })))?.message).toMatch(/INSTRUMENT_FIELD_OWNED/);
    expect((await err(recExt(mgr, { confirm: false })))).not.toBeNull();
    expect(await directSnap()).toBe(snap0);                                                                           // nenhuma recusa tocou a instrução
    const kExt = key("ext-ok");
    const okExt = await recExt(mgr, { idempotencyKey: kExt });
    expect(okExt.replayed).toBe(false);
    expect((await recExt(mgr, { idempotencyKey: kExt })).replayed).toBe(true);                                       // replay idempotente
    expect((await err(recExt(mgr, { idempotencyKey: key("ext-stale") })))?.message).toMatch(/revis|CONFLICT|STALE|outra pessoa/i);   // CAS: revisão 0 já consumida
    expect(await directSnap()).toBe(snap0);                                                                           // instrução, decisões e documentos da Direta intactos

    // ── Contrato ainda em minuta: a elegibilidade do ciclo de vida vale também para a origem Direta (pendência explícita, nada composto) ─────
    await conn.execute("UPDATE contract_workspaces SET status = 'minuta' WHERE organization_id = ? AND id = ?", [ORG, contractId]);
    const vMinuta: any = await opr.contractWorkspace.templateComposition({ contractId, kind: "rescisao" } as any);
    expect(vMinuta.canCompose).toBe(false);
    expect(String(vMinuta.compositionBlockedReason)).toMatch(/minuta|extin/i);

    // Contrato formalizado (vigente: mudança SQL só na fixture descartável, MECHANISM_ONLY — não é a ativação governada).
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE organization_id = ? AND id = ?", [ORG, contractId]);
    const v0: any = await opr.contractWorkspace.templateComposition({ contractId, kind: "rescisao" } as any);
    expect(v0.documentKind).toBe("rescisao");
    expect(v0.subjectKind).toBe("direta");
    expect(v0.processId).toBe(dws);
    expect(v0.model.status).not.toBe("UNAVAILABLE");
    expect(v0.compositionBlockedReason, "pendências da composição").toBeNull();
    expect(v0.canCompose).toBe(true);

    // Composição pelo MESMO motor/rota comum (alvo = a origem Direta do contrato); negativos primeiro.
    const gen = (as: any = mgr, over: Record<string, unknown> = {}) => as.institutionalTemplates.compose.generate({ processId: dws, documentKind: "extincao", documentType: "rescisao", scope: {}, title: "Termo de Extinção (sintético)", subjects: { contractId }, ...over } as any) as Promise<any>;
    expect((await err(gen(xmgr)))?.code).toBe("NOT_FOUND");                                                         // outro tenant: indistinguível de inexistente
    expect((await err(gen(mgr, { subjects: { contractId: "contrato-inexistente" } })))).not.toBeNull();            // contrato forjado/inexistente
    expect((await rows("SELECT id FROM generated_documents WHERE organization_id = ? AND kind = 'rescisao'", [ORG])).length).toBe(0);
    const c1 = await gen();
    expect(c1.replayed).toBe(false);
    const draft = (await rows<{ id: string; content: string; process_id: string }>("SELECT id, content, process_id FROM generated_documents WHERE organization_id = ? AND kind = 'rescisao'", [ORG]));
    expect(draft).toHaveLength(1);
    expect(draft[0].process_id).toBe(dws);
    const draftId = draft[0].id;
    expect((await rows("SELECT id FROM generated_documents WHERE organization_id = ? AND kind = 'rescisao'", [ORG])).length).toBe(1);   // sem duplicidade
    expect(await directSnap()).toBe(snap0);                                                                          // instrução/ratificação da Direta intactas

    const view: any = await opr.contractWorkspace.contractComposedTerm({ contractId, kind: "rescisao" });
    expect(view.draft).toMatchObject({ id: draftId, processId: dws });
    expect(view.formalized).toBe(false);
    const content = draft[0].content;
    expect(content).not.toMatch(/\[REVISAR/);                                                                         // modelo de extinção compõe sem marcador com os dados governados
    const adopt = (over: Record<string, unknown> = {}, as: any = mgr) => as.contractWorkspace.adoptComposedExtinctionTerm({ contractId, generatedDocumentId: draftId, contentHash: draftContentHash(content), idempotencyKey: key("adopt"), ...over } as any) as Promise<any>;
    expect((await err(adopt({ contentHash: "0".repeat(64) })))?.message).toMatch(/COMPOSED_TERM_STALE/);               // pin que não confere
    expect((await err(adopt({}, opr)))?.code).toBe("FORBIDDEN");                                                     // autorização insuficiente
    expect((await err(adopt({}, xmgr)))?.code).toBe("NOT_FOUND");                                                    // outro tenant
    expect((await lineage()).length).toBe(0);
    const k = key("adopt-ok");
    const adopted = await adopt({ idempotencyKey: k });
    expect(adopted.replayed).toBe(false);
    expect((await lineage()).length).toBe(1);
    expect(String((await lineage())[0].metadata)).toContain(draftId);                                                // proveniência: rascunho + hash
    expect(((await adopt({ idempotencyKey: k })) as any).replayed).toBe(true);                                       // replay
    const st: any = await opr.contractWorkspace.contractLifecycleState({ contractId } as any);
    expect(st.extinctionTerm).toBeTruthy();                                                                          // pin do termo visível no ciclo de vida
    expect(await statusOf()).toBe("vigente");                                                                        // adotar ≠ extinguir
    expect(await directSnap()).toBe(snap0);
    // Exportação exata (DOCX/PDF) pela rota comum, com a Direta como sujeito (storage em memória — sem S3).
    const targets: any = await opr.procurementProcess.draftExportTargets({ processId: dws, subjectKind: "direta" });
    const t = targets.targets.find((x: any) => x.kind === "rescisao");
    expect(t, "alvo de exportação da extinção (Direta)").toBeTruthy();
    for (const f of ["docx", "pdf"] as const) {
      const exp: any = await opr.procurementProcess.exportDraftSnapshot({ processId: dws, subjectKind: "direta", kind: "rescisao", pin: { documentId: t.documentId, revision: t.currentRevision, contentHash: draftContentHash(content) }, mode: "INDIVIDUAL", formats: [f] });
      expect(String(exp.url)).toMatch(/^memory:\/\//);
    }
    // Contrato de origem LICITATÓRIA: o registro da extinção da Direta é recusado (a extinção dele segue no registro do processo, inalterada).
    const w = await seedExtraProcess(ORG, `dde-${RUN}`, 61);
    const lic = await createFromProcurement({ organizationId: ORG, processId: w.processId, contractNumber: `${String(Date.now() % 100000 + 1).padStart(5, "0")}/2026`, contractor: "Outra Fornecedora Ltda", value: 10, correlationId: `dde-lic-${RUN}` });
    const refused = await err(recExt(mgr, { contractId: lic.id, idempotencyKey: key("ext-lic") }));
    expect(refused?.code).toBe("BAD_REQUEST");
    expect(refused?.message).toMatch(/Contratação Direta/);
    // Composição de extinção da Direta com contrato de origem licitatória (vínculo cruzado) e vice-versa: recusadas.
    expect((await err(gen(mgr, { subjects: { contractId: lic.id } })))).not.toBeNull();
    expect((await rows("SELECT id FROM generated_documents WHERE organization_id = ? AND kind = 'rescisao'", [ORG])).length).toBe(1);
  }, 600_000);
});
