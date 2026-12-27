/** Regras iguais em mais de um documento: o mesmo campo tem a mesma pergunta e a mesma instrução no ETP, no TR e no Edital. */
import type { FieldPolicy } from "../dfdFieldProposalContract";

/** Itens escritos no documento: aparecem na minuta como extraídos; o quadro continua sendo preenchido em Itens da contratação. Preço (com ou sem "R$"), prazo, compra passada e saldo de estoque não são item pedido. */
export const ITEMS_AS_WRITTEN: FieldPolicy = {
  mode: "fact", question: "Quais são os itens, com quantidade e unidade?", instruction: "os itens pedidos, com quantidade e unidade, em um único trecho contínuo, sem preço",
  cue: /^(?!.*(?:r\$|\d\s*reais|,\d{2}(?!\d)(?!\s*(?:mm?|cm|m[²³]|kg|g|ml|l|pol(?:egadas?)?)(?!\p{L}))|(?:valor|pre[çc]o)|(?:foi|foram)\s|(?<!\p{L})(?:adquiri(?:u|mos|ram)|compr(?:ou|amos|aram)|receb(?:eu|emos|eram)|consumi(?:u|mos|ram)|utiliz(?:ou|amos|aram)|us(?:ou|aram)|gast(?:ou|aram))(?!\p{L})|n[ãa]o\s+(?:solicit|precis|necess|requer|quer|pretend|ser|dev|h[áa])|[úu]ltim[ao]s?\s+(?:compra|aquisi|contrat|ano)|(?:ano|exerc[íi]cio|m[êe]s)\s+(?:passado|anterior)|\d\s*%|\d+\s*(?:\([^)]*\)\s*)?(?:dias?|m[êe]s(?:es)?|anos?|horas?)(?!\p{L})|em\s+estoque|saldo|rest(?:am|a|ou|aram)(?!\p{L})|dispon[íi]ve(?:l|is))).*\d+\s+\p{L}{2,}/iu, min: 5, max: 1000,
};

/**
 * Entrega: o trecho de apoio precisa tratar da entrega ou execução pedida, e não de outro prazo do documento, de fato contado DEPOIS da entrega nem do
 * fornecedor atual, nem estar negado ("não será aceita entrega parcelada"). Na dúvida, o campo continua pendente.
 */
const DELIVERY = /^(?!.*(?:(?<!\p{L})(?:n[ãa]o(?!\s+(?:prorrog|superior|excedent))|inaceit[áa]vel|inadmiss[íi]vel|nunca|jamais|evitar|impossibilidade|sem\s+possibilidade|vedad[ao]|proibid[ao])(?!\p{L})|pagamento|nota\s+fiscal|fatura|liquida[çc]|vig[êe]ncia|garantia|validade|resposta|proposta|or[çc]amento|(?:ap[óo]s|depois\s+d|contad\p{L}*\s+d|a\s+partir\s+d)[aeo]?\s*(?:a\s+|o\s+)?(?:entrega|execu[çc][ãa]o|fornecimento)(?!\p{L})|(?:fornecedor|contratad[oa]|contrato|empresa)\s+(?:atual|vigente|anterior)|atualmente)).*(?:entreg|execu|fornec)/iu;
/** O marco exige, no mesmo trecho, a entrega e o evento que inicia a contagem. */
const START = new RegExp(`${DELIVERY.source}(?<=^.*(?:contad|a\\s+partir|ap[óo]s).*)`, "iu");
export const DELIVERY_POLICIES = {
  "contratacao.formaFornecimento": { mode: "fact", question: "O fornecimento será em entrega única ou parcelada?", instruction: "só a forma de fornecimento (por exemplo, entrega única ou parcelada)", cue: DELIVERY, min: 5, max: 120 },
  "contratacao.prazoExecucao": { mode: "fact", question: "Qual o prazo de entrega ou de execução?", instruction: "só o prazo de entrega ou de execução: o número e a unidade de tempo", cue: DELIVERY, min: 4, max: 40 },
  "contratacao.marcoInicialExecucao": { mode: "fact", question: "A partir de que evento o prazo de entrega é contado?", instruction: "o evento a partir do qual o prazo de entrega é contado", cue: START, min: 5, max: 200 },
  "contratacao.localEntrega": { mode: "fact", question: "Onde o objeto será entregue ou executado?", instruction: "só o local de entrega ou de execução", cue: DELIVERY, min: 5, max: 250 },
} as const satisfies Readonly<Record<string, FieldPolicy>>;

export const SOLUTION_LIFE_CYCLE: FieldPolicy = {
  mode: "technical", question: "O que considerar do ciclo de vida do objeto?", instruction: "o que considerar do ciclo de vida desse tipo de objeto: recebimento, guarda, uso e descarte",
};
export const SUSTAINABILITY: FieldPolicy = {
  mode: "technical", question: "Que critérios de sustentabilidade se aplicam, ou por que nenhum se aplica?", instruction: "critérios de sustentabilidade usuais para esse tipo de objeto, como proposta a confirmar",
};
export const CONTRACTOR_DUTIES: FieldPolicy = {
  mode: "technical", question: "Que obrigações são próprias do contratado neste objeto?", instruction: "as obrigações do contratado próprias desse tipo de objeto, além das cláusulas gerais do modelo",
};
export const CONTRACTING_PARTY_DUTIES: FieldPolicy = {
  mode: "technical", question: "Que obrigações são próprias do contratante neste objeto?", instruction: "as obrigações do contratante próprias desse tipo de objeto, além das cláusulas gerais do modelo",
};
/** Texto genérico derivado do objeto: passa pelo filtro das sugestões técnicas (sem norma, pesquisa, comparação ou vantagem). */
export const SOLUTION_AS_A_WHOLE: FieldPolicy = {
  mode: "technical", question: "Qual é a solução contratada, como um todo?", instruction: "a solução pedida como um todo, a partir do objeto (fornecimento, entrega e uso), como proposta a confirmar e sem afirmar que foi escolhida, comparada ou considerada vantajosa",
};
