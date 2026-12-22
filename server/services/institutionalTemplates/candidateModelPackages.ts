/**
 * DOC-MODELS — pacotes CANDIDATOS dos modelos-mestre (exceto o Edital BLL vigente). Cada pasta em
 * `server/domain/institutionalTemplates/models/<slug>/` traz mapeamento e catálogo CURADOS (não mecânicos), AST compilada do Markdown-fonte
 * (SHA-256 em `provenance.json`/`sourcePackage.json`; a fonte NÃO é versionada) e revisão jurídica PENDENTE.
 *
 * Um candidato NÃO é publicável nem registrável pela API (`ModelRegistrationService` exige autorização explícita), NÃO aparece nos presets
 * nem na adoção assistida e NÃO cria binding. Elaboração técnica assistida ≠ revisão jurídica ≠ aprovação/ativação institucional.
 * ARQUIVO GERADO a partir do registro curado da missão (não editar à mão a lista; editar o registro e regenerar).
 */
import type { TemplateAST2, VariableCatalog2 } from "../../domain/institutionalTemplates";
import type { MasterMapping } from "../../domain/institutionalTemplates/masterCompiler";
import type { LegalReviewRepresentation } from "../../domain/institutionalTemplates/legalReviewStatus";
import type { ModelRules } from "../../domain/institutionalTemplates/modelRules";
import type { TemplateDocumentKind } from "../../domain/institutionalTemplates/types";
import type { ModelPackage } from "./modelPackages";
import dfdAst from "../../domain/institutionalTemplates/models/dfd/ast.json";
import dfdCatalog from "../../domain/institutionalTemplates/models/dfd/catalog.v2.json";
import dfdMapping from "../../domain/institutionalTemplates/models/dfd/mapping.json";
import dfdProvenance from "../../domain/institutionalTemplates/models/dfd/provenance.json";
import dfdReport from "../../domain/institutionalTemplates/models/dfd/report.json";
import dfdRules from "../../domain/institutionalTemplates/models/dfd/rules.json";
import dfdSource from "../../domain/institutionalTemplates/models/dfd/sourcePackage.json";
import dfdLegalReview from "../../domain/institutionalTemplates/models/dfd/legalReview.json";
import etpAst from "../../domain/institutionalTemplates/models/etp/ast.json";
import etpCatalog from "../../domain/institutionalTemplates/models/etp/catalog.v2.json";
import etpMapping from "../../domain/institutionalTemplates/models/etp/mapping.json";
import etpProvenance from "../../domain/institutionalTemplates/models/etp/provenance.json";
import etpReport from "../../domain/institutionalTemplates/models/etp/report.json";
import etpRules from "../../domain/institutionalTemplates/models/etp/rules.json";
import etpSource from "../../domain/institutionalTemplates/models/etp/sourcePackage.json";
import etpLegalReview from "../../domain/institutionalTemplates/models/etp/legalReview.json";
import pesquisaPrecosAst from "../../domain/institutionalTemplates/models/pesquisa-precos/ast.json";
import pesquisaPrecosCatalog from "../../domain/institutionalTemplates/models/pesquisa-precos/catalog.v2.json";
import pesquisaPrecosMapping from "../../domain/institutionalTemplates/models/pesquisa-precos/mapping.json";
import pesquisaPrecosProvenance from "../../domain/institutionalTemplates/models/pesquisa-precos/provenance.json";
import pesquisaPrecosReport from "../../domain/institutionalTemplates/models/pesquisa-precos/report.json";
import pesquisaPrecosRules from "../../domain/institutionalTemplates/models/pesquisa-precos/rules.json";
import pesquisaPrecosSource from "../../domain/institutionalTemplates/models/pesquisa-precos/sourcePackage.json";
import pesquisaPrecosLegalReview from "../../domain/institutionalTemplates/models/pesquisa-precos/legalReview.json";
import trBensServicosAst from "../../domain/institutionalTemplates/models/tr-bens-servicos/ast.json";
import trBensServicosCatalog from "../../domain/institutionalTemplates/models/tr-bens-servicos/catalog.v2.json";
import trBensServicosMapping from "../../domain/institutionalTemplates/models/tr-bens-servicos/mapping.json";
import trBensServicosProvenance from "../../domain/institutionalTemplates/models/tr-bens-servicos/provenance.json";
import trBensServicosReport from "../../domain/institutionalTemplates/models/tr-bens-servicos/report.json";
import trBensServicosRules from "../../domain/institutionalTemplates/models/tr-bens-servicos/rules.json";
import trBensServicosSource from "../../domain/institutionalTemplates/models/tr-bens-servicos/sourcePackage.json";
import trBensServicosLegalReview from "../../domain/institutionalTemplates/models/tr-bens-servicos/legalReview.json";
import projetoBasicoAst from "../../domain/institutionalTemplates/models/projeto-basico/ast.json";
import projetoBasicoCatalog from "../../domain/institutionalTemplates/models/projeto-basico/catalog.v2.json";
import projetoBasicoMapping from "../../domain/institutionalTemplates/models/projeto-basico/mapping.json";
import projetoBasicoProvenance from "../../domain/institutionalTemplates/models/projeto-basico/provenance.json";
import projetoBasicoReport from "../../domain/institutionalTemplates/models/projeto-basico/report.json";
import projetoBasicoRules from "../../domain/institutionalTemplates/models/projeto-basico/rules.json";
import projetoBasicoSource from "../../domain/institutionalTemplates/models/projeto-basico/sourcePackage.json";
import projetoBasicoLegalReview from "../../domain/institutionalTemplates/models/projeto-basico/legalReview.json";
import editalPregaoEletronicoComprasgovAst from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-comprasgov/ast.json";
import editalPregaoEletronicoComprasgovCatalog from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-comprasgov/catalog.v2.json";
import editalPregaoEletronicoComprasgovMapping from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-comprasgov/mapping.json";
import editalPregaoEletronicoComprasgovProvenance from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-comprasgov/provenance.json";
import editalPregaoEletronicoComprasgovReport from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-comprasgov/report.json";
import editalPregaoEletronicoComprasgovRules from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-comprasgov/rules.json";
import editalPregaoEletronicoComprasgovSource from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-comprasgov/sourcePackage.json";
import editalPregaoEletronicoComprasgovLegalReview from "../../domain/institutionalTemplates/models/edital-pregao-eletronico-comprasgov/legalReview.json";
import editalPregaoPresencialAst from "../../domain/institutionalTemplates/models/edital-pregao-presencial/ast.json";
import editalPregaoPresencialCatalog from "../../domain/institutionalTemplates/models/edital-pregao-presencial/catalog.v2.json";
import editalPregaoPresencialMapping from "../../domain/institutionalTemplates/models/edital-pregao-presencial/mapping.json";
import editalPregaoPresencialProvenance from "../../domain/institutionalTemplates/models/edital-pregao-presencial/provenance.json";
import editalPregaoPresencialReport from "../../domain/institutionalTemplates/models/edital-pregao-presencial/report.json";
import editalPregaoPresencialRules from "../../domain/institutionalTemplates/models/edital-pregao-presencial/rules.json";
import editalPregaoPresencialSource from "../../domain/institutionalTemplates/models/edital-pregao-presencial/sourcePackage.json";
import editalPregaoPresencialLegalReview from "../../domain/institutionalTemplates/models/edital-pregao-presencial/legalReview.json";
import editalConcorrenciaEletronicaBllAst from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-bll/ast.json";
import editalConcorrenciaEletronicaBllCatalog from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-bll/catalog.v2.json";
import editalConcorrenciaEletronicaBllMapping from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-bll/mapping.json";
import editalConcorrenciaEletronicaBllProvenance from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-bll/provenance.json";
import editalConcorrenciaEletronicaBllReport from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-bll/report.json";
import editalConcorrenciaEletronicaBllRules from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-bll/rules.json";
import editalConcorrenciaEletronicaBllSource from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-bll/sourcePackage.json";
import editalConcorrenciaEletronicaBllLegalReview from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-bll/legalReview.json";
import editalConcorrenciaEletronicaComprasgovAst from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-comprasgov/ast.json";
import editalConcorrenciaEletronicaComprasgovCatalog from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-comprasgov/catalog.v2.json";
import editalConcorrenciaEletronicaComprasgovMapping from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-comprasgov/mapping.json";
import editalConcorrenciaEletronicaComprasgovProvenance from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-comprasgov/provenance.json";
import editalConcorrenciaEletronicaComprasgovReport from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-comprasgov/report.json";
import editalConcorrenciaEletronicaComprasgovRules from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-comprasgov/rules.json";
import editalConcorrenciaEletronicaComprasgovSource from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-comprasgov/sourcePackage.json";
import editalConcorrenciaEletronicaComprasgovLegalReview from "../../domain/institutionalTemplates/models/edital-concorrencia-eletronica-comprasgov/legalReview.json";
import editalConcorrenciaPresencialAst from "../../domain/institutionalTemplates/models/edital-concorrencia-presencial/ast.json";
import editalConcorrenciaPresencialCatalog from "../../domain/institutionalTemplates/models/edital-concorrencia-presencial/catalog.v2.json";
import editalConcorrenciaPresencialMapping from "../../domain/institutionalTemplates/models/edital-concorrencia-presencial/mapping.json";
import editalConcorrenciaPresencialProvenance from "../../domain/institutionalTemplates/models/edital-concorrencia-presencial/provenance.json";
import editalConcorrenciaPresencialReport from "../../domain/institutionalTemplates/models/edital-concorrencia-presencial/report.json";
import editalConcorrenciaPresencialRules from "../../domain/institutionalTemplates/models/edital-concorrencia-presencial/rules.json";
import editalConcorrenciaPresencialSource from "../../domain/institutionalTemplates/models/edital-concorrencia-presencial/sourcePackage.json";
import editalConcorrenciaPresencialLegalReview from "../../domain/institutionalTemplates/models/edital-concorrencia-presencial/legalReview.json";
import contratacaoDiretaAst from "../../domain/institutionalTemplates/models/contratacao-direta/ast.json";
import contratacaoDiretaCatalog from "../../domain/institutionalTemplates/models/contratacao-direta/catalog.v2.json";
import contratacaoDiretaMapping from "../../domain/institutionalTemplates/models/contratacao-direta/mapping.json";
import contratacaoDiretaProvenance from "../../domain/institutionalTemplates/models/contratacao-direta/provenance.json";
import contratacaoDiretaReport from "../../domain/institutionalTemplates/models/contratacao-direta/report.json";
import contratacaoDiretaRules from "../../domain/institutionalTemplates/models/contratacao-direta/rules.json";
import contratacaoDiretaSource from "../../domain/institutionalTemplates/models/contratacao-direta/sourcePackage.json";
import contratacaoDiretaLegalReview from "../../domain/institutionalTemplates/models/contratacao-direta/legalReview.json";
import contratoAquisicaoBensAst from "../../domain/institutionalTemplates/models/contrato-aquisicao-bens/ast.json";
import contratoAquisicaoBensCatalog from "../../domain/institutionalTemplates/models/contrato-aquisicao-bens/catalog.v2.json";
import contratoAquisicaoBensMapping from "../../domain/institutionalTemplates/models/contrato-aquisicao-bens/mapping.json";
import contratoAquisicaoBensProvenance from "../../domain/institutionalTemplates/models/contrato-aquisicao-bens/provenance.json";
import contratoAquisicaoBensReport from "../../domain/institutionalTemplates/models/contrato-aquisicao-bens/report.json";
import contratoAquisicaoBensRules from "../../domain/institutionalTemplates/models/contrato-aquisicao-bens/rules.json";
import contratoAquisicaoBensSource from "../../domain/institutionalTemplates/models/contrato-aquisicao-bens/sourcePackage.json";
import contratoAquisicaoBensLegalReview from "../../domain/institutionalTemplates/models/contrato-aquisicao-bens/legalReview.json";
import contratoObrasEngenhariaAst from "../../domain/institutionalTemplates/models/contrato-obras-engenharia/ast.json";
import contratoObrasEngenhariaCatalog from "../../domain/institutionalTemplates/models/contrato-obras-engenharia/catalog.v2.json";
import contratoObrasEngenhariaMapping from "../../domain/institutionalTemplates/models/contrato-obras-engenharia/mapping.json";
import contratoObrasEngenhariaProvenance from "../../domain/institutionalTemplates/models/contrato-obras-engenharia/provenance.json";
import contratoObrasEngenhariaReport from "../../domain/institutionalTemplates/models/contrato-obras-engenharia/report.json";
import contratoObrasEngenhariaRules from "../../domain/institutionalTemplates/models/contrato-obras-engenharia/rules.json";
import contratoObrasEngenhariaSource from "../../domain/institutionalTemplates/models/contrato-obras-engenharia/sourcePackage.json";
import contratoObrasEngenhariaLegalReview from "../../domain/institutionalTemplates/models/contrato-obras-engenharia/legalReview.json";
import contratoPrestacaoServicosAst from "../../domain/institutionalTemplates/models/contrato-prestacao-servicos/ast.json";
import contratoPrestacaoServicosCatalog from "../../domain/institutionalTemplates/models/contrato-prestacao-servicos/catalog.v2.json";
import contratoPrestacaoServicosMapping from "../../domain/institutionalTemplates/models/contrato-prestacao-servicos/mapping.json";
import contratoPrestacaoServicosProvenance from "../../domain/institutionalTemplates/models/contrato-prestacao-servicos/provenance.json";
import contratoPrestacaoServicosReport from "../../domain/institutionalTemplates/models/contrato-prestacao-servicos/report.json";
import contratoPrestacaoServicosRules from "../../domain/institutionalTemplates/models/contrato-prestacao-servicos/rules.json";
import contratoPrestacaoServicosSource from "../../domain/institutionalTemplates/models/contrato-prestacao-servicos/sourcePackage.json";
import contratoPrestacaoServicosLegalReview from "../../domain/institutionalTemplates/models/contrato-prestacao-servicos/legalReview.json";
import parecerJuridicoAst from "../../domain/institutionalTemplates/models/parecer-juridico/ast.json";
import parecerJuridicoCatalog from "../../domain/institutionalTemplates/models/parecer-juridico/catalog.v2.json";
import parecerJuridicoMapping from "../../domain/institutionalTemplates/models/parecer-juridico/mapping.json";
import parecerJuridicoProvenance from "../../domain/institutionalTemplates/models/parecer-juridico/provenance.json";
import parecerJuridicoReport from "../../domain/institutionalTemplates/models/parecer-juridico/report.json";
import parecerJuridicoRules from "../../domain/institutionalTemplates/models/parecer-juridico/rules.json";
import parecerJuridicoSource from "../../domain/institutionalTemplates/models/parecer-juridico/sourcePackage.json";
import parecerJuridicoLegalReview from "../../domain/institutionalTemplates/models/parecer-juridico/legalReview.json";
import ataRegistroPrecosAst from "../../domain/institutionalTemplates/models/ata-registro-precos/ast.json";
import ataRegistroPrecosCatalog from "../../domain/institutionalTemplates/models/ata-registro-precos/catalog.v2.json";
import ataRegistroPrecosMapping from "../../domain/institutionalTemplates/models/ata-registro-precos/mapping.json";
import ataRegistroPrecosProvenance from "../../domain/institutionalTemplates/models/ata-registro-precos/provenance.json";
import ataRegistroPrecosReport from "../../domain/institutionalTemplates/models/ata-registro-precos/report.json";
import ataRegistroPrecosRules from "../../domain/institutionalTemplates/models/ata-registro-precos/rules.json";
import ataRegistroPrecosSource from "../../domain/institutionalTemplates/models/ata-registro-precos/sourcePackage.json";
import ataRegistroPrecosLegalReview from "../../domain/institutionalTemplates/models/ata-registro-precos/legalReview.json";
import termoAditivoAst from "../../domain/institutionalTemplates/models/termo-aditivo/ast.json";
import termoAditivoCatalog from "../../domain/institutionalTemplates/models/termo-aditivo/catalog.v2.json";
import termoAditivoMapping from "../../domain/institutionalTemplates/models/termo-aditivo/mapping.json";
import termoAditivoProvenance from "../../domain/institutionalTemplates/models/termo-aditivo/provenance.json";
import termoAditivoReport from "../../domain/institutionalTemplates/models/termo-aditivo/report.json";
import termoAditivoRules from "../../domain/institutionalTemplates/models/termo-aditivo/rules.json";
import termoAditivoSource from "../../domain/institutionalTemplates/models/termo-aditivo/sourcePackage.json";
import termoAditivoLegalReview from "../../domain/institutionalTemplates/models/termo-aditivo/legalReview.json";
import termoApostilamentoAst from "../../domain/institutionalTemplates/models/termo-apostilamento/ast.json";
import termoApostilamentoCatalog from "../../domain/institutionalTemplates/models/termo-apostilamento/catalog.v2.json";
import termoApostilamentoMapping from "../../domain/institutionalTemplates/models/termo-apostilamento/mapping.json";
import termoApostilamentoProvenance from "../../domain/institutionalTemplates/models/termo-apostilamento/provenance.json";
import termoApostilamentoReport from "../../domain/institutionalTemplates/models/termo-apostilamento/report.json";
import termoApostilamentoRules from "../../domain/institutionalTemplates/models/termo-apostilamento/rules.json";
import termoApostilamentoSource from "../../domain/institutionalTemplates/models/termo-apostilamento/sourcePackage.json";
import termoApostilamentoLegalReview from "../../domain/institutionalTemplates/models/termo-apostilamento/legalReview.json";
import termoExtincaoContratualAst from "../../domain/institutionalTemplates/models/termo-extincao-contratual/ast.json";
import termoExtincaoContratualCatalog from "../../domain/institutionalTemplates/models/termo-extincao-contratual/catalog.v2.json";
import termoExtincaoContratualMapping from "../../domain/institutionalTemplates/models/termo-extincao-contratual/mapping.json";
import termoExtincaoContratualProvenance from "../../domain/institutionalTemplates/models/termo-extincao-contratual/provenance.json";
import termoExtincaoContratualReport from "../../domain/institutionalTemplates/models/termo-extincao-contratual/report.json";
import termoExtincaoContratualRules from "../../domain/institutionalTemplates/models/termo-extincao-contratual/rules.json";
import termoExtincaoContratualSource from "../../domain/institutionalTemplates/models/termo-extincao-contratual/sourcePackage.json";
import termoExtincaoContratualLegalReview from "../../domain/institutionalTemplates/models/termo-extincao-contratual/legalReview.json";

interface CandidateFiles {
  readonly documentKind: TemplateDocumentKind; readonly slug: string; readonly displayName: string;
  readonly declaredScope: ModelPackage["declaredScope"];
  readonly ast: unknown; readonly catalog: unknown; readonly mapping: unknown; readonly provenance: ModelPackage["provenance"];
  readonly report: unknown; readonly rules: unknown; readonly sourcePackage: unknown; readonly legalReview: unknown;
}

function candidate(f: CandidateFiles): ModelPackage {
  const mapping = f.mapping as MasterMapping;
  return Object.freeze({
    modelKey: mapping.modelKey, documentKind: f.documentKind, slug: f.slug, displayName: f.displayName,
    declaredScope: Object.freeze({ ...f.declaredScope }),
    ast: f.ast as TemplateAST2, catalog: f.catalog as VariableCatalog2, mapping, provenance: f.provenance,
    report: f.report as ModelPackage["report"], rules: f.rules as ModelRules,
    approvedPackage: f.sourcePackage as Record<string, unknown>, candidate: true,
    legalReview: f.legalReview as LegalReviewRepresentation,
  });
}

export const CANDIDATE_MODEL_PACKAGES: readonly ModelPackage[] = Object.freeze([
  candidate({
    documentKind: "dfd", slug: "dfd", displayName: "DFD — Documento de Formalização da Demanda", declaredScope: {  },
    ast: dfdAst, catalog: dfdCatalog, mapping: dfdMapping, provenance: dfdProvenance, report: dfdReport, rules: dfdRules,
    sourcePackage: dfdSource, legalReview: dfdLegalReview,
  }),
  candidate({
    documentKind: "etp", slug: "etp", displayName: "ETP — Estudo Técnico Preliminar", declaredScope: {  },
    ast: etpAst, catalog: etpCatalog, mapping: etpMapping, provenance: etpProvenance, report: etpReport, rules: etpRules,
    sourcePackage: etpSource, legalReview: etpLegalReview,
  }),
  candidate({
    documentKind: "pesquisa_precos", slug: "pesquisa-precos", displayName: "Relatório de Pesquisa de Preços", declaredScope: {  },
    ast: pesquisaPrecosAst, catalog: pesquisaPrecosCatalog, mapping: pesquisaPrecosMapping, provenance: pesquisaPrecosProvenance, report: pesquisaPrecosReport, rules: pesquisaPrecosRules,
    sourcePackage: pesquisaPrecosSource, legalReview: pesquisaPrecosLegalReview,
  }),
  candidate({
    documentKind: "tr", slug: "tr-bens-servicos", displayName: "TR — Termo de Referência (bens e serviços)", declaredScope: {  },
    ast: trBensServicosAst, catalog: trBensServicosCatalog, mapping: trBensServicosMapping, provenance: trBensServicosProvenance, report: trBensServicosReport, rules: trBensServicosRules,
    sourcePackage: trBensServicosSource, legalReview: trBensServicosLegalReview,
  }),
  candidate({
    documentKind: "projeto_basico", slug: "projeto-basico", displayName: "Projeto Básico — obras e serviços de engenharia", declaredScope: {  },
    ast: projetoBasicoAst, catalog: projetoBasicoCatalog, mapping: projetoBasicoMapping, provenance: projetoBasicoProvenance, report: projetoBasicoReport, rules: projetoBasicoRules,
    sourcePackage: projetoBasicoSource, legalReview: projetoBasicoLegalReview,
  }),
  candidate({
    documentKind: "edital", slug: "edital-pregao-eletronico-comprasgov", displayName: "Edital — Pregão Eletrônico — Compras.gov.br", declaredScope: { modality: "pregao", form: "eletronica", platform: "compras-gov" },
    ast: editalPregaoEletronicoComprasgovAst, catalog: editalPregaoEletronicoComprasgovCatalog, mapping: editalPregaoEletronicoComprasgovMapping, provenance: editalPregaoEletronicoComprasgovProvenance, report: editalPregaoEletronicoComprasgovReport, rules: editalPregaoEletronicoComprasgovRules,
    sourcePackage: editalPregaoEletronicoComprasgovSource, legalReview: editalPregaoEletronicoComprasgovLegalReview,
  }),
  candidate({
    documentKind: "edital", slug: "edital-pregao-presencial", displayName: "Edital — Pregão Presencial", declaredScope: { modality: "pregao", form: "presencial" },
    ast: editalPregaoPresencialAst, catalog: editalPregaoPresencialCatalog, mapping: editalPregaoPresencialMapping, provenance: editalPregaoPresencialProvenance, report: editalPregaoPresencialReport, rules: editalPregaoPresencialRules,
    sourcePackage: editalPregaoPresencialSource, legalReview: editalPregaoPresencialLegalReview,
  }),
  candidate({
    documentKind: "edital", slug: "edital-concorrencia-eletronica-bll", displayName: "Edital — Concorrência Eletrônica — BLL", declaredScope: { modality: "concorrencia", form: "eletronica", platform: "bll" },
    ast: editalConcorrenciaEletronicaBllAst, catalog: editalConcorrenciaEletronicaBllCatalog, mapping: editalConcorrenciaEletronicaBllMapping, provenance: editalConcorrenciaEletronicaBllProvenance, report: editalConcorrenciaEletronicaBllReport, rules: editalConcorrenciaEletronicaBllRules,
    sourcePackage: editalConcorrenciaEletronicaBllSource, legalReview: editalConcorrenciaEletronicaBllLegalReview,
  }),
  candidate({
    documentKind: "edital", slug: "edital-concorrencia-eletronica-comprasgov", displayName: "Edital — Concorrência Eletrônica — Compras.gov.br", declaredScope: { modality: "concorrencia", form: "eletronica", platform: "compras-gov" },
    ast: editalConcorrenciaEletronicaComprasgovAst, catalog: editalConcorrenciaEletronicaComprasgovCatalog, mapping: editalConcorrenciaEletronicaComprasgovMapping, provenance: editalConcorrenciaEletronicaComprasgovProvenance, report: editalConcorrenciaEletronicaComprasgovReport, rules: editalConcorrenciaEletronicaComprasgovRules,
    sourcePackage: editalConcorrenciaEletronicaComprasgovSource, legalReview: editalConcorrenciaEletronicaComprasgovLegalReview,
  }),
  candidate({
    documentKind: "edital", slug: "edital-concorrencia-presencial", displayName: "Edital — Concorrência Presencial", declaredScope: { modality: "concorrencia", form: "presencial" },
    ast: editalConcorrenciaPresencialAst, catalog: editalConcorrenciaPresencialCatalog, mapping: editalConcorrenciaPresencialMapping, provenance: editalConcorrenciaPresencialProvenance, report: editalConcorrenciaPresencialReport, rules: editalConcorrenciaPresencialRules,
    sourcePackage: editalConcorrenciaPresencialSource, legalReview: editalConcorrenciaPresencialLegalReview,
  }),
  candidate({
    documentKind: "contr_direta", slug: "contratacao-direta", displayName: "Instrução da Contratação Direta", declaredScope: {  },
    ast: contratacaoDiretaAst, catalog: contratacaoDiretaCatalog, mapping: contratacaoDiretaMapping, provenance: contratacaoDiretaProvenance, report: contratacaoDiretaReport, rules: contratacaoDiretaRules,
    sourcePackage: contratacaoDiretaSource, legalReview: contratacaoDiretaLegalReview,
  }),
  candidate({
    documentKind: "contrato", slug: "contrato-aquisicao-bens", displayName: "Contrato — Aquisição de bens", declaredScope: { nature: "bens" },
    ast: contratoAquisicaoBensAst, catalog: contratoAquisicaoBensCatalog, mapping: contratoAquisicaoBensMapping, provenance: contratoAquisicaoBensProvenance, report: contratoAquisicaoBensReport, rules: contratoAquisicaoBensRules,
    sourcePackage: contratoAquisicaoBensSource, legalReview: contratoAquisicaoBensLegalReview,
  }),
  candidate({
    documentKind: "contrato", slug: "contrato-obras-engenharia", displayName: "Contrato — Obras e serviços de engenharia", declaredScope: { nature: "obras-engenharia" },
    ast: contratoObrasEngenhariaAst, catalog: contratoObrasEngenhariaCatalog, mapping: contratoObrasEngenhariaMapping, provenance: contratoObrasEngenhariaProvenance, report: contratoObrasEngenhariaReport, rules: contratoObrasEngenhariaRules,
    sourcePackage: contratoObrasEngenhariaSource, legalReview: contratoObrasEngenhariaLegalReview,
  }),
  candidate({
    documentKind: "contrato", slug: "contrato-prestacao-servicos", displayName: "Contrato — Prestação de serviços", declaredScope: { nature: "servicos" },
    ast: contratoPrestacaoServicosAst, catalog: contratoPrestacaoServicosCatalog, mapping: contratoPrestacaoServicosMapping, provenance: contratoPrestacaoServicosProvenance, report: contratoPrestacaoServicosReport, rules: contratoPrestacaoServicosRules,
    sourcePackage: contratoPrestacaoServicosSource, legalReview: contratoPrestacaoServicosLegalReview,
  }),
  candidate({
    documentKind: "parecer", slug: "parecer-juridico", displayName: "Parecer Jurídico — contratações", declaredScope: {  },
    ast: parecerJuridicoAst, catalog: parecerJuridicoCatalog, mapping: parecerJuridicoMapping, provenance: parecerJuridicoProvenance, report: parecerJuridicoReport, rules: parecerJuridicoRules,
    sourcePackage: parecerJuridicoSource, legalReview: parecerJuridicoLegalReview,
  }),
  candidate({
    documentKind: "ata_rp", slug: "ata-registro-precos", displayName: "Ata de Registro de Preços (candidata técnica — bloqueada para revisão jurídica)", declaredScope: {  },
    ast: ataRegistroPrecosAst, catalog: ataRegistroPrecosCatalog, mapping: ataRegistroPrecosMapping, provenance: ataRegistroPrecosProvenance, report: ataRegistroPrecosReport, rules: ataRegistroPrecosRules,
    sourcePackage: ataRegistroPrecosSource, legalReview: ataRegistroPrecosLegalReview,
  }),
  candidate({
    documentKind: "aditivo", slug: "termo-aditivo", displayName: "Termo Aditivo", declaredScope: {  },
    ast: termoAditivoAst, catalog: termoAditivoCatalog, mapping: termoAditivoMapping, provenance: termoAditivoProvenance, report: termoAditivoReport, rules: termoAditivoRules,
    sourcePackage: termoAditivoSource, legalReview: termoAditivoLegalReview,
  }),
  candidate({
    documentKind: "apostilamento", slug: "termo-apostilamento", displayName: "Termo de Apostilamento", declaredScope: {  },
    ast: termoApostilamentoAst, catalog: termoApostilamentoCatalog, mapping: termoApostilamentoMapping, provenance: termoApostilamentoProvenance, report: termoApostilamentoReport, rules: termoApostilamentoRules,
    sourcePackage: termoApostilamentoSource, legalReview: termoApostilamentoLegalReview,
  }),
  candidate({
    documentKind: "extincao", slug: "termo-extincao-contratual", displayName: "Termo de Extinção Contratual", declaredScope: {  },
    ast: termoExtincaoContratualAst, catalog: termoExtincaoContratualCatalog, mapping: termoExtincaoContratualMapping, provenance: termoExtincaoContratualProvenance, report: termoExtincaoContratualReport, rules: termoExtincaoContratualRules,
    sourcePackage: termoExtincaoContratualSource, legalReview: termoExtincaoContratualLegalReview,
  }),
]);
