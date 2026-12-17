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
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { cleanupOrgs, publishCandidateModel, seedCandidateGoverned, seedCanonicalItems, setFlag, E2E_SCENARIO, syntheticCnpj, U_MANAGER } from "../helpers/institutionalTemplatesE2eWorld";
import { createDirectProcurementWorkspace } from "../../domain/directProcurementWorkspace";
import { createDirectProcurementWorkspaceWithInitialEvent } from "../../db/directProcurement";
import { recordContextAssertions } from "../../services/canonicalContextService";
import { blockingFieldWrites, composeRequest, effectivePins, missingOfficialDocuments, type ReferenceView } from "../../../client/src/lib/directInstructionComposition";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG_A = 996471;
const ORG_X = 996472;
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
      const r = (await mgr.procurementProcess.promoteOfficial({ processId: ws.id, subjectKind: "direta", kind, idempotencyKey: key(`emit-${kind}`), expectedContentHash: draftContentHash(d.content), reason: "Versão preparatória sintética (MECHANISM_ONLY)." } as any)) as any;
      return { documentId: r.officialDocument.id as string, version: r.officialDocument.version as number, contentHash: r.officialDocument.contentHash as string };
    };
    const prep = async (slug: string, kind: string, pins?: Record<string, unknown>) => {
      const p = MODEL_PACKAGES.find((x) => x.slug === slug && x.candidate)!;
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
    expect(base.preflight).toEqual({ status: "PINS_REQUIRED", kinds: expect.arrayContaining(["TR", "PESQUISA"]) });

    // J3 — a pessoa escolhe as versões exatas (mesma função da tela); pré-verificação sem escrita. Pin inexistente/superado nunca é enviado.
    const countGenerated = async () => (await rows("SELECT id FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'instrucao_direta'", [ORG_A, ws.id])).length;
    expect(Object.keys(effectivePins(refs, { TR: trPin, PESQUISA: pesquisaPin, ETP: { documentId: "x", version: 1, contentHash: "0".repeat(64) } })).sort()).toEqual(["PESQUISA", "TR"]);
    // Sem o ETP pinado e sem a decisão «ETP elaborado» registrada, o composer NÃO presume o ramo: exige a citação (fail-closed). E o
    // número do DFD (obrigatório, nunca diferido) ainda não foi registrado: a jornada mostra exatamente o dado que falta.
    const blocked = (await opr.directProcurement.getInstructionComposition({ workspaceId: ws.id, officialPins: effectivePins(refs, { TR: trPin, PESQUISA: pesquisaPin }) as any })) as any;
    expect(blocked.preflight.status).toBe("BLOCKED");
    expect(JSON.stringify(blocked.preflight.issues)).toMatch(/ETP\.referencia/);
    expect(blocked.governed.blockingFields).toEqual([expect.objectContaining({ name: "referencia.numeroDfd", source: "LIFECYCLE", path: "numeroDfd" })]);
    expect(blocked.governed.catalogVersion).toBe(published.catalogVersion);
    // Registro do dado faltante pela rota governada existente (gestor; mesmo plano de escrita da tela, CAS encadeado). O viewer não registra.
    const writes = blockingFieldWrites(blocked.governed.blockingFields, { "referencia.numeroDfd": "DFD 12/2026 (sintético)" }, blocked.governed.currentBySource);
    expect(writes).toEqual([{ source: "LIFECYCLE", fields: { ...blocked.governed.currentBySource.LIFECYCLE, numeroDfd: "DFD 12/2026 (sintético)" } }]);   // demais valores preservados
    expect((await err(vwr.institutionalTemplates.governed.recordProcessFields({ processId: ws.id, source: "LIFECYCLE", catalogVersion: blocked.governed.catalogVersion, fields: writes[0].fields, expectedRevision: blocked.governed.processRecordRevision, confirm: true, idempotencyKey: key("rec-v") } as any)))?.code).toBe("FORBIDDEN");
    await mgr.institutionalTemplates.governed.recordProcessFields({ processId: ws.id, source: "LIFECYCLE", catalogVersion: blocked.governed.catalogVersion, fields: writes[0].fields, expectedRevision: blocked.governed.processRecordRevision, confirm: true, idempotencyKey: key("rec") } as any);
    const pins = effectivePins(refs, { TR: trPin, PESQUISA: pesquisaPin, ETP: etpPin });
    expect(Object.keys(pins).sort()).toEqual(["ETP", "PESQUISA", "TR"]);
    const pre = (await opr.directProcurement.getInstructionComposition({ workspaceId: ws.id, officialPins: pins as any })) as any;
    expect(pre.preflight.status, JSON.stringify(pre.preflight)).toBe("READY_FOR_COMPOSITION");
    expect(pre.governed.blockingFields).toEqual([]);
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
});
