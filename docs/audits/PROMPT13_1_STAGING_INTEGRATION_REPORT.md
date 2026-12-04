# PROMPT 13.1 — Integração controlada, deploy e verificação da Contratação Direta

> Relatório final único da missão. Data: 04/12/2026. Escopo: integração do PR #364 (Prompt 13) em `staging`.
> Nenhuma homologação humana ou jurídica é declarada aqui. Deploy SUCCESS **não** equivale a homologação funcional.

## 1. Classificação final

**STAGING_INTEGRATION_VERIFIED**: integração e deploy de staging verificados tecnicamente.

A missão funcional do Prompt 13 continua **PARTIAL**. Os cinco critérios arquiteturais pendentes estão na §10. A re-homologação humana dos processos sintéticos ainda não foi feita (§11).

## 2. Baseline inicial (revalidada antes de agir)

| Item | Esperado | Confirmado |
|---|---|---|
| `staging` | `e4ee3e23359d6d2581403430ba4463746e77d226` | idem |
| `main` | `1bf7575c13060813bc9aca1311a8f9e43cd0b046` | idem |
| PR #364 head | `b9ad44bc144b38b0f62f608562ed1cee16701a1f` (`feat/hom-direct-procurement-evolution`) | idem; base `staging` @ `e4ee3e2`; merge-base = `e4ee3e2`; 1 commit; `mergeable_state: clean` |
| Deploy staging (Railway) | — | `482ddb1d` SUCCESS @ `e4ee3e2` |
| Deploy produção (Railway) | — | `92bb030b` SUCCESS @ `1bf7575` |

**Proteções:**
- O ruleset ativo "Proteção da Branch Main" vale só para `main`: PR obrigatório, histórico linear, sem force-push nem deleção e 5 checks estritos.
- `staging` não tem ruleset nem branch protection consultável (a API de protection responde 403 à integração).
- O merge foi controlado manualmente: 5 gates no HEAD e `sha` esperado.

**Missões concorrentes:**
- Uma sessão do Prompt 14 está em execução.
- Nenhuma branch ou worktree dela foi tocada.
- Nenhum outro PR foi integrado.

**Diff:**
- 52 arquivos, dos quais cerca de 42 mil linhas são `graphify-out/*` (grafo regenerado pelo hook).
- O código está restrito à Contratação Direta e aos pontos de reuso declarados no dossiê (§P).
- Não há mudanças em `drizzle/`, `package.json`, `pnpm-lock.yaml` nem no baseline de auditoria.

## 3. HEAD final testado

- O HEAD testado é `b9ad44bc144b38b0f62f608562ed1cee16701a1f`. Nenhuma correção foi necessária e nenhum push foi feito na branch do PR.
- **CI do PR:** run `47414231171` (`pull_request`, merge ref sobre `e4ee3e2`), 5/5 gates verdes:
  - Typecheck + Lint;
  - Testes Automatizados;
  - Smoke MySQL + Isolamento, incluindo o passo "Smoke — Contratação Direta evoluída (Prompt 13)", com 11 cenários;
  - Build de Produção;
  - Auditoria de Dependências.
- O job "Deploy (Preparação)" foi `skipped`, como esperado: ele só roda na `main`.

## 4. Gate de governança dirigido

O gate se baseou na revisão do diff de código (serviço, router, matriz RBAC, persistência e domínio) e nas evidências de teste existentes, sem repetir a auditoria completa.

| # | Critério | Evidência | Resultado |
|---|---|---|---|
| 1 | Os dois P0 do levantamento inicial | O dossiê não rotula P0 explicitamente. Os itens de maior severidade do "antes × depois" foram tratados como os P0: (a) **publicação sem parecer**, antes permitida, agora `DIRECT_LEGAL_OPINION_REQUIRED`; (b) **operador validava a "Autorização da autoridade competente" sem decisão**, agora `AUTHORIZATION_DECISION_REQUIRED`. Smokes P13-2 e P13-3. | PASS |
| 2 | Idempotência da solicitação de parecer | Com pedido ativo (NEW/PENDING/RECEIVED/IN_PROGRESS/WAITING_INFORMATION), o pedido é devolvido como replay. Pedidos concorrentes recebem identidade determinística por ciclo (`direct-legal-cycle:<ws>:<n>`) e convergem pelo upsert do Request Engine. O evento de timeline tem `idempotencyKey`. A etapa nunca regride. Smokes P13-1 e P13-11 (concorrência). | PASS |
| 3 | Bloqueio de publicação sem parecer válido | Com `requiresLegalOpinion`, a publicação exige um parecer `GOVERNED_LEGAL_OPINION` assinado e devolvido. O gate fica depois dos gates existentes e antes de qualquer escrita. | PASS |
| 4 | Dispensa de parecer sem bypass | O default é `requiresLegalOpinion: true` para dispensa e inexigibilidade. Só `configureFlags` (`institutionalProcedure("manager")`) desliga o parecer, numa transação com o evento `decision` "ATENÇÃO: o parecer jurídico deixou de ser exigido". Não há caminho automático nem presunção. | PASS |
| 5 | Autorização vinculada ao ato registrado | Validar o item exige `getCurrentDecision(org, "direct_procurement.ratification", ws.id)` com `outcome === "ratificado"`, no mesmo órgão e processo. Anexar continua operacional. | PASS |
| 6 | Multi-tenant e RBAC das novas rotas | 5 rotas novas na matriz congelada: `recordContractorChoice` (operator), `getLegalBasisGuidance`, `getContractorChoice`, `getRequiredDocumentDownload` e `getLegalOpinionTracking` (tenant). Todas passam por `requireWorkspace(id, orgId)`, que agora responde NOT_FOUND. O download só ocorre com chave emitida pelo servidor para o próprio processo (`isServerIssuedReference`). Ratificar, publicar e dispensar parecer continuam com manager. Smokes P13-6 e P13-9 e teste de contrato RBAC. | PASS |
| 7 | Revalidação da linhagem dos preços | `evaluatePriceReferenceForReuse` é a fonte única: classifica o preço em vigente, declarado, suspenso ou indisponível. Valor suspenso não chega à IA, ao pedido de parecer nem à conferência de limite. A publicação mantém o bloqueio M8. A evidência documental substituída suspende o valor. Smokes P13-8 e P13-11. | PASS |
| 8 | Correções de segurança dos PRs #362 e #363 | O PR não altera dependências. O lockfile da árvore integrada tem `cross-spawn@7.1.0` e `dompurify@3.5.0`, igual à `main` (#363). O gate de auditoria passou sem mudança de baseline. | PASS |
| 9 | Parecer anterior diante de alteração material | **Limitação residual (P2, não impeditiva).** `getDirectLegalOpinionTracking` aceita um parecer governado de **qualquer** ciclo do processo. Uma mudança posterior de fundamento, preço ou contratado não invalida esse parecer nem exige um novo para publicar. O pedido de parecer registra o fundamento, a situação do preço e os hashes do checklist no momento da solicitação, então a divergência é auditável, mas não bloqueia. Antes do PR não havia nenhum gate de parecer, portanto não há regressão. Recomendação para um incremento futuro: invalidar ou sinalizar o parecer quando houver alteração material posterior (por exemplo, comparar o fundamento e o valor do pedido com o estado atual). | LIMITAÇÃO DOCUMENTADA |

**Conclusão do gate:** nenhum P0 ou P1 impeditivo, e nenhuma correção foi necessária.

## 5. PR e merge

- **PR:** [LeandroCardoso-cmyk/licigov-pro#364](https://github.com/LeandroCardoso-cmyk/licigov-pro/pull/364).
- **Merge:** squash com `sha=b9ad44bc…`, conferido pela API.
- **SHA resultante de `staging`:** `7b9b1bea3e67c47355821a2cbc4e6e3cc00cd898` (pai único `e4ee3e2`).
- **Árvore:** a do merge (`de367d30…`) é idêntica à do HEAD testado.
- **Coordenação:** o SHA foi registrado no PR #364 para a sincronização do Prompt 14 ([comentário](https://github.com/LeandroCardoso-cmyk/licigov-pro/pull/364#issuecomment-7424632998)).

## 6. CI pós-merge

- O `ci.yml` roda em `push` só para `main`. Em `staging`, roda apenas em `pull_request`. Por isso, por configuração, não há run de CI no SHA `7b9b1be`.
- A árvore integrada é idêntica à do merge ref validado no run `47414231171` (5/5), o que dá equivalência por identidade de árvore.
- Não foi disparado `workflow_dispatch` adicional.

## 7. Deployment e evidências

| Item | Resultado |
|---|---|
| Deploy automático | `3dcf3741-6fb5-4c77-8b8d-004711c85b0f`, branch `staging`, commit `7b9b1be`, **SUCCESS** (criado 21:23:59Z, ativo 21:25:59Z). O anterior (`482ddb1d`) foi para REMOVED. |
| Build | `pnpm i --frozen-lockfile` + `vite build` + `esbuild`, sem erro |
| Predeploy (`pnpm db:release:predeploy`) | Migrations versionadas: "aplicadas (ou já em dia)", sob lock `licigov_pro_migrate_release`, em 71 ms. Reference data: `noop` (setId=1, contentHash `332a9cb3…`), instalado como draft, **não ativado**. Total de 110 ms. |
| Ledger/migrations | O PR não traz migration. O ledger foi aplicado pelo mecanismo canônico (Drizzle + lock), sem SQL manual. |
| Boot | `[BOOT][staging] … APP_ENV=staging`, S3 ✓, IA ✓. "✓ Schema validado (ledger aplicado + estruturas críticas presentes) — sem mutação em runtime". "Bootstrap concluído. Servidor pronto." |
| Health | `GET /healthz` → 200 `{"status":"ok","checks":{"database":"ok"}}` |
| Readiness | `GET /readyz` → 200 `{"status":"ok","checks":{"database":"ok"}}` (também é o healthcheck do Railway) |
| Logs de erro/alerta | Nenhum log `error`/`warn` de deploy após o boot no intervalo verificado. Também não houve requisições HTTP 5xx. |

**Observação:** o `railway.json` declara `preDeployCommand` só em `environments.production`. Mesmo assim, o log comprova que o predeploy rodou em staging, por configuração do serviço no Railway. Nenhuma configuração foi alterada.

## 8. Segurança, RBAC e isolamento

Os resultados estão na §4, itens 4 a 8.

**Durante a missão, não houve:**
- escrita em banco remoto;
- SQL manual;
- migration fora do pipeline;
- alteração de secrets, flags, policies, bindings ou permissões;
- operação sobre a organização 1 (Moreira Sales) ou qualquer outro tenant.

Os únicos efeitos remotos foram:
- o merge squash em `staging`;
- o comentário no PR #364;
- o push desta branch de relatório.

O predeploy automático rodou com efeito nulo: migrations já em dia e reference data em `noop`.

**NOT_VERIFIED nesta missão:**
- `SELECT @@time_zone` da sessão MySQL de staging (P2 residual do dossiê; leitura não executada);
- S3 real;
- qualidade substantiva da IA real.

## 9. Preservação de `main` e produção

- **`main`:** continua em `1bf7575c13060813bc9aca1311a8f9e43cd0b046`, conferido após o merge.
- **Produção:** o deploy `92bb030b` continua SUCCESS @ `1bf7575`. Não houve deploy, rollback nem redeploy manual.

## 10. Cinco capacidades arquiteturais ainda pendentes

Critérios BLOQUEADOS do Prompt 13 (dependências para o Prompt 14):

1. **Importação efetiva de documentos de origem** (memorando, ofício, PDF, DFD externo) na Contratação Direta. A ingestão está acoplada a `procurementProcessesTable`.
2. **Reaproveitamento de extração conferida** (depende do item 1).
3. **Elaboração de DFD/ETP/TR na Contratação Direta** pelo motor documental compartilhado (`TemplateDocumentKind`). Hoje o DFD entra só como anexo.
4. **Itens Inteligentes independentes da pesquisa de preços** na Contratação Direta.
5. **Núcleo compartilhado de itens** entre o Processo Licitatório e a Contratação Direta.

**Limitações funcionais conhecidas:**
- quadro comparativo de propostas por critérios;
- segregação entre solicitante e parecerista no Parecer Jurídico;
- visualização inline de anexos;
- precedência normativa além dos limites do art. 75;
- §4, item 9.

## 11. Roteiro curto de re-homologação humana (somente "Prefeitura Sintética — Homologação 02")

Executado por pessoa real, sem simular competência jurídica, sem validar documentos não conferidos e sem marcar declarações fictícias. O roteiro completo está no §T do dossiê `PROMPT13_DIRECT_PROCUREMENT_EVOLUTION.md`.

**Dispensa 002/2026**
1. O fundamento "Art. 75, II" é reconhecido. O limite aparece como R$ 65.492,11 (Decreto nº 12.807/2025, com vigência e data de referência).
2. A sugestão de justificativa não contém "R$ 50.000,00", cita os itens, os quantitativos e a pesquisa como demonstrativa, e os rótulos estão em português.
3. Preço por "Documento": só são oferecidos itens com arquivo anexado. Substituir o arquivo suspende o valor.
4. Forma de condução: reenviar sem mudança não gera evento.
5. Propostas: o CNPJ inválido é recusado. Registrar a razão da escolha (versão 1).
6. Checklist: o download funciona. A substituição mostra o hash anterior na linha do tempo.
7. Parecer: um novo clique não duplica a solicitação. O situação aparece. A publicação fica bloqueada até haver parecer governado.
8. Autorização: o item não pode ser validado antes da decisão "ratificado" (registrada por gestor com vínculo real).

**Inexigibilidade 003/2026**
1. Selecionar "Art. 74, III, f": aparecem os requisitos de notória especialização e capacitação. O item combinado antigo aparece como **opcional**, e o DFD fictício anexado continua no histórico.
2. Registrar o futuro contratado (CNPJ válido) e a razão da escolha. Baixar o DFD fictício **sem validá-lo**.
3. Não deve haver limite de valor.

**Perfis**
- O viewer só consulta.
- O operador não ratifica nem publica.
- Dispensar o parecer é uma decisão auditada do gestor.

Até que uma pessoa real execute o roteiro, a classificação de relatório das etapas humanas é `BLOCKED_HUMAN_REVIEW`.
