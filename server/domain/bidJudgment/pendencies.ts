/**
 * Pendências de um licitante: numeração estável (P-01…), comparação após reapresentação e condição preexistente × posterior.
 * O problema original nunca é reescrito: cada rodada é uma revisão nova da mesma pendência.
 */
import { formatDate } from "./textTools";
import { RESULT_LABEL, type CheckResult, type Finding, type HumanReview, type Pending, type PendingState, type Requirement } from "./types";

export interface Assessed { readonly requirement: Requirement; readonly finding: Finding; readonly findingRevision: number; readonly review: HumanReview | null; readonly stale: boolean }

/** Vale a conferência da pessoa quando ela viu exatamente esta análise. Sem ela, resposta de IA conta como inconclusiva, diga o que disser. */
export const effectiveResult = (a: Pick<Assessed, "finding" | "findingRevision" | "review">): CheckResult =>
  a.review && a.review.findingRevision === a.findingRevision ? a.review.result : a.finding.origin === "ia" ? "inconclusivo" : a.finding.result;

/** Inconclusivo só vira pendência quando uma pessoa confirmou a dúvida: antes disso é trabalho interno, não pedido ao licitante. */
export function needsPending(a: Assessed): boolean {
  const r = effectiveResult(a), confirmed = a.review?.findingRevision === a.findingRevision;
  return r === "divergencia" || r === "nao_localizado" || (r === "inconclusivo" && !!confirmed);
}

const problemOf = (a: Assessed): string => {
  const reviewed = a.review?.findingRevision === a.findingRevision ? a.review.note.trim() : "";
  const failed = a.finding.checks.filter((c) => c.outcome === "falha").map((c) => c.detail).filter(Boolean);
  return (reviewed || failed.join(" ") || a.finding.rationale || RESULT_LABEL[a.finding.result]).slice(0, 1500);
};
const requestOf = (a: Assessed): string => {
  const doc = a.requirement.title, r = effectiveResult(a);
  if (r === "nao_localizado") return `Indicar em que arquivo e página consta "${doc}", ou esclarecer a ausência.`;
  return `Esclarecer ou complementar a informação sobre "${doc}", com o documento que a comprove.`;
};

/** Art. 64 da Lei 14.133/2021: diligência complementa informação de documento já apresentado, apura fato existente na abertura e atualiza validade expirada depois da entrega. */
export function conditionOf(a: Assessed, referenceDate: string | null): Pick<Pending, "condition" | "conditionNote"> {
  const expired = a.finding.checks.find((c) => c.label.startsWith("Validade") && c.outcome === "falha");
  if (effectiveResult(a) === "nao_localizado") {
    return { condition: "a_conferir", conditionNote: `Verifique se o documento já existia no marco${referenceDate ? ` (${formatDate(referenceDate)})` : ""}. Se a condição só passou a existir depois, a diligência não a supre.` };
  }
  const later = a.finding.checks.find((c) => c.outcome === "duvida" && c.label.startsWith("Validade") && c.detail.includes("depois do marco"));
  if (later) return { condition: "posterior", conditionNote: "O documento foi emitido depois do marco. Vale para atualizar documento vencido após a entrega, não para suprir condição que não existia: a autoridade avalia o cabimento (art. 64)." };
  if (expired) return { condition: "a_conferir", conditionNote: "O documento já estava vencido no marco. A atualização prevista no art. 64, II, trata de validade expirada depois do recebimento das propostas: a autoridade avalia o cabimento." };
  return { condition: "a_conferir", conditionNote: "Confirme se o que será apresentado comprova fato já existente no marco." };
}

export const RECTIFICATION_LABEL = "Retificação não consolidada";
const awaitsRectification = (f: Finding): boolean => { const open = f.checks.filter((c) => c.outcome !== "ok"); return open.length > 0 && open.every((c) => c.label === RECTIFICATION_LABEL); };

const nextCode = (used: readonly string[]): string => {
  const n = Math.max(0, ...used.map((c) => Number(c.slice(2)) || 0)) + 1; return `P-${String(n).padStart(2, "0")}`;
};

export interface PendingUpdate { readonly code: string; readonly pending: Pending; readonly isNew: boolean }
export interface ReconcileInput {
  readonly bidderKey: string; readonly matrixRevision: number; readonly assessed: readonly Assessed[]; readonly existing: readonly Pending[]; readonly referenceDate: string | null;
  /** Exigências vigentes na matriz: pendência de exigência retirada é encerrada, com o histórico guardado. */
  readonly requirements: readonly Requirement[];
  /** Documentos ligados por pessoa a cada pendência, no envio da resposta. */
  readonly responses: ReadonlyMap<string, readonly string[]>;
  /** Documentos vigentes de reapresentação: quando a análise já se apoia em um deles, a resposta está dada. */
  readonly resubmitted: ReadonlySet<string>;
}

/** Compara a verificação atual com a rodada anterior. Pendência que não mudou não gera revisão nova. */
export function reconcilePendencies(p: ReconcileInput): PendingUpdate[] {
  const out: PendingUpdate[] = [], used = p.existing.map((x) => x.code), current = new Map(p.requirements.map((r) => [r.key, r]));
  const close = (old: Pending, note: string) => { if (old.state !== "encerrada") out.push({ code: old.code, isNew: false, pending: { ...old, state: "encerrada", matrixRevision: p.matrixRevision, conditionNote: note } }); };
  for (const old of p.existing) {
    const r = current.get(old.requirementKey);
    if (!r) close(old, "A exigência não está mais na lista de requisitos do edital."); else if (r.applicability === "nao_aplicavel") close(old, "A exigência foi marcada como não aplicável na matriz.");
  }
  for (const a of p.assessed) {
    if (a.stale || !current.has(a.requirement.key) || a.requirement.applicability === "nao_aplicavel") continue;
    const old = p.existing.find((x) => x.requirementKey === a.requirement.key), result = effectiveResult(a);
    if (!old) {
      if (!needsPending(a)) continue;
      const code = nextCode(used); used.push(code);
      out.push({ code, isNew: true, pending: {
        code, bidderKey: p.bidderKey, requirementKey: a.requirement.key, requirementTitle: a.requirement.title, clause: a.requirement.clause, page: a.requirement.page,
        matrixRevision: p.matrixRevision, findingRevision: a.findingRevision, state: "aberta", problem: problemOf(a), request: requestOf(a), ...conditionOf(a, p.referenceDate),
        evidences: a.finding.evidences, answeredBy: [], round: 1,
      } });
      continue;
    }
    if (result === "nao_aplicavel") { close(old, "A exigência não se aplica a este licitante."); continue; }
    // Só conta como resposta o que foi ligado a ESTA pendência ou o documento reapresentado em que a análise já se apoia.
    const answers = [...(p.responses.get(old.code) ?? []), ...a.finding.evidences.map((e) => e.documentId).filter((d) => p.resubmitted.has(d))];
    const fresh = [...new Set(answers)].filter((d) => !old.answeredBy.includes(d)), answered = fresh.length > 0;
    // Só falta alguém ler a retificação: nada mudou no documento do licitante, e o que estava sanado não reabre por isso.
    if (old.state === "sanada" && !answered && awaitsRectification(a.finding) && a.review?.findingRevision !== a.findingRevision) continue;
    const reopened = old.state === "sanada" || old.state === "encerrada";
    if (reopened && result !== "conforme" && !needsPending(a) && !answered) { if (old.state === "encerrada") continue; }
    const state: PendingState = result === "conforme" ? "sanada" : answered ? resubmissionState(old, a, result) : reopened ? "aberta" : old.state;
    const problem = state === "sanada" ? old.problem : problemOf(a);
    if (state === old.state && problem === old.problem && !answered) continue;
    out.push({ code: old.code, isNew: false, pending: {
      ...old, ...(answered || reopened ? conditionOf(a, p.referenceDate) : {}), state, problem, findingRevision: a.findingRevision, matrixRevision: p.matrixRevision, evidences: a.finding.evidences,
      answeredBy: [...old.answeredBy, ...fresh].slice(-100), round: old.round + (answered ? 1 : 0),
    } });
  }
  return out;
}

function resubmissionState(old: Pending, a: Assessed, result: CheckResult): PendingState {
  if (result === "nao_analisado") return old.state === "encerrada" || old.state === "sanada" ? "aberta" : old.state;
  if (result === "inconclusivo") return "inconclusiva";
  if (result === "nao_localizado") return "nao_sanada";
  const passed = a.finding.checks.filter((c) => c.outcome === "ok" && c.label !== "Tipo do documento").length, failed = a.finding.checks.filter((c) => c.outcome === "falha").length;
  // Continua divergente: parcial só quando o motivo original deixou de falhar e sobrou outro.
  const oldReasonGone = failed > 0 && passed > 0 && !a.finding.checks.some((c) => c.outcome === "falha" && old.problem.includes(c.detail));
  return oldReasonGone ? "parcialmente_sanada" : "nao_sanada";
}
/** Pendência que ainda pede providência. */
export const isOpen = (p: Pending): boolean => p.state !== "sanada" && p.state !== "encerrada";

const end = (t: string): string => t.trim().replace(/[.;]+$/, "");
/** Só o que mudou entre duas análises da mesma exigência, em frases. */
export function findingDelta(before: Finding, after: Finding): string[] {
  const out: string[] = [];
  if (before.result !== after.result) out.push(`Resultado: de "${RESULT_LABEL[before.result]}" para "${RESULT_LABEL[after.result]}".`);
  for (const c of after.checks) {
    const b = before.checks.find((x) => x.label === c.label);
    if (!b) out.push(`Nova verificação: ${c.label}. ${c.detail}`.trim());
    else if (b.outcome !== c.outcome || b.detail !== c.detail) out.push(`${c.label}: antes, ${end(b.detail || b.outcome)}; agora, ${end(c.detail || c.outcome)}.`);
  }
  for (const b of before.checks) if (!after.checks.some((c) => c.label === b.label)) out.push(`Deixou de ser verificado: ${b.label}.`);
  return out;
}
