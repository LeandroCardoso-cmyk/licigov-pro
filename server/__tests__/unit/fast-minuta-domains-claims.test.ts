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
    ["Dispensa por licitação deserta", { "cd.licitacaoAnterior": "PE 1/2026" }, { "cd.licitacaoAnterior": "PE 1/2026", "cd.resultadoLicitacaoAnterior": "foi deserta" }, "mantém todas as condições"],
    ["Inexigibilidade — profissional do setor artístico", { "cd.nomeArtista": "Artista Sintético" }, { "cd.comprovacaoConsagracao": "clipping sintético" }, "é consagrado"],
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

it("tipo de documento de outro domínio não recebe fato nem consulta o banco", async () => {
  expect(await domainDraftFacts({ organizationId: 1, subjectId: "x", documentKind: "parecer", subjects: {} } as never)).toEqual([]);
});
