# Prompt 11.4 — Hotfix isolado de segurança em produção: cross-spawn 7.1.1

**Classificação final: `PRODUCTION_DEPLOYED_WITH_VERIFICATION_GAPS`**

O hotfix está em produção, com CI 5/5 na main, predeploy, ledger de migrations, validação de schema no boot e "Servidor pronto" registrados.
As lacunas são apenas de verificação, não de execução: `/healthz` e `/readyz` não puderam ser consultados (egress da sessão bloqueado) e o smoke MySQL não rodou localmente (sem daemon Docker), somente no gate de CI.

Escopo: exclusivamente o advisory GHSA-w3gc-668g-rf8f. Este relatório **não** declara resolvida a segurança de produção como um todo.

Data: 2026-12-05 (UTC).

---

## 1. Baseline

| Item | Esperado | Confirmado |
|---|---|---|
| main | `1bf7575c13060813bc9aca1311a8f9e43cd0b046` | ✅ idêntico (preflight e imediatamente antes do merge) |
| staging | `a84459e299cc074334b4e759944e93739645f2b1` | ✅ idêntico |
| Deploy de produção | `92bb030b` | ✅ `92bb030b-f00d-…`, SUCCESS, commit `1bf7575` |
| Hotfix anterior | PR #363 | ✅ squash `1bf7575` (cross-spawn 7.1.0 + dompurify 3.5.0) |
| Correção de referência | PR #365 / `04530dd` | ✅ commit obtido; só a parte de dependência (`package.json` + `pnpm-lock.yaml`) foi reproduzida |

Ruleset `Proteção da Branch Main` (ativo):
- PR obrigatório;
- histórico linear;
- sem force-push e sem deleção;
- 5 checks obrigatórios em modo estrito: `Typecheck + Lint (gate)`, `Testes Automatizados (gate)`, `Smoke MySQL + Isolamento (gate)`, `Build de Produção (gate)` e `Auditoria de Dependências (gate de não-regressão)`.

Railway, produção, serviço `licigov-pro`:
- origem `main`, com `checkSuites: true` (o deploy aguarda o CI);
- builder Railpack (Linux);
- `preDeployCommand: pnpm db:migrate:release`;
- 1 réplica.

## 2. Advisory confirmado

Fonte: npm bulk advisory API (a mesma base do `pnpm audit`).

| Campo | Valor |
|---|---|
| ID | GHSA-w3gc-668g-rf8f |
| Título | cross-spawn: Command injection on Windows when the command is not a plain program name or path |
| Severidade | High — CVSS 3.1 8.1 (`AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H`), CWE-78 |
| Faixas vulneráveis | `>=7.0.0 <7.1.1` e `<6.0.8` |
| Versão corrigida (linha 7) | **7.1.1** |

O lockfile não contém nenhuma versão 6.x de cross-spawn.
A consulta direta à API do GitHub/OSV foi bloqueada nesta sessão; a fonte usada foi a API do registry npm.

## 3. Exposição efetiva conhecida e limitações

Caminhos transitivos (`pnpm why`):

| Tipo | Caminho |
|---|---|
| prod | `archiver 7.0.1 → archiver-utils 5.0.2 → glob 10.4.5 → foreground-child 3.3.1 → cross-spawn` (também via `zip-stream`) |
| dev | `eslint 10.4.0 → cross-spawn` |

Avaliação:
- A falha é específica de Windows. A produção roda em Linux (Railway/Railpack).
- No caminho de produção, `foreground-child` é usado pela CLI (`bin`) do glob, não pela API de biblioteca que o archiver usa.
- Exposição efetiva em produção: **baixa ou não comprovada**. A atualização é preventiva e autorizada.
- **Nenhum teste de exploração em Windows foi executado** (o ambiente era Linux). Nenhuma prova de exploração foi feita contra produção.

## 4. Versões antes/depois

| Pacote | Antes (main `1bf7575`) | Depois (main `0fd2b92`) |
|---|---|---|
| cross-spawn | 7.1.0 | **7.1.1** (integrity `sha512-5C1f5EJP…tyA==`, igual ao registry e a `04530dd`) |
| override | `cross-spawn@>=7.0.0 <7.1.0: 7.1.0` | `cross-spawn@>=7.0.0 <7.1.1: 7.1.1` |
| dompurify | 3.5.0 | 3.5.0 (preservado) |
| demais overrides | — | inalterados (nanoid ×2, brace-expansion ×3, @xmldom/xmldom, body-parser) |

## 5. Diff

O diff líquido contra a main tem **2 arquivos, 7+/7−**:

- `package.json`: uma linha, a do override.
- `pnpm-lock.yaml`: 12 linhas — o override, a entrada `packages` (nome e integrity), a entrada `snapshots` e as referências em `eslint` e `foreground-child`.

Comparado a `04530dd`, ficou de fora a churn incidental de metadados `deprecated` de `@smithy/*`. Nenhuma outra versão mudou.

O hook pre-commit (Graphify) regenerou `graphify-out/` com ~36 mil linhas de churn alheia ao hotfix (grafo da main defasado em relação ao corpus).
O tratamento seguiu o precedente do #363: um commit próprio restaurou `graphify-out/` ao estado de `origin/main`.
O hook não foi desabilitado e os artefatos não foram adulterados; o hook ignora mudanças só em `graphify-out/`.

Não houve alteração em `server/`, `client/`, `shared/`, `drizzle/`, migrations, `security/audit-baseline.json` ou workflows.

## 6. Testes (locais, Linux, Node 22.23.5, pnpm 10.4.1)

| Verificação | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` após o patch | ✅ |
| Versões resolvidas | ✅ `cross-spawn@7.1.1` única; `dompurify@3.5.0` |
| `pnpm audit` (todas as severidades) | ✅ 147 → 146 advisories; **somente** GHSA-w3gc-668g-rf8f removida; nenhuma nova |
| `pnpm audit:gate` | ✅ 14 high/critical prod = 14 no baseline; baseline intacto |
| `pnpm check` (tsc) | ✅ |
| Lint | ✅ eslint (consumidor de cross-spawn) em arquivos reais. `lint-changed.sh` não roda em clone raso local; coberto pelo gate de CI |
| `pnpm build` | ✅ |
| `pnpm test` | ✅ 493 arquivos / 8988 testes aprovados, 0 falhas. **137 arquivos / 1165 testes pulados** (smokes MySQL sem banco local), **não contabilizados como aprovados** |
| Consumidor prod (archiver → glob) | ✅ ZIP com `append` + `directory()`: `unzip -t` sem erros e `zipfile.testzip()` = None |
| cross-spawn via foreground-child | ✅ `cross-spawn.sync('node', …)` resolve 7.1.1, status 0 |
| MySQL descartável local | **NOT_RUN** (sem daemon Docker no container). Coberto pelo gate `Smoke MySQL + Isolamento` (MySQL 8) no PR e na main, incluindo `test:smoke:security` |

## 7. Auditoria independente (somente leitura, agente separado)

Resultado: **PASS nos 8 itens; nenhum P0/P1**.

1. Diff restrito a `package.json` e `pnpm-lock.yaml`.
2. 7.1.1 está fora da faixa vulnerável.
3. Lockfile consistente: override igual nos dois arquivos, versão única, integrity igual ao registry, dependências satisfeitas.
4. Overrides preservados, incluindo dompurify 3.5.0.
5. Baseline sem alteração (blob `a86164d8`).
6. Nada em `drizzle/`, `server/`, `client/`, `shared/` ou `graphify-out` (árvore idêntica).
7. Nenhum commit ou patch-id em comum com `main..staging`; nenhuma funcionalidade de staging.
8. Sem P0/P1.

Correção ao relatório do auditor: ele classificou `foreground-child` como apenas dev/tooling. Na verdade ele está no caminho de **produção** via archiver (ver §3). A conclusão de baixa exposição se mantém pelo motivo da §3 (Windows + uso apenas pela CLI).

## 8. PR

- [#366](https://github.com/LeandroCardoso-cmyk/licigov-pro/pull/366): base `main` `1bf7575`; branch `fix/production-cross-spawn-security-7-1-1`, criada a partir da main (não de staging).
- 2 commits:
  - `2b51722` — patch + regeneração Graphify pelo hook;
  - `3f44cab` — reversão da churn do grafo.
- Estado: `mergeable_state: clean`, sem conflitos.
- A revisão automática do bot foi pulada por falta de créditos da organização. Ela não é um gate obrigatório.

## 9. HEAD final

`3f44cabdc8d354fcf9d2c3719ac92f6c7841153f`

## 10. CI

| Gate | PR (head `3f44cab`) | push main (`0fd2b92`) |
|---|---|---|
| Typecheck + Lint (gate) | ✅ | ✅ |
| Testes Automatizados (gate) | ✅ | ✅ |
| Smoke MySQL + Isolamento (gate) | ✅ | ✅ |
| Build de Produção (gate) | ✅ | ✅ |
| Auditoria de Dependências (gate de não-regressão) | ✅ | ✅ |
| Deploy (Preparação) | skipped (só roda na main) | ✅ |

## 11. Merge

Squash via API com `sha` esperado = `3f44cab`. Imediatamente antes, foram reconfirmados:
- main = `1bf7575`;
- head = `3f44cab`;
- 5/5 gates verdes;
- diff de 2 arquivos;
- estado `clean`.

As 10 condições do §11 do prompt foram atendidas.

## 12. SHA resultante

- main = **`0fd2b92991b116ea00b73a87a494d66473abac4d`**, linear sobre `1bf7575`.
- Árvore integrada: `git diff 1bf7575 0fd2b92` = somente `package.json` e `pnpm-lock.yaml`.
- `git diff 3f44cab 0fd2b92` = vazio.

## 13. Deploy

Deploy automático `eda09a2e-24fa-4fa0-ae76-b311667a3655`:

| Etapa | Evidência |
|---|---|
| Criação | 15:41:33Z, após o CI verde da main |
| Commit | `0fd2b92` |
| Status final | **SUCCESS** às 15:55:58Z |
| Região | asia-southeast1 |
| Instalação | log de build: `pnpm i --frozen-lockfile` → "Lockfile is up to date, resolution step is skipped", 1094 pacotes |
| Build | `pnpm run build` concluído |
| Lockfile implantado | o do commit `0fd2b92` (cross-spawn 7.1.1, dompurify 3.5.0). A versão instalada na imagem não foi listada linha a linha no log; a evidência é o lockfile congelado |
| Deployment anterior | `92bb030b` substituído pelo fluxo normal do Railway |

Não houve deploy nem rollback manual.

## 14. Predeploy

`scripts/predeploy-release.ts` via `MIGRATION_DATABASE_URL`:
- lock `licigov_pro_migrate_release` obtido;
- "Migrations aplicadas (ou já em dia)" em 49 ms;
- lock liberado;
- reference data V1 `noop` (setId=1, contentHash `332a9cb3…`);
- PRE-DEPLOY concluído em 73 ms.

**Nenhuma migration nova**: o diff não toca `drizzle/`, e o ledger estava em dia.

## 15. Boot

Sequência registrada:
1. `[BOOT][production] Iniciando LiciGov Pro v1.0.0`
2. `CONFIG APP_ENV=production | S3=✓ | AI=✓`
3. `[DB] ✓ Schema validado (ledger aplicado + estruturas críticas presentes) — sem mutação em runtime`
4. `Bootstrap concluído. Servidor pronto.`
5. `EmailDispatcher` iniciado
6. `ImportQueueService` recovery: 0 itens

## 16. Health e readiness

| Consulta | Resultado |
|---|---|
| `GET /healthz` | **NOT_VERIFIED** |
| `GET /readyz` | **NOT_VERIFIED** |

As requisições a `licigovpro.com.br` e `licigov-pro-production.up.railway.app` foram recusadas pelo proxy de egress desta sessão (HTTP 000).
Os logs HTTP do Railway não mostram requisições após o deploy, portanto não há evidência indireta.
O status SUCCESS do deploy e o "Servidor pronto" no boot **não** são tratados como prova de saúde integral.

Ação sugerida ao Owner: consultar `/healthz` e `/readyz` manualmente.

## 17. Logs

- Deploy logs após 15:55Z com filtro `error`/`warn`: **vazio**.
- `http-error-rate`, última hora: 7 requisições, 0 respostas 5xx, 0 respostas 4xx.

O volume é baixo, então a amostra é limitada.

## 18. Preservação de staging

- Staging continua em `a84459e`.
- O último deploy de staging continua sendo `3b23a0e2` (SUCCESS, 02:49Z, anterior a esta missão).
- Nenhuma ação desta missão tocou staging: sem push, sem deploy, sem variáveis.
- Possíveis operações dos Prompts 14.2/15 são independentes e não foram tocadas.

## 19. Preservação de dados reais

- Nenhum SQL manual, escrita em banco remoto, alteração de secrets/flags/policies/bindings ou operação sobre tenants.
- O único acesso ao banco de produção foi o predeploy canônico do próprio deploy automático: migrations no-op e reference data noop.
- A organização 1 (dados reais) não foi tocada.

## 20. Vulnerabilidades residuais (fora do escopo — encaminhar ao Owner)

- `pnpm audit` ainda lista **146 advisories**. Os 14 high/critical de produção são os do baseline existente: minimatch, fast-xml-parser, tar, @trpc/server, xlsx, drizzle-orm, lodash, tmp, glob, entre outros.
- Há outros itens high/critical de **dev/tooling** fora do escopo `--prod` do gate: vite, vitest/tinypool, pnpm (devDependency), postcss, rollup, browserslist e outros.
- Nenhum deles foi introduzido por este hotfix; o total caiu de 147 para 146.
- O baseline não foi alterado.
- Recomenda-se triagem separada pelo Owner, em especial:
  - `tar` (critical, transitivo);
  - `fast-xml-parser` (critical, baseline);
  - `@trpc/server` (baseline).
- Observação lateral: o grafo Graphify da main está defasado em relação ao corpus (churn de ~36 mil linhas ao regenerar). Isso não foi corrigido aqui por estar fora do escopo.
