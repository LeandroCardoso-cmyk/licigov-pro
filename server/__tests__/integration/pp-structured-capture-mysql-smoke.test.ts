/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PP-STRUCTURED-CAPTURE-01 — captura ESTRUTURADA dos quadros da Pesquisa de Preços DR01 (fontes e parâmetros do art. 23, § 1º), MySQL REAL
 * DESCARTÁVEL, tenant SINTÉTICO, rotas reais. Os quadros NÃO são semeados: o teste faz o que a tela faz (lê `governed`, usa a MESMA lógica
 * pura da UI — `rowToEditable`/`tableProblems`/`blockingFieldWrites` — e grava pela rota existente `governed.recordProcessFields`).
 *   PC-1  causa raiz: antes, quadros eram [REVISAR] sem entrada; agora são oferecidos, com sugestões das cotações cadastradas (sem duplicar)
 *   PC-2  dados inválidos/incompletos/concorrentes: recusados no servidor; CAS, replay, RBAC e tenant
 *   PC-3  persistência, composição (quadros preenchidos), exportação DOCX, referência exata para ETP; gate de emissão preservado
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (valores sintéticos; nenhuma revisão humana, ato de órgão ou aprovação jurídica).
 */
/**
 * PP-STRUCTURED-CAPTURE-01 — captura ESTRUTURADA dos quadros da Pesquisa de Preços (fontes e parâmetros, art. 23, § 1º), MySQL REAL DESCARTÁVEL,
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
import * as mammoth from "mammoth";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { blockingFieldWrites, rowToEditable, tableProblems, type BlockingField, type EditableRow } from "../../../client/src/lib/directInstructionComposition";
import { draftContentHash } from "../../domain/generatedDocument";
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
const ORG = 998831;
const ORG_X = 998832;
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
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `pc-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-pc-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética PC ${label}`, `pc-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética PC ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`pc-${org}-${role}-${RUN}`, `Sintético ${role}`, `pc-${org}-${role}-${RUN}@teste.local`]);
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


describe.skipIf(!DB)("PP-STRUCTURED-CAPTURE-01 — quadros da Pesquisa de Preços pela jornada (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, [ORG, ORG_X]);
    await conn.execute("DELETE FROM price_research_items WHERE organization_id IN (?, ?)", [ORG, ORG_X]);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await rows("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'"))[0].n === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "pc-synthetic" });
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const pv: any = await mgr.institutionalTemplates.derivation.adoptionPreview({ modelKeys: BATCH_KEYS, effects: { makeAvailable: true, bind: true } } as any);
    await mgr.institutionalTemplates.derivation.adoptCoordinated({ modelKeys: BATCH_KEYS, effects: { makeAvailable: true, bind: true }, expectedDigest: pv.digest, confirm: true, idempotencyKey: `pc-adopt-${RUN}`, decision: neutral } as any);
  }, 240_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, [ORG, ORG_X]);
    await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'pc-synthetic'").catch(() => undefined);
    await conn.end();
  });

  const view = async (userId: number, org: number, processId: string, kind: string, pins?: Record<string, unknown>): Promise<any> =>
    (await caller(userId, org)).procurementProcess.boundTemplateComposition({ processId, documentKind: kind, ...(pins ? { officialPins: pins } : {}) } as any);
  const TABLES = ["pesquisaPrecos.quadroFontes", "pesquisaPrecos.quadroParametros"];
  const write = async (c: any, processId: string, v: any, edits: Record<string, string>, tag: string) => {
    let rev = v.governed.processRecordRevision as number;
    for (const w of blockingFieldWrites(v.governed.blockingFields, edits, v.governed.currentBySource)) {
      await c.institutionalTemplates.governed.recordProcessFields({ processId, source: w.source, catalogVersion: v.governed.catalogVersion, fields: w.fields, expectedRevision: rev, confirm: true, idempotencyKey: `pc-${tag}-${w.source}-${processId}-${rev}` } as any);
      rev += 1;
    }
  };
  /** Captura (como a tela) tudo que NÃO é quadro: sobram só os quadros da missão. */
  const captureScalars = async (processId: string) => {
    const m = U[`${ORG}:manager`]; const c = await caller(m, ORG);
    for (let round = 0; round < 4; round++) {
      const v = await view(m, ORG, processId, "pesquisa_precos");
      const fields = (v.governed?.blockingFields ?? []).filter((f: any) => f.type !== "table" && f.type !== "list");
      if (!fields.length) break;
      await write(c, processId, v, Object.fromEntries(fields.map((f: any) => [f.name, typed(f)])), `sc${round}`);
    }
  };
  const field = (v: any, name: string): BlockingField => v.governed.blockingFields.find((f: any) => f.name === name);
  /** O que a pessoa preenche em cada fonte sugerida (inciso, data, documento, situação) — dado sintético digitado, nunca default do sistema. */
  const completeFontes = (f: BlockingField): EditableRow[] => (f.suggestedRows ?? []).map((r) => ({
    ...rowToEditable(f.columns!, r), inciso: "IV", dataAcesso: "2026-09-30", documentoSuporte: `orcamento-${r.numero}.pdf (hash sintético)`, situacao: "válido",
  }));
  const parametrosOk = (f: BlockingField): EditableRow[] => (f.suggestedRows ?? []).map((r, i) => ({
    ...rowToEditable(f.columns!, r), utilizado: i === 3 ? "true" : "false", fontesConsultadas: i === 3 ? "Cotações diretas do processo" : "", motivoNaoUso: i === 3 ? "" : "Não aplicável ao objeto (sintético)",
  }));

  it("PC-1 — causa raiz: os quadros da PP, antes sem entrada, agora são oferecidos com as cotações cadastradas como sugestão (sem preenchimento duplicado, sem fictícias, sem outro órgão)", async () => {
    const w = await seedExtraProcess(ORG, `pc1-${RUN}`, 51);
    const m = U[`${ORG}:manager`];
    // cotações já cadastradas pelo módulo de pesquisa (seed real: Fornecedor A/B por item). Acrescenta uma declarada fictícia e uma de OUTRO órgão com o mesmo processId.
    const [rs] = await conn.execute<mysql.RowDataPacket[]>("SELECT research_id r FROM price_research_items WHERE organization_id = ? AND process_id = ? LIMIT 1", [ORG, w.processId]);
    const researchId = (rs as any)[0].r as string;
    const ins = (id: string, org: number, supplier: string, kind: string | null) => conn.execute(
      "INSERT INTO price_research_items (id, organization_id, research_id, process_id, description, quantity, unit, supplier, value, source, provenance_kind) VALUES (?, ?, ?, ?, 'Item sintético extra', 1, 'un', ?, '9.99', 'manual', ?)", [id, org, researchId, w.processId, supplier, kind]);
    await ins(`pcf${RUN}`.slice(0, 20), ORG, "Fornecedor Fictício Z", "ficticia");
    await ins(`pcl${RUN}`.slice(0, 20), ORG, "Fornecedor Fictício Legado", null);   // legado (sem proveniência) cujo NOME declara fictício
    await ins(`pcx${RUN}`.slice(0, 20), ORG_X, "Fornecedor de outro órgão", "declarada");
    await captureScalars(w.processId);
    const v = await view(m, ORG, w.processId, "pesquisa_precos");
    expect(v.canCompose).toBe(true);
    // defeito original: nenhum campo de quadro era oferecido (a PP só mostrava [REVISAR]); agora ambos são
    const names = v.governed.blockingFields.map((f: any) => f.name);
    expect(names).toEqual(expect.arrayContaining(TABLES));
    // MINUTA PRIMEIRO: as cotações cadastradas já formam linhas na minuta, com as células da pessoa pendentes; o quadro de parâmetros segue ausente.
    expect(v.preflight.missingValues).toContain(TABLES[1]); expect(v.preflight.missingValues).not.toContain(TABLES[0]);
    expect(v.preflight.missingTableCells).toEqual(expect.arrayContaining([`${TABLES[0]}.inciso`, `${TABLES[0]}.situacao`]));
    const fontes = field(v, TABLES[0]); const params = field(v, TABLES[1]);
    expect(fontes.label).not.toMatch(/PENDENTE|não executadas/);
    expect(fontes.type).toBe("table"); expect(fontes.columns!.map((c) => c.key)).toEqual(["numero", "item", "inciso", "fonte", "dataAcesso", "precoUnitario", "documentoSuporte", "situacao"]);
    // reutilização: uma linha por cotação cadastrada (4 do seed), valor em centavos, fornecedor como cadastrado; fictícia e de outro órgão fora
    expect(fontes.suggestedRows!.length).toBe(4);
    expect(fontes.suggestedRows!.map((r) => r.fonte)).toEqual(expect.arrayContaining(["Fornecedor A", "Fornecedor B"]));
    expect(JSON.stringify(fontes.suggestedRows)).not.toMatch(/Fictício|outro órgão/);
    expect(fontes.suggestedRows!.every((r) => typeof r.precoUnitario === "number" && r.precoUnitario > 0)).toBe(true);
    expect(fontes.suggestionNote).toMatch(/declaradas, não verificadas/);
    expect(fontes.suggestionNote).toMatch(/\d+ declarada\(s\) fictícia\(s\) não foram sugeridas/);
    // cells que só a pessoa conhece NÃO vêm preenchidas (nada fictício automático)
    for (const k of ["inciso", "dataAcesso", "documentoSuporte", "situacao"]) expect(fontes.suggestedRows!.every((r) => r[k] === undefined)).toBe(true);
    // parâmetros: estrutura do art. 23, § 1º (I–V) sem a escolha
    expect(params.suggestedRows!.map((r) => r.inciso)).toEqual(["I", "II", "III", "IV", "V"]);
    expect(params.suggestedRows!.every((r) => r.utilizado === undefined)).toBe(true);
    // fontes com origem própria seguem fora da captura genérica
    for (const own of ["controle.orcamentoSigilosoSimNao", "julgamento.valorEstimado", "julgamento.dataOrcamentoEstimado"]) expect(names, own).not.toContain(own);
    // a PP já elabora com as cotações cadastradas e [REVISAR] no que falta: nada fabricado
    const mgr = await caller(m, ORG);
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "pesquisa_precos", documentType: "pesquisa_precos", scope: {}, title: "PP (sintético)" } as any);
    const before = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'pesquisa_precos'", [ORG, w.processId]))[0].content;
    expect(before).toMatch(/\[REVISAR/);
    expect(before).toContain("Fornecedor A");
    expect(before).not.toMatch(/Fornecedor Fictício|Fornecedor de outro órgão/);
  }, 400_000);

  it("PC-2 — dados inválidos, incompletos e concorrentes: a tela explica e o servidor recusa; CAS, replay, RBAC e tenant", async () => {
    const w = await seedExtraProcess(ORG, `pc2-${RUN}`, 52);
    const m = U[`${ORG}:manager`]; const mgr = await caller(m, ORG);
    await captureScalars(w.processId);
    const v = await view(m, ORG, w.processId, "pesquisa_precos");
    const fontes = field(v, TABLES[0]); const params = field(v, TABLES[1]);
    const rev0 = v.governed.processRecordRevision as number;
    const body = (rev: number, k: string, name: string, rowsValue: unknown) => ({ processId: w.processId, source: "PROCESS", catalogVersion: v.governed.catalogVersion, fields: { ...v.governed.currentBySource.PROCESS, [name]: rowsValue }, expectedRevision: rev, confirm: true, idempotencyKey: `pc2-${k}-${RUN}` });

    // (a) tela: quadro incompleto é explicado e NÃO é gravado
    const incompleto = JSON.stringify(completeFontes(fontes).map((r, i) => (i === 0 ? { ...r, dataAcesso: "" } : r)));
    expect(tableProblems(fontes, incompleto).join(" ")).toMatch(/Linha 1: preencha "Data e hora de acesso/);
    expect(blockingFieldWrites([fontes], { [fontes.name]: incompleto }, v.governed.currentBySource)).toEqual([]);
    // (b) tela: "Não" sem motivo / nenhum "Sim" / valor monetário inválido
    const semMotivo = JSON.stringify(parametrosOk(params).map((r, i) => (i === 0 ? { ...r, motivoNaoUso: "" } : r)));
    expect(tableProblems(params, semMotivo).join(" ")).toMatch(/informe o motivo do não uso/);
    const nenhumSim = JSON.stringify(parametrosOk(params).map((r) => ({ ...r, utilizado: "false", motivoNaoUso: "x" })));
    expect(tableProblems(params, nenhumSim).join(" ")).toMatch(/Ao menos um parâmetro/);
    const dinheiroRuim = JSON.stringify(completeFontes(fontes).map((r, i) => (i === 0 ? { ...r, precoUnitario: "abc" } : r)));
    expect(tableProblems(fontes, dinheiroRuim).join(" ")).toMatch(/valor em reais válido/);

    // (c) servidor recusa mesmo se a tela for contornada (autoridade no backend)
    const okParams = blockingFieldWrites([params], { [params.name]: JSON.stringify(parametrosOk(params)) }, {})[0].fields[params.path] as any[];
    const okFontes = blockingFieldWrites([fontes], { [fontes.name]: JSON.stringify(completeFontes(fontes)) }, {})[0].fields[fontes.path] as any[];
    expect(okParams).toHaveLength(5); expect(okFontes).toHaveLength(4);
    const bad = async (k: string, name: string, value: unknown) => (await err(mgr.institutionalTemplates.governed.recordProcessFields(body(rev0, k, name, value) as any)));
    expect((await bad("p4", params.path, okParams.slice(0, 4)))?.message).toMatch(/exatamente 5 linhas/);
    expect((await bad("pnm", params.path, okParams.map((r, i) => (i === 0 ? { ...r, motivoNaoUso: undefined } : r))))?.message).toMatch(/motivoNaoUso|motivo/);
    expect((await bad("pns", params.path, okParams.map((r) => ({ ...r, utilizado: false, motivoNaoUso: "x" }))))?.message).toMatch(/ao menos um|Ao menos um/i);
    expect((await bad("pdup", params.path, okParams.map((r) => ({ ...r, inciso: "I" }))))?.message).toMatch(/mais de uma vez/);
    expect((await bad("fdup", fontes.path, okFontes.map((r) => ({ ...r, numero: "1" }))))?.message).toMatch(/mais de uma vez/);
    expect((await bad("finc", fontes.path, okFontes.map((r) => ({ ...r, inciso: "IX" }))))?.message).toMatch(/inválido/);
    expect((await bad("fcel", fontes.path, okFontes.map((r) => ({ ...r, dataAcesso: undefined }))))).not.toBeNull();
    expect((await bad("fneg", fontes.path, okFontes.map((r) => ({ ...r, precoUnitario: -5 }))))?.message).toMatch(/negativo/);
    // nada foi gravado pelos recusados
    expect((await view(m, ORG, w.processId, "pesquisa_precos")).governed.processRecordRevision).toBe(rev0);

    // (d) RBAC e tenant (backend)
    const good = (rev: number, k: string) => body(rev, k, params.path, okParams);
    for (const role of ["operator", "viewer"] as const) expect((await err((await caller(U[`${ORG}:${role}`], ORG)).institutionalTemplates.governed.recordProcessFields(good(rev0, role) as any)))?.code, role).toBe("FORBIDDEN");
    const x = await caller(U[`${ORG_X}:manager`], ORG_X);
    expect((await err(x.institutionalTemplates.governed.recordProcessFields(good(rev0, "x") as any)))?.code).toBe("NOT_FOUND");
    // (e) concorrência: duas pessoas com a mesma revisão — a segunda é recusada sem sobrescrever; replay idempotente
    const first: any = await mgr.institutionalTemplates.governed.recordProcessFields(good(rev0, "a") as any);
    expect(first.replayed).toBeFalsy();
    expect((await err(mgr.institutionalTemplates.governed.recordProcessFields({ ...good(rev0, "b"), fields: { ...good(rev0, "b").fields, [params.path]: okParams.map((r) => ({ ...r, motivoNaoUso: r.utilizado ? undefined : "OUTRO" })) } } as any)))?.code).toBe("CONFLICT");
    expect(((await mgr.institutionalTemplates.governed.recordProcessFields(good(rev0, "a") as any)) as any).replayed).toBe(true);
    const after = await view(m, ORG, w.processId, "pesquisa_precos");
    expect((after.governed?.blockingFields ?? []).map((f: any) => f.name)).not.toContain(TABLES[1]);
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "pesquisa_precos", documentType: "pesquisa_precos", scope: {}, title: "PP (sintético)" } as any);
    const txt = (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'pesquisa_precos'", [ORG, w.processId]))[0].content;
    expect(txt).toContain("Não aplicável ao objeto (sintético)");
    expect(txt).not.toContain("OUTRO");
  }, 400_000);

  it("PC-3 — jornada completa: captura pela tela → persiste e reaparece → PP compõe com os quadros → exporta DOCX → referência exata cabe no ETP; emissão segue condicionada", async () => {
    const w = await seedExtraProcess(ORG, `pc3-${RUN}`, 53);
    const m = U[`${ORG}:manager`]; const mgr = await caller(m, ORG);
    await captureScalars(w.processId);
    const v = await view(m, ORG, w.processId, "pesquisa_precos");
    const fontes = field(v, TABLES[0]); const params = field(v, TABLES[1]);
    const edits = { [fontes.name]: JSON.stringify(completeFontes(fontes)), [params.name]: JSON.stringify(parametrosOk(params)) };
    expect(tableProblems(fontes, edits[fontes.name])).toEqual([]); expect(tableProblems(params, edits[params.name])).toEqual([]);
    await write(mgr, w.processId, v, edits, "pc3");

    // persistência: "recarregar a página" = nova leitura; os quadros voltam como valor registrado e deixam de ser pendência
    const after = await view(m, ORG, w.processId, "pesquisa_precos");
    expect(after.preflight.missingValues).not.toEqual(expect.arrayContaining(TABLES));
    expect(after.preflight.missingTableCells.filter((c: string) => c.startsWith("pesquisaPrecos."))).toEqual([]);
    // o que tem origem própria (regime de participação dos itens) segue pendente na origem — nunca fabricado pela captura genérica
    expect(after.preflight.missingTableCells).toEqual(["processo.quadroItensContratacao.regimeParticipacao"]);
    expect(after.governed?.blockingFields ?? []).toEqual([]);
    expect(after.canCompose).toBe(true);
    const stored = (await rows<{ n: number }>("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_id = ?", [ORG, w.processId]))[0].n;
    expect(Number(stored)).toBeGreaterThan(0);

    // composição pelo motor comum: quadros preenchidos com os dados capturados e reaproveitados
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "pesquisa_precos", documentType: "pesquisa_precos", scope: {}, title: "PP (sintético)" } as any);
    const d = (await rows<{ id: string; content: string }>("SELECT id, content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'pesquisa_precos'", [ORG, w.processId]))[0];
    for (const t of ["Fornecedor A", "Fornecedor B", "orcamento-1.pdf (hash sintético)", "Cotações diretas do processo", "Não aplicável ao objeto (sintético)", "Painel para consulta de preços"]) expect(d.content, t).toContain(t);
    expect(d.content).not.toMatch(/\{\{|\}\}|SYSTEM NOTE/);
    // o que segue pendente aparece como [REVISAR] (nunca removido para liberar emissão) — a emissão continua exigindo revisão humana
    expect(d.content).toMatch(/\[REVISAR/);
    expect(d.content).not.toMatch(/\[REVISAR[^\]]*(quadro|fonte)s? consultadas?/i);

    // exportação DOCX pelo mecanismo existente
    const op = await caller(U[`${ORG}:operator`], ORG);
    const exp = (await op.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "pesquisa_precos", pin: { documentId: d.id, revision: 1, contentHash: draftContentHash(d.content) }, mode: "INDIVIDUAL", formats: ["docx"] } as any)) as any;
    const docx = (await mammoth.extractRawText({ buffer: STORED.get(String(exp.url).replace(/^memory:\/\//, ""))! })).value;
    expect(docx).toContain("Fornecedor A"); expect(docx).toContain("Painel para consulta de preços"); expect(docx).not.toMatch(/\{\{|\}\}/);
    const expPdf = (await op.procurementProcess.exportDraftSnapshot({ processId: w.processId, kind: "pesquisa_precos", pin: { documentId: d.id, revision: 1, contentHash: draftContentHash(d.content) }, mode: "INDIVIDUAL", formats: ["pdf"] } as any)) as any;
    expect(STORED.get(String(expPdf.url).replace(/^memory:\/\//, ""))!.subarray(0, 5).toString()).toBe("%PDF-");

    // emissão oficial segue condicionada: sem revisão humana, o marcador impede
    const emit = await err(mgr.procurementProcess.promoteOfficial({ processId: w.processId, kind: "pesquisa_precos", idempotencyKey: `pc3-emit-${RUN}`, expectedContentHash: draftContentHash(d.content), reason: "Tentativa de emissão sem revisão humana (teste)." } as any));
    expect(emit?.message).toMatch(/EMISSION_REVIEW_MARKERS|UNRESOLVED_MARKERS/);
    expect(Number((await rows<{ n: number }>("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ? AND status = 'emitido' AND document_type = 'pesquisa_precos'", [ORG, w.processId]))[0].n)).toBe(0);

    // compatibilidade com ETP/TR: a referência é a versão OFICIAL EXATA (fixture MECHANISM_ONLY); o ETP cita exatamente essa versão
    const id = createHash("sha256").update(`pc:${ORG}:${w.processId}:pp`).digest("hex").slice(0, 20);
    await conn.execute(
      `INSERT INTO official_documents (id, tenant_id, business_domain, document_type, origin, title, version, status, content, lineage_id, replay_hash, storage_key, mime_type, size_bytes, content_hash)
       VALUES (?, ?, 'processo_licitatorio', 'pesquisa_precos', ?, 'Fixture sintética PP (MECHANISM_ONLY)', 1, 'emitido', ?, ?, ?, '', '', 0, '')`,
      [id, ORG, w.processId, d.content, `ln${id}`.slice(0, 20), `rh-${id}`]);
    const pin = { documentId: id, version: 1, contentHash: createHash("sha256").update(d.content).digest("hex") };
    await captureLikeEtp(w.processId, m, pin);
    expect((await view(m, ORG, w.processId, "etp", { PESQUISA: pin })).references.find((r: any) => r.kind === "PESQUISA").current).toMatchObject(pin);
  }, 400_000);

  const captureLikeEtp = async (processId: string, m: number, pin: Record<string, unknown>) => {
    const c = await caller(m, ORG);
    for (let round = 0; round < 4; round++) {
      const v = await view(m, ORG, processId, "etp", { PESQUISA: pin });
      const fs = (v.governed?.blockingFields ?? []).filter((f: any) => f.type !== "table" && f.type !== "list");
      if (!fs.length) break;
      await write(c, processId, v, Object.fromEntries(fs.map((f: any) => [f.name, typed(f)])), `etp${round}`);
    }
  };
});
