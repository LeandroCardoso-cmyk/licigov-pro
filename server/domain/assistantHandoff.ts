/**
 * EXP-V21 (frente E) — Encaminhamento do Tira Dúvidas para o módulo próprio.
 *
 * O chat orienta; não elabora documento, não julga e não pratica ato. Quando a mensagem PEDE a execução de um trabalho que
 * tem módulo próprio, a resposta é um encaminhamento determinístico (sem chamada de IA). Pergunta SOBRE o assunto ("o que é
 * um ETP?", "como elaborar o ETP?") continua sendo dúvida e segue o fluxo normal.
 *
 * Registro único de destinos: a Central de Julgamento entra aqui quando estiver disponível para o órgão. Puro.
 */

export type HandoffTargetId = "judgment_central" | "procurement_documents" | "legal_opinion" | "contracts" | "direct_procurement";

export interface HandoffTarget {
  readonly id: HandoffTargetId;
  readonly label: string;
  readonly href: string;
  /** Texto da mensagem quando o módulo está disponível. */
  readonly message: string;
}

const HUMAN_NOTE = "Aqui no Tira Dúvidas eu só oriento: nada foi criado, alterado nem analisado.";

export const HANDOFF_TARGETS: Readonly<Record<HandoffTargetId, HandoffTarget>> = {
  judgment_central: {
    id: "judgment_central", label: "Central de Julgamento", href: "/central-julgamento",
    message: `A análise do conjunto de documentos de uma licitante é feita na Central de Julgamento, com matriz de requisitos e conferência por documento. ${HUMAN_NOTE}`,
  },
  procurement_documents: {
    id: "procurement_documents", label: "Licitações", href: "/processos",
    message: `DFD, ETP, TR e Edital são elaborados dentro do processo, no módulo Licitações, que reaproveita os dados já informados e guarda as versões. ${HUMAN_NOTE}`,
  },
  legal_opinion: {
    id: "legal_opinion", label: "Parecer Jurídico", href: "/parecer",
    message: `O parecer formal é elaborado no módulo Parecer Jurídico, com pedido, análise e assinatura de quem é responsável. ${HUMAN_NOTE}`,
  },
  contracts: {
    id: "contracts", label: "Contratos", href: "/contratos",
    message: `Contratos, aditivos e apostilamentos são elaborados no módulo Contratos. ${HUMAN_NOTE}`,
  },
  direct_procurement: {
    id: "direct_procurement", label: "Contratação Direta", href: "/contratacao-direta",
    message: `A dispensa ou a inexigibilidade é instruída no módulo Contratação Direta. ${HUMAN_NOTE}`,
  },
};

export interface HandoffDecision {
  readonly targetId: HandoffTargetId;
  readonly label: string;
  readonly href: string | null;
  readonly available: boolean;
  readonly message: string;
}

const fold = (s: string): string => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

/**
 * Reconhece PEDIDO de execução, frase a frase. As formas verbais são listadas: por radical, "elaborei o ETP" (relato) viraria pedido.
 * Na dúvida, a mensagem segue como dúvida: desviar uma pergunta deixa a pessoa sem resposta.
 */
const MAKE = { imperative: "elabor[ea]|redij[ao]|redige|ger[ea]|cri[ea]|mont[ea]|faca|faz|produz[a]?|escrev[ae]|prepar[ea]|minute|complete|preench[ae]|emit[ae]|elaborasse|fizesse|redigisse|gerasse|montasse|criasse|escrevesse|preparasse", infinitive: "elaborar|redigir|gerar|criar|montar|fazer|produzir|escrever|preparar|minutar|completar|preencher|emitir" };
const JUDGE = { imperative: "analis[ea]|confir[ae]|confere|verifi(?:que|ca)|julg(?:ue|a)|avali[ea]|examin[ea]|compar[ea]|habilit[ea]|inabilit[ea]|classifi(?:que|ca)|desclassifi(?:que|ca)|homolog(?:ue|a)|adjudi(?:que|ca)|analisasse|conferisse|verificasse|avaliasse", infinitive: "analisar|conferir|verificar|julgar|avaliar|examinar|comparar|habilitar|inabilitar|classificar|desclassificar|homologar|adjudicar" };
const LEAD = "(?:(?:por favor|ola|oi|bom dia|boa tarde|boa noite)[,!]? )*";
/** "você pode…", "me ajuda a…", "quero…", "preciso…" antes de um infinitivo. */
const INTRO = "(?:(?:voce )?(?:pode|poderia|consegue)(?: me)?(?: ajudar a)?|(?:me )?ajud[ae](?:-me)? a|(?:eu )?(?:quero|queria|preciso|gostaria)(?: de)?)";
const SUBJUNCTIVE_INTRO = "(?:(?:eu )?(?:quero|queria|preciso|gostaria)(?: de)? que (?:voce )?)?";
const FILLER = "(?:(?:para|pra) mim |me )?(?:(?:o|a|os|as|um|uma|esse|essa|este|esta|meu|minha|novo|nova|minuta|documento|completo|completa|do|da|de|formal) ){0,5}";
/** Infinitivo solto só é pedido quando a frase não afirma nada ("Gerar edital" × "Elaborar um ETP exige pesquisa"). */
const STATEMENT = /\b(?:exig\w*|dev\w+|pode\w*|precis\w+|requer\w*|depend\w+|demand\w+|sem|antes|depois|e|foi|sao|cabe|vale)\b/;

function requestedObject(sentence: string, verbs: { imperative: string; infinitive: string }): string | null {
  const strict = new RegExp(`^${LEAD}(?:${SUBJUNCTIVE_INTRO}(?:me )?(?:${verbs.imperative})(?:-me)?|${INTRO} (?:${verbs.infinitive})) (?!d[aeo]s? |se )${FILLER}`).exec(sentence);
  if (strict) return sentence.slice(strict[0].length);
  const loose = new RegExp(`^${LEAD}(?:${verbs.infinitive}) (?!d[aeo]s? |se )${FILLER}`).exec(sentence);
  return loose && !STATEMENT.test(sentence) ? sentence.slice(loose[0].length) : null;
}

const DOC = /^(?:dfd|etp|tr|edital|termo de referencia|estudo tecnico preliminar|documento de formalizacao)\b/;
const OPINION = /^(?:parecer|analise juridica formal)\b/;
const CONTRACT = /^(?:contrato|aditivo|termo aditivo|apostilamento|apostila)\b/;
const DIRECT = /^(?:dispensa|inexigibilidade|contratacao direta)\b/;
const MATRIX = /^matriz\b[^.?!]{0,30}\b(?:habilitac|requisit|julgament|proposta)/;
/** "Preciso de um parecer jurídico", "Quero um ETP": só quando a frase termina no pedido. */
const WANTED = new RegExp(`^${LEAD}(?:eu )?(?:quero|queria|preciso de|gostaria de) (?:um|uma) ${FILLER}(.+)$`);
const SHORT_OBJECT = /^(?:(?:dfd|etp|tr|edital|termo de referencia|estudo tecnico preliminar)(?: para (?:o |a )?(?:compra|aquisic|contrat)[^,]*)?|parecer(?: juridico)?|contrato|aditivo|termo aditivo|apostilamento)$/;

const BIDDER = "(?:licitante|empresa|fornecedor|participante|vencedor|concorrente)";
/** Conjunto de documentos ou proposta de licitante. "Analise este trecho do atestado" é dúvida pontual e fica no chat. */
const BIDDER_WORK = new RegExp(`^(?:(?:tod[oa]s?|conjunto|pacote|completa) (?:o |a |os |as |de |da |do )*[^.?!]{0,40}(?:document|habilitac|proposta|${BIDDER})|documentos de habilitac\\w*|(?:propostas?(?! de (?!prec))|habilitac\\w*|documentac\\w*|documentos)\\b[^.?!]{0,40}\\b(?:${BIDDER}|inicia[li]|ajustada|comercial)|${BIDDER})`);
const DECIDE = /\b(?:habilit(?:e|ar)|inabilit(?:e|ar)|classifi(?:que|car)|desclassifi(?:que|car)|julg(?:ue|ar)|homolog(?:ue|ar)|adjudi(?:que|car))\b/;
const DECIDED = /^(?:[^.?!]{0,40}\b)?(?:empresa|licitante|proposta|fornecedor|item|itens|lote|certame|licitacao)/;

/** "Como / o que / quando / quais…": dúvida, mesmo sem ponto de interrogação. */
const QUESTION_LEAD = /^(?:e )?(?:se |como|o que|oque|que |quando|qual|quais|quem|onde|por que|porque|para que|quanto|em que|devo|posso|pode-se|existe|ha |(?:e|seria) (?:obrigatori|necessari|possivel|permitido))/;
const POLITE_ASK = new RegExp(`^${LEAD}(?:voce )?(?:pode|poderia|consegue) `);

/** "Faça o julgamento das propostas", "faça a análise completa da proposta". */
const JUDGE_NOUN = new RegExp(`^(?:julgamento|analise complet\\w*|conferencia complet\\w*)\\b[^.?!]{0,40}\\b(?:propost|habilitac|document|${BIDDER})`);
/** Pergunta sem "?" depois da vírgula: "preciso fazer um aditivo de 30%, tem limite". */
const ASIDE_QUESTION = /^(?:tem|ha|basta|pode|precisa|cabe)\b/;
const SMALL_TALK = /^(?:ola|oi|bom dia|boa tarde|boa noite|tudo bem|tudo bom|como vai)(?:[, ]+(?:tudo bem|tudo bom|como vai))?$/;

/** "Pode fazer aditivo depois do vencimento?" pergunta se é permitido; "pode fazer o aditivo?" pede. Sem "você", "me" ou "por favor", só o pedido curto e com artigo conta. */
const BARE_CAN = new RegExp(`^${LEAD}(?:pode|poderia) (?!me |ajudar )`);
const CAN_REQUEST = new RegExp(`^${LEAD}(?:pode|poderia) \\w+ (?:o|a|os|as|um|uma|esse|essa|este|esta|meu|minha|tod[oa]s) `);
const CONDITION = /\b(?:com|sem|antes|depois|apos|durante|se|quando|mesmo|so|somente|apenas|ja|ate|acima|abaixo|fora)\b/;
const asksPermission = (sentence: string): boolean => BARE_CAN.test(sentence) && !sentence.includes("por favor")
  && (!CAN_REQUEST.test(sentence) || CONDITION.test(sentence) || DECIDE.test(sentence) || !plainRequest(sentence));
/** O pedido termina no próprio trabalho ("um aditivo", "o ETP para 3 veículos"). Qualificado ("um contrato verbal"), pergunta se é permitido. */
const PLAIN_OBJECT = new RegExp(`^(?:(?:dfd|etp|tr|edital|termo de referencia|estudo tecnico preliminar)(?: (?:para|de) .+)?|parecer(?: juridico)?|contrato|aditivo|termo aditivo|apostilamento|dispensa|inexigibilidade)$`);
function plainRequest(sentence: string): boolean {
  const made = requestedObject(sentence, MAKE);
  return made === null ? !/\d/.test(sentence) : PLAIN_OBJECT.test(made) || MATRIX.test(made) || JUDGE_NOUN.test(made);
}

function targetOf(sentence: string): HandoffTargetId | null {
  if (asksPermission(sentence)) return null;
  const judged = requestedObject(sentence, JUDGE);
  if (judged !== null && (BIDDER_WORK.test(judged) || (DECIDE.test(sentence) && DECIDED.test(judged)))) return "judgment_central";
  const wanted = WANTED.exec(sentence)?.[1] ?? null;
  const object = requestedObject(sentence, MAKE) ?? (wanted && SHORT_OBJECT.test(wanted) ? wanted : null);
  if (!object) return null;
  if (MATRIX.test(object) || JUDGE_NOUN.test(object)) return "judgment_central";
  if (DOC.test(object)) return "procurement_documents";
  if (OPINION.test(object)) return "legal_opinion";
  if (CONTRACT.test(object)) return "contracts";
  return DIRECT.test(object) ? "direct_procurement" : null;
}

/** Módulos disponíveis para o órgão. A Central só fica disponível quando integrada E habilitada. */
export type HandoffAvailability = Partial<Record<HandoffTargetId, boolean>>;
const DEFAULT_AVAILABILITY: Readonly<Record<HandoffTargetId, boolean>> = {
  judgment_central: false, procurement_documents: true, legal_opinion: true, contracts: true, direct_procurement: true,
};

export function resolveHandoff(id: HandoffTargetId, availability: HandoffAvailability = {}): HandoffDecision {
  const t = HANDOFF_TARGETS[id];
  const available = availability[id] ?? DEFAULT_AVAILABILITY[id];
  return {
    targetId: id, label: t.label, available, href: available ? t.href : null,
    message: available ? t.message
      : `Este pedido é da ${t.label}, que ainda não está disponível para o seu órgão. ${HUMAN_NOTE} Posso responder dúvidas pontuais sobre a regra aplicável ou sobre um trecho de um documento que você anexar.`,
  };
}

/** Decide se a mensagem é um pedido de execução que pertence a outro módulo. `null` = dúvida, segue no chat. */
export function detectHandoff(message: string, availability: HandoffAvailability = {}): HandoffDecision | null {
  const sentences = [...fold(message).matchAll(/([^.!?;]+)([.!?;]*)/g)].map((m) => ({ text: m[1]!.trim(), asks: m[2]!.includes("?") })).filter((x) => x.text && !SMALL_TALK.test(x.text));
  // Havendo uma pergunta de verdade na mensagem, ela é respondida aqui.
  if (sentences.some((x) => x.text.split(/, ?/).some((c, i) => QUESTION_LEAD.test(c) || (i > 0 && ASIDE_QUESTION.test(c))) || /\bou (?:basta|posso|pode|devo|precis)/.test(x.text) || (x.asks && !POLITE_ASK.test(x.text)))) return null;
  for (const { text } of sentences) {
    const target = targetOf(text);
    if (target) return resolveHandoff(target, availability);
  }
  return null;
}
