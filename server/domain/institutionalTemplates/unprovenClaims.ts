/**
 * LICIGOV-FAST MINUTA PRIMEIRO — afirmação de fato do modelo SEM registro que a comprove vira pendência explícita na composição.
 *
 * Alguns modelos publicados trazem, em texto fixo, fatos que só existem depois de alguém praticá-los (consulta ao CEIS/CNEP, declaração do
 * contratado, ausência de fracionamento). Sem o registro, a minuta não pode dizer que ocorreram.
 *
 * Como funciona (puro, sem I/O):
 *  - cada regra identifica o parágrafo pelo texto EXATO do modelo (`flattenInline`) e, dentro dele, o trecho `claim`; texto que mudou não casa e
 *    fica como está. Não há expressão regular sobre o documento nem alteração do modelo, da revisão, do vínculo ou dos hashes publicados;
 *  - com a evidência registrada, sai o texto original do modelo; sem ela, só o trecho é trocado por um marcador `[REVISAR: …]`, que o gate de
 *    emissão (`UNRESOLVED_MARKERS`) recusa;
 *  - depende SÓ dos valores canônicos, nunca do modo: a minuta e a revalidação da emissão produzem o mesmo texto (sem `COMPOSITION_DRIFT`).
 *
 * A evidência é a existência do registro feito por pessoa; não é conferência do conteúdo, que continua humana.
 * Cada domínio mantém as próprias regras (`unprovenClaims.direct.ts`, `unprovenClaims.contracts.ts`, `unprovenClaims.procurement.ts`).
 */
import type { Inline2 } from "./ast2";
import { textOnlyKey } from "./draftMarkers";
import { flattenInline } from "./candidateDerivation";
import { CONTRACT_UNPROVEN_CLAIMS } from "./unprovenClaims.contracts";
import { DIRECT_UNPROVEN_CLAIMS } from "./unprovenClaims.direct";
import { PROCUREMENT_UNPROVEN_CLAIMS } from "./unprovenClaims.procurement";
import type { ClaimValues, UnprovenClaimRule } from "./unprovenClaimTypes";

export type { ClaimValues, UnprovenClaim, UnprovenClaimRule } from "./unprovenClaimTypes";

/** Regras em vigor (uma por parágrafo de modelo). */
export const UNPROVEN_CLAIM_RULES: readonly UnprovenClaimRule[] = Object.freeze([...DIRECT_UNPROVEN_CLAIMS, ...CONTRACT_UNPROVEN_CLAIMS, ...PROCUREMENT_UNPROVEN_CLAIMS]);

const BY_PARAGRAPH: ReadonlyMap<string, UnprovenClaimRule> = new Map(UNPROVEN_CLAIM_RULES.map((r) => [r.paragraph, r]));

/** Marcador da afirmação não comprovada: diz o que falta, sem repetir a afirmação. */
export const unprovenClaimMark = (missing: string): string => `[REVISAR: ${missing}]`;

function replaceClaim(inline: readonly Inline2[], claim: string, text: string): Inline2[] {
  return inline.map((x): Inline2 => {
    if (x.t === "text") return x.v.includes(claim) ? { ...x, v: x.v.split(claim).join(text) } : x;
    if (x.t === "when") return { ...x, then: replaceClaim(x.then, claim, text) };
    if (x.t === "strong" || x.t === "em") return { ...x, v: replaceClaim(x.v, claim, text) };
    return x;
  });
}

/** Informações de que dependem os marcadores que `guardUnprovenClaims` escreve neste parágrafo (uma por marcador). */
export function unprovenClaimKeys(inline: readonly Inline2[], values: ClaimValues): readonly string[] {
  const rule = BY_PARAGRAPH.get(flattenInline(inline));
  return (rule?.claims ?? []).filter((c) => !c.proven(values) && c.otherwise?.(values) === undefined).map((c) => c.dependsOn ?? textOnlyKey(c.missing));
}

/** Parágrafo a renderizar: o do modelo ou, para cada afirmação sem evidência, o mesmo parágrafo com o marcador no lugar do trecho. */
export function guardUnprovenClaims(inline: readonly Inline2[], values: ClaimValues): readonly Inline2[] {
  const rule = BY_PARAGRAPH.get(flattenInline(inline));
  if (!rule) return inline;
  return rule.claims.reduce<readonly Inline2[]>(
    (acc, c) => (c.proven(values) ? acc : replaceClaim(acc, c.claim, c.otherwise?.(values) ?? `${c.before ?? ""}${unprovenClaimMark(c.missing)}${c.after ?? ""}`)), inline);
}
