/**
 * DOC-UX-01 — o que a pessoa VÊ na leitura da revisão (react-dom/server, sem jsdom): BLL real, revisão identificada, aviso de
 * que não é documento oficial, campos como `[Rótulo]`, alternativas sem seleção, anexos navegáveis e acesso direto antes de decidir.
 */
import { beforeAll, describe, expect, it } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildTemplateReadingView } from "../../../../server/domain/institutionalTemplates/readingView";
import { MODEL_PACKAGES } from "../../../../server/services/institutionalTemplates/modelPackages";
import { READING_NOTICE, readingAnchorId, readingFieldPlaceholder, type RevisionReadingResult } from "@/lib/institutionalTemplatesReading";

let Content: typeof import("./RevisionReadingView").RevisionReadingContent;
beforeAll(async () => {
  (globalThis as { React?: unknown }).React = React;
  Content = (await import("./RevisionReadingView")).RevisionReadingContent;
});

const BLL = MODEL_PACKAGES[0];
const data = {
  revision: { id: "rev_e62297e1", identityId: "idt_1", revision: 1, status: "DRAFT", semanticHash: "f".repeat(64), hashVersion: "tpl-hash/1", catalogVersion: BLL.catalog.version, astSchema: "tpl-ast/2" },
  documentKind: "edital",
  view: buildTemplateReadingView(BLL.ast, BLL.catalog),
  sideEffects: { persisted: false, composed: false, aiCalled: false, officialDocumentCreated: false, issued: false, published: false, processTouched: false },
} as unknown as RevisionReadingResult;

describe("DOC-UX-01 — leitura documental da revisão (render)", () => {
  const html = () => renderToStaticMarkup(React.createElement(Content, { data }));

  it("identifica a revisão exata e declara que não é documento oficial nem minuta composta", () => {
    const out = html();
    expect(out).toContain("Revisão 1");
    expect(out).toContain("rev_e62297e1");
    expect(out).toContain(BLL.catalog.version);
    expect(out).toContain(READING_NOTICE.slice(0, 40));
    expect(out).not.toMatch(/MINUTA — NÃO EMITIDA|documento oficial emitido/);
  });

  it("documento legível: títulos de capítulos, campos como [Rótulo], alternativas não selecionadas, anexos com âncora no sumário", () => {
    const out = html();
    expect(out).toContain("DO OBJETO");
    expect(out).toContain("Alternativas de cláusula");
    expect(out).toContain("nenhuma está selecionada aqui");
    expect(out).toContain("Aplica-se quando");
    expect(out).toContain("Conteúdo a elaborar no processo");
    const firstField = data.view.fields.find((f) => f.renderable)!;
    expect(out).toContain(readingFieldPlaceholder(firstField.label).replace(/&/g, "&amp;"));
    for (const a of data.view.toc.filter((t) => t.kind === "annex")) expect(out).toContain(`href="#${readingAnchorId(a.anchor)}"`);
    expect(out).not.toMatch(/\{\{|<script/);
  });

  it("acesso direto à leitura: aba própria, botão na revisão selecionada e na confirmação de ato (sem registrar nada)", () => {
    const page = readFileSync(path.resolve(__dirname, "../../pages/InstitutionalTemplateDetail.tsx"), "utf8");
    expect(page).toMatch(/<TabsTrigger value="leitura">Leitura do documento<\/TabsTrigger>/);
    expect(page).toContain("<RevisionReadingView revisionId={selectedId} />");
    expect(page).toMatch(/Ler esta revisão/);
    expect(page).toMatch(/setSelectedId\(pending\.revision\.id\); setPending\(null\); setTab\("leitura"\)/);
  });

  it("âncora segura (sem caracteres arbitrários no id HTML)", () => {
    expect(readingAnchorId("anexo i<script>")).toBe("leitura-anexo_i_script_");
  });
});
