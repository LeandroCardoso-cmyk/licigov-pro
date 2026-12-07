/**
 * ADMIN-6 / A4 — chave do MFA desacoplada do segredo de sessão, versionada, com AAD por conta e rotação governada.
 * Puro (sem banco, sem env real): chaveiros montados com `buildMfaKeyring` e configuração sintética.
 */
import { describe, it, expect } from "vitest";
import { createCipheriv, randomBytes } from "node:crypto";
import { getPlatformMfaKeyConfig, type PlatformMfaKeyConfig } from "../../config/platformMfa";
import {
  buildMfaKeyring,
  decryptMfaSecret,
  deriveMfaKey,
  describeStoredSecret,
  encryptMfaSecret,
  matchStoredRecoveryCode,
  MfaKeyUnavailableError,
  mfaKeyStatus,
  protectRecoveryCode,
  recoveryCodesOnInactiveKey,
} from "../../services/security/platformMfaCrypto";
import { generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, normalizeRecoveryCode } from "../../domain/platformMfa";

const SESSION = "segredo-de-sessao-sintetico-com-mais-de-32-caracteres";
const DEDICATED = "chave-dedicada-do-mfa-sintetica-0123456789abcdef";
const DEDICATED_2 = "nova-chave-dedicada-do-mfa-sintetica-9876543210zyx";
const absent = { state: "absent" as const };
const cfg = (current?: string, previous?: string): PlatformMfaKeyConfig =>
  getPlatformMfaKeyConfig({ PLATFORM_MFA_ENCRYPTION_KEY: current, PLATFORM_MFA_ENCRYPTION_KEY_PREVIOUS: previous } as NodeJS.ProcessEnv);

/** Registro no formato v1 do ADMIN-4 (sem AAD, chave derivada do segredo de sessão) — reproduz o legado gravado. */
function legacyV1(secret: Buffer, root: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", deriveMfaKey(root), iv);
  const ct = Buffer.concat([c.update(secret), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

describe("configuração da chave dedicada (server/config)", () => {
  it("ausente, válida ou inválida — sem valor padrão; curta ou repetitiva é recusada", () => {
    expect(cfg().current).toEqual(absent);
    expect(cfg("   ").current).toEqual(absent);
    expect(cfg(DEDICATED).current).toEqual({ state: "valid", value: DEDICATED });
    expect(cfg("curta").current.state).toBe("invalid");
    expect(cfg("a".repeat(40)).current.state).toBe("invalid"); // pouca variedade
    expect(cfg(undefined, DEDICATED).previous).toEqual({ state: "valid", value: DEDICATED });
  });
});

describe("chaveiro e formato v2", () => {
  const secret = generateTotpSecret();

  it("sem chave dedicada: chave ativa derivada do segredo de sessão (compatível; ninguém bloqueado)", () => {
    const ring = buildMfaKeyring({ sessionSecret: SESSION, config: cfg() });
    expect(ring.active?.source).toBe("session_derived");
    expect(ring.active?.kid).toMatch(/^s[\w-]{11}$/);
    const enc = encryptMfaSecret(secret, 10, ring);
    expect(describeStoredSecret(enc)).toEqual({ format: "v2", kid: ring.active!.kid });
    expect(decryptMfaSecret(enc, 10, ring)).toMatchObject({ current: true });
    expect(mfaKeyStatus(ring, cfg())).toMatchObject({ protection: "session_derived", previousKeyConfigured: false, problem: null });
  });

  it("AAD por conta: o segredo copiado para outra conta não decifra", () => {
    const ring = buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED) });
    const enc = encryptMfaSecret(secret, 10, ring);
    expect(decryptMfaSecret(enc, 10, ring)?.secret.equals(secret)).toBe(true);
    expect(decryptMfaSecret(enc, 11, ring)).toBeNull();
  });

  it("chave dedicada: kid diferente do derivado, sem revelar a chave; o kid é estável para a mesma chave", () => {
    const a = buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED) });
    const b = buildMfaKeyring({ sessionSecret: "outro-segredo-de-sessao-com-mais-de-32-caracteres", config: cfg(DEDICATED) });
    expect(a.active?.source).toBe("dedicated");
    expect(a.active?.kid).toMatch(/^d[\w-]{11}$/);
    expect(a.active?.kid).toBe(b.active?.kid); // depende só da chave dedicada
    expect(a.active?.kid).not.toContain(DEDICATED.slice(0, 8));
    // Rotacionar o segredo de SESSÃO não afeta o que foi cifrado com a chave dedicada.
    expect(decryptMfaSecret(encryptMfaSecret(secret, 3, a), 3, b)?.secret.equals(secret)).toBe(true);
    expect(mfaKeyStatus(a, cfg(DEDICATED))).toMatchObject({ protection: "dedicated" });
  });

  it("separação de domínio: a chave de cifragem e a do HMAC dos códigos são distintas", () => {
    const ring = buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED) });
    expect(ring.active!.enc.equals(ring.active!.mac)).toBe(false);
    expect(ring.active!.enc.equals(deriveMfaKey(DEDICATED))).toBe(false); // e distinta da derivação v1
  });

  it("chave dedicada INVÁLIDA: nada de fallback silencioso — cadastrar recusa; registros existentes seguem legíveis", () => {
    const before = buildMfaKeyring({ sessionSecret: SESSION, config: cfg() });
    const stored = encryptMfaSecret(secret, 5, before);
    const broken = buildMfaKeyring({ sessionSecret: SESSION, config: cfg("curta") });
    expect(broken.active).toBeNull();
    expect(() => encryptMfaSecret(secret, 5, broken)).toThrow(MfaKeyUnavailableError);
    expect(() => protectRecoveryCode("ABCD-EFGH", broken)).toThrow(MfaKeyUnavailableError);
    expect(decryptMfaSecret(stored, 5, broken)?.secret.equals(secret)).toBe(true); // login de quem já tem MFA continua
    expect(mfaKeyStatus(broken, cfg("curta"))).toMatchObject({ protection: "invalid", activeKeyId: null });
    expect(mfaKeyStatus(broken, cfg("curta")).problem).toMatch(/PLATFORM_MFA_ENCRYPTION_KEY inválida/);
  });

  it("rotação: com _PREVIOUS a chave antiga só LÊ e o registro é marcado para recifrar; sem _PREVIOUS não lê", () => {
    const old = buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED) });
    const stored = encryptMfaSecret(secret, 8, old);
    const rotating = buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED_2, DEDICATED) });
    expect(decryptMfaSecret(stored, 8, rotating)).toMatchObject({ current: false });
    const reencrypted = encryptMfaSecret(secret, 8, rotating);
    expect(describeStoredSecret(reencrypted).kid).toBe(rotating.active!.kid);
    expect(decryptMfaSecret(reencrypted, 8, rotating)).toMatchObject({ current: true });
    const after = buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED_2) });
    expect(decryptMfaSecret(stored, 8, after)).toBeNull(); // rotação concluída cedo demais ⇒ recusa (nunca aceita código)
    expect(mfaKeyStatus(rotating, cfg(DEDICATED_2, DEDICATED)).previousKeyConfigured).toBe(true);
  });

  it("ligar a chave dedicada: registros derivados da sessão seguem legíveis e são recifrados no próximo uso", () => {
    const derived = buildMfaKeyring({ sessionSecret: SESSION, config: cfg() });
    const stored = encryptMfaSecret(secret, 4, derived);
    const dedicated = buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED) });
    expect(decryptMfaSecret(stored, 4, dedicated)).toMatchObject({ current: false });
  });

  it("formato v1 do ADMIN-4: só leitura (marcado para recifrar); outro segredo de sessão ⇒ null", () => {
    const v1 = legacyV1(secret, SESSION);
    expect(describeStoredSecret(v1)).toEqual({ format: "v1", kid: null });
    const ring = buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED) });
    const out = decryptMfaSecret(v1, 99, ring);
    expect(out?.secret.equals(secret)).toBe(true);
    expect(out?.current).toBe(false);
    expect(decryptMfaSecret(v1, 99, buildMfaKeyring({ sessionSecret: "segredo-de-sessao-rotacionado-com-32-caracteres", config: cfg() }))).toBeNull();
  });

  it("adulteração, kid desconhecido e formato inválido ⇒ null (falha fechada)", () => {
    const ring = buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED) });
    const parts = encryptMfaSecret(secret, 1, ring).split(".");
    const ct = Buffer.from(parts[4], "base64url");
    ct[0] ^= 1;
    expect(decryptMfaSecret([...parts.slice(0, 4), ct.toString("base64url")].join("."), 1, ring)).toBeNull();
    expect(decryptMfaSecret(["v2", "dDESCONHECIDO", ...parts.slice(2)].join("."), 1, ring)).toBeNull();
    expect(decryptMfaSecret("v2.a.b", 1, ring)).toBeNull();
    expect(describeStoredSecret("lixo")).toEqual({ format: "unknown", kid: null });
  });
});

describe("códigos de recuperação — HMAC com kid; legado SHA-256 verificável", () => {
  const ring = buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED) });

  it("protegido por HMAC (nunca o código em claro); confere com caixa/hífen livres; usado não confere", () => {
    const [code] = generateRecoveryCodes(1);
    const stored = protectRecoveryCode(code, ring);
    expect(stored).toMatchObject({ alg: "hmac-sha256", kid: ring.active!.kid, usedAt: null });
    expect(stored.hash).not.toContain(normalizeRecoveryCode(code)!);
    expect(stored.hash).not.toBe(hashRecoveryCode(normalizeRecoveryCode(code)!)); // não é o SHA-256 simples
    expect(matchStoredRecoveryCode([stored], code.toLowerCase().replace("-", " "), ring)).toBe(0);
    expect(matchStoredRecoveryCode([{ ...stored, usedAt: "2026-12-07T00:00:00Z" }], code, ring)).toBe(-1);
    expect(matchStoredRecoveryCode([stored], "ZZZZ-ZZZZ", ring)).toBe(-1);
    expect(matchStoredRecoveryCode([stored], "formato-invalido", ring)).toBe(-1);
  });

  it("legado do ADMIN-4 (SHA-256 sem alg) segue conferindo; HMAC de chave desconhecida não confere", () => {
    const [a, b] = generateRecoveryCodes(2);
    const legacy = { hash: hashRecoveryCode(normalizeRecoveryCode(a)!), usedAt: null };
    expect(matchStoredRecoveryCode([legacy], a, ring)).toBe(0);
    const foreign = protectRecoveryCode(b, buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED_2) }));
    expect(matchStoredRecoveryCode([foreign], b, ring)).toBe(-1);
    expect(matchStoredRecoveryCode([{ ...foreign, kid: undefined }], b, ring)).toBe(-1); // HMAC sem kid ⇒ recusa
  });
});

describe("códigos de recuperação × rotação de chave (achado da auditoria ADMIN-6)", () => {
  it("chave dedicada ligada e depois JWT_SECRET rotacionado: TOTP recifrado segue legível, mas códigos antigos só valem enquanto a chave deles existir — e isso é sinalizado ANTES", () => {
    const secret = generateTotpSecret();
    const [code] = generateRecoveryCodes(1);
    const derived = buildMfaKeyring({ sessionSecret: SESSION, config: cfg() });
    const stored = encryptMfaSecret(secret, 21, derived);
    const codes = [protectRecoveryCode(code, derived)];
    expect(recoveryCodesOnInactiveKey(codes, derived)).toBe(false); // tudo na chave ativa

    // 1) Owner configura a chave dedicada: TOTP recifra no próximo uso; os códigos continuam na chave derivada (legíveis).
    const dedicated = buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED) });
    const reencrypted = encryptMfaSecret(decryptMfaSecret(stored, 21, dedicated)!.secret, 21, dedicated);
    expect(matchStoredRecoveryCode(codes, code, dedicated)).toBe(0);
    expect(recoveryCodesOnInactiveKey(codes, dedicated)).toBe(true); // painel e conta avisam: gerar novos códigos

    // 2) Se o JWT_SECRET for rotacionado SEM gerar novos códigos: TOTP ok, códigos antigos deixam de valer (fail-closed).
    const rotated = buildMfaKeyring({ sessionSecret: "segredo-de-sessao-rotacionado-com-32-caracteres", config: cfg(DEDICATED) });
    expect(decryptMfaSecret(reencrypted, 21, rotated)?.secret.equals(secret)).toBe(true);
    expect(matchStoredRecoveryCode(codes, code, rotated)).toBe(-1);

    // 3) Caminho documentado: gerar novos códigos na chave dedicada ANTES da rotação ⇒ sobrevivem a ela.
    const [fresh] = generateRecoveryCodes(1);
    const renewed = [protectRecoveryCode(fresh, dedicated)];
    expect(recoveryCodesOnInactiveKey(renewed, dedicated)).toBe(false);
    expect(matchStoredRecoveryCode(renewed, fresh, rotated)).toBe(0);
  });

  it("legado SHA-256, códigos usados e configuração inválida não geram aviso", () => {
    const [a, b] = generateRecoveryCodes(2);
    const dedicated = buildMfaKeyring({ sessionSecret: SESSION, config: cfg(DEDICATED) });
    const derived = buildMfaKeyring({ sessionSecret: SESSION, config: cfg() });
    expect(recoveryCodesOnInactiveKey([{ hash: hashRecoveryCode(normalizeRecoveryCode(a)!), usedAt: null }], dedicated)).toBe(false);
    expect(recoveryCodesOnInactiveKey([{ ...protectRecoveryCode(b, derived), usedAt: "2026-12-07T00:00:00Z" }], dedicated)).toBe(false);
    const broken = buildMfaKeyring({ sessionSecret: SESSION, config: cfg("curta") });
    expect(recoveryCodesOnInactiveKey([protectRecoveryCode(b, derived)], broken)).toBe(false);
  });
});
