/** LICIGOV-FAST-DOC-JOURNEY-01 — regras puras: atualidade, observações de leitura, quantidades do ofício, revisão da Pesquisa e linha do tempo. */
import { describe, expect, it } from "vitest";
import { compareWithDemand } from "../../domain/demandDocumentQuantities";
import { excerptStillPresent } from "../../domain/proposalConference";
import { demandTableOf } from "../../services/demandDocumentService";
import { changedExcerpts, changeLabel, currencyFileNotices, describeChanges, type DocumentCurrency } from "../../domain/documentCurrency";
import { catalogNote, draftReadingNotes, unpracticedActs } from "../../domain/draftReadingNotes";
import { priceResearchReview } from "../../domain/priceResearchReview";
import type { PriceSources, SourceItem } from "../../domain/priceResearchSources";
import { confirmedFieldsOf, suggestionSummary, withSuggestionTrail } from "../../domain/suggestionTrail";

const currency = (over: Partial<DocumentCurrency>): DocumentCurrency => ({
  kind: "edital", label: "Edital", state: "OUTDATED", revision: 1, contentHash: "h", updatedAt: null, composedByTemplate: true, humanEdited: false,
  changes: [{ key: "preliminary:TR", label: "Termo de Referência (minuta)" }], changedExcerpts: [], suggestions: null, updateFirst: null, reason: null, notes: [],
  base: { document: "tr", label: "Termo de Referência", usedRevision: 1, currentRevision: 2, stale: true, changedExcerpts: [] }, ...over,
});

describe("atualidade da minuta", () => {
  it("trechos novos: sem marcador pendente, sem formatação e no máximo três", () => {
    const used = "## Entrega\n\nLocal: Almoxarifado.";
    expect(changedExcerpts(used, "## Entrega\n\nLocal: **Almoxarifado, sala 2**.\n\n[REVISAR: prazo não informado]")).toEqual(["Local: Almoxarifado, sala 2."]);
    expect(changedExcerpts("", "linha um\nlinha dois\nlinha três\nlinha quatro")).toHaveLength(3);
    expect(changedExcerpts(used, used)).toEqual([]);
  });
  it("rótulos em linguagem do servidor; chave desconhecida nunca aparece crua", () => {
    expect(changeLabel("source:politica").label).toBe("Perfil de Licitações do órgão");
    expect(changeLabel("source:interno_x").label).toBe("Dados do processo");
    expect(describeChanges(currency({}))).toBe("Termo de Referência (esta minuta usou a versão 1; a vigente é a 2)");
  });
  it("aviso do arquivo: só na minuta desatualizada ou anterior; atual e emitida saem sem ele", () => {
    expect(currencyFileNotices(currency({}))[0]).toMatch(/^MINUTA DESATUALIZADA/);
    expect(currencyFileNotices(currency({}), { revision: 1, currentRevision: 3 })).toEqual([expect.stringMatching(/^VERSÃO ANTERIOR DA MINUTA.*versão 1.*a 3/)]);
    for (const state of ["CURRENT", "ISSUED", "NOT_VERIFIABLE"] as const) expect(currencyFileNotices(currency({ state }))).toEqual([]);
    expect(currencyFileNotices(null)).toEqual([]);
  });
});

describe("observações de leitura", () => {
  const TR = "**Aprovação.** Aprovo este Termo de Referência.\n\nO objeto é parcelado conforme a justificativa de parcelamento do Estudo Técnico Preliminar.";
  it("aprovação e declaração escritas no modelo são indicadas como ainda não praticadas, e o arquivo diz isso", () => {
    expect(unpracticedActs(TR)).toEqual([expect.objectContaining({ code: "ATO_NAO_PRATICADO", excerpt: "Aprovação. Aprovo este Termo de Referência." })]);
    expect(unpracticedActs("A unidade declara que as informações deste documento são verdadeiras.")).toHaveLength(1);
    expect(unpracticedActs("Não autorizo a contratação.")).toEqual([]);
    expect(unpracticedActs("A autoridade competente decidirá sobre a aprovação deste documento.")).toEqual([]);
    expect(currencyFileNotices(currency({ state: "CURRENT", notes: unpracticedActs(TR) }))).toEqual([expect.stringContaining("ATOS AINDA NÃO PRATICADOS")]);
  });
  it("remissão do TR ao parcelamento só vira observação enquanto o ETP estiver pendente", () => {
    const pending = "[REVISAR: trecho condicionado a decisão pendente — Parcelamento do objeto; nenhuma alternativa foi escolhida]";
    expect(draftReadingNotes("tr", TR, { etp: pending }).map((n) => n.code)).toEqual(["ATO_NAO_PRATICADO", "REMISSAO_PENDENTE"]);
    expect(draftReadingNotes("tr", TR, { etp: "O objeto será parcelado." }).map((n) => n.code)).toEqual(["ATO_NAO_PRATICADO"]);
  });
  it("Mapa de Riscos citado e vazio é indicado; com risco registrado, não", () => {
    const etp = (row: string) => `Os riscos da contratação estão identificados no **Anexo — Mapa de Riscos**.\n\n## ANEXO I — MAPA DE RISCOS\n\n| Risco | Impacto |\n| --- | --- |\n${row}`;
    expect(draftReadingNotes("etp", etp("")).map((n) => n.code)).toEqual(["MAPA_RISCOS_VAZIO"]);
    expect(draftReadingNotes("etp", etp("| Atraso | Médio |"))).toEqual([]);
  });
  it("coluna de catalogação: distingue sugestão em análise de item sem pesquisa e some quando tudo está confirmado", () => {
    const text = "| Item | Código de catalogação |";
    expect(catalogNote({ total: 4, confirmed: 1, suggested: 2, withoutSuggestion: 1 }, text)[0].text).toContain("em 3 de 4 itens: 2 com código sugerido, aguardando confirmação e 1 sem classificação pesquisada");
    expect(catalogNote({ total: 4, confirmed: 4, suggested: 0, withoutSuggestion: 0 }, text)).toEqual([]);
    expect(catalogNote({ total: 4, confirmed: 0, suggested: 0, withoutSuggestion: 4 }, "sem a coluna")).toEqual([]);
  });
});

describe("quantidades do documento da demanda", () => {
  const HEAD = "| Item | Descrição | Quantidade | Unidade |\n| --- | --- | --- | --- |\n";
  const table = (...rows: string[][]) => HEAD + rows.map((r, i) => `| ${i + 1} | ${r.join(" | ")} |`).join("\n");
  const A4 = ["Papel A4", "1.240", "Resma"], CANETA = ["Caneta azul", "600", "Unidade"];
  it("lê a tabela inteira ou nada", () => {
    const read = demandTableOf(`Ofício\n\n${table(A4, CANETA)}\n\nAtenciosamente`)!;
    expect(read.rows.map((r) => r.quantity)).toEqual([1240, 600]);
    expect(read.text).toBe("1) Papel A4: 1.240 Resma; 2) Caneta azul: 600 Unidade");
    for (const bad of [["Caneta azul", "", "Unidade"], ["", "600", "Unidade"], ["Caneta azul", "a definir", "Unidade"]]) expect(demandTableOf(table(A4, bad))).toBeNull();
    expect(demandTableOf(`${table(A4)}\n\n${table(CANETA)}`)).toBeNull();
    expect(demandTableOf("Sem tabela: 600 canetas")).toBeNull();
  });
  it("revisão humana do ofício prevalece: quantidade trocada e linha incluída são lidas, e número igual em outra coluna não confunde", () => {
    expect(demandTableOf(table(["Papel A4", "900", "Resma"]))!.rows[0].quantity).toBe(900);
    expect(demandTableOf(table(["Papel A4", "1.240", "Resma"], CANETA, ["Borracha", "12", "Unidade"]))!.rows).toHaveLength(3);
    expect(demandTableOf("| Item | Descrição | Quantidade | Unidade |\n| --- | --- | --- | --- |\n| 10 | Papel A4 | 25 | Resma |")!.rows[0].quantity).toBe(25);
  });
  it("a evidência é trecho literal do documento: continua presente enquanto a tabela não muda e deixa de estar quando muda", () => {
    const doc = `Ofício\n\n${table(A4, CANETA)}\n\nFim`;
    const { excerpt } = demandTableOf(doc)!;
    expect(excerptStillPresent(excerpt, doc)).toBe(true);
    expect(excerptStillPresent(excerpt, `Novo parágrafo.\n\n${doc}`)).toBe(true);
    expect(excerptStillPresent(excerpt, doc.replace("600", "601"))).toBe(false);
  });
  it("compara sem converter unidade e sem ligar itens ambíguos", () => {
    const rows = [{ description: "Papel A4", unit: "Resma", quantity: 240 }, { description: "Caneta azul", unit: "Unidade", quantity: 600 }];
    const c = compareWithDemand(rows, [{ key: "a", description: "Papel A4", unit: "Resma", quantity: 200 }, { key: "b", description: "Caneta azul", unit: "Caixa", quantity: 600 }]);
    expect(c.matches.map((m) => [m.key, m.relation])).toEqual([["a", "different"], ["b", "unit_differs"]]);
    const dup = compareWithDemand(rows, [{ key: "a", description: "Papel A4", unit: "Resma", quantity: 1 }, { key: "b", description: "Papel A4", unit: "Resma", quantity: 2 }]);
    expect(dup.matches).toEqual([]);
    expect(dup.unmatched).toHaveLength(2);
  });
});

describe("revisão da Pesquisa de Preços", () => {
  const sources = (over: Partial<PriceSources>): PriceSources => ({ rows: [], excluded: { ficticia: 0, sem_origem: 0, item_rejeitado: 0 }, awaitingReview: 0, withoutPrice: 0, fewerThanThree: [], ...over });
  const item = (description: string, values: number[], status = "aprovado"): SourceItem => ({ id: description, description, unit: "un", quantity: 1, status, sourceState: "current", suppliers: values.map((value, i) => ({ name: `F${i + 1}`, value })) as never });
  it("explica o quadro vazio e aponta preço discrepante e amostra pequena; item rejeitado não entra na análise", () => {
    const r = priceResearchReview({ sources: sources({ excluded: { ficticia: 5, sem_origem: 0, item_rejeitado: 0 } }), items: [item("Pasta", [3, 3.2, 9.9]), item("Grampeador", [30, 32]), item("Rejeitado", [1, 99], "rejeitado")], rejectedOnImport: 1 });
    expect(r).toMatchObject({ registered: 5, listed: 0 });
    expect(r.notes.map((n) => n.code)).toEqual(["FORA", "RECUSADAS", "DISCREPANTE", "POUCAS"]);
    expect(r.notes[2].text).toContain("Pasta: R$ 9,90 de F3");
    expect(JSON.stringify(r.notes)).not.toContain("Rejeitado");
  });
  it("sem cotação cadastrada não há o que dizer", () => {
    expect(priceResearchReview({ sources: null, items: [], rejectedOnImport: 0 })).toEqual({ registered: 0, listed: 0, notes: [] });
  });
});

describe("sugestões conferidas na linha do tempo", () => {
  const NOTE = "Proposta de IA com origem conferida pelo servidor. Execução e1, correlação c1; documento importado 7 rev. 2 (sha256 abc); campos: dfd.a, dfd.b; alterados antes do registro: dfd.b.";
  it("lê só o formato gravado pelo servidor", () => {
    expect(confirmedFieldsOf(NOTE)).toEqual({ names: ["dfd.a", "dfd.b"], edited: 1 });
    expect(confirmedFieldsOf("Execução e1; dados do processo, sem documento importado; campos: etp.x; sugestão técnica, sem apoio em documento: etp.x.")).toEqual({ names: ["etp.x"], edited: 0 });
    expect(confirmedFieldsOf("Registro de dados do processo")).toBeNull();
    expect(suggestionSummary(["a", "b"], 1, (n) => `Dado ${n}`)).toBe("2 sugestões da IA conferidas e registradas: Dado a; Dado b (1 ajustada antes do registro).");
  });
  it("entra pela data de gravação, sem mudar a ordem dos eventos gravados", () => {
    const e = (id: string, order: number, createdAt: string) => ({ id, order, createdAt, eventType: "change", actor: "1", summary: id, refId: "" });
    const out = withSuggestionTrail([e("a", 1, "2027-01-01T10:00:00.000Z"), e("b", 2, "2027-01-01T12:00:00.000Z")], [e("s", 0, "2027-01-01T11:00:00.000Z"), e("z", 0, "2027-01-01T13:00:00.000Z")]);
    expect(out.map((x) => x.id)).toEqual(["a", "s", "b", "z"]);
  });
});
