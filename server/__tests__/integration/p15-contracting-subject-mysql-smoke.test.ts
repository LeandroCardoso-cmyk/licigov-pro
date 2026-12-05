/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PROMPT 15 — SUJEITO DE CONTRATAÇÃO TIPADO: Processo Licitatório × Contratação Direta compartilhando itens, Itens
 * Inteligentes, ingestão documental, documentos preparatórios e o vínculo material do parecer. MySQL REAL, router real,
 * órgãos SINTÉTICOS 961511/961512 (nunca a organização 1). Sem IA paga: nenhuma geração por provedor é disparada.
 * Toda aprovação/revisão feita aqui é MECANISMO de teste em banco descartável — não é evidência de revisão humana.
 *
 *  A  Licitação 004/2026 (notebook 10, monitor 15, mouse 30): itens + Itens Inteligentes pelo caminho compartilhado.
 *  B  Dispensa 002/2026 (materiais de limpeza): itens + Itens Inteligentes tipados; DFD importado (DOCX real → worker →
 *     revisão → promoção) vira rascunho editável da Direta; orientação de aplicabilidade; Edital recusado na Direta.
 *  C  Inexigibilidade 003/2026 (capacitação): sem DFD ⇒ DFD "não aplicável", ETP/TR "pendente de decisão" (nunca decidido
 *     pelo sistema); aprovação de item com especificação divergente exige reconhecimento do digest.
 *  D  Colisão do MESMO id no MESMO órgão: registro tipado prevalece; id não registrado em dois domínios ⇒ fail-closed;
 *     criação cujo id já existe no outro domínio ⇒ CONFLICT sem efeitos.
 *  E  Cross-tenant: outro órgão não lê nem escreve (NOT_FOUND neutro), inclusive ingestão.
 *  G  Parecer: itens/DFD alterados depois do pedido ⇒ "parecer_desatualizado" (mesmo mecanismo do Prompt 14.1).
 *  H  Legado sem registro (anterior à 0321): resolve somente quando existe em UM domínio do órgão.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createHash } from "crypto";
import mysql from "mysql2/promise";
import { Document, Packer, Paragraph, HeadingLevel, TextRun } from "docx";

const mem = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("../../storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../storage")>();
  return {
    ...actual,
    assertStorageUsable: () => undefined,
    storagePut: async (key: string) => ({ key, url: `mem://${key}` }),
    storageGetBytes: async (key: string) => { const b = mem.get(key); if (!b) throw new Error(`storage vazio: ${key}`); return b; },
  };
});

import { runMigrations } from "../../bootstrap";
import { getDb } from "../../db/connection";
import { importSessions } from "../../../drizzle/schema";
import { enqueueImport } from "../../services/importQueueService";
import { getImportSession } from "../../services/fileIngestionService";
import { getDocumentIntake, approveDocumentStaging, promoteDocumentToDraft } from "../../services/documentIntakeService";
import { getGeneratedDocumentByKind } from "../../db/procurement";
import { draftContentHash } from "../../domain/generatedDocument";
import { derivedDiretaId, derivedLicitacaoId } from "../../domain/contractingSubject";
import { getRegistryRow } from "../../db/contractingSubject";
import { planContractingSubjectReconciliation } from "../../services/contractingSubjectReconciliationService";

const DB = process.env.DATABASE_URL;
const ORG = 961511;
const ORG_B = 961512;
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const CNPJ = "11.222.333/0001-81";

const ORG_TABLES: Array<[string, string]> = [
  ["import_document_staging", "organizationId"], ["import_promotions", "organizationId"], ["import_staging_items", "organizationId"],
  ["import_sessions", "organizationId"], ["procurement_item_events", "organization_id"], ["procurement_item_source_links", "organization_id"],
  ["procurement_items", "organization_id"], ["procurement_lots", "organization_id"], ["procurement_context_facts", "organization_id"],
  ["intelligent_item_identity_aliases", "organization_id"], ["intelligent_items", "organization_id"], ["price_research_items", "organization_id"],
  ["price_research", "organization_id"], ["generated_document_edits", "organization_id"], ["generated_documents", "organization_id"],
  ["direct_procurement_workspaces", "organization_id"], ["direct_procurement_procedures", "organization_id"], ["proposal_collections", "organization_id"],
  ["proposal_documents", "organization_id"], ["contract_justifications", "organization_id"], ["price_justifications", "organization_id"],
  ["required_documents", "organization_id"], ["ratifications", "organization_id"], ["generated_publications", "organization_id"],
  ["process_timeline", "organization_id"], ["institutional_decisions", "organization_id"], ["legal_opinion_workspaces", "organization_id"],
  ["legal_opinion_drafts", "organization_id"], ["legal_opinion_versions", "organization_id"], ["legal_opinion_history", "organization_id"],
  ["lawyer_assignments", "organization_id"], ["institutional_requests", "organization_id"], ["institutional_responses", "organization_id"],
  ["request_timelines", "organization_id"], ["request_notifications", "organization_id"], ["request_assignments", "organization_id"],
  ["document_references", "organization_id"], ["official_documents", "tenant_id"], ["official_document_timeline", "tenant_id"],
  ["procurement_processes", "organization_id"], ["idempotency_keys", "organizationId"], ["ai_execution_audits", "organization_id"],
  ["cognitive_provenance", "organization_id"], ["contracting_subjects", "organization_id"],
];

async function docxOf(title: string, sections: Array<{ h: string; p: string }>): Promise<Buffer> {
  const children: Paragraph[] = [new Paragraph({ text: title, heading: HeadingLevel.HEADING_1 })];
  for (const s of sections) {
    children.push(new Paragraph({ text: s.h, heading: HeadingLevel.HEADING_2 }));
    children.push(new Paragraph({ children: [new TextRun(s.p)] }));
  }
  return Packer.toBuffer(new Document({ sections: [{ children }] }));
}

describe.skipIf(!DB)("PROMPT 15 — sujeito de contratação tipado (MySQL real)", () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  const U = { operator: 0, lawyer: 0, manager: 0, foreign: 0 };
  let seq = 0;

  async function caller(userId: number, org = ORG) {
    const { appRouter } = await import("../../routers");
    return appRouter.createCaller({
      user: { id: userId, role: "user", name: `Ator ${userId}`, email: `ator${userId}@teste.local` },
      req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
      correlationId: `p15-${userId}-${stamp}-${++seq}`,
    } as unknown as Parameters<typeof appRouter.createCaller>[0]);
  }
  async function cleanup() {
    for (const org of [ORG, ORG_B]) {
      for (const [t, col] of ORG_TABLES) await conn.query(`DELETE FROM \`${t}\` WHERE \`${col}\` = ?`, [org]).catch(() => {});
      await conn.query("DELETE FROM organization_members WHERE organizationId = ?", [org]).catch(() => {});
    }
  }
  const count = async (q: string, a: unknown[]) => Number(((await conn.query<mysql.RowDataPacket[]>(q, a))[0][0] as any).n);
  const errOf = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message?: string }) => e);

  /** Sessão de ingestão DOCUMENTAL + WORKER real; aguarda a projeção para revisão. */
  async function ingestDocument(org: number, processId: string, kind: "dfd" | "etp" | "tr", bytes: Buffer) {
    const db = (await getDb())!;
    const key = `imports/${org}/${stamp}-${++seq}-${kind}.docx`;
    mem.set(key, bytes);
    const [s] = await db.insert(importSessions).values({
      organizationId: org, uploadedBy: U.operator, sourceFileId: key, sourceFileName: `${kind}.docx`, sourceMimeType: DOCX,
      sourceSize: bytes.length, checksum: createHash("sha256").update(bytes).digest("hex"), procurementProcessId: processId,
      importType: `document_${kind}`, parserType: "auto", status: "uploaded", stage: "file_stored", correlationId: `p15-${seq}`,
    }).$returningId();
    expect(enqueueImport(s.id, org, key, { correlationId: `p15-${seq}` })).not.toBeNull();
    for (let i = 0; i < 200; i++) {
      const cur = await getImportSession(s.id, org);
      if (cur && ["awaiting_review", "failed"].includes(cur.status) && cur.stage !== "retry") return s.id;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("worker não concluiu");
  }

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanup();
    for (const org of [ORG, ORG_B]) {
      await conn.query("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [org, `Org SINTETICA P15 ${org}`, `p15-sintetica-${org}`]);
    }
    for (const k of Object.keys(U) as Array<keyof typeof U>) {
      const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email, role) VALUES (?, ?, ?, 'user')", [`p15-${k}-${stamp}`, `P15 ${k}`, `p15-${k}-${stamp}@teste.local`]);
      U[k] = r.insertId;
    }
    for (const [org, u, role] of [[ORG, U.operator, "operator"], [ORG, U.lawyer, "operator"], [ORG, U.manager, "manager"], [ORG_B, U.foreign, "manager"]] as const) {
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, u, role]);
    }
  }, 300_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanup();
    const ids = Object.values(U).filter(Boolean);
    if (ids.length) {
      await conn.query(`DELETE FROM notifications WHERE userId IN (${ids.map(() => "?").join(",")})`, ids).catch(() => {});
      await conn.query(`DELETE FROM users WHERE id IN (${ids.map(() => "?").join(",")})`, ids).catch(() => {});
    }
    for (const org of [ORG, ORG_B]) await conn.query("DELETE FROM organizations WHERE id = ?", [org]).catch(() => {});
    await conn.end();
  });

  let licId = "";
  let dispensaId = "";
  let inexId = "";

  it("A) Licitação 004/2026: registro 'created' na criação; itens e Itens Inteligentes pelo núcleo compartilhado", async () => {
    const op = await caller(U.operator);
    const { process } = await op.procurementProcess.createProcess({ processNumber: `004/2026-${stamp}`, object: "Aquisição de equipamentos de informática", startOption: "criar_dfd" });
    licId = process.id;
    expect(await getRegistryRow(licId)).toMatchObject({ organizationId: ORG, kind: "licitacao", registration: "created" });
    for (const [i, [d, q]] of ([["Notebook 14 polegadas, 16 GB RAM, SSD 512 GB", "10"], ["Monitor LED 24 polegadas Full HD", "15"], ["Mouse óptico USB", "30"]] as const).entries()) {
      await op.procurementItems.createManual({ processId: licId, description: d, unit: "UN", plannedQuantity: q, idempotencyKey: `p15-a-${stamp}-${i}` });
    }
    const list = await op.procurementProcess.listItems({ processId: licId });
    expect(list.items.map((x) => x.contractOrdinal)).toEqual([1, 2, 3]);
    expect(list.items.every((x) => x.specificationDivergence === null)).toBe(true);
    // Tipo declarado errado ⇒ NOT_FOUND neutro (nunca lê o processo pelo domínio errado).
    expect(await errOf(op.procurementProcess.listItems({ processId: licId, subjectKind: "direta" }))).toMatchObject({ code: "NOT_FOUND" });
  }, 120_000);

  it("B) Dispensa 002/2026: itens + Itens Inteligentes tipados; DFD importado vira rascunho da Direta; Edital recusado", async () => {
    const op = await caller(U.operator);
    dispensaId = (await op.directProcurement.createProcess({
      processNumber: `002/2026-${stamp}`, object: "Aquisição de materiais de limpeza", procurementType: "dispensa", startOption: "importar_dfd", legalBasis: "Art. 75, II",
    })).workspace.id;
    expect(dispensaId).toBe(derivedDiretaId(ORG, `002/2026-${stamp}`));
    expect(await getRegistryRow(dispensaId)).toMatchObject({ kind: "direta", registration: "created" });

    for (const [i, [d, q]] of ([["Detergente neutro 500 ml", "120"], ["Água sanitária 2 L", "80"], ["Saco de lixo 100 L, pacote com 100 unidades", "40"]] as const).entries()) {
      await op.procurementItems.createManual({ processId: dispensaId, subjectKind: "direta", description: d, unit: "UN", plannedQuantity: q, idempotencyKey: `p15-b-${stamp}-${i}` });
    }
    // Sem o tipo (default Licitação) o id da Direta NÃO resolve: nada é lido pelo domínio errado.
    expect(await errOf(op.procurementProcess.listItems({ processId: dispensaId }))).toMatchObject({ code: "NOT_FOUND" });
    const list = await op.procurementProcess.listItems({ processId: dispensaId, subjectKind: "direta" });
    expect(list.items).toHaveLength(3);
    expect(list.items.every((x) => x.quoteCount === 0)).toBe(true);
    expect((await op.procurementProcess.prepareItemsForAnalysis({ processId: dispensaId, subjectKind: "direta" })).created).toBe(0);
    // Licitação e Direta não se misturam: nenhuma linha compartilhada aponta para o outro sujeito.
    expect(await count("SELECT COUNT(*) n FROM intelligent_items WHERE organization_id = ? AND process_id = ?", [ORG, dispensaId])).toBe(3);
    expect(await count("SELECT COUNT(*) n FROM intelligent_items WHERE organization_id = ? AND process_id = ?", [ORG, licId])).toBe(3);

    // Ingestão: a Direta aceita documentos, nunca a Pesquisa de Preços genérica (que tem fluxo governado próprio).
    expect(await errOf((await caller(U.operator)).ingestion.createSession({
      importType: "price_research", sourceFileName: "mapa.csv", sourceMimeType: "text/csv", sourceSize: 10, checksum: "a".repeat(64),
      idempotencyKey: `p15-ing-${stamp}`, procurementProcessId: dispensaId, subjectKind: "direta",
    }))).toMatchObject({ code: expect.stringMatching(/BAD_REQUEST|FORBIDDEN/) });

    // DFD importado (DOCX real) → worker → revisão → promoção: extração REVISADA reaproveitada como rascunho da Direta.
    await ingestDocument(ORG, dispensaId, "dfd", await docxOf("DOCUMENTO DE FORMALIZAÇÃO DA DEMANDA", [
      { h: "1. Necessidade", p: "A Secretaria de Administração necessita de materiais de limpeza para os prédios públicos." },
      { h: "2. Quantidades", p: "120 detergentes, 80 águas sanitárias e 40 pacotes de saco de lixo." },
    ]));
    const view = await getDocumentIntake({ organizationId: ORG, processId: dispensaId, kind: "dfd" });
    expect(view.staging?.status).toBe("pending_review");
    await approveDocumentStaging({ organizationId: ORG, processId: dispensaId, stagingId: view.staging!.id, expectedContentHash: view.staging!.contentHash, actorUserId: U.operator, correlationId: "p15" });
    expect(await promoteDocumentToDraft({ organizationId: ORG, processId: dispensaId, stagingId: view.staging!.id, mode: "create", actorUserId: U.operator, idempotencyKey: `p15-dfd-${stamp}`, correlationId: "p15" }))
      .toMatchObject({ kind: "dfd", created: true });
    const dfd = await getGeneratedDocumentByKind(dispensaId, ORG, "dfd");
    expect(dfd?.content).toContain("materiais de limpeza");

    // Edição do rascunho pela MESMA superfície da Licitação (tipada).
    const edited = `${dfd!.content}\n\nPrazo desejado: 30 dias.`;
    await op.procurementProcess.saveDFD({ processId: dispensaId, subjectKind: "direta", content: edited, expectedContentHash: draftContentHash(dfd!.content), idempotencyKey: `p15-dfd-ed-${stamp}` });
    expect((await op.procurementProcess.loadDFD({ processId: dispensaId, subjectKind: "direta" }) as any)).toBeTruthy();

    const prep = await op.directProcurement.getPreparatoryDocuments({ workspaceId: dispensaId });
    expect(prep.guidance.find((g) => g.kind === "dfd")).toMatchObject({ applicability: "obrigatorio", binding: false });
    expect(prep.guidance.find((g) => g.kind === "etp")?.applicability).toBe("pendente_decisao");
    expect(prep.documents.find((d) => d.kind === "dfd")?.document).not.toBeNull();

    // Edital é documento da Licitação: recusado na Direta.
    expect(await errOf(op.procurementProcess.reviewableDraft({ processId: dispensaId, subjectKind: "direta", kind: "edital" }))).toMatchObject({ code: "BAD_REQUEST" });
  }, 180_000);

  it("C) Inexigibilidade 003/2026: sem DFD ⇒ 'não aplicável'; aprovação sobre especificação divergente exige reconhecimento", async () => {
    const op = await caller(U.operator);
    inexId = (await op.directProcurement.createProcess({
      processNumber: `003/2026-${stamp}`, object: "Contratação de capacitação em gestão de contratos", procurementType: "inexigibilidade", startOption: "sem_dfd", legalBasis: "Art. 74, III, f",
    })).workspace.id;
    const prep = await op.directProcurement.getPreparatoryDocuments({ workspaceId: inexId });
    expect(prep.guidance.map((g) => [g.kind, g.applicability])).toEqual([["dfd", "nao_aplicavel"], ["etp", "pendente_decisao"], ["tr", "pendente_decisao"]]);
    expect(prep.guidance.every((g) => g.binding === false)).toBe(true);

    const created = await op.procurementItems.createManual({ processId: inexId, subjectKind: "direta", description: "Curso de capacitação", unit: "SV", plannedQuantity: "1", idempotencyKey: `p15-c-${stamp}` });
    let list = await op.procurementProcess.listItems({ processId: inexId, subjectKind: "direta" });
    const item = list.items[0];
    // Alteração material do item da contratação depois da derivação ⇒ divergência exposta; aprovação sem reconhecimento recusada.
    const procItemId = (created as any).item?.id ?? item.procurementItemId;
    const [rev] = await conn.query<mysql.RowDataPacket[]>("SELECT revision FROM procurement_items WHERE id = ?", [procItemId]);
    await op.procurementItems.updateItem({
      processId: inexId, subjectKind: "direta", itemId: procItemId, expectedRevision: Number(rev[0].revision),
      description: "Curso de capacitação em gestão e fiscalização de contratos administrativos, 40 horas, para 30 servidores", idempotencyKey: `p15-c-up-${stamp}`,
    });
    list = await op.procurementProcess.listItems({ processId: inexId, subjectKind: "direta" });
    const div = list.items[0].specificationDivergence;
    if (div) {
      expect(await errOf(op.procurementProcess.approveItem({ itemId: list.items[0].id }))).toMatchObject({ code: "PRECONDITION_FAILED" });
      await op.procurementProcess.approveItem({ itemId: list.items[0].id, acknowledgedSpecificationDigest: div.digest });
    } else {
      // Sincronização já aplicou a nova descrição ao Item Inteligente (Prompt 14.1): aprovação direta sobre o estado atual.
      expect(list.items[0].description).toContain("40 horas");
      await op.procurementProcess.approveItem({ itemId: list.items[0].id });
    }
    expect(await count("SELECT COUNT(*) n FROM intelligent_items WHERE id = ? AND status = 'aprovado'", [list.items[0].id])).toBe(1);
  }, 120_000);

  it("D) colisão no MESMO órgão: registro tipado prevalece; id em dois domínios sem registro ⇒ fail-closed; criação cruzada ⇒ CONFLICT", async () => {
    const op = await caller(U.operator);
    // D1 — linha legada da Licitação com o MESMO id da Dispensa: o registro diz 'direta' ⇒ a Licitação não resolve.
    await conn.query("INSERT INTO procurement_processes (id, organization_id, process_number, object) VALUES (?, ?, ?, ?)", [dispensaId, ORG, `COLISAO-${stamp}`, "Linha sintética colidente"]);
    expect(await errOf(op.procurementProcess.listItems({ processId: dispensaId }))).toMatchObject({ code: "NOT_FOUND" });
    expect((await op.procurementProcess.listItems({ processId: dispensaId, subjectKind: "direta" })).items).toHaveLength(3);
    await conn.query("DELETE FROM procurement_processes WHERE id = ? AND organization_id = ? AND process_number = ?", [dispensaId, ORG, `COLISAO-${stamp}`]);

    // D2 — id SEM registro presente nos DOIS domínios do órgão ⇒ nenhum dos dois resolve; plano classifica 'ambiguous'.
    const amb = `p15amb${String(stamp).slice(-13)}`;
    await conn.query("INSERT INTO procurement_processes (id, organization_id, process_number, object) VALUES (?, ?, ?, 'Sintético')", [amb, ORG, `AMB-L-${stamp}`]);
    await conn.query("INSERT INTO direct_procurement_workspaces (id, organization_id, process_number, object) VALUES (?, ?, ?, 'Sintético')", [amb, ORG, `AMB-D-${stamp}`]);
    expect(await errOf(op.procurementProcess.listItems({ processId: amb }))).toMatchObject({ code: "NOT_FOUND" });
    expect(await errOf(op.procurementProcess.listItems({ processId: amb, subjectKind: "direta" }))).toMatchObject({ code: "NOT_FOUND" });
    expect(await errOf(op.procurementItems.createManual({ processId: amb, subjectKind: "direta", description: "x", unit: "UN", idempotencyKey: `p15-d2-${stamp}` }))).toMatchObject({ code: "NOT_FOUND" });
    const plan = await planContractingSubjectReconciliation((await getDb())!);
    expect(plan.subjects.find((s) => s.classification.id === amb)?.classification).toMatchObject({ registration: "ambiguous", kind: null });
    expect(plan.subjects.find((s) => s.classification.id === dispensaId)).toMatchObject({ action: "already_registered" });

    // D3 — criação da Licitação cujo id derivado já existe na Direta (legado sem registro) ⇒ CONFLICT; nada gravado.
    const num = `D3/2026-${stamp}`;
    const clash = derivedLicitacaoId(ORG, num);
    await conn.query("INSERT INTO direct_procurement_workspaces (id, organization_id, process_number, object) VALUES (?, ?, ?, 'Sintético')", [clash, ORG, `D3-DIRETA-${stamp}`]);
    const before = await count("SELECT COUNT(*) n FROM procurement_processes WHERE organization_id = ?", [ORG]);
    expect(await errOf(op.procurementProcess.createProcess({ processNumber: num, object: "Sintético", startOption: "criar_dfd" }))).toMatchObject({ code: "CONFLICT" });
    expect(await count("SELECT COUNT(*) n FROM procurement_processes WHERE organization_id = ?", [ORG])).toBe(before);
    expect(await getRegistryRow(clash)).toBeNull();
  }, 120_000);

  it("E) cross-tenant: outro órgão não lê nem escreve no sujeito (NOT_FOUND neutro), inclusive ingestão", async () => {
    const foreign = await caller(U.foreign, ORG_B);
    expect(await errOf(foreign.procurementProcess.listItems({ processId: dispensaId, subjectKind: "direta" }))).toMatchObject({ code: "NOT_FOUND" });
    expect(await errOf(foreign.procurementProcess.listItems({ processId: licId }))).toMatchObject({ code: "NOT_FOUND" });
    expect(await errOf(foreign.procurementItems.createManual({ processId: dispensaId, subjectKind: "direta", description: "x", unit: "UN", idempotencyKey: `p15-e-${stamp}` }))).toMatchObject({ code: "NOT_FOUND" });
    expect(await errOf(foreign.procurementProcess.loadDFD({ processId: dispensaId, subjectKind: "direta" }))).toMatchObject({ code: "NOT_FOUND" });
    expect(await errOf(foreign.directProcurement.getPreparatoryDocuments({ workspaceId: dispensaId }))).toMatchObject({ code: "NOT_FOUND" });
    const ing = await errOf(foreign.ingestion.getActiveSession({ procurementProcessId: dispensaId, subjectKind: "direta" }));
    expect(ing?.code).toMatch(/NOT_FOUND|FORBIDDEN/);
    expect(await count("SELECT COUNT(*) n FROM procurement_items WHERE organization_id = ?", [ORG_B])).toBe(0);
  }, 60_000);

  it("G) parecer: item da contratação alterado depois do pedido ⇒ 'parecer_desatualizado' (mesmo mecanismo do 14.1)", async () => {
    const op = await caller(U.operator);
    const ws = (await op.directProcurement.createProcess({
      processNumber: `G/2026-${stamp}`, object: "Aquisição sintética de material de expediente", procurementType: "dispensa", startOption: "sem_dfd", legalBasis: "Art. 75, II",
    })).workspace.id;
    await op.procurementItems.createManual({ processId: ws, subjectKind: "direta", description: "Papel A4 75 g/m², resma com 500 folhas", unit: "Resma", plannedQuantity: "40", idempotencyKey: `p15-g-${stamp}` });
    await (await caller(U.manager)).directProcurement.ratify({
      workspaceId: ws, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01",
      basisReference: "Despacho sintético", justification: "Registro sintético de teste.", expectedRevision: 0, idempotencyKey: `p15-rat-${stamp}`,
    });
    await op.directProcurement.validateDocuments({ workspaceId: ws });
    await conn.execute("UPDATE required_documents SET status = 'validado', content_hash = REPEAT('b', 64), document_reference = CONCAT('contratacao_direta/', workspace_id, '/1-doc.pdf') WHERE workspace_id = ?", [ws]);
    await op.directProcurement.recordContractorChoice({ workspaceId: ws, contractorName: "Fornecedor Sintético A", contractorDocument: CNPJ, reason: "Menor preço entre as propostas sintéticas coletadas para o teste." });
    const req = await op.directProcurement.requestLegalOpinion({ workspaceId: ws });
    const lo = (await caller(U.lawyer)).legalOpinionWorkspace;
    const { workspace } = await lo.receiveRequest({ requestId: req.requestId });
    await lo.createDraft({ workspaceId: workspace.id, opinionType: "LEGAL_OPINION_INITIAL", report: "Relatório sintético.", foundation: "Art. 72 da Lei 14.133/2021.", conclusion: "Texto sintético de teste.", conclusionType: "favoravel" });
    await lo.signOpinion({ workspaceId: workspace.id, method: "manual", idempotencyKey: `p15-sig-${stamp}` });
    await lo.returnOpinion({ workspaceId: workspace.id });
    const track = () => op.directProcurement.getLegalOpinionTracking({ workspaceId: ws });
    expect((await track()).state).toBe("parecer_disponivel");

    // Novo item depois do pedido = alteração material dos itens ⇒ o parecer não fundamenta mais o estado atual.
    await op.procurementItems.createManual({ processId: ws, subjectKind: "direta", description: "Caneta esferográfica azul", unit: "UN", plannedQuantity: "100", idempotencyKey: `p15-g2-${stamp}` });
    const stale = await track();
    expect(stale).toMatchObject({ state: "parecer_desatualizado", canRequest: true });
    expect(JSON.stringify(stale)).toMatch(/DFD\/ETP\/TR/);
  }, 180_000);

  it("H) legado sem registro (anterior à 0321): resolve só quando existe em UM domínio do órgão", async () => {
    const op = await caller(U.operator);
    const legacyL = `p15legl${String(stamp).slice(-13)}`;
    const legacyD = `p15legd${String(stamp).slice(-13)}`;
    await conn.query("INSERT INTO procurement_processes (id, organization_id, process_number, object) VALUES (?, ?, ?, 'Licitação legada sintética')", [legacyL, ORG, `LEG-L-${stamp}`]);
    await conn.query("INSERT INTO direct_procurement_workspaces (id, organization_id, process_number, object) VALUES (?, ?, ?, 'Direta legada sintética')", [legacyD, ORG, `LEG-D-${stamp}`]);
    expect(await getRegistryRow(legacyL)).toBeNull();
    expect((await op.procurementProcess.listItems({ processId: legacyL })).items).toEqual([]);
    expect((await op.procurementProcess.listItems({ processId: legacyD, subjectKind: "direta" })).items).toEqual([]);
    expect(await errOf(op.procurementProcess.listItems({ processId: legacyD }))).toMatchObject({ code: "NOT_FOUND" });
    // Leitura não registra nada (registro só por criação ou reconciliação explícita).
    expect(await getRegistryRow(legacyL)).toBeNull();
    const plan = await planContractingSubjectReconciliation((await getDb())!);
    expect(plan.subjects.find((s) => s.classification.id === legacyL)).toMatchObject({ action: "insert", classification: { registration: "demonstrated", kind: "licitacao" } });
    expect(plan.subjects.find((s) => s.classification.id === legacyD)).toMatchObject({ action: "insert", classification: { registration: "demonstrated", kind: "direta" } });
  }, 60_000);
});
