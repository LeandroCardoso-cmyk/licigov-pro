/**
 * Afirmações de fato dos modelos de termo aditivo e de extinção contratual e o registro que as sustenta (mesma regra da Contratação Direta).
 * Só entram trechos que o próprio modelo associa a um campo do termo: sem esse campo registrado, a minuta diz o que falta em vez de afirmar.
 * Declaração feita pelo contratado no ato da assinatura ("O CONTRATADO declara que mantém…") não é fato passado e segue como cláusula.
 */
import { isRecorded, type ClaimValues, type UnprovenClaim, type UnprovenClaimRule } from "./unprovenClaimTypes";

const allRecorded = (...names: readonly string[]) => (v: ClaimValues): boolean => names.every((n) => isRecorded(v[n]));
const claim = (c: UnprovenClaim): UnprovenClaim => Object.freeze(c);

export const CONTRACT_UNPROVEN_CLAIMS: readonly UnprovenClaimRule[] = Object.freeze([
  {
    paragraph: "Fica prorrogado o prazo de vigência do contrato por {{aditivo.periodoProrrogacao}}, de {{aditivo.dataInicioNovoPeriodo}} a {{aditivo.dataFimNovoPeriodo}}, com fundamento no art. 107 da Lei nº 14.133/2021, tendo em vista que o serviço ou o fornecimento é contínuo, que a prorrogação está prevista no contrato e no edital ou no ato da contratação direta, que a autoridade competente atestou que as condições e os preços permanecem vantajosos para a Administração, conforme {{aditivo.demonstracaoVantajosidade}}, e que o CONTRATADO manifestou concordância.",
    claims: [claim({
      claim: "que a autoridade competente atestou que as condições e os preços permanecem vantajosos para a Administração, conforme ", after: " Demonstração: ",
      missing: "vantajosidade da prorrogação ainda sem demonstração registrada", proven: allRecorded("aditivo.demonstracaoVantajosidade"),
    })],
  },
  {
    paragraph: "O pedido foi formulado pelo CONTRATADO em {{aditivo.dataPedidoReequilibrio}}, durante a vigência do contrato, e instruído com a demonstração do fato, do nexo de causalidade e do impacto nos custos, conforme a análise técnica {{aditivo.referenciaAnaliseReequilibrio}}, que concluiu:",
    claims: [claim({
      claim: ", durante a vigência do contrato, e instruído com a demonstração do fato, do nexo de causalidade e do impacto nos custos, conforme a análise técnica ",
      before: "; ", after: " Análise técnica: ",
      missing: "tempestividade e instrução do pedido de reequilíbrio ainda sem análise técnica registrada", proven: allRecorded("aditivo.dataPedidoReequilibrio", "aditivo.referenciaAnaliseReequilibrio"),
    })],
  },
  {
    paragraph: "O evento não se insere entre os riscos alocados ao CONTRATADO pela matriz de riscos do contrato, quando houver, nem decorre de variação ordinária de preços de mercado.",
    claims: [claim({
      claim: "O evento não se insere entre os riscos alocados ao CONTRATADO pela matriz de riscos do contrato, quando houver, nem decorre de variação ordinária de preços de mercado",
      missing: "natureza do evento e alocação do risco ainda sem análise técnica registrada", proven: allRecorded("aditivo.eventoReequilibrio", "aditivo.referenciaAnaliseReequilibrio"),
    })],
  },
  {
    paragraph: "O CONTRATADO foi notificado em {{extincao.dataNotificacao}} e teve assegurados o contraditório e a ampla defesa, no prazo de {{extincao.prazoDefesa}}, tendo {{extincao.situacaoDefesa}}. A defesa foi analisada na decisão {{extincao.referenciaDecisao}}, que concluiu pela extinção pelos fundamentos nela expostos.",
    claims: [
      claim({
        claim: " e teve assegurados o contraditório e a ampla defesa, no prazo de ", before: "; ", after: " Prazo de defesa: ",
        missing: "contraditório e ampla defesa ainda sem notificação, prazo e situação da defesa registrados",
        proven: allRecorded("extincao.dataNotificacao", "extincao.prazoDefesa", "extincao.situacaoDefesa"),
      }),
      claim({
        claim: ", que concluiu pela extinção pelos fundamentos nela expostos", before: "; ",
        missing: "decisão sobre a extinção ainda sem referência registrada", proven: allRecorded("extincao.referenciaDecisao"),
      }),
    ],
  },
  {
    paragraph: "Não há, na data deste termo, processo de apuração de descumprimento contratual pendente que configure hipótese de extinção unilateral, nem penalidade pendente de aplicação, ressalvado o seguinte: {{extincao.ressalvaApuracoes}}.",
    claims: [claim({
      claim: "Não há, na data deste termo, processo de apuração de descumprimento contratual pendente que configure hipótese de extinção unilateral, nem penalidade pendente de aplicação, ressalvado o seguinte: ",
      after: " Ressalva: ", missing: "existência de apuração ou penalidade pendente ainda não informada", proven: allRecorded("extincao.ressalvaApuracoes"),
    })],
  },
]);
