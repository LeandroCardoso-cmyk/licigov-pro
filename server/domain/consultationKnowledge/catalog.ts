import { manifestValueOn } from "../legalReference/manifestV2";

/**
 * TIRA-DUVIDAS-KNOWLEDGE-CLOSURE-02 — curadoria versionada do Tira-Dúvidas (dados, sem I/O).
 *
 * NÃO é segundo acervo: os TEMAS apontam para dispositivos que já existem no Official Knowledge Corpus, e as FICHAS cobrem só o que
 * falta nele, com órgão, endereço oficial, vigência e forma de conferência. Nenhuma ficha é transcrição: o texto diz que é resumo.
 * Mudou tema, ficha ou situação de fonte ⇒ muda a versão abaixo (ela entra no hash de contexto de cada resposta).
 */
export const CONSULTATION_KNOWLEDGE_VERSION = "2027-01-01.v5";

export const LEI_14133 = "lei-14133-2021";
export const LC_123 = "lc-123-2006";
export const IN_65 = "in-seges-65-2021";
export const DECRETO_SRP = "decreto-11462-2023";
export const PREJULGADO_27 = "prejulgado-27-tce-pr";
export const MANUAL_TCE = "manual-tce-pr";
export const MANUAL_TCU = "manual-tcu-licitacoes-5ed";

/** Dispositivo do acervo. `parts` vazio = o recorte segue os termos da pergunta. Ex.: "caput", "VIII", "§ 1º", "III.a". */
export interface ArticleRef { readonly norm: string; readonly art: string; readonly parts?: readonly string[] }
export interface FichaRef { readonly ficha: string }
export type KnowledgeRef = ArticleRef | FichaRef;

export interface KnowledgeTopic {
  readonly id: string;
  readonly tema: string;
  /** Casa com a pergunta sem acento e em minúsculas. */
  readonly pattern: RegExp;
  readonly refs: readonly KnowledgeRef[];
  /** Tema mais amplo: cede a vez quando um destes também casa. */
  readonly yieldsTo?: readonly string[];
}

const L = (art: string, ...parts: string[]): ArticleRef => ({ norm: LEI_14133, art, parts });
const ME = (art: string, ...parts: string[]): ArticleRef => ({ norm: LC_123, art, parts });
const IN = (art: string, ...parts: string[]): ArticleRef => ({ norm: IN_65, art, parts });

/** Fichas de valores, uma por ano: só entra a que vigora na data da pergunta. */
export const ANNUAL_VALUES_FICHAS: readonly string[] = ["decreto-12807-2025", "portaria-mgi-10379-2026"];
const VALUES_OF_YEAR: readonly KnowledgeRef[] = ANNUAL_VALUES_FICHAS.map((ficha) => ({ ficha }));

export const KNOWLEDGE_TOPICS: readonly KnowledgeTopic[] = [
  { id: "fracionamento", tema: "Fracionamento de despesa", pattern: /fraciona|(?:dividir|dividi|partir|repartir) a compra|(?:comprei|compramos|comprar|compra)[^.?!]{0,60}(?:\d+|duas|tres|varias|quantas) vezes|somatorio|mesmo ramo de atividade/, refs: [L("75", "§ 1º"), L("75", "caput", "I", "II"), ...VALUES_OF_YEAR] },
  { id: "emergencia", tema: "Dispensa por emergência ou calamidade", pattern: /emergenc|calamidade/, refs: [L("75", "caput", "VIII"), { ficha: "adi-6890-stf" }, L("75", "§ 6º"), L("72", "caput", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "parágrafo único")] },
  { id: "deserta", tema: "Licitação deserta ou fracassada", pattern: /\bdesert|ninguem (?:apareceu|participou|se interessou)|fracassad|nao (?:apareceu|surgiu|houve) (?:licitante|interessad)/, refs: [L("75", "caput", "III", "III.a", "III.b")] },
  {
    id: "dispensa-valor", tema: "Dispensa em razão do valor", yieldsTo: ["fracionamento"],
    pattern: /dispens\w*[^.?!]{0,60}\b(?:valor|limite|teto|quanto)|(?:valor|limite|teto|quanto)[^.?!]{0,60}\bdispens|ate (?:que|qual|quanto)[^.?!]{0,40}sem licitac/,
    refs: [L("75", "caput", "I", "II"), L("75", "§ 1º", "§ 3º"), L("182"), ...VALUES_OF_YEAR],
  },
  {
    id: "dispensa", tema: "Hipóteses de dispensa", yieldsTo: ["dispensa-eletronica", "fracionamento", "emergencia", "notoria-especializacao", "artista", "deserta", "dispensa-valor", "instrucao-direta", "parecer-juridico", "etp"],
    pattern: /\bdispensa\b|\bdispensar\b|dispensavel|sem licitar|sem (?:fazer )?licitac|sem pregao/, refs: [L("75", "caput", "I", "II"), L("75", "III", "VIII"), L("72", "caput", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "parágrafo único"), ...VALUES_OF_YEAR],
  },
  { id: "exclusividade", tema: "Inexigibilidade por fornecedor exclusivo", pattern: /(?:fornecedor|produtor|representante|distribuidor)\w* (?:comercia\w+ )?(?:exclusiv|unic)|exclusividade/, refs: [L("74", "caput", "I", "§ 1º")] },
  { id: "artista", tema: "Inexigibilidade de profissional artístico", pattern: /artist|\bshow\b|\bbandas?\b|cantor/, refs: [L("74", "caput", "II", "§ 2º")] },
  { id: "notoria-especializacao", tema: "Serviço técnico e notória especialização", pattern: /notoria especializ|servicos? tecnicos? especializ|contratar (?:um |uma )?(?:advogad|escritorio|consultor)/, refs: [L("74", "caput", "III"), L("74", "§ 3º", "§ 4º")] },
  { id: "inexigibilidade", tema: "Inexigibilidade", yieldsTo: ["exclusividade", "artista", "notoria-especializacao", "locacao-imovel"], pattern: /inexigi/, refs: [L("74", "caput", "I", "II"), L("74", "III", "IV", "V"), L("72", "caput", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "parágrafo único")] },
  { id: "instrucao-direta", tema: "Documentos da contratação direta", pattern: /(?:document|instru(?:ir|cao)|process|etapa|passo)[^.?!]{0,50}(?:dispensa|inexig|contratacao direta)|contratacao direta|contratar diretamente/, refs: [L("72", "caput", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "parágrafo único"), L("74", "caput", "I", "II", "III"), L("75", "caput", "III", "VIII")] },
  { id: "credenciamento", tema: "Credenciamento", pattern: /credenciament|credenciar/, refs: [L("79", "caput", "I", "II", "III", "IV"), L("79", "§ 1º"), L("74", "caput", "IV"), L("6", "XLIII")] },
  { id: "modalidades", tema: "Modalidades de licitação", pattern: /modalidade|(?:quando|qual|quais|usar|uso|cabe|diferenca|escolh|o que e|precis|obrigatori|deve\w*|fazer|adotar)[^.?!]{0,40}(?:pregao|concorrencia\b|\bconcurso\b)|(?:pregao|concorrencia) (?:para|ou)\b/, refs: [L("28"), L("29"), L("6", "XLI", "XXXVIII")], yieldsTo: ["prazo-propostas", "impugnacao", "recurso", "modo-disputa", "agente-contratacao", "forma-eletronica", "homologacao"] },
  { id: "leilao", tema: "Leilão", pattern: /leilao|leiloeir/, refs: [L("31"), L("6", "XL")] },
  { id: "dialogo-competitivo", tema: "Diálogo competitivo", pattern: /dialogo competitivo/, refs: [L("32", "caput", "I", "II", "III", "§ 1º.VIII"), L("6", "XLII")] },
  { id: "fases", tema: "Fases do processo licitatório", pattern: /fases? d[ao] (?:licitac|process|preg)|inver(?:ter|sao)[^.?!]{0,20}fase/, refs: [L("17")] },
  { id: "prazo-propostas", tema: "Divulgação do edital e prazo para propostas", pattern: /prazo[^.?!]{0,50}(?:public|divulg|propost|edital)|(?:public|divulg)\w*[^.?!]{0,30}edital|edital[^.?!]{0,30}(?:public|divulg)|dias uteis[^.?!]{0,30}propost/, refs: [L("55", "caput", "I.a", "I.b", "II.a", "II.b"), L("55", "II.c", "II.d", "III", "IV", "§ 1º"), L("54", "caput", "§ 1º")], yieldsTo: ["impugnacao"] },
  { id: "impugnacao", tema: "Impugnação e pedido de esclarecimento", pattern: /impugn|pedido de esclarec/, refs: [L("164")] },
  { id: "recurso", tema: "Recurso e pedido de reconsideração", pattern: /\brecursos?\b(?! (?:federa|estadua|municipa|public|financeir|da uniao|orcament|proprio|human))|recorrer|contrarraz/, refs: [L("165"), L("168")] },
  { id: "etp", tema: "Estudo técnico preliminar", pattern: /\betp\b|estudos? tecnicos? preliminar/, refs: [L("6", "XX"), L("18", "§ 1º", "§ 1º.I", "§ 1º.IV", "§ 1º.VI"), L("18", "§ 1º.VIII", "§ 1º.XIII", "§ 2º"), L("72", "caput", "I")] },
  { id: "tr", tema: "Termo de referência", pattern: /termos? de referencia|\btr\b/, refs: [L("6", "XXIII"), L("40", "§ 1º")] },
  { id: "dfd-pca", tema: "Formalização da demanda e plano anual", pattern: /\bdfd\b|formalizac\w+ d[ae] demanda|plano de contratac|plano anual|\bpca\b/, refs: [L("12", "VII", "§ 1º"), L("18", "caput", "I"), L("72", "caput", "I")] },
  { id: "pesquisa-precos", tema: "Valor estimado e pesquisa de preços", pattern: /pesquisa\w* de (?:mercado|prec)|valor (?:estimad|de referencia)|prec\w+ (?:estimad|de referencia)|cotac|\borcamentos\b/, refs: [L("23", "caput", "§ 1º"), L("23", "§ 4º"), IN("5", "caput", "I", "II", "III", "IV", "V", "§ 1º"), IN("6", "caput", "§ 4º", "§ 5º")] },
  { id: "orcamento-sigiloso", tema: "Orçamento sigiloso", pattern: /orcamento[^.?!]{0,20}sigil|sigil\w*[^.?!]{0,20}orcament/, refs: [L("24")] },
  { id: "garantia-proposta", tema: "Garantia de proposta", pattern: /garantia d[ae] proposta/, refs: [L("58")] },
  { id: "garantia", tema: "Garantia contratual", pattern: /garantia (?:contratual|de \d+ ?%|em dinheiro|de execuc|d[oe] contrat)|seguro-?garantia|caucao|(?:exig|percentual|contrat)\w*[^.?!]{0,40}garantia|garantia[^.?!]{0,40}(?:exig|percentual|contrat|\bobra)/, refs: [L("96"), L("98"), L("99")], yieldsTo: ["garantia-proposta"] },
  { id: "sancoes", tema: "Infrações e sanções administrativas", pattern: /sanca|sanco|penalidad|\bmultas?\b|inidon|impediment\w* de licitar|impedida? de licitar|suspens\w+ de licitar|advertencia|punir|punicao/, refs: [L("156", "caput", "I", "II", "III", "IV", "§ 3º", "§ 4º", "§ 5º"), L("155"), L("157"), L("158")] },
  { id: "reajuste", tema: "Reajuste, repactuação e reequilíbrio", pattern: /reajust|(?:aument|revis)\w*[^.?!]{0,40}(?:subiu|subiram|custo|combustivel|insumo)|repactua|reequilibr|equilibrio economico/, refs: [L("6", "LVIII", "LIX"), L("124", "caput", "II", "II.d"), L("25", "§ 7º", "§ 8º"), L("135", "caput", "I", "II"), L("136", "caput", "I")] },
  { id: "aditivo-limite", tema: "Limite de acréscimos e supressões", pattern: /acrescim|supress(?:ao|oes)|(?:limite|percentual|quanto|maximo|25 ?%|50 ?%)[^.?!]{0,60}(?:aditiv|aditament)|(?:aditiv|aditament)[^.?!]{0,60}(?:limite|percentual|quanto|maximo|25|50|acima)|(?:aument|reduz|diminu)\w* (?:o |do )?(?:valor do )?contrato/, refs: [L("125"), L("124", "caput", "I"), L("126"), L("132")] },
  { id: "aditivo", tema: "Alteração do contrato", yieldsTo: ["aditivo-limite", "prorrogacao", "reajuste"], pattern: /aditiv|aditament|alter\w+ (?:o |do |de )?contrat/, refs: [L("124"), L("125"), L("132"), L("136")] },
  { id: "prorrogacao", tema: "Duração e prorrogação de contrato", yieldsTo: ["emergencia", "srp-vigencia", "contrato-ti"], pattern: /prorrog|renovar|renovac|(?:vigencia|duracao|prazo|durar)[^.?!]{0,30}\bcontratos?\b|\bcontratos?\b[^.?!]{0,40}(?:vigencia|duracao|quantos anos|durar)|servicos? continu|fornecimentos? continu/, refs: [L("106"), L("107"), L("105"), L("111")] },
  { id: "extincao", tema: "Extinção do contrato", pattern: /rescis|rescind|extin(?:cao|guir)|encerrar o contrato/, refs: [L("137", "caput"), L("137", "§ 2º"), L("138", "caput", "I", "II", "III", "§ 1º"), L("139")] },
  { id: "recebimento", tema: "Recebimento do objeto", pattern: /comissao (?:para|de) receb|receb\w+ (?:a |as |o |os )?(?:compra|material|materiais|mercadoria|obra)|recebiment\w+ (?:provis|defin|d[oe] (?:objeto|bens|obra|servic|material))|atest\w+ (?:a |o )?(?:nota|receb)/, refs: [L("140", "caput", "I", "II")] },
  { id: "formalizacao", tema: "Termo de contrato e contrato verbal", pattern: /contrato verbal|suprimento de fundos|pronto pagamento|compras? miudas?|nota de empenho|substituir o contrato|(?:obrigatori|precis)\w*[^.?!]{0,20}(?:termo|instrumento) de contrato|contrato (?:e|eh) obrigatori/, refs: [L("95")] },
  { id: "agente-contratacao", tema: "Agente de contratação e pregoeiro", pattern: /agentes? d[ae] contratac|pregoeir|comissao de contratac|equipe de apoio|segregacao de func/, refs: [L("8"), L("7"), L("6", "LX", "L")] },
  { id: "impedimentos", tema: "Quem não pode participar", yieldsTo: ["estrangeiro"], pattern: /(?:irma[o]?|filh[oa]|espos[oa]|marido|cunhad[oa]|sobrinh[oa]|primo|parentes?) (?:d[oae]s? )|nao pod\w+ (?:participar|disputar|licitar|ser contratad)|(?:pode|podem) participar|impedid|nepotis|parente|conflito de interess|servidor[^.?!]{0,30}(?:licitante|participar)/, refs: [L("14", "caput", "I", "II", "III", "IV", "V", "VI"), L("9", "§ 1º", "§ 2º"), L("14", "§ 1º")] },
  { id: "segregacao", tema: "Segregação de funções", pattern: /segregacao|(?:trabalh|participou|atu\w+|conduziu)[^.?!]{0,30}(?:licitac|pregao)[^.?!]{0,30}fiscal|mesm[oa] (?:servidor|pessoa)[^.?!]{0,60}(?:fiscal|pregoeir|agente)/, refs: [L("7", "§ 1º"), L("117", "caput")] },
  { id: "estrangeiro", tema: "Licitante estrangeiro", pattern: /estrangeir/, refs: [L("52", "caput", "§ 5º", "§ 6º"), L("9", "caput", "II")] },
  { id: "dispensa-eletronica", tema: "Aviso de dispensa e disputa eletrônica", pattern: /dispensa eletronica|aviso de (?:dispensa|contratacao direta)/, refs: [L("75", "§ 3º"), L("72", "parágrafo único")] },
  { id: "fiscalizacao", tema: "Fiscalização do contrato", pattern: /\bfisca(?:l|is) (?:d[eo]s? )?(?:contrat|obra)|\bfiscal\b(?! e trabalh)(?=[^.?!]{0,30}(?:servidor|design|precis|contrat))|fiscalizac|gestor do contrato/, refs: [L("117"), L("7", "caput", "I", "II", "III")] },
  { id: "marca", tema: "Indicação de marca, amostra e padronização", pattern: /\bmarcas?\b|\bamostras?\b|prova de conceito|padronizac|similar/, refs: [L("41"), L("42", "caput")] },
  { id: "srp-vigencia", tema: "Vigência da ata de registro de preços", pattern: /(?:prazo|vigencia|validade|prorrog|renov|saldo)[^.?!]{0,40}\bata\b|\bata\b[^.?!]{0,40}(?:prazo|vigencia|validade|prorrog|renov|venc)/, refs: [L("84")] },
  { id: "srp-adesao", tema: "Adesão à ata de registro de preços", pattern: /\baderir\b|\badesao\b|\bcarona\b|nao participante|\bata\b[^.?!]{0,30}outr[oa] (?:municip|orgao|prefeitura)/, refs: [L("86", "§ 2º", "§ 2º.I", "§ 2º.II", "§ 2º.III"), L("86", "§ 3º", "§ 4º", "§ 5º")] },
  { id: "srp", tema: "Sistema de Registro de Preços", yieldsTo: ["srp-vigencia", "srp-adesao"], pattern: /registro de prec|\bsrp\b|ata de registro/, refs: [L("82", "caput", "§ 5º"), L("83"), L("84"), L("6", "XLV")] },
  { id: "me-epp-regularidade", tema: "Regularidade fiscal tardia de ME/EPP", pattern: /(?:\bepp\b|microempres|pequeno porte)[^.?!]{0,80}(?:regularid|certid|restric|fiscal)|(?:regularid|certid)[^.?!]{0,80}(?:\bepp\b|microempres|pequeno porte)/, refs: [ME("42"), ME("43", "caput", "§ 1º", "§ 2º")] },
  { id: "me-epp-empate", tema: "Empate ficto de ME/EPP", pattern: /empate ficto|(?:empate|desempate)[^.?!]{0,60}(?:\bepp\b|microempres|pequeno porte)|(?:\bepp\b|microempres|pequeno porte)[^.?!]{0,60}(?:empat|desempat)/, refs: [ME("44"), ME("45", "caput", "I", "II", "III")] },
  { id: "me-epp", tema: "Tratamento favorecido a ME/EPP", yieldsTo: ["me-epp-regularidade", "me-epp-empate", "mei-exclusiva"], pattern: /\bepp\b|\bme ?\/ ?epp|microempres|pequeno porte|lc ?123|complementar n?\S* ?123|\bmei\b|microempreendedor/, refs: [ME("47"), ME("48", "caput", "I", "III"), ME("49", "caput", "II", "III", "IV"), L("4", "caput", "§ 1º")] },
  { id: "mei-exclusiva", tema: "Licitação exclusiva para MEI", pattern: /^(?![^]*(?:\bepp\b|microempresa|pequeno porte|\bme\b))[^]*(?:(?:exclusiv|reserv|restrit|so para|somente)\w*[^.?!]{0,40}(?:\bmei\b|microempreendedor)|(?:\bmei\b|microempreendedor)[^.?!]{0,40}(?:exclusiv|reserv))/, refs: [ME("48", "caput", "I", "IV"), ME("49", "caput", "II", "III", "IV"), ...VALUES_OF_YEAR] },
  { id: "equipamento-saude", tema: "Equipamento de diagnóstico ou terapia no SUS", pattern: /equipament\w*[^.?!]{0,60}(?:diagnostic|terap|\bmedic|\bsus\b)/, refs: [L("44-A")] },
  { id: "desempate", tema: "Critérios de desempate", yieldsTo: ["me-epp-empate"], pattern: /empat/, refs: [L("60")] },
  { id: "habilitacao-tecnica", tema: "Habilitação técnica", yieldsTo: ["saneamento"], pattern: /(?:habilitac|qualificac|capacidade)\w*[- ]{1,3}(?:tecnic|operacional)|atestad|acervo tecnico|\bcat\b/, refs: [L("67", "caput", "I", "II"), L("67", "§ 1º", "§ 2º"), { ficha: "sumula-tcu-263" }] },
  { id: "habilitacao-economica", tema: "Habilitação econômico-financeira", pattern: /balanco|economic\w*[- ]{1,3}financeir|indices? contab|capital (?:social|minimo)|patrimonio liquido|falencia/, refs: [L("69", "caput", "I", "II"), L("69", "§ 1º", "§ 4º", "§ 6º")] },
  { id: "habilitacao-fiscal", tema: "Habilitação fiscal, social e trabalhista", yieldsTo: ["me-epp-regularidade", "saneamento"], pattern: /certid|(?:empresa|fornecedor|licitante)\w*[^.?!]{0,30}(?:devend|divida|debito|inadimplen)|regularidade (?:fiscal|trabalh)|habilitac\w* (?:fiscal|social|trabalh)|\bcndt?\b|fgts/, refs: [L("68"), L("63", "caput", "III")] },
  { id: "saneamento", tema: "Diligência e documentos após a entrega", pattern: /diligenc|(?:document|atestad|certid|balanco)\w*[^.?!]{0,40}(?:depois|apos|faltan|faltou|esquec|vencid|complement|substitu)|(?:esquec|faltou)\w*[^.?!]{0,40}(?:document|atestad|certid|balanco)|sanear|saneament|erro formal|falha formal/, refs: [L("64"), L("12", "III"), L("59", "§ 2º")] },
  { id: "habilitacao", tema: "Habilitação", yieldsTo: ["habilitacao-tecnica", "habilitacao-economica", "habilitacao-fiscal", "saneamento", "me-epp-regularidade"], pattern: /habilitac|habilitar/, refs: [L("62"), L("63", "caput", "I", "II", "III", "IV", "§ 1º"), L("65"), { ficha: "sumula-tcu-272" }] },
  { id: "custo-previo", tema: "Exigência que gera custo antes do contrato", pattern: /custos?[^.?!]{0,40}antes d[oa]s? (?:contrat|assinatur)|exigencia\w*[^.?!]{0,40}(?:restritiv|restring)/, refs: [L("9", "caput", "I"), { ficha: "sumula-tcu-272" }] },
  { id: "inexequivel", tema: "Proposta inexequível e desclassificação", pattern: /inexequ|exequibil|desclassific|preco (?:muito baixo|irrisorio)/, refs: [L("59", "caput", "III", "IV", "§ 4º", "§ 5º", "§ 2º"), L("11", "caput", "III")] },
  { id: "criterios-julgamento", tema: "Critérios de julgamento", pattern: /criterios? de julgament|menor preco|maior desconto|tecnica e preco|melhor tecnica/, refs: [L("33"), L("34"), L("36", "caput", "§ 1º")] },
  { id: "modo-disputa", tema: "Modo de disputa e lances", pattern: /modos? de disputa|\blances?\b/, refs: [L("56"), L("57")] },
  { id: "pncp", tema: "Divulgação no PNCP", pattern: /\bpncp\b|portal nacional/, refs: [L("94", "caput", "I", "II"), L("54", "caput"), L("176")] },
  { id: "pagamento", tema: "Pagamento e ordem cronológica", pattern: /ordem cronologica|pagamentos?|pagar (?:o |ao |os |aos |a )?(?:fornecedor|contratad|empresa|nota)/, refs: [L("141", "caput", "§ 1º"), L("145"), L("143"), L("92", "caput", "V", "VI")], yieldsTo: ["atraso-pagamento", "pagamento-antecipado"] },
  { id: "matriz-riscos", tema: "Matriz e alocação de riscos", pattern: /matriz de (?:alocac\w+ de )?risc|alocac\w+ de risc/, refs: [L("22", "caput", "§ 3º"), L("103"), L("6", "XXVII")] },
  { id: "parecer-juridico", tema: "Análise jurídica prévia", pattern: /parecer(?:es)? juridic|assessor\w+ juridic|analise juridica|controle previo de legalidade/, refs: [L("53", "caput", "§ 4º", "§ 5º"), L("72", "caput", "III")] },
  { id: "transicao", tema: "Transição da Lei nº 8.666/1993", pattern: /8\.?666|10\.?520|lei (?:antiga|anterior|velha)|regime anterior|contratos? antig/, refs: [L("190"), L("191"), L("193")] },
  { id: "subcontratacao", tema: "Subcontratação", pattern: /subcontrat/, refs: [L("122")] },
  { id: "encargos", tema: "Encargos trabalhistas e terceirização", pattern: /encargos? trabalh|(?:nao pag|deixou de pagar)\w*[^.?!]{0,40}(?:funcionari|empregad|salari|ferias)|responsabilidade (?:subsidiaria|solidaria)|dedicacao exclusiva|terceirizad/, refs: [L("121"), L("50"), L("48")] },
  { id: "consorcio", tema: "Consórcio e cooperativa", pattern: /\bconsorcios?\b|cooperativas?/, refs: [L("15"), L("16")] },
  { id: "locacao-imovel", tema: "Compra e locação de imóvel", pattern: /comprar[^.?!]{0,15}(?:terreno|imovel|predio|casa)|(?:alug|locac|locar)\w*[^.?!]{0,30}(?:imove|predio|sala|espaco)/, refs: [L("74", "caput", "V", "§ 5º"), L("51")] },
  { id: "regime-obras", tema: "Regimes de execução de obras", pattern: /empreitada|contratacao (?:semi-?)?integrada|regimes? de execuc/, refs: [L("46", "caput", "I", "II", "III", "IV", "V", "VI", "VII")] },
  { id: "nulidade", tema: "Nulidade do contrato", pattern: /nulidade|anular|anulac|(?:revog|cancel)\w* (?:a |o |uma |da |do )?(?:licitac|pregao|certame|process)|revogac/, refs: [L("147", "caput"), L("148"), L("149"), L("71", "caput", "II", "III", "§ 1º", "§ 2º", "§ 3º")] },
  { id: "parcelamento", tema: "Parcelamento do objeto", pattern: /parcelament|(?:num|em um|mesmo|so um) lote|juntar[^.?!]{0,20}itens|lote unico|por (?:item|lote)|dividir (?:o objeto|em lotes)/, refs: [L("40", "V", "V.b", "§ 2º", "§ 3º"), L("47", "II", "§ 1º")] },
  { id: "principios", tema: "Princípios e objetivos", pattern: /principios? d[ae] (?:licitac|lei|administrac)|quais (?:sao )?os principios|objetivos d[ao] (?:licitac|process)/, refs: [L("5"), L("11")] },
  { id: "atraso-pagamento", tema: "Atraso de pagamento pela Administração", pattern: /atras\w*[^.?!]{0,50}(?:pag|nota fiscal)|(?:pag|nota)\w*[^.?!]{0,50}atras/, refs: [L("137", "§ 2º", "§ 2º.II", "§ 2º.III", "§ 2º.IV"), L("137", "§ 3º", "§ 3º.I", "§ 3º.II"), L("141", "caput")] },
  { id: "convocacao", tema: "Convocação do vencedor e dos remanescentes", pattern: /remanescente|segund[oa] colocad|proxim[oa] colocad|nao quer assinar|recus\w+[^.?!]{0,20}assinar|desisti\w*[^.?!]{0,30}(?:contrat|assin|propost)|(?:vencedor|ganh)\w*[^.?!]{0,40}(?:desist|nao assin)/, refs: [L("90", "caput", "§ 1º", "§ 2º"), L("90", "§ 4º", "§ 5º"), L("90", "§ 7º")] },
  { id: "alienacao", tema: "Alienação de bens", pattern: /alienac|(?:vender|venda|doar|doac|permuta)\w*[^.?!]{0,40}(?:carro|veicul|terreno|imove|bens|bem|predio|sucata|maquina|moveis|inserviv)/, refs: [L("76", "caput", "I"), L("76", "II"), L("31", "caput", "§ 1º")] },
  { id: "visita-tecnica", tema: "Visita técnica", pattern: /visitas? tecnica|vistoria previa|visitar o local/, refs: [L("63", "§ 2º", "§ 3º", "§ 4º")] },
  { id: "forma-eletronica", tema: "Forma eletrônica e presencial", yieldsTo: ["dispensa-eletronica"], pattern: /presencia(?:l|is)|eletronic[oa][^.?!]{0,40}(?:obrigatori|habitant|pequen|precis)|(?:obrigatori|precis|obrigad)\w*[^.?!]{0,40}eletronic/, refs: [L("17", "§ 2º", "§ 5º"), L("176", "caput")] },
  { id: "homologacao", tema: "Adjudicação e homologação", pattern: /homolog|adjudic/, refs: [L("71", "caput", "I", "II", "III", "IV")] },
  { id: "contrato-ti", tema: "Prazo de contrato de sistemas", pattern: /(?:prazo|vigencia|tempo|anos|durar)[^.?!]{0,50}(?:software|sistema de (?:gestao|informa)|programas? de computador)|(?:software|sistema de (?:gestao|informa))[^.?!]{0,50}(?:prazo|vigencia|tempo|anos|durar)/, refs: [L("106"), L("114"), L("107")] },
  { id: "alteracao-edital", tema: "Alteração do edital publicado", pattern: /(?:alter|mud|corrig|retific|errata)\w*[^.?!]{0,25}edital|edital[^.?!]{0,25}(?:alterad|mudad|retific|corrig)/, refs: [L("55", "§ 1º")] },
  { id: "veiculos", tema: "Manutenção de veículos", pattern: /(?:manutenc|consert|peca|oficina|revis)\w*[^.?!]{0,40}(?:veicul|caminh|carro|onibus|frota|ambulanc|maquina)/, refs: [L("75", "caput", "I"), L("75", "§ 7º", "§ 1º"), ...VALUES_OF_YEAR] },
  { id: "estimativa-obras", tema: "Valor estimado de obras e BDI", pattern: /\bbdi\b|sinapi|sicro|encargos sociais/, refs: [L("23", "§ 2º")] },
  { id: "acesso-autos", tema: "Publicidade e acesso ao processo", pattern: /(?:copia|vista|acesso)[^.?!]{0,40}(?:proposta|process|autos|licitac|document)/, refs: [L("13")] },
  { id: "cronograma", tema: "Prorrogação do cronograma", pattern: /mais prazo|chuva|chove|paralisa|ordem de (?:paralisacao|suspensao)|atras\w*[^.?!]{0,20}\bobra/, refs: [L("115", "caput", "§ 1º", "§ 5º", "§ 6º"), L("111")] },
  { id: "sede-local", tema: "Exigência de sede ou escritório local", pattern: /(?:sede|escritorio|filial|empresas?)[^.?!]{0,25}(?:na cidade|no municipio|local\b|da regiao|da cidade)/, refs: [L("9", "caput", "I", "I.a", "I.b", "I.c")] },
  { id: "contrarrazoes", tema: "Resposta ao recurso", pattern: /contrarraz|responder[^.?!]{0,20}recurso/, refs: [L("165", "§ 4º"), L("165", "caput", "I")] },
  { id: "reabilitacao", tema: "Reabilitação do punido", pattern: /reabilit/, refs: [L("163")] },
  { id: "decisao-pedido", tema: "Prazo para a Administração decidir pedidos do contratado", pattern: /(?:prazo|tempo|dias)[^.?!]{0,30}(?:decidir|responder)[^.?!]{0,40}(?:pedido|reequil|reclamac|contratad)/, refs: [L("123"), L("92", "caput", "X", "XI")] },
  { id: "garantia-obra", tema: "Responsabilidade pela obra depois do recebimento", pattern: /(?:garantia|defeito|vicio|solidez|rachad)[^.?!]{0,40}(?:asfalto|paviment|\bobra|entreg|recebid|construc)/, refs: [L("140", "§ 2º", "§ 6º"), L("119")] },
  { id: "copia-edital", tema: "Cobrança pelo edital", pattern: /(?:cobr|taxa|custo)[^.?!]{0,30}edital/, refs: [L("25", "§ 3º"), L("176", "parágrafo único")] },
  { id: "danos-terceiros", tema: "Danos na execução do contrato", pattern: /(?:machuc|acident|feri[ur]|\bdanos?\b|prejuizo)/, refs: [L("120"), L("121", "caput", "§ 1º", "§ 2º")] },
  { id: "pagamento-antecipado", tema: "Pagamento antecipado", pattern: /(?:pag\w*|antecip\w*)[^.?!]{0,25}(?:adiantad|antecipad|antes d[ea]|pagamento)|pagamento antecipad/, refs: [L("145")] },
];

// ── Fichas ───────────────────────────────────────────────────────────────────
/** Como a ficha foi conferida. `texto_oficial`: lida no Planalto ou no Diário Oficial (endereço em `url`). */
export type FichaVerification = "texto_oficial" | "pagina_oficial_em_busca";

export interface KnowledgeFicha {
  readonly id: string;
  readonly normId: string;
  readonly version: string;
  readonly title: string;
  readonly identifier: string;
  readonly authority: string;
  readonly jurisdiction: "federal" | "estadual";
  readonly bindingLevel: "mandatory" | "orientacao";
  readonly url: string;
  readonly consultedAt: string;
  readonly publishedAt: string | null;
  readonly validFrom: string | null;
  readonly validUntil: string | null;
  readonly scope: string;
  readonly verification: FichaVerification;
  readonly license: string;
  readonly text: string;
}

const ATO_OFICIAL = "Ato oficial: sem proteção autoral (Lei nº 9.610/1998, art. 8º, IV).";

/**
 * Valores lidos da referência comum (`manifestV2`), nunca digitados aqui. É conferência de CONTEÚDO da ficha, com ato e endereço oficial; não
 * equivale a ativar o conjunto: limite aplicado a processo continua vindo só do conjunto ativo.
 */
const valueOn = (locator: string, date: string): string => {
  const v = manifestValueOn(`lei-14.133-2021/${locator}`, date);
  if (!v) throw new Error(`Ficha de valores sem referência para ${locator} em ${date}.`);
  const [int, dec] = (v.valueCents / 100).toFixed(2).split(".");
  return `R$ ${int!.replace(/\B(?=(\d{3})+$)/g, ".")},${dec}`;
};
const annualValues = (on: string): string => `art. 75, I (obras, serviços de engenharia e manutenção de veículos): ${valueOn("art-75/inc-I", on)}; art. 75, II (outros serviços e compras): ${valueOn("art-75/inc-II", on)}; art. 75, IV, c (pesquisa e desenvolvimento, obras e serviços de engenharia), art. 37, § 2º, e art. 70, III: ${valueOn("art-75/inc-IV/al-c", on)}; art. 75, § 7º (cada manutenção de veículo do órgão até este valor fica fora do somatório do § 1º; não é limite de dispensa): ${valueOn("art-75/par-7", on)}; art. 95, § 2º (pequenas compras de pronto pagamento): ${valueOn("art-95/par-2", on)}; art. 184-A: ${valueOn("art-184-A", on)}; art. 6º, XXII (grande vulto): ${valueOn("art-6/inc-XXII", on)}.`;

export const KNOWLEDGE_FICHAS: readonly KnowledgeFicha[] = [
  {
    id: "decreto-12807-2025", normId: "decreto-12807-2025", version: "1", title: "Decreto nº 12.807, de 29 de dezembro de 2025", identifier: "Valores de 2026 (ficha)",
    authority: "Presidência da República", jurisdiction: "federal", bindingLevel: "mandatory",
    url: "https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/decreto/d12807.htm", consultedAt: "2027-01-01", publishedAt: "2025-12-30", validFrom: "2026-01-01", validUntil: "2026-12-31",
    scope: "Valores da Lei nº 14.133/2021 durante 2026, para todos os entes.", verification: "texto_oficial", license: ATO_OFICIAL,
    text: `Resumo da ficha, não é transcrição. Valores da Lei nº 14.133/2021 vigentes de 1º/01/2026 a 31/12/2026: ${annualValues("2026-01-01")}`,
  },
  {
    id: "portaria-mgi-10379-2026", normId: "portaria-mgi-10379-2026", version: "1", title: "Portaria MGI nº 10.379, de 30 de dezembro de 2026", identifier: "Valores de 2027 (ficha)",
    authority: "Ministério da Gestão e da Inovação em Serviços Públicos", jurisdiction: "federal", bindingLevel: "mandatory",
    url: "https://www.in.gov.br/web/dou/-/portaria-mgi-n-10.379-de-30-de-dezembro-de-2026-753657504", consultedAt: "2027-01-01", publishedAt: "2026-12-31", validFrom: "2027-01-01", validUntil: "2027-12-31",
    scope: "Valores da Lei nº 14.133/2021 durante 2027, para todos os entes.", verification: "texto_oficial", license: ATO_OFICIAL,
    text: `Resumo da ficha, não é transcrição. Valores da Lei nº 14.133/2021 em vigor desde 1º/01/2027: ${annualValues("2027-01-01")}`,
  },
  {
    id: "adi-6890-stf", normId: "adi-6890-2024", version: "1", title: "STF, ADI nº 6.890 (9 de setembro de 2024)", identifier: "Interpretação do art. 75, VIII (ficha)",
    authority: "Supremo Tribunal Federal", jurisdiction: "federal", bindingLevel: "mandatory",
    url: "https://www.stf.jus.br/arquivo/informativo/documento/informativo1149.htm", consultedAt: "2027-01-01", publishedAt: null, validFrom: null, validUntil: null,
    scope: "Decisão do STF em controle de constitucionalidade, para todos os entes.", verification: "pagina_oficial_em_busca", license: ATO_OFICIAL,
    text: "Resumo da ficha, não é transcrição. O STF manteve o art. 75, VIII, da Lei nº 14.133/2021 e limitou a vedação: não se pode recontratar a mesma empresa com base na mesma emergência ou calamidade quando o total passa do prazo máximo de 1 ano. A empresa pode participar da licitação que substituir a dispensa e pode ser contratada diretamente por outro fundamento legal, inclusive nova emergência, com controle de abusos.",
  },
  {
    id: "sumula-tcu-263", normId: "sumula-tcu-263", version: "1", title: "Súmula TCU nº 263", identifier: "Enunciado (ficha)",
    authority: "Tribunal de Contas da União", jurisdiction: "federal", bindingLevel: "orientacao",
    url: "https://licitacoesecontratos.tcu.gov.br/5-5-2-habilitacao-tecnica/", consultedAt: "2027-01-01", publishedAt: null, validFrom: null, validUntil: null,
    scope: "Entendimento do TCU, editado sob a Lei nº 8.666/1993. Vincula a fiscalização de recursos federais; para recursos próprios do município, confira o tribunal de contas local.",
    verification: "pagina_oficial_em_busca", license: ATO_OFICIAL,
    text: "Resumo da ficha, não é transcrição. Para comprovar a capacidade técnico-operacional, é legal exigir prova de execução de quantitativos mínimos em obras ou serviços semelhantes, desde que a exigência se limite, ao mesmo tempo, às parcelas de maior relevância e de valor significativo do objeto e seja proporcional à dimensão e à complexidade do que será executado. O art. 67, § 1º, da Lei nº 14.133/2021, posterior à súmula, diz maior relevância OU valor significativo.",
  },
  {
    id: "sumula-tcu-272", normId: "sumula-tcu-272", version: "1", title: "Súmula TCU nº 272", identifier: "Enunciado (ficha)",
    authority: "Tribunal de Contas da União", jurisdiction: "federal", bindingLevel: "orientacao",
    url: "https://licitacoesecontratos.tcu.gov.br/5-5-2-habilitacao-tecnica/", consultedAt: "2027-01-01", publishedAt: null, validFrom: null, validUntil: null,
    scope: "Entendimento do TCU, editado sob a Lei nº 8.666/1993. Vincula a fiscalização de recursos federais; para recursos próprios do município, confira o tribunal de contas local.",
    verification: "pagina_oficial_em_busca", license: ATO_OFICIAL,
    text: "Resumo da ficha, não é transcrição. O edital não pode trazer exigência de habilitação nem quesito de pontuação técnica que obrigue o licitante a ter custos desnecessários antes da celebração do contrato.",
  },
];

// ── Valores anuais (art. 182) ────────────────────────────────────────────────
const ANNUAL = "Os valores em reais da Lei nº 14.133/2021 são atualizados todo 1º de janeiro (art. 182).";
export function annualValuesNotice(year: number): string {
  if (year === 2026) return `${ANNUAL} Para 2026 valem os do Decreto nº 12.807/2025, não os do texto original da lei: confirme no PNCP antes de usar.`;
  if (year === 2027) return `${ANNUAL} Para 2027 valem os da Portaria MGI nº 10.379/2026, não os do texto original da lei nem os de 2026: confirme no PNCP antes de usar.`;
  return `${ANNUAL} Os de ${year} não estão no acervo consultado: confirme no PNCP antes de usar.`;
}

// ── Situação das fontes do acervo ────────────────────────────────────────────
export interface CorpusSourceStatus {
  readonly url: string;
  readonly note: string;
}
export const CORPUS_SOURCE_STATUS: Readonly<Record<string, CorpusSourceStatus>> = {
  [LEI_14133]: { url: "https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2021/lei/l14133.htm", note: "Texto consolidado do acervo, com as Leis nº 15.210/2025, nº 15.266/2025 e nº 15.471/2026." },
  [LC_123]: { url: "https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm", note: "Texto consolidado do acervo, com a redação da Lei Complementar nº 238/2026." },
  [DECRETO_SRP]: { url: "https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2023/decreto/d11462.htm", note: "Regula o registro de preços na administração federal." },
  [IN_65]: { url: "https://www.in.gov.br/en/web/dou/-/instrucao-normativa-seges-/me-n-65-de-7-de-julho-de-2021-330673635", note: "Obriga a administração federal; no município, serve de referência se não houver regra própria." },
  [PREJULGADO_27]: { url: "", note: "Entendimento do TCE-PR: vale para os órgãos sob a jurisdição dele." },
  [MANUAL_TCE]: { url: "", note: "Manual de 2021, elaborado sob a Lei nº 8.666/1993, já revogada." },
};

/** Matérias com lei própria fora do acervo: a ausência é dita, e o selo não sobe. */
export const SPECIAL_LAWS: readonly { readonly pattern: RegExp; readonly subject: string; readonly law: string }[] = [
  { pattern: /agricultura familiar|\bpnae\b/, subject: "Compra da agricultura familiar para a merenda", law: "Lei nº 11.947/2009" },
  { pattern: /publicidade (?:e propaganda|institucional)|agencia de (?:publicidade|propaganda)/, subject: "Serviços de publicidade", law: "Lei nº 12.232/2010" },
  { pattern: /\bconcess(?:ao|oes) (?:de|do|da)|permissao de servico|parceria publico/, subject: "Concessões, permissões e parcerias público-privadas", law: "Leis nº 8.987/1995 e nº 11.079/2004" },
  { pattern: /\bosc\b|organizac\w+ da sociedade civil|termo de (?:fomento|colaboracao)|\bong\b/, subject: "Parcerias com organizações da sociedade civil", law: "Lei nº 13.019/2014" },
  { pattern: /consorcio (?:public|intermunicipal)/, subject: "Consórcios públicos", law: "Lei nº 11.107/2005" },
  { pattern: /suprimento de fundos|adiantamento (?:a|para) (?:o )?servidor|regime de adiantamento/, subject: "Regime de adiantamento", law: "Lei nº 4.320/1964 e a norma do próprio ente" },
];

/** Dispositivos que mudaram depois do texto guardado no acervo: artigo inteiro ("79") ou inciso ("75.XVI"). */
export const OUTDATED_PARTS: Readonly<Record<string, string>> = {};
