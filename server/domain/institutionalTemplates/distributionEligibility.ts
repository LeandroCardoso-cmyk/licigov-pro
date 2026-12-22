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

export const DISTRIBUTION_ELIGIBILITY_VERSION = "platform-distribution/2 (MODEL-DISTRIBUTION-BATCH-01)";

export interface DistributionPin {
  readonly modelKey: string;
  readonly sourceLogicalVersion: string;
  readonly sourceSha256: string;
  readonly semanticHash: string;
  readonly catalogVersion: string;
  readonly catalogSha256: string;
  /** Decisão da plataforma que autoriza a distribuição (rastreável; não é aprovação jurídica do conteúdo nem ato do órgão). */
  readonly basis: string;
  /**
   * MODEL-DISTRIBUTION-BATCH-01: este pino LIBERA a condição `candidate` EXCLUSIVAMENTE do pacote de identidade exata (versão, fonte, hash semântico, catálogo).
   * Qualquer outra versão do mesmo modelo (ex.: a base de PP/TR sem DR01, BLL 1.0.2) permanece candidata. Sem este campo, candidato nunca é distribuível.
   */
  readonly releasesCandidate?: true;
}

const BATCH01_BASIS = "MODEL-DISTRIBUTION-BATCH-01 (decisões do Owner D1–D5): disponibilização técnica como modelo de plataforma, mantendo PENDENTE_REVISAO_JURIDICA e todos os controles de autoria, aprovação, publicação e autoridade institucional do órgão. Distribuir ≠ aprovar juridicamente ≠ ato da prefeitura.";

/**
 * Pacotes distribuídos: o BLL 1.0.1-draft (anterior a MODEL-ONBOARDING-FAST-01) e o LOTE 1 (MODEL-DISTRIBUTION-BATCH-01: DFD, Pesquisa de Preços DR01,
 * ETP e TR DR01). Nenhuma outra candidata é promovida (CD DR01, CD-PROG-01, BLL 1.0.2 / DR01, ARP, Projeto Básico, demais editais, contratos, parecer etc. seguem fora).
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
  Object.freeze({
    modelKey: "DFD_FORMALIZACAO_DEMANDA", sourceLogicalVersion: "1.0.0-draft",
    sourceSha256: "b59bde0bb503c056b13de0d50d56510f63a8a353920e1fe01b2dd83ba5e3ef09",
    semanticHash: "f24d5710697a26052267238a10fc6a7d1a59ddb769efaa00be0b92a92f85d8b1",
    catalogVersion: "dfd/1.0.0-draft.c3",
    catalogSha256: "d9e92d642015d18ecb1f1e068e41d09478fc15a58082856a0e54485fffa5fee1",
    basis: BATCH01_BASIS, releasesCandidate: true as const,
  }),
  Object.freeze({
    modelKey: "PP_PESQUISA_PRECOS", sourceLogicalVersion: "1.0.0-draft.dr01",
    sourceSha256: "7d413dd7fd567cf2785e0962ce93122700fbd949a7322dfe423ace83847f3e1d",
    semanticHash: "c9a759c93071df3f090a3271d80d75ec976f266dbd5372941867e7a89f09a842",
    catalogVersion: "pesquisa-precos/1.0.0-draft.c3.dr01",
    catalogSha256: "d7fd350152f1774bf240c8927cbecfe02d308d7c230ef952beb826741bad3471",
    basis: `${BATCH01_BASIS} D2: versão DR01 (identificação do proponente por CPF ou CNPJ; aplicabilidade normativa municipal é decisão jurídica do órgão).`, releasesCandidate: true as const,
  }),
  Object.freeze({
    modelKey: "ETP_ESTUDO_TECNICO_PRELIMINAR", sourceLogicalVersion: "1.0.0-draft",
    sourceSha256: "b016aaefe5289d59385e3e71283a5ffb7d713d437252d51e2e9fe927ac18b56a",
    semanticHash: "2761bb89eacf66c8c830087b98a8b8190b28b1f05030bef67c61ccebe05159f1",
    catalogVersion: "etp/1.0.0-draft.c3",
    catalogSha256: "e0d7aaa1563b89f2b2e1da08578aeeb543ca753c00eba744cf33f9982bd20371",
    basis: `${BATCH01_BASIS} Cita a Pesquisa de Preços oficial por referência exata (sem ela, bloqueio explicável).`, releasesCandidate: true as const,
  }),
  Object.freeze({
    modelKey: "TR_TERMO_REFERENCIA_BENS_SERVICOS", sourceLogicalVersion: "1.0.0-draft.dr01",
    sourceSha256: "bd1d8b62210f417cc0ea2c660704e82ec38c17d0c8a14b1150eff830ea01fb1b",
    semanticHash: "e78c12a38f16776d1bede3d47f421e01164fca30ee8fcbbbeb5be36e08d67429",
    catalogVersion: "tr-bens-servicos/1.0.0-draft.c3.dr01",
    catalogSha256: "6b1e6e0524747d1c969172930a8391cab63c0852c202c0119c680306172fe916",
    basis: `${BATCH01_BASIS} D2: versão DR01. D3: escopo declarado vazio mantido condicionado à comprovação de que não permite seleção automática para obras (Projeto Básico não faz parte do lote).`, releasesCandidate: true as const,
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

/** O pacote corresponde EXATAMENTE ao pino (identidade recalculada; nada declarado no pacote é aceito sem recálculo). Candidato só casa com pino que o libera. */
export function matchesDistributionPin(pkg: DistributablePackageLike, pin: DistributionPin): boolean {
  if (pkg.candidate === true && pin.releasesCandidate !== true) return false;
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

/**
 * Libera a condição `candidate` do pacote SOMENTE quando a identidade exata casa com um pino que a libera (fail-closed: qualquer divergência
 * mantém o pacote candidato, inalterado). Devolve o mesmo objeto quando nada muda; a liberação não altera conteúdo, hash nem procedência.
 */
export function releaseCandidateIfPinned<T extends DistributablePackageLike>(pkg: T, pins: readonly DistributionPin[] = PLATFORM_DISTRIBUTION_PINS): T {
  if (pkg.candidate !== true) return pkg;
  if (!pins.some((pin) => pin.releasesCandidate === true && matchesDistributionPin(pkg, pin))) return pkg;
  const { candidate: _released, ...rest } = pkg;
  return Object.freeze(rest) as unknown as T;
}
