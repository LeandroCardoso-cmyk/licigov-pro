/**
 * HOTFIX da prévia documental (homologação do #430) — depois de recompor, a prévia seguia mostrando o texto anterior sempre que o texto novo
 * ocupava a MESMA posição do antigo: o Streamdown memoriza cada elemento por posição, não por conteúdo. O defeito só aparece ao REDESENHAR a
 * árvore já montada, por isso estes testes usam o `react-dom/client` real (ver `client/src/test/miniDom.ts`).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import React, { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { installMiniDom, type MiniElement } from "@/test/miniDom";
(globalThis as { React?: typeof React }).React = React;

let dom: ReturnType<typeof installMiniDom>;
let createRoot: typeof import("react-dom/client").createRoot;
let DocumentMarkdownView: typeof import("./DocumentMarkdownView").default;
let root: Root | null = null;

beforeAll(async () => {
  dom = installMiniDom();
  ({ createRoot } = await import("react-dom/client"));
  ({ default: DocumentMarkdownView } = await import("./DocumentMarkdownView"));
});
afterEach(() => { act(() => root?.unmount()); root = null; });
afterAll(() => dom.restore());

/** Monta com o primeiro texto e devolve a função que troca o texto na mesma árvore. */
function mount(content: string): { el: MiniElement; update: (next: string) => void } {
  const el = dom.createContainer();
  const r = (root = createRoot(el as unknown as HTMLElement));
  const update = (next: string) => act(() => r.render(createElement(DocumentMarkdownView, { content: next })));
  update(content);
  return { el, update };
}

const quadro = (unidade: string, responsavel: string) =>
  ["# Documento", "", "| Campo | Informação |", "| --- | --- |", `| Unidade requisitante | ${unidade} |`, `| Responsável | ${responsavel} |`].join("\n");

describe("Prévia documental acompanha o texto novo na mesma posição", () => {
  it("quantitativo de 250 para 300 no parágrafo", () => {
    const { el, update } = mount("## 3. Quantidade\n\nQuantidade estimada: 250 unidades.");
    expect(el.textContent).toContain("250 unidades");
    update("## 3. Quantidade\n\nQuantidade estimada: 300 unidades.");
    expect(el.textContent).toContain("300 unidades");
    expect(el.textContent).not.toContain("250");
  });

  // Mesmo comprimento do marcador: é o caso em que a posição do quadro inteiro não muda.
  it("quadro de identificação: células preenchidas substituem os marcadores", () => {
    const { el, update } = mount(quadro("[PREENCHER]", "[PREENCHER]"));
    expect(el.textContent.match(/\[PREENCHER\]/g)).toHaveLength(2);
    update(quadro("Setor Norte", "Equipe Alfa"));
    expect(el.textContent).not.toContain("[PREENCHER]");
    expect(el.byTag("td").map((c) => c.textContent)).toEqual(["Unidade requisitante", "Setor Norte", "Responsável", "Equipe Alfa"]);
  });

  it("quantitativo no quadro de itens, em lista e em título", () => {
    const texto = (q: number) => `## Lote de ${q}\n\n- Papel: ${q} resmas\n\n| Item | Qtd. |\n| --- | --- |\n| Papel | ${q} |`;
    const { el, update } = mount(texto(250));
    update(texto(300));
    expect(el.byTag("h2")[0]!.textContent).toBe("Lote de 300");
    expect(el.byTag("li")[0]!.textContent).toContain("300 resmas");
    expect(el.byTag("td")[1]!.textContent).toBe("300");
    expect(el.textContent).not.toContain("250");
  });

  it("texto idêntico não remonta a prévia (mantém os mesmos nós)", () => {
    const { el, update } = mount("Texto estável.");
    const before = el.byTag("p")[0];
    update("Texto estável.");
    expect(el.byTag("p")[0]).toBe(before);
  });
});
