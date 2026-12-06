# PROMPT 11.6.1 — Validação operacional, integração controlada e consolidação da segurança de arquivos

> Relatório único da missão. Data: 2026-12-06 (UTC). Execução por agente de IA (Claude Code).
> Evidências de mecanismo e de operação automatizada: **nenhuma homologação humana foi realizada nem simulada**.
> Nenhuma escrita remota em tenants, nenhum upload remoto, nenhum SQL remoto de escrita, nenhuma alteração de
> secrets/flags/policies/permissões/planos, nenhum deploy ou rollback manual.

## A. Resumo e classificações

| Dimensão | Classificação |
|---|---|
| Staging | **STAGING_DEPLOYED_WITH_VERIFICATION_GAPS** |
| Produção | **PRODUCTION_DEPLOYED_WITH_VERIFICATION_GAPS** |
| Missão | **SECURE_FILE_INGESTION_RELEASED_WITH_VERIFICATION_GAPS** |
| Baseline de vulnerabilidades | **DEPENDENCY_SECURITY_BASELINE_ZERO** (0 advisories high/critical em `pnpm audit --prod`; `allowed: []`) |
| Parser em ambiente remoto | **PARSER_REMOTE_E2E_NOT_VERIFIED** (upload remoto não autorizado; parser não exercitado em staging/produção) |
| Homologação humana | **HUMAN_HOMOLOGATION_NOT_VERIFIED** |

**Lacunas que impedem o "VERIFIED":** o parser de planilhas não foi exercitado com arquivo real em staging nem em
produção (proibido: upload/escrita remota). Health/readiness 200 **não** são tomados como prova funcional do parser.
O valor de `process.constrainedMemory()` dentro do contêiner Railway não foi lido diretamente (sem exec remoto);
o limite de 24 GB vem da métrica `MEMORY_LIMIT_GB` do Railway.

Linha do tempo:
- PR #371 (base `main`) — HEAD final `d32e6a6f`, CI 5/5 → squash **`70d96c2d`** em `main` (04:58:51Z).
- PR #372 (base `staging`, propagação seletiva) — HEAD final `deaf5056`, CI 5/5 → squash **`0b5f5200`** em `staging` (04:45:15Z).
- Deploy staging `e9685331` → SUCCESS (04:47:04Z). Deploy produção `211148f8` → SUCCESS (05:15:49Z).

## B. Preflight e revalidação do PR #371 (Frente A)

- PR aberto, base `main` (`c52aadec`, inalterada durante toda a missão), sem conflitos, `mergeable_state: clean`.
- Diff final: 28 arquivos; **sem migrations**, sem `graphify-out` (revertido ao estado da base após cada commit,
  conforme regra do repositório).
- Revisão automática do bot (Claude) **pulada por falta de créditos** — não foram consumidos créditos extras.
  Substituída por duas auditorias independentes somente leitura (seção I).
- Procedência SheetJS revalidada (seção E). Baseline vazia demonstrada (seção L).
- Ruleset da `main` (leitura): 5 status checks obrigatórios (`strict`), PR obrigatório, histórico linear.
  `staging`: sem ruleset.

## C. Correções do 11.6.1 (Frentes B, C, F)

### Frente B — encerramento efetivo dos workers (prioridade)
Reprodução no 11.6: com `void worker.terminate()`, no instante da entrega havia 1 thread de worker ainda viva com
`semáforo.active = 0` (janela de 1–3 ms). Correção em `server/parsers/spreadsheetSandbox.ts` (reutilizando o
semáforo existente, sem novo gerenciador):
- desfecho decidido **uma vez** (`decide`); entrega (`deliver`) só após o evento `exit` do worker → a vaga do
  semáforo permanece ocupada até o encerramento efetivo;
- carência limitada `TERMINATE_GRACE_MS = 5 s` (nunca espera indefinida); se esgotada, `log.error` e entrega, com o
  remanescente ainda contado em `liveWorkers`;
- `liveWorkers` (contado pelo `exit`, não pelo semáforo) impede criar um terceiro worker enquanto houver remanescente
  (`SANDBOX_UNAVAILABLE`, transitório);
- listeners permanentes de `message`/`error` (eventos tardios inofensivos); `exit` registrado imediatamente após a
  criação; configuração em `try/catch` (contador nunca vaza); timers com `unref`;
- a thread do worker se nomeia `xlsx-sandbox` (best-effort, `/proc/thread-self/comm`) — observabilidade e prova no SO.

Testes (`prompt11-6-1-worker-lifecycle.test.ts`, worker simulado; `prompt11-6-1-resources.test.ts`, threads reais):
sucesso entregue só após `exit`; erro e erro tardio; OOM; timeout com mensagem tardia; saída inesperada;
`terminate` rejeitado; `terminate` que nunca conclui (entrega após carência, terceiro worker bloqueado);
concorrência ≤ 2 workers vivos; threads `xlsx-sandbox` no SO = 0 na entrega; pico ≤ 2 com 6 parses simultâneos.
**Prova não baseada só no contador lógico:** contagem de threads do SO por nome. Teste de mutação (entregar antes
do `exit`): detectado 5/5 pelo contador `liveWorkers` verificado antes de qualquer espera; sem tolerância, a
contagem de threads do SO também detectou ("expected 1 to be 0"). No CI foi observado resíduo de alguns ms da
entrada `/proc/self/task/<tid>` após o `exit` (o Node emite `exit` após `uv_thread_join`; resíduo é o recolhimento
da tarefa pelo kernel) — a asserção de SO usa tolerância de 25 ms, documentada no teste.

### Frente C — memória real
- Sem piso fixo: `computeMemoryAdmission(limite, RSS, teto)` → orçamento por parse =
  `min(teto 768 MB, (limite − RSS − reserva)/2)`, reserva = máx(256 MB, 25% do limite); abaixo de 64 MB não admite.
- Limite = `process.constrainedMemory()` (cgroup) quando válido, senão `os.totalmem()`; métrica inválida ⇒ falha fechada.
- Recusa por falta de margem: `SANDBOX_UNAVAILABLE` (transitório; retry existente limitado a 3 + DLQ — sem retry infinito),
  log `spreadsheet_admission_refused`, mensagem clara, nenhum dado parcial.
- ZIP com descomprimido declarado acima do orçamento é recusado **antes de descomprimir** (medido no 11.6.1: 900 MB
  declarados cresciam 542 MB antes do guarda amostrado agir). Acima do teto estático ⇒ determinístico
  (`SPREADSHEET_RESOURCE_LIMIT`); abaixo do teto mas acima do orçamento momentâneo ⇒ transitório.
- Guarda de RSS: estouro com orçamento reduzido por pressão ⇒ transitório (`rss_pressure`); com orçamento = teto ⇒
  determinístico.
- **Limitações declaradas:** monitoramento de RSS é amostrado (50 ms) e do processo inteiro — **não é limite rígido
  de memória**; `worker_thread` **não é isolamento de segurança** contra execução arbitrária de código; em contêineres
  ≤ ~2,4 GB uma planilha que nunca caberia recebe falha transitória (3 tentativas → DLQ) em vez de determinística
  (achado P2 da reauditoria, aceito: no Railway, 24 GB, o orçamento é sempre o teto e a falha é determinística).
- Nenhuma configuração remota nova.

### Frente F — gate não-registry
`scripts/audit-gate-lib.mjs`: versão do lockfile ou instalada **inválida ou pré-release** passa a ser problema
(antes `0.20.3-rc.1` era aceita). Mantidos: origem não autorizada, integridade divergente, versão abaixo do mínimo
(0.18.5 recusada), dependência não declarada, verificação da versão instalada. Testes em
`audit-gate-non-registry.test.ts` (lockfile e instalada).

### Frente G — preservação do 11.6
Todas as correções do 11.6 preservadas (sem `sheetRows`, matrizes alinhadas, `env: {}`/`execArgv: []`, limites,
Zip Slip, mensagens). **`PARSER_VERSION` mantida em 1.3.0**: a extração de arquivos admitidos não muda; o 11.6.1
altera apenas o momento da entrega e acrescenta recusas.

## D. Testes locais representativos (Frente D)

Node **22.14.0** (mesma versão do runtime Railway, confirmada em `/livez`), binário oficial conferido contra
`SHASUMS256`; bundle esbuild; cgroup v1 de memória com limite aplicado (OOM kill confirmado perto do limite).

| Cenário | cgroup 1 GB | cgroup 2 GB |
|---|---|---|
| Pico de memória do cgroup | 654 MB | 990 MB |
| OOM (failcnt) | 0 | 0 |
| Processo sobreviveu | sim | sim |
| grande.xlsx (100 mil linhas) | ok, 3,5 s, +397 MB | ok |
| grande.xls (60 mil linhas) | `SPREADSHEET_RESOURCE_LIMIT` (mensagem clara) | ok |
| volumosa (40,7 MB) | recusada | ok |
| esparsa (150 mil linhas) | ok | ok |
| inflada | ok (2 linhas) | ok |
| bomba ZIP | recusada em 1 ms | recusada em 1 ms |
| timeout | ok, 327 ms | ok |
| Concorrência | ≤ 2 workers vivos; 0 na entrega | ≤ 2 |
| Lag máximo do event loop | ~100 ms com concorrência | — |
| Recuperação após recusas | ok | ok |

**Este teste local não equivale a teste de carga no Railway.**

## E. Supply chain da SheetJS (Frente E)

- Origem: `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` (CDN oficial; sem mirror, sem contorno de rede).
- Tarball baixado novamente nesta missão: sha256 `8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8`;
  sha512 `sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==`
  (idêntico ao fixado no lockfile e na política).
- `package.json` do tarball: `xlsx` 0.20.3, **Apache-2.0**, sem `dependencies`/`optionalDependencies`, sem scripts de
  instalação (`preinstall`/`install`/`postinstall` ausentes).
- Instalada: 0.20.3 (conteúdo idêntico ao tarball). `xlsx@0.18` ausente do lockfile (main e staging).
- Instalação reproduzível: `pnpm install --frozen-lockfile` OK (local, CI e Railway).
- **CI:** job "Auditoria de Dependências" instala `+ xlsx 0.20.3` com `--frozen-lockfile`.
- **Railway staging (deploy `e9685331`):** `pnpm i --frozen-lockfile` — `resolved 1093, reused 0, downloaded 1093` →
  `+ xlsx 0.20.3`, sem erro de integridade. Produção: build `211148f8` com `pnpm i --frozen-lockfile` → `+ xlsx 0.20.3`, "resolved 1093, downloaded 1093", sem erro de integridade.
- Observação: `pnpm install --lockfile-only` grava a entrada da CDN **sem** `integrity`; o lockfile de staging foi
  reconciliado copiando exclusivamente a linha `resolution` da entrada `xlsx` do #371 (bloco idêntico) e validado
  com `--frozen-lockfile`.

## F. Política não-registry e manutenção futura

- Política: `security/non-registry-dependencies.json` (pin: origem, sha512, versão mínima 0.20.2).
- Gate: `scripts/audit-gate.mjs` + `scripts/audit-gate-lib.mjs` (seção C, Frente F).
- **Manutenção (sem serviço, infraestrutura, credencial ou agendamento remoto novos):**
  - Fontes oficiais: <https://cdn.sheetjs.com/> e <https://git.sheetjs.com/sheetjs/sheetjs> (tags/changelog).
  - Avisos: GitHub Advisory Database (pacote `xlsx`), CVE/NVD, página de segurança da SheetJS.
  - Responsável: Owner técnico do repositório (ou quem ele designar).
  - Periodicidade: mensal e a cada advisory novo do pacote; obrigatória antes de qualquer release que toque ingestão.
  - Procedimento: baixar o novo tarball da CDN oficial, conferir sha512, licença e ausência de install scripts;
    atualizar pin + lockfile (com `integrity`); rodar goldens de compatibilidade e o `audit-gate`; PR com os 5 gates.

## G. Propagação seletiva para staging (Frente H)

- Branch `fix/staging-secure-file-ingestion-xlsx` a partir da staging confirmada. A staging avançou durante a
  missão (`703711a0` → `411bc968`, PR #370 integrado por outra via); a branch foi rebaseada sobre `411bc968`.
- Delta aplicado: `git diff origin/main...#371` sem lockfile e sem `graphify-out`, via `git apply -3` — **sem
  conflitos**; nenhum arquivo em comum com os Prompts 13, 14, 14.1 e 14.3/14.3.1 (verificado).
- Fidelidade: 26 arquivos **idênticos byte a byte** ao HEAD do #371; `package.json` difere só na linha `xlsx`
  (lista de smokes da staging preservada); lockfile da staging reconciliado só na entrada `xlsx` (+ remoção das 7
  dependências órfãs da 0.18.5). Sem merge integral da main; sem cópia do lockfile da main; migration 0321 não trazida.
- Consumidores de `xlsx` na staging = os da main (só `excelService.ts`, exportação); nenhum `XLSX.read` fora do sandbox.

## H. Testes executados

| Execução | Resultado |
|---|---|
| Dirigidos (sandbox, ciclo de vida, recursos, gate) | 60/60 (repetidos; 3/3 sob CPU saturada) |
| Suíte completa local — main+delta (banco descartável `licigov_p116`) | 10 206 aprovados, **1 falha**, 13 pulados (não contados) |
| Suíte completa local — staging+delta (banco descartável `licigov_stg116`) | 10 627 aprovados, **1 falha**, 13 pulados (não contados) |
| Ingestão/OCR/reextração/P0 piloto + sandbox em staging (banco descartável limpo) | 18 arquivos, 156/156, 0 pulados |
| CI #371 `d32e6a6f` | 5/5 |
| CI #372 `deaf5056` | 5/5 |

**A falha das suítes locais** é a mesma nas duas: `p0-pilot-foundation-mysql-smoke` passo 6 (CSV). Causa raiz
rastreada nos logs: tentativa 1 do job falha transitoriamente ao persistir itens sob a carga da suíte; o retry
(existente) conclui com 3 itens; durante o backoff a sessão fica `status=failed` com o estágio anterior (o
`stage="retry"` só é gravado após o `sleep`) e o polling do teste toma essa janela como terminal. Código idêntico na
base (o delta altera em `importQueueService.ts` apenas a mensagem de `PARSER_FAILED`; CSV não usa o sandbox).
Isolado: 2/2; passou na primeira suíte completa; não roda no gate de testes do CI. **Classificação: intermitência
de teste pré-existente, não relacionada** — não contada como aprovada. Correção sugerida (fora do escopo): gravar
`stage="retry"` junto com o `failed` transitório, ou o teste aguardar `fatal: true`.

Falhas de CI durante a missão (todas corrigidas por push, nenhum teste pulado/desabilitado): contagem de threads do
processo inteiro incluía `libuv-worker` sob demanda → contagem por nome `xlsx-sandbox`; resíduo de recolhimento do
kernel → tolerância de 25 ms com o contador verificado antes.

## I. Auditorias independentes (somente leitura)

1. Delta 11.6.1 (B/C/F): **sem P0**. P1-1 (pressão transitória tratada como falha definitiva no guarda de RSS) —
   **corrigido**. P2-2 (log de erro na carência), P3-1 (contador vazado em exceção na configuração), P3-3 (`unref`),
   P3-4 (teste do lockfile) — corrigidos. P2-1 (admissão estruturalmente impossível em contêiner pequeno) — registrado.
2. Incremento posterior (`b4515216..ef794a55`): **sem P0/P1**. P2-1 (tolerância de 25 ms sozinha não detecta entrega
   antes do `exit`) — **corrigido** (contador antes da espera; mutações 5/5). P3-2 (skip sem `/proc/thread-self`) —
   corrigido. P2-2 (contêiner ≤ ~2,4 GB: falha transitória em vez de determinística) e P3-1 (nome de thread herdável)
   — registrados (seção C).

## J. Deploy e validação operacional em staging

- Deploy `e9685331` (commit `0b5f5200`), automático pelo merge. Build: instalação da SheetJS pela CDN (seção E).
- Predeploy: migrations "já em dia" (nenhuma nova), lock adquirido/liberado, reference data `noop`.
- Boot: `[BOOT][staging][DB] ✓ Schema validado (ledger aplicado + estruturas críticas presentes)`; recovery da fila
  0/0/0; nenhum erro/warn/OOM nos logs.
- `/livez` 200 (Node v22.14.0), `/healthz` 200 (database ok), `/readyz` 200.
- Janela de observação ≈ 12 min: 7 requisições, 0 × 5xx; memória 0,28–0,31 GB (limite 24 GB); CPU ≈ 0; sem reinício.
- **Parser não exercitado remotamente** (upload proibido) → PARSER_REMOTE_E2E_NOT_VERIFIED.

## K. Gate de produção, merge e deploy

Critérios verificados antes do merge do #371: PR aberto; base `main` = `c52aadec` (inalterada, branch atualizada —
`strict`); HEAD `d32e6a6f`; 5/5 checks `success`; `mergeable_state: clean`; sem migrations; sem `graphify-out`;
baseline zero; auditorias sem P0/P1 abertos; staging implantada e saudável; instalação da CDN comprovada no Railway;
produção estável antes (deploy `776ee8ab` = `c52aadec`; 152 requisições/24 h, 0 × 5xx). Merge squash com
`sha` esperado → `70d96c2d`.

## K.1 Verificação final da produção (somente leitura)

- Deploy `211148f8` (commit `70d96c2d`, branch `main`), automático após o CI da `main` 5/5 → **SUCCESS** às
  05:15:49Z (criado 04:58:52Z; o Railway aguarda os checks da `main`). O deploy anterior `776ee8ab` passou a
  `REMOVED` (substituição normal), sem `CRASHED`/`FAILED`. Região `asia-southeast1`.
- Build: `pnpm i --frozen-lockfile` → "resolved 1093, reused 0, downloaded 1093, added 1093, done";
  `+ xlsx 0.20.3` instalado da CDN oficial com integridade fixada, sem erro de integridade.
- Predeploy: lock de migração adquirido/liberado; "Migrations aplicadas (ou já em dia)" — **nenhuma migration nova**;
  reference data `noop` (setId=1, contentHash `332a9cb3…`), não ativado.
- Boot: `[BOOT][production][DB] ✓ Schema validado (ledger aplicado + estruturas críticas presentes) — sem mutação em
  runtime`; `Bootstrap concluído. Servidor pronto.`; config `S3=✓ AI=✓`.
- Logs de runtime: **nenhuma** linha de erro/warn/OOM/SIGKILL/`spreadsheet_*` no período.
- Health em `licigovpro.com.br` e `licigov-pro-production.up.railway.app`: `/livez` 200 (v1.0.0, Node v22.14.0),
  `/healthz` 200 (database ok), `/readyz` 200 (database ok) — às 05:18Z e novamente às 05:29:48Z.
- **Janela de observação: 05:15:49Z → 05:29:48Z (≈ 14 min).** Tráfego na última hora (Railway): **8 requisições,
  8 × 2xx, 0 × 4xx, 0 × 5xx** (taxa de erro 0). Destas, **6 são as próprias sondas de health** deste agente
  (05:18Z), e as 2 restantes são de baixo volume — tráfego orgânico insuficiente para inferir comportamento
  funcional. Memória 0,28–0,35 GB (limite 24 GB); CPU média ≈ 0,002 vCPU; sem reinício.
- **Parser não exercitado em produção** (upload remoto proibido) → PARSER_REMOTE_E2E_NOT_VERIFIED. Health 200 não é
  prova funcional do parser.
- Nenhuma falha material após o deploy → nenhum rollback solicitado.

## L. Advisories high/critical (produção, `pnpm audit --prod`)

| Momento | high/critical |
|---|---|
| Antes do PROMPT 11.5 | 14 |
| Após 11.5 / 11.5.1 | 2 (ambos `xlsx` 0.18.5: GHSA-4r6h-8v6p-xvw6, GHSA-5pgg-2g8v-p4x9) |
| **Agora (main `70d96c2d` e staging `0b5f5200`)** | **0** — baseline `allowed: []` |

## M. Coordenação

- PR #367 (aberto, base staging): comentário técnico com a nova baseline (SHA, PR #372, SheetJS, política
  não-registry, baseline vazia, contratos de ingestão alterados, revalidação de lockfile e gates). Branch não tocada.
- PR #370: já integrado à staging (por outra via) antes da propagação; sem comentário necessário.
- Prompt 15.1 não aguardado.

## N. Roteiro de homologação futura (parser em ambiente remoto)

Executado **por pessoa autorizada**, em tenant **sintético explicitamente identificado** (nunca a organização 1):
1. Pesquisa de preços: importar `.xlsx` pequeno (10 itens, acentos, zeros à esquerda, valores `1.234,56`) → itens em
   revisão idênticos à planilha.
2. `.xls` (BIFF8) equivalente → mesmo resultado.
3. Planilha com várias abas → aba correta selecionada.
4. Arquivo corrompido → mensagem "arquivo corrompido" sem retry.
5. Planilha acima dos limites (linhas/células) → mensagem de limite, sem dados parciais.
6. Pacote de proposta com documento de nome malicioso → entradas em `Documentos-Empresa/` sem travessia.
7. Conferir logs (`spreadsheet_parsed` / `spreadsheet_rejected`, sem conteúdo) e memória no período.
Registrar evidências; até lá: PARSER_REMOTE_E2E_NOT_VERIFIED / HUMAN_HOMOLOGATION_NOT_VERIFIED.

## O. Não realizado (fora da autorização) e pendências

Não realizados: merge de #367/#370; promoção de funcionalidades de staging para produção; migration 0321 ou outras;
reconciliação de dados; SQL remoto de escrita; escrita/upload/S3 em ambientes remotos; operações na organização 1;
alteração de secrets, flags, policies, bindings, permissões ou planos; deploy/rollback manual; testes adversariais
remotos; contorno de rede; desabilitação de gates; ampliação de baseline; force-push.

Pendências: homologação remota do parser (seção N); intermitência do smoke P0 piloto (seção H); limitação de
contêiner pequeno (seção C); leitura direta de `constrainedMemory` no contêiner Railway.
