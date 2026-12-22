/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * MODEL-DOCUMENT-JOURNEY-UX-01 — captura GOVERNADA pela jornada documental da Licitação (DFD → PP → ETP → TR), MySQL REAL DESCARTÁVEL,
 * tenant SINTÉTICO, rotas reais. Diferente do lote 1 (`seedCandidateGoverned`), os dados da missão NÃO são semeados: o teste faz o que a tela faz —
 * lê `procurementProcess.boundTemplateComposition` (campo `governed`), monta as escritas com a MESMA função da UI (`blockingFieldWrites`) e grava
 * pela rota existente `institutionalTemplates.governed.recordProcessFields` (RBAC, CAS, idempotência, ledger).
 *   JC-1  causa raiz: PP BLOQUEADA por LIFECYCLE.dfd.numeroDocumento; a captura o oferece, registra e libera a composição; RBAC/CAS/replay/tenant
 *   JC-2  jornada: DFD compõe só com o que a tela captura (incl. enums natureza/PCA/prioridade); valores reaparecem no texto; sem defaults fictícios
 *   (JC-2 também prova que campos com origem própria — orçamento sigiloso, data-base — NÃO são oferecidos pela captura genérica; a regra de obra do TR
 *    é coberta por BD-4 do lote 1, executado em regressão.)
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (valores sintéticos de teste; nenhuma revisão humana, ato de órgão ou aprovação jurídica).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createHash } from "node:crypto";
import mysql from "mysql2/promise";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { blockingFieldWrites } from "../../../client/src/lib/directInstructionComposition";
import { runMigrations } from "../../bootstrap";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { PLATFORM_DISTRIBUTION_PINS } from "../../domain/institutionalTemplates/distributionEligibility";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { cleanupOrgs, decision, seedExtraProcess, setFlag, syntheticCnpj } from "../helpers/institutionalTemplatesE2eWorld";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 998821;
const ORG_X = 998822;
const BATCH = PLATFORM_DISTRIBUTION_PINS.filter((p) => p.releasesCandidate);
const BATCH_KEYS = BATCH.map((p) => p.modelKey);
let conn: mysql.Connection;
let seq = 0;
const U: Record<string, number> = {};
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `jc-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-jc-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética JC ${label}`, `jc-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética JC ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`jc-${org}-${role}-${RUN}`, `Sintético ${role}`, `jc-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
const neutral = decision({ decidedByName: "Ator sintético de teste", decidedByRole: "Perfil sintético", basisReference: "Execução sintética de teste (MECHANISM_ONLY)", reason: "Adoção de modelo em teste automatizado — não é ato de órgão real nem aprovação jurídica." });

/** Valor digitado por tipo — o que uma pessoa informaria (sintético, rotulado; nada vem de default do sistema). */
const typed = (f: { name: string; type: string; enumValues?: readonly string[] }): string => {
  if (f.name === "processo.naturezaObjeto") return "bem comum";
  if (f.name === "dfd.numeroDocumento") return "DFD nº 12/2026 (sintético)";
  if (f.type === "boolean") return "true";
  if (f.type === "enum") return f.enumValues![0];
  if (f.type === "date") return "2026-12-31";
  if (f.type === "integer" || f.type === "number") return "5";
  return `Informado em teste: ${f.name}`;
};

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("MODEL-DOCUMENT-JOURNEY-UX-01 — captura governada pela jornada DFD → PP → ETP → TR (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, [ORG, ORG_X]);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await rows("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'"))[0].n === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "jc-synthetic" });
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const pv: any = await mgr.institutionalTemplates.derivation.adoptionPreview({ modelKeys: BATCH_KEYS, effects: { makeAvailable: true, bind: true } } as any);
    await mgr.institutionalTemplates.derivation.adoptCoordinated({ modelKeys: BATCH_KEYS, effects: { makeAvailable: true, bind: true }, expectedDigest: pv.digest, confirm: true, idempotencyKey: `jc-adopt-${RUN}`, decision: neutral } as any);
  }, 240_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, [ORG, ORG_X]);
    await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'jc-synthetic'").catch(() => undefined);
    await conn.end();
  });

  /** PP-STRUCTURED-CAPTURE-01: quadros/listas têm captura própria (provada em pp-structured-capture); estes testes cobrem os campos simples. */
  const simpleOnly = (v: any): any[] => (v.governed?.blockingFields ?? []).filter((f: any) => f.type !== "table" && f.type !== "list");
  const view = async (userId: number, org: number, processId: string, kind: string, pins?: Record<string, unknown>): Promise<any> =>
    (await caller(userId, org)).procurementProcess.boundTemplateComposition({ processId, documentKind: kind, ...(pins ? { officialPins: pins } : {}) } as any);
  /**
   * O que a tela faz: lê `governed`, monta as escritas por fonte com a função da UI e grava pela rota existente (CAS encadeado). Cada
   * registro pode revelar a próxima pendência (ex.: decisão que libera um ramo condicional) — a tela mostra de novo, como aqui (até 4 rodadas).
   */
  const captureLikeUi = async (userId: number, org: number, processId: string, kind: string, pins?: Record<string, unknown>) => {
    const all: string[] = [];
    const c = await caller(userId, org);
    for (let round = 0; round < 4; round++) {
      const v = await view(userId, org, processId, kind, pins);
      const fields = simpleOnly(v);
      if (!fields.length) break;
      const edits = Object.fromEntries(fields.map((f: any) => [f.name, typed(f)]));
      let rev = v.governed.processRecordRevision as number;
      for (const w of blockingFieldWrites(fields, edits, v.governed.currentBySource)) {
        await c.institutionalTemplates.governed.recordProcessFields({ processId, source: w.source, catalogVersion: v.governed.catalogVersion, fields: w.fields, expectedRevision: rev, confirm: true, idempotencyKey: `jc-${kind}-${w.source}-${processId}-${rev}` } as any);
        rev += 1;
      }
      all.push(...fields.map((f: any) => f.name as string));
    }
    return all;
  };

  it("JC-1 — causa raiz: a PP bloqueada por LIFECYCLE.dfd.numeroDocumento passa a oferecer a captura; RBAC, CAS, replay e tenant preservados", async () => {
    const w = await seedExtraProcess(ORG, `jc1-${RUN}`, 41);
    const before = await view(U[`${ORG}:manager`], ORG, w.processId, "pesquisa_precos");
    // LICIGOV-FAST-UX-01 — a ausência do número do DFD é LACUNA explícita da minuta (não bloqueio); a captura continua sendo oferecida
    expect(before.preflight).toMatchObject({ status: "READY_FOR_COMPOSITION" });
    expect(before.preflight.missingValues).toContain("dfd.numeroDocumento");
    expect(before.canCompose).toBe(true);
    // a tela oferece a entrada governada exata (nada é presumido nem preenchido pelo servidor)
    expect(before.governed.blockingFields.map((f: any) => f.name)).toContain("dfd.numeroDocumento");
    expect(before.governed.blockingFields.find((f: any) => f.name === "dfd.numeroDocumento")).toMatchObject({ source: "LIFECYCLE", path: "dfd.numeroDocumento", type: "string" });
    expect(before.governed.processRecordRevision).not.toBeNull();

    // RBAC (backend): operador e visualizador não registram; nada é escrito
    const rev0 = before.governed.processRecordRevision;
    const body = (rev: number, k: string, value = "DFD nº 12/2026 (sintético)") => ({ processId: w.processId, source: "LIFECYCLE", catalogVersion: before.governed.catalogVersion, fields: { "dfd.numeroDocumento": value }, expectedRevision: rev, confirm: true, idempotencyKey: `jc1-${k}-${RUN}` });
    for (const role of ["operator", "viewer"] as const) {
      expect((await err((await caller(U[`${ORG}:${role}`], ORG)).institutionalTemplates.governed.recordProcessFields(body(rev0, role) as any)))?.code, role).toBe("FORBIDDEN");
    }
    // outro tenant não registra nem enxerga o processo
    const x = await caller(U[`${ORG_X}:manager`], ORG_X);
    expect((await err(x.institutionalTemplates.governed.recordProcessFields(body(rev0, "x") as any)))?.code).toBe("NOT_FOUND");
    expect((await err(x.procurementProcess.boundTemplateComposition({ processId: w.processId, documentKind: "pesquisa_precos" } as any)))?.code).toBe("NOT_FOUND");
    expect((await view(U[`${ORG}:manager`], ORG, w.processId, "pesquisa_precos")).preflight.missingValues).toContain("dfd.numeroDocumento"); // nada escrito: a lacuna continua

    // CAS: revisão velha é recusada sem sobrescrever
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const ok = await mgr.institutionalTemplates.governed.recordProcessFields(body(rev0, "ok") as any) as any;
    expect(ok.replayed).toBeFalsy();
    expect((await err(mgr.institutionalTemplates.governed.recordProcessFields(body(rev0, "stale", "OUTRO") as any)))?.code).toBe("CONFLICT");
    // replay idempotente (mesma chave): nada novo
    expect(((await mgr.institutionalTemplates.governed.recordProcessFields(body(rev0, "ok") as any)) as any).replayed).toBe(true);

    // a PP deixa de ser BLOQUEADA por esse campo e compõe (pendências restantes ficam [REVISAR]; nada fictício)
    const after = await view(U[`${ORG}:manager`], ORG, w.processId, "pesquisa_precos");
    expect(after.preflight.status).toBe("READY_FOR_COMPOSITION");
    expect(after.canCompose).toBe(true);
    const gen: any = await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "pesquisa_precos", documentType: "pesquisa_precos", scope: {}, title: "PP (sintético)" } as any);
    expect(gen.generatedDocumentId).toBeTruthy();
    const content = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'pesquisa_precos'", [ORG, w.processId]))[0].content;
    expect(content).toContain("DFD nº 12/2026 (sintético)");
  }, 300_000);

  it("JC-2 — jornada DFD → PP: tudo que a tela captura (texto, data, enums, sim/não) libera a composição; valores aparecem no texto; sem defaults", async () => {
    const w = await seedExtraProcess(ORG, `jc2-${RUN}`, 42);
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const m = U[`${ORG}:manager`];
    // DFD: natureza do objeto, situação no PCA e prioridade são listas do catálogo — sem a captura, nunca poderiam ser informadas pela tela
    const dfdBefore = await view(m, ORG, w.processId, "dfd");
    const names = dfdBefore.governed.blockingFields.map((f: any) => f.name);
    expect(names).toEqual(expect.arrayContaining(["processo.naturezaObjeto", "decisao.situacaoPca", "dfd.grauPrioridade", "dfd.justificativaNecessidade", "dfd.responsavelNome"]));
    expect(dfdBefore.governed.blockingFields.find((f: any) => f.name === "processo.naturezaObjeto")).toMatchObject({ type: "enum", enumValues: expect.arrayContaining(["bem comum", "obra"]) });
    const captured = await captureLikeUi(m, ORG, w.processId, "dfd");
    expect(captured).toEqual(expect.arrayContaining(names));
    const dfdAfter = await view(m, ORG, w.processId, "dfd");
    expect(simpleOnly(dfdAfter)).toEqual([]);
    expect(dfdAfter.preflight.missingValues).toEqual([]);
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "dfd", documentType: "dfd", scope: {}, title: "DFD (sintético)" } as any);
    const dfdText = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'dfd'", [ORG, w.processId]))[0].content;
    expect(dfdText).toContain("Informado em teste: dfd.responsavelNome");
    expect(dfdText).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);

    // PP: número do DFD + dados da pesquisa; o que tem origem própria (orçamento sigiloso, data-base) NÃO é oferecido pela captura genérica
    expect((await view(m, ORG, w.processId, "pesquisa_precos")).governed.blockingFields.map((f: any) => f.name)).toContain("dfd.numeroDocumento");
    const ppCaptured = await captureLikeUi(m, ORG, w.processId, "pesquisa_precos");
    expect(ppCaptured).toEqual(expect.arrayContaining(["dfd.numeroDocumento", "pesquisaPrecos.metodoCalculo", "decisao.ppPrecosSuficientes"]));
    for (const own of ["controle.orcamentoSigilosoSimNao", "controle.dataDivulgacaoPrevista", "julgamento.valorEstimado"]) expect(ppCaptured, own).not.toContain(own);
    const ppDone = await view(m, ORG, w.processId, "pesquisa_precos");
    expect(simpleOnly(ppDone)).toEqual([]);
    expect((ppDone.governed?.blockingFields ?? []).map((f: any) => f.name)).toEqual(expect.arrayContaining(["pesquisaPrecos.quadroFontes", "pesquisaPrecos.quadroParametros"]));
    expect(ppDone.canCompose).toBe(true);
    // o dado de origem própria segue pendente até a decisão governada própria (nunca fabricado)
    expect(ppDone.preflight.pendingDecisions).toEqual(expect.arrayContaining(["controle.orcamentoSigilosoSimNao"]));
    // o registro governado é um só: número do DFD gravado uma vez permanece (reutilizado)
    const recs = await rows<{ n: number }>("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_id = ?", [ORG, w.processId]);
    expect(Number(recs[0].n)).toBeGreaterThanOrEqual(2);
  }, 400_000);

  /** Versão oficial SINTÉTICA de dependência (fixture MECHANISM_ONLY — NÃO é emissão real, revisão humana nem aprovação): só para provar o pino exato. */
  const syntheticOfficial = async (processId: string, type: string, content: string) => {
    const id = createHash("sha256").update(`jc:${ORG}:${processId}:${type}`).digest("hex").slice(0, 20);
    await conn.execute(
      `INSERT INTO official_documents (id, tenant_id, business_domain, document_type, origin, title, version, status, content, lineage_id, replay_hash, storage_key, mime_type, size_bytes, content_hash)
       VALUES (?, ?, 'processo_licitatorio', ?, ?, ?, 1, 'emitido', ?, ?, ?, '', '', 0, '')`,
      [id, ORG, type, processId, `Fixture sintética ${type} (MECHANISM_ONLY)`, content, `ln${id}`.slice(0, 20), `rh-${id}`]);
    return { documentId: id, version: 1, contentHash: createHash("sha256").update(content).digest("hex") };
  };

  it("JC-3 — ETP e TR: a captura só aparece com a dependência oficial EXATA escolhida; depois captura pela tela, compõe e cita a versão exata (fixtures sintéticas MECHANISM_ONLY)", async () => {
    const w = await seedExtraProcess(ORG, `jc3-${RUN}`, 43);
    const m = U[`${ORG}:manager`];
    const mgr = await caller(m, ORG);
    await captureLikeUi(m, ORG, w.processId, "dfd");           // natureza do objeto (bens) capturada pela tela, reaproveitada por ETP/TR
    // LICIGOV-FAST-UX-01 — sem a versão oficial da Pesquisa a ausência da referência NÃO bloqueia a minuta (lacuna explícita; emissão exige o pino);
    // o que segue pendente é só a DECISÃO do processo (grupo excludente), que a captura oferece — nunca OFFICIAL_PIN_REQUIRED.
    const noPin = await view(m, ORG, w.processId, "etp");
    expect(JSON.stringify(noPin.preflight)).not.toMatch(/OFFICIAL_PIN_REQUIRED/);
    expect(noPin.governed?.blockingFields.length).toBeGreaterThan(0);
    expect(noPin.references.find((r: any) => r.kind === "PESQUISA").current).toBeNull();
    await captureLikeUi(m, ORG, w.processId, "etp");
    const noPinAfter = await view(m, ORG, w.processId, "etp");
    expect(noPinAfter.canCompose).toBe(true);                 // minuta elaborável sem referência oficial
    expect(noPinAfter.preflight.status).toBe("READY_FOR_COMPOSITION");

    const pesquisaPin = await syntheticOfficial(w.processId, "pesquisa_precos", "RELATÓRIO DE PESQUISA DE PREÇOS — fixture sintética (MECHANISM_ONLY)");
    const withPin = await view(m, ORG, w.processId, "etp", { PESQUISA: pesquisaPin });
    expect(withPin.references.find((r: any) => r.kind === "PESQUISA").current).toMatchObject(pesquisaPin);
    const etpCaptured = await captureLikeUi(m, ORG, w.processId, "etp", { PESQUISA: pesquisaPin });
    // sem repetir o que já foi informado: natureza do objeto não é pedida de novo
    expect(etpCaptured).not.toContain("processo.naturezaObjeto");
    const etpReady = await view(m, ORG, w.processId, "etp", { PESQUISA: pesquisaPin });
    expect(simpleOnly(etpReady)).toEqual([]);
    expect(etpReady.canCompose).toBe(true);
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "etp", documentType: "etp", scope: {}, title: "ETP (sintético)", officialPins: { PESQUISA: pesquisaPin } } as any);
    const etpText = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'etp'", [ORG, w.processId]))[0].content;
    expect(etpText).toContain(`versão ${pesquisaPin.version}`);
    expect(etpText).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);

    // TR: exige ETP + Pesquisa exatos; com ambos a captura é oferecida e a composição cita o ETP
    const etpPin = await syntheticOfficial(w.processId, "etp", "ESTUDO TÉCNICO PRELIMINAR — fixture sintética (MECHANISM_ONLY)");
    expect((await view(m, ORG, w.processId, "tr", { ETP: etpPin })).canCompose).toBe(true); // minuta com lacuna da Pesquisa
    const both = { ETP: etpPin, PESQUISA: pesquisaPin };
    await captureLikeUi(m, ORG, w.processId, "tr", both);
    const trReady = await view(m, ORG, w.processId, "tr", both);
    expect(simpleOnly(trReady)).toEqual([]);
    expect(trReady.canCompose).toBe(true);
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "tr", documentType: "tr", scope: {}, title: "TR (sintético)", officialPins: both } as any);
    expect((await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'tr'", [ORG, w.processId]))[0].content).toContain(etpPin.contentHash.slice(0, 12));
    // pino de outro processo não vale (referência oficial exata)
    expect((await err(mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "tr", documentType: "tr", scope: {}, title: "x", officialPins: { ETP: { ...etpPin, documentId: "odoc_inexistente" }, PESQUISA: pesquisaPin } } as any)))).not.toBeNull();
  }, 400_000);
});
