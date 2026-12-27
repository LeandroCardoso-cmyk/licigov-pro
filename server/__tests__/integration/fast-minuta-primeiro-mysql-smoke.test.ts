/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * LICIGOV-FAST MINUTA PRIMEIRO — base comum contra MySQL real, com os modelos do catálogo da plataforma: processo só com o objeto chega à primeira
 * minuta com um pedido e nenhum dado digitado; o que falta fica marcado; a emissão continua recusada pelo servidor.
 * MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const STORED = new Map<string, Buffer>();
vi.mock("../../storage", async (orig) => ({
  ...(await orig<any>()), assertStorageUsable: () => undefined,
  storagePut: async (k: string, d: any) => { STORED.set(k, Buffer.from(d)); return { key: k, url: `memory://${k}` }; },
  storageSignedUrl: async (k: string) => ({ key: k, url: `memory://${k}` }),
}));
const llm = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../../_core/llm", async (orig) => ({ ...(await orig<any>()), invokeLLM: async () => { llm.calls += 1; throw new Error("IA não pode ser acionada ao elaborar a minuta pelo modelo"); } }));

import { openMinutaWorld, SYNTHETIC_OBJECT, type MinutaWorld } from "../helpers/minutaPrimeiroWorld";

const ORG = 995511;
const OTHER = 995512;
const ITEMS_GAP = "[REVISAR: Quadro de itens/lotes não informado]";
let w: MinutaWorld;
const err = (p: Promise<unknown>) => p.then(() => null, (e: { code?: string; message: string }) => e);

describe.skipIf(!process.env.DATABASE_URL)("minuta primeiro — base comum", () => {
  beforeAll(async () => { w = await openMinutaWorld({ databaseUrl: process.env.DATABASE_URL!, tag: "fmp", orgs: [ORG, OTHER], stored: STORED }); }, 180_000);
  afterAll(async () => { await w?.close(); });

  it("contexto escasso: DFD, ETP e TR saem com um pedido cada, o quadro de itens fica pendente e nada é emitido", async () => {
    const op = await w.caller("operator");
    const p = await w.scarceProcess();
    for (const kind of ["dfd", "etp", "tr"] as const) {
      expect((await w.view(op, p, kind)).canCompose, kind).toBe(true);
      await w.compose(op, p, kind);
      const { content } = (await w.draftOf(p, kind))!;
      expect(content).toContain(SYNTHETIC_OBJECT);
      expect(content).toContain("[REVISAR:");
      if (kind !== "dfd") expect(content).toContain(ITEMS_GAP);
      expect(await w.tryIssue(await w.caller("manager"), p, kind), kind).not.toBeNull();
    }
    const etp = (await w.draftOf(p, "etp"))!.content;
    expect(etp).toMatch(/\[REVISAR: trecho condicionado a decisão pendente — Há contratações vinculadas[^\]]*nenhuma alternativa foi escolhida\]/);
    expect(etp).not.toContain("A contratação é compatível com as leis orçamentárias");
    expect(etp).not.toContain("A estimativa do valor foi elaborada");
    // Sem itens não há o que pesquisar: a Pesquisa de Preços pede só isso, com motivo legível.
    const pp = await w.view(op, p, "pesquisa_precos");
    expect(pp.canCompose).toBe(false);
    expect(pp.preflight.issues.map((i: any) => i.code)).toEqual(["CANONICAL_ITEMS_REQUIRED"]);
    expect(await w.issuedCount()).toBe(0);
    expect(llm.calls).toBe(0);
  }, 120_000);

  it("contexto rico: unidade e itens já registrados entram no ETP, na Pesquisa e no TR sem nova digitação", async () => {
    const op = await w.caller("operator");
    const p = await w.richProcess();
    const items = await w.rows<{ description: string }>("SELECT description FROM procurement_items WHERE process_id = ?", [p]);
    for (const kind of ["dfd", "etp", "pesquisa_precos", "tr"] as const) {
      await w.compose(op, p, kind);
      const { content } = (await w.draftOf(p, kind))!;
      if (kind === "dfd") continue;
      expect(content).not.toContain(ITEMS_GAP);
      for (const i of items) expect(content, `${kind}: ${i.description}`).toContain(i.description);
    }
    expect(items.length).toBeGreaterThan(0);
    // Pedir de novo sem mudança nos dados devolve a mesma minuta.
    const before = (await w.draftOf(p, "etp"))!;
    await w.compose(op, p, "etp", "etp", before.content);
    expect((await w.draftOf(p, "etp"))!.content).toBe(before.content);
  }, 120_000);

  it("Contratação Direta só com o objeto: a instrução não afirma consulta, declaração, habilitação nem ausência de fracionamento", async () => {
    const op = await w.caller("operator");
    const p = await w.scarceDirect();
    await w.compose(op, p, "contr_direta", "instrucao_direta");
    const { content } = (await w.draftOf(p, "instrucao_direta"))!;
    for (const claim of ["Foram consultados", "sem registro de sanção", "emitidas as certidões", "O contratado declarou", "O contratado comprovou", "Não houve fracionamento", "é compatível com"]) expect(content).not.toContain(claim);
    expect(content).toMatch(/\[REVISAR: consultas ao CEIS e ao CNEP sem resultado registrado/);
    expect(await w.tryIssue(await w.caller("manager"), p, "instrucao_direta", { subjectKind: "direta" })).not.toBeNull();
    const { docx, pdf } = await w.exportDraft(op, p, "instrucao_direta", { subjectKind: "direta" });
    for (const text of [docx, pdf]) { expect(text).toContain("consultas ao CEIS e ao CNEP sem resultado registrado"); expect(text).not.toContain("Foram consultados"); }
  }, 120_000);

  it("Visualizador não elabora; outro órgão não lê nem elabora", async () => {
    const p = await w.scarceProcess();
    expect(await err(w.compose(await w.caller("viewer"), p, "etp"))).toMatchObject({ code: "FORBIDDEN" });
    const foreign = await w.caller("operator", OTHER);
    expect(await err(w.view(foreign, p, "etp"))).not.toBeNull();
    expect(await err(w.compose(foreign, p, "etp"))).not.toBeNull();
    expect(await w.draftOf(p, "etp")).toBeUndefined();
  }, 60_000);
});
