/**
 * Afirmações de fato dos modelos de termo aditivo e de extinção contratual e o registro que as sustenta (mesma regra da Contratação Direta).
 * Só entram trechos que o próprio modelo associa a um campo do termo: sem esse campo registrado, a minuta diz o que falta em vez de afirmar.
 * Cada trecho responde ao PRÓPRIO registro: a demonstração de um fato não comprova outro. Fato sem campo no modelo fica sempre pendente.
 * LACUNA DE FLUXO: a minuta de termo não tem edição livre na plataforma; a pendência sem campo impede adotar o termo pelo modelo até o catálogo
 * ganhar o campo. A minuta, a exportação e o termo gerado sem modelo continuam disponíveis.
 * O que o próprio termo declara ou conclui ao ser assinado (a alteração não transfigura o objeto; o evento é posterior à proposta, como pede o campo;
 * a autorização é escrita e fundamentada, como pede o campo) segue como texto do ato e depende de quem o revisa e assina.
 * Declaração feita pelo contratado no ato da assinatura ("O CONTRATADO declara que mantém…") não é fato passado e segue como cláusula.
 */
import { isRecorded, NO_EVIDENCE_FIELD, type ClaimValues, type UnprovenClaim, type UnprovenClaimRule } from "./unprovenClaimTypes";

const allRecorded = (...names: readonly string[]) => (v: ClaimValues): boolean => names.every((n) => isRecorded(v[n]));
/** O quadro existir não basta: acréscimos e supressões acumulados, com percentual, precisam caber no menor limite informado no próprio quadro. */
const withinArt125 = (v: ClaimValues): boolean => {
  const rows = v["contrato.quadroLimitesArt125"];
  if (!Array.isArray(rows)) return false;
  const name = (r: Readonly<Record<string, unknown>>): string => String(r.rubrica ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  const percents = (test: RegExp): unknown[] => (rows as Readonly<Record<string, unknown>>[]).filter((r) => test.test(name(r))).map((r) => r.percentual);
  const [limits, added, removed] = [percents(/^limite/i), percents(/^acrescimo/i), percents(/^supress/i)];
  // O modelo pede o ACUMULADO: parcelas por aditivo (várias linhas) ou rubrica redigida de outro modo não são somadas nem interpretadas aqui.
  // Havendo linha assim com percentual ("Reduções acumuladas"), o quadro diz algo que não foi conferido e a observância não é afirmada.
  const unread = (rows as Readonly<Record<string, unknown>>[]).filter((r) =>
    !/^(limite|acrescimo|supress)/i.test(name(r)) && (/acrescim|supress/i.test(name(r)) || (isRecorded(r.percentual) && !/^valor inicial/i.test(name(r)))));
  if (!limits.length || added.length !== 1 || removed.length !== 1 || unread.length > 0) return false;
  const all = [...limits, ...added, ...removed];
  if (!all.every((x): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0)) return false;
  return Math.max(...(added as number[]), ...(removed as number[])) <= Math.min(...(limits as number[]));
};
const MAX_IN_UNIT: Readonly<Record<string, number>> = { year: 10, month: 120, day: 3650 };
const withinTenYears = (v: unknown): boolean => {
  const d = v as { amount?: unknown; unit?: unknown } | null | undefined;
  const max = typeof d?.unit === "string" ? MAX_IN_UNIT[d.unit] : undefined;
  return max !== undefined && typeof d?.amount === "number" && d.amount > 0 && d.amount <= max;
};
const claim = (c: UnprovenClaim): UnprovenClaim => Object.freeze(c);

export const CONTRACT_UNPROVEN_CLAIMS: readonly UnprovenClaimRule[] = Object.freeze([
  {
    paragraph: "Fica prorrogado o prazo de vigência do contrato por {{aditivo.periodoProrrogacao}}, de {{aditivo.dataInicioNovoPeriodo}} a {{aditivo.dataFimNovoPeriodo}}, com fundamento no art. 107 da Lei nº 14.133/2021, tendo em vista que o serviço ou o fornecimento é contínuo, que a prorrogação está prevista no contrato e no edital ou no ato da contratação direta, que a autoridade competente atestou que as condições e os preços permanecem vantajosos para a Administração, conforme {{aditivo.demonstracaoVantajosidade}}, e que o CONTRATADO manifestou concordância.",
    // LACUNA DO MODELO: não há campo para a previsão contratual, o ateste da autoridade nem a concordância do contratado (`aditivo.referenciaAnuenciaContratado`
    // vale só para supressão acima de 25%). `aditivo.demonstracaoVantajosidade` é o documento técnico e sustenta apenas a vantagem das condições e dos preços.
    claims: [
      claim({
        claim: "que a prorrogação está prevista no contrato e no edital ou no ato da contratação direta, ", after: ", ",
        missing: "previsão da prorrogação no contrato e no edital, ou no ato da contratação direta, a conferir e indicar", proven: NO_EVIDENCE_FIELD,
      }),
      claim({ claim: "que a autoridade competente atestou ", after: " ", missing: "ateste da autoridade competente a juntar", proven: NO_EVIDENCE_FIELD }),
      claim({
        claim: "que as condições e os preços permanecem vantajosos para a Administração, conforme ", after: " Demonstração: ",
        missing: "vantajosidade da prorrogação ainda sem demonstração registrada", proven: allRecorded("aditivo.demonstracaoVantajosidade"),
      }),
      claim({ claim: ", e que o CONTRATADO manifestou concordância", before: "; ", missing: "concordância do CONTRATADO a juntar", proven: NO_EVIDENCE_FIELD }),
    ],
  },
  {
    paragraph: "O pedido foi formulado pelo CONTRATADO em {{aditivo.dataPedidoReequilibrio}}, durante a vigência do contrato, e instruído com a demonstração do fato, do nexo de causalidade e do impacto nos custos, conforme a análise técnica {{aditivo.referenciaAnaliseReequilibrio}}, que concluiu:",
    // LACUNA DO MODELO: o catálogo não traz o término da vigência; a data do pedido, sozinha, não diz que ele foi feito dentro dela.
    claims: [claim({
      claim: ", durante a vigência do contrato", before: "; ", missing: "pedido formulado dentro da vigência do contrato a conferir", proven: NO_EVIDENCE_FIELD,
    }), claim({
      claim: ", e instruído com a demonstração do fato, do nexo de causalidade e do impacto nos custos, conforme a análise técnica ",
      before: "; ", after: " Análise técnica: ",
      missing: "instrução do pedido de reequilíbrio ainda sem análise técnica registrada", proven: allRecorded("aditivo.dataPedidoReequilibrio", "aditivo.referenciaAnaliseReequilibrio"),
    })],
  },
  {
    paragraph: "O evento não se insere entre os riscos alocados ao CONTRATADO pela matriz de riscos do contrato, quando houver, nem decorre de variação ordinária de preços de mercado.",
    // LACUNA DO MODELO: descrever o evento e citar a análise técnica não registra a conferência da matriz de riscos nem a natureza da variação.
    claims: [claim({
      claim: "O evento não se insere entre os riscos alocados ao CONTRATADO pela matriz de riscos do contrato, quando houver, nem decorre de variação ordinária de preços de mercado",
      missing: "alocação do risco na matriz do contrato e natureza da variação de preços a conferir na análise técnica", proven: NO_EVIDENCE_FIELD,
    })],
  },
  {
    paragraph: "O CONTRATADO foi notificado em {{extincao.dataNotificacao}} e teve assegurados o contraditório e a ampla defesa, no prazo de {{extincao.prazoDefesa}}, tendo {{extincao.situacaoDefesa}}. A defesa foi analisada na decisão {{extincao.referenciaDecisao}}, que concluiu pela extinção pelos fundamentos nela expostos.",
    claims: [
      claim({
        claim: "O CONTRATADO foi notificado em ", after: " Data: ", missing: "notificação do CONTRATADO ainda sem registro", proven: allRecorded("extincao.dataNotificacao"),
      }),
      claim({
        claim: "A defesa foi analisada na decisão ", after: " Decisão: ", missing: "análise da defesa ainda sem situação da defesa ou decisão registrada", 
        // Prazo transcorrido sem manifestação é desfecho registrado, não pendência: o texto diz que não houve defesa.
        otherwise: (v) => (isRecorded(v["extincao.referenciaDecisao"]) && v["extincao.situacaoDefesa"] === "deixado transcorrer o prazo sem manifestação"
          ? "Sem defesa a analisar, foi proferida a decisão " : undefined),
        proven: (v) => isRecorded(v["extincao.referenciaDecisao"]) && v["extincao.situacaoDefesa"] === "apresentado defesa",
      }),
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
  {
    paragraph: "Os emitentes da garantia de execução foram notificados da instauração do processo em {{extincao.dataNotificacaoGarantidor}}.",
    claims: [claim({
      claim: "Os emitentes da garantia de execução foram notificados da instauração do processo em ", after: " Data: ",
      missing: "notificação dos emitentes da garantia ainda sem registro", proven: allRecorded("extincao.dataNotificacaoGarantidor"),
    })],
  },
  {
    paragraph: "As alterações quantitativas e qualitativas com reflexo no valor, acumuladas desde a assinatura, observam os limites do art. 125 da Lei nº 14.133/2021, conforme o quadro a seguir:",
    claims: [claim({
      claim: "As alterações quantitativas e qualitativas com reflexo no valor, acumuladas desde a assinatura, observam os limites do art. 125 da Lei nº 14.133/2021, conforme o quadro a seguir:",
      before: "Quadro das alterações acumuladas desde a assinatura: ", missing: "observância dos limites do art. 125 da Lei nº 14.133/2021 ainda não demonstrada no quadro de limites",
      proven: withinArt125,
    })],
  },
  {
    paragraph: "A vigência total do contrato, com esta prorrogação, é de {{aditivo.vigenciaTotalAcumulada}}, dentro do limite de 10 (dez) anos.",
    claims: [claim({
      claim: ", dentro do limite de 10 (dez) anos", before: "; ", missing: "observância do limite de 10 (dez) anos de vigência ainda não demonstrada",
      proven: (v) => withinTenYears(v["aditivo.vigenciaTotalAcumulada"]),
    })],
  },
  {
    // LACUNA DO MODELO: como no aditivo, a data do pedido não diz, sozinha, que ele foi feito dentro da vigência.
    paragraph: "O pedido de restabelecimento do equilíbrio econômico-financeiro formulado pelo CONTRATADO em {{extincao.dataPedidoReequilibrio}}, durante a vigência, será decidido em processo próprio e, se reconhecido, será indenizado por meio de termo indenizatórioNão há pedido de restabelecimento do equilíbrio econômico-financeiro pendente de decisão.",
    claims: [claim({
      claim: ", durante a vigência, ", before: " (", after: ") ", missing: "pedido formulado dentro da vigência do contrato a conferir", proven: NO_EVIDENCE_FIELD,
    })],
  },
]);
