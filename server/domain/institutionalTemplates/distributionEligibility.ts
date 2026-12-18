/**
 * MODEL-ONBOARDING-FAST-01 — ELEGIBILIDADE DE DISTRIBUIÇÃO da plataforma (Domain Layer, puro: sem banco, rede ou relógio).
 *
 * O que é: a lista EXPRESSA e versionada dos pacotes que a plataforma DISTRIBUI aos órgãos para adoção (catálogo, presets, preparação em lote,
 * adoção coordenada, derivação por pacote vigente). É distinta de:
 *  - `candidate` (estado do pacote no repositório): candidato NUNCA é distribuível, mesmo que listado aqui;
 *  - allowlist de REGISTRO técnico de candidatas (`candidateRegistrationAllowlist.ts`): autoriza registrar DRAFT num destino, não distribuir;
 *  - estado do tenant (identidades/revisões/vínculos) e aprovação jurídica do conteúdo.
 *
 * Fail-closed: cada entrada fixa a versão lógica, o SHA-256 da fonte congelada, o hash semântico e o SHA-256 canônico do catálogo. Pacote cuja
 * identidade exata divergir do pino NÃO é distribuído. Incluir um pacote novo exige ato próprio da plataforma (revisão, pinos e alcance) e
 * revisão de código desta lista — nunca é efeito colateral de homologação técnica, registro em tenant ou escolha do usuário.
 */
import { canonicalJson, sha256Hex } from "../canonicalJson";
import { revisionSemanticHash } from "./semanticHash";
import type { TemplateAST2 } from "./ast2";

export const DISTRIBUTION_ELIGIBILITY_VERSION = "platform-distribution/1 (MODEL-ONBOARDING-FAST-01)";

export interface DistributionPin {
  readonly modelKey: string;
  readonly sourceLogicalVersion: string;
  readonly sourceSha256: string;
  readonly semanticHash: string;
  readonly catalogVersion: string;
  readonly catalogSha256: string;
  /** Decisão da plataforma que autoriza a distribuição (rastreável; não é aprovação jurídica do conteúdo nem ato do órgão). */
  readonly basis: string;
}

/**
 * Baseline: SOMENTE o pacote já distribuído antes desta missão (Edital Pregão Eletrônico — BLL 1.0.1-draft). Nenhuma candidata é promovida aqui
 * (CD DR01, CD-PROG-01, BLL 1.0.2 / DR01, ARP e os demais candidatos seguem fora).
 */
export const PLATFORM_DISTRIBUTION_PINS: readonly DistributionPin[] = Object.freeze([
  Object.freeze({
    modelKey: "EDITAL_PREGAO_ELETRONICO_BLL", sourceLogicalVersion: "1.0.1-draft",
    sourceSha256: "6795b2abc858660d5658d8ce55afa3633cdbab772e1a7e32fd771cec43997904",
    semanticHash: "e62297e16e4d3c2e0bbef5d288f1a0e675675c4d741f6b2afe1d5c265431da5d",
    catalogVersion: "edital-pregao-eletronico-bll/1.0.1-draft.c2",
    catalogSha256: "793c02815da5d12ab8c2b872a188fb1fa292adf3144a76c3ca470047a4220510",
    basis: "Pacote vigente já distribuído antes de MODEL-ONBOARDING-FAST-01 (preset/adoção da API). Distribuir ≠ aprovar juridicamente.",
  }),
]);

/** Forma estrutural mínima do pacote (o domínio não importa serviços). */
export interface DistributablePackageLike {
  readonly modelKey: string;
  readonly candidate?: boolean;
  readonly ast: unknown;
  readonly catalog: { readonly version: string };
  readonly provenance: { readonly sourceLogicalVersion: string; readonly sourceSha256: string };
}

/** O pacote corresponde EXATAMENTE ao pino (identidade recalculada; nada declarado no pacote é aceito sem recálculo). */
export function matchesDistributionPin(pkg: DistributablePackageLike, pin: DistributionPin): boolean {
  if (pkg.candidate === true) return false;
  if (pkg.modelKey !== pin.modelKey || pkg.provenance.sourceLogicalVersion !== pin.sourceLogicalVersion) return false;
  if (pkg.provenance.sourceSha256 !== pin.sourceSha256 || pkg.catalog.version !== pin.catalogVersion) return false;
  if (sha256Hex(canonicalJson(pkg.catalog as never)) !== pin.catalogSha256) return false;
  return revisionSemanticHash({ ast: pkg.ast as TemplateAST2, variableCatalogVersion: pkg.catalog.version }) === pin.semanticHash;
}

/**
 * Pacotes DISTRIBUÍVEIS de um registro: não candidatos, com pino exato. Fail-closed: duplicidade de chave/versão no pino ou no resultado ⇒ lança
 * (configuração inválida nunca vira catálogo ambíguo). Ordem estável (a do registro).
 */
export function selectDistributable<T extends DistributablePackageLike>(registry: readonly T[], pins: readonly DistributionPin[] = PLATFORM_DISTRIBUTION_PINS): readonly T[] {
  const keys = new Set<string>();
  for (const p of pins) {
    if (keys.has(p.modelKey)) throw new Error(`elegibilidade de distribuição inválida: mais de um pino para ${p.modelKey}`);
    keys.add(p.modelKey);
  }
  const out = registry.filter((pkg) => pins.some((pin) => matchesDistributionPin(pkg, pin)));
  const seen = new Set<string>();
  for (const p of out) {
    if (seen.has(p.modelKey)) throw new Error(`elegibilidade de distribuição inválida: mais de um pacote distribuível para ${p.modelKey}`);
    seen.add(p.modelKey);
  }
  return Object.freeze([...out]);
}
