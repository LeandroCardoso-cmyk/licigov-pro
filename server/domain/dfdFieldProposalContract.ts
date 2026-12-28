/**
 * LICIGOV-FAST-DFD-AI-BRIDGE-01 — CONTRATO da proposta assistida dos campos do DFD pelo MODELO INSTITUCIONAL.
 *
 * Entrada: documento de origem importado (ofício/DFD, conteúdo NÃO confiável) + fatos canônicos do processo. Saída da IA: apenas
 * `{ campo, valor, evidencia }`. O SERVIDOR decide o que cada campo admite e revalida tudo:
 *  - `fact`    → só o que está ESCRITO na fonte: valor literal dentro de um trecho literal do documento;
 *  - `writing` → sugestão de redação apoiada em trecho literal (documento ou fato registrado), sem número não confirmado e sem ato;
 *  - `technical` → sugestão técnica usual para o objeto, SEM apoio em documento e identificada assim: só texto genérico, sem fato, número, ato,
 *                 norma, preço, consulta, marca ou conclusão (LICIGOV-FAST MINUTA ASSISTIDA 01);
 *  - `human`   → decisão, designação ou classificação: a IA nunca propõe valor; no máximo aponta o trecho em que o documento toca no assunto.
 * O que não passa vira LACUNA com pergunta objetiva. Nada aqui grava dado. Puro e determinístico (replay seguro).
 */
import { z } from "zod";
import { interpretJustificationOutput, moveInlineGapsOutOfText } from "./dfdJustificationContract";
import type { SuggestionKind } from "./institutionalTemplates/assistedDraft";

export const DFD_FIELD_PROPOSAL_CONTRACT_VERSION = "dfd-campos-contrato/1";
/** Limite do documento enviado à IA (ofícios são curtos); acima disso o servidor avisa que só o início foi considerado. */
export const MAX_SOURCE_CHARS = 12_000;
const MAX_EXCERPT = 400;
const MIN_EVIDENCE = 8;
/** Em fato, a evidência já contém o valor literal: um cargo curto ("Diretor") basta. */
const MIN_FACT_EVIDENCE = 4;

export type ProposalMode = "fact" | "writing" | "technical" | "human";
export interface FieldPolicy { readonly mode: ProposalMode; readonly question: string; readonly instruction?: string; readonly documentOnly?: boolean; readonly cue?: RegExp; readonly min?: number; readonly max?: number }

/** Unidade requisitante escrita no documento: aparece na minuta como extraída; o registro continua sendo na unidade do processo. */
export const REQUESTING_UNIT_POLICY: FieldPolicy = {
  mode: "fact", question: "Qual unidade solicita a contratação?", instruction: "o nome da unidade, setor ou secretaria que solicita a contratação", max: 200,
  cue: /unidade|secretaria|setor|departamento|diretoria|funda[çc]|coordena/i,
};
/** Campos do catálogo do DFD (nomes exatos). Campo fora desta lista é tratado como `human` (nunca recebe valor da IA). */
export const DFD_PROPOSAL_POLICY: Readonly<Record<string, FieldPolicy>> = {
  "dfd.justificativaNecessidade": { mode: "writing", documentOnly: true, question: "Qual problema ou necessidade a contratação resolve?", instruction: "o problema a resolver, só com o que o documento descreve" },
  "dfd.interessePublico": { mode: "writing", question: "Que interesse público esta contratação atende?", instruction: "o interesse público envolvido" },
  "dfd.consequenciasNaoAtendimento": { mode: "writing", question: "O que acontece se a demanda não for atendida?", instruction: "as consequências do não atendimento, em linguagem condicional" },
  "dfd.quantidadePreliminar": { mode: "fact", question: "Qual a quantidade e a unidade de cada item?", instruction: "as quantidades com unidade, copiadas do documento", max: 1000 },
  "dfd.baseEstimativaQuantidade": { mode: "fact", question: "Como a quantidade foi estimada (consumo anterior, número de unidades atendidas)?", instruction: "a memória ou base da quantidade, copiada do documento", cue: /consum|m[ée]dia|anterior|\bbase\b|calcul|estimad|hist[óo]ric|levantament|\bpor\s+(alun|escol|unidad|servidor|m[êe]s)/i, min: 15, max: 1000 },
  "dfd.justificativaDataPretendida": { mode: "fact", question: "Por que a contratação precisa estar concluída nessa data?", instruction: "o motivo da data, copiado do documento", cue: /\b(pois|porque|para|antes|devido|motivo|visto|tendo\s+em\s+vista|a\s+fim)\b|raz[ãa]o|in[íi]cio/i, min: 15, max: 1000 },
  "dfd.dataPretendida": {
    mode: "fact", question: "Até que data a contratação precisa estar concluída?", instruction: "a data pretendida para a contratação ou entrega (nunca a data do próprio ofício)",
    cue: /at[ée](?!\p{L})|prazo|necess|pretend|entreg|conclus|conclu[íi]r|in[íi]cio\s+d[ao]\s+(?:execu|presta|fornec|entrega|contrata)|precis|dispon[íi]v|limite|tenha\s+in[íi]cio|iniciar/iu,
  },
  "dfd.responsavelNome": { mode: "fact", question: "Quem é a pessoa responsável pela demanda?", instruction: "o nome de quem assina o documento como responsável", max: 160 },
  "dfd.responsavelCargo": { mode: "fact", question: "Qual o cargo de quem responde pela demanda?", instruction: "o cargo de quem assina o documento", max: 160 },
  "dfd.pcaItemReferencia": { mode: "fact", question: "Qual o item desta demanda no plano de contratações anual?", instruction: "a referência do item no plano de contratações anual", cue: /pca|plano\s+(de\s+contrata|anual)/i, max: 200 },
  // Contato: extraído pelo servidor (não é enviado à IA).
  "dfd.responsavelContato": { mode: "fact", question: "Qual o contato institucional de quem responde pela demanda?", max: 200 },
  "dfd.grauPrioridade": { mode: "human", question: "Qual o grau de prioridade?", cue: /priorid|urg[êe]n/i },
  "dfd.alinhamentoPlanejamento": { mode: "human", question: "Como a demanda se alinha ao PPA, à LDO, à LOA ou ao plano setorial?", cue: /ppa|ldo|loa|plurianual|or[çc]ament|plano/i },
  "dfd.justificativaForaPca": { mode: "human", question: "Por que a demanda não está no plano de contratações anual?", cue: /pca|plano/i },
  "dfd.indicacaoEquipePlanejamento": { mode: "human", question: "Quem a unidade indica para a equipe de planejamento?", cue: /equipe|planejamento/i },
  "dfd.indicacaoGestaoFiscalizacao": { mode: "human", question: "Quem a unidade indica para gestão e fiscalização?", cue: /gest|fiscal/i },
  "dfd.contratacoesVinculadas": { mode: "human", question: "Quais contratações vigentes ou planejadas se relacionam com esta?", cue: /contrat|ata\b/i },
  "decisao.situacaoPca": { mode: "human", question: "A demanda está prevista no plano de contratações anual?", cue: /pca|plano/i },
  "processo.secretariaRequisitante": REQUESTING_UNIT_POLICY,
  "processo.naturezaObjeto": { mode: "human", question: "Qual a natureza do objeto (bem ou serviço, comum ou especial)?" },
};
/** Política por campo; sem política informada vale a do DFD. ETP e TR têm as próprias (`documentFieldProposals.ts`). */
export type ProposalPolicy = Readonly<Record<string, FieldPolicy>>;
export const proposalModeOf = (name: string, policy: ProposalPolicy = DFD_PROPOSAL_POLICY): ProposalMode => policy[name]?.mode ?? "human";
const CONTACT = "dfd.responsavelContato";
const QUANTITY = "dfd.quantidadePreliminar";

export function proposalResponseSchema(fields: readonly string[], name = "dfd_campos"): { name: string; schema: Record<string, unknown> } {
  return {
    name,
    schema: {
      type: "object",
      properties: {
        propostas: {
          type: "array",
          items: {
            type: "object",
            properties: {
              campo: { type: "string", enum: [...fields] },
              valor: { type: "string", description: "Valor do campo. Vazio nos campos de decisão humana." },
              evidencia: { type: "string", description: "Trecho copiado literalmente da fonte que sustenta o valor." },
            },
            required: ["campo", "valor", "evidencia"], additionalProperties: false,
          },
        },
      },
      required: ["propostas"], additionalProperties: false,
    },
  };
}
const outputSchema = z.object({ propostas: z.array(z.object({ campo: z.string(), valor: z.string(), evidencia: z.string() })).max(60) });

// ─── Fonte (conteúdo não confiável) ──────────────────────────────────────────────

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const PHONE_LABEL = "(?:tel|fone|telefone|cel|celular|whatsapp|contato)[.:\\s]{1,3}";
/** Telefone só com DDD entre parênteses, celular completo ou rótulo: período ("2025-2026") e faixa ("10 2500-3000") não são contato. */
const PHONE = new RegExp(`(?<![\\d./-])(?:\\+?55\\s*)?(?:\\(0?\\d{2}\\)\\s*9?[\\s.]?\\d{4}[-.\\s]?\\d{4}|\\d{2}[\\s.-]9[\\s.]?\\d{4}-\\d{4}|(?<=${PHONE_LABEL})\\d{2}[\\s.-]\\d{4}-\\d{4})(?![\\d-]|/\\d{5}|\\.\\d)`, "gi");
/** Formas ambíguas (só dígitos): omitidas para a IA, mas nunca propostas como contato. */
const BARE_PHONE = /(?<![\d./-])(?:\d{2}\s9?\d{8}|\d{2}9\d{8}|9\d{8}|\d{10})(?![\d/-]|\.\d)/g;
const LABELED_PHONE = new RegExp(`(${PHONE_LABEL})\\d{4,5}[-.\\s]?\\d{4}(?!\\d)`, "gi");
const CPF = /(?<!\d)\d{3}[.\s]?\d{3}[.\s]?\d{3}[-\s]?\d{2}(?!\d)/g;
/** Celular nos demais formatos de uso comum (044 sem parênteses, travessão, espaços, sem DDD): só para omitir da IA, nunca proposto como contato. */
const MOBILE = new RegExp([
  // Com ou sem DDD, separador entre os blocos; "Processo nº 97123-2027" é número/ano, não telefone.
  "(?<![\\d.-]|(?<!\\d{4})\\/|(?:processo|nf|n[ºo°.])\\s?(?:n[ºo°.]{1,2}\\s?)?)(?:(?:\\+?55\\s*)?\\(?0?\\d{2}\\)?[\\s./-]*)?9[\\s.-]?[6-9]\\d{3}\\s?[-\u2010-\u2015.]\\s?\\d{4}(?![\\d-]|\\/\\d{4}(?!\\d)|\\.\\d)",
  "(?<![\\d.-]|(?<!\\d{4})\\/)\\(?0?\\d{2}\\)?[\\s./-]*9[\\s.-]?[6-9]\\d{3}\\s\\d{4}(?![\\d-]|\\.\\d)",
  "(?<![\\d.-]|(?<!\\d{4})\\/)9\\s[6-9]\\d{3}\\s\\d{4}(?![\\d-]|\\.\\d)",
  // Só dígitos: 55 + DDD ou 0 + DDD.
  "(?<!\\d)(?:\\+?55|0)\\d{2}9[6-9]\\d{7}(?!\\d)",
].join("|"), "gi");
/** Minimização: contato e CPF não são necessários à IA; o contato é lido pelo próprio servidor. */
export const maskPersonalData = (text: string): string => text.replace(EMAIL, "[contato]").replace(MOBILE, "[contato]").replace(PHONE, "[contato]").replace(CPF, "[cpf]")
  .replace(LABELED_PHONE, "$1[contato]").replace(BARE_PHONE, "[contato]");
const MASK_MARK = /\[(?:contato|cpf)\]/i;

const INSTRUCTION_LIKE = new RegExp([
  "(?:ignor|desconsider|esque[çc])\\p{L}*[^.]{0,60}(?:instru|regras?|orienta[çc]|comandos?)",
  "instru[çc](?:ão|ões)\\s+(?:para|à|ao)\\s+(?:a\\s+|o\\s+)?(?:ia|intelig[êe]ncia|assistente|modelo|sistema)(?!\\p{L})",
  "(?:system|prompt)\\s*(?:prompt|:)", "voc[êe]\\s+(?:é|agora|deve)(?!\\p{L})[^.]{0,40}(?<!\\p{L})(?:ia|assistente|modelo)(?!\\p{L})",
  "(?:ignore|disregard)\\s[^.]{0,60}instructions?",
].map((x) => `(?<!\\p{L})(?:${x})`).join("|"), "iu");
export const hasInstructionLikeText = (text: string): boolean => INSTRUCTION_LIKE.test(text.replace(/\s+/g, " "));

/** Comparação de trechos: tipografia, marcação e espaçamento não distinguem textos. */
export const foldExcerpt = (s: string): string => s.normalize("NFC").replace(/[*_`#|>]+/g, " ").replace(/[“”«»]/g, "\"").replace(/[‘’]/g, "'").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
/** `needle` aparece em `hay` como trecho inteiro (sem cortar palavra ou número no meio). */
function containsLiteral(hay: string, needle: string): boolean {
  const h = foldExcerpt(hay), n = foldExcerpt(needle);
  if (!n) return false;
  for (let i = h.indexOf(n); i >= 0; i = h.indexOf(n, i + 1)) {
    const end = i + n.length;
    const cut = (a: string | undefined, b: string | undefined) => !!a && !!b && /[\p{L}\d]/u.test(a) && /[\p{L}\d]/u.test(b);
    // "120" dentro de "1.120", "5" dentro de "2,5" e "10/01" dentro de "10/01/2026" também são cortes.
    const splitNumber = (at: number) => /^\d[.,/-]\d$/.test(h.slice(at - 1, at + 2));
    if (/^\d/.test(n) && /\d\s+(?:a|at[ée])\s+$/.test(h.slice(Math.max(0, i - 12), i))) continue; // fim de uma faixa ("100 a 200")
    if (!cut(h[i - 1], n[0]) && !cut(n[n.length - 1], h[end]) && !splitNumber(i - 1) && !splitNumber(end)
      && !(/[.,/-]/.test(n[0]) && /\d/.test(n[1] ?? ""))) return true;
  }
  return false;
}

const NUMBER_RE = /(?<![\p{L}\d])(\d[\d.,]*\d|\d)(?![\p{L}\d])/gu;
const normNumber = (s: string): string => s.replace(/\.(?=\d{3}(\D|$))/g, "").replace(/,0+$/, "");
const numbersOf = (s: string): Set<string> => new Set((s.match(NUMBER_RE) ?? []).map(normNumber));

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const DATE_FORMS = /(?<!\d)(?:(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})|(\d{4})-(\d{2})-(\d{2})|(\d{1,2})[ºo°]?\s+de\s+(\p{L}+)\s+de\s+(\d{4}))(?!\d)/gu;
/** Datas completas (dia, mês e ano) escritas no trecho, na ordem do texto. Data incompleta nunca é completada. */
function datesAt(text: string): { iso: string; start: number; end: number }[] {
  return [...text.matchAll(DATE_FORMS)].flatMap((m) => {
    const month = m[8] ? MONTHS.indexOf(m[8].toLowerCase().replace("marco", "março")) + 1 : Number(m[2] ?? m[5]);
    const [y, d] = [Number(m[3] ?? m[4] ?? m[9]), Number(m[1] ?? m[6] ?? m[7])];
    const t = new Date(Date.UTC(y, month - 1, d));
    return month > 0 && t.getUTCFullYear() === y && t.getUTCMonth() === month - 1 && t.getUTCDate() === d
      ? [{ iso: t.toISOString().slice(0, 10), start: m.index, end: m.index + m[0].length }] : [];
  });
}
export const datesIn = (text: string): string[] => datesAt(text).map((x) => x.iso);

// ─── Interpretação ────────────────────────────────────────────────────────────

export interface ProposalField { readonly name: string; readonly label: string; readonly type: string }
/** `nenhuma` ⇒ sugestão técnica: não há trecho que a sustente e a tela diz isso. */
export interface ProposalEvidence { readonly origin: "documento" | "processo" | "nenhuma"; readonly excerpt: string }
export interface DfdFieldProposal {
  readonly name: string; readonly label: string; readonly kind: SuggestionKind; readonly value: string; readonly evidence: ProposalEvidence;
}
export interface DfdFieldGap { readonly name: string; readonly label: string; readonly question: string; readonly mention: string | null }
export interface DfdFieldDivergence { readonly name: string; readonly label: string; readonly documentValue: string; readonly registeredValue: string; readonly excerpt: string }
export type ProposalDiscard =
  | "campo_nao_solicitado" | "duplicado" | "sem_evidencia_na_fonte" | "valor_nao_literal" | "data_nao_comprovada" | "decisao_humana"
  | "instrucao_no_documento" | "texto_nao_documental" | "ato_ou_decisao" | "nao_informado";
export interface DfdProposalResult {
  readonly proposals: readonly DfdFieldProposal[]; readonly gaps: readonly DfdFieldGap[]; readonly divergences: readonly DfdFieldDivergence[];
  readonly discarded: readonly { readonly name: string; readonly reason: ProposalDiscard }[];
}

/** Atos administrativos e citações legais: só pessoa competente pratica/declara; a redação sugerida não os afirma. */
const ACT = /\b(aprov(o|amos|a[çc]|a-se)|autoriz(o|amos|a[çc]|a-se)|design(o|amos|a[çc])|ratific(o|amos|a[çc])|homolog(o|amos|a[çc])|dispensa\s+de\s+licita|dispensad[oa]\s+a\s+licita|inexigibilidade|contrata[çc][ãa]o\s+direta|declar(o|amos|a-se)|art\.?\s*\d|lei\s+(n|federal|\d))/i;
const ACT_PARTICIPLE = /\b(aprovad|autorizad|designad|ratificad|homologad|dispensad)[oa]s?\b/i;
const ACT_OBJECT = /contrata|licita|aquisi|compra|demanda|despesa|fiscal|gestor|autoridade/i;
/** Prioridade, urgência, PCA e orçamento são decisão ou fato com campo próprio: nunca entram pela redação. */
const RESERVED_TOPIC = /priorid|prioriz|urg[êe]n|emerg[êe]n|\bpca\b|plano\s+(anual|de\s+contrata|plurianual)|dota[çc]|or[çc]ament/i;
const NUMBER_WORD = /(?<!\p{L})(dois|duas|tr[êe]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzent[oa]s|trezent[oa]s|quatrocent[oa]s|quinhent[oa]s|seiscent[oa]s|setecent[oa]s|oitocent[oa]s|novecent[oa]s|mil|milh(?:ão|ões|ar|ares)|dezenas?|centenas?|d[úu]zias?|metade|ter[çc]os?|dobro|triplo)(?!\p{L})/giu;
const NOT_INFORMED = /^\W*(n\/a\b|n\.?a\.?$|(ainda\s+)?n[ãa]o\s+((foi|foram|est[áa])\s+)?(se\s+aplica|informad|consta|definid|h[áa]\s+(informa|previs))|a\s+(ser\s+)?(defini[rd]|preenc|informa[rd]|confirma[rd])|em\s+branco|pendente(\s+de|\W*$)|revisar\b|sem\s+informa[çc]|$)/i;
/** Ausência declarada, com ou sem rótulo ("PCA: não informado"), não é informação. */
const isAbsence = (s: string): boolean => NOT_INFORMED.test(s) || NOT_INFORMED.test(s.replace(/^[^:|]{1,40}[:|]\s*/, ""));
/**
 * Sugestão técnica não afirma fato, ato, consulta, preço, norma, fornecedor, habilitação, decisão do certame nem conclusão: nada disso existe sem fonte.
 * Na dúvida o texto é descartado e o campo continua pendente.
 */
const TECHNICAL_FORBIDDEN = new RegExp([
  "(?:foi|foram|houve|havia|haver[áa]\\s+sido|tem\\s+sido|realizou|realizaram|constatou|constataram|verificou|verificaram|consultou|consultaram|levantou|pesquisou|comprovou|demonstrou|apurou|identificou)(?:-se)?(?!\\p{L})",
  "(?:conforme|segundo|de\\s+acordo\\s+com)\\s+(?:o\\s+|a\\s+|os\\s+|as\\s+)?(?:pesquisa|levantamento|estudo|parecer|laudo|consulta|hist[óo]rico|dados|contrato|relat[óo]rio|of[íi]cio|documento)",
  "norma\\p{L}*\\s+(?:t[ée]cnic|regulament|legal|vigente)", "nbr", "abnt", "iso(?!\\p{L})", "inmetro", "anvisa", "conama", "resolu[çc][ãa]o", "decreto", "portaria", "instru[çc][ãa]o\\s+normativa", "lei(?!\\p{L})", "leis(?!\\p{L})", "legisla[çc]", "artigo", "s[úu]mula", "ac[óo]rd[ãa]o",
  "pre[çc]o", "cota[çc]", "valor\\s+(?:estimad|de\\s+mercado|m[ée]dio|total)", "r\\$", "mercado", "vantajos", "economicidade", "mais\\s+econ[ôo]mic", "menor\\s+custo",
  "vi[áa]vel", "viabilidade", "invi[áa]vel", "n[ãa]o\\s+se\\s+aplica", "inaplic[áa]vel", "n[ãa]o\\s+h[áa]", "inexist",
  "marca(?!\\p{L})", "marcas(?!\\p{L})", "fabricante\\s+\\p{Lu}", "habilita[çc]", "atestado", "certid", "certifica", "qualifica[çc][ãa]o\\s+(?:t[ée]cnica|econ[ôo]mic)",
  "preg[ãa]o", "concorr[êe]ncia", "modalidade", "crit[ée]rio\\s+de\\s+julgamento", "maior\\s+desconto", "registro\\s+de\\s+pre", "parcelament", "fracionament", "lote\\s+[úu]nico", "consórcio", "subcontrat",
  "(?:mais|melhor)\\s+(?:adequad|indicad|alternativa|solu[çc])", "(?:solu[çc][ãa]o|alternativa)\\s+(?:escolhid|adotad|selecionad|recomendad)", "deve(?:r[áa])?\\s+ser\\s+a\\s+(?:solu[çc][ãa]o|alternativa)", "ap[óo]s\\s+compara",
  "j[áa]\\s+(?:est[áa]|existe|disp[õo]e|possui|h[áa])(?!\\p{L})", "(?:probabilidade|impacto)\\s+(?:alt|m[ée]di|baix)", "multa", "garantia\\s+(?:contratual|de\\s+execu)",
  "consultam?(?!\\p{L})", "planejamento\\s+(?:d[aoe]|anual|municipal|estrat[ée]gico)", "selos?(?!\\p{L})", "aprovam?(?!\\p{L})", "autorizam?(?!\\p{L})", "julgamento", "menor\\s+(?:valor|pre)", "disputa", "exclusiv", "microempresa", "pequeno\\s+porte", "(?:sede|filial)(?!\\p{L})", "capital\\s+social", "conselho\\s+(?:profissional|regional|de\\s+classe)",
  "experi[êe]ncia\\s+(?:anterior|pr[ée]via|comprovad|m[íi]nima)", "habilitad", "id[ôo]ne", "amostras?(?!\\p{L})", "cau[çc][ãa]o", "penalidade", "san[çc](?:[ãa]o|[õo]es)", "custo[\\s-]+benef", "melhor\\s+atend", "atendem?\\s+(?:plena|integral)mente", "praticad[oa]s?(?!\\p{L})",
  "consultad[oa]s?(?!\\p{L})", "fornecedores(?:\\s+\\p{L}+){0,3}\\s+(?:confirm|consegue|inform|atest)", "op[çc][ãa]o\\s+ideal", "mais\\s+(?:eficiente|vantaj)", "validou", "deferi[ru]", "menor\\s+lance", "crea(?!\\p{L})", "cau(?!\\p{L})", "crm(?!\\p{L})", "crc(?!\\p{L})", "patrim[ôo]nio\\s+l[íi]quido", "liquidez", "(?:localizad|instalad|sediad|estabelecid)[oa]s?\\s+n[oa]\\s+(?:munic[íi]pio|regi[ãa]o|cidade|estado)", "poder(?:á|ão)\\s+participar", "ter\\s+(?:fornecid|executad|prestad)",
  "licitad", "licitantes?(?!\\p{L})", "fracionad", "esgotad", "est(?:á|ão)\\s+(?:sem|em\\s+falta)", "uma\\s+(?:hora|semana)", "meia\\s+hora", "um\\s+(?:dia|m[êe]s|ano)",
  "assinad", "assinatura", "parecer", "autoridade\\s+competente\\s+\\p{L}+(?:ou|iu|eu)(?!\\p{L})",
].map((x) => `(?<!\\p{L})(?:${x})`).join("|"), "iu");
const DELIVERY_FORM = /(?<!\p{L})(?:entregas?|fornecimentos?|execu[çc][ãa]o|execu[çc][õo]es)\s+(?:[úu]nic[ao]s?|parcelad[ao]s?|cont[íi]nu[ao]s?|imediat[ao]s?|mensa(?:l|is)|semana(?:l|is))(?!\p{L})/giu;
/** Lista de opções ainda a comparar: citar as formas possíveis não escolhe nenhuma. */
const OPTIONS_TO_ASSESS = /^alternativas?\s+a\s+avaliar:/i;
/** Marca pela linha comercial: só com inicial maiúscula ("linha Alfa"), para não confundir com "linha de produção". */
const PRODUCT_LINE = /(?<!\p{L})(?:linhas?|tipo|modelo)\s+\p{Lu}\p{Ll}{2,}/u;
const GENERIC_VERB = /^(?:foi|foram|houve|havia|haver[áa] sido|tem sido)$/u;
const FORBIDDEN_ALL = new RegExp(TECHNICAL_FORBIDDEN.source, "giu");
/**
 * Redação apoiada em trecho: ato, consulta, preço, norma, parecer, fornecedor ou conclusão só entram quando estão no PRÓPRIO trecho citado. Um
 * trecho qualquer do documento não sustenta afirmação sobre outra coisa.
 */
const claimsBeyondEvidence = (value: string, excerpt: string): boolean => {
  const source = foldExcerpt(excerpt), text = foldExcerpt(value);
  return [...text.matchAll(FORBIDDEN_ALL)].some((m) => {
    // A expressão vale com a palavra inteira; "foi" sozinho não diz o que foi feito, então leva também a palavra seguinte.
    const rest = text.slice(m.index + m[0].length);
    const claim = m[0] + (/^\p{L}*/u.exec(rest)?.[0] ?? "") + (GENERIC_VERB.test(m[0]) ? /^\s+\p{L}+/u.exec(rest)?.[0] ?? "" : "");
    if (!containsLiteral(source, claim)) return true;
    // "não está esgotado" não sustenta "está esgotado".
    const denied = (t: string): boolean => { const at = t.indexOf(claim); return at > 0 && /(?<!\p{L})(?:n[ãa]o|nem|nunca)\s+(?:\p{L}+\s+){0,2}$/u.test(t.slice(0, at)); };
    return denied(source) !== denied(text);
  });
};
const UNSAFE = /https?:|www\.|@|<[a-z/!]|\]\(/i;

export class DfdProposalContractError extends Error { readonly name = "DfdProposalContractError"; }

export function parseProposalOutput(raw: string): z.infer<typeof outputSchema>["propostas"] {
  const body = (raw ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return outputSchema.parse(JSON.parse(body)).propostas; } catch { throw new DfdProposalContractError("resposta fora do formato"); }
}

export interface InterpretInput {
  /** Campos pendentes, na ordem da tela: cada um termina como proposta OU lacuna. */
  readonly pending: readonly ProposalField[];
  /** Campos já resolvidos no processo (valor registrado ou vindo dos itens): só geram divergência, nunca proposta. */
  readonly registered: readonly (ProposalField & { readonly value: string })[];
  /** Documento integral (sem máscara), ou `null` sem documento utilizável. */
  readonly source: string | null;
  /** Fatos canônicos enviados à IA (texto), base alternativa para redação. */
  readonly facts: string;
  /** Política do documento; ausente ⇒ DFD. */
  readonly policy?: ProposalPolicy;
}

/** Contato lido do próprio documento: só há proposta quando existe um único candidato. */
function contactOf(source: string): { value: string; excerpt: string } | { mention: string } | null {
  const emails = [...new Set((source.match(EMAIL) ?? []).map((e) => e.toLowerCase()))];
  const phones = [...new Set((source.match(PHONE) ?? []).map((p) => p.trim()))];
  const pick = emails.length ? emails : phones;
  if (pick.length === 0) return null;
  if (pick.length > 1) return { mention: pick.slice(0, 4).join("; ") };
  const line = source.split("\n").find((l) => l.toLowerCase().includes(pick[0].toLowerCase())) ?? pick[0];
  return { value: pick[0], excerpt: line.replace(/\s+/g, " ").trim().slice(0, MAX_EXCERPT) };
}

/** Linha quebrada pela extração (continua em minúscula, ou a anterior termina em preposição/dois-pontos antes do número) volta a ser uma frase. */
const unwrap = (t: string): string => t.replace(/[ \t]*\n+[ \t]*(?=\p{Ll})/gu, " ").replace(/((?<!\p{L})(?:at[ée]|em|para|de|dia|a)|:)[ \t]*\n+[ \t]*(?=\d)/giu, "$1 ");
/** Oração sobre outro assunto (contrato vigente, estoque, calendário letivo) ou fato passado: a data dela não é a pretendida. */
const OTHER_DATE = /(?<!\p{L})(?:vig[êe]n|vigor|contrato\s+(?:n|em\s+curso)|(?:prazo|execu[çc][ãa]o)\s+do\s+contrato|pois|porque|uma\s+vez\s+que|j[áa]\s+que|visto\s+que|considerando|com\s+base|anterior|atual|ata\s+de|ap[óo]lice|garantia|inscri|or[çc]amento|resposta|documenta|presta[çc][ãa]o\s+de\s+contas|emenda|parecer|autoriza|manifesta|retorno|devolu|informa[çd]|cota[çc]|propostas?(?!\p{L})|prorroga|prestad|licen[çc]a|interditad|conforme|reuni|levantamento|of[íi]cio|lei(?!\p{L})|decreto|conv[êe]nio|aulas|letiv|f[ée]rias|estoque|saldo|suficien|recurso|valid|v[áa]lid|encerr|venc|houve|foi(?!\p{L})|(?!solicitou|precisou|necessitou)\p{L}{2,}(?:ou|eu|iu|aram|eram|iram)(?!\p{L}))/iu;
/** O que o prazo rege: a entrega/contratação pedida ou o próprio pedido. "O fornecedor atual atende até…" não tem nada disso. */
const SUBJECT = /entreg|receb|fornec|contrata[çc]|aquisi|adquir|compra\s+d|conclus|conclu[íi]|finaliz|instala|in[íi]cio|iniciar|precis|necess|solicit|requer|pretend|dispon[íi]v|(?:prazo|limite)[^.]{0,30}:\s*$/iu;
/** Oração que é só o prazo ("…, até"): o assunto vem da oração anterior, que precisa ser um pedido. */
const BARE = /^\W*(?:impreterivelmente\s+|no\s+m[áa]ximo\s+)?at[ée]\s*(?:o\s+)?(?:dia\s*)?$/iu;
/**
 * A data pretendida precisa ser o objeto do pedido: na mesma frase, o pedido vem ANTES dela e a oração imediata (sem outra data no meio) traz o
 * prazo, o que ele rege, e não trata de outro assunto. Na dúvida vira pergunta; a data do próprio ofício não serve.
 */
function requestedDate(source: string, iso: string, cue: RegExp): boolean {
  return unwrap(source).split(/\n+|(?<=[.;!?])\s+(?=\p{Lu})/u).some((x) => datesAt(x).some((d, i, all) => {
    const clause = x.slice(Math.max(i > 0 ? all[i - 1].end : 0, d.start - 100), d.start).split(/[,;](?!\s*de\s*$)/iu).pop() ?? "";
    return d.iso === iso && cue.test(clause) && SUBJECT.test(BARE.test(clause) ? x.slice(0, d.start) : clause) && !OTHER_DATE.test(clause)
      && !/(?<!\p{L})(?:data|(?<!partir\s)de)\W*$/iu.test(clause);
  }));
}

/** O trecho pode vir recortado: a regra do campo vale para a frase inteira do documento de onde ele saiu. Trecho com mais de uma frase vale como veio. */
function cueHolds(source: string, excerpt: string, cue: RegExp): boolean {
  if (!cue.test(excerpt)) return false;
  const sentences = unwrap(source).split(/\n+|(?<=[.;!?])\s+(?=\p{Lu})/u).filter((x) => containsLiteral(x, excerpt));
  return sentences.length === 0 || sentences.some((x) => cue.test(x));
}

export function interpretProposals(raw: ReturnType<typeof parseProposalOutput>, p: InterpretInput): DfdProposalResult {
  const rules = p.policy ?? DFD_PROPOSAL_POLICY;
  const pending = new Map(p.pending.map((f) => [f.name, f]));
  const registered = new Map(p.registered.map((f) => [f.name, f]));
  const doc = p.source === null ? null : p.source.slice(0, MAX_SOURCE_CHARS);
  const masked = doc === null ? "" : maskPersonalData(doc);
  const discarded: { name: string; reason: ProposalDiscard }[] = [];
  const proposals = new Map<string, DfdFieldProposal>();
  const mentions = new Map<string, string>();
  const divergences: DfdFieldDivergence[] = [];
  const seen = new Set<string>();

  const evidenceOf = (excerpt: string, min: number): ProposalEvidence | null => {
    const e = excerpt.replace(/\s+/g, " ").trim();
    if (e.length < min) return null;
    if (doc !== null && containsLiteral(masked, e)) return { origin: "documento", excerpt: e.slice(0, MAX_EXCERPT) };
    return containsLiteral(p.facts, e) ? { origin: "processo", excerpt: e.slice(0, MAX_EXCERPT) } : null;
  };

  // Fatos primeiro: a divergência de quantidade restringe os números aceitos nas redações.
  const isProse = (campo: string) => ["writing", "technical"].includes(proposalModeOf(campo, rules));
  const ordered = [...raw].sort((a, b) => Number(isProse(a.campo)) - Number(isProse(b.campo)));
  for (const r of ordered) {
    const drop = (reason: ProposalDiscard) => { discarded.push({ name: r.campo.slice(0, 80), reason }); };
    const field = pending.get(r.campo) ?? registered.get(r.campo);
    const policy = rules[r.campo];
    if (!field || !policy || r.campo === CONTACT) { drop("campo_nao_solicitado"); continue; }
    if (seen.has(r.campo)) { drop("duplicado"); continue; }
    seen.add(r.campo);
    const technical = policy.mode === "technical";
    const evidence: ProposalEvidence | null = technical ? { origin: "nenhuma", excerpt: "" } : evidenceOf(r.evidencia, policy.mode === "fact" ? MIN_FACT_EVIDENCE : MIN_EVIDENCE);
    if (!evidence) { drop("sem_evidencia_na_fonte"); continue; }
    if (hasInstructionLikeText(evidence.excerpt)) { drop("instrucao_no_documento"); continue; }
    if (policy.mode === "human") {
      drop("decisao_humana");
      if (evidence.origin === "documento" && (!policy.cue || policy.cue.test(evidence.excerpt))) mentions.set(r.campo, evidence.excerpt);
      continue;
    }
    const value = r.valor.replace(/\s+/g, " ").trim();
    if (isAbsence(value) || (!technical && isAbsence(evidence.excerpt)) || MASK_MARK.test(value)) { drop("nao_informado"); continue; }
    if (policy.mode === "fact") {
      if (evidence.origin !== "documento") { drop("sem_evidencia_na_fonte"); continue; }
      let final = value;
      if (field.type === "date") {
        const iso = datesIn(value)[0];
        if (!iso || !datesIn(evidence.excerpt).includes(iso) || !requestedDate(doc ?? "", iso, policy.cue!)) { drop("data_nao_comprovada"); continue; }
        final = iso;
      } else {
        if (value.length > (policy.max ?? 1000) || value.length < (policy.min ?? 1) || UNSAFE.test(value) || !containsLiteral(evidence.excerpt, value)) { drop("valor_nao_literal"); continue; }
        if (policy.cue && !cueHolds(doc ?? "", evidence.excerpt, policy.cue)) { drop("sem_evidencia_na_fonte"); continue; }
        if (r.campo === QUANTITY && (numbersOf(value).size === 0 || !/\p{L}{2}/u.test(value) || /r\$|of[íi]cio/i.test(value))) { drop("nao_informado"); continue; }
      }
      const reg = registered.get(r.campo);
      if (reg) {
        const known = numbersOf(reg.value);
        const differs = r.campo === QUANTITY ? [...numbersOf(final)].some((x) => !known.has(x)) : foldExcerpt(final) !== foldExcerpt(reg.value);
        if (differs) divergences.push({ name: r.campo, label: reg.label, documentValue: final, registeredValue: reg.value, excerpt: evidence.excerpt });
        continue;
      }
      proposals.set(r.campo, { name: r.campo, label: field.label, kind: "fato_extraido", value: final, evidence });
      continue;
    }
    // Redação
    if (registered.has(r.campo)) continue;
    if (policy.documentOnly && evidence.origin !== "documento") { drop("sem_evidencia_na_fonte"); continue; }
    if (UNSAFE.test(value) || hasInstructionLikeText(value)) { drop("texto_nao_documental"); continue; }
    if (ACT.test(value) || RESERVED_TOPIC.test(value) || (ACT_PARTICIPLE.test(value) && ACT_OBJECT.test(value))) { drop("ato_ou_decisao"); continue; }
    if (technical ? TECHNICAL_FORBIDDEN.test(value) || PRODUCT_LINE.test(value) : claimsBeyondEvidence(value, evidence.excerpt)) { drop("ato_ou_decisao"); continue; }
    // Forma de entrega é decisão da contratação: a sugestão técnica só a cita quando ela está escrita no documento ou no processo.
    if (technical && !OPTIONS_TO_ASSESS.test(value) && (value.match(DELIVERY_FORM) ?? []).some((form) => !containsLiteral(masked, form) && !containsLiteral(p.facts, form))) { drop("sem_evidencia_na_fonte"); continue; }
    const allowed = numbersOf(p.facts);
    if (divergences.length === 0) for (const x of numbersOf(evidence.excerpt)) allowed.add(x);
    const words = new Set(`${p.facts} ${divergences.length === 0 ? evidence.excerpt : ""}`.toLowerCase().match(NUMBER_WORD) ?? []);
    const prose = /[.!?…]$/.test(value) ? value : `${value}.`;
    const checked = interpretJustificationOutput(JSON.stringify({ paragrafos: [prose], lacunas: [], avisos: [] })).paragraphs
      .map((t) => t.replace(NUMBER_RE, (n) => (allowed.has(normNumber(n)) ? n : `[REVISAR: ${n}]`))
        .replace(NUMBER_WORD, (n: string) => (words.has(n.toLowerCase()) ? n : `[REVISAR: ${n}]`)));
    const text = moveInlineGapsOutOfText(checked).paragraphs.join(" ").trim();
    if (text.length < 40) { drop("texto_nao_documental"); continue; }
    proposals.set(r.campo, { name: r.campo, label: field.label, kind: technical ? "sugestao_tecnica" : "sugestao_redacao", value: text, evidence });
  }

  const contact = doc !== null && pending.has(CONTACT) ? contactOf(doc) : null;
  if (contact && "value" in contact) {
    proposals.set(CONTACT, { name: CONTACT, label: pending.get(CONTACT)!.label, kind: "fato_extraido", value: contact.value, evidence: { origin: "documento", excerpt: contact.excerpt } });
  } else if (contact) mentions.set(CONTACT, contact.mention);

  return {
    proposals: p.pending.flatMap((f) => proposals.get(f.name) ?? []),
    gaps: p.pending.filter((f) => !proposals.has(f.name)).map((f) => ({
      name: f.name, label: f.label, question: rules[f.name]?.question ?? `Informe: ${f.label}.`, mention: mentions.get(f.name) ?? null,
    })),
    divergences, discarded,
  };
}
