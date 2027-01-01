/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * MINUTA-REUSE-01 (gate) — emissão pelo CAMINHO CANÔNICO (`procurementProcess.promoteOfficial` → serviço de promoção → revalidação do modelo) em
 * MySQL DESCARTÁVEL com órgão SINTÉTICO. Nenhuma versão emitida é inserida por SQL: TR e Edital nascem da composição e da emissão reais.
 * A automação demonstra o MECANISMO; não é ato institucional nem revisão (MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED).
 *   MI-A padrão pendente barra; TR e Edital emitidos; ofício, Perfil, unidade e parâmetros mudam ⇒ emitido idêntico e só o afetado reabre
 *   MI-B repetição, conflito, versão vista desatualizada, papel, órgão e emissões simultâneas
 *   MI-C ofício trocado durante a emissão: antes da revalidação barra; depois dela a versão sai com o estado revalidado
 *   MI-D CNPJ e sítio antigos inválidos (inclusive http(s) com domínio sem ponto): minuta e exportação sim, emissão não, correção libera
 */
import mammoth from "mammoth";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const STORED = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storageGetBytes: async (key: string) => { const b = STORED.get(key); if (!b) throw new Error(`storage vazio: ${key}`); return b; },
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { buildSavePlan } from "../../../client/src/lib/editalPreparation";
import { MECHANISM_ONLY_EMISSION_REASON, replaceReviewMarkersForMechanismOnly } from "../../../scripts/homologation-e2e";
import { setActiveProvider } from "../../_core/ai/providerAdapter";
import { draftContentHash } from "../../domain/generatedDocument";
import { __setEmissionHookForTests } from "../../services/documentPromotionService";
import { invalidateFlagCache } from "../../services/featureFlagService";
import { completeProfile, fillEditalPreparation, fillTrParams, scenarioValueByName, setBudgetDisclosure, setItemsParticipation, type ReuseHarness } from "../helpers/contextReuseHelpers";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { publishBllModel } from "../helpers/institutionalTemplatesE2eWorld";
import { factAnswers, fakeAssistedAi } from "../helpers/minutaAssistidaAi";
import { DELIVERY_FORM, DELIVERY_PLACE, DELIVERY_TERM, ingestOficio, OFICIO_LINES, oficioDocx } from "../helpers/minutaAssistidaFixture";
import { openMinutaWorld, SYNTHETIC_OBJECT, type MinutaWorld } from "../helpers/minutaPrimeiroWorld";
import { resolvePendingSlotsForTest } from "../helpers/slotResolutionFixture";

const DB = process.env.DATABASE_URL;
const ORG = 995563;
const ORG_X = 995564;
const WS = { modality: "pregao", form: "eletronico", platform: "bll" } as const;
const TIME = "processo.horarioAbertura";
const CRITERION = "julgamento.parametroExequibilidade";
const DEFAULTS = ["julgamento.modoDisputa", CRITERION, "julgamento.prazoValidadeProposta", TIME];
const FROM_OFICIO = { "contratacao.formaFornecimento": DELIVERY_FORM, "contratacao.localEntrega": DELIVERY_PLACE, "contratacao.prazoExecucao": DELIVERY_TERM };
const EXPORT_STAMP = /^Exportado em: \d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}$/m;
const ai = fakeAssistedAi();
let w: MinutaWorld;
let op: any;
let mgr: any;
let anyProcess = "";

const err = (p: Promise<unknown>): Promise<{ code: string; message: string } | null> => p.then(() => null, (e: any) => ({ code: e?.code ?? "ERR", message: String(e?.message ?? "") }));
let orgDefaults: Record<string, unknown> = Object.fromEntries(DEFAULTS.map((n) => [n, scenarioValueByName(n)]));
const userOf = async (role: string): Promise<number> => (await w.rows("SELECT userId u FROM organization_members WHERE organizationId = ? AND role = ?", [ORG, role]))[0].u;
const ingest = async (p: string, lines: readonly string[] = OFICIO_LINES) => ingestOficio({ org: ORG, userId: await userOf("operator"), processId: p, bytes: await oficioDocx([], lines), format: "docx", stored: STORED, key: w.key("of") });
const NEW_TERM = OFICIO_LINES.map((l) => l.replace(DELIVERY_TERM, "20 dias"));
const review = (p: string): Promise<any> => op.procurementProcess.processReview({ processId: p });
const openKeys = async (p: string, kind: string): Promise<string[]> => (await review(p)).rows.filter((r: any) => r.open && r.action?.kind === kind).map((r: any) => r.key).sort();
const state = (p: string, P: object): Promise<any> => op.procurementProcess.editalTemplatePreparation({ processId: p, ...WS, ...P });
const suggested = (s: any): string[] => s.sections.flatMap((x: any) => x.fields.filter((f: any) => f.status === "ORG_DEFAULT").map((f: any) => f.name)).sort();
const issue = (c: any, p: string, kind: string, hash: string, key = w.key("issue")) =>
  c.procurementProcess.promoteOfficial({ processId: p, kind, idempotencyKey: key, expectedContentHash: hash, reason: MECHANISM_ONLY_EMISSION_REASON });
const hashOf = async (p: string, kind: string) => draftContentHash((await w.draftOf(p, kind))!.content);
/** Tudo o que constitui e prova as versões emitidas do processo: linhas inteiras, sem escolher colunas. */
const evidence = async (p: string) => ({
  documents: await w.rows("SELECT * FROM official_documents WHERE tenant_id = ? AND origin = ? AND status = 'emitido' ORDER BY id", [ORG, p]),
  ledger: await w.rows("SELECT * FROM official_document_promotions WHERE organization_id = ? AND process_id = ? ORDER BY id", [ORG, p]),
  manifests: await w.rows("SELECT m.* FROM document_composition_manifests m WHERE m.organization_id = ? AND m.stage = 'ISSUANCE' ORDER BY m.id", [ORG]),
});
/** Hash do conteúdo oficial congelado na versão (difere do revisado só pela data de emissão materializada pelo sistema). */
const officialHash = (d: any): string => { const m = typeof d.metadata === "string" ? JSON.parse(d.metadata) : d.metadata; return m.officialContentHash ?? m.contentHash; };
const issued = async (p: string, kind: string) => (await evidence(p)).documents.filter((d: any) => d.document_type === kind);

/** Texto do Edital completo EMITIDO, exportado agora pela rota oficial. O carimbo "Exportado em" é do download, não do documento: sai da comparação. */
async function exportIssued(p: string): Promise<string> {
  const seen = new Set(STORED.keys());
  await op.procurementProcess.exportConsolidatedEdital({ processId: p, format: "docx" });
  const key = [...STORED.keys()].find((k) => !seen.has(k) && k.endsWith(".docx"))!;
  const { value } = await mammoth.extractRawText({ buffer: STORED.get(key)! });
  expect(value).toMatch(EXPORT_STAMP);
  return value.replace(EXPORT_STAMP, "");
}
/** Marcadores de REDAÇÃO substituídos pelo texto da automação (que declara a ausência de revisão), pela rota real de edição. */
async function settleText(p: string, kind: string): Promise<string> {
  if (kind === "edital") await resolvePendingSlotsForTest(ORG, p, await userOf("operator"), w.key("slots"));
  const cur = (await w.draftOf(p, kind))!.content;
  const next = replaceReviewMarkersForMechanismOnly(cur);
  if (next.replaced) await op.procurementProcess.saveReviewableDraft({ processId: p, kind, content: next.content, expectedContentHash: draftContentHash(cur), idempotencyKey: w.key("edit") });
  return hashOf(p, kind);
}
async function composeEdital(p: string, P: object) {
  const cur = await w.draftOf(p, "edital");
  await op.procurementProcess.generateNotice({ processId: p, object: SYNTHETIC_OBJECT, ...WS, ...P, ...(cur ? { expectedContentHash: draftContentHash(cur.content), confirmReplace: true } : {}), idempotencyKey: w.key("edital") });
}
async function confirmDefaults(p: string, P: object) {
  const s = await state(p, P);
  const profile = await op.procurementProcess.licitacoesProfile({ processId: p, ...WS });
  const values = Object.fromEntries(suggested(s).map((n) => [n, orgDefaults[n]]));
  return mgr.institutionalTemplates.governed.confirmProfileDefaults({ processId: p, catalogVersion: s.catalogVersion, profileRevision: profile.revision, expectedRevision: s.revisions.process, values, rejected: [], ...WS, ...P, confirm: true, idempotencyKey: w.key("def") });
}
async function changeProfile(name: string, value: unknown) {
  const cur = await op.procurementProcess.licitacoesProfile({ processId: anyProcess, ...WS });
  orgDefaults = { ...orgDefaults, [name]: value };
  await mgr.institutionalTemplates.governed.recordLicitacoesProfile({ confirm: true, idempotencyKey: w.key("prof"), expectedRevision: cur.revision, catalogVersion: cur.catalogVersion, defaults: orgDefaults });
}
/** Horário decidido no próprio processo, pelo mesmo plano de salvar da tela (a seção é regravada inteira). */
async function decideTime(p: string, P: object, value: string) {
  const s = await state(p, P);
  const section = s.sections.find((x: any) => x.fields.some((f: any) => f.name === TIME));
  const field = section.fields.find((f: any) => f.name === TIME);
  const plan = buildSavePlan(s, { edits: { [section.source]: { [field.path]: value } } as any });
  expect([plan.errors, plan.writes.length]).toEqual([{}, 1]);
  const [write] = plan.writes;
  await mgr.institutionalTemplates.governed.recordCertameConfig({ confirm: true, idempotencyKey: w.key("time"), expectedRevision: s.revisions.process, catalogVersion: s.catalogVersion, processId: p, source: write.source, fields: write.fields ?? {} });
}
/** Edital com padrões confirmados e texto pronto para emitir. */
async function readyEdital(): Promise<{ p: string; P: object; hash: string }> {
  const { p, P } = await editalWithIssuedTr();
  await confirmDefaults(p, P);
  await composeEdital(p, P);
  return { p, P, hash: await settleText(p, "edital") };
}
/** Do ofício importado ao Edital pronto para emitir, com o TR emitido pelo caminho canônico. Os quatro padrões ficam POR confirmar. */
async function editalWithIssuedTr(): Promise<{ p: string; P: object }> {
  const p = await w.richProcess();
  const h: ReuseHarness = { org: ORG, proc: () => op.procurementProcess, tpl: () => mgr.institutionalTemplates, ws: WS, processId: p, key: w.key };
  await ingest(p);
  const set = await op.procurementProcess.proposeDocumentFields({ processId: p, documentKind: "tr", idempotencyKey: w.key("prop") });
  const { catalogVersion } = (await w.view(op, p, "tr")).governed;
  await op.procurementProcess.recordContextProposals({ processId: p, proposalKey: set.proposalKey, catalogVersion, values: FROM_OFICIO });
  await fillTrParams(h, {}, ["processo.objetoCompleto", ...Object.keys(FROM_OFICIO)]);
  await setBudgetDisclosure(h);
  await setItemsParticipation(h);
  // Autoria estruturada pelo provider de teste do próprio produto (sem chave ⇒ mock determinístico); a composição do Edital continua por modelo.
  setActiveProvider(null);
  for (const make of ["generateDFD", "generateETP", "generateTR"]) await op.procurementProcess[make]({ processId: p, object: SYNTHETIC_OBJECT, idempotencyKey: w.key(make) });
  setActiveProvider(ai.provider);
  const tr = await issue(mgr, p, "tr", await settleText(p, "tr"));
  expect(tr).toMatchObject({ promoted: true, replayed: false });
  const [c] = await op.procurementProcess.editalTrCandidates({ processId: p });
  const P = { officialPins: { TR: { documentId: c.documentId, version: c.version, contentHash: c.contentHash } } };
  await fillEditalPreparation(h, P);
  await composeEdital(p, P);
  return { p, P };
}

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("MINUTA-REUSE-01 — emissão canônica (MySQL descartável, órgão sintético, IA simulada)", () => {
  beforeAll(async () => {
    w = await openMinutaWorld({ databaseUrl: DB!, tag: "mi1", orgs: [ORG, ORG_X], stored: STORED });
    await publishBllModel(ORG, 1, w.key);
    await w.conn.execute("INSERT INTO tenant_feature_flags (organizationId, flagName, enabled, percentage) VALUES (?, 'FF_CANONICAL_INGESTION', 1, 100) ON DUPLICATE KEY UPDATE enabled = 1", [ORG]);
    invalidateFlagCache("FF_CANONICAL_INGESTION", ORG);
    op = await w.caller("operator");
    mgr = await w.caller("manager");
    anyProcess = await w.richProcess();
    await completeProfile({ org: ORG, proc: () => op.procurementProcess, tpl: () => mgr.institutionalTemplates, ws: WS, processId: anyProcess, key: w.key }, { defaults: orgDefaults });
  }, 240_000);
  beforeEach(() => {
    ai.reset();
    ai.state.extra = { "contratacao.formaFornecimento": factAnswers.deliveryForm, "contratacao.localEntrega": factAnswers.deliveryPlace, "contratacao.prazoExecucao": factAnswers.deliveryTerm };
    setActiveProvider(ai.provider);
  });
  afterEach(() => __setEmissionHookForTests(null));
  afterAll(async () => {
    setActiveProvider(null);
    if (!w) return;
    for (const t of ["import_document_staging", "import_sessions"]) await w.conn.query(`DELETE FROM ${t} WHERE organizationId IN (${ORG},${ORG_X})`);
    await w.close();
  });

  it("MI-A — padrão pendente barra; depois da emissão, mudar ofício, Perfil, unidade e parâmetros não altera a versão emitida e reabre só o afetado", async () => {
    const { p, P } = await editalWithIssuedTr();
    expect(suggested(await state(p, P))).toEqual(DEFAULTS);
    const refused = await err(issue(mgr, p, "edital", await settleText(p, "edital")));
    expect(refused?.message).toContain("TEMPLATE_ISSUANCE_BLOCKED");
    for (const n of DEFAULTS) expect(refused?.message).toContain(`.${n.split(".")[1]})`);
    expect(await issued(p, "edital")).toHaveLength(0);
    expect(await confirmDefaults(p, P)).toMatchObject({ recorded: true });
    // Confirmado uma vez: não volta a ser pedido.
    expect(suggested(await state(p, P))).toEqual([]);
    await composeEdital(p, P);
    expect(await issue(mgr, p, "edital", await settleText(p, "edital"))).toMatchObject({ promoted: true, replayed: false });

    // Segundo processo, em MINUTA, que já decidiu o horário por conta própria: serve para ver o que reabre e o que não reabre.
    const q = await editalWithIssuedTr();
    await decideTime(q.p, q.P, "15:45");
    expect(suggested(await state(q.p, q.P))).toEqual(DEFAULTS.filter((n) => n !== TIME));
    await confirmDefaults(q.p, q.P);
    await composeEdital(q.p, q.P);
    await settleText(q.p, "edital");

    const before = await evidence(p);
    const official = before.documents.find((d: any) => d.document_type === "edital");
    expect(before.documents.map((d: any) => d.document_type).sort()).toEqual(["edital", "tr"]);
    expect(before.ledger).toHaveLength(2);
    expect(official.content).toContain(DELIVERY_PLACE);
    expect(draftContentHash(official.content)).toBe(officialHash(official));
    const view = await review(p);
    for (const kind of ["tr", "edital"]) expect(view.documents.find((d: any) => d.kind === kind).status).toBe("EMITIDO");
    const file = await exportIssued(p);
    expect(file).toContain(DELIVERY_PLACE);
    const intact = async (step: string) => expect({ step, ...(await evidence(p)) }).toEqual({ step, ...before });

    // 1) Ofício substituído: só o que veio do trecho alterado reabre, e só na minuta.
    await ingest(p, NEW_TERM);
    await ingest(q.p, NEW_TERM);
    await intact("ofício");
    expect(await openKeys(q.p, "conferir_fonte")).toEqual(Object.keys(FROM_OFICIO).sort());
    expect(await openKeys(q.p, "confirmar_perfil")).toEqual([]);
    const stale = await err(issue(mgr, q.p, "edital", await hashOf(q.p, "edital")));
    expect(stale?.message).toContain("PROPOSAL_SOURCE_SUPERSEDED");
    const r = await review(q.p);
    const row = r.rows.find((x: any) => x.key === "contratacao.prazoExecucao");
    expect((await mgr.institutionalTemplates.governed.keepAfterSourceChange({ processId: q.p, catalogVersion: row.action.catalogVersion, names: Object.keys(FROM_OFICIO), expectedRevision: r.processRecordRevision, confirm: true, idempotencyKey: w.key("keep") })).kept).toBe(3);
    expect(await openKeys(q.p, "conferir_fonte")).toEqual([]);

    // 2) Um padrão do Perfil muda: só ele reabre; o horário decidido no processo e os outros dois confirmados não voltam a ser pedidos.
    await changeProfile(CRITERION, "Critério sintético alterado no Perfil");
    await intact("Perfil");
    expect(suggested(await state(q.p, q.P))).toEqual([CRITERION]);
    const pending = await err(issue(mgr, q.p, "edital", await hashOf(q.p, "edital")));
    expect(pending?.message).toContain("TEMPLATE_ISSUANCE_BLOCKED");

    // 3) Parâmetro próprio e unidade corrigidos no processo já emitido.
    const unit = await op.procurementProcess.requestingUnit({ processId: p });
    expect(await op.procurementProcess.recordRequestingUnit({ processId: p, unit: "Unidade Sintética Posterior", expectedRevision: unit.revision })).toMatchObject({ recorded: true });
    await intact("unidade");
    await decideTime(p, P, "16:15");
    await intact("parâmetro");
    // Reexportar a versão emitida depois das quatro mudanças entrega o mesmo texto.
    expect(await exportIssued(p)).toBe(file);

    // 4) Resolvido o que reabriu, a minuta do segundo processo é emitida pelo mesmo caminho, sem tocar na versão do primeiro.
    await confirmDefaults(q.p, q.P);
    await composeEdital(q.p, q.P);
    expect(await issue(mgr, q.p, "edital", await settleText(q.p, "edital"))).toMatchObject({ promoted: true });
    const [second] = await issued(q.p, "edital");
    expect(second.content).toContain("Critério sintético alterado no Perfil");
    expect(second.content).toMatch(/15(:|h)45/);
    const last = await evidence(p);
    expect({ documents: last.documents, ledger: last.ledger }).toEqual({ documents: before.documents, ledger: before.ledger });
    for (const m of before.manifests) expect(last.manifests).toContainEqual(m);
  }, 240_000);

  it("MI-B — repetição não duplica; conflito, versão desatualizada, papel e órgão são recusados; emissões simultâneas criam uma versão", async () => {
    const { p, hash } = await readyEdital();
    expect((await err(issue(op, p, "edital", hash)))?.code).toBe("FORBIDDEN");
    expect((await err(issue(await w.caller("viewer"), p, "edital", hash)))?.code).toBe("FORBIDDEN");
    expect((await err(issue(await w.caller("owner", ORG_X), p, "edital", hash)))?.code).toBe("NOT_FOUND");
    expect((await err(issue(mgr, p, "edital", draftContentHash("outra versão"))))?.code).toBe("CONFLICT");
    expect(await issued(p, "edital")).toHaveLength(0);

    const [k1, k2] = [w.key("a"), w.key("b")];
    const race = await Promise.allSettled([issue(mgr, p, "edital", hash, k1), issue(mgr, p, "edital", hash, k1), issue(mgr, p, "edital", hash, k2)]);
    expect(race.filter((x: any) => x.value?.promoted)).toHaveLength(1);
    expect(await issued(p, "edital")).toHaveLength(1);
    const before = await evidence(p);
    const winner = race.map((x: any) => x.value).find((v) => v?.promoted);
    const replays = await Promise.all([k1, k2].map((k) => issue(mgr, p, "edital", hash, k).then((v: any) => v, (e: any) => e.message)));
    expect(replays).toContainEqual({ ...winner, promoted: false, replayed: true });
    expect(await evidence(p)).toEqual(before);

    // A mesma chave com outro conteúdo é conflito; editar a minuta depois não altera a versão emitida.
    const cur = (await w.draftOf(p, "edital"))!.content;
    const edited = `${cur}\n\nNota sintética da automação (MECHANISM_ONLY).\n`;
    await op.procurementProcess.saveReviewableDraft({ processId: p, kind: "edital", content: edited, expectedContentHash: hash, idempotencyKey: w.key("edit") });
    const used = (await w.rows("SELECT idempotency_key k FROM official_document_promotions WHERE organization_id = ? AND process_id = ? AND document_kind = 'edital'", [ORG, p]))[0].k;
    expect((await err(issue(mgr, p, "edital", draftContentHash(edited), used)))?.code).toBe("CONFLICT");
    expect((await err(issue(mgr, p, "edital", hash)))?.code).toBe("CONFLICT");
    expect(await evidence(p)).toEqual(before);
  }, 240_000);

  it("MI-C — ofício trocado durante a emissão: antes da revalidação barra; depois dela a versão sai com o estado revalidado e não muda", async () => {
    const a = await readyEdital();
    __setEmissionHookForTests(async (phase) => { if (phase === "after_preconditions") { __setEmissionHookForTests(null); await ingest(a.p, NEW_TERM); } });
    expect((await err(issue(mgr, a.p, "edital", a.hash)))?.message).toContain("PROPOSAL_SOURCE_SUPERSEDED");
    expect(await issued(a.p, "edital")).toHaveLength(0);

    const b = await readyEdital();
    __setEmissionHookForTests(async (phase) => { if (phase === "after_source_locks") { __setEmissionHookForTests(null); await ingest(b.p, NEW_TERM); } });
    expect(await issue(mgr, b.p, "edital", b.hash)).toMatchObject({ promoted: true });
    const [doc] = await issued(b.p, "edital");
    expect(draftContentHash(doc.content)).toBe(officialHash(doc));
    // A troca vale para a próxima versão: nova emissão a partir da mesma minuta é recusada.
    const cur = (await w.draftOf(b.p, "edital"))!.content;
    const edited = `${cur}\n\nNota sintética da automação (MECHANISM_ONLY).\n`;
    await op.procurementProcess.saveReviewableDraft({ processId: b.p, kind: "edital", content: edited, expectedContentHash: draftContentHash(cur), idempotencyKey: w.key("edit") });
    expect((await err(issue(mgr, b.p, "edital", draftContentHash(edited))))?.message).toContain("PROPOSAL_SOURCE_SUPERSEDED");
    expect(await issued(b.p, "edital")).toEqual([doc]);
  }, 240_000);

  it("MI-D — CNPJ ou sítio antigo inválido: a gravação nova é recusada, a minuta e a exportação funcionam, a emissão é barrada até a correção", async () => {
    const owner = await w.caller("owner");
    const { p, P } = await editalWithIssuedTr();
    await confirmDefaults(p, P);
    const [org] = await w.rows("SELECT cnpj FROM organizations WHERE id = ?", [ORG]);
    const [cfg] = await w.rows("SELECT website FROM documentSettings WHERE organizationId = ?", [ORG]);
    const legacy: Array<[string, { cnpj?: string; website?: string }, string]> = [
      ["CNPJ com dígito errado", { cnpj: "11.222.333/0001-82" }, "instituicao.municipioCnpj"],
      ["sítio sem http(s)", { website: "www.sintetico.exemplo.gov.br" }, "instituicao.municipioSite"],
      ["sítio com https e domínio sem ponto", { website: "https://municipio" }, "instituicao.municipioSite"],
    ];
    const write = async (v: { cnpj?: string; website?: string }) => {
      await w.conn.execute("UPDATE organizations SET cnpj = ? WHERE id = ?", [v.cnpj ?? org.cnpj, ORG]);
      await w.conn.execute("UPDATE documentSettings SET website = ? WHERE organizationId = ?", [v.website ?? cfg.website, ORG]);
    };
    try {
      for (const [label, bad, variable] of legacy) {
        expect((await err(owner.documentSettings.save(bad)))?.code, label).toBe("BAD_REQUEST");
        await write(bad); // cadastro anterior à regra: escrita direta só no banco descartável
        await composeEdital(p, P);
        const draft = (await w.draftOf(p, "edital"))!.content;
        expect(draft, label).not.toContain(bad.website ?? bad.cnpj);
        const row = (await review(p)).rows.find((x: any) => x.key === variable);
        expect(row, label).toMatchObject({ open: true, action: { kind: "corrigir_cadastro", where: expect.stringContaining("Configurações do órgão") } });
        expect((await w.exportDraft(op, p, "edital")).docx, label).toContain("REVISAR");
        // A recusa vem da ORIGEM: o texto a emitir já não tem marcador.
        const refused = await err(issue(mgr, p, "edital", await settleText(p, "edital")));
        expect(refused?.message, label).toContain("TEMPLATE_ISSUANCE_BLOCKED");
        expect(refused?.message, label).toMatch(bad.cnpj ? /CNPJ/ : /sítio|URL http/);
        expect(await issued(p, "edital"), label).toHaveLength(0);
      }
      // Correção pela rota do cadastro ⇒ recompor ⇒ emitir.
      await owner.documentSettings.save({ cnpj: org.cnpj, website: cfg.website, phone: "(44) 0000-0000" });
      await composeEdital(p, P);
      expect(await issue(mgr, p, "edital", await settleText(p, "edital"))).toMatchObject({ promoted: true });
      expect((await issued(p, "edital"))[0].content).toContain(cfg.website);
    } finally {
      await write({});
    }
  }, 240_000);
});
