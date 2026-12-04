# PROMPT 11: evolução do Processo Licitatório pós-homologação humana (relatório consolidado)

> Dossiê versionado da entrega (Prompt 11 + 11.1). Evidências de agente são `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`: nenhum teste aqui substitui a re-homologação humana.

**Classificação final: LOCAL_EVOLUTION_READY.** As 19 evidências exigidas pelo critério de aceite estão na matriz D; os itens não comprovados estão marcados NOT_VERIFIED.

Não é STAGING_READY nem PRODUCTION_READY: a integração remota não foi feita e depende de autorização específica.

---

## A. Baseline, branch, worktree e HEAD inicial

| Item | Valor verificado |
|---|---|
| Repositório | `LeandroCardoso-cmyk/licigov-pro` |
| `origin/staging` | `e674f2ede656da1e86ab99f8880bb5c7c5eeafe4` (#359), igual à baseline histórica |
| `origin/main` | `559ab3e8dca3ec3ea69971e9425faafbfa0c8cb4`, igual à baseline histórica |
| Working tree inicial | limpo |
| Branch | `feat/hom-processo-licitatorio-evolution`, criada a partir de `e674f2e` |
| Worktree isolada | `/home/user/licigov-hom`. O checkout principal ficou intocado. |
| Banco de teste | MySQL 8.0.46 local e descartável (`127.0.0.1:3307`), dentro do container da sessão |
| Organizações de teste | Somente sintéticas (99xxxx). Organizações 1, 2 e 3 não foram tocadas. |
| Graphify | 0.9.32 via `tools/graphify/run.sh`. Consultado antes das alterações; o hook de pre-commit atualizou o grafo a cada commit e `graphify-out/.graphify_root` foi restaurado. |

## B. Causas identificadas, reutilização e decisões técnicas

| Achado | Causa comprovada no código | Decisão |
|---|---|---|
| **INT-001** | O núcleo de itens só andava num sentido: Pesquisa → `intelligent_items` → candidatos → `procurement_items`. Item cadastrado à mão nunca gerava Item Inteligente. `ItemIntelligenceWorkspace` lia só `intelligent_items` e o texto fixo pedia "Importe uma pesquisa". | **Reutilizar** a tabela `intelligent_items` e o vínculo `procurement_item_source_links (price_research)`, sem segundo núcleo e sem migration. Cada Item da contratação ativo ganha um Item Inteligente derivado, com id determinístico por tenant + processo + item. O id não é o v2 de propósito: a materialização da Pesquisa já reconcilia esse item como "legado único" (`resolveIdentity`), e o preço posterior entra no mesmo item. |
| **INT-008** | A API oficial (`descricaoItem`) só casa a descrição completa e exata; isso estava documentado no código (smoke de 16/10/2026). Não existe índice CATMAT; só CATSER tem índice. | **Estender** o caminho já usado no CATSER: índice sincronizado → verificação por código na fonte. Sem índice, nada é inventado e a UI orienta "Verificar código". A sincronização global do catálogo **não** foi executada (sem autorização). |
| **RBAC (UX-033..036, 118..125)** | O backend do fluxo canônico já exigia operator/manager. A UI não usava o `useOrgRole` existente. Brecha real no backend: `aiAssistantRouter` e `draftingRouter` em `tenantProcedure`, o que deixava o viewer acionar o provedor de IA e gravar log. | Piso `operator` nesses routers. `processPermissions`/`useProcessPermissions` espelham os pisos do backend. |
| **DOC-001** | `footerText` era salvo e entrava no fingerprint da identidade, mas `InstitutionalMeta` não o carregava e `footerText(meta)` nunca o lia. | Correção no motor compartilhado: versão emitida usa o snapshot congelado; minuta usa a identidade vigente. |
| **DOC-008** | Linha "Memória de cálculo" colada à tabela GFM virava linha da tabela. Com lotes, a tela numerava por `items.indexOf` enquanto os documentos usavam lote → ordinal. | Linha em branco no DFD. Numeração oficial única na tela de itens e nos Itens Inteligentes. |
| **HOM-08-A** | O DFD citava "art. 12, § 1º", que trata da divulgação do PCA. | Passa a citar art. 12, VII, e art. 18, com ressalva de regulamento do próprio órgão/ente (sem presumir regulamento federal). |
| **GOV-003/004** | No Edital, "Fundamentado" valia para o documento inteiro se houvesse qualquer evidência recuperada. | Seção só é fundamentada com referência validada; caso contrário, estado parcial com as seções listadas. A tela passa a mostrar as lacunas. |
| **GOV-005 / IA-014** | O TR entra no prompt do Edital como trecho de texto, sem o status de confirmação de cada campo. | Política única de redação: "sugestão reaproveitada não vira fato; local de entrega só se confirmado". |
| **GOV-006** | `executionRegime` é texto livre; o prompt chamava o campo de "Regime de contratação/execução"; regime vazio virava lacuna. | Semântica compartilhada em `shared/editalParameterSemantics.ts`: "por item/lote/global" é forma de adjudicação. Regime vazio não é lacuna para bens. Aviso na tela. Nenhum dado persistido foi renomeado. |
| **GOV-012** | Depois de gerar ETP/TR/Edital, `officialSummary` (bloqueios de emissão) não era invalidado. | Invalidado nos três workspaces. |
| **IA-001..019** | Prompts mandavam marcar `[REVISAR]` em tudo que faltasse, inclusive regra legal conhecida. | Política `substantiveDraftingPolicy` com cinco naturezas de informação: norma, fato, padrão institucional, recomendação e decisão pendente. Profundidade definida por documento. Mesmo motor e mesmo Kernel; modelo de IA inalterado. |

## C. Implementação por frente

| Frente | Entregas |
|---|---|
| **B: Itens** | `contractItemIntelligenceService` (preparação idempotente e concorrente, vínculo único, proposta de descrição pela IA via Cognitive Kernel). `contractItemIntelligence` (id derivado, analisador técnico determinístico com 11 categorias, termos vagos, indícios de restrição — art. 41, I —, requisitos proporcionais sugeridos e guarda da proposta). Rotas `prepareItemsForAnalysis`, `proposeItemDescription`, `getItemSpecificationAnalysis`. Preparação automática para operador. "Sem cotações" no lugar de R$ 0,00. Bloco "Especificação técnica" com comparação original × proposta e aplicação só pela edição governada (CAS). Fallback CATMAT. |
| **A: Normativo** | HOM-08-A, GOV-003/004, GOV-005, GOV-006, GOV-007 (adjudicação e homologação pela autoridade superior após os recursos, art. 71, IV), GOV-008 (reajuste obrigatório com data-base, art. 25, § 7º), GOV-009 (jurisprudência por jurisdição; nunca TCE de outra UF como vinculante), GOV-012. |
| **C: IA** | Política substantiva no prompt de ETP/TR/Edital. Justificativa do DFD mais desenvolvida (finalidade, continuidade e interesse público em linguagem condicional), mantendo a proibição de fatos inventados. |
| **D: Documentos** | Rodapé institucional. Tabela do DFD. Título repetido não reimpresso (só quando não acrescenta informação). Advertência idêntica uma única vez. NFC antes de renderizar. Edital com seções numeradas. |
| **E: RBAC** | Backend: aiAssistant e drafting com piso operator. UI somente leitura em Home, Novo processo, DFD, ETP, TR, DraftEditor, Edital, Emissão (manager+), Itens da contratação, Pesquisa, Itens Inteligentes e painel do item. Exportação preservada. |
| **F: Produtividade / Visão Geral** | Painel "Situação operacional": minutas em sequência, progresso separado da etapa formal, estimativa válida/parcial/indisponível, itens aprovados, CATMAT pendente e próxima ação fundamentada. |

## D. Matriz dos achados tratados

| ID | Classificação | Evidência |
|---|---|---|
| INT-001 | Implementado | Smoke MySQL `p11-int001-…` (10 cenários) |
| INT-002..007, 009..017 (especificação, sinônimos, divergências, sincronização) | Corrigido por causa compartilhada (análise técnica, identidade e vínculo). A descoberta semântica por sinônimos está **pendente de investigação** (P2). | `p11-contract-item-intelligence.test.ts` |
| INT-008 | Limitação comprovada e tratada; fallback implementado. **BLOCKED** para descoberta real: falta o índice CATMAT (sincronização não autorizada) e a API não foi acessível neste ambiente. | Teste MySQL "PROMPT 11 / INT-008" |
| HOM-08-A, GOV-003, 004, 005, 006, 007, 008, 009, 012 | Implementado (008 e 007 por política de prompt e contexto) | `p11-substantive-drafting-policy`, `p11-document-engine-quality`, testes pr09/p0 atualizados |
| GOV-010 | Implementado na Visão Geral (progresso operacional separado da etapa registrada) | `p11-process-overview-view.test.ts` |
| GOV-011, UX-033..036, 098, 118..125 | Implementado | Smoke (viewer FORBIDDEN em IA, prepare, propose e approve) + `p11-item-intelligence-view.test.ts` |
| GOV-013 (processos iniciados em etapas posteriores) | Pendente de investigação | Nenhum controle de emissão alterado |
| DOC-001, DOC-008, títulos, advertências, numeração do Edital, acentuação | Implementado | `p11-document-engine-quality.test.ts` (texto de PDF via pdf-parse e XML do DOCX) |
| DOC-002..007, 009..013 restantes (quebras e páginas finais vazias, colunas, metadados técnicos) | Parcialmente atendidos pelo F3/F3.1 anterior. Revalidação visual: NOT_VERIFIED. | — |
| IA-001..019 | Implementado como mecanismo. Avaliação substantiva real: NOT_VERIFIED (sem provedor real autorizado neste ambiente). | ver seção I |
| IA-020 e UX-037..117 (produtividade: colagem em massa, edição rápida, planilha) | P2 para o backlog, exceto a Visão Geral e a numeração | — |
| Demais IDs sem descrição disponível | Não alegados | — |

## E. Antes × depois

| Tema | Antes | Depois |
|---|---|---|
| Itens Inteligentes | Com 6 itens manuais, a aba ficava vazia ("Importe uma pesquisa de preços primeiro"). | Os 6 aparecem na ordem oficial, com análise técnica, "Sem cotações — análise financeira indisponível" e CATMAT disponível. A Pesquisa posterior entra no mesmo item. |
| Visualizador | Via botões de criar, editar, IA, itens, lotes, rejeitar e gerar Edital. | Vê aviso único de somente leitura; consulta e exportação disponíveis. |
| Rodapé | Salvo, mas ausente. | Presente em todas as páginas DOCX/PDF. |
| DFD | "Memória de cálculo" dentro da tabela; título duplicado; "art. 12, § 1º". | Corrigido. |
| Edital | "Fundamentado" genérico; seções sem número; "regime de execução por item". | Fundamentação por seção, seções numeradas, separação de parâmetros. |

## F. Testes e gates no HEAD final `70448d4e73af930bf5e05bfa9b311d88228fa5cf`

| Gate | Resultado |
|---|---|
| `pnpm check` (tsc) | **exit 0** |
| ESLint `--max-warnings 0` nos .ts/.tsx alterados (mesma regra do `lint-changed` da CI) | **exit 0** |
| `pnpm build` | **exit 0** |
| Vitest, suíte completa, com `DATABASE_URL` do MySQL isolado (inclui todos os smokes MySQL) | **646 arquivos aprovados, 1 pulado; 10.325 testes aprovados, 13 pulados; 0 falhas** |
| Novo smoke `p11-int001-items-without-price-research-mysql-smoke` | Registrado no `ci.yml` (job mysql-smoke) |
| CI remota | Não executada (sem push) |

## G. Auditoria independente

Feita por um subagente somente leitura sobre o delta. Parecer: **APTO COM RESSALVAS, sem P0.**

**Os cinco P1 apontados, todos no INT-001, foram corrigidos no commit `70448d4` e cobertos por testes:**

1. Pesquisa com descrição divergente deixava o derivado pendente para sempre. Agora o derivado sem decisão sai da listagem quando um Item Inteligente da Pesquisa é vinculado ao mesmo Item da contratação.
2. O mesmo material em dois lotes travava a Pesquisa com `review_required`. Agora derivados sem cotação nunca travam a Pesquisa; o item da Pesquisa é criado como antes.
3. Cada edição de descrição criava um vínculo novo. Agora há vínculo único por item.
4. O refresh reescrevia a descrição de item com CATMAT já decidido. Agora há guarda pelo ledger `catmat_decisions` e por `suggestedCatmat`.
5. A proposta comparava com o texto errado. Agora usa a descrição vigente do Item da contratação, e `[definir: …]` é recusado também no servidor.

**P2 corrigido:** contagem de pendentes inflada no digest das fontes, que poderia marcar rascunhos legados como "fonte alterada". Também corrigida a quantidade "0" exibida.

**Regressão encontrada pelos testes e corrigida antes da auditoria:** a remoção de título repetido apagava "Termo Aditivo nº 3". A regra foi restringida e a jornada J5 de contratos legados voltou a passar.

**P2 que ficaram no backlog:**
- dedup e título também na reexportação de versão emitida (puramente visual; conteúdo e hash intactos);
- fallback de rodapé vigente sem chamador hoje;
- Pesquisa oculta por completo para o Visualizador;
- latência do fallback CATMAT (até 5 verificações por código);
- risco de prazo legal mal redigido pela IA (mitigado pela revisão humana obrigatória).

## H. Segurança, RBAC, tenant, proveniência e integridade

- `organizationId` vem sempre do contexto, e o id derivado contém tenant e processo. Testado: outro tenant recebe lista vazia ou NOT_FOUND.
- Novas mutations têm piso operator; a emissão continua manager com membership real. Ocultar botões é só experiência; o backend continua autoritativo.
- Idempotência por inserts com PK/UNIQUE e no-op, testada inclusive com chamadas concorrentes. Transações com retry de deadlock.
- Nenhum preço é criado. O contexto canônico exige cotação aprovada com valor. A suspensão de preço fictício está intacta.
- A IA não grava nada: a proposta só vira fato por clique humano na edição governada (CAS e auditoria do item).
- Documentos emitidos continuam imutáveis. O rodapé da reexportação usa o snapshot da emissão; `sourceContentHash` e `replayHash` não mudam.
- Ledger CATMAT preservado: nenhuma decisão automática (teste confirma 0 linhas em `catmat_decisions`).

## I. Qualidade documental e cognitiva (mecanismo × substância)

| Tipo de evidência | Status |
|---|---|
| **Mecanismo** (testado) | Prompts contêm a política de cinco naturezas e a profundidade por documento, em cenários de três naturezas: material de consumo, serviço contínuo e TI. Renderização DOCX/PDF verificada por extração de texto. Proposta de descrição exercitada com o provedor de teste (MockAIProvider). |
| **Substância real** | **NOT_VERIFIED.** Não houve provedor de IA real autorizado nem chave neste ambiente. A melhoria de profundidade precisa ser avaliada na re-homologação humana (roteiro M). Nenhuma evidência gerada aqui é revisão humana: classificação `MECHANISM_ONLY`. |
| **Visual** | Não houve E2E visual em navegador. Os testes de UI são de renderização estática. |

## J. Arquivos, migrations e impactos

- **Tamanho:** 67 arquivos alterados fora do `graphify-out` (+2.186 / −135).
- **Novos (servidor):** `server/domain/contractItemIntelligence.ts`, `server/domain/authoring/substantiveDraftingPolicy.ts`, `shared/editalParameterSemantics.ts`, `server/services/contractItemIntelligenceService.ts`.
- **Novos (cliente):** `ItemSpecificationBlock.tsx`, `ReadOnlyNotice.tsx`, `itemIntelligenceView.ts`, `itemSpecificationView.ts`, `processOverviewView.ts`, `useProcessPermissions.ts`.
- **Testes novos:** 4 arquivos de teste P11 no servidor (unitários e smoke) e 2 no cliente.
- **Alterados no núcleo:** `procurementProcessRouter`, `procurementItemsRouter`, `aiAssistantRouter`, `draftingRouter`, `itemMaterializationService`, `itemCatalogClassificationService`, `procurementItemsService`, `procurement` (domain), `documentConverter`, `documentExportService`, `officialDocumentExportAdapter`, `structuredAuthoringService`, `editalContext`, `authoringContext`, `dfdJustificationAuthoring`, `dfdPrefill` e `generatedDocument`.
- **Alterados na interface:** workspaces do processo.
- **Testes de contrato atualizados:** 11 (mocks de papel e textos normativos novos).
- **Migrations:** nenhuma.
- **Consumidores compartilhados testados:** contratos, aditivos, parecer e contratação direta, pela suíte completa, incluindo a jornada J5.

## K. Commits, branch e working tree

- **Commits:** `d99eec9` → `d92bfa5` → `8e066bb` → `70448d4` (HEAD dos gates locais), mais o commit deste dossiê (Prompt 11.1, só documentação).
- **Branch:** `feat/hom-processo-licitatorio-evolution`, publicada no GitHub no Prompt 11.1 (push normal, sem force). Os 4 commits foram confirmados no remoto (`compare staging...branch`: ahead 4, behind 0).
- **Working tree:** limpo.

## L. Pendências e riscos residuais

- INT-008: descoberta real por palavra-chave depende de índice CATMAT; a sincronização global precisa de autorização.
- Avaliação substantiva da IA com provedor real e E2E visual: não verificados.
- Pesquisa com descrição muito diferente ainda gera um Item Inteligente separado até a pessoa vincular o candidato. Isso é o mesmo comportamento de antes; não há fusão automática por similaridade, por decisão do produto.
- Backlog P2: colagem e inclusão em massa de itens, edição tabular, exportação de planilha; descoberta por sinônimos; GOV-013; P2 da auditoria (seção G).

## M. Roteiro de re-homologação humana (organização sintética 3, processo novo, não o 001/2026)

1. **Operador:** criar processo e cadastrar 6 itens à mão. Abrir **Itens Inteligentes**: os 6 aparecem sem Pesquisa, na ordem, com "Sem cotações" e selo de especificação.
2. Abrir um item genérico (ex.: "Grampeador"). Conferir os pontos de atenção. Clicar em "Propor descrição aprimorada (IA)", comparar, editar, completar os `[definir]` e aplicar. A descrição muda em Itens da contratação.
3. CATMAT: "Buscar no CATMAT" com termo curto (deve vir a orientação clara); "Verificar código" 226606; confirmar manualmente.
4. Importar a Pesquisa (cotações reais ou fictícias declaradas) com a mesma descrição de um item: as cotações entram no mesmo item, sem duplicar. Aprovar. Com fictícia, o preço continua suspenso.
5. Criar dois lotes e conferir que a numeração da tela é igual à do DFD.
6. Configurar o rodapé em Configurações de documentos, exportar DFD/TR/Edital (PDF e DOCX) e conferir rodapé, tabela, título único e citação do art. 12, VII.
7. Gerar ETP, TR e Edital e avaliar a substância (alternativas, recebimento, prazos legais, reajuste, adjudicação e homologação, separação de parâmetros). Digitar "por item" no regime de execução e ver o aviso. Os bloqueios de emissão atualizam sem recarregar.
8. Visão Geral: situação operacional, estimativa indisponível ou parcial (nunca R$ 0,00) e próxima ação.
9. **Visualizador:** percorrer todas as abas (sem botões de autoria, aviso de somente leitura) e exportar o Edital em PDF.

## N. Confirmação de não alteração

- `staging` permanece em `e674f2e…` e `main` em `559ab3e…` (verificado por `git ls-remote` no Prompt 11.1).
- Prompt 11: nenhum push. Prompt 11.1: somente push da branch própria e abertura de PR para staging (autorizados). Sem merge.
- Nenhum deploy, migration remota, alteração de secrets/flags/bindings, sincronização CATMAT/CATSER, nem escrita nas organizações 1, 2 ou 3.
- Nenhuma emissão, aprovação jurídica ou publicação institucional.

## O. Próximo incremento de maior valor comercial

**Inclusão em massa de itens por colagem de planilha**, aproveitando o leitor de colagem já existente na Pesquisa de Preços. Cada linha colada viraria Item da contratação, com análise técnica imediata e sem duplicidade, porque o núcleo e o vínculo do INT-001 já estão prontos. É o maior ganho de tempo direto para o servidor na abertura de um processo real.

---

## P. Registro complementar de segurança: brecha preexistente de RBAC na IA legada

| Campo | Registro |
|---|---|
| Rotas afetadas | `aiAssistant.suggestModality`, `suggestRisks`, `suggestClauses`, `suggestTechnicalRequirements`, `suggestLegalBasis`, `improveText` (`server/routers/aiAssistantRouter.ts`); `drafting.generateDraft`, `recommendClauses`, `compareClauses`, `inspectReasoning` (`server/routers/draftingRouter.ts`). |
| Permissão anterior | `tenantProcedure`: qualquer membro ativo do órgão, **inclusive Visualizador (viewer)**. Tenant resolvido no servidor, sem acesso entre órgãos. |
| Permissão corrigida | `orgRoleProcedure("operator")`: viewer recebe FORBIDDEN antes de qualquer leitura, chamada ao provedor ou escrita (recusa registrada como `rbac/org_role_denied`). |
| Efeitos possíveis (`aiAssistant`) | O Visualizador podia disparar execuções do Cognitive Kernel no **provedor de IA real** (Gemini por padrão): **custo e consumo de cota** atribuídos ao órgão, e gravação de **registros de atividade** (`createActivityLogForOrganization`) em nome dele, poluindo a trilha. O texto devolvido era só sugestão, não persistida em documento. O contexto enviado (DFD/ETP/TR do próprio órgão) já era legível pelo viewer, então **não houve exposição de dados a quem não podia lê-los** nem acesso entre órgãos. |
| Efeitos possíveis (`drafting`) | Motor determinístico **sem provedor de IA e sem banco**: grava histórico **em memória do processo** por órgão e traces de observabilidade. Sem custo de provedor. Nenhum cliente da interface chamava essas rotas. |
| Mutações associadas | Sim, limitadas: log de atividade (`aiAssistant`) e histórico em memória e traces (`drafting`). Nenhuma escrita em documento, item, processo ou ledger institucional. |
| Uso pela interface | `aiAssistant`: só a página legada `ProcessDetails` (`AiAssistantPanel`), fora do workspace canônico. `drafting`: nenhum. |
| Severidade original | **Classe P0 (autorização) pela taxonomia do projeto**: falha do piso de papel em operação de escrita e custo, preexistente. **Impacto prático limitado**: sem vazamento entre órgãos, sem alteração documental, sem escalada para emissão ou aprovação. A ausência de P0 *residual* no delta não apaga essa falha *preexistente*, que foi corrigida. |
| Testes de regressão | Smoke MySQL `p11-int001-…` cenário 7 (viewer FORBIDDEN em `aiAssistant.suggestModality`, `aiAssistant.improveText`, `drafting.generateDraft`). `rc-sec-pr-a-tenant-freeze.test.ts` passou a aceitar `orgRoleProcedure`/`institutionalProcedure` como forma estrita de `tenantProcedure`. |
| Estado no HEAD | Corrigido desde `d92bfa5`, presente no HEAD do PR. |
| Fora do escopo, registrado | `itemTrRouter`/`trCompositionRouter` (`experimentalProtectedProcedure`, sem tenant nem papel) e `exportRouter`/`structuredExportRouter` (`experimentalTenantProcedure`) ficam atrás do `experimentalApiGate`, **desligado por padrão**. Viram risco se o gate for ligado: recomenda-se piso de papel antes de habilitá-los. |

## Q. Fronteira de integração com o Prompt 12 (`fix/cognitive-evidence-integrity`)

A branch do Prompt 12 **não existia no remoto** no momento do registro, então a comparação é por contrato e arquivo. Nenhum merge, cherry-pick ou rebase foi feito.

| Área tocada pelo Prompt 11 | Arquivo/contrato | Risco de sobreposição com integridade cognitiva / recuperação institucional |
|---|---|---|
| Grounding do Edital por seção (GOV-003/004) | `server/services/authoring/structuredAuthoringService.ts` (`generateEditalAuthoring`: `grounded` exige `refs.size > 0`; `groundingState` parcial com seções listadas) | **Alto.** Mesmo ponto de cálculo de evidência e fundamentação. Na integração, decidir uma única regra (evidência × referência validada por seção) e reexecutar os testes de grounding. |
| Política substantiva no prompt | `structuredAuthoringService.ts` (`authoringQuery`, `editalAuthoringQuery`) + `server/domain/authoring/substantiveDraftingPolicy.ts` | **Médio.** O texto da política entra no prompt e, portanto, no fingerprint semântico e no replay. Mudança de prompt no Prompt 12 conflita textualmente; manter a política como bloco anexado. |
| Contexto do Edital (GOV-006) | `server/services/authoring/editalContext.ts` (regime de execução; `missing` sem `regime_contratacao`) | **Médio.** Afeta `promptContext`, `missing` e o digest das fontes. |
| Contagem de pendentes | `server/services/authoring/authoringContext.ts` (`pendingItemCount` exclui derivados sem cotação) | **Médio.** Entra no `sourcesDigest`. |
| Justificativa do DFD | `server/services/authoring/dfdJustificationAuthoring.ts` (prompt v3+, art. 12, VII) | Baixo a médio, conforme o Prompt 12 tocar a guarda numérica e as referências. |
| RBAC da IA legada | `aiAssistantRouter.ts`, `draftingRouter.ts` | Baixo. Se o Prompt 12 tocar essas rotas, **preservar o piso `operator`**. |
| Proposta de descrição por IA | `server/services/contractItemIntelligenceService.ts` (`executeCognitiveTask`, task `DOCUMENT_IMPROVEMENT`, sem replay/idempotência, sem persistência) | Baixo a médio. Se o Prompt 12 mudar a assinatura ou as exigências de proveniência do `executeCognitiveTask`, adaptar a chamada. |
| CATMAT por índice | `itemCatalogClassificationService.ts` | Baixo (catálogo, não recuperação institucional). |

**Recomendação de integração:** integrar primeiro uma das duas branches em staging e rebasear a outra sobre ela, resolvendo os conflitos de `structuredAuthoringService.ts` com os dois conjuntos de testes (`p11-*`, `pr09-*`, `p0-edital-context` e os do Prompt 12). Depois, reexecutar a suíte e os smokes MySQL no HEAD integrado.
