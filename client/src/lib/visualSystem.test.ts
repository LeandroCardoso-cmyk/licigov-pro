import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Guardas do sistema visual (docs/architecture/VISUAL_SYSTEM.md): legibilidade, contraste, zoom e movimento reduzido. */
const ROOT = join(__dirname, "../..");
const css = readFileSync(join(ROOT, "src/index.css"), "utf8");

/** Bloco `seletor { … }` de primeiro nível do CSS. */
function block(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, `bloco ${selector}`).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf("\n}", start));
}

function token(source: string, name: string): [number, number, number] {
  const m = new RegExp(`--${name}:\\s*oklch\\(([\\d.]+) ([\\d.]+)(?: ([\\d.]+))?\\)`).exec(source);
  if (!m) throw new Error(`token --${name} ausente ou fora do formato oklch(L C H)`);
  return [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
}

/** Luminância relativa (WCAG) de uma cor OKLCH, com recorte para sRGB. */
function luminance([L, C, H]: [number, number, number]): number {
  const h = (H * Math.PI) / 180, a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clip = (v: number) => Math.min(1, Math.max(0, v));
  return 0.2126 * clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)
    + 0.7152 * clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)
    + 0.0722 * clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
}

function contrast(source: string, foreground: string, background: string): number {
  const [hi, lo] = [luminance(token(source, foreground)), luminance(token(source, background))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx$/.test(e.name) ? [join(dir, e.name)] : []);
}

/** Arquivos sujeitos à guarda de microtexto: só a landing pública fica fora. */
const checked = () => sources(join(ROOT, "src")).filter((f) => !/pages[\\/]Home\.tsx|landing/i.test(f));

describe("escala tipográfica", () => {
  it("nenhum passo da escala fica abaixo de 13px e o texto-base é 16px", () => {
    const px = (step: string) => Number(new RegExp(`--text-${step}:\\s*([\\d.]+)rem`).exec(css)?.[1]) * 16;
    expect(px("2xs")).toBeGreaterThanOrEqual(13);
    expect(px("xs")).toBeGreaterThanOrEqual(14);
    expect(px("sm")).toBeGreaterThanOrEqual(15);
    expect(px("base")).toBe(16);
  });

  it("a aplicação não volta a usar microtexto arbitrário (só a landing pública fica fora)", () => {
    const found = checked().filter((f) => /text-\[(?:\d|1[0-2])(?:\.\d+)?px\]/.test(readFileSync(f, "utf8")));
    expect(found).toEqual([]);
  });

  it("a Central de Julgamento está entre os arquivos verificados", () => {
    const all = checked().map((f) => f.replace(/\\/g, "/"));
    expect(all.some((f) => f.endsWith("/CentralJulgamento.tsx"))).toBe(true);
    expect(all.some((f) => f.includes("/components/judgment/"))).toBe(true);
  });
});

describe.each([["claro", ":root"], ["escuro", ".dark"]])("contraste WCAG AA no tema %s", (_name, selector) => {
  const theme = block(selector);
  it.each([
    ["foreground", "canvas"], ["foreground", "card"], ["muted-foreground", "canvas"], ["muted-foreground", "card"],
    ["muted-foreground", "muted"], ["primary-foreground", "primary"], ["accent-foreground", "accent"],
    ["destructive-foreground", "destructive"], ["primary", "card"], ["primary", "canvas"], ["destructive", "card"], ["sidebar-foreground", "sidebar"],
  ])("texto %s sobre %s ≥ 4,5:1", (fg, bg) => {
    expect(contrast(theme, fg, bg)).toBeGreaterThanOrEqual(4.5);
  });
  it.each([["input", "card"], ["ring", "card"], ["ring", "canvas"]])("contorno %s sobre %s ≥ 3:1", (fg, bg) => {
    expect(contrast(theme, fg, bg)).toBeGreaterThanOrEqual(3);
  });
});

describe("acessibilidade de base", () => {
  it("a página não bloqueia o zoom do navegador", () => {
    const html = readFileSync(join(ROOT, "index.html"), "utf8");
    expect(html).not.toMatch(/maximum-scale|user-scalable\s*=\s*(?:no|0)/);
  });
  it("respeita a preferência por movimento reduzido", () => {
    expect(css).toContain("prefers-reduced-motion: reduce");
  });
});
