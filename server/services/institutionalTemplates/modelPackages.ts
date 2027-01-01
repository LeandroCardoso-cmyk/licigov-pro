/**
 * Pacotes de MODELO versionados (dados governados compilados do Markdown aprovado; ver o README de cada pasta).
 * Um pacote NÃO cadastra o modelo, NÃO cria binding e NÃO publica: é o conteúdo-fonte que o fluxo de registro
 * (DRAFT → evidência → APPROVED → PUBLISHED, decisões humanas distintas) usa. O Markdown congelado NÃO está no repositório;
 * a procedência registra a versão lógica e o SHA-256 da fonte aprovada.
 */
import { PLATFORM_DISTRIBUTION_PINS, releaseCandidateIfPinned, selectDistributable } from "../../domain/institutionalTemplates/distributionEligibility";
import { serviceLogger } from "../observabilityService";
import type { TemplateAST2, VariableCatalog2 } from "../../domain/institutionalTemplates";
import type { MasterMapping } from "../../domain/institutionalTemplates/masterCompiler";
import bllAst from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll/ast.json";
import bllCatalog from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll/catalog.v2.json";
import bllMapping from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll/mapping.json";
import bllProvenance from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll/provenance.json";
import bllReport from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll/report.json";
import bllRules from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll/rules.json";
import bllApproval from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll/approvedPackage.json";
import bllLegalReview from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll/legalReview.json";
import type { LegalReviewRepresentation } from "../../domain/institutionalTemplates/legalReviewStatus";
import type { ModelRules } from "../../domain/institutionalTemplates/modelRules";
import type { TemplateDocumentKind } from "../../domain/institutionalTemplates/types";
import { CANDIDATE_MODEL_PACKAGES } from "./candidateModelPackages";
import { deriveDr01Candidates } from "./docReadiness01Candidates";
import { deriveMei01Candidates } from "./meiClauseCandidates";
import { deriveCdProg01Candidates } from "./cdProgressiveFidelityCandidates";
import { derivePort04Candidates } from "./port04ConcorrenciaCandidates";
// Revisão 2 CANDIDATA (política de completude: dados de publicação diferidos). Mesma AST/mapeamento/fonte jurídica da Revisão 1; só o catálogo muda.
import bllR2Catalog from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll-1.0.2/catalog.v2.json";
import bllR2Provenance from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll-1.0.2/provenance.json";
import bllR2Report from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll-1.0.2/report.json";
import bllR2Rules from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll-1.0.2/rules.json";
import bllR2LegalReview from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-bll-1.0.2/legalReview.json";

export interface ModelPackage {
  readonly modelKey: string;
  /** Tipo documental do motor compartilhado (DOC-MODELS: qualquer `TemplateDocumentKind`, não só o Edital). */
  readonly documentKind: TemplateDocumentKind;
  readonly slug: string;
  readonly displayName: string;
  /** Aplicabilidade DECLARADA (slugs exatos); a autoridade continua sendo o binding exato criado por decisão humana. */
  readonly declaredScope: Readonly<{ modality?: string; form?: string; platform?: string; nature?: string }>;
  readonly ast: TemplateAST2;
  readonly catalog: VariableCatalog2;
  readonly mapping: MasterMapping;
  readonly provenance: Readonly<{
    compiler: string; modelKey: string; sourceLogicalVersion: string; sourceSha256: string; sourceBytes: number; mappingSha256: string; catalogVersion: string;
  }>;
  readonly report: Readonly<{ astSemanticHash: string }> & Record<string, unknown>;
  /** Regras GOVERNADAS do modelo (validações determinísticas; nunca lidas de notas do sistema). */
  readonly rules: ModelRules;
  /**
   * CANDIDATO: pacote preparado para uma revisão futura, NÃO publicado, NÃO oferecido nos presets de registro e NÃO registrável pela API
   * (só com autorização explícita do Owner). Nunca substitui a revisão publicada; não cria binding.
   */
  readonly candidate?: boolean;
  /**
   * Pacote-FONTE congelado (hashes do MD, DOCX e relatório de controle) — identidade/proveniência da fonte, nunca runtime.
   * O rótulo `status` registrado nele é uma DECLARAÇÃO não verificada: NÃO é evidência de aprovação jurídica (ver `legalReview`).
   */
  readonly approvedPackage: Readonly<Record<string, unknown>>;
  /** Estado de revisão jurídica PRÓPRIO desta versão (aprovação só com evidência legítima; ver `legalReviewStatus.ts`). */
  readonly legalReview: LegalReviewRepresentation;
}

export const BLL_MODEL_KEY = "EDITAL_PREGAO_ELETRONICO_BLL";

const BASE_MODEL_PACKAGES: readonly ModelPackage[] = Object.freeze([
  Object.freeze({
    modelKey: BLL_MODEL_KEY, documentKind: "edital" as const, slug: "edital-pregao-eletronico-bll", displayName: "Edital — Pregão Eletrônico — BLL",
    declaredScope: Object.freeze({ modality: "pregao", form: "eletronica", platform: "bll" }),
    ast: bllAst as unknown as TemplateAST2, catalog: bllCatalog as unknown as VariableCatalog2, mapping: bllMapping as unknown as MasterMapping,
    provenance: bllProvenance, report: bllReport as unknown as ModelPackage["report"],
    rules: bllRules as unknown as ModelRules, approvedPackage: bllApproval as Record<string, unknown>,
    legalReview: bllLegalReview as unknown as LegalReviewRepresentation,
  }),
  // Revisão 2 CANDIDATA — 1.0.2-draft: dados de publicação diferidos (número do pregão e cronograma não bloqueiam a composição).
  Object.freeze({
    modelKey: BLL_MODEL_KEY, documentKind: "edital" as const, slug: "edital-pregao-eletronico-bll", displayName: "Edital — Pregão Eletrônico — BLL",
    declaredScope: Object.freeze({ modality: "pregao", form: "eletronica", platform: "bll" }),
    ast: bllAst as unknown as TemplateAST2, catalog: bllR2Catalog as unknown as VariableCatalog2, mapping: bllMapping as unknown as MasterMapping,
    provenance: bllR2Provenance, report: bllR2Report as unknown as ModelPackage["report"],
    rules: bllR2Rules as unknown as ModelRules, approvedPackage: bllApproval as Record<string, unknown>, candidate: true,
    legalReview: bllR2LegalReview as unknown as LegalReviewRepresentation,
  }),
  // DOC-MODELS — pacotes CANDIDATOS curados dos demais modelos-mestre (draft; revisão jurídica pendente; nunca publicáveis pela API).
  ...CANDIDATE_MODEL_PACKAGES,
]);

/**
 * Registro completo: pacotes-base + revisões CANDIDATAS DOC-READINESS-01 derivadas deles por conjunto de patches versionado
 * (propostas de redação pendentes de revisão competente; candidatas — nunca presets, adoção ou revisão vigente; bases intactas).
 */
const DR01_CANDIDATES: readonly ModelPackage[] = deriveDr01Candidates(BASE_MODEL_PACKAGES);
/** CD-PROG-01 — candidata da instrução da Contratação Direta fiel aos fatos registrados, derivada da DR01 da CD (não publicada). */
/**
 * MODEL-DISTRIBUTION-BATCH-01: a condição `candidate` é liberada SOMENTE dos pacotes cuja identidade exata consta de um pino que a libera
 * (DFD, PP DR01, ETP, TR DR01); as derivações abaixo partem dos pacotes ainda candidatos (bases e DR01 intactos).
 */
/** PORT-04 — Concorrências com o Anexo I condicional; base das candidatas de MEI dessas três famílias. */
const PORT04_CANDIDATES: readonly ModelPackage[] = derivePort04Candidates(DR01_CANDIDATES);
const RAW_MODEL_PACKAGES: readonly ModelPackage[] = [...BASE_MODEL_PACKAGES, ...DR01_CANDIDATES, ...deriveCdProg01Candidates(DR01_CANDIDATES), ...PORT04_CANDIDATES,
  // MEI-DOC-JOURNEY-01 — Editais com a cláusula de exclusividade de MEI (candidatas; não registráveis nem distribuídas).
  ...deriveMei01Candidates([...BASE_MODEL_PACKAGES, ...DR01_CANDIDATES, ...PORT04_CANDIDATES])];
export const MODEL_PACKAGES: readonly ModelPackage[] = Object.freeze(RAW_MODEL_PACKAGES.map((p) => releaseCandidateIfPinned(p)));

/** Regras governadas do modelo cujo catálogo tem a versão informada (`null` = catálogo sem regras, ex.: v1). */
export function getModelRulesForCatalog(catalogVersion: string): ModelRules | null {
  return MODEL_PACKAGES.find((p) => p.catalog.version === catalogVersion)?.rules ?? null;
}

/**
 * MODEL-ONBOARDING-FAST-01 — FONTE ÚNICA da elegibilidade de DISTRIBUIÇÃO da plataforma: pacotes não candidatos cujo pino EXATO consta de
 * `PLATFORM_DISTRIBUTION_PINS` (versão, fonte, hash semântico, catálogo). Catálogo, presets, preparação em lote, adoção coordenada, derivação por
 * pacote vigente e atualização partem daqui — nunca de um filtro local. Candidatos nunca entram; incluir pacote exige ato próprio da plataforma.
 */
let distributableCache: readonly ModelPackage[] | null = null;
export function distributablePackages(): readonly ModelPackage[] {
  if (distributableCache) return distributableCache;
  distributableCache = selectDistributable(MODEL_PACKAGES);
  // observabilidade: pino que deixou de casar (pacote alterado sem atualizar a elegibilidade) retira a distribuição — nunca em silêncio
  const missing = PLATFORM_DISTRIBUTION_PINS.filter((pin) => !distributableCache!.some((p) => p.modelKey === pin.modelKey));
  if (missing.length) serviceLogger("modelPackages").warn("platform_distribution_pin_unmatched", { pins: missing.map((p) => `${p.modelKey}@${p.sourceLogicalVersion}`) });
  return distributableCache;
}

/** Pacote PUBLICÁVEL/registrável do modelo (a revisão vigente DISTRIBUÍDA). Candidatos NUNCA são devolvidos aqui. */
export function getModelPackage(modelKey: string): ModelPackage | null {
  return distributablePackages().find((p) => p.modelKey === modelKey) ?? null;
}

/** Pacote por versão lógica da fonte, inclusive CANDIDATOS (uso interno/testes; o registro de candidato exige autorização explícita). */
export function getModelPackageVersion(modelKey: string, sourceLogicalVersion: string): ModelPackage | null {
  return MODEL_PACKAGES.find((p) => p.modelKey === modelKey && p.provenance.sourceLogicalVersion === sourceLogicalVersion) ?? null;
}

/**
 * Fonte dos pacotes da plataforma, injetável em TESTE (pacotes sintéticos que nunca existem em runtime). Em produção: o registro estático acima.
 * `distributable` = o que a plataforma oferece para adoção; `current` = versão vigente distribuída; `version` = versão exata (inclusive histórica,
 * para leitura de procedência e fusão de 3 vias — nunca para oferecer candidato).
 */
export interface PackageSource {
  readonly current: (modelKey: string) => ModelPackage | null;
  readonly version: (modelKey: string, version: string) => ModelPackage | null;
  readonly distributable?: () => readonly ModelPackage[];
}
export const STATIC_PACKAGE_SOURCE: PackageSource = Object.freeze({ current: getModelPackage, version: getModelPackageVersion, distributable: distributablePackages });

/** Pacotes distribuídos por uma fonte (fonte de teste sem `distributable` ⇒ os vigentes de `current` não são inferidos: lista estática). */
export const distributableOf = (source: PackageSource): readonly ModelPackage[] => source.distributable ? source.distributable() : distributablePackages();

