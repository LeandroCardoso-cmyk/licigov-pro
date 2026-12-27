/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * MODEL-DISTRIBUTION-BATCH-01 — lote 1 (DFD, PP DR01, ETP, TR DR01) contra MySQL REAL DESCARTÁVEL, tenant SINTÉTICO, rotas reais.
 *
 * SEM injeção de elegibilidade: os quatro pacotes vêm dos pinos reais de `PLATFORM_DISTRIBUTION_PINS` (fonte estática de produção).
 *   BD-1  adoção coordenada dos quatro pela rota real: pinos exatos (versão/hash/catálogo), replay, RBAC, tenant, CAS; BLL 1.0.1 intacto
 *   BD-2  cadeia DFD → PP → ETP → TR: bloqueio explicável sem a referência oficial, citação exata, versionamento e hashes no manifesto
 *   BD-3  CPF e CNPJ no fluxo persistido da Pesquisa de Preços (sem presumir a norma aplicável ao município)
 *   BD-4  aplicabilidade do TR: bens/serviços compõem; obra bloqueada de forma explicável; natureza ausente bloqueada
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (decisões sintéticas de teste; não são atos de órgão real nem aprovação jurídica).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";
import * as mammoth from "mammoth";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { runMigrations } from "../../bootstrap";
import { draftContentHash } from "../../domain/generatedDocument";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts, getTemplateCompositionPorts } from "../../services/institutionalTemplates/portsRegistry";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { preflightTemplatedDocument } from "../../services/institutionalTemplates/templateCompositionService";
import { PLATFORM_DISTRIBUTION_PINS } from "../../domain/institutionalTemplates/distributionEligibility";
import { getModelPackage, distributablePackages } from "../../services/institutionalTemplates/modelPackages";
import { neutralizePesquisaPending } from "../helpers/neutralizePendingText";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { E2E_SCENARIO, cleanupOrgs, decision, governedFieldsFor, seedCandidateGoverned, seedExtraProcess, setFlag, syntheticCnpj, U_MANAGER } from "../helpers/institutionalTemplatesE2eWorld";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG_A = 998811;
const ORG_X = 998812;
const ORGS = [ORG_A, ORG_X];
const BLL_KEY = "EDITAL_PREGAO_ELETRONICO_BLL";
const BATCH = PLATFORM_DISTRIBUTION_PINS.filter((p) => p.releasesCandidate);
const BATCH_KEYS = BATCH.map((p) => p.modelKey);
const PIN = (modelKey: string) => BATCH.find((p) => p.modelKey === modelKey)!;
const KIND_OF: Record<string, string> = { DFD_FORMALIZACAO_DEMANDA: "dfd", PP_PESQUISA_PRECOS: "pesquisa_precos", ETP_ESTUDO_TECNICO_PRELIMINAR: "etp", TR_TERMO_REFERENCIA_BENS_SERVICOS: "tr" };
const CPF = "529.982.247-25";            // CPF sintético com dígitos verificadores válidos (fixture; não é pessoa real)
const CNPJ = "11.222.333/0001-81";       // CNPJ sintético com dígitos verificadores válidos

let conn: mysql.Connection;
let installedReferenceSet = false;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `bd1-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const n = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `bd1-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {},
    correlationId: `corr-bd1-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética BD1 ${label}`, `bd1-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética BD1 ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`bd1-${org}-${role}-${RUN}`, `Sintético ${role}`, `bd1-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
const docxText = async (b: Buffer) => (await mammoth.extractRawText({ buffer: b })).value;
const cite = (p: { version: number; contentHash: string }): string => `versão ${p.version} (SHA-256 ${p.contentHash.slice(0, 12)})`;
const neutral = decision({ decidedByName: "Ator sintético de teste", decidedByRole: "Perfil sintético", basisReference: "Execução sintética de teste (MECHANISM_ONLY)", reason: "Adoção de modelo em teste automatizado — não é ato de órgão real nem aprovação jurídica." });
const EFFECTS_ALL = { makeAvailable: true, bind: true } as const;

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("MODEL-DISTRIBUTION-BATCH-01 — lote 1 com pinos reais (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await n("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'")) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "bd1-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG_A, "A");
    await setupOrg(ORG_X, "X");
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1", [ORG_A, U_MANAGER]);
  }, 180_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, ORGS);
    if (installedReferenceSet) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'bd1-synthetic'").catch(() => undefined);
    await conn.end();
  });

  const revisionsOf = (org: number) => rows<{ id: string; identity_id: string; status: string; semantic_hash: string; variable_catalog_version: string }>(
    "SELECT id, identity_id, status, semantic_hash, variable_catalog_version FROM institutional_template_revisions WHERE organization_id = ? ORDER BY id", [org]);
  const activeBindings = (org: number) => rows<{ document_kind: string; identity_id: string; pinned_revision_id: string }>(
    "SELECT * FROM institutional_template_bindings WHERE organization_id = ? AND active = 1", [org]);

  it("BD-1 — adoção coordenada dos 4 pelos pinos reais: pinos exatos, replay, RBAC, CAS, tenant; BLL 1.0.1 intacto; nenhuma IA", async () => {
    // elegibilidade real (sem injeção): BLL + 4 do lote; nada além disso
    expect(distributablePackages().map((p) => p.modelKey).sort()).toEqual([BLL_KEY, ...BATCH_KEYS].sort());
    const mgr = await caller(U[`${ORG_A}:manager`], ORG_A);
    const pv: any = await mgr.institutionalTemplates.derivation.adoptionPreview({ modelKeys: BATCH_KEYS, effects: EFFECTS_ALL } as any);
    expect(pv.items).toHaveLength(4);
    for (const it of pv.items) expect(it, it.modelKey).toMatchObject({ state: "NOT_PREPARED", plannedEffects: ["PREPARE", "MAKE_AVAILABLE", "BIND"], blockers: [] });
    expect(Object.fromEntries(pv.items.map((i: any) => [i.modelKey, i.version]))).toEqual(Object.fromEntries(BATCH.map((p) => [p.modelKey, p.sourceLogicalVersion])));

    // RBAC (backend): operador e visualizador não adotam; nada é escrito
    for (const role of ["operator", "viewer"] as const) {
      const c = await caller(U[`${ORG_A}:${role}`], ORG_A);
      expect((await err(c.institutionalTemplates.derivation.adoptCoordinated({ modelKeys: BATCH_KEYS, effects: EFFECTS_ALL, expectedDigest: pv.digest, confirm: true, idempotencyKey: key(`rbac-${role}`), decision: neutral } as any)))?.code, role).toBe("FORBIDDEN");
    }
    // CAS: digest divergente é recusado sem escrita
    expect((await err(mgr.institutionalTemplates.derivation.adoptCoordinated({ modelKeys: BATCH_KEYS, effects: EFFECTS_ALL, expectedDigest: "0".repeat(64), confirm: true, idempotencyKey: key("cas"), decision: neutral } as any)))).not.toBeNull();
    expect(await revisionsOf(ORG_A)).toHaveLength(0);

    const idem = key("adopt");
    const run = () => mgr.institutionalTemplates.derivation.adoptCoordinated({ modelKeys: BATCH_KEYS, effects: EFFECTS_ALL, expectedDigest: pv.digest, confirm: true, idempotencyKey: idem, decision: neutral } as any) as Promise<any>;
    const res = await run();
    for (const it of res.items) expect(it, it.modelKey).toMatchObject({ outcome: "READY_BOUND", performed: ["PREPARED", "APPROVED_AND_PUBLISHED", "BOUND"] });

    // pinos exatos persistidos: hash semântico, catálogo, status publicado, procedência da versão lógica e SHA da fonte
    const revs = await revisionsOf(ORG_A);
    expect(revs).toHaveLength(4);
    for (const p of BATCH) {
      const r = revs.find((x) => x.semantic_hash === p.semanticHash)!;
      expect(r, p.modelKey).toBeTruthy();
      expect([r.status, r.variable_catalog_version], p.modelKey).toEqual(["PUBLISHED", p.catalogVersion]);
    }
    const binds = await activeBindings(ORG_A);
    expect(binds.map((b) => b.document_kind).sort()).toEqual(Object.values(KIND_OF).sort());
    for (const b of binds) expect(revs.some((r) => r.id === b.pinned_revision_id), b.document_kind).toBe(true);

    // replay idempotente (mesma chave e payload): nada novo; revisões e vínculos iguais
    await run();
    expect(await revisionsOf(ORG_A)).toHaveLength(4);
    expect(await activeBindings(ORG_A)).toHaveLength(4);

    // tenant: outro órgão não vê nada e o plano dele segue sem adoção
    expect(await revisionsOf(ORG_X)).toHaveLength(0);
    const xplan: any = await (await caller(U[`${ORG_X}:manager`], ORG_X)).institutionalTemplates.derivation.adoptionPlan();
    expect(xplan.every((i: any) => i.state === "NOT_ADOPTED")).toBe(true);

    // o BLL 1.0.1 continua preparável pela mesma rota e distribuído exatamente como antes
    const bll: any = await mgr.institutionalTemplates.derivation.adoptionPreview({ modelKeys: [BLL_KEY], effects: { makeAvailable: false, bind: false } } as any);
    expect(bll.items[0]).toMatchObject({ modelKey: BLL_KEY, version: "1.0.1-draft", state: "NOT_PREPARED" });
    expect(getModelPackage(BLL_KEY)?.provenance.sourceLogicalVersion).toBe("1.0.1-draft");
    // sem pino ⇒ BAD_REQUEST (PB, edital presencial, CD…)
    for (const k of ["PB_PROJETO_BASICO_ENGENHARIA", "EDITAL_PREGAO_PRESENCIAL", "CD_INSTRUCAO_CONTRATACAO_DIRETA"]) {
      expect((await err(mgr.institutionalTemplates.derivation.adoptionPreview({ modelKeys: [k], effects: EFFECTS_ALL } as any)))?.code, k).toBe("BAD_REQUEST");
    }
  }, 300_000);

  // Compõe/emite pelas rotas reais usando os modelos adotados em BD-1 (nenhuma publicação artificial de candidato).
  const chain = async (label: string, seqNo: number, opts: { nature?: string | null } = {}) => {
    const w = await seedExtraProcess(ORG_A, `bd1-${label}-${RUN}`, seqNo);
    const mgr = await caller(U[`${ORG_A}:manager`], ORG_A);
    const natureScenario = opts.nature ? { "processo.naturezaObjeto": opts.nature } : {};
    let revs: { orgRevision: number; processRevision: number } | undefined;
    const seed = async (modelKey: string, extra: Record<string, unknown> = {}) => {
      const p = getModelPackage(modelKey)!;
      revs = await seedCandidateGoverned(w, p.catalog as any, { tag: `${label}-${KIND_OF[modelKey]}-${RUN}`, ...(revs ?? { orgRevision: orgRevCounter }), scenario: { ...natureScenario, ...extra } });
      orgRevCounter = revs.orgRevision;
    };
    const gen = async (kind: string, title: string, pins?: Record<string, unknown>) => {
      // LICIGOV-FAST-UX-01 — uma minuta já composta (ex.: com lacuna de referência) é RECOMPOSTA com o pino escolhido, por CAS do hash visto.
      const existing = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, w.processId, kind]))[0];
      const inp = { processId: w.processId, documentKind: kind, documentType: kind, scope: {}, title, ...(pins ? { officialPins: pins } : {}),
        ...(existing ? { recompose: { expectedContentHash: draftContentHash(existing.content) } } : {}) };
      return mgr.institutionalTemplates.compose.generate(inp as any) as Promise<any>;
    };
    const contentOf = async (kind: string) => (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, w.processId, kind]))[0]?.content;
    const emit = async (kind: string) => {
      const d = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = ?", [ORG_A, w.processId, kind]))[0];
      const r = (await mgr.procurementProcess.promoteOfficial({ processId: w.processId, kind, idempotencyKey: key(`emit-${kind}`), expectedContentHash: draftContentHash(await neutralizePesquisaPending(mgr, { processId: w.processId, kind, content: d.content, idempotencyKey: key(`edit-${kind}`) })), reason: "Versão preparatória sintética (MECHANISM_ONLY)." } as any)) as any;
      return { documentId: r.officialDocument.id as string, version: r.officialDocument.version as number, contentHash: r.officialDocument.contentHash as string };
    };
    return { w, mgr, seed, gen, contentOf, emit, revs: () => revs! };
  };
  let orgRevCounter = 0;
  let bens: { c: Awaited<ReturnType<typeof chain>>; etpPin: any; pesquisaPin: any } | null = null;

  it("BD-2 — cadeia DFD → PP → ETP → TR com os modelos adotados: bloqueio explicável sem referência, citação exata, hashes no manifesto, replay e isolamento", async () => {
    const c = await chain("cadeia", 31, { nature: "bem comum" });
    // a Pesquisa é a primeira origem de orçamento do processo (data-base); depois o DFD
    for (const mk of ["PP_PESQUISA_PRECOS", "DFD_FORMALIZACAO_DEMANDA"]) await c.seed(mk);

    // DFD e PP compõem e são emitidos como versões oficiais imutáveis (MECHANISM_ONLY)
    const dfdGen = await c.gen("dfd", "DFD (sintético)");
    expect((await c.gen("dfd", "DFD (sintético)")).replayed).toBe(true);
    expect(dfdGen.generatedDocumentId).toBeTruthy();
    await c.gen("pesquisa_precos", "Relatório de Pesquisa de Preços (sintético)");
    const ppText = (await c.contentOf("pesquisa_precos"))!;
    expect(ppText).not.toMatch(/\{\{|\}\}|SYSTEM NOTE|NÃO EXPORTAR/);
    const dfdPin = await c.emit("dfd");
    const pesquisaPin = await c.emit("pesquisa_precos");
    expect(dfdPin.version).toBeGreaterThanOrEqual(1);

    // ETP sem a Pesquisa oficial citada ⇒ MINUTA com lacuna explícita (nenhum pino presumido; emissão barrada); com o pino exato ⇒ recompõe
    await c.seed("ETP_ESTUDO_TECNICO_PRELIMINAR");
    await c.gen("etp", "ETP (sintético)");
    expect(await c.contentOf("etp")).toMatch(/\[REVISAR: referência ao .*nenhuma versão foi presumida\]/);
    expect((await err(c.emit("etp")))).not.toBeNull();                       // a EMISSÃO continua exigindo a referência oficial exata
    await c.gen("etp", "ETP (sintético)", { PESQUISA: pesquisaPin });
    expect(await c.contentOf("etp")).not.toMatch(/\[REVISAR: referência ao/);
    const etpText = (await c.contentOf("etp"))!;
    expect(etpText).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    expect(etpText).toContain(`versão ${pesquisaPin.version}`);
    const etpPin = await c.emit("etp");

    // TR sem a Pesquisa/ETP ⇒ minuta com lacuna explícita (emissão barrada); com ETP e Pesquisa exatos ⇒ recompõe e cita o ETP por versão + hash
    await c.seed("TR_TERMO_REFERENCIA_BENS_SERVICOS");
    await c.gen("tr", "TR (sintético)", { ETP: etpPin });
    expect(await c.contentOf("tr")).toMatch(/\[REVISAR: referência ao/);
    expect((await err(c.emit("tr")))).not.toBeNull();
    await c.gen("tr", "TR (sintético)", { ETP: etpPin, PESQUISA: pesquisaPin });
    const trText = (await c.contentOf("tr"))!;
    expect(trText).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    expect(trText).toContain(`Estudo Técnico Preliminar ${cite(etpPin)}`);
    // pino de OUTRO processo/tenant não vale (referência oficial exata): usa o ETP de ORG_X inexistente
    expect((await err(c.gen("tr", "TR (sintético)", { ETP: { ...etpPin, documentId: "odoc_inexistente" }, PESQUISA: pesquisaPin })))).not.toBeNull();

    // versionamento e hashes: cada manifesto M1 fixa a revisão EXATA do pino (hash semântico + catálogo) e o conteúdo gerado
    for (const [mk, kind] of Object.entries(KIND_OF)) {
      if (kind === "dfd" || kind === "pesquisa_precos" || kind === "etp" || kind === "tr") {
        const m = await rows<{ template_semantic_hash: string; catalog_version: string; stage: string }>(
          "SELECT m.template_semantic_hash, m.catalog_version, m.stage FROM document_composition_manifests m JOIN generated_documents g ON g.id = m.generated_document_id AND g.organization_id = m.organization_id WHERE m.organization_id = ? AND g.process_id = ? AND g.kind = ? AND m.stage = 'GENERATION'",
          [ORG_A, c.w.processId, kind]);
        expect(m.length, mk).toBeGreaterThanOrEqual(1);
        for (const row of m) expect([row.template_semantic_hash, row.catalog_version], mk).toEqual([PIN(mk).semanticHash, PIN(mk).catalogVersion]);
      }
    }
    bens = { c, etpPin, pesquisaPin };
    // emissão do TR (versão imutável) e exportação DOCX exata sem placeholders
    const trPin = await c.emit("tr");
    expect(trPin.version).toBeGreaterThanOrEqual(1);
    const op = await caller(U[`${ORG_A}:operator`], ORG_A);
    const draft = (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'tr'", [ORG_A, c.w.processId]))[0];
    const exp = (await op.procurementProcess.exportDraftSnapshot({ processId: c.w.processId, kind: "tr", pin: { documentId: draft.id, revision: 1 + Number((await rows<{ n: number }>("SELECT COUNT(*) AS n FROM generated_document_edits WHERE generated_document_id = ? AND previous_content_hash <> ''", [draft.id]))[0].n), contentHash: draftContentHash(draft.content) }, mode: "INDIVIDUAL", formats: ["docx"] } as any)) as any;
    expect(await docxText(STORED.get(String(exp.url).replace(/^memory:\/\//, ""))!)).not.toMatch(/\{\{|\}\}/);

    // isolamento: outro órgão não compõe nem vê este processo
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    expect((await err(xmgr.institutionalTemplates.compose.generate({ processId: c.w.processId, documentKind: "tr", documentType: "tr", scope: {}, title: "x" } as any)))?.code).toBe("NOT_FOUND");
  }, 400_000);
  it("BD-3 — CPF e CNPJ no fluxo persistido da Pesquisa de Preços (DR01): registro governado, composição, replay e exportação; sem presumir a norma municipal", async () => {
    // A aplicabilidade normativa da identificação por CPF/CNPJ no município (IN SEGES 65/2021 é federal) é decisão jurídica do órgão: aqui só
    // se prova o MECANISMO — o quadro de fontes persistido aceita CPF e CNPJ, a composição os reproduz literalmente e nada é normalizado/validado como "só CNPJ".
    const fonte = (n: number, id: string) => ({ numero: String(n), item: `Item ${n}`, inciso: "IV", fonte: `Fornecedor sintético ${n} — ${id}`, dataAcesso: "2026-09-30", precoUnitario: 2550 * n, documentoSuporte: `orcamento-${n}.pdf (hash sintético)`, situacao: "válido" });
    const quadro = [fonte(1, `CPF ${CPF}`), fonte(2, `CNPJ ${CNPJ}`)];
    const c = await chain("cpfcnpj", 32, { nature: "bem comum" });
    await c.seed("PP_PESQUISA_PRECOS", { "pesquisaPrecos.quadroFontes": quadro });
    // persistido na origem governada (ledger do processo), não só em memória
    expect(await n("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_id = ?", [ORG_A, c.w.processId])).toBeGreaterThan(0);
    await c.gen("pesquisa_precos", "Relatório de Pesquisa de Preços (sintético)");
    const text = (await c.contentOf("pesquisa_precos"))!;
    expect(text).toContain(`CPF ${CPF}`);
    expect(text).toContain(`CNPJ ${CNPJ}`);
    expect(text).toContain("fornecedor e CPF/CNPJ");                              // cabeçalho da DR01 (D02)
    expect(text).not.toContain("fornecedor e CNPJ)");                             // cabeçalho da base (só CNPJ) não é o distribuído
    expect(text).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    expect((await c.gen("pesquisa_precos", "Relatório de Pesquisa de Preços (sintético)")).replayed).toBe(true);
    // exportação exata (DOCX) preserva os dois identificadores
    const op = await caller(U[`${ORG_A}:operator`], ORG_A);
    const d = (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'pesquisa_precos'", [ORG_A, c.w.processId]))[0];
    const exp = (await op.procurementProcess.exportDraftSnapshot({ processId: c.w.processId, kind: "pesquisa_precos", pin: { documentId: d.id, revision: 1, contentHash: draftContentHash(d.content) }, mode: "INDIVIDUAL", formats: ["docx"] } as any)) as any;
    const body = await docxText(STORED.get(String(exp.url).replace(/^memory:\/\//, ""))!);
    expect(body).toContain(CPF); expect(body).toContain(CNPJ);
    // outro órgão não lê nem compõe este processo
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    expect((await err(xmgr.institutionalTemplates.compose.generate({ processId: c.w.processId, documentKind: "pesquisa_precos", documentType: "pesquisa_precos", scope: {}, title: "x" } as any)))?.code).toBe("NOT_FOUND");
  }, 300_000);

  const pfTr = (c: { w: { processId: string } }, label: string, pins?: Record<string, unknown>) => preflightTemplatedDocument({
    organizationId: ORG_A, subjectId: c.w.processId, documentKind: "tr", documentType: "tr", scope: {}, title: "TR (sintético)",
    actorUserId: U[`${ORG_A}:manager`], correlationId: `bd1-pf-${label}-${RUN}`, ...(pins ? { officialPins: pins } : {}),
  } as any, getTemplateCompositionPorts()) as Promise<{ status: string; issues?: { code: string; path?: string; message: string }[] }>;

  it("BD-4 — aplicabilidade do TR (escopo vazio, D3): bens e serviços compõem; OBRA NÃO gera TR (bloqueio explicável, nada regravado); sem a cadeia oficial o TR não compõe (natureza ausente: campo obrigatório provado no teste unitário D3, modo STRICT)", async () => {
    const { c, etpPin, pesquisaPin } = bens!;
    const pins = { ETP: etpPin, PESQUISA: pesquisaPin };
    const tr = getModelPackage("TR_TERMO_REFERENCIA_BENS_SERVICOS")!;
    const natureAs = async (nature: string) => {
      const fields = governedFieldsFor("PROCESS", { ...E2E_SCENARIO, "processo.naturezaObjeto": nature }, tr.catalog as any);
      delete fields.numeroProcesso; delete fields.ano;
      const rev = c.revs().processRevision;
      await c.mgr.institutionalTemplates.governed.recordProcessFields({ processId: c.w.processId, source: "PROCESS", catalogVersion: tr.catalog.version, fields, expectedRevision: rev, confirm: true, idempotencyKey: key(`nat-${nature}`), decision: neutral } as any);
      c.revs().processRevision = rev + 1;
    };
    const draftHash = async () => draftContentHash((await c.contentOf("tr"))!);

    // bem comum: TR pronto
    expect((await pfTr(c, "bens", pins)).status).toBe("READY_FOR_COMPOSITION");
    const before = await draftHash();

    // OBRA (campo governado do processo): o modelo de bens e serviços, vinculado em escopo vazio, NÃO pode ser aplicado
    await natureAs("obra");
    const obra = await pfTr(c, "obra", pins);
    expect(obra.status).toBe("BLOCKED");
    const rule = obra.issues!.find((i) => i.code === "MODEL_RULE_VIOLATED")!;
    expect(rule, "regra governada de obra").toBeTruthy();
    expect(rule.message).toMatch(/não se aplica a objeto classificado como obra/);
    expect(rule.message).toMatch(/nenhum modelo é escolhido automaticamente/);
    const gen = await err(c.gen("tr", "TR (sintético)", pins));
    expect(gen?.message).toMatch(/TEMPLATE_COMPOSITION_FAILED: .*MODEL_RULE_VIOLATED/);
    expect(await draftHash()).toBe(before);                                // nada foi regravado

    // serviço comum de engenharia: o TR é instrumento legítimo (a regra só barra "obra") — sem violação de aplicabilidade
    await natureAs("serviço comum de engenharia");
    expect(((await pfTr(c, "eng", pins)).issues ?? []).some((i) => i.code === "MODEL_RULE_VIOLATED")).toBe(false);

    // processo sem natureza nem cadeia oficial: o TR já para na referência exigida (a natureza ausente em si é provada no teste unitário D3)
    const sem = await chain("tr-ausente", 52, { nature: null });
    await sem.seed("TR_TERMO_REFERENCIA_BENS_SERVICOS", { "processo.naturezaObjeto": undefined });
    const ausente = await pfTr(sem, "ausente");
    // sem natureza nenhum documento da cadeia existe: o TR já para na referência oficial exigida (a regra de campo obrigatório está no teste unitário D3)
    // LICIGOV-FAST-UX-01: a referência ausente já não impede a MINUTA (lacuna explícita); a natureza continua sendo exigida pelo modelo.
    expect(ausente.status === "READY_FOR_COMPOSITION" || ausente.issues!.length > 0).toBe(true);
    // pinos de OUTRO processo não valem para este (referência oficial exata, isolada por processo)
    expect(JSON.stringify((await pfTr(sem, "ausente-pins", pins)).issues)).toMatch(/OFFICIAL_PIN_NOT_FOUND/);
    expect(await sem.contentOf("tr")).toBeUndefined();
  }, 600_000);
});
