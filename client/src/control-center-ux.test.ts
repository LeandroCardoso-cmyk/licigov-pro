/**
 * ADMIN-UX-01 — melhorias de experiência do Control Center observadas na homologação do Owner:
 *  UX-01 botão visível de tema; UX-02 recuperação de acesso explícita no login; UX-03 QR Code LOCAL do cadastro do MFA;
 *  UX-04 indicador da política de MFA da equipe. Testes em node (sem DOM): regras puras, render estático e contratos de
 *  código (o que a tela NÃO pode fazer — rede, persistência, log de segredo, endpoint paralelo).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QRCodeSVG } from "qrcode.react";
import { ThemeProvider } from "./contexts/ThemeContext";
import { ControlCenterThemeToggle } from "./components/control-center/ControlCenterThemeToggle";
import {
  MFA_POLICY_COPY, MFA_POLICY_SCOPE_NOTE, isRenderableOtpauthUri, mfaPolicyState, themeToggleCopy,
} from "./components/control-center/adminUx";
import { MFA_LOGIN_MODES, otherMfaLoginMode } from "./lib/mfaLoginModes";
import {
  base32Encode, generateRecoveryCodes, normalizeRecoveryCode, normalizeTotpCode, totpProvisioningUri,
} from "../../server/domain/platformMfa";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
/** Código sem comentários (a documentação pode citar o que o código NÃO faz). */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/^\s*\/\/.*$/gm, "");

const LAYOUT = "client/src/components/control-center/AdminLayout.tsx";
const TOGGLE = "client/src/components/control-center/ControlCenterThemeToggle.tsx";
const LOGIN = "client/src/pages/Login.tsx";
const SECURITY = "client/src/pages/control-center/ControlCenterSecurity.tsx";

describe("UX-01 — alternância visível de tema", () => {
  it("o texto descreve o tema de destino e cita o atalho existente", () => {
    expect(themeToggleCopy("dark")).toEqual({
      label: "Tema claro",
      ariaLabel: "Alternar para o tema claro",
      tooltip: "Alternar para o tema claro (atalho: Ctrl + Shift + D)",
    });
    expect(themeToggleCopy("light").label).toBe("Tema escuro");
  });

  it("renderiza com o ThemeProvider único, com rótulo acessível conforme o tema resolvido", () => {
    for (const [theme, label] of [["dark", "Alternar para o tema claro"], ["light", "Alternar para o tema escuro"]] as const) {
      const html = renderToStaticMarkup(
        createElement(ThemeProvider, { defaultTheme: theme }, createElement(ControlCenterThemeToggle, { variant: "sidebar" })),
      );
      expect(html).toContain(`aria-label="${label}"`);
      expect(html).toContain(`data-theme-current="${theme}"`);
      expect(html).toContain('data-testid="control-center-theme-toggle"');
    }
  });

  it("reutiliza o provider (toggleTheme) — sem estado, persistência ou atalho paralelos", () => {
    const toggle = code(TOGGLE);
    expect(toggle).toMatch(/useTheme\(\)/);
    expect(toggle).toMatch(/onClick=\{toggleTheme\}/);
    expect(toggle).not.toMatch(/localStorage|sessionStorage|createContext|useState|addEventListener|classList/);
    // O atalho e a persistência continuam no ThemeProvider, únicos.
    const ctx = read("client/src/contexts/ThemeContext.tsx");
    expect(ctx).toMatch(/e\.shiftKey && \(e\.key === "D" \|\| e\.key === "d"\)/);
    expect(ctx).toMatch(/localStorage\.setItem\(THEME_STORAGE_KEY, theme\)/);
  });

  it("o botão está no layout comum a todas as páginas do Control Center, no desktop e no celular", () => {
    const layout = code(LAYOUT);
    expect(layout).toMatch(/<ControlCenterThemeToggle variant="sidebar"/);
    expect(layout).toMatch(/<ControlCenterThemeToggle variant="compact"/);
    const app = read("client/src/App.tsx");
    expect(app.match(/<ThemeProvider\b/g)?.length).toBe(1);
  });
});

describe("UX-02 — recuperação de acesso explícita no login", () => {
  it("dois modos com textos próprios; o autenticador é o principal", () => {
    expect(MFA_LOGIN_MODES.authenticator.switchLabel).toBe("Usar código de recuperação");
    expect(MFA_LOGIN_MODES.recovery.switchLabel).toBe("Usar aplicativo autenticador");
    expect(MFA_LOGIN_MODES.authenticator.inputMode).toBe("numeric");
    expect(MFA_LOGIN_MODES.authenticator.autoComplete).toBe("one-time-code");
    expect(MFA_LOGIN_MODES.recovery.inputMode).toBe("text");
    // Código de recuperação não é sugerido/preenchido pelo navegador.
    expect(MFA_LOGIN_MODES.recovery.autoComplete).toBe("off");
    expect(otherMfaLoginMode("authenticator")).toBe("recovery");
    expect(otherMfaLoginMode("recovery")).toBe("authenticator");
    expect(code(LOGIN)).toMatch(/useState<MfaLoginMode>\("authenticator"\)/);
  });

  it("o formato orientado na tela é o aceito pelo servidor (com ou sem hífen, qualquer caixa)", () => {
    const [sample] = generateRecoveryCodes(1);
    expect(sample).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(MFA_LOGIN_MODES.recovery.placeholder).toBe("XXXX-XXXX");
    expect(normalizeRecoveryCode(sample)).toBe(sample.replace("-", ""));
    expect(normalizeRecoveryCode(sample.replace("-", "").toLowerCase())).toBe(sample.replace("-", ""));
    expect(normalizeTotpCode("123 456")).toBe("123456");
    // O campo aceita o maior formato que o servidor aceita (z.string().max(20)).
    expect(read("server/routers/authRouter.ts")).toMatch(/code: z\.string\(\)\.min\(6\)\.max\(20\)/);
    expect(code(LOGIN)).toMatch(/maxLength=\{20\}/);
  });

  it("alternar o modo não troca de endpoint, não reabre o desafio e não envia o modo ao servidor", () => {
    const login = code(LOGIN);
    // Um único envio, o mesmo de antes: desafio + código.
    expect(login.match(/verifyMfaMutation\.mutate\(/g)?.length).toBe(1);
    expect(login).toMatch(/verifyMfaMutation\.mutate\(\{ challenge: mfaChallenge, code: mfaCode \}\)/);
    expect(login.match(/trpc\.auth\.verifyMfa\.useMutation/g)?.length).toBe(1);
    // A troca de modo só altera apresentação e limpa o campo: não mexe no desafio nem chama o servidor.
    const switchHandler = login.match(/data-testid="login-mfa-switch-mode"[\s\S]*?onClick=\{\(\) => \{([^}]*)\}\}/);
    expect(switchHandler).not.toBeNull();
    expect(switchHandler![1]).toMatch(/setMfaMode\(otherMfaLoginMode\(mfaMode\)\)/);
    expect(switchHandler![1]).not.toMatch(/setMfaChallenge|mutate|setError/);
  });

  it("nenhum código é registrado em log, analytics ou armazenamento do navegador", () => {
    const login = code(LOGIN);
    expect(login).not.toMatch(/console\.|localStorage|sessionStorage|analytics|track\(/);
  });
});

describe("UX-03 — QR Code local do cadastro do MFA", () => {
  const secret = base32Encode(Buffer.alloc(20, 7));
  const uri = totpProvisioningUri(secret, "pessoa@exemplo.invalid");

  it("só desenha o QR para uma URI otpauth TOTP com segredo; o resto cai no cadastro manual", () => {
    expect(isRenderableOtpauthUri(uri)).toBe(true);
    expect(isRenderableOtpauthUri("otpauth://totp/x?issuer=y")).toBe(false);
    expect(isRenderableOtpauthUri("otpauth://hotp/x?secret=ABC")).toBe(false);
    expect(isRenderableOtpauthUri("https://exemplo.invalid/?secret=ABC")).toBe(false);
    expect(isRenderableOtpauthUri("")).toBe(false);
    expect(isRenderableOtpauthUri(undefined)).toBe(false);
  });

  it("o SVG é gerado localmente: sem imagem, link ou recurso externo, e sem o segredo em texto", () => {
    const svg = renderToStaticMarkup(createElement(QRCodeSVG, { value: uri, size: 176, level: "M", marginSize: 2 }));
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toMatch(/<path /);
    expect(svg).not.toMatch(/<image|href=|src=|url\(/i);
    expect(svg).not.toContain(secret);
    expect(svg).not.toContain("otpauth");
  });

  it("a tela usa a URI do servidor, sem serviço externo, sem persistir e sem registrar o segredo", () => {
    const page = code(SECURITY);
    expect(page).toMatch(/import \{ QRCodeSVG \} from "qrcode\.react"/);
    expect(page).toMatch(/<QRCodeSVG\s+value=\{enrollment\.otpauthUri\}/);
    expect(page).not.toMatch(/chart\.googleapis|api\.qrserver|quickchart|goqr|https?:\/\//i);
    expect(page).not.toMatch(/localStorage|sessionStorage|console\.|indexedDB/);
    // O QR vive só dentro do cadastro em andamento (estado `enrollment`, limpo ao confirmar ou cancelar).
    expect(page).toMatch(/\) : enrollment \? \(/);
    expect(page).toMatch(/onSuccess: \(r\) => \{\s*setEnrollment\(null\)/);
    expect(page).toMatch(/onClick=\{\(\) => setEnrollment\(null\)\}>Cancelar/);
    // Cadastro manual preservado como alternativa.
    expect(page).toMatch(/groupSecret\(enrollment\.secret\)/);
    expect(page).toMatch(/Não consegue escanear\? Insira a chave manualmente/);
  });

  it("a dependência é local e sem dependências transitivas", () => {
    const pkg = JSON.parse(read("node_modules/qrcode.react/package.json")) as { dependencies?: Record<string, string>; license: string };
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(pkg.license).toBe("ISC");
    // Build CJS (testes) e ESM (o que o Vite empacota): nenhum código de rede.
    for (const f of ["lib/index.js", "lib/esm/index.js"]) {
      expect(read(`node_modules/qrcode.react/${f}`)).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|WebSocket|https?:\/\//);
    }
  });
});

describe("UX-04 — indicador da política de MFA da equipe", () => {
  it("obrigatório, opcional e não confirmado são distintos; ausência de dado nunca vira 'opcional'", () => {
    expect(mfaPolicyState({ mfaRequired: true })).toBe("required");
    expect(mfaPolicyState({ mfaRequired: false })).toBe("optional");
    expect(mfaPolicyState(undefined)).toBe("unknown");
    expect(mfaPolicyState(null)).toBe("unknown");
    expect(mfaPolicyState({})).toBe("unknown");
    expect(mfaPolicyState({ mfaRequired: "true" })).toBe("unknown");
    expect(MFA_POLICY_COPY.required.title).toBe("MFA obrigatório para a equipe da plataforma.");
    expect(MFA_POLICY_COPY.optional.title).toBe("MFA opcional para a equipe da plataforma.");
    expect(new Set(Object.values(MFA_POLICY_COPY).map((c) => c.title)).size).toBe(3);
    expect(MFA_POLICY_SCOPE_NOTE).toMatch(/contas institucionais/);
  });

  it("a tela lê a política da resposta autorizada existente e não oferece alteração", () => {
    const page = code(SECURITY);
    expect(page).toMatch(/mfaPolicyState\(status\.data\)/);
    expect(page).toMatch(/data-testid="security-mfa-policy"/);
    expect(page).not.toMatch(/PLATFORM_ADMIN_MFA_REQUIRED|setPolicy|updatePolicy|policy\.set/);
    // O servidor expõe a política pela MESMA função que o portão de MFA usa.
    const router = read("server/routers/controlCenterInsightsRouter.ts");
    expect(router).toMatch(/mfaRequired: getControlCenterPolicyConfig\(\)\.mfaRequired/);
    expect(read("server/_core/platformMfaGate.ts")).toMatch(/return getControlCenterPolicyConfig\(env\)\.mfaRequired/);
  });
});
