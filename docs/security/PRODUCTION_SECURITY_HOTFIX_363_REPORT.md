# PROMPT 11.3 — Hotfix isolado de segurança em produção (PR #363)

**Classificação final: `PRODUCTION_SECURITY_HOTFIX_VERIFIED`** (escopo: exclusivamente as 3 vulnerabilidades abaixo)
Data: 2026-12-04 · Repositório: `LeandroCardoso-cmyk/licigov-pro`

## A. Baseline inicial
| Item | SHA completo |
|---|---|
| `main` (antes) | `559ab3e8dca3ec3ea69971e9425faafbfa0c8cb4` |
| `staging` | `e4ee3e23359d6d2581403430ba4463746e77d226` |
| PR #362 (squash em staging) | `b636c3587bca23d543851570d09695de9fb6d02f` (head `738017ea3a6f001d493c54d829a526acb5ae8d61`) |
| Produção Railway (antes) | deployment `c67b3754-cb66-4ac3-a5db-306058690a8a` SUCCESS @ `559ab3e` |
| Staging Railway | deployment `482ddb1d-4974-47eb-b752-ae5f375b684a` SUCCESS @ `e4ee3e2` |

Railway (projeto `licigov-pro`, serviço `licigov-pro`, ambiente `production`): fonte `main`, `checkSuites: true` (deploy só após CI verde), predeploy `pnpm db:migrate:release`.
Proteção de `main` (ruleset 10901430): PR obrigatório (0 aprovações), histórico linear, sem force-push/deleção, 5 checks obrigatórios estritos.

## B. Advisories e versões (confirmado por `pnpm audit` sobre o lockfile de `main` antes do hotfix)
| Pacote | Advisory | Sev. | Vulnerável | Antes | Depois |
|---|---|---|---|---|---|
| cross-spawn | GHSA-ghv9-86vm-4v8m (command injection, batch files no Windows) | critical | >=7.0.0 <7.1.0 | 7.0.6 | 7.1.0 |
| cross-spawn | GHSA-m6qr-m48x-3xhh (argument injection, Windows) | high | >=7.0.4 <7.1.0 | 7.0.6 | 7.1.0 |
| dompurify | GHSA-hrxw-jjj6-2g2j (SAFE_FOR_TEMPLATES bypass, nested `<form>`) | high | <3.5.0 | 3.4.17 | 3.5.0 |
| dompurify | GHSA-qm7q-q8h9-jg8q (efeito colateral, mesma família) | moderate | <3.4.18 | 3.4.17 | 3.5.0 |

Consumidores. `dompurify` vem de `streamdown → mermaid@11.12.0` e roda **no cliente**. O `mermaid` declara `dompurify ^3.2.5`, então a 3.5.0 está dentro do range.
`cross-spawn` vem de `archiver → archiver-utils → glob → foreground-child` em produção, e de eslint em desenvolvimento e CI. Exploração prática no servidor Linux é improvável, mas pipelines e máquinas Windows de desenvolvimento também consomem o pacote, por isso a correção foi tratada sem presumir baixa exposição.
Depois do hotfix o lockfile tem apenas `cross-spawn@7.1.0` e `dompurify@3.5.0`, sem nenhuma outra versão em nenhum caminho.

## C. Diff efetivo (`559ab3e..1bf7575`)
`package.json` (+2/−1) e `pnpm-lock.yaml` (+11/−10), nada mais.
- `pnpm.overrides`: `"dompurify": "3.4.17"` → `"3.5.0"`; novo `"cross-spawn@>=7.0.0 <7.1.0": "7.1.0"`.
- Lockfile: apenas o bloco `overrides`, as entradas/snapshots de cross-spawn e dompurify e as 3 referências (eslint, foreground-child, mermaid).

## D. Comparativo com o PR #362
- O patch de `b636c35` (package.json + lockfile) aplicou **limpo** sobre `main`. O bloco `overrides` de main era idêntico ao de staging antes do #362.
- O blob do lockfile resultante é **idêntico** ao de `b636c35:pnpm-lock.yaml` (`5ffffa47…`), e as duas bases tinham o mesmo blob `6153660`.
- O #362 também trazia `graphify-out/*`, um grafo regenerado automaticamente. Esses arquivos foram **excluídos**. O hook de pre-commit os regenerou no 1º commit da branch, e o 2º commit restaurou o estado de main sem force-push. O squash final contém só os 2 arquivos.

## E. Testes e gates
Execução local em worktree isolada a partir de `559ab3e`:
| Gate | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | ✅ |
| `pnpm audit:gate` | ✅ 14 high/critical = baseline 14, sem novas |
| `pnpm check` (tsc) | ✅ |
| `pnpm build` | ✅ (`mermaid.core-CD4yZ9yZ.js` contém `version="3.5.0"`) |
| `pnpm test` | ✅ 493 arquivos / 8988 testes passaram (137 arquivos de smoke MySQL pulados nessa execução, sem DB) |
| MySQL 8 descartável (docker): `db:migrate:release` | ✅ |
| `test:smoke:security` (isolamento multi-tenant/RBAC) | ✅ 41/41 arquivos |
| Smokes reconciliation, procurement-create e direct-contract-shadow | ✅ 3/3 (12 testes) |
| Chromium real, DOMPurify `SAFE_FOR_TEMPLATES` + reparse | Payload `<form><form>$</form>{7*7}</form>`: **bypass reproduzido em 3.4.17** (`${7*7}` remontado), **neutralizado em 3.5.0**. Mais 7 variantes de template e 5 vetores XSS clássicos, todos seguros em 3.5.0 |
| Chromium real, Mermaid pela cadeia ESM do app (bundle com DOMPurify 3.5.0) | ✅ fluxograma DFD→ETP→TR→Edital renderiza; rótulo com `onerror` sanitizado; sem erros de página |
| Markdown (`DocumentMarkdownView.render.test.ts`, na suíte) | ✅ |
| ZIP / archiver (append, glob, directory) + `unzip -t` | ✅ íntegro |
| `cross-spawn.sync` 7.1.0 com argumentos com espaço/aspas | ✅ |

O lint de não-regressão local não rodou: o repositório é um clone raso e o script exige merge-base. O gate correspondente do CI rodou e passou.

CI do PR (run 47405900057, head `3858205`): Typecheck + Lint ✅ · Testes ✅ · Smoke MySQL + Isolamento ✅ · Build ✅ · Auditoria de Dependências ✅.
CI de `main` pós-merge (run 47409367007, `1bf7575`): os 5 gates ✅ e Deploy (Preparação) ✅.

## F. Auditoria independente (somente leitura, proporcional ao diff)
Sem P0 e sem P1. Confirmou:
- escopo restrito;
- lockfile idêntico ao do #362;
- nenhuma versão vulnerável remanescente;
- o range do override não captura outras majors;
- dompurify 3.5.0 dentro do range declarado pelo mermaid;
- baseline, migrations e código intocados.

Os dois P2 foram tratados: o commit ficou restrito aos 2 arquivos, e o gate de auditoria rodou localmente e no CI.

## G. PR, HEAD e merge
- PR: https://github.com/LeandroCardoso-cmyk/licigov-pro/pull/363, com base `main` e branch `fix/production-security-hotfix`.
- HEAD testado: `38582054345deb89f26c974889acd6e89e5c477f`. O PR estava `mergeable_state: clean`.
- Merge **squash** com `sha` fixado no HEAD esperado. O revisor automático foi pulado (sem crédito); não há aprovação exigida pela regra.

## H. SHA final de `main`
`1bf7575c13060813bc9aca1311a8f9e43cd0b046`. A árvore é idêntica à do HEAD testado `3858205`.

## I. Deploy de produção (pipeline canônico, sem ação manual)
- Deployment `92bb030b-f00d-45ab-b1d6-c4febaf0eb3d`: **SUCCESS**, commit `1bf7575`, branch `main`.
- Build: `pnpm i --frozen-lockfile` reportou "Lockfile is up to date". O artefato `mermaid.core-CD4yZ9yZ.js` tem o mesmo hash de conteúdo do build local verificado com DOMPurify 3.5.0.
- Predeploy, via `MIGRATION_DATABASE_URL` sob lock:
  - "Migrations aplicadas (ou já em dia)" em 63 ms;
  - reference data `noop` (setId=1, contentHash `332a9cb3…`);
  - nenhuma migration nova.
- Boot: `APP_ENV=production`, **"Schema validado (ledger aplicado + estruturas críticas presentes) — sem mutação em runtime"**, "Bootstrap concluído. Servidor pronto.", EmailDispatcher e ImportQueue normais.
- Logs desde o boot: nenhuma entrada `error` nem `warn`.
- Health: o Railway marcou o deploy como SUCCESS. `/healthz` e `/readyz` não puderam ser consultados diretamente, porque o proxy do sandbox bloqueia `licigovpro.com.br`. Também não havia tráfego HTTP registrado na janela observada.

## J. Staging preservada
`staging` = `e4ee3e2` (inalterada). O deployment de staging `482ddb1d` (SUCCESS @ `e4ee3e2`) continua sendo o mais recente desse ambiente.

## K. Ausência das evoluções dos PRs #360 e #361
O diff `559ab3e..1bf7575` contém apenas `package.json` e `pnpm-lock.yaml`. Não há nenhum arquivo de `server/`, `client/`, `shared/`, `drizzle/` ou `docs/audits/PROMPT11*`/`PROMPT12*`. Os commits `1bf2874` e `e4ee3e2` não são ancestrais de `main`.

## L. Riscos residuais e vulnerabilidades preexistentes
- O baseline continua com **14** advisories high/critical de produção conhecidos (`security/audit-baseline.json`, inalterado). O `pnpm audit` completo lista 144 advisories de todas as severidades. **Esta missão não declara resolvida a segurança de produção como um todo**, apenas as 3 vulnerabilidades tratadas.
- O override de `dompurify` é global e fixo em `3.5.0`. Atualizações futuras do mermaid precisarão revisar esse pin.
- O bundle pré-compilado `mermaid.min.js` do pacote embute DOMPurify 3.2.6, mas **não é servido** pelo app: o Vite usa o build ESM com a dependência resolvida, como o hash do artefato mostra.
- Health HTTP não foi verificado diretamente (ver I).

## M. Preservação dos dados reais
- Nenhuma escrita em banco remoto e nenhum SQL manual.
- Nenhuma operação em tenant remoto, inclusive a organização 1 (Moreira Sales).
- Nenhuma alteração em secrets, variáveis, flags, policies ou bindings, e nenhum deploy ou rollback manual.
- Testes mutáveis rodaram apenas em MySQL 8 local descartável (docker), com tenants sintéticos das fixtures.
- Em produção, o único passo que tocou o banco foi o predeploy canônico, que resultou em no-op (migrations em dia, reference data `noop`).
