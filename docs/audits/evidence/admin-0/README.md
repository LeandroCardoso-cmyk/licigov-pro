# Evidências — PROMPT ADMIN-0 (reproduções locais)

> Classificação: **MECHANISM_ONLY** — testes programáticos em MySQL 8.0.46 **local e descartável**, dados **sintéticos**
> (organizações 996401/996402, usuários `syn-*@teste.local`). Nenhum acesso a staging/produção, nenhuma organização real.
> Os arquivos `.repro.ts.txt` são cópias dos testes usados (extensão `.txt` para não entrarem na suíte Vitest).

## Baselines da reprodução (06/12/2026)
- main `70d96c2d32af6300879b865ff2449c71fbd1e8dd` → banco `lg_main` (migrations da main)
- staging `7bfeb8f402348f7ecf48e7e3ba98f98901a82b82` → banco `lg_stg` (migrations da staging)
- (a staging foi depois avançada para `7508f2f2…` pelo PR #373 — Prompt 16; ver revalidação no ADMIN-0.1)

## Comandos
```bash
# worktrees descartáveis de cada ramo; dependências com pnpm install --frozen-lockfile --ignore-scripts
DATABASE_URL=mysql://<user>:<senha-local>@localhost:3306/lg_main npx drizzle-kit migrate
DATABASE_URL=mysql://<user>:<senha-local>@localhost:3306/lg_main JWT_SECRET=<local> APP_ENV=development \
  npx vitest run server/__tests__/repro/b1-licensing-repro.test.ts
# idem com lg_stg na worktree da staging; f-b3-repro.test.ts só na staging
```

## Resultados
| Arquivo | Ramo | sql_mode | Resultado |
|---|---|---|---|
| `b1.log.txt` | main | estrito (padrão MySQL 8) | viewer **desativa** módulo (sucesso); ativação falha por `Incorrect datetime value` em `created_at` (bug de data, não autorização); cross-tenant → FORBIDDEN |
| `b1-nonstrict.log.txt` | main | `NO_ENGINE_SUBSTITUTION` | viewer **ativa `enterprise` até 2099** (`validateLicense → licensed:true, active:true`) e desativa; cross-tenant → FORBIDDEN |
| `b1-stg.log.txt` | staging | estrito | viewer → FORBIDDEN em ativar e desativar; nada gravado (a falha de asserção do teste é o esperado: o teste afirmava a vulnerabilidade) |
| `fb3.log.txt` | staging | estrito | `parseFloat("1500.50")` → `valorEmpenho = 1501` (esperado 150050), `observacoes = null`; único admin rebaixa a si mesmo → admins 1 → 0 |

## Limitações
- Railway e bancos remotos não consultados; `sql_mode` de produção desconhecido.
- B2 (`activateSubscription` com `userId: proposalId`) confirmado por leitura de código, não reproduzido em banco.
- Sem E2E visual.
