# PROMPT 15 — Sujeito de contratação tipado e unificação das capacidades fundamentais

**Classificação:** `PR_READY_FOR_INTEGRATION (integração em staging condicionada à autorização explícita do Owner para a migration 0321 e ao plano do §10)`
**Branch:** `claude/typed-contracting-subject-iwq2ep` (a branch `feat/shared-contracting-subject` citada no pedido foi substituída pela branch designada para esta sessão; não há outra branch nem worktree desta missão)
**Base (staging):** `a84459e299cc074334b4e759944e93739645f2b1` (revalidada: `origin/staging` = base no início e antes do push)
**PR / CI:** #367 → `staging`, 5/5 gates verdes (ver §21).

> Toda evidência deste relatório é **programática** (Vitest, MySQL 8 local descartável em contêiner, router tRPC real). Não houve
> E2E visual, nem homologação humana, nem chamada de IA paga. A qualidade cognitiva com provedor real fica **NOT_VERIFIED**.
> Aprovações e revisões executadas nos testes são **MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED** (banco descartável, órgãos sintéticos
> 961511/961512/961521/961522); não são evidência de revisão humana nem de parecer jurídico.

---

## 1. Objetivo e baseline

Remover os cinco bloqueios arquiteturais dos Prompts 13/14 que impediam a Contratação Direta (Dispensa/Inexigibilidade) de usar as
capacidades que o Processo Licitatório já tinha, sem transformar a Direta numa licitação artificial e sem criar motores paralelos:

| # | Bloqueio (Prompts 13/14) | Situação na base |
|---|---|---|
| B1 | Identidade não tipada: `process_id` (varchar 20) nas tabelas filhas compartilhadas não diz se aponta para `procurement_processes` ou `direct_procurement_workspaces` | ids derivados por hash com prefixos distintos (`plp:` / `plp-gen:` / `dpw:`), mas **nenhuma** validação de domínio nas fronteiras |
| B2 | Núcleo de itens e Itens Inteligentes presos ao `getProcess` (só Licitação) | Direta não criava itens nem análise técnica |
| B3 | Ingestão/extração documental só para Licitação | Direta sem importação de DFD/ETP/TR |
| B4 | DFD/ETP/TR (motor documental) só para Licitação | Direta sem documentos preparatórios no motor |
| B5 | Governança: o vínculo material do parecer (Prompt 14.1) não enxergava documentos preparatórios/itens | alteração de DFD/itens não desatualizava o parecer |

Baseline: `staging = a84459e`, typecheck/lint/build verdes, suíte verde na CI do PR #365.

## 2. Descoberta arquitetural

- **Ids:** Licitação `sha256("plp:{org}:{num}")[0:20]`, gerações seguintes `sha256("plp-gen:{org}:{lineage}:{gen}")[0:20]`; Direta
  `sha256("dpw:{org}:{num}")[0:20]`. Colisão natural é estruturalmente improvável (80 bits, prefixos distintos), **mas** nada impedia um id
  de um domínio de ser aceito pelo outro em qualquer fronteira — o risco real era de **fronteira não validada**, não de hash.
- **Tabelas filhas** sem coluna de domínio: `price_research`, `price_research_items`, `intelligent_items`, `procurement_items`,
  `procurement_lots`, `procurement_item_source_links`, `procurement_context_facts`, `generated_documents`, `process_timeline`,
  `official_document_promotions`, `import_sessions.procurementProcessId` (+ eventos/aliases derivados). Antes desta missão a Direta só
  escrevia em `price_research`, `price_research_items` e `process_timeline`.
- **Já existia** a abstração de leitura `getProcess` (Licitação, ciclo de vida ativo) e `getDirectProcurementWorkspace` (Direta); o motor
  documental e o Contexto Canônico consumiam `getProcess` diretamente. Não havia `resolveContractingSubject` nem equivalente.
- **Achados reais de fronteira (sem incidente comprovado):** `institutionalRequest.createRequest` aceitava `referenceProcessId` de qualquer
  domínio; `procurementProcess.listItems` não tinha guarda de processo; `ingestion.getActiveSession` não validava o processo. Todos ficavam
  dentro do órgão da sessão (sem cross-tenant), mas aceitavam id de domínio diverso. Corrigidos (§6). **Não há evidência de vazamento.**

## 3. Mapa de consumidores afetados

| Camada | Consumidor | Mudança |
|---|---|---|
| DB | `getProcess` (`server/db/procurement.ts`), `getDirectProcurementWorkspace` (`server/db/directProcurement.ts`) | fail-closed via `identityAdmits` |
| DB | `createProcessWithInitialEvent`, `insertNextGeneration` (`processLifecycle.ts`), `createDirectProcurementWorkspaceWithInitialEvent` | registram o sujeito **na mesma transação** |
| Router | `procurementProcessRouter` (18 procedimentos: DFD/ETP/TR, contexto canônico, itens, export, rascunhos) | `subjectKind` + `requireContractingSubject`; Edital recusado na Direta |
| Router | `procurementItemsRouter` (13 procedimentos) | idem (o `requireProcess` local foi removido) |
| Router | `ingestionRouter` (`createSession`, `getActiveSession`, `listSessionHistory`) | idem; Direta aceita só tipos documentais |
| Router | `institutionalRequestRouter.createRequest` | referência de processo validada pelo domínio declarado |
| Router | `directProcurementRouter` | `getPreparatoryDocuments` (novo, READ); CONFLICT em colisão de criação |
| Serviço | `canonicalContextService`, `authoringContext`, `canonicalSources`/`canonicalAdapter` (templates), `documentIntakeService` | `getContractingSubjectView` (tipo vem do registro, nunca presumido) |
| Serviço | `structuredAuthoringService`, `procurementProcessService`, `dfdJustificationAuthoring`, `contractItemIntelligenceService`, `upstreamAuthority` | domínio de negócio da proveniência derivado do sujeito (`processo_licitatorio`/`contratacao_direta`) |
| Serviço | `itemIntelligenceService`, `contractItemIntelligenceService` | aprovação sobre especificação divergente exige digest reconhecido |
| Serviço | `directProcurementService.currentDirectMaterialState` + `directLegalOpinionTracking` | DFD/ETP/TR/itens no vínculo material do parecer |
| Cliente | `ProcurementItemsWorkspace`, `ItemIntelligenceWorkspace`, `DFD/ETP/TRWorkspace`, `DraftEditor`, `AuthoringSourcesSummary`, `useSupervisedIngestion`, `DirectProcurementHome` | escopo tipado por contexto (`ContractingSubjectProvider`) |

Permanecem **só da Licitação** (por decisão jurídica/produto, não por limitação técnica): `promoteOfficial`, `officialSummary`,
`issueProcess`, `edital*`, `previewPriceResearch`/`importPriceResearch` genéricos e `itemsParticipation` (ME/EPP do certame).

## 4. Evidência de colisões e ambiguidades

Reproduzidas **em fixture** (órgãos sintéticos; nenhum dado real):

- **D1 — mesmo id, mesmo órgão, registro existente:** linha legada de Licitação inserida com o id de uma Dispensa registrada ⇒ a Licitação
  **não** resolve (NOT_FOUND); a Direta continua íntegra (3 itens).
- **D2 — mesmo id nos dois domínios, sem registro:** nenhum dos dois resolve; escrita recusada; o plano de reconciliação classifica `ambiguous`.
- **D3 — criação cujo id derivado já existe no outro domínio:** `CONFLICT`, nenhuma linha gravada, nenhum registro criado.
- **R1 — mesmo id em órgãos distintos:** classificado `conflicting` (órgão `null`, domínio `null`).

Colisão **natural** não foi observada e não é esperada (hash). Não há declaração de incidente.

## 5. Alternativas avaliadas

| Alternativa | Decisão | Motivo |
|---|---|---|
| Coluna `subject_kind` em cada tabela filha (~18) | **Rejeitada** | ALTER em tabelas grandes (locks/tempo), backfill por presunção proibido, e cada consumidor ainda precisaria filtrar — risco operacional sem ganho de garantia |
| Default `subject_kind='licitacao'` no legado | **Proibida pelo pedido** | atribuiria linhas da Direta ao domínio errado |
| Só validação em aplicação, sem persistência | **Rejeitada** | não impede, no banco, o mesmo id ser registrado nos dois domínios; não guarda a classificação do legado |
| **Registro de identidade global** `contracting_subjects` (PK = id) | **Escolhida** | 1 tabela nova, aditiva; unicidade **garantida pelo banco** (o id só pode pertencer a um domínio); gravada na mesma transação da criação; legado classificado por reconciliação explícita; tabelas filhas intactas |

A tabela central é justificada por uma propriedade que nenhuma alternativa menor entrega: unicidade global do id entre domínios, imposta pelo MySQL.

## 6. Solução implementada

- **Domínio puro** (`server/domain/contractingSubject.ts`): tipos, derivações, `classifySubjectIdentity` (0 ocorrências ⇒ não é sujeito;
  órgãos distintos ⇒ `conflicting`; dois domínios ⇒ `ambiguous`; um domínio ⇒ `demonstrated` com evidência `derived_identity` quando a
  derivação recalcula, senão `unique_membership`), `classifyChildReference`, `preparatoryDocumentGuidance`.
- **Persistência** (`server/db/contractingSubject.ts`): `registerContractingSubjectTx` (verifica o outro domínio sob a mesma transação;
  `ER_DUP_ENTRY` ⇒ `ContractingSubjectConflictError`), `identityAdmits` (com registro: precisa ser `created`/`demonstrated` com mesmo tipo e
  órgão; sem registro: só se existir em **um** domínio do órgão), `resolveContractingSubject`, `getContractingSubjectView`.
- **Fronteira** (`server/routers/contractingSubjectGuard.ts`): `requireContractingSubject(id, org, subjectKind)` — o órgão vem **da sessão**;
  o tipo declarado pelo cliente é **conferido** contra o registro; qualquer divergência ⇒ `NOT_FOUND` neutro. Default `licitacao`
  (clientes antigos inalterados).
- **Itens/Itens Inteligentes** pelo mesmo núcleo (Frente A/B). Aprovação de Item Inteligente quando a especificação do item da contratação
  mudou depois da análise: o servidor expõe `specificationDivergence` e exige `acknowledgedSpecificationDigest` (reaproveita `itemFingerprint`
  e a reabertura de revisão do Prompt 14.1 — sem mecanismo novo); o evento registra qual especificação foi avaliada.
- **Ingestão documental** (Frente D/E): a Direta usa a mesma sessão → worker → revisão → aprovação → promoção a rascunho; extração revisada
  reaproveitada pelo `documentIntakeService`. Pesquisa de Preços genérica recusada na Direta (BAD_REQUEST): a Direta mantém a importação
  governada própria (mesmas tabelas, agora com identidade conferida).
- **DFD/ETP/TR na Direta** (Frente F): mesmo motor (rascunho, edição governada; exportação pelo endpoint `exportDocument` tipado — botão na tela no backlog). Aplicabilidade por
  `getPreparatoryDocuments`, **orientação não vinculante** (art. 72, I): DFD `obrigatorio` (ou `nao_aplicavel` quando o processo foi criado
  "sem DFD" e não há minuta); ETP/TR `aplicavel` se há minuta, senão `pendente_decisao`. Nenhuma IA decide aplicabilidade.
- **Governança do parecer** (Frente G): digests materiais de DFD/ETP/TR e itens ativos entram no fingerprint **somente quando existem**
  (fonte byte a byte idêntica na ausência ⇒ pareceres antigos não divergem por mudança de fórmula).
- **UX** (Frente H): a tela da Direta ganhou "Itens da contratação" e "Documentos preparatórios" reutilizando os componentes da Licitação
  dentro de `ContractingSubjectProvider kind="direta"`; o payload da Licitação permanece idêntico.

## 7. Contratos compartilhados

- `ContractingSubjectKind = "licitacao" | "direta"`; `ContractingSubjectView` (id, órgão, nº, objeto, modalidade, responsável, datas, etapa,
  status, fundamento legal, `directFlags`).
- tRPC: campo opcional `subjectKind` (zod enum) nos procedimentos listados no §3; ausência = `licitacao`.
- `approveItem.acknowledgedSpecificationDigest` (24 hex) opcional; `listItems.items[].specificationDivergence`.
- `directProcurement.getPreparatoryDocuments({ workspaceId }) → { guidance[], documents[] }`.
- Cliente: `ContractingSubjectProvider`, `useSubjectScope()`, `scopedInput(kind, input)`.

## 8. Schema e migrations

`drizzle/0321_contracting_subjects.sql` (journal idx 321 + snapshot), **aditiva e não destrutiva**:

```sql
CREATE TABLE contracting_subjects (
  subject_id varchar(20) PK, organization_id int NULL, subject_kind varchar(16) NULL,
  registration varchar(16) NOT NULL, evidence varchar(24) NULL, detail varchar(255) NOT NULL DEFAULT '',
  correlation_id varchar(64) NOT NULL DEFAULT '', created_at datetime(3) DEFAULT CURRENT_TIMESTAMP(3));
CREATE INDEX idx_contracting_subjects_org_kind ON contracting_subjects (organization_id, subject_kind);
```

Sem FK (as duas tabelas de domínio são alvos possíveis; a integridade é do registro), sem backfill na migration, sem alteração de
tabela/linha existente. Boot só valida (`collectSchemaProblems`). Compatível com o build anterior (não lê a tabela) e com o novo build
antes da reconciliação (legado resolve só quando único no órgão).

## 9. Estratégia de reconciliação

`server/services/contractingSubjectReconciliationService.ts` + `pnpm ops:contracting-subject-reconcile` (`scripts/ops/contracting-subject-reconcile.ts`):

- **Dry-run (padrão, somente leitura):** lê todas as ocorrências de id nas duas tabelas de domínio (qualquer órgão/geração), classifica
  (`demonstrated` licitação/direta com evidência, `ambiguous`, `conflicting`), compara com o registro (`insert` / `already_registered` /
  `registry_mismatch`) e relata as referências filhas por tabela: `demonstrated_licitacao`, `demonstrated_direta`, `ambiguous`, `orphan`,
  `conflicting`, `unverified`. Emite **digest** SHA-256 do plano.
- **Apply:** `--apply --expect-digest <digest revisado>`; recusa se o plano mudou ou se houver `registry_mismatch` (exit 3, nada gravado).
  Só **INSERE** no registro, em lotes transacionais (`ON DUPLICATE KEY` no-op): idempotente, retomável após interrupção. Nunca atualiza nem
  apaga; nunca toca tabela de domínio ou filha; ambíguos/conflitantes são registrados **como tal** (bloqueiam a resolução — fail-closed),
  nunca associados a um domínio.
- Linhas filhas não são reescritas: são interpretadas pelo registro. Órfãs/ambíguas ficam preservadas para reconciliação governada futura.

## 10. Plano futuro de release (não executado — requer autorização explícita do Owner)

1. **Preflight somente leitura** (staging, depois produção): `SELECT COUNT(*)` das duas tabelas de domínio; ids presentes nas duas
   (`SELECT p.id FROM procurement_processes p JOIN direct_procurement_workspaces d ON d.id = p.id`); ids em mais de um órgão; contagem de
   `process_id` filhos sem domínio (por tabela). Não estimar volumes sem essa evidência.
2. **Backup** lógico/ponto de restauração do provedor antes da janela.
3. **Expandir:** `pnpm db:migrate:release` (advisory lock canônico) aplica a 0321 — DDL de tabela **nova**, sem lock em tabela existente;
   tempo esperado ≈ criação de tabela vazia (medir no staging).
4. **Deploy da aplicação** (compatível nos dois sentidos; legado resolve só quando inequívoco).
5. **Reconciliar:** `pnpm ops:contracting-subject-reconcile` (dry-run) → revisar resumo/ambíguos/conflitantes → `--apply --expect-digest`.
   Lotes de 200 (ajustável), uma transação por lote; pode ser interrompido e retomado.
6. **Concorrência:** o digest cobre todos os ids; criações entre o dry-run e o apply mudam o digest e o apply recusa (nada gravado) — repetir dry-run/apply ou usar janela de baixa atividade.
7. **Critérios de parada:** qualquer `registry_mismatch`; `ambiguous`/`conflicting` > 0 sem análise humana; erro de lote.
8. **Pós-release:** dry-run de novo ⇒ `insert = 0`; `collectSchemaProblems` vazio; smoke de criação Licitação/Direta (registro `created`);
   leitura de processos legados de ambos os domínios.
9. **Rollback:** a aplicação anterior ignora a tabela (rollback de app seguro). DDL: `DROP TABLE contracting_subjects` perde só o registro
   (dados de domínio independem dele) — manual, **não automatizado**. **Forward-fix** preferível (nova migration).

## 11. Resolução dos cinco bloqueios

| Bloqueio | Status | Evidência |
|---|---|---|
| B1 identidade tipada | **RESOLVIDO** | registro 0321 + guarda + `identityAdmits`; cenários D1–D3, E, H; reconciliação R1–R3 |
| B2 itens + Itens Inteligentes na Direta | **RESOLVIDO** | cenários B, C (itens, análise técnica sem preço, aprovação com digest) |
| B3 ingestão/extração na Direta | **RESOLVIDO (documental)** | cenário B: DOCX real → worker → revisão → promoção a rascunho da Direta; Pesquisa de Preços da Direta segue no fluxo governado próprio |
| B4 DFD/ETP/TR na Direta | **RESOLVIDO (rascunho/edição/importação)** | cenário B (DFD importado e editado), C (aplicabilidade), Edital recusado; emissão oficial fica na Licitação (§22) |
| B5 governança do parecer | **RESOLVIDO** | cenário G (item novo ⇒ `parecer_desatualizado`); compatibilidade byte a byte (unit) |

## 12. Matriz de testes

| Arquivo | Tipo | Resultado |
|---|---|---|
| `server/__tests__/unit/p15-contracting-subject-domain.test.ts` | unit (domínio puro) | 8/8 |
| `server/__tests__/integration/p15-contracting-subject-mysql-smoke.test.ts` | MySQL real, router real (A–E, G, H) | 7/7 |
| `server/__tests__/integration/contracting-subjects-0321-migration-mysql-smoke.test.ts` | MySQL real, bancos dedicados (fresh, upgrade, reconciliação) | 2/2 |
| `client/src/components/procurement/contractingSubjectScope.test.ts` | cliente | 5/5 |
| testes existentes ajustados (`ingestion-router`, `p11-int001…`, `direct-procurement-rbac-contract`, `t2-schema-guard`, `governance-v2-transition`) | contrato/integração | verdes |
| **Suíte completa** (`vitest run`, com `DATABASE_URL` local) | todos | sem DB (espelho do gate 2 da CI): **515 arquivos aprovados, 148 pulados (MySQL, sem `DATABASE_URL`), 0 falhas**. Com DB local em paralelo: 13 arquivos falharam no 1º passe — triagem no §20; após correções, os 17 arquivos afetados + smokes novos passaram em série (**190/190**). `pr16-required-document-evidence` falha também na base `a84459e` contra o mesmo banco local (estado acumulado; pré-existente, não relacionado) — não contado como aprovado |
| typecheck (`tsc --noEmit`) · lint (eslint, arquivos alterados, `--max-warnings 0`) · build (`vite build` + esbuild) | gates | verdes |
| auditoria de dependências | gate | `pnpm audit:gate`: 14 high/critical (prod), todas na baseline; nenhuma nova (dependências não alteradas) |

As duas novas smokes MySQL entraram em `test:smoke:security` (gate 3 da CI).

## 13. Evidências em banco vazio

M1: banco novo → cadeia completa sob advisory lock (`migrateWithAdvisoryLock`) → `contracting_subjects` com as 8 colunas esperadas →
`collectSchemaProblems = []` → ledger = nº de entradas do journal → replay não altera o ledger → plano de reconciliação vazio.

## 14. Evidências de upgrade

M2: banco migrado até 0320 com dados sintéticos (Licitação, Direta, ambíguo, conflitante, eventos filhos) → aplica 0321 →
colunas/índices de **todas as tabelas existentes idênticos**, dados de domínio e filhos **idênticos** (snapshot), registro vazio (sem
backfill), schema sem problemas, replay no-op. Reconciliação: dry-run não grava; digest errado ⇒ nada gravado; interrupção simulada após o
lote 1 ⇒ só o lote 1 persistido; novo dry-run ⇒ `insert 3 / already_registered 2`; apply conclui; reexecução ⇒ 0 inserções; nenhuma
linha de domínio/filha alterada; registro adulterado ⇒ `registry_mismatch` bloqueia o apply.

## 15. Casos adversariais

Tipo declarado errado (Licitação lida como Direta e vice-versa) ⇒ NOT_FOUND; id da Direta sem `subjectKind` ⇒ NOT_FOUND; colisões D1–D3;
id em dois domínios sem registro ⇒ escrita recusada; criação cruzada ⇒ CONFLICT sem efeitos; Pesquisa de Preços genérica na Direta ⇒
recusada; Edital na Direta ⇒ BAD_REQUEST; aprovação de Item Inteligente sobre especificação divergente sem digest ⇒ PRECONDITION_FAILED
(quando a divergência existe — ver §22); leitura não registra legado (registro só por criação ou reconciliação explícita).

## 16. Segurança e tenant

- Órgão sempre do contexto da sessão; `subjectKind` do cliente é **conferido** pelo servidor, nunca confiado.
- Cenário E (órgão B): NOT_FOUND neutro em `listItems` (Direta e Licitação), `createManual`, `loadDFD`, `getPreparatoryDocuments`,
  `ingestion.getActiveSession`; nenhuma linha gravada no órgão B.
- RBAC inalterado (procedimentos mantêm `tenantProcedure`/`orgRoleProcedure`); a matriz RBAC da Direta ganhou `getPreparatoryDocuments` (READ)
  e o teste de contrato foi atualizado.
- Mensagens neutras (sem revelar existência do id em outro domínio/órgão).

## 17. Preservação de documentos oficiais

Nenhuma mudança em emissão oficial, imutabilidade, ledger de emissões ou M1/M2. Emissão oficial (`promoteOfficial`/`officialSummary`/
`issueProcess`) continua exclusiva da Licitação; na Direta a tela não oferece a seção de emissão. `getProcess` fail-closed não altera
processos já registrados/únicos (suíte completa verde — §12).

## 18. Governança dos pareceres

O fingerprint material (Prompt 14.1) passou a incluir digests de DFD/ETP/TR (texto normalizado) e dos itens ativos (id, fingerprint,
unidade) **apenas quando existem**. Antes desta missão a Direta não tinha DFD/ETP/TR no motor nem itens da contratação, portanto nenhuma
Direta pré-existente passa a divergir com o deploy. Ajuste formal (caixa/espaços/pontuação) não altera; mudança material altera
(unit). Cenário G: parecer assinado e devolvido ⇒ `parecer_disponivel`; item novo depois do pedido ⇒ `parecer_desatualizado` com
`canRequest = true`; o parecer anterior permanece íntegro no histórico.

## 19. Auditoria independente

Um revisor independente, **somente leitura**, auditou o diff completo (identidade/resolução, colisões, tenant, autorização, transação
de registro, migration, reconciliação, fingerprint do parecer, frontend, segredos/dados reais). **Nenhum P0, nenhum P1.**
Confirmações: todas as procedures com `subjectKind` passam pela guarda; procedures da Licitação sem guarda usam `getProcess` (agora
fail-closed para id da Direta); os 3 caminhos de criação registram na MESMA transação; nenhum outro INSERT nas tabelas de domínio;
ambíguo/conflitante nunca resolve; migration aditiva; apply exige digest, bloqueia em mismatch e é idempotente; fingerprint **não** é P1
(nenhum caminho anterior gravava documentos/itens para id da Direta ⇒ deploy não desatualiza pareceres existentes; verificado também no
código da base: `directProcurement.importDFD` respondia NOT_IMPLEMENTED); fixtures só sintéticas.

P2 apontados: (1) TR na Direta exibia parâmetros estruturados/dotação da Licitação (NOT_FOUND silencioso); (2) texto prometia
exportação sem botão na Direta; (3) colisão de identidade no RESET_DRAFT virava 500; (4) conferência do digest fora da transação CAS;
(5) `businessDomainOfSubject` cai para "processo_licitatorio" em erro de leitura; (6) custo extra de consultas por requisição;
(7) reconciliação com digest global exige janela/retentativa em produção ativa; (8) itens/DFD/ETP/TR da Direta seguem editáveis após
ratificação (decisão de produto); (9) dependência `sx` ausente num `useCallback` (inofensivo).

## 20. Correções realizadas

- **Regressões da suíte completa (corrigidas):** `getContractingSubjectView` passou a resolver pelas portas de domínio já endurecidas
  (`getProcess` / `getDirectProcurementWorkspace`, função `subjectViewThroughPorts`, também usada pela guarda) — elimina a consulta
  direta ao registro no motor compartilhado e uma consulta no caminho comum (atende parcialmente o P2-6); `c4a-replay-safe-generation`
  voltou a passar sem alteração do teste. `r9-sem054` (mock mínimo de banco) recebeu o mock de `listProcurementItems`, nova leitura
  legítima da aprovação (mesmo padrão do `c4a`). Guarda estática do DFD (`dfdJustificationSuggestion.test`) aceita o envoltório `sx(...)`
  — a asserção de consentimento (única chamada, via `buildAcceptInput`) foi mantida.
- **Smokes de migrations anteriores** (0316, 0317, 0318, 0320): passaram a listar a tabela nova da 0321 entre as "migrations
  posteriores" (convenção já usada no repositório para 0318/0319/0320) — a asserção "nenhuma tabela existente muda" continua integral.
- **Banco local:** o hash da 0321 no ledger local ficou defasado porque o comentário de cabeçalho foi editado após a aplicação local;
  realinhado só no contêiner descartável (CI e ambientes novos aplicam o arquivo final).
- **P2 corrigidos:** (1) seções de parâmetros/dotação do TR só na Licitação; (2) promessa de exportação removida do texto da Direta;
  (3) `ContractingSubjectConflictError` no RESET_DRAFT ⇒ CONFLICT.
- **Backlog (P2 não impeditivos):** (4) conferir o digest dentro da transação CAS; (5) propagar erro de leitura em
  `businessDomainOfSubject` nos caminhos de escrita; (6) cache por requisição da resolução do sujeito; (7) reconciliação por lotes com
  digest por lote ou janela de manutenção (documentado no §10); (8) política de edição pós-ratificação da Direta e quantidade no digest
  dos itens — decisão de produto; (9) dependência do `useCallback`. Exportação DOCX/PDF dos rascunhos da Direta na tela (o endpoint
  `exportDocument` aceita `subjectKind`; falta o botão).

## 21. SHA, PR e CI

- Base: `staging` = `a84459e299cc074334b4e759944e93739645f2b1` (inalterada até a abertura do PR).
- Commits: `3eb997f` (implementação + testes) e `6eac7d1` (correções da suíte completa e P2 da auditoria); este relatório final em
  commit de documentação subsequente.
- PR: **#367** → `staging` (aberto; **sem merge** — aguarda o Owner). `mergeable_state = clean`.
- CI no head `6eac7d1` (run 47540278136): **Typecheck + Lint ✅ · Testes Automatizados ✅ · Smoke MySQL + Isolamento ✅ (inclui as duas
  smokes novas em `test:smoke:security`) · Build de Produção ✅ · Auditoria de Dependências ✅**; "Deploy (Preparação)" `skipped`
  (não aplicável a PR). Revisão automática do bot: não executada (sem crédito de uso na organização).
- `staging` avançou para `703711a` (PROMPT 11.5.1 — endurecimento de dependências: só `package.json`, lockfile e baseline de
  vulnerabilidades; sem migration). Incorporado por **merge** (sem reescrita de histórico) em `a0ad9b8`; sem conflito.
  CI no head `a0ad9b8`: **5/5 gates verdes** novamente (inclui as smokes MySQL novas); `audit:gate` local: 2 high/critical, ambas na
  baseline. Commits seguintes ao `a0ad9b8` são apenas deste relatório.
- Nenhuma migration, backfill, SQL de escrita ou deploy remoto foi executado.

## 22. Limitações

- **Emissão oficial** de DFD/ETP/TR da Direta não foi habilitada (o pipeline oficial é do Processo Licitatório; exige decisão jurídica sobre
  o ato oficial na Direta). A Direta tem rascunho e edição governada (exportação pela API tipada; botão no backlog).
- **Pesquisa de Preços** da Direta continua pela importação governada própria (mesmas tabelas, agora com identidade conferida); a ingestão
  genérica de mapa de preços não foi aberta para a Direta para não contornar o lock/justificativa de preço da Direta.
- **Forma de adjudicação**: não implementada (backlog — não é extensão pequena sem tocar o modelo de itens/lotes).
- No cenário C a divergência de especificação pode não existir porque a reabertura do Prompt 14.1 já sincroniza a descrição do Item
  Inteligente no `updateItem`; o teste cobre os dois caminhos (com digest quando há divergência; aprovação direta quando já sincronizado).
  O bloqueio sem digest está coberto no smoke `p11-int001` (Licitação).
- `directProcurement.getLegalOpinion(requestId)` não restringe a solicitação ao workspace (restrita ao órgão) — P2 preexistente.
- O checklist base do art. 72 continua listando o DFD mesmo em processos "sem DFD" (documento de origem externo) — preexistente, informativo.
- Qualidade cognitiva com provedor real: **NOT_VERIFIED**. E2E visual: **não executado**.

## 23. Roteiro de re-homologação humana (staging, após autorização de integração e da migration)

Executado por pessoa real, em tenant sintético identificado de staging (nunca a organização 1):
1. Criar a Licitação 004/2026 (notebook 10, monitor 15, mouse 30) e confirmar itens, Itens Inteligentes e DFD/ETP/TR como antes.
2. Criar a Dispensa 002/2026 (materiais de limpeza, "Importar DFD"): importar um DFD DOCX/PDF real, revisar, aprovar e promover; editar o
   rascunho; cadastrar itens; conferir a análise técnica sem pesquisa de preços.
3. Criar a Inexigibilidade 003/2026 (capacitação, "sem DFD"): conferir a orientação (DFD não elaborado no sistema; ETP/TR "decisão do órgão").
4. Alterar a descrição de um item já analisado e aprovar o Item Inteligente lendo a especificação atual exibida.
5. Pedir parecer, obter o parecer pelo fluxo do procurador designado, alterar um item ⇒ conferir "parecer desatualizado".
6. Conferir, com usuário de outro órgão, que nenhum desses processos é acessível.
Classificação até essa execução: `BLOCKED_HUMAN_REVIEW` (classificação de relatório).

## 24. Um próximo incremento comercial

**Emissão oficial do DFD/ETP/TR da Contratação Direta** pelo pipeline oficial existente (M1/M2, imutabilidade, ledger), parametrizada pelo
sujeito tipado — fecha o ciclo "Dispensa completa com a mesma qualidade documental da Licitação", que é a promessa comercial desta missão.
