/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PB-DOC-JOURNEY-01 — jornada do Projeto Básico no Processo Licitatório, pelas rotas da tela, em MySQL real descartável e órgãos sintéticos próprios:
 * decisão TR ou Projeto Básico na própria etapa, peças técnicas feitas fora do sistema, minuta, edição, emissão e o pacote do Edital nas três
 * Concorrências. Os arquivos "técnicos" são textos sintéticos com assinatura de PDF: nenhum conteúdo de engenharia, ART ou RRT é real.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED. `PBJ_ARTIFACT_DIR` grava os arquivos exportados fora do repositório.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import * as mammoth from "mammoth";
import mysql from "mysql2/promise";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageGetBytes: async (key: string) => { const b = STORED.get(key); if (!b) throw new Error("ausente"); return b; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { runMigrations } from "../../bootstrap";
import { approveAndActivateReferenceSet, installGovernedLegalReferenceV1 } from "../../db/legalReference";
import { draftContentHash } from "../../domain/generatedDocument";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { __setEmissionHookForTests } from "../../services/documentPromotionService";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { getModelPackageVersion, MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { cleanupOrgs, decision, E2E_SCENARIO, publishCandidateModel, seedCandidateGoverned, seedExtraProcess, setFlag, syntheticCnpj, SYNTHETIC_PLATFORMS, U_MANAGER, type World } from "../helpers/institutionalTemplatesE2eWorld";
import { neutralizePesquisaPending } from "../helpers/neutralizePendingText";
import { resolvePendingSlotsForTest } from "../helpers/slotResolutionFixture";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 997001;
const ORG_X = 997002;
/** Candidata com a cláusula de MEI sobre a do documento do Anexo I: a mais completa das três Concorrências. */
const VERSION = "1.0.1-draft.dr01.port04.mei1";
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

/** Textos da mesma obra para a amostra ser lida como documento; tudo fictício, sem cálculo, projeto ou responsável reais. */
const OBRA_TEXTS = {
  "contratacao.localEntrega": "Praça Central Sintética, perímetro urbano do Município Sintético",
  "etp.descricaoSolucao": "reforma da praça com nova calçada em concreto e meio-fio pré-moldado, mantida a arborização existente",
  "etp.normasTecnicasAplicaveis": "as normas técnicas indicadas no memorial descritivo fictício desta amostra.",
  "pb.levantamentosRealizados": "levantamento planialtimétrico e cadastro das calçadas existentes (fictícios).",
  "pb.solucoesTecnicas": "remoção do pavimento danificado, regularização do terreno, calçada em concreto e meio-fio pré-moldado, com rampas de acesso.",
  "pb.metodosConstrutivos": "execução por trechos, com um dos lados da praça sempre aberto ao público.",
  "pb.canteiroMobilizacao": "canteiro na área interna da praça, cercado e sinalizado.",
  "pb.estrategiaSuprimentos": "entrega dos materiais por trecho, conforme o cronograma.",
  "pb.licencasAutorizacoes": "nenhuma licença real foi verificada; item fictício desta amostra.",
  "pb.exigenciasArt45": "separação e destinação dos resíduos de demolição e rampas acessíveis em todas as esquinas.",
  "pb.parcelasMaiorRelevancia": "execução de calçada em concreto.",
  "pb.artRrtProjeto": "ART-SINTÉTICA-000",
  "contratacao.criterioMedicao": "quantidades executadas e aceitas de cada item da planilha.", "contratacao.documentosLiquidacao": "nota fiscal e boletim de medição",
  "contratacao.formaPagamento": "transferência bancária.", "contratacao.gestorContrato": "Pessoa Gestora Sintética", "contratacao.marcoInicialPagamento": "do aceite da medição",
  "contratacao.rotinaFiscalizacao": "visita semanal com registro no diário de obra", "dfd.titularUnidadeCargo": "Titular da unidade (cargo sintético)", "dfd.titularUnidadeNome": "Pessoa Titular Sintética",
  "documento.numeroDocumento": "01", "etp.justificativaRegimeExecucao": "quantidades sujeitas a confirmação em campo.", "etp.referenciaisEngenharia": "referenciais fictícios desta amostra",
  "habilitacao.justificativaQualificacaoTecnica": "a calçada é a parcela de maior relevância da obra.", "habilitacao.requisitosQualificacaoTecnica": "atestado de execução de calçada em concreto",
  "instituicao.autoridadeCompetenteCargo": "Autoridade competente (cargo sintético)", "instituicao.autoridadeCompetenteNome": "Pessoa Autoridade Sintética",
  "processo.responsavelTecnicoNome": "Profissional Sintético", "processo.responsavelTecnicoRegistro": "REGISTRO-SINTÉTICO-000",
  "pb.referenciaPlanilhaOrcamentaria": "Planilha Orçamentária R01.pdf, versão R01",
  "pb.referenciaMemorialDescritivo": "memorial contido em Projeto Básico da Praça R02.pdf, versão R02", "pb.referenciaCronograma": "cronograma contido em Projeto Básico da Praça R02.pdf, versão R02",
  "pb.referenciaComposicaoBdi": "composição contida em Planilha Orçamentária R01.pdf, versão R01",
} as const;

type Pin = { documentId: string; version: number; contentHash: string };
let conn: mysql.Connection;
let seq = 0;
let installed = false;
let orgRevision = 0;
const U: Record<string, number> = {};
const key = (p: string) => `pbj-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const err = (p: Promise<unknown>): Promise<{ code: string; message: string } | null> => p.then(() => null, (e: any) => ({ code: e?.code ?? "ERR", message: String(e?.message ?? "") }));
async function caller(role: "manager" | "operator" | "viewer", org = ORG): Promise<any> {
  const { appRouter } = await import("../../routers");
  const id = U[`${org}:${role}`];
  return appRouter.createCaller({
    user: { id, role: "user", name: `Ator ${id}`, email: `pbj-${id}@teste.local` }, req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-pbj-${id}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const draftOf = async (processId: string, kind: string) => (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG, processId, kind]))[0];
const references = (manifestId: string) => rows("SELECT role, document_id, version, content_hash FROM document_composition_references WHERE organization_id = ? AND manifest_id = ?", [ORG, manifestId]);
const flat = (s: string) => s.replace(/\s+/g, " ");
async function pdfText(b: Buffer): Promise<string> {
  const { PDFParse } = (await import("pdf-parse")) as unknown as { PDFParse: new (o: { data: Uint8Array; verbosity?: number }) => { getText(): Promise<{ text: string }>; destroy(): Promise<void> } };
  const p = new PDFParse({ data: new Uint8Array(b), verbosity: 0 });
  try { return (await p.getText()).text; } finally { await p.destroy(); }
}

async function setupOrg(org: number) {
  const name = `Prefeitura Sintética Projeto Básico ${org}`;
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1", [org, name, `pbj-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: name, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`pbj-${org}-${role}-${RUN}`, `Sintético ${role}`, `pbj-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
  await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1", [org, U_MANAGER]);
}

const pkgOf = (slug: string) => MODEL_PACKAGES.find((p) => p.slug === slug)!;
const editalPkg = (k: string) => getModelPackageVersion(k, VERSION)!;
const PDF = "application/pdf";
/** Arquivo sintético: só a assinatura de PDF e um texto; não é peça de engenharia. */
const file = (name: string, text: string, mimeType = PDF) => ({ fileName: name, mimeType, fileBase64: Buffer.from(mimeType === PDF ? `%PDF-1.4\n% ${text}\n` : text).toString("base64") });
const sha = (f: { fileBase64: string }) => createHash("sha256").update(Buffer.from(f.fileBase64, "base64")).digest("hex");
const piece = (type: string, title: string, over: object = {}) => ({ type, title, externalVersion: "R00", situation: "PRELIMINAR", origin: "Setor de Engenharia sintético", ...over });
const definition = async (processId: string, role: "manager" | "operator" | "viewer" = "viewer") => (await caller(role)).procurementProcess.definitionDocument({ processId });
/** Registra a decisão como a tela: valores atuais da seção reenviados com a escolha, pela rota governada comum. */
async function decideDefinition(processId: string, value: string, role: "manager" | "operator" = "manager") {
  const { capture } = await definition(processId, role);
  const f = capture.blockingFields[0];
  return (await caller(role)).institutionalTemplates.governed.recordProcessFields({
    processId, source: f.source, catalogVersion: capture.catalogVersion, fields: { ...capture.currentBySource[f.source], [f.path]: value }, expectedRevision: capture.processRecordRevision, confirm: true, idempotencyKey: key("def"),
  });
}
const kindsOf = (list: any[]) => list.map((d) => d.kind);
const bound = async (processId: string, pins: object = {}) => (await caller("operator")).procurementProcess.boundTemplateComposition({ processId, documentKind: "projeto_basico", ...pins });
const compose = async (processId: string, slug: string, kind: string, officialPins?: Record<string, Pin>, extra: object = {}) =>
  (await caller("operator")).institutionalTemplates.compose.generate({ processId, documentKind: kind, documentType: kind, scope: {}, title: `${pkgOf(slug).displayName} (sintético)`, ...(officialPins ? { officialPins } : {}), ...extra });
const emit = async (processId: string, kind: string): Promise<Pin> => {
  const mgr = await caller("manager");
  const content = await neutralizePesquisaPending(mgr, { processId, kind, content: (await draftOf(processId, kind)).content, idempotencyKey: key(`edit-${kind}`) });
  const r = await mgr.procurementProcess.promoteOfficial({ processId, kind, idempotencyKey: key(`emit-${kind}`), expectedContentHash: draftContentHash(content), reason: REASON });
  return { documentId: r.officialDocument.id, version: r.officialDocument.version, contentHash: r.officialDocument.contentHash };
};
const exported = (ex: any): Buffer => STORED.get(String(ex.url).replace(/^memory:\/\//, ""))!;
const textOf = async (fmt: "docx" | "pdf", buf: Buffer) => flat(fmt === "docx" ? (await mammoth.extractRawText({ buffer: buf })).value : await pdfText(buf));
/** Peça baixada: os bytes vêm na própria resposta, sem link para o armazenamento. */
const pieceBytes = (d: any): Buffer => Buffer.from(d.contentBase64, "base64");
const keep = (name: string, buf: Buffer) => { const dir = process.env.PBJ_ARTIFACT_DIR; if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(`${dir}/${name}`, buf); } };
const pieceDecisions = async () => Number((await rows("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id IN (?, ?) AND subject_type = 'procurement.technical_piece'", [ORG, ORG_X]))[0].n);

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("PB-DOC-JOURNEY-01 — jornada do Projeto Básico (MySQL real, órgão sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, [ORG, ORG_X]);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if (Number((await rows("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'"))[0].n) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "pbj-synthetic" });
      installed = true;
    }
    for (const org of [ORG, ORG_X]) await setupOrg(org);
    for (const slug of ["pesquisa-precos", "etp", "tr-bens-servicos", "projeto-basico"]) await publishCandidateModel(ORG, slug, key);
    for (const m of MODELS) await publishCandidateModel(ORG, editalPkg(m.key).slug, key, VERSION);
  }, 240_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, [ORG, ORG_X]);
    if (installed) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'pbj-synthetic'").catch(() => undefined);
    await conn.end();
  });

  it("decisão na própria etapa: nada presumido, só gestor registra, serviço comum segue com TR e legado entra direto no Projeto Básico", async () => {
    const w = await seedExtraProcess(ORG, `pbj-legado-${RUN}`, ++seq, { items: OBRA_ITEMS, object: OBRA });
    const pid = w.processId, view = await caller("viewer");
    const initial = await definition(pid);
    expect(initial).toMatchObject({ decision: null, unreadable: false, projetoBasico: { draft: false, official: false } });
    expect(initial.capture.blockingFields).toMatchObject([{ label: "Documento que define o objeto", enumValues: [TR, PB] }]);
    expect(kindsOf(await view.procurementProcess.documentCurrency({ processId: pid }))).toEqual(["dfd", "etp", "pesquisa_precos", "tr", "edital"]);
    expect((await err(decideDefinition(pid, PB, "operator")))?.code).toBe("FORBIDDEN");
    expect((await err((await caller("viewer", ORG_X)).procurementProcess.definitionDocument({ processId: pid })))?.code).toBe("NOT_FOUND");

    await decideDefinition(pid, TR);
    expect((await definition(pid)).decision).toBe("TR");
    expect(kindsOf(await view.procurementProcess.documentCurrency({ processId: pid }))).not.toContain("projeto_basico");
    await decideDefinition(pid, PB);
    const after = await definition(pid);
    expect(after).toMatchObject({ decision: "PROJETO_BASICO", capture: { blockingFields: [{ currentValue: PB }] } });
    expect(kindsOf(await view.procurementProcess.documentCurrency({ processId: pid }))).toEqual(["dfd", "etp", "pesquisa_precos", "projeto_basico", "edital"]);
    expect(kindsOf((await view.procurementProcess.processReview({ processId: pid })).documents)).toEqual(["dfd", "etp", "pesquisa_precos", "projeto_basico", "edital"]);

    // Legado: sem DFD nem ETP no sistema, a minuta do Projeto Básico nasce com as lacunas visíveis; nenhuma etapa anterior é criada.
    const b = await bound(pid);
    expect(b).toMatchObject({ model: { status: "BOUND" }, canCompose: true, draft: null });
    expect(b.assist?.available ?? false).toBe(false);          // conteúdo de engenharia nunca é oferecido à IA
    await compose(pid, "projeto-basico", "projeto_basico");
    const draft = (await view.procurementProcess.reviewableDraft({ processId: pid, kind: "projeto_basico" })).draft;
    expect(draft.content).toMatch(/\[REVISAR/);
    expect(draft.content).toContain(OBRA_ITEMS[0].description);
    for (const kind of ["dfd", "etp", "tr"]) expect(await draftOf(pid, kind)).toBeUndefined();
    const refusal = (await err(emit(pid, "projeto_basico")))?.message;
    expect(refusal).toMatch(/EMISSION_REVIEW_MARKERS/);
    expect(refusal).not.toMatch(/EMISSION_DEFINITION_DOCUMENT_PENDING/);
    // Voltar a decisão para TR não esconde o que já existe.
    await decideDefinition(pid, TR);
    expect(kindsOf(await view.procurementProcess.documentCurrency({ processId: pid }))).toEqual(["dfd", "etp", "pesquisa_precos", "tr", "projeto_basico", "edital"]);
    expect((await err(emit(pid, "projeto_basico")))?.message).toMatch(/EMISSION_DEFINITION_DOCUMENT_PENDING/);   // a minuta fica; virar oficial exige a decisão
  }, 300_000);

  it("peças feitas fora: versão, hash, papéis, repetição, corrida, órgão e processo alheios, retirada e download", async () => {
    const w = await seedExtraProcess(ORG, `pbj-pecas-${RUN}`, ++seq, { items: OBRA_ITEMS, object: OBRA });
    const other = await seedExtraProcess(ORG, `pbj-outro-${RUN}`, ++seq, {});
    const pid = w.processId, op = await caller("operator"), mgr = await caller("manager"), view = await caller("viewer");
    const register = (c: any, declaration: object, f: object, over: object = {}) => c.procurementProcess.registerTechnicalPiece({ processId: pid, expectedRevision: 0, idempotencyKey: key("peca"), declaration, file: f, ...over });
    const memorial = file("Memorial Descritivo R00.pdf", "memorial sintético v0");
    const stored = () => STORED.size;
    const before = { n: await pieceDecisions(), s: stored() };

    expect((await err(register(view, piece("MEMORIAL_DESCRITIVO", "Memorial"), memorial)))?.code).toBe("FORBIDDEN");
    expect((await err(register(op, piece("MEMORIAL_DESCRITIVO", "Memorial", { situation: "OFICIAL" }), memorial)))?.code).toBe("FORBIDDEN");
    expect((await err(register(await caller("operator", ORG_X), piece("MEMORIAL_DESCRITIVO", "Memorial"), memorial)))?.code).toBe("NOT_FOUND");
    expect((await err(register(op, piece("MEMORIAL_DESCRITIVO", "Memorial"), { ...memorial, fileBase64: Buffer.from("MZ executável").toString("base64") })))?.code).toBe("BAD_REQUEST");
    expect((await err(register(op, piece("MEMORIAL_DESCRITIVO", "Memorial"), { ...memorial, mimeType: "application/x-msdownload" })))?.code).toBe("BAD_REQUEST");
    expect((await err(register(op, piece("MEMORIAL_DESCRITIVO", "Memorial"), { ...memorial, fileName: "../../segredo.pdf" })))?.code).toBe("BAD_REQUEST");
    expect((await err(register(op, { ...piece("MEMORIAL_DESCRITIVO", "Memorial"), documentDate: "2099-01-01" }, memorial)))?.code).toBe("BAD_REQUEST");
    expect((await err(register(op, { ...piece("MEMORIAL_DESCRITIVO", "Memorial"), verificado: true }, memorial)))?.code).toBe("BAD_REQUEST");
    expect({ n: await pieceDecisions(), s: stored() }).toEqual(before);    // nenhuma recusa deixou registro ou arquivo

    const idem = key("peca-idem");
    const first = await register(op, piece("MEMORIAL_DESCRITIVO", "Memorial"), memorial, { idempotencyKey: idem });
    expect(first).toMatchObject({ revision: 1, replayed: false, sha256: sha(memorial) });
    const held = stored();
    expect(await register(op, piece("MEMORIAL_DESCRITIVO", "Memorial"), memorial, { idempotencyKey: idem })).toMatchObject({ pieceId: first.pieceId, revision: 1, replayed: true });
    expect(stored()).toBe(held);
    expect((await err(register(op, piece("MEMORIAL_DESCRITIVO", "Memorial alterado"), memorial, { idempotencyKey: idem })))?.code).toBe("CONFLICT");
    expect((await err(register(op, piece("DESENHOS", "Outro nome, mesmo arquivo"), memorial)))?.message).toMatch(/já está registrado como “Memorial”/);

    // Duas pessoas trocam a mesma versão ao mesmo tempo: uma vence, a outra recarrega.
    const race = await Promise.all([1, 2].map((n) => err(register(op, piece("MEMORIAL_DESCRITIVO", "Memorial", { externalVersion: `R0${n}` }), file(`Memorial R0${n}.pdf`, `memorial sintético v${n}`), { pieceId: first.pieceId, expectedRevision: 1 }))));
    expect(race.filter((e) => e === null)).toHaveLength(1);
    expect(race.find((e) => e !== null)?.code).toBe("CONFLICT");
    const list = async () => (await view.procurementProcess.technicalPieces({ processId: pid })).pieces;
    const [now] = await list();
    expect(now).toMatchObject({ current: { revision: 2 }, history: [{ revision: 1, file: { sha256: sha(memorial), name: "Memorial Descritivo R00.pdf" } }] });
    expect(JSON.stringify(now)).not.toContain("projeto_basico/");            // a chave do arquivo não sai do servidor

    // Oficial é declaração do gestor; operador não rebaixa nem troca peça oficial.
    const final = file("Memorial R03.pdf", "memorial sintético v3");
    await register(mgr, piece("MEMORIAL_DESCRITIVO", "Memorial", { externalVersion: "R03", situation: "OFICIAL" }), final, { pieceId: first.pieceId, expectedRevision: 2 });
    expect((await err(register(op, piece("MEMORIAL_DESCRITIVO", "Memorial", { externalVersion: "R04" }), file("Memorial R04.pdf", "v4"), { pieceId: first.pieceId, expectedRevision: 3 })))?.code).toBe("FORBIDDEN");

    // Download: versão exata, quem lê o processo; outro órgão ou processo não enxerga a peça.
    const get = (c: any, over: object = {}) => c.procurementProcess.technicalPieceDownload({ processId: pid, pieceId: first.pieceId, revision: 1, ...over });
    const old = await get(view);
    expect(createHash("sha256").update(pieceBytes(old)).digest("hex")).toBe(sha(memorial));
    expect(JSON.stringify(old)).not.toMatch(/memory:|https?:|projeto_basico\//);      // nenhum link ou chave do armazenamento
    expect(pieceBytes(await get(view, { revision: 3 })).equals(Buffer.from(final.fileBase64, "base64"))).toBe(true);
    for (const e of [await err(get(view, { revision: 99 })), await err(get(view, { processId: other.processId })), await err(get(await caller("manager", ORG_X)))]) expect(e?.code).toBe("NOT_FOUND");

    // Retirada: gestor, com motivo; o histórico fica; quem só lê deixa de baixar.
    const withdraw = (c: any, over: object = {}) => c.procurementProcess.withdrawTechnicalPiece({ processId: pid, pieceId: first.pieceId, expectedRevision: 3, idempotencyKey: key("retira"), reason: "Retirada sintética de teste", ...over });
    expect((await err(withdraw(op)))?.code).toBe("FORBIDDEN");
    expect((await err(withdraw(mgr, { expectedRevision: 2 })))?.code).toBe("CONFLICT");
    expect((await err(withdraw(await caller("manager", ORG_X))))?.code).toBe("NOT_FOUND");
    expect(await withdraw(mgr)).toMatchObject({ revision: 4, replayed: false });
    expect((await list())[0]).toMatchObject({ current: { outcome: "retirada" }, history: [{ revision: 3 }, { revision: 2 }, { revision: 1 }] });
    expect((await err(get(view, { revision: 3 })))?.code).toBe("FORBIDDEN");
    expect((await get(mgr, { revision: 3 })).sha256).toBe(sha(final));
    // Peça que só teve versão preliminar também não volta pelas mãos do operador depois de retirada.
    const sketch = file("planta_baixa_[01].pdf", "planta sintética"), sketchOf = piece("DESENHOS", "Planta");
    const d = await register(op, sketchOf, sketch);
    expect((await list()).find((x: any) => x.pieceId === d.pieceId).current.file.name).toBe("planta_baixa_[01].pdf");
    await withdraw(mgr, { pieceId: d.pieceId, expectedRevision: 1 });
    expect((await err(register(op, sketchOf, sketch, { pieceId: d.pieceId, expectedRevision: 2 })))?.code).toBe("FORBIDDEN");
    await register(mgr, sketchOf, sketch, { pieceId: d.pieceId, expectedRevision: 2 });

    // Arquivo trocado ou sumido no armazenamento: sem link e sem registro de download.
    const downloads = async () => Number((await rows("SELECT COUNT(*) n FROM process_timeline WHERE organization_id = ? AND process_id = ? AND summary LIKE 'Peça técnica baixada%'", [ORG, pid]))[0].n);
    await get(mgr, { pieceId: d.pieceId, revision: 3 });
    const storedKey = [...STORED].filter(([k, v]) => k.startsWith(`projeto_basico/${pid}/`) && createHash("sha256").update(v).digest("hex") === sha(sketch)).at(-1)![0], original = STORED.get(storedKey)!, count = await downloads();
    STORED.set(storedKey, Buffer.from(original.toString().replace("planta", "plantX")));
    expect((await err(get(view, { pieceId: d.pieceId, revision: 3 })))?.message).toMatch(/SHA-256 não confere/);
    STORED.delete(storedKey);
    expect((await err(get(view, { pieceId: d.pieceId, revision: 3 })))?.code).toBe("PRECONDITION_FAILED");
    STORED.set(storedKey, original);
    expect(await downloads()).toBe(count);

    // Metadado trocado direto no banco: a leitura recusa em vez de mostrar dado adulterado.
    await conn.execute("UPDATE institutional_decisions SET evidence = REPLACE(evidence, 'R03', 'R99') WHERE organization_id = ? AND subject_type = 'procurement.technical_piece' AND revision = 3", [ORG]);
    expect((await err(list()))?.code).toBe("PRECONDITION_FAILED");
    await conn.execute("UPDATE institutional_decisions SET evidence = REPLACE(evidence, 'R99', 'R03') WHERE organization_id = ? AND subject_type = 'procurement.technical_piece' AND revision = 3", [ORG]);
    const trail = (await rows<{ summary: string }>("SELECT summary FROM process_timeline WHERE organization_id = ? AND process_id = ?", [ORG, pid])).map((e) => e.summary).join("\n");
    expect(trail).toMatch(/Peça técnica registrada[\s\S]*Peça técnica retirada|Peça técnica retirada[\s\S]*Peça técnica registrada/);
    expect(trail).toContain("Peça técnica baixada");
  }, 300_000);

  it("obra: Projeto Básico no fluxo com peças de fora → oficial → Edital e pacote nas três Concorrências; nova versão e retirada sinalizam", async () => {
    const w: World = await seedExtraProcess(ORG, `pbj-obra-${RUN}`, ++seq, { items: OBRA_ITEMS, object: OBRA });
    const pid = w.processId, op = await caller("operator"), mgr = await caller("manager"), view = await caller("viewer");
    const scenario = { ...SCENARIO, ...OBRA_TEXTS, "processo.objetoCompleto": OBRA, "processo.naturezaObjeto": "obra", "controle.documentoDefinicaoObjeto": PB, "processo.documentoDefinicaoObjeto": PB };
    let processRevision = 0;
    const seed = async (catalog: any) => { const r = await seedCandidateGoverned(w, catalog, { tag: `${++seq}-${RUN}`, orgRevision, processRevision, scenario }); ({ orgRevision, processRevision } = r); };
    for (const slug of ["pesquisa-precos", "etp"]) await seed(pkgOf(slug).catalog);
    await compose(pid, "pesquisa-precos", "pesquisa_precos");
    const PESQUISA = await emit(pid, "pesquisa_precos");
    await compose(pid, "etp", "etp", { PESQUISA });
    const ETP = await emit(pid, "etp");
    for (const m of MODELS) await seed(editalPkg(m.key).catalog);
    await mgr.institutionalTemplates.governed.recordLicitacoesProfile({
      catalogVersion: editalPkg(MODELS[0].key).catalog.version, expectedRevision: orgRevision++, platforms: SYNTHETIC_PLATFORMS, confirm: true, idempotencyKey: key("plat"), decision: decision({ reason: REASON }),
    });
    await seed(pkgOf("projeto-basico").catalog);

    // Peças feitas fora: o projeto (oficial, declarado pelo gestor) e a planilha (ainda preliminar).
    const projeto = file("Projeto Básico da Praça R02.pdf", "projeto sintético"), planilha = file("Planilha Orçamentária R01.pdf", "planilha sintética");
    const declared = { technicalResponsible: "Profissional Sintético", technicalRegistry: "REGISTRO-SINTÉTICO-000", artRrt: "ART-SINTÉTICA-000" };
    const register = (c: any, declaration: object, f: object, over: object = {}) => c.procurementProcess.registerTechnicalPiece({ processId: pid, expectedRevision: 0, idempotencyKey: key("peca"), declaration, file: f, ...over });
    const a = await register(mgr, piece("PROJETO_BASICO", "Projeto da praça", { externalVersion: "R02", situation: "OFICIAL", ...declared }), projeto);
    const b = await register(op, piece("PLANILHA_ORCAMENTARIA", "Planilha da praça", { externalVersion: "R01", ...declared }), planilha);

    // A relação de peças é sugerida com o que já foi declarado; a pessoa confere e registra pela rota comum.
    const relation = async () => (await bound(pid)).governed;
    const g = await relation();
    const field = g.blockingFields.find((f: any) => f.name === "pb.relacaoPecasTecnicas");
    expect(field).toMatchObject({ suggestionReplaces: true, suggestionAction: "Usar as peças registradas" });
    expect(field.suggestedRows).toHaveLength(2);
    expect(field.suggestedRows[0]).toMatchObject({ numero: 1, artRrt: declared.artRrt, responsavelTecnico: `${declared.technicalResponsible}, ${declared.technicalRegistry}` });
    await mgr.institutionalTemplates.governed.recordProcessFields({
      processId: pid, source: "PROCESS", catalogVersion: g.catalogVersion, fields: { ...g.currentBySource.PROCESS, [field.path]: field.suggestedRows }, expectedRevision: g.processRecordRevision, confirm: true, idempotencyKey: key("rel"),
    });
    expect(((await relation())?.blockingFields ?? []).some((f: any) => f.name === "pb.relacaoPecasTecnicas")).toBe(false);

    // Minuta: conteúdo visível, edição governada e arquivo identificado como minuta.
    await compose(pid, "projeto-basico", "projeto_basico", { ETP });
    const first = (await view.procurementProcess.reviewableDraft({ processId: pid, kind: "projeto_basico" })).draft;
    expect(first.content).not.toContain("[REVISAR");
    for (const f of [projeto, planilha]) expect(first.content.replace(/\s/g, "")).toContain(sha(f));
    const edit = (c: any, content: string, expected: string) => c.procurementProcess.saveReviewableDraft({ processId: pid, kind: "projeto_basico", content, expectedContentHash: draftContentHash(expected), idempotencyKey: key("edit-pb") });
    const edited = `${first.content}\n\n${NEUTRAL}\n`;
    expect((await err(edit(view, edited, first.content)))?.code).toBe("FORBIDDEN");
    await edit(op, edited, first.content);
    expect((await err(edit(op, `${edited} outra`, first.content)))?.code).toBe("CONFLICT");
    // Texto humano nunca é trocado sem confirmação. Sem fonte nova, atualizar não faz nada; com fonte nova, é recusado até a pessoa confirmar.
    const recompose = (seen: string, confirmReplace: boolean) => compose(pid, "projeto-basico", "projeto_basico", { ETP }, { recompose: { expectedContentHash: draftContentHash(seen), ...(confirmReplace ? { confirmReplace: true } : {}) } });
    expect(await recompose(edited, false)).toMatchObject({ replayed: true });
    expect((await draftOf(pid, "projeto_basico")).content).toBe(edited);
    const writeRelation = async (table: object[]) => {
      const now = (await definition(pid, "manager")).capture;
      await mgr.institutionalTemplates.governed.recordProcessFields({
        processId: pid, source: "PROCESS", catalogVersion: g.catalogVersion, fields: { ...g.currentBySource.PROCESS, [field.path]: table }, expectedRevision: now.processRecordRevision, confirm: true, idempotencyKey: key("rel"),
      });
    };
    await writeRelation([field.suggestedRows[0]]);          // relação que não traz todas as peças registradas: o quadro reabre
    expect((await relation()).blockingFields.find((f: any) => f.name === "pb.relacaoPecasTecnicas").suggestionNote).toContain("não corresponde às peças registradas hoje");
    await writeRelation(field.suggestedRows.map((r: any, i: number) => (i ? r : { ...r, peca: `${r.peca} (praça)` })));
    expect((await err(recompose(edited, false)))?.message).toMatch(/HUMAN_EDIT|edi[çt]/i);
    expect((await draftOf(pid, "projeto_basico")).content).toBe(edited);
    await recompose(edited, true);
    const updated = (await draftOf(pid, "projeto_basico")).content;
    expect(updated).toContain("(praça)");
    expect(updated).not.toContain(NEUTRAL);
    expect(await rows("SELECT 1 FROM generated_document_edits WHERE organization_id = ? AND process_id = ? AND kind = 'projeto_basico' AND previous_content = ?", [ORG, pid, edited])).toHaveLength(1);
    await edit(op, `${updated}\n\n${NEUTRAL}\n`, updated);
    for (const format of ["docx", "pdf"] as const) {
      const buf = exported(await view.procurementProcess.exportDocument({ processId: pid, kind: "projeto_basico", format }));
      const body = await textOf(format, buf);
      expect(body.toLowerCase(), format).toContain("minuta");
      for (const t of ["Projeto Básico da Praça R02.pdf", "Planilha Orçamentária R01.pdf", OBRA_ITEMS[0].description]) expect(body.replace(/\s/g, ""), `${format}: ${t}`).toContain(t.replace(/\s/g, ""));
      expect(body, format).not.toMatch(/\{\{|\}\}|pb\.relacao|Moreira Sales/);
      keep(`projeto-basico-minuta.${format}`, buf);
    }

    // Peça ainda preliminar não vira parte de documento oficial; quem lê ou opera não emite.
    expect((await err(emit(pid, "projeto_basico")))?.message).toMatch(/Planilha da praça” está registrada como preliminar.*EMISSION_TECHNICAL_PIECES_PENDING/);
    await register(mgr, piece("PLANILHA_ORCAMENTARIA", "Planilha da praça", { externalVersion: "R01", situation: "OFICIAL", ...declared }), planilha, { pieceId: b.pieceId, expectedRevision: 1 });
    // Peça registrada depois da minuta, ou registro corrigido sem atualizar a relação, não passa em silêncio; nem quando a troca ocorre durante a emissão.
    const extra = await register(mgr, piece("CRONOGRAMA", "Cronograma da praça", { situation: "OFICIAL" }), file("Cronograma R00.pdf", "cronograma sintético"));
    expect((await err(emit(pid, "projeto_basico")))?.message).toMatch(/Cronograma da praça” está registrada, mas não consta da relação/);
    await mgr.procurementProcess.withdrawTechnicalPiece({ processId: pid, pieceId: extra.pieceId, expectedRevision: 1, idempotencyKey: key("ret"), reason: "Retirada sintética de teste" });
    const asOfficial = (expectedRevision: number, artRrt: string) => register(mgr, piece("PLANILHA_ORCAMENTARIA", "Planilha da praça", { externalVersion: "R01", situation: "OFICIAL", ...declared, artRrt }), planilha, { pieceId: b.pieceId, expectedRevision });
    __setEmissionHookForTests(async (stage) => { if (stage === "after_preconditions") { __setEmissionHookForTests(null); await asOfficial(2, "ART-SINTÉTICA-999"); } });
    expect((await err(emit(pid, "projeto_basico")))?.message).toMatch(/mudaram durante a emissão/);
    expect((await err(emit(pid, "projeto_basico")))?.message).toMatch(/diferente do que está registrado em “Planilha da praça”/);
    expect((await relation()).blockingFields.some((f: any) => f.name === "pb.relacaoPecasTecnicas")).toBe(true);
    await asOfficial(3, declared.artRrt);
    const hash = draftContentHash((await draftOf(pid, "projeto_basico")).content);
    for (const c of [op, view]) expect((await err(c.procurementProcess.promoteOfficial({ processId: pid, kind: "projeto_basico", idempotencyKey: key("no"), expectedContentHash: hash })))?.code).toBe("FORBIDDEN");
    const pb = await emit(pid, "projeto_basico");
    const officialText = async (id: string) => (await rows<{ content: string }>("SELECT content FROM official_documents WHERE tenant_id = ? AND id = ?", [ORG, id]))[0].content;
    const officialV1 = await officialText(pb.documentId);
    for (const format of ["docx", "pdf"] as const) keep(`projeto-basico-oficial.${format}`, exported(await view.procurementProcess.exportDocument({ processId: pid, kind: "projeto_basico", format })));

    // Edital nas três Concorrências: o pacote traz o Projeto Básico exato e as peças que ele relaciona, cada uma com download próprio.
    expect(await view.procurementProcess.editalAnnexPackage({ processId: pid })).toBeNull();
    const ROLES = { officialPins: { PROJETO_BASICO: pb } };
    let edital!: Pin;
    for (const m of MODELS) {
      for (const t of ["generated_document_edits", "generated_documents"]) await conn.execute(`DELETE FROM ${t} WHERE organization_id = ? AND process_id = ? AND kind = 'edital'`, [ORG, pid]);
      const r = await op.procurementProcess.generateNotice({ processId: pid, object: OBRA, ...m.ws, ...ROLES, idempotencyKey: key("edital") });
      expect((await references(r.generationManifestId)).map((x: any) => [x.role, x.document_id])).toEqual([["projeto-basico", pb.documentId]]);
      await resolvePendingSlotsForTest(ORG, pid, U[`${ORG}:operator`], key("slots"));
      edital = await emit(pid, "edital");
      const pack = await view.procurementProcess.editalAnnexPackage({ processId: pid });
      expect(pack, m.key).toMatchObject({ edital: { documentId: edital.documentId }, annex: { ...pb, label: PB }, newerAnnexVersion: null });
      expect(pack.pieces.map((p: any) => [p.sha256, p.laterChange]).sort()).toEqual([[sha(projeto), "NENHUMA"], [sha(planilha), "NENHUMA"]].sort());
      for (const p of pack.pieces) {
        const d = await view.procurementProcess.technicalPieceDownload({ processId: pid, pieceId: p.piece.pieceId, revision: p.piece.revision });
        expect(createHash("sha256").update(pieceBytes(d)).digest("hex")).toBe(p.sha256);
      }
      for (const format of ["docx", "pdf"] as const) {
        const buf = exported(await view.procurementProcess.exportConsolidatedEdital({ processId: pid, documentId: edital.documentId, format }));
        const body = (await textOf(format, buf)).replace(/\s/g, "");
        for (const t of ["ANEXO I — PROJETO BÁSICO", "Projeto Básico da Praça R02.pdf", "Planilha Orçamentária R01.pdf"]) expect(body, `${m.key} ${format}: ${t}`).toContain(t.replace(/\s/g, ""));
        keep(`${editalPkg(m.key).slug}-completo.${format}`, buf);
      }
    }
    expect((await err((await caller("viewer", ORG_X)).procurementProcess.editalAnnexPackage({ processId: pid, documentId: edital.documentId })))?.code).toBe("NOT_FOUND");
    expect(await mgr.procurementProcess.issueProcess({ processId: pid })).toMatchObject({ success: true });   // ETP, Projeto Básico e Edital emitidos; nenhum TR exigido

    // Nova emissão do Projeto Básico (ajuste de texto): o pacote avisa, o Edital emitido continua com a versão fixada e a oficial antiga não muda.
    const text1 = (await draftOf(pid, "projeto_basico")).content;
    await edit(op, `${text1}\nAjuste sintético de texto.\n`, text1);
    const v2 = await emit(pid, "projeto_basico");
    expect(v2.version).toBeGreaterThan(pb.version);
    expect(await view.procurementProcess.editalAnnexPackage({ processId: pid })).toMatchObject({ edital: { documentId: edital.documentId }, annex: pb, newerAnnexVersion: v2.version });
    expect((await view.procurementProcess.documentCurrency({ processId: pid })).find((d: any) => d.kind === "edital").state).toBe("OUTDATED");
    expect(await officialText(pb.documentId)).toBe(officialV1);

    // ─── Integridade do que já foi emitido ───────────────────────────────────────────────────────────────────────────────────────────
    // Retrato das versões oficiais, dos registros de emissão com os seus vínculos e do texto do Edital completo: nada abaixo pode mudá-lo.
    const emitted = (await rows<{ id: string }>("SELECT id FROM official_documents WHERE tenant_id = ? AND origin = ? AND status = 'emitido' ORDER BY id", [ORG, pid])).map((d) => d.id);
    const marks = emitted.map(() => "?").join(",");
    const frozen = async () => JSON.stringify({
      docs: await rows(`SELECT * FROM official_documents WHERE tenant_id = ? AND id IN (${marks}) ORDER BY id`, [ORG, ...emitted]),
      manifests: await rows(`SELECT * FROM document_composition_manifests WHERE organization_id = ? AND official_document_id IN (${marks}) ORDER BY id`, [ORG, ...emitted]),
      refs: await rows(`SELECT r.* FROM document_composition_references r JOIN document_composition_manifests m ON m.id = r.manifest_id AND m.organization_id = r.organization_id WHERE r.organization_id = ? AND m.official_document_id IN (${marks}) ORDER BY r.manifest_id, r.role, r.document_id`, [ORG, ...emitted]),
      full: await textOf("docx", exported(await view.procurementProcess.exportConsolidatedEdital({ processId: pid, documentId: edital.documentId, format: "docx" }))),
    });
    /** Pacote do Edital já emitido, sem os avisos sobre a situação atual: peças, versões declaradas, arquivos e bytes baixados. */
    const delivered = async () => {
      const p = await view.procurementProcess.editalAnnexPackage({ processId: pid, documentId: edital.documentId });
      return JSON.stringify([p.edital, p.annex, await Promise.all(p.pieces.map(async (x: any) => [x.sha256, x.piece, createHash("sha256").update(pieceBytes(await view.procurementProcess.technicalPieceDownload({ processId: pid, pieceId: x.piece.pieceId, revision: x.piece.revision }))).digest("hex")]))]);
    };
    const before = { frozen: await frozen(), delivered: await delivered() };
    expect(JSON.parse(before.frozen).docs).toHaveLength(7);       // Pesquisa, ETP, duas do Projeto Básico e três Editais
    expect(JSON.parse(before.frozen).manifests).toHaveLength(7);
    expect(JSON.parse(before.frozen).refs.length).toBeGreaterThan(0);
    const unchanged = async (label: string) => { expect(await frozen(), label).toBe(before.frozen); expect(await delivered(), label).toBe(before.delivered); };
    const nextText = async () => { const t = (await draftOf(pid, "projeto_basico")).content; await edit(op, `${t}\nAjuste sintético de texto.\n`, t); };
    const composeEdital = async () => {
      for (const t of ["generated_document_edits", "generated_documents"]) await conn.execute(`DELETE FROM ${t} WHERE organization_id = ? AND process_id = ? AND kind = 'edital'`, [ORG, pid]);
      await op.procurementProcess.generateNotice({ processId: pid, object: OBRA, ...MODELS[2].ws, officialPins: { PROJETO_BASICO: v2 }, idempotencyKey: key("edital") });
      await resolvePendingSlotsForTest(ORG, pid, U[`${ORG}:operator`], key("slots"));
      const t = (await draftOf(pid, "edital")).content;       // texto igual ao já emitido não gera versão nova
      await op.procurementProcess.saveReviewableDraft({ processId: pid, kind: "edital", content: `${t}\n\n${NEUTRAL}\n`, expectedContentHash: draftContentHash(t), idempotencyKey: key("edit-ed") });
    };

    // ART corrigida depois da emissão, com o MESMO arquivo: nem nova versão do Projeto Básico nem Edital novo saem com a ART antiga.
    await nextText();
    await composeEdital();
    await asOfficial(4, "ART-SINTÉTICA-777");
    expect((await err(emit(pid, "projeto_basico")))?.message).toMatch(/diferente do que está registrado em “Planilha da praça”.*EMISSION_TECHNICAL_PIECES_PENDING/);
    expect((await err(emit(pid, "edital")))?.message).toMatch(/Anexo I não confere.*Planilha da praça.*EMISSION_TECHNICAL_PIECES_PENDING/);
    await unchanged("ART corrigida");
    // Dado retirado do registro também deixa a relação vencida.
    await register(mgr, { ...piece("PLANILHA_ORCAMENTARIA", "Planilha da praça", { externalVersion: "R01", situation: "OFICIAL" }) }, planilha, { pieceId: b.pieceId, expectedRevision: 5 });
    expect((await err(emit(pid, "edital")))?.message).toMatch(/EMISSION_TECHNICAL_PIECES_PENDING/);
    await unchanged("ART retirada do registro");
    // Troca durante a emissão do Edital: reconferida sob a trava do processo.
    const draftSources = async (to?: string): Promise<string> => {
      const [row] = await rows<{ sources: string }>("SELECT sources FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'edital'", [ORG, pid]);
      if (to) await conn.execute("UPDATE generated_documents SET sources = ? WHERE organization_id = ? AND process_id = ? AND kind = 'edital'", [to, ORG, pid]);
      return row.sources;
    };
    await asOfficial(6, declared.artRrt);
    __setEmissionHookForTests(async (stage) => { if (stage === "after_preconditions") { __setEmissionHookForTests(null); await asOfficial(7, "ART-SINTÉTICA-555"); await draftSources("[]"); } });
    const composed = await draftSources(); // e a minuta recomposta no mesmo intervalo: vale a que se está emitindo
    expect((await err(emit(pid, "edital")))?.message).toMatch(/mudaram durante a emissão/);
    await draftSources(composed);
    // Registro de volta ao que a relação diz: a emissão segue, com a versão nova do Projeto Básico e sem tocar nas anteriores.
    await asOfficial(8, declared.artRrt);
    const edital2 = await emit(pid, "edital");
    expect(await view.procurementProcess.editalAnnexPackage({ processId: pid })).toMatchObject({ edital: { documentId: edital2.documentId }, annex: v2, newerAnnexVersion: null });
    await unchanged("nova emissão do Edital");

    // Peça trocada depois: o que foi emitido não muda, o pacote avisa, e a emissão do texto que cita a peça antiga é recusada.
    const nova = file("Planilha Orçamentária R02.pdf", "planilha sintética nova");
    await register(mgr, piece("PLANILHA_ORCAMENTARIA", "Planilha da praça", { externalVersion: "R02", situation: "OFICIAL", ...declared }), nova, { pieceId: b.pieceId, expectedRevision: 9 });
    await unchanged("peça trocada");
    const pack = await view.procurementProcess.editalAnnexPackage({ processId: pid });
    const changed = pack.pieces.find((p: any) => p.sha256 === sha(planilha));
    expect(changed).toMatchObject({ laterChange: "SUBSTITUIDA", piece: { declaration: { externalVersion: "R01" } } });
    expect(((await relation())?.blockingFields ?? []).some((f: any) => f.name === "pb.relacaoPecasTecnicas")).toBe(false);   // já emitido: a minuta não é recomposta
    const current = (await draftOf(pid, "projeto_basico")).content;
    await edit(op, `${current}\nAjuste sintético.\n`, current);
    expect((await err(emit(pid, "projeto_basico")))?.message).toMatch(/foi substituída por outra versão/);

    // Retirada de peça que integra versão oficial: continua baixável por quem lê o processo.
    await mgr.procurementProcess.withdrawTechnicalPiece({ processId: pid, pieceId: a.pieceId, expectedRevision: 1, idempotencyKey: key("ret"), reason: "Retirada sintética de teste" });
    expect((await view.procurementProcess.technicalPieceDownload({ processId: pid, pieceId: a.pieceId, revision: 1 })).sha256).toBe(sha(projeto));
    expect((await view.procurementProcess.editalAnnexPackage({ processId: pid })).pieces.find((p: any) => p.sha256 === sha(projeto)).laterChange).toBe("RETIRADA");
    expect((await err(emit(pid, "projeto_basico")))?.message).toMatch(/foi retirada/);
    await unchanged("peça retirada");
    // O mesmo arquivo registrado depois como outra peça não toma o lugar da que foi emitida.
    await register(op, piece("DESENHOS", "Outra peça", { externalVersion: "R77", artRrt: "ART-SINTÉTICA-OUTRA" }), projeto);
    await unchanged("mesmo arquivo em outra peça");
    expect((await view.procurementProcess.editalAnnexPackage({ processId: pid })).pieces.find((p: any) => p.sha256 === sha(projeto))).toMatchObject({ laterChange: "RETIRADA", piece: { pieceId: a.pieceId } });
  }, 420_000);
});
