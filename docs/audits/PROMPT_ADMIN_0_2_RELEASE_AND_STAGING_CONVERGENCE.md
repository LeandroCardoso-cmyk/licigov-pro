# PROMPT ADMIN-0.2 — Liberação do hotfix ADMIN-0.1 em produção e convergência seletiva da staging

> **Data:** 06/12/2026 · **Natureza:** merge autorizado do PR #374 na `main`, verificação somente leitura do deploy de produção,
> convergência seletiva das Frentes C e D na `staging` (PR #375) e verificação somente leitura do deploy de staging.
> **Evidências:** `MECHANISM_ONLY` — testes locais em MySQL 8 descartável com dados sintéticos; verificações remotas apenas por leitura
> (Railway: deployments, logs, taxa de erro HTTP; HTTP GET em endpoints públicos de saúde e `/planos`).
> **Homologação humana:** `NOT_VERIFIED`. **Liberação comercial:** não declarada.

## 1. Estado inicial
| Item | Valor |
|---|---|
| main | `70d96c2d32af6300879b865ff2449c71fbd1e8dd` (conferido antes do merge) |
| PR #374 head | `519ac215039e7dd4e1a85dc307c83ebad69bcf6f` (conferido; 5/5 gates) |
| staging | `7508f2f22f4e50f7f07d5c4792e5b711fcf2ea10` (PR #373 — Prompt 16) |

## 2. Fase A — merge do PR #374
- Squash merge condicionado ao SHA `519ac21…` → commit **`772ab15b067a586e9ebad1110b950edce0548d1d`** na `main`.
- Árvore do merge idêntica à do head validado.
- Nenhum outro PR mergeado na `main`.

## 3. Fase B — verificação do deploy de produção (somente leitura)
| Verificação | Resultado |
|---|---|
| CI pós-merge da `main` (run 47714259064, SHA `772ab15`) | ✅ 5/5 gates + Deploy (Preparação) `success` — inclui o passo "Smoke — ADMIN-0.1" |
| Deployment Railway `1ea9c3be-8492-4116-8a60-e125d3c144a3` | ✅ `SUCCESS` no commit `772ab15` (WAITING até o CI → BUILDING → SUCCESS às 23:26 UTC); deploy anterior `211148f8` → `REMOVED` |
| Build | ✅ vite build concluído |
| Predeploy — migrations | ✅ lock `licigov_pro_migrate_release` obtido/liberado; "Migrations aplicadas (ou já em dia)" em 106 ms — **nenhuma migration nova** |
| Schema no boot | ✅ `[BOOT][production][DB] ✓ Schema validado (ledger aplicado + estruturas críticas presentes) — sem mutação em runtime` |
| `/livez` · `/healthz` · `/readyz` | ✅ 200 · 200 (`database: ok`) · 200 (`database: ok`); uptime 263 s (nova instância) |
| Taxa de 5xx (última hora) | ✅ 0 erros em 87 requisições |
| `/planos` | ✅ navegador headless (GET apenas) termina em `/solicitar-proposta` |

## 4. Fases C e D — convergência seletiva na staging
- **Branch:** `fix/staging-admin-0-1-integrity`, criada a partir de `origin/staging` (`7508f2f`) num worktree isolado.
- **Frentes A e B já existiam na staging**, com guards superiores: `platformLicensingProcedure`, `toDbDatetime`, LR-03 e LR-07. Não foram tocadas; o smoke apenas as cobre.
- **Frente C:** empenho em centavos, `registerProposalEmpenhoAudited`, input `.strict()` e diálogo textual. O bloco `registerEmpenho` foi reconstruído a partir do arquivo da staging, mantendo `adminProcedure`.
- **Frente D:** `changePlatformAdminRoleAudited` e `applyPlatformAdminRoleChange`.
- **Testes e CI:** os dois testes novos e o passo de CI depois de `test:smoke:security`.
- **Grafo:** Graphify atualizado pelo hook canônico; `.graphify_root` permanece `"."`.
- **Arquivos (12, mais `graphify-out/*`):**
  - `.github/workflows/ci.yml`
  - `client/src/components/commercial/CommercialProposalsTable.tsx`
  - `client/src/components/commercial/RegisterEmpenhoDialog.tsx`
  - `client/src/pages/Admin.tsx`
  - `client/src/pages/CommercialManagement.tsx`
  - `server/__tests__/integration/admin-0-1-hotfix-mysql-smoke.test.ts`
  - `server/__tests__/unit/admin-0-1-hotfix.test.ts`
  - `server/db/admin.ts`
  - `server/db/commercial.ts`
  - `server/domain/commercialCommitmentAmount.ts`
  - `server/routers/adminRouter.ts`
  - `server/routers/commercialRouter.ts`
- **Preservados:**
  - migration 0321 (nenhum arquivo em `drizzle/`);
  - SheetJS 0.20.3 (CDN oficial);
  - Prompt 16 / LICIGOV-MODULAR;
  - governança do Prompt 16.

### Validação local (MySQL 8 descartável `lg_sfix`, 322 migrations até a 0321)
| Verificação | Resultado |
|---|---|
| Smoke ADMIN-0.1 (licenciamento, legado, conversão 150050, valores históricos, rollback de auditoria, concorrência, RBAC, isolamento, último admin) | ✅ 32/32 em 2 execuções |
| `test:smoke:security` | ✅ 488/488 (50 arquivos) |
| Smokes Prompt 16 / P15 / 0321 | ✅ 16/16 |
| Suíte completa (`pnpm test`, sem banco, como no CI) | ✅ 9525 passed, 0 falhas |
| `pnpm check` · lint dos arquivos alterados · `pnpm build` · `audit:gate` | ✅ · ✅ · ✅ · ✅ (0 high/critical; xlsx ≥ 0.20.2 verificado) |
| Auditoria independente somente leitura do delta | ✅ **sem P0/P1**; 4 P2 (seção 7) |

## 5. Fase E — PR, merge e deploy da staging
| Item | Valor |
|---|---|
| PR | [#375](https://github.com/LeandroCardoso-cmyk/licigov-pro/pull/375) → `staging`; base `7508f2f`, head `321f50e3e80b306868f2af7b6ca0d2c82f44e8e9` (sem commits de correção) |
| Gates | ✅ Typecheck + Lint, Testes Automatizados, Smoke MySQL + Isolamento (inclui "Smoke — ADMIN-0.1" e "Parecer externo e independência modular (Prompt 16)"), Build de Produção, Auditoria de Dependências. Deploy (Preparação) `skipped` (só roda na main) |
| Revisão automática | O bot de code review foi pulado por falta de créditos extras da organização; não houve achados a tratar |
| Merge | Squash condicionado ao SHA `321f50e…` → **`56f874c89904cc28821c1e0cfa3e3c95a2afc30a`**; árvore idêntica ao head validado (diff 0 linhas) |
| Deploy staging `76dcbcec-451d-4871-a1fa-770b0ef6adf7` | ✅ `SUCCESS` em `56f874c`. Predeploy: lock ok, migrations em dia (90 ms), reference set `noop` (draft, não ativado). Boot: schema validado sem mutação em runtime |
| `/livez` · `/healthz` · `/readyz` (staging) | ✅ 200 · 200 · 200 (`database: ok`); uptime 102 s |
| `/planos` (staging) | ✅ termina em `/solicitar-proposta` |
| 5xx staging | Sem tráfego na janela (0 requisições), portanto sem amostra. Não é declarado como PASS de taxa de erro |
| CI pós-merge na staging | Não aplicável: o workflow não roda em push para `staging` |

Nenhuma homologação mutável foi executada.

## 6. Segurança e conformidade com o escopo autorizado
Nada do que segue foi feito:
- merge de outro PR na `main`;
- deploy ou rollback manual;
- SQL remoto;
- migration nova ou alterada;
- `db:push` remoto;
- escrita em tenants;
- alteração de usuários, permissões, licenças ou propostas reais;
- operação sobre a organização 1;
- alteração de secrets, flags ou configuração de infraestrutura;
- reconciliação de dados históricos;
- promoção integral da staging;
- ADMIN-1;
- homologação simulada;
- publicações externas;
- force push ou bypass de hooks.

Em produção, as únicas interações foram leituras: GET em endpoints públicos e consultas de metadados e logs do Railway.

## 7. Riscos residuais (preservados, sem correção nesta missão)
- Atomicidade entre auditoria e mutação no licenciamento, e unicidade de `licensed_modules`. Ambas são **requisitos antes de qualquer enforcement comercial**.
- Enforcement comercial; MFA e sessões; upload de documentos da empresa; novo modelo de papéis; reconciliação histórica.
- Prompt 16 P2-5: exclusão de arquivo referenciado após perda da confirmação.
- **P2 da auditoria do delta:**
  1. `users.role` sem índice. O `FOR UPDATE` do conjunto de admins pode travar a tabela `users` durante a transação curta de promoção ou rebaixamento.
  2. `ipAddress` VARCHAR(45). Um IP excepcionalmente longo faz a auditoria falhar em modo fail-closed.
  3. Arquivos não rastreados antes do commit. Resolvido: incluídos no commit.
  4. O autorrebaixamento só reflete na UI depois de recarregar a página. Cosmético e pré-existente.

## 8. Classificação por ambiente
| Ambiente | Classificação |
|---|---|
| main / produção | **Hotfix ADMIN-0.1 liberado e tecnicamente confirmado** (CI 5/5, deploy SUCCESS, saúde ok, 0% 5xx). Homologação humana `NOT_VERIFIED` |
| staging | **Convergida seletivamente** (Frentes C/D, Prompt 16 preservado, deploy SUCCESS, saúde ok). Homologação humana `NOT_VERIFIED` |
| Liberação comercial | Não declarada |

## 9. Próximo passo
**ADMIN-1**, que não foi iniciado. Antes de qualquer enforcement comercial, tratar a atomicidade auditoria/mutação do licenciamento e a unicidade de `licensed_modules`.

## 10. Evidências
[`docs/audits/evidence/admin-0-2/`](evidence/admin-0-2/):
- smoke ADMIN-0.1 na staging (duas execuções);
- `test:smoke:security`;
- smokes P16/P15/0321;
- trecho final da suíte completa;
- `audit:gate`.
