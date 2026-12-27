/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * DIRECT-PROCUREMENT-COMPOSITION-FAST-01 — jornada da MINUTA da Instrução da Contratação Direta (fixture equivalente ao CD01) em MySQL real
 * descartável, tenant SINTÉTICO, rotas reais e o MESMO pedido montado pela tela (`composeRequest` do cliente).
 *
 *  J1  modelo `contr_direta` vinculado reconhecido na revisão EXATA (id + nº + hash semântico) pela leitura da jornada
 *  J2  versões oficiais citáveis expostas; sem escolha humana ⇒ PINS_REQUIRED (o servidor nunca escolhe "a última")
 *  J3  pré-verificação com os pins: compõe com pendências explícitas (decisões/dados não registrados) — nada inventado
 *  J4  composição pela rota comum: rascunho + M1 + versão `gerado`; marcadores [REVISAR]; etapa, ratificação e publicação inalteradas; sem IA
 *  J5  replay idempotente (mesmo M1, nenhuma versão nova); revisão = edição governada (CAS + idempotência + ledger)
 *  J6  exportação PDF/DOCX da minuta exata (sujeito tipado `direta`)
 *  J7  RBAC (viewer lê, não compõe nem edita) e isolamento (outro órgão ≡ inexistente)
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (nenhuma revisão humana é atestada).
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
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { getTemplateCompositionPorts } from "../../services/institutionalTemplates/portsRegistry";
import { createTemplateIssuanceHook } from "../../services/institutionalTemplates/templateCompositionService";
import { UNISSUED_DRAFT_MARKING } from "@shared/documentMarkers";
import { neutralizePesquisaPending } from "../helpers/neutralizePendingText";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { cleanupOrgs, publishCandidateModel, seedCandidateGoverned, seedCanonicalItems, setFlag, E2E_SCENARIO, syntheticCnpj, U_MANAGER } from "../helpers/institutionalTemplatesE2eWorld";
import { createDirectProcurementWorkspace } from "../../domain/directProcurementWorkspace";
import { createDirectProcurementWorkspaceWithInitialEvent } from "../../db/directProcurement";
import { recordContextAssertions } from "../../services/canonicalContextService";
import { blockingFieldWrites, composeRequest, effectivePins, missingOfficialDocuments, type ReferenceView } from "../../../client/src/lib/directInstructionComposition";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG_A = 996571;
const ORG_X = 996572;
const ORGS = [ORG_A, ORG_X];

let conn: mysql.Connection;
let installedReferenceSet = false;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `dic-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `dic-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
    correlationId: `corr-dic-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética DIC ${label}`, `dic-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética DIC ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`dic-${org}-${role}-${RUN}`, `Sintético ${role}`, `dic-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
const docxText = async (b: Buffer) => (await mammoth.extractRawText({ buffer: b })).value;

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("DIRECT-PROCUREMENT-COMPOSITION-FAST-01 — minuta da instrução na jornada da Contratação Direta (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if (Number((await rows<{ n: number }>("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'"))[0].n) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "dic-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG_A, "A");
    await setupOrg(ORG_X, "X");
  }, 120_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, ORGS);
    if (installedReferenceSet) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'dic-synthetic'").catch(() => undefined);
    await conn.end();
  });

  it("J1–J7: reconhece o modelo, compõe com pendências, revisa, exporta e preserva etapa/RBAC/isolamento", async () => {
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1", [ORG_A, U_MANAGER]);
    const ws = await createDirectProcurementWorkspaceWithInitialEvent(
      createDirectProcurementWorkspace({ organizationId: ORG_A, processNumber: `2026/${String(Date.now() % 1000000).padStart(6, "0")}`, object: "Aquisição sintética de material de expediente (CD01-equivalente)", procurementType: "dispensa", startOption: "criar_dfd", responsibleUser: U[`${ORG_A}:manager`], correlationId: `dic-cd-${RUN}` }),
      { actor: "e2e", summary: "workspace sintético", correlationId: `dic-cd-${RUN}` },
    );
    await seedCanonicalItems(ORG_A, ws.id, `dic-${RUN}`, `dic-${RUN}`);
    await recordContextAssertions({
      organizationId: ORG_A, processId: ws.id, correlationId: `dic-unit-${RUN}`,
      facts: [{ path: "demand.requestingUnit", value: "Secretaria Municipal Sintética de Administração", sourceType: "process", sourceId: ws.id, sourceVersion: "create", status: "confirmed", actorUserId: U[`${ORG_A}:manager`], basisValueHash: null }],
    });
    const w = { org: ORG_A, processId: ws.id } as Parameters<typeof seedCandidateGoverned>[0];
    const mgr = await caller(U[`${ORG_A}:manager`], ORG_A);
    const opr = await caller(U[`${ORG_A}:operator`], ORG_A);
    const vwr = await caller(U[`${ORG_A}:viewer`], ORG_A);

    // Pré-condição do cenário (mesmo pipeline já homologado): Pesquisa, ETP e TR da Direta compostos e EMITIDOS sobre o workspace. Só os campos
    // desses dois documentos são registrados — os dados próprios da instrução (decisões da autoridade) NÃO são: devem virar pendência.
    let revs = { orgRevision: 0, processRevision: 0 };
    const emit = async (kind: string) => {
      const [d] = await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, ws.id, kind]);
      const r = (await mgr.procurementProcess.promoteOfficial({ processId: ws.id, subjectKind: "direta", kind, idempotencyKey: key(`emit-${kind}`), expectedContentHash: draftContentHash(await neutralizePesquisaPending(mgr, { processId: ws.id, subjectKind: "direta", kind, content: d.content, idempotencyKey: key(`emit-edit-${kind}`) })), reason: "Versão preparatória sintética (MECHANISM_ONLY)." } as any)) as any;
      return { documentId: r.officialDocument.id as string, version: r.officialDocument.version as number, contentHash: r.officialDocument.contentHash as string };
    };
    const prep = async (slug: string, kind: string, pins?: Record<string, unknown>) => {
      const p = MODEL_PACKAGES.find((x) => x.slug === slug && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
      await publishCandidateModel(ORG_A, slug, key);
      revs = await seedCandidateGoverned(w, p.catalog as any, { tag: `dic-${slug}-${RUN}`, ...revs, scenario: { ...E2E_SCENARIO } });
      await mgr.institutionalTemplates.compose.generate({ processId: ws.id, documentKind: kind, documentType: kind, scope: {}, title: `${p.displayName} (sintético)`, ...(pins ? { officialPins: pins } : {}) } as any);
    };
    await prep("pesquisa-precos", "pesquisa_precos");
    const pesquisaPin = await emit("pesquisa_precos");
    await prep("etp", "etp", { PESQUISA: pesquisaPin });
    const etpPin = await emit("etp");
    await prep("tr-bens-servicos", "tr", { ETP: etpPin, PESQUISA: pesquisaPin });
    const trPin = await emit("tr");

    // Modelo da instrução DISPONIBILIZADO e VINCULADO (mecanismo de teste no banco descartável; não é promoção nem revisão jurídica).
    const published = await publishCandidateModel(ORG_A, "contratacao-direta", key);
    const [rev] = await rows<{ id: string; revision: number; semantic_hash: string; status: string }>("SELECT id, revision, semantic_hash, status FROM institutional_template_revisions WHERE id = ?", [published.revisionId]);

    // J1 — modelo reconhecido na revisão EXATA, pela leitura da jornada (operator e viewer).
    const base = (await opr.directProcurement.getInstructionComposition({ workspaceId: ws.id })) as any;
    expect(base.model).toMatchObject({ status: "BOUND", identityId: published.identityId, revisionId: rev.id, revision: rev.revision, semanticHash: rev.semantic_hash, revisionStatus: "PUBLISHED" });
    expect(base.draft).toBeNull();
    // J2 — referências: TR e Pesquisa obrigatórios com a versão oficial VIGENTE; ETP só no ramo condicional; nada escolhido pelo servidor.
    const refs = base.references as ReferenceView[];
    expect(refs.find((r) => r.kind === "TR")).toMatchObject({ required: true, current: { documentId: trPin.documentId, version: trPin.version, contentHash: trPin.contentHash } });
    expect(refs.find((r) => r.kind === "PESQUISA")).toMatchObject({ required: true, current: { documentId: pesquisaPin.documentId, version: pesquisaPin.version } });
    expect(refs.find((r) => r.kind === "ETP")).toMatchObject({ required: false, current: { documentId: etpPin.documentId } });   // só no ramo «ETP elaborado»
    expect(missingOfficialDocuments(refs)).toEqual([]);
    // DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01 — sem escolha humana, a minuta é elaborável: os documentos não escolhidos ficam pendentes.
    expect(base.preflight).toMatchObject({ status: "READY_FOR_COMPOSITION", pendingReferences: expect.arrayContaining(["TR", "PESQUISA", "ETP"]) });

    // J3 — a pessoa escolhe as versões exatas (mesma função da tela); pré-verificação sem escrita. Pin inexistente/superado nunca é enviado.
    const countGenerated = async () => (await rows("SELECT id FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'instrucao_direta'", [ORG_A, ws.id])).length;
    expect(Object.keys(effectivePins(refs, { TR: trPin, PESQUISA: pesquisaPin, ETP: { documentId: "x", version: 1, contentHash: "0".repeat(64) } })).sort()).toEqual(["PESQUISA", "TR"]);
    // Número do DFD não registrado e decisão «ETP elaborado» pendente: NÃO bloqueiam a minuta (lacuna/decisão pendente explícitas).
    const partial = (await opr.directProcurement.getInstructionComposition({ workspaceId: ws.id, officialPins: effectivePins(refs, { TR: trPin, PESQUISA: pesquisaPin }) as any })) as any;
    expect(partial.preflight.status, JSON.stringify(partial.preflight)).toBe("READY_FOR_COMPOSITION");
    expect(partial.preflight.pendingReferences).toEqual(["ETP"]);
    expect(partial.preflight.missingValues).toContain("referencia.numeroDfd");
    expect(partial.governed.blockingFields).toEqual(expect.arrayContaining([expect.objectContaining({ name: "referencia.numeroDfd", source: "LIFECYCLE" })]));
    expect(partial.governed.catalogVersion).toBe(published.catalogVersion);
    const pins = effectivePins(refs, { TR: trPin, PESQUISA: pesquisaPin, ETP: etpPin });
    expect(Object.keys(pins).sort()).toEqual(["ETP", "PESQUISA", "TR"]);
    const pre = (await opr.directProcurement.getInstructionComposition({ workspaceId: ws.id, officialPins: pins as any })) as any;
    expect(pre.preflight.status, JSON.stringify(pre.preflight)).toBe("READY_FOR_COMPOSITION");
    expect(pre.preflight.pendingReferences).toEqual([]);
    expect(pre.preflight.pendingDecisions.length + pre.preflight.missingValues.length).toBeGreaterThan(0);   // pendências explícitas
    expect(await countGenerated()).toBe(0);   // leitura nunca grava

    // Estado ANTES da composição: etapa, ratificação, publicações e execuções de IA.
    const stageOf = async () => (await rows<{ current_stage: string; status: string }>("SELECT current_stage, status FROM direct_procurement_workspaces WHERE id = ? AND organization_id = ?", [ws.id, ORG_A]))[0];
    const stageBefore = await stageOf();
    const decisionsBefore = (await rows("SELECT id FROM institutional_decisions WHERE organization_id = ?", [ORG_A])).length;
    const aiBefore = (await rows("SELECT id FROM ai_orchestrations WHERE organization_id = ?", [ORG_A])).length;

    // J4 — composição pelo MESMO pedido da tela (operator; sem ratificação, parecer ou publicação).
    const req = composeRequest({ workspaceId: ws.id, processNumber: ws.processNumber, pins, draftHash: null, confirmReplace: false });
    const g1 = (await opr.institutionalTemplates.compose.generate(req as any)) as any;
    expect(g1.replayed).toBe(false);
    expect(g1.officialDocument).toMatchObject({ version: 1 });
    const [draft] = await rows<{ id: string; content: string; title: string }>("SELECT id, content, title FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'instrucao_direta'", [ORG_A, ws.id]);
    expect(draft.title).toBe(`Instrução da Contratação Direta — Processo ${ws.processNumber}`);
    expect(draft.content).toMatch(/\[REVISAR:/);                       // pendência preservada, nunca inventada
    expect(draft.content).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    expect(draft.content).toContain(`versão ${trPin.version}`);
    expect(await stageOf()).toEqual(stageBefore);                        // etapa e situação intactas
    expect((await rows("SELECT id FROM institutional_decisions WHERE organization_id = ?", [ORG_A])).length).toBe(decisionsBefore);
    expect((await rows("SELECT id FROM ai_orchestrations WHERE organization_id = ?", [ORG_A])).length).toBe(aiBefore);
    expect(await rows("SELECT id FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'instrucao_direta' AND status = 'emitido'", [ORG_A, ws.id])).toHaveLength(0);
    const [m1] = await rows<{ id: string; template_revision_id: string }>("SELECT id, template_revision_id FROM document_composition_manifests WHERE organization_id = ? AND id = ?", [ORG_A, g1.generationManifestId]);
    expect(m1.template_revision_id).toBe(rev.id);                       // M1 fixa a revisão exata

    const after = (await opr.directProcurement.getInstructionComposition({ workspaceId: ws.id, officialPins: pins as any })) as any;
    expect(after.draft).toMatchObject({ id: draft.id, composedByTemplate: true, generationManifestId: g1.generationManifestId, templateRevisionId: rev.id, contentHash: draftContentHash(draft.content) });
    expect(after.review.unresolvedMarkers.count).toBeGreaterThan(0);
    expect(after.reviewNotice).toMatch(/revisão humana obrigatória/);

    // J5 — replay idempotente (mesmo M1; nenhuma versão `gerado` nova) com o pedido de recomposição da tela.
    const g2 = (await opr.institutionalTemplates.compose.generate(composeRequest({ workspaceId: ws.id, processNumber: ws.processNumber, pins, draftHash: after.draft.contentHash, confirmReplace: false }) as any)) as any;
    expect(g2.replayed).toBe(true);
    expect(g2.generationManifestId).toBe(g1.generationManifestId);
    expect(await rows("SELECT id FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'instrucao_direta'", [ORG_A, ws.id])).toHaveLength(1);

    // J5 — revisão humana do texto pela edição governada (CAS + idempotência + ledger). Texto NEUTRO: não atesta conferência.
    const edited = `${draft.content}\n\nNota de elaboração: trecho acrescentado em teste sintético (MECHANISM_ONLY).`;
    const editInput = { processId: ws.id, subjectKind: "direta", kind: "instrucao_direta", content: edited, expectedContentHash: draftContentHash(draft.content), idempotencyKey: key("edit") };
    await opr.procurementProcess.saveReviewableDraft(editInput as any);
    const replayEdit = (await opr.procurementProcess.saveReviewableDraft(editInput as any)) as any;   // mesma chave ⇒ mesma resposta
    expect(replayEdit.document.content).toBe(edited);
    expect((await err(opr.procurementProcess.saveReviewableDraft({ ...editInput, content: `${edited}!`, idempotencyKey: key("edit-stale") } as any)))?.code).toBe("CONFLICT");
    expect((await err(opr.procurementProcess.saveReviewableDraft({ ...editInput, subjectKind: undefined, idempotencyKey: key("edit-lic") } as any)))?.code).toBe("NOT_FOUND");
    expect(await rows("SELECT id FROM generated_document_edits WHERE organization_id = ? AND generated_document_id = ? AND operation = 'human_edit'", [ORG_A, draft.id])).not.toHaveLength(0);
    const reviewed = (await opr.directProcurement.getInstructionComposition({ workspaceId: ws.id })) as any;
    expect(reviewed.draft.content).toBe(edited);
    expect(await stageOf()).toEqual(stageBefore);

    // J6 — exportação PDF e DOCX da minuta EXATA (revisão corrente) pelo exportador comum, sujeito tipado `direta`.
    const target = ((await opr.procurementProcess.draftExportTargets({ processId: ws.id, subjectKind: "direta" } as any)) as any).targets.find((t: any) => t.kind === "instrucao_direta");
    expect(target?.documentId).toBe(draft.id);
    for (const format of ["docx", "pdf"] as const) {
      const ex = (await opr.procurementProcess.exportDraftSnapshot({ processId: ws.id, subjectKind: "direta", kind: "instrucao_direta", pin: { documentId: draft.id, revision: target.currentRevision, contentHash: draftContentHash(edited) }, mode: "INDIVIDUAL", formats: [format] } as any)) as any;
      const bytes = STORED.get(String(ex.url).replace(/^memory:\/\//, ""))!;
      expect(bytes.length).toBeGreaterThan(500);
      if (format === "docx") expect(await docxText(bytes)).toContain("Nota de elaboração");
      else expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    }

    // J7 — RBAC: viewer lê, mas não compõe nem edita. Isolamento: outro órgão não lê, não compõe, não exporta.
    expect(((await vwr.directProcurement.getInstructionComposition({ workspaceId: ws.id })) as any).model.status).toBe("BOUND");
    expect((await err(vwr.institutionalTemplates.compose.generate(req as any)))?.code).toBe("FORBIDDEN");
    expect((await err(vwr.procurementProcess.saveReviewableDraft({ ...editInput, content: "x", idempotencyKey: key("edit-v") } as any)))?.code).toBe("FORBIDDEN");
    const xop = await caller(U[`${ORG_X}:operator`], ORG_X);
    expect((await err(xop.directProcurement.getInstructionComposition({ workspaceId: ws.id })))?.code).toBe("NOT_FOUND");
    expect((await err(xop.institutionalTemplates.compose.generate(req as any)))?.code).toBe("NOT_FOUND");
    expect((await err(xop.procurementProcess.exportDraftSnapshot({ processId: ws.id, subjectKind: "direta", kind: "instrucao_direta", pin: { documentId: draft.id, revision: 1, contentHash: draftContentHash(draft.content) }, mode: "INDIVIDUAL", formats: ["pdf"] } as any)))?.code).toBe("NOT_FOUND");
  }, 300_000);

  it("CD01 incompleto (DIRECT-PROCUREMENT-PROGRESSIVE-DRAFT-01): elabora a minuta sem TR/Pesquisa/ETP emitidos nem número do DFD — pendências explícitas, emissão STRICT recusada", async () => {
    // Mesmo órgão do caso anterior (modelo DR01-equivalente já disponibilizado e vinculado no banco descartável). Workspace NOVO só com
    // itens e unidade: nenhum documento preparatório emitido, nenhum dado da instrução registrado, nenhuma decisão institucional.
    const ws = await createDirectProcurementWorkspaceWithInitialEvent(
      createDirectProcurementWorkspace({ organizationId: ORG_A, processNumber: `2026/${String((Date.now() + 7) % 1000000).padStart(6, "0")}`, object: "Aquisição sintética de material de limpeza (CD01 incompleto)", procurementType: "dispensa", startOption: "criar_dfd", responsibleUser: U[`${ORG_A}:manager`], correlationId: `dic-inc-${RUN}` }),
      { actor: "e2e", summary: "workspace sintético incompleto", correlationId: `dic-inc-${RUN}` },
    );
    await seedCanonicalItems(ORG_A, ws.id, `dic-inc-${RUN}`, `dic-inc-${RUN}`);
    // Caso independente: disponibiliza/vincula o modelo só se o caso anterior não o fez (mecanismo de teste no banco descartável).
    if (!(await rows("SELECT id FROM institutional_template_identities WHERE organization_id = ? AND slug = 'contratacao-direta'", [ORG_A])).length) {
      await publishCandidateModel(ORG_A, "contratacao-direta", key);
    }
    const opr = await caller(U[`${ORG_A}:operator`], ORG_A);
    const mgr = await caller(U[`${ORG_A}:manager`], ORG_A);
    const official = async () => rows("SELECT id, document_type, status FROM official_documents WHERE tenant_id = ? AND origin = ?", [ORG_A, ws.id]);
    expect(await official()).toHaveLength(0);
    const decisionsBefore = (await rows("SELECT id FROM institutional_decisions WHERE organization_id = ?", [ORG_A])).length;
    const aiBefore = (await rows("SELECT id FROM ai_orchestrations WHERE organization_id = ?", [ORG_A])).length;
    const stageOf = async () => (await rows<{ current_stage: string; status: string }>("SELECT current_stage, status FROM direct_procurement_workspaces WHERE id = ? AND organization_id = ?", [ws.id, ORG_A]))[0];
    const stageBefore = await stageOf();

    // Leitura: referências sem versão oficial, pré-verificação PRONTA com pendências; nada bloqueia a elaboração.
    const view = (await opr.directProcurement.getInstructionComposition({ workspaceId: ws.id })) as any;
    expect(view.model.status).toBe("BOUND");
    expect((view.references as ReferenceView[]).every((r) => r.current === null)).toBe(true);
    expect(missingOfficialDocuments(view.references)).toEqual(expect.arrayContaining(["TR", "PESQUISA"]));
    expect(view.preflight.status, JSON.stringify(view.preflight)).toBe("READY_FOR_COMPOSITION");
    expect(view.preflight.pendingReferences).toEqual(expect.arrayContaining(["TR", "PESQUISA", "ETP"]));
    expect(view.preflight.missingValues).toEqual(expect.arrayContaining(["referencia.documentoDefinicaoObjeto", "pesquisaPrecos.referencia", "referencia.numeroDfd"]));
    expect(view.preflight.pendingDecisions).toContain("decisao.etpElaborado");
    // O número do DFD (lacuna da minuta, exigido na emissão) continua REGISTRÁVEL pela tela (auditoria P1).
    expect(view.governed.blockingFields).toEqual(expect.arrayContaining([expect.objectContaining({ name: "referencia.numeroDfd", source: "LIFECYCLE", path: "numeroDfd" })]));
    expect(view.governed.blockingFields.every((f: any) => f.type !== "document_ref")).toBe(true);   // documentos nunca são digitados

    // Elaboração pela MESMA rota/pedido da tela, sem pins.
    const g = (await opr.institutionalTemplates.compose.generate(composeRequest({ workspaceId: ws.id, processNumber: ws.processNumber, pins: {}, draftHash: null, confirmReplace: false }) as any)) as any;
    expect(g.replayed).toBe(false);
    const [draft] = await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'instrucao_direta'", [ORG_A, ws.id]);
    // Referências ausentes: marcador EXPLÍCITO, sem id/versão/hash presumidos; nunca "versão oficial emitida".
    expect(draft.content).toContain("[REVISAR: referência ao Termo de Referência — versão oficial ainda não emitida ou não selecionada; nenhuma versão foi presumida]");
    expect(draft.content).toContain("[REVISAR: referência ao Relatório de Pesquisa de Preços — versão oficial ainda não emitida ou não selecionada; nenhuma versão foi presumida]");
    expect(draft.content).not.toMatch(/versão oficial emitida no processo|SHA-256/);
    // Número do DFD: lacuna explícita (não inventado). ETP: decisão pendente — nem «elaborado» nem «não elaborado».
    expect(draft.content).toMatch(/\[REVISAR: [^\]]*DFD[^\]]*não informado\]/);
    expect(draft.content).not.toContain("Não foi elaborado Estudo Técnico Preliminar");
    expect(draft.content).not.toMatch(/Estudo Técnico Preliminar[^\n]*versão \d/);
    expect(draft.content).toMatch(/\[REVISAR: trecho condicionado a decisão pendente — [^\]]*nenhuma alternativa foi escolhida\]/);
    expect(draft.content).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    // M1: nenhuma referência oficial registrada; versão técnica `gerado` (não emitida); nenhum documento emitido.
    const [m1row] = await rows<{ body_json: unknown }>("SELECT body_json FROM document_composition_manifests WHERE organization_id = ? AND id = ?", [ORG_A, g.generationManifestId]);
    const m1 = (typeof m1row.body_json === "string" ? JSON.parse(m1row.body_json) : m1row.body_json) as { officialDocRefs?: unknown[]; preliminaryDocRefs?: unknown[] };
    expect(m1.officialDocRefs ?? []).toEqual([]);
    expect(m1.preliminaryDocRefs ?? []).toEqual([]);
    expect((await official()).map((d: any) => `${d.document_type}:${d.status}`)).toEqual(["instrucao_direta:gerado"]);
    // Autoria sem efeitos institucionais: etapa, decisões e IA inalteradas.
    expect(await stageOf()).toEqual(stageBefore);
    expect((await rows("SELECT id FROM institutional_decisions WHERE organization_id = ?", [ORG_A])).length).toBe(decisionsBefore);
    expect((await rows("SELECT id FROM ai_orchestrations WHERE organization_id = ?", [ORG_A])).length).toBe(aiBefore);
    // Replay idempotente.
    const again = (await opr.institutionalTemplates.compose.generate(composeRequest({ workspaceId: ws.id, processNumber: ws.processNumber, pins: {}, draftHash: draftContentHash(draft.content), confirmReplace: false }) as any)) as any;
    expect(again).toMatchObject({ replayed: true, generationManifestId: g.generationManifestId });

    // Revisão persistida (edição governada) e exportação PDF/DOCX identificada como NÃO emitida.
    const edited = `${draft.content}\n\nObservação de elaboração (texto sintético de teste).`;
    await opr.procurementProcess.saveReviewableDraft({ processId: ws.id, subjectKind: "direta", kind: "instrucao_direta", content: edited, expectedContentHash: draftContentHash(draft.content), idempotencyKey: key("inc-edit") } as any);
    const target = ((await opr.procurementProcess.draftExportTargets({ processId: ws.id, subjectKind: "direta" } as any)) as any).targets.find((t: any) => t.kind === "instrucao_direta");
    for (const format of ["docx", "pdf"] as const) {
      const ex = (await opr.procurementProcess.exportDraftSnapshot({ processId: ws.id, subjectKind: "direta", kind: "instrucao_direta", pin: { documentId: draft.id, revision: target.currentRevision, contentHash: draftContentHash(edited) }, mode: "INDIVIDUAL", formats: [format] } as any)) as any;
      const bytes = STORED.get(String(ex.url).replace(/^memory:\/\//, ""))!;
      if (format === "docx") {
        const body = await docxText(bytes);
        expect(body).toContain(UNISSUED_DRAFT_MARKING);
        expect(body).toContain("referência ao Termo de Referência — versão oficial ainda não emitida");
      } else expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    }

    // Emissão: revalidação STRICT (sem ampliação) recusa a minuta incompleta — referências oficiais e dados vinculantes continuam exigidos.
    const hook = createTemplateIssuanceHook(getTemplateCompositionPorts());
    const refused = await err(hook.prepare({ organizationId: ORG_A, processId: ws.id, draftId: draft.id, content: edited, contentHash: draftContentHash(edited), actorUserId: U[`${ORG_A}:manager`], correlationId: `dic-inc-emit-${RUN}` }));
    expect(refused, "a emissão STRICT deveria recusar").not.toBeNull();
    expect(refused!.message).toMatch(/UNRESOLVED_MARKERS/);
    // Mesmo que alguém apagasse os marcadores no texto, a recomposição STRICT continua exigindo as referências oficiais e o número do DFD.
    const stripped = edited.replace(/\[REVISAR:[^\]\n]*\]/g, "trecho sem marcador");
    const refusedStrict = await err(hook.prepare({ organizationId: ORG_A, processId: ws.id, draftId: draft.id, content: stripped, contentHash: draftContentHash(stripped), actorUserId: U[`${ORG_A}:manager`], correlationId: `dic-inc-emit2-${RUN}` }));
    expect(refusedStrict, "a revalidação STRICT deveria recusar").not.toBeNull();
    expect(refusedStrict!.message).not.toMatch(/UNRESOLVED_MARKERS/);
    expect(refusedStrict!.message).toMatch(/LIFECYCLE\.numeroDfd/);
    expect(refusedStrict!.message).toMatch(/TR\.referencia|PRICE_RESEARCH\.referencia/);
    console.info("[evidência] emissão STRICT recusada:", refusedStrict!.message.slice(0, 400));
    expect((await official()).filter((d: any) => d.status === "emitido")).toHaveLength(0);

    // Instrução completada DEPOIS (fluxo real): número do DFD registrado pela rota governada (gestor) e Pesquisa/TR emitidos; a minuta
    // é recomposta com as versões oficiais exatas (renovação por fonte alterada; a edição humana exige confirmação explícita).
    const w = { org: ORG_A, processId: ws.id } as Parameters<typeof seedCandidateGoverned>[0];
    await recordContextAssertions({
      organizationId: ORG_A, processId: ws.id, correlationId: `dic-inc-unit-${RUN}`,
      facts: [{ path: "demand.requestingUnit", value: "Secretaria Municipal Sintética de Administração", sourceType: "process", sourceId: ws.id, sourceVersion: "create", status: "confirmed", actorUserId: U[`${ORG_A}:manager`], basisValueHash: null }],
    });
    // Revisão corrente do registro do ÓRGÃO (CAS): o caso anterior pode tê-lo avançado.
    const [orgRow] = await rows<{ r: number | null }>("SELECT MAX(revision) r FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'institutional.policy'", [ORG_A]);
    let revs = { orgRevision: Number(orgRow?.r ?? 0), processRevision: 0 };
    const emitDoc = async (slug: string, kind: string, pins?: Record<string, unknown>) => {
      const p = MODEL_PACKAGES.find((x) => x.slug === slug && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
      if (!(await rows("SELECT id FROM institutional_template_identities WHERE organization_id = ? AND slug = ?", [ORG_A, slug])).length) await publishCandidateModel(ORG_A, slug, key);
      revs = await seedCandidateGoverned(w, p.catalog as any, { tag: `dic-inc-${slug}-${RUN}`, ...revs, scenario: { ...E2E_SCENARIO } });
      await mgr.institutionalTemplates.compose.generate({ processId: ws.id, documentKind: kind, documentType: kind, scope: {}, title: `${p.displayName} (sintético)`, ...(pins ? { officialPins: pins } : {}) } as any);
      const [d] = await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, ws.id, kind]);
      const r = (await mgr.procurementProcess.promoteOfficial({ processId: ws.id, subjectKind: "direta", kind, idempotencyKey: key(`inc-emit-${kind}`), expectedContentHash: draftContentHash(await neutralizePesquisaPending(mgr, { processId: ws.id, subjectKind: "direta", kind, content: d.content, idempotencyKey: key(`inc-emit-edit-${kind}`) })), reason: "Versão preparatória sintética (MECHANISM_ONLY)." } as any)) as any;
      return { documentId: r.officialDocument.id as string, version: r.officialDocument.version as number, contentHash: r.officialDocument.contentHash as string };
    };
    const pesquisaPin = await emitDoc("pesquisa-precos", "pesquisa_precos");
    const etpPin = await emitDoc("etp", "etp", { PESQUISA: pesquisaPin });
    const trPin = await emitDoc("tr-bens-servicos", "tr", { ETP: etpPin, PESQUISA: pesquisaPin });
    const v2 = (await opr.directProcurement.getInstructionComposition({ workspaceId: ws.id })) as any;
    const writes = blockingFieldWrites(v2.governed.blockingFields, { "referencia.numeroDfd": "DFD 34/2026 (sintético)" }, v2.governed.currentBySource);
    expect(writes).toEqual([{ source: "LIFECYCLE", fields: expect.objectContaining({ numeroDfd: "DFD 34/2026 (sintético)" }) }]);
    await mgr.institutionalTemplates.governed.recordProcessFields({ processId: ws.id, source: "LIFECYCLE", catalogVersion: v2.governed.catalogVersion, fields: writes[0].fields, expectedRevision: v2.governed.processRecordRevision, confirm: true, idempotencyKey: key("inc-dfd") } as any);
    const v3 = (await opr.directProcurement.getInstructionComposition({ workspaceId: ws.id })) as any;
    const pins3 = effectivePins(v3.references, { TR: trPin, PESQUISA: pesquisaPin });
    expect(Object.keys(pins3).sort()).toEqual(["PESQUISA", "TR"]);
    const recompose = (confirmReplace: boolean) => opr.institutionalTemplates.compose.generate(composeRequest({ workspaceId: ws.id, processNumber: ws.processNumber, pins: pins3, draftHash: draftContentHash(edited), confirmReplace }) as any);
    const needConfirm = await err(recompose(false));
    expect(needConfirm?.message).toMatch(/HUMAN_EDIT_WOULD_BE_OVERWRITTEN/);   // edição humana nunca é sobrescrita em silêncio
    const g2 = (await recompose(true)) as any;
    expect(g2.replayed).toBe(false);
    const [d2] = await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'instrucao_direta'", [ORG_A, ws.id]);
    expect(d2.content).not.toContain("referência ao Termo de Referência — versão oficial ainda não emitida");
    expect(d2.content).not.toContain("referência ao Relatório de Pesquisa de Preços — versão oficial ainda não emitida");
    expect(d2.content).toContain(`versão ${pesquisaPin.version}`);
    expect(d2.content).toContain("DFD 34/2026 (sintético)");
    expect(d2.content).not.toMatch(/\[REVISAR: [^\]]*DFD[^\]]*não informado\]/);

    // Pin informado continua validado EXATAMENTE (fail-closed): versão inexistente é recusada, nunca ignorada nem trocada.
    const bad = await err(mgr.institutionalTemplates.compose.generate({ ...composeRequest({ workspaceId: ws.id, processNumber: ws.processNumber, pins: { TR: { documentId: "naoexiste", version: 1, contentHash: "0".repeat(64) } }, draftHash: draftContentHash(d2.content), confirmReplace: true }) } as any));
    expect(bad?.message).toMatch(/OFFICIAL_PIN_NOT_FOUND|TEMPLATE_SOURCE_UNAVAILABLE/);
  }, 300_000);
});
