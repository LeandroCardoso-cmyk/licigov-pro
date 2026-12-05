# PROMPT 11.6 — Segurança da ingestão de arquivos, XLSX e integridade de arquivos compactados

- **Data:** 2026-12-05
- **Branch:** `fix/secure-file-ingestion-xlsx` (base `main` `c52aadec`)
- **PR:** ver seção K (alvo `main`, **sem merge**)
- **Classificação final:** ver seção A

> Evidências produzidas por execução local (testes automatizados, scripts de prova em diretório temporário, banco
> MySQL **descartável local**). Nenhuma operação remota de escrita, nenhum tenant, nenhuma organização real, nenhum
> deploy. Dados de teste 100% fictícios.

---

## A. Resumo executivo

| Frente | Resultado |
|---|---|
| Advisories `xlsx` (GHSA-4r6h-8v6p-xvw6, GHSA-5pgg-2g8v-p4x9) | **Corrigidos.** `xlsx` 0.18.5 (npm, sem correção publicada) → **SheetJS 0.20.3** pelo canal oficial (`cdn.sheetjs.com`), sha512 fixado no lockfile e conferido contra a tag `v0.20.3` do repositório oficial |
| Verificação independente do audit | O `pnpm audit` **não enxerga** tarballs fora do registry: o sumiço das entradas não foi aceito como prova. Novo controle **fail-closed** no `audit:gate` (política declarada: origem, integrity, versão mínima segura, versão instalada) |
| Baseline de auditoria | `allowed: []` (2 → 0), com `prunedWave2` justificando; `pnpm audit --prod`: **0 high / 0 critical** (21 moderate / 4 low fora do escopo do gate) |
| Ingestão de planilhas | Leitura em **worker_thread descartável** com **timeout efetivo** (`terminate`), **guarda de memória** amostrado, semáforo de concorrência, triagem do ZIP, limites estruturais, erros determinísticos com mensagem clara |
| Compatibilidade | XLSX e **XLS binário (BIFF8)** preservados; paridade com os goldens da 0.18.5 (UTC: idêntico; America/Sao_Paulo: data civil idêntica) |
| Zip Slip (`proposalZipGenerator.ts`) | **Reproduzido** com o `archiver` real e **corrigido** (nome-base seguro + nomes únicos); integridade (CRC) verificada |
| Auditoria independente | 0 P0; **2 P1 reproduzidos e corrigidos**; P1/P2 de memória corrigido; P2 relevantes corrigidos |
| Health de produção | **Verificado** (200/200/200; deployment `776ee8ab` = `c52aadec`) — leitura apenas |

**Classificação: `SECURE_FILE_INGESTION_PR_READY`** — com as limitações residuais explícitas nas seções D e J (o guarda
de memória é por amostragem e o `resourceLimits` do Node **não** é a garantia). Não declarado: implantação,
homologação, "zero vulnerabilidades".

## B. Baseline

- `main` `c52aadec`: `xlsx@0.18.5` (dependência direta de produção) com 2 advisories high em
  `security/audit-baseline.json` (`allowed` com 2 entradas — únicas restantes após o PROMPT 11.5).
- Uso de `xlsx`:
  - **leitura de arquivo não confiável:** `server/parsers/xlsxParser.ts` (pipeline canônico de ingestão:
    `ingestion.createSession` → upload → `importQueueService` → `XlsxParser`), na **thread principal**, sem timeout,
    sem limite de recursos, sob a fila **serial** compartilhada por todos os tenants;
  - **escrita de dados confiáveis:** `server/services/excelService.ts` (exportação).
- Vetores dos advisories: prototype pollution na leitura (GHSA-4r6h, < 0.19.3) e ReDoS (GHSA-5pgg, < 0.20.2) —
  ambos alcançáveis pelo upload de planilha por usuário `operator` autenticado.
- `proposalZipGenerator.ts`: `fileName` de `company_documents` (cadastro admin sem sanitização) usado como caminho
  de entrada ZIP. Sem chamador atual (código morto, guardado pelo teste `pr0-security-emergency-closure`), mas
  exportado e reutilizável.

## C. Escolha técnica do parser

| Opção | Avaliação |
|---|---|
| Manter 0.18.5 do npm | Vulnerável; o registry npm parou em 0.18.5 (a SheetJS publica só no próprio canal) |
| ExcelJS | **Não lê XLS binário** (só OOXML). Trocar excluiria `.xls` silenciosamente — proibido. Não foi encaminhado XLS a parser incompatível nem renomeado para XLSX |
| **SheetJS 0.20.3 (CDN oficial)** | **Escolhida.** Mesma API e mesma semântica de extração (`cellDates`, `sheet_to_json(header:1, defval:"")`), XLS/XLSX, corrige os dois advisories (≥ 0.20.2) |

Proveniência (seção G detalha): tarball `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`,
sha256 `8dc73fc3…bb99fe8`, sha512 `oLDq3jw7…uH+3AJA==`; Apache-2.0; **sem dependências e sem install scripts**;
`xlsx.js`, `xlsx.mjs`, `package.json`, `types/index.d.ts`, `dist/xlsx.full.min.js` e `LICENSE` **idênticos** aos da
tag `v0.20.3` (commit `8a7cfd47…`) do repositório oficial `git.sheetjs.com` (API Gitea). Nenhuma fonte não verificada.

## D. Segurança da ingestão

Implementação: `server/parsers/spreadsheetSandbox.ts` (sem novo pipeline, sem nova infraestrutura, sem fila
paralela); `XlsxParser.parse` só troca a leitura — o restante (cabeçalho, itens, tipagem, declarações) é o mesmo.

| Controle | Como | Evidência |
|---|---|---|
| Isolamento de execução | `worker_thread` descartável por arquivo (`eval`, funciona no bundle único do esbuild — verificado com bundle de prova) | testes A–F/G–R |
| **Timeout efetivo** | `setTimeout` → `worker.terminate()`: interrompe JS síncrono do parser e libera o isolate. **Não é `Promise.race`** | teste K/L: com limite de 50 ms devolve muito antes do parse completo; nenhum `MessagePort`/handle remanescente |
| Memória | `resourceLimits` configurado **mas medido como NÃO aplicado** no Node 22.23 local (worker passou de 1 GB com teto de 64 MB). Garantia real: **guarda amostrado (50 ms)** — heap do worker (`worker.getHeapStatistics`, quando a API existe — Node ≥ 22.16/24) e **crescimento do RSS do processo**, com teto derivado da memória do contêiner (`process.constrainedMemory()`/`os.totalmem()`: 20%, entre 256 e 768 MB). Acima do teto, o worker é encerrado | teste M; prova: 35 MB/100 mil linhas encerrado em ~0,8 s com teto reduzido; processo segue |
| Concorrência | Semáforo FIFO por processo (`MAX_CONCURRENT_PARSES = 2`), com **entrega direta da vaga** (sem "furar fila") | teste N: pico ≤ 2, fila zerada ao fim |
| Responsividade | Parse fora da thread principal | teste O: timer de 10 ms segue disparando; prova local: 100 mil linhas em ~5 s com o event loop livre |
| Limites estruturais | abas (200), linhas com dados (200 mil), células extraídas (2 M), entradas ZIP (20 mil), tamanho descomprimido **declarado** (1 GB) — sempre **erro explícito**, nunca dados parciais | testes J, P1-1 |
| Faixa inflada / dados fora da faixa | `<dimension>` inflada é recortada ao último dado real **somente** quando estoura o orçamento; dado real **além** da faixa declarada amplia a faixa (nunca é descartado em silêncio) | testes I, P1-1 |
| Zip bomb | triagem do diretório central antes de descomprimir (barata; valores declarados podem mentir — a proteção efetiva é memória/tempo/limites) | teste J (64 MB de zeros → ~64 KB) |
| Limpeza | worker sempre encerrado; timers/intervalos limpos; semáforo liberado em `finally`; buffer transferido (cópia) | teste K/L |
| Categorias de erro | `CORRUPT_FILE`, `SPREADSHEET_LIMIT_EXCEEDED`, `SPREADSHEET_TIMEOUT`, `SPREADSHEET_RESOURCE_LIMIT` = **determinísticos** (sem auto-retry, desfecho `PARSER_FAILED` com mensagem específica); `SANDBOX_UNAVAILABLE` → `PARSER_FAILURE` (transitório, retry existente). `PROCESSING_TIMEOUT` do PDF **inalterado** (transitório) | testes de classificação/não regressão |
| Fórmulas, macros, links externos | não avaliados/executados (SheetJS lê o valor armazenado) | — |
| Observabilidade | `serviceLogger("spreadsheetSandbox")`: `spreadsheet_parsed` / `spreadsheet_rejected` com bytes, abas, código, limite, duração, `importSessionId` — **sem conteúdo de células**; stdout/stderr do worker drenados | teste Q/R |
| Segredos | worker com `env: {}` e `execArgv: []` (não herda `DATABASE_URL`, `JWT_SECRET`, chaves) | teste P2 |

**Limitações residuais (declaradas, não mascaradas):**
1. `worker_threads` protege **disponibilidade**; não é fronteira contra execução de código no mesmo processo — essa
   proteção vem da versão corrigida do parser.
2. O guarda de memória é **por amostragem**: entre amostras pode haver ultrapassagem transitória. Em produção
   (Node 22.14) **não há** `worker.getHeapStatistics`; vale o guarda de RSS do processo, que é **global**
   (parses concorrentes e outros trabalhos do processo somam) — conservador: pode recusar um arquivo legítimo muito
   grande sob carga, com mensagem clara e reprocessamento manual possível (estágio recuperável). O tamanho real do
   contêiner de produção não foi consultado (**NOT_VERIFIED**); o teto se adapta a ele em runtime.
3. Timeout de 60 s na fila serial (desenho pré-existente): um arquivo pode ocupar a fila por até 60 s.
4. Limite de 50 MB **mantido** (sem justificativa para alterar).

## E. Compatibilidade

- **Goldens** (`server/__tests__/fixtures/spreadsheets/xlsx-goldens.json`): saída da versão **anterior** (0.18.5) para
  8 casos gerados pelo ExcelJS (cotações, vazios, formatadas, datas, fórmulas, mescladas, abas, números) + 2 XLSX de
  outro gerador. A nova leitura isolada produz **saída idêntica** (UTC). Em `America/Sao_Paulo` só as células de data
  diferem — por 28 s, correção da deriva LMT da 0.18.5 — e a **data civil** (única usada pelo parser,
  `toISOString().slice(0,10)`) é idêntica. Comparação ampliada (21 casos, inclusive xls/biff5/xlml gravados pelas
  duas versões): 21/21 idênticos em UTC.
- **XLS binário (BIFF8)**: `itens-biff8.xls` (OLE/CFB real) → 2 itens, igual a antes.
- **Valores brasileiros / zeros à esquerda / acentos**: `"00123"`, `"000045"`, `1234,56`, "Açúcar…" preservados (XLSX e XLS).
- **Múltiplas abas** (ordem, nomes, aba-alvo) e **reexecução idempotente** (mesma matriz, mesmos itens).
- **Exportação** (`excelService`, import ESM `* as XLSX`): gera XLSX válido relido pelo leitor isolado.
- `PARSER_VERSION` 1.2.0 → **1.3.0** (motor mudou; rastreabilidade na proveniência dos itens).
- Upload: `.xls` exige conteúdo OLE e `.xlsx` exige ZIP (`validateUploadContent`) — inalterado e testado (H).

## F. ZIP

- **Reprodução:** o `archiver` 7.0.1 remove apenas `../` e `/` do **início**; `Documentos-Empresa/../../fora.txt`
  chega intacto ao diretório central (teste "reprodução").
- **Correção:** `safeArchiveEntryName` (em `packageAuthority.ts`, ao lado do `UniqueFileNamer` já usado pelos pacotes):
  nome-base apenas; remove separadores, `..`, raiz/unidade, controle, caracteres inválidos no Windows, barras
  "parecidas" (∕ ⁄ ／ ﹨ ⧸) e caracteres de formatação/bidi (U+202E); prefixa nomes reservados do Windows
  (inclusive `nul.tar.gz`, `CONIN$`, `COM¹`); preserva acentos e extensão; nunca vazio. `proposalZipGenerator` reserva
  as 3 entradas fixas e todos os nomes via `UniqueFileNamer`, sempre dentro de `Documentos-Empresa/`.
- **Testes S–W:** nomes legítimos preservados; 14 nomes maliciosos neutralizados; colisões (inclusive só por
  maiúsculas) com sufixo determinístico; `generateProposalZip` real (dependências substituídas): nenhuma entrada
  escapa, nenhuma colisão, **CRC-32 confere** e cada entrada carrega exatamente o seu conteúdo.
- Os demais geradores ZIP (`zipService.ts`, `directContractPackage.ts`) já usavam nomes gerados pelo servidor.

## G. Baseline de auditoria

- `security/audit-baseline.json`: `allowed: []`; `prunedWave2` registra a remoção dos 2 GHSAs **depois** da prova
  independente — não por sumiço no audit.
- Por que o sumiço não basta: `pnpm audit` não avalia dependências resolvidas por tarball. Controle novo
  (`scripts/audit-gate-lib.mjs` + `security/non-registry-dependencies.json`), **fail-closed**:
  - toda resolução que não seja `{integrity}` do registry (tarball, git, directory, forma em bloco) precisa estar
    declarada; origem e integrity do lockfile devem coincidir com a política;
  - versão do lockfile e versão **instalada** ≥ `minSafeVersion` (0.20.2); pré-release nunca conta como segura.
- Evidências X–Z:
  - **X (vulnerável ausente):** lockfile sem `xlsx@0.18.*` nem dependências transitivas antigas (`cfb`, `ssf`,
    `codepage`…); instalação limpa (store vazio, `--frozen-lockfile`, 1093 pacotes baixados) contém só
    `xlsx@…0.20.3.tgz`.
  - **Y (corrigida comprovada):** versão instalada 0.20.3; arquivos idênticos à tag oficial; advisories fixados em
    0.19.3/0.20.2.
  - **Z (reprodutível):** com store limpo e integrity divergente, o pnpm falha com `ERR_PNPM_TARBALL_INTEGRITY`
    (provado em projeto isolado). Limitação: com store já populado, o pnpm não reverifica o tarball em cache.
- Dependência operacional nova: o build precisa alcançar `cdn.sheetjs.com`; o Dependabot não acompanha `xlsx` —
  atualizações futuras exigem atualizar a política (o gate falha se a origem mudar sem ela).

## H. Testes

| Suíte | Resultado |
|---|---|
| `prompt11-6-spreadsheet-sandbox.test.ts` (A–R + regressões da auditoria) | 31/31 (UTC e America/Sao_Paulo) |
| `prompt11-6-archive-entry-names.test.ts` (S–W) | 6/6 |
| `prompt11-6-excel-export.test.ts` | 1/1 |
| `audit-gate-non-registry.test.ts` + `audit-gate-lib.test.ts` | aprovados |
| `pnpm check` | OK |
| `lint-changed.sh` (regra do CI, base `main`) | OK (14 arquivos, 0 avisos) |
| `pnpm build` + bundle de prova do sandbox | OK |
| `pnpm audit:gate` | OK (0 high/critical; não-registry verificado) |
| Suíte completa (`vitest run`, sem banco), após as correções da auditoria | 497 arquivos aprovados / 137 pulados (smokes MySQL sem banco); 9037 testes aprovados, 0 falhas |
| Smokes MySQL de ingestão (9 arquivos: p0-pilot-hardening/foundation, binding, correction, promotion, OCR, reextraction, price-research-review, homolog-e2e canonical) | 76/76, 0 pulados (banco descartável local) |
| `pnpm test:smoke:security` | 41/41 arquivos, 416/416 (banco descartável **limpo**) |

Observação: no banco descartável reaproveitado da missão anterior, 1 teste de ledger falhou (321 registros de
migração × 320 no journal da `main` — resíduo da propagação para staging). Repetido num banco limpo: aprovado. Nenhuma
migration neste PR. Testes pulados não foram contados como aprovados (137 arquivos pulados na suíte sem banco são os
smokes MySQL, mesmo número da `main`).

Itens Q (cross-tenant) e R (sem autorização): o sandbox não recebe `organizationId` nem identidade (teste P);
tenant e RBAC continuam no backend existente (`orgRoleProcedure("operator")`, sessão por organização) e cobertos pelos
smokes de ingestão/segurança acima.

## I. Auditoria independente

Investigador somente leitura (sem conhecimento das conclusões do integrador), com provas locais:

| # | Sev. | Achado | Tratamento |
|---|---|---|---|
| 1 | P1 | `sheetRows` descartava em silêncio linha esparsa além do limite | **Corrigido**: leitura completa + limite sobre o dado real; dado fora da faixa declarada é incluído. Teste P1-1 |
| 2 | P1 | Aba `"__proto__"` ⇒ falha transitória ⇒ retries/DLQ e texto de TypeError | **Corrigido**: matrizes como array alinhado + `Map`; código do worker validado. Teste P1-2 |
| 3 | P1/P2 | Teto de RSS fixo (+1 GB) desvinculado do contêiner | **Corrigido**: derivado da memória do contêiner (256–768 MB). Residual documentado (D) |
| 4 | P2 | Barras parecidas, bidi, reservados com vários pontos | **Corrigido** + teste |
| 5 | P2 | git/directory/forma em bloco escapavam do gate; pré-release | **Corrigido** + teste |
| 6 | P2 | Worker herdava `process.env` | **Corrigido** (`env: {}`) + teste |
| 7 | P2 | Código do worker não validado | **Corrigido** |
| 8 | P2 | `maxCells` 5 M alto para desserialização | **Reduzido** para 2 M |
| 9 | P2 | Semáforo: "furar fila" momentâneo | **Corrigido** (entrega direta da vaga) |
| 10 | P2 | `area` negativa | **Corrigido** (`Math.max(0, …)`) |
| 11 | P2 | Dependência da CDN; 60 s na fila serial | Documentado (G, D) — fora do escopo (sem nova infraestrutura) |

Sem achado P0. Áreas confirmadas sem problema: desfecho sempre resolvido, limpeza, conteúdo fora dos logs, códigos
sem colisão, `inspectZipContainer` resistente a fuzzing (20 mil buffers), `excelService` funcional.

## J. Segurança e tenant

- O worker recebe **apenas** bytes, limites e o caminho do módulo `xlsx`; nada de tenant, sessão, usuário, nome de
  arquivo. `organizationId` continua vindo do contexto autenticado no servidor.
- Dados extraídos continuam indo para **staging de revisão**; nada é promovido a fato oficial pelo parser.
- Sem conteúdo de planilha em logs; mensagens ao usuário genéricas por código; sem stack trace ao cliente.
- Sem retry automático para arquivo deterministicamente inválido.
- Nenhuma migration, secret, flag, policy, binding, tenant, organização 1, S3 remoto, SQL remoto ou teste contra
  ambiente externo.

## K. PR

- Branch `fix/secure-file-ingestion-xlsx` → `main`; título
  "fix(security): harden spreadsheet ingestion and archive integrity — PROMPT 11.6". **Sem merge.**
- Commits: dependência + gate; leitura isolada; Zip Slip; correções da auditoria; relatório; e commits
  `chore: mantém graphify-out fora do PR` (hook do grafo mantido ativo; `.graphify_root` sem caminho absoluto).
- PRs/branches de outros prompts (14.2, 14.3.1 #370, 15 #367) **não alterados**; nada de staging incorporado.

## L. Health de produção (somente leitura)

| Endpoint | Resultado |
|---|---|
| `https://licigovpro.com.br/healthz` | 200 `{"status":"ok","checks":{"database":"ok"}}` |
| `https://licigovpro.com.br/readyz` | 200 `{"status":"ok","checks":{"database":"ok"}}` |
| `system.health` | 200 `{"ok":true,"env":"production","db":true,"s3":true,"ai":true,"node":"v22.14.0"}` |

Deployment ativo (Railway, leitura): `776ee8ab-a599-4a7f-9b9d-cf2c9c9320a1` SUCCESS, commit `c52aadec` (PROMPT 11.5);
uptime coerente. A lacuna `NOT_VERIFIED` do 11.5.1 fica **resolvida**. Este PR **não** está implantado.

## M. Plano de integração futura (não executado)

1. Revisão humana do PR; CI verde (5 gates).
2. Merge em `main` por decisão do Owner → deploy automático; verificar `/readyz` e um upload XLSX/XLS sintético em
   tenant sintético identificado.
3. Propagação seletiva para `staging` (mesmo método do 11.5.1: reaplicar sobre a base de staging, sem trazer
   funcionalidades de staging para a `main`), com o smoke de ingestão em staging isolado.
4. Observar `spreadsheet_rejected` (códigos/limites) nas primeiras semanas para calibrar limites.
5. Garantir que o build do Railway alcança `cdn.sheetjs.com` (o build do CI já depende disso).

## N. Próximo incremento (um)

Medir em staging o consumo real de memória/tempo da leitura isolada com planilhas sintéticas grandes no contêiner
de produção (tamanho real de memória hoje **NOT_VERIFIED**) e, se o contêiner permitir, calibrar `maxRssGrowthMb`,
`maxRows` e `maxCells` com base nesses números.
