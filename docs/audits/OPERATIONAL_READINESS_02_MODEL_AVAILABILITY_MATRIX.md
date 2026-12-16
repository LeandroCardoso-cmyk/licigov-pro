# OPERATIONAL-READINESS-02 — Matriz de disponibilização governada dos modelos institucionais

**Data:** 16/12/2026 · **Base:** `staging` @ `e6473cb4118f686ae11e73300a6123aa81ee058d` (PR #402 integrada).
**Natureza:** preparação técnica. **Nada foi registrado, aprovado, publicado, adotado, vinculado ou promovido.** Nenhuma revisão humana,
parecer, ato institucional ou binding foi realizado ou simulado. Evidência técnica: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

Fontes reutilizadas (sem nova revisão do acervo): [`DOC_READINESS_01_LEGAL_REVIEW_PACKAGE.md`](DOC_READINESS_01_LEGAL_REVIEW_PACKAGE.md),
[`doc-readiness-01/candidates-and-documental-diff.json`](doc-readiness-01/candidates-and-documental-diff.json),
[`CONTRACTUAL_OPERATIONAL_FINAL_01_REVIEW_PACKAGE.md`](CONTRACTUAL_OPERATIONAL_FINAL_01_REVIEW_PACKAGE.md) e o código
(`modelPackages.ts`, `candidateModelPackages.ts`, `docReadiness01Candidates.ts`, `candidateRegistrationService.ts`,
`modelRegistrationService.ts`, `institutionalTemplatesRouter.ts`, `legalReviewStatus.ts`). Identidades abaixo lidas do código no HEAD desta missão.

---

## 1. As dez etapas e o caminho governado de cada uma

| # | Etapa | Quem | Caminho governado existente |
|---|---|---|---|
| 1 | Implementação técnica | Plataforma (dev) | Pacote compilado em `server/domain/institutionalTemplates/models/*` + `MODEL_PACKAGES` (AST, catálogo, mapeamento, hash semântico pinado em teste) |
| 2 | Artefato-base | Plataforma (curadoria do acervo) | Fonte congelada (Modelo-Mestre) → `provenance.sourceSha256`; base `1.0.x-draft` |
| 3 | Candidata | Plataforma | `candidate: true` no pacote; deltas por patch-set (`candidateDerivation.ts`, `patchSetSha256`) — ex.: DR01 |
| 4 | Revisão humana exigida | Jurídico competente (e engenharia quando cabível) | Fora do sistema; resultado entra só como **evidência legítima** (`legalReviewStatus.ts`: tipo, referência verificável, SHA-256 do documento) — nunca rótulo autoral |
| 5 | Registro na plataforma (tenant) | Gestor do órgão com papel `register` | API `institutionalTemplates.models.register` (**só pacotes vigentes**, preset) · candidata: **somente** CLI `scripts/register-model-candidate.ts` com autorização do Owner (`allowCandidatePackages`) — grava **DRAFT** + procedência, nunca aprova/publica/vincula |
| 6 | Adoção institucional | Autoridade do órgão | `models.adoptionPlan` (leitura) → `revisions.approve` com decisão/autoridade declarada (`authorityOf`) |
| 7 | Publicação interna | Autoridade do órgão (papel `publish`) | `revisions.publish` (“Disponibilização do modelo no catálogo interno”) — publicar no catálogo ≠ publicar documento oficial |
| 8 | Binding | Gestor (papel `bind`) | `bindings.set` / `bindings.deactivate` por escopo exato (modalidade/forma/plataforma/natureza; unicidade contínua — migration 0328) |
| 9 | Disponibilidade para elaboração | Sistema | `revisions.makeAvailable` + binding ativo ⇒ composição por modelo (`templateCompositionService`); **sem modelo**, os fluxos de autoria por IA/estruturada continuam elaborando minutas |
| 10 | Emissão oficial | Pessoa competente no workflow documental | Hook de emissão (`createTemplateIssuanceHook`): M1 válido, sem marcadores, recomposição STRICT, coerências (orçamento × itens; **adjudicação — nova nesta missão**), M2 |

## 2. Matriz por grupo

Legenda: ✅ existe · ⏳ pendente de ato humano · ⛔ impedimento técnico concreto · — não aplicável.
Coluna “Registro”: caminho governado disponível HOJE para levar a versão ao tenant.

| Grupo | Pacote (versão lógica · catálogo · hash) | 1 Técnica | 2 Base | 3 Candidata | 4 Revisão humana | 5 Registro | 6–8 Adoção/publicação/binding | 9 Elaboração | 10 Emissão oficial |
|---|---|---|---|---|---|---|---|---|---|
| **Edital Pregão Eletrônico BLL** | 1.0.1-draft · `…/1.0.1-draft.c2` · `e62297e1` (vigente) · 1.0.2-draft `33ee30bc` (candidata) · 1.0.2-draft.dr01 `aa9d22e3` | ✅ | ✅ | ✅ 1.0.2 e DR01 | ⏳ JUR-05 (D06/D07), JUR-01; OWN-01 (DR01 ⇒ aceita delta 1.0.2) | ✅ 1.0.1 (preset) · ✅ 1.0.2 (CLI controlada) · ⛔ DR01 (CLI não pinada) | ✅ no tenant sintético (1.0.1 publicada e vinculada) | ✅ | ✅ com bloqueios vinculantes; **HF-VIS-01** tratado (seção 4) |
| **Editais Compras.gov / Presencial / Concorrências (5)** | 1.0.0/1.0.1-draft · `.c2` · `4d02bd25`, `5250d692`, `9788e81b`, `6ce2613c`, `579fbfbb` · DR01 `35b4b4e9`, `16f374a0`, `912e7e55`, `fde45d72`, `35024301` | ✅ | ✅ | ✅ DR01 | ⏳ JUR-05 (D06/D07, VER01-Q13), JUR-01 | ⛔ (ver 3.1) | ⏳ | ✅ por autoria (sem modelo) | ⏳ |
| **DFD** | 1.0.0-draft · `dfd/1.0.0-draft.c3` · `f24d5710` | ✅ | ✅ | — (sem DR01: D01 é nota interna — ACERVO) | ⏳ JUR-05 genérico | ⛔ | ⏳ | ✅ autoria estruturada | ✅ fluxo existente (sem modelo) |
| **ETP** | 1.0.0-draft · `etp/1.0.0-draft.c3` · `2761bb89` | ✅ | ✅ | — (D03 nota interna — ACERVO) | ⏳ | ⛔ | ⏳ | ✅ | ✅ fluxo existente |
| **TR (bens e serviços)** | 1.0.0-draft · `.c3` · `65a6fa83` · DR01 `e78c12a3` | ✅ | ✅ | ✅ DR01 (D03 catálogo, D04) | ⏳ JUR-05 | ⛔ | ⏳ | ✅ | ✅ fluxo existente |
| **Pesquisa de preços** | 1.0.0-draft · `.c3` · `ccb35851` · DR01 `c9a759c9` | ✅ | ✅ | ✅ DR01 (D02) | ⏳ JUR-05 · backlog IN 65 art. 5º §2º II “c” | ⛔ | ⏳ | ✅ | ✅ fluxo existente |
| **Projeto Básico** | 1.0.0-draft · `.c3` · `e9754538` · DR01 `d13577dd` | ✅ | ✅ | ✅ DR01 (D05) | ⏳ JUR-05 + **ENG-01** | ⛔ | ⏳ | ✅ | ⏳ |
| **Contratação direta** | 1.0.0-draft · `contratacao-direta/1.0.0-draft.c3` · `8ba77b46` · **DR01** `1.0.0-draft.dr01` · `contratacao-direta/1.0.0-draft.c3.dr01` · `1856aad26d7ab004952ae3d132a144a6ba86cc35c90eb5acae1182ed245e8c62` · `PENDENTE_REVISAO_JURIDICA` | ✅ | ✅ | ✅ DR01 (D12) | ⏳ JUR-05/**D12** e **D12-tese** (ADI 6890 — inteiro teor não lido) | ⛔ | ⏳ (nenhum modelo elegível no tenant sintético) | ✅ workspace CD + justificativa assistida (**orçamento preventivo nesta missão**) | ✅ documentos do workspace (sem modelo) |
| **Contratos (3)** | 1.0.0-draft · `.c3` · `c952ed38` (bens), `08b6e2e5` (obras), `fc88792f` (serviços) | ✅ | ✅ | ✅ c3 (DOC-D08/D09/D10) | ⏳ pacote CONTRACTUAL-OPERATIONAL-FINAL-01 | ⛔ | ⏳ | ✅ minuta progressiva (`generateContractDocument`) | ⏳ ativação da minuta pendente de definição jurídica |
| **Termo aditivo / apostilamento / extinção** | `termo-aditivo/1.0.0-draft.c3` `6c322d88` · `termo-apostilamento/1.0.0-draft.c3` `2eb6b3ae` · `termo-extincao-contratual/1.0.0-draft.c2` `20dcd889` | ✅ | ✅ | ✅ | ⏳ ACT-D01…ACT-D14 (ex.: ACT-D07 parecer sem dependência circular), DOC-D11 | ⛔ | ⏳ | ✅ (elegibilidade explicada nesta missão — C4) | ⏳ |
| **Parecer jurídico** | `parecer-juridico/1.0.0-draft.c2` · `eb5366d5` | ✅ | ✅ | ✅ | ⏳ | ⛔ | ⏳ | ✅ workspace do Parecer | ✅ assinatura no workspace |
| **Ata de Registro de Preços** | `ata-registro-precos/1.0.0-draft.c2` · `01f39afb` | ✅ | ✅ | ✅ | ⏳ D08–D11/D13 fora do delta; **`SRP_WITHOUT_ATA_LOCAL_PRACTICE` preservado** | ⛔ | ⏳ | ⏳ (bloqueio conhecido mantido) | ⛔ bloqueio conhecido |

Todos os pacotes têm estado jurídico efetivo `PENDENTE_REVISAO_JURIDICA` (nenhuma `inSystemEvidence`). Preservados sem alteração:
JUR-01 a JUR-05, INST-01, ENG-01, ACERVO, OWN-01, OWN-02, ACT-D01 a ACT-D14, `GOVERNED_LINEAGE`, `LIMITE_NAO_VERIFICADO`, `ANNUAL_UPDATE_NOT_CONFIRMED`.

## 3. Impedimentos técnicos concretos (somente estes)

### 3.1 ⛔ Não existe caminho governado de REGISTRO para candidatas que não sejam a BLL 1.0.2
- A API pública (`models.register`, fonte `MODEL_PACKAGE`) aceita só pacotes **vigentes**; `ModelRegistrationService` recusa `candidate`
  sem `allowCandidatePackages` (`modelRegistrationService.ts:118`).
- A ponte controlada (`candidateRegistrationService` + `scripts/register-model-candidate.ts`) é a **única** que liga `allowCandidatePackages`,
  e está **fixada em `BLL_MODEL_KEY`** (`register-model-candidate.ts:45,59`), com pino de catálogo **apenas** para `EDITAL_PREGAO_ELETRONICO_BLL@1.0.2-draft`
  (`CANDIDATE_CATALOG_PINS`) e exige **Revisão 1 PUBLICADA** com hash de linha de base na identidade de destino (`BASELINE_PUBLISHED`).
- Consequência: DFD, ETP, TR, PP, PB, CD (c3 e DR01), os cinco editais não-BLL, contratos, aditivo, apostilamento, extinção, parecer e ARP
  **não têm como chegar ao tenant** por caminho governado — nem em tenant sintético de staging — mesmo após revisão humana favorável.
- **Menor extensão necessária (não implementada; exige decisão OWN):** generalizar a CLI controlada para `--model-key`, com pinos de catálogo
  por `modelKey@versão` e um modo **primeiro registro** (identidade nova, sem linha de base publicada) que continue gravando só DRAFT +
  procedência. Alternativa: promover a versão aprovada a pacote vigente (remover `candidate`) **somente** com `legalReview.inSystemEvidence`
  legítima, em release da plataforma (governança da plataforma), aparecendo então no preset da API.

### 3.2 ⛔ ARP — bloqueio conhecido mantido (`SRP_WITHOUT_ATA_LOCAL_PRACTICE`; D08–D11/D13 fora do escopo).

Nenhum outro impedimento técnico foi identificado: adoção, publicação interna, binding, elaboração e emissão já têm caminho governado.

## 4. HF-VIS-01 — tratamento técnico (feito) × redação candidata futura (só proposta)

**Origem demonstrada:** itens 1.4 e 20.2 do Edital BLL 1.0.1 são texto fixo em `choice` (`groupKey: forma_julgamento` e `forma_julgamento-2`,
`ast.json` linhas ~683/5675) sobre `decisao.formaJulgamento`, valor **derivado** da estrutura dos Itens (`certameAuthority.deriveFormaJulgamento`:
nenhum item em lote ⇒ `item`; autoridade `UPSTREAM_ITEMS`). O TR (PR #402) trata a mesma derivação como não confirmação e mantém a forma
de adjudicação pendente; o catálogo da BLL **não tem** parâmetro de confirmação (`tr.formaAdjudicacao` só existe no catálogo `tr-bens-servicos`).

**Tratamento técnico (implementado, sem tocar no modelo):** `domain/institutionalTemplates/selectionCoherence.ts` — verificação pura sobre os
valores da recomposição, no mesmo padrão da coerência orçamento × itens:
- `SELECTION_ADJUDICATION_CONFLICT` (vinculante): forma confirmada ≠ forma renderizada (ou “global”, sem ramo no Edital) ⇒ pendência na revisão
  e **recusa no hook de emissão**;
- `SELECTION_ADJUDICATION_PRESUMED` (aviso): forma renderizada só pela estrutura dos Itens, sem decisão confirmada ⇒ aviso visível no painel de
  revisão (`coherenceNotices`), sem alterar texto, AST, hash semântico (`e62297e1…` preservado — teste), hash de composição nem emissão.

**BLOCKED residual (decisão humana):** com a BLL 1.0.1 não há ponto de confirmação da forma de adjudicação; bloquear a emissão por isso a
tornaria impossível. Duas saídas legítimas, a decidir:
- **OWN-03 (plataforma):** declarar a estrutura de lotes dos Itens como a autoridade da forma de adjudicação para os editais (hoje implícito
  em `CERTAME_AUDIT`), **ou** oferecer um ponto de confirmação explícito único (parâmetro do processo) — mudança de contrato de dados;
- **JUR-06 (jurídico):** aceitar a redação candidata abaixo.

**Proposta técnica de delta (NÃO registrada, NÃO aprovada, NÃO publicada, NÃO adotada):**
- Modelo: `EDITAL_PREGAO_ELETRONICO_BLL`; base de derivação: **1.0.2-draft** (linha DR01 já deriva dela — exige OWN-01); versão lógica proposta
  `1.0.2-draft.dr02` · catálogo `edital-pregao-eletronico-bll/1.0.2-draft.c3.dr02`; origem: HF-VIS-01 (R05, P01 `ebc3cabd2e4a9c79fecc`).
- Delta: nos dois `choice` de `forma_julgamento`, condicionar o ramo a uma variável de decisão **confirmada** (ex.: `decisao.formaAdjudicacaoConfirmada`
  ∈ {item, lote}), com fonte no registro governado do processo; ausência ⇒ `pendingDecisionMark` do motor (minuta preserva a lacuna e a emissão
  recusa por `DRAFT_GAP_PENDING_DECISION` — mecanismos existentes). Texto dos ramos inalterado.
- Hash semântico: calculado na derivação (`candidateDerivation`) e pinado em teste no momento da preparação — não calculado aqui para não criar
  artefato de versão sem decisão.
- Requisitos de adoção: OWN-01 + OWN-03 + JUR-06; registro pela ponte controlada (já suporta BLL); adoção, publicação e binding pelo órgão.

## 5. Roteiro operacional consolidado (para quando houver deliberação competente)

1. **Jurídico** decide cada cláusula do pacote DOC-READINESS-01 (uma decisão por cláusula compartilhada) e do pacote contratual; registra o
   ato fora do sistema e fornece referência + SHA-256 do documento.
2. **Owner (plataforma)** decide OWN-01/OWN-02/OWN-03 e a forma de levar candidatas ao tenant (3.1): extensão da CLI controlada **ou** promoção
   da versão aprovada a pacote vigente com evidência legítima.
3. **Plataforma** (release normal, staging antes de produção): materializa a decisão — sem alterar hashes de versões históricas.
4. **Tenant sintético de staging (explicitamente identificado)**: registro DRAFT → plano de adoção → aprovação/publicação/disponibilização e
   binding por **pessoa com papel no tenant sintético** (nunca agente; nunca organização 1).
5. **Homologação complementar** dirigida aos caminhos corrigidos (ver relatório da missão).
6. **Tenant real**: só por decisão da autoridade da própria prefeitura (governança do tenant); o Owner não simula aprovação de prefeitura.

A preparação de uma candidata não constitui autorização de adoção.
