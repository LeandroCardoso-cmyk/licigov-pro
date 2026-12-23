/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * DFD-ITEMS-CONTEXT-REUSE-01 — quantidade e unidade do DFD reaproveitadas dos ITENS DA CONTRATAÇÃO (MySQL REAL DESCARTÁVEL, tenant
 * SINTÉTICO, rotas reais do produto: itens manuais, DFD assistido, captura governada, composição pelo modelo).
 *   DI-A  dois itens de unidades diferentes / um item: cada um com a sua quantidade e unidade, sem soma; memória de cálculo segue pendente
 *   DI-B  sem item cadastrado: tabela digitada no corpo do DFD nunca vira item nem quantidade; o campo segue oferecido à pessoa
 *   DI-C  quantidade ausente, itens repetidos, alteração (quantidade e unidade), retirada: obsolescência visível, minuta nunca muda sozinha
 *   DI-D  valor já declarado por pessoa prevalece e a divergência aparece; usar os itens é ação explícita (gestor, CAS, idempotente); tenant/RBAC
 *   DI-E  DFD assistido: itens cadastrados depois entram por ação explícita; mudança de unidade é apontada; edição humana preservada
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (valores sintéticos de teste; nenhuma revisão humana, ato de órgão ou aprovação jurídica).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";
import { draftContentHash } from "../../domain/generatedDocument";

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
import { cleanupOrgs, decision, setFlag, syntheticCnpj } from "../helpers/institutionalTemplatesE2eWorld";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 998871;
const ORG_X = 998872;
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
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `di-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `codi-di-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética DI ${label}`, `di-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética DI ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`di-${org}-${role}-${RUN}`, `Sintético ${role}`, `di-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
const neutral = decision({ decidedByName: "Ator sintético de teste", decidedByRole: "Perfil sintético", basisReference: "Execução sintética de teste (MECHANISM_ONLY)", reason: "Adoção de modelo em teste automatizado — não é ato de órgão real nem aprovação jurídica." });

/** Valor digitado por tipo — o que uma pessoa informaria (sintético, rotulado; nada vem de default do sistema). */
const typed = (f: { name: string; type: string; enumValues?: readonly string[] }): string => {
  if (f.name === "processo.naturezaObjeto") return "bem comum";
  if (f.name === "dfd.numeroDocumento") return "DI-77";
  if (f.type === "boolean") return "true";
  if (f.type === "enum") return f.enumValues![0];
  if (f.type === "date") return "2026-12-31";
  if (f.type === "integer" || f.type === "number") return "5";
  return `Informado em teste: ${f.name}`;
};

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("DFD-ITEMS-CONTEXT-REUSE-01 — itens da contratação no DFD (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, [ORG, ORG_X]);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await rows("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'"))[0].n === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "di-synthetic" });
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const pv: any = await mgr.institutionalTemplates.derivation.adoptionPreview({ modelKeys: BATCH_KEYS, effects: { makeAvailable: true, bind: true } } as any);
    await mgr.institutionalTemplates.derivation.adoptCoordinated({ modelKeys: BATCH_KEYS, effects: { makeAvailable: true, bind: true }, expectedDigest: pv.digest, confirm: true, idempotencyKey: `di-adopt-${RUN}`, decision: neutral } as any);
  }, 240_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, [ORG, ORG_X]);
    await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'di-synthetic'").catch(() => undefined);
    await conn.end();
  });

  const QTY = "dfd.quantidadePreliminar";
  let n = 0;
  const key = (t: string) => `di-${t}-${RUN}-${++n}`;
  const newProcess = async (c: any, org = ORG): Promise<string> => {
    const { process } = await c.procurementProcess.createProcess({ processNumber: `DI-${org}-${RUN}-${++n}`, object: "Aquisição sintética de material de expediente", startOption: "criar_dfd", requestingUnit: "Secretaria Sintética" } as any);
    return process.id;
  };
  const addItem = async (c: any, processId: string, description: string, unit: string, plannedQuantity?: string): Promise<string> =>
    (await c.procurementItems.createManual({ processId, description, unit, ...(plannedQuantity ? { plannedQuantity } : {}), idempotencyKey: key("item") } as any)).itemId;
  const revOf = async (id: string) => Number((await rows("SELECT revision FROM procurement_items WHERE id = ?", [id]))[0].revision);
  const view = async (c: any, processId: string): Promise<any> => c.procurementProcess.boundTemplateComposition({ processId, documentKind: "dfd" } as any);
  const offered = (v: any): string[] => (v.governed?.blockingFields ?? []).map((f: any) => f.name);
  const draft = async (processId: string) => (await rows<{ content: string }>("SELECT content FROM generated_documents WHERE process_id = ? AND kind = 'dfd'", [processId]))[0]?.content;
  const compose = (c: any, processId: string, current?: string) => c.institutionalTemplates.compose.generate({
    processId, documentKind: "dfd", documentType: "dfd", scope: {}, title: "DFD (sintético)", ...(current ? { recompose: { expectedContentHash: draftContentHash(current) } } : {}),
  } as any) as Promise<any>;
  /** O que a tela faz com os campos oferecidos (função da UI + rota existente), exceto os de `skip`. */
  const capture = async (c: any, processId: string, skip: string[] = [], only?: Record<string, string>) => {
    for (let round = 0; round < 4; round++) {
      const v = await view(c, processId);
      const fields = (v.governed?.blockingFields ?? []).filter((f: any) => !skip.includes(f.name) && (!only || f.name in only));
      if (!fields.length) return;
      let rev = v.governed.processRecordRevision as number;
      for (const w of blockingFieldWrites(fields, Object.fromEntries(fields.map((f: any) => [f.name, only?.[f.name] ?? typed(f)])), v.governed.currentBySource)) {
        await c.institutionalTemplates.governed.recordProcessFields({ processId, source: w.source, catalogVersion: v.governed.catalogVersion, fields: w.fields, expectedRevision: rev++, confirm: true, idempotencyKey: key("cap") } as any);
      }
      if (only) return;
    }
  };
  const PAPEL = "Papel sulfite A4 75g", CANETA = "Caneta esferográfica azul";
  const TWO = `1) ${PAPEL}: 120 resma; 2) ${CANETA}: 300 un`;

  it("DI-A — itens cadastrados alimentam o item 4 do DFD pelo modelo: por item, sem soma, sem pedir de novo; memória de cálculo pendente", async () => {
    const op = await caller(U[`${ORG}:operator`], ORG);
    const p = await newProcess(op);
    await addItem(op, p, PAPEL, "resma", "120");
    await addItem(op, p, CANETA, "un", "300");
    const v = await view(op, p);
    expect(offered(v)).not.toContain(QTY);
    expect(offered(v)).toContain("dfd.baseEstimativaQuantidade");
    expect(v.itemsQuantity).toMatchObject({ status: "REUSED", itemsText: TWO, draftOutdated: false });
    await compose(op, p);
    const text = (await draft(p))!;
    expect(text).toContain(`A quantidade preliminarmente estimada é a seguinte: ${TWO}.`);
    expect(text).not.toMatch(/\b420\b/);
    expect(text).toMatch(/Base da estimativa\.\*{0,2} \[REVISAR: [^\]]*Base da estimativa/);
    expect(text).not.toMatch(/ALFA-|BETA-|Trecho sintético|<b>/);
    expect((await compose(op, p, text)).replayed).toBe(true);
    expect(await draft(p)).toBe(text);
    // `official_documents` também registra a minuta (status `gerado`); nada além disso foi produzido.
    expect((await rows("SELECT DISTINCT status FROM official_documents WHERE tenant_id = ?", [ORG])).map((r: any) => r.status)).toEqual(["gerado"]);
    // um item só: sem numeração
    const one = await newProcess(op);
    await addItem(op, one, PAPEL, "resma", "1200,5");
    await compose(op, one);
    expect(await draft(one)).toContain(`é a seguinte: ${PAPEL}: 1.200,5 resma.`);
  }, 240_000);

  it("DI-B — nenhum item cadastrado: tabela no corpo do DFD não vira item nem quantidade; o campo continua oferecido", async () => {
    const op = await caller(U[`${ORG}:operator`], ORG);
    const p = await newProcess(op);
    await op.procurementProcess.generateDFD({ processId: p, idempotencyKey: key("gen") } as any);
    const base = (await draft(p))!;
    expect(base).toContain("Quantidade estimada: [preencher] · Unidade: [preencher]");
    const edited = `${base}\n\n| Item | Descrição | Qtd. |\n| --- | --- | --- |\n| 1 | Papel sulfite A4 (resma) | 120 |\n| 2 | Caneta azul — ponta média | 300 |\n`;
    await op.procurementProcess.saveDFD({ processId: p, content: edited, expectedContentHash: draftContentHash(base), idempotencyKey: key("save") } as any);
    expect(Number((await rows("SELECT COUNT(*) n FROM procurement_items WHERE process_id = ?", [p]))[0].n)).toBe(0);
    const v = await view(op, p);
    expect(offered(v)).toContain(QTY);
    expect(v.itemsQuantity).toMatchObject({ status: "NO_ITEMS", itemsText: null });
    expect(await draft(p)).toBe(edited);
  }, 240_000);

  it("DI-C — item incompleto não é zerado nem omitido; alteração e retirada deixam a minuta desatualizada até a pessoa recompor", async () => {
    const op = await caller(U[`${ORG}:operator`], ORG);
    const p = await newProcess(op);
    const papel = await addItem(op, p, PAPEL, "resma", "120");
    const caneta = await addItem(op, p, CANETA, "un");
    const v0 = await view(op, p);
    expect(offered(v0)).toContain(QTY);
    expect(v0.itemsQuantity).toMatchObject({ status: "INCOMPLETE", itemsText: null, incomplete: [CANETA], itemCount: 2 });
    expect(v0.canCompose).toBe(true);
    await compose(op, p);
    const gap = (await draft(p))!;
    expect(gap).toMatch(/é a seguinte: \[REVISAR: Quantidade preliminar/);
    // completar o item na origem resolve o DFD, sem redigitar
    await op.procurementItems.setQuantities({ processId: p, idempotencyKey: key("q"), changes: [{ itemId: caneta, expectedRevision: await revOf(caneta), mode: "informed", quantity: "300" }] } as any);
    expect((await view(op, p)).itemsQuantity).toMatchObject({ status: "REUSED", itemsText: TWO, draftOutdated: true });
    expect(await draft(p)).toBe(gap);
    await compose(op, p, gap);
    const full = (await draft(p))!;
    expect(full).toContain(TWO);
    // descrição repetida: cada item aparece, nada é somado
    const dup = await addItem(op, p, PAPEL, "resma", "10");
    expect((await view(op, p)).itemsQuantity.itemsText).toBe(`${TWO}; 3) ${PAPEL}: 10 resma`);
    await op.procurementItems.withdrawItem({ processId: p, itemId: dup, expectedRevision: await revOf(dup), reason: "Item repetido (teste sintético)", idempotencyKey: key("w") } as any);
    expect((await view(op, p)).itemsQuantity).toMatchObject({ itemsText: TWO, draftOutdated: false });
    // só retirar o último item: o texto novo é um trecho do antigo, e a minuta é apontada como desatualizada mesmo assim
    const grampo = await addItem(op, p, "Grampeador", "un", "5");
    await compose(op, p, full);
    const three = (await draft(p))!;
    await op.procurementItems.withdrawItem({ processId: p, itemId: grampo, expectedRevision: await revOf(grampo), reason: "Fora da necessidade (teste sintético)", idempotencyKey: key("w") } as any);
    expect(three).toContain(TWO);
    expect((await view(op, p)).itemsQuantity).toMatchObject({ status: "REUSED", itemsText: TWO, draftOutdated: true });
    await compose(op, p, three);
    expect(await draft(p)).toBe(full);
    // unidade alterada + item retirado
    await op.procurementItems.updateItem({ processId: p, itemId: papel, expectedRevision: await revOf(papel), unit: "caixa", idempotencyKey: key("u") } as any);
    await op.procurementItems.withdrawItem({ processId: p, itemId: caneta, expectedRevision: await revOf(caneta), reason: "Fora da necessidade (teste sintético)", idempotencyKey: key("w") } as any);
    const v1 = await view(op, p);
    expect(v1.itemsQuantity).toMatchObject({ status: "REUSED", itemsText: `${PAPEL}: 120 caixa`, draftOutdated: true });
    expect(v1.review.status).not.toBe("VALID");
    expect(await draft(p)).toBe(full);
    // CAS: recompor sobre versão velha é recusado
    expect(await err(compose(op, p, gap))).not.toBeNull();
    await compose(op, p, full);
    expect(await draft(p)).toContain(`${PAPEL}: 120 caixa.`);
  }, 240_000);

  it("DI-D — valor declarado por pessoa prevalece; divergência indicada; usar os itens é ação explícita de gestor; tenant isolado", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const op = await caller(U[`${ORG}:operator`], ORG);
    const p = await newProcess(op);
    await capture(mgr, p, [], { [QTY]: "100 resmas de papel (declarado)", "dfd.baseEstimativaQuantidade": "Consumo médio do exercício anterior (sintético)" });
    await addItem(op, p, PAPEL, "resma", "120");
    await addItem(op, p, CANETA, "un", "300");
    const v = await view(mgr, p);
    expect(v.itemsQuantity).toMatchObject({ status: "RECORDED_DIFFERENT", itemsText: TWO, recordedText: "100 resmas de papel (declarado)" });
    await compose(mgr, p);
    const before = (await draft(p))!;
    expect(before).toContain("100 resmas de papel (declarado).");
    expect(before).not.toContain(TWO);
    // a ação da tela: regrava a seção sem o valor digitado (os demais valores seguem), pela rota existente
    const rel = v.itemsQuantity.useItems;
    expect(rel.fields).toEqual({ "dfd.baseEstimativaQuantidade": "Consumo médio do exercício anterior (sintético)" });
    const k = key("use");
    const act = (c: any, idem = k) => c.institutionalTemplates.governed.recordProcessFields({ processId: p, source: "PROCESS", catalogVersion: rel.catalogVersion, fields: rel.fields, expectedRevision: rel.processRecordRevision, confirm: true, idempotencyKey: idem } as any);
    expect((await err(act(op)))?.code).toBe("FORBIDDEN");
    const x = await caller(U[`${ORG_X}:manager`], ORG_X);
    expect((await err(act(x)))?.code).toBe("NOT_FOUND");
    expect((await err(view(x, p)))?.code).toBe("NOT_FOUND");
    await act(mgr);
    expect((await act(mgr)).replayed).toBe(true);
    expect((await err(act(mgr, key("stale"))))?.code).toBe("CONFLICT");
    const v2 = await view(mgr, p);
    expect(v2.itemsQuantity).toMatchObject({ status: "REUSED", itemsText: TWO, draftOutdated: true });
    expect(await draft(p)).toBe(before);
    await compose(mgr, p, before);
    const after = (await draft(p))!;
    expect(after).toContain(TWO);
    expect(after).toContain("Consumo médio do exercício anterior (sintético)");
    // edição humana na minuta: recompor sem confirmação é recusado e nada se perde
    const human = after.replace(TWO, `${TWO} (conforme levantamento)`);
    await op.procurementProcess.saveDFD({ processId: p, content: human, expectedContentHash: draftContentHash(after), idempotencyKey: key("save") } as any);
    await addItem(op, p, "Grampeador", "un", "5");
    expect(await err(compose(mgr, p, human))).not.toBeNull();
    expect(await draft(p)).toBe(human);
    // outro órgão: itens próprios nunca se misturam
    const px = await newProcess(x, ORG_X);
    expect((await view(x, px)).itemsQuantity?.itemsText ?? null).toBeNull();
  }, 240_000);

  it("DI-E — DFD assistido: itens cadastrados depois entram por ação explícita; unidade alterada é apontada; edição humana preservada", async () => {
    const op = await caller(U[`${ORG}:operator`], ORG);
    const p = await newProcess(op);
    await op.procurementProcess.generateDFD({ processId: p, idempotencyKey: key("gen") } as any);
    const papel = await addItem(op, p, PAPEL, "resma", "120");
    const caneta = await addItem(op, p, CANETA, "un", "300");
    const state = async (k: string) => (await op.procurementProcess.dfdAssistState({ processId: p } as any)).fields.find((f: any) => f.key === k) as any;
    const apply = async (k: string) => op.procurementProcess.reconcileDFDField({ processId: p, fieldKey: k, expectedContentHash: draftContentHash((await draft(p))!), idempotencyKey: key("rec") } as any);
    expect((await state(`item:${papel}`)).state).toBe("available");
    await apply(`item:${papel}`);
    await apply(`item:${caneta}`);
    const s4 = (await draft(p))!.split("## 4.")[1].split("## 5.")[0];
    expect(s4).toContain(`| 1 | ${PAPEL} | resma | 120 |\n| 2 | ${CANETA} | un | 300 |\n\nMemória de cálculo/critério da estimativa: [preencher]`);
    expect(s4).not.toContain("Quantidade estimada:");
    // só a unidade muda na origem: o par quantidade + unidade é apontado e atualizado junto, por ação explícita
    await op.procurementItems.updateItem({ processId: p, itemId: caneta, expectedRevision: await revOf(caneta), unit: "caixa", idempotencyKey: key("u") } as any);
    expect(await state(`item:${caneta}`)).toMatchObject({ state: "conflict", documentValue: "300 un", contextValue: "300 caixa", origin: null, reconcilable: true });
    await op.procurementItems.setQuantities({ processId: p, idempotencyKey: key("q"), changes: [{ itemId: caneta, expectedRevision: await revOf(caneta), mode: "informed", quantity: "30" }] } as any);
    expect(await draft(p)).toContain(`| 2 | ${CANETA} | un | 300 |`);
    await apply(`item:${caneta}`);
    expect(await draft(p)).toContain(`| 2 | ${CANETA} | caixa | 30 |`);
    expect(await state(`item:${caneta}`)).toMatchObject({ state: "prefilled", documentValue: "30" });
    // unidade escrita por pessoa no DFD: fica no documento, com a divergência visível, até a pessoa escolher a origem
    const cur = (await draft(p))!;
    const human = cur.replace(`${PAPEL} | resma |`, `${PAPEL} | pacote |`);
    await op.procurementProcess.saveDFD({ processId: p, content: human, expectedContentHash: draftContentHash(cur), idempotencyKey: key("save") } as any);
    expect(await state(`item:${papel}`)).toMatchObject({ state: "conflict", documentValue: "120 pacote", contextValue: "120 resma" });
    expect(await draft(p)).toBe(human);
    await apply(`item:${papel}`);
    expect(await draft(p)).toContain(`| 1 | ${PAPEL} | resma | 120 |`);
  }, 240_000);
});
