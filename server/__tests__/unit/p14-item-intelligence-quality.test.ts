/**
 * PROMPT 14 — Frente D — qualidade da IA nos Itens Inteligentes.
 *  (1) Contrato de saída da proposta de descrição: respostas cruas/truncadas da homologação NUNCA viram proposta.
 *  (2) Granularidade por produto: mouse não recebe processador/memória/armazenamento/tela.
 */
import { describe, expect, it } from "vitest";
import { interpretItemDescriptionOutput, ITEM_DESCRIPTION_RESPONSE_SCHEMA } from "../../domain/itemDescriptionProposalContract";
import { analyzeItemSpecification } from "../../domain/contractItemIntelligence";
import { getPromptBuilder } from "../../services/cognitive/promptBuilders";

const ORIGINAL = "Notebook";

describe("P14 Frente D — contrato da proposta de descrição (respostas reais da homologação)", () => {
  const homologationOutputs = [
    "```json { \"conteúdo\": \"Notebook (computador portátil), equipado com process",
    "```json { \"conteudo\": \"Notebook, processador com desempenho mínimo de [defin",
    "### CONTEÚDO Monitor de vídeo, tecnologia LED, tela de 24 polegadas,",
    "### Conteúdo MOUSE ÓPTICO, conexão USB, com fio, sensor óptico com resolução de",
  ];
  it.each(homologationOutputs)("rejeita saída truncada/rotulada: %s", (raw) => {
    const r = interpretItemDescriptionOutput({ raw, finishReason: "stop", originalDescription: ORIGINAL });
    expect(r.ok).toBe(false);
  });

  it("finishReason max_tokens é autoritativo — mesmo texto 'completo' é rejeitado como truncado", () => {
    const r = interpretItemDescriptionOutput({ raw: JSON.stringify({ descricao: "Mouse óptico, conexão USB, com fio." }), finishReason: "max_tokens", originalDescription: "Mouse" });
    expect(r).toMatchObject({ ok: false, reason: "truncated" });
    if (!r.ok) expect(r.message).toMatch(/original foi preservada/);
  });

  it("JSON conforme e completo é aceito, com pendências separadas", () => {
    const r = interpretItemDescriptionOutput({
      raw: JSON.stringify({ descricao: "Mouse óptico, conexão USB com fio, botão de rolagem, ambidestro, [definir: resolução (usual 1000 dpi)].", pendencias: ["resolução do sensor"] }),
      finishReason: "stop", originalDescription: "Mouse",
    });
    expect(r).toMatchObject({ ok: true, pending: ["resolução do sensor"] });
  });

  it("JSON em cerca só é aceito se íntegro; cerca com JSON aberto é truncamento", () => {
    expect(interpretItemDescriptionOutput({ raw: "```json\n{\"descricao\": \"Monitor LED de 24 polegadas, Full HD, HDMI.\"}\n```", finishReason: "stop", originalDescription: "Monitor" }).ok).toBe(true);
    expect(interpretItemDescriptionOutput({ raw: "{\"descricao\": \"Monitor LED de 24", finishReason: "stop", originalDescription: "Monitor" })).toMatchObject({ ok: false, reason: "truncated" });
  });

  it("rejeita rótulos de geração, fragmento sem fechamento e encolhimento drástico", () => {
    expect(interpretItemDescriptionOutput({ raw: JSON.stringify({ descricao: "Conteúdo: Notebook com SSD." }), finishReason: "stop", originalDescription: ORIGINAL })).toMatchObject({ ok: false, reason: "generation_labels" });
    expect(interpretItemDescriptionOutput({ raw: JSON.stringify({ descricao: "Notebook com processador de" }), finishReason: "stop", originalDescription: ORIGINAL })).toMatchObject({ ok: false, reason: "incomplete_sentence" });
    expect(interpretItemDescriptionOutput({ raw: JSON.stringify({ descricao: "Detergente." }), finishReason: "stop", originalDescription: "Detergente líquido neutro, biodegradável, frasco de 500 ml, regularizado na ANVISA" })).toMatchObject({ ok: false, reason: "too_short" });
    expect(interpretItemDescriptionOutput({ raw: JSON.stringify({ outro: "x" }), finishReason: "stop", originalDescription: ORIGINAL })).toMatchObject({ ok: false, reason: "malformed" });
    expect(interpretItemDescriptionOutput({ raw: "", finishReason: "stop", originalDescription: ORIGINAL })).toMatchObject({ ok: false, reason: "empty" });
  });

  it("builder: com schema declarado NÃO pede 'SAÍDA ESTRUTURADA (conteúdo, reasoning…)'", () => {
    const withSchema = getPromptBuilder("DOCUMENT_IMPROVEMENT").build({ query: "x", hasResponseSchema: true });
    expect(withSchema.user).not.toMatch(/SAÍDA ESTRUTURADA/);
    expect(withSchema.user).toMatch(/SOMENTE com o objeto JSON/);
    const without = getPromptBuilder("DOCUMENT_IMPROVEMENT").build({ query: "x" });
    expect(without.user).toMatch(/SAÍDA ESTRUTURADA/); // comportamento anterior preservado sem schema
    expect(ITEM_DESCRIPTION_RESPONSE_SCHEMA.schema.required).toEqual(["descricao"]);
  });
});

describe("P14 Frente D — inteligência técnica proporcional ao produto", () => {
  const labels = (d: string, u = "UN") => {
    const a = analyzeItemSpecification({ description: d, unit: u });
    return { a, text: [...a.findings.map((f) => `${f.message} ${f.suggestion}`), ...a.suggestedRequirements].join(" | ").toLowerCase() };
  };

  it("mouse: conexão/sensor — nunca processador, memória, armazenamento ou tela", () => {
    const { a, text } = labels("Mouse");
    expect(a.category).toBe("Periférico (mouse/teclado)");
    expect(text).not.toMatch(/processador|memória|armazenamento|tela/);
    expect(text).toMatch(/conexão/);
  });

  it("mouse já descrito: atributos presentes são reconhecidos como existentes", () => {
    const { a } = labels("Mouse óptico, conexão USB com fio, ambidestro, 1000 dpi");
    expect(a.presentAttributes).toEqual(expect.arrayContaining(["conexão", "sensor/layout", "ergonomia/compatibilidade"]));
    expect(a.findings.filter((f) => f.kind === "missing_attribute")).toHaveLength(0);
  });

  it("notebook: processador, memória, armazenamento e tela", () => {
    const { a, text } = labels("Notebook");
    expect(a.category).toBe("Computador/notebook");
    for (const t of ["processador", "memória", "armazenamento", "tela"]) expect(text).toContain(t);
  });

  it("monitor: tamanho, resolução e conexões — sem processador/memória", () => {
    const { a, text } = labels("Monitor de vídeo LED");
    expect(a.category).toBe("Monitor de vídeo");
    expect(text).toMatch(/resolução/);
    expect(text).not.toMatch(/processador|memória ram/);
    expect(labels("Monitor LED 24 polegadas Full HD com HDMI e garantia de 12 meses").a.completeness).toBe("adequada");
  });

  it("materiais de limpeza e de expediente têm atributos próprios", () => {
    expect(labels("Detergente líquido").a.category).toBe("Produto de limpeza/higiene");
    expect(labels("Vassoura").a.category).toBe("Utensílio de limpeza");
    expect(labels("Saco de lixo 100 litros").a.category).toBe("Produto de limpeza/higiene");
    const papel = labels("Papel sulfite", "RESMA");
    expect(papel.a.category).toBe("Papel para impressão");
    expect(papel.text).toMatch(/gramatura/);
    expect(papel.text).not.toMatch(/processador/);
  });

  it("serviço comum (capacitação): escopo, forma, carga horária e aceite — sem atributos de bens", () => {
    const { a, text } = labels("Capacitação de servidores em Lei 14.133/2021", "SV");
    expect(a.category).toBe("Serviço comum");
    expect(text).toMatch(/escopo|conteúdo programático/);
    expect(text).toMatch(/carga horária/);
    expect(text).not.toMatch(/embalagem|processador|gramatura/);
  });
});
