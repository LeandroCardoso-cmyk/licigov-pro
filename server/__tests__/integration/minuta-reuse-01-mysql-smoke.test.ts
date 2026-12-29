/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * MINUTA-REUSE-01 — os critérios de aceitação pelas ROTAS REAIS (MySQL DESCARTÁVEL, órgãos SINTÉTICOS, ingestão real, IA simulada no Provider
 * Adapter; nenhuma chamada externa). As contagens dos critérios 1 e 3 ficam em `unit/minuta-reuse-01-counts.test.ts`, com o mesmo motor.
 *   MR-A unidade requisitante: um registro alcança DFD, ETP, Pesquisa, TR e Edital; correção, conflito, papel e órgão
 *   MR-B CNPJ e sítio: recusa na origem; cadastro antigo inválido não impede a minuta, vira pendência e barra a emissão
 *   MR-C propostas com destino no processo: registro único, repetição sem efeito, fonte trocada derruba só o que perdeu o apoio
 *   MR-D padrões do Perfil: sugestão identificada, uma confirmação, mudança reabre só o afetado, decisão anterior reaproveitada
 *   MR-E revisão consolidada: uma linha por informação, documento emitido fora dela e intacto
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const STORED = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storageGetBytes: async (key: string) => { const b = STORED.get(key); if (!b) throw new Error(`storage vazio: ${key}`); return b; },
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { setActiveProvider } from "../../_core/ai/providerAdapter";
import { draftContentHash } from "../../domain/generatedDocument";
import { invalidateFlagCache } from "../../services/featureFlagService";
import { templateIssuanceHook } from "../../services/institutionalTemplates/integration";
import { completeProfile, fillEditalPreparation, fillTrParams, scenarioValueByName, setBudgetDisclosure, setItemsParticipation, stampTrLineage, type ReuseHarness } from "../helpers/contextReuseHelpers";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { decision, publishBllModel, seedOfficialTr } from "../helpers/institutionalTemplatesE2eWorld";
import { factAnswers, fakeAssistedAi } from "../helpers/minutaAssistidaAi";
import { DELIVERY_FORM, DELIVERY_PLACE, DELIVERY_TERM, ingestOficio, MEMORY, OFICIO_LINES, oficioDocx, UNIT } from "../helpers/minutaAssistidaFixture";
import { openMinutaWorld, SYNTHETIC_OBJECT, type BoundKind, type MinutaWorld } from "../helpers/minutaPrimeiroWorld";

const DB = process.env.DATABASE_URL;
const ORG = 995561;
const ORG_X = 995562;
const WS = { modality: "pregao", form: "eletronico", platform: "bll" } as const;
const KINDS: readonly BoundKind[] = ["dfd", "etp", "pesquisa_precos", "tr"];
const UNIT_VAR = "processo.secretariaRequisitante";
const DEFAULTS = ["julgamento.modoDisputa", "julgamento.parametroExequibilidade", "julgamento.prazoValidadeProposta", "processo.horarioAbertura"];
const ai = fakeAssistedAi();
let w: MinutaWorld;

const err = (p: Promise<unknown>): Promise<{ code: string; message: string } | null> => p.then(() => null, (e: any) => ({ code: e?.code ?? "ERR", message: String(e?.message ?? "") }));
const plain = (s: string) => s.replace(/\s+/g, " ");
const marks = (s: string) => (s.match(/\[REVISAR:/g) ?? []).length;
const facts = (processId: string) => w.rows("SELECT id, path, source_version FROM procurement_context_facts WHERE process_id = ? ORDER BY id", [processId]);
const review = (c: any, processId: string): Promise<any> => c.procurementProcess.processReview({ processId });
const rowOf = (r: any, key: string) => r.rows.find((x: any) => x.key === key);
const text = async (processId: string, kind: string) => (await w.draftOf(processId, kind))!.content;

async function ingest(processId: string, lines: readonly string[] = OFICIO_LINES) {
  const [{ u }] = await w.rows("SELECT userId u FROM organization_members WHERE organizationId = ? AND role = 'operator'", [ORG]);
  await ingestOficio({ org: ORG, userId: u, processId, bytes: await oficioDocx([], lines), format: "docx", stored: STORED, key: w.key("of") });
}
const recompose = async (c: any, processId: string, kind: string) => { const d = await w.draftOf(processId, kind); await w.compose(c, processId, kind, kind, d?.content); };
/**
 * Motivos da recusa pelo MESMO gancho que a promoção oficial usa (a promoção pode recusar antes, por ordem de etapas). O texto vai SEM os marcadores:
 * a recusa tem de vir do dado que falta na origem, não da presença do marcador no texto.
 */
async function issuanceIssues(processId: string, kind: string): Promise<string> {
  const d = (await w.draftOf(processId, kind))!;
  const content = d.content.replace(/\s*\[REVISAR[^\]]*\]/g, "");
  const [{ u }] = await w.rows("SELECT userId u FROM organization_members WHERE organizationId = ? AND role = 'manager'", [ORG]);
  try {
    await templateIssuanceHook().prepare({ organizationId: ORG, processId, draftId: d.id, content, contentHash: draftContentHash(content), actorUserId: u, correlationId: "corr-mr-hook" });
    return "";
  } catch (e: any) { return `${e?.message ?? e} ${JSON.stringify(e?.issues ?? e?.cause?.issues ?? [])}`; }
}
const trPin = async (c: any, processId: string) => { const t = await c.procurementProcess.editalTrDraftCandidate({ processId }); return { preliminaryPins: { TR: { documentId: t.documentId, revision: t.revision, contentHash: t.contentHash } } }; };
async function composeEdital(c: any, processId: string, pins?: object) {
  const cur = await w.draftOf(processId, "edital");
  await c.procurementProcess.generateNotice({ processId, object: SYNTHETIC_OBJECT, ...WS, ...(pins ?? (await trPin(c, processId))), ...(cur ? { expectedContentHash: draftContentHash(cur.content) } : {}), idempotencyKey: w.key("edital") });
}

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("MINUTA-REUSE-01 — critérios pelas rotas reais (MySQL descartável, órgãos sintéticos, IA simulada)", () => {
  beforeAll(async () => {
    w = await openMinutaWorld({ databaseUrl: DB!, tag: "mr1", orgs: [ORG, ORG_X], stored: STORED });
    await publishBllModel(ORG, 1, w.key);
    await w.conn.execute("INSERT INTO tenant_feature_flags (organizationId, flagName, enabled, percentage) VALUES (?, 'FF_CANONICAL_INGESTION', 1, 100) ON DUPLICATE KEY UPDATE enabled = 1", [ORG]);
    invalidateFlagCache("FF_CANONICAL_INGESTION", ORG);
  }, 240_000);
  beforeEach(() => { ai.reset(); setActiveProvider(ai.provider); });
  afterAll(async () => {
    setActiveProvider(null);
    if (!w) return;
    for (const t of ["import_document_staging", "import_sessions"]) await w.conn.query(`DELETE FROM ${t} WHERE organizationId IN (${ORG},${ORG_X})`);
    await w.close();
  });

  it("MR-A — a unidade registrada uma vez depois da criação retira uma ocorrência de cada um dos cinco documentos", async () => {
    const op = await w.caller("operator");
    const p = await w.scarceProcess();
    const all = [...KINDS, "edital"];
    for (const k of KINDS) await w.compose(op, p, k);
    await composeEdital(op, p);
    const before = Object.fromEntries(await Promise.all(all.map(async (k) => [k, marks(await text(p, k))])));
    const line = rowOf(await review(op, p), UNIT_VAR);
    expect(line).toMatchObject({ state: "PENDENCIA", open: true });
    expect(line.documents.map((d: any) => d.kind)).toEqual(all);

    expect(await op.procurementProcess.requestingUnit({ processId: p })).toMatchObject({ value: null, revision: 0, editable: true });
    const done = await op.procurementProcess.recordRequestingUnit({ processId: p, unit: "  Unidade Sintética   de Teste ", expectedRevision: 0 });
    expect(done).toMatchObject({ recorded: true, state: { value: "Unidade Sintética de Teste" } });
    // Repetir não duplica; tela desatualizada não sobrescreve.
    const n = (await facts(p)).length;
    expect((await op.procurementProcess.recordRequestingUnit({ processId: p, unit: "Unidade Sintética de Teste", expectedRevision: 0 })).recorded).toBe(false);
    expect((await facts(p)).length).toBe(n);
    expect((await err(op.procurementProcess.recordRequestingUnit({ processId: p, unit: "Outra Unidade Sintética", expectedRevision: 0 })))?.code).toBe("CONFLICT");

    for (const k of KINDS) await recompose(op, p, k);
    await composeEdital(op, p);
    for (const k of all) {
      const now = await text(p, k);
      expect({ k, removed: before[k] - marks(now) }).toEqual({ k, removed: 1 });
      expect(now).toContain("Unidade Sintética de Teste");
    }
    expect(rowOf(await review(op, p), UNIT_VAR)).toMatchObject({ state: "RECUPERADO", open: false, value: "Unidade Sintética de Teste" });
    // Correção: o valor anterior fica no histórico e vai para a linha do tempo, com autor.
    const st = await op.procurementProcess.requestingUnit({ processId: p });
    await op.procurementProcess.recordRequestingUnit({ processId: p, unit: "Outra Unidade Sintética", expectedRevision: st.revision });
    expect((await facts(p)).length).toBe(n + 1);
    const [ev] = await w.rows("SELECT summary, actor FROM process_timeline WHERE process_id = ? AND summary LIKE 'Unidade requisitante%' ORDER BY event_order DESC, created_at DESC LIMIT 1", [p]);
    expect(ev.summary).toContain("antes: Unidade Sintética de Teste");
    expect(Number(ev.actor)).toBeGreaterThan(0);

    // Papel e órgão, por chamada direta ao servidor.
    expect((await err((await w.caller("viewer")).procurementProcess.recordRequestingUnit({ processId: p, unit: "Unidade X", expectedRevision: 0 })))?.code).toBe("FORBIDDEN");
    const foreign = await w.caller("owner", ORG_X);
    for (const call of [() => foreign.procurementProcess.recordRequestingUnit({ processId: p, unit: "Unidade X", expectedRevision: 0 }), () => foreign.procurementProcess.requestingUnit({ processId: p }), () => review(foreign, p)]) {
      expect((await err(call()))?.code).toBe("NOT_FOUND");
    }
    expect((await facts(p)).length).toBe(n + 1);
  }, 180_000);

  it("MR-B — CNPJ e sítio inválidos são recusados antes de gravar; cadastro antigo inválido não impede minuta nem exportação e barra a emissão", async () => {
    const owner = await w.caller("owner");
    const op = await w.caller("operator");
    const [saved] = await w.rows("SELECT cnpj FROM organizations WHERE id = ?", [ORG]);
    const site = (await w.rows("SELECT website FROM documentSettings WHERE organizationId = ?", [ORG]))[0].website;
    for (const bad of [{ cnpj: "11.222.333/0001-82" }, { website: "www.sintetico.exemplo.gov.br" }]) {
      const e = await err(owner.documentSettings.save(bad));
      expect(e).toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("por exemplo") });
    }
    expect(await err(owner.organizations.update({ cnpj: "11.222.333/0001-82" }))).toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("por exemplo") });
    expect((await w.rows("SELECT cnpj FROM organizations WHERE id = ?", [ORG]))[0].cnpj).toBe(saved.cnpj);

    try {
      // Cadastro anterior à regra (escrita direta só no banco descartável).
      await w.conn.execute("UPDATE organizations SET cnpj = '11.222.333/0001-82' WHERE id = ?", [ORG]);
      await w.conn.execute("UPDATE documentSettings SET website = 'www.sintetico.exemplo.gov.br' WHERE organizationId = ?", [ORG]);
      // Alteração independente continua possível e avisa o que falta corrigir.
      const kept = await owner.documentSettings.save({ cnpj: "11.222.333/0001-82", website: "www.sintetico.exemplo.gov.br", phone: "(44) 1111-1111" });
      expect(kept.legacyIssues.map((i: any) => i.field).sort()).toEqual(["cnpj", "website"]);
      expect(await err(owner.organizations.update({ cnpj: "11.222.333/0001-82", municipio: "Município Sintético" }))).toBeNull();

      const p = await w.scarceProcess();
      await w.compose(op, p, "tr");
      await composeEdital(op, p);
      const edital = await text(p, "edital");
      expect(edital).not.toContain("0001-82");
      const r = await review(op, p);
      for (const v of ["instituicao.municipioCnpj", "instituicao.municipioSite"]) {
        expect(rowOf(r, v)).toMatchObject({ open: true, action: { kind: "corrigir_cadastro", where: expect.stringContaining("Configurações do órgão") } });
      }
      const files = await w.exportDraft(op, p, "edital");
      expect(files.docx).toContain("REVISAR");
      expect(files.pdf).toContain("REVISAR");
      expect(await w.tryIssue(await w.caller("manager"), p, "edital")).not.toBeNull();
      expect(await w.issuedCount()).toBe(0);
      // Com itens, TR oficial (sintético) e o texto sem marcadores, a recusa continua vindo do cadastro.
      const rich = await w.richProcess();
      const tr = await seedOfficialTr(w.conn, { org: ORG, processId: rich } as any);
      await composeEdital(op, rich, { officialPins: { TR: tr } });
      const why = await issuanceIssues(rich, "edital");
      expect(why).toMatch(/CNPJ|cnpj/);
      await w.conn.execute("DELETE FROM official_documents WHERE id = ?", [tr.documentId]);
    } finally {
      await w.conn.execute("UPDATE organizations SET cnpj = ? WHERE id = ?", [saved.cnpj, ORG]);
      await w.conn.execute("UPDATE documentSettings SET website = ? WHERE organizationId = ?", [site, ORG]);
    }
  }, 180_000);

  it("MR-C — proposta conferida vira dado do processo uma vez só e alcança TR e Edital; troca do documento derruba só o que perdeu o apoio", async () => {
    const op = await w.caller("operator");
    const mgr = await w.caller("manager");
    const p = await w.scarceProcess();
    await ingest(p);
    ai.state.extra = {
      [UNIT_VAR]: factAnswers.unit, "contratacao.formaFornecimento": factAnswers.deliveryForm, "contratacao.localEntrega": factAnswers.deliveryPlace, "contratacao.prazoExecucao": factAnswers.deliveryTerm,
      "processo.quadroItensContratacao": factAnswers.quantity,
    };
    const set = await op.procurementProcess.proposeDocumentFields({ processId: p, documentKind: "tr", idempotencyKey: w.key("prop") });
    const values = { [UNIT_VAR]: UNIT, "contratacao.formaFornecimento": DELIVERY_FORM, "contratacao.localEntrega": DELIVERY_PLACE, "contratacao.prazoExecucao": DELIVERY_TERM };
    expect(set.proposals.map((x: any) => x.name)).toEqual(expect.arrayContaining(Object.keys(values)));
    await op.institutionalTemplates.compose.generate({ processId: p, documentKind: "tr", documentType: "tr", scope: {}, title: "tr (sintético)", aiExecutionIds: [set.assistedDraftId] });
    await composeEdital(op, p);
    const calls = ai.state.calls.length;
    const before = { tr: marks(await text(p, "tr")), edital: marks(await text(p, "edital")) };
    const { catalogVersion } = (await w.view(op, p, "tr")).governed;
    const input = { processId: p, proposalKey: set.proposalKey, catalogVersion, values };

    // Papel, órgão, quadro de itens e valor fora do formato: nada é gravado.
    expect((await err((await w.caller("viewer")).procurementProcess.recordContextProposals(input)))?.code).toBe("FORBIDDEN");
    expect((await err((await w.caller("owner", ORG_X)).procurementProcess.recordContextProposals(input)))?.code).toBe("NOT_FOUND");
    expect((await err(op.procurementProcess.recordContextProposals({ ...input, values: { "processo.quadroItensContratacao": "120 resmas" } })))?.code).toBe("BAD_REQUEST");
    expect((await err(op.procurementProcess.recordContextProposals({ ...input, values: { ...values, "contratacao.prazoExecucao": "logo" } })))?.message).toContain("por exemplo 15 dias");
    expect(await facts(p)).toHaveLength(0);

    const [a, b] = await Promise.allSettled([op.procurementProcess.recordContextProposals(input), op.procurementProcess.recordContextProposals(input)]);
    expect([a, b].some((x) => x.status === "fulfilled")).toBe(true);
    expect((await facts(p)).length).toBe(4);
    expect(await op.procurementProcess.recordContextProposals(input)).toEqual({ recorded: [], unchanged: expect.arrayContaining(Object.keys(values)) });
    expect((await err(op.procurementProcess.recordContextProposals({ ...input, values: { "contratacao.localEntrega": "Outro local sintético" } })))?.code).toBe("CONFLICT");
    expect((await facts(p)).length).toBe(4);
    expect(ai.state.calls.length).toBe(calls);

    await recompose(op, p, "tr");
    await composeEdital(op, p);
    expect({ tr: before.tr - marks(await text(p, "tr")), edital: before.edital - marks(await text(p, "edital")) }).toEqual({ tr: 4, edital: 7 });

    // Registro governado feito por gestor(a) sobre a proposta GRAVADA por outra pessoa, sem nova chamada de IA.
    const dfd = await op.procurementProcess.proposeDocumentFields({ processId: p, documentKind: "dfd", idempotencyKey: w.key("prop-dfd") });
    await op.institutionalTemplates.compose.generate({ processId: p, documentKind: "dfd", documentType: "dfd", scope: {}, title: "dfd (sintético)", aiExecutionIds: [dfd.assistedDraftId] });
    const stored = await mgr.procurementProcess.assistedProposals({ processId: p, executionId: dfd.assistedDraftId });
    const view = (await w.view(mgr, p, "dfd")).governed;
    const act = {
      processId: p, source: "PROCESS", catalogVersion: view.catalogVersion, fields: { ...view.currentBySource.PROCESS, "dfd.baseEstimativaQuantidade": MEMORY }, expectedRevision: view.processRecordRevision,
      confirm: true, aiProposal: { proposalKey: stored.proposalKey, accepted: ["dfd.baseEstimativaQuantidade"] }, idempotencyKey: w.key("rec"),
    };
    expect((await err(op.institutionalTemplates.governed.recordProcessFields(act)))?.code).toBe("FORBIDDEN");
    await mgr.institutionalTemplates.governed.recordProcessFields(act);
    expect((await mgr.institutionalTemplates.governed.recordProcessFields(act)).replayed).toBe(true);
    await recompose(op, p, "dfd");
    const settled = await review(op, p);
    expect(settled.rows.filter((r: any) => r.action?.kind === "conferir_fonte")).toEqual([]);

    // Documento novo sem o prazo original: só a conferência do prazo e o que estava na MESMA frase caem; valores e demais registros ficam.
    await ingest(p, OFICIO_LINES.map((l) => l.replace(DELIVERY_TERM, "20 dias")));
    const after = await review(op, p);
    const dropped = after.rows.filter((r: any) => r.action?.kind === "conferir_fonte").map((r: any) => r.key).sort();
    expect(dropped).toEqual(["contratacao.formaFornecimento", "contratacao.localEntrega", "contratacao.prazoExecucao"]);
    expect(rowOf(after, UNIT_VAR)).toMatchObject({ open: false, value: UNIT });
    expect(rowOf(after, "dfd.baseEstimativaQuantidade")).toMatchObject({ open: false });
    expect((await facts(p)).length).toBe(4);
    expect(await issuanceIssues(p, "tr")).toContain("PROPOSAL_SOURCE_SUPERSEDED");
    // O dado do TR é lido pelo catálogo que a própria linha informa (o do DFD não o conhece).
    const keep = { processId: p, catalogVersion: rowOf(after, dropped[0]).action.catalogVersion, names: dropped, expectedRevision: after.processRecordRevision, confirm: true, idempotencyKey: w.key("keep") };
    expect((await err(op.institutionalTemplates.governed.keepAfterSourceChange(keep)))?.code).toBe("FORBIDDEN");
    expect((await mgr.institutionalTemplates.governed.keepAfterSourceChange(keep)).kept).toBe(3);
    expect((await mgr.institutionalTemplates.governed.keepAfterSourceChange({ ...keep, idempotencyKey: w.key("keep2") })).kept).toBe(0);
    expect((await review(op, p)).rows.filter((r: any) => r.action?.kind === "conferir_fonte")).toEqual([]);
    expect(await text(p, "tr")).toContain("15");
  }, 240_000);

  it("MR-D/E — padrões do Perfil: sugestão, uma confirmação para todos, reabertura pontual, decisão anterior reaproveitada; documento emitido intacto", async () => {
    const op = await w.caller("operator");
    const mgr = await w.caller("manager");
    const p = await w.richProcess();
    const h: ReuseHarness = { org: ORG, proc: () => op.procurementProcess, tpl: () => mgr.institutionalTemplates, ws: WS, processId: p, key: w.key };
    const defaults = Object.fromEntries(DEFAULTS.map((n) => [n, scenarioValueByName(n)]));
    await completeProfile(h, { defaults });
    await fillTrParams(h, {}, ["processo.objetoCompleto"]);
    await w.compose(op, p, "tr");
    await setBudgetDisclosure(h);
    await setItemsParticipation(h);
    // TR oficial SINTÉTICO, semeado direto no banco descartável: assim a única pendência do Edital são os padrões.
    const tr = await seedOfficialTr(w.conn, { org: ORG, processId: p } as any, 1, "TERMO DE REFERÊNCIA — conteúdo sintético", { object: SYNTHETIC_OBJECT });
    await stampTrLineage(w.conn, h, tr.documentId);
    const P = { officialPins: { TR: tr } };
    await fillEditalPreparation(h, P);
    const state = async (): Promise<any> => op.procurementProcess.editalTemplatePreparation({ processId: p, ...WS, ...P });
    const suggested = (s: any): string[] => s.sections.flatMap((x: any) => x.fields.filter((f: any) => f.status === "ORG_DEFAULT").map((f: any) => f.name)).sort();
    const s1 = await state();
    expect(suggested(s1)).toEqual(DEFAULTS);

    // Sem confirmação: minuta elaborável e exportável, valores identificados como sugestão; emissão recusada no servidor.
    await composeEdital(op, p, P);
    const draft1 = await text(p, "edital");
    const r1 = await review(op, p);
    for (const n of DEFAULTS) expect(rowOf(r1, n)).toMatchObject({ open: true, state: "RECUPERADO", origin: "Perfil de Licitações do órgão", action: { kind: "confirmar_perfil" } });
    expect((await w.exportDraft(op, p, "edital")).docx).toContain("REVISAR");
    expect(await w.tryIssue(mgr, p, "edital")).not.toBeNull();
    const why = await issuanceIssues(p, "edital");
    for (const name of DEFAULTS) expect(why).toContain(`.${name.split(".")[1]})`);
    expect(why.match(/obrigatório ausente/g)).toHaveLength(DEFAULTS.length);

    const profile = await op.procurementProcess.licitacoesProfile({ processId: p, ...WS });
    const input = {
      processId: p, catalogVersion: s1.catalogVersion, profileRevision: profile.revision, expectedRevision: s1.revisions.process, values: defaults, rejected: [], ...WS, ...P,
      confirm: true, idempotencyKey: w.key("def"), decision: decision(),
    };
    const confirm = (c: any, over: object = {}) => c.institutionalTemplates.governed.confirmProfileDefaults({ ...input, idempotencyKey: w.key("def"), ...over });
    // Alçada, órgão, ausência de confirmação expressa, lista incompleta e Perfil visto desatualizado.
    expect((await err(confirm(op)))?.code).toBe("FORBIDDEN");
    expect(await err(confirm(await w.caller("owner", ORG_X)))).not.toBeNull();
    expect(await err(confirm(mgr, { confirm: false }))).not.toBeNull();
    expect((await err(confirm(mgr, { values: { [DEFAULTS[0]]: defaults[DEFAULTS[0]] } })))?.message).toContain("mudaram");
    expect((await err(confirm(mgr, { profileRevision: profile.revision + 1 })))?.message).toContain("Perfil de Licitações mudou");
    expect(suggested(await state())).toEqual(DEFAULTS);

    const done = await mgr.institutionalTemplates.governed.confirmProfileDefaults(input);
    expect(done).toMatchObject({ recorded: true, rejected: [], adjusted: [] });
    expect([...done.confirmed].sort()).toEqual(DEFAULTS);
    const count = async () => Number((await w.rows("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_id = ?", [ORG, p]))[0].n);
    const n = await count();
    expect((await confirm(mgr)).recorded).toBe(false);
    expect(await count()).toBe(n);
    expect(suggested(await state())).toEqual([]);
    await composeEdital(op, p, P);
    const draft2 = await text(p, "edital");
    expect(marks(draft1) - marks(draft2)).toBeGreaterThanOrEqual(DEFAULTS.length);
    const r2 = await review(op, p);
    for (const name of DEFAULTS) expect(rowOf(r2, name)?.open ?? false).toBe(false);
    const still = await issuanceIssues(p, "edital");
    for (const name of DEFAULTS) expect(still).not.toContain(`.${name.split(".")[1]})`);

    // O Perfil muda UM padrão: só ele volta a ser sugestão neste processo.
    const cur = await op.procurementProcess.licitacoesProfile({ processId: p, ...WS });
    await mgr.institutionalTemplates.governed.recordLicitacoesProfile({ confirm: true, idempotencyKey: w.key("prof2"), decision: decision(), expectedRevision: cur.revision, catalogVersion: cur.catalogVersion, defaults: { ...defaults, "processo.horarioAbertura": "10:30" } });
    const s3 = await state();
    expect(suggested(s3)).toEqual(["processo.horarioAbertura"]);
    const profile3 = await op.procurementProcess.licitacoesProfile({ processId: p, ...WS });
    // Ajuste pela pessoa: vale como decisão do processo e não depende mais do Perfil.
    const adj = await confirm(mgr, { profileRevision: profile3.revision, expectedRevision: s3.revisions.process, values: { "processo.horarioAbertura": "14:00" } });
    expect(adj).toMatchObject({ recorded: true, adjusted: ["processo.horarioAbertura"], confirmed: [] });
    expect(suggested(await state())).toEqual([]);

    // Outro processo que JÁ decidiu um dos parâmetros: o valor dele é reaproveitado e não é perguntado de novo.
    const q = await w.richProcess();
    await w.compose(op, q, "tr");
    const Q = await trPin(op, q);
    const sq = async (): Promise<any> => op.procurementProcess.editalTemplatePreparation({ processId: q, ...WS, ...Q });
    const s4 = await sq();
    const section = s4.sections.find((x: any) => x.fields.some((f: any) => f.name === "processo.horarioAbertura"));
    const field = section.fields.find((f: any) => f.name === "processo.horarioAbertura");
    await mgr.institutionalTemplates.governed.recordCertameConfig({ confirm: true, idempotencyKey: w.key("own"), decision: decision(), expectedRevision: s4.revisions.process, catalogVersion: s4.catalogVersion, processId: q, source: section.source, fields: { [field.path]: "15:45" } });
    const s5 = await sq();
    expect(suggested(s5)).toEqual(DEFAULTS.filter((n) => n !== "processo.horarioAbertura"));
    // Recusa de um padrão junto com a confirmação dos demais: o recusado fica pendente, sem sugestão, até o Perfil mudar.
    const off = "julgamento.parametroExequibilidade";
    const prof5 = await op.procurementProcess.licitacoesProfile({ processId: q, ...WS });
    const kept = Object.fromEntries(suggested(s5).filter((n) => n !== off).map((n) => [n, defaults[n]]));
    const act = { processId: q, catalogVersion: s5.catalogVersion, profileRevision: prof5.revision, expectedRevision: s5.revisions.process, values: kept, rejected: [off], ...WS, ...Q, confirm: true, idempotencyKey: w.key("rej") };
    expect(await mgr.institutionalTemplates.governed.confirmProfileDefaults(act)).toMatchObject({ recorded: true, rejected: [off] });
    const s6 = await sq();
    expect(suggested(s6)).toEqual([]);
    expect(s6.sections.flatMap((x: any) => x.fields).find((f: any) => f.name === off).status).toBe("PENDING");
    await composeEdital(op, q, Q);
    expect(await text(q, "edital")).not.toContain(String(defaults[off]));
    await mgr.institutionalTemplates.governed.recordLicitacoesProfile({ confirm: true, idempotencyKey: w.key("prof3"), decision: decision(), expectedRevision: prof5.revision, catalogVersion: prof5.catalogVersion, defaults: { ...defaults, "processo.horarioAbertura": "10:30", [off]: "Critério sintético alterado no Perfil" } });
    expect(suggested(await sq())).toEqual([off]);
  }, 240_000);

  it("MR-F — Contratação Direta: registrar proposta não cria conferência que a Direta não teria onde resolver", async () => {
    const op = await w.caller("operator");
    const mgr = await w.caller("manager");
    const d = await w.scarceDirect();
    await ingest(d);
    const own = await mgr.procurementProcess.proposeDocumentFields({ processId: d, documentKind: "dfd", subjectKind: "direta", idempotencyKey: w.key("dir") });
    const { governed } = await w.view(mgr, d, "dfd", { subjectKind: "direta" });
    await mgr.institutionalTemplates.governed.recordProcessFields({
      processId: d, source: "PROCESS", catalogVersion: governed.catalogVersion, fields: { ...governed.currentBySource.PROCESS, "dfd.baseEstimativaQuantidade": MEMORY }, expectedRevision: governed.processRecordRevision,
      confirm: true, aiProposal: { proposalKey: own.proposalKey, accepted: ["dfd.baseEstimativaQuantidade"] }, idempotencyKey: w.key("dir-rec"),
    });
    await w.compose(op, d, "dfd");
    expect((await w.draftOf(d, "dfd"))!.content).toContain(MEMORY);
    await ingest(d, OFICIO_LINES.filter((l) => !l.includes(MEMORY)));
    expect(await issuanceIssues(d, "dfd")).not.toContain("PROPOSAL_SOURCE_SUPERSEDED");
  }, 120_000);

  it("MR-E — documento emitido sai da revisão e não muda quando a unidade é corrigida", async () => {
    const op = await w.caller("operator");
    const p = await w.scarceProcess();
    await w.compose(op, p, "dfd");
    const content = await text(p, "dfd");
    await w.conn.execute(
      `INSERT INTO official_documents (id, tenant_id, business_domain, document_type, origin, title, version, status, content, lineage_id, replay_hash, storage_key, mime_type, size_bytes, content_hash)
       VALUES (?, ?, 'processo_licitatorio', 'dfd', ?, 'DFD sintético', 1, 'emitido', ?, ?, ?, '', '', 0, '')`,
      [`of${p}`.slice(0, 20), ORG, p, content, `ln${p}`.slice(0, 20), `rh-${p}`],
    );
    const [issued] = await w.rows("SELECT content, version, updated_at FROM official_documents WHERE tenant_id = ? AND origin = ?", [ORG, p]);
    const st = await review(op, p);
    expect(st.documents.find((d: any) => d.kind === "dfd").status).toBe("EMITIDO");
    expect(st.rows.every((r: any) => r.documents.every((d: any) => d.kind !== "dfd"))).toBe(true);
    await op.procurementProcess.recordRequestingUnit({ processId: p, unit: "Unidade Sintética Posterior", expectedRevision: 0 });
    const [doc] = await w.rows("SELECT content, version, updated_at FROM official_documents WHERE tenant_id = ? AND origin = ?", [ORG, p]);
    expect(doc.content).toBe(content);
    expect(doc).toEqual(issued);
    expect(plain(doc.content)).not.toContain("Unidade Sintética Posterior");
    await w.conn.execute("DELETE FROM official_documents WHERE tenant_id = ? AND origin = ?", [ORG, p]);
  }, 120_000);
});
