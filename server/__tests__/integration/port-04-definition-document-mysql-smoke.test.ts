/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PORT-04 — Anexo I das três Concorrências com o documento que define o objeto: Termo de Referência ou Projeto Básico OFICIAL e exato.
 * MySQL real descartável, órgãos sintéticos próprios, rotas reais. Um processo de obra percorre a cadeia Pesquisa → ETP → Projeto Básico e um de
 * bem especial, Pesquisa → ETP → TR; cada modelo compõe a minuta do Edital, exporta DOCX/PDF e é conferido no registro da composição.
 * O registro dos modelos é de teste (pacotes candidatos só entram com a chave de banco descartável); nada aqui distribui ou aprova modelo.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED. `PORT04_ARTIFACT_DIR` grava os arquivos exportados fora do repositório.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import * as mammoth from "mammoth";
import mysql from "mysql2/promise";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { runMigrations } from "../../bootstrap";
import { approveAndActivateReferenceSet, installGovernedLegalReferenceV1 } from "../../db/legalReference";
import { draftContentHash } from "../../domain/generatedDocument";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { saveReviewableDraft } from "../../services/procurementProcessService";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts, templateIssuanceHook } from "../../services/institutionalTemplates/integration";
import { getModelPackageVersion, MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { PORT_04_BASE_VERSION, PORT_04_SUFFIX } from "../../services/institutionalTemplates/port04ConcorrenciaCandidates";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { cleanupOrgs, decision, E2E_SCENARIO, governedFieldsFor, publishCandidateModel, seedCandidateGoverned, seedExtraProcess, setFlag, syntheticCnpj, SYNTHETIC_PLATFORMS, U_MANAGER, type World } from "../helpers/institutionalTemplatesE2eWorld";
import { neutralizePesquisaPending } from "../helpers/neutralizePendingText";
import { resolvePendingSlotsForTest } from "../helpers/slotResolutionFixture";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 996561;
const ORG_X = 996562;
const VERSION = `${PORT_04_BASE_VERSION}${PORT_04_SUFFIX}`;
const TR = "Termo de Referência", PB = "Projeto Básico";
const NEUTRAL = "[texto sintético de teste de mecanismo; sem revisão humana]";
const REASON = "Versão sintética de teste (MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED).";
const MODELS = [
  { key: "EDITAL_CONCORRENCIA_ELETRONICA_BLL", ws: { modality: "concorrencia", form: "eletronico", platform: "bll" } },
  { key: "EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV", ws: { modality: "concorrencia", form: "eletronico", platform: "compras_gov" } },
  { key: "EDITAL_CONCORRENCIA_PRESENCIAL", ws: { modality: "concorrencia", form: "presencial" } },
] as const;
const SCENARIO = {
  ...E2E_SCENARIO, "decisao.aceitaRegistroCadastral": true, "decisao.protocoloAntecipado": true, "decisao.inversaoFases": false, "habilitacao.percentualGarantiaProposta": 1,
  "processo.dataFimRecebimentoPropostas": "2026-11-04", "decisao.recursosUniao": false,
} as const;

/** Objeto de obra coerente com o Projeto Básico (sintético): a pesquisa, os itens, o PB e o Edital falam da mesma obra. */
const OBRA = "Execução sintética de obra de reforma de praça municipal";
const OBRA_ITEMS = [
  { description: "Execução de calçada em concreto", unit: "m²", planned: 350, price: "98,40" },
  { description: "Assentamento de meio-fio pré-moldado", unit: "m", planned: 220, price: "61,75" },
];

type Pin = { documentId: string; version: number; contentHash: string };
let conn: mysql.Connection;
let seq = 0;
let installed = false;
let orgRevision = 0;
let otherProcessPb: Pin | null = null;
const U: Record<string, number> = {};
const key = (p: string) => `p04-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const err = (p: Promise<unknown>): Promise<{ code: string; message: string } | null> => p.then(() => null, (e: any) => ({ code: e?.code ?? "ERR", message: String(e?.message ?? "") }));
async function caller(role: "manager" | "operator" | "viewer", org = ORG): Promise<any> {
  const { appRouter } = await import("../../routers");
  const id = U[`${org}:${role}`];
  return appRouter.createCaller({
    user: { id, role: "user", name: `Ator ${id}`, email: `p04-${id}@teste.local` }, req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-p04-${id}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const draftOf = async (processId: string, kind: string) => (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG, processId, kind]))[0];
const manifest = async (id: string): Promise<any> => { const b = (await rows<{ b: any }>("SELECT body_json b FROM document_composition_manifests WHERE organization_id = ? AND id = ?", [ORG, id]))[0].b; return typeof b === "string" ? JSON.parse(b) : b; };
const references = (manifestId: string) => rows("SELECT role, document_id, version, content_hash FROM document_composition_references WHERE organization_id = ? AND manifest_id = ?", [ORG, manifestId]);
const flat = (s: string) => s.replace(/\s+/g, " ");
async function pdfText(b: Buffer): Promise<string> {
  const { PDFParse } = (await import("pdf-parse")) as unknown as { PDFParse: new (o: { data: Uint8Array; verbosity?: number }) => { getText(): Promise<{ text: string }>; destroy(): Promise<void> } };
  const p = new PDFParse({ data: new Uint8Array(b), verbosity: 0 });
  try { return (await p.getText()).text; } finally { await p.destroy(); }
}

async function setupOrg(org: number) {
  const name = `Prefeitura Sintética PORT-04 ${org}`;
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1", [org, name, `p04-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: name, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`p04-${org}-${role}-${RUN}`, `Sintético ${role}`, `p04-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
  await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1", [org, U_MANAGER]);
}

const pkgOf = (slug: string) => MODEL_PACKAGES.find((p) => p.slug === slug)!;
const editalPkg = (k: string) => getModelPackageVersion(k, VERSION)!;
/** Cadeia real do processo até o documento que define o objeto; `definition` é só gravada na decisão governada (como a tela faz). */
async function chain(nature: string, definition: string) {
  const mgr = await caller("manager");
  const w: World = await seedExtraProcess(ORG, `p04-${nature}-${RUN}`, ++seq, nature === "obra" ? { items: OBRA_ITEMS, object: OBRA } : {});
  const scenario = { ...SCENARIO, ...(nature === "obra" ? { "processo.objetoCompleto": OBRA } : {}), "processo.naturezaObjeto": nature, "controle.documentoDefinicaoObjeto": definition };
  let processRevision = 0;
  const seed = async (catalog: any, over: Record<string, unknown> = {}) => {
    const r = await seedCandidateGoverned(w, catalog, { tag: `${++seq}-${RUN}`, orgRevision, processRevision, scenario: { ...scenario, ...over } });
    ({ orgRevision, processRevision } = r);
  };
  const compose = async (slug: string, kind: string, officialPins?: Record<string, Pin>) => {
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: kind, documentType: kind, scope: {}, title: `${pkgOf(slug).displayName} (sintético)`, ...(officialPins ? { officialPins } : {}) });
  };
  const emit = async (kind: string): Promise<Pin> => {
    const content = await neutralizePesquisaPending(mgr, { processId: w.processId, kind, content: (await draftOf(w.processId, kind)).content, idempotencyKey: key(`edit-${kind}`) });
    const r = await mgr.procurementProcess.promoteOfficial({ processId: w.processId, kind, idempotencyKey: key(`emit-${kind}`), expectedContentHash: draftContentHash(content), reason: REASON });
    return { documentId: r.officialDocument.id, version: r.officialDocument.version, contentHash: r.officialDocument.contentHash };
  };
  for (const slug of ["pesquisa-precos", "etp"]) await seed(pkgOf(slug).catalog);
  await compose("pesquisa-precos", "pesquisa_precos");
  const PESQUISA = await emit("pesquisa_precos");
  await compose("etp", "etp", { PESQUISA });
  const ETP = await emit("etp");
  /** Grava a decisão (natureza + documento) no catálogo do Edital, como "Decisões deste certame". */
  const decide = async (k: string, n: string | undefined, d: string | undefined) => {
    const fields = governedFieldsFor("PROCESS", { ...scenario, "processo.naturezaObjeto": n, "controle.documentoDefinicaoObjeto": d }, editalPkg(k).catalog);
    delete fields.numeroProcesso; delete fields.ano;
    await mgr.institutionalTemplates.governed.recordProcessFields({ processId: w.processId, source: "PROCESS", catalogVersion: editalPkg(k).catalog.version, fields, expectedRevision: processRevision++, confirm: true, idempotencyKey: key("decide"), decision: decision({ reason: REASON }) });
  };
  return { w, mgr, seed, compose, emit, decide, refs: { ETP, PESQUISA } };
}
type Chain = Awaited<ReturnType<typeof chain>>;

const generate = async (c: Chain, ws: object, pins: object = {}, extra: object = {}) =>
  (await caller("operator")).procurementProcess.generateNotice({ processId: c.w.processId, object: "Objeto sintético", ...ws, ...pins, ...extra, idempotencyKey: key("edital") });
const resolution = async (c: Chain, ws: object) => (await caller("operator")).procurementProcess.editalTemplateResolution({ processId: c.w.processId, ...ws });
const resetEdital = async (c: Chain) => {
  for (const t of ["generated_document_edits", "generated_documents"]) await conn.execute(`DELETE FROM ${t} WHERE organization_id = ? AND process_id = ? AND kind = 'edital'`, [ORG, c.w.processId]);
};
const hookError = async (c: Chain): Promise<string> => {
  const d = await draftOf(c.w.processId, "edital");
  return templateIssuanceHook().prepare({ organizationId: ORG, processId: c.w.processId, draftId: d.id, content: d.content, contentHash: draftContentHash(d.content), actorUserId: U[`${ORG}:manager`], correlationId: "corr-p04-hook" })
    .then(() => "", (e: any) => String(e?.message ?? e));
};
/** Exporta a minuta exata e confere DOCX e PDF contra o esperado para o ramo. */
async function exportAndCheck(c: Chain, label: string, doc: typeof TR | typeof PB) {
  const op = await caller("operator");
  const target = (await op.procurementProcess.draftExportTargets({ processId: c.w.processId })).targets.find((t: any) => t.kind === "edital");
  const d = await draftOf(c.w.processId, "edital");
  const pin = { documentId: target.documentId, revision: target.currentRevision ?? 1, contentHash: draftContentHash(d.content) };
  const other = doc === TR ? PB : TR;
  for (const fmt of ["docx", "pdf"] as const) {
    const ex = await op.procurementProcess.exportDraftSnapshot({ processId: c.w.processId, kind: "edital", pin, mode: "INDIVIDUAL", formats: [fmt] });
    const buf = STORED.get(String(ex.url).replace(/^memory:\/\//, ""))!;
    const body = flat(fmt === "docx" ? (await mammoth.extractRawText({ buffer: buf })).value : await pdfText(buf));
    expect(body, `${label} ${fmt}`).toContain(`ANEXO I — ${doc.toUpperCase()}`);
    expect(body, `${label} ${fmt}`).not.toContain(`ANEXO I — ${other.toUpperCase()}`);
    expect(body, `${label} ${fmt}`).toContain(`estabelecidos no ${doc} (Anexo I)`);
    expect(body, `${label} ${fmt}`).toMatch(new RegExp(`${doc} — versão oficial emitida no processo`));
    expect(body.toLowerCase(), `${label} ${fmt}`).toContain("minuta");
    expect(body, `${label} ${fmt}`).not.toMatch(/\{\{|\}\}|SYSTEM NOTE|[a-f0-9]{40,64}|Moreira Sales/);
    if (process.env.PORT04_ARTIFACT_DIR) { mkdirSync(process.env.PORT04_ARTIFACT_DIR, { recursive: true }); writeFileSync(`${process.env.PORT04_ARTIFACT_DIR}/${label}.${fmt}`, buf); }
  }
}

/** Edital completo (arquivo único) da versão emitida: traz o Projeto Básico oficial integral no Anexo I, no lugar da página de referência. */
async function consolidatedAndCheck(c: Chain, label: string, edital: Pin, pb: Pin, pbOfficial: string) {
  const op = await caller("operator");
  for (const fmt of ["docx", "pdf"] as const) {
    const ex = await op.procurementProcess.exportConsolidatedEdital({ processId: c.w.processId, documentId: edital.documentId, format: fmt });
    expect(ex.fileName, label).toMatch(/^EDITAL_COMPLETO_/);
    const buf = STORED.get(String(ex.url).replace(/^memory:\/\//, ""))!;
    const body = flat(fmt === "docx" ? (await mammoth.extractRawText({ buffer: buf })).value : await pdfText(buf));
    expect(body, `${label} ${fmt}`).toContain("ANEXO I — PROJETO BÁSICO");
    expect(body, `${label} ${fmt}`).toContain("Versão incorporada integralmente a este Edital");
    expect(body.replace(/\s/g, ""), `${label} ${fmt}`).toContain(`ProjetoBásicoincorporada(SHA-256):${pb.contentHash}`);
    for (const text of [OBRA, ...OBRA_ITEMS.map((i) => i.description)]) expect(body.replace(/\s/g, ""), `${label} ${fmt}: ${text}`).toContain(text.replace(/\s/g, ""));
    expect(body, `${label} ${fmt}`).not.toMatch(/Projeto Básico — versão oficial emitida no processo|\{\{|\}\}|\[REVISAR|material de expediente|Papel sulfite/);
    if (fmt === "docx") {   // integral: todo parágrafo de texto do Projeto Básico oficial está no arquivo (o PDF intercala rodapés)
      const plain = (t: string) => t.replace(/[^\p{L}\p{N}]/gu, "");
      const paragraphs = pbOfficial.split("\n").filter((l) => l.trim().length > 40 && !/^\s*\|/.test(l)).map(plain);
      expect(paragraphs.length).toBeGreaterThan(30);
      const whole = plain(body);
      expect(paragraphs.filter((t) => !whole.includes(t)), label).toEqual([]);
    }
    if (process.env.PORT04_ARTIFACT_DIR) { mkdirSync(process.env.PORT04_ARTIFACT_DIR, { recursive: true }); writeFileSync(`${process.env.PORT04_ARTIFACT_DIR}/${label}-completo.${fmt}`, buf); }
  }
}

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("PORT-04 — Anexo I com o documento oficial exato (MySQL real, órgão sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, [ORG, ORG_X]);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if (Number((await rows("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'"))[0].n) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "p04-synthetic" });
      installed = true;
    }
    for (const org of [ORG, ORG_X]) await setupOrg(org);
    for (const slug of ["pesquisa-precos", "etp", "tr-bens-servicos", "projeto-basico"]) await publishCandidateModel(ORG, slug, key);
    for (const m of MODELS) await publishCandidateModel(ORG, editalPkg(m.key).slug, key, VERSION);
  }, 240_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, [ORG, ORG_X]);
    if (installed) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'p04-synthetic'").catch(() => undefined);
    await conn.end();
  });

  it("obra: sem documento → minuta do Projeto Básico → Projeto Básico oficial; pinos, segurança, atualidade e exportação nos três modelos", async () => {
    const c = await chain("obra", PB);
    const pid = c.w.processId;
    const op = await caller("operator");
    const first = MODELS[2];
    for (const m of MODELS) await c.seed(editalPkg(m.key).catalog);
    // Perfil da plataforma do órgão (endereço e regulamento), como a tela do Perfil grava: sem ele o Edital eletrônico fica com lacuna e não emite.
    await c.mgr.institutionalTemplates.governed.recordLicitacoesProfile({
      catalogVersion: editalPkg(MODELS[0].key).catalog.version, expectedRevision: orgRevision++, platforms: SYNTHETIC_PLATFORMS, confirm: true, idempotencyKey: key("plat"), decision: decision({ reason: REASON }),
    });

    // A tela pede só o Projeto Básico; sem ele, a minuta sai com a lacuna e nenhum TR é pedido.
    expect((await resolution(c, first.ws)).definitionDocument).toEqual({ state: "CHOSEN", kind: "PROJETO_BASICO" });
    const empty = await generate(c, first.ws);
    expect(empty.generationMode).toBe("INSTITUTIONAL_TEMPLATE");
    expect((await draftOf(pid, "edital")).content).toMatch(/## ANEXO I — PROJETO BÁSICO\s+Documento de referência: \[REVISAR: referência ao Projeto Básico/);
    expect(await references(empty.generationManifestId)).toEqual([]);
    expect(await hookError(c)).toContain("UNRESOLVED_MARKERS");
    // Apagar o marcador não dispensa o documento: a emissão recompõe o modelo e exige o Projeto Básico oficial.
    await resolvePendingSlotsForTest(ORG, pid, U[`${ORG}:operator`], key("slots0"));
    const gap = (await draftOf(pid, "edital")).content;
    await op.procurementProcess.saveReviewableDraft({ processId: pid, kind: "edital", content: gap.replace(/\[REVISAR[^\]]*\]/g, NEUTRAL), expectedContentHash: draftContentHash(gap), idempotencyKey: key("gap") });
    expect(await hookError(c)).toMatch(/REFERENCE_NOT_PINNED.*PROJETO_BASICO/);

    // Minuta do Projeto Básico: identificada no texto e no registro; recusada na emissão.
    await c.seed(pkgOf("projeto-basico").catalog);
    await c.compose("projeto-basico", "projeto_basico", { ETP: c.refs.ETP });
    expect(await op.procurementProcess.editalTrCandidates({ processId: pid, kind: "PROJETO_BASICO" })).toEqual([]);
    const cand = await op.procurementProcess.editalTrDraftCandidate({ processId: pid, kind: "PROJETO_BASICO" });
    const draftPin = { documentId: cand.documentId, revision: cand.revision, contentHash: cand.contentHash };
    const seen = async () => ({ expectedContentHash: draftContentHash((await draftOf(pid, "edital")).content) });
    const prelim = await generate(c, first.ws, { preliminaryPins: { PROJETO_BASICO: draftPin } }, { ...(await seen()), confirmReplace: true });
    expect((await draftOf(pid, "edital")).content).toContain("Projeto Básico — minuta preliminar, versão 1, ainda não emitida oficialmente");
    expect((await manifest(prelim.generationManifestId)).preliminaryDocRefs).toEqual([expect.objectContaining({ kind: "PROJETO_BASICO", documentId: cand.documentId, revision: 1 })]);
    expect(await hookError(c)).toContain("PRELIMINARY_REFERENCE_NOT_ISSUABLE");

    // Projeto Básico oficial.
    const pb = await c.emit("projeto_basico");
    const pins = { officialPins: { PROJETO_BASICO: pb } };
    const official = await generate(c, first.ws, pins, await seen());
    const m1 = await manifest(official.generationManifestId);
    expect(m1.preliminaryDocRefs).toBeUndefined();
    expect(await references(official.generationManifestId)).toEqual([expect.objectContaining({ role: "projeto-basico", document_id: pb.documentId, version: pb.version, content_hash: pb.contentHash })]);
    expect((await op.procurementProcess.reviewableDraft({ processId: pid, kind: "edital" })).draft.composedContext).toMatchObject({ definitionKind: "PROJETO_BASICO", trPin: pb });
    const currency = async () => (await op.procurementProcess.documentCurrency({ processId: pid })).find((d: any) => d.kind === "edital");
    expect((await currency()).state).not.toBe("OUTDATED");

    // Confirmação dos padrões do Perfil: a rota aceita a mesma referência da tela (aqui, sem Perfil, para na regra de negócio, não no formato).
    const confirm = await err((await caller("manager")).institutionalTemplates.governed.confirmProfileDefaults({
      processId: pid, catalogVersion: editalPkg(first.key).catalog.version, profileRevision: 0, values: {}, ...first.ws, ...pins,
      expectedRevision: 0, confirm: true, idempotencyKey: key("defaults"),
    }));
    expect(confirm?.message).toBe("VALIDATION_FAILED: nenhum padrão do Perfil foi informado para confirmar");

    // Repetição: mesmo registro, nenhuma linha nova.
    const count = async () => Number((await rows("SELECT COUNT(*) n FROM document_composition_manifests WHERE organization_id = ?", [ORG]))[0].n);
    const before = await count();
    expect((await generate(c, first.ws, pins, await seen())).generationManifestId).toBe(official.generationManifestId);
    expect(await count()).toBe(before);

    // Pino adulterado, de outro tipo, de outro órgão, de outro papel: recusado, nada gravado.
    const bads: [object, RegExp][] = [
      [{ officialPins: { PROJETO_BASICO: { ...pb, contentHash: "0".repeat(64) } } }, /PIN/],
      [{ officialPins: { PROJETO_BASICO: { ...pb, version: pb.version + 1 } } }, /PIN/],
      [{ officialPins: { PROJETO_BASICO: c.refs.ETP } }, /PIN/],
      [{ officialPins: { PROJETO_BASICO: pb, TR: c.refs.ETP } }, /PIN/],
      [{ officialPins: { PROJETO_BASICO: pb, TR: { documentId: "inexistente-tr", version: 1, contentHash: "a".repeat(64) } } }, /PIN/],
      [{ officialPins: { PROJETO_BASICO: pb }, preliminaryPins: { PROJETO_BASICO: draftPin } }, /OFFICIAL_AND_PRELIMINARY_PIN/],
    ];
    // Cópia da linha oficial em OUTRO órgão: o documento existe no banco, mas não neste órgão.
    const cols = (await rows("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'official_documents'")).map((x) => String(x.c));
    const foreignId = `x${pb.documentId}`.slice(0, 20);
    await conn.execute(`INSERT INTO official_documents (${cols.map((x) => `\`${x}\``).join(", ")}) SELECT ${cols.map((x) => (x === "id" || x === "lineage_id" || x === "tenant_id" ? "?" : `\`${x}\``)).join(", ")} FROM official_documents WHERE tenant_id = ? AND id = ?`,
      [...cols.filter((x) => x === "id" || x === "lineage_id" || x === "tenant_id").map((x) => (x === "tenant_id" ? ORG_X : foreignId)), ORG, pb.documentId]);
    bads.push([{ officialPins: { PROJETO_BASICO: { ...pb, documentId: foreignId } } }, /PIN/]);
    for (const [bad, re] of bads) expect((await err(generate(c, first.ws, bad, await seen())))?.message, JSON.stringify(bad)).toMatch(re);
    const input = { processId: pid, object: "Objeto sintético", ...first.ws, ...pins };
    expect((await err((await caller("operator", ORG_X)).procurementProcess.generateNotice({ ...input, idempotencyKey: key("x") })))?.code).toBe("NOT_FOUND");
    expect((await err((await caller("viewer")).procurementProcess.generateNotice({ ...input, idempotencyKey: key("v") })))?.code).toBe("FORBIDDEN");
    expect(await count()).toBe(before);

    // Os três modelos: minuta exportada, emissão sintética (banco descartável) e Edital completo com o Projeto Básico oficial incorporado.
    const pbOfficial = (await rows<{ content: string }>("SELECT content FROM official_documents WHERE tenant_id = ? AND id = ?", [ORG, pb.documentId]))[0].content;
    for (const text of [OBRA, ...OBRA_ITEMS.map((i) => i.description)]) expect(pbOfficial, text).toContain(text);
    let edital!: Pin;
    for (const m of MODELS) {
      await resetEdital(c);
      const g = await generate(c, m.ws, pins);
      expect((await references(g.generationManifestId)).map((r: any) => [r.role, r.document_id])).toEqual([["projeto-basico", pb.documentId]]);
      await exportAndCheck(c, `${editalPkg(m.key).slug}-projeto-basico`, PB);
      await resolvePendingSlotsForTest(ORG, pid, U[`${ORG}:operator`], key("slots"));
      expect((await draftOf(pid, "edital")).content.match(/\[REVISAR[^\]]*\]/g) ?? [], m.key).toEqual([]);
      edital = await c.emit("edital");
      await consolidatedAndCheck(c, editalPkg(m.key).slug, edital, pb, pbOfficial);
    }
    otherProcessPb = pb;

    // A trilha da exportação cita o documento certo (Projeto Básico, não Termo de Referência).
    const trail = await rows<{ summary: string }>("SELECT summary FROM official_document_timeline WHERE tenant_id = ? AND document_id = ? AND event_type = 'documento_exportado'", [ORG, edital.documentId]);
    expect(trail.some((e) => e.summary.includes(`com o Projeto Básico oficial incorporado (documento ${pb.documentId}`))).toBe(true);

    // Edital completo recusado: outro órgão e Projeto Básico oficial adulterado no banco (nunca trocado por outro texto).
    const full = { processId: pid, documentId: edital.documentId, format: "docx" };
    expect((await err((await caller("operator", ORG_X)).procurementProcess.exportConsolidatedEdital(full)))?.code).toBe("NOT_FOUND");
    await conn.execute("UPDATE official_documents SET content = CONCAT(content, ' adulterado') WHERE tenant_id = ? AND id = ?", [ORG, pb.documentId]);
    expect((await err(op.procurementProcess.exportConsolidatedEdital(full)))?.message).toContain("EDITAL_TR_SOURCE_UNVERIFIABLE");
    await conn.execute("UPDATE official_documents SET content = ? WHERE tenant_id = ? AND id = ?", [pbOfficial, ORG, pb.documentId]);

    // O registro da emissão referencia só o Projeto Básico exato, com origem na composição.
    const m2 = (await rows<{ id: string; derived_from_manifest_id: string }>("SELECT id, derived_from_manifest_id FROM document_composition_manifests WHERE organization_id = ? AND stage = 'ISSUANCE' AND official_document_id = ?", [ORG, edital.documentId]))[0];
    expect(m2.derived_from_manifest_id).toBeTruthy();
    expect(await references(m2.id)).toEqual([expect.objectContaining({ role: "projeto-basico", document_id: pb.documentId, version: pb.version, content_hash: pb.contentHash })]);

    // Nova versão oficial do Projeto Básico: a minuta fica desatualizada, a referência histórica não muda.
    const pbText = (await draftOf(pid, "projeto_basico")).content;
    // A rota da tela ainda não edita o Projeto Básico; a nova versão parte do serviço de edição governada comum.
    await saveReviewableDraft({ organizationId: ORG, processId: pid, kind: "projeto_basico" as "tr", content: `${pbText}\n\nAjuste sintético de teste.\n`, actorUserId: U[`${ORG}:operator`],
      expectedContentHash: draftContentHash(pbText), idempotencyKey: key("pb2"), correlationId: "corr-p04-pb2" });
    const pb2 = await c.emit("projeto_basico");
    expect(pb2.version).toBeGreaterThan(pb.version);
    const after = await currency();
    expect(after.state).toBe("OUTDATED");
    expect(JSON.stringify(after)).toContain("Projeto Básico (versão oficial)");
    expect((await references(m2.id))[0]).toMatchObject({ document_id: pb.documentId, version: pb.version });
  }, 300_000);

  it("bem especial: TR oficial; documento do outro ramo, troca da decisão e texto humano preservado", async () => {
    const c = await chain("bem especial", TR);
    const pid = c.w.processId;
    const op = await caller("operator");
    const first = MODELS[2];
    await c.seed(pkgOf("tr-bens-servicos").catalog);
    for (const m of MODELS) await c.seed(editalPkg(m.key).catalog);
    await c.compose("tr-bens-servicos", "tr", { ETP: c.refs.ETP, PESQUISA: c.refs.PESQUISA });
    const tr = await c.emit("tr");
    const pins = { officialPins: { TR: tr } };
    expect((await resolution(c, first.ws)).definitionDocument).toEqual({ state: "CHOSEN", kind: "TR" });
    // Projeto Básico oficial de OUTRO processo, no ramo inativo ou no lugar do TR: recusado.
    for (const officialPins of [{ TR: tr, PROJETO_BASICO: otherProcessPb! }, { TR: otherProcessPb! }]) expect((await err(generate(c, first.ws, { officialPins })))?.message).toMatch(/PIN/);
    for (const m of MODELS) {
      await resetEdital(c);
      const g = await generate(c, m.ws, pins);
      expect((await references(g.generationManifestId)).map((r: any) => [r.role, r.document_id])).toEqual([["termo-referencia", tr.documentId]]);
      await exportAndCheck(c, `${editalPkg(m.key).slug}-termo-de-referencia`, TR);
    }

    // A minuta atual é a da Concorrência Presencial. Uma pessoa edita; depois a decisão governada passa a ser obra com Projeto Básico.
    await resolvePendingSlotsForTest(ORG, pid, U[`${ORG}:operator`], key("slots2"));
    const current = (await draftOf(pid, "edital")).content;
    const edited = `${current}\n\nParágrafo sintético de edição humana (teste de mecanismo).\n`;
    await op.procurementProcess.saveReviewableDraft({ processId: pid, kind: "edital", content: edited, expectedContentHash: draftContentHash(current), idempotencyKey: key("human") });
    await c.decide(first.key, "obra", PB);
    expect((await resolution(c, first.ws)).definitionDocument).toEqual({ state: "CHOSEN", kind: "PROJETO_BASICO" });
    const cur = (await op.procurementProcess.documentCurrency({ processId: pid })).find((d: any) => d.kind === "edital");
    expect(cur.state).toBe("OUTDATED");
    expect((await draftOf(pid, "edital")).content).toBe(edited);   // nada é trocado sozinho
    expect(await hookError(c)).toContain("SOURCE_CHANGED");
    const seen = { expectedContentHash: draftContentHash(edited) };
    expect((await err(generate(c, first.ws, pins, seen)))).not.toBeNull();        // edição humana exige confirmação
    expect((await draftOf(pid, "edital")).content).toBe(edited);
    // TR ainda informado depois da troca: conferido, fora do texto e do registro; a minuta aponta a falta do Projeto Básico.
    const swapped = await generate(c, first.ws, pins, { ...seen, confirmReplace: true });
    expect(JSON.stringify(await manifest(swapped.generationManifestId))).not.toContain(tr.documentId);
    expect(await references(swapped.generationManifestId)).toEqual([]);
    expect((await draftOf(pid, "edital")).content).toMatch(/## ANEXO I — PROJETO BÁSICO\s+Documento de referência: \[REVISAR/);
    const clean = await generate(c, first.ws, {}, { expectedContentHash: draftContentHash((await draftOf(pid, "edital")).content) });
    expect(clean.generationManifestId).toBe(swapped.generationManifestId);         // com ou sem o pino a mais, o registro é o mesmo
    expect(Number((await rows("SELECT COUNT(*) n FROM generated_document_edits WHERE organization_id = ? AND process_id = ? AND kind = 'edital'", [ORG, pid]))[0].n)).toBeGreaterThanOrEqual(2);

    // Decisão retirada: nenhum documento é pedido e a minuta aponta a decisão.
    await c.decide(first.key, "obra", undefined);
    expect((await resolution(c, first.ws)).definitionDocument).toEqual({ state: "PENDING", kind: null });
  }, 300_000);
});
