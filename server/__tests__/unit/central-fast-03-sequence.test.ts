/** CENTRAL-FAST-03: ordem das fases na Central. Textos sintéticos, sem documento real. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { safeText } from "../../domain/mcp/output";
import { FISCAL_RULE, isFiscal, judgmentNote, readNoticePhases, resolveSequence, type CertameDecision, type SequenceInput } from "../../domain/bidJudgment/phaseSequence";
import type { PageText } from "../../domain/bidJudgment/types";
import { orderOf, pickCodes, tabsFor } from "../../../client/src/components/judgment/view";

const INVERTS = "9.1. Nesta licitação, a fase de habilitação antecederá as fases de apresentação de propostas e lances e de julgamento, conforme justificativa constante do processo.";
const REGULAR = "9.1. A fase de habilitação ocorrerá após o julgamento das propostas.";
const page = (text: string, n = 1, documentId = "edital", state: PageText["state"] = "texto_nativo"): PageText => ({ documentId, fileName: `${documentId}.pdf`, page: n, state, text, confidence: null });
const NONE: CertameDecision = { status: "ausente" }, YES: CertameDecision = { status: "registrada", inverted: true, revision: 2 }, NO: CertameDecision = { status: "registrada", inverted: false, revision: 1 };
const run = (texts: string | PageText[], over: Partial<SequenceInput> = {}) => {
  const pages = typeof texts === "string" ? [page(texts)] : texts;
  return resolveSequence({ decision: NONE, notice: readNoticePhases(pages), reading: pages.length ? "completo" : "nenhum", modality: "Pregão Eletrônico", ...over });
};

describe("ordem das fases: fonte legítima, falta e conflito", () => {
  it("sem edital nem decisão, vale a regra geral, dita como regra geral", () => {
    const s = run([]); expect(s).toMatchObject({ order: "convencional", status: "regra_geral" }); expect(s.notes[0]).toContain("ainda não foi lido");
  });
  it("edital lido sem previsão: regra geral", () => expect(run("1. DO OBJETO\nAquisição de cadeiras.")).toMatchObject({ order: "convencional", status: "regra_geral" }));
  it("previsão expressa no edital inverte, com a origem e sem dizer que o ato motivado foi conferido", () => {
    const s = run(INVERTS); expect(s).toMatchObject({ order: "invertida", status: "definida" }); expect(s.sources[0]).toMatchObject({ documentId: "edital", page: 1 }); expect(s.notes.join(" ")).toContain("não foi conferido");
  });
  it("edital que afirma a ordem comum é convencional definida", () => expect(run(REGULAR)).toMatchObject({ order: "convencional", status: "definida" }));
  it("decisão registrada e edital de acordo", () => {
    expect(run(INVERTS, { decision: YES })).toMatchObject({ order: "invertida", status: "definida" });
    expect(run("Texto neutro.", { decision: NO })).toMatchObject({ order: "convencional", status: "definida" });
  });
  it.each<[string, string | PageText[], Partial<SequenceInput>]>([
    ["decisão de inverter sem edital lido", [], { decision: YES }],
    ["decisão de inverter sem previsão no edital", "Texto neutro.", { decision: YES }],
    ["decisão de inverter contra o edital", REGULAR, { decision: YES }],
    ["edital inverte e a decisão nega", INVERTS, { decision: NO }],
    ["edital inverte e a decisão não pôde ser consultada", INVERTS, { decision: { status: "indisponivel" } }],
    ["dois trechos opostos no edital", `${INVERTS}\n${REGULAR.replace("9.1", "12.4")}`, {}],
    ["leitura incompleta", INVERTS, { reading: "incompleto" }],
    ["previsão lida só de imagem", [page(INVERTS, 1, "edital", "ocr")], {}],
    ["retificação que suprime o item pelo número", [page(INVERTS), page("Fica suprimido o item 9.1 do edital.", 1, "retificacao")], {}],
    ["só a palavra inversão de fases", "Haverá inversão de fases neste certame.", {}],
  ])("%s: fica na ordem geral, a confirmar", (_, texts, over) => expect(run(texts, over)).toMatchObject({ order: "convencional", status: "a_confirmar" }));
  it.each([
    "A fase de habilitação antecederá as fases de propostas e de julgamento quando expressamente previsto no edital.",
    "A fase de habilitação antecederá o julgamento, desde que haja ato motivado da autoridade.",
    "A fase de habilitação antecederá o julgamento apenas para o lote 2.",
    "É vedado que a fase de habilitação antecederá o julgamento.",
    "A habilitação ocorrerá antes da abertura das propostas.",
    "A habilitação será realizada previamente à fase de propostas e lances.",
    "A fase de habilitação antecederá as fases referidas nos incisos III e IV do art. 17.",
    "Será adotada a inversão da ordem das fases, com a habilitação antes das propostas.",
    "As fases serão invertidas neste certame.",
    "O julgamento ocorrerá após a fase de habilitação.",
    "A habilitação será analisada antes do julgamento.",
    "Para o lote 3, a fase de habilitação antecederá o julgamento.",
    "A critério da Administração, a fase de habilitação antecederá o julgamento.",
    "A fase de habilitação antecederá o julgamento. Esta regra vale apenas para o lote 2.",
  ])("auditoria: condição, alcance parcial ou redação indireta fica a confirmar: %s", (t) => expect(run(t)).toMatchObject({ order: "convencional", status: "a_confirmar" }));
  it.each([
    "A etapa de habilitação antecederá, nos termos do art. 17, § 1º, as etapas de propostas e julgamento.",
    "A fase de habilitação, nos termos do art. 17, § 1º, da Lei nº 14.133/2021, antecederá as fases de apresentação de propostas e de julgamento.",
    "A fase de habilitação, mediante ato motivado, antecederá as fases de propostas e julgamento.",
    "ITEM 9 - DA HABILITAÇÃO\nA fase de habilitação antecederá as fases de propostas e julgamento.",
    "A fase de habilitação antecederá o julgamento, sem alteração dos prazos.",
    "Nos termos do art. 17, § 1º, a fase de habilitação antecederá as fases de apresentação de propostas e de julgamento.",
  ])("auditoria: previsão expressa com citação da lei inverte: %s", (t) => expect(run(t)).toMatchObject({ order: "invertida", status: "definida" }));
  it.each(["Os documentos de habilitação serão enviados antes da abertura das propostas.", "Encerrada a disputa, inicia-se a habilitação do vencedor.", "O julgamento das propostas ocorrerá na sessão pública.", "Após o julgamento, será verificada a habilitação do licitante mais bem classificado."])("fluxo comum não vira dúvida: %s", (t) => expect(run(t).status).toBe("regra_geral"));
  it("frase que continua na página seguinte é lida inteira, com origem na página em que começa", () => {
    const cut = INVERTS.indexOf("de apresentação"), s = run([page(INVERTS.slice(0, cut), 4), page(INVERTS.slice(cut), 5)]);
    expect(s).toMatchObject({ order: "invertida", status: "definida" }); expect(s.sources[0].page).toBe(4);
  });
  it.each([
    "A fase de habilitação poderá anteceder as fases de propostas e julgamento, mediante ato motivado.",
    "Caso haja previsão, a fase de habilitação antecederá o julgamento.",
    "No certame anterior, a fase de habilitação antecedeu; a fase de habilitação antecederá o julgamento no certame anterior.",
    "A fase de habilitação antecederá a assinatura do contrato, e a proposta vencedora integra o ajuste.",
    "A fase de habilitação antecederá o julgamento dos recursos.",
    "Não haverá inversão de fases.",
    "Fase de habilitação antecederá a fase de julgamento? ( ) Sim (X) Não",
    "A minuta anterior previa que a fase de habilitação antecederá o julgamento.",
    "Este certame não adotará inversão de fases.",
  ])("não inverte por menção, condição ou outro assunto: %s", (text) => expect(run(text).order).toBe("convencional"));
  it("modalidade própria avisa que a ordem é só para navegar", () => expect(run([], { modality: "Leilão" }).notes.join(" ")).toContain("rito próprio"));
  it("texto longo e repetitivo não trava a leitura", () => {
    const began = Date.now(); for (const t of ["a fase de habilitação antecederá " + "a   as   de   ".repeat(20_000), "fase de habilitação ".repeat(20_000), "inversão de fases ".repeat(5_000), " ".repeat(200_000)]) readNoticePhases([page(t)]);
    expect(Date.now() - began).toBeLessThan(5_000);
  });
  it("mesma entrada, mesma saída", () => expect(run(INVERTS, { decision: YES })).toEqual(run(INVERTS, { decision: YES })));
  it("editais sintéticos do repositório: nenhum vira inversão sem a cláusula; com ela, viram", () => {
    const dir = path.resolve(__dirname, "../../../docs/audits/doc-readiness-01/synthetic-md"), files = readdirSync(dir).filter((f) => f.startsWith("edital-")); expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const text = readFileSync(path.join(dir, f), "utf8"), s = run(text), clause = /habilitação antecederá as fases/.test(text);
      expect([f, s.order]).toEqual([f, clause ? "invertida" : "convencional"]);
      if (!clause && s.status !== "a_confirmar") expect(run(`${text}\n\n99.1. ${INVERTS.slice(5)}`).order === "invertida" || s.status === "definida").toBe(true);
    }
  });
});

describe("regularidade fiscal e navegação", () => {
  it("só as Fazendas contam como fiscais", () => {
    expect((["cnd_federal", "cnd_estadual", "cnd_municipal", "fgts", "cndt"] as const).map((kind) => isFiscal({ kind } as never))).toEqual([true, true, true, false, false]);
  });
  const fact = (type: "aceitacao" | "desclassificacao" | "lance_final" | "habilitacao", lot = "") => ({ type, lot }), NONE = "Nenhuma aceitação de proposta está registrada", RANK = "A Central não registra a classificação final";
  it("julgamento não concluído: lance final e habilitação não contam como aceitação", () => {
    for (const facts of [[], [fact("lance_final")], [fact("habilitacao", "Lote 1")]]) { const n = judgmentNote({ lots: [] }, facts); expect(n).toContain(NONE); expect(n).toContain(RANK); }
  });
  it("aceitação de um lote não vale para o outro, nem quando a grafia é duvidosa", () => {
    const n = judgmentNote({ lots: ["Lote 1", "Lote 2"] }, [fact("aceitacao", "Lote 01")]);
    expect(n).toContain("registrada para: Lote 01."); expect(n).toContain("Sem aceitação registrada especificamente para: Lote 2.");
    expect(judgmentNote({ lots: ["Lote 1"] }, [fact("aceitacao", "Item 1")])).toContain("Sem aceitação registrada especificamente para: Lote 1.");
    expect(judgmentNote({ lots: ["Lote Norte"] }, [fact("aceitacao", "Lote 2")])).toContain("Sem aceitação registrada especificamente para: Lote Norte.");
    expect(judgmentNote({ lots: ["Lote 1", "Lote 2"] }, [fact("aceitacao", "Lote 1 e Lote 2")])).not.toContain("Sem aceitação");
    expect(judgmentNote({ lots: [] }, [fact("aceitacao", "Lote 1")])).toContain("não vale para outro lote");
  });
  it("rótulo que não é só número exige igualdade: na dúvida, a aceitação não vale para o outro lote", () => {
    const missing = (lots: string[], accepted: string[]) => /especificamente para: (.*?)\. (?:Há|Aceit)/.exec(judgmentNote({ lots }, accepted.map((l) => fact("aceitacao", l))))?.[1] ?? "";
    for (const [mine, other] of [["Lote 1A", "Lote 1B"], ["Lote 1-A", "Lote 1-B"], ["Lote 1 A", "Lote 1 B"], ["Lote 1 (cota principal)", "Lote 1 (cota reservada)"], ["Lote 1 Item 2", "Lote 2 Item 1"], ["Ampla 1", "Reservada 1"]]) expect(missing([mine, other], [mine])).toBe(other);
    expect(missing(["Lote 1", "Lote 2"], ["Lote 1 (exceto lote 2)"])).toBe("Lote 1, Lote 2"); expect(missing(["Lote 1", "Lote 3"], ["Lote 1, item 3"])).toBe("Lote 1, Lote 3");
    expect(missing(["Lotes 1 a 3"], ["Lote 1", "Lote 2", "Lote 3"])).toBe(""); expect(missing(["Lotes 1 a 3"], ["Lote 1", "Lote 3"])).toBe("Lotes 1 a 3"); expect(missing(["Lote 1", "Lote 2"], ["Lotes nº 1 e 2"])).toBe("");
    for (const range of ["Lote 1 a Lote 3", "Lotes 3 a 1"]) expect(missing([range], ["Lote 1", "Lote 3"])).toBe(range); expect(missing(["Lotes 1 a 600"], ["Lotes 1 a 500"])).toBe("Lotes 1 a 600");
  });
  it("rótulo de lote não formata o texto e lista longa é resumida", () => {
    expect(judgmentNote({ lots: [] }, [fact("aceitacao", "Lote 1\n# DECISÃO")])).not.toContain("\n");
    expect(judgmentNote({ lots: Array.from({ length: 40 }, (_, k) => `Lote ${k + 1}`) }, [fact("aceitacao", "Lote 1")])).toContain("e mais 29");
  });
  it("o maior aviso possível cabe inteiro na resposta do assistente", () => {
    const lots = Array.from({ length: 30 }, (_, k) => `${"Lote de pavimentação sintética X".repeat(2).slice(0, 36)} ${k + 10}`), facts = lots.slice(0, 15).flatMap((l) => [fact("aceitacao", l), fact("desclassificacao", l)]);
    const note = `${FISCAL_RULE} ${judgmentNote({ lots }, [...facts, fact("aceitacao")])}`; expect(note.length).toBeGreaterThan(1500); expect(safeText(note, 2500)).toBe(note);
  });
  it("aceitação sem lote fica a conferir, e nenhuma aceitação vira classificação final", () => {
    const n = judgmentNote({ lots: ["Lote 1", "Lote 2"] }, [fact("aceitacao")]); expect(n).toContain("sem indicar lote ou item"); expect(n).toContain("Aceitação não comprova a classificação final."); expect(n).toContain(RANK);
  });
  it("resultados distintos por lote e desclassificação aparecem para a pessoa conferir", () => {
    const n = judgmentNote({ lots: ["Lote 1", "Lote 2"] }, [fact("aceitacao", "Lote 1"), fact("desclassificacao", "Lote 2")]);
    expect(n).toContain("registrada para: Lote 1."); expect(n).toContain("Há desclassificação registrada (Lote 2)");
  });
  it("as abas mudam de ordem e nunca somem", () => {
    const keys = (o: "convencional" | "invertida") => tabsFor(o).map(([k]) => k);
    expect(keys("convencional")).toEqual(["preparacao", "requisitos", "proposta", "planilha", "habilitacao", "sessao"]);
    expect(keys("invertida")).toEqual(["preparacao", "requisitos", "habilitacao", "proposta", "planilha", "sessao"]);
    expect([...keys("invertida")].sort()).toEqual([...keys("convencional")].sort());
  });
  it("a ordem escolhida para navegar vale sobre a indicada; valor estranho no endereço é ignorado", () => {
    expect([orderOf(null, undefined), orderOf(null, "invertida"), orderOf("convencional", "invertida"), orderOf("x", "invertida")]).toEqual(["convencional", "invertida", "convencional", "invertida"]);
  });
  it("ponto fiscal só entra quando a pessoa marca", () => {
    expect(pickCodes(["P1", "P2"], new Set(["P2"]), new Set(), new Set())).toEqual(["P1"]);
    expect(pickCodes(["P1", "P2"], new Set(["P2"]), new Set(["P1"]), new Set(["P2"]))).toEqual(["P2"]);
  });
});
