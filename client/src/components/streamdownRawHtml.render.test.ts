import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Streamdown } from "streamdown";
import { describe, expect, it } from "vitest";

/**
 * O parse5 8 só funciona com hast-util-raw >= 9.2.2: com a 9.1.0, o texto depois de HTML bruto sumia e um
 * segundo bloco HTML derrubava a renderização. Protege os overrides correspondentes do package.json.
 */
describe("Streamdown — HTML bruto no texto", () => {
  const render = (text: string) => renderToStaticMarkup(createElement(Streamdown, null, text));

  it("preserva o texto que vem depois de HTML bruto", () => {
    const html = render("<div>Início</div> fim do trecho");
    expect(html).toContain("Início");
    expect(html).toContain("fim do trecho");
  });

  it("renderiza markdown entre blocos de HTML bruto sem falhar", () => {
    const html = render("<div>\nTexto\n\nmais\n\n</div>");
    expect(html).toContain("Texto");
    expect(html).toContain("mais");
  });
});
