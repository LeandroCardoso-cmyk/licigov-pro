/**
 * MODEL-ENABLEMENT-FAST-01 (DEC-ME01) — ALLOWLIST VERSIONADA dos pacotes que a ferramenta CONTROLADA de registro pode levar a um tenant como
 * DRAFT (Domain Layer, puro: sem banco, rede ou relógio).
 *
 * Raiz de confiança: os pinos abaixo são versionados no repositório (revisão de código) e CONFERIDOS em teste contra o próprio pacote
 * compilado (hash semântico recalculado, SHA-256 canônico do catálogo e do mapeamento, SHA-256 da fonte congelada, linhagem DR01). O executor
 * NUNCA autoriza um pacote informando hashes calculados por ele: o que ele informa só pode CONFIRMAR o pino; pacote fora da allowlist ⇒ recusa.
 *
 * Modos (nenhum aprova, publica, vincula ou emite):
 *  - `REVISION_ON_EXISTING_IDENTITY`: candidata registrada como nova revisão DRAFT de identidade existente com a linha de base PUBLICADA
 *    (comportamento histórico da BLL 1.0.2, preservado integralmente — `verifyCandidatePackage` + pinos de base);
 *  - `FIRST_REGISTRATION`: não há identidade institucional do modelo no tenant ⇒ cria identidade + 1ª revisão DRAFT + procedência. Não simula
 *    revisão histórica publicada; 1ª revisão DRAFT ≠ revisão aprovada.
 *
 * Fora da allowlist por decisão registrada: Ata de Registro de Preços (bloqueios documentais conhecidos — D08–D11/D13,
 * SRP_WITHOUT_ATA_LOCAL_PRACTICE); BLL 1.0.2-draft.dr01 (OWN-01: implicaria aceitar o delta da 1.0.2); pacotes-base já superados por DR01
 * (o registro leva a candidata vigente da linha, não cria candidata nova). BLL 1.0.1 é o pacote VIGENTE (preset da API), não candidata.
 */
import { canonicalJson, sha256Hex } from "../canonicalJson";
import { revisionSemanticHash } from "./semanticHash";
import { validateVariableCatalog2, type VariableCatalog2 } from "./variableCatalog2";
import type { TemplateAST2 } from "./ast2";
import { effectiveLegalReviewStatus, legalReviewIssues, type LegalReviewRepresentation } from "./legalReviewStatus";
import type { PackageCheck } from "./candidatePackage";

export const CANDIDATE_REGISTRATION_ALLOWLIST_VERSION = "cand-reg-allowlist/2 (HOM-INTEGRATED-FAST-02-CLOSURE-02: destino restrito por pino)";

export type CandidateRegistrationMode = "REVISION_ON_EXISTING_IDENTITY" | "FIRST_REGISTRATION";
export type CandidateGroup =
  | "DFD" | "ETP" | "TR" | "PESQUISA_PRECOS" | "PROJETO_BASICO" | "CONTRATACAO_DIRETA" | "EDITAL_PREGAO" | "EDITAL_CONCORRENCIA"
  | "CONTRATO" | "TERMO_ADITIVO" | "APOSTILAMENTO" | "EXTINCAO" | "PARECER";

export interface CandidateRegistrationPin {
  readonly group: CandidateGroup;
  readonly mode: CandidateRegistrationMode;
  readonly modelKey: string;
  readonly sourceLogicalVersion: string;
  readonly catalogVersion: string;
  readonly documentKind: string;
  readonly slug: string;
  readonly semanticHash: string;
  readonly catalogSha256: string;
  readonly mappingSha256: string;
  readonly sourceSha256: string;
  /** Derivação por conjunto de patches (DR01): base exata + identidade do delta. `null` ⇒ pacote compilado diretamente da fonte. */
  readonly lineage: { readonly baseLogicalVersion: string; readonly baseSemanticHash: string; readonly patchSetSha256: string } | null;
  /** Só `REVISION_ON_EXISTING_IDENTITY`: linha de base publicada exigida na identidade (hash semântico + conteúdo do catálogo). */
  readonly baseline: { readonly semanticHash: string; readonly catalogSha256: string } | null;
  /**
   * HOM-INTEGRATED-FAST-02-CLOSURE-02 — restrição EXPLÍCITA de destino (registro específico ≠ elegibilidade global). Ausente ⇒ comportamento
   * histórico do pino (inalterado). Presente ⇒ só estes órgãos, verificado no plano e de novo dentro do lock da escrita (replay incluído).
   */
  readonly organizations?: readonly number[];
  /**
   * CD-PROG-01-REGISTRATION-DESTINATION-FIX — destino EXATO do registro técnico, aprovado pelo Owner e versionado no próprio pino (não é a política
   * M8 de valores demonstrativos nem flag de cliente). Todos os sinais são conferidos contra a fonte autoritativa (ambiente do processo, organização
   * e revisão lidas no banco), no plano e de novo dentro do lock da escrita. Pino de revisão com linhagem SEM destino ⇒ recusa (fail-closed).
   */
  readonly destination?: RegistrationDestination;
}

/** Destino exato de um registro técnico (todos os campos obrigatórios; nenhum curinga, prefixo ou nome exibido). */
export interface RegistrationDestination {
  readonly appEnv: "staging";
  readonly organizationId: number;
  readonly organizationSlug: string;
  readonly identityId: string;
  readonly baselineRevisionId: string;
}

/** Sinais AUTORITATIVOS lidos pelo serviço (nunca informados pelo operador). `null` = ausente/não lido ⇒ recusa. */
export interface RegistrationDestinationSignals {
  readonly appEnv: string | null;
  readonly organizationSlug: string | null;
  readonly identityId: string | null;
  readonly baselineRevisionId: string | null;
}

const pin = (p: CandidateRegistrationPin): CandidateRegistrationPin => Object.freeze({ ...p, ...(p.organizations ? { organizations: Object.freeze([...p.organizations]) } : {}) });

export const CANDIDATE_REGISTRATION_ALLOWLIST: readonly CandidateRegistrationPin[] = Object.freeze([
  pin({
    group: "EDITAL_PREGAO", mode: "REVISION_ON_EXISTING_IDENTITY", modelKey: "EDITAL_PREGAO_ELETRONICO_BLL", sourceLogicalVersion: "1.0.2-draft", catalogVersion: "edital-pregao-eletronico-bll/1.0.2-draft.c3",
    documentKind: "edital", slug: "edital-pregao-eletronico-bll",
    semanticHash: "33ee30bc76b79fa92dfe7952e5e6fbce1c5e830d8da9227d3333bac68a63c0cd",
    catalogSha256: "2192916c61327fdd22905b85f672666973b804298ce75ec4ce1b3054809a0b88",
    mappingSha256: "731559a54c8e47473a3fb3cc560fef9a17153918d606438dda4e2f7bc14b5f7a",
    sourceSha256: "6795b2abc858660d5658d8ce55afa3633cdbab772e1a7e32fd771cec43997904",
    lineage: null,
    baseline: { semanticHash: "e62297e16e4d3c2e0bbef5d288f1a0e675675c4d741f6b2afe1d5c265431da5d", catalogSha256: "793c02815da5d12ab8c2b872a188fb1fa292adf3144a76c3ca470047a4220510" },
  }),
  pin({
    group: "DFD", mode: "FIRST_REGISTRATION", modelKey: "DFD_FORMALIZACAO_DEMANDA", sourceLogicalVersion: "1.0.0-draft", catalogVersion: "dfd/1.0.0-draft.c3",
    documentKind: "dfd", slug: "dfd",
    semanticHash: "f24d5710697a26052267238a10fc6a7d1a59ddb769efaa00be0b92a92f85d8b1",
    catalogSha256: "d9e92d642015d18ecb1f1e068e41d09478fc15a58082856a0e54485fffa5fee1",
    mappingSha256: "7afde1ea9d9be5e1e7f80fa40537c19c52dae0c63f55d7e149a670867d6a7ef8",
    sourceSha256: "b59bde0bb503c056b13de0d50d56510f63a8a353920e1fe01b2dd83ba5e3ef09",
    lineage: null,
    baseline: null,
  }),
  pin({
    group: "ETP", mode: "FIRST_REGISTRATION", modelKey: "ETP_ESTUDO_TECNICO_PRELIMINAR", sourceLogicalVersion: "1.0.0-draft", catalogVersion: "etp/1.0.0-draft.c3",
    documentKind: "etp", slug: "etp",
    semanticHash: "2761bb89eacf66c8c830087b98a8b8190b28b1f05030bef67c61ccebe05159f1",
    catalogSha256: "e0d7aaa1563b89f2b2e1da08578aeeb543ca753c00eba744cf33f9982bd20371",
    mappingSha256: "c41eec53cfcaa971be2dea5d20a97befcce88e0ff2d11c6a5a17089e689d0cf7",
    sourceSha256: "b016aaefe5289d59385e3e71283a5ffb7d713d437252d51e2e9fe927ac18b56a",
    lineage: null,
    baseline: null,
  }),
  pin({
    group: "TR", mode: "FIRST_REGISTRATION", modelKey: "TR_TERMO_REFERENCIA_BENS_SERVICOS", sourceLogicalVersion: "1.0.0-draft.dr01", catalogVersion: "tr-bens-servicos/1.0.0-draft.c3.dr01",
    documentKind: "tr", slug: "tr-bens-servicos",
    semanticHash: "e78c12a38f16776d1bede3d47f421e01164fca30ee8fcbbbeb5be36e08d67429",
    catalogSha256: "6b1e6e0524747d1c969172930a8391cab63c0852c202c0119c680306172fe916",
    mappingSha256: "254f79e80579827725e91b948bd5f3287473d5d97a0cf447796c013fd34c78f0",
    sourceSha256: "bd1d8b62210f417cc0ea2c660704e82ec38c17d0c8a14b1150eff830ea01fb1b",
    lineage: { baseLogicalVersion: "1.0.0-draft", baseSemanticHash: "65a6fa831265d4d691961b9fecdf446fe65fe87a9370b562312f3b85e6797b4c", patchSetSha256: "000503d53ef9e207b7a133dd7699da1648d0bd032ab1636ba9ca305c8cff732b" },
    baseline: null,
  }),
  pin({
    group: "PESQUISA_PRECOS", mode: "FIRST_REGISTRATION", modelKey: "PP_PESQUISA_PRECOS", sourceLogicalVersion: "1.0.0-draft.dr01", catalogVersion: "pesquisa-precos/1.0.0-draft.c3.dr01",
    documentKind: "pesquisa_precos", slug: "pesquisa-precos",
    semanticHash: "c9a759c93071df3f090a3271d80d75ec976f266dbd5372941867e7a89f09a842",
    catalogSha256: "d7fd350152f1774bf240c8927cbecfe02d308d7c230ef952beb826741bad3471",
    mappingSha256: "72a9fed25f0ab5e65a8d4d08878b42eea17703057e3047d921fff0d316ce655f",
    sourceSha256: "7d413dd7fd567cf2785e0962ce93122700fbd949a7322dfe423ace83847f3e1d",
    lineage: { baseLogicalVersion: "1.0.0-draft", baseSemanticHash: "ccb35851bf8af9157f9e79ec776de47d3fc29f6171b10acd7baedb42f3a1c967", patchSetSha256: "a8c4942ae58bd4054dcb420dc06133098cec4851c6b764404c8bbea67afc55d9" },
    baseline: null,
  }),
  pin({
    group: "PROJETO_BASICO", mode: "FIRST_REGISTRATION", modelKey: "PB_PROJETO_BASICO_ENGENHARIA", sourceLogicalVersion: "1.0.0-draft.dr01", catalogVersion: "projeto-basico/1.0.0-draft.c3.dr01",
    documentKind: "projeto_basico", slug: "projeto-basico",
    semanticHash: "d13577ddf2f496bf70c4f308bb67ba99e1f69e3636076138d4e74743027d1a73",
    catalogSha256: "dbc31ddd9b4fbeb8920b90980048b70b52b07529c01b03ecb498a3c14a707fe1",
    mappingSha256: "48e12302aef0b090123557126391d0a5d595172af6943b5882bf61d2f4a56546",
    sourceSha256: "db6413af57028eb399eaed6f37fcaf65908b5718a3514197c3a973dfe1b8e1ee",
    lineage: { baseLogicalVersion: "1.0.0-draft", baseSemanticHash: "e975453883fb1a0800ab0723a89023c76ae8625946fd333fe574c541f3d3cea7", patchSetSha256: "5d6265d69fa6bddd7c41ba7c40cf2cdf72b8e55a572632a7784344740b22f733" },
    baseline: null,
  }),
  pin({
    group: "CONTRATACAO_DIRETA", mode: "FIRST_REGISTRATION", modelKey: "CD_INSTRUCAO_CONTRATACAO_DIRETA", sourceLogicalVersion: "1.0.0-draft.dr01", catalogVersion: "contratacao-direta/1.0.0-draft.c3.dr01",
    documentKind: "contr_direta", slug: "contratacao-direta",
    semanticHash: "1856aad26d7ab004952ae3d132a144a6ba86cc35c90eb5acae1182ed245e8c62",
    catalogSha256: "c2eb833b6beb743e59ff5778ca72c7573ce489b4b97190c68e07576221d6e51e",
    mappingSha256: "409c98c866c4b7f449a940566a6f36da426bf93df9688213fcc67f4d7b7a9294",
    sourceSha256: "873fab069548fc17ba3c4f3a38c55abda7c355f32009e62e83fd194293d760c2",
    lineage: { baseLogicalVersion: "1.0.0-draft", baseSemanticHash: "8ba77b4635e614b7cb2ba43b06d845f5a7929b3c810faa7b93ab69e9ba87a48c", patchSetSha256: "e1dea65d6568c46c03ee6cad57ea4dd476bdc453af2b0ef63e159d89fe9ab46c" },
    baseline: null,
  }),
  // HOM-INTEGRATED-FAST-02-CLOSURE-02 — CD-PROG-01: nova revisão DRAFT sobre a identidade CD EXISTENTE, cuja linha de base PUBLICADA é a DR01
  // (rev1 1856aad2…). Registro ESPECÍFICO da homologação sintética (org 3) — não é elegibilidade global, preset, adoção nem promoção.
  pin({
    group: "CONTRATACAO_DIRETA", mode: "REVISION_ON_EXISTING_IDENTITY", modelKey: "CD_INSTRUCAO_CONTRATACAO_DIRETA", sourceLogicalVersion: "1.0.0-draft.dr01.cdp1", catalogVersion: "contratacao-direta/1.0.0-draft.c3.dr01.cdp1",
    documentKind: "contr_direta", slug: "contratacao-direta",
    semanticHash: "9a140bfb571ef932ca3064d9041cc59fc3cab8d0bf0f9d2035818822fbc4b4ce",
    catalogSha256: "bb209dfd19d336eb09f38be4495cd74f5f1682076562c3f6430d263cf85bc912",
    mappingSha256: "38e9b21b0a7058e3f9cdef39e934446bc8107e17cfdbde92c866f68a1d756fb5",
    sourceSha256: "873fab069548fc17ba3c4f3a38c55abda7c355f32009e62e83fd194293d760c2",
    lineage: { baseLogicalVersion: "1.0.0-draft.dr01", baseSemanticHash: "1856aad26d7ab004952ae3d132a144a6ba86cc35c90eb5acae1182ed245e8c62", patchSetSha256: "b2b7c660d6d2cf0c5fa3d4f56eded3a37c59deae20cbc79ce8bfac3a1e5a14ae" },
    baseline: { semanticHash: "1856aad26d7ab004952ae3d132a144a6ba86cc35c90eb5acae1182ed245e8c62", catalogSha256: "c2eb833b6beb743e59ff5778ca72c7573ce489b4b97190c68e07576221d6e51e" },
    organizations: [3],
    // Destino exato confirmado por leitura no staging (17/12/2026): org 3 "Prefeitura Sintética — Homologação 02", identidade CD única e a rev1
    // PUBLICADA (DR01) vinculada. Autorização do Owner para o registro técnico DRAFT — não autoriza valores demonstrativos, aprovação nem publicação.
    destination: Object.freeze({
      appEnv: "staging", organizationId: 3, organizationSlug: "prefeitura-sintetica-homologacao-02",
      identityId: "ti1009c499134b713c1e84", baselineRevisionId: "tr6174c300fd21ae2d3608",
    }),
  }),
  pin({
    group: "EDITAL_PREGAO", mode: "FIRST_REGISTRATION", modelKey: "EDITAL_PREGAO_ELETRONICO_COMPRASGOV", sourceLogicalVersion: "1.0.0-draft.dr01", catalogVersion: "edital-pregao-eletronico-comprasgov/1.0.0-draft.c2.dr01",
    documentKind: "edital", slug: "edital-pregao-eletronico-comprasgov",
    semanticHash: "35b4b4e9bdf389c62a05796a68dc41114fc57864bf1ffc9f376977c6c987d9af",
    catalogSha256: "8a7cb15ba5483e32fd361d895d2ab66d417a18caf20db09910c245a852fe21fa",
    mappingSha256: "8a8a43a63c4882deb620c9bf0446ccbe8fffb8dbb007c2684168a7fbd421bde3",
    sourceSha256: "d499a98d6139dd26e3b025064b7e017eaffce302fdd485ba10db8e595940bab7",
    lineage: { baseLogicalVersion: "1.0.0-draft", baseSemanticHash: "4d02bd254f56b241b156172c19194181753d78dd5007ecb460595fccf3e0c7a9", patchSetSha256: "1225ded5739e4fe6d465e408d84f8e2ae912c010968eb54e5ed983302e949743" },
    baseline: null,
  }),
  pin({
    group: "EDITAL_PREGAO", mode: "FIRST_REGISTRATION", modelKey: "EDITAL_PREGAO_PRESENCIAL", sourceLogicalVersion: "1.0.0-draft.dr01", catalogVersion: "edital-pregao-presencial/1.0.0-draft.c2.dr01",
    documentKind: "edital", slug: "edital-pregao-presencial",
    semanticHash: "16f374a0f6580fff36590fbea7103159bd62a9dc6b66aa3da1795c8d8412f8e9",
    catalogSha256: "42f3fc3e2258d59adfc40fbb2a1118ed2a8bbba89ee5a5219c431417b28c9b49",
    mappingSha256: "2a505af8c862ca167559fa7061304f930c631719ba084e7afe1464abb8c684ac",
    sourceSha256: "dcbf42bdb8d613fbc6169c29fdf61fc706d7873cda30c507422fd63750ecf3f9",
    lineage: { baseLogicalVersion: "1.0.0-draft", baseSemanticHash: "5250d692ae117ecf6b00b0d9bd064bf1b3c9b94f8642c22eafabf112c3959661", patchSetSha256: "cf7bb592d1056ba5b7c1be27e8401ab4c3995b350b40de45a56c93eb90e26813" },
    baseline: null,
  }),
  pin({
    group: "EDITAL_CONCORRENCIA", mode: "FIRST_REGISTRATION", modelKey: "EDITAL_CONCORRENCIA_ELETRONICA_BLL", sourceLogicalVersion: "1.0.1-draft.dr01", catalogVersion: "edital-concorrencia-eletronica-bll/1.0.1-draft.c2.dr01",
    documentKind: "edital", slug: "edital-concorrencia-eletronica-bll",
    semanticHash: "912e7e5536d2b2052c10aa87fe32b59aa2a3e38c72b598a33105024193b6113d",
    catalogSha256: "30828e12380543196d738bca85314cd83fa41d962fd6cb16f72955f8a8f3fdd5",
    mappingSha256: "c87d98e14483a21b3c081811b6369f30982e4e2405859266bcba9f680d497dda",
    sourceSha256: "bf24b8f013fb47cb6458bcd4f70054ac86dd0ab754e2319108a15ac556b3688b",
    lineage: { baseLogicalVersion: "1.0.1-draft", baseSemanticHash: "9788e81b4ec61bc35c9c6d3cb804b2ba9cc6fb78f183855dd602559aee675fcf", patchSetSha256: "e1f97d7036519da9a9b2b1d618254c5011ec2e93ece076c6d411dcac37cc37fa" },
    baseline: null,
  }),
  pin({
    group: "EDITAL_CONCORRENCIA", mode: "FIRST_REGISTRATION", modelKey: "EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV", sourceLogicalVersion: "1.0.1-draft.dr01", catalogVersion: "edital-concorrencia-eletronica-comprasgov/1.0.1-draft.c2.dr01",
    documentKind: "edital", slug: "edital-concorrencia-eletronica-comprasgov",
    semanticHash: "fde45d72523cd37ddb8f3d3dcfcdcdb8c77e694a75be1a5279c84d9becea0236",
    catalogSha256: "32b6d42c536c48aedfdefb6f7e43636d841891481b7859ce837320ce00f92678",
    mappingSha256: "07001018a9e9d44ff455ecc23a507c420da75be60214b346ada4660359057b18",
    sourceSha256: "41ea00abba4f1d5e06df0b106e43125084fae10ab98768fc7a87ac42fca30900",
    lineage: { baseLogicalVersion: "1.0.1-draft", baseSemanticHash: "6ce2613cc06606ac50565f178a6c62525aae95f6179c5c19d4265199266bb96b", patchSetSha256: "3b34b208a674f0e1cf7751b025a1901acecf5d980a9393504b02b97599e90a0d" },
    baseline: null,
  }),
  pin({
    group: "EDITAL_CONCORRENCIA", mode: "FIRST_REGISTRATION", modelKey: "EDITAL_CONCORRENCIA_PRESENCIAL", sourceLogicalVersion: "1.0.1-draft.dr01", catalogVersion: "edital-concorrencia-presencial/1.0.1-draft.c2.dr01",
    documentKind: "edital", slug: "edital-concorrencia-presencial",
    semanticHash: "35024301691487f3538e96a74248d693248541aad6985ac5dd4cff617b4225ce",
    catalogSha256: "0e354d4f7c128371e747a007dcbfcdfe8f924a1de7eb30b0dedb5301a4e3a5c1",
    mappingSha256: "8a9f64ffd3e6614f6f864124dd9a5340a4788813ec1ed50708eec3c8c7814618",
    sourceSha256: "b44d17090297181aa03daf3f1390eccb25c7f780ccaa8d3e5e786095dffa81ab",
    lineage: { baseLogicalVersion: "1.0.1-draft", baseSemanticHash: "579fbfbb117f5bfbc20421530674a186ebef225a59fe15139c697edd1b6364fc", patchSetSha256: "ab3e852e2684a1d98d15b9bd4428e37747ba21bd919869fbe04f07686080e4dc" },
    baseline: null,
  }),
  pin({
    group: "CONTRATO", mode: "FIRST_REGISTRATION", modelKey: "CT_CONTRATO_AQUISICAO_BENS", sourceLogicalVersion: "1.0.0-draft", catalogVersion: "contrato-aquisicao-bens/1.0.0-draft.c3",
    documentKind: "contrato", slug: "contrato-aquisicao-bens",
    semanticHash: "c952ed38a6ae7fef8d0fca0210ceff16bd391fd8aaac7fce00b4a1519eac2756",
    catalogSha256: "644b095c5a69a343ab48eeb2f7e0ea83f841b46ecb5b75d20a61fd6d11eb086c",
    mappingSha256: "0dad7b36b9899c318476c040d5c8be18d512607c4c4e08b104773e2d23024c69",
    sourceSha256: "a1742487ef544577efea54e06cdd1c4298abb8679de96e2dc4d40166405d08b2",
    lineage: null,
    baseline: null,
  }),
  pin({
    group: "CONTRATO", mode: "FIRST_REGISTRATION", modelKey: "CT_CONTRATO_OBRAS_ENGENHARIA", sourceLogicalVersion: "1.0.0-draft", catalogVersion: "contrato-obras-engenharia/1.0.0-draft.c3",
    documentKind: "contrato", slug: "contrato-obras-engenharia",
    semanticHash: "08b6e2e59111c13e0760e26f057f41823a44e4485c98c164c0390f3dacb186c7",
    catalogSha256: "44e1a309e226c3d8b161bc7cfebe96e23dafd7d2a447f4bdb8894e6f4189a20d",
    mappingSha256: "c310a685e1d55a2222c118dad728cda0d80f1037a5c1f107b7a508a28fb5ca4a",
    sourceSha256: "0b4e4d61789f8122c3759d3ef656e84c887b2c06359ad1e7d3425efe3763a142",
    lineage: null,
    baseline: null,
  }),
  pin({
    group: "CONTRATO", mode: "FIRST_REGISTRATION", modelKey: "CT_CONTRATO_PRESTACAO_SERVICOS", sourceLogicalVersion: "1.0.0-draft", catalogVersion: "contrato-prestacao-servicos/1.0.0-draft.c3",
    documentKind: "contrato", slug: "contrato-prestacao-servicos",
    semanticHash: "fc88792f04dfbf87e7e166bb455411885f0f17ed18b5120983825f5940dd7089",
    catalogSha256: "11c10363150f80e8fa5eeab78f5d57f1ee8c50a13294d9cc769049d5045eccba",
    mappingSha256: "e767b1da73d7bfcccde8d05d0526f7755f5c55b0980de805d69d1bec309fc5a9",
    sourceSha256: "e3b68d4d776ab9ae49aa1c12408deee48b9a213d16dcf5a4f22c8aabb9898672",
    lineage: null,
    baseline: null,
  }),
  pin({
    group: "TERMO_ADITIVO", mode: "FIRST_REGISTRATION", modelKey: "TA_TERMO_ADITIVO", sourceLogicalVersion: "1.0.0-draft", catalogVersion: "termo-aditivo/1.0.0-draft.c3",
    documentKind: "aditivo", slug: "termo-aditivo",
    semanticHash: "6c322d88d3b82b59320fd556c94db9b34df137f4a03e8d78a6dccfbd291451b3",
    catalogSha256: "eff3a824c2fbdc8d750b77663689707917e04c9d04fd0b30881fd4fd702bd23e",
    mappingSha256: "76beb7f0ffc33e770d521153cc25790b792533cf8e8a7861ce87d642644a6d50",
    sourceSha256: "e4436499fc39efd771594f463e7954850ffda1bb7481d563039ea7bd6419dc7b",
    lineage: null,
    baseline: null,
  }),
  pin({
    group: "APOSTILAMENTO", mode: "FIRST_REGISTRATION", modelKey: "AP_TERMO_APOSTILAMENTO", sourceLogicalVersion: "1.0.0-draft", catalogVersion: "termo-apostilamento/1.0.0-draft.c3",
    documentKind: "apostilamento", slug: "termo-apostilamento",
    semanticHash: "2eb6b3ae5016bcb06330ab3874e8227b415671fad2af3d1e76ae53de38db4757",
    catalogSha256: "3795b1feb916bde98cbb240cd34fcea7ac38333cbce6eea0b8c2ea8f232cd349",
    mappingSha256: "bb4ae941b1d05b9e7a7e5e60eb03b809d1ca65579012e42cae14123c02f35e77",
    sourceSha256: "91d04bc39ce960ed6e8e6570582f4de12a09e751225f6a31869ee20cdd462bf2",
    lineage: null,
    baseline: null,
  }),
  pin({
    group: "EXTINCAO", mode: "FIRST_REGISTRATION", modelKey: "EX_TERMO_EXTINCAO_CONTRATUAL", sourceLogicalVersion: "1.0.0-draft", catalogVersion: "termo-extincao-contratual/1.0.0-draft.c2",
    documentKind: "extincao", slug: "termo-extincao-contratual",
    semanticHash: "20dcd8892891fddc5fd9882a33d9e14e5c5395d41af8f9cb359729153b1b23f9",
    catalogSha256: "1d4372f1cf5086cb351bbbf6b7fd44c3b9455d04e0eef6190ff9a040565f2730",
    mappingSha256: "9d8d292ec54cb5b6a9a484a814455bee3600f265017a83498da458caa9eeefea",
    sourceSha256: "dd37bd92a9424a1c59a11714568dfea25ae80c3dfc7ee7ee36ccba836cf98f73",
    lineage: null,
    baseline: null,
  }),
  pin({
    group: "PARECER", mode: "FIRST_REGISTRATION", modelKey: "PJ_PARECER_JURIDICO_CONTRATACOES", sourceLogicalVersion: "1.0.0-draft", catalogVersion: "parecer-juridico/1.0.0-draft.c2",
    documentKind: "parecer", slug: "parecer-juridico",
    semanticHash: "eb5366d564e0e2614e6423b7a3eeb95bdd28b2beec5f7c80afed8ddd473cbdb4",
    catalogSha256: "5a6476cfcb8ac6c091c9becf2a85f59e30eee694e7dc99e0a9dc607a7487f8d3",
    mappingSha256: "21c64d2c8e11c4212deaee87512cf82e4343c404a2f89d0a6f5e4c5b316a6615",
    sourceSha256: "a49e0574104c3e0b2fdf2b2359d9b10d77803ef1ff4fda3d80ae69610d0660f9",
    lineage: null,
    baseline: null,
  }),
]);

export const allowlistKey = (modelKey: string, sourceLogicalVersion: string): string => `${modelKey}@${sourceLogicalVersion}`;

export function findRegistrationPin(modelKey: string, sourceLogicalVersion: string): CandidateRegistrationPin | null {
  return CANDIDATE_REGISTRATION_ALLOWLIST.find((p) => p.modelKey === modelKey && p.sourceLogicalVersion === sourceLogicalVersion) ?? null;
}

/** Forma estrutural mínima do pacote (o domínio não importa serviços). */
export interface AllowlistedPackageLike {
  readonly modelKey: string;
  readonly documentKind: string;
  readonly slug: string;
  readonly ast: unknown;
  readonly catalog: VariableCatalog2;
  readonly mapping: unknown;
  readonly provenance: { readonly sourceLogicalVersion: string; readonly sourceSha256: string; readonly catalogVersion: string; readonly derivedFrom?: unknown };
  readonly legalReview?: LegalReviewRepresentation;
  readonly candidate?: boolean;
}

const ck = (id: string, ok: boolean, detail: string): PackageCheck => ({ id, ok, detail });

/**
 * Integridade do pacote contra o PINO (sem confiar em nada declarado no pacote): recalcula hash semântico e SHA-256 canônicos e confere
 * linhagem e estado jurídico próprio. `expected` é o que o operador conferiu — precisa coincidir com o pino (nunca o substitui).
 * `basePackage` (para linhagem) é resolvido pelo chamador a partir do inventário versionado.
 */
export function verifyAllowlistedPackage(
  pkg: AllowlistedPackageLike, p: CandidateRegistrationPin, expected: { readonly semanticHash: string; readonly sourceSha256: string },
  basePackage: AllowlistedPackageLike | null,
): readonly PackageCheck[] {
  const out: PackageCheck[] = [];
  out.push(ck("ALLOWLIST_ENTRY", pkg.modelKey === p.modelKey && pkg.provenance.sourceLogicalVersion === p.sourceLogicalVersion, `pacote ${allowlistKey(p.modelKey, p.sourceLogicalVersion)} na allowlist ${CANDIDATE_REGISTRATION_ALLOWLIST_VERSION}`));
  out.push(ck("CANDIDATE_FLAG", pkg.candidate === true, "o pacote é candidato (nunca o vigente)"));
  out.push(ck("DOCUMENT_KIND_AND_SLUG", pkg.documentKind === p.documentKind && pkg.slug === p.slug, `natureza documental ${pkg.documentKind} · identificador ${pkg.slug}`));
  out.push(ck("CATALOG_VERSION", pkg.catalog.version === p.catalogVersion && pkg.provenance.catalogVersion === p.catalogVersion, `catálogo ${pkg.catalog.version}`));
  const sem = revisionSemanticHash({ ast: pkg.ast as TemplateAST2, variableCatalogVersion: pkg.catalog.version });
  out.push(ck("SEMANTIC_HASH_PINNED", sem === p.semanticHash, `hash semântico recalculado ${sem.slice(0, 12)}… (pino ${p.semanticHash.slice(0, 12)}…)`));
  out.push(ck("SEMANTIC_HASH_EXPECTED", expected.semanticHash === p.semanticHash, "o hash conferido pelo operador corresponde ao pino versionado"));
  const catSha = sha256Hex(canonicalJson(pkg.catalog as never));
  out.push(ck("CATALOG_CONTENT_SHA256", catSha === p.catalogSha256, `conteúdo canônico do catálogo ${catSha.slice(0, 12)}…`));
  const mapSha = sha256Hex(canonicalJson(pkg.mapping as never));
  out.push(ck("MAPPING_SHA256", mapSha === p.mappingSha256, `mapeamento canônico ${mapSha.slice(0, 12)}…`));
  out.push(ck("SOURCE_SHA256", pkg.provenance.sourceSha256 === p.sourceSha256 && expected.sourceSha256 === p.sourceSha256, "SHA-256 da fonte congelada igual ao pino e ao conferido pelo operador"));
  const catalogOk = validateVariableCatalog2(pkg.catalog);
  out.push(ck("CATALOG_VALID", catalogOk.ok, catalogOk.ok ? "catálogo tpl-catalog/2 válido" : `catálogo inválido: ${catalogOk.issues.length} problema(s)`));
  const lr = pkg.legalReview;
  const lrProblems = !lr ? ["ausente"] : [...(lr.sourceLogicalVersion !== pkg.provenance.sourceLogicalVersion ? [`versão ${lr.sourceLogicalVersion} ≠ ${pkg.provenance.sourceLogicalVersion}`] : []), ...legalReviewIssues(lr)];
  out.push(ck("LEGAL_REVIEW_OWN_NO_UNEVIDENCED_APPROVAL", lrProblems.length === 0, lrProblems.length ? `estado de revisão jurídica inválido: ${lrProblems.join("; ")}` : `revisão jurídica: ${effectiveLegalReviewStatus(lr)} (registro DRAFT não é aprovação)`));
  const d = pkg.provenance.derivedFrom as { sourceLogicalVersion?: string; semanticHash?: string; patchSetSha256?: string } | undefined;
  if (p.lineage) {
    const baseSem = basePackage ? revisionSemanticHash({ ast: basePackage.ast as TemplateAST2, variableCatalogVersion: basePackage.catalog.version }) : null;
    const ok = !!d && d.sourceLogicalVersion === p.lineage.baseLogicalVersion && d.semanticHash === p.lineage.baseSemanticHash && d.patchSetSha256 === p.lineage.patchSetSha256
      && !!basePackage && basePackage.modelKey === p.modelKey && basePackage.provenance.sourceLogicalVersion === p.lineage.baseLogicalVersion && baseSem === p.lineage.baseSemanticHash;
    out.push(ck("LINEAGE", ok, ok ? `derivada de ${p.lineage.baseLogicalVersion} (${p.lineage.baseSemanticHash.slice(0, 12)}…) pelo patch-set ${p.lineage.patchSetSha256.slice(0, 12)}…` : "linhagem de derivação divergente do pino (base, hash da base ou patch-set)"));
  } else {
    out.push(ck("LINEAGE", p.mode === "REVISION_ON_EXISTING_IDENTITY" || !d, p.mode === "REVISION_ON_EXISTING_IDENTITY" ? "linhagem verificada pela linha de base publicada" : d ? "pacote derivado sem linhagem pinada" : "pacote compilado diretamente da fonte congelada"));
  }
  return out;
}

/**
 * Destino do registro para pinos com restrição (puro). Fail-closed:
 *  - pino de revisão com linhagem sem `organizations` não vazio ou sem `destination` ⇒ recusa (sinal ausente);
 *  - órgão fora de `organizations` ou diferente do destino; org 1 sempre ⇒ recusa;
 *  - ambiente, slug real, identidade ou revisão de linha de base diferentes do destino EXATO (ou não lidos) ⇒ recusa.
 * Pinos sem restrição e sem linhagem de revisão seguem o comportamento histórico (nenhuma verificação nova).
 */
export function registrationDestinationChecks(p: CandidateRegistrationPin, organizationId: number, signals: RegistrationDestinationSignals): readonly PackageCheck[] {
  const out: PackageCheck[] = [];
  const lineageRevision = p.mode === "REVISION_ON_EXISTING_IDENTITY" && p.lineage !== null;
  if (!p.organizations && !p.destination && !lineageRevision) return out;
  const orgs = p.organizations ?? [];
  out.push(ck("ORGANIZATION_ALLOWED", orgs.length > 0 && orgs.includes(organizationId),
    orgs.length === 0 ? "pino de revisão com linhagem sem restrição explícita de organização (recusa fail-closed)"
      : orgs.includes(organizationId) ? `organização ${organizationId} autorizada por este pino` : `organização ${organizationId} fora da restrição do pino (${orgs.join(", ")})`));
  const d = p.destination;
  if (!d) {
    if (lineageRevision) out.push(ck("REGISTRATION_DESTINATION_DECLARED", false, "pino de revisão com linhagem sem destino exato declarado (recusa fail-closed)"));
    return out;
  }
  const eq = (a: string | null, b: string) => a !== null && a === b;
  out.push(ck("DESTINATION_APP_ENV", eq(signals.appEnv, d.appEnv), `ambiente do processo ${signals.appEnv ?? "(ausente)"} (destino exige ${d.appEnv})`));
  out.push(ck("DESTINATION_ORGANIZATION", organizationId === d.organizationId && organizationId !== 1, `organização ${organizationId} (destino ${d.organizationId}; a org 1 nunca é destino)`));
  out.push(ck("DESTINATION_ORGANIZATION_SLUG", eq(signals.organizationSlug, d.organizationSlug), `slug real ${signals.organizationSlug ?? "(não lido)"} (destino ${d.organizationSlug})`));
  out.push(ck("DESTINATION_IDENTITY", eq(signals.identityId, d.identityId), `identidade ${signals.identityId ?? "(ausente)"} (destino ${d.identityId})`));
  out.push(ck("DESTINATION_BASELINE_REVISION", eq(signals.baselineRevisionId, d.baselineRevisionId), `linha de base publicada ${signals.baselineRevisionId ?? "(não encontrada)"} (destino ${d.baselineRevisionId})`));
  return out;
}
