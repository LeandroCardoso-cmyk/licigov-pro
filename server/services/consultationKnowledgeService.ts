/**
 * TIRA-DUVIDAS-KNOWLEDGE-CLOSURE-02 — adaptador de fontes do Tira-Dúvidas.
 *
 * Reusa a resolução institucional (escopo por órgão, roteamento, busca) e só reorganiza o que ela devolve: fixa os dispositivos dos
 * temas curados e os citados na pergunta, recorta o trecho que responde, descarta fonte sem relação com a pergunta e registra
 * avisos e procedência. Vale SÓ para o Tira-Dúvidas: o acervo e o motor compartilhados não mudam.
 */
import { createHash } from "crypto";
import type { OfficialCorpusBuildResult } from "./officialCorpus/officialCorpusBuilder";
import { resolveInstitutionalContextPackage, type ResolveContextPackageParams } from "./institutionalIntegration/institutionalKnowledgeIntegration";
import { expandQueryTerms } from "./institutionalIntegration/knowledgeRetrievalService";
import { createContextPackage, type Citation, type ContextDocument, type ContextExplainabilityEntry, type ContextPackage, type RetrievedPassage } from "../domain/institutionalIntegration/contextPackage";
import { allBlocks } from "../domain/knowledge/knowledgeDocument";
import type { IngestedDocument } from "../domain/officialCorpus/officialCorpusIngestion";
import type { SourceProvenance } from "../domain/assistantConversation";
import {
  CONSULTATION_KNOWLEDGE_VERSION, CORPUS_SOURCE_STATUS, DECRETO_SRP, IN_65, KNOWLEDGE_FICHAS, LC_123, LEI_14133,
  MANUAL_TCE, MANUAL_TCU, ANNUAL_VALUES_FICHAS, OUTDATED_PARTS, SPECIAL_LAWS, PREJULGADO_27, annualValuesNotice, type KnowledgeFicha, type KnowledgeRef,
} from "../domain/consultationKnowledge/catalog";
import { articleExcerpts, excerptIdentifier } from "../domain/consultationKnowledge/excerpt";
import { citationsInQuestion, coversQuestion, foldText, isOutsideDomain, isRevokedNorm, matchTopics } from "../domain/consultationKnowledge/questionAnalysis";

const MAX_PASSAGES = 12;
/** Trechos da busca por palavras que acompanham os dispositivos já fixados por tema ou citação. */
const MAX_EXTRA_WITH_PINS = 1;
const EXTRA_MIN_RELATIVE_SCORE = 0.85;
/** Alterações em outras leis (Código Penal, CPC): só interessam a quem pergunta por elas. */
const AMENDS_OTHER_LAW = /^(?:177|178|179|180|337(?:-[A-Z])?)$/;
/** Palavras de citação não descrevem assunto: não servem para escolher inciso. */
const CITATION_WORDS = new Set(["art", "artigo", "artigos", "lei", "133", "14133", "inciso", "paragrafo", "caput", "complementar", "decreto", "sobre", "voce", "nessa", "nesse"]);

export type KnowledgeNoticeCode =
  | "valores_anuais" | "valores_de_outro_ano" | "norma_fora_do_acervo" | "lei_revogada" | "artigo_inexistente" | "redacao_desatualizada" | "trecho_incompleto" | "manual_tce_antigo" | "sem_acervo_tcu" | "lc238_vigente" | "prejulgado_valor_antigo" | "lei_especial" | "orgao_presumido" | "fora_da_materia";
export interface KnowledgeNotice { readonly code: KnowledgeNoticeCode; readonly text: string; /** Impede o selo de maior confiança. */ readonly lowersSeal: boolean }
/** Fica em `metadata.consultationKnowledge`: entra no hash do contexto e no registro da resposta. */
export interface ConsultationKnowledgeAudit {
  readonly version: string;
  /** Ano de referência das redações e dos valores (fuso de Brasília). */
  readonly year: number;
  readonly topics: readonly string[];
  /** Há dispositivo fixado por tema curado ou por citação da pessoa. */
  readonly pinned: boolean;
  /** As fontes fixadas tratam das palavras de conteúdo da pergunta; sem isso o selo fica em "parcial". */
  readonly covers: boolean;
  readonly notices: readonly KnowledgeNotice[];
  readonly provenance: Readonly<Record<string, SourceProvenance>>;
}
export function readKnowledgeAudit(pkg: Pick<ContextPackage, "metadata">): ConsultationKnowledgeAudit | null {
  return (pkg.metadata as { consultationKnowledge?: ConsultationKnowledgeAudit }).consultationKnowledge ?? null;
}

/** Data em Brasília: na virada do ano, o valor da lei muda à meia-noite local, não à meia-noite UTC. */
export const brasiliaDate = (iso: string): string => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(iso));

/** Texto extraído com a codificação trocada não é fonte: palavras comuns do português somem. */
export function isLegible(ingested: IngestedDocument): boolean {
  const text = allBlocks(ingested.knowledgeDocument).filter((b) => b.kind === "OfficialText").slice(0, 40).map((b) => b.fragments.map((f) => f.text).join(" ")).join(" ");
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 50) return words.length > 0;
  return words.filter((w) => /^(?:de|da|do|a|o|e|em|que|para)$/i.test(w)).length / words.length >= 0.05;
}
const legibleCache = new WeakMap<OfficialCorpusBuildResult, OfficialCorpusBuildResult>();
/** O acervo compartilhado sem as fontes ilegíveis (elas só distorciam o peso das palavras na busca). */
export function legibleCorpus(corpus: OfficialCorpusBuildResult): OfficialCorpusBuildResult {
  const cached = legibleCache.get(corpus);
  if (cached) return cached;
  const bad = new Set(corpus.ingested.filter((d) => !isLegible(d)).map((d) => d.official.normId));
  const out = bad.size === 0 ? corpus : {
    ...corpus, ingested: corpus.ingested.filter((d) => !bad.has(d.official.normId)),
    registry: { ...corpus.registry, documents: corpus.registry.documents.filter((d) => !bad.has(d.normId)) },
  };
  legibleCache.set(corpus, out);
  return out;
}

type Block = ReturnType<typeof allBlocks>[number];
const officialBlocks = (d: IngestedDocument): Block[] => allBlocks(d.knowledgeDocument).filter((b) => b.kind === "OfficialText");
const textOf = (b: Block): string => b.fragments.map((f) => f.text).join("\n");
const articleNumber = (title: string): string | null => /^Art\.\s*(\d+)[ºo°]?(-[A-Z])?/.exec(title)?.slice(1).join("").toUpperCase() ?? null;

interface Entry { readonly passage: RetrievedPassage; readonly doc: ContextDocument; readonly citation: Citation; readonly explain: ContextExplainabilityEntry; readonly art: string | null; readonly paths: readonly string[] }

export interface ResolveConsultationKnowledgeParams extends ResolveContextPackageParams {
  /** Pergunta atual, sem o que foi herdado da conversa. */
  readonly question: string;
  /** Momento da pergunta (ISO): decide redação em vigor e valores do ano. */
  readonly askedAt: string;
  /** Conversa contínua: pergunta de outra matéria fica sem fonte (e sem chamada à IA). */
  readonly dropOutsideDomain: boolean;
}

export function resolveConsultationKnowledge(shared: OfficialCorpusBuildResult, params: ResolveConsultationKnowledgeParams): ContextPackage {
  const corpus = legibleCorpus(shared);
  const { question, askedAt, dropOutsideDomain, ...base } = params;
  const pkg = resolveInstitutionalContextPackage(corpus, base);
  const scope = (pkg.metadata as { sourceScope?: { ambiguous?: boolean; intent?: string; requestedDiplomas?: readonly string[]; applicability?: Record<string, unknown> } }).sourceScope;
  if (scope?.ambiguous) return pkg;

  const asOf = brasiliaDate(askedAt);
  const year = Number(asOf.slice(0, 4));
  const q = foldText(params.query);
  const maxChars = params.maxPassageChars ?? 700;
  // Só o que ESTE órgão pode consultar: norma de outro município não existe para ele, nem como "fora do acervo" diferente.
  const applicable = new Set(Object.keys(scope?.applicability ?? {}));
  const byNorm = new Map(corpus.ingested.filter((d) => applicable.has(d.official.normId)).map((d) => [d.official.normId, d]));

  const topics = matchTopics(question, params.query);
  const cited = citationsInQuestion(params.query, [...applicable, ...KNOWLEDGE_FICHAS.map((f) => f.normId)]);
  const requestedOnly = new Set(["normativa_objetiva", "operacional"].includes(scope?.intent ?? "") ? scope?.requestedDiplomas ?? [] : []);
  const notices: KnowledgeNotice[] = [];
  const entries: Entry[] = [];
  const terms = expandQueryTerms(params.query).filter((t) => !CITATION_WORDS.has(t) && !/^\d+$/.test(t));

  let incomplete = cited.moreArticles;
  const pushArticle = (norm: string, art: string, parts: readonly string[], score: number, whole = parts.length === 0): boolean => {
    const d = byNorm.get(norm);
    const b = d && officialBlocks(d).find((x) => articleNumber(x.title) === art);
    if (!d || !b) return false;
    const ex = articleExcerpts(textOf(b), { asOf, parts, terms, maxChars, whole });
    if (ex.incomplete) incomplete = true;
    const sameArticle = entries.filter((e) => e.doc.normId === norm && e.art === art);
    const delivered = new Set(sameArticle.flatMap((e) => e.paths));
    for (const [i, c] of ex.chunks.entries()) {
      // Dispositivo já entregue por outro tema não se repete; se este trecho contém o anterior, fica só este.
      if (c.paths.every((p) => delivered.has(p))) continue;
      for (const e of sameArticle) if (e.paths.every((p) => c.paths.includes(p))) entries.splice(entries.indexOf(e), entries.includes(e) ? 1 : 0);
      if (entries.length >= MAX_PASSAGES) { incomplete = true; break; }
      entries.push(entryOf(d, `${b.id}.${i}`, b.title, excerptIdentifier(b.title, c.paths), c.text, score, art, c.paths));
    }
    return true;
  };
  const pushRef = (r: KnowledgeRef, score: number): void => {
    if ("ficha" in r) {
      const f = KNOWLEDGE_FICHAS.find((x) => x.id === r.ficha)!;
      if (isFichaCurrent(f, asOf) && !entries.some((e) => e.doc.normId === f.normId)) entries.push(fichaEntry(f, score, asOf));
      // Pediu uma norma só: o tema não traz outra por conta própria.
    } else if (requestedOnly.size === 0 || requestedOnly.has(r.norm)) pushArticle(r.norm, r.art, r.parts ?? [], score);
  };

  // 1. O que a pessoa citou vem primeiro.
  for (const a of cited.articles) {
    if (!pushArticle(a.norm, a.art, a.parts, 1)) {
      if (byNorm.has(a.norm)) notices.push({ code: "artigo_inexistente", lowersSeal: true, text: `Não localizei o art. ${a.art} em ${byNorm.get(a.norm)!.official.title} no texto do acervo. Confira o número.` });
    }
  }
  for (const f of KNOWLEDGE_FICHAS) if (cited.known.includes(f.normId) && !entries.some((e) => e.doc.normId === f.normId)) entries.push(fichaEntry(f, 1, asOf));
  // Norma local citada sem artigo: a busca dentro dela vem antes das leis gerais.
  for (const norm of cited.known) {
    const d = byNorm.get(norm);
    if (!d || d.official.jurisdiction !== "municipal" || cited.articles.some((a) => a.norm === norm)) continue;
    const score = (b: Block): number => { const t = foldText(textOf(b)); return terms.filter((x) => t.includes(x)).length; };
    for (const b of officialBlocks(d).map((x) => ({ x, s: score(x) })).sort((a, c) => c.s - a.s).slice(0, 3).map((x) => x.x)) pushArticle(norm, articleNumber(b.title) ?? "", [], 1);
  }
  // 2. Dispositivos dos temas, alternando entre eles para nenhum tomar todas as vagas.
  const depth = Math.max(0, ...topics.map((t) => t.refs.length));
  for (let i = 0; i < depth; i++) for (const t of topics) if (t.refs[i] && entries.length < MAX_PASSAGES) pushRef(t.refs[i]!, Math.round((0.95 - i * 0.05) * 100) / 100);
  const pinned = entries.length > 0;
  // Trecho fixado com valor em reais da lei nunca vai sozinho: a ficha do ano entra junto, e o aviso sai abaixo.
  const showsLegalValue = (e: Entry): boolean => (e.doc.normId === LEI_14133 && /R\$\s?\d/.test(e.passage.text)) || (year >= 2027 && e.doc.normId === LC_123 && e.art === "48");
  const ofYear = KNOWLEDGE_FICHAS.find((f) => ANNUAL_VALUES_FICHAS.includes(f.id) && isFichaCurrent(f, asOf));
  // Ano escrito na pergunta ("limite em 2026"): a ficha daquele ano entra identificada, ao lado da vigente e nunca no lugar dela.
  const isAnnual = (e: Entry): boolean => KNOWLEDGE_FICHAS.some((f) => f.normId === e.doc.normId && ANNUAL_VALUES_FICHAS.includes(f.id));
  const otherYears = entries.some((e) => showsLegalValue(e) || isAnnual(e)) ? [...new Set([...question.matchAll(OTHER_YEAR)].map((m) => Number(m[1])))].filter((y) => y !== year) : [];
  for (const f of KNOWLEDGE_FICHAS) if (ANNUAL_VALUES_FICHAS.includes(f.id) && otherYears.includes(Number(f.validFrom?.slice(0, 4))) && !entries.some((e) => e.doc.normId === f.normId)) entries.push(fichaEntry(f, 0.6, asOf));
  const pastValues = entries.filter((e) => isAnnual(e) && e.doc.status !== "vigente");
  if (ofYear && (entries.some(showsLegalValue) || pastValues.length > 0) && !entries.some((e) => e.doc.normId === ofYear.normId)) entries.push(fichaEntry(ofYear, 0.5, asOf));

  // 3. O que a busca por palavras trouxe, sem as fontes alheias à pergunta.
  const outside = dropOutsideDomain && !pinned && isOutsideDomain(question, params.query);
  const missingDecision = cited.missing.filter((m) => !isRevokedNorm(m));
  const onlyMissing = !pinned && (missingDecision.length > 0 || notices.some((n) => n.code === "artigo_inexistente")) ;
  if (!outside && !(dropOutsideDomain && onlyMissing)) {
    const docById = new Map(pkg.documents.map((d) => [d.documentId, d]));
    const requested = new Set(scope?.requestedDiplomas ?? []);
    const relevant = pkg.retrievedPassages.map((p, i) => ({ p, c: pkg.citations[i]!, doc: docById.get(p.documentId)! }))
      .filter((x) => requested.has(x.p.normId) || isRelevantSource(x.p.normId, q, scope?.intent, x.doc.jurisdiction));
    const top = Math.max(0, ...relevant.map((x) => x.p.score));
    const isTribunal = (bindingLevel: string): boolean => bindingLevel === "prejulgado_tce" || bindingLevel === "orientacao";
    let extras = 0;
    for (const x of [...relevant].sort((a, b) => Number(isTribunal(b.doc.bindingLevel)) - Number(isTribunal(a.doc.bindingLevel)) || b.p.score - a.p.score || a.p.blockId.localeCompare(b.p.blockId))) {
      const art = articleNumber(x.p.identifier);
      if (entries.length >= MAX_PASSAGES || entries.some((e) => e.doc.normId === x.p.normId && art !== null && e.art === art)) continue;
      // Fonte pedida pela pessoa (tribunal, município) não disputa vaga por pontuação.
      const asked = isTribunal(x.doc.bindingLevel) || x.doc.jurisdiction === "municipal";
      if (pinned && !asked && (topics.length === 0 || (art !== null && (OUTDATED_PARTS[art] !== undefined || AMENDS_OTHER_LAW.test(art))) || x.p.score < top * EXTRA_MIN_RELATIVE_SCORE || extras >= MAX_EXTRA_WITH_PINS || entries.filter((e) => e.doc.normId === x.p.normId).length >= (params.maxPassagesPerDocument ?? 3))) continue;
      if (!asked) extras++;
      const d = byNorm.get(x.p.normId);
      const b = d && officialBlocks(d).find((y) => y.id === x.p.blockId);
      if (d && b && art !== null) {
        const c = articleExcerpts(textOf(b), { asOf, terms, maxChars, maxChunks: 1 }).chunks[0];
        if (c) entries.push(entryOf(d, b.id, b.title, excerptIdentifier(b.title, c.paths), c.text, x.p.score, art, c.paths));
      } else {
        entries.push({ passage: x.p, doc: x.doc, citation: x.c, explain: pkg.explainability.find((e) => e.documentId === x.p.documentId)!, art, paths: [] });
      }
    }
  }

  // 4. Avisos.
  if (cited.assumedIssuer.length > 0) notices.push({ code: "orgao_presumido", lowersSeal: true, text: `${cited.assumedIssuer.join(", ")}: a pergunta não diz o tribunal, e considerei a do TCU, que é a do acervo. Se for de outro tribunal, diga qual.` });
  for (const s of SPECIAL_LAWS) if (s.pattern.test(foldText(question))) notices.push({ code: "lei_especial", lowersSeal: true, text: `${s.subject}: a matéria tem lei própria (${s.law}), que não está no acervo. O que aparece aqui é só a Lei nº 14.133/2021; confira a lei própria.` });
  const covers = coversQuestion(question, entries.map((e) => `${e.doc.title} ${e.passage.text}`).join(" "), topics);
  if (cited.missing.some(isRevokedNorm)) notices.push({ code: "lei_revogada", lowersSeal: /\bart(?:igo|s)?\b/.test(foldText(question)), text: "As Leis nº 8.666/1993 e nº 10.520/2002 foram revogadas em 30/12/2023. Elas só seguem valendo para contratos e processos alcançados pela transição dos arts. 190 e 191 da Lei nº 14.133/2021, e o texto delas não está no acervo." });
  if (missingDecision.length > 0) notices.push({ code: "norma_fora_do_acervo", lowersSeal: true, text: `${missingDecision.map((m) => m.label).join(", ")}: não está no acervo consultado. Não confirmo que existe nem o que diz; confira na fonte oficial ou anexe o texto.` });
  if (/\btcu\b|tribunal de contas da uniao/.test(q) && !entries.some((e) => e.doc.authority === "Tribunal de Contas da União")) notices.push({ code: "sem_acervo_tcu", lowersSeal: true, text: "O acervo não tem decisão nem manual do TCU em texto legível sobre este ponto. Consulte licitacoesecontratos.tcu.gov.br ou anexe a decisão." });
  if (entries.some((e) => e.doc.normId === MANUAL_TCE)) notices.push({ code: "manual_tce_antigo", lowersSeal: true, text: "O manual do TCE-PR do acervo é de 2021 e foi escrito sob a Lei nº 8.666/1993, já revogada. Não use como regra da Lei nº 14.133/2021." });
  const outdated = [...new Set(entries.filter((e) => e.doc.normId === LEI_14133).flatMap((e) => [e.art!, ...e.paths.map((p) => `${e.art}.${p}`)]).filter((k) => OUTDATED_PARTS[k]))];
  if (outdated.length > 0) notices.push({ code: "redacao_desatualizada", lowersSeal: true, text: `A redação de ${outdated.map((k) => `art. ${k.replace(".", ", ")}`).join(" e ")} da Lei nº 14.133/2021 mudou com a ${[...new Set(outdated.map((k) => OUTDATED_PARTS[k]))].join(" e a ")}, que ainda não está no texto do acervo. Confira a redação atual no Planalto.` });
  if (incomplete) notices.push({ code: "trecho_incompleto", lowersSeal: true, text: "Nem tudo o que a pergunta alcança coube nos trechos lidos. Abra a fonte oficial para ver os dispositivos por inteiro, ou pergunte um por vez." });
  if (year >= 2027 && entries.some((e) => e.doc.normId === LC_123 && (e.art === "48" || e.art === "49"))) notices.push({ code: "lc238_vigente", lowersSeal: false, text: "Desde 1º/01/2027 o teto da licitação exclusiva para ME/EPP é o valor do art. 75, I, da Lei nº 14.133/2021 (Lei Complementar nº 238/2026), e não mais R$ 80.000,00. A mesma lei admite licitação só para MEI até a metade do valor do art. 75, II. Para processo iniciado antes, confirme a regra de transição." });
  if (year >= 2027 && entries.some((e) => e.doc.normId === PREJULGADO_27 && /80\.000/.test(e.passage.text))) notices.push({ code: "prejulgado_valor_antigo", lowersSeal: false, text: "O Prejulgado nº 27 do TCE-PR e as decisões que ele cita falam em R$ 80.000,00 porque são anteriores à Lei Complementar nº 238/2026. Esse valor não é o teto de 2027; o restante do entendimento precisa ser lido com essa ressalva." });
  if (entries.some(showsLegalValue)) notices.push({ code: "valores_anuais", lowersSeal: !ofYear, text: annualValuesNotice(year) });
  if (pastValues.length > 0 || otherYears.length > 0) {
    const missing = otherYears.filter((y) => !pastValues.some((e) => KNOWLEDGE_FICHAS.some((f) => f.normId === e.doc.normId && f.validFrom?.startsWith(String(y)))));
    notices.push({ code: "valores_de_outro_ano", lowersSeal: true, text: [
      ...pastValues.map((e) => `${e.doc.title}: ${e.passage.identifier.replace(" (ficha)", "")}, que não valem em ${year}.`),
      ...(missing.length > 0 ? [`Os valores de ${missing.join(" e ")} não estão no acervo consultado.`] : []),
      "Confira na fonte oficial qual ano se aplica ao seu processo.",
    ].join(" ") });
  }
  if (outside) notices.push({ code: "fora_da_materia", lowersSeal: true, text: "A pergunta parece estar fora de licitações e contratos públicos, que é a matéria do Tira-Dúvidas. Se houver relação, diga qual é a contratação." });

  // 5. Mesmo contrato de contexto, refeito: o hash cobre versão da curadoria, trechos e avisos.
  const documents = [...new Map(entries.map((e) => [e.doc.documentId, e.doc])).values()].sort((a, b) => a.documentId.localeCompare(b.documentId));
  const explainability = [...new Map(entries.map((e) => [e.doc.documentId, e.explain])).values()].sort((a, b) => a.documentId.localeCompare(b.documentId));
  const included = [...new Set(documents.map((d) => d.normId))].sort();
  const audit: ConsultationKnowledgeAudit = {
    version: CONSULTATION_KNOWLEDGE_VERSION, year, topics: topics.map((t) => t.id), pinned, covers, notices,
    provenance: Object.fromEntries(documents.map((d) => [d.documentId, provenanceOf(d)])),
  };
  return createContextPackage({
    correlationId: pkg.correlationId, tenantId: pkg.tenantId, municipality: pkg.municipality, state: pkg.state, businessDomain: pkg.businessDomain,
    taskType: pkg.taskType, hierarchy: [...pkg.hierarchy], documents, explainability,
    retrievedPassages: entries.map((e) => e.passage), citations: entries.map((e) => e.citation),
    metadata: {
      ...pkg.metadata, maxPassageScore: Math.max(0, ...entries.map((e) => e.passage.score)),
      ...(pinned ? { topPassageGenericContainer: false } : {}),
      ...(scope ? { sourceScope: { ...scope, includedNormIds: included, discardedNormIds: [...applicable].filter((n) => !included.includes(n)).sort() } } : {}),
      consultationKnowledge: audit,
    },
  });
}

/** O trecho guarda o artigo ("Art. 75º"); a citação diz também quais incisos e parágrafos estão nele. */
function entryOf(d: IngestedDocument, blockId: string, title: string, identifier: string, text: string, score: number, art: string, paths: readonly string[]): Entry {
  // O acervo grava as leis como "referencia" (campo sem preenchimento): aqui a lei geral chega à IA como norma obrigatória. Decreto e
  // instrução normativa federais ficam como estão, porque não obrigam o município por si sós.
  const o = { ...d.official, bindingLevel: d.official.documentType === "lei" || d.official.documentType === "lei_complementar" ? "mandatory" as const : d.official.bindingLevel };
  const lineageId = d.knowledgeDocument.lineageId;
  return {
    art, paths, passage: { documentId: o.documentId, normId: o.normId, blockId: `${blockId}#${paths.join("|")}`, identifier: title, text, score },
    doc: { documentId: o.documentId, normId: o.normId, title: o.title, authority: o.authority, jurisdiction: o.jurisdiction, version: o.version, bindingLevel: o.bindingLevel, status: o.status },
    citation: { documentId: o.documentId, reference: `${o.title} — ${identifier}`, authority: o.authority, version: o.version, jurisdiction: o.jurisdiction, bindingLevel: o.bindingLevel, lineageId },
    explain: { documentId: o.documentId, reason: `Documento aplicável (${o.jurisdiction}); dispositivo selecionado pela curadoria ou pela busca.`, authority: o.authority, version: o.version, bindingLevel: o.bindingLevel, lineageId },
  };
}

/** Ano civil escrito na pergunta. Número e data de norma ("14.133 de 2021", "30 de dezembro de 2026"), valor e quantidade não são ano de referência. */
const OTHER_YEAR = /(?<![\d/.-]|R\$ ?|\d,? de |\d[º°]? de (?:janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro) de )(20\d{2})(?![\d/]|[.,]\d| ?(?:reais|mil\b|unidades|itens))/gi;
function fichaEntry(f: KnowledgeFicha, score: number, asOf: string): Entry {
  const documentId = `ficha:${f.id}`;
  const version = `ficha v${f.version}`;
  const common = { documentId, authority: f.authority, version, jurisdiction: f.jurisdiction, bindingLevel: f.bindingLevel };
  const lineageId = createHash("sha256").update(JSON.stringify(f)).digest("hex").slice(0, 32);
  return {
    art: null, paths: [], passage: { documentId, normId: f.normId, blockId: `${documentId}@${f.version}:${lineageId.slice(0, 8)}`, identifier: f.identifier, text: f.text, score },
    doc: { ...common, normId: f.normId, title: f.title, status: isFichaCurrent(f, asOf) ? "vigente" : "fora_da_vigencia" },
    citation: { ...common, reference: `${f.title} — ${f.identifier}`, lineageId },
    explain: { ...common, reason: "Ficha curada do Tira-Dúvidas, com endereço oficial e data de conferência.", lineageId },
  };
}
const isFichaCurrent = (f: KnowledgeFicha, asOf: string): boolean => (!f.validFrom || f.validFrom <= asOf) && (!f.validUntil || asOf <= f.validUntil);
const ME_EPP = /\bepp\b|\bme\b ?(?:\/|e epp)|microempres|pequeno porte|microempreendedor|\bmei\b|lc ?123|complementar n?\S* ?123|tratamento (?:favorecid|diferenciad)|empate ficto/;
const PRICE = /pesquisa|cotac|orcament|preco|valor estimad|estimativa/;
/** Fonte específica só acompanha pergunta do assunto dela. Lei geral sempre pode. */
function isRelevantSource(normId: string, q: string, intent: string | undefined, jurisdiction: string): boolean {
  const tcuOnly = /\btcu\b|tribunal de contas da uniao/.test(q) && !/\btce\b|estado do parana|tribunal de contas do estado/.test(q);
  if (jurisdiction === "municipal") return ME_EPP.test(q) || intent === "municipal";
  switch (normId) {
    case LC_123: return ME_EPP.test(q);
    case PREJULGADO_27: return !tcuOnly && (ME_EPP.test(q) || /prejulgad/.test(q));
    case IN_65: return PRICE.test(q);
    case DECRETO_SRP: return true; // o roteamento de escopo já exige relação com registro de preços
    case MANUAL_TCE: return intent === "jurisprudencial" && !tcuOnly && !/prejulgad|acordao|sumula/.test(q);
    case MANUAL_TCU: return intent === "jurisprudencial";
    default: return true;
  }
}

/** Lei, lei complementar, decreto e instrução normativa. O `bindingLevel` do acervo não serve: vem sem preenchimento para elas. */
const NORM_IDS = /^(?:lei|lc|decreto|in)-/;
function provenanceOf(d: ContextDocument): SourceProvenance {
  const f = KNOWLEDGE_FICHAS.find((x) => `ficha:${x.id}` === d.documentId);
  const nature = f?.normId.startsWith("adi-") ? "Decisão do STF" : d.jurisdiction === "municipal" ? "Norma municipal"
    : f?.normId.startsWith("sumula") || d.bindingLevel === "prejulgado_tce" ? "Entendimento de tribunal de contas"
      : NORM_IDS.test(d.normId) ? "Norma" : "Orientação técnica";
  if (f) return { nature, url: f.url, note: `${f.scope} ${f.verification === "texto_oficial" ? "Conferido no texto oficial" : "Conferido em página oficial, sem confronto com o Diário Oficial,"} em ${f.consultedAt.split("-").reverse().join("/")}.` };
  const s = CORPUS_SOURCE_STATUS[d.normId];
  return { nature, url: s?.url ?? "", note: s?.note ?? (d.jurisdiction === "municipal" ? "Vale só para este município." : "") };
}
