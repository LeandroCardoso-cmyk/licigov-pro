/**
 * Lógica pura do gate de auditoria de dependências (scripts/audit-gate.mjs), separada para teste.
 *
 * SEC-AUD-2026-10 — o gate passa a ser FAIL-CLOSED quanto ao formato: antes, uma saída do
 * `pnpm audit --json` sem `advisories` (ex.: erro do registry devolvido como JSON) era lida
 * como "0 advisories" e o gate APROVAVA. Agora a saída precisa ter o formato esperado
 * (`advisories` objeto + `metadata.vulnerabilities`), senão o gate falha (exit 2).
 */

export const BLOCKING_SEVERITIES = new Set(["critical", "high"]);

/** Valida o formato do JSON do `pnpm audit`. Retorna motivo da recusa ou null quando válido. */
export function auditShapeError(audit) {
  if (!audit || typeof audit !== "object" || Array.isArray(audit)) return "saída não é um objeto JSON";
  if (audit.error) return "pnpm audit devolveu erro";
  if (!audit.advisories || typeof audit.advisories !== "object" || Array.isArray(audit.advisories)) {
    return "campo `advisories` ausente ou inválido";
  }
  const v = audit.metadata && audit.metadata.vulnerabilities;
  if (!v || typeof v !== "object") return "campo `metadata.vulnerabilities` ausente";
  return null;
}

/**
 * Compara as advisories high/critical com o baseline.
 * Retorna as GHSA bloqueantes encontradas, as NOVAS (fora do baseline) e as do baseline já resolvidas.
 */
export function evaluateAudit(audit, allowed) {
  const baseline = new Set(allowed || []);
  const blocking = Object.values(audit.advisories)
    .filter((a) => BLOCKING_SEVERITIES.has(a.severity))
    .map((a) => ({ ghsa: a.github_advisory_id || String(a.id), sev: a.severity, mod: a.module_name }));
  const unique = new Set(blocking.map((b) => b.ghsa));
  const fresh = [...unique].filter((g) => !baseline.has(g)).map((g) => blocking.find((b) => b.ghsa === g));
  const stale = [...baseline].filter((g) => !unique.has(g));
  return { found: unique, fresh, stale };
}

// ─── PROMPT 11.6 — dependências FORA do registry npm (tarball/URL) ───────────────────────────
//
// O `pnpm audit` só consulta advisories de pacotes resolvidos pelo registry. Uma dependência
// instalada por tarball (ex.: `xlsx` pela CDN oficial da SheetJS) some do relatório do audit
// mesmo que esteja vulnerável — o sumiço NÃO prova a correção. Este gate complementar é
// FAIL-CLOSED: toda dependência não-registry do lockfile precisa estar declarada em
// `security/non-registry-dependencies.json` com origem exata, integrity fixada e versão mínima
// segura; e a versão efetivamente instalada precisa estar fora da faixa vulnerável.

/**
 * Compara versões x.y.z. <0, 0, >0. Pré-release é MENOR que a release do mesmo núcleo
 * (0.20.2-beta < 0.20.2 — conservador: nunca aprova pré-release como versão segura); build ignorado.
 */
export function compareVersions(a, b) {
  const [ca, prea] = String(a).split("+")[0].split(/-(.*)/s);
  const [cb, preb] = String(b).split("+")[0].split(/-(.*)/s);
  const pa = ca.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = cb.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  if (prea && !preb) return -1;
  if (!prea && preb) return 1;
  return 0;
}

/**
 * Extrai do pnpm-lock.yaml (texto) as entradas da seção `packages:` resolvidas por tarball/URL
 * (não pelo registry). Retorna [{ key, name, tarball, integrity, version }].
 */
export function findNonRegistryPackages(lockText) {
  const out = [];
  const lines = String(lockText).split(/\r?\n/);
  let inPackages = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^packages:\s*$/.test(line)) { inPackages = true; continue; }
    if (inPackages && /^\S/.test(line)) break; // fim da seção (ex.: `snapshots:`)
    if (!inPackages) continue;
    const head = /^ {2}'?((?:@[^/\s]+\/)?[^@\s']+)@([^']+?)'?:\s*$/.exec(line);
    if (!head) continue;
    let resolution = null;
    let version = null;
    for (let j = i + 1; j < lines.length && /^ {4}/.test(lines[j]); j++) {
      if (/^ {4}resolution:/.test(lines[j])) {
        resolution = lines[j];
        // Forma em bloco (`resolution:` + linhas mais indentadas) também é considerada.
        for (let k = j + 1; k < lines.length && /^ {6}/.test(lines[k]); k++) resolution += ` ${lines[k].trim()},`;
      }
      const v = /^ {4}version:\s*'?([^'\s]+)'?/.exec(lines[j]);
      if (v) version = v[1];
    }
    // Registry = resolução SOMENTE por integrity. Qualquer outra (tarball, git, directory, link…) é não-registry.
    if (!resolution) continue;
    const body = resolution.replace(/^\s*resolution:\s*/, "").trim();
    if (/^\{\s*integrity:\s*[^,}\s]+\s*\}$/.test(body)) continue;
    const tarball = /tarball:\s*([^,}\s]+)/.exec(resolution)?.[1] ?? /(?:repo|directory|path):\s*([^,}\s]+)/.exec(resolution)?.[1] ?? "(desconhecida)";
    const integrity = /integrity:\s*([^,}\s]+)/.exec(resolution)?.[1] ?? null;
    out.push({ key: `${head[1]}@${head[2]}`, name: head[1], tarball, integrity, version });
  }
  return out;
}

/**
 * Avalia as dependências não-registry contra a política declarada.
 * @param lockText          conteúdo do pnpm-lock.yaml
 * @param pins              entradas de security/non-registry-dependencies.json (`pins`)
 * @param installedVersion  (name) => versão instalada em node_modules, ou null se ausente
 * @returns lista de violações (vazia = OK)
 */
/** Versão aceitável: estável x.y.z (sem pré-release/build) ou EXATAMENTE a versão fixada na política. */
function acceptableVersion(v, pin) {
  return typeof v === "string" && (/^\d+\.\d+\.\d+$/.test(v) || (pin.version && v === pin.version));
}

export function evaluateNonRegistryDependencies(lockText, pins, installedVersion) {
  const problems = [];
  const declared = new Map((pins || []).map((p) => [p.name, p]));
  const found = findNonRegistryPackages(lockText);
  for (const pkg of found) {
    const pin = declared.get(pkg.name);
    if (!pin) { problems.push(`${pkg.key}: dependência fora do registry sem declaração/aprovação em security/non-registry-dependencies.json`); continue; }
    if (pkg.tarball !== pin.source) problems.push(`${pkg.name}: origem ${pkg.tarball} difere da origem aprovada ${pin.source}`);
    if (!pkg.integrity) problems.push(`${pkg.name}: lockfile sem integrity fixada para o tarball (conteúdo não verificável)`);
    else if (pkg.integrity !== pin.integrity) problems.push(`${pkg.name}: integrity do lockfile difere da integrity aprovada`);
    if (pkg.version && !acceptableVersion(pkg.version, pin)) {
      problems.push(`${pkg.name}: versão do lockfile ${pkg.version} inválida ou pré-release (não aprovada pela política)`);
    } else if (!pkg.version || compareVersions(pkg.version, pin.minSafeVersion) < 0) {
      problems.push(`${pkg.name}: versão do lockfile ${pkg.version ?? "?"} abaixo da mínima segura ${pin.minSafeVersion}`);
    }
  }
  for (const pin of pins || []) {
    if (!found.some((f) => f.name === pin.name)) continue; // pin sem uso: não bloqueia
    const inst = installedVersion(pin.name);
    if (!inst) problems.push(`${pin.name}: não instalado em node_modules (execute pnpm install --frozen-lockfile)`);
    else if (!acceptableVersion(inst, pin)) problems.push(`${pin.name}: versão instalada ${inst} inválida ou pré-release (não aprovada pela política)`);
    else if (compareVersions(inst, pin.minSafeVersion) < 0) problems.push(`${pin.name}: versão instalada ${inst} abaixo da mínima segura ${pin.minSafeVersion}`);
  }
  return problems;
}
