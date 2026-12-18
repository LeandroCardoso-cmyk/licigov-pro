/**
 * MODEL-ONBOARDING-FAST-01 — apresentação do onboarding de modelos (puro e testável, sem DOM nem rede).
 *
 * Regras de UX: o aviso de primeiro acesso só APARECE (nunca escreve nada no servidor ao montar/logar); "Agora não" grava apenas uma preferência
 * LOCAL por usuário + órgão (nenhuma escrita no servidor); a adoção só ocorre após a pessoa ver a prévia e confirmar uma única vez.
 */
import { hasRoleAtLeast } from "./institutionalTemplatesView";
import type { AdoptionPlanItemView } from "./adoptionPlanView";

export const MODEL_ONBOARDING_DEFER_PREFIX = "licigov:modelOnboarding:deferred";
export const deferKey = (userId: number | string, organizationId: number | string): string => `${MODEL_ONBOARDING_DEFER_PREFIX}:${userId}:${organizationId}`;

export function isOnboardingDeferred(storage: Pick<Storage, "getItem"> | null, userId: number | string | null | undefined, organizationId: number | string | null | undefined): boolean {
  if (!storage || userId == null || organizationId == null) return false;
  try { return storage.getItem(deferKey(userId, organizationId)) === "true"; } catch { return false; }
}

export function deferOnboarding(storage: Pick<Storage, "setItem"> | null, userId: number | string | null | undefined, organizationId: number | string | null | undefined): void {
  if (!storage || userId == null || organizationId == null) return;
  try { storage.setItem(deferKey(userId, organizationId), "true"); } catch { /* storage indisponível: no pior caso o aviso reaparece */ }
}

/** Mostra o aviso só para quem pode preparar modelos, com módulo ligado, órgão SEM modelos e ao menos um modelo da plataforma não adotado. */
export function shouldOfferOnboarding(i: { enabled: boolean; canRegister: boolean; catalogCount: number | null; planItems: readonly AdoptionPlanItemView[]; deferred: boolean }): boolean {
  return i.enabled && i.canRegister && !i.deferred && i.catalogCount === 0 && i.planItems.some((p) => p.state === "NOT_ADOPTED");
}

/** Modelos recomendados para o primeiro acesso: os NÃO adotados (recomendados primeiro). A pessoa ainda vê a prévia antes de confirmar. */
export function recommendedForOnboarding(items: readonly AdoptionPlanItemView[]): string[] {
  const open = items.filter((i) => i.state === "NOT_ADOPTED" && i.action === "DERIVE");
  const rec = open.filter((i) => i.recommendation?.level === "RECOMMENDED");
  return (rec.length ? rec : open).map((i) => i.package.modelKey);
}

export interface AdoptionEffects { readonly makeAvailable: boolean; readonly bind: boolean }

/** Efeitos que o papel da pessoa permite pedir (o servidor confere de novo, inclusive a política do órgão). */
export function allowedEffects(role: string | null | undefined, floors: Readonly<Record<string, string>> | undefined): AdoptionEffects {
  return { makeAvailable: hasRoleAtLeast(role, floors?.available), bind: hasRoleAtLeast(role, floors?.bind) };
}

/** Vincular exige o modelo disponível: sem disponibilizar não há vínculo no mesmo comando. */
export function normalizeEffects(e: AdoptionEffects, allowed: AdoptionEffects): AdoptionEffects {
  const makeAvailable = e.makeAvailable && allowed.makeAvailable;
  return { makeAvailable, bind: makeAvailable && e.bind && allowed.bind };
}

/** Item da prévia (forma mínima usada no rótulo). */
export interface PreviewItemLike { readonly plannedEffects: readonly string[]; readonly blockers: readonly { readonly code: string }[] }

/**
 * Texto do botão = EXATAMENTE o que o servidor fará, derivado da PRÉVIA (efeitos planejados), não do pedido: conta só itens com algo a fazer;
 * com evidência jurídica exigida e ausente a disponibilização para na APROVAÇÃO, e o texto diz isso.
 */
export function confirmLabel(items: readonly PreviewItemLike[]): string {
  const act = items.filter((i) => i.plannedEffects.length > 0);
  if (act.length === 0) return "Nada a fazer";
  const has = (e: string) => act.some((i) => i.plannedEffects.includes(e));
  const approveOnly = act.filter((i) => i.plannedEffects.includes("MAKE_AVAILABLE")).every((i) => i.blockers.some((b) => b.code === "LEGAL_EVIDENCE_REQUIRED"));
  const verbs: string[] = [];
  if (has("PREPARE")) verbs.push("preparar");
  if (has("MAKE_AVAILABLE")) verbs.push(approveOnly ? "aprovar" : "disponibilizar");
  if (has("BIND")) verbs.push("usar");
  const phrase = verbs.length > 1 ? `${verbs.slice(0, -1).join(", ")} e ${verbs[verbs.length - 1]}` : verbs[0];
  const suffix = verbs.length === 1 && verbs[0] === "preparar" ? " como rascunho" : "";
  return `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)} ${act.length} modelo(s)${suffix}`;
}

/**
 * P1-MO-01 — a confirmação só vale para um resumo CORRENTE: com dados, sem carregamento/atualização em curso (cache anterior em tela),
 * sem erro, sem envio pendente, ainda sem resultado e com ao menos um item com efeito planejado. Usado no botão E no handler.
 */
export function previewConfirmable(s: { hasPreview: boolean; isFetching: boolean; hasError: boolean; isPending: boolean; done: boolean; items: readonly PreviewItemLike[] }): boolean {
  return s.hasPreview && !s.isFetching && !s.hasError && !s.isPending && !s.done && s.items.some((i) => i.plannedEffects.length > 0);
}

/** Rótulo de um efeito planejado para o item (a disponibilização com evidência jurídica pendente é só aprovação). */
export function effectLabel(effect: string, item: PreviewItemLike): string {
  if (effect === "MAKE_AVAILABLE" && item.blockers.some((b) => b.code === "LEGAL_EVIDENCE_REQUIRED")) return "aprovar (a disponibilização fica bloqueada até a evidência jurídica)";
  return EFFECT_LABEL[effect] ?? effect;
}

export const EFFECT_LABEL: Record<string, string> = {
  PREPARE: "criar o rascunho do órgão",
  MAKE_AVAILABLE: "aprovar e disponibilizar (dois registros distintos)",
  BIND: "usar automaticamente nos processos deste tipo",
};

export const PREVIEW_STATE_LABEL: Record<string, string> = {
  NOT_PREPARED: "Ainda não preparado",
  DRAFT_PREPARED: "Rascunho preparado",
  APPROVED_PENDING: "Aprovado, aguardando disponibilização",
  PUBLISHED_UNBOUND: "Disponível, sem uso automático",
  ACTIVE: "Em uso",
  UPDATE_AVAILABLE: "Atualização disponível",
  CUSTOMIZED: "Personalizado pelo órgão",
  IDENTITY_CONFLICT: "Identificador já usado por outro modelo",
};

export type CoordinatedOutcome = { readonly modelKey: string; readonly outcome: string; readonly message?: string | null; readonly code?: string | null };
export function coordinatedOutcomeLabel(r: CoordinatedOutcome): string {
  switch (r.outcome) {
    case "READY_BOUND": return "Pronto para uso";
    case "ALREADY_ACTIVE": return "Já estava em uso (nada alterado)";
    case "PREPARED": return "Rascunho criado";
    case "AVAILABLE_UNBOUND": return r.code === "BINDING_CONFLICT" ? "Disponível; o modelo que o órgão já usa foi mantido" : "Disponível (sem uso automático)";
    case "APPROVED_PENDING": return `Aprovado; disponibilização pendente${r.message ? `: ${r.message}` : ""}`;
    case "CONFLICT": return `Não alterado: ${r.message ?? "conflito com modelo existente"}`;
    case "BLOCKED": return `Bloqueado: ${r.message ?? "pendência"}`;
    default: return `Falhou, pode tentar de novo: ${r.message ?? "erro"}`;
  }
}
