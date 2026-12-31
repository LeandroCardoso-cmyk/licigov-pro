/** Relatório consolidado do licitante, em Markdown para o motor de exportação comum (DOCX e PDF). */
import { effectiveResult, type Assessed } from "./pendencies";
import type { EngineeringAnalysis } from "./engineering";
import type { ProposalComparison } from "./proposal";
import { formatBRL } from "../money";
import { br, formatCnpj, formatDate } from "./textTools";
import { plain, REVIEW_NOTICE } from "./drafts";
import { BLOCK_LABEL, BLOCKS, PENDING_LABEL, RECOMMENDATION_LABEL, RESULT_LABEL, type Bidder, type DeclaredFact, type JudgmentSettings, type Pending, type Requirement } from "./types";

const cell = (s: string): string => plain(s).replace(/\|/g, "/") || "não informado";
export interface CoverageView { readonly documents: number; readonly pagesTotal: number; readonly native: number; readonly ocr: number; readonly unread: number; readonly acknowledged: number; readonly pendingDocuments: number }
export interface ReportInput {
  readonly processNumber: string; readonly object: string; readonly settings: JudgmentSettings; readonly bidder: Bidder; readonly matrixRevision: number; readonly matrixReviewed: boolean;
  /** O que falta no próprio edital: retificação fora da matriz, página sem leitura. */
  readonly noticeGaps: readonly string[];
  /** Momento da regularidade fiscal deste licitante; vazio quando a lista não a exige. */
  readonly fiscalNote: string;
  /** Todas as exigências vigentes: a que não foi analisada aparece como tal. */
  readonly requirements: readonly Requirement[]; readonly assessed: readonly Assessed[]; readonly pendings: readonly Pending[]; readonly coverage: CoverageView; readonly proposal: ProposalComparison | null; readonly engineering: EngineeringAnalysis | null; readonly facts: readonly DeclaredFact[];
}
const FACT: Readonly<Record<DeclaredFact["type"], string>> = { habilitacao: "Habilitação", inabilitacao: "Inabilitação", aceitacao: "Aceitação da proposta", desclassificacao: "Desclassificação", diligencia_enviada: "Diligência enviada", lance_final: "Lance final", manifestacao_tecnica: "Manifestação do responsável técnico" };

export function buildReport(r: ReportInput): string {
  const c = r.coverage, out: string[] = [];
  out.push("# Relatório de apoio ao julgamento", "", REVIEW_NOTICE, "", "## 1. Identificação", "",
    `Processo: ${cell(r.processNumber)}`, "", `Objeto: ${cell(r.object)}`, "", `Certame: ${cell(r.settings.noticeNumber)}`, "", `Licitante: ${plain(r.bidder.name)}, CNPJ ${formatCnpj(r.bidder.cnpj)}`, "",
    `Data de referência da habilitação: ${r.settings.referenceDate ? formatDate(r.settings.referenceDate) : "não informada"}`, "",
    `Matriz de requisitos: versão ${r.matrixRevision}, ${r.matrixReviewed ? "com dúvidas resolvidas por pessoa" : "com dúvidas ainda não resolvidas"}`, "",
    ...(r.noticeGaps.length ? [`Atenção: ${r.noticeGaps.join("; ")}. A lista de requisitos pode estar incompleta.`, ""] : []));
  out.push("## 2. O que foi lido", "", `${c.documents} documento(s), ${c.pagesTotal} página(s): ${c.native} com texto próprio, ${c.ocr} por OCR, ${c.unread} sem leitura${c.acknowledged ? ` e ${c.acknowledged} conferida(s) por pessoa sem texto` : ""}.${c.pendingDocuments ? ` ${c.pendingDocuments} documento(s) ainda em leitura.` : ""}`, "",
    c.unread || c.pendingDocuments ? "A leitura está incompleta. Nada pode ser dado como ausente com base neste relatório." : "\"Não localizado\" quer dizer que a busca não encontrou, não que o documento não exista.", "");
  out.push("## 3. Verificação por requisito", "");
  for (const b of BLOCKS) {
    const rows = r.assessed.filter((a) => a.requirement.block === b), missing = r.requirements.filter((x) => x.block === b && !r.assessed.some((a) => a.requirement.key === x.key)); if (!rows.length && !missing.length) continue;
    out.push(`### ${BLOCK_LABEL[b]}`, "", "| Requisito | Resultado | Conferência | Providência sugerida |", "| --- | --- | --- | --- |");
    for (const a of rows) {
      const seen = a.review?.findingRevision === a.findingRevision;
      out.push(`| ${a.requirement.key}. ${cell(a.requirement.title)} (${cell(a.requirement.clause)}) | ${RESULT_LABEL[effectiveResult(a)]}${!seen && effectiveResult(a) === "conforme" ? " na leitura automática" : ""}${a.stale ? " (desatualizado)" : ""} | ${seen ? "Conferido por pessoa" : a.finding.origin === "ia" ? "Pendente; análise assistida" : "Pendente"} | ${RECOMMENDATION_LABEL[a.finding.recommendation]} |`);
    }
    for (const m of missing) out.push(`| ${m.key}. ${cell(m.title)} (${cell(m.clause)}) | ${RESULT_LABEL[m.applicability === "nao_aplicavel" ? "nao_aplicavel" : "nao_analisado"]} | Pendente | ${m.applicability === "nao_aplicavel" ? "Nenhuma providência sugerida" : "Analisar"} |`);
    out.push("", ...(b === "B" && r.fiscalNote ? [plain(r.fiscalNote), ""] : []));
    for (const a of rows.filter((x) => effectiveResult(x) !== "conforme" && effectiveResult(x) !== "nao_aplicavel")) {
      const e = a.finding.evidences[0];
      out.push(`**${a.requirement.key}.** ${plain(a.finding.rationale)}${e ? ` Onde: ${plain(e.fileName)}, página ${e.page}.` : ""}${a.review?.note && a.review.findingRevision === a.findingRevision ? ` Nota da conferência: ${plain(a.review.note)}` : ""}`, "");
    }
  }
  out.push("## 4. Pendências", "");
  if (!r.pendings.length) out.push("Nenhuma pendência registrada.", "");
  else { out.push("| Código | Requisito | Situação | Rodada |", "| --- | --- | --- | --- |", ...r.pendings.map((p) => `| ${p.code} | ${cell(p.requirementTitle)} (${cell(p.clause)}) | ${PENDING_LABEL[p.state]} | ${p.round} |`), "", ...r.pendings.flatMap((p) => [`**${p.code}.** ${plain(p.problem)} ${p.conditionNote}`, ""])); }
  if (r.proposal) {
    const t = r.proposal.totals, m = (v: number | null) => (v === null ? "não informado" : formatBRL(v));
    out.push("## 5. Proposta", "", `Referência: ${m(t.referenceCents)}. Inicial: ${m(t.initialCents)}. Lance final declarado: ${m(t.finalBidCents)}. Ajustada: ${m(t.adjustedCents)}.`, "",
      ...(r.proposal.points.length ? ["| Código | Item | Campo | Apontamento |", "| --- | --- | --- | --- |", ...r.proposal.points.slice(0, 200).map((p) => `| ${p.code} | ${cell(p.item)} | ${p.field} | ${cell(p.message)} |`)] : ["Nenhuma diferença foi apontada na comparação."]), "",
      ...(r.proposal.points.length > 200 ? [`Mais ${r.proposal.points.length - 200} apontamento(s) estão na tela.`, ""] : []), "Preço dentro da referência não significa proposta aceitável: a aceitabilidade é avaliada pela autoridade.", "");
  }
  if (r.engineering) {
    out.push("## 6. Planilha, BDI e cronograma", "", ...(r.engineering.points.length ? ["| Código | Assunto | Apontamento | Base |", "| --- | --- | --- | --- |", ...r.engineering.points.slice(0, 200).map((p) => `| ${p.code} | ${p.area} | ${cell(p.message)} | ${cell(p.basis || "conta direta")} |`)] : ["Nenhuma diferença foi apontada."]), "");
    if (r.engineering.curve.length) out.push("| Período | Proposta (% acumulado) | Orçamento (% acumulado) | Diferença (p.p.) |", "| --- | --- | --- | --- |", ...r.engineering.curve.map((x) => `| ${x.period} | ${br(x.proposalPercent)} | ${x.referencePercent ? br(x.referencePercent) : "sem referência"} | ${x.deviationPp ? br(x.deviationPp) : "sem referência"} |`), "");
    out.push(r.engineering.recommendation, "", `Fórmula de BDI usada: ${r.engineering.bdi.formula}. A conferir em fonte primária por responsável técnico.`, "");
  }
  if (r.facts.length) out.push("## 7. Atos registrados como fato declarado", "", ...r.facts.map((f) => `- ${FACT[f.type]}${f.lot ? ` (${plain(f.lot)})` : ""}: ${plain(f.authority)}, em ${formatDate(f.date)}. Referência: ${plain(f.reference)}.${f.valueCents !== null ? ` Valor: ${formatBRL(f.valueCents)}.` : ""}`), "");
  out.push("## Decisão", "", "[REVISAR: decisão, motivação e autoridade competente]");
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}
