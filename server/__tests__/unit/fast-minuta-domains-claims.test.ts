/** LICIGOV-FAST MINUTA PRIMEIRO — afirmações dos modelos de Contratação Direta, aditivo e extinção: só com o registro que as sustenta. */
import { describe, expect, it } from "vitest";
import type { Inline2 } from "../../domain/institutionalTemplates/ast2";
import { flattenInline } from "../../domain/institutionalTemplates/candidateDerivation";
import { guardUnprovenClaims, UNPROVEN_CLAIM_RULES, type ClaimValues } from "../../domain/institutionalTemplates/unprovenClaims";
// Importado antes do serviço de composição de propósito: os dois se importam e a ordem não pode quebrar o provedor.
import { domainDraftFacts } from "../../services/institutionalTemplates/draftFacts.domains";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";

const paragraphs: Inline2[][] = [];
JSON.stringify(MODEL_PACKAGES.map((p) => p.ast), (_k, v) => { if (v && v.t === "paragraph") paragraphs.push(v.inline); return v; });
const render = (start: string, values: ClaimValues): string => {
  const rule = UNPROVEN_CLAIM_RULES.find((r) => r.paragraph.startsWith(start))!;
  return flattenInline(guardUnprovenClaims(paragraphs.find((i) => flattenInline(i) === rule.paragraph)!, values));
};
const markers = (text: string) => (text.match(/\[REVISAR:/g) ?? []).length;

const limites = (acrescimos: number, supressoes: number, limite = 25) => [{ rubrica: "Valor inicial atualizado" }, { rubrica: "Acréscimos acumulados", percentual: acrescimos }, { rubrica: "Supressões acumuladas", percentual: supressoes }, { rubrica: "Limite aplicável", percentual: limite }];

describe("afirmações com registro parcial e completo", () => {
  it.each<[string, ClaimValues, ClaimValues, string]>([
    ["A despesa foi estimada", { "julgamento.valorEstimado": 100 }, { "julgamento.valorEstimado": 100, "pesquisaPrecos.referencia": { documentId: "d", version: 1 } }, "A despesa foi estimada"],
    ["Os emitentes da garantia", {}, { "extincao.dataNotificacaoGarantidor": "2026-10-01" }, "foram notificados"],
    ["As alterações quantitativas e qualitativas", { "contrato.quadroLimitesArt125": [] }, { "contrato.quadroLimitesArt125": limites(10, 0) }, "observam os limites"],
    ["Inexigibilidade — profissional do setor artístico", { "cd.nomeArtista": "Artista Sintético" }, { "cd.comprovacaoConsagracao": "clipping sintético", "cd.documentoEmpresarioExclusivo": "contrato sintético" }, "de forma permanente e contínua"],
    ["Inexigibilidade — aquisição ou locação de imóvel", { "cd.avaliacaoImovel": "laudo" }, { "cd.avaliacaoImovel": "laudo", "cd.certificacaoImoveisPublicos": "certidão", "cd.singularidadeImovel": "razões" }, "tornam necessária a sua escolha"],
    ["O CONTRATADO foi notificado", { "extincao.dataNotificacao": "2026-10-01", "extincao.referenciaDecisao": "D 1" }, { "extincao.dataNotificacao": "2026-10-01", "extincao.prazoDefesa": "15 dias", "extincao.situacaoDefesa": "apresentado defesa", "extincao.referenciaDecisao": "D 1" }, "assegurados o contraditório"],
    ["Não há, na data deste termo", {}, { "extincao.ressalvaApuracoes": "nenhuma" }, "Não há, na data deste termo"],
  ])("%s", (start, partial, complete, claim) => {
    expect(render(start, partial)).not.toContain(claim);
    expect(markers(render(start, partial))).toBeGreaterThan(0);
    expect(render(start, complete)).toContain(claim);
    expect(markers(render(start, complete))).toBe(0);
  });
});

it("licitação deserta: menos de 1 ano só com data no registro e referência do próprio processo", () => {
  const text = (previous: string, base?: string, issued?: string) => render("Dispensa por licitação deserta", { "cd.licitacaoAnterior": previous, "cd.resultadoLicitacaoAnterior": "foi deserta", "julgamento.dataOrcamentoEstimado": base, "documento.dataEmissao": issued });
  for (const ok of ["PE 1/2026, de 10/03/2026", "PE 1/2026 (2026-03-10)", "PE 1/2026, de 10 de março de 2026"]) expect(text(ok, "2026-10-01")).toContain("realizada há menos de 1 (um) ano");
  for (const [previous, base, issued] of [["PE 1/2026", "2026-10-01"], ["Pregão 10/2019, de 01/02/2019", "2026-10-01"], ["PE 1/2026, de 10/03/2026"], ["PE 1/2026, de 31/02/2026", "2026-10-01"], ["PE 1/2026, de 10/03/2026", "2026-02-01"], ["PE 1/2026, sessão em 10/03/2026, publicado em 01/03/2026", "2026-10-01"], ["PE 1/2026, de 10/03/2026", "2026-10-01", "2027-03-11"]])
    expect(text(previous, base, issued), previous).not.toContain("realizada há menos");
});

it("dispensa por valor sem o somatório do exercício: nada diz que ele foi considerado", () => {
  expect(render("Dispensa em razão", {})).not.toContain("foi considerado o somatório");
  expect(render("Dispensa em razão", { "cd.somatorioExercicio": 0 })).toContain("foi considerado o somatório");
});

it("extinção unilateral sem registro: nem notificação nem análise da defesa são afirmadas", () => {
  expect(render("O CONTRATADO foi notificado", {})).not.toMatch(/foi notificado|A defesa foi analisada|ampla defesa, no prazo/);
});

it("tipo de documento de outro domínio não recebe fato nem consulta o banco", async () => {
  expect(await domainDraftFacts({ organizationId: 1, subjectId: "x", documentKind: "parecer", subjects: {} } as never)).toEqual([]);
});

describe("registro de um fato não comprova outro", () => {
  it("prorrogação de contrato contínuo: a demonstração sustenta só a vantajosidade; previsão, ateste e concordância seguem pendentes", () => {
    const text = render("Fica prorrogado o prazo de vigência do contrato", { "aditivo.demonstracaoVantajosidade": "pesquisa sintética", "aditivo.referenciaAnuenciaContratado": "anuência a supressão", "aditivo.referenciaJustificativa": "NT 1" });
    expect(text).toContain("que as condições e os preços permanecem vantajosos para a Administração, conforme");
    for (const claim of ["está prevista no contrato", "a autoridade competente atestou", "manifestou concordância"]) expect(text).not.toContain(claim);
    for (const pending of ["previsão da prorrogação no contrato", "ateste da autoridade competente a juntar", "concordância do CONTRATADO a juntar"]) expect(text).toContain(`[REVISAR: ${pending}`);
    expect(markers(text)).toBe(3);
    expect(render("Fica prorrogado o prazo de vigência do contrato", {})).toContain("[REVISAR: vantajosidade da prorrogação ainda sem demonstração registrada]");
  });
  it("licitação deserta: identificação, data e resultado não comprovam a manutenção das condições do edital", () => {
    const text = render("Dispensa por licitação deserta", { "cd.licitacaoAnterior": "PE 1/2026, de 10/03/2026", "cd.resultadoLicitacaoAnterior": "foi deserta", "julgamento.dataOrcamentoEstimado": "2026-10-01" });
    expect(text).toContain("realizada há menos de 1 (um) ano");
    expect(text).not.toContain("mantém todas as condições");
    expect(text).toContain("[REVISAR: manutenção das condições do edital anterior a demonstrar]");
  });
  it("reequilíbrio: a análise técnica sustenta a instrução do pedido, não o prazo do pedido nem a alocação do risco", () => {
    const v = { "aditivo.dataPedidoReequilibrio": "2026-10-01", "aditivo.eventoReequilibrio": "evento", "aditivo.referenciaAnaliseReequilibrio": "NT 1" };
    const text = render("O pedido foi formulado", v);
    expect(text).toContain("instruído com a demonstração");
    expect(text).not.toContain("durante a vigência");
    expect(markers(text)).toBe(1);
    expect(markers(render("O pedido foi formulado", { "aditivo.dataPedidoReequilibrio": "2026-10-01" }))).toBe(2);
    expect(render("O evento não se insere", v)).toMatch(/^\[REVISAR: alocação do risco[^\]]*\]\.$/);
  });
  it("extinção: decisão registrada sem defesa apresentada não vira defesa analisada", () => {
    const v = { "extincao.dataNotificacao": "2026-10-01", "extincao.prazoDefesa": "15 dias", "extincao.situacaoDefesa": "deixado transcorrer o prazo sem manifestação", "extincao.referenciaDecisao": "D 1" };
    expect(render("O CONTRATADO foi notificado", v)).not.toContain("A defesa foi analisada");
    expect(render("O CONTRATADO foi notificado", v)).toContain("assegurados o contraditório");
    expect(render("O CONTRATADO foi notificado", v)).toContain("Sem defesa a analisar, foi proferida a decisão {{extincao.referenciaDecisao}}, que concluiu pela extinção");
    expect(markers(render("O CONTRATADO foi notificado", v))).toBe(0);                      // desfecho registrado não é pendência
    expect(markers(render("O CONTRATADO foi notificado", { ...v, "extincao.referenciaDecisao": undefined }))).toBeGreaterThan(0);
  });
  it("art. 125: quadro que excede o limite, sem limite ou sem percentual não demonstra a observância", () => {
    const text = (rows: unknown) => render("As alterações quantitativas e qualitativas", { "contrato.quadroLimitesArt125": rows });
    expect(text(limites(25, 25))).toContain("observam os limites");
    expect(text([...limites(10, 0).slice(0, 3), { rubrica: "Limite de acréscimos", percentual: 25 }, { rubrica: "Limite de supressões", percentual: 25 }])).toContain("observam os limites");
    for (const rows of [[...limites(10, 0), { rubrica: "Reduções acumuladas", percentual: 40 }], limites(30, 0), limites(0, 26), limites(10, 0).slice(0, 3), [...limites(20, 0), { rubrica: "Acréscimos — 2º aditivo", percentual: 20 }], [...limites(10, 0), { rubrica: "Total de acréscimos", percentual: 40 }], [{ rubrica: "Acréscimos" }], limites(10, 0).map(({ rubrica }) => ({ rubrica }))]) expect(text(rows)).not.toContain("observam os limites");
  });
  it("exclusividade e notória especialização: o documento não comprova a própria verificação nem a adequação ao objeto", () => {
    const exclusive = render("Inexigibilidade — fornecedor exclusivo", { "cd.documentoExclusividade": "declaração sintética" });
    expect(exclusive).toContain("O objeto só pode ser fornecido por produtor");
    expect(exclusive).not.toContain("foi verificada quanto à autenticidade");
    expect(exclusive).not.toContain("sem preferência por marca");
    const expert = render("Inexigibilidade — serviço técnico", { "cd.comprovacaoNotoriaEspecializacao": "acervo sintético", "cd.alineaServicoTecnico": "c" });
    expect(expert).toContain("tem notória especialização");
    expect(expert).not.toContain("essencial e reconhecidamente adequado");
    expect(render("Inexigibilidade — serviço técnico", { "cd.comprovacaoNotoriaEspecializacao": "acervo sintético" })).not.toContain("tem notória especialização");
  });
  it("limite de 10 anos conferido pelo valor; pedido na extinção não é dado como feito na vigência só pela data", () => {
    const total = (amount: number, unit: string) => render("A vigência total do contrato", { "aditivo.vigenciaTotalAcumulada": { amount, unit } });
    for (const text of [total(10, "year"), total(120, "month"), total(60, "month")]) expect(text).toContain("dentro do limite de 10 (dez) anos");
    for (const text of [total(12, "year"), total(121, "month"), total(1, "hour"), render("A vigência total do contrato", {})]) expect(text).toContain("[REVISAR: observância do limite");
    const request = render("O pedido de restabelecimento", { "extincao.dataPedidoReequilibrio": "2026-10-01" });
    expect(request).toContain("([REVISAR: pedido formulado dentro da vigência do contrato a conferir]) será decidido");
    expect(request).not.toContain("durante a vigência");
  });
  it("preço: a justificativa não torna compatível um valor acima do estimado", () => {
    const price = (value: number, estimated?: number) => render("O preço contratado", { "cd.justificativaPreco": "razões", "cd.valorContratacao": value, "julgamento.valorEstimado": estimated });
    expect(price(100, 100)).toContain("é compatível com o valor estimado");
    for (const text of [price(101, 100), price(100)]) expect(text).not.toContain("é compatível");
  });
});
