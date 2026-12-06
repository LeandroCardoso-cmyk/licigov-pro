# PROMPT ADMIN-0.1 — Preservação do discovery e hotfix seletivo de segurança

> **Data:** 06/12/2026 · **Natureza:** hotfix seletivo na `main` + preservação documental. Sem merge, sem deploy, sem migrations,
> sem SQL remoto, sem alteração de dados/licenças/usuários reais, sem operação sobre a organização 1, staging intocada.
> **Evidências:** `MECHANISM_ONLY` — MySQL 8.0.46 local descartável, dados sintéticos.

## 1. Preservação do ADMIN-0
- Relatório: [`docs/audits/PROMPT_ADMIN_0_CONTROL_CENTER_DISCOVERY.md`](PROMPT_ADMIN_0_CONTROL_CENTER_DISCOVERY.md)
- Evidências do ADMIN-0: [`docs/audits/evidence/admin-0/`](evidence/admin-0/README.md)
- Evidências do ADMIN-0.1: [`docs/audits/evidence/admin-0-1/`](evidence/admin-0-1/)
- Branch documental: `claude/licigov-control-center-discovery-6gnh5r` (commits `7a26684`, `9a35b43` e o deste relatório). Sem PR documental.

## 2. Baselines revalidadas
| Item | Valor |
|---|---|
| main | `70d96c2d32af6300879b865ff2449c71fbd1e8dd` ✅ |
| staging | `7508f2f22f4e50f7f07d5c4792e5b711fcf2ea10` ✅ (PR #373 — Prompt 16, mergeado em 06/12/2026 21:48 UTC) |
| Impacto do Prompt 16 nos pontos do ADMIN-0 | **Nenhum** em `moduleLicensingRouter`, `businessDomains`, `commercialRouter`, `adminRouter`, `billingRouter`, telas comerciais. Relatório `PROMPT16_LICIGOV_MODULAR_AND_PRECOMMERCIAL_READINESS.md` confirma: licença **continua sem aplicação no backend**; a UI de parecer só oculta o pedido interno quando `licensed === false` explícito. Conclusões do ADMIN-0 permanecem válidas |

## 3. Hotfix
- **Branch:** `hotfix/admin-0-1-main-security` (worktree isolado a partir de `origin/main`; sem arquivos do discovery)
- **SHA:** `519ac215039e7dd4e1a85dc307c83ebad69bcf6f` (sem commits adicionais: CI verde na primeira execução)
- **PR:** [#374](https://github.com/LeandroCardoso-cmyk/licigov-pro/pull/374) → `main` (pronto para deliberação; **sem merge**)

### Arquivos alterados
| Arquivo | Frente | Origem |
|---|---|---|
| `server/routers/moduleLicensingRouter.ts` | A | idêntico à staging (SEC-04/LR-04) |
| `server/db/businessDomains.ts` | A | diff da staging (DATETIME + upsert na mesma linha + leitura determinística) |
| `server/routers/commercialRouter.ts` | B, C | `activateSubscription` desativado (LR-03 da staging); `registerEmpenho` novo contrato |
| `server/routers/billingRouter.ts`, `client/src/App.tsx`, `client/src/pages/Plans.tsx` | B | diff da staging (LR-07) |
| `client/src/pages/CommercialManagement.tsx`, `client/src/components/commercial/CommercialProposalsTable.tsx` | B, C | staging + envio de `valorEmpenhoReais`/observações; botão só em status registráveis |
| `client/src/components/commercial/RegisterEmpenhoDialog.tsx` | C | campo texto decimal, rótulos corretos |
| `server/domain/commercialCommitmentAmount.ts` (novo) | C | reutiliza `canonicalDecimalToCents` de `server/domain/money.ts` |
| `server/db/commercial.ts` | C | `registerProposalEmpenhoAudited` (transação + `FOR UPDATE` + auditoria) |
| `server/db/admin.ts`, `server/routers/adminRouter.ts` | D | `changePlatformAdminRoleAudited` |
| `client/src/pages/Admin.tsx` | D | diff da staging (`commercial.list`) + `onError` visível |
| `server/__tests__/unit/admin-0-1-hotfix.test.ts`, `server/__tests__/integration/admin-0-1-hotfix-mysql-smoke.test.ts` (novos) | todas | — |
| `.github/workflows/ci.yml` | — | passo do novo smoke no job `mysql-smoke` |
| `graphify-out/*` | — | atualização automática do hook de pre-commit (convenção do repositório) |

### Decisões dentro do escopo
- **Monetário:** contrato `valorEmpenhoReais: string` (texto como digitado) → centavos no servidor. Aceita `1500`, `1500.50`, `1500,50`, `1.500,50`, `R$ …`; recusa vazio, zero, negativo, >2 casas, `0.500`, `1,234`, notação científica, `NaN/Infinity` e > R$ 21.474.836,47 (limite do `INT`). O campo numérico antigo é recusado (`.strict()`) para nenhum cliente desatualizado gravar na escala errada.
- **Observações do empenho:** sem coluna própria e sem migration permitida → **impedimento de schema classificado**; alternativa segura: acrescentar a `observacoes` em bloco identificado (`[Empenho <nº> — <data>] …`), preservando o texto do solicitante, e registrar `observacoesAppended` na auditoria. Solução definitiva: tabela de empenhos (ADMIN-6 do discovery).
- **Correção de empenho existente:** permitida apenas em `pending|documents_sent|empenho_received`, com o valor anterior registrado **cru** na auditoria (sem reinterpretar a escala). Registros históricos não são alterados por nenhuma outra operação.
- **Último admin:** recusa só quando o rebaixamento deixaria zero admins (autorrebaixamento permitido se houver outro admin). Ator revalidado dentro da transação.

## 4. Resultados reais dos testes (locais)
| Execução | Resultado |
|---|---|
| Smoke ADMIN-0.1 contra a **main original** (baseline) | **21 falhas / 31** — reprodução dos defeitos (`evidence/admin-0-1/baseline-main-70d96c2-smoke.log.txt`) |
| Smoke ADMIN-0.1 no hotfix | **32/32** (3 execuções estáveis + verbose) |
| `pnpm test:smoke:security` (MySQL) | 41 arquivos, **416/416** |
| `pnpm test` (suíte completa) | **9096 passed**, 1197 skipped, 0 falhas (primeira rodada pegou colisão de ids de órgão com outro smoke — guard `mysql-smoke-isolation-guards` — corrigida) |
| `pnpm check` | ✅ |
| eslint `--max-warnings 0` nos arquivos alterados | ✅ |
| `pnpm build` | ✅ |
| `pnpm audit:gate` | ✅ 0 high/critical; `xlsx` 0.20.3 preservado; baseline vazia |

Cobertura demonstrada: RBAC (viewer/operator/manager/admin/owner recusados), tenant (sem membership e cross-tenant recusados; admin sem header → BAD_REQUEST), auditoria (licença, empenho, papel; falha ⇒ nada muda), monetário (150050), compatibilidade histórica (1501 preservado; correção audita o anterior), último admin, concorrência (corrida real `Promise.allSettled` + interleaving determinístico com lock externo).

### CI do PR #374 (head `519ac21`) — run [47711131715](https://github.com/LeandroCardoso-cmyk/licigov-pro/actions/runs/47711131715)
| Gate | Resultado |
|---|---|
| Typecheck + Lint | ✅ success |
| Testes Automatizados | ✅ success |
| Smoke MySQL + Isolamento (inclui `test:smoke:security` e o novo passo ADMIN-0.1) | ✅ success |
| Build de Produção | ✅ success |
| Auditoria de Dependências | ✅ success |
| Deploy (Preparação) | skipped (só na main após merge) |

PR `mergeable=true`, `mergeable_state=clean`. A revisão automática do `claude[bot]` foi pulada por falta de crédito de uso extra da organização (não bloqueante).

## 5. Auditoria independente (somente leitura)
Sem P0/P1. P2 corrigidos no próprio PR (teste de fail-closed da licença agora falha na auditoria **da mutação**; recusas visíveis na UI; `0.500`; faixa de data; botão por status; mensagens neutras; asserção cross-tenant). P2 residuais abaixo.

## 6. Riscos residuais
1. Auditoria da licença gravada **antes e fora** da transação do upsert (desenho da staging): se o upsert falhar, fica um registro de tentativa. Fail-closed preservado.
2. `licensed_modules` sem unicidade (org, domínio): ativações concorrentes do mesmo par podem duplicar linha; leitura determinística mitiga; unicidade exige migration (ADMIN-4).
3. `FOR UPDATE` sem índice em `users.role` trava `users` por milissegundos durante troca de papel.
4. Licença continua **sem enforcement** nos módulos (fora de escopo; LICIGOV-MODULAR).
5. Sem MFA e logout sem revogação server-side (P2 do discovery).
6. Upload de documentos da empresa e `fileUrl` livre em `uploadEmpenho/uploadContrato` continuam como no discovery (P1/P2 para ADMIN-1/5).
7. Merge do hotfix gerará conflito trivial em `graphify-out/*` e nos arquivos portados quando a main for reconciliada com a staging.

## 7. Plano de integração seletiva posterior na staging
A staging **já tem** as Frentes A e B. Faltam C e D (e os P2 da UI):
1. Após o merge do #374 na main (decisão do Owner), criar `fix/staging-admin-0-1-integrity` a partir de `origin/staging`.
2. Cherry-pick **apenas** dos trechos C/D: `server/domain/commercialCommitmentAmount.ts`, `registerProposalEmpenhoAudited` (`server/db/commercial.ts`), `registerEmpenho` (`commercialRouter.ts` — na staging o router já é `adminProcedure`: manter o guard da staging), `changePlatformAdminRoleAudited` (`server/db/admin.ts`) + `adminRouter.ts`, UI (`CommercialManagement`, `RegisterEmpenhoDialog`, `CommercialProposalsTable`, `Admin.tsx onError`), testes e passo de CI.
3. Não trazer da main: versões antigas de `moduleLicensingRouter`/`billingRouter` (a staging já é superset). Resolver `graphify-out/*` regenerando o grafo.
4. Rodar o smoke ADMIN-0.1 + `test:smoke:security` + suíte completa; PR → staging.

## 8. Plano de verificação pós-deploy (após autorização)
1. `/readyz` e `/healthz` verdes; deploy do SHA do merge.
2. Em **staging** com tenant sintético identificado: admin de plataforma ativa/desativa módulo via UI/API com `X-Organization-Id` sintético → linha em `licensed_modules` e evento `module_license_activate` em `audit_logs`.
3. Conta sintética de membro do órgão → `FORBIDDEN` e log `module_licensing_denied`.
4. `commercial.activateSubscription` e `billing.createCheckoutSession` → `FORBIDDEN LEGACY_ENDPOINT_DISABLED` (log `legacy_endpoint_disabled`); `/planos` → `/solicitar-proposta`.
5. Empenho em proposta **sintética**: `1.500,50` → `valorEmpenho = 150050`; evento `commercial_empenho_registered`.
6. Tentativa de rebaixar o último admin em ambiente sintético → mensagem de recusa na tela.
7. Produção: apenas verificação passiva (logs e health), sem escrita, sem organização 1.

## 9. Consulta futura somente leitura (NÃO executada)
Para o Owner avaliar registros históricos possivelmente afetados — **sem correção automática**:

```sql
-- (a) Todos os empenhos registrados, para conferência humana caso a caso contra o documento do empenho
--     (antes do hotfix o valor era gravado em REAIS arredondados numa coluna de centavos; não presumir que todos estão errados).
SELECT id, orgaoNome, numeroEmpenho, dataEmpenho, valorEmpenho, status, updatedAt
FROM proposal_requests
WHERE numeroEmpenho IS NOT NULL AND valorEmpenho IS NOT NULL
ORDER BY updatedAt DESC;

-- (b) Assinaturas criadas pelo caminho legado activateSubscription (B2):
SELECT id, adminId, createdAt, details
FROM audit_logs
WHERE action = 'other' AND details LIKE 'Assinatura ativada via empenho%';

SELECT s.id, s.userId, s.planId, s.status, s.currentPeriodStart, s.currentPeriodEnd, s.stripeSubscriptionId
FROM subscriptions s
WHERE s.stripeSubscriptionId IS NULL
ORDER BY s.createdAt DESC;

-- (c) Licenças potencialmente autoconcedidas por membros (antes do hotfix não havia auditoria de mutação):
SELECT organization_id, business_domain_code, plan, active, activation_date, expiration_date, correlation_id, created_at
FROM licensed_modules
ORDER BY created_at DESC;

-- (d) Linhas duplicadas de licença (org, domínio):
SELECT organization_id, business_domain_code, COUNT(*) n
FROM licensed_modules GROUP BY organization_id, business_domain_code HAVING n > 1;
```
Execução apenas com credencial somente leitura (`audit`/`backup` do SEC-DB) e autorização expressa; resultados tratados como **pendentes de verificação humana**.
