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

/** Pedido de execução dirigido ao assistente (imperativo, "quero que você…", "pode elaborar…"). */
const ACTION = "(?:elabor|redij|redig|ger|cri|mont|faz|fac|produz|escrev|prepar|minut|complet|preench)\\w*";
const LEAD = "(?:(?:por favor|ola|oi|bom dia|boa tarde|boa noite)[,!. ]+)*";
const ASK_TO_DO = "(?:(?:voce )?(?:pode|poderia|consegue)(?: me)?(?: ajudar a)? |(?:eu )?(?:quero|preciso|gostaria)(?: de)? que (?:voce )?|me |ja )?";
const COMMAND = new RegExp(`(?:^|[.!?;] )${LEAD}${ASK_TO_DO}(?:me )?(${ACTION})(?: para mim| pra mim|-me)? (?:(?:o|a|os|as|um|uma|esse|essa|este|esta|meu|minha|novo|nova|minuta|documento|completo|completa|do|da|de|formal) ){0,5}`, "g");

/** Imperativo afirmativo; "fazer/elaborar" no infinitivo solto só conta depois de "pode…/me…". */
function commandObject(q: string): string | null {
  for (const m of q.matchAll(COMMAND)) {
    const verb = m[1]!;
    const introduced = /(?:pode|poderia|consegue|que (?:voce )?|me )/.test(m[0].slice(0, m[0].indexOf(verb)));
    if (/r$/.test(verb) && !introduced) continue; // "elaborar um ETP exige…" é assunto, não pedido
    if (/^(?:criterio|montante|geral|gerencia|fazenda|preparo|criacao|elaboracao|geracao)/.test(verb)) continue;
    return q.slice(m.index! + m[0].length, m.index! + m[0].length + 80);
  }
  return null;
}

const DOC = /^(?:dfd|etp|tr|edital|termo de referencia|estudo tecnico preliminar|documento de formalizacao)\b/;
const OPINION = /^(?:parecer|analise juridica formal)\b/;
const CONTRACT = /^(?:contrato|aditivo|termo aditivo|apostilamento|apostila)\b/;
const DIRECT = /^(?:dispensa|inexigibilidade|contratacao direta)\b/;

const ALL_DOCS = /\b(?:analis|confer|verifi|julg|avali|examin)\w*\b[^.?!]{0,40}\b(?:todos?|todas|conjunto|pacote|completa)\b[^.?!]{0,60}\b(?:document|habilitac|proposta|empresa|licitante)/;
const JUDGE_BIDDER = /\b(?:habilite|inabilite|classifique|desclassifique|julgue|homologue|adjudique)\b[^.?!]{0,60}\b(?:empresa|licitante|proposta|fornecedor|item|lote|certame|licitacao)/;
const MATRIX = /\b(?:mont|ger|fac|faz|cri|elabor)\w*\b[^.?!]{0,30}\bmatriz\b[^.?!]{0,30}\b(?:habilitac|requisit|julgament|proposta)/;
/** "Como / o que / quando / quais…": dúvida, mesmo que cite documentos ou julgamento. */
const QUESTION_LEAD = /^(?:e )?(?:se |como|o que|oque|que |quando|qual|quais|quem|onde|por que|porque|para que|quanto|em que|preciso analis|precisa|devo|e (?:obrigatori|necessari|possivel|permitido)|posso|pode-se|existe|ha )/;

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
  const q = fold(message);
  if (!q) return null;
  if (!QUESTION_LEAD.test(q)) {
    if (ALL_DOCS.test(q) || JUDGE_BIDDER.test(q) || MATRIX.test(q)) return resolveHandoff("judgment_central", availability);
  }
  const object = commandObject(q);
  if (!object) return null;
  if (DOC.test(object)) return resolveHandoff("procurement_documents", availability);
  if (OPINION.test(object)) return resolveHandoff("legal_opinion", availability);
  if (CONTRACT.test(object)) return resolveHandoff("contracts", availability);
  if (DIRECT.test(object)) return resolveHandoff("direct_procurement", availability);
  return null;
}
