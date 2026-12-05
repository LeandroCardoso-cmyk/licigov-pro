# PROMPT 11.5.1 — Integração controlada do PR #368 e propagação das correções de segurança para staging

| Campo | Valor |
|---|---|
| Data | 2026-12-05 |
| Repositório | `LeandroCardoso-cmyk/licigov-pro` |
| Produção | **PRODUCTION_DEPLOYED_WITH_VERIFICATION_GAPS** |
| Staging | **STAGING_SECURITY_PROPAGATION_VERIFIED** |
| Missão consolidada | **SECURITY_HARDENING_PROPAGATED_WITH_VERIFICATION_GAPS** |

A integração é técnica. Não houve homologação funcional nem comercial, e nenhuma funcionalidade de staging foi promovida para produção.

---

## A. Baseline inicial (revalidada antes de qualquer operação)

| Item | Valor esperado (prompt) | Valor confirmado |
|---|---|---|
| `main` | `0fd2b92991b116ea00b73a87a494d66473abac4d` | igual ✅ |
| `staging` | `a84459e299cc074334b4e759944e93739645f2b1` | igual ✅ |
| PR #368 | aberto, base `main`, HEAD `ffa008b1e49b4d0c05d94e17c45f42134b21bf9d` | igual; `mergeable_state: clean` ✅ |
| Deploy de produção | `eda09a2e-24fa-4fa0-ae76-b311667a3655` | SUCCESS (`0fd2b92`) ✅ |
| Deploy de staging | `3b23a0e2-6f16-4367-886b-6df9520eb8ae` | SUCCESS (`a84459e`) ✅ |
| Ruleset | "Proteção da Branch Main" (10901430) | ativo, inalterado ✅ |

**PRs abertos no início da missão:**
- #367 (Prompt 15 → staging).
- #343, #341, #337, #328, #319, #296 e #290: PRs de outras frentes, não tocados.
- Não havia PR aberto para os Prompts 14.2 e 14.3.

## B. Gate de produção (PR #368)

**Diff efetivo**, conferido pela API do GitHub:
- `package.json` (+24/−12)
- `pnpm-lock.yaml` (+759/−416)
- `security/audit-baseline.json` (+19/−13)
- `docs/security/PROMPT11_5_DEPENDENCY_SECURITY_HARDENING_REPORT.md` (+267)

`git diff 0fd2b92..ffa008b -- drizzle server client shared .github` saiu **vazio**: o PR não tem migrations, código funcional nem workflow.

**Checks no HEAD `ffa008b`:** os 5 gates passaram — Typecheck + Lint, Testes Automatizados, Smoke MySQL + Isolamento, Build de Produção e Auditoria de Dependências. "Deploy (Preparação)" ficou `skipped`, como esperado fora da main.

**Versões resolvidas no lockfile do PR:**
- @trpc/server, client e react-query **11.8.0**
- drizzle-orm **0.45.2**
- fast-xml-parser **5.12.1**
- lodash e lodash-es **4.18.1**
- cross-spawn **7.1.1** (#366)
- dompurify **3.5.0** (#363)
- body-parser **1.20.9**
- @xmldom/xmldom **0.8.15**
- tmp **0.2.7**
- glob **10.5.0** (a linha 7.x fica em 7.2.3)
- minimatch **3.1.5 / 5.1.9 / 9.0.9** (10.2.5 já estava presente)
- nanoid **3.3.20** (postcss)

Não há versões posteriores inesperadas na árvore.

**Auditoria reaproveitada:** a do Prompt 11.5 (11/11 PASS, sem P0/P1) continua válida, porque o HEAD integrado é exatamente o HEAD auditado. Também segue válida a verificação de exposição:
- tRPC: o advisory só é alcançável via `experimental_nextAppDirCaller`, que o projeto não usa (NOT_REACHABLE).
- drizzle: o projeto não monta identificadores dinâmicos (LOW).
- fast-xml-parser: só processa respostas do S3 (LOW).

**Verificações adicionais desta missão:**
- Grep dirigido em `server/`: não há `sql.identifier`, `escapeName`, `.as('…')`, `experimental_nextAppDirCaller`, `formDataToObject`, `contentTypeParsers`, nem uso direto de fast-xml-parser ou `lodash.template`.
- O tRPC é servido somente por `@trpc/server/adapters/express`.

**Baseline:** as únicas exceções são GHSA-4r6h-8v6p-xvw6 e GHSA-5pgg-2g8v-p4x9 (xlsx). Não surgiu advisory novo: o audit-gate passou no CI do HEAD e no CI pós-merge.

**Riscos:** o xlsx continua como risco conhecido e anterior ao PR, não como regressão. O fast-xml-parser e o lodash-es são forçados por override acima do pin exato do consumidor (P2, já registrado no 11.5).

## C. Integração da main

| Campo | Valor |
|---|---|
| PR | #368 |
| HEAD testado | `ffa008b1e49b4d0c05d94e17c45f42134b21bf9d` |
| Merge | squash via API com `sha=ffa008b…` (equivalente a `expectedHeadSha`); `merged: true` |
| Novo `main` | **`c52aadec0171ab09d277ea7cbad499b8038f1d4c`** |
| Identidade da árvore | tree `c52aadec^{tree}` = tree `ffa008b^{tree}` = `d1194f3b047cf04b8cc3acc65b8a4e63f2962c38` ✅ |
| CI pós-merge (push em main) | os 5 gates passaram; "Deploy (Preparação)" ✅ |

## D. Deployment de produção

| Campo | Valor |
|---|---|
| Deployment | `776ee8ab-a599-4a7f-9b9d-cf2c9c9320a1`. Ficou em WAITING até o check suite concluir; depois BUILDING e **SUCCESS** às 17:44:08Z. O anterior `eda09a2e` passou a REMOVED |
| SHA | `c52aadec0171ab09d277ea7cbad499b8038f1d4c` (branch `main`) |
| Instalação | `pnpm i --frozen-lockfile`: "Lockfile is up to date, resolution step is skipped" |
| Build | `vite build` "built in 13.54s"; `dist/index.js` 4.4 MB |
| Predeploy | `db:release:predeploy`: "Migrations aplicadas (ou já em dia)" em 56 ms; reference data `noop` (setId=1, contentHash `332a9cb3…`). **Nenhuma migration nova** |
| Boot | `[BOOT][production][DB] ✓ Schema validado (ledger aplicado + estruturas críticas presentes) — sem mutação em runtime`; `Bootstrap concluído. Servidor pronto.`; `S3=✓ AI=✓` |
| Logs (17:43Z em diante) | nenhuma entrada `error` ou `warn`; nenhum erro de tRPC, auth, MySQL, Drizzle, XML, AWS SDK ou S3 |
| HTTP (1 h) | 4 requisições, 4×2xx, **0×5xx**. Após o deploy, houve tráfego externo com HTTP 200 em `GET /` (17:45:54Z) e `GET /index.php` (17:46:03Z) |
| `/healthz` e `/readyz` (`licigovpro.com.br` e `licigov-pro-production.up.railway.app`) | **NOT_VERIFIED**. O proxy desta sessão recusa os dois hosts (HTTP 000 / `connect_rejected` 403) às 17:51:32Z e 17:55:23Z. Não houve contorno |
| Evidência indireta | `railway.json` define `healthcheckPath: "/readyz"`, e o Railway só promove para SUCCESS após o healthcheck responder. Isso é evidência indireta, não uma observação HTTP feita por esta missão |

**Limitações:**
- A amostra de tráfego é mínima: 4 requisições em 1 hora, observadas entre 17:44Z e cerca de 17:56Z. Isso **não** prova ausência de regressão em fluxos autenticados.
- Não houve teste de escrita em produção.

**S3 real em produção: `S3_REAL_NOT_VERIFIED`.**
- O probe canônico somente leitura existe: a procedure pública `system.health` (`server/_core/systemRouter.ts` → `storageHealthCheck()` → `HeadBucket`). Ela não cria, lê nem apaga objetos e não toca dados de tenant.
- Esse probe fica atrás do mesmo domínio bloqueado. O Owner pode consultá-lo de um navegador: `https://licigovpro.com.br/api/trpc/system.health?input=%7B%22json%22%3A%7B%7D%7D`, esperando `s3:true`.

## E. Propagação seletiva para staging

**Branch e base:** `fix/staging-security-hardening-wave1`, a partir de `staging` `a84459e`, confirmado no momento da execução.

**Comparação inicial:**
- O `package.json` de staging era igual ao da main pré-merge, exceto pelo script `test:smoke:security` (staging tem mais 5 suítes).
- O lockfile de staging diferia em apenas 6 linhas (metadados `deprecated` de @smithy/core e @smithy/smithy-client).

**Método:**
1. O delta de `package.json` do #368 foi reaplicado como patch: `pnpm.overrides` integral da main, mais `pnpm add` dos bumps com as versões **exatas** validadas no 11.5.
2. Uma primeira tentativa com `pnpm install` livre resolveu versões mais novas dentro das faixas: tRPC 11.36.5, drizzle 0.45.4 e tailwind 4.3.5. Essas versões não estavam testadas, e **a resolução foi descartada**. O lockfile de staging foi restaurado e regenerado com as versões fixadas.
3. Resultado: o conjunto de pacotes resolvidos é **idêntico** ao da main `c52aadec` (1245 pacotes; nenhum só em um dos lados).
4. O texto do lockfile difere da main apenas em pontos cosméticos: os 2 avisos `deprecated` do @smithy (já presentes em staging) e 3 referências `@types/estree` 1.0.8 → 1.0.11 (só tipos; as duas versões existem nos dois lockfiles).
5. Nenhum pacote próprio de staging foi removido: eram 1209 pacotes antes e são 1245 depois. Todas as remoções e adições decorrem dos bumps; por exemplo, sai `tar` e entram as dependências novas do fast-xml-parser 5.12.
6. `pnpm install --frozen-lockfile` ✅.

**Baseline:**
- O arquivo de staging tinha as **mesmas 14 entradas** da main.
- `pnpm audit --prod` na árvore de staging mostrou as 12 removidas ausentes, e as únicas high/critical restantes são as 2 do xlsx.
- Resultado: baseline 14 → **2**, só com remoções e o histórico em `prunedWave1`. Nada foi adicionado e `scripts/audit-gate.mjs` não foi alterado.

**Diff do PR #369:**
- `package.json` (36 linhas)
- `pnpm-lock.yaml` (+753/−428)
- `security/audit-baseline.json` (32 linhas)

O `graphify-out` regenerado pelo hook foi revertido para o estado de staging; o hook não foi desabilitado e `.graphify_root` não foi commitado.

## F. Testes

### Branch de propagação `7501e37` — local

Ambiente: Linux, Node 22.23.5, pnpm 10.4.1 e MySQL 8.0.46 **descartável e local**. Nenhum banco remoto foi usado.

| Comando | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | ✅ |
| `pnpm check` (tsc) | ✅ rc=0 |
| `pnpm build` | ✅ rc=0 |
| `pnpm test` | **513 arquivos / 9.276 testes aprovados, 0 falhas**. 146 arquivos / 1.245 testes pulados (smokes MySQL, que exigem `DATABASE_URL`), **não contabilizados** |
| Sequência do job "Smoke MySQL + Isolamento" de **staging**: `db:migrate:release`, 62 suítes individuais, o lote r9/templates/edital e `test:smoke:security` com 46 suítes | **141 arquivos / 1.193 testes aprovados, 0 falhas, 0 pulados** |
| `pnpm audit:gate` | ✅ (2 high/critical de prod; baseline permite 2) |

A sequência de smokes cobre os seguintes temas:
- **Segurança:** RBAC, isolamento multi-tenant, transações/CAS/concorrência, replay/idempotência, provenance e lineage.
- **Documentos e ingestão:** importação documental e ingestão, composição documental institucional, exportação consolidada, modelos institucionais e BLL (R1/R2) e reference data.
- **Itens e contratação:** Itens Inteligentes, Pesquisa de Preços, Contratação Direta (P13) e parecer jurídico com validade material (P14.1).
- **Prompt 12:** integridade cognitiva.

A exportação DOCX/PDF, a geração de ZIP e o AWS SDK com parsing XML são cobertos por testes unitários na suíte `pnpm test`. A reprodução S3/ZIP com handler simulado do 11.5 continua válida, porque o conjunto de pacotes é idêntico.

`lint-changed.sh` não existe em staging. O lint efetivo é o do gate de CI "Typecheck + Lint" (✅).

### CI

| Execução | Resultado |
|---|---|
| PR #368 HEAD `ffa008b` | os 5 gates ✅ |
| main `c52aadec` (push) | os 5 gates ✅, Deploy (Preparação) ✅ |
| PR #369 HEAD `7501e37` (run 47548360720) | os 5 gates ✅ |

Não há testes falhos nem novos. Nenhum teste foi alterado.

## G. Auditoria independente (propagação)

Auditor separado, somente leitura, focado no delta `origin/staging...7501e37`. Resultado: **9/9 PASS, sem P0/P1.**

| Item | Resultado |
|---|---|
| Diff restrito aos 3 arquivos esperados | PASS |
| Correções presentes e versões antigas ausentes no lockfile | PASS |
| Overrides compatíveis com os consumidores | PASS, com P2: fast-xml-parser sobre `@aws-sdk/xml-builder` (pin 5.2.5) e lodash-es sobre `chevrotain` (pin 4.17.21). Mesma major e mesmo arranjo da main |
| Lockfile consistente com `package.json` (118 specifiers; overrides idênticos) | PASS |
| Nenhuma dependência de staging perdida | PASS |
| `package.json` igual ao da main, exceto `test:smoke:security`; mesmo conjunto de pacotes | PASS. P2 cosmético: `deprecated` e `@types/estree` |
| Baseline só reduzida, sem adição; `audit-gate.mjs` intocado | PASS |
| Nada das branches dos Prompts 14.3 e 15 | PASS |
| Uso de APIs alteradas em `server/` | PASS. P2: smoke S3 recomendado |

**P2 residuais**, todos não impeditivos:
- Overrides fora do pin exato do consumidor.
- Moderadas de glob e minimatch, que só se corrigem em major fora da faixa.
- Diferenças cosméticas do lockfile.

## H. Integração de staging

| Campo | Valor |
|---|---|
| PR | **#369** — `fix(security): propagate dependency hardening wave 1 to staging — PROMPT 11.5.1` |
| Base no merge | `staging` `a84459e`, reconfirmado imediatamente antes; staging não mudou durante a missão |
| HEAD | `7501e37e463e1b2abe44c9d51870e2dae42e60eb` |
| CI | os 5 gates ✅; `mergeable_state: clean` |
| Merge | squash via API com `sha=7501e37…`; `merged: true` |
| Novo `staging` | **`703711a08f53da4e413f871310a1da7d36790ff8`** |
| Identidade da árvore | tree `703711a^{tree}` = tree `7501e37^{tree}` = `04adbb38f71866dbcdacef547518cf1b6dbf5339` ✅. O `ci.yml` não roda em push para `staging`, e essa identidade é a correspondência com a árvore aprovada pelo CI do PR |
| Deployment | `01ca9fce-8d2d-40af-8500-be6a536c3adc`: WAITING, BUILDING e **SUCCESS** |
| Instalação e build | "Lockfile is up to date, resolution step is skipped"; "Done in 4s using pnpm v10.4.1" |
| Predeploy | "Migrations aplicadas (ou já em dia)" em 70 ms; reference data `noop`. **Nenhuma migration nova** |
| Boot | `[BOOT][staging][DB] ✓ Schema validado … sem mutação em runtime`; `Servidor pronto`; `S3=✓ AI=✓` |
| Logs (17:53Z em diante) | nenhuma entrada `error` ou `warn` |
| HTTP 5xx | 0. A amostra é de 0 requisições de usuário na janela de 1 h; staging não tem tráfego |
| `/healthz` (17:55:29Z) | **HTTP 200** `{"status":"ok","service":"licigov-pro","checks":{"database":"ok"}}` |
| `/readyz` (17:55:29Z) | **HTTP 200** `{"status":"ok","service":"licigov-pro","checks":{"database":"ok"}}` |
| `/livez` (17:55:30Z) | HTTP 200 (uptime 118 s; node v22.14.0) |
| `system.health` (17:55:30Z, somente leitura) | `{"ok":true,"env":"staging","db":true,"s3":true,"ai":true}` |

Sobre o `system.health`:
- A resposta passa pelo tRPC 11.8.0.
- `s3:true` vem de um `HeadBucket` real no bucket de staging, que valida credenciais, assinatura e cliente S3 com as dependências novas.
- **Limitação:** `HeadBucket` não tem corpo XML, então o caminho de parsing do fast-xml-parser 5.12.1 (ListObjectsV2 e erros XML) **não** foi exercitado contra o S3 real. Ele está coberto só pelo teste com handler simulado do 11.5.

**Produção preservada:** o deploy de staging não alterou produção. `776ee8ab` segue ativo, e nenhuma variável, flag ou binding foi tocado.

## I. Comparativo de segurança

Os números de staging foram medidos com `pnpm audit` na árvore `7501e37`, idêntica a `703711a`. Os da main, na árvore `ffa008b`, idêntica a `c52aadec`.

| Métrica | main antes (`0fd2b92`) | main depois (`c52aadec`) | staging antes (`a84459e`) | staging depois (`703711a`) |
|---|---|---|---|---|
| Advisories (entradas `pnpm audit`) | 146 | 42 | ≈146¹ | 42 |
| GHSA únicos | 128 | 41 | ≈128¹ | 41 |
| High/critical de produção (GHSA únicos) | 14 | **2** | 14² | **2** |
| High/critical de desenvolvimento | 59 | 4 (vitest, tinypool ×2, vite 5.4.20) | ≈59¹ | 4 |
| Pacotes afetados | 31 | 16 | ≈31¹ | 16 |
| Baseline anterior → final | 14 → 2 | | 14 → 2 | |
| Exceções removidas | 12 | | 12 (as mesmas) | |
| Exceções adicionadas | **0** | | **0** | |

Notas da tabela:
1. Staging antes tinha o mesmo `package.json` de dependências e um lockfile com o mesmo conjunto de pacotes da main pré-merge (diferença de 6 linhas de metadados). As métricas "antes" são **equivalentes por construção**, não medidas de forma independente nesta missão.
2. Medido indiretamente: a baseline de staging continha as mesmas 14 entradas, e o audit-gate de staging passava.

As métricas "depois" são **efetivamente equivalentes**: o conjunto de pacotes resolvidos é idêntico (1245) e a saída do `pnpm audit` é a mesma (42/41/16; prod 24 entradas, sendo high 2 e critical 0).

## J. Segurança e governança

- **Dados reais:** nenhuma operação sobre tenants. A organização 1 (Moreira Sales) não foi tocada e nenhum banco real foi copiado. O MySQL dos testes é local e descartável.
- **Escrita remota:** nenhuma. Não houve SQL remoto, escrita no S3 nem criação de objeto, bucket ou credencial. As consultas a produção e staging foram só leitura: health, `system.health` e logs/métricas do Railway.
- **Migrations:** nenhuma criada ou aplicada. Os predeploys de produção e staging registram "já em dia".
- **Flags, policies, bindings, secrets e variáveis:** inalterados. Não houve deploy nem rollback manual, e o modelo BLL e o Prompt 14.2 não foram retomados.
- **RBAC e tenant:** preservados, cobertos pelos smokes de isolamento e RBAC (local e CI).
- **Outras missões:** nenhuma branch ou worktree de outra sessão foi alterada, e não houve merge de outros PRs. Só foi registrado um comentário de coordenação no #367.
- **Gates e hooks:** não foram desabilitados. Workflow e `audit-gate.mjs` estão inalterados, e a baseline não foi ampliada.
- Não houve chamadas pagas de IA. A revisão automática do GitHub foi pulada pela própria plataforma por falta de créditos.

## K. Coordenação

- **Novo `main`:** `c52aadec0171ab09d277ea7cbad499b8038f1d4c`.
- **Novo `staging`:** `703711a08f53da4e413f871310a1da7d36790ff8` (PR #369).
- **Prompt 15 (PR #367 → staging):** comentário técnico registrado em https://github.com/LeandroCardoso-cmyk/licigov-pro/pull/367#issuecomment-7442579395. Ele trata da nova baseline, da incorporação da staging antes da integração, da regra do lockfile e da revalidação dos gates. Não houve push, aprovação nem merge.
- **Prompt 14.3:** não há PR aberto. Instrução para o Owner repassar à sessão:
  > Antes de abrir ou integrar o PR do Prompt 14.3, incorpore a `staging` atual (`703711a`) por merge (sem rebase nem force-push).
  >
  > Em conflito de `pnpm-lock.yaml`, mantenha no `package.json` as dependências funcionais da missão **e** os bumps e `pnpm.overrides` de segurança (tRPC ≥11.8.0, drizzle-orm ≥0.45.2, overrides de fast-xml-parser, glob, minimatch, lodash, tmp, nanoid e cross-spawn). Depois regenere com `pnpm install`, sem escolher um lado inteiro.
  >
  > Valide com `pnpm install --frozen-lockfile` e `pnpm audit:gate` (baseline de 2 entradas, não reampliar) e revalide os 5 gates.
- **Prompt 14.2:** aguarda intervenção humana. Ao retomar, aplica-se a mesma regra de incorporação da staging.
- **Branches de evolução futuras:** aplicar o patch de dependências, nunca copiar o lockfile inteiro.

## L. Pendências

| Pendência | Classificação | Encaminhamento |
|---|---|---|
| **xlsx 0.18.5** — GHSA-4r6h-8v6p-xvw6 (prototype pollution) e GHSA-5pgg-2g8v-p4x9 (ReDoS), high, prod | Vulnerabilidade **conhecida e residual**; exposição PLAUSIBLE (upload autenticado operator+, atrás de `FF_CANONICAL_INGESTION`; mitigações parciais: 50 MB, *magic bytes*, MIME). **Não resolvida** | Prompt 11.6 |
| Possível zip-slip em `server/services/proposalZipGenerator.ts` | **Achado candidato**, não comprovado | Prompt 11.6 (investigação dirigida e reprodução local) |
| S3 real, produção | **S3_REAL_NOT_VERIFIED** (probe `system.health` bloqueado pelo proxy) | Owner consulta `system.health` em produção |
| S3 real, parsing XML (ListObjectsV2 e erros) | **Evidência não verificada** contra o S3 real; HeadBucket real OK em staging | Roteiro abaixo |
| `/healthz` e `/readyz` de produção | **NOT_VERIFIED** (impossibilidade de consulta, sem evidência de falha; healthcheck do Railway em `/readyz` aprovou o deploy) | Owner, de rede com acesso |
| Toolchain: vitest 2 (+tinypool critical, vite 5 high), `packageManager` pnpm@10.4.1 | Residual de dev e build | Missões próprias |
| Moderadas e baixas de prod (mermaid, qs, uuid, mdast-util-to-hast, katex, @smithy/config-resolver, glob/minimatch) | Residual | Onda futura |

**Roteiro de smoke S3 futuro** (somente com autorização específica; tenant **sintético** identificado em staging, nunca a organização 1):
1. Fazer o upload de um arquivo sintético pelo fluxo canônico (`storage.upload`, chave `smoke/{tenantSintetico}/…`).
2. Fazer o download pela URL assinada.
3. Exercitar a listagem e um `NoSuchKey`, para cobrir o parsing XML de erro.
4. Remover o objeto pelo fluxo canônico.
5. Registrar o correlation id e verificar os logs `S3`/`XML`.

## M. Próximo incremento único

**Prompt 11.6 — Segurança da ingestão de arquivos, correção do XLSX e investigação dirigida do possível zip-slip.**

Não foi iniciado nesta missão.
