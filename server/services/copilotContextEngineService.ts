/**
 * Sprint 4.9 — Copilot Context Engine Service
 *
 * Monta o contexto especializado de cada copiloto combinando o Institutional RAG
 * (retrieveAll) e o Procurement Knowledge Graph (searchKnowledgeNodes). O contexto
 * é fundamentado — nunca prompt cru. Degrada graciosamente sem DB.
 */

import { createHash } from "crypto";
import { LEGAL_SOURCE_NATURE_ORDER, legalSourceNatureHeading, type LegalSourceNature } from "../domain/officialCorpus/legalSourceNature";
import type { CopilotType } from "../domain/institutionalCopilot";
import { retrieveAll, weightedMerge, type RetrievedChunk, type LegalRef, type EvidenceClass } from "./institutionalRetrievalService";
import type { CopilotEvidenceCoverage } from "@shared/copilotAnalysis";
import { searchKnowledgeNodes } from "../db/knowledgeGraph";

export interface CopilotEvidence {
  readonly id: string;
  readonly content: string;
  readonly source: string;
  /** Relevância TEXTUAL ponderada da recuperação (não é confiança). */
  readonly relevance: number;
  readonly kind: string;
  /** GOV-017 — norma oficial (corpus) × conhecimento institucional do próprio órgão (KG). */
  readonly evidenceClass: EvidenceClass;
  /** PROMPT 13 / 15.4 — natureza da fonte oficial (apresentação e prompt nunca tratam orientação como norma). */
  readonly sourceNature?: LegalSourceNature;
}

export interface CopilotContext {
  readonly id: string;
  readonly organizationId: number;
  readonly copilotType: CopilotType;
  readonly query: string;
  readonly evidences: readonly CopilotEvidence[];
  readonly legalRefs: readonly LegalRef[];
  readonly graphNodeIds: readonly string[];
  readonly correlationId: string;
  readonly createdAt: string;
}

/** Pesos de fonte por domínio — cada especialista prioriza fontes distintas. */
const SOURCE_WEIGHTS: Record<CopilotType, Record<string, number>> = {
  juridico: { legal: 1.4, graph: 1.2, chunks: 0.9, trs: 0.7, history: 0.6 },
  tr_intelligence: { trs: 1.4, chunks: 1.1, graph: 1.1, legal: 1.0, history: 0.8 },
  planejamento: { chunks: 1.2, legal: 1.1, graph: 1.1, trs: 1.0, history: 1.0 },
  pregoeiro: { legal: 1.2, chunks: 1.0, graph: 1.1, trs: 0.9, history: 0.9 },
  pesquisa_precos: { history: 1.3, chunks: 1.1, trs: 1.0, graph: 0.9, legal: 0.8 },
  contratos: { chunks: 1.1, legal: 1.1, graph: 1.1, history: 1.0, trs: 0.9 },
  controle_interno: { legal: 1.3, graph: 1.2, chunks: 1.0, history: 1.0, trs: 0.8 },
  agente_contratacao: { legal: 1.2, chunks: 1.0, graph: 1.1, trs: 0.9, history: 0.8 },
};

export async function buildCopilotContext(params: {
  organizationId: number;
  copilotType: CopilotType;
  query: string;
  correlationId: string;
  maxEvidences?: number;
}): Promise<CopilotContext> {
  const { organizationId: orgId, copilotType, query, correlationId } = params;

  // 1) Institutional RAG (já inclui graphChunks do Knowledge Graph via retrieveAll)
  const retrieval = await retrieveAll(query, orgId);
  const weights = SOURCE_WEIGHTS[copilotType];
  const merged: RetrievedChunk[] = weightedMerge(retrieval, weights);

  // 2) Knowledge Graph — nós semente diretamente relevantes
  const graphNodes = await searchKnowledgeNodes(orgId, { query, limit: 10 });

  const maxEvidences = params.maxEvidences ?? 12;
  const evidences: CopilotEvidence[] = merged.slice(0, maxEvidences).map(chunk => ({
    id: chunk.id,
    content: chunk.content,
    source: chunk.source,
    relevance: chunk.similarity,
    kind: chunk.chunkType,
    evidenceClass: chunk.evidenceClass,
    ...(chunk.sourceNature ? { sourceNature: chunk.sourceNature } : {}),
  }));

  const id = createHash("sha256")
    .update(`cctx:${orgId}:${copilotType}:${correlationId}`)
    .digest("hex").slice(0, 20);

  return {
    id,
    organizationId: orgId,
    copilotType,
    query,
    evidences,
    legalRefs: retrieval.legalRefs,
    graphNodeIds: graphNodes.map(n => n.id),
    correlationId,
    createdAt: new Date().toISOString(),
  };
}

/** GOV-018 — cobertura de evidências REAIS por classe (substitui a "confiança" sintética). */
export function evidenceCoverageOf(context: CopilotContext): CopilotEvidenceCoverage {
  return {
    normative: context.evidences.filter(e => e.evidenceClass === "norma_oficial").length,
    institutional: context.evidences.filter(e => e.evidenceClass === "conhecimento_institucional").length,
  };
}

/**
 * Renderiza o contexto como bloco fundamentado para o prompt (nunca prompt cru). GOV-017 — separa a base normativa
 * oficial do conhecimento institucional do órgão e, quando este não existe, DECLARA a ausência ao provider (que não
 * pode presumir processos, documentos ou fatos do órgão).
 */
export function renderContextBlock(context: CopilotContext): string {
  const lines: string[] = [];
  lines.push(`# Contexto institucional (${context.copilotType})`);
  lines.push(`Consulta: ${context.query}`);
  const normative = context.evidences.filter(e => e.evidenceClass === "norma_oficial");
  const institutional = context.evidences.filter(e => e.evidenceClass === "conhecimento_institucional");
  lines.push("\n## Fontes oficiais recuperadas (trechos verbatim do corpus)");
  if (normative.length === 0) {
    lines.push("- Nenhum trecho de fonte oficial recuperado. Não cite dispositivos que não constem deste contexto sem sinalizá-los para conferência.");
  } else {
    // PROMPT 13 / 15.4 — agrupadas pela NATUREZA: só legislação/regulamentação é norma; prejulgado, orientação e manual
    // são fontes de apoio (não vinculantes como lei) — o provider não pode apresentá-los como norma obrigatória.
    for (const nature of LEGAL_SOURCE_NATURE_ORDER) {
      const group = normative.filter((e) => (e.sourceNature ?? "referencia") === nature);
      if (group.length === 0) continue;
      lines.push(`### ${legalSourceNatureHeading(nature)}`);
      for (const ev of group) lines.push(`- [${ev.source}] ${ev.content}`);
    }
    lines.push("Use prejulgados, orientações e manuais apenas como apoio interpretativo, identificando o emissor; nunca como norma obrigatória nem fora da jurisdição do órgão emissor.");
  }
  lines.push("\n## Conhecimento institucional do órgão");
  if (institutional.length === 0) {
    lines.push("- Nenhuma evidência institucional do órgão foi encontrada (sem histórico, documentos ou processos anteriores recuperados). NÃO presuma nem invente processos, números, documentos ou fatos do órgão.");
  } else {
    for (const ev of institutional) lines.push(`- [${ev.source}] ${ev.content}`);
  }
  return lines.join("\n");
}
