/**
 * Natureza da cláusula de habilitação: exigência, regra geral ou modo de cumprir outra exigência. Só reconhece formas
 * conhecidas; na dúvida, a cláusula continua como exigência. O que sai da lista fica visível entre os trechos de fora.
 */
import { fold } from "./textTools";

/** Frases que dizem COMO a habilitação corre, sem pedir documento novo ao licitante. Texto sem acento e em minúsculas. */
const GENERAL: readonly RegExp[] = [
  /documentos (de|para) habilitacao[^.;]{0,30} (serao|sera) (exigidos?|analisados?|verificados?|enviados?|encaminhados?)/,
  /\bhabilitacao sera (verificada|analisada|exigida)\b/, /nao (sera|serao) exigidos? (outro )?documentos? (nao|que nao)/,
  /documentos poderao ser apresentados em (original|copia)/, /nao se exig(e|ira) (autenticacao|reconhecimento)/,
  /(documentos|certidoes)[^.;]{0,60}(sitios?|internet)[^.;]{0,60}autenticidade (verificada|conferida|confirmada)/,
  /^a administracao podera suprir[^.;]{0,80}sitios? eletronicos?/,
  /^as certidoes (deverao|devem) estar (validas|dentro d[oe])/, /^para (a|as) certid(ao|oes) que nao (indique|conste|traga)[a-z]*[^.;]{0,60}(prazo|validade)/,
  /^(todos )?os documentos (deverao|devem) estar em nome d[oa] (licitante|proponente|empresa)/,
  /documentos (em|de) lingua estrangeira[^.;]{0,60}traducao/, /empresas? estrangeiras?[^.;]{0,60}apresentar(a|ao) documentos equivalentes/,
  /^(sera|serao|e|sao) aceitas? certid(ao|oes) positivas? com efeitos? de negativa/,
  /licitante (sera|que)[^.;]{0,20}(sera )?(in)?habilitado$|(sera|serao) (declarad[oa]s? )?habilitad[oa]s?$/, /^o licitante que nao atender (a|as|o|os) exigencias?\b[^;]*inabilitad/,
  /condicoes de habilitacao (deverao|devem) ser mantidas/,
];
const DEMAND = /\bdever(a|ao)\b|\bdevem?\b|apresent|prova de|comprov|exig|declar|certid|atestad|regist/;
/** Oração que acrescenta, restringe ou excetua: a frase deixa de ser só regra geral. */
const ADDS = /\b(inclusive|incluindo|incluid[oa]s?|bem como|alem d|ainda|tambem|exceto|salvo|ressalvad|devendo|acompanhad[oa]s? d[eoa](?! traducao)|juntamente|com apresentacao|e tod[oa]s|sicaf|alvara|licencas?|autorizacao|registro n[oa]|registrad[oa]s? n[oa] (crea|cau|cr[a-z]|conselho|entidade))\b/;
/** Ressalvas sobre autenticidade não pedem documento novo. */
const HARMLESS = /salvo em caso de duvida[^.;]{0,60}autenticidade|inclusive mediante a apresentacao do original/g;
const RESTRICTS = /\b(somente|apenas|so|desde que|se|quando|exceto|salvo|registrad|emitid|expedid|exclusivamente|no mes)/;
/** Regras em que o documento citado é só exemplo: valem mesmo quando um assunto conhecido foi reconhecido no texto. */
const EVEN_WITH_SUBJECT = /^(todos )?os documentos (deverao|devem) estar em nome d[oa] (licitante|proponente|empresa)/;
const ACCEPTANCE = /^(e|sao|sera|serao) aceit[ao]s?\b/;

/** `regra`: não pede documento. `aceite`: explica como cumprir outra cláusula. Nulo: exigência, ou forma não reconhecida. */
export function generalRule(folded: string, recognized: boolean): "regra" | "aceite" | null {
  const sentences = folded.split(/[.;](?=\s|$)/).map((x) => x.trim()).filter(Boolean);
  if (sentences.some((x) => ADDS.test(x.replace(HARMLESS, " ")))) return null;
  if (recognized) return sentences.length && sentences.every((x) => EVEN_WITH_SUBJECT.test(x)) ? "regra" : ACCEPTANCE.test(folded) && !/\d/.test(folded) && !RESTRICTS.test(folded) ? "aceite" : null;
  // Uma frase que pede algo e não é regra conhecida basta para a cláusula continuar como exigência.
  return sentences.some((x) => GENERAL.some((g) => g.test(x))) && sentences.every((x) => GENERAL.some((g) => g.test(x)) || !DEMAND.test(x)) ? "regra" : null;
}

const ACT = "(?:ato constitutivo|contrato social|estatuto(?: social)?)";
const PLACE = new RegExp(`\\b(?:indicad|constant|previst|designad|nomead|estabelecid)[a-z]* (?:no|em|do|pelo) (?:respectivo )?${ACT}`, "g");
const PROOF = new RegExp(`\\b(?:por|mediante|atraves d[aeo]|meio d[aeo])\\b(?:(?!bem como|e tambem|alem d)[^.;:]){0,160}?${ACT}`, "g");
/** "Representante indicado no contrato social" e "vínculo comprovado por contrato social" não pedem o contrato social. */
export function withoutIncidentalMention(folded: string): string {
  const t = folded.replace(PLACE, " ");
  return /vinculo[^.;]{0,60}profissional|profissional[^.;]{0,80}(vinculo|quadro)/.test(folded) ? t.replace(PROOF, " ") : t;
}

interface NatureClause { readonly id: string; readonly documentId: string; readonly text: string; readonly inScope: boolean }
const BY_NATURE = /conforme (a |o )?(su[a] |seu |respectiv[ao] )?(natureza|tipo|forma de constituicao)[^.;]{0,60}:\s*$/;
const ENTITY = /^(empresari[oa]|sociedade|microempreendedor|empresa|cooperativa|associac|fundac|produtor)/;
/** Alínea que pede outro documento é exigência à parte; o decreto que autoriza a sociedade estrangeira faz as vezes do ato constitutivo. */
const ANOTHER = /alvara|licenc|autorizac|certid|atestad|declarac/, FOREIGN = /decreto[^.;]{0,40}autorizac|autorizac[^.;]{0,30}funcionamento no (pais|brasil)/g;
/** "Conforme a sua natureza: a) empresário…; b) sociedade…" é uma exigência com alternativas, não várias exigências somadas. */
export function natureAlternatives<T extends NatureClause>(clauses: readonly T[]): Map<T, string> {
  const out = new Map<T, string>();
  clauses.forEach((c, i) => {
    if (!c.inScope || !BY_NATURE.test(fold(c.text))) return;
    const kids: T[] = [], apart: T[] = [];
    for (const k of clauses.slice(i + 1)) { if (k.documentId !== c.documentId || !k.id.startsWith(`${c.id} `)) break; const f = fold(k.text); if (ENTITY.test(f)) (ANOTHER.test(f.replace(FOREIGN, " ")) ? apart : kids).push(k); }
    if (kids.length < 2 || !kids.some((k) => /ato constitutivo|contrato social|estatuto|registro publico/.test(fold(k.text)))) return;
    out.set(c, [c.text, ...kids.map((k) => `${k.id.slice(c.id.length + 1)}) ${k.text}`)].join(" ")); for (const k of kids) out.set(k, "parte"); for (const k of apart) out.set(k, "exigencia");
  });
  return out;
}
