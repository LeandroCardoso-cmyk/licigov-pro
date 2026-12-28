/** Afirmações de fato dos modelos preparatórios (ETP e Pesquisa de Preços) e o registro que as sustenta. */
import { isRecorded, NO_EVIDENCE_FIELD, type ClaimValues, type UnprovenClaimRule } from "./unprovenClaimTypes";

const rowsOf = (v: ClaimValues, name: string): readonly Readonly<Record<string, unknown>>[] => (Array.isArray(v[name]) ? (v[name] as Readonly<Record<string, unknown>>[]) : []);
/** Os cinco incisos do art. 23, § 1º, cada um com o uso decidido e a fonte consultada ou o motivo de não usar. */
const everyParameterExamined = (v: ClaimValues): boolean => {
  const rows = rowsOf(v, "pesquisaPrecos.quadroParametros");
  const complete = rows.filter((r) => isRecorded(r.inciso) && (r.utilizado === true ? isRecorded(r.fontesConsultadas) : r.utilizado === false && isRecorded(r.motivoNaoUso)));
  return complete.length === rows.length && new Set(rows.map((r) => String(r.inciso).trim().toUpperCase())).size === 5;
};
/** Cada fonte do quadro traz a situação do preço (válido ou excluído, com o motivo): sem ela, o preço foi obtido, mas não analisado. */
const everyPriceAnalysed = (v: ClaimValues): boolean => {
  const rows = rowsOf(v, "pesquisaPrecos.quadroFontes");
  return rows.length > 0 && rows.every((r) => isRecorded(r.situacao));
};

/** Toda linha do quadro aponta o documento de suporte. */
const everySourceDocumented = (v: ClaimValues): boolean => {
  const rows = rowsOf(v, "pesquisaPrecos.quadroFontes");
  return rows.length > 0 && rows.every((r) => isRecorded(r.documentoSuporte));
};
/** Todo item da apuração tem preço de referência governado. */
const everyItemPriced = (v: ClaimValues): boolean => {
  const rows = rowsOf(v, "pesquisaPrecos.quadroPesquisaPrecos");
  return rows.length > 0 && rows.every((r) => r.situacaoPreco === "REFERENCIA_GOVERNADA" || r.situacaoPreco === "SIGILOSO");
};

export const PROCUREMENT_UNPROVEN_CLAIMS: readonly UnprovenClaimRule[] = Object.freeze([
  {
    paragraph: "A contratação é compatível com as leis orçamentárias e com o planejamento do Município: {{dfd.alinhamentoPlanejamento}}.",
    claims: [{
      claim: "A contratação é compatível com as leis orçamentárias e com o planejamento do Município: ", after: " Planejamento: ",
      dependsOn: "dfd.alinhamentoPlanejamento", missing: "compatibilidade com as leis orçamentárias e com o planejamento ainda sem informação registrada no processo", proven: (v) => isRecorded(v["dfd.alinhamentoPlanejamento"]),
    }],
  },
  {
    paragraph: "Metodologia. A estimativa do valor foi elaborada na forma do art. 23 da Lei nº 14.133/2021, com os parâmetros e as fontes descritos no documento {{pesquisaPrecos.referencia}}, que contém os preços unitários referenciais, as memórias de cálculo e os documentos que lhe dão suporte.",
    claims: [{
      claim: "A estimativa do valor foi elaborada na forma do art. 23 da Lei nº 14.133/2021, com os parâmetros e as fontes descritos no documento ",
      after: " A estimativa segue o art. 23 da Lei nº 14.133/2021, com os parâmetros e as fontes a descrever no documento ",
      dependsOn: "doc:PESQUISA", missing: "estimativa do valor ainda sem relatório oficial de pesquisa de preços", proven: (v) => isRecorded(v["pesquisaPrecos.referencia"]),
    }, {
      claim: ", que contém os preços unitários referenciais, as memórias de cálculo e os documentos que lhe dão suporte", before: "; ",
      dependsOn: "doc:PESQUISA", missing: "preços unitários, memórias de cálculo e documentos de suporte a reunir no relatório", proven: (v) => isRecorded(v["pesquisaPrecos.referencia"]),
    }],
  },
  {
    paragraph: "Foram examinados todos os parâmetros do art. 23, § 1º, da Lei nº 14.133/2021, adotados de forma combinada ou não, com o seguinte resultado:",
    claims: [{
      claim: "Foram examinados todos os parâmetros do art. 23, § 1º, da Lei nº 14.133/2021, adotados de forma combinada ou não, com o seguinte resultado:",
      before: "Parâmetros do art. 23, § 1º, da Lei nº 14.133/2021: ", dependsOn: "pesquisaPrecos.quadroParametros", missing: "exame dos cinco parâmetros ainda sem uso, fonte ou motivo registrados", proven: everyParameterExamined,
    }],
  },
  {
    paragraph: "Solicitação formal. A cotação foi solicitada formalmente a cada fornecedor, com a mesma descrição dos itens, as quantidades, o local de entrega ou de execução, as condições de fornecimento e o prazo para resposta, por meio de {{pesquisaPrecos.meioSolicitacaoCotacao}}.",
    claims: [{
      claim: "A cotação foi solicitada formalmente a cada fornecedor, com a mesma descrição dos itens, as quantidades, o local de entrega ou de execução, as condições de fornecimento e o prazo para resposta, por meio de ",
      after: " Meio: ", dependsOn: "pesquisaPrecos.meioSolicitacaoCotacao", missing: "solicitação formal da cotação ainda sem meio registrado", proven: (v) => isRecorded(v["pesquisaPrecos.meioSolicitacaoCotacao"]),
    }],
  },
  {
    // LACUNA DO MODELO: os números de consultados e de respostas não dizem que os pedidos e as respostas foram juntados, e não há campo para isso.
    paragraph: "Resultado. Foram consultados {{pesquisaPrecos.numeroFornecedoresConsultados}} fornecedores, dos quais {{pesquisaPrecos.numeroRespostas}} apresentaram orçamento. Os pedidos, as respostas e a ausência de resposta estão registrados no processo.",
    claims: [{
      claim: "Os pedidos, as respostas e a ausência de resposta estão registrados no processo", missing: "juntada dos pedidos, das respostas e da ausência de resposta a conferir", proven: NO_EVIDENCE_FIELD,
    }],
  },
  {
    paragraph: "Análise crítica. Os preços obtidos foram analisados criticamente, item a item, e excluídos os que se mostraram inexequíveis, excessivamente elevados, desatualizados ou referentes a objeto, quantidade ou condição de fornecimento não comparáveis, segundo os seguintes critérios: {{politica.criteriosAnaliseCriticaPrecos}}.",
    claims: [{
      claim: "Os preços obtidos foram analisados criticamente, item a item, e excluídos os que se mostraram inexequíveis, excessivamente elevados, desatualizados ou referentes a objeto, quantidade ou condição de fornecimento não comparáveis, segundo os seguintes critérios: ",
      after: " Critérios: ", dependsOn: "pesquisaPrecos.quadroFontes", missing: "análise crítica dos preços ainda sem a situação de cada fonte registrada", proven: everyPriceAnalysed,
    }],
  },
  {
    paragraph: "As fontes consultadas, com o preço obtido por item, a data e, quando eletrônica, a hora de acesso, constam do quadro abaixo. Cada linha corresponde a um documento de suporte juntado ao processo.",
    claims: [{ claim: "Cada linha corresponde a um documento de suporte juntado ao processo", dependsOn: "pesquisaPrecos.quadroFontes", missing: "documento de suporte de cada fonte ainda sem registro", proven: everySourceDocumented }],
  },
  {
    // LACUNA DO MODELO: não há campo que registre o porte dos consultados.
    paragraph: "A pesquisa não se restringiu a microempresas ou empresas de pequeno porte, nem a potenciais interessados em participar da licitação, inclusive quando a contratação for destinada exclusivamente a esses segmentos.",
    claims: [{ claim: "A pesquisa não se restringiu a microempresas ou empresas de pequeno porte, nem a potenciais interessados em participar da licitação", before: "Abrangência da pesquisa: ", missing: "alcance da pesquisa, sem restrição a microempresas, empresas de pequeno porte ou interessados, a conferir", proven: NO_EVIDENCE_FIELD }],
  },
  {
    paragraph: "A estimativa apurada reflete os preços praticados pelo mercado para o objeto, nas quantidades e nas condições da contratação, e está apta a subsidiar o Estudo Técnico Preliminar, o {{processo.documentoDefinicaoObjeto}} e a definição do critério de aceitabilidade de preços.",
    claims: [{
      claim: "A estimativa apurada reflete os preços praticados pelo mercado para o objeto, nas quantidades e nas condições da contratação, e está apta a subsidiar o Estudo Técnico Preliminar, o ",
      after: " A estimativa subsidiará o Estudo Técnico Preliminar, o ", dependsOn: "pesquisaPrecos.quadroPesquisaPrecos", missing: "conclusão sobre os preços de mercado ainda sem apuração completa e análise crítica registradas", proven: (v) => everyItemPriced(v) && everyPriceAnalysed(v),
    }],
  },
  {
    // LACUNA DO MODELO: declaração pessoal de quem pesquisou; não há campo que a registre.
    paragraph: "O responsável pela pesquisa declara que não possui vínculo de parentesco, societário ou comercial com os fornecedores consultados e que todos os documentos de suporte estão juntados ao processo.",
    claims: [{ claim: "O responsável pela pesquisa declara que não possui vínculo de parentesco, societário ou comercial com os fornecedores consultados e que todos os documentos de suporte estão juntados ao processo", before: "Declaração do responsável: ", missing: "declaração pessoal do responsável pela pesquisa ainda não feita", proven: NO_EVIDENCE_FIELD }],
  },
]);
