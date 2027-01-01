/**
 * MODEL-PORTFOLIO-READINESS-03 — gera/confere a matriz de prontidão do portfólio (somente leitura do registro em código; sem banco nem rede).
 *   pnpm tsx scripts/model-portfolio-readiness.ts           → confere a fotografia versionada (código de saída 1 se divergir)
 *   pnpm tsx scripts/model-portfolio-readiness.ts --write   → regrava a fotografia após revisão consciente da mudança
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { MODEL_PACKAGES } from "../server/services/institutionalTemplates/modelPackages";
import { derivePortfolioReadiness, renderPortfolioReadiness } from "../server/services/institutionalTemplates/portfolioReadinessMatrix";

const DIR = resolve(import.meta.dirname, "../docs/audits/model-portfolio-readiness-03");
const m = derivePortfolioReadiness(MODEL_PACKAGES);
const files: ReadonlyArray<readonly [string, string]> = [["matrix.json", `${JSON.stringify(m, null, 2)}\n`], ["MATRIX.md", renderPortfolioReadiness(m)]];
if (process.argv.includes("--write")) {
  for (const [f, c] of files) writeFileSync(resolve(DIR, f), c);
  console.info(`Matriz gravada: ${m.totals.models} modelos, ${m.totals.versions} versões.`);
} else {
  const drift = files.filter(([f, c]) => readFileSync(resolve(DIR, f), "utf8") !== c).map(([f]) => f);
  if (drift.length) { console.error(`Matriz desatualizada: ${drift.join(", ")}`); process.exit(1); }
  console.info("Matriz em dia.");
}
