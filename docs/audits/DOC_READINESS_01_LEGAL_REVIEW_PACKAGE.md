# DOC-READINESS-01 — Pacote único para revisão humana competente

**Data:** 15/12/2026 · **Origem:** DOC-REVIEW-FAST-01 (entrega de 14/12/2026; integridade dos 5 arquivos principais conferida contra o manifesto: 5/5 SHA-256 iguais)
**Baseline de implementação:** `staging` @ `95378a9aa0005f9d7409e2aa4add72654069c497` (merge da PR #397, CI do head `b7cd17c` verde: typecheck+lint, testes, smoke MySQL+isolamento, build, auditoria de dependências). Checkpoint da revisão documental: `003884c` (referência da análise, não baseline).
**Estado jurídico:** **PROPOSTAS DE REDAÇÃO — NÃO revisadas, NÃO aprovadas, NÃO promovidas.** Evidência técnica: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Nenhuma revisão humana, parecer, ato institucional, binding, publicação interna ou emissão foi realizado ou simulado.

> Este pacote serve para que jurídico, engenharia e autoridade competente **aceitem, ajustem ou rejeitem** cada redação. Uma decisão por cláusula compartilhada basta: o núcleo comum dos seis editais é **uma** redação aplicada identicamente (não seis revisões).

---

## 1. Revisões candidatas (identidade e rastreabilidade)

Mecanismo: candidata = AST do pacote-base + **conjunto de patches** declarado (texto anterior EXATO → proposto), aplicado por cópia e de forma *fail-closed* (`server/domain/institutionalTemplates/candidateDerivation.ts`; patches em `server/services/institutionalTemplates/docReadiness01Candidates.ts`). A fonte congelada (Markdown no acervo, não versionado) **não foi alterada**; o `sourceSha256` das candidatas continua sendo o da fonte, e o delta é identificado pelo `patchSetSha256`. Cada candidata tem versão lógica, versão de catálogo, hash semântico e revisão jurídica **próprios** (`PENDENTE_REVISAO_JURIDICA`, `inSystemEvidence: null`).

| Modelo | Base (preservada) | Candidata | Hash semântico (candidata) | patchSetSha256 | Achados |
|---|---|---|---|---|---|
| Edital Pregão Eletrônico BLL | 1.0.2-draft (candidata, **não promovida**) | 1.0.2-draft.dr01 | `aa9d22e3d65c…` | `c1b1cb197046…` | D06, D07 |
| Edital Pregão Eletrônico Compras.gov | 1.0.0-draft | 1.0.0-draft.dr01 | `0719e06ebe5e…` | `48326ea29b81…` | D06, D07 |
| Edital Pregão Presencial | 1.0.0-draft | 1.0.0-draft.dr01 | `5e55812276cb…` | `f03da481da33…` | D06, D07 |
| Edital Concorrência Eletrônica BLL | 1.0.1-draft | 1.0.1-draft.dr01 | `912e7e5536d2…` | `e1f97d703651…` | D06, D07 |
| Edital Concorrência Eletrônica Compras.gov | 1.0.1-draft | 1.0.1-draft.dr01 | `fde45d72523c…` | `3b34b208a674…` | D06, D07 |
| Edital Concorrência Presencial | 1.0.1-draft | 1.0.1-draft.dr01 | `350243016914…` | `ab3e852e2684…` | D06, D07 |
| Pesquisa de Preços | 1.0.0-draft | 1.0.0-draft.dr01 | `c9a759c93071…` | `a8c4942ae58b…` | D02 |
| TR Bens e Serviços | 1.0.0-draft | 1.0.0-draft.dr01 | `e78c12a38f16…` | `000503d53ef9…` | D03 (catálogo), D04 |
| Projeto Básico | 1.0.0-draft | 1.0.0-draft.dr01 | `d13577ddf2f4…` | `5d6265d69fa6…` | D05 |
| Contratação Direta | 1.0.0-draft | 1.0.0-draft.dr01 | `a265e6da3d68…` | `cc6c2f873a3a…` | D12 |

Hashes completos, texto anterior/proposto de **cada operação** e versões: [`doc-readiness-01/candidates-and-documental-diff.json`](doc-readiness-01/candidates-and-documental-diff.json) (gerado do próprio código).

**Preservação comprovada por teste:** BLL 1.0.1 continua a revisão vigente (hash `e62297e1…`); a candidata BLL 1.0.2 continua candidata e intacta (`33ee30bc…`); toda base mantém o hash semântico declarado na sua compilação. A candidata BLL DR01 **deriva da 1.0.2**: promover a DR01 implicaria aceitar também o delta da 1.0.2 (política de publicação diferida) — decisão do Owner, não tomada aqui.

**DFD e ETP: sem candidata.** D01 e a nota de D03 só existem em notas internas da fonte congelada (não chegam ao documento exportado); criar versão de runtime seria cosmética (LICIGOV-FAST). A redação proposta está abaixo para correção da fonte pelo mantenedor do acervo.

---

## 2. Tratamento individual dos oito achados

Classes: **A** nota interna · **B** texto exportável · **C** regra condicional · **D** catálogo/mapeamento · **E** correção técnica.
Fundamentos conferidos contra o texto oficial local (`data/lei_14133_2021.txt`, `data/lc_123_2006.txt`, `data/in_seges_65_2021.txt` — cópias do Planalto/DOU). A consulta direta ao planalto.gov.br não foi possível nesta sessão (host fora da rede permitida); ADI 6890 conferida apenas pela citação do relatório (Informativo STF 1149) — **inteiro teor não lido**.

### D01 — Emergência decorrente de falha de planejamento · classe **A** (nota DFD §6) · sem mudança de runtime
- **Documento afetado:** Modelo-Mestre DFD 1.0.0-draft (`b59bde0bb503…`), nota interna do §6 (e controle G.2 do relatório de controle DFD/ETP/TR).
- **Texto anterior (trecho da nota):** “urgência criada por falta de planejamento não fundamenta contratação emergencial (LEGAL_REVIEW_REQUIRED para a orientação institucional sobre o tema).”
- **Texto proposto:** “A falta de planejamento não caracteriza, por si só, emergência, e o grau de prioridade ‘alto’ não equivale a enquadramento emergencial. Comprovada situação emergencial concreta, examinam-se os requisitos do art. 75, VIII; adotam-se as providências para a conclusão do processo licitatório; e apura-se separadamente a responsabilidade dos agentes que deram causa à situação (art. 75, § 6º). (LEGAL_REVIEW_REQUIRED)”
- **Fundamento:** Lei 14.133, art. 75, VIII e § 6º (“…sem prejuízo da apuração de responsabilidade dos agentes públicos que deram causa à situação emergencial”) — a lei separa situação material e responsabilização.
- **Comportamento verificado (A03):** o DFD composto com prioridade “alto” não produz nenhum enquadramento emergencial (teste). Nota não prova gate implementado.
- **Decisão pendente:** jurídico (redação da orientação) + curador do acervo (aplicar à fonte e ao controle G.2).

### D02 — Pesquisa de preços: CPF ou CNPJ · classes **B** + **D**
- **Documento:** Pesquisa de Preços §4.4 (pesquisa direta) + cabeçalho do quadro de fontes (AST, catálogo, mapeamento).
- **Anterior:** “Cada orçamento identifica o fornecedor (razão social e CNPJ), a data, …” · cabeçalho “…fornecedor e CNPJ)”.
- **Proposto:** “Cada orçamento identifica o fornecedor (nome ou razão social e número de inscrição no CPF ou no CNPJ, conforme se trate de pessoa física ou jurídica, observados os requisitos do objeto), a data, …” · cabeçalho “…fornecedor e CPF/CNPJ)”.
- **Fundamento:** IN SEGES/ME 65/2021, art. 5º, § 2º, II, “b” (“número do CPF ou do CNPJ do proponente”) — **âmbito**: União e transferências voluntárias (art. 1º); fora disso, verificar a regra aplicável ao ente. Ausência de identificação continua inválida.
- **Notas da fonte (classe A, L89/L109):** substituir “vedado orçamento sem CNPJ” por “vedado orçamento sem identificação do proponente (nome/razão social e CPF/CNPJ)”.
- **Comportamento (A04):** composição contém a nova identificação e não contém mais “razão social e CNPJ)”. **Não testado:** suporte de CPF no módulo de cotações persistidas (o quadro não tem resolvedor — pendência já registrada no catálogo).
- **Decisão pendente:** curadoria/jurídico (âmbito normativo do ente).

### D03 — TR: modalidade para serviço comum de engenharia · classes **A** (nota §8) + **D** (orientação de catálogo)
- **Anterior (nota §8 da fonte):** “Validação: objeto com «SE_OBJETO_COMUM» ativo exige pregão (art. 6º, XLI; art. 29 — PARTIALLY_VERIFIED), salvo contratação direta; serviço comum de engenharia admite pregão ou concorrência conforme a lei — LEGAL_REVIEW_REQUIRED para a regra do Município.”
- **Proposto (nota):** “Validação: objeto com padrões de desempenho e qualidade objetivamente definíveis — inclusive serviço comum de engenharia (art. 6º, XXI, ‘a’) — exige pregão (art. 29), salvo contratação direta juridicamente enquadrada. Pregão não se aplica a obras, a serviços especiais de engenharia e a serviços técnicos especializados predominantemente intelectuais (art. 29, parágrafo único). Regra municipal não afasta o art. 29. A classificação do objeto é decisão humana (ETP/TR/PB).”
- **Catálogo (candidata TR DR01):** descrição de `julgamento.formaSelecaoFornecedor` passa a orientar o enquadramento acima. **Nada é escolhido automaticamente** (A05: o texto do TR continua vindo do campo humano).
- **Fundamento:** art. 29, caput e parágrafo único; art. 6º, XXI, “a”.
- **Decisão pendente:** jurídico + engenharia (classificação comum × especial × obra).
- **Observação (P2, não expandida):** TR §8.4 remete ao “enquadramento por item ou lote definido no ETP” para ME/EPP; não afirma a regra do art. 4º, § 1º, mas a revisão de D07 deve conferir se o ETP aplica a base correta para engenharia.

### D04 — TR: vigência e conclusão por escopo · classe **B**
- **Documento:** TR §1.5, ramo não contínuo (`decisao.servicoOuFornecimentoContinuo = false`).
- **Anterior:** “Prorrogação. A vigência não será prorrogada, salvo nas hipóteses de prorrogação de prazo de execução previstas em lei.”
- **Proposto:** “Prorrogação. Não se tratando de serviço ou fornecimento contínuo, a vigência não será renovada. Na contratação que previr a conclusão de escopo predefinido, o prazo de vigência será automaticamente prorrogado quando o objeto não for concluído no período firmado no contrato (art. 111 da Lei nº 14.133/2021); se a não conclusão decorrer de culpa do contratado, este será constituído em mora, com aplicação das sanções administrativas cabíveis, podendo a Administração optar pela extinção do contrato e adotar as medidas admitidas em lei para a continuidade da execução. Ficam ressalvadas as demais hipóteses de prorrogação previstas em lei.”
- **Fundamento:** art. 111, caput e parágrafo único, I e II (texto oficial local).
- **Comportamento (A06):** ramo contínuo inalterado (arts. 106/107); ramo não contínuo com a nova redação. Contrato por escopo (minutas contratuais) **não alterado** — coerência TR × contrato fica para a missão contratual (D08–D11 fora do escopo).
- **Decisão pendente:** jurídico/curador.

### D05 — Projeto Básico: projeto executivo · classes **B** + **D**
- **Documento:** PB, introdução (ramo `decisao.projetoExecutivoPosterior = true`) + catálogo `pb.formaProjetoExecutivo`.
- **Anterior:** “O projeto executivo será desenvolvido {{forma}}, observado o art. 46 da Lei nº 14.133/2021.” · catálogo: “…(Administração antes da ordem de serviço, ou contratado **concomitantemente** com aprovação da fiscalização)”.
- **Proposto:** “O projeto executivo será desenvolvido {{forma}}. Os serviços que dependam do projeto executivo somente serão iniciados após a conclusão e a aprovação, pela Administração, do projeto executivo correspondente, sendo vedada a realização de obras e serviços de engenharia sem projeto executivo, ressalvada a hipótese do § 3º do art. 18, devidamente demonstrada no processo (art. 46, § 1º, da Lei nº 14.133/2021).” · catálogo sem a sugestão de concomitância genérica.
- **Fundamento:** art. 46, § 1º; art. 18, § 3º; art. 46, § 6º (cada etapa precedida da aprovação das anteriores).
- **Notas da fonte (classe A, L45/L49; controles G.1/G.2):** retirar a permissão geral de desenvolvimento durante a execução.
- **Decisão pendente:** engenharia + jurídico (desenvolvimento faseado por etapa no caso concreto).

### D06 — Prioridade regional × exclusividade territorial · classe **C** · núcleo comum dos seis editais
- **Documento:** §7.10 (renderiza com o número efetivo, ex.: 7.7) dos seis editais.
- **Anterior (parágrafo irmão, fora da escolha, aplicado às duas variantes):** “A localização da sede é condição de participação e será verificada pelo ato constitutivo vigente do licitante. Os dados cadastrais da plataforma e de cadastros públicos [presenciais: Os dados de cadastros públicos] são meramente indicativos. Constatada dúvida, o licitante será ouvido em diligência antes de qualquer decisão.”
- **Proposto — o parágrafo genérico é removido e cada ramo recebe o seu:**
  - **Prioridade:** “A localização da sede será verificada exclusivamente para a fruição da prioridade, pelo ato constitutivo vigente do licitante, e não constitui condição de participação: licitantes sediados fora do âmbito definido no item [7.x] participam do certame em igualdade de condições, apenas sem o benefício. [frase de cadastro] Constatada dúvida, o licitante será ouvido em diligência antes de qualquer decisão sobre o benefício.”
  - **Exclusividade:** “Somente nesta hipótese de exclusividade, que depende do fundamento jurídico próprio indicado no item [7.x] e da justificativa constante do processo, a localização da sede é condição de participação e será verificada pelo ato constitutivo vigente do licitante. [frase de cadastro] Constatada dúvida, o licitante será ouvido em diligência antes de qualquer decisão.”
  - `[7.x]` é remissão **estrutural** ao item-âncora (o motor imprime o número efetivo).
- **Fundamento:** LC 123/2006, art. 48, § 3º (prioridade “até o limite de 10% do melhor preço válido” — benefício, não condição de participação); Lei 14.133, arts. 5º e 9º, I; orientação contextual do TCE-PR (Prejulgado 27) — não regra nacional automática.
- **A variante não é escolhida pelo sistema:** a decisão continua humana (`decisao.modalidadeTratamentoRegional`). O cabeçalho do §7.10 (fundamento + justificativa) é preservado.
- **Comportamento (A08, seis editais):** prioridade ⇒ texto de não exclusão, sem o de exclusividade; exclusividade ⇒ condição só nesse ramo; sem tratamento regional ⇒ nenhum parágrafo de sede; a base, no mesmo cenário de prioridade, exigia a sede como condição geral (regressão provada). **Não testado:** exclusão real de licitante em sessão (fora do motor documental).
- **Decisão pendente (JUR-01):** jurídico/autoridade do órgão — fundamento da eventual exclusividade territorial; Owner não valida lei local.

### D07 — Base de enquadramento ME/EPP · classe **B** · núcleo comum dos seis editais
- **Documento:** §7.4 dos seis editais (texto idêntico nos seis; o relatório citou as concorrências — a conferência confirmou o mesmo texto nos pregões, que podem abranger serviço comum de engenharia).
- **Anterior:** “Os benefícios não se aplicam ao item ou lote cujo valor estimado seja superior à receita bruta máxima admitida para fins de enquadramento como empresa de pequeno porte.”
- **Proposto:** “Os benefícios não se aplicam: (i) na aquisição de bens ou na contratação de serviços em geral, ao item cujo valor estimado seja superior à receita bruta máxima admitida para fins de enquadramento como empresa de pequeno porte; (ii) na contratação de obras e serviços de engenharia, quando o valor estimado da licitação for superior a esse limite. Nas contratações com prazo de vigência superior a 1 (um) ano, considera-se o valor anual do contrato na aplicação desses limites e do limite do item anterior (art. 4º, §§ 1º a 3º, da Lei nº 14.133/2021).”
- **Fundamento:** art. 4º, § 1º, I e II; § 2º; § 3º (texto oficial local).
- **Backend (verificado antes de alterar mecanismo):** não há cálculo do limite do art. 4º no backend; o único cálculo existente é o do art. 48, I, da LC 123 (`server/domain/legalReference/lc123Exclusivity.ts`), corretamente **por item** e coberto por testes (`doc-models-lc238-*`). **Nenhuma correção técnica (E) necessária**; o erro era textual. `ANNUAL_UPDATE_NOT_CONFIRMED` preservado.
- **Decisão pendente:** jurídico/curador — (a) se “lote” de bens/serviços deve ser tratado como item para fins do inciso I; (b) redação única × condicional por natureza do objeto.

### D12 — Recontratação emergencial e ADI 6890 · classe **B**
- **Documento:** Contratação Direta §9.1, ramo `dispensa_emergencial`.
- **Anterior:** “…vedadas a prorrogação do contrato e a recontratação da mesma empresa com base nessa hipótese.”
- **Proposto:** “…vedadas a prorrogação do contrato e a recontratação de empresa já contratada com base nesta hipótese para a mesma situação emergencial ou calamitosa além desse prazo máximo, nos termos da interpretação fixada pelo Supremo Tribunal Federal na ADI 6890; a vedação não impede, por si só, a contratação da mesma empresa em razão de situação emergencial distinta, desde que demonstrados, nesta instrução, os pressupostos legais próprios.”
- **Fundamento:** art. 75, VIII (texto oficial local, com a marcação “Vide ADI 6890”); tese conforme Informativo STF 1149 citado pela DOC-REVIEW-FAST-01. **Inteiro teor do acórdão não lido** — a redação exata da tese (especialmente quanto à prorrogação) deve ser conferida pelo jurídico.
- **Comportamento (B02):** ramo emergencial com a nova redação; outros ramos inalterados. Nenhuma contratação executada.
- **Decisão pendente (JUR-05):** jurídico — conferência da tese no inteiro teor.

---

## 3. Artefatos sintéticos novos

11 exportações (MD/DOCX/PDF) das candidatas, tenant **sintético 975101**, minuta marcada “NÃO EMITIDA OFICIALMENTE — CANDIDATA PENDENTE DE REVISÃO COMPETENTE”. Manifesto com SHA-256 de cada arquivo: [`doc-readiness-01/synthetic-artifacts-manifest.json`](doc-readiness-01/synthetic-artifacts-manifest.json). Inclui os **dois previews** de D06 (prioridade e exclusividade) na Concorrência BLL.
**Não são** recuperação dos artefatos históricos de 14/12/2026, nem Edital v5, nem TR preliminar v2. Hash de bytes (DOCX/PDF) ≠ hash do conteúdo (MD) ≠ hash semântico da AST. O MD é reproduzível byte a byte (conferido em duas exportações); DOCX/PDF embutem data de geração e seus SHA-256 identificam a exportação entregue. MD versionados em [`doc-readiness-01/synthetic-md/`](doc-readiness-01/synthetic-md/); DOCX/PDF entregues fora do repositório no ZIP `DOC_READINESS_01_artefatos_sinteticos.zip` (SHA-256 `1fb6f154ccbcff7bfde9a131e9ce0493249a45a057e2abb0bb7ca008bab81809`), conferíveis pelo manifesto. Reprodução: `DR01_EVIDENCE_DIR=<dir> pnpm vitest run server/__tests__/unit/doc-readiness-01-candidates.test.ts`.

---

## 4. Achado reproduzido fora dos oito (VER-01/Q13 — não corrigido)

Remissões incondicionais a itens condicionais: **Pregão Compras.gov 17.1.8** (alvo só com `decisao.aceitaRegistroCadastral = true`) e **Pregão Presencial 9.1.1** (alvo só com `decisao.protocoloAntecipado = true`). Com a decisão desligada, o motor **falha fechado** (`XREF_TARGET_NOT_RENDERED`) — nenhum documento errado é produzido, mas a composição fica bloqueada nesse ramo, na base **e** na candidata. Correção é editorial da fonte (proteger a remissão com a condição do alvo) — **P2/backlog**, pertence ao VER-01; não foi feita por substituição cega.

---

## 5. Matriz de pendências humanas e condições para HOM-A / HOM-B

| ID | Decisão | Quem decide | Bloqueia |
|---|---|---|---|
| JUR-05/D01–D07,D12 | Aceitar / ajustar / rejeitar cada redação deste pacote (uma vez por cláusula compartilhada) | Jurídico competente (D05 também engenharia) | Uso institucional das candidatas; HOM-A/HOM-B com valor de homologação |
| JUR-01 | Fundamento da eventual exclusividade territorial (e se o ente a adota) | Jurídico/autoridade do órgão | Uso oficial da variante exclusividade |
| D07-a | Tratamento de “lote” no inciso I e forma (texto único × condicional) | Jurídico/curador | — (a redação atual já é segura) |
| D12-tese | Conferência da tese da ADI 6890 no inteiro teor | Jurídico | Ramo emergencial da Direta (HOM-B B02) |
| ENG-01 | Projeto executivo faseado/exceção do art. 18, § 3º no caso concreto | Engenharia + jurídico | Ramo `projetoExecutivoPosterior` |
| ACERVO | Aplicar as notas A (D01, D02, D03, D05) à fonte congelada em **nova** versão do Modelo-Mestre | Curador do acervo (Owner) | Coerência fonte × runtime numa futura recompilação |
| OWN | Promover a DR01 da BLL implica aceitar o delta da 1.0.2 | Owner | Promoção (fora deste mandato) |
| OWN | Registro das candidatas (`allowCandidatePackages`), publicação interna e binding | Owner, pelo fluxo governado | Disponibilização governada |

**HOM-A (planejamento/editais)** — pronto para *preparação*: candidatas compiláveis e exportáveis; cenários A03–A11 cobertos por teste mecânico. Para homologar: decisões JUR-05/JUR-01 + registro autorizado das candidatas em tenant sintético de staging + jornada funcional real (não executada). Q13 reproduzido limita dois ramos (P2).
**HOM-B (Direta)** — pronto para *preparação* do ramo emergencial (B02 mecânico). Para homologar: conferência D12-tese, B01/B03/B04 (fora deste delta) e jornada funcional em staging.

Preservados sem alteração: `SRP_WITHOUT_ATA_LOCAL_PRACTICE`, `GOVERNED_LINEAGE`, `LIMITE_NAO_VERIFICADO`, `ANNUAL_UPDATE_NOT_CONFIRMED`. D08–D11 e D13 fora do escopo (missão contratual / Ata).

---

## 6. Auditoria independente (somente leitura) e correções

Auditor independente, sem a conclusão do integrador, sobre o delta de código: **nenhum P0/P1**. Confirmou fail-closed, cópia profunda, determinismo, unicidade das versões de catálogo, que nenhum consumidor (presets, adoção, `getModelPackage`, router, ferramenta controlada de candidatas) expõe as candidatas, e que os textos D02/D04/D05/D06/D07 e a orientação D03 conferem com o texto legal local; D12 depende do inteiro teor da ADI 6890 (já marcado).

Corrigidos na própria rodada (P2 do escopo): “previr” (D04); D06-exclusividade passa a remeter ao fundamento do item e à justificativa **constante do processo**; `compiler` das candidatas marcado como `…+DOC-READINESS-01-patchset` e cadeia `derivedFrom.baseDerivedFrom` preservada (BLL 1.0.2 ← 1.0.1); testes reforçados (pinos dourados dos 10 hashes, determinismo, textos adicionados = declarados, catálogo/mapeamento só com as mudanças declaradas, recusa de registro sem `allowCandidatePackages` antes de qualquer acesso a porta, recusa pela ferramenta controlada, fail-closed de remoção ambígua/escolha/ramo inexistentes, ausência de dados reais).

**Backlog P2 (não impeditivo):**
1. Levar o `patchSetSha256` ao manifesto de exportação de rascunho (`draftSnapshotExportService.platformPackageOf`).
2. Restringir a resolução `byVersion` de catálogos de candidatas a fluxos autorizados (padrão já existente para os candidatos DOC-MODELS).
3. Derivação no carregamento do módulo: corrigir uma base num trecho com patch exige revisar o conjunto de patches (os testes detectam antes do deploy).
4. VER-01/Q13 (seção 4).
5. Pesquisa de preços: a fonte não lista endereço e telefone do proponente (IN 65, art. 5º, § 2º, II, “c”) — preexistente, decisão de âmbito.
6. Ramo de exclusividade regional (preexistente): a LC 123, art. 48, § 3º, prevê prioridade; a exclusividade depende do fundamento informado — JUR-01.
