/**
 * Contratação direta LEGADA (catálogo `direct_contract_legal_articles`) — qual limite de VALOR se aplica a um artigo (domínio puro).
 *
 * DOC-MODELS §4: o caminho legado usava `article.includes("75, I")` (que casa também III e IV) e limites nominais de 2021 (R$ 100 mil /
 * R$ 50 mil), recusando contratações legítimas (ex.: emergência do inciso VIII limitada a R$ 50 mil) e aceitando valores acima do limite
 * vigente. Agora o inciso é lido EXATAMENTE e só os incisos I e II do art. 75 (dispensa em razão do valor) têm limite — resolvido do
 * conjunto de referência governado, nunca de constante. Os demais incisos não têm teto de valor no art. 75.
 */

export const ART75_VALUE_LOCATORS: Readonly<Record<"I" | "II", string>> = Object.freeze({
  I: "lei-14.133-2021/art-75/inc-I",
  II: "lei-14.133-2021/art-75/inc-II",
});

export type LegacyDispensaLimitRule =
  | { readonly kind: "GOVERNED_LIMIT"; readonly inciso: "I" | "II"; readonly canonicalLocator: string }
  | { readonly kind: "NO_VALUE_LIMIT"; readonly inciso: string }
  | { readonly kind: "UNRECOGNIZED"; readonly reason: string };

const ROMAN = /^[IVXLC]+$/;

/** Lê o inciso EXATO do art. 75 ("Art. 75, VIII" ⇒ VIII). O campo `inciso`, quando presente, precisa concordar com o texto do artigo. */
export function legacyDispensaLimitRule(article: { readonly article: string; readonly inciso?: string | null }): LegacyDispensaLimitRule {
  const m = /^\s*Art\.?\s*75\s*,\s*([IVXLC]+)\s*$/i.exec(article.article ?? "");
  if (!m) return { kind: "UNRECOGNIZED", reason: `artigo "${article.article}" não é um inciso do art. 75 reconhecível` };
  const inciso = m[1].toUpperCase();
  const declared = article.inciso?.trim().toUpperCase() || null;
  if (declared && (!ROMAN.test(declared) || declared !== inciso)) return { kind: "UNRECOGNIZED", reason: `inciso registrado (${declared}) diverge do artigo (${article.article})` };
  if (inciso === "I" || inciso === "II") return { kind: "GOVERNED_LIMIT", inciso, canonicalLocator: ART75_VALUE_LOCATORS[inciso] };
  return { kind: "NO_VALUE_LIMIT", inciso };
}

export type LegacyDispensaValueCheck =
  | { readonly status: "DENTRO_DO_LIMITE"; readonly limitCents: number; readonly sourceIdentifier: string; readonly asOfDate: string }
  | { readonly status: "ACIMA_DO_LIMITE"; readonly limitCents: number; readonly sourceIdentifier: string; readonly asOfDate: string }
  | { readonly status: "SEM_LIMITE_DE_VALOR"; readonly inciso: string }
  | { readonly status: "LIMITE_NAO_VERIFICADO"; readonly reasonCode: string; readonly reason: string; readonly asOfDate: string }
  | { readonly status: "ARTIGO_NAO_RECONHECIDO"; readonly reason: string };

export type ResolvedLimit =
  | { readonly status: "verificado"; readonly valueCents: number; readonly sourceIdentifier: string }
  | { readonly status: "sem_limite" }
  | { readonly status: "indisponivel"; readonly reasonCode: string; readonly reason: string };

/** Decisão pura, dado o limite já resolvido. `LIMITE_NAO_VERIFICADO` é pendência explícita (nunca um teto inventado). */
export function decideLegacyDispensaValue(rule: LegacyDispensaLimitRule, valueCents: number, resolved: ResolvedLimit | null, asOfDate: string): LegacyDispensaValueCheck {
  if (rule.kind === "UNRECOGNIZED") return { status: "ARTIGO_NAO_RECONHECIDO", reason: rule.reason };
  if (rule.kind === "NO_VALUE_LIMIT") return { status: "SEM_LIMITE_DE_VALOR", inciso: rule.inciso };
  if (!resolved || resolved.status === "indisponivel") {
    return { status: "LIMITE_NAO_VERIFICADO", reasonCode: resolved?.reasonCode ?? "LEGAL_REFERENCE_UNAVAILABLE", reason: resolved?.reason ?? "limite vigente não resolvido", asOfDate };
  }
  if (resolved.status === "sem_limite") return { status: "SEM_LIMITE_DE_VALOR", inciso: rule.inciso };
  return valueCents <= resolved.valueCents
    ? { status: "DENTRO_DO_LIMITE", limitCents: resolved.valueCents, sourceIdentifier: resolved.sourceIdentifier, asOfDate }
    : { status: "ACIMA_DO_LIMITE", limitCents: resolved.valueCents, sourceIdentifier: resolved.sourceIdentifier, asOfDate };
}

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function legacyDispensaValueMessage(c: LegacyDispensaValueCheck, valueCents: number): string {
  switch (c.status) {
    case "DENTRO_DO_LIMITE": return `Valor dentro do limite vigente em ${c.asOfDate} (${brl(c.limitCents)}; fonte: ${c.sourceIdentifier}).`;
    case "ACIMA_DO_LIMITE": return `Valor estimado (${brl(valueCents)}) excede o limite vigente em ${c.asOfDate} para dispensa em razão do valor (${brl(c.limitCents)}; fonte: ${c.sourceIdentifier}).`;
    case "SEM_LIMITE_DE_VALOR": return `O art. 75, ${c.inciso}, não fixa teto de valor; a hipótese depende dos requisitos próprios do inciso.`;
    case "LIMITE_NAO_VERIFICADO": return `Limite de valor vigente em ${c.asOfDate} não verificado (${c.reason}). Confira o valor atualizado antes de prosseguir; nenhum limite foi presumido.`;
    case "ARTIGO_NAO_RECONHECIDO": return `Fundamentação não reconhecida para verificação de valor: ${c.reason}.`;
  }
}
