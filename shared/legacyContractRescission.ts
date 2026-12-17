/**
 * HOM-INTEGRATED-FAST-02-CLOSURE-01 — termo de rescisão do módulo LEGADO de contratos (`contractsRouter`, tabela `contracts`).
 *
 * Antes: `generation.generateRescission` gerava o texto e, na mesma chamada, gravava `status: "terminated"` e um log `terminated` —
 * a geração de uma MINUTA praticava/registrava a extinção, sem ato, autoridade ou evidência, e em qualquer situação (inclusive rascunho).
 * Agora (mesma semântica do fluxo canônico #408, `extinctionTermEligibility`): a rota só ELABORA a minuta, sem nenhum efeito sobre o
 * contrato, e só para contrato formalizado ainda produzindo efeitos. A extinção continua sendo o registro EXPLÍCITO da situação do
 * contrato, ato próprio e separado desta geração — nenhuma rota de efeitos nova é criada aqui.
 */

/** Situações do contrato legado (enum da tabela `contracts`). */
export type LegacyContractStatus = "draft" | "active" | "suspended" | "terminated" | "expired" | "completed";

/** Token estável (não traduzir; usado por testes e pelo cliente). */
export const LEGACY_RESCISSION_DRAFT_NOT_ELIGIBLE = "LEGACY_RESCISSION_DRAFT_NOT_ELIGIBLE";

/** Formalizado e produzindo efeitos: elabora-se a minuta do termo (sem efeito). */
const ELIGIBLE: readonly LegacyContractStatus[] = ["active", "suspended"];

const REASON: Readonly<Record<string, string>> = {
  draft: "O contrato ainda está em rascunho (não formalizado): não há contrato a rescindir.",
  terminated: "A situação do contrato já é \"Rescindido\": nenhum novo termo é gerado.",
  expired: "Contrato vencido: não há efeitos a rescindir.",
  completed: "Contrato concluído: não há efeitos a rescindir.",
};

export interface LegacyRescissionEligibility { readonly eligible: boolean; readonly reason: string | null }

/** Fail-closed: situação desconhecida/legada fora do enum não é elegível. */
export function legacyRescissionDraftEligibility(status: string | null | undefined): LegacyRescissionEligibility {
  if (status && (ELIGIBLE as readonly string[]).includes(status)) return { eligible: true, reason: null };
  return { eligible: false, reason: REASON[status ?? ""] ?? `Situação atual do contrato (${status ?? "desconhecida"}) não admite o termo de rescisão.` };
}

/**
 * Orientação verdadeira devolvida junto da minuta: o que a geração NÃO faz. Não aponta para tela inexistente — o módulo legado não oferece,
 * nesta jornada, o registro da situação do contrato.
 */
export const LEGACY_RESCISSION_DRAFT_NOTICE =
  "Minuta do termo de rescisão gerada para revisão: nenhuma situação do contrato foi alterada. A rescisão depende do ato assinado pela autoridade competente e não é registrada por esta tela.";
