# DOC-MODELS — Reconciliação dos 20 Modelos-Mestre (dez/2026)

> **Natureza deste documento:** manifesto técnico SANITIZADO (sem conteúdo das fontes, sem dados pessoais, sem dados de órgão real).
> Registra a identidade (SHA-256), a versão declarada, a compilabilidade pelo motor documental compartilhado, os consumidores atuais
> e a classificação de integração de cada modelo. **Não é aprovação jurídica nem institucional.** Nenhum modelo foi promovido,
> derivado, publicado ou vinculado por esta reconciliação; nenhuma revisão publicada ou binding foi alterado.
>
> Evidência: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED` (verificação técnica automatizada; não substitui revisão humana).

## 1. Fontes e integridade

- Acervos recebidos do Owner (pacote de fontes de 11/12/2026): `Modelos-Mestre` (44 arquivos) e `Modelos Contratuais` (24 arquivos).
- Integridade: **68/68** arquivos conferem com o Anexo D do handoff (SHA-256).
- As fontes **não são versionadas no repositório**: contêm timbre, nomes de agentes públicos, CNPJ e contatos de um órgão real.
  Apenas os hashes abaixo identificam a versão analisada.
- Todas as fontes declaram estado `READY_FOR_LEGAL_REVIEW` (não aprovado). Vários itens dos relatórios de controle estão em
  `BLOCKED_FOR_LEGAL_REVIEW`.

## 2. Matriz dos 20 modelos

Compilação: “estrutural” = o compilador puro (`masterCompiler.ts`) aceita a fonte com um mapeamento sintético gerado só para a prova
estrutural. A integração real exige **mapeamento governado (`tpl-master-mapping/2`) e catálogo próprios por modelo**; o mapeamento do BLL
não serve aos demais (faltam placeholders/condições/âncoras).

| # | Modelo | Versão fonte | SHA-256 (fonte) | Compila (estrutural) | `TemplateDocumentKind` | Consumidor atual | Classificação |
|---|---|---|---|---|---|---|---|
| 1 | edital-pregao-eletronico-bll | 1.0.2-draft | `c07ed529738cad2b5c24fd94f69328688354507ed7acedee033387cee52e9b2e` | sim (AST idêntica à do pacote do repo) | edital | `modelPackages.ts` → `editalBridgeService`/`templateCompositionService` | existente reaproveitável — **proveniência divergente** (§3) |
| 2 | edital-pregao-eletronico-comprasgov | 1.0.0-draft | `d499a98d6139dd26e3b025064b7e017eaffce302fdd485ba10db8e595940bab7` | sim | edital | escopo aceito; sem pacote | apto p/ integração (+6 placeholders, +2 condições vs BLL) |
| 3 | edital-pregao-presencial | 1.0.0-draft | `dcbf42bdb8d613fbc6169c29fdf61fc706d7873cda30c507422fd63750ecf3f9` | sim | edital | sem pacote | apto p/ integração |
| 4 | edital-concorrencia-eletronica-bll | 1.0.1-draft | `bf24b8f013fb47cb6458bcd4f70054ac86dd0ab754e2319108a15ac556b3688b` | sim | edital | escopo aceito; sem pacote | apto p/ integração |
| 5 | edital-concorrencia-eletronica-comprasgov | 1.0.1-draft | `41ea00abba4f1d5e06df0b106e43125084fae10ab98768fc7a87ac42fca30900` | sim | edital | escopo aceito; sem pacote | apto p/ integração |
| 6 | edital-concorrencia-presencial | 1.0.1-draft | `b44d17090297181aa03daf3f1390eccb25c7f780ccaa8d3e5e786095dffa81ab` | sim | edital | sem pacote | apto p/ integração |
| 7 | dfd | 1.0.0-draft | `b59bde0bb503c056b13de0d50d56510f63a8a353920e1fe01b2dd83ba5e3ef09` | sim | dfd | `generateDFD` (legado/IA) | depende de extensão técnica (catálogo + resolvedores DFD + ponte) |
| 8 | etp | 1.0.0-draft | `b016aaefe5289d59385e3e71283a5ffb7d713d437252d51e2e9fe927ac18b56a` | sim | etp | `generateETP` (legado/IA) | depende de extensão técnica |
| 9 | tr-bens-servicos | 1.0.0-draft | `bd1d8b62210f417cc0ea2c660704e82ec38c17d0c8a14b1150eff830ea01fb1b` | sim | tr | `generateTR` + parâmetros estruturados do TR | depende de extensão técnica |
| 10 | pesquisa-precos | 1.0.0-draft | `7d413dd7fd567cf2785e0962ce93122700fbd949a7322dfe423ace83847f3e1d` | sim | — | Price Research Workspace (não documental) | depende de extensão técnica (sem kind) |
| 11 | projeto-basico | 1.0.0-draft | `db6413af57028eb399eaed6f37fcaf65908b5718a3514197c3a973dfe1b8e1ee` | sim | — | nenhum | depende de extensão técnica (sem kind/fluxo) |
| 12 | contratacao-direta | 1.0.0-draft | `873fab069548fc17ba3c4f3a38c55abda7c355f32009e62e83fd194293d760c2` | sim | — | workspace de contratação direta (sem motor institucional) | depende de extensão técnica (sem kind) |
| 13 | contrato-aquisicao-bens | 1.0.0-draft | `a1742487ef544577efea54e06cdd1c4298abb8679de96e2dc4d40166405d08b2` | sim | contrato | Contract Workspace (`generateContractDocument`) | depende de extensão técnica (sem fonte CONTRACT) |
| 14 | contrato-obras-engenharia | 1.0.0-draft | `0b4e4d61789f8122c3759d3ef656e84c887b2c06359ad1e7d3425efe3763a142` | sim | contrato | idem | depende de extensão técnica |
| 15 | contrato-prestacao-servicos | 1.0.0-draft | `e3b68d4d776ab9ae49aa1c12408deee48b9a213d16dcf5a4f22c8aabb9898672` | sim | contrato | idem | depende de extensão técnica |
| 16 | termo-aditivo | 1.0.0-draft | `e4436499fc39efd771594f463e7954850ffda1bb7481d563039ea7bd6419dc7b` | sim | aditivo | `createAddendum` + `generateAmendmentTerm` | depende de extensão técnica |
| 17 | termo-apostilamento | 1.0.0-draft | `91d04bc39ce960ed6e8e6570582f4de12a09e751225f6a31869ee20cdd462bf2` | sim | — | `createApostille` + `generateApostilleTerm` | depende de extensão técnica (sem kind) |
| 18 | termo-extincao-contratual | 1.0.0-draft | `dd37bd92a9424a1c59a11714568dfea25ae80c3dfc7ee7ee36ccba836cf98f73` | sim | — | `generateRescissionTerm` | depende de extensão técnica (sem kind) |
| 19 | parecer-juridico | 1.0.0-draft | `a49e0574104c3e0b2fdf2b2359d9b10d77803ef1ff4fda3d80ae69610d0660f9` | sim | parecer | Legal Opinion Workspace | depende de revisão jurídica + extensão |
| 20 | ata-registro-precos | 1.0.0-draft | `8f9d131e9ca0a4f6b1620155f32eafc348820a009f42926703b1e108c2e08068` | sim | — | legado (`documentsRouter` tipo "ata") | **BLOCKED_FOR_LEGAL_REVIEW** (prática local contrato × ata) |

Lacunas técnicas transversais para os modelos 7–20 (registradas, **não implementadas nesta missão**):
`TemplateDocumentKind` sem pesquisa de preços, projeto básico, contratação direta, ata, apostilamento e extinção; `VariableSource2`
sem `CONTRACT`, `LEGAL_OPINION` e `PRICE_RESEARCH`; `DocRefKind2` sem `ATA`.

## 3. Divergência de proveniência — BLL 1.0.2 (registro; sem promoção)

- O pacote do repositório rotulado "1.0.2" declara como fonte o SHA da versão **1.0.1** (`6795b2ab…`); a alteração do repositório
  limita-se ao catálogo (c2 → c3, `DEFERRED_PUBLICATION`).
- A fonte 1.0.2 recebida (`c07ed529…`) compila para AST **idêntica** à do pacote (diferenças apenas em notas/cabeçalho).
- O campo `approvedPackage` do pacote diz "APROVADO_PELA_PROCURADORIA", enquanto a fonte declara `READY_FOR_LEGAL_REVIEW`.
  **Divergência a resolver por pessoa competente**; nenhuma correção automática foi feita e a candidata 1.0.2 **não** foi promovida.

## 4. Atualização normativa 2027 — estado

- **BLOQUEADA por fonte oficial:** o portal oficial da legislação federal não é acessível a partir do ambiente de execução; os valores
  atualizados (art. 182 da Lei 14.133/2021, LC 123/2006 arts. 48/49 com a redação da LC 238/2026) **não foram inventados nem copiados
  de material secundário**.
- O motor já resolve limites por parâmetro normativo governado e versionado (`resolveNormativeLimit`), com vigência; a inclusão dos
  valores 2027 é um ato de curadoria com fonte oficial.
- Corrigido nesta missão: a data de referência normativa passou a usar o calendário de Brasília (`brasiliaDateIso`) em vez da data
  UTC — antes, após as 21h de 31/12, o limite do exercício seguinte seria aplicado antecipadamente.
- Débito registrado: o corpus `data/lc_123_2006.txt` não contém a redação da LC 238/2026; o caminho legado de contratos diretos
  (`validateDispensaValue`/`DISPENSA_LIMITS`, sob revisão SEM-010) usa limites fixos de 2021.
