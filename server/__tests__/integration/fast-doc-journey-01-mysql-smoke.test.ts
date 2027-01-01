/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — a jornada documental pelas ROTAS REAIS (MySQL DESCARTÁVEL, órgãos SINTÉTICOS, IA simulada; nenhuma chamada externa).
 *   DJ-A "sala 2": TR muda ⇒ Edital desatualizado na tela e no arquivo ⇒ atualização pela recomposição existente, sem IA e com a importação desligada
 *   DJ-B concorrência, repetição, papel e órgão
 *   DJ-C quantidades em tabela no ofício: proposta com origem; comparação; registro consciente; nada vindo de cotação
 *   DJ-D Pesquisa de Preços: por que a cotação ficou de fora, preço discrepante, amostra pequena, código interno fora do texto
 *   DJ-E observações de leitura e confirmações de sugestões na linha do tempo
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const STORED = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storageGetBytes: async (key: string) => { const b = STORED.get(key); if (!b) throw new Error(`storage vazio: ${key}`); return b; },
  storagePut: async (key: string, data: Buffer | Uint8Array | string) => { STORED.set(key, Buffer.from(data as any)); return { key, url: `memory://${key}` }; },
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { Document, Packer, Paragraph, Table, TableCell, TableRow } from "docx";
import { setActiveProvider } from "../../_core/ai/providerAdapter";
import { draftContentHash } from "../../domain/generatedDocument";
import { invalidateFlagCache } from "../../services/featureFlagService";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { publishBllModel } from "../helpers/institutionalTemplatesE2eWorld";
import { factAnswers, fakeAssistedAi } from "../helpers/minutaAssistidaAi";
import { DELIVERY_FORM, DELIVERY_PLACE, DELIVERY_TERM, ingestOficio, OFICIO_LINES, oficioDocx, UNIT } from "../helpers/minutaAssistidaFixture";
import { openMinutaWorld, SYNTHETIC_OBJECT, type MinutaWorld } from "../helpers/minutaPrimeiroWorld";

const DB = process.env.DATABASE_URL;
const ORG = 995571;
const ORG_X = 995572;
const WS = { modality: "pregao", form: "eletronico", platform: "bll" } as const;
const SALA_2 = `${DELIVERY_PLACE}, sala 2`;
const ROWS = [["Papel sulfite A4 75 g", "240", "Resma"], ["Caneta esferográfica azul", "600", "Unidade"], ["Grampeador de mesa", "24", "Unidade"]];
const ai = fakeAssistedAi();
let aiCalls = 0;
let w: MinutaWorld;
let op: any, mgr: any, viewer: any;

const err = (p: Promise<unknown>): Promise<{ code: string; message: string } | null> => p.then(() => null, (e: any) => ({ code: e?.code ?? "ERR", message: String(e?.message ?? "") }));
const ingestion = async (on: 0 | 1) => {
  await w.conn.execute("INSERT INTO tenant_feature_flags (organizationId, flagName, enabled, percentage) VALUES (?, 'FF_CANONICAL_INGESTION', ?, 100) ON DUPLICATE KEY UPDATE enabled = ?", [ORG, on, on]);
  invalidateFlagCache("FF_CANONICAL_INGESTION", ORG);
};
const currency = async (c: any, processId: string, kind: string) => (await c.procurementProcess.documentCurrency({ processId })).find((d: any) => d.kind === kind);
const text = async (processId: string, kind: string) => (await w.draftOf(processId, kind))!.content;
const pinOf = async (processId: string) => { const t = await op.procurementProcess.editalTrDraftCandidate({ processId }); return { preliminaryPins: { TR: { documentId: t.documentId, revision: t.revision, contentHash: t.contentHash } } }; };
const editalInput = async (processId: string, key = w.key("edital")) => {
  const cur = await w.draftOf(processId, "edital");
  return { processId, object: SYNTHETIC_OBJECT, ...WS, ...(await pinOf(processId)), ...(cur ? { expectedContentHash: draftContentHash(cur.content) } : {}), idempotencyKey: key };
};
async function ingest(processId: string, bytes: Buffer) {
  const [{ u }] = await w.rows("SELECT userId u FROM organization_members WHERE organizationId = ? AND role = 'operator'", [ORG]);
  await ingestOficio({ org: ORG, userId: u, processId, bytes, format: "docx", stored: STORED, key: w.key("of") });
}
const oficioComTabela = () => Packer.toBuffer(new Document({ sections: [{ children: [
  ...OFICIO_LINES.filter((l) => !/resmas|resmas e/.test(l)).map((t) => new Paragraph(t)),
  new Table({ rows: [["Descrição", "Quantidade", "Unidade"], ...ROWS].map((r) => new TableRow({ children: r.map((t) => new TableCell({ children: [new Paragraph(t)] })) })) }),
] }] }));

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("LICIGOV-FAST-DOC-JOURNEY-01 — jornada documental pelas rotas reais (MySQL descartável, órgãos sintéticos)", () => {
  let p = "";
  beforeAll(async () => {
    w = await openMinutaWorld({ databaseUrl: DB!, tag: "dj1", orgs: [ORG, ORG_X], stored: STORED });
    await publishBllModel(ORG, 1, w.key);
    op = await w.caller("operator"); mgr = await w.caller("manager"); viewer = await w.caller("viewer");
    ai.reset();
    const provider = ai.provider as any;
    setActiveProvider(new Proxy(provider, { get: (t, k) => typeof t[k] === "function" ? (...a: unknown[]) => { aiCalls += 1; return t[k](...a); } : t[k] }));

    // Minuta assistida com o ofício: a importação fica ligada só até aqui.
    await ingestion(1);
    p = await w.scarceProcess();
    await ingest(p, await oficioDocx());
    ai.state.extra = { "processo.secretariaRequisitante": factAnswers.unit, "contratacao.formaFornecimento": factAnswers.deliveryForm, "contratacao.localEntrega": factAnswers.deliveryPlace, "contratacao.prazoExecucao": factAnswers.deliveryTerm };
    await w.compose(op, p, "dfd"); await w.compose(op, p, "etp");
    const set = await op.procurementProcess.proposeDocumentFields({ processId: p, documentKind: "tr", idempotencyKey: w.key("prop") });
    await op.institutionalTemplates.compose.generate({ processId: p, documentKind: "tr", documentType: "tr", scope: {}, title: "TR (sintético)", aiExecutionIds: [set.assistedDraftId] });
    await op.procurementProcess.recordContextProposals({
      processId: p, proposalKey: set.proposalKey, catalogVersion: (await w.view(op, p, "tr")).governed.catalogVersion,
      values: { "processo.secretariaRequisitante": UNIT, "contratacao.formaFornecimento": DELIVERY_FORM, "contratacao.localEntrega": DELIVERY_PLACE, "contratacao.prazoExecucao": DELIVERY_TERM },
    });
    await w.compose(op, p, "tr", "tr", await text(p, "tr"));
    await op.procurementProcess.generateNotice(await editalInput(p));
    await ingestion(0);
  }, 300_000);
  afterAll(async () => {
    setActiveProvider(null);
    if (!w) return;
    for (const t of ["import_document_staging", "import_sessions"]) await w.conn.query(`DELETE FROM ${t} WHERE organizationId IN (${ORG},${ORG_X})`);
    await w.close();
  });

  it("DJ-A — sala 2: aviso na tela e no arquivo, atualização sem IA, nova versão coerente e versões anteriores preservadas", async () => {
    const calls = aiCalls;
    const firstEdital = await text(p, "edital"), firstTr = await text(p, "tr");
    expect(await currency(op, p, "edital")).toMatchObject({ state: "CURRENT", updateFirst: null });
    expect(firstEdital).toContain(DELIVERY_PLACE);
    expect(firstEdital).not.toContain("sala 2");
    expect((await w.exportDraft(op, p, "edital")).pdf).not.toContain("MINUTA DESATUALIZADA");

    // O dado muda na origem: o TR fica desatualizado e o Edital pede o TR primeiro.
    await op.procurementProcess.recordTrStructuredParams({ processId: p, ...WS, values: { "contratacao.localEntrega": SALA_2 } });
    expect((await currency(op, p, "tr")).state).toBe("OUTDATED");
    await w.compose(op, p, "tr", "tr", firstTr);
    expect(await text(p, "tr")).toContain(SALA_2);
    expect((await currency(op, p, "tr")).state).toBe("CURRENT");

    const stale = await currency(op, p, "edital");
    expect(stale).toMatchObject({ state: "OUTDATED", composedByTemplate: true, updateFirst: null, base: { document: "tr", stale: true } });
    expect(stale.base.currentRevision).toBeGreaterThan(stale.base.usedRevision);
    expect(JSON.stringify(stale.changedExcerpts)).toContain("sala 2");
    const old = await w.exportDraft(op, p, "edital");
    for (const body of [old.docx, old.pdf]) { expect(body).toContain("MINUTA DESATUALIZADA"); expect(body).not.toContain("sala 2"); }
    // Ler e exportar não mudam a minuta.
    expect(await text(p, "edital")).toBe(firstEdital);

    await op.procurementProcess.generateNotice(await editalInput(p));
    const next = await text(p, "edital");
    expect(next.split("sala 2").length).toBe(firstEdital.split(DELIVERY_PLACE).length);
    expect(next.split(DELIVERY_PLACE).length).toBe(next.split("sala 2").length);
    expect(await currency(op, p, "edital")).toMatchObject({ state: "CURRENT", changes: [] });
    const fresh = await w.exportDraft(op, p, "edital");
    for (const body of [fresh.docx, fresh.pdf]) { expect(body).toContain("sala 2"); expect(body).not.toContain("MINUTA DESATUALIZADA"); }

    // A versão anterior continua disponível, identificada como anterior.
    const target = (await op.procurementProcess.draftExportTargets({ processId: p })).targets.find((t: any) => t.kind === "edital");
    const previous = target.revisions.find((r: any) => r.contentHash === draftContentHash(firstEdital));
    expect(previous).toMatchObject({ contentAvailable: true });
    expect(previous.revision).toBeLessThan(target.currentRevision);
    await op.procurementProcess.exportDraftSnapshot({ processId: p, kind: "edital", pin: { documentId: target.documentId, revision: previous.revision, contentHash: previous.contentHash }, mode: "INDIVIDUAL", formats: ["docx"] });
    const { extractRawText } = await import("mammoth");
    const historical = (await extractRawText({ buffer: [...STORED].filter(([k]) => k.endsWith(".docx")).at(-1)![1] })).value.replace(/\s+/g, " ");
    expect(historical).toContain("VERSÃO ANTERIOR DA MINUTA");
    expect(historical).not.toContain("sala 2");
    expect(aiCalls).toBe(calls);
    expect(await w.issuedCount()).toBe(0);
  }, 120_000);

  it("DJ-B — pedido com a minuta antiga é recusado, repetição não duplica, leitura é do órgão e atualizar é de quem elabora", async () => {
    await op.procurementProcess.recordTrStructuredParams({ processId: p, ...WS, values: { "contratacao.localEntrega": `${SALA_2}, bloco B` } });
    await w.compose(op, p, "tr", "tr", await text(p, "tr"));
    const stalePin = await editalInput(p);
    const before = await text(p, "edital");
    expect((await err(viewer.procurementProcess.generateNotice(stalePin)))?.code).toBe("FORBIDDEN");
    expect((await currency(viewer, p, "edital")).state).toBe("OUTDATED");
    const other = await w.caller("operator", ORG_X);
    for (const read of ["documentCurrency", "priceResearchReview"]) expect((await err(other.procurementProcess[read]({ processId: p })))?.code).toBe("NOT_FOUND");
    expect((await err(other.procurementProcess.generateNotice(stalePin)))?.code).toMatch(/NOT_FOUND|PRECONDITION_FAILED/);
    expect(await text(p, "edital")).toBe(before);

    const revision = (await currency(op, p, "edital")).revision;
    await Promise.all([err(op.procurementProcess.generateNotice(stalePin)), err(op.procurementProcess.generateNotice({ ...stalePin, idempotencyKey: w.key("edital") }))]);
    // Dois pedidos simultâneos ⇒ uma única versão nova (o segundo perde a comparação ou encontra o mesmo texto).
    expect((await currency(op, p, "edital")).revision).toBe(revision + 1);
    const after = await text(p, "edital");
    expect(after).toContain("bloco B");
    await op.procurementProcess.generateNotice(stalePin).catch(() => undefined);
    expect(await text(p, "edital")).toBe(after);
    // Minuta do TR trocada depois de vista: a base escolhida não é substituída em silêncio.
    await op.procurementProcess.recordTrStructuredParams({ processId: p, ...WS, values: { "contratacao.localEntrega": SALA_2 } });
    const seen = await editalInput(p);
    await w.compose(op, p, "tr", "tr", await text(p, "tr"));
    expect(await err(op.procurementProcess.generateNotice(seen))).not.toBeNull();
    expect(await text(p, "edital")).toBe(after);
  }, 120_000);

  it("DJ-C — quantidades do ofício: origem à vista, registro consciente de gestor e nada de cotação; com a importação desligada nada é lido", async () => {
    await ingestion(1);
    const q = await w.scarceProcess();
    await ingest(q, await oficioComTabela());
    await w.compose(op, q, "dfd");
    const view = (await w.view(op, q, "dfd")).itemsQuantity;
    expect(view).toMatchObject({ status: "NO_ITEMS", recordedText: null, document: { rows: ROWS.map(([description, n, unit]) => ({ description, unit, quantity: Number(n) })), divergent: [] } });
    expect(view.document.fileName).toContain("oficio");
    const { record, text: suggested } = view.document;
    const fields = { ...record.fields, [record.path]: suggested };
    const input = { processId: q, source: "PROCESS" as const, catalogVersion: record.catalogVersion, fields, expectedRevision: record.processRecordRevision, confirm: true as const, idempotencyKey: w.key("qtd") };
    expect((await err(op.institutionalTemplates.governed.recordProcessFields(input)))?.code).toBe("FORBIDDEN");
    expect(await text(q, "dfd")).not.toContain("240 Resma");
    await mgr.institutionalTemplates.governed.recordProcessFields(input);
    expect((await err(mgr.institutionalTemplates.governed.recordProcessFields({ ...input, idempotencyKey: w.key("qtd") })))?.code).toBe("CONFLICT");
    expect((await currency(op, q, "dfd")).state).toBe("OUTDATED");
    await w.compose(op, q, "dfd", "dfd", await text(q, "dfd"));
    expect(await text(q, "dfd")).toContain("240 Resma");

    // Item com quantidade diferente da pedida: a divergência aparece e nenhum valor é trocado.
    const r = await w.scarceProcess();
    await ingest(r, await oficioComTabela());
    await op.procurementItems.createManual({ processId: r, description: ROWS[0][0], unit: ROWS[0][2], plannedQuantity: 200, idempotencyKey: w.key("item") });
    const demand = (await op.procurementItems.workspace({ processId: r })).demand;
    expect(demand.matches).toEqual([expect.objectContaining({ relation: "different", demandQuantity: 240 })]);
    expect(demand.unmatched).toHaveLength(2);
    await ingestion(0);
    expect((await op.procurementItems.workspace({ processId: r })).demand).toBeNull();
  }, 120_000);

  it("DJ-D — Pesquisa: explica o que ficou de fora, aponta discrepância e amostra pequena e não mostra código interno", async () => {
    await ingestion(0);
    const q = await w.scarceProcess();
    await op.procurementProcess.importPriceResearch({ processId: q, source: "colar", text: [
      "Item 1 — Pasta suspensa", "Quantidade: 300", "Fornecedor Fictício Alfa — R$ 3,00", "Fornecedor Fictício Beta — R$ 3,20", "Fornecedor Fictício Gama — R$ 9,90",
      "Item 2 — Grampeador de mesa", "Quantidade: 24", "Fornecedor Fictício Alfa — R$ 30,00", "Fornecedor Fictício Beta — R$ 32,00",
    ].join("\n") });
    const view = await viewer.procurementProcess.priceResearchReview({ processId: q });
    const of = (code: string) => view.notes.filter((n: any) => n.code === code).map((n: any) => n.text).join(" ");
    expect(view).toMatchObject({ registered: 5, listed: 0 });
    expect(of("FORA")).toContain("5 cotações declaradas fictícias ficam fora do quadro");
    expect(of("DISCREPANTE")).toMatch(/Pasta suspensa: R\$ 9,90 .*acima da média/);
    expect(of("POUCAS")).toContain("Grampeador de mesa (2)");
    const rich = await w.richProcess();
    await w.compose(op, rich, "pesquisa_precos");
    const report = await text(rich, "pesquisa_precos");
    expect(report).toContain("aguardando decisão sobre a divulgação do orçamento");
    expect(report).not.toContain("SEM_DECISAO_DIVULGACAO");
  }, 120_000);

  it("DJ-E — declaração e aprovação do modelo não são lidas como ato praticado; sugestões conferidas aparecem na linha do tempo", async () => {
    const tr = await currency(op, p, "tr");
    expect(tr.notes.map((n: any) => n.code)).toContain("ATO_NAO_PRATICADO");
    expect((await w.exportDraft(op, p, "tr")).docx).toContain("ATOS AINDA NÃO PRATICADOS");
    const loaded = await viewer.procurementProcess.loadProcess({ processId: p });
    const orders = loaded.timeline.map((e: any) => e.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));

    await ingestion(1);
    const q = await w.scarceProcess();
    await ingest(q, await oficioDocx());
    await w.compose(op, q, "dfd");
    const set = await mgr.procurementProcess.proposeDocumentFields({ processId: q, documentKind: "dfd", idempotencyKey: w.key("prop") });
    const gov = (await w.view(mgr, q, "dfd")).governed;
    const one = set.proposals.find((x: any) => x.name === "dfd.responsavelNome");
    const field = gov.blockingFields.find((f: any) => f.name === one.name);
    await mgr.institutionalTemplates.governed.recordProcessFields({
      processId: q, source: "PROCESS", catalogVersion: gov.catalogVersion, fields: { ...(gov.currentBySource.PROCESS ?? {}), [field.path]: one.value }, expectedRevision: gov.processRecordRevision, confirm: true,
      aiProposal: { proposalKey: set.proposalKey, accepted: [one.name] }, idempotencyKey: w.key("aceite"),
    });
    await ingestion(0);
    const event = (await viewer.procurementProcess.loadProcess({ processId: q })).timeline.find((e: any) => /sugestão da IA conferida/.test(e.summary));
    expect(event).toMatchObject({ eventType: "decision", actorName: "Sintético manager" });
    expect(event.summary).not.toContain(one.name);
  }, 120_000);
});
