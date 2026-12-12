/** DOC-MODELS §6 — fusão de 3 vias (A = adotado, B = órgão, C = plataforma nova): preserva customizações, nunca decide conflito sozinha. */
import { describe, expect, it } from "vitest";
import type { TemplateAST2, TemplateNode2 } from "../../domain/institutionalTemplates/ast2";
import { mergeTemplates3 } from "../../domain/institutionalTemplates/templateMerge3";

const t = (v: string) => [{ t: "text" as const, v }];
const p = (anchor: string, v: string): TemplateNode2 => ({ t: "paragraph", anchor, inline: t(v) });
const loose = (v: string): TemplateNode2 => ({ t: "paragraph", inline: t(v) });
const sec = (key: string, title: string, children: TemplateNode2[]): TemplateNode2 => ({ t: "section", key, numbering: "auto", title: t(title), children });
const ast = (...root: TemplateNode2[]): TemplateAST2 => ({ schema: "tpl-ast/2", root });

const A = ast(sec("objeto", "Objeto", [p("obj-1", "texto base"), p("obj-2", "prazo base")]), sec("pagamento", "Pagamento", [p("pag-1", "30 dias")]), loose("rodapé"));

describe("fusão de 3 vias", () => {
  it("sem customização: o resultado é exatamente a versão nova da plataforma", () => {
    const C = ast(sec("objeto", "Objeto", [p("obj-1", "texto novo"), p("obj-2", "prazo base")]), sec("pagamento", "Pagamento", [p("pag-1", "30 dias")]), loose("rodapé"));
    const m = mergeTemplates3({ base: A, org: A, platform: C });
    expect(m.conflicts).toEqual([]);
    expect(m.ast).toEqual(C);
    expect(m.applied).toContainEqual({ id: "s:objeto/p:obj-1", from: "PLATFORM", kind: "CHANGED" });
  });
  it("customizado + mudanças da plataforma em outro trecho: as duas entram, sem conflito", () => {
    const B = ast(sec("objeto", "Objeto", [p("obj-1", "texto base"), p("obj-2", "prazo do órgão")]), sec("pagamento", "Pagamento", [p("pag-1", "30 dias")]), loose("rodapé"));
    const C = ast(sec("objeto", "Objeto", [p("obj-1", "texto base"), p("obj-2", "prazo base")]), sec("pagamento", "Pagamento", [p("pag-1", "até 30 dias")]), sec("garantia", "Garantia", [p("gar-1", "nova")]), loose("rodapé"));
    const m = mergeTemplates3({ base: A, org: B, platform: C });
    expect(m.conflicts).toEqual([]);
    const json = JSON.stringify(m.ast);
    expect(json).toContain("prazo do órgão");
    expect(json).toContain("até 30 dias");
    expect(m.ast.root.map((n) => (n.t === "section" ? n.key : n.t))).toEqual(["objeto", "pagamento", "garantia", "paragraph"]);
  });
  it("conflito: mesmo trecho alterado diferente — sem decisão fica a versão do órgão e o conflito é listado; decisão PLATFORM aplica a nova", () => {
    const B = ast(sec("objeto", "Objeto", [p("obj-1", "texto do órgão"), p("obj-2", "prazo base")]), sec("pagamento", "Pagamento", [p("pag-1", "30 dias")]), loose("rodapé"));
    const C = ast(sec("objeto", "Objeto", [p("obj-1", "texto da plataforma"), p("obj-2", "prazo base")]), sec("pagamento", "Pagamento", [p("pag-1", "30 dias")]), loose("rodapé"));
    const m = mergeTemplates3({ base: A, org: B, platform: C });
    expect(m.conflicts.map((c) => [c.id, c.kind])).toEqual([["s:objeto/p:obj-1", "BOTH_CHANGED"]]);
    expect(m.unresolved).toEqual(["s:objeto/p:obj-1"]);
    expect(JSON.stringify(m.ast)).toContain("texto do órgão");
    const r = mergeTemplates3({ base: A, org: B, platform: C, resolutions: { "s:objeto/p:obj-1": "PLATFORM" } });
    expect(r.unresolved).toEqual([]);
    expect(JSON.stringify(r.ast)).toContain("texto da plataforma");
  });
  it("plataforma remove trecho que o órgão alterou ⇒ conflito; órgão remove trecho intocado ⇒ removido", () => {
    const B = ast(sec("objeto", "Objeto", [p("obj-1", "texto base"), p("obj-2", "prazo base")]), sec("pagamento", "Pagamento", [p("pag-1", "15 dias")]));
    const C = ast(sec("objeto", "Objeto", [p("obj-1", "texto base"), p("obj-2", "prazo base")]), loose("rodapé"));
    const m = mergeTemplates3({ base: A, org: B, platform: C });
    expect(m.conflicts.map((c) => c.kind)).toEqual(["ORG_CHANGED_PLATFORM_REMOVED"]);
    expect(JSON.stringify(m.ast)).not.toContain("rodapé");
  });
  it("título da seção: órgão muda título e plataforma muda filho ⇒ as duas entram (fusão da casca separada dos filhos)", () => {
    const B = ast(sec("objeto", "Do objeto contratado", [p("obj-1", "texto base"), p("obj-2", "prazo base")]), sec("pagamento", "Pagamento", [p("pag-1", "30 dias")]), loose("rodapé"));
    const C = ast(sec("objeto", "Objeto", [p("obj-1", "texto base"), p("obj-2", "prazo novo")]), sec("pagamento", "Pagamento", [p("pag-1", "30 dias")]), loose("rodapé"));
    const m = mergeTemplates3({ base: A, org: B, platform: C });
    expect(m.conflicts).toEqual([]);
    const s = m.ast.root[0] as Extract<TemplateNode2, { t: "section" }>;
    expect(s.title).toEqual(t("Do objeto contratado"));
    expect(JSON.stringify(s.children)).toContain("prazo novo");
  });
  it("determinístico e sem mutar as entradas", () => {
    const B = ast(sec("objeto", "Objeto", [p("obj-1", "x")]));
    const snapshot = JSON.stringify([A, B]);
    const one = mergeTemplates3({ base: A, org: B, platform: A });
    const two = mergeTemplates3({ base: A, org: B, platform: A });
    expect(one).toEqual(two);
    expect(JSON.stringify([A, B])).toBe(snapshot);
  });
  it("decisão para conflito inexistente é ignorada com aviso", () => {
    expect(mergeTemplates3({ base: A, org: A, platform: A, resolutions: { "x": "ORG" } }).notices.join(" ")).toMatch(/não corresponde/);
  });

  describe("blocos sem chave com inserção/remoção de âncora (P1-3/P1-4) — nunca duplica conteúdo", () => {
    const count = (m: { ast: TemplateAST2 }, v: string) => JSON.stringify(m.ast).split(v).length - 1;
    it("A: plataforma remove a âncora p2 e o órgão altera Y ⇒ conflito de bloco, sem duplicar Y", () => {
      const base = ast(p("p1", "um"), loose("X"), p("p2", "dois"), loose("Y"));
      const org = ast(p("p1", "um"), loose("X"), p("p2", "dois"), loose("Y-órgão"));
      const plat = ast(p("p1", "um"), loose("X"), loose("Y"));
      const m = mergeTemplates3({ base, org, platform: plat });
      expect(m.conflicts.map((c) => c.kind)).toEqual(["STRUCTURE_AMBIGUOUS"]);
      expect(m.ast).toEqual(org); // sem decisão: versão do órgão
      expect(count(m, '"Y"')).toBe(0);
      const r = mergeTemplates3({ base, org, platform: plat, resolutions: { "#bloco": "PLATFORM" } });
      expect(r.ast).toEqual(plat);
    });
    it("B: plataforma insere âncora entre blocos e o órgão altera X ⇒ sem duplicação", () => {
      const base = ast(p("p1", "um"), loose("X"), loose("Y"));
      const org = ast(p("p1", "um"), loose("X-órgão"), loose("Y"));
      const plat = ast(p("p1", "um"), loose("X"), p("pn", "novo"), loose("Y"));
      const m = mergeTemplates3({ base, org, platform: plat });
      expect(count(m, '"Y"')).toBe(1);
      expect(count(m, "X-órgão") + count(m, '"X"')).toBe(1);
      expect(m.unresolved.length).toBe(1);
    });
    it("C: órgão remove p2 e a plataforma altera Y ⇒ conflito, sem duplicar", () => {
      const base = ast(p("p1", "um"), loose("X"), p("p2", "dois"), loose("Y"));
      const org = ast(p("p1", "um"), loose("X"), loose("Y"));
      const plat = ast(p("p1", "um"), loose("X"), p("p2", "dois"), loose("Y-plataforma"));
      const m = mergeTemplates3({ base, org, platform: plat });
      expect(count(m, '"Y"') + count(m, "Y-plataforma")).toBe(1);
      expect(m.unresolved.length).toBe(1);
    });
    it("remoção de âncora sem mudança de conteúdo dos blocos continua granular (re-casamento por conteúdo)", () => {
      const base = ast(p("p1", "um"), loose("X"), p("p2", "dois"), loose("Y"));
      const org = ast(p("p1", "um-órgão"), loose("X"), p("p2", "dois"), loose("Y"));
      const plat = ast(loose("X"), p("p2", "dois-novo"), loose("Y"));
      const m = mergeTemplates3({ base, org, platform: plat });
      expect(m.conflicts.map((c) => c.kind)).toEqual(["ORG_CHANGED_PLATFORM_REMOVED"]);
      expect(count(m, '"X"')).toBe(1);
      expect(JSON.stringify(m.ast)).toContain("dois-novo");
    });
    it("P1-4: trecho removido pelo órgão e alterado pela plataforma fica na posição da versão nova, não no fim", () => {
      const base = ast(p("p1", "um"), p("p2", "dois"), p("p3", "três"));
      const org = ast(p("p1", "um"), p("p3", "três"));
      const plat = ast(p("p1", "um"), p("p2", "dois-novo"), p("p3", "três"));
      const m = mergeTemplates3({ base, org, platform: plat, resolutions: { "p:p2": "PLATFORM" } });
      expect(m.conflicts.map((c) => c.kind)).toEqual(["PLATFORM_CHANGED_ORG_REMOVED"]);
      expect(m.ast).toEqual(plat);
      expect(mergeTemplates3({ base, org, platform: plat }).ast).toEqual(org);
    });
  });
});
