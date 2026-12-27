/**
 * Matriz de requisitos a partir do instrumento convocatório.
 *
 * A extração é determinística: lê cláusulas numeradas, guarda o trecho literal e a página, classifica pelo assunto e aponta o
 * que ficou em dúvida. Ela não interpreta o edital: o que foi extraído nasce "a revisar" e uma pessoa resolve as dúvidas de
 * uma vez, na mesma tela.
 */
import { canonicalDigest } from "../canonicalJson";
import { hasInstructionLikeText } from "../dfdFieldProposalContract";
import { fold, parseDecimal } from "./textTools";
import { isReadable, type Block, type PageText, type Requirement, type RequirementKind, type RequirementMatrix } from "./types";

export const MATRIX_EXTRACTOR_VERSION = "matriz-1";

interface KindRule { readonly kind: RequirementKind; readonly block: Block; readonly title: string; readonly re: RegExp; readonly not?: RegExp }
/** Expressões aplicadas ao texto sem acento e em minúsculas. */
const RULES: readonly KindRule[] = [
  { kind: "ato_constitutivo", block: "A", title: "Ato constitutivo, estatuto ou contrato social", re: /ato constitutivo|contrato social|estatuto (social|em vigor)|requerimento de empresario|inscricao no registro publico/ },
  { kind: "cnpj", block: "B", title: "Inscrição no CNPJ", re: /(inscricao|cadastro|comprovante)[^.;]{0,60}(cnpj|cadastro nacional d[ae] pessoas? juridicas?)/ },
  { kind: "cnd_federal", block: "B", title: "Regularidade com a Fazenda Federal e a Dívida Ativa da União", re: /fazenda (federal|nacional)|tributos federais|divida ativa da uniao/ },
  { kind: "cnd_estadual", block: "B", title: "Regularidade com a Fazenda Estadual", re: /fazenda[^.;]{0,30}estadual|(tributos|debitos|certidao)[^.;]{0,30}estadua(l|is)/ },
  { kind: "cnd_municipal", block: "B", title: "Regularidade com a Fazenda Municipal", re: /fazenda[^.;]{0,40}municipal|(tributos|debitos|certidao)[^.;]{0,30}municipa(l|is)/ },
  { kind: "crf_fgts", block: "B", title: "Regularidade do FGTS (CRF)", re: /fgts|fundo de garantia/ },
  { kind: "cndt", block: "B", title: "Certidão de débitos trabalhistas (CNDT)", re: /cndt|debitos trabalhistas|justica do trabalho/ },
  { kind: "decl_menor", block: "B", title: "Declaração sobre trabalho de menores", re: /trabalho (de )?(menor|noturno)|art(igo|\.) 7.{0,20}xxxiii|xxxiii do (caput do )?art/ },
  { kind: "atestado", block: "C", title: "Atestado de capacidade técnica", re: /atestados?[^.;]{0,60}(capacidade|aptidao|tecnic)|capacidade tecnic[ao]?-?operacional/ },
  { kind: "registro_profissional", block: "C", title: "Registro ou inscrição na entidade profissional", re: /(registro|inscricao)[^.;]{0,60}(crea|cau\b|cft\b|entidade profissional|conselho)/ },
  { kind: "vinculo_profissional", block: "C", title: "Profissional responsável e forma de vínculo", re: /responsavel tecnico|vinculo[^.;]{0,60}profissional|profissional[^.;]{0,80}(vinculo|quadro)/ },
  { kind: "visita_tecnica", block: "C", title: "Visita técnica ou declaração de conhecimento", re: /visita tecnica|vistoria/ },
  { kind: "indices", block: "D", title: "Índices contábeis", re: /liquidez (geral|corrente)|solvencia geral|indices? (contabe|economico|financeir)|\b(lg|lc|sg)\b\s*(=|>|maior|igual)/ },
  { kind: "patrimonio_liquido", block: "D", title: "Patrimônio líquido ou capital mínimo", re: /(patrimonio liquido|capital (social )?)[^.;]{0,40}minimo|patrimonio liquido[^.;]{0,60}(\d+\s*%|por cento)/ },
  { kind: "balanco", block: "D", title: "Balanço patrimonial e demonstrações contábeis", re: /balanco patrimonial|demonstracoes contabeis/ },
  { kind: "falencia", block: "D", title: "Certidão negativa de falência", re: /falencia|recuperacao judicial/ },
];

const SECTION_ON = /habilitac|qualificac|documentos? (de|para) habilit|regularidade (fiscal|juridica)/;
const HEADING = /^\s*(?:\d+(?:\.\d+)*\.?\s*)?(?:[-–—]\s*)?(?:d[aoe]s?\s+)?[\p{Lu}\d][\p{Lu}\d\s,./()ºª–—-]{5,}$/u;
const CLAUSE = /^\s*((?:\d{1,3}\.){1,6}\d{0,3}|\d{1,3}\)|[a-z]\)|[IVXL]{1,6}\s?[-–)])\s*(.*)$/;
const OBLIGATION = /dever[aã]|apresenta|comprova|exig|prova de|certid|declara|atestad|regist/i;
const CONDITIONAL = /\bse for o caso\b|\bquando (?:for o caso|couber|exigid)|\bconforme o caso\b|\bpoder[aá] ser exigid|\bsalvo\b|\bexceto\b|\bapenas (?:para|no caso)|\bsomente (?:para|no caso)/i;

export interface Clause { readonly id: string; readonly page: number; readonly documentId: string; readonly text: string; readonly section: string; readonly inScope: boolean }

/** Cláusulas numeradas com o texto até a próxima, atravessando quebra de linha e de página. */
export function readClauses(pages: readonly PageText[]): Clause[] {
  const out: { id: string; page: number; documentId: string; text: string; section: string; inScope: boolean }[] = [];
  let section = "", inScope = false, parent = "";
  for (const p of pages.filter((x) => isReadable(x.state))) {
    for (const rawLine of p.text.split(/\r?\n/)) {
      // Edital elaborado aqui chega em Markdown: tira só a marcação, nunca o texto.
      const line = rawLine.replace(/^[#>\s]+/, "").replace(/^[-*+]\s+(?=\S)/, "").replace(/\*\*|__/g, "").replace(/\\(?=[.()\-])/g, "").trim();
      if (!line || /^-*\s*\d+\s*(?:of|de)\s*\d+\s*-*$/i.test(line)) continue;
      const m = CLAUSE.exec(line);
      const headingText = m ? m[2] : line;
      if (headingText.length <= 120 && HEADING.test(headingText) && !/[.;:]$/.test(headingText)) {
        section = headingText; const f = fold(headingText);
        // Título de qualificação dentro da seção continua no escopo; outro título encerra.
        inScope = SECTION_ON.test(f);
        if (m && /^\d/.test(m[1])) parent = m[1].replace(/[.)]$/, "");
        continue;
      }
      if (m) {
        const own = m[1].replace(/[\s.)–-]+$/, "");
        const numeric = /^\d+(\.\d+)*$/.test(own) && !/\)$/.test(m[1].trim());
        const id = numeric ? own : `${parent}${parent ? " " : ""}${own}`.trim();
        if (numeric) parent = own;
        out.push({ id, page: p.page, documentId: p.documentId, text: m[2].trim(), section, inScope });
      } else {
        const last = out[out.length - 1];
        if (last && last.documentId === p.documentId && last.text.length < 1900) { last.text = `${last.text} ${line}`.trim(); }
      }
    }
  }
  return out;
}

const LOT = /\b(lotes?|itens?|grupos?)\s*(?:n[ºo°.]*\s*)?(\d{1,3}(?:\s*(?:,|e|a)\s*\d{1,3})*)\b/i;
const UNIT = "m²|m2|m³|m3|km|kg|toneladas?|t|metros?|unidades?|un|und|horas?|h|meses|litros?|postos?|servi[çc]os?";
export const QUANTITY_RE = new RegExp(`(?<![\\d.,/])(\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d+(?:,\\d+)?)\\s*(?:\\([^)]{1,60}\\)\\s*)?(${UNIT})(?![\\p{L}\\d²³])`, "giu");
export const normalizeUnit = (u: string): string => {
  const f = fold(u.replace("²", "2").replace("³", "3"));
  const map: Record<string, string> = { metro: "m", metros: "m", unidade: "un", unidades: "un", und: "un", hora: "h", horas: "h", tonelada: "t", toneladas: "t", litro: "l", litros: "l", lt: "l", posto: "posto", postos: "posto", servico: "serv", servicos: "serv", quilo: "kg", quilograma: "kg", cx: "caixa", pct: "pacote" };
  return map[f] ?? f;
};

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
  if (kind === "indices") {
    const m = /(?:maior(?:es)?|superior(?:es)?|igual|minim[oa]|>=?|≥)[^\d;]{0,40}(\d+(?:[.,]\d+)?)/.exec(f);
    const v = m ? parseDecimal(m[1]) : null;
    if (v) { params.minIndex = v; } else ambiguities.push("O índice mínimo não foi identificado no texto.");
  }
  if (kind === "patrimonio_liquido") {
    const m = /(\d+(?:,\d+)?)\s*(?:%|por cento)/.exec(f); const v = m ? parseDecimal(m[1]) : null;
    if (v) params.minPercentOfEstimate = v; else ambiguities.push("O percentual mínimo não foi identificado no texto.");
  }
  const val = /(?:validade|expedid|emitid)[^.;]{0,120}?(\d{2,3})\s*(?:\([^)]*\)\s*)?dias/.exec(f);
  if (val && ["cnd_federal", "cnd_estadual", "cnd_municipal", "crf_fgts", "cndt", "falencia"].includes(kind)) {
    const n = Number(val[1]); if (n >= 1 && n <= 730) params.defaultValidityDays = n;
  }
  return { params, ambiguities };
}

export function extractMatrix(pages: readonly PageText[], sources: RequirementMatrix["sources"]): RequirementMatrix {
  const found: Omit<Requirement, "key">[] = [];
  const clauses = readClauses(pages);
  const anyScope = clauses.some((c) => c.inScope);
  for (const c of clauses) {
    if (c.text.length < 12 || (anyScope && !c.inScope)) continue;
    const f = fold(c.text);
    const rules = RULES.filter((r) => r.re.test(f) && !(r.not && r.not.test(f)));
    if (rules.length === 0 && !(c.inScope && OBLIGATION.test(c.text))) continue;
    // Cláusula-título ("documentação relativa à regularidade fiscal:") só introduz as alíneas.
    if (/:\s*$/.test(c.text) && c.text.length < 220) continue;
    const picked: readonly KindRule[] = rules.length ? rules : [{ kind: "outro", block: blockOfSection(c.section), title: c.text.slice(0, 120), re: /./ }];
    const lot = LOT.exec(c.text);
    for (const r of picked) {
      const { params, ambiguities } = paramsOf(r.kind, c.text);
      if (rules.length === 0) ambiguities.push("Exigência não reconhecida pelas regras: confira o assunto e o bloco.");
      if (CONDITIONAL.test(c.text)) ambiguities.push("O texto traz condição ou exceção: confirme se a exigência se aplica.");
      if (!anyScope) ambiguities.push("Cláusula fora de uma seção de habilitação identificada: confirme que é exigência.");
      if (hasInstructionLikeText(c.text)) ambiguities.push("O trecho contém texto que parece uma instrução para sistemas: confira o original.");
      found.push({
        kind: r.kind, block: r.block, title: r.title.slice(0, 200), excerpt: c.text.slice(0, 2000), documentId: c.documentId, clause: c.id.slice(0, 40), page: c.page,
        phase: "habilitacao", lot: lot ? `${fold(lot[1]).replace(/s$/, "").replace("iten", "item")} ${lot[2].replace(/\s+/g, " ")}`.slice(0, 40) : "",
        applicability: CONDITIONAL.test(c.text) ? "a_definir" : "aplicavel", ambiguities, params, origin: "extraido",
      });
    }
  }
  // Mesmo assunto exigido em mais de uma cláusula, com parâmetro diferente: contradição a resolver por pessoa.
  for (const a of found) {
    const twins = found.filter((b) => b !== a && b.kind === a.kind && b.kind !== "outro" && b.lot === a.lot);
    if (twins.some((b) => canonicalDigest(b.params) !== canonicalDigest(a.params) && Object.keys(b.params).length > 0 && Object.keys(a.params).length > 0)) {
      a.ambiguities.push(`Outra cláusula trata do mesmo assunto com parâmetro diferente (${twins.map((b) => b.clause).join(", ")}).`.slice(0, 300));
    }
  }
  return {
    sources, extractorVersion: MATRIX_EXTRACTOR_VERSION, reviewed: false,
    unreadPages: pages.filter((p) => !isReadable(p.state)).map((p) => ({ documentId: p.documentId, page: p.page })).slice(0, 500),
    requirements: found.slice(0, 400).map((r, i) => ({ ...r, ambiguities: r.ambiguities.slice(0, 8), key: `R-${String(i + 1).padStart(3, "0")}` })),
  };
}

function blockOfSection(section: string): Block {
  const f = fold(section);
  return /juridic/.test(f) ? "A" : /tecnic/.test(f) ? "C" : /economic|financeir/.test(f) ? "D" : /fiscal|trabalh|social/.test(f) ? "B" : /proposta/.test(f) ? "P" : "A";
}

/** O que define a exigência para a análise: localização e chave não mudam o que é exigido. */
export const requirementHash = (r: Requirement): string =>
  canonicalDigest({ kind: r.kind, lot: r.lot, phase: r.phase, applicability: r.applicability, params: { ...r.params }, excerpt: fold(r.excerpt) });

export interface MatrixDiff { readonly added: string[]; readonly removed: string[]; readonly changed: string[]; readonly unchanged: string[] }

/**
 * Nova versão da matriz após retificação: exigência igual mantém a chave e a revisão da pessoa; alterada mantém a chave e volta
 * a "a revisar"; nova ganha chave ainda não usada. Chave de exigência removida nunca é reaproveitada.
 */
export function reconcileMatrix(previous: RequirementMatrix, next: RequirementMatrix, usedKeys: readonly string[]): { matrix: RequirementMatrix; diff: MatrixDiff } {
  const left = [...previous.requirements]; const diff: MatrixDiff = { added: [], removed: [], changed: [], unchanged: [] };
  let max = Math.max(0, ...[...usedKeys, ...previous.requirements.map((r) => r.key)].map((k) => Number(k.slice(2)) || 0));
  const take = (pred: (r: Requirement) => boolean): Requirement | null => { const i = left.findIndex(pred); return i < 0 ? null : left.splice(i, 1)[0]; };
  // Primeiro os idênticos no texto, para que uma cláusula renumerada não seja confundida com a vizinha.
  const matched = next.requirements.map((n) => take((o) => o.kind === n.kind && o.origin === "extraido" && fold(o.excerpt) === fold(n.excerpt)));
  const requirements = next.requirements.map((n, i) => {
    const same = matched[i];
    if (same) { diff.unchanged.push(same.key); return { ...same, documentId: n.documentId, clause: n.clause, page: n.page }; }
    const changed = take((o) => o.origin === "extraido" && o.kind === n.kind && o.clause === n.clause && o.lot === n.lot)
      ?? (n.kind === "outro" ? null : take((o) => o.origin === "extraido" && o.kind === n.kind && o.lot === n.lot));
    if (changed) { diff.changed.push(changed.key); return { ...n, key: changed.key }; }
    const key = `R-${String(++max).padStart(3, "0")}`; diff.added.push(key); return { ...n, key };
  });
  // Exigência incluída por pessoa não some por causa de uma retificação: fica, para a pessoa conferir.
  for (const m of left.filter((r) => r.origin === "manual")) { requirements.push(m); diff.unchanged.push(m.key); }
  diff.removed.push(...left.filter((r) => r.origin === "extraido").map((r) => r.key));
  const untouched = diff.added.length + diff.changed.length + diff.removed.length === 0;
  return { matrix: { ...next, requirements, reviewed: previous.reviewed && untouched }, diff };
}

export const openAmbiguities = (m: RequirementMatrix): Requirement[] => m.requirements.filter((r) => r.ambiguities.length > 0 || r.applicability === "a_definir");
