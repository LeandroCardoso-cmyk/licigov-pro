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

describe("afirmações com registro parcial e completo", () => {
  it.each<[string, ClaimValues, ClaimValues, string]>([
    ["Dispensa por licitação deserta", { "cd.licitacaoAnterior": "PE 1/2026, de 10/03/2026" }, { "cd.licitacaoAnterior": "PE 1/2026, de 10/03/2026", "cd.resultadoLicitacaoAnterior": "foi deserta", "julgamento.dataOrcamentoEstimado": "2026-10-01" }, "mantém todas as condições"],
    ["A despesa foi estimada", { "julgamento.valorEstimado": 100 }, { "julgamento.valorEstimado": 100, "pesquisaPrecos.referencia": { documentId: "d", version: 1 } }, "A despesa foi estimada"],
    ["Os emitentes da garantia", {}, { "extincao.dataNotificacaoGarantidor": "2026-10-01" }, "foram notificados"],
    ["As alterações quantitativas e qualitativas", { "contrato.quadroLimitesArt125": [] }, { "contrato.quadroLimitesArt125": [{ rubrica: "Acréscimos" }] }, "observam os limites"],
    ["Inexigibilidade — profissional do setor artístico", { "cd.nomeArtista": "Artista Sintético" }, { "cd.comprovacaoConsagracao": "clipping sintético", "cd.documentoEmpresarioExclusivo": "contrato sintético" }, "de forma permanente e contínua"],
    ["Inexigibilidade — serviço técnico", { "cd.comprovacaoNotoriaEspecializacao": "acervo sintético" }, { "cd.comprovacaoNotoriaEspecializacao": "acervo sintético", "cd.alineaServicoTecnico": "c" }, "tem notória especialização"],
    ["Inexigibilidade — aquisição ou locação de imóvel", { "cd.avaliacaoImovel": "laudo" }, { "cd.avaliacaoImovel": "laudo", "cd.certificacaoImoveisPublicos": "certidão", "cd.singularidadeImovel": "razões" }, "tornam necessária a sua escolha"],
    ["Fica prorrogado o prazo de vigência do contrato", { "aditivo.demonstracaoVantajosidade": " " }, { "aditivo.demonstracaoVantajosidade": "pesquisa sintética" }, "permanecem vantajosos"],
    ["O pedido foi formulado", { "aditivo.dataPedidoReequilibrio": "2026-10-01" }, { "aditivo.dataPedidoReequilibrio": "2026-10-01", "aditivo.referenciaAnaliseReequilibrio": "NT 1" }, "instruído com a demonstração"],
    ["O evento não se insere", { "aditivo.eventoReequilibrio": "evento" }, { "aditivo.eventoReequilibrio": "evento", "aditivo.referenciaAnaliseReequilibrio": "NT 1" }, "não se insere entre os riscos"],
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
