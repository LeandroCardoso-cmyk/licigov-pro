# Runbook: janela de saúde e configuração do deploy

Atualizado em 31/12/2026 (OPS-RELIABILITY-RELEASE-01). Complementa [`MIGRATION_RELEASE_RUNBOOK.md`](MIGRATION_RELEASE_RUNBOOK.md) e
[`DB_RESTORE_RUNBOOK.md`](DB_RESTORE_RUNBOOK.md).

## 1. Desde 01/01/2027 o `railway.json` pode já não ser lido

A documentação da Railway informa que os arquivos `railway.json` e `railway.toml` **deixam de ser lidos em 01/01/2027**
([Config as Code](https://docs.railway.com/config-as-code), [migração](https://docs.railway.com/infrastructure-as-code); páginas mais antigas
citam 01/12/2026). Enquanto o arquivo é lido, ele prevalece sobre o painel, e o painel não mostra essa diferença.

| Declarado só no arquivo | O que acontece se o painel não tiver o mesmo valor |
|---|---|
| `healthcheckPath: /readyz` | Sem caminho de saúde, a Railway considera o deploy ativo assim que o contêiner inicia ([referência](https://docs.railway.com/deployments/reference#active)). Um build que encerra na validação do schema poderia substituir a versão boa |
| `healthcheckTimeout` | Vale o padrão da plataforma, 300 s ([referência](https://docs.railway.com/deployments/healthchecks#healthcheck-timeout)), ou o valor do painel |
| `preDeployCommand` de produção | Vale o do painel. Sem nenhum, as migrations não rodam e o servidor novo recusa partir |
| `startCommand`, `builder`, reinício | Valem os do painel ou os padrões da plataforma |

O efeito depois do corte foi descrito por um [tópico da comunidade](https://station.railway.com/questions/is-railpack-json-still-read-after-the-20-2c1d775f),
não por página oficial. **O comportamento real neste projeto é NOT_VERIFIED**: nenhuma configuração viva foi lida ou alterada nesta missão.

Os 120 s do `railway.json` são **valor declarado**: só valem de fato depois de conferidos no painel.

**Regra:** nenhum merge em `staging` ou `main` antes de conferir os valores da seção 4 no painel. O merge em `staging` dispara deploy.

## 2. Por que 120 segundos

Fatos:

- Em 31/12/2026 um deploy iniciou por volta de 40 s e foi reprovado pela janela de 30 s. O mesmo commit iniciou depois em 10 s, e o seguinte em 5 s.
- A versão anterior continuou no ar. A reprovação protegeu o serviço, mas recusou um build saudável.
- O pré-deploy (migrations) termina antes de o processo existir. Ele não consome a janela de saúde.
- A partida valida o schema com dezenas de consultas em série: o tempo cresce na proporção da demora de cada resposta do banco.

Medição local (processo real, MySQL 8 em contêiner, atraso inserido entre o servidor e o banco):

| Atraso por resposta do banco | Partida até `/readyz` 200 | Cabe em 30 s | Cabe em 120 s |
|---|---|---|---|
| 0 ms | 2,2 a 2,6 s | sim | sim |
| 50 ms | 4,9 s | sim | sim |
| 700 ms | 41,4 s | **não** | sim |

120 s é três vezes a pior partida observada e fica abaixo do padrão da plataforma. O custo: um build que fica vivo sem responder leva até 120 s, e não
30 s, para ser reprovado, com a versão anterior atendendo. Quanto a plataforma demora com um build que encerra com erro e é reiniciado: NOT_VERIFIED.

**Hipótese, não causa provada:** a lentidão de 31/12 pode ter vindo do banco, da rede ou do contêiner. A medição mostra que demora do banco bastaria para
produzir 40 s; não mostra que foi isso. A janela maior tolera a lentidão, não a resolve. Se a partida passar de 60 s, investigar antes de ampliar de novo.

## 3. O que não muda

- `/readyz` responde 200 só com o banco respondendo, e o servidor só abre a porta depois de validar o schema. `/livez` nunca serve de verificação de deploy.
- Sem banco, sem schema ou com a migration mais recente ausente, o processo encerra com erro e não executa DDL.
- O limite de 2 s da consulta de saúde e o de 120 s do lock de migrations são outros controles e não foram alterados.

Provas: `server/__tests__/integration/ops-boot-readiness-mysql-smoke.test.ts` (gate MySQL da CI) e `pr-b-runtime-release-safety.test.ts`. O gate executa o código-fonte;
o `dist/index.js` só é exercitado pela medição abaixo.

Repetir a medição, só com banco local **vazio e descartável** (a partida escreve nele). `MIGRATION_DATABASE_URL` tem precedência sobre `DATABASE_URL`
nas migrations: sem limpá-la, o segundo comando poderia alcançar outro banco.

```bash
pnpm build
LOCAL=mysql://…@127.0.0.1:3306/banco_descartavel
MIGRATION_DATABASE_URL= DATABASE_URL="$LOCAL" pnpm db:release:predeploy
DATABASE_URL="$LOCAL" pnpm exec tsx scripts/ops/boot-benchmark.ts --runs 3 --latency-ms 0,50   # cerca de 30 s
DATABASE_URL="$LOCAL" pnpm exec tsx scripts/ops/boot-benchmark.ts --runs 1 --latency-ms 700    # partida de cerca de 40 s
```

## 4. Mudança no painel (só com autorização do Owner)

Em cada ambiente, no serviço da aplicação, **primeiro staging**:

1. Anotar os valores atuais de todos os campos abaixo. Eles são o retorno.
2. Conferir ou preencher:

| Campo | Valor |
|---|---|
| Healthcheck Path | `/readyz` |
| Healthcheck Timeout | `120` |
| Pre-deploy Command | `pnpm db:release:predeploy` |
| Custom Start Command | `pnpm start` |
| Builder | Nixpacks, como hoje. Trocar de construtor é outra mudança |
| Restart Policy | On Failure, 3 tentativas |
| Wait for CI | ligado. Protege `main`; em `staging` a CI roda na PR, não no push, e a proteção é o gate da PR |

   Se o pré-deploy atual for `pnpm db:migrate:release`, a troca **acrescenta** a instalação dos dados de referência em rascunho, sem ativá-los. É mudança
   de comportamento, e não só conferência: confirmar com o Owner.
3. Conferir se existe a variável `RAILWAY_HEALTHCHECK_TIMEOUT_SEC`, que também define a janela. Se existir com outro valor, decidir qual fica.
4. No primeiro deploy seguinte, confirmar nos detalhes dele o caminho, a janela e o pré-deploy **efetivos**, e não só o que o painel exibe.
5. Repetir em produção apenas depois do staging comprovado e com autorização própria.

**Retorno:** restaurar os valores anotados. Voltar a janela a 30 s é seguro para os dados; deixar o caminho de saúde vazio, não.

Não apagar o `railway.json` nesta mudança: a documentação pede para removê-lo só depois de desvincular o arquivo no serviço. Adotar o formato novo
(`.railway/railway.ts`) é decisão separada, e esse arquivo não é lido durante o deploy.

## 5. Sequência de um release

1. **Antes:** PR, base e HEAD esperados; cinco gates verdes no HEAD exato; painel conferido (seção 4); backup recente e comprovado quando houver migration.
2. **Integração:** squash com o SHA esperado (`expectedHeadSha`), uma PR por vez, esperando o deploy terminar antes da próxima.
3. **Pré-deploy:** `Lock obtido`, evidência do ledger antes e depois, `Lock de migração liberado`, reference data `noop` ou `installed`. Sem limite de tempo por
   padrão na plataforma: se ficar parado além de 5 min, não iniciar outro deploy; verificar quem segura o lock.
4. **Partida:** `Schema validado` e `Servidor pronto` no log. O SHA esperado se confere nos detalhes do deploy, porque o log não o imprime. Registrar o tempo entre o início do contêiner e a prontidão.
5. **Saúde:** `/readyz` e `/livez` 200, nenhum 5xx novo.
6. **Ledger da 0333:** conferir, na evidência do pré-deploy, a contagem e o instante da última migration. A 0333 é aditiva, não cria linhas e não habilita aplicativo.
7. **Flags:** nenhuma muda com o deploy. Ler antes e depois, por órgão autorizado, e comparar.
8. **Registro:** `SUCCESS` no deploy não equivale a homologação.

### Se falhar

| Situação | Ação |
|---|---|
| Reprovado pela janela, processo vivo, sem erro no log | A versão anterior segue no ar. Um único novo deploy do mesmo commit, registrando os tempos. Na segunda vez, parar e investigar |
| `Schema incompatível` | O pré-deploy não rodou ou falhou. Corrigir o pré-deploy. Nunca SQL manual nem `db:push` |
| Lock não obtido em 120 s | Outro release em andamento. Esperar terminar; não liberar o lock à mão |
| Erro depois de ativo | Voltar ao deploy anterior (rollback restaura imagem e variáveis, **não o banco**). Migration se corrige com outra migration |
| Voltar a um build anterior à 0333 | Antes, desligar a liberação do ChatGPT onde estiver ligada: [`MCP_APP_TENANT_CONTROL.md`](../architecture/MCP_APP_TENANT_CONTROL.md) |
