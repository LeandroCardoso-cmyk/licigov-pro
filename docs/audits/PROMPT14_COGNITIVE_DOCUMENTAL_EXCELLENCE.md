# PROMPT 14 — Unificação das capacidades de contratação, excelência cognitiva e maturidade documental

> Relatório único da missão. Branch `feat/hom-cognitive-documental-excellence` → PR para `staging` (sem merge).
> Toda evidência deste relatório é **técnica/programática** (testes em MySQL local descartável, renderização local de
> DOCX/PDF sintéticos). **Nenhuma** revisão humana, jurídica ou comercial foi simulada; a qualidade cognitiva com
> provedor real é **NOT_VERIFIED** (nenhuma chamada paga a provedor real foi autorizada).

**Classificação final: `PARTIAL`** — o PR está tecnicamente pronto para integração das frentes implementadas (gates
verdes, auditoria sem P0/P1 abertos), mas critérios essenciais do prompt permanecem `BLOCKED`/`PARTIAL` por decisão
de escopo segura: a unificação estrutural Licitação × Contratação Direta (Frente A) e a ativação do modelo
institucional completo de Edital por organização (que depende de ato da organização/plataforma em ambiente remoto,
não autorizado nesta missão).

---

## 1. Objetivo

Elevar a maturidade documental e cognitiva do fluxo DFD → ETP → TR → Edital: (A) compartilhar capacidades entre
Licitação e Contratação Direta; (B/C) recuperar o modelo de Edital completo e provar a causa do Edital superficial;
(D) corrigir a qualidade da IA nos Itens Inteligentes; (E) quantidade prevista, aprovação técnica × preço,
comparativo, histórico de importações; (F) pertinência normativa por seção; (G) parâmetros do Edital; (H) contagens;
(I) UX; (J) DOCX/PDF; GOV-064/065.

## 2. Baseline inicial

| Ref | SHA |
|---|---|
| staging (prompt) | `e4ee3e23359d6d2581403430ba4463746e77d226` |
| main (prompt) | `1bf7575c13060813bc9aca1311a8f9e43cd0b046` (não tocada) |
| PR #364 head (prompt) | `b9ad44bc144b38b0f62f608562ed1cee16701a1f` |

## 3. Sincronização com o Prompt 13.1

O gate de sincronização foi cumprido **antes** da implementação compartilhada: o PR #364 foi confirmado como
**mergeado** em `staging` (commit squash `7b9b1bea3e67c47355821a2cbc4e6e3cc00cd898`, "PROMPT 13 (#364)"). A branch da
missão foi criada a partir desse SHA; `origin/staging` foi reverificado antes do push e permanece em `7b9b1be`
(nenhuma alteração concorrente posterior).

## 4. Estado final do PR #364 utilizado como base

`staging@7b9b1be` (PR #364 integrado). As correções dos Prompts 11, 12 e 13 foram preservadas: as suítes que as
codificam (p11/INT-001, r9-SEM-05x, p12 provenance, direct-procurement-*) passam no HEAD final (§17). Os únicos
testes antigos alterados codificavam comportamentos que este prompt **muda deliberadamente** (lista em §14).

## 5. Inventário dos modelos de Editais encontrados

| Modelo | Local | Situação |
|---|---|---|
| Edital — Pregão Eletrônico — BLL (R1, aprovado) | `server/domain/institutionalTemplates/models/edital-pregao-eletronico-bll/` + `server/services/institutionalTemplates/modelPackages.ts` | AST versionado (34 seções numeradas + 5 anexos; `astSemanticHash e62297e1…`), regras, manifest e pacote de aprovação. Origem: modelo-mestre aprovado **fora do sistema** pela Procuradoria (`institutional-templates-bll-master-source.test.ts`). |
| Edital — Pregão Eletrônico — BLL 1.0.2 (R2, `candidate: true`) | `models/edital-pregao-eletronico-bll-1.0.2/` | Candidato; não é selecionado por `MODEL_PACKAGES.find(!candidate)`. |
| Gerador legado governado | `EDITAL_CANONICAL_SECTIONS` (14 seções) em `generateNotice` | Usado quando não há modelo institucional ativo/vinculado. |

Os arquivos-fonte mestres (MD/DOCX originais) **não estão no repositório** (só o AST compilado). Não há seed que
publique o modelo para tenant algum — a publicação/binding é ato governado por organização. Nenhum conteúdo de
organização real foi acessado; os modelos foram usados somente via fixtures sintéticas.

## 6. Causa comprovada do Edital superficial

1. `generateEditalRouted` (`editalBridgeService.ts:60-70`) devolve `FEATURE_OFF` quando `FF_INSTITUTIONAL_TEMPLATES_V1`
   está desligada (padrão) ou quando as portas não estão configuradas, e `NOT_BOUND` quando não há binding exato do
   modelo para o escopo (modalidade/forma/plataforma) da organização.
2. Em ambos os casos o servidor usa o **gerador legado de 14 seções** (≈4 páginas).
3. A UI **escondia** o fallback: `EditalTemplateBridgeCard` fazia `return null` para `FEATURE_OFF` e para
   `NOT_BOUND/PARAMETERS_INCOMPLETE|UNMAPPED_SCOPE` — o servidor público não tinha como saber que recebia a versão resumida.

O modelo completo **existe e compõe corretamente** (§8–§11); o problema era de ativação + fallback silencioso, não
de ausência de conhecimento documental.

## 7. Solução documental implementada

- **Fallback explícito** (`EditalTemplateBridgeCard.tsx`, `client/src/lib/editalTemplateBridge.ts`): em `FEATURE_OFF`
  e em todo `NOT_BOUND`, aviso `role="status"` ("Esta minuta será gerada pelo modelo resumido do sistema (14 seções
  canônicas), não por um modelo institucional completo…") + motivo específico (sem modelo habilitado / sem vínculo /
  parâmetros incompletos).
- **Prova de composição completa** com o motor compartilhado (sem novo motor): `p14-edital-bll-composition.test.ts`
  compõe o modelo BLL aprovado para o Cenário A sintético e renderiza DOCX/PDF pelo mesmo pipeline institucional.
- **Pertinência normativa por seção** (Frente F) e **parâmetros controlados** (Frente G) — §13.
- **Não** foi habilitado modelo institucional remotamente nem criado binding (proibido pelo prompt).

## 8. Comparação antes/depois

| Métrica | Legado (FEATURE_OFF/NOT_BOUND) | Modelo BLL composto (sintético) |
|---|---|---|
| Seções | 14 canônicas | 34 seções numeradas + 5 anexos |
| Cláusulas numeradas | ~14 blocos | > 140 (asserção `> 14×10`) |
| Palavras | não medido (depende da IA; 14 seções) | ~11.850 (medido) |
| Páginas PDF | ~4 (observado na homologação) | 28 (PDF nativo) / 28 (DOCX→PDF via LibreOffice) |
| Sinalização ao usuário | nenhuma | — (e o legado agora é anunciado) |

Páginas não são critério único (§10): o critério é a cobertura de matérias (§9).

## 9. Cobertura das cláusulas do modelo

O teste verifica, por regex de título, 24 matérias obrigatórias de um edital de pregão eletrônico: objeto,
fundamento legal, disponibilização/publicidade, participação e vedações, ME/EPP, credenciamento na plataforma,
proposta, modo de disputa, julgamento, desempate, negociação, aceitabilidade/exequibilidade, habilitação (jurídica,
fiscal, técnica, econômico-financeira), recursos, adjudicação/homologação, contratação, garantia, execução/recebimento,
pagamento, sanções, impugnações/esclarecimentos, disposições gerais e anexos. Todas presentes. Quantidades 10/15/30 e
títulos dos anexos (TR, Proposta, Declarações, Minuta de Contrato) presentes.

## 10. Páginas e anexos gerados

28 páginas; anexos I–IV iniciam em página nova. O Anexo I (TR) é **referência** ao TR oficial emitido no processo
(documento separado — páginas 19–20 quase vazias por desenho, não por falha).

## 11. Evidências dos DOCX/PDF

Geradas localmente (não versionadas; reproduzíveis com `P14_EVIDENCE_DIR=<dir> npx vitest run
server/__tests__/unit/p14-edital-bll-composition.test.ts`): `.md` (82 KB), `.docx` (40 KB), `.pdf` (28 p.), conversão
DOCX→PDF (28 p.) e miniaturas. Inspeção visual (programática + leitura das imagens pelo agente — **não** é E2E visual
humano): rodapé institucional "MINUTA — NÃO EMITIDA OFICIALMENTE" e paginação em todas as páginas; quadro-resumo e
tabela de itens legíveis (8 colunas: item, descrição, CATMAT, unidade, quantidade, regime de participação, valores);
anexos em página nova. Observações: marcadores `[[SYSTEM_LATE_BOUND:processo.dataEmissaoEdital]]` e valores de amostra
"Texto sintético de …" aparecem por desenho (data só existe na emissão; fixture sintética).

## 12. Resolução dos cinco bloqueios arquiteturais (Frente A)

| # | Bloqueio | Classificação | Evidência / desenho |
|---|---|---|---|
| A1 | Importação de memorandos/PDF na Direta | **BLOCKED** | Ingestão é exclusiva da Licitação (sessões vinculadas a `procurementProcesses`); `importDFD` da Direta devolve `NOT_IMPLEMENTED`. |
| A2 | Reaproveitamento de documentos entre domínios | **PARTIAL** | Direta já reutiliza o motor documental compartilhado e `price_research` (com `processId = workspaceId`). |
| A3 | DFD/ETP/TR na Direta | **BLOCKED** | Requer sujeito de contratação comum. |
| A4 | Itens Inteligentes independentes da pesquisa | **PARTIAL** | Itens da contratação (canônicos) já existem na Licitação; na Direta não. |
| A5 | Núcleo de itens compartilhado | **BLOCKED** | Ver desenho abaixo. |

**Motivo do bloqueio (risco, não esforço):** `price_research`/itens usam `processId` como string sem discriminador de
domínio; workspaces da Direta e processos licitatórios compartilham o mesmo namespace de ids → colisão possível e
vazamento lógico entre domínios. Unificar sem um discriminador exige migration e backfill em tabelas com dados reais.
**Desenho proposto (próximo ciclo):** `resolveContractingSubject({organizationId, kind: "licitacao"|"direta", id})`
como única porta de resolução; coluna `subject_kind` (migration aditiva, default `licitacao`, backfill a partir de
`direct_procurement_workspaces`); ingestão, itens canônicos e DFD/ETP/TR passam a aceitar o sujeito tipado. Nenhum
núcleo paralelo para a Direta.

## 13. Matriz dos achados de homologação

| Achado | Frente | Classificação | Implementação / evidência |
|---|---|---|---|
| Proposta de descrição truncada / JSON cru ("```json { \"conteúdo\"…", "### CONTEÚDO") | D | IMPLEMENTED_AND_TESTED | `itemDescriptionProposalContract.ts` (schema `descricao`/`pendencias`; rejeita truncado, `max_tokens`, JSON aberto, rótulos, frase incompleta, encolhimento); builder não pede mais "SAÍDA ESTRUTURADA (conteúdo, reasoning…)" quando há schema; teto 512→1536 + 1 retry 3072 só em `max_tokens`; UI mostra motivo + "Tentar novamente". `p14-item-intelligence-quality.test.ts` usa as 4 saídas reais da homologação. |
| Mouse recebendo processador/memória/tela | D | IMPLEMENTED_AND_TESTED | Categorias por produto (notebook, monitor, impressora, periférico, nobreak, limpeza, utensílio, papel, serviço comum). |
| Separar atributos existentes / sugeridos / pendentes | D | PARTIAL | `presentAttributes` ("Já informado na descrição") + pendências da IA; "restritivos" e "confirmados" seguem nos achados existentes (`reviewImprovedDescription`). |
| Qualidade cognitiva com provedor real | D | NOT_VERIFIED | Sem autorização de chamada paga. |
| INT-019 quantidade prevista | E.1 | IMPLEMENTED_AND_TESTED | `listItems` lê `items.<id>.plannedQuantity` do Contexto Canônico (tenant-scoped); conflito ⇒ null; UI: "—" com dica; cotada só com rótulo "(cotada)". |
| INT-030 / GOV-061 aprovação técnica × financeira | E.2 | IMPLEMENTED_AND_TESTED | Atualização de fonte **não** revoga aprovação técnica (só reabre rejeição); `approvedBy` preservado; evento: "aprovação técnica preservada; nova base de preços confirmada por esta ação". CAS/token/idempotência intactos. |
| INT-031..035 comparativo (R$ 0,00, variação inexistente, fictícias) | E.3 | IMPLEMENTED_AND_TESTED | `averageCents: null` sem cotação com preço; delta "não se aplica"; contagem de fictícias e média "demonstrativa — não é referência". |
| INT-029 histórico de importações | E.4 | IMPLEMENTED_AND_TESTED | "Importações por texto" no histórico (reuso de `loadProcess`), invalidação de queries após importar. |
| CATMAT preservado, sem sincronização remota | E.5 | ALREADY_SATISFIED | Nenhuma alteração; smokes CATMAT passam. |
| Art. 25 repetido em todas as seções | F | IMPLEMENTED_AND_TESTED | `editalSectionNormativeBasis.ts` (dispositivo específico por seção) no prompt; "fundamentado" exige pertinência (`generic_only` ⇒ limitação). |
| Critério de julgamento livre | G | IMPLEMENTED_AND_TESTED | Select controlado por modalidade (UI) **e recusa no servidor** de critério incompatível (BAD_REQUEST, zero efeitos). |
| Contradição do regime de execução | G | IMPLEMENTED_AND_TESTED | `executionRegimeState`: bens ⇒ "não se aplica"; serviço/obra sem regime ⇒ `[REVISAR]` + `missing`. |
| Forma de adjudicação estruturada | G | BACKLOG | Sem coluna própria; exigiria migration. Valor digitado no regime continua reconhecido como forma de adjudicação. |
| EDT-001..027 (parâmetros/estrutura do Edital) | G/B | PARTIAL | Cobertos pelo modelo institucional quando ativo; no legado, os itens acima. |
| INT-036/037, EDT-007 contagens | H | IMPLEMENTED_AND_TESTED | "N Item(ns) da contratação na minuta · M com Item Inteligente aprovado". |
| R$ 44.700 demonstrativo nunca estimativa oficial | H | IMPLEMENTED_AND_TESTED | Média com fonte fictícia rotulada "DEMONSTRATIVA, não constitui referência"; política M8 preservada. |
| Painel do Item 600–800 px | I | IMPLEMENTED_AND_TESTED | `sm:max-w-xl` (576 px) / `lg:max-w-3xl` (768 px). |
| Visualização documental mais larga | I | IMPLEMENTED_AND_TESTED | Workspaces `xl:max-w-5xl`; prévia `max-h-[70vh]`. |
| Pendências agrupadas | I | BACKLOG | — |
| DOCX/PDF e anexos | J | IMPLEMENTED_AND_TESTED | §11. |
| GOV-064/065 emissão independente de `[REVISAR]` | GOV | ALREADY_SATISFIED | `emissionPreconditions.ts:35-51`: o bloqueio vem de contagem persistida, não do texto; remover o marcador não libera emissão (testes m8/r9-SEM-057). |
| Fallback silencioso do Edital | B | IMPLEMENTED_AND_TESTED | §7. |
| Ativação do modelo completo por organização | B/C | BLOCKED | Exige flag/binding remotos (não autorizados). |

## 14. Arquivos alterados e justificativas

**Novos:** `server/domain/itemDescriptionProposalContract.ts` (contrato de saída D); `server/domain/authoring/editalSectionNormativeBasis.ts` (F); testes `p14-item-intelligence-quality`, `p14-edital-normative-pertinence`, `p14-edital-bll-composition`; este relatório.

**Servidor:** `contractItemIntelligenceService.ts` (schema, orçamento, retry com correlationId próprio, rejeição legível); `cognitive/promptBuilders.ts` + `aiExecutionEngine.ts` (hint coerente com schema); `_core/ai/mockProvider.ts` (mock neutro rotulado); `domain/contractItemIntelligence.ts` (categorias); `routers/procurementProcessRouter.ts` (quantidade prevista); `domain/itemSourceUpdate.ts` + `itemMaterializationService.ts` (E.2/E.3); `authoring/authoringContext.ts` + `procurementProcessService.ts` (contagens; recusa de critério incompatível); `authoring/editalContext.ts` + `domain/authoring/substantiveDraftingPolicy.ts` + `authoring/structuredAuthoringService.ts` (F/G); `shared/editalParameterSemantics.ts` (natureza do objeto, regime, critérios).

**Cliente:** `ItemSpecificationBlock`, `ItemIntelligenceWorkspace`, `ProcurementItemPanel`, `itemIntelligenceView`, `ItemSourceUpdateConfirm`, `itemSourceUpdateView`, `IngestionSessionHistory`, `PesquisaPrecosWorkspace`, `authoringSourcesView`, `AuthoringSourcesSummary`, `EditalWorkspace`, `regenerationGuard`, `EditalTemplateBridgeCard`, `lib/editalTemplateBridge`, `DraftEditor`, workspaces DFD/ETP/TR, `pages/ProcessoLicitatorio`.

**Testes antigos atualizados deliberadamente (contrato mudou por decisão do prompt):** `r9-sem052-source-update-token`, `r9-sem052-054-item-source-gate-mysql-smoke`, `p0-pilot-hardening-mysql-smoke` (aprovação técnica preservada), `itemSourceUpdateView.test`, `ItemApprovalGate.render.test`, `editalTemplateBridge.test` (fallback anunciado), `pr09-r5-edital-institutional-parameters-domain`, `pr09-regeneration-human-state(.mysql-smoke)` (regime por natureza do objeto; "técnica e preço" não é admitido em pregão). As asserções de token, stale, replay, idempotência e zero efeitos foram mantidas.

## 15. Migrations

Nenhuma. Todas as mudanças usam colunas e ledgers existentes.

**Dependência (correção da CI):** o gate "Auditoria de Dependências" falhou no PR por um advisory publicado em
04/12/2026 (`GHSA-w3gc-668g-rf8f`, cross-spawn `<7.1.1`, injeção de comando no Windows; transitivo via
`archiver → glob → foreground-child`). Corrigido pela **dependência** (override existente `7.1.0 → 7.1.1`, primeira
versão corrigida), **sem** ampliar `security/audit-baseline.json`. `scripts/audit-gate.mjs` local: 14/14, OK.

## 16. Segurança, tenant, RBAC e governança

- `listItems`: `resolveProcurementContext` com `organizationId` do contexto; falha ⇒ null + `log.warn` (sem vazamento).
- `applyItemSourceUpdate`: lock de linha, token CAS (inclui status), replay idempotente e RBAC `operator` intactos.
- Ledger: o evento não afirma conferência humana inexistente; o ator humano que confirma fica registrado.
- Saída de IA inválida nunca é persistida nem apresentada como proposta; custo limitado a 1 retry.
- Nenhuma escrita remota, flag, binding, secret, SQL remoto ou organização real. Fixtures 100% sintéticas.
- Nenhuma confirmação humana simulada; nenhum `[REVISAR]` substituído.

## 17. Testes efetivamente executados no HEAD final

Ver addendum de gates no fim deste documento (preenchido após a execução no estado final).

## 18. Auditoria independente e correções

Auditor somente leitura (subagente distinto do integrador) sobre o diff completo. Achados:

| Sev. | Achado | Ação |
|---|---|---|
| P1 | Retry da proposta reutilizava o `correlationId` ⇒ mesmo `executionId`; a proveniência da 2ª tentativa era descartada (`onDuplicateKeyUpdate` no-op) e o ledger apontava para a resposta truncada. | **Corrigido**: correlationId derivado `…:retryN` (coluna 64). |
| P1 | Critério incompatível com a modalidade só era barrado na UI. | **Corrigido**: recusa no servidor (BAD_REQUEST, zero efeitos, sem IA) + testes unit e MySQL. |
| P2 | Docstrings desatualizadas (revogação da aprovação). | Corrigido. |
| P2 | Falha de leitura da quantidade prevista sem log. | Corrigido (`planned_quantity_context_unavailable`). |
| P2 | Opção duplicada no seletor por diferença de maiúsculas. | Corrigido (`judgmentCriterionOptions`, testado). |
| P2 | Aviso FEATURE_OFF atribuía a habilitação à administração do órgão (mistura plataforma × tenant). | Corrigido (texto neutro). |
| P2 | Contagem "sem aprovação" subtrai entidades distintas (Itens da contratação × Itens Inteligentes). | BACKLOG (limitado por `Math.max(0,…)`). |
| P2 | `balanced()` recusa listas "a) …, b) …". | BACKLOG (recusa a mais, nunca aceite indevido). |

Sem P0. Nova auditoria não foi necessária (correções não tocaram contrato de segurança além do reforço de validação).

## 19. Branch, SHA, PR e CI

Ver addendum de gates.

## 20. Limitações e riscos residuais

- Qualidade cognitiva real (Gemini/Claude/OpenAI) **NOT_VERIFIED**.
- O modelo BLL completo só chega ao servidor público quando a organização tiver a flag e o binding — ato remoto/
  institucional fora desta missão; até lá o Edital resumido continua, agora **anunciado**.
- Frente A estruturalmente bloqueada (§12).
- Verificação visual foi do agente (miniaturas), não E2E visual humano.
- Mudança de contrato E.2: aprovações técnicas existentes não serão mais reabertas por nova base de preços; a pessoa que aplica a atualização confirma a base de preços.

## 21. Roteiro de re-homologação humana (staging, tenant sintético identificado)

1. Licitação 004/2026 (notebook 10, monitor 15, mouse 30): abrir o Painel do Item no desktop (largura ~768 px);
   pedir "Proposta de descrição" para cada item — conferir que nunca aparece JSON/rótulo cru e que o mouse não recebe
   processador/tela; quantidade exibida = prevista.
2. Alterar cotações de um item aprovado → aplicar atualização: o item permanece aprovado; texto do evento e da
   confirmação; com fonte fictícia, média rotulada como demonstrativa.
3. Edital: escolher modalidade pregão — só "menor preço"/"maior desconto"; objeto de bens ⇒ regime "não se aplica".
   Conferir o aviso de "modelo resumido (14 seções)" quando a organização não tiver modelo institucional.
4. Em organização sintética com modelo BLL habilitado e vinculado (ato da própria organização), gerar o Edital e
   conferir DOCX/PDF (≈28 p., anexos).
5. Dispensa 002/2026 e inexigibilidade 003/2026: regressão dos fluxos do Prompt 13 (sem novas capacidades — §12).
6. Cada etapa que exija decisão permanece com pessoa real (`BLOCKED_HUMAN_REVIEW` até lá).

## 22. Próximo incremento de maior valor comercial

**Sujeito de contratação tipado (`resolveContractingSubject` + `subject_kind`)**, destravando de uma vez ingestão de
memorandos/PDF, Itens Inteligentes canônicos e DFD/ETP/TR na Contratação Direta sobre o mesmo núcleo da Licitação
(§12) — hoje o maior gap percebido pelo servidor público entre os dois domínios.

---

## Addendum — gates no estado final (§17 e §19)

Executados na árvore final da branch (após as correções da auditoria), em MySQL 8 local **descartável** (container
efêmero, banco `licigov`, organizações sintéticas criadas pelos próprios testes):

| Gate | Resultado |
|---|---|
| `pnpm check` (tsc --noEmit) | PASS |
| `eslint --max-warnings 0` nos arquivos alterados/novos | PASS |
| `pnpm build` (vite + esbuild) | PASS |
| Vitest unit + client + shared | 260 arquivos, 3.303 testes PASS (8 skipped) |
| Vitest suíte completa (server + client + shared, MySQL real) | 638 arquivos; 10.339 PASS; 7 falhas iniciais → todas tratadas: 5 eram mock de teste sem `loadProcess` (corrigido); 2 smokes (`p0-pilot-foundation`, `pr16-required-document-evidence`) falharam só por concorrência no banco compartilhado da execução paralela e passam isolados e em conjunto (5 arquivos, 64 testes) |
| Smokes MySQL dirigidos (itens, ingestão, edital, autoria, r9, CATMAT, tenant) | 38 arquivos / 331 testes PASS; edital/regime/critério 23 arquivos / 306 testes PASS após atualização deliberada de contratos |
| Composição BLL + DOCX/PDF (Cenário D) | PASS (28 páginas) |

Branch `feat/hom-cognitive-documental-excellence`, base `staging@7b9b1be`. SHA do HEAD, número do PR e resultado da CI
estão registrados no próprio PR (o relatório é versionado no mesmo commit e não pode conter o seu próprio SHA).
Merge **não** realizado (fora da autorização).
