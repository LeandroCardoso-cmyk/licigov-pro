/**
 * Verificação PURA de um pacote de modelo CANDIDATO contra a linha de base publicada (Domain Layer, sem IO).
 *
 * Um candidato só pode ser registrado como DRAFT se provar, ponto a ponto, que:
 *  - é candidato (nunca um pacote vigente) e tem a versão lógica / SHA-256 de fonte / hash semântico ESPERADOS pelo operador;
 *  - tem a MESMA AST, o MESMO mapeamento e o MESMO pacote-fonte congelado (hashes) da linha de base — identidade de fonte, NÃO evidência
 *    de aprovação jurídica;
 *  - NÃO alega aprovação jurídica sem evidência legítima (estado de revisão jurídica próprio, pendente até haver ato comprovado);
 *  - difere da linha de base SOMENTE na política de completude (`required`/`completionPolicy`/`absentText`) das variáveis aprovadas;
 *  - as regras do modelo só diferem na versão do catálogo;
 *  - a linha de base conserva o hash semântico esperado.
 * Nada aqui lê banco, relógio ou rede.
 */
import { canonicalJson, sha256Hex } from "../canonicalJson";
import { revisionSemanticHash } from "./semanticHash";
import { DEFERRED_PUBLICATION_TEXT } from "./variableCatalog2";
import { validateVariableCatalog2, type VariableCatalog2, type VariableDef2 } from "./variableCatalog2";
import type { TemplateAST2 } from "./ast2";
import { effectiveLegalReviewStatus, legalReviewIssues, type LegalReviewRepresentation } from "./legalReviewStatus";

export interface CandidatePackageLike {
  readonly modelKey: string;
  readonly ast: unknown;
  readonly catalog: VariableCatalog2;
  readonly mapping: unknown;
  readonly provenance: { readonly sourceLogicalVersion: string; readonly sourceSha256: string; readonly catalogVersion: string };
  readonly rules: { readonly catalogVersion?: string };
  readonly approvedPackage: unknown;
  readonly legalReview?: LegalReviewRepresentation;
  readonly candidate?: boolean;
}

export interface CandidateExpectations {
  readonly modelKey: string;
  readonly sourceLogicalVersion: string;
  readonly sourceSha256: string;
  /** Hash semântico da revisão candidata (AST + versão do catálogo). */
  readonly semanticHash: string;
  /** Hash semântico da linha de base publicada (Revisão 1). */
  readonly baselineSemanticHash: string;
  /** Variáveis que devem ser as ÚNICAS com `DEFERRED_PUBLICATION` (conjunto exato). */
  readonly deferredVariables: readonly string[];
  /**
   * SHA-256 do CONTEÚDO canônico do catálogo (o hash semântico da revisão cobre a AST e só a VERSÃO do catálogo, não o conteúdo dele: sozinho,
   * não detecta um catálogo adulterado). Pinos congelados no código; o operador não os informa.
   */
  readonly catalogSha256: string;
  readonly baselineCatalogSha256: string;
}

/** Contrato EXATO das variáveis de publicação diferida: renderizável ⇒ `absentText` governado; controle (renderable=false) ⇒ sem `absentText`. */
export interface DeferredFieldContract { readonly renderable: boolean; readonly absentText: string | null }
export const DEFERRED_FIELD_CONTRACT: Readonly<Record<string, DeferredFieldContract>> = Object.freeze({
  "processo.numeroPregao": { renderable: true, absentText: DEFERRED_PUBLICATION_TEXT },
  "controle.dataDivulgacaoPrevista": { renderable: false, absentText: null },      // controle: a regra de catálogo proíbe absentText em variável não renderizável
  "processo.dataAbertura": { renderable: true, absentText: DEFERRED_PUBLICATION_TEXT },
  "processo.horarioAbertura": { renderable: true, absentText: DEFERRED_PUBLICATION_TEXT },
  "processo.dataInicioRecebimentoPropostas": { renderable: true, absentText: DEFERRED_PUBLICATION_TEXT },
  "processo.dataFimRecebimentoPropostas": { renderable: true, absentText: DEFERRED_PUBLICATION_TEXT },
  "processo.horarioFimRecebimentoPropostas": { renderable: true, absentText: DEFERRED_PUBLICATION_TEXT },
});

export interface PackageCheck { readonly id: string; readonly ok: boolean; readonly detail: string }

/** Chaves de variável que o candidato pode alterar em relação à base (política de completude). */
export const COMPLETION_POLICY_KEYS: readonly string[] = Object.freeze(["required", "completionPolicy", "absentText"]);

const same = (a: unknown, b: unknown): boolean => sha256Hex(canonicalJson(a as never)) === sha256Hex(canonicalJson(b as never));
const check = (id: string, ok: boolean, detail: string): PackageCheck => ({ id, ok, detail });

export function verifyCandidatePackage(candidate: CandidatePackageLike, baseline: CandidatePackageLike, exp: CandidateExpectations): readonly PackageCheck[] {
  const out: PackageCheck[] = [];
  out.push(check("CANDIDATE_FLAG", candidate.candidate === true && baseline.candidate !== true, "o pacote é candidato e a linha de base é o pacote vigente"));
  out.push(check("MODEL_KEY", candidate.modelKey === exp.modelKey && baseline.modelKey === exp.modelKey, `modelKey ${candidate.modelKey}`));
  out.push(check("LOGICAL_VERSION", candidate.provenance.sourceLogicalVersion === exp.sourceLogicalVersion, `versão lógica ${candidate.provenance.sourceLogicalVersion}`));
  out.push(check("SOURCE_SHA256", candidate.provenance.sourceSha256 === exp.sourceSha256 && baseline.provenance.sourceSha256 === exp.sourceSha256, "SHA-256 da fonte jurídica congelada igual ao esperado e ao da Revisão 1"));

  const candHash = revisionSemanticHash({ ast: candidate.ast as TemplateAST2, variableCatalogVersion: candidate.catalog.version });
  const baseHash = revisionSemanticHash({ ast: baseline.ast as TemplateAST2, variableCatalogVersion: baseline.catalog.version });
  out.push(check("CANDIDATE_SEMANTIC_HASH", candHash === exp.semanticHash, `hash semântico recalculado ${candHash.slice(0, 12)}…`));
  out.push(check("BASELINE_SEMANTIC_HASH", baseHash === exp.baselineSemanticHash, `hash semântico da base recalculado ${baseHash.slice(0, 12)}…`));
  out.push(check("DISTINCT_CATALOG_VERSION", candidate.catalog.version !== baseline.catalog.version && candidate.provenance.catalogVersion === candidate.catalog.version, `catálogo ${candidate.catalog.version}`));

  out.push(check("SAME_AST", same(candidate.ast, baseline.ast), "mesma AST da Revisão 1"));
  out.push(check("SAME_MAPPING", same(candidate.mapping, baseline.mapping), "mesmo mapeamento da Revisão 1"));
  out.push(check("SAME_FROZEN_SOURCE_PACKAGE", same(candidate.approvedPackage, baseline.approvedPackage), "mesmo pacote-fonte congelado (hashes MD/DOCX/relatório) da Revisão 1 — identidade de fonte, não evidência de aprovação jurídica"));
  // Estado de revisão jurídica PRÓPRIO da candidata: obrigatório, da mesma versão lógica, coerente e sem alegação de aprovação sem evidência.
  const lr = candidate.legalReview;
  const lrProblems = !lr ? ["ausente"] : [
    ...(lr.sourceLogicalVersion !== candidate.provenance.sourceLogicalVersion ? [`versão ${lr.sourceLogicalVersion} ≠ ${candidate.provenance.sourceLogicalVersion}`] : []),
    ...(lr === baseline.legalReview ? ["reaproveita o estado da linha de base"] : []),
    ...legalReviewIssues(lr),
  ];
  out.push(check("LEGAL_REVIEW_OWN_NO_UNEVIDENCED_APPROVAL", lrProblems.length === 0, lrProblems.length ? `estado de revisão jurídica inválido: ${lrProblems.join("; ")}` : `revisão jurídica: ${effectiveLegalReviewStatus(lr)}`));

  const catalogOk = validateVariableCatalog2(candidate.catalog);
  out.push(check("CATALOG_VALID", catalogOk.ok, catalogOk.ok ? "catálogo tpl-catalog/2 válido" : `catálogo inválido: ${catalogOk.issues.length} problema(s)`));

  const baseByName = new Map<string, VariableDef2>(baseline.catalog.vars.map((v) => [v.name, v]));
  const candNames = new Set(candidate.catalog.vars.map((v) => v.name));
  const structural: string[] = [];
  if (candidate.catalog.vars.length !== baseline.catalog.vars.length || [...baseByName.keys()].some((n) => !candNames.has(n))) structural.push("conjunto de variáveis difere");
  const changed: string[] = [];
  for (const v of candidate.catalog.vars) {
    const b = baseByName.get(v.name);
    if (!b) continue;
    const keys = new Set([...Object.keys(v), ...Object.keys(b)]);
    const diff = [...keys].filter((k) => !same((v as unknown as Record<string, unknown>)[k] ?? null, (b as unknown as Record<string, unknown>)[k] ?? null));
    if (diff.length === 0) continue;
    changed.push(v.name);
    const outside = diff.filter((k) => !COMPLETION_POLICY_KEYS.includes(k));
    if (outside.length) structural.push(`${v.name}: altera ${outside.join(", ")}`);
  }
  out.push(check("CATALOG_ONLY_COMPLETION_POLICY", structural.length === 0, structural.length ? structural.join("; ") : `${changed.length} variável(is) alteradas, só na política de completude`));

  // Conteúdo EFETIVO do catálogo (não confiar no hash declarado): pino de SHA-256 do catálogo canônico + contrato campo a campo das variáveis diferidas.
  const candCatalogSha = sha256Hex(canonicalJson(candidate.catalog as never));
  out.push(check("CATALOG_CONTENT_SHA256", candCatalogSha === exp.catalogSha256, `conteúdo canônico do catálogo ${candCatalogSha.slice(0, 12)}…`));
  const baseCatalogSha = sha256Hex(canonicalJson(baseline.catalog as never));
  out.push(check("BASELINE_CATALOG_SHA256", baseCatalogSha === exp.baselineCatalogSha256, `conteúdo canônico do catálogo da base ${baseCatalogSha.slice(0, 12)}…`));
  const byName = new Map<string, VariableDef2>(candidate.catalog.vars.map((v) => [v.name, v]));
  for (const name of exp.deferredVariables) {
    const want = DEFERRED_FIELD_CONTRACT[name];
    const v = byName.get(name);
    const problems: string[] = [];
    if (!want) problems.push("variável sem contrato");
    else if (!v) problems.push("variável ausente do catálogo");
    else {
      if (v.required !== false) problems.push(`required deve ser false (é ${String(v.required)})`);
      if (v.completionPolicy !== "DEFERRED_PUBLICATION") problems.push(`completionPolicy deve ser DEFERRED_PUBLICATION (é ${String(v.completionPolicy)})`);
      if (v.renderable !== want.renderable) problems.push(`renderable deve ser ${want.renderable}`);
      if ((v.absentText ?? null) !== want.absentText) problems.push(want.absentText === null ? "absentText não é permitido em variável de controle" : `absentText deve ser exatamente "${want.absentText}"`);
    }
    out.push(check(`DEFERRED_FIELD:${name}`, problems.length === 0, problems.length ? problems.join("; ") : "contrato exato da variável diferida"));
  }

  const deferred = candidate.catalog.vars.filter((v) => v.completionPolicy === "DEFERRED_PUBLICATION").map((v) => v.name).sort();
  const wanted = [...exp.deferredVariables].sort();
  out.push(check("DEFERRED_SET_EXACT", deferred.length === wanted.length && deferred.every((n, i) => n === wanted[i]), `DEFERRED_PUBLICATION em ${deferred.length} variável(is)`));
  out.push(check("CHANGED_EQUALS_DEFERRED", changed.length === wanted.length && changed.slice().sort().every((n, i) => n === wanted[i]), "as variáveis alteradas são exatamente as aprovadas"));

  const { catalogVersion: _cv, ...candRules } = candidate.rules as Record<string, unknown>;
  const { catalogVersion: _bv, ...baseRules } = baseline.rules as Record<string, unknown>;
  out.push(check("RULES_ONLY_CATALOG_VERSION", same(candRules, baseRules) && candidate.rules.catalogVersion === candidate.catalog.version, "regras do modelo idênticas (só a versão do catálogo muda)"));
  return out;
}

export const allChecksPass = (checks: readonly PackageCheck[]): boolean => checks.every((c) => c.ok);
