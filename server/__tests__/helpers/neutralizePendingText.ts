/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * O Relatório de Pesquisa de Preços tem duas afirmações que o modelo não consegue comprovar (alcance da pesquisa e declaração pessoal do
 * responsável): a minuta as deixa pendentes e uma pessoa as resolve no texto. Nas suítes de MECANISMO a resolução usa texto neutro,
 * que não declara revisão. Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { draftContentHash } from "../../domain/generatedDocument";

/** Só estas duas pendências são esperadas com o processo completo; qualquer outra derruba a suíte. */
const EXPECTED = [
  "[REVISAR: alcance da pesquisa, sem restrição a microempresas, empresas de pequeno porte ou interessados, a conferir]",
  "[REVISAR: declaração pessoal do responsável pela pesquisa ainda não feita]",
];
const NEUTRAL = "[texto sintético de teste de mecanismo; sem revisão humana]";

/** Conteúdo a emitir: o mesmo texto sem pendência, ou o texto gravado pela edição governada. */
export async function neutralizePesquisaPending(
  caller: any, p: { readonly processId: string; readonly kind: string; readonly content: string; readonly idempotencyKey: string; readonly subjectKind?: "direta" },
): Promise<string> {
  if (p.kind !== "pesquisa_precos" || !p.content.includes("[REVISAR")) return p.content;
  const content = EXPECTED.reduce((t, mark) => t.split(mark).join(NEUTRAL), p.content);
  if (content.includes("[REVISAR")) throw new Error(`pendência inesperada na Pesquisa de Preços: ${/\[REVISAR[^\]]*\]/.exec(content)?.[0]}`);
  const { document } = await caller.procurementProcess.saveReviewableDraft({
    processId: p.processId, kind: p.kind, content, expectedContentHash: draftContentHash(p.content), idempotencyKey: p.idempotencyKey, ...(p.subjectKind ? { subjectKind: p.subjectKind } : {}),
  });
  return document.content as string;
}
