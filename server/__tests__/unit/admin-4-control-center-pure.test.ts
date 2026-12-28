/**
 * ADMIN-4 — regras puras: TOTP (vetores oficiais RFC 4226/6238), códigos de recuperação, cifragem do segredo em
 * repouso, metodologia de custo de IA (inteiros, sem chute) e alertas do back-office (limites e idempotência da chave).
 */
import { describe, it, expect } from "vitest";
import {
  base32Decode, base32Encode, generateRecoveryCodes, hashRecoveryCode, hotp, matchRecoveryCode, normalizeRecoveryCode,
  normalizeTotpCode, remainingRecoveryCodes, totpProvisioningUri, totpStep, verifyTotp,
} from "../../domain/platformMfa";
import { buildMfaKeyring, decryptMfaSecret, deriveMfaKey, encryptMfaSecret } from "../../services/security/platformMfaCrypto";
import { AI_PRICE_TABLE_VERSION, estimateCostMicroUsd, priceFor } from "../../domain/aiCostMethodology";
import { alertEmailIdempotencyKey, calendarDaysBetween, computeControlCenterAlerts, type AlertSnapshot } from "../../domain/controlCenterAlerts";
import { readFileSync } from "node:fs";
import path from "node:path";
import { aiUsageRow } from "../../services/aiUsageMeter";
import { getControlCenterPolicyConfig } from "../../config/controlCenter";
import { isMfaExemptPath } from "../../_core/platformProcedures";
import { platformMfaBlocks } from "../../_core/platformMfaGate";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

const RFC_SECRET = Buffer.from("12345678901234567890", "ascii");

describe("HOTP/TOTP — vetores oficiais", () => {
  it("RFC 4226, apêndice D (contadores 0–9)", () => {
    const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
    expected.forEach((code, counter) => expect(hotp(RFC_SECRET, counter)).toBe(code));
  });

  it("RFC 6238, apêndice B (SHA1, 8 dígitos)", () => {
    const cases: Array<[number, string]> = [[59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"], [1234567890, "89005924"], [2000000000, "69279037"], [20000000000, "65353130"]];
    for (const [t, code] of cases) expect(hotp(RFC_SECRET, totpStep(t * 1000), 8)).toBe(code);
  });

  it("Base32 (RFC 4648) ida e volta", () => {
    expect(base32Encode(RFC_SECRET)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode("gezd gnbv-gy3tqojq gezdgnbvgy3tqojq==")?.equals(RFC_SECRET)).toBe(true);
    expect(base32Decode("GEZD1")).toBeNull(); // '1' não é Base32
    expect(base32Decode("")).toBeNull();
  });

  it("janela ±1 passo, formato e ANTI-REPLAY pelo último passo usado", () => {
    const now = 1_111_111_111_000;
    const step = totpStep(now);
    const atPrev = hotp(RFC_SECRET, step - 1);
    const atNow = hotp(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, atNow, now, null)).toEqual({ ok: true, step });
    expect(verifyTotp(RFC_SECRET, atPrev, now, null)).toEqual({ ok: true, step: step - 1 });
    expect(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step - 2), now, null)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyTotp(RFC_SECRET, atNow, now, step)).toEqual({ ok: false, reason: "replay" });
    expect(verifyTotp(RFC_SECRET, atPrev, now, step - 1)).toEqual({ ok: false, reason: "replay" });
    expect(verifyTotp(RFC_SECRET, "12a456", now, null)).toEqual({ ok: false, reason: "format" });
    expect(normalizeTotpCode(" 123 456 ")).toBe("123456");
    expect(normalizeTotpCode("1234567")).toBeNull();
  });

  it("URI otpauth com emissor, algoritmo, dígitos e período", () => {
    const uri = totpProvisioningUri("ABC", "ana@teste.local");
    expect(uri.startsWith("otpauth://totp/LiciGov%20Control%20Center%3Aana%40teste.local?")).toBe(true);
    expect(uri).toContain("secret=ABC");
    expect(uri).toContain("digits=6");
    expect(uri).toContain("period=30");
  });
});

describe("códigos de recuperação", () => {
  it("10 códigos únicos, formato XXXX-XXXX, só hash persistido, uso único", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const stored = codes.map((c) => ({ hash: hashRecoveryCode(normalizeRecoveryCode(c)!), usedAt: null as string | null }));
    expect(stored.every((s) => !codes.some((c) => s.hash.includes(c.replace("-", ""))))).toBe(true);
    const idx = matchRecoveryCode(stored, codes[3].toLowerCase().replace("-", " "));
    expect(idx).toBe(3);
    stored[3].usedAt = "2026-12-07T00:00:00Z";
    expect(matchRecoveryCode(stored, codes[3])).toBe(-1);
    expect(remainingRecoveryCodes(stored)).toBe(9);
    expect(matchRecoveryCode(stored, "0000-0000")).toBe(-1); // '0' fora do alfabeto
    expect(normalizeRecoveryCode("ABC")).toBeNull();
  });
});

describe("segredo TOTP cifrado em repouso", () => {
  // ADMIN-6: formato v2 (AAD por conta, kid) — cobertura completa em `admin-6-mfa-crypto.test.ts`.
  it("AES-256-GCM: ida e volta; adulteração, chave errada ou formato inválido ⇒ null (falha fechada)", () => {
    const noKey = { current: { state: "absent" as const }, previous: { state: "absent" as const } };
    const ring = buildMfaKeyring({ sessionSecret: "segredo-raiz-de-teste-com-mais-de-32-caracteres", config: noKey });
    const other = buildMfaKeyring({ sessionSecret: "outro-segredo-raiz-de-teste-com-32-caracteres", config: noKey });
    const enc = encryptMfaSecret(RFC_SECRET, 7, ring);
    expect(enc).toMatch(/^v2\.[\w-]+\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(enc).not.toContain(base32Encode(RFC_SECRET));
    expect(decryptMfaSecret(enc, 7, ring)?.secret.equals(RFC_SECRET)).toBe(true);
    expect(encryptMfaSecret(RFC_SECRET, 7, ring)).not.toBe(enc); // IV aleatório
    expect(decryptMfaSecret(enc, 7, other)).toBeNull();
    const parts = enc.split(".");
    const flipped = Buffer.from(parts[4], "base64url");
    flipped[0] ^= 1;
    expect(decryptMfaSecret([...parts.slice(0, 4), flipped.toString("base64url")].join("."), 7, ring)).toBeNull();
    expect(decryptMfaSecret("v3.a.b.c.d", 7, ring)).toBeNull();
    expect(() => deriveMfaKey("")).toThrow();
  });
});

describe("custo de IA — metodologia", () => {
  it("micro-USD inteiro arredondado para cima; modelo fora da tabela ou tokens ausentes ⇒ null", () => {
    expect(AI_PRICE_TABLE_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}\.v\d+$/);
    expect(estimateCostMicroUsd("gemini-2.5-flash", 1_000_000, 0)).toBe(300_000); // US$ 0,30
    expect(estimateCostMicroUsd("gemini-2.5-flash", 0, 1_000_000)).toBe(2_500_000); // US$ 2,50
    expect(estimateCostMicroUsd("Gemini-2.5-Flash ", 1_000, 1_000)).toBe(2_800);
    expect(estimateCostMicroUsd("gemini-2.5-flash", 1, 0)).toBe(1); // 0,3 µUSD ⇒ 1 (nunca subestima)
    expect(estimateCostMicroUsd("gemini-2.5-flash", 3, 0)).toBe(1); // 0,9 ⇒ 1, sem ruído de ponto flutuante
    expect(estimateCostMicroUsd("modelo-desconhecido", 1_000, 1_000)).toBeNull();
    expect(estimateCostMicroUsd(null, 1_000, 1_000)).toBeNull();
    expect(estimateCostMicroUsd("gemini-2.5-flash", null, 10)).toBeNull();
    expect(estimateCostMicroUsd("gemini-2.5-flash", -1, 10)).toBeNull();
    expect(estimateCostMicroUsd("gemini-2.5-flash", 1.5, 10)).toBeNull();
    expect(priceFor("gemini-2.5-pro")).toBeNull(); // sem preço na tabela ⇒ não estimado (nada de "preço parecido")
  });
});

describe("alertas do back-office", () => {
  const base: AlertSnapshot = { contracts: [], invoices: [], commitments: [], licenses: [] };
  const today = "2026-12-07";

  it("dias de calendário", () => {
    expect(calendarDaysBetween("2026-12-07", "2027-01-06")).toBe(30);
    expect(calendarDaysBetween("2026-12-07", "2026-12-06")).toBe(-1);
  });

  it("contrato ativo vencendo em 0–30 dias (crítico ≤ 7); fora disso, encerrado ou sem término ⇒ nada", () => {
    const contracts = [
      { id: 1, contractNumber: "C-1", clientName: "Cliente A", status: "active", endsOn: "2027-01-06" }, // 30 dias
      { id: 2, contractNumber: "C-2", clientName: "Cliente B", status: "active", endsOn: "2026-12-10" }, // 3 dias
      { id: 3, contractNumber: "C-3", clientName: "Cliente C", status: "active", endsOn: "2027-01-07" }, // 31 dias
      { id: 4, contractNumber: "C-4", clientName: "Cliente D", status: "terminated", endsOn: "2026-12-10" },
      { id: 5, contractNumber: "C-5", clientName: "Cliente E", status: "active", endsOn: null },
      { id: 6, contractNumber: "C-6", clientName: "Cliente F", status: "active", endsOn: "2026-12-06" }, // já terminou
    ];
    const alerts = computeControlCenterAlerts({ ...base, contracts }, today);
    expect(alerts.map((a) => [a.key, a.severity])).toEqual([
      ["contract_expiring:2:2026-12-10", "critical"],
      ["contract_expiring:1:2027-01-06", "warning"],
    ]);
  });

  it("nota emitida vencida com saldo a receber; recebida integralmente, cancelada ou vencendo hoje ⇒ nada", () => {
    const inv = { contractId: 9, clientName: "Cliente A", netCents: 100_000 };
    const invoices = [
      { ...inv, id: 1, invoiceNumber: "NF-1", status: "issued", dueOn: "2026-12-06", receivedCents: 40_000 },
      { ...inv, id: 2, invoiceNumber: "NF-2", status: "issued", dueOn: "2026-10-01", receivedCents: 0 },
      { ...inv, id: 3, invoiceNumber: "NF-3", status: "issued", dueOn: "2026-12-07", receivedCents: 0 },
      { ...inv, id: 4, invoiceNumber: "NF-4", status: "issued", dueOn: "2026-11-01", receivedCents: 100_000 },
      { ...inv, id: 5, invoiceNumber: "NF-5", status: "cancelled", dueOn: "2026-11-01", receivedCents: 0 },
      { ...inv, id: 6, invoiceNumber: "NF-6", status: "issued", dueOn: null, receivedCents: 0 },
    ];
    const alerts = computeControlCenterAlerts({ ...base, invoices }, today);
    expect(alerts.map((a) => [a.key, a.severity])).toEqual([
      ["invoice_overdue:2:2026-10-01", "critical"],
      ["invoice_overdue:1:2026-12-06", "warning"],
    ]);
    expect(alerts[1].detail).toContain("R$");
    expect(alerts[1].href).toBe("/admin/financeiro/contratos/9");
  });

  it("empenho de contrato ativo com saldo < 10% (chave mensal); exatamente 10% ou contrato encerrado ⇒ nada", () => {
    const cm = { contractId: 9, clientName: "Cliente A", contractStatus: "active", committedCents: 1_000_000 };
    const commitments = [
      { ...cm, id: 1, commitmentNumber: "E-1", availableCents: 99_999 },
      { ...cm, id: 2, commitmentNumber: "E-2", availableCents: 100_000 },
      { ...cm, id: 3, commitmentNumber: "E-3", availableCents: 0 },
      { ...cm, id: 4, commitmentNumber: "E-4", availableCents: 0, contractStatus: "terminated" },
      { ...cm, id: 5, commitmentNumber: "E-5", availableCents: 0, committedCents: 0 },
    ];
    const alerts = computeControlCenterAlerts({ ...base, commitments }, today);
    expect(alerts.map((a) => [a.key, a.severity])).toEqual([
      ["commitment_low_balance:3:2026-12", "critical"],
      ["commitment_low_balance:1:2026-12", "warning"],
    ]);
  });

  it("licença 'próxima do vencimento' vira alerta; demais estados não", () => {
    const licenses = [
      { organizationId: 7, moduleCode: "licitacoes", organizationName: "Órgão Sintético", moduleLabel: "Licitações", state: "expiring_soon", endsOn: "2026-12-20" },
      { organizationId: 7, moduleCode: "contratos", organizationName: "Órgão Sintético", moduleLabel: "Contratos", state: "active", endsOn: "2027-06-30" },
    ];
    const alerts = computeControlCenterAlerts({ ...base, licenses }, today);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].key).toBe("license_expiring:7:licitacoes:2026-12-20");
  });

  it("mesma situação ⇒ mesma chave (reexecução não duplica); destinatário entra na chave do e-mail", () => {
    const snap: AlertSnapshot = { ...base, contracts: [{ id: 1, contractNumber: "C-1", clientName: "A", status: "active", endsOn: "2026-12-20" }] };
    const a = computeControlCenterAlerts(snap, today);
    const b = computeControlCenterAlerts(snap, "2026-12-08");
    expect(a[0].key).toBe(b[0].key);
    expect(alertEmailIdempotencyKey(a[0].key, 42)).toBe("cc-alert:contract_expiring:1:2026-12-20:u42");
    expect(alertEmailIdempotencyKey(a[0].key, 42)).not.toBe(alertEmailIdempotencyKey(a[0].key, 43));
  });
});

describe("medidor de uso de IA (linha pura)", () => {
  it("tokens reportados ⇒ custo pela tabela vigente; sem preço ⇒ NULL; tokens ausentes/inválidos ⇒ não medido", () => {
    expect(aiUsageRow({ source: "cognitive_task", organizationId: 7, userId: 3, provider: "gemini", model: "gemini-2.5-flash", usage: { inputTokens: 1000, outputTokens: 2000 } }))
      .toMatchObject({ organizationId: 7, userId: 3, usageReported: 1, inputTokens: 1000, outputTokens: 2000, costMicroUsd: 5300, priceVersion: AI_PRICE_TABLE_VERSION });
    expect(aiUsageRow({ source: "ai_task", model: "modelo-sem-preco", usage: { inputTokens: 10, outputTokens: 5 } })).toMatchObject({ usageReported: 1, costMicroUsd: null, priceVersion: null });
    // Raciocínio reportado à parte é faturado como saída: 1000 de texto + 1000 de raciocínio = 2000 de saída.
    expect(aiUsageRow({ source: "ai_task", model: "gemini-2.5-flash", usage: { inputTokens: 1000, outputTokens: 1000, reasoningTokens: 1000 } }))
      .toMatchObject({ usageReported: 1, outputTokens: 2000, costMicroUsd: 5300 });
    for (const reasoningTokens of [undefined, -1, 1.5, "9"]) {
      expect(aiUsageRow({ source: "ai_task", model: "gemini-2.5-flash", usage: { inputTokens: 1000, outputTokens: 2000, reasoningTokens } as never }))
        .toMatchObject({ outputTokens: 2000, costMicroUsd: 5300 });
    }
    for (const usage of [null, undefined, {}, { inputTokens: 1 }, { inputTokens: 1, reasoningTokens: 5 }, { inputTokens: -1, outputTokens: 2 }, { inputTokens: 1.5, outputTokens: 2 }, { inputTokens: "10", outputTokens: 2 }]) {
      expect(aiUsageRow({ source: "invoke_llm", model: "gemini-2.5-flash", usage: usage as never }), JSON.stringify(usage))
        .toMatchObject({ usageReported: 0, inputTokens: null, outputTokens: null, costMicroUsd: null });
    }
  });

  it("identificadores inválidos viram NULL, textos são limitados e nenhum conteúdo de prompt/resposta é gravado", () => {
    const row = aiUsageRow({ source: "ai_task", organizationId: 0, userId: -2, task: "t".repeat(100), provider: "  ", model: "m".repeat(200), correlationId: "c".repeat(100) });
    expect(row).toMatchObject({ organizationId: null, userId: null, provider: null });
    expect(row.task).toHaveLength(60);
    expect(row.model).toHaveLength(80);
    expect(row.correlationId).toHaveLength(64);
    // ADMIN-UX-03 — + tokens de raciocínio/cache à parte e o instante (UTC) usado para escolher a tarifa.
    // EXP-V21 (D) — + atribuição da chamada: código do módulo, referência do processo, latência e tentativas (só identificador e contagem).
    expect(Object.keys(row).sort()).toEqual(["attempts", "cachedInputTokens", "correlationId", "costMicroUsd", "createdAt", "inputTokens", "latencyMs", "model", "moduleCode", "organizationId", "outputTokens", "priceVersion", "processRef", "provider", "reasoningTokens", "source", "task", "usageReported", "userId"]);
  });

  it("os funis oficiais de IA chamam o medidor (engine cognitivo, executeAITask e invokeLLM)", () => {
    const engine = read("server/services/aiExecutionEngine.ts");
    expect(engine).toMatch(/recordAiUsage\(\{\s*source: "cognitive_task"/);
    expect(engine).toMatch(/recordAiUsage\(\{\s*source: "ai_task"/);
    expect(read("server/_core/llm.ts")).toMatch(/recordAiUsage\(\{\s*source: "invoke_llm"/);
  });

  it("o medidor grava o modelo EFETIVO do provider, nunca a intenção da política (P1 da auditoria do ADMIN-4)", () => {
    const engine = read("server/services/aiExecutionEngine.ts");
    const calls = engine.match(/recordAiUsage\(\{[\s\S]*?\}\);/g) ?? [];
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call).toContain("model: resolution.provider.modelId ?? null");
      expect(call).not.toContain("policy.model");
    }
    const llm = read("server/_core/llm.ts").match(/recordAiUsage\(\{[\s\S]*?\}\);/g) ?? [];
    expect(llm).toHaveLength(1);
    expect(llm[0]).toContain("model: provider.modelId ?? null");
  });
});

describe("políticas do Control Center (ambiente)", () => {
  it("desligadas por padrão; só o literal 'true' liga", () => {
    expect(getControlCenterPolicyConfig({})).toEqual({ mfaRequired: false, alertEmailsEnabled: false });
    for (const v of ["1", "yes", "on", "TRUE ", "false", ""]) {
      const on = v.trim().toLowerCase() === "true";
      expect(getControlCenterPolicyConfig({ PLATFORM_ADMIN_MFA_REQUIRED: v, CONTROL_CENTER_ALERT_EMAILS_ENABLED: v }), v).toEqual({ mfaRequired: on, alertEmailsEnabled: on });
    }
  });

  it("com MFA obrigatório, só a própria segurança e a identidade (`me`) dispensam a sessão com MFA", () => {
    for (const p of ["controlCenter.me", "controlCenter.security.self.status", "controlCenter.security.self.mfa.start", "controlCenter.security.self.mfa.confirm", "controlCenter.security.self.sessions.revokeOthers", "auth.updateTheme"]) {
      expect(isMfaExemptPath(p), p).toBe(true);
    }
    for (const p of ["controlCenter.overview", "controlCenter.security.staff.list", "controlCenter.security.staff.resetMfa", "controlCenter.security.selfX", "controlCenter.dashboard.finance", "controlCenter.alerts.enqueue", "controlCenter.meX",
      "auth.updateThemeX", "featureFlagAdmin.setTenantFlag", "organizations.adminList", "institutionalConsultation.suggestions", "commercial.activateSubscription"]) {
      expect(isMfaExemptPath(p), p).toBe(false);
    }
  });

  it("portão central: só barra conta de PLATAFORMA com sessão só de senha, com a política ligada, fora das isenções", () => {
    const on = { PLATFORM_ADMIN_MFA_REQUIRED: "true" };
    const admin = { role: "admin" };
    expect(platformMfaBlocks(admin, "pwd", "organizations.adminList", on)).toBe(true);
    expect(platformMfaBlocks(admin, undefined, "organizations.adminList", on)).toBe(true); // sessão antiga sem `amr` = senha
    expect(platformMfaBlocks(admin, "pwd", null, on)).toBe(true); // rota REST: sem isenção
    expect(platformMfaBlocks(admin, "pwd", "controlCenter.security.self.status", on)).toBe(false);
    expect(platformMfaBlocks(admin, "mfa", "organizations.adminList", on)).toBe(false);
    expect(platformMfaBlocks(admin, "pwd", "organizations.adminList", {})).toBe(false); // política desligada (padrão)
    expect(platformMfaBlocks(admin, "pwd", "organizations.adminList", { PLATFORM_ADMIN_MFA_REQUIRED: "1" })).toBe(false);
    for (const user of [{ role: "user" }, { role: null }, null, undefined]) {
      expect(platformMfaBlocks(user, "pwd", "contracts.getOverview", on), JSON.stringify(user)).toBe(false); // órgãos intocados
    }
  });

  it("o portão está no requireUser (protected/tenant/plataforma), no adminProcedure e na rota REST de upload", () => {
    const trpc = read("server/_core/trpc.ts");
    const requireUser = trpc.slice(trpc.indexOf("const requireUser"), trpc.indexOf("export const protectedProcedure"));
    expect(requireUser).toContain("assertPlatformMfaSatisfied(ctx, path)");
    const admin = trpc.slice(trpc.indexOf("export const adminProcedure"), trpc.indexOf("// ─── tenantProcedure"));
    expect(admin).toContain("assertPlatformMfaSatisfied(ctx, path)");
    expect(trpc).toMatch(/export const tenantProcedure = t\.procedure\.use\(requireUser\)\.use\(resolveTenant\)/);
    expect(read("server/_core/platformProcedures.ts")).toMatch(/export const platformAdminProcedure = protectedProcedure\.use/);
    expect(read("server/routes/ingestionUploadRoute.ts")).toMatch(/platformMfaBlocks\(user, auth\.amr, null\)/);
  });

  it(".env.example documenta as duas políticas DESLIGADAS", () => {
    const env = read(".env.example");
    expect(env).toMatch(/^#? ?PLATFORM_ADMIN_MFA_REQUIRED=false$/m);
    expect(env).toMatch(/^#? ?CONTROL_CENTER_ALERT_EMAILS_ENABLED=false$/m);
  });
});

describe("migration 0325", () => {
  it("é aditiva (só CREATE TABLE/INDEX), não toca o legado ai_usage_tracking e o journal a registra", () => {
    const raw = read("drizzle/0325_control_center_security_insights.sql");
    const sql = raw.replace(/^--(?!>).*$/gm, ""); // sem os comentários (o marcador de statement fica)
    const statements = sql.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean);
    expect(statements).toHaveLength(4);
    for (const st of statements) expect(st, st).toMatch(/^CREATE (TABLE|INDEX) /);
    expect(sql).not.toMatch(/\b(ALTER|DROP|UPDATE|DELETE|INSERT|RENAME|TRUNCATE)\b/i);
    expect(sql).not.toMatch(/ai_usage_tracking/);
    const journal = JSON.parse(read("drizzle/meta/_journal.json")).entries as Array<{ idx: number; tag: string }>;
    expect(journal.find((e) => e.idx === 325)?.tag).toBe("0325_control_center_security_insights");
  });
});
