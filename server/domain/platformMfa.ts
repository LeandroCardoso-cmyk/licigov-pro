/**
 * ADMIN-4 — MFA da equipe da PLATAFORMA (LiciGov Control Center): TOTP (RFC 6238 sobre HOTP RFC 4226) e códigos de
 * recuperação. Regras puras, sem banco e sem relógio implícito (o chamador informa o instante).
 *
 * - TOTP: HMAC-SHA1, 6 dígitos, passo de 30 s, janela de ±1 passo (tolerância de relógio do celular). O passo aceito
 *   é devolvido para o chamador gravar como `last_used_step` — o MESMO código (ou um passo anterior) nunca vale duas
 *   vezes (anti-replay).
 * - Segredo: 20 bytes aleatórios (160 bits, o recomendado pela RFC 4226), exibido em Base32 para cadastro manual no
 *   aplicativo autenticador. O segredo em claro só existe na memória do servidor durante a verificação.
 * - Recuperação: 10 códigos de uso único (formato XXXX-XXXX, alfabeto sem caracteres ambíguos); só o SHA-256 do
 *   código normalizado é persistido.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_WINDOW_STEPS = 1;
export const TOTP_SECRET_BYTES = 20;
export const RECOVERY_CODE_COUNT = 10;
export const MFA_ISSUER = "LiciGov Control Center";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** Sem 0/O, 1/I/L, 5/S, 8/B — legível em voz alta e no papel. */
const RECOVERY_ALPHABET = "ACDEFGHJKMNPQRTUVWXYZ2345679";

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Decodifica Base32 (RFC 4648; ignora espaços, hífens e `=`; caixa indiferente). Caractere inválido ⇒ null. */
export function base32Decode(text: string): Buffer | null {
  const clean = text.replace(/[\s=-]/g, "").toUpperCase();
  if (!clean) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): Buffer {
  return randomBytes(TOTP_SECRET_BYTES);
}

/** HOTP (RFC 4226) com truncamento dinâmico; `digits` dígitos com zeros à esquerda. */
export function hotp(secret: Uint8Array, counter: number, digits = TOTP_DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", secret).update(msg).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const code = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(code % 10 ** digits).padStart(digits, "0");
}

export function totpStep(nowMs: number, period = TOTP_PERIOD_SECONDS): number {
  return Math.floor(nowMs / 1000 / period);
}

export function totpAt(secret: Uint8Array, nowMs: number, digits = TOTP_DIGITS): string {
  return hotp(secret, totpStep(nowMs), digits);
}

/** Só dígitos, exatamente 6 (espaços internos tolerados: "123 456"). */
export function normalizeTotpCode(code: string): string | null {
  const c = code.replace(/\s/g, "");
  return /^\d{6}$/.test(c) ? c : null;
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * Verifica um código TOTP na janela ±1 passo. Devolve o passo casado, ou null. Passos `<= lastUsedStep` são
 * recusados (anti-replay: o mesmo código, ou um anterior, não vale de novo — nem dentro da janela).
 */
export function verifyTotp(
  secret: Uint8Array,
  code: string,
  nowMs: number,
  lastUsedStep: number | null,
): { ok: true; step: number } | { ok: false; reason: "format" | "mismatch" | "replay" } {
  const normalized = normalizeTotpCode(code);
  if (!normalized) return { ok: false, reason: "format" };
  const current = totpStep(nowMs);
  let replayed = false;
  for (let delta = -TOTP_WINDOW_STEPS; delta <= TOTP_WINDOW_STEPS; delta++) {
    const step = current + delta;
    if (step < 0) continue;
    if (safeEqual(hotp(secret, step), normalized)) {
      if (lastUsedStep !== null && step <= lastUsedStep) {
        replayed = true;
        continue;
      }
      return { ok: true, step };
    }
  }
  return { ok: false, reason: replayed ? "replay" : "mismatch" };
}

/** URI `otpauth://` para cadastro no aplicativo autenticador (rótulo = emissor:conta). */
export function totpProvisioningUri(secretBase32: string, accountLabel: string): string {
  const label = encodeURIComponent(`${MFA_ISSUER}:${accountLabel}`);
  const params = new URLSearchParams({
    secret: secretBase32, issuer: MFA_ISSUER, algorithm: "SHA1", digits: String(TOTP_DIGITS), period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ─── Códigos de recuperação ──────────────────────────────────────────────────

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    let raw = "";
    for (let i = 0; i < 8; i++) raw += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
    codes.add(`${raw.slice(0, 4)}-${raw.slice(4)}`);
  }
  return [...codes];
}

/** Normaliza (caixa, espaços, hífen) e valida o formato; inválido ⇒ null. */
export function normalizeRecoveryCode(code: string): string | null {
  const c = code.replace(/[\s-]/g, "").toUpperCase();
  if (c.length !== 8) return null;
  for (const ch of c) if (!RECOVERY_ALPHABET.includes(ch)) return null;
  return c;
}

export function hashRecoveryCode(normalized: string): string {
  return createHash("sha256").update(`licigov-mfa-recovery:${normalized}`).digest("hex");
}

/**
 * Código de recuperação persistido. ADMIN-4: `hash` = SHA-256 com prefixo (sem `alg`). ADMIN-6: `alg: "hmac-sha256"` e
 * `kid` da chave de proteção do MFA (ver `platformMfaCrypto.ts`). Nunca o código em claro.
 */
export type StoredRecoveryCode = { hash: string; usedAt: string | null; alg?: "hmac-sha256"; kid?: string };

/** Índice do código de recuperação ainda não usado que casa com `code`, ou -1. */
export function matchRecoveryCode(stored: readonly StoredRecoveryCode[], code: string): number {
  const normalized = normalizeRecoveryCode(code);
  if (!normalized) return -1;
  const h = hashRecoveryCode(normalized);
  return stored.findIndex((c) => c.usedAt === null && safeEqual(c.hash, h));
}

export function remainingRecoveryCodes(stored: readonly StoredRecoveryCode[]): number {
  return stored.filter((c) => c.usedAt === null).length;
}
