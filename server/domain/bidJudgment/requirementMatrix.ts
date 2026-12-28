/**
 * Matriz de requisitos a partir do instrumento convocatório.
 *
 * A extração é determinística: lê cláusulas numeradas, guarda o trecho literal e a página, classifica pelo assunto e aponta o
 * que ficou em dúvida. Ela não interpreta o edital: o que foi extraído nasce "a revisar" e uma pessoa resolve as dúvidas de
 * uma vez, na mesma tela.
 */
import { canonicalDigest } from "../canonicalJson";
import { generalRule, natureAlternatives, rulePlus, withoutIncidentalMention } from "./clauseNature";
import { fold, looksLikeInstruction, parseDecimal } from "./textTools";
import { hasText, isReadable, type Block, type PageText, type Requirement, type RequirementKind, type RequirementMatrix } from "./types";

export const MATRIX_EXTRACTOR_VERSION = "matriz-4";

interface KindRule { readonly kind: RequirementKind; readonly block: Block; readonly title: string; readonly re: RegExp; readonly not?: RegExp; /** Só vale para quem está na situação descrita. */ readonly conditional?: boolean }
/** Plano de recuperação acolhido é prova de quem está em recuperação, não a certidão negativa de falência. */
const RECOVERY_PLAN = /^(?!.*certid).*plano[^.;]{0,60}(acolhid|homologad|aprovad)/;
/** Expressões aplicadas ao texto sem acento e em minúsculas. */
const RULES: readonly KindRule[] = [
  { kind: "ato_constitutivo", block: "A", title: "Ato constitutivo, estatuto ou contrato social", re: /ato constitutivo|contrato social|estatuto (social|em vigor)|requerimento de empresario|inscricao no registro publico/ },
  { kind: "representacao", block: "A", title: "Representação: procuração ou credenciamento", re: /procuracao|carta de credenciamento|poderes (para|de) (representa|formular|praticar)/ },
  { kind: "cnpj", block: "B", title: "Inscrição no CNPJ", re: /(inscricao|cadastro|comprovante)[^.;]{0,60}(cnpj|cadastro nacional d[ae] pessoas? juridicas?)/ },
  { kind: "cnd_federal", block: "B", title: "Regularidade com a Fazenda Federal e a Dívida Ativa da União", re: /fazenda (federal|nacional)|tributos federais|divida ativa da uniao/ },
  { kind: "cnd_estadual", block: "B", title: "Regularidade com a Fazenda Estadual", re: /fazenda[^.;]{0,30}estadual|(tributos|debitos|certidao)[^.;]{0,30}estadua(l|is)/ },
  { kind: "cnd_municipal", block: "B", title: "Regularidade com a Fazenda Municipal", re: /fazenda[^.;]{0,40}municipal|(tributos|debitos|certidao)[^.;]{0,30}municipa(l|is)/ },
  { kind: "crf_fgts", block: "B", title: "Regularidade do FGTS (CRF)", re: /fgts|fundo de garantia/ },
  { kind: "cndt", block: "B", title: "Certidão de débitos trabalhistas (CNDT)", re: /cndt|debitos trabalhistas|justica do trabalho/ },
  { kind: "decl_menor", block: "B", title: "Declaração sobre trabalho de menores", re: /trabalho (de )?(menor|noturno)|art(igo|\.) 7.{0,20}xxxiii|xxxiii do (caput do )?art/ },
  { kind: "atestado", block: "C", title: "Atestado de capacidade técnica", re: /atestados?[^.;]{0,60}(capacidade|aptidao|tecnic)|capacidade tecnic[ao]?-?operacional/ },
  { kind: "acervo", block: "C", title: "Acervo técnico do profissional (CAT)", re: /acervo tecnico|\bcat\b|tecnico-?\s?profissional/ },
  { kind: "registro_profissional", block: "C", title: "Registro ou inscrição na entidade profissional", re: /(registro|inscricao)[^.;]{0,60}(crea|cau\b|cft\b|entidade profissional|conselho)/ },
  { kind: "vinculo_profissional", block: "C", title: "Profissional responsável e forma de vínculo", re: /responsavel tecnico|vinculo[^.;]{0,60}profissional|profissional[^.;]{0,80}(vinculo|quadro)/ },
  { kind: "visita_tecnica", block: "C", title: "Visita técnica ou declaração de conhecimento", re: /visita tecnica|vistoria/ },
  { kind: "indices", block: "D", title: "Índices contábeis", re: /liquidez (geral|corrente)|solvencia geral|endividamento|indices? (contabe|economico|financeir)|\bi?(lg|lc|sg)\b/ },
  { kind: "patrimonio_liquido", block: "D", title: "Patrimônio líquido ou capital mínimo", re: /(patrimonio liquido|capital (social )?)[^.;]{0,40}minimo|patrimonio liquido[^.;]{0,60}(\d+\s*%|por cento)/ },
  { kind: "balanco", block: "D", title: "Balanço patrimonial e demonstrações contábeis", re: /balanco patrimonial|demonstracoes contabeis/ },
  { kind: "falencia", block: "D", title: "Certidão negativa de falência", re: /falencia|recuperacao judicial/, not: RECOVERY_PLAN },
  // Assuntos reconhecidos que só uma pessoa confere.
  { kind: "outro", block: "B", title: "Inscrição no cadastro de contribuintes estadual ou municipal", re: /cadastro de contribuintes/ },
  { kind: "outro", block: "B", title: "Declaração de quem não está obrigado a alguma inscrição ou certidão", re: /nao estej[a-z]+ obrigad[oa]s?[^.;]{0,160}declar/, conditional: true },
  { kind: "outro", block: "D", title: "Plano de recuperação judicial acolhido ou homologado", re: RECOVERY_PLAN, conditional: true },
];

const SECTION_ON = /habilitac|qualificac|documentos? (de|para) habilit|regularidade (fiscal|juridica|trabalhista|social)/;
/** Subtítulos comuns dentro da habilitação; não abrem capítulo novo. */
const SUBSECTION = /habilitac|qualificac|regularidade|capacidade|trabalhista|juridic|economic|financeir|tecnic|declarac|(outros|demais|documentos?|documentacao) ?(documentos|complementar|exigid|geral|gerais)?$/;
const HEADING = /^\s*(?:\d+(?:\.\d+)*\.?\s*)?(?:[-–—]\s*)?(?:d[aoe]s?\s+)?[\p{Lu}\d][\p{Lu}\d\s,./()ºª–—-]{5,}$/u;
/** Cláusula inteira em maiúsculas que já é a exigência ("CERTIDÃO NEGATIVA DE ..."). */
const DOCUMENT_START = /^(certida|certificado|prova de|comprova|balanco|atestado|declaracao de|contrato social|ato constitutivo|registro (ou|na|no)|inscricao|procuracao|indices?|patrimonio)/;
const CLAUSE = /^\s*((?:\d{1,3}\.){1,6}\d{0,3}|\d{1,3}\)|[a-z]\)|[IVXL]{1,6}\s?[-–)])\s*(.*)$/;
const OBLIGATION = /dever[aã]|apresenta|comprova|exig|prova de|certid|declara|atestad|regist/i;
/** Prazo de validade supletivo ("quando não constar validade, 90 dias") não condiciona a exigência. */
const VALIDITY_CONDITION = /\b(quando|caso|se)\b[^.;,]{0,80}(validade|prazo)[^.;]*/g;
const CONDITIONAL = /\bse (for o caso|houver|couber|o|a|os|as|qualquer|algum|for)\b|\bquando\b|\bcaso\b(?! de)|\bconforme o caso\b|\bna hipotese\b|\bdesde que\b|\bpodera ser exigid|\bsalvo\b|\bexceto\b|\b(apenas|somente) (para|no caso|as|os)\b|\b(empresas?|licitantes?|proponentes?|interessad[oa]s?|aquel[ea]s?) que\b[^.;]{0,80}(apresent|obtiver|possu|tiver|nao (atend|alcanc|ating))|\bresultados? (inferior|menor|igual)/;
const WAIVED = /\bnao (sera|serao|e|sao|ha|havera|se)\b[^.;]{0,25}(exig|necessari|obrigat)|\b(fica|ficam|esta|estao)\b[^.;]{0,20}dispensad|\bdispensa(-se|da|do|m)?\b (a |o |de |da |do )?(apresenta|exig|comprova)|\bfacultativ/;
const isConditional = (folded: string): boolean => CONDITIONAL.test(folded.replace(VALIDITY_CONDITION, " "));
const CORRECTION = /onde se le|leia-se|passa(m)? a (vigorar|ter|constar)|fica(m)? (alterad|retificad|incluid|excluid|suprimid|revogad)/;

export interface Clause { readonly id: string; readonly page: number; readonly documentId: string; readonly text: string; readonly section: string; readonly inScope: boolean; /** Capítulo em que só o rótulo do envelope fala em habilitação. */ readonly envelope?: boolean }

/**
 * Cláusulas numeradas com o texto até a próxima, atravessando quebra de linha e de página. A seção de habilitação vale pelo
 * NÚMERO do capítulo (16.x), não pelo último título lido: subtítulo não tira cláusula do escopo.
 */
export function readClauses(pages: readonly PageText[]): Clause[] {
  const out: { id: string; page: number; documentId: string; text: string; section: string; inScope: boolean; envelope?: boolean }[] = [];
  let section = "", inSection = false, root: string | null = null, parent = "", doc = "", envelope = false;
  const titled = new Set(pages.filter((p) => hasText(p) && p.text.split(/\r?\n/).some((l) => /^\d+\.?\s+(d[aeo]s? )?(documentos (de|para) )?habilitacao$/.test(fold(l.replace(/[#*\\]/g, ""))))).map((p) => p.documentId));
  const top = (id: string) => id.split(".")[0];
  for (const p of pages.filter(hasText)) {
    if (p.documentId !== doc) { doc = p.documentId; section = ""; inSection = false; root = null; parent = ""; envelope = false; }
    for (const rawLine of p.text.split(/\r?\n/)) {
      // Edital elaborado aqui chega em Markdown: tira só a marcação, nunca o texto.
      const line = rawLine.replace(/^[#>\s]+/, "").replace(/^[-*+]\s+(?=\S)/, "").replace(/^["“”«]+(?=\d)/, "").replace(/\*\*|__/g, "").replace(/\\(?=[.()\-])/g, "").trim();
      if (!line || /^-*\s*\d+\s*(?:of|de)\s*\d+\s*-*$/i.test(line)) continue;
      const m = CLAUSE.exec(line), headingText = m ? m[2] : line, f = fold(headingText);
      const numericId = m && /^\d+(\.\d+)*\.?$/.test(m[1].trim()) ? m[1].trim().replace(/\.$/, "") : null;
      const isDocument = numericId !== null && numericId.includes(".") && DOCUMENT_START.test(f) && RULES.some((r) => r.re.test(f));
      if (headingText.length <= 120 && HEADING.test(headingText) && !/[.;:]$/.test(headingText) && !isDocument) {
        section = headingText;
        if (/^anexo\b/.test(f)) { inSection = false; root = null; }
        else if (numericId) { if (SECTION_ON.test(f)) { inSection = true; root ??= top(numericId); if (top(numericId) !== root) root = top(numericId); } else if (root === null || top(numericId) !== root) { inSection = false; root = null; } parent = numericId; envelope = false; }
        // Rótulo a escrever no envelope não abre a habilitação quando o edital tem capítulo próprio para ela.
        else if (/envelope/.test(f) && titled.has(p.documentId)) envelope = true;
        else if (SECTION_ON.test(f)) inSection = true;
        else if (!SUBSECTION.test(f) && root === null) inSection = false;
        else if (!SUBSECTION.test(f)) section = `?${headingText}`;
        continue;
      }
      if (m) {
        const own = m[1].replace(/[\s.)–-]+$/, ""), numeric = numericId !== null, id = numeric ? own : `${parent}${parent ? " " : ""}${own}`.trim();
        if (numeric) {
          // Título sem número que não é de habilitação: encerra se a numeração mudou de capítulo ou recomeçou.
          const unsure = section.startsWith("?"); if (unsure) section = section.slice(1);
          if (inSection && root === null) root = top(own);
          else if (root !== null && (top(own) !== root || (unsure && compareIds(own, parent) <= 0))) { inSection = false; root = null; }
          parent = own;
        }
        out.push({ id, page: p.page, documentId: p.documentId, text: m[2].trim(), section, inScope: inSection, ...(envelope && !inSection ? { envelope } : {}) });
      } else {
        const last = out[out.length - 1];
        if (last && last.documentId === p.documentId && last.text.length < 1900) { last.text = `${last.text} ${line}`.trim(); }
      }
    }
  }
  return out;
}
const compareIds = (a: string, b: string): number => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? -1) - (y[i] ?? -1); if (d) return d; } return 0; };

/** Lote só quando a frase diz a quem a exigência se aplica; remissão ("observado o item 8.1 deste edital") não é lote. */
const DIVISION = "(lotes?|item|itens|grupos?)\\s*(?:n[ºo°.]*\\s*)?(\\d{1,3}(?![\\d.]*\\.\\d)(?:\\s*(?:,|e|a)\\s*\\d{1,3}(?!\\.?\\d))*)(?!\\.?\\d)";
const LOT = new RegExp(`(?:^|\\b(?:para|no|nos|ao|aos|do|dos|pelo|pelos|participantes? d[oe]s?|exclusiv[oa]s? d[oe]s?)\\s+(?:os?\\s+)?)${DIVISION}(?!\\s*(?:,\\s*)?(?:d[eo]ste|d[eo]|da|do sicaf|acima|anterior|abaixo|seguinte)\\b)`, "iu");
const ANY_DIVISION = new RegExp(`\\b${DIVISION}`, "iu");

const UNIT = "metros?\\s+quadrados?|metros?\\s+c[úu]bicos?|quil[ôo]metros?|m²|m2|m³|m3|km|kg|toneladas?|t|metros?|unidades?|un|und|horas?|h|meses|litros?|postos?|servi[çc]os?";
export const QUANTITY_RE = new RegExp(`(?<![\\d.,/])(\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d+(?:,\\d+)?)\\s*(?:\\([^)]{1,60}\\)\\s*)?(${UNIT})(?![\\p{L}\\d²³])`, "giu");
export const normalizeUnit = (u: string): string => {
  const f = fold(u.replace("²", "2").replace("³", "3"));
  if (/^metros? quadrad/.test(f)) return "m2"; if (/^metros? cubic/.test(f)) return "m3"; if (/^quilometro/.test(f)) return "km";
  const map: Record<string, string> = { metro: "m", metros: "m", unidade: "un", unidades: "un", und: "un", hora: "h", horas: "h", tonelada: "t", toneladas: "t", litro: "l", litros: "l", lt: "l", posto: "posto", postos: "posto", servico: "serv", servicos: "serv", quilo: "kg", quilograma: "kg", cx: "caixa", pct: "pacote" };
  return map[f] ?? f;
};

/** A certidão não traz prazo próprio: "não constando validade", "na falta desta", "que não apresentarem prazo". */
const ABSENT = "(?:nao|sem) (?:const|contiver|contenha|conter|contend|houver|haver|havend|tiver|tenh|tendo|trouxer|trag|trazend|apresent|mencion|express|indic|estabelec|fix|possu|inform|estiver|consign|dispus|dispon)[a-z]*", TERM = "(?:prazo|validade|vigencia)";
const NO_OWN_TERM = new RegExp(`\\b${ABSENT}[^.;,]{0,40}\\b${TERM}|\\b${TERM}[^.;]{0,40}\\b${ABSENT}|\\b(?:nao|sem) ${TERM}|\\bna (?:falta|ausencia)\\b[^.;]{0,30}(?:${TERM}|dest[ae]|dess[ae])|omiss[ao][^.;]{0,30}${TERM}|${TERM}[^.;]{0,30}omiss`);
/** Só estas formas dizem, sem dúvida, que o prazo é limite de emissão. */
const AGE_FORM = /\bultimos\b|no maximo|maxim[ao]|nao superior|anteceder|antecedem|antecedencia|anteriores|\bantes\b|\bate\b \d|ha menos de/;
const ISSUE_WORD = /expedi|emiti|emissao|emissoes|datad|antecede|anterior/;
/**
 * Prazo da cláusula: limite de emissão ("expedida nos últimos 90 dias", vale sempre) ou validade supletiva ("não constando
 * prazo, 90 dias"). Só escolhe quando a frase traz um sentido; nos demais casos registra a dúvida para uma pessoa decidir.
 */
function readTerm(f: string, params: Requirement["params"], ambiguities: string[]): void {
  const days = [...new Set([...f.matchAll(/(?<![\d.,])(\d{1,3})\s*(?:\([^)]*\)\s*)?dias(?! uteis)/g)].map((m) => Number(m[1])).filter((d) => d >= 1 && d <= 730))], supplementary = NO_OWN_TERM.test(f), issue = ISSUE_WORD.test(f);
  if (days.length > 1) { ambiguities.push(`Há mais de um prazo na cláusula (${days.slice(0, 4).join(", ")} dias): informe o limite de emissão e a validade supletiva.`); return; }
  if (!days.length) { if (issue && /\b(dias|mes|meses)\b/.test(f)) ambiguities.push("A cláusula fala em prazo de emissão que não foi lido: informe o número de dias."); return; }
  if (supplementary) {
    params.defaultValidityDays = days[0];
    if (/nao (sera|serao)[^.;]{0,30}(aceit|admitid)|vedad|\bmenor\b/.test(f)) ambiguities.push(`Confira se ${days[0]} dias é limite de emissão ou só validade de certidão sem prazo.`);
  } else if (issue && AGE_FORM.test(f) && !/validade|valida|vigencia|assinalad|\bou\b[^.;]{0,40}\bprazo/.test(f)) params.maxAgeDays = days[0];
  else {
    if (issue) params.maxAgeDays = days[0]; else params.defaultValidityDays = days[0];
    ambiguities.push(`Confira o sentido de ${days[0]} dias: limite de emissão ou validade de certidão sem prazo próprio.`);
  }
}

function paramsOf(kind: RequirementKind, textValue: string): { params: Requirement["params"]; ambiguities: string[] } {
  const f = fold(textValue); const params: Requirement["params"] = {}; const ambiguities: string[] = [];
  if (kind === "atestado") {
    const qs = [...textValue.matchAll(QUANTITY_RE)];
    if (qs.length === 1) { params.minQuantity = parseDecimal(qs[0][1]) ?? undefined; params.unit = normalizeUnit(qs[0][2]); }
    else if (qs.length > 1) ambiguities.push(`Há ${qs.length} quantidades nesta cláusula: informe qual é o mínimo exigido.`);
    if (/(nao|vedad)[^.;]{0,40}(somatorio|soma\b|somar)|vedad[ao][^.;]{0,40}soma/.test(f)) params.sumAllowed = false;
    else if (/somatorio|soma de atestados|poderao ser somados/.test(f)) params.sumAllowed = true;
    else if (params.minQuantity) ambiguities.push("O texto não diz se atestados podem ser somados.");
    if (/\d+\s*%|por cento/.test(f) && !params.minQuantity) ambiguities.push("O mínimo está em percentual: informe a quantidade correspondente.");
  }
  if (kind === "indices") { const r = readIndexLimits(f); if (r.limits.length) params.indexLimits = r.limits; ambiguities.push(...r.ambiguities); }
  if (kind === "patrimonio_liquido") {
    const found = [...new Set([...f.matchAll(/(\d+(?:,\d+)?)\s*(?:%|por cento)/g)].map((m) => parseDecimal(m[1])).filter((v): v is string => v !== null))];
    if (/(valor|total|preco)[^.;]{0,20} (da|de sua|da sua) proposta|valor do lance/.test(f)) ambiguities.push("O percentual é sobre a proposta, não sobre o valor estimado: a conta precisa ser feita por uma pessoa.");
    else if (found.length > 1) ambiguities.push(`Há mais de um percentual nesta cláusula (${found.slice(0, 4).join(", ")}): informe qual é o mínimo.`);
    else if (found.length) params.minPercentOfEstimate = found[0]; else ambiguities.push("O percentual mínimo não foi identificado no texto.");
  }
  if (["cnd_federal", "cnd_estadual", "cnd_municipal", "crf_fgts", "cndt", "falencia"].includes(kind)) readTerm(f, params, ambiguities);
  return { params, ambiguities };
}

type IndexLimit = NonNullable<Requirement["params"]["indexLimits"]>[number];
const INDEX_NAMES: readonly [IndexLimit["index"], string][] = [["LG", "liquidez geral|\\blg\\b|\\bilg\\b"], ["SG", "solvencia geral|\\bsg\\b|\\bisg\\b"], ["LC", "liquidez corrente|\\blc\\b|\\bilc\\b"], ["EG", "endividamento(?: geral| total)?|\\beg\\b|\\bge\\b|\\biet\\b"]];
/** Lê "LG e SG iguais ou superiores a 1,0; LC maior que 1,5; endividamento até 0,5" como um limite por índice. */
export function readIndexLimits(f: string): { limits: IndexLimit[]; ambiguities: string[] } {
  const ambiguities: string[] = [], limits: IndexLimit[] = [], names: { at: number; index: IndexLimit["index"] }[] = [];
  for (const [index, re] of INDEX_NAMES) for (const m of f.matchAll(new RegExp(re, "g"))) names.push({ at: m.index, index });
  names.sort((a, b) => a.at - b.at);
  const values = [...f.matchAll(/(nao\s+)?(iguais ou |igual ou )?(maior(?:es)?|superior(?:es)?|minim[oa]s?|acima|menor(?:es)?|inferior(?:es)?|maxim[oa]s?|ate|abaixo|>=|<=|≥|≤|>|<|=)(\s*(?:ou|e\/ou)\s+igua(?:l|is))?[^\d;.]{0,30}(\d{1,2}(?:[.,]\d{1,4})?)(?!\s*%|[\d/])/g)];
  let from = 0;
  for (const [k, m] of values.entries()) {
    const word = m[3], down = /menor|inferior|maxim|ate|abaixo|<|≤/.test(word), read: IndexLimit["op"] = down !== !!m[1] ? "max" : "min", value = parseDecimal(m[5].replace(/^(\d+)\.(\d{1,4})$/, "$1,$2")); if (!value) continue;
    const inclusive = !!m[1] || !!m[2] || !!m[4] || /minim|maxim|ate|>=|<=|≥|≤|=/.test(word);
    let mine = names.filter((n) => n.at >= from && n.at < m.index).map((n) => n.index);
    if (!mine.length && values.length === 1) mine = names.map((n) => n.index);
    from = m.index + m[0].length;
    if (!mine.length) { ambiguities.push(`O limite ${m[5]} não diz a que índice se refere (${k + 1}º valor da cláusula).`); continue; }
    for (const index of new Set(mine)) {
      let op = read, strict = !inclusive;
      // "Resultado inferior ou igual a 1 deverá comprovar patrimônio" descreve quem NÃO atende: o limite é o contrário.
      if (index === "EG" ? read === "min" : read === "max") {
        op = read === "min" ? "max" : "min"; strict = inclusive;
        ambiguities.push(`O texto descreve quem não atende (${index} ${read === "min" ? "acima" : "abaixo"} de ${m[5]}). O limite foi gravado ao contrário: confira o sentido.`);
      }
      if (limits.some((l) => l.index === index && (l.op !== op || l.value !== value || l.strict !== strict))) ambiguities.push(`Há mais de um limite para ${index}: informe qual vale.`);
      else if (!limits.some((l) => l.index === index)) limits.push({ index, op, value, strict });
    }
  }
  if (!values.length) ambiguities.push("O limite dos índices não foi identificado no texto.");
  const loose = [...new Set(names.map((n) => n.index))].filter((n) => !limits.some((l) => l.index === n)); if (values.length && loose.length) ambiguities.push(`Sem limite identificado para: ${loose.join(", ")}.`);
  if (/capital de giro|rentabilidade|imobilizacao|liquidez (seca|imediata)|fator de insolvencia/.test(f)) ambiguities.push("A cláusula cita índice que o cálculo automático não cobre: confira por fora.");
  return { limits, ambiguities };
}

type Found = Omit<Requirement, "key"> & { acceptance?: boolean };
type Correction = RequirementMatrix["corrections"][number];
const INSTRUCTION = "O trecho contém texto que parece uma instrução para sistemas: confira o original.";

/** Trechos de uma retificação, na ordem do documento. */
interface Chunk { readonly page: number; excerpt: string; readonly ocr: boolean; /** Linhas originais: maiúscula no começo pode ser outra determinação. */ readonly lines: string[] }
function rectificationChunks(pages: readonly PageText[], documentId: string): Chunk[] {
  const out: Chunk[] = [];
  for (const p of pages.filter((x) => x.documentId === documentId && hasText(x))) {
    let open = false;
    for (const raw of p.text.split(/\r?\n/)) {
      const line = raw.replace(/^[#>\s]+/, "").replace(/\*\*|__/g, "").replace(/^["“”«]+(?=\d)/, "").trim(); if (!line) continue;
      const last = out[out.length - 1];
      if (!open || CLAUSE.test(line) || HEADING.test(line) || CORRECTION.test(fold(line)) || last.excerpt.length + line.length > 590) out.push({ page: p.page, excerpt: line, ocr: p.state === "ocr", lines: [line] }); else { last.excerpt += ` ${line}`; last.lines.push(line); }
      open = true;
    }
  }
  return out;
}
const clip = (documentId: string, x: { page: number; excerpt: string }, more: Partial<Correction> = {}): Correction => ({ documentId, page: x.page, excerpt: x.excerpt.slice(0, 600), ...more });
const TOO_MANY = "A retificação tem mais trechos do que cabem aqui: leia o documento inteiro.";
/** Edital consolidado que substitui o anterior: só interessa o trecho que ainda fala em correção. */
const consolidatedCorrections = (pages: readonly PageText[], rectifiers: ReadonlySet<string>): Correction[] => {
  const all = [...rectifiers].flatMap((id) => rectificationChunks(pages, id).filter((x) => CORRECTION.test(fold(x.excerpt))).map((x) => clip(id, x)));
  return all.length <= 199 ? all : [...all.slice(0, 199), { ...all[199], excerpt: TOO_MANY }];
};

const parentOf = (id: string): string => id.replace(/[. ][^. ]*$/, "");
/** Item reescrito pela retificação sem repetir o título do capítulo continua no capítulo em que está no edital. */
function scopeRectified(clauses: Clause[], rectifiers: ReadonlySet<string>): Clause[] {
  const scoped = new Map(clauses.filter((c) => c.inScope && !rectifiers.has(c.documentId)).map((c) => [c.id, c])), siblings = new Map([...scoped.values()].filter((c) => /[. ]/.test(c.id)).map((c) => [parentOf(c.id), c]));
  return clauses.map((c) => { const o = rectifiers.has(c.documentId) && !c.inScope ? scoped.get(c.id) ?? siblings.get(parentOf(c.id)) : undefined; return o ? { ...c, inScope: true, section: o.section } : c; });
}

/** Alcance dos trechos: sem assunto, itens determinados, assunto alheio à habilitação ou alcance desconhecido. */
type Reach = { readonly reach: "nenhum" | "fora" | "geral" } | { readonly reach: "item"; readonly clauses: readonly string[] };
const CHANGE = /onde se le|leia-se|altera|retifica|substitu|inclui|exclui|incluid|excluid|suprim|revog|acresc|nova redacao|passa(m)? a|fica(m)? /;
const WIDE = /\b(demais|tod[oa]s?|onde couber|qualquer|anexos?|termo de referencia|minuta|projeto|planilhas?|cronograma|lotes?)\b/;
const CITED = /\b(?:sub)?(?:ite(?:m|ns)|clausulas?|alineas?)\s+(?:n[o.]*\s*)?(\d{1,3}(?:\.\d{1,3})*)/g;
/** "16.4 a 16.6", "16.4-16.6": o que está no meio não é citado. "Itens 16 e 17": número solto que não dá para ligar com segurança. */
const RANGE = /\d\s*(?:-|–|—|\ba\b|\bao\b|\bate\b)\s*(?:o\s+)?(?:(?:sub)?item\s+)?\d{1,3}\.\d{1,2}(?!\d)|\bitens\s+\d{1,3}\s*(?:,|e|a|ate|\/|;)\s*\d{1,3}(?![.\d])/;
/** Lista fechada de itens: "no item 16.7", "nos itens 16.7, 16.8 e 16.12", "o item 16.7, bem como o 16.12". */
const ITEM_LIST = /(?:(?:sub)?(?:item|itens)|clausulas?)\s+(?:n[o.]*\s*)?\d{1,3}(?:\.\d{1,3})*(?:(?:\s*(?:,|;|\/|\be\b|bem como))+\s*(?:(?:o|os|no|nos|do|dos)\s+)?(?:(?:sub)?(?:item|itens)\s+)?\d{1,3}(?:\.\d{1,3})+)*/;
/** Palavras que levam a mudança para além dos itens escritos. */
const BEYOND = /\bseguintes\b|\bseguinte\b(?! redacao)|\binclusive\b|bem como|\bidem\b|\b[a-z]{3,}(ando|endo|indo)(-se)?\b|\banexos?\b|\btr\b|termo de referencia|\bminuta\b|\bprojeto basico\b|em diante|\bss\b|\banterior(es)?\b|posterior|subsequent|precedent|\bdemais\b|capitul|\bsec(ao|oes)\b|\btod[oa]s\b|ate o final|alineas?\b|tambem|\bainda\b|dispens|\bmesm[oa]s?\b|aplica-se|aplicando|aplica(m)?\b|estend|igualmente|em conjunto|\bdois\b|\btres\b/g;
/** Palavras que podem mudar a habilitação, mesmo sem assunto reconhecido pelas regras. */
const TOUCHES = /habilit|document|certid|certific|atestad|alvar|licenc|autorizac|registro|declarac|comprov|quantitativ|m²|\bm2\b|balanc|indices?\b|patrimon|exig|qualifica|consorci|cooperativ|microempres|\bepp\b|sessao|abertura|estimad|vigilancia|anvisa/;
const ORDERS = /dever|exig|apresent|altera|exclu|inclu|acresc|suprim|revog|substitu|retific|passa|fica|sera\b|serao\b|deixa|prazo|validade|emiti|expedi|certid|atestad|alvar|licenc|document|\bdias?\b|\bmes(es)?\b|minim|maxim|onde se le|leia-se/;
const TITLE_WORD = /^(primeir[oa]|segund[oa]|terceir[oa]|quart[oa]|quint[oa]|termo|aviso|errata|retificacao|adendo|esclarecimento|de|do|da|dos|das|ao|a|o|e|n|no|edital|pregao|concorrencia|dispensa|credenciamento|chamamento|chamada|publico|publica|eletronic[oa]|presencial|processo|administrativo|licitatorio|licitacao|srp|registro|precos|para|[ivx]+|[\d/.-]+[oa]?)$/;
const REMAIN = /^(permanecem|ficam|continuam|mantem-se)?\s*(inalterad[oa]s|ratificad[oa]s|mantid[oa]s)?\s*(tod[oa]s )?([ao]s )?(demais )?(clausulas|itens|disposicoes|condicoes|termos|informacoes)?( e (clausulas|itens|disposicoes|condicoes|termos))?( (do|deste|constantes do|previstas no|contidas no) (referido )?edital)?\s*(permanecem|ficam|continuam)?\s*(inalterad[oa]s|ratificad[oa]s|mantid[oa]s)?\.?$/;
/** Trecho que não muda nada: título, cabeçalho do órgão, data e ratificação. Só formas fechadas; fora delas, o alcance é avaliado. */
function neutralChunk(text: string, f: string): boolean {
  if (/^["“]?(onde se le|leia-se)\s*:?$/.test(f)) return true;
  if (f.split(/[\s,:]+/).filter(Boolean).every((w) => TITLE_WORD.test(w.replace(/[.º°]+$/, "") || "n"))) return true;
  if (/\b(inalterad|ratificad|mantid)[oa]s\b/.test(f) && REMAIN.test(f)) return true;
  if (HEADING.test(text) && /^\d+(\.\d+)*\.?\s+d[aeo]s? [a-z ]{3,60}$/.test(f) && !ORDERS.test(f)) return true;
  if (TOUCHES.test(f.replace(/\b(abertura|sessao)\b/g, "")) || /\b(altera|passa|fica|inclu|exclu|suprim|revog|adia|prorrog|sera|serao)/.test(f)) return false;
  if (/^[^.;:]{3,60}, \d{1,2}o? de [a-z]+ de \d{4}\.?$/.test(f)) return true;
  if (/^[^.;:\d]{0,120}\b(torna(m)? public[oa]|comunica|informa)\b( aos interessados)?( que)?,?( [oa])?( presente| seguinte)? (retificacao|errata)((,|:)|( (n[o.]*|ao?|do|da|no|edital|pregao|concorrencia|dispensa|credenciamento|eletronic[oa]|presencial|\d+(\/\d+)?|conforme segue|como segue|abaixo|a seguir|nos termos (abaixo|seguintes)|para conhecimento dos interessados)))*[:.]?$/.test(f)) return true;
  // Nome do órgão: toda palavra com inicial maiúscula, fora as de ligação. Frase com verbo não passa.
  return f.length <= 80 && /^(prefeitura|municipio|camara|estado|secretaria)\b[^.;:\d]*$/.test(f) && text.trim().split(/[\s,/–-]+/).every((w) => !w || /^["“]?\p{Lu}/u.test(w) || /^(d[aeo]s?|e)$/.test(w));
}
/** Determinações além da primeira dentro do trecho: depois de ponto final ou ponto e vírgula, em alínea, marcador ou linha nova com maiúscula. */
const NEW_LINE = /^["“]?(\p{Lu}|[a-z]\)|[-•–*]|\d+[.)])/u;
const laterOrders = (chunk: Chunk, own: boolean): string[] => chunk.lines.flatMap((l, i) => (i ? l : l.replace(/^(\d{1,3}\.?)+\s+|^[a-z\d]{1,2}[.)]\s+/, "")).split(own ? /(?<=;)\s+|(?<=\.)\s+(?=["“]?(?:\p{Lu}|[a-z]\)|[-•–*]))/u : /(?<=[.;])\s+/u)
  // Linha curta antes desta: não é quebra de linha do mesmo período, é outra frase.
  .filter((x, k) => k > 0 || (i > 0 && (NEW_LINE.test(x) || chunk.lines[i - 1].length < 60)))).map(fold).filter((x) => !own || ORDERS.test(x) || TOUCHES.test(x));
/** Forma conhecida de errata: começa pelos itens que muda e não vai além deles. */
function closedForm(f: string): boolean {
  const m = ITEM_LIST.exec(f); if (!m || m.index > 60 || /\d/.test(f.slice(0, m.index).replace(/^\W*\d{1,2}[.)-]/, "")) || TOUCHES.test(f.slice(0, m.index))) return false;
  return !(f.slice(m.index + m[0].length).replace(/edital anterior/g, " ").match(BEYOND));
}

/**
 * Retificação parcial: o item reescrito toma o lugar do anterior, o item citado fica com a dúvida apontada e o resto da matriz
 * segue como estava. Trecho cujo alcance não dá para dizer com segurança é "geral" e segura a matriz inteira até alguém ler.
 */
function applyRectification(pages: readonly PageText[], clauses: readonly Clause[], rectifiers: ReadonlySet<string>, found: Found[]): Correction[] {
  const out: Correction[] = [], base = clauses.filter((c) => !rectifiers.has(c.documentId)), known = new Set(base.map((c) => c.id)), scoped = new Set(base.filter((c) => c.inScope).map((c) => c.id));
  for (const id of rectifiers) {
    const made = new Set(found.filter((r) => r.documentId === id).map((r) => r.clause)), earlier = found.filter((r) => r.documentId !== id && (!rectifiers.has(r.documentId) || [...rectifiers].indexOf(r.documentId) < [...rectifiers].indexOf(id)));
    for (const n of found.filter((r) => r.documentId === id)) {
      const same = earlier.filter((o) => found.includes(o) && o.clause === n.clause && o.kind === n.kind && (o.kind !== "outro" || made.has(o.clause)));
      if (same.some((o) => fold(o.excerpt) === fold(n.excerpt))) { found.splice(found.indexOf(n), 1); continue; }
      if (same.length) {
        n.ambiguities.unshift(`A retificação trocou o texto deste item. Antes: “${same[0].excerpt.slice(0, 200)}”`);
        // Fica no lugar do anterior, para a ordem do edital não mudar.
        found.splice(found.indexOf(n), 1); found.splice(found.indexOf(same[0]), 1, n); for (const o of same.slice(1)) found.splice(found.indexOf(o), 1);
      } else {
        const twin = n.kind === "outro" ? undefined : earlier.find((o) => found.includes(o) && o.kind === n.kind && o.clause !== n.clause);
        n.ambiguities.unshift(twin ? `Trazida pela retificação, sobre o mesmo assunto do item ${twin.clause}: confirme se as duas valem.` : "Trazida pela retificação: confirme que é exigência nova.");
      }
    }
    // O item foi reescrito, mas este assunto não aparece mais no texto novo: uma pessoa confirma se saiu.
    for (const o of earlier) if (found.includes(o) && made.has(o.clause) && !found.some((n) => n.documentId === id && n.clause === o.clause && n.kind === o.kind) && !clauses.some((c) => c.documentId === id && c.id === o.clause && fold(c.text) === fold(o.excerpt))) o.ambiguities.unshift("A retificação reescreveu este item e o texto novo não traz este assunto: confirme se ainda vale.");
    let last: Reach = { reach: "geral" }, lastOwn: string | null = null, /** Forma que continua o trecho anterior: "No item 16.7:" e, depois, "Onde se lê" e "Leia-se". */ expects: RegExp | null = null;
    const under = (x: string, clause: string) => clause === x || clause.startsWith(`${x}.`) || clause.startsWith(`${x} `), original = (x: string) => fold(base.filter((c) => under(x, c.id)).map((c) => c.text).join(" "));
    const locate = (ids: readonly string[]): Reach => {
      const hit = ids.filter((x) => made.has(x) || [...scoped].some((c) => under(x, c)));
      if (ids.some((x) => !hit.includes(x) && !known.has(x))) return { reach: "geral" };
      // Item da habilitação sem exigência própria (texto de abertura, regra geral) alcança outras: não dá para dizer quais.
      return hit.some((x) => !found.some((q) => under(x, q.clause))) ? { reach: "geral" } : hit.length ? { reach: "item", clauses: hit } : { reach: "fora" };
    };
    /** O alcance só vale se nada mais no trecho puder mudar outra exigência. */
    const guard = (reach: Reach, chunk: Chunk, f: string, own: string | null): Reach => {
      if (reach.reach === "nenhum" || reach.reach === "geral") return reach;
      const kept = own ? original(own) : "", later = laterOrders(chunk, !!own).filter((x) => !kept.includes(x.replace(/[.;]$/, "")));
      if (chunk.ocr || later.length || (own && (f.match(BEYOND) ?? []).some((x) => !kept.includes(x)))) return { reach: "geral" };
      const subjects = RULES.filter((q) => q.re.test(f) && !(q.not && q.not.test(f))).map((q) => q.kind);
      if (reach.reach === "fora") return subjects.length || TOUCHES.test(f) ? { reach: "geral" } : reach;
      const hits = "clauses" in reach ? reach.clauses : [], mine = new Set(found.filter((q) => hits.some((x) => under(x, q.clause))).map((q) => q.kind)); return subjects.every((k) => mine.has(k)) ? reach : { reach: "geral" };
    };
    // Página sem leitura pode trazer qualquer mudança.
    for (const p of pages.filter((x) => x.documentId === id && !isReadable(x.state)).slice(0, 20)) out.push({ documentId: id, page: p.page, excerpt: "Página da retificação sem leitura: abra o original e veja o que ela muda.", reach: "geral" });
    for (const chunk of rectificationChunks(pages, id)) {
      const f = fold(chunk.excerpt), m = CLAUSE.exec(chunk.excerpt), own = m && /^\d+(\.\d+)+\.?$/.test(m[1].trim()) ? m[1].trim().replace(/\.$/, "") : null, cited = [...f.matchAll(CITED)].map((x) => x[1]);
      // Todo número de item que aparece no trecho conta como citado, qualquer que seja a pontuação da lista.
      const loose = [...f.matchAll(/(?<![\d.,])\d{1,3}(?:\.\d{1,3})+(?!\d|[.,]\d)/g)].map((x) => x[0]).filter((x) => !/^\d{1,3}(\.\d{3})+$/.test(x) || known.has(x)), ids = [...new Set([...cited, ...loose])];
      const pair = expects?.test(f) ?? false; let reach: Reach;
      if (neutralChunk(chunk.excerpt, f)) reach = { reach: "nenhum" };
      else if (own && !CORRECTION.test(f)) reach = guard(locate([...new Set([own, ...ids])]), chunk, f, own);
      else if (cited.length && (CHANGE.test(f) || (f.length <= 80 && f.endsWith(":")))) reach = WIDE.test(f) || RANGE.test(f) || !closedForm(f) ? { reach: "geral" } : guard(locate(ids), chunk, f, null);
      else if (pair && !WIDE.test(f)) reach = guard(last, chunk, f, null);
      else if (lastOwn && m && /^[a-z]\)/.test(m[1]) && scoped.has(`${lastOwn} ${m[1][0]}`)) reach = guard(last, chunk, f, `${lastOwn} ${m[1][0]}`);
      else reach = { reach: "geral" };
      if (reach.reach !== "nenhum") last = reach; if (own && !CORRECTION.test(f)) lastOwn = own; else if (!m || !/^[a-z]\)/.test(m[1])) lastOwn = null;
      expects = /^["“]?onde se le\b(?!.*leia-se)/.test(f) ? /^["“]?leia-se\b/ : cited.length && f.endsWith(":") ? /^["“]?onde se le\b/ : /^["“]?(onde se le|leia-se)\s*:?$/.test(f) ? expects : null;
      if (chunk.excerpt.length < 6) continue;
      if (out.length < 199) out.push(clip(id, chunk, reach.reach === "item" ? { reach: "item", clauses: [...new Set(reach.clauses)].slice(0, 20) } : { reach: reach.reach }));
      else if (out.length === 199) out.push({ ...clip(id, chunk), excerpt: TOO_MANY, reach: "geral" });
    }
  }
  for (const r of found) for (const c of out) if (reaches(c, r)) r.ambiguities.push(correctionNote(c));
  return out;
}
/** O trecho altera esta exigência? Texto já reescrito pela própria retificação traz o aviso de troca. */
const reaches = (c: Correction, r: Pick<Requirement, "documentId" | "clause">): boolean => c.reach === "item" && r.documentId !== c.documentId && (c.clauses ?? []).some((x) => r.clause === x || r.clause.startsWith(`${x}.`) || r.clause.startsWith(`${x} `));
const correctionNote = (c: Correction): string => `A retificação altera este item: “${c.excerpt.slice(0, 220)}”. Ajuste o que mudou.`;

export function extractMatrix(pages: readonly PageText[], sources: RequirementMatrix["sources"]): RequirementMatrix {
  const found: Found[] = [], skipped: RequirementMatrix["skipped"] = [];
  // O primeiro documento vigente é o edital de base, ainda que tenha chegado como retificação consolidada.
  // Os demais só complementam, qualquer que seja o tipo escolhido no envio: valem como retificação.
  const main = sources.find((x) => x.role === "instrumento") ?? sources[0], rectifiers = new Set(sources.filter((x) => x !== main).map((x) => x.documentId));
  // Retificação avulsa (o edital original continua valendo): todo trecho é mostrado, porque nenhum é aplicado sozinho.
  const standalone = rectifiers.size > 0;
  const clauses = standalone ? scopeRectified(readClauses(pages), rectifiers) : readClauses(pages);
  const anyScope = clauses.some((c) => c.inScope), byNature = natureAlternatives(clauses);
  const skip = (c: Clause, reason: RequirementMatrix["skipped"][number]["reason"]) => { if (skipped.length < 200) skipped.push({ documentId: c.documentId, clause: c.id.slice(0, 40), page: c.page, excerpt: c.text.slice(0, 600), reason }); };
  for (const c of clauses) {
    if (c.text.length < 12) continue;
    const f = fold(c.text), correction = rectifiers.has(c.documentId) && CORRECTION.test(f);
    if (correction) continue;
    const merged = byNature.get(c); if (merged === "parte") continue;
    if (merged && merged !== "exigencia") {
      const rule = RULES.find((r) => r.kind === "ato_constitutivo")!;
      found.push({ kind: rule.kind, block: rule.block, title: "Ato constitutivo, conforme a natureza do licitante", excerpt: merged.slice(0, 2000), documentId: c.documentId, clause: c.id.slice(0, 40), page: c.page, phase: "habilitacao", lot: "", applicability: "aplicavel", ambiguities: looksLikeInstruction(merged) ? [INSTRUCTION] : [], params: {}, origin: "extraido" });
      continue;
    }
    const rules = RULES.filter((r) => r.re.test(r.kind === "ato_constitutivo" ? withoutIncidentalMention(f) : f) && !(r.not && r.not.test(f)));
    if (anyScope && !c.inScope) { if ((rules.length || c.envelope) && OBLIGATION.test(c.text)) skip(c, "fora_da_secao"); continue; }
    const general = generalRule(f, rules.length > 0);
    if (general === "regra") { if (c.inScope) skip(c, "regra_geral"); continue; }
    if (rules.length === 0 && !(c.inScope && (merged || OBLIGATION.test(c.text) || rulePlus(f)))) { if (c.inScope) skip(c, "sem_obrigacao"); continue; }
    // Cláusula-título ("documentação relativa à regularidade fiscal:") só introduz as alíneas.
    if (/:\s*$/.test(c.text) && c.text.length < 220) continue;
    const picked: readonly KindRule[] = rules.length ? rules : [{ kind: "outro", block: blockOfSection(c.section), title: c.text.slice(0, 120), re: /./ }];
    const lot = LOT.exec(c.text), waived = WAIVED.test(f), textConditional = waived || isConditional(f);
    const vague = /regularidade[^.;]{0,20} fiscal|fazendas?\b/.test(f) && picked.some((r) => r.kind === "crf_fgts" || r.kind === "cndt") && !picked.some((r) => r.kind.startsWith("cnd_"));
    for (const r of picked) {
      const { params, ambiguities } = paramsOf(r.kind, c.text), conditional = textConditional || !!r.conditional;
      // Patrimônio exigido em função de índice baixo só vale para quem não o atinge.
      const byIndex = !conditional && r.kind === "patrimonio_liquido" && /\bindices?\b|liquidez|solvencia|\bi?(lg|sg|lc)\b/.test(f);
      if (byIndex) ambiguities.push("O patrimônio parece exigido só de quem não atinge os índices: confirme se se aplica.");
      if (vague) ambiguities.push("A cláusula também cita regularidade fiscal sem dizer com qual fazenda: inclua o que faltar.");
      if (rules.length === 0) ambiguities.push("Exigência não reconhecida pelas regras: confira o assunto e o bloco.");
      if (waived) ambiguities.push("O texto parece dispensar a exigência: confirme se ela não se aplica.");
      else if (conditional) ambiguities.push("O texto traz condição ou exceção: confirme se a exigência se aplica.");
      if (!lot && ANY_DIVISION.test(c.text)) ambiguities.push("O texto cita lote ou item: confirme se a exigência vale só para ele.");
      if (!anyScope) ambiguities.push("Cláusula fora de uma seção de habilitação identificada: confirme que é exigência.");
      if (looksLikeInstruction(c.text)) ambiguities.push(INSTRUCTION);
      found.push({
        kind: r.kind, block: r.block, title: r.title.slice(0, 200), excerpt: c.text.slice(0, 2000), documentId: c.documentId, clause: c.id.slice(0, 40), page: c.page,
        phase: "habilitacao", lot: lot ? `${fold(lot[1]).replace(/s$/, "").replace("iten", "item")} ${lot[2].replace(/\s+/g, " ")}`.slice(0, 40) : "",
        applicability: conditional || byIndex ? "a_definir" : "aplicavel", ambiguities, params, origin: "extraido", ...(general === "aceite" ? { acceptance: true } : {}),
      });
    }
  }
  // "É aceita a certidão emitida por…" explica como cumprir outra cláusula: só é exigência quando não há outra do mesmo assunto.
  for (const a of found.filter((x) => x.acceptance)) if (found.some((b) => !b.acceptance && b.kind === a.kind && b.lot === a.lot)) {
    found.splice(found.indexOf(a), 1); if (skipped.length < 200) skipped.push({ documentId: a.documentId, clause: a.clause, page: a.page, excerpt: a.excerpt.slice(0, 600), reason: "regra_geral" });
  }
  const corrections = standalone ? applyRectification(pages, clauses, rectifiers, found) : consolidatedCorrections(pages, new Set(sources.filter((x) => x.role === "retificacao").map((x) => x.documentId)));
  // Mesmo assunto exigido em mais de uma cláusula, com parâmetro diferente: contradição a resolver por pessoa.
  for (const a of found) {
    const twins = found.filter((b) => b !== a && b.kind === a.kind && b.kind !== "outro" && b.lot === a.lot);
    if (twins.some((b) => canonicalDigest(b.params) !== canonicalDigest(a.params) && Object.keys(b.params).length > 0 && Object.keys(a.params).length > 0)) {
      a.ambiguities.push(`Outra cláusula trata do mesmo assunto com parâmetro diferente (${twins.map((b) => b.clause).join(", ")}).`.slice(0, 300));
    }
  }
  for (const r of found.slice(400)) if (skipped.length < 200) skipped.push({ documentId: r.documentId, clause: r.clause, page: r.page, excerpt: r.excerpt.slice(0, 600), reason: "limite" });
  return {
    skipped, corrections, lastKey: Math.min(found.length, 400), sources, extractorVersion: MATRIX_EXTRACTOR_VERSION, reviewed: false,
    unreadPages: pages.filter((p) => !isReadable(p.state)).map((p) => ({ documentId: p.documentId, page: p.page })).slice(0, 500),
    requirements: found.slice(0, 400).map(({ acceptance: _acceptance, ...r }, i) => ({ ...r, ambiguities: r.ambiguities.slice(0, 8), key: `R-${String(i + 1).padStart(3, "0")}` })),
  };
}

function blockOfSection(section: string): Block {
  const f = fold(section);
  return /juridic/.test(f) ? "A" : /tecnic/.test(f) ? "C" : /economic|financeir/.test(f) ? "D" : /fiscal|trabalh|social/.test(f) ? "B" : /proposta/.test(f) ? "P" : "A";
}

/** O que define a exigência para a análise: localização e chave não mudam o que é exigido. */
export const requirementHash = (r: Requirement): string =>
  canonicalDigest({ kind: r.kind, lot: r.lot, phase: r.phase, applicability: r.applicability, open: r.ambiguities.length > 0, params: { ...r.params }, excerpt: fold(r.excerpt) });

export interface MatrixDiff { readonly added: string[]; readonly removed: string[]; readonly changed: string[]; readonly unchanged: string[] }

/**
 * Nova versão da matriz após retificação: exigência igual mantém a chave e a revisão da pessoa; alterada mantém a chave e volta
 * a "a revisar"; nova ganha chave ainda não usada. Chave de exigência removida nunca é reaproveitada.
 */
export function reconcileMatrix(previous: RequirementMatrix, next: RequirementMatrix): { matrix: RequirementMatrix; diff: MatrixDiff } {
  const left = [...previous.requirements]; const diff: MatrixDiff = { added: [], removed: [], changed: [], unchanged: [] };
  let max = Math.max(previous.lastKey, ...previous.requirements.map((r) => Number(r.key.slice(2)) || 0));
  const take = (pred: (r: Requirement) => boolean): Requirement | null => { const i = left.findIndex(pred); return i < 0 ? null : left.splice(i, 1)[0]; };
  const known = new Set(previous.corrections.map((c) => `${c.documentId}:${c.page}:${c.excerpt}`)), fresh = next.corrections.filter((c) => !known.has(`${c.documentId}:${c.page}:${c.excerpt}`));
  // Primeiro os idênticos no texto, para que uma cláusula renumerada não seja confundida com a vizinha.
  const matched = next.requirements.map((n) => take((o) => o.kind === n.kind && o.origin === "extraido" && fold(o.excerpt) === fold(n.excerpt)));
  // Trecho que uma pessoa já conferiu ao registrar a lista não volta a segurar a matriz.
  const corrections = previous.reviewed ? next.corrections.map((c) => (fresh.includes(c) ? c : { ...c, seen: true })) : next.corrections.map((c) => (previous.corrections.some((o) => o.seen && `${o.documentId}:${o.page}:${o.excerpt}` === `${c.documentId}:${c.page}:${c.excerpt}`) ? { ...c, seen: true } : c));
  // Mudança de alcance geral já conferida valia para o texto de então: texto trocado depois dela pede nova conferência.
  const wide = corrections.find((c) => c.seen && (!c.reach || c.reach === "geral")), again = (n: Requirement): string[] => (wide ? [...n.ambiguities, `O texto deste item mudou depois de uma retificação de alcance geral: “${wide.excerpt.slice(0, 220)}”. Confira se ela também vale aqui.`].slice(-8) : [...n.ambiguities]);
  const requirements = next.requirements.map((n, i) => {
    const same = matched[i];
    if (same) {
      // Item citado por uma retificação nova volta para conferência; o já conferido não reabre.
      const notes = fresh.filter((c) => reaches(c, n)).map(correctionNote), kept = { ...same, documentId: n.documentId, clause: n.clause, page: n.page };
      (notes.length ? diff.changed : diff.unchanged).push(same.key); return notes.length ? { ...kept, ambiguities: [...same.ambiguities, ...notes].slice(-8) } : kept;
    }
    const changed = take((o) => o.origin === "extraido" && o.kind === n.kind && o.clause === n.clause && o.lot === n.lot)
      ?? (n.kind === "outro" ? null : take((o) => o.origin === "extraido" && o.kind === n.kind && o.lot === n.lot));
    if (changed) { diff.changed.push(changed.key); return { ...n, key: changed.key, ambiguities: again(n) }; }
    const key = `R-${String(++max).padStart(3, "0")}`; diff.added.push(key); return { ...n, key, ambiguities: again(n) };
  });
  // Exigência incluída por pessoa não some por causa de uma retificação: fica, para a pessoa conferir.
  for (const m of left.filter((r) => r.origin === "manual")) { requirements.push(m); diff.unchanged.push(m.key); }
  // Item que uma pessoa já registrou como exigência não sai só porque a leitura agora o entende como regra geral.
  const ruled = (r: Requirement) => next.skipped.find((s) => s.reason === "regra_geral" && s.clause === r.clause && fold(s.excerpt) === fold(r.excerpt.slice(0, 600)));
  const still = left.filter((r) => r.origin === "extraido" && ruled(r));
  for (const m of still) { requirements.push({ ...m, documentId: ruled(m)!.documentId }); diff.unchanged.push(m.key); }
  diff.removed.push(...left.filter((r) => r.origin === "extraido" && !still.includes(r)).map((r) => r.key));
  // Retificação que a leitura não aplica sozinha faz a matriz voltar para conferência, mesmo sem cláusula alterada.
  const rectified = fresh.length > 0
    || next.sources.some((x) => x.role === "retificacao" && !previous.sources.some((o) => o.sha256 === x.sha256));
  const untouched = !rectified && diff.added.length + diff.changed.length + diff.removed.length === 0;
  return { matrix: { ...next, corrections, lastKey: max, requirements, reviewed: previous.reviewed && untouched }, diff };
}

export const openAmbiguities = (m: RequirementMatrix): Requirement[] => m.requirements.filter((r) => r.ambiguities.length > 0 || r.applicability === "a_definir");
/**
 * Retificação que ninguém conferiu e que a leitura não aplica sozinha: impede "conforme" em toda a matriz, porque não se sabe o
 * que ela alcança. Edital consolidado que substitui o anterior não entra aqui: nele, só a cláusula alterada fica desatualizada.
 */
export const hasPendingCorrection = (m: RequirementMatrix): boolean =>
  !m.reviewed && (m.corrections.length > 0 || m.sources.length > 1);
/** A pendência alcança a matriz inteira? Não, quando todo trecho aponta itens determinados ou assunto alheio à habilitação. */
export const correctionBlocksAll = (m: RequirementMatrix): boolean => hasPendingCorrection(m) && (!m.corrections.length || m.corrections.some((c) => !c.seen && (!c.reach || c.reach === "geral")));
