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
- Pacotes recuperados (SHA-256 do ZIP): `Modelos-Mestre` `16cc7e5af6f04de8be28ae75b064999d1f76cc4e13012d8cd1609313aae58b1d`;
  `Modelos Contratuais` `9824a9c842e20d6982b6f80f8d9fcac648762594fa841da3fdda92fedfd5ebf2`. Ambos extraídos fora do repositório; os 68
  arquivos conferem com o Anexo D.
- Relatórios de controle consultados (14, cada um em MD e DOCX): 10 em `Modelos-Mestre` (concorrência eletrônica BLL, concorrência
  eletrônica Compras.gov, concorrência presencial, contratação direta, DFD-ETP-TR, modelo-mestre 1.0.2 do pregão BLL, pesquisa de preços,
  pregão eletrônico Compras.gov, pregão presencial, projeto básico) e 4 em `Modelos Contratuais` (aditivo/apostilamento/extinção, ata,
  contratos, parecer).
- Ferramenta de compilação: script descartável fora do repositório que chama as funções do próprio repositório
  (`compileApprovedMaster` + `validateVariableCatalog2`) com mapeamento/catálogo SINTÉTICOS gerados só para a prova estrutural. Produziu
  apenas relatórios técnicos locais (matriz, inventário de placeholders, conferência do Anexo D), **não versionados**. Nada além da
  matriz abaixo foi incorporado ao repositório: a prova é **somente estrutural** (a fonte compila); não há mapeamento, catálogo nem
  pacote governado novo.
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

## 3. Representação jurídica do BLL (1.0.1 e candidata 1.0.2) — corrigida sem reescrever o histórico

- **Origem do rótulo:** `approvedPackage.json` (pacote da Revisão 1, `1.0.1-draft`) registra `APROVADO_PELA_PROCURADORIA_EXTERNO_AO_SISTEMA`.
  Não há no repositório nem no acervo parecer, ato ou documento da Procuradoria que o comprove. O acervo diz o contrário: a 1.0.1 foi
  "congelada para revisão jurídica" (`FROZEN_FOR_LEGAL_REVIEW`), e a 1.0.2 está `READY_FOR_LEGAL_REVIEW`.
- **Consumidores e influência:** o rótulo não é lido em runtime, não é persistido no banco e não aparece na UI. Seu único consumidor era a
  verificação `SAME_APPROVED_PACKAGE` do registro de candidata, que comparava o mesmo objeto com ele mesmo (tautológica).
- **Correção (não destrutiva):** `approvedPackage.json` foi mantido intacto (registro histórico congelado; o SHA fixado em teste segue
  igual). Cada versão ganhou `legalReview.json` próprio, com estado efetivo `PENDENTE_REVISAO_JURIDICA`, `inSystemEvidence: null` e o
  rótulo antigo marcado como declaração não verificada. A regra de domínio (`legalReviewStatus.ts`) só representa aprovação com evidência
  legítima (tipo, referência e SHA-256 do documento comprobatório). A verificação da candidata passou a se chamar
  `SAME_FROZEN_SOURCE_PACKAGE` (identidade de fonte, não aprovação). Ela agora também exige estado jurídico próprio, da mesma versão e sem
  aprovação sem evidência (`LEGAL_REVIEW_OWN_NO_UNEVIDENCED_APPROVAL`).
- A candidata 1.0.2 **não** foi promovida, registrada, publicada ou vinculada. AST da fonte 1.0.2 = AST do pacote (diferenças só em
  notas/cabeçalho).

## 4. Atualização normativa — LC 238/2026 sobre a LC 123/2006 (arts. 48 e 49)

- **Fontes tentadas:**
  - Planalto (LC 238 e Decreto 12.807/2025): sem resposta do servidor.
  - Câmara, LC 238/2026: lida (texto oficial, DOU 21/10/2026, Ed. Extra-A).
  - Câmara, LC 123/2006 consolidada: lida.
  - gov.br, página de valores da Lei 14.133: lida; o ato vigente é o Decreto 12.807/2025, atualizado em 30/12/2025, e não há ato para 2027.
  - DOU (in.gov.br): página carrega, mas o texto vem por script, então os valores não foram extraídos.
  - Os valores de 2026 do conjunto governado V1 (curadoria anterior) **não foram reconferidos** no texto do decreto nesta rodada.
- **Implementado (domínio puro + serviço):**
  - `lc123Exclusivity.ts` separa regra, parâmetro monetário, vigência, fonte, aplicabilidade, data juridicamente relevante (declarada) e
    revisão humana.
  - Até 31/12/2026 vale a redação da LC 147/2014: art. 48, I com R$ 80.000,00 do próprio texto legal; o MEI não existe nesse regime.
  - A partir de 01/01/2027 vale o art. 10, II da LC 238:
    - art. 48, I: ME/EPP até o valor do art. 75, I;
    - art. 48, IV: MEI facultativo até a metade do art. 75, II, comparado sem arredondamento;
    - art. 49, III: nova redação, que inclui os MEI.
  - O parâmetro vem do resolvedor governado (`lc123ExclusivityService.ts`). Valor só do exercício anterior conta como
    `ANNUAL_UPDATE_NOT_CONFIRMED` (2026 ≠ 2027). Parâmetro ausente dá aplicabilidade `INDETERMINADA`, sem bloquear e sem presumir valor.
  - Testes usam fixtures explicitamente SINTÉTICAS, não promovidas.
- **Histórico preservado:**
  - A ativação de um conjunto normativo substituía todos os ativos.
  - Agora `referenceSetSupersession.ts` recusa (`LEGAL_REFERENCE_HISTORY_GAP`) um conjunto novo que não cubra a vigência e não contenha,
    idênticos, os valores dos conjuntos substituídos.
  - A atualização anual entra como nova janela de override: 2026 fechada em 31/12/2026, 2027 aberta.
- **Contratação direta legada:**
  - Antes, `article.includes("75, I")` casava também os incisos III e IV, e os limites eram nominais de 2021. Isso recusava casos
    legítimos (ex.: emergência do inciso VIII limitada a R$ 50 mil) e aceitava valores acima do limite vigente.
  - Agora o inciso é lido exatamente. Só os incisos I e II têm limite, sempre o vigente governado na data de Brasília.
  - Limite indisponível gera pendência registrada na auditoria, nunca teto presumido. `DISPENSA_LIMITS` ficou sem consumidor de produção.
- **Pendências oficiais (não inventadas):**
  - valores do art. 75 para 2027, cujo ato do Poder Executivo não foi localizado;
  - curadoria do conjunto V2 com as janelas 2026 e 2027;
  - atualização do corpus `data/lc_123_2006.txt` com a redação da LC 238.
- Nenhum dos 20 modelos precisa de alteração manual: o limite é parâmetro resolvido, não texto fixo.

## 5. Adoção assistida pelos órgãos (onboarding, lote, atualização)

- `institutionalTemplates.derivation.adoptionPlan` (somente leitura) indica, por pacote vigente da plataforma, a situação do órgão:
  - adotar: deriva rascunho;
  - atual: nada a fazer;
  - atualização disponível sem customização: novo rascunho a partir da versão nova;
  - atualização disponível com customização: revisão humana, nada é sobrescrito automaticamente.
- Candidatos nunca entram no plano. A revisão jurídica pendente é sinalizada.
- `institutionalTemplates.derivation.deriveBatch`: preparação em lote (até 20) pelo fluxo de derivação existente.
  - É idempotente por item e uma falha não interrompe os demais.
  - Nunca aprova, publica ou vincula.
- **Não entregue nesta rodada:**
  - fusão automática de 3 vias (base = pacote adotado; órgão = revisão atual; plataforma = pacote novo). A detecção existe; a fusão é
    decisão humana;
  - pacotes governados (mapeamento + catálogo) dos editais 2–6. A matriz de autoridade e as variáveis de plataforma são hoje
    específicas da BLL (`certameAuthority.ts`, `editalContextReuse.ts`), e generalizá-las exige curadoria de catálogo por modelo.
