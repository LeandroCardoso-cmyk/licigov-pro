/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * HOM20-COMP-01 — FIXTURE FIEL AO CHECKPOINT DA HOM-20 (MySQL real e descartável, tenants SINTÉTICOS próprios, rotas reais tRPC).
 *
 * Combinação reproduzida (como no checkpoint da organização sintética de homologação, processo 001/2026 — aqui com dados próprios):
 *   • 6 itens existentes e 12 cotações FICTÍCIAS ("Fornecedor Fictício A/B") ⇒ nenhum preço válido de referência;
 *   • nenhum CATMAT/CATSER confirmado; regime de participação pendente; data-base e divulgação do orçamento NÃO registradas;
 *   • perfil institucional incompleto (nenhum perfil registrado); parâmetros estruturados do TR pendentes; decisões do certame pendentes;
 *   • TR = MINUTA EXATA (referência PRELIMINAR), nenhum TR oficial.
 * Prova ponta a ponta por contratos reais: preflight → CTA (view-model do cliente) → API de geração → composição → revisão →
 * exportação DOCX/PDF como minuta → recusa de emissão (hook e promoção). Também: M1 (hash/lineage/preliminar), replay, isolamento
 * multi-tenant, nenhum valor fictício, nenhuma escrita nas fontes, e o modo ESTRITO (emissão) intacto.
 *
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (nenhuma revisão humana é simulada; nenhum [REVISAR] é substituído).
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

import { createHash } from "node:crypto";
import * as mammoth from "mammoth";
import { runMigrations } from "../../bootstrap";
import { draftContentHash } from "../../domain/generatedDocument";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts, templateIssuanceHook } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { confirmCanonicalItemsFromResearch } from "../helpers/canonicalItems";
import { cleanupOrgs, publishBllModel, setFlag, syntheticCnpj } from "../helpers/institutionalTemplatesE2eWorld";
import { buildEditalReadiness, generationCta } from "../../../client/src/lib/editalReadiness";
import { draftGapsSummary, generateReady } from "../../../client/src/lib/editalPreparation";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 997701;
const ORG_X = 997702; // outro órgão (adversário de tenant)
const ORGS = [ORG, ORG_X];
const OBJ = "Aquisição de materiais e equipamentos (sintético HOM-20)";
const WS = { modality: "pregao", form: "eletronico", platform: "bll" } as const;
const ITEMS = [
  { description: "Cadeira giratória", unit: "un", planned: 12 },
  { description: "Mesa de escritório", unit: "un", planned: 6 },
  { description: "Armário de aço", unit: "un", planned: 4 },
  { description: "Ventilador de parede", unit: "un", planned: 10 },
  { description: "Bebedouro industrial", unit: "un", planned: 3 },
  { description: "Quadro branco", unit: "un", planned: 8 },
];
const FICTITIOUS_PRICES = ["1.111,11", "2.222,22", "3.333,33", "444,44", "5.555,55", "666,66"];
const GAP = /\[REVISAR:[^\]\n]*\]/g;

let conn: mysql.Connection;
let installedReferenceSet = false;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `h20-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const n = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
async function err(p: Promise<unknown>): Promise<string | null> { try { await p; return null; } catch (e: any) { return String(e?.message ?? e); } }
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `h20-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
    correlationId: `corr-h20-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const pdfText = async (b: Buffer) => {
  const { PDFParse } = (await import("pdf-parse")) as unknown as { PDFParse: new (o: { data: Uint8Array; verbosity?: number }) => { getText(): Promise<{ text: string }>; destroy(): Promise<void> } };
  const p = new PDFParse({ data: new Uint8Array(b), verbosity: 0 });
  try { return (await p.getText()).text; } finally { await p.destroy(); }
};

async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética HOM20 ${label}`, `h20-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética HOM20 ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 200 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`h20-${org}-${role}-${RUN}`, `Sintético ${role}`, `h20-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
  await publishBllModel(org, 1, key);
}

const sourceWrites = async (org: number, pid: string) => ({
  decisions: await n("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ?", [org]),
  items: await n("SELECT COUNT(*) n FROM procurement_items WHERE organization_id = ? AND process_id = ?", [org, pid]),
  research: await n("SELECT COUNT(*) n FROM intelligent_items WHERE organization_id = ? AND process_id = ?", [org, pid]),
  tr: await n("SELECT COUNT(*) n FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'tr'", [org, pid]),
});
const editalDraft = async (org: number, pid: string) =>
  (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'edital'", [org, pid]))[0];
const manifestBody = async (org: number, id: string) => {
  const r = (await rows<{ b: any }>("SELECT body_json b FROM document_composition_manifests WHERE organization_id = ? AND id = ?", [org, id]))[0];
  return typeof r.b === "string" ? JSON.parse(r.b) : r.b;
};

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("HOM20-COMP-01 — fixture fiel à HOM-20 (MySQL real, tenants sintéticos)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await n("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'")) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "h20-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
  }, 600_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, ORGS).catch(() => {});
    for (const org of ORGS) {
      for (const t of ["process_timeline", "operational_events", "operational_timeline", "procurement_item_events", "procurement_item_source_links", "procurement_lots", "official_document_promotions", "official_document_timeline", "generated_document_edits"]) {
        await conn.execute(`DELETE FROM ${t} WHERE ${t.startsWith("official_document_t") ? "tenant_id" : "organization_id"} = ?`, [org]).catch(() => {});
      }
      await conn.execute("DELETE FROM organization_members WHERE organizationId = ?", [org]).catch(() => {});
      await conn.query("DELETE FROM organizations WHERE id = ?", [org]).catch(() => {});
    }
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`h20-%-${RUN}`]).catch(() => {});
    if (installedReferenceSet) for (const t of ["legal_reference_set_events", "legal_value_overrides", "legal_reference_entries", "legal_reference_sets"]) await conn.query(`DELETE FROM ${t}`).catch(() => {});
    await conn.end();
  }, 120_000);

  it("H20 — minuta do Edital com 6 itens sem preço válido, perfil/TR/decisões pendentes e TR preliminar: compõe com lacunas; emissão recusada", async () => {
    const op = await caller(U[`${ORG}:operator`], ORG);
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const { process } = await op.procurementProcess.createProcess({ processNumber: "0001/2026", object: OBJ, startOption: "iniciar_pesquisa", modality: "pregao", requestingUnit: "Secretaria Municipal de Administração" });
    const pid = process.id as string;
    // 12 cotações FICTÍCIAS (2 por item) ⇒ nenhuma referência de preço válida (M8: fictícia nunca forma referência).
    await op.procurementProcess.importPriceResearch({ processId: pid, source: "colar",
      text: ITEMS.flatMap((r, i) => [`${r.description};${r.planned};${r.unit};R$ ${FICTITIOUS_PRICES[i]};Fornecedor Fictício A`, `${r.description};${r.planned};${r.unit};R$ ${FICTITIOUS_PRICES[i]};Fornecedor Fictício B`]).join("\n") });
    for (const it of (await op.procurementProcess.listItems({ processId: pid })).items) await op.procurementProcess.approveItem({ itemId: it.id });
    await confirmCanonicalItemsFromResearch({ organizationId: ORG, processId: pid, actorUserId: U[`${ORG}:operator`], idempotencyKey: key("items"), planned: Object.fromEntries(ITEMS.map((r) => [r.description, r.planned])) });
    await op.procurementProcess.generateDFD({ processId: pid, idempotencyKey: key("dfd") });
    await op.procurementProcess.generateETP({ processId: pid, object: OBJ, idempotencyKey: key("etp") });
    // TR = minuta (NÃO emitida), parâmetros estruturados do TR NÃO confirmados.
    const { document: tr } = await op.procurementProcess.generateTR({ processId: pid, object: OBJ, idempotencyKey: key("tr") });
    expect(tr.status).toBe("rascunho");
    expect(await op.procurementProcess.editalTrCandidates({ processId: pid })).toEqual([]);
    const cand = (await op.procurementProcess.editalTrDraftCandidate({ processId: pid })) as any;
    const draftPin = { documentId: cand.documentId, revision: cand.revision, contentHash: cand.contentHash };
    const P = { preliminaryPins: { TR: draftPin } };

    // ESTADO DE PREPARAÇÃO (o que a tela lê): TR preliminar aceito para ELABORAR; pendências contadas por origem.
    const st = (await op.procurementProcess.editalTemplatePreparation({ processId: pid, ...WS, ...P })) as any;
    expect(st.status).toBe("READY_FOR_PREPARATION");
    expect(st.trPin).toEqual({ state: "PRELIMINARY", ref: draftPin });
    expect(st.capabilities?.progressiveDraft).toBe(true);
    const pendingFields = st.sections.flatMap((s: any) => s.fields).filter((f: any) => f.status !== "AUTO" && f.status !== "ORG_REUSED" && f.status !== "DECIDED" && !f.hasValue);

    // PREFLIGHT: READY com lacunas classificadas (nada bloqueia a ELABORAÇÃO; tudo bloqueia a EMISSÃO).
    const pre = (await op.procurementProcess.editalTemplatePreflight({ processId: pid, ...WS, ...P })) as any;
    expect(pre.status, JSON.stringify(pre.issues ?? []).slice(0, 1500)).toBe("READY_FOR_COMPOSITION");
    const gaps = pre.draftGaps;
    expect(gaps.missingValues).toEqual(expect.arrayContaining(["julgamento.dataOrcamentoEstimado", "julgamento.regimeParticipacao", "instituicao.autoridadeCompetenteNome"]));
    expect(gaps.pendingDecisions).toEqual(expect.arrayContaining(["controle.orcamentoSigilosoSimNao", "julgamento.modoDisputa"]));
    expect(gaps.missingTableCells).toContain("processo.quadroItensContratacao.regimeParticipacao");
    expect(pre.pendingDecisions).toBe(gaps.pendingDecisions.length);
    expect(draftGapsSummary(pre)).toMatch(/emissão oficial fica bloqueada/);

    // CTA (view-model real do cliente sobre o estado real): gerar MINUTA com pendências; preflight READY ⇒ habilitado.
    const readiness = buildEditalReadiness(st);
    expect(readiness.draftBlocked).toBe(false);
    const cta = generationCta(readiness, generateReady(true, true, pre));
    expect(cta).toMatchObject({ primary: "GENERATE", primaryLabel: "Gerar minuta do edital com pendências" });
    expect(cta.generateDisabledReason).toBeUndefined();

    // Tenant cruzado: outro órgão não enxerga nem compõe com o processo/minuta deste órgão (zero escrita).
    const opX = await caller(U[`${ORG_X}:operator`], ORG_X);
    expect(await err(opX.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("x") } as any))).toBeTruthy();
    expect(await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ?", [ORG_X])).toBe(0);

    // GERAÇÃO pela API real + replay idempotente; NENHUMA escrita nas fontes.
    const before = await sourceWrites(ORG, pid);
    const genInput = { processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("edital") };
    const ed = (await op.procurementProcess.generateNotice(genInput as any)) as any;
    expect(ed.generationMode).toBe("INSTITUTIONAL_TEMPLATE");
    const again = (await op.procurementProcess.generateNotice(genInput as any)) as any;
    expect(again.generationManifestId).toBe(ed.generationManifestId);
    expect(await sourceWrites(ORG, pid)).toEqual(before);

    const d = await editalDraft(ORG, pid);
    const text = d.content;
    // Itens preservados (todos os 6, quantidades previstas), regime marcado na célula; nenhum preço fictício/zero exibido.
    for (const it of ITEMS) { expect(text).toContain(it.description); expect(text).toMatch(new RegExp(`\\|\\s*${it.planned}\\s*\\|`)); }
    for (const p of FICTITIOUS_PRICES) expect(text).not.toContain(p);
    expect(text).not.toMatch(/R\$\s*0,00|\bNaN\b|\bundefined\b|\bnull\b/);
    expect(text).not.toMatch(/orçamento (estimado )?(é |será )?sigiloso/i);   // sigilo não declarado ⇒ não afirmado
    // Referência preliminar explicitamente identificada.
    expect(text).toContain("minuta preliminar, versão 1, ainda não emitida oficialmente");
    const marks = text.match(GAP) ?? [];
    expect(marks.length).toBeGreaterThan(30);

    // M1: preliminar, hash do texto, lineage do modelo; a composição não registrou referência oficial.
    const body = await manifestBody(ORG, ed.generationManifestId);
    expect(body.preliminaryDocRefs).toEqual([expect.objectContaining({ referenceStatus: "PRELIMINARY", kind: "TR", documentId: tr.id, contentHash: draftPin.contentHash })]);
    expect(body.officialDocRefs ?? []).toEqual([]);
    expect(body.composedOutputHash ?? sha(text)).toBe(sha(text));

    // REVISÃO: pendências de emissão visíveis (lacunas na ORIGEM + referência preliminar), marcadores contados.
    const rs = (await op.procurementProcess.editalTemplateReviewState({ processId: pid })) as any;
    const codes = rs.revalidation.issues.map((i: any) => i.code);
    expect(rs.revalidation.status).toBe("BLOCKED");
    expect(codes).toEqual(expect.arrayContaining(["PRELIMINARY_REFERENCE_NOT_ISSUABLE", "DRAFT_GAP_MISSING_VALUE", "DRAFT_GAP_PENDING_DECISION", "DRAFT_GAP_TABLE_CELL"]));
    expect(rs.unresolvedMarkers.count).toBe(marks.length);

    // EXPORTAÇÃO como minuta (DOCX/PDF), com as lacunas e a identificação preliminar preservadas; nada emitido.
    for (const format of ["docx", "pdf"] as const) {
      await op.procurementProcess.exportDocument({ processId: pid, kind: "edital", format });
      const k = [...STORED.keys()].filter((x) => x.endsWith(`.${format}`) && x.includes(`/${ORG}/`)).pop()!;
      const buf = STORED.get(k)!;
      const t = (format === "docx" ? (await mammoth.extractRawText({ buffer: buf })).value : await pdfText(buf)).replace(/\s+/g, " ");
      expect(t, format).toContain("[REVISAR:");
      expect(t, format).toContain("minuta preliminar, versão 1");
      expect(t, format).toMatch(/MINUTA|RASCUNHO/i);
    }

    // EMISSÃO recusada (hook do modelo e promoção); zero emissão; o modo ESTRITO continua sendo o da emissão.
    let hookErr: string | null = null;
    try {
      await templateIssuanceHook().prepare({ organizationId: ORG, processId: pid, draftId: d.id, content: text, contentHash: draftContentHash(text), actorUserId: U[`${ORG}:manager`], correlationId: "corr-h20-hook" });
    } catch (e: any) { hookErr = String(e?.message ?? e); }
    expect(hookErr).toMatch(/PRELIMINARY_REFERENCE_NOT_ISSUABLE|UNRESOLVED_MARKERS/);
    expect(await err(mgr.procurementProcess.promoteOfficial({ processId: pid, kind: "edital", idempotencyKey: key("promo"), expectedContentHash: draftContentHash(text), reason: "Tentativa de emissão com lacunas (MECHANISM_ONLY)." } as any))).toBeTruthy();
    expect(await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND document_type = 'edital' AND status = 'emitido'", [ORG])).toBe(0);
    expect(await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ? AND stage = 'ISSUANCE'", [ORG])).toBe(0);

    // Evidência (classificação por operação) — impressa para o relatório.
    // eslint-disable-next-line no-console
    console.log("[H20 EVIDENCE]", JSON.stringify({
      pendingFieldsInPreparation: pendingFields.length,
      draftGaps: { missingValues: gaps.missingValues.length, pendingDecisions: gaps.pendingDecisions.length, missingTableCells: gaps.missingTableCells.length },
      markersInDraft: marks.length, reviewIssues: codes.length, manifestId: ed.generationManifestId, composedOutputHash: sha(text),
    }));
  }, 900_000);
});
