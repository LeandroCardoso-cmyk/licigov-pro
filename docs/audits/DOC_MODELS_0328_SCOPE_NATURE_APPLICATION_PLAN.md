# DOC-MODELS — Migration 0328 (natureza do objeto no escopo do vínculo) — plano de aplicação

> OPERATIONAL-CLOSURE-01, Frente A. **Preparada e testada só em MySQL descartável.** A aplicação remota (staging e,
> depois, produção) **depende de autorização específica do Owner**, que esta missão não concedeu. Esta PR **não deve ser
> mergeada** sem essa autorização: o deploy automático da `staging` executa `migrateWithAdvisoryLock` no predeploy.

## 1. O que resolve

Hoje os três modelos de contrato do acervo (aquisição de bens, obras/serviços de engenharia e prestação de serviços)
disputam **o mesmo vínculo** `contrato`: vincular um desativa o outro. A 0328 acrescenta a dimensão de escopo
**natureza do objeto** (`bens` | `servicos` | `obras-engenharia`). Assim os três vínculos coexistem, e a geração
escolhe o vínculo **só** pelo campo governado `processo.naturezaObjeto`, que é decisão humana registrada no ledger do processo.

| Situação | Comportamento |
|---|---|
| Nenhum vínculo ativo do tipo usa natureza | Idêntico ao anterior (`NOT_APPLICABLE`). Edital, TR, ETP etc. não mudam. |
| Há vínculos por natureza, mas o processo não tem natureza confirmada | Falha fechada `OBJECT_NATURE_NOT_CONFIRMED`; nenhum modelo é escolhido. |
| O cliente informa uma natureza diferente da registrada | `CONFLICT OBJECT_NATURE_MISMATCH`; a informação do cliente nunca prevalece. |
| Natureza registrada | O vínculo da natureza correspondente é usado (8 valores do enum → 3 naturezas). |
| Natureza corrigida **depois** da composição | A emissão é bloqueada com `OBJECT_NATURE_CHANGED`: é preciso recompor com o modelo vigente. Nunca emite em silêncio com o modelo da natureza anterior. |
| Natureza declarada em vínculo que não é de contrato | Recusada na declaração (`NATURE_NOT_APPLICABLE`). Sem isso, a ponte do Edital, que resolve sem natureza, não alcançaria o vínculo. |

Uma vez que o órgão vincule algum modelo de contrato por natureza, **todo** processo passa a exigir a natureza registrada
para gerar contrato. É falha fechada, e o vínculo de contrato sem natureza deixa de ser usado. O órgão deve vincular as
três naturezas que usa.

## 2. O que a migration faz (somente `institutional_template_bindings`)

- `scope_nature varchar(64) NOT NULL DEFAULT ''`. O valor `''` significa "não especificado", como nas demais dimensões.
- `active_scope_key` (gerada, STORED, colação binária) passa a ter tamanho 420 (era 352) e acrescenta `|n:<natureza>`
  **só quando há natureza**. Por isso as chaves de todas as linhas existentes ficam **byte a byte iguais**.
- O `UNIQUE (organization_id, active_scope_key)` é recriado com o mesmo nome (`uq_itb_active_scope`).
- Sem FK nova, alterada ou removida (HD-26). Sem `UPDATE`/`DELETE`/`INSERT` de dados. Nada é inferido.
- Cada passo é guardado por `INFORMATION_SCHEMA`: reaplicar não muda nada, e um estado parcial converge.
- Alterar a coluna gerada reconstrói a tabela. A tabela é pequena (vínculos por órgão).
- **Unicidade contínua (CONTRACTUAL-CLOSURE-01).** No caminho normal (coluna ausente e UNIQUE presente) tudo acontece
  num **único `ALTER TABLE`**: `ADD COLUMN scope_nature`, `DROP INDEX uq_itb_active_scope`, `MODIFY COLUMN active_scope_key`
  e `ADD CONSTRAINT uq_itb_active_scope`, com `ALGORITHM=COPY, LOCK=SHARED`. O MySQL troca a tabela atomicamente: leituras
  continuam, escritas esperam e não há instante sem o UNIQUE. Os ramos de estado parcial (guardados por `INFORMATION_SCHEMA`)
  também agrupam DROP/MODIFY/ADD num único ALTER.
- **Evidência do release (somente leitura).** Dentro do lock, antes e depois de aplicar as migrations, o predeploy registra
  `[evidência antes|depois]` com: linhas do ledger, `created_at` da última migration, total e ativos de vínculos, presença de
  `scope_nature`, duplicidades da chave ativa e `fingerprint_chaves=sha256:…` (hash de `id` + chave, sem dado de conteúdo).
  O fingerprint igual antes e depois prova que as chaves existentes não mudaram. Um fingerprint diferente **não** é, por si,
  prova de alteração: o build anterior pode gravar um vínculo entre a leitura "antes" e o ALTER (o `LOCK=SHARED` só bloqueia
  escritas durante a cópia); nesse caso compara-se pelo total de vínculos e pelas duplicidades. Falha de leitura vira "indisponível" e não
  bloqueia o release (`server/db/releaseEvidence.ts`).

## 3. Evidência local (MySQL descartável)

- `server/__tests__/integration/templates-0328-migration-mysql-smoke.test.ts`:
  - **N0** — journal e SQL aditivo.
  - **N1** — instalação limpa (FRESH) e rerun sem efeito.
  - **N2** — upgrade 0327→0328 com dados:
    - chaves antigas idênticas e demais tabelas idênticas;
    - o build anterior continua gravando;
    - a reaplicação não muda nada.
  - **N3** — estado parcial converge.
  - **N4** — coexistência, conflito e injetividade.
  - **N0** também verifica que o caminho normal é um único ALTER, na ordem ADD COLUMN → DROP INDEX → MODIFY → ADD CONSTRAINT,
    com `ALGORITHM=COPY, LOCK=SHARED`. **N2** confere a evidência do release (fingerprint antes = depois, zero duplicidades,
    nenhuma credencial no log).
  - **N3b** — estados parciais sem UNIQUE (chave nova sem UQ; expressão antiga sem UQ) convergem.
  - **N5** — 3000 vínculos e um writer concorrente tentando 400 duplicatas durante o upgrade: todas recusadas com
    `ER_DUP_ENTRY`, zero duplicidades, chaves iguais.
- Executado em MySQL 8.4 (igual à CI) e em **MySQL 9.7.4**, a mesma versão do banco de staging.
- Os smokes das migrations 0317–0327 foram ajustados para desconsiderar as duas colunas da 0328 e estão verdes.
- `doc-models-candidates-mysql-smoke`: os três vínculos `contrato` ficam **ativos ao mesmo tempo**, e a natureza
  governada seleciona o modelo. Cobre `NOT_CONFIRMED` e `MISMATCH`.
- Unitário: `doc-models-object-nature-scope.test.ts`.

## 4. Plano de aplicação (somente com autorização específica)

1. **Pré-checagem, somente leitura, no ambiente-alvo.** O resultado esperado é zero, porque nada usa natureza ainda:

   ```sql
   SELECT COUNT(*) FROM institutional_template_bindings WHERE active = 1 AND active_scope_key LIKE '%|n:%';
   ```

   Registrar também o tamanho da tabela:

   ```sql
   SELECT COUNT(*) FROM institutional_template_bindings;
   ```

   Sem ferramenta de SQL somente leitura no staging, essas contagens ficam registradas pela linha `[evidência antes]` do
   próprio predeploy, antes de qualquer DDL e sob o lock.

2. **Backup lógico** da tabela, ou snapshot do banco de staging, conforme o runbook de backup (`db-backup.yml`).
3. **Merge da PR em `staging`.** O predeploy aplica a 0328 sob lock consultivo (`migrateWithAdvisoryLock`). Nenhum SQL manual.
4. **Verificação pós-deploy, somente leitura:**
   - `/health` e `/readyz` OK. O boot valida a coluna crítica `institutional_template_bindings.scope_nature`.
   - `SHOW CREATE TABLE institutional_template_bindings` mostra `scope_nature`, a expressão nova e o `uq_itb_active_scope`.
   - O ledger `__drizzle_migrations` tem a 0328.
   - As chaves existentes não mudaram: comparar o resultado com a pré-checagem.
5. **Produção:** só depois de homologar em staging e com nova autorização (regra "staging antes de produção").

## 5. Auditoria independente (somente leitura)

- P0: nenhum.
- P1, corrigidos nesta PR e cobertos por testes:
  - natureza fora de contrato;
  - emissão após correção da natureza.
- P2, no backlog:
  - **Build anterior no deploy gradual.** Ele ignora `scope_nature`: os vínculos por natureza aparecem como
    escopo vazio, e a geração dá AMBIGUOUS (falha fechada). Uma substituição feita por esse build poderia trocar um vínculo
    por natureza por um sem natureza. Mitigação: não criar vínculos por natureza durante a janela do deploy.
  - ~~Janela sem unicidade~~ — **resolvido** (CONTRACTUAL-CLOSURE-01): ALTER único com `LOCK=SHARED`, provado no N5.
  - **`lock_wait_timeout` do predeploy** (preexistente, vale para toda DDL): sem um valor curto na sessão, uma transação longa
    do build anterior faria o ALTER esperar o MDL com o lock consultivo preso. Transações da aplicação são curtas; backlog.
  - **Leituras duplicadas.** `listBindings` é lido duas vezes na geração. Numa troca concorrente, o efeito é só
    NOT_BOUND transitório.

## 6. Recuperação

- **Rollback lógico.** A coluna é aditiva e tem DEFAULT. O build anterior ignora a coluna e continua gravando:
  provado no teste N2, inclusive com a unicidade preservada. Voltar ao build anterior não exige DDL.
- **Reverter a expressão da chave.** Só é seguro se nenhum vínculo ativo diferir apenas pela natureza; a consulta do
  passo 1 deve dar 0. Se houver vínculos por natureza, primeiro o órgão desativa os excedentes (ato de governança do
  tenant, nunca simulado pela plataforma).
- **Falha no meio da migration.** Reaplicar a mesma migration completa o estado (teste N3).

## 7. Autorização necessária

- **Merge da PR-2 em `staging`**: aplica a 0328 no banco de staging pelo deploy automático. Autorizado na missão
  CONTRACTUAL-CLOSURE-01, só em staging e só pelo predeploy canônico. Produção exige nova autorização.
- **Vínculos por natureza nos órgãos**: governança do tenant. Cada prefeitura decide os seus. A plataforma não cria
  vínculos reais.
