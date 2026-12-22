/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PROMPT 11 / INT-001 — Itens Inteligentes SEM Pesquisa de Preços, contra MySQL REAL (router real, tenant sintético).
 *
 *  1. Itens da contratação cadastrados à mão ⇒ Itens Inteligentes derivados (mesma quantidade de itens, mesma ORDEM),
 *     com análise técnica da especificação e SEM preço (nunca R$ 0,00 como estimativa);
 *  2. preparação idempotente e concorrente (sem duplicar), e a aprovação operacional sem cotações não cria preço;
 *  3. Pesquisa de Preços POSTERIOR: cotações entram no MESMO Item Inteligente (sem duplicidade), o preço flui ao Item
 *     da contratação após a decisão humana, e o candidato da Pesquisa aparece como JÁ VINCULADO (não "novo");
 *  4. RBAC (viewer lê, não prepara/propõe/aprova) e isolamento entre tenants.
 *
 * Só roda com DATABASE_URL (MySQL descartável). Nenhum dado real: organizações sintéticas 99xxxx.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";
import { runMigrations } from "../../bootstrap";
import { resolveProcurementContext } from "../../services/canonicalContextService";

const DB = process.env.DATABASE_URL;
const STRICT = "STRICT_TRANS_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO";
const ORG = 991611;
const ORG_B = 991612;

let conn: mysql.Connection;
let owner = 0, operator = 0, viewer = 0, ownerB = 0;
let pid = "";

async function caller(userId: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user" }, req: { headers: {} }, res: {}, correlationId: `p11-int001-${Math.random().toString(36).slice(2, 10)}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}

async function insertUser(tag: string): Promise<number> {
  const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)",
    [`p11-int001-${tag}-${Date.now()}`, `Usuário sintético ${tag}`, `p11-int001-${tag}-${Date.now()}@teste.local`]);
  return r.insertId;
}

async function count(sql: string, params: unknown[]): Promise<number> {
  const [rows] = await conn.execute<mysql.RowDataPacket[]>(sql, params as any[]);
  return Number((rows[0] as any).n);
}

async function cleanup() {
  for (const org of [ORG, ORG_B]) {
    for (const [t, col] of [
      ["procurement_item_events", "organization_id"], ["procurement_item_source_links", "organization_id"], ["procurement_items", "organization_id"],
      ["procurement_lots", "organization_id"], ["procurement_context_facts", "organization_id"], ["process_timeline", "organization_id"],
      ["intelligent_item_identity_aliases", "organization_id"], ["intelligent_items", "organization_id"], ["price_research_items", "organization_id"],
      ["price_research", "organization_id"], ["procurement_processes", "organization_id"], ["idempotency_keys", "organizationId"],
      ["organization_members", "organizationId"],
    ] as const) {
      await conn.execute(`DELETE FROM ${t} WHERE ${col} = ?`, [org]).catch(() => {});
    }
  }
}

const ITEMS = [
  { d: "Papel A4 75 g/m², branco, resma com 500 folhas", u: "Resma", q: "40" },
  { d: "Caneta esferográfica azul", u: "UN", q: "120" },
  { d: "Grampeador", u: "UN", q: "10" },
];

describe.skipIf(!DB)("PROMPT 11 / INT-001 — Itens Inteligentes sem Pesquisa de Preços (MySQL estrito)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await conn.query(`SET SESSION sql_mode = '${STRICT}'`);
    await cleanup();
    for (const [id, nome] of [[ORG, "Prefeitura Sintética P11"], [ORG_B, "Prefeitura Sintética P11 B"]] as const) {
      await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE nome = VALUES(nome)", [id, nome, `p11-${id}`]);
    }
    owner = await insertUser("owner");
    operator = await insertUser("operator");
    viewer = await insertUser("viewer");
    ownerB = await insertUser("ownerb");
    for (const [org, u, role] of [[ORG, owner, "owner"], [ORG, operator, "operator"], [ORG, viewer, "viewer"], [ORG_B, ownerB, "owner"]] as const) {
      await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, u, role]);
    }
    const { process } = await (await caller(owner)).procurementProcess.createProcess({
      processNumber: `P11-${Date.now()}`, object: "Aquisição de materiais de expediente", startOption: "criar_dfd",
    });
    pid = process.id;
  }, 300_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanup().catch(() => {});
    await conn.execute("DELETE FROM users WHERE id IN (?, ?, ?, ?)", [owner, operator, viewer, ownerB]).catch(() => {});
    await conn.execute("DELETE FROM organizations WHERE id IN (?, ?)", [ORG, ORG_B]).catch(() => {});
    await conn.end();
  });

  it("1) itens cadastrados à mão viram Itens Inteligentes na MESMA ordem, com análise técnica e sem preço", async () => {
    const api = await caller(operator);
    for (const [i, it] of ITEMS.entries()) {
      await api.procurementItems.createManual({ processId: pid, description: it.d, unit: it.u, plannedQuantity: it.q, idempotencyKey: `p11-manual-${i}` });
    }
    const list = await api.procurementProcess.listItems({ processId: pid });
    expect(list.pendingContractItems).toBe(0);
    expect(list.items.map((x) => x.description)).toEqual(ITEMS.map((x) => x.d));
    expect(list.items.map((x) => x.contractOrdinal)).toEqual([1, 2, 3]);
    for (const x of list.items) {
      expect(x.procurementItemId).toMatch(/^[0-9a-f]{24}$/);
      expect(x.quoteCount).toBe(0);
      expect(x.suspectedFragment).toBe(false);
      expect(x.specification.nature).toBe("recomendacao_tecnica");
    }
    // A análise funciona sem preço: "Grampeador" sozinho é insuficiente; o papel completo, adequado.
    expect(list.items[0].specification.completeness).toBe("adequada");
    expect(list.items[2].specification.completeness).toBe("insuficiente");
    // Nenhum preço fabricado: contexto canônico sem referência e estimativa INDISPONÍVEL (null), nunca 0.
    const ctx = await resolveProcurementContext({ organizationId: ORG, processId: pid });
    expect(ctx.items.every((i) => i.priceContext.unitReferencePriceCents === null)).toBe(true);
    expect(ctx.priceContext.estimatedTotalCents).toBeNull();
    expect(ctx.priceContext.itemsMissingReferencePrice).toBe(3);
  }, 120_000);

  it("2) preparação idempotente e concorrente: nenhum Item Inteligente duplicado", async () => {
    const api = await caller(operator);
    const before = await count("SELECT COUNT(*) AS n FROM intelligent_items WHERE organization_id = ? AND process_id = ?", [ORG, pid]);
    expect(before).toBe(3);
    const [a, b] = await Promise.all([api.procurementProcess.prepareItemsForAnalysis({ processId: pid }), api.procurementProcess.prepareItemsForAnalysis({ processId: pid })]);
    expect(a.created + b.created).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM intelligent_items WHERE organization_id = ? AND process_id = ?", [ORG, pid])).toBe(3);
    // Um vínculo de evidência por item (sem duplicar).
    expect(await count("SELECT COUNT(*) AS n FROM procurement_item_source_links WHERE organization_id = ? AND process_id = ? AND source_type = 'price_research'", [ORG, pid])).toBe(3);
  }, 60_000);

  it("3) aprovação operacional sem cotações não cria preço de referência", async () => {
    const api = await caller(operator);
    const list = await api.procurementProcess.listItems({ processId: pid });
    await api.procurementProcess.approveItem({ itemId: list.items[2].id });
    const ctx = await resolveProcurementContext({ organizationId: ORG, processId: pid });
    expect(ctx.items[2].priceContext.unitReferencePriceCents).toBeNull();
    expect(ctx.priceContext.estimatedTotalCents).toBeNull();
  }, 60_000);

  it("4) RBAC e tenant: viewer lê e não decide; outro tenant não enxerga nem prepara", async () => {
    const v = await caller(viewer);
    const list = await v.procurementProcess.listItems({ processId: pid });
    expect(list.items).toHaveLength(3);
    await expect(v.procurementProcess.prepareItemsForAnalysis({ processId: pid })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(v.procurementProcess.proposeItemDescription({ itemId: list.items[1].id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(v.procurementProcess.approveItem({ itemId: list.items[1].id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await v.procurementProcess.getItemSpecificationAnalysis({ itemId: list.items[1].id })).category).toBe("Caneta/marcador");
    const b = await caller(ownerB);
    // PROMPT 15 — listItems passou a validar o sujeito tipado (antes lia vazio sem guard): outro tenant ⇒ NOT_FOUND neutro.
    await expect(b.procurementProcess.listItems({ processId: pid })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(b.procurementProcess.prepareItemsForAnalysis({ processId: pid })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(b.procurementProcess.getItemSpecificationAnalysis({ itemId: list.items[1].id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  }, 60_000);

  it("5) Pesquisa POSTERIOR: cotações entram no MESMO item (sem duplicidade) e o preço flui após a decisão humana", async () => {
    const api = await caller(operator);
    const before = await api.procurementProcess.listItems({ processId: pid });
    const caneta = before.items[1];
    await api.procurementProcess.importPriceResearch({ processId: pid, source: "colar", text: [
      "Item 1 — Caneta esferográfica azul", "Quantidade: 120", "Unidade: UN", "",
      "Cotação 1 — Alfa Papelaria Ltda — R$ 2,00 — 05/10/2026",
      "Cotação 2 — Beta Comércio de Materiais — R$ 2,20 — 06/10/2026",
      "Cotação 3 — Gama Suprimentos — R$ 2,40 — 06/10/2026",
    ].join("\n") });
    const after = await api.procurementProcess.listItems({ processId: pid });
    expect(after.items).toHaveLength(3);
    expect(await count("SELECT COUNT(*) AS n FROM intelligent_items WHERE organization_id = ? AND process_id = ?", [ORG, pid])).toBe(3);
    const same = after.items.find((x) => x.id === caneta.id)!;
    expect(same.quoteCount).toBe(3);
    expect(same.contractOrdinal).toBe(2);
    // Antes da decisão humana, nenhum preço de referência.
    let ctx = await resolveProcurementContext({ organizationId: ORG, processId: pid });
    expect(ctx.items[1].priceContext.unitReferencePriceCents).toBeNull();
    await api.procurementProcess.approveItem({ itemId: caneta.id });
    ctx = await resolveProcurementContext({ organizationId: ORG, processId: pid });
    expect(ctx.items[1].priceContext.unitReferencePriceCents).toBe(220);
    // O candidato da Pesquisa é o MESMO Item da contratação (vinculado) — nunca "novo" (duplicidade).
    const cand = await api.procurementItems.candidates({ processId: pid, source: "price_research" });
    const c = cand.candidates.find((x: any) => x.sourceId === caneta.id);
    expect(c?.match.status).toBe("linked");
    expect(c?.match.canonicalItemId).toBe(caneta.procurementItemId);
  }, 120_000);

  it("6) item retirado sai da análise; descrição editada é refletida enquanto não há cotação nem decisão", async () => {
    const api = await caller(operator);
    const w = await api.procurementItems.workspace({ processId: pid });
    const papel = w.items.find((i: any) => i.description.startsWith("Papel A4"))!;
    await api.procurementItems.updateItem({ processId: pid, itemId: papel.id, expectedRevision: papel.revision, description: "Papel A4 75 g/m², branco, alcalino, resma com 500 folhas", idempotencyKey: "p11-upd-papel" });
    let list = await api.procurementProcess.listItems({ processId: pid });
    expect(list.items[0].description).toBe("Papel A4 75 g/m², branco, alcalino, resma com 500 folhas");
    const w2 = await api.procurementItems.workspace({ processId: pid });
    const graf = w2.items.find((i: any) => i.description === "Grampeador")!;
    await api.procurementItems.withdrawItem({ processId: pid, itemId: graf.id, expectedRevision: graf.revision, reason: "Demanda retirada (teste sintético)", idempotencyKey: "p11-wd-graf" });
    list = await api.procurementProcess.listItems({ processId: pid });
    expect(list.items.map((x) => x.description)).not.toContain("Grampeador");
    expect(list.items).toHaveLength(2);
  }, 60_000);
  it("7) Frente E — IA legada (aiAssistant/drafting/copilot/Reasoning do parecer) recusa Visualizador antes de qualquer chamada ao provedor", async () => {
    const v = await caller(viewer);
    await expect(v.aiAssistant.suggestModality({ processId: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(v.aiAssistant.improveText({ processId: 1, docType: "tr", textSnippet: "texto sintético de teste com mais de vinte caracteres" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(v.drafting.generateDraft({ sessionId: "s", documentType: "tr", variableValues: {} })).rejects.toMatchObject({ code: "FORBIDDEN" });
    // PROMPT 11.2 — mesma classe: copiloto e Reasoning do parecer acionam o provedor de IA / gravam estado.
    await expect(v.copilot.createSession({ query: "consulta sintética" } as never)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(v.copilot.executeCopilot({ sessionId: "s" } as never)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(v.copilot.compareRecommendations({ query: "consulta sintética" } as never)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(v.copilot.closeSession({ sessionId: "s" } as never)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(v.legalOpinionWorkspace.loadReasoning({ workspaceId: "w" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  }, 60_000);
  it("8) auditoria P1 — edições repetidas da descrição: UM vínculo por item; descrição com [definir] recusada no servidor", async () => {
    const api = await caller(operator);
    let w = await api.procurementItems.workspace({ processId: pid });
    let papel = w.items.find((i: any) => i.description.startsWith("Papel A4"))!;
    for (const [n, d] of ["Papel A4 75 g/m², branco, alcalino, resma 500 folhas", "Papel A4 75 g/m², branco, resma 500 folhas (v3)"].entries()) {
      await api.procurementItems.updateItem({ processId: pid, itemId: papel.id, expectedRevision: papel.revision, description: d, idempotencyKey: `p11-upd-rep-${n}` });
      w = await api.procurementItems.workspace({ processId: pid });
      papel = w.items.find((i: any) => i.id === papel.id)!;
    }
    expect(await count("SELECT COUNT(*) AS n FROM procurement_item_source_links WHERE organization_id = ? AND process_id = ? AND item_id = ? AND source_type = 'price_research'", [ORG, pid, papel.id])).toBe(1);
    await expect(api.procurementItems.updateItem({ processId: pid, itemId: papel.id, expectedRevision: papel.revision, description: "Papel A4, [definir: gramatura]", idempotencyKey: "p11-upd-def" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
  }, 60_000);

  it("9) auditoria P1 — mesmo material em dois itens (ex.: dois lotes) NÃO trava a Pesquisa (cria o item da Pesquisa, sem review_required)", async () => {
    const api = await caller(operator);
    const { process } = await api.procurementProcess.createProcess({ processNumber: `P11-L-${Date.now()}`, object: "Aquisição com cota reservada", startOption: "criar_dfd" });
    for (const k of [0, 1]) await api.procurementItems.createManual({ processId: process.id, description: "Detergente neutro 500 ml", unit: "UN", plannedQuantity: "10", idempotencyKey: `p11-lot-${k}-${process.id}` });
    await api.procurementProcess.importPriceResearch({ processId: process.id, source: "colar", text: [
      "Item 1 — Detergente neutro 500 ml", "Quantidade: 20", "Unidade: UN", "",
      "Cotação 1 — Alfa Limpeza Ltda — R$ 3,00 — 05/10/2026",
      "Cotação 2 — Beta Higiene — R$ 3,20 — 06/10/2026",
    ].join("\n") });
    expect(await count("SELECT COUNT(*) AS n FROM intelligent_items WHERE organization_id = ? AND process_id = ? AND source_state = 'review_required'", [ORG, process.id])).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM intelligent_items WHERE organization_id = ? AND process_id = ? AND suppliers <> '[]'", [ORG, process.id])).toBe(1);
  }, 120_000);

  it("10) auditoria P1 — proposta de descrição parte da descrição VIGENTE do Item da contratação (provedor de teste)", async () => {
    const api = await caller(operator);
    const list = await api.procurementProcess.listItems({ processId: pid });
    const papel = list.items.find((x) => x.description.startsWith("Papel A4"))!;
    const w = await api.procurementItems.workspace({ processId: pid });
    const contract = w.items.find((i: any) => i.id === papel.procurementItemId)!;
    // Provedor de TESTE (MockAIProvider autorizado na suíte): valida o MECANISMO, não a qualidade da redação.
    const r = await api.procurementProcess.proposeItemDescription({ itemId: papel.id });
    expect(r.original).toBe(contract.description);
    expect(r.procurementItemId).toBe(contract.id);
    expect(r.nature).toBe("proposta_ia");
  }, 60_000);
  it("11) PROMPT 14.1 / Frente E — mudança FORMAL da descrição preserva a aprovação técnica; mudança MATERIAL a reabre (com evento)", async () => {
    const api = await caller(operator);
    const statusOf = async (id: string) => {
      const [r] = await conn.execute<mysql.RowDataPacket[]>("SELECT status, approved_by FROM intelligent_items WHERE organization_id = ? AND id = ?", [ORG, id]);
      return { status: String((r[0] as any).status), approvedBy: (r[0] as any).approved_by };
    };
    const caneta = (await api.procurementProcess.listItems({ processId: pid })).items.find((x) => x.description.startsWith("Caneta"))!;
    expect((await statusOf(caneta.id)).status).toBe("aprovado"); // aprovado no cenário 5 (com cotações)
    let w = await api.procurementItems.workspace({ processId: pid });
    let item = w.items.find((i: any) => i.id === caneta.procurementItemId)!;
    // Formal: caixa, espaços e pontuação final ⇒ mesma especificação.
    await api.procurementItems.updateItem({ processId: pid, itemId: item.id, expectedRevision: item.revision, description: "CANETA   esferográfica azul.", idempotencyKey: `p141-fmt-${pid}` });
    expect((await statusOf(caneta.id)).status).toBe("aprovado");
    expect((await resolveProcurementContext({ organizationId: ORG, processId: pid })).items.find((x) => x.key === item.id)!.priceContext.unitReferencePriceCents).toBe(220);
    // Material: outra especificação ⇒ reavaliação técnica (em análise), sem preço de referência até nova decisão humana.
    w = await api.procurementItems.workspace({ processId: pid });
    item = w.items.find((i: any) => i.id === caneta.procurementItemId)!;
    await api.procurementItems.updateItem({ processId: pid, itemId: item.id, expectedRevision: item.revision, description: "Caneta esferográfica vermelha, ponta 1,0 mm", idempotencyKey: `p141-mat-${pid}` });
    expect(await statusOf(caneta.id)).toEqual({ status: "em_analise", approvedBy: null });
    expect((await resolveProcurementContext({ organizationId: ORG, processId: pid })).items.find((x) => x.key === item.id)!.priceContext.unitReferencePriceCents).toBeNull();
    expect(await count("SELECT COUNT(*) AS n FROM process_timeline WHERE organization_id = ? AND process_id = ? AND summary LIKE 'Especificação do Item da contratação alterada materialmente%'", [ORG, pid])).toBe(1);
    const [ev] = await conn.execute<mysql.RowDataPacket[]>("SELECT details_json AS details FROM procurement_item_events WHERE organization_id = ? AND item_id = ? AND event_type = 'procurement_item_updated' ORDER BY id DESC LIMIT 1", [ORG, item.id]);
    const details = typeof (ev[0] as any).details === "string" ? JSON.parse((ev[0] as any).details) : (ev[0] as any).details;
    expect(details).toMatchObject({ material: true, technicalReviewReopened: [caneta.id] });
    // Cotações preservadas (decisão financeira não é apagada) e nova aprovação humana restabelece o preço.
    const reopenedRow = (await api.procurementProcess.listItems({ processId: pid })).items.find((x) => x.id === caneta.id)!;
    expect(reopenedRow.quoteCount).toBe(3);
    // PROMPT 15 — a descrição preparada ficou desatualizada: a listagem EVIDENCIA a especificação vigente, e a aprovação sem
    // vínculo com ela é recusada (nada aplicado); com o digest exibido, a aprovação registra QUAL especificação foi avaliada.
    expect(reopenedRow.specificationDivergence).toMatchObject({ currentDescription: "Caneta esferográfica vermelha, ponta 1,0 mm" });
    await expect(api.procurementProcess.approveItem({ itemId: caneta.id })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect((await statusOf(caneta.id)).status).toBe("em_analise");
    await api.procurementProcess.approveItem({ itemId: caneta.id, acknowledgedSpecificationDigest: reopenedRow.specificationDivergence!.digest });
    expect((await statusOf(caneta.id)).status).toBe("aprovado");
    expect(await count("SELECT COUNT(*) AS n FROM process_timeline WHERE organization_id = ? AND process_id = ? AND summary LIKE '%especificação vigente do Item da contratação%'", [ORG, pid])).toBe(1);
  }, 120_000);
});
