/**
 * DOC-UX-01 — leitura documental de revisão (projeção pura do AST registrado). Prova:
 *  - fidelidade: todo texto fixo do AST aparece literalmente, na mesma ordem (sem resumo/reescrita);
 *  - campos como marcadores legíveis com o nome técnico preservado; nenhum valor fabricado;
 *  - condições e alternativas explicadas sem avaliação nem escolha (todos os ramos presentes);
 *  - BLL completo (AST v2 + catálogo v2): sem nó desconhecido; seções, anexos, IA e pendências contados;
 *  - AST v1 e ausência de catálogo funcionam; determinismo; genérico (nada específico de Edital no domínio).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildTemplateReadingView, explainCondition, humanizeVariableName, parseCatalogDescription, type ReadingBlock, type ReadingInline,
} from "../../domain/institutionalTemplates/readingView";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";

const BLL = MODEL_PACKAGES[0];
const ROOT = path.resolve(__dirname, "../../..");

const astTexts = (n: unknown, out: string[] = []): string[] => {
  if (Array.isArray(n)) { n.forEach((x) => astTexts(x, out)); return out; }
  if (n && typeof n === "object") {
    const o = n as Record<string, unknown>;
    if (o.t === "text" && typeof o.v === "string") out.push(o.v);
    for (const [k, v] of Object.entries(o)) if (k !== "when") astTexts(v, out);
  }
  return out;
};
const viewTexts = (n: unknown, out: string[] = []): string[] => {
  if (Array.isArray(n)) { n.forEach((x) => viewTexts(x, out)); return out; }
  if (n && typeof n === "object") {
    const o = n as Record<string, unknown>;
    if (o.k === "text" && typeof o.v === "string") out.push(o.v);
    for (const [k, v] of Object.entries(o)) if (k !== "v" || o.k !== "text") viewTexts(v, out);
  }
  return out;
};
const collect = <K extends ReadingBlock["k"]>(bs: readonly ReadingBlock[], k: K, acc: Extract<ReadingBlock, { k: K }>[] = []): Extract<ReadingBlock, { k: K }>[] => {
  for (const b of bs) {
    if (b.k === k) acc.push(b as Extract<ReadingBlock, { k: K }>);
    const kids: (readonly ReadingBlock[] | null | undefined)[] = [];
    if ("children" in b) kids.push(b.children);
    if (b.k === "conditional") kids.push(b.then, b.otherwise);
    if (b.k === "list") kids.push(...b.items);
    if (b.k === "choice") kids.push(...b.branches.map((x) => x.children));
    kids.forEach((c) => c && collect(c, k, acc));
  }
  return acc;
};

describe("DOC-UX-01 — leitura documental da revisão (BLL real, AST v2 + catálogo v2)", () => {
  const view = buildTemplateReadingView(BLL.ast, BLL.catalog);

  it("o pacote do teste é o BLL 1.0.1 registrado (mesmo AST do arquivo versionado)", () => {
    const fromDisk = JSON.parse(readFileSync(path.join(ROOT, "server/domain/institutionalTemplates/models/edital-pregao-eletronico-bll/ast.json"), "utf8"));
    expect(BLL.provenance.sourceLogicalVersion).toBe("1.0.1-draft");
    expect(BLL.ast).toEqual(fromDisk);
  });

  it("fidelidade: todo texto fixo do AST aparece literalmente e na mesma ordem (nada resumido ou reescrito)", () => {
    expect(viewTexts(view.blocks)).toEqual(astTexts((BLL.ast as { root: unknown }).root));
  });

  it("estrutura integral: seções, 5 anexos, alternativas, condicionais, IA; nenhum elemento desconhecido", () => {
    expect(view.counts.annexes).toBe(5);
    expect(view.counts.sections).toBeGreaterThan(50);
    expect(view.counts.choices).toBeGreaterThan(0);
    expect(view.counts.conditionals).toBeGreaterThan(0);
    expect(view.counts.aiSlots).toBeGreaterThan(0);
    expect(JSON.stringify(view)).not.toMatch(/"k":"unknown"|não reconhecid/);
    expect(view.toc.filter((t) => t.kind === "annex")).toHaveLength(5);
    expect(view.catalogAvailable).toBe(true);
  });

  it("campos: rótulos legíveis do catálogo, nome técnico preservado, nenhum valor de exemplo fabricado", () => {
    const fields = collect(view.blocks, "paragraph").flatMap((p) => p.text).filter((x): x is Extract<ReadingInline, { k: "field" }> => x.k === "field");
    expect(fields.length).toBeGreaterThan(50);
    for (const f of fields) {
      expect(f.label).not.toMatch(/\[|;/);                 // sem o sufixo técnico "[Origem; validação; CÓDIGO]"
      expect(f.label).not.toMatch(/^exemplo|2026-01-01/);  // nada parecido com valor fabricado
      expect(BLL.catalog.vars.some((v) => v.name === f.name)).toBe(true);
    }
    expect(view.fields.every((f) => f.known)).toBe(true);
    const pending = view.fields.filter((f) => f.pendingInformative);
    expect(pending.length).toBeGreaterThan(0);
    for (const f of pending) expect(f.absentText).toMatch(/[A-Z]{4}/);
  });

  it("alternativas e condições: todos os ramos presentes, explicados, nenhum escolhido", () => {
    const choices = collect(view.blocks, "choice");
    const astChoices = JSON.stringify(BLL.ast).match(/"t":"choice"/g)!.length;
    expect(choices).toHaveLength(astChoices);
    for (const c of choices) {
      expect(c.branches.length).toBeGreaterThanOrEqual(1);
      for (const b of c.branches) expect(b.condition).toMatch(/\[.+\]/);
      expect(c).not.toHaveProperty("selected");
    }
    for (const c of collect(view.blocks, "conditional")) expect(c.condition.length).toBeGreaterThan(3);
  });

  it("determinística e pura (mesma entrada ⇒ mesma saída; entrada não mutada)", () => {
    const before = JSON.stringify(BLL.ast);
    expect(buildTemplateReadingView(BLL.ast, BLL.catalog)).toEqual(view);
    expect(JSON.stringify(BLL.ast)).toBe(before);
  });
});

describe("DOC-UX-01 — genérica (qualquer tipo documental, AST v1, sem catálogo)", () => {
  const AST_V1 = {
    schema: "tpl-ast/1",
    root: [
      { t: "heading", level: 1, text: [{ t: "text", v: "Termo de Referência" }] },
      { t: "section", key: "objeto", legalRef: "art. 6º, XXIII", children: [{ t: "paragraph", inline: [{ t: "text", v: "Objeto: " }, { t: "var", name: "objeto.descricaoResumida" }] }] },
      { t: "conditional", when: { op: "eq", var: "processo.srp", value: true }, then: [{ t: "paragraph", inline: [{ t: "text", v: "Registro de preços." }] }], else: [{ t: "paragraph", inline: [{ t: "text", v: "Contratação direta da demanda." }] }] },
      { t: "aiSlot", slotKey: "justificativa", maxTokens: 600, instructionsKey: "instr" },
      { t: "annex", id: "anexo_i", title: [{ t: "text", v: "Anexo I" }], children: [] },
    ],
  };

  it("AST v1 sem catálogo: rótulo humanizado do nome técnico, catálogo indisponível sinalizado, os dois ramos presentes", () => {
    const v = buildTemplateReadingView(AST_V1, null);
    expect(v.catalogAvailable).toBe(false);
    expect(v.fields.find((f) => f.name === "objeto.descricaoResumida")?.label).toBe("Descricao resumida");
    const cond = collect(v.blocks, "conditional")[0];
    expect(cond.condition).toBe("[Srp]: sim");
    expect(cond.then).toHaveLength(1); expect(cond.otherwise).toHaveLength(1);
    expect(collect(v.blocks, "aiSlot")).toHaveLength(1);
    expect(v.toc.map((t) => t.anchor)).toEqual(["objeto", "anexo_i"]);
  });

  it("nó desconhecido nunca some em silêncio", () => {
    const v = buildTemplateReadingView({ schema: "tpl-ast/2", root: [{ t: "novoNo" }] }, null);
    expect(v.blocks).toEqual([{ k: "unknown", t: "novoNo" }]);
  });

  it("explicação da DSL fechada (todos os operadores) e helpers", () => {
    const L = (n: string) => `[${n}]`;
    expect(explainCondition({ op: "in", var: "m", values: ["a", "b"] }, L)).toBe("[m] for «a», ou «b»");
    expect(explainCondition({ op: "and", of: [{ op: "present", var: "x" }, { op: "or", of: [{ op: "gte", var: "v", value: 10 }, { op: "absent", var: "y" }] }] }, L))
      .toBe("[x] estiver informado(a) e ([v] maior ou igual a 10 ou [y] não estiver informado(a))");
    expect(explainCondition({ op: "not", of: { op: "ne", var: "k", value: "z" } }, L)).toBe("não ([k] diferente de «z»)");
    expect(parseCatalogDescription("Prazo de pagamento [TR / Política; validação: —; PRAZO_PAGAMENTO]")).toEqual({ label: "Prazo de pagamento", origin: "TR / Política" });
    expect(humanizeVariableName("contratacao.prazoEntrega")).toBe("Prazo entrega");
  });
});
