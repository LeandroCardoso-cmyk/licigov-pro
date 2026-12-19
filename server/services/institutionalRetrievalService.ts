/**
 * Institutional Retrieval Service — recuperação de evidências para o contexto dos copilotos.
 *
 * GOV-017 / Prompt 12 — INTEGRIDADE DA EVIDÊNCIA. Antes, cinco funções devolviam conteúdo FIXO (processos
 * "2024/0042"/"2024/0078", "TR-2024/0001"/"TR-2024/0015", textos genéricos e sempre Art. 18 / Art. 6º, XXIII)
 * carimbado com o `organizationId` de quem pedia — fixtures apresentadas como histórico real do órgão, enviadas
 * ao provider de IA, exibidas ao servidor e usadas para calcular uma "confiança" sintética. Agora:
 *
 *  - só entram evidências de FONTES REAIS: (a) o Knowledge Graph do próprio tenant (consultas filtradas por
 *    organizationId — dado institucional do órgão) e (b) o Official Knowledge Corpus (textos normativos oficiais em
 *    `data/`, via a Institutional Knowledge Integration Layer, que só resolve norma municipal do PRÓPRIO tenant);
 *  - fontes sem implementação real (documentos, TRs, histórico de processos, templates) retornam AUSÊNCIA EXPLÍCITA
 *    (lista vazia) — nunca exemplo demonstrativo. Fixtures de teste ficam nos testes, injetadas explicitamente
 *    (corpus: `__setAuthoringCorpusForTests`; KG: banco isolado/mocks);
 *  - cada item carrega a CLASSE da evidência (`evidenceClass`) — norma oficial ≠ conhecimento institucional do órgão;
 *    `organizationId` passa a significar o ESCOPO da consulta (o tenant que pediu), nunca a autoria do conteúdo;
 *  - a pontuação é `relevance`/`similarity` TEXTUAL da recuperação — não é confiança, probabilidade de acerto nem
 *    conformidade jurídica.
 */
import { createHash } from "crypto";
import {
  searchKnowledgeNodes,
  getEdgesForNodes,
  getNodesByIds,
} from "../db/knowledgeGraph";
import { getAuthoringCorpus } from "./authoring/authoringCorpus";
import { citationWithNature, legalSourceNatureOf, type LegalSourceNature } from "../domain/officialCorpus/legalSourceNature";
import { resolveInstitutionalContextPackage } from "./institutionalIntegration/institutionalKnowledgeIntegration";

/**
 * Classe da evidência (o que ela É — nunca misturar):
 *  - `norma_oficial`: trecho verbatim de FONTE OFICIAL do corpus (verificável). Nem toda fonte oficial é norma: a natureza
 *    (norma × prejulgado × orientação × referência) segue em `sourceNature` (PROMPT 13 / 15.4);
 *  - `conhecimento_institucional`: nó/relação do Knowledge Graph do PRÓPRIO órgão (dado do tenant).
 */
export type EvidenceClass = "norma_oficial" | "conhecimento_institucional";

export interface RetrievedChunk {
  readonly id: string;
  readonly content: string;
  /** Relevância TEXTUAL da recuperação (ponderada) — não é confiança. */
  readonly similarity: number;
  readonly source: string;
  readonly chunkType: string;
  /** Tenant em cujo ESCOPO a consulta foi feita (não atesta autoria institucional do conteúdo). */
  readonly organizationId: number;
  readonly evidenceClass: EvidenceClass;
  /** PROMPT 13 / 15.4 — natureza da fonte oficial (norma × prejulgado × orientação × referência); só em `norma_oficial`. */
  readonly sourceNature?: LegalSourceNature;
}

export interface LegalRef {
  readonly id: string;
  /** Diploma/documento oficial de origem (título do corpus). */
  readonly lawRef: string;
  /** Dispositivo/trecho identificado no corpus (ex.: "Art. 75"). */
  readonly article: string;
  readonly text: string;
  /** Relevância TEXTUAL do trecho para a consulta (determinística) — não é confiança jurídica. */
  readonly relevance: number;
  /** `corpus_oficial:<normId>` — proveniência verificável. */
  readonly source: string;
  /** Referência citável completa (título — dispositivo). */
  readonly citation: string;
  readonly jurisdiction: string;
  readonly bindingLevel: string;
  readonly organizationId: number;
  readonly evidenceClass: "norma_oficial";
  /** PROMPT 13 / 15.4 — natureza canônica derivada do `bindingLevel` do corpus (nunca promovida a vinculante por padrão). */
  readonly sourceNature: LegalSourceNature;
  /** Órgão emissor (ex.: "Congresso Nacional", "TCU", "TCE-PR"). */
  readonly authority: string;
}

export interface SimilarTR {
  readonly id: string;
  readonly trNumber: string;
  readonly description: string;
  readonly similarity: number;
  readonly organizationId: number;
}

export interface HistoryItem {
  readonly id: string;
  readonly processNumber: string;
  readonly description: string;
  readonly date: string;
  readonly relevance: number;
  readonly organizationId: number;
}

export interface EvidenceItem {
  readonly id: string;
  readonly content: string;
  readonly confidence: number;
  readonly source: string;
  readonly type: string;
  readonly organizationId: number;
}

function generateId(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 20);
}

/**
 * Documentos institucionais do órgão: NÃO há fonte real de recuperação implementada.
 * Ausência explícita (nunca texto demonstrativo atribuído ao tenant).
 */
export function retrieveFromDocuments(_query: string, _orgId: number): RetrievedChunk[] {
  return [];
}

/** Máximo de trechos normativos devolvidos por consulta (ordenados por relevância textual). */
const MAX_LEGAL_REFS = 6;
const MAX_LEGAL_TEXT_CHARS = 700;

/**
 * Guarda de legibilidade: trechos com texto corrompido (ex.: extração OCR/encoding defeituosa de um manual)
 * não são evidência utilizável — descartados em vez de enviados ao provider/exibidos ao servidor.
 */
function isReadablePassage(text: string): boolean {
  const sample = text.slice(0, 400);
  if (sample.trim().length < 20) return false;
  const letters = (sample.match(/[A-Za-zÀ-ÿ\s.,;:()º°ª§\-–0-9]/g) ?? []).length;
  return letters / sample.length >= 0.9;
}

/**
 * Base normativa REAL: trechos verbatim do Official Knowledge Corpus recuperados pela Institutional Knowledge
 * Integration Layer (mesma camada usada pela autoria estruturada DFD/ETP/TR/Edital). O escopo é resolvido para o
 * tenant (federal/estadual + municipal apenas do próprio tenant). Sem corpus/sem trecho ⇒ lista vazia.
 */
export function retrieveFromLegal(query: string, orgId: number): LegalRef[] {
  if (!query.trim()) return [];
  let pkg;
  try {
    pkg = resolveInstitutionalContextPackage(getAuthoringCorpus(), {
      tenantId: orgId, taskType: "copilot_legal_grounding", query, correlationId: `legal-grounding:${orgId}`,
    });
  } catch {
    return []; // corpus indisponível ⇒ ausência explícita (nunca referência inventada)
  }
  const docById = new Map(pkg.documents.map((d) => [d.documentId, d]));
  const refs: LegalRef[] = [];
  pkg.retrievedPassages.forEach((p, i) => {
    const doc = docById.get(p.documentId);
    if (!doc || !isReadablePassage(p.text)) return;
    const citation = pkg.citations[i]?.documentId === p.documentId ? pkg.citations[i].reference : `${doc.title} — ${p.identifier}`;
    refs.push({
      id: generateId(`legal-${orgId}-${p.documentId}-${p.blockId}`),
      lawRef: doc.title,
      article: p.identifier,
      text: p.text.length > MAX_LEGAL_TEXT_CHARS ? `${p.text.slice(0, MAX_LEGAL_TEXT_CHARS)}…` : p.text,
      relevance: Math.round(p.score * 1000) / 1000,
      source: `corpus_oficial:${p.normId}`,
      citation,
      jurisdiction: doc.jurisdiction,
      bindingLevel: doc.bindingLevel,
      organizationId: orgId,
      evidenceClass: "norma_oficial",
      sourceNature: legalSourceNatureOf(doc.bindingLevel).nature,
      authority: doc.authority,
    });
  });
  return refs.sort((a, b) => b.relevance - a.relevance || a.id.localeCompare(b.id)).slice(0, MAX_LEGAL_REFS);
}

/** TRs semelhantes do órgão: sem fonte real implementada ⇒ ausência explícita. */
export function retrieveFromTRs(_query: string, _orgId: number): SimilarTR[] {
  return [];
}

/**
 * Histórico de processos do órgão: sem fonte real implementada nesta camada ⇒ ausência explícita.
 * (GOV-017: nunca devolver processo fictício como histórico do tenant.)
 */
export function retrieveFromHistory(_query: string, _orgId: number): HistoryItem[] {
  return [];
}

export function retrieveFromCATMAT(
  _query: string,
  _orgId: number
): RetrievedChunk[] {
  return [];
}

/** Templates institucionais: sem fonte real nesta camada (o motor documental tem o seu catálogo) ⇒ vazio. */
export function retrieveFromTemplates(_query: string, _orgId: number): RetrievedChunk[] {
  return [];
}

/**
 * Sprint 4.8.1 — Knowledge Graph lookup para o pipeline RAG.
 *
 * Busca nós relevantes no grafo, expande as arestas incidentes (adjacência) e
 * transforma nós + relacionamentos em evidências que enriquecem o retrieval.
 * Degradação graciosa: sem DB (getDb null) retorna []. Multi-tenant por orgId (consultas filtradas) e,
 * em defesa em profundidade, qualquer nó/aresta de outro tenant é descartado.
 */
export async function retrieveFromKnowledgeGraph(
  query: string,
  orgId: number
): Promise<RetrievedChunk[]> {
  const seeds = (await searchKnowledgeNodes(orgId, { query, limit: 5 })).filter((n) => n.organizationId === orgId);
  if (seeds.length === 0) return [];

  const seedIds = seeds.map((n) => n.id);
  const edges = (await getEdgesForNodes(seedIds, orgId)).filter((e) => e.organizationId === orgId);

  const neighborIds = new Set<string>();
  for (const e of edges) {
    neighborIds.add(e.sourceNodeId);
    neighborIds.add(e.targetNodeId);
  }
  for (const id of seedIds) neighborIds.delete(id);

  const neighbors = (await getNodesByIds([...neighborIds], orgId)).filter((n) => n.organizationId === orgId);
  const nodeById = new Map([...seeds, ...neighbors].map((n) => [n.id, n]));

  const chunks: RetrievedChunk[] = [];

  for (const seed of seeds) {
    chunks.push({
      id: generateId(`kg-node-${seed.id}`),
      content: seed.description ? `${seed.title}: ${seed.description}` : seed.title,
      similarity: seed.confidence,
      source: "knowledge_graph",
      chunkType: seed.nodeType,
      organizationId: orgId,
      evidenceClass: "conhecimento_institucional",
    });
  }

  for (const edge of edges) {
    const s = nodeById.get(edge.sourceNodeId);
    const t = nodeById.get(edge.targetNodeId);
    if (!s || !t) continue;
    const relation = `${s.title} —[${edge.relationshipType}]→ ${t.title}`;
    chunks.push({
      id: generateId(`kg-edge-${edge.id}`),
      content: edge.justification ? `${relation}: ${edge.justification}` : relation,
      similarity: edge.confidence * edge.weight,
      source: "knowledge_graph",
      chunkType: "graph_relationship",
      organizationId: orgId,
      evidenceClass: "conhecimento_institucional",
    });
  }

  return chunks;
}

export async function retrieveAll(
  query: string,
  orgId: number
): Promise<{
  chunks: RetrievedChunk[];
  legalRefs: LegalRef[];
  similarTRs: SimilarTR[];
  history: HistoryItem[];
  evidence: EvidenceItem[];
  graphChunks: RetrievedChunk[];
}> {
  const [chunks, legalRefs, similarTRs, history, graphChunks] = await Promise.all([
    Promise.resolve(retrieveFromDocuments(query, orgId)),
    Promise.resolve(retrieveFromLegal(query, orgId)),
    Promise.resolve(retrieveFromTRs(query, orgId)),
    Promise.resolve(retrieveFromHistory(query, orgId)),
    retrieveFromKnowledgeGraph(query, orgId),
  ]);

  // GOV-017 — `evidence` NÃO duplica mais os chunks (antes cada chunk era contado duas vezes, inflando a média).
  const evidence: EvidenceItem[] = [];

  return { chunks, legalRefs, similarTRs, history, evidence, graphChunks };
}

export function weightedMerge(
  sources: {
    chunks: RetrievedChunk[];
    legalRefs: LegalRef[];
    similarTRs: SimilarTR[];
    history: HistoryItem[];
    evidence: EvidenceItem[];
    graphChunks?: RetrievedChunk[];
  },
  weights?: Record<string, number>
): RetrievedChunk[] {
  const w = {
    chunks: weights?.chunks ?? 1.0,
    legal: weights?.legal ?? 1.2,
    trs: weights?.trs ?? 0.9,
    history: weights?.history ?? 0.7,
    evidence: weights?.evidence ?? 1.1,
    // Relacionamentos do grafo são evidências fortemente fundamentadas
    graph: weights?.graph ?? 1.15,
  };

  const merged: RetrievedChunk[] = [];

  for (const gchunk of sources.graphChunks ?? []) {
    merged.push({ ...gchunk, similarity: gchunk.similarity * w.graph });
  }

  for (const chunk of sources.chunks) {
    merged.push({ ...chunk, similarity: chunk.similarity * w.chunks });
  }

  for (const ref of sources.legalRefs) {
    merged.push({
      id: ref.id,
      content: `${citationWithNature(ref.citation, ref.bindingLevel)}: ${ref.text}`,
      similarity: ref.relevance * w.legal,
      source: ref.source,
      chunkType: "legal",
      organizationId: ref.organizationId,
      evidenceClass: "norma_oficial",
      sourceNature: ref.sourceNature,
    });
  }

  for (const tr of sources.similarTRs) {
    merged.push({
      id: tr.id,
      content: `${tr.trNumber}: ${tr.description}`,
      similarity: tr.similarity * w.trs,
      source: "similar_trs",
      chunkType: "tr",
      organizationId: tr.organizationId,
      evidenceClass: "conhecimento_institucional",
    });
  }

  for (const item of sources.history) {
    merged.push({
      id: item.id,
      content: `${item.processNumber}: ${item.description}`,
      similarity: item.relevance * w.history,
      source: "history",
      chunkType: "history",
      organizationId: item.organizationId,
      evidenceClass: "conhecimento_institucional",
    });
  }

  for (const ev of sources.evidence) {
    merged.push({
      id: ev.id,
      content: ev.content,
      similarity: ev.confidence * w.evidence,
      source: ev.source,
      chunkType: ev.type,
      organizationId: ev.organizationId,
      evidenceClass: "conhecimento_institucional",
    });
  }

  merged.sort((a, b) => b.similarity - a.similarity || a.id.localeCompare(b.id));

  return merged;
}
