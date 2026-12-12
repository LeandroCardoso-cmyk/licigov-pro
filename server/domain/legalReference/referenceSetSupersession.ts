/**
 * DOC-MODELS §5 — preservação do HISTÓRICO na substituição de conjuntos de referência normativa (domínio puro).
 *
 * A ativação de um conjunto substitui ("superseded") os ativos anteriores da mesma lei/jurisdição, e a resolução por data só consulta
 * conjuntos ATIVOS. Sem esta guarda, ativar um conjunto de 2027 que não carregue as vigências de 2026 faria toda consulta de data de 2026
 * (processos, contratos e snapshots daquele exercício) falhar com `LEGAL_REFERENCE_VERSION_GAP`. Regra: o novo conjunto precisa
 *  (1) cobrir, na sua janela, toda a janela de cada conjunto substituído; e
 *  (2) conter, IDÊNTICOS (valor, vigência e fonte), todos os valores (overrides) dos conjuntos substituídos.
 * A atualização anual entra como NOVA janela de override (ex.: 2026 fechada em 31/12/2026 + 2027 aberta) — nunca sobrescrevendo a anterior.
 * Exceção única: o override anterior aberto (sem `effectiveTo`) pode ser FECHADO pelo novo conjunto, desde que o fechamento seja
 * imediatamente anterior ao início de outro override do mesmo dispositivo no novo conjunto (sem lacuna e sem sobreposição).
 */

export interface SetWindow { readonly version: number; readonly effectiveFrom: string; readonly effectiveTo: string | null }
export interface OverrideWindow {
  readonly canonicalLocator: string; readonly valueCents: number; readonly effectiveFrom: string; readonly effectiveTo: string | null;
  readonly sourceIdentifier: string; readonly sourceUrl: string;
}
export interface SupersessionIssue { readonly code: "SET_WINDOW_NOT_COVERED" | "OVERRIDE_MISSING" | "OVERRIDE_CHANGED" | "OVERRIDE_CLOSED_WITH_GAP"; readonly message: string }

const dayBefore = (iso: string): string => {
  const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10);
};
const covers = (outer: { effectiveFrom: string; effectiveTo: string | null }, inner: { effectiveFrom: string; effectiveTo: string | null }): boolean =>
  outer.effectiveFrom <= inner.effectiveFrom && (outer.effectiveTo === null || (inner.effectiveTo !== null && inner.effectiveTo <= outer.effectiveTo));

export function supersessionIssues(
  previous: readonly { readonly set: SetWindow; readonly overrides: readonly OverrideWindow[] }[],
  next: { readonly set: SetWindow; readonly overrides: readonly OverrideWindow[] },
): readonly SupersessionIssue[] {
  const issues: SupersessionIssue[] = [];
  for (const prev of previous) {
    if (prev.set.version === next.set.version) continue;
    if (!covers(next.set, prev.set)) {
      issues.push({ code: "SET_WINDOW_NOT_COVERED", message: `o conjunto v${next.set.version} (${next.set.effectiveFrom}…${next.set.effectiveTo ?? "aberto"}) não cobre a vigência do v${prev.set.version} (${prev.set.effectiveFrom}…${prev.set.effectiveTo ?? "aberto"}): datas históricas deixariam de resolver` });
    }
    for (const o of prev.overrides) {
      const same = next.overrides.find((n) => n.canonicalLocator === o.canonicalLocator && n.effectiveFrom === o.effectiveFrom);
      const label = `${o.canonicalLocator} desde ${o.effectiveFrom} (v${prev.set.version})`;
      if (!same) { issues.push({ code: "OVERRIDE_MISSING", message: `valor histórico ausente no novo conjunto: ${label}` }); continue; }
      if (same.valueCents !== o.valueCents || same.sourceIdentifier !== o.sourceIdentifier || same.sourceUrl !== o.sourceUrl) {
        issues.push({ code: "OVERRIDE_CHANGED", message: `valor histórico alterado no novo conjunto (valor ou fonte): ${label}` }); continue;
      }
      if (same.effectiveTo === o.effectiveTo) continue;
      if (o.effectiveTo !== null) { issues.push({ code: "OVERRIDE_CHANGED", message: `vigência histórica fechada alterada: ${label}` }); continue; }
      // anterior aberto, agora fechado: precisa haver sucessor do mesmo dispositivo começando no dia seguinte
      const successor = next.overrides.find((n) => n.canonicalLocator === o.canonicalLocator && same.effectiveTo !== null && dayBefore(n.effectiveFrom) === same.effectiveTo);
      if (!successor) issues.push({ code: "OVERRIDE_CLOSED_WITH_GAP", message: `vigência histórica fechada sem sucessor imediato: ${label} até ${same.effectiveTo}` });
    }
  }
  return issues;
}
