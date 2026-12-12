/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * HOM20-PERSIST-01 — TRANSIÇÃO NÃO DESTRUTIVA entre minuta LEGADA e minuta INSTITUCIONAL (MySQL real e descartável, tenants SINTÉTICOS
 * próprios, rotas reais tRPC). Mesma combinação da HOM-20 (6 itens, 12 cotações fictícias, nenhum preço válido, nenhum CATMAT confirmado,
 * perfil/TR/decisões pendentes, TR = minuta exata/preliminar) + o que a HOM-20 tinha e a fixture HOM20-COMP-01 não tinha: um Edital
 * já gerado pelo gerador LEGADO, com histórico v1/v2/v3, ANTES de o modelo institucional ser vinculado.
 *
 * Prova: reprodução do CONFLICT (agora CONFLICT de negócio com mensagem governada, não INTERNAL_SERVER_ERROR) → adoção pelo mecanismo
 * canônico (nova versão, histórico intacto, nada sobrescrito) → leitura/revisão/exportação como minuta → emissão recusada; replay,
 * concorrência, CAS obsoleto, rollback, tenant cruzado, RBAC, edição humana e documento aprovado preservados; lacunas NÃO preenchidas.
 *
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (nenhuma revisão humana é simulada; nenhum [REVISAR] é substituído; a
 * "edição humana" do cenário é um texto sintético gravado pela API para exercitar a guarda — não é revisão).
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
import { adoptsLegacyDraft, canRecomposeDraft, generateReady } from "../../../client/src/lib/editalPreparation";
import { LEGACY_DRAFT_ADOPTION_REQUIRES_VIEWED_DRAFT, createTemplateDraftAdapter } from "../../services/institutionalTemplates/adapters/draftAdapter";
import { getDb } from "../../db/connection";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 997711;
const ORG_X = 997712; // outro órgão (adversário de tenant)
const ORGS = [ORG, ORG_X];
const OBJ = "Aquisição de materiais e equipamentos (sintético HOM20-PERSIST-01)";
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
const key = (p: string) => `hp1-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const n = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
async function fail(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: String(e?.code ?? ""), message: String(e?.message ?? e) }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `hp1-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
    correlationId: `corr-hp1-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const pdfText = async (b: Buffer) => {
  const { PDFParse } = (await import("pdf-parse")) as unknown as { PDFParse: new (o: { data: Uint8Array; verbosity?: number }) => { getText(): Promise<{ text: string }>; destroy(): Promise<void> } };
  const p = new PDFParse({ data: new Uint8Array(b), verbosity: 0 });
  try { return (await p.getText()).text; } finally { await p.destroy(); }
};

async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética HP1 ${label}`, `hp1-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética HP1 ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 300 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`hp1-${org}-${role}-${RUN}`, `Sintético ${role}`, `hp1-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
  await publishBllModel(org, 1, key);
}

/** Processo da HOM-20 (6 itens, 12 cotações fictícias, TR em minuta) + Edital LEGADO com histórico v1/v2/v3 gerado ANTES do modelo. */
async function legacyProcess(number: string) {
  const op = await caller(U[`${ORG}:operator`], ORG);
  const { process } = await op.procurementProcess.createProcess({ processNumber: number, object: OBJ, startOption: "iniciar_pesquisa", modality: "pregao", requestingUnit: "Secretaria Municipal de Administração" });
  const pid = process.id as string;
  await op.procurementProcess.importPriceResearch({ processId: pid, source: "colar",
    text: ITEMS.flatMap((r, i) => [`${r.description};${r.planned};${r.unit};R$ ${FICTITIOUS_PRICES[i]};Fornecedor Fictício A`, `${r.description};${r.planned};${r.unit};R$ ${FICTITIOUS_PRICES[i]};Fornecedor Fictício B`]).join("\n") });
  for (const it of (await op.procurementProcess.listItems({ processId: pid })).items) await op.procurementProcess.approveItem({ itemId: it.id });
  await confirmCanonicalItemsFromResearch({ organizationId: ORG, processId: pid, actorUserId: U[`${ORG}:operator`], idempotencyKey: key("items"), planned: Object.fromEntries(ITEMS.map((r) => [r.description, r.planned])) });
  await op.procurementProcess.generateDFD({ processId: pid, idempotencyKey: key("dfd") });
  await op.procurementProcess.generateETP({ processId: pid, object: OBJ, idempotencyKey: key("etp") });
  const { document: tr } = await op.procurementProcess.generateTR({ processId: pid, object: OBJ, idempotencyKey: key("tr") });
  expect(tr.status).toBe("rascunho");
  // Edital LEGADO (módulo de modelos DESLIGADO neste instante): v1, depois duas regenerações governadas (hash visto) ⇒ v2, v3.
  await setFlag(conn, ORG, false);
  try {
    let hash: string | undefined;
    for (let v = 1; v <= 3; v++) {
      const r = (await op.procurementProcess.generateNotice({ processId: pid, object: `${OBJ} — v${v}`, ...WS, idempotencyKey: key(`leg${v}`), ...(hash ? { expectedContentHash: hash } : {}) } as any)) as any;
      expect(r.generationMode).toBe("LEGACY");
      hash = draftContentHash(r.document.content);
    }
  } finally { await setFlag(conn, ORG, true); }
  const cand = (await op.procurementProcess.editalTrDraftCandidate({ processId: pid })) as any;
  const draftPin = { documentId: cand.documentId, revision: cand.revision, contentHash: cand.contentHash };
  return { op, pid, tr, P: { preliminaryPins: { TR: draftPin } }, draftPin };
}

const editalDraft = async (org: number, pid: string) =>
  (await rows<{ id: string; content: string; sources: string; status: string; modality: string; form: string; platform: string }>(
    "SELECT id, content, sources, status, modality, form, platform FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'edital'", [org, pid]))[0];
const versions = async (org: number, pid: string) =>
  rows<{ id: string; version: number; status: string; content_hash: string; c: string; metadata: string; lineage_id: string }>(
    "SELECT id, version, status, content_hash, SHA2(content, 256) c, metadata, lineage_id FROM official_documents WHERE tenant_id = ? AND origin = ? AND document_type = 'edital' ORDER BY version", [org, pid]);
const ledger = async (org: number, pid: string) =>
  rows<{ id: number; operation: string; previous_content_hash: string | null; new_content_hash: string }>(
    "SELECT id, operation, previous_content_hash, new_content_hash FROM generated_document_edits WHERE organization_id = ? AND process_id = ? AND kind = 'edital' ORDER BY id", [org, pid]);
const m1Count = (org: number) => n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ? AND stage = 'GENERATION'", [org]);
const manifestBody = async (org: number, id: string) => {
  const r = (await rows<{ b: any }>("SELECT body_json b FROM document_composition_manifests WHERE organization_id = ? AND id = ?", [org, id]))[0];
  return typeof r.b === "string" ? JSON.parse(r.b) : r.b;
};
const snapshot = async (org: number, pid: string) => ({
  draft: await editalDraft(org, pid), versions: await versions(org, pid), ledger: await ledger(org, pid), m1: await m1Count(org),
  timeline: await n("SELECT COUNT(*) n FROM process_timeline WHERE organization_id = ? AND process_id = ?", [org, pid]),
});

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("HOM20-PERSIST-01 — adoção do modelo institucional sobre minuta legada (MySQL real, tenants sintéticos)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await n("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'")) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "hp1-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
  }, 600_000);

  afterAll(async () => {
    if (!conn) return;
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    await cleanupOrgs(conn, ORGS).catch(() => {});
    for (const org of ORGS) {
      for (const t of ["process_timeline", "operational_events", "operational_timeline", "procurement_item_events", "procurement_item_source_links", "procurement_lots", "official_document_promotions", "official_document_timeline", "generated_document_edits"]) {
        await conn.execute(`DELETE FROM ${t} WHERE ${t.startsWith("official_document_t") ? "tenant_id" : "organization_id"} = ?`, [org]).catch(() => {});
      }
      await conn.execute("DELETE FROM organization_members WHERE organizationId = ?", [org]).catch(() => {});
      await conn.query("DELETE FROM organizations WHERE id = ?", [org]).catch(() => {});
    }
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`hp1-%-${RUN}`]).catch(() => {});
    if (installedReferenceSet) for (const t of ["legal_reference_set_events", "legal_value_overrides", "legal_reference_entries", "legal_reference_sets"]) await conn.query(`DELETE FROM ${t}`).catch(() => {});
    await conn.end();
  }, 120_000);

  it("P1 — minuta legada v1/v2/v3 → minuta institucional como NOVA versão (sem descarte), histórico intacto; leitura, revisão, exportação; emissão recusada", async () => {
    const { op, pid, tr, P, draftPin } = await legacyProcess("0001/2026");
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const base = await snapshot(ORG, pid);
    expect(base.versions.map((v) => v.version)).toEqual([1, 2, 3]);                       // histórico v1/v2/v3 (gerador legado)
    expect(base.versions.every((v) => v.status === "gerado")).toBe(true);
    expect(JSON.parse(base.draft.sources)).not.toContain("origem:template");
    expect(base.m1).toBe(0);
    const legacyText = base.draft.content;
    const legacyHash = draftContentHash(legacyText);

    // PREFLIGHT + CTA coerentes com o backend: pronto para compor a MINUTA (lacunas explícitas), mesmo havendo minuta legada.
    const pre = (await op.procurementProcess.editalTemplatePreflight({ processId: pid, ...WS, ...P })) as any;
    expect(pre.status, JSON.stringify(pre.issues ?? []).slice(0, 1500)).toBe("READY_FOR_COMPOSITION");
    const st = (await op.procurementProcess.editalTemplatePreparation({ processId: pid, ...WS, ...P })) as any;
    expect(generationCta(buildEditalReadiness(st), generateReady(true, true, pre))).toMatchObject({ primary: "GENERATE" });
    // A TELA envia o hash visto da minuta legada (sem confirmação extra): view-model real do cliente sobre o estado real.
    const review0 = (await op.procurementProcess.editalTemplateReviewState({ processId: pid })) as any;
    const reviewable = (await op.procurementProcess.reviewableDraft({ processId: pid, kind: "edital" })) as any;
    expect(reviewable.draft.contentHash).toBe(legacyHash);
    expect(canRecomposeDraft(st, review0)).toBe(false);
    expect(adoptsLegacyDraft(reviewable.draft, review0)).toBe(true);

    // (a) REPRODUÇÃO do defeito: o pedido SEM o hash visto continua recusado (nada sobrescrito), mas como CONFLICT de negócio governado.
    const noHash = await fail(op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("nohash") } as any));
    expect(noHash?.code).toBe("CONFLICT");                                                  // antes: INTERNAL_SERVER_ERROR (TemplatePersistenceError cru)
    expect(noHash?.message).toContain(LEGACY_DRAFT_ADOPTION_REQUIRES_VIEWED_DRAFT);
    expect(noHash?.message).toContain("nada foi sobrescrito");
    expect(await snapshot(ORG, pid)).toEqual(base);

    // (b) CAS obsoleto (hash que não é o vigente) ⇒ CONFLICT, zero escrita (inclusive com confirmReplace).
    for (const extra of [{}, { confirmReplace: true }]) {
      const stale = await fail(op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("stale"), expectedContentHash: "0".repeat(64), ...extra } as any));
      expect(stale?.code).toBe("CONFLICT");
      expect(stale?.message).toMatch(/O rascunho mudou desde o carregamento/);
    }
    expect(await snapshot(ORG, pid)).toEqual(base);

    // (c) Tenant cruzado e RBAC: outro órgão e o visualizador não compõem (zero escrita em qualquer tenant).
    const opX = await caller(U[`${ORG_X}:operator`], ORG_X);
    expect(await fail(opX.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("x"), expectedContentHash: legacyHash } as any))).toBeTruthy();
    const viewer = await caller(U[`${ORG}:viewer`], ORG);
    expect((await fail(viewer.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("v"), expectedContentHash: legacyHash } as any)))?.code).toBe("FORBIDDEN");
    expect(await m1Count(ORG_X)).toBe(0);
    expect(await snapshot(ORG, pid)).toEqual(base);

    // (d) ROLLBACK: falha injetada DEPOIS da escrita do rascunho, na mesma transação ⇒ nada persiste (rascunho, ledger, M1, versões).
    const real = createTemplateCompositionPorts();
    configureTemplateCompositionPorts({ ...real, manifests: { ...real.manifests, insertGenerationManifest: async () => { throw new Error("falha injetada (rollback HOM20-PERSIST-01)"); } } });
    try {
      expect(await fail(op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("rb"), expectedContentHash: legacyHash } as any))).toBeTruthy();
    } finally { configureTemplateCompositionPorts(real); }
    expect(await snapshot(ORG, pid)).toEqual(base);

    // (e) ADOÇÃO pelo mecanismo canônico com o hash visto — CONCORRENTE (duas abas): uma adota sob lock; a outra converge (replay do MESMO M1)
    //     ou perde no CAS. A prova de não duplicação são as versões [1..4] e UMA linha nova no ledger (abaixo), não quantos "venceram".
    const input = (k: string) => ({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key(k), expectedContentHash: legacyHash } as any);
    const settled = await Promise.allSettled([op.procurementProcess.generateNotice(input("c1")), op.procurementProcess.generateNotice(input("c2"))]);
    const ok = settled.filter((s): s is PromiseFulfilledResult<any> => s.status === "fulfilled").map((s) => s.value);
    const losers = settled.filter((s): s is PromiseRejectedResult => s.status === "rejected").map((s) => s.reason);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    for (const l of losers) expect(String(l?.code)).toBe("CONFLICT");                       // perdedor: CAS (rascunho mudou) — nunca 500
    const ed = ok[0];
    expect(ed.generationMode).toBe("INSTITUTIONAL_TEMPLATE");
    for (const o of ok) expect(o.generationManifestId).toBe(ed.generationManifestId);       // se ambos venceram, o 2º é replay do MESMO M1
    expect(ed.template).toMatchObject({ bindingId: expect.any(String), revisionId: expect.any(String), semanticHash: expect.any(String) });

    const after = await snapshot(ORG, pid);
    // NOVA versão rastreável (próxima do contrato real de versionamento), histórico anterior byte a byte intacto.
    expect(after.versions.map((v) => v.version)).toEqual([1, 2, 3, 4]);
    expect(after.versions.slice(0, 3)).toEqual(base.versions);
    const v4 = after.versions[3];
    expect(v4.status).toBe("gerado");
    expect(v4.lineage_id).toBe(base.versions[0].lineage_id);                                 // mesma identidade lógica documental
    const meta = JSON.parse(v4.metadata);
    expect(meta).toMatchObject({ templateGenerationManifestId: ed.generationManifestId, templateRevisionId: ed.template.revisionId, templateSemanticHash: ed.template.semanticHash });
    // Rascunho: MESMO id lógico, conteúdo novo do modelo; origem institucional; parâmetros persistidos preservados; status rascunho.
    expect(after.draft.id).toBe(base.draft.id);
    expect(after.draft.status).toBe("rascunho");
    expect(JSON.parse(after.draft.sources)).toEqual(["origem:template", `tpl-m1:${ed.generationManifestId}`]);
    expect([after.draft.modality, after.draft.form, after.draft.platform]).toEqual([base.draft.modality, base.draft.form, base.draft.platform]);
    const text = after.draft.content;
    expect(text).not.toBe(legacyText);
    expect(text).not.toContain(legacyText.slice(0, 200));                                     // nada do texto legado não verificado é transportado
    // Ledger append-only: UMA linha nova `template_compose` encadeada no hash da minuta legada; as anteriores intactas.
    expect(after.ledger.slice(0, base.ledger.length)).toEqual(base.ledger);
    expect(after.ledger.length).toBe(base.ledger.length + 1);
    expect(after.ledger.at(-1)).toMatchObject({ operation: "template_compose", previous_content_hash: legacyHash, new_content_hash: draftContentHash(text) });
    expect(after.m1).toBe(1);
    // Rastreabilidade da transição na linha do tempo do processo (uma vez).
    expect(await n("SELECT COUNT(*) n FROM process_timeline WHERE organization_id = ? AND process_id = ? AND summary LIKE '%passou a ser composta pelo modelo institucional%'", [ORG, pid])).toBe(1);

    // M1: modelo/revisão/binding exatos, referência PRELIMINAR exata do TR, hash do texto, lacunas preservadas (nada preenchido artificialmente).
    const body = await manifestBody(ORG, ed.generationManifestId);
    const [m1row] = await rows("SELECT template_identity_id, template_revision_id, template_semantic_hash, generated_document_id, composed_output_hash, manifest_hash FROM document_composition_manifests WHERE organization_id = ? AND id = ?", [ORG, ed.generationManifestId]);
    expect(m1row).toMatchObject({ template_identity_id: ed.template.identityId, template_revision_id: ed.template.revisionId, template_semantic_hash: ed.template.semanticHash, generated_document_id: base.draft.id });
    expect(m1row.manifest_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(m1row.composed_output_hash).toBe(meta.composedOutputHash);
    expect(body.preliminaryDocRefs).toEqual([expect.objectContaining({ referenceStatus: "PRELIMINARY", kind: "TR", documentId: tr.id, contentHash: draftPin.contentHash })]);
    expect(body.officialDocRefs ?? []).toEqual([]);
    expect(body.composedOutputHash ?? sha(text)).toBe(sha(text));
    const marks = text.match(GAP) ?? [];
    expect(marks.length).toBeGreaterThan(30);
    for (const it of ITEMS) expect(text).toContain(it.description);
    for (const p of FICTITIOUS_PRICES) expect(text).not.toContain(p);
    expect(text).toContain("minuta preliminar, versão 1, ainda não emitida oficialmente");

    // (f) REPLAY idempotente: o mesmo pedido (mesma chave) e o pedido com o hash ANTIGO não criam M1, versão, ledger nem timeline novos.
    const replay = (await op.procurementProcess.generateNotice(input("c1"))) as any;
    expect(replay.generationManifestId).toBe(ed.generationManifestId);
    expect(replay.replayed).toBe(true);
    expect(await snapshot(ORG, pid)).toEqual(after);

    // (g) LEITURA e REVISÃO: a nova minuta é a vigente, composta por modelo, com pendências de emissão visíveis.
    const read = (await op.procurementProcess.reviewableDraft({ processId: pid, kind: "edital" })) as any;
    expect(read.draft.contentHash).toBe(draftContentHash(text));
    const rs = (await op.procurementProcess.editalTemplateReviewState({ processId: pid })) as any;
    expect(rs.composedByTemplate).toBe(true);
    expect(rs.generationManifestId).toBe(ed.generationManifestId);
    expect(rs.revalidation.status).toBe("BLOCKED");
    expect(rs.revalidation.issues.map((i: any) => i.code)).toEqual(expect.arrayContaining(["PRELIMINARY_REFERENCE_NOT_ISSUABLE", "DRAFT_GAP_MISSING_VALUE"]));
    expect(rs.unresolvedMarkers.count).toBe(marks.length);
    expect(adoptsLegacyDraft(read.draft, rs)).toBe(false);                                   // adoção acontece uma vez; depois valem as regras do modelo

    // (h) EXPORTAÇÃO como minuta (DOCX/PDF) da NOVA versão, lacunas e identificação preliminar preservadas.
    for (const format of ["docx", "pdf"] as const) {
      await op.procurementProcess.exportDocument({ processId: pid, kind: "edital", format });
      const k = [...STORED.keys()].filter((x) => x.endsWith(`.${format}`) && x.includes(`/${ORG}/`)).pop()!;
      const buf = STORED.get(k)!;
      const t = (format === "docx" ? (await mammoth.extractRawText({ buffer: buf })).value : await pdfText(buf)).replace(/\s+/g, " ");
      expect(t, format).toContain("[REVISAR:");
      expect(t, format).toContain("minuta preliminar, versão 1");
      expect(t, format).toMatch(/MINUTA|RASCUNHO/i);
    }

    // (i) EMISSÃO continua recusada (hook do modelo e promoção): zero emissão, zero M2.
    let hookErr: string | null = null;
    try {
      await templateIssuanceHook().prepare({ organizationId: ORG, processId: pid, draftId: after.draft.id, content: text, contentHash: draftContentHash(text), actorUserId: U[`${ORG}:manager`], correlationId: "corr-hp1-hook" });
    } catch (e: any) { hookErr = String(e?.message ?? e); }
    expect(hookErr).toMatch(/PRELIMINARY_REFERENCE_NOT_ISSUABLE|UNRESOLVED_MARKERS/);
    expect(await fail(mgr.procurementProcess.promoteOfficial({ processId: pid, kind: "edital", idempotencyKey: key("promo"), expectedContentHash: draftContentHash(text), reason: "Tentativa de emissão com lacunas (MECHANISM_ONLY)." } as any))).toBeTruthy();
    expect(await n("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND document_type = 'edital' AND status = 'emitido'", [ORG])).toBe(0);
    expect(await n("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ? AND stage = 'ISSUANCE'", [ORG])).toBe(0);

    // (j) Guarda do gate, DETERMINÍSTICA: `legacyAdoption` nunca recompõe um rascunho JÁ composto por modelo (sem capability/R3) — CONFLICT, nada muda.
    const beforeGuard = await snapshot(ORG, pid);   // exportações/tentativa de emissão registram eventos próprios na linha do tempo
    const db = (await getDb())!;
    const guard = await fail(db.transaction(async (tx) => createTemplateDraftAdapter().writeDraft({
      id: after.draft.id, organizationId: ORG, subjectId: pid, documentType: "edital", title: "Edital", content: `${text}\nOUTRO CONTEÚDO`,
      actorUserId: U[`${ORG}:operator`], correlationId: "corr-hp1-guard", generationManifestId: "tplm1_guard_hp1",
      replace: { expectedContentHash: draftContentHash(text), confirmReplace: true, legacyAdoption: true },
    }, tx as never)));
    expect(guard?.message).toMatch(/^CONFLICT: já existe rascunho para este processo e tipo com outro conteúdo/);
    expect(await snapshot(ORG, pid)).toEqual(beforeGuard);

    // eslint-disable-next-line no-console
    console.log("[HOM20-PERSIST-01 EVIDENCE]", JSON.stringify({
      versionsBefore: base.versions.map((v) => v.version), versionsAfter: after.versions.map((v) => v.version),
      historyIntact: true, ledgerBefore: base.ledger.length, ledgerAfter: after.ledger.length, concurrent: { winners: ok.length, conflicts: losers.length },
      manifestId: ed.generationManifestId, markersInDraft: marks.length, composedOutputHash: sha(text),
    }));
  }, 900_000);

  it("P2 — edição humana na minuta legada exige a decisão legítima (confirmReplace); minuta APROVADA nunca é substituída", async () => {
    const { op, pid, P } = await legacyProcess("0002/2026");
    const legacy = await editalDraft(ORG, pid);
    // Edição humana sintética pela API real (texto neutro; não é revisão nem conferência).
    const humanText = `${legacy.content}\n\nTrecho acrescentado na edição (sintético HOM20-PERSIST-01).`;
    await op.procurementProcess.saveReviewableDraft({ processId: pid, kind: "edital", content: humanText, expectedContentHash: draftContentHash(legacy.content), idempotencyKey: key("human") } as any);
    const base = await snapshot(ORG, pid);
    const h = draftContentHash(humanText);
    expect(base.draft.content).toBe(humanText);

    const refused = await fail(op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("h1"), expectedContentHash: h } as any));
    expect(refused?.code).toBe("CONFLICT");
    expect(refused?.message).toMatch(/HUMAN_EDIT_WOULD_BE_OVERWRITTEN/);
    expect(await snapshot(ORG, pid)).toEqual(base);

    // Decisão humana explícita ⇒ adoção; o texto humano permanece no ledger (previous_content_hash) e nas versões anteriores.
    const ed = (await op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("h2"), expectedContentHash: h, confirmReplace: true } as any)) as any;
    expect(ed.generationMode).toBe("INSTITUTIONAL_TEMPLATE");
    const after = await snapshot(ORG, pid);
    expect(after.ledger.slice(0, base.ledger.length)).toEqual(base.ledger);
    expect(after.ledger.at(-1)).toMatchObject({ operation: "template_compose", previous_content_hash: h });
    expect(after.versions.slice(0, base.versions.length)).toEqual(base.versions);
    expect(after.versions.length).toBe(base.versions.length + 1);

    // Minuta legada APROVADA (estado protegido) em outro processo ⇒ PRECONDITION_FAILED; nada muda.
    const q = await legacyProcess("0003/2026");
    await conn.execute("UPDATE generated_documents SET status = 'aprovado' WHERE organization_id = ? AND process_id = ? AND kind = 'edital'", [ORG, q.pid]);
    const baseQ = await snapshot(ORG, q.pid);
    const blocked = await fail(q.op.procurementProcess.generateNotice({ processId: q.pid, object: OBJ, ...WS, ...q.P, idempotencyKey: key("apr"), expectedContentHash: draftContentHash(baseQ.draft.content), confirmReplace: true } as any));
    expect(blocked?.code).toBe("PRECONDITION_FAILED");
    expect(blocked?.message).toMatch(/OFFICIAL_DOCUMENT_REQUIRES_NEW_VERSION_CYCLE/);
    expect(await snapshot(ORG, q.pid)).toEqual(baseQ);
  }, 900_000);

  it("P3 — minuta composta por modelo, regerada pelo gerador legado (módulo desligado) e religada: a tela adota de novo, sem beco sem saída", async () => {
    const { op, pid, P } = await legacyProcess("0004/2026");
    const legacyHash = draftContentHash((await editalDraft(ORG, pid)).content);
    const first = (await op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("t1"), expectedContentHash: legacyHash } as any)) as any;
    expect(first.generationMode).toBe("INSTITUTIONAL_TEMPLATE");
    // Módulo desligado ⇒ gerador LEGADO regera sobre a minuta do modelo (composição do sistema exige a confirmação da tela).
    await setFlag(conn, ORG, false);
    try {
      const h = draftContentHash((await editalDraft(ORG, pid)).content);
      const leg = (await op.procurementProcess.generateNotice({ processId: pid, object: `${OBJ} — legado de novo`, ...WS, idempotencyKey: key("t2"), expectedContentHash: h, confirmReplace: true } as any)) as any;
      expect(leg.generationMode).toBe("LEGACY");
    } finally { await setFlag(conn, ORG, true); }
    const base = await snapshot(ORG, pid);
    expect(JSON.parse(base.draft.sources)).not.toContain("origem:template");
    // Leitura de revisão segue a ORIGEM REAL do texto (não o M1 antigo do mesmo rascunho) ⇒ a tela envia o hash visto.
    const rs = (await op.procurementProcess.editalTemplateReviewState({ processId: pid })) as any;
    const reviewable = (await op.procurementProcess.reviewableDraft({ processId: pid, kind: "edital" })) as any;
    expect(rs.composedByTemplate).toBe(false);
    expect(adoptsLegacyDraft(reviewable.draft, rs)).toBe(true);
    const again = (await op.procurementProcess.generateNotice({ processId: pid, object: OBJ, ...WS, ...P, idempotencyKey: key("t3"), expectedContentHash: reviewable.draft.contentHash } as any)) as any;
    expect(again.generationMode).toBe("INSTITUTIONAL_TEMPLATE");
    const after = await snapshot(ORG, pid);
    expect(after.versions.slice(0, base.versions.length)).toEqual(base.versions);                     // histórico intacto
    expect(after.ledger.slice(0, base.ledger.length)).toEqual(base.ledger);
    expect(after.ledger.at(-1)).toMatchObject({ previous_content_hash: reviewable.draft.contentHash });
    expect(JSON.parse(after.draft.sources)[0]).toBe("origem:template");
    expect(((await op.procurementProcess.editalTemplateReviewState({ processId: pid })) as any).composedByTemplate).toBe(true);
  }, 900_000);
});
