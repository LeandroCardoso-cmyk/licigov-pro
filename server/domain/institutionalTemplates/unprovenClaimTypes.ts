/** Contrato das regras de afirmação não comprovada (`unprovenClaims.ts`). */
export type ClaimValues = Readonly<Record<string, unknown>>;

export interface UnprovenClaim {
  /** Trecho EXATO do modelo, contido em um único texto do parágrafo. */
  readonly claim: string;
  /** O que falta registrar (sem colchetes e sem repetir a afirmação como fato). */
  readonly missing: string;
  /** Texto do modelo que precisa continuar antes ou depois do marcador para a frase seguir legível. */
  readonly before?: string;
  readonly after?: string;
  /** Há registro que sustenta o trecho? Só valores canônicos; na dúvida, `false`. */
  readonly proven: (values: ClaimValues) => boolean;
  /** Registro completo que mostra OUTRO desfecho do mesmo fato: texto fixo que o descreve, sem pendência. `undefined` ⇒ marcador. */
  readonly otherwise?: (values: ClaimValues) => string | undefined;
  /** Informação de que o trecho depende (variável do catálogo, `doc:<tipo>`). Ausente ⇒ o próprio trecho é a informação (sem campo no modelo). */
  readonly dependsOn?: string;
}

export interface UnprovenClaimRule {
  /** Texto achatado EXATO do parágrafo no modelo (`flattenInline`). */
  readonly paragraph: string;
  readonly claims: readonly UnprovenClaim[];
}

/** Valor efetivamente registrado (texto em branco e quadro vazio não contam). */
export const isRecorded = (v: unknown): boolean =>
  v !== undefined && v !== null && (typeof v !== "string" || v.trim() !== "") && (!Array.isArray(v) || v.length > 0);

/**
 * O modelo afirma o fato, mas o catálogo não tem campo que o registre. A pendência permanece sempre: registro de outro fato não o comprova, ainda
 * que trate do mesmo assunto. Só uma pessoa, com o documento em mãos, substitui a pendência; a lacuna do modelo está descrita em cada regra.
 */
export const NO_EVIDENCE_FIELD = (): boolean => false;
