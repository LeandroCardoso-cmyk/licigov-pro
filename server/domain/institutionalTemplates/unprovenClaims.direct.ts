/**
 * Afirmações de fato do modelo da Instrução da Contratação Direta e o registro que as sustenta (P1 do HOM-FAST-UI-436).
 * A fonte é sempre a governada que já existe: quadro de habilitação, manifestação da contabilidade, justificativa do preço e somatório do exercício.
 */
import { isRecorded, NO_EVIDENCE_FIELD, type ClaimValues, type UnprovenClaim, type UnprovenClaimRule } from "./unprovenClaimTypes";

type Row = Readonly<Record<string, unknown>>;
const normalized = (v: unknown): string => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Linhas completas do quadro: sem número de verificação, data ou situação, a linha ainda não comprova nada. */
const COLUMNS = ["documento", "emissor", "numeroVerificacao", "emissao", "validade", "situacao"] as const;
const completeRows = (v: ClaimValues): Row[] => {
  const rows = v["cd.quadroHabilitacao"];
  return Array.isArray(rows) ? (rows as Row[]).filter((r) => COLUMNS.every((k) => isRecorded(r[k]))) : [];
};
/**
 * Situações reconhecidas, sempre pela redação INTEIRA: "Sem registro de regularidade; consta suspensão" ou "Não regular" não podem passar por
 * conterem uma palavra favorável. Redação diferente destas fica para a pessoa.
 */
const CLEAR = /^((sem|nao constam?|nada consta de) (registros?|sancao|sancoes|ocorrencias?|impedimentos?|restricao|restricoes)( de (sancao|sancoes|ocorrencias?|impedimentos?))?|nada consta|nao consta|(certidao )?negativa|regular)$/;
const VALID = /^((documento |certidao )?valid[oa]|vigente|(certidao )?(regular|positiva com efeitos? de negativa)|(situacao )?ativ[oa]|apresentad[oa]|conferid[oa]|atendid[oa]|em dia)$/;
const LOOKUP = /\bceis\b|\bcnep\b|cadastro nacional de empresas/;
const isDeclaration = (r: Row): boolean => /declara/.test(normalized(r.documento));
const parts = (r: Row): string[] => normalized(r.situacao).split(/\s*[,;.]\s*|\s+e\s+/).map((x) => x.trim()).filter(Boolean);
const clear = (r: Row): boolean => parts(r).length > 0 && parts(r).every((x) => CLEAR.test(x));
/** Falta do documento ou do registro ("Não consta", "Sem registro") não é situação de documento válido. */
const ABSENT = /^((sem|nao constam?|nada consta de) registros?|nao consta)$/;
/** Resultado sem ocorrência ("Nada consta", "Sem sanção") só diz algo em certidão ou consulta; numa declaração, diria que ela não existe. */
const valid = (r: Row): boolean => {
  const name = normalized(r.documento);
  if (LOOKUP.test(name) && !isDeclaration(r)) return clear(r);
  const certifies = !isDeclaration(r) && /certid|\bcndt?\b/.test(name);
  return parts(r).length > 0 && parts(r).every((x) => VALID.test(x) || (certifies && CLEAR.test(x) && !ABSENT.test(x)));
};
/** Há linha completa que comprova e NENHUMA linha do mesmo documento, ainda que incompleta, com situação em sentido contrário. */
const consistent = (v: ClaimValues, about: (r: Row) => boolean, ok: (r: Row) => boolean = () => true): boolean => {
  const all = v["cd.quadroHabilitacao"];
  return completeRows(v).some((r) => about(r) && valid(r) && ok(r)) && (all as Row[]).every((r) => !about(r) || !isRecorded(r.situacao) || valid(r));
};
const hasRow = (v: ClaimValues, test: RegExp, ok: (r: Row) => boolean = () => true): boolean => completeRows(v).some((r) => test.test(normalized(r.documento)) && ok(r));

const recorded = (name: string) => (v: ClaimValues): boolean => isRecorded(v[name]);
const allRecorded = (...names: readonly string[]) => (v: ClaimValues): boolean => names.every((n) => isRecorded(v[n]));
const cents = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
/** Somatório, valor da contratação, total e limite registrados; o total é a soma exata e é INFERIOR ao limite (art. 75, I e II: "valores inferiores a"). */
const withinLimit = (v: ClaimValues): boolean => {
  const [spent, value, total, limit] = ["cd.somatorioExercicio", "cd.valorContratacao", "cd.totalExercicioComContratacao", "normativo.limiteDispensaAplicavel"].map((n) => cents(v[n]));
  return spent !== undefined && value !== undefined && total !== undefined && limit !== undefined && spent >= 0 && value > 0 && Math.round(total - spent - value) === 0 && total < limit;
};
const MONTHS = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const daysInMonth = (y: number, m: number): number => (m === 2 ? (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28) : [4, 6, 9, 11].includes(m) ? 30 : 31);
/** Datas escritas no texto (ISO, dd/mm/aaaa ou por extenso), em AAAA-MM-DD; data impossível é ignorada. */
const datesIn = (v: unknown): string[] => {
  const day = (y: string, m: number, d: string): string[] =>
    m >= 1 && m <= 12 && Number(d) >= 1 && Number(d) <= daysInMonth(Number(y), m) ? [`${y}-${String(m).padStart(2, "0")}-${d.padStart(2, "0")}`] : [];
  const text = normalized(v);
  return [
    ...[...text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})/g)].flatMap((x) => day(x[1], Number(x[2]), x[3])),
    ...[...text.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/g)].flatMap((x) => day(x[3], Number(x[2]), x[1])),
    ...[...text.matchAll(/\b(\d{1,2})[ºo°]? de ([a-z]+) de (\d{4})\b/g)].flatMap((x) => day(x[3], MONTHS.indexOf(x[2]) + 1, x[1])),
  ];
};
/**
 * Licitação anterior com UMA data no próprio registro (o campo pede modalidade, número e data) e menos de 1 ano antes das datas canônicas que o
 * documento tem; ao menos uma delas precisa ser posterior à licitação, senão nada foi comparado. LACUNA: na Contratação Direta a data de emissão
 * não chega à composição, então a referência é a data-base do orçamento; o prazo até a emissão continua sendo conferência de quem revisa.
 */
const previousTenderWithinYear = (v: ClaimValues): boolean => {
  const tender = datesIn(v["cd.licitacaoAnterior"]);
  const references = [v["julgamento.dataOrcamentoEstimado"], v["documento.dataEmissao"]].flatMap(datesIn);
  if (tender.length !== 1) return false;
  const limit = `${Number(tender[0].slice(0, 4)) + 1}${tender[0].slice(4)}`;
  return references.some((r) => r >= tender[0]) && references.every((r) => r < limit);
};
/**
 * Documento vencido antes da data mais recente que o processo conhece (emissão de outro documento do quadro ou data-base do orçamento) não estava
 * válido no Termo. LACUNA: a data de emissão não chega à composição; o vencimento posterior a essa referência é conferência de quem revisa.
 */
const unexpired = (v: ClaimValues) => (r: Row): boolean => {
  const latest = [...completeRows(v).map((x) => x.emissao), v["julgamento.dataOrcamentoEstimado"], v["documento.dataEmissao"]].flatMap(datesIn).sort().at(-1);
  const until = datesIn(r.validade);
  return until.length === 1 && (latest === undefined || until[0] >= latest);
};
/** Justificativa registrada E preço que não passa do estimado: a justificativa, sozinha, não torna compatível um preço acima da pesquisa. */
const priceWithinEstimate = (v: ClaimValues): boolean => {
  const [value, estimated] = [cents(v["cd.valorContratacao"]), cents(v["julgamento.valorEstimado"])];
  return isRecorded(v["cd.justificativaPreco"]) && value !== undefined && estimated !== undefined && value <= estimated;
};
/** Certidões do art. 91, § 4º: a consulta ao CEIS/CNEP e a declaração do contratado têm registro próprio e não as substituem. */
const isCertificate = (r: Row): boolean => !isDeclaration(r) && !LOOKUP.test(normalized(r.documento));
const certificate = (v: ClaimValues, test: RegExp): boolean => consistent(v, (r) => isCertificate(r) && test.test(normalized(r.documento)), unexpired(v));
const declared = (v: ClaimValues, test: RegExp): boolean => consistent(v, (r) => isDeclaration(r) && test.test(normalized(r.documento)));
/** Consulta ao cadastro com resultado limpo; QUALQUER linha do quadro sobre o mesmo cadastro com outro resultado, ainda que incompleta, afasta. */
const cleanLookup = (v: ClaimValues, test: RegExp): boolean => {
  const rows = v["cd.quadroHabilitacao"];
  const about = Array.isArray(rows) ? (rows as Row[]).filter((r) => test.test(normalized(r.documento)) && !isDeclaration(r)) : [];
  return hasRow(v, test, (r) => !isDeclaration(r)) && about.every(clear);
};
const digits = (v: unknown): string => String(v ?? "").replace(/\D/g, "");
/** A proposta contratada, do PRÓPRIO contratado (mesmo CNPJ), é a de menor valor entre as aceitas no quadro do aviso. */
const lowestAccepted = (v: ClaimValues): boolean => {
  const rows = v["cd.quadroPropostasRecebidas"];
  const value = cents(v["cd.valorContratacao"]);
  if (!Array.isArray(rows) || value === undefined) return false;
  const situation = (r: Row): string => normalized(r.situacao).trim();
  // Proposta nem aceita nem desclassificada ainda está em aberto: não há o que comparar.
  if (!(rows as Row[]).every((r) => situation(r) === "aceita" || situation(r).startsWith("desclassificada"))) return false;
  const accepted = (rows as Row[]).filter((r) => situation(r) === "aceita").map((r) => ({ price: cents(r.valor), document: digits(r.cnpj) }));
  const contractor = digits(v["cd.contratadoDocumento"]);
  return contractor.length > 0 && accepted.every((x) => x.price !== undefined && x.price >= value) && accepted.some((x) => x.price === value && x.document === contractor);
};
const claim = (c: UnprovenClaim): UnprovenClaim => Object.freeze(c);

export const DIRECT_UNPROVEN_CLAIMS: readonly UnprovenClaimRule[] = Object.freeze([
  {
    paragraph: "A despesa foi estimada na forma do art. 23 da Lei nº 14.133/2021, conforme o Relatório de Pesquisa de Preços {{pesquisaPrecos.referencia}}, no valor total de {{julgamento.valorEstimado}}, com data-base em {{julgamento.dataOrcamentoEstimado}}.",
    claims: [claim({
      claim: "A despesa foi estimada na forma do art. 23 da Lei nº 14.133/2021, conforme o Relatório de Pesquisa de Preços ", after: " Relatório de Pesquisa de Preços: ",
      missing: "estimativa da despesa (art. 23 da Lei nº 14.133/2021) ainda sem pesquisa de preços oficial", proven: allRecorded("pesquisaPrecos.referencia", "julgamento.valorEstimado"),
    })],
  },
  {
    paragraph: "A despesa é compatível com a previsão de recursos orçamentários e correrá à conta da dotação {{julgamento.dotacaoOrcamentaria}} — Fonte de recursos: {{julgamento.fonteRecursos}}, conforme manifestação do setor de contabilidade {{cd.referenciaDisponibilidadeOrcamentaria}}.",
    claims: [claim({
      claim: "A despesa é compatível com a previsão de recursos orçamentários e correrá", after: " A despesa correrá",
      missing: "compatibilidade orçamentária da despesa ainda sem manifestação da contabilidade registrada", proven: recorded("cd.referenciaDisponibilidadeOrcamentaria"),
    })],
  },
  {
    // LACUNA DO MODELO: o catálogo não lista os documentos exigidos; conferir se o quadro está completo continua sendo de quem revisa.
    paragraph: "O contratado comprovou os requisitos de habilitação e a qualificação mínima necessária, com os seguintes documentos, válidos na data deste Termo:",
    claims: [claim({
      claim: "O contratado comprovou os requisitos de habilitação e a qualificação mínima necessária, com os seguintes documentos, válidos na data deste Termo:",
      before: "Documentos de habilitação do contratado: ", missing: "habilitação ainda sem documentos completos e válidos registrados no processo",
      proven: (v) => {
        const all = v["cd.quadroHabilitacao"];
        const rows = completeRows(v);
        return Array.isArray(all) && all.length > 0 && rows.length === all.length && rows.some(isCertificate) && rows.every((r) => valid(r) && unexpired(v)(r));
      },
    })],
  },
  {
    paragraph: "Foram consultados o Cadastro Nacional de Empresas Inidôneas e Suspensas (CEIS) e o Cadastro Nacional de Empresas Punidas (CNEP), sem registro de sanção que impeça a contratação, e emitidas as certidões de que trata o art. 91, § 4º, da Lei nº 14.133/2021.",
    claims: [
      claim({
        claim: "Foram consultados o Cadastro Nacional de Empresas Inidôneas e Suspensas (CEIS) e o Cadastro Nacional de Empresas Punidas (CNEP), sem registro de sanção que impeça a contratação",
        missing: "consultas ao CEIS e ao CNEP sem resultado registrado no processo; realizar e registrar no quadro de habilitação",
        proven: (v) => cleanLookup(v, /\bceis\b/) && cleanLookup(v, /\bcnep\b/),
      }),
      claim({
        claim: ", e emitidas as certidões de que trata o art. 91, § 4º, da Lei nº 14.133/2021", before: "; ",
        missing: "certidões do art. 91, § 4º, da Lei nº 14.133/2021 (inidoneidade, impedimento e débitos trabalhistas) sem registro no processo",
        proven: (v) => certificate(v, /inidone/) && certificate(v, /impediment/) && certificate(v, /(debitos|negativa) trabalhist|\bcndt\b/),
      }),
    ],
  },
  {
    paragraph: "O contratado declarou não incorrer nos impedimentos do art. 14 da Lei nº 14.133/2021 e cumprir a reserva de cargos e as demais exigências legais aplicáveis.",
    claims: [claim({
      claim: "O contratado declarou não incorrer nos impedimentos do art. 14 da Lei nº 14.133/2021 e cumprir a reserva de cargos",
      missing: "declarações do contratado (impedimentos do art. 14 da Lei nº 14.133/2021 e reserva de cargos) sem registro no processo",
      proven: (v) => declared(v, /declara.*(impediment|art\.? ?14)/) && declared(v, /declara.*reserva de cargos/),
    }), claim({
      claim: " e as demais exigências legais aplicáveis", before: "; ", missing: "declaração do contratado quanto às demais exigências legais sem registro no processo",
      proven: (v) => declared(v, /declara.*(exigencias legais|demais exigencias)/),
    })],
  },
  {
    paragraph: "O preço contratado, de {{cd.valorContratacao}}, é compatível com o valor estimado na pesquisa de preços e com os praticados pelo mercado, pelas seguintes razões: {{cd.justificativaPreco}}.",
    claims: [claim({
      claim: ", é compatível com o valor estimado na pesquisa de preços e com os praticados pelo mercado, pelas seguintes razões: ", before: ": ", after: " Razões: ",
      missing: "compatibilidade do preço com a pesquisa e com o mercado ainda não demonstrada", proven: priceWithinEstimate,
    })],
  },
  {
    paragraph: "Dispensa em razão do valor (art. 75, {{cd.incisoDispensaValor}}). O valor da contratação está dentro do limite de {{normativo.limiteDispensaAplicavel}}, atualizado pelo {{normativo.atoAtualizacaoLimites}}. Para a aferição do limite, foi considerado o somatório do que já foi despendido no exercício pela unidade gestora com objetos de mesma natureza, entendidos como os do mesmo ramo de atividade, no valor de {{cd.somatorioExercicio}}, que, acrescido desta contratação, totaliza {{cd.totalExercicioComContratacao}}. Não houve fracionamento de despesa.",
    claims: [
      claim({ claim: "O valor da contratação está dentro do limite de ", after: " Limite: ", missing: "enquadramento do valor no limite legal ainda não demonstrado com os valores do exercício", proven: withinLimit }),
      claim({
        claim: "Para a aferição do limite, foi considerado o somatório do que já foi despendido no exercício pela unidade gestora com objetos de mesma natureza, entendidos como os do mesmo ramo de atividade, no valor de ",
        after: " Somatório: ", missing: "despesas do exercício com objetos de mesma natureza ainda sem levantamento registrado", proven: recorded("cd.somatorioExercicio"),
      }),
      claim({ claim: "Não houve fracionamento de despesa", missing: "ausência de fracionamento de despesa ainda não demonstrada com o somatório do exercício", proven: withinLimit }),
    ],
  },
  {
    paragraph: "A contratação foi precedida de aviso divulgado em sítio eletrônico oficial em {{cd.dataAvisoDispensa}}, pelo prazo de {{cd.prazoAvisoDispensa}}, com a especificação do objeto e a manifestação de interesse em obter propostas adicionais. As propostas recebidas foram as seguintes, tendo sido selecionada a mais vantajosa:",
    claims: [
      claim({
        claim: "A contratação foi precedida de aviso divulgado em sítio eletrônico oficial em ", after: " Aviso em sítio eletrônico oficial: ",
        missing: "divulgação do aviso de dispensa ainda sem data e prazo registrados", proven: allRecorded("cd.dataAvisoDispensa", "cd.prazoAvisoDispensa"),
      }),
      claim({
        claim: ", tendo sido selecionada a mais vantajosa", before: "; ",
        missing: "seleção da proposta mais vantajosa ainda não demonstrada no quadro de propostas", proven: lowestAccepted,
      }),
    ],
  },
  {
    paragraph: "Nos termos do art. 70, III, da Lei nº 14.133/2021, foram dispensados os seguintes documentos de habilitação, por se tratar de {{cd.hipoteseHabilitacaoSimplificada}}: {{cd.documentosDispensados}}. Mantém-se a comprovação da regularidade perante a Seguridade Social e o FGTS.",
    claims: [claim({
      claim: "Mantém-se a comprovação da regularidade perante a Seguridade Social e o FGTS",
      missing: "regularidade perante a Seguridade Social e o FGTS sem documento válido registrado",
      proven: (v) => certificate(v, /\bfgts\b/) && certificate(v, /(certid|\bcnd\b|regularidade).*(seguridade|previdenci|\binss\b|tributos federais|fazenda federal|receita federal)/),
    })],
  },
  {
    paragraph: "Dispensa de licitação ({{processo.fundamentoContratacaoDireta}}). Os requisitos da hipótese legal estão atendidos, conforme a demonstração a seguir, com os documentos indicados: {{cd.demonstracaoRequisitos}}.",
    claims: [claim({
      claim: "Os requisitos da hipótese legal estão atendidos, conforme a demonstração a seguir, com os documentos indicados: ", after: " Demonstração: ",
      missing: "atendimento dos requisitos da hipótese legal ainda sem demonstração registrada", proven: recorded("cd.demonstracaoRequisitos"),
    })],
  },
  {
    paragraph: "Inexigibilidade — fornecedor exclusivo (art. 74, I). O objeto só pode ser fornecido por produtor, empresa ou representante comercial exclusivo, conforme {{cd.documentoExclusividade}}. A exclusividade refere-se ao objeto definido pela necessidade da Administração, sem preferência por marca específica, e foi verificada quanto à autenticidade e à abrangência territorial.",
    claims: [
      claim({
        claim: "O objeto só pode ser fornecido por produtor, empresa ou representante comercial exclusivo, conforme ", after: " Documento: ",
        missing: "exclusividade do fornecedor ainda sem documento registrado", proven: recorded("cd.documentoExclusividade"),
      }),
      claim({
        claim: "A exclusividade refere-se ao objeto definido pela necessidade da Administração, sem preferência por marca específica",
        missing: "vínculo da exclusividade com o objeto e ausência de preferência por marca a demonstrar", proven: NO_EVIDENCE_FIELD,
      }),
      claim({
        // LACUNA DO MODELO: `cd.documentoExclusividade` guarda numa só referência o documento "e confirmação"; o texto livre não distingue se a
        // autenticidade e a abrangência territorial foram conferidas. Ter o documento não é tê-lo verificado.
        claim: ", e foi verificada quanto à autenticidade e à abrangência territorial", before: "; ",
        missing: "autenticidade e abrangência territorial da exclusividade a verificar", proven: NO_EVIDENCE_FIELD,
      }),
    ],
  },
  {
    // LACUNA DO MODELO: não há campo para "mesmas condições do edital". Identificação, data e resultado da licitação
    // anterior não dizem que as condições foram mantidas: a pendência permanece até a pessoa conferir o edital anterior.
    paragraph: "Dispensa por licitação deserta ou fracassada (art. 75, III). A licitação {{cd.licitacaoAnterior}}, realizada há menos de 1 (um) ano, {{cd.resultadoLicitacaoAnterior}}, e esta contratação mantém todas as condições definidas no respectivo edital.",
    claims: [
      claim({
        claim: ", realizada há menos de 1 (um) ano, ", before: " ", after: " Resultado: ",
        missing: "licitação anterior há menos de 1 ano ainda não demonstrada; informe modalidade, número e uma única data", proven: previousTenderWithinYear,
      }),
      claim({
        claim: ", e esta contratação mantém todas as condições definidas no respectivo edital", before: "; ",
        missing: "manutenção das condições do edital anterior a demonstrar", proven: NO_EVIDENCE_FIELD,
      }),
    ],
  },
  {
    paragraph: "Inexigibilidade — profissional do setor artístico (art. 74, II). O artista {{cd.nomeArtista}} é consagrado pela crítica especializada ou pela opinião pública, conforme {{cd.comprovacaoConsagracao}}. A contratação é feita por meio do empresário exclusivo {{cd.contratadoRazaoSocial}}, conforme {{cd.documentoEmpresarioExclusivo}}, que representa o artista de forma permanente e contínua, não restrita a evento ou local específico.",
    claims: [claim({
      claim: " é consagrado pela crítica especializada ou pela opinião pública, conforme ", before: ": ", after: " Comprovação: ",
      missing: "consagração do artista ainda sem comprovação registrada", proven: allRecorded("cd.comprovacaoConsagracao"),
    }), claim({
      claim: ", que representa o artista de forma permanente e contínua, não restrita a evento ou local específico", before: "; ",
      missing: "representação permanente e contínua do artista pelo empresário ainda sem documento registrado", proven: allRecorded("cd.documentoEmpresarioExclusivo"),
    })],
  },
  {
    paragraph: "Inexigibilidade — serviço técnico especializado de natureza predominantemente intelectual (art. 74, III, \"{{cd.alineaServicoTecnico}}\"). O serviço está entre os relacionados no art. 74, III, e o contratado tem notória especialização, demonstrada por {{cd.comprovacaoNotoriaEspecializacao}}, de modo que o seu trabalho é essencial e reconhecidamente adequado à plena satisfação do objeto. É vedada a subcontratação ou a atuação de profissionais distintos dos que justificaram a inexigibilidade: {{cd.profissionaisIndicados}}.",
    claims: [
      claim({
        claim: "O serviço está entre os relacionados no art. 74, III, e o contratado tem notória especialização, demonstrada por ", after: " Comprovação: ",
        missing: "enquadramento do serviço e notória especialização do contratado ainda sem comprovação registrada", proven: allRecorded("cd.alineaServicoTecnico", "cd.comprovacaoNotoriaEspecializacao"),
      }),
      claim({
        claim: ", de modo que o seu trabalho é essencial e reconhecidamente adequado à plena satisfação do objeto", before: "; ",
        // LACUNA DO MODELO: a notória especialização é da pessoa; a adequação a ESTE objeto é outra conclusão e não tem campo próprio.
        missing: "adequação do trabalho do contratado a este objeto a demonstrar", proven: NO_EVIDENCE_FIELD,
      }),
    ],
  },
  {
    paragraph: "Inexigibilidade — aquisição ou locação de imóvel (art. 74, V). As características de instalações e de localização do imóvel {{cd.identificacaoImovel}} tornam necessária a sua escolha, conforme: I — avaliação prévia do bem, do seu estado de conservação, dos custos de adaptações e do prazo de amortização dos investimentos — {{cd.avaliacaoImovel}}; II — certificação da inexistência de imóveis públicos vagos e disponíveis que atendam ao objeto — {{cd.certificacaoImoveisPublicos}}; III — justificativas que demonstram a singularidade do imóvel e a vantagem para a Administração — {{cd.singularidadeImovel}}.",
    claims: [claim({
      claim: " tornam necessária a sua escolha, conforme: ", before: ": ", after: " Elementos: ",
      missing: "necessidade da escolha do imóvel ainda sem avaliação, certificação e justificativa registradas",
      proven: allRecorded("cd.avaliacaoImovel", "cd.certificacaoImoveisPublicos", "cd.singularidadeImovel"),
    })],
  },
]);
