/**
 * Contrato SOMENTE LEITURA da Central de Julgamento para outros módulos (assistente de chat, painéis).
 *
 * Devolve situação, contagens e referências, sem texto de documento, sem CNPJ e sem nada que possa ser gravado. Quem chama
 * informa o órgão já autorizado no servidor e recebe um caminho interno para levar a pessoa à tela. Versão no próprio retorno.
 * Órgão sem a Central liberada recebe `exists: false`.
 */
import { findWorkspaceByProcess, pageStates } from "../../db/bidJudgmentRepository";
import { effectiveResult } from "../../domain/bidJudgment/pendencies";
import { isFiscal } from "../../domain/bidJudgment/phaseSequence";
import { isReadable, PENDING_LABEL, RECOMMENDATION_LABEL, RESULT_LABEL, type CheckResult } from "../../domain/bidJudgment/types";
import { isJudgmentCentralEnabled } from "./availability";
import { assessedOf, basisOf, comparisonOf, engineeringOf, fiscalNoteOf, loadCentral, matrixOutdated, noticeSkipped, noticeUnread } from "./judgmentService";

export const JUDGMENT_READ_CONTRACT = "julgamento-leitura-1";
export interface JudgmentSummary {
  readonly contract: typeof JUDGMENT_READ_CONTRACT; readonly exists: boolean; readonly link: string; readonly matrixRevision: number | null; readonly matrixReviewed: boolean;
  /** Edital mudou depois da matriz; páginas do edital sem leitura. */ readonly matrixOutdated: boolean; readonly noticeUnreadPages: number; /** Edital ou retificação deixado de fora por alguém. */ readonly noticeSkippedDocuments: number;
  readonly bidders: readonly {
    readonly key: string; readonly name: string; readonly results: Readonly<Partial<Record<CheckResult, number>>>; readonly outdated: number; readonly toConfirm: number; readonly unreadPages: number; /** Documentos que falta terminar de ler ou que não abriram. */ readonly pendingDocuments: number;
    readonly pendings: readonly { readonly code: string; readonly title: string; readonly state: string }[]; readonly proposalPoints: number; readonly engineeringPoints: number;
  }[];
  readonly notice: string;
}
const NOTICE = "Situação da verificação, não decisão. Habilitar, inabilitar, aceitar ou desclassificar é ato da autoridade.";
export const judgmentLink = (processId: string, bidderKey?: string, requirementKey?: string): string => {
  const q = new URLSearchParams({ ...(bidderKey ? { licitante: bidderKey } : {}), ...(requirementKey ? { requisito: requirementKey } : {}) }).toString();
  return `/central-julgamento/${encodeURIComponent(processId)}${q ? `?${q}` : ""}`;
};

export async function getJudgmentSummary(p: { organizationId: number; processId: string }): Promise<JudgmentSummary> {
  const row = (await isJudgmentCentralEnabled(p.organizationId)) ? await findWorkspaceByProcess(p.organizationId, p.processId) : null, link = judgmentLink(p.processId);
  if (!row) return { contract: JUDGMENT_READ_CONTRACT, exists: false, link, matrixRevision: null, matrixReviewed: false, matrixOutdated: false, noticeUnreadPages: 0, noticeSkippedDocuments: 0, bidders: [], notice: NOTICE };
  const c = await loadCentral({ organizationId: p.organizationId, workspaceId: row.id });
  const bidders = await Promise.all([...c.bidders].map(async ([key, b]) => {
    const { basis, docs } = await basisOf(c, key), assessed = assessedOf(c, key, basis), results: Partial<Record<CheckResult, number>> = {};
    for (const a of assessed) { const r = effectiveResult(a); results[r] = (results[r] ?? 0) + 1; }
    const states = await pageStates(c.scope, docs.map((d) => d.id));
    return {
      key, name: b.value.name, results, outdated: assessed.filter((a) => a.stale).length, toConfirm: assessed.filter((a) => a.review?.findingRevision !== a.findingRevision && a.finding.result !== "nao_aplicavel").length,
      unreadPages: states.filter((s) => !isReadable(s.state) && !c.acks.has(`${s.documentId}:${s.page}`)).length, pendingDocuments: docs.filter((d) => d.status !== "lido").length,
      pendings: [...c.pendings.values()].map((x) => x.value).filter((x) => x.bidderKey === key).map((x) => ({ code: x.code, title: x.requirementTitle, state: PENDING_LABEL[x.state] })),
      proposalPoints: comparisonOf(c, key)?.points.filter((x) => x.severity === "divergencia").length ?? 0, engineeringPoints: engineeringOf(c, key)?.points.filter((x) => x.severity === "divergencia" || x.severity === "risco").length ?? 0,
    };
  }));
  return { contract: JUDGMENT_READ_CONTRACT, exists: true, link, matrixRevision: c.matrix?.revision ?? null, matrixReviewed: c.matrix?.value.reviewed ?? false, matrixOutdated: matrixOutdated(c), noticeUnreadPages: noticeUnread(c), noticeSkippedDocuments: noticeSkipped(c), bidders, notice: NOTICE };
}

export interface FindingExplanation { readonly contract: typeof JUDGMENT_READ_CONTRACT; readonly requirement: string; readonly clause: string; readonly result: string; readonly recommendation: string; readonly rationale: string; readonly where: readonly string[]; readonly outdated: boolean; readonly confirmedByPerson: boolean; readonly link: string; readonly notice: string }
/** Por que a verificação deu este resultado, com arquivo e página, sem reproduzir o documento. */
export async function explainFinding(p: { organizationId: number; processId: string; bidderKey: string; requirementKey: string }): Promise<FindingExplanation | null> {
  const row = (await isJudgmentCentralEnabled(p.organizationId)) ? await findWorkspaceByProcess(p.organizationId, p.processId) : null; if (!row) return null;
  const c = await loadCentral({ organizationId: p.organizationId, workspaceId: row.id }); if (!c.bidders.has(p.bidderKey)) return null;
  const { basis } = await basisOf(c, p.bidderKey), a = assessedOf(c, p.bidderKey, basis).find((x) => x.requirement.key === p.requirementKey); if (!a) return null;
  return {
    contract: JUDGMENT_READ_CONTRACT, requirement: a.requirement.title, clause: a.requirement.clause, result: RESULT_LABEL[effectiveResult(a)], recommendation: RECOMMENDATION_LABEL[a.finding.recommendation], rationale: a.finding.rationale,
    where: a.finding.evidences.map((e) => `${e.fileName}, página ${e.page}`), outdated: a.stale, confirmedByPerson: a.review?.findingRevision === a.findingRevision, link: judgmentLink(p.processId, p.bidderKey, p.requirementKey), notice: isFiscal(a.requirement) ? `${fiscalNoteOf(c, p.bidderKey)} ${NOTICE}` : NOTICE,
  };
}
