/** EXP-V21 B1 — credenciais opacas e PKCE. O valor em claro só existe na resposta ao aplicativo; o banco guarda SHA-256. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const sha256Hex = (value: string): string => createHash("sha256").update(value).digest("hex");

/** Prefixo identifica o tipo em varredura de vazamento de segredos; a entropia é de 256 bits. */
export function newSecret(kind: "code" | "access" | "refresh"): string {
  const prefix = { code: "lgc_", access: "lga_", refresh: "lgr_" }[kind];
  return `${prefix}${randomBytes(32).toString("base64url")}`;
}

export const CODE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const CODE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

export function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (!CODE_VERIFIER.test(verifier) || !CODE_CHALLENGE.test(challenge)) return false;
  const expected = Buffer.from(challenge);
  const actual = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** JSON com chaves ordenadas: mesmo conteúdo ⇒ mesmo hash. */
export function stableStringify(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v ?? null)).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}
