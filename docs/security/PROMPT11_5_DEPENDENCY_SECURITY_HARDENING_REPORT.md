# PROMPT 11.5 — Redução do passivo de segurança, hardening e atualização governada de dependências

| Campo | Valor |
|---|---|
| Data | 2026-12-05 |
| Branch | `fix/security-dependency-hardening-wave1` (base `main` `0fd2b92`) |
| PR | #368 — `fix(security): reduce production dependency vulnerabilities — PROMPT 11.5` (**não mergeado**) |
| Classificação | **SECURITY_HARDENING_PR_READY** (condicionada aos 5 gates verdes no HEAD final; ver §I) |
| Escopo | Somente manifesto, lockfile e baseline do audit-gate. Nenhum código, migration, workflow, secret, flag, tenant ou ambiente remoto alterado. |

---

## A. Resumo executivo

- **Vulnerabilidades high/critical de produção** (GHSA únicos, `pnpm audit --prod`): **14 → 2**.
  - As 2 restantes são do `xlsx` 0.18.5. O registry npm não tem versão corrigida para elas.
- **`pnpm audit` completo:**
  - 146 → **42** entradas (128 → 41 GHSA únicos).
  - 31 → **16** pacotes afetados.
  - high+critical: 73 → **6**, todos dev/test, exceto os 2 do xlsx.
- **Baseline do audit-gate:** 14 → **2** entradas.
  - Só houve remoções, e cada uma está comprovada por `pnpm audit --prod`.
  - Nenhuma entrada foi adicionada e nenhuma severidade foi rebaixada.
- **Correções P0/P1:**
  - 12 advisories high/critical de produção corrigidos: tRPC, drizzle-orm, fast-xml-parser ×4, glob, minimatch ×3, lodash, tmp.
  - Dev/build corrigidos: tar (removido da árvore), vite 7, postcss, rollup, picomatch e pnpm-devDependency.
- **Testes:**
  - Typecheck, build, suíte unitária e smoke MySQL completo locais têm resultados **idênticos à main**: 8.988 testes unitários e 1.113 de smoke, 0 falhas.
  - Reproduções locais confirmam que tRPC e drizzle foram corrigidos.
- **Auditoria independente:** 11/11 PASS, sem P0/P1. O único P2 acionável (nanoid) foi corrigido.

## B. Baseline (antes)

| Métrica | main `0fd2b92` |
|---|---|
| `pnpm audit` entradas / GHSA únicos / pacotes | 146 / 128 / 31 |
| `pnpm audit` high+critical | 73 |
| `pnpm audit --prod` entradas | 50 |
| `pnpm audit --prod` high/critical (GHSA únicos) | 14 |
| `security/audit-baseline.json` `.allowed` | 14 entradas |
| `pnpm audit:gate` | PASS (todas as high/crit cobertas pela baseline) |

**Produção no início da missão:**
- Deploy `eda09a2e` (commit `0fd2b92`, hotfix cross-spawn 11.4) ativo.
- Staging em `a84459e` (deploy `3b23a0e2`).

## C. Inventário completo (residual após a onda 1)

O inventário completo **antes** da correção está arquivado fora do repositório: os JSONs de `pnpm audit` antes/depois ficaram no scratch da sessão. A tabela abaixo é o inventário **residual**: 42 entradas e 41 GHSA, das quais 24 são de produção.

| Pacote (versão instalada) | GHSA | Sev. | Corrigido em | Escopo |
|---|---|---|---|---|
| xlsx 0.18.5 | 4r6h-8v6p-xvw6, 5pgg-2g8v-p4x9 | high | sem versão no npm | **PROD** |
| mermaid 11.12.0 | ghcm, xcj9, 6m6c, 87f9, 6x64, 3rrr, 2v8p, rhh3 / c4c3 | moderate / low | ≥11.16.1 | PROD |
| qs 6.13.0 (via stripe/express) | 6rw7, q8mj, 4mjr, 6pq8 / w7fw | moderate / low | ≥6.16.1 | PROD |
| glob 10.5.0, 7.2.3 | 3g3m, c6wh | moderate | ≥13 / ≥14 (major) | PROD |
| minimatch 9.0.9, 10.2.5 | g3hv, c859 | moderate | ≥11 (major) | PROD |
| uuid 8.3.2, 10.0.0, 11.1.0 | w5hq | moderate | ≥11.1.1 | PROD |
| mdast-util-to-hast 13.2.0 | 4fh9 | moderate | ≥13.2.1 | PROD |
| katex 0.16.25 | 238p | low | ≥0.18.2 | PROD |
| @smithy/config-resolver 4.3.0 | 6475 | low | ≥4.4.0 | PROD |
| vitest 2.1.9 | 5xrq (critical), 82fw | critical / moderate | ≥3.2.6 / ≥4.1.11 | dev |
| tinypool 1.1.1 (via vitest 2) | 5gmw, 85c8 | critical | ≥2.1.2 | dev |
| vite 5.4.20 (via vitest 2) | 587h (high) + 8 moderate/low | high | ≥6.4.4 | dev |
| @vitest/mocker 2.1.9 | 82fw, qxg6 | moderate | ≥4.1.12 | dev |
| esbuild 0.18.20, 0.21.5 | 67mh | moderate | ≥0.25 | dev |
| postcss-selector-parser 6.0.10 | rj75 | moderate | ≥6.1.5 | dev |
| @babel/core 7.28.4 | 4x5r | low | ≥7.29.6 | dev |

**Totais finais:**
- Todas as entradas: low 6 / moderate 36 / high 3 / critical 3.
- Prod: low 4 / moderate 21 / high 2 / critical 0.

## D. Correções aplicadas

| Pacote | Antes → depois | Advisories eliminados | Método |
|---|---|---|---|
| @trpc/server, client, react-query | 11.6.0 → 11.8.0 | GHSA-43p4-m455-4f4j | bump conjunto da menor versão corrigida |
| drizzle-orm | 0.44.6 → 0.45.2 | GHSA-gpj5-g38j-94v9 | bump; `drizzle-kit generate` = "No schema changes" |
| fast-xml-parser (via @aws-sdk/xml-builder) | 5.2.5 → 5.12.1 | m7jm-9gc2-mpf2 (critical), 37qj, jmr7, 8gc5 + moderadas | override por faixa |
| glob | 10.4.5 → 10.5.0 | 5j98-mcp5-4vw2 | override por faixa |
| minimatch | 3.1.2 / 5.1.6 / 9.0.5 → 3.1.5 / 5.1.9 / 9.0.9 | 3ppc, 7r86, 23c5 | overrides por faixa |
| lodash, lodash-es | 4.17.21 → 4.18.1 | r5fr-rjxr-66jc + moderadas | override |
| tmp (via exceljs) | 0.2.5 → 0.2.7 | ph9p-34f9-6g65 | override |
| vite (dev) | 7.1.9 → 7.3.8 | v2wj, p9ff, 587h + moderadas | minor |
| tailwindcss, @tailwindcss/vite (dev) | 4.1.14 → 4.1.18 | remove `tar` da árvore (1 critical + ~20 high) | patch |
| postcss (dev) | 8.5.6 → 8.5.34 | 6g55, r28c, fxqj | patch |
| pnpm (devDependency usada por `audit:gate`) | 10.18.0 → 10.34.9 | 16 high | minor |
| brace-expansion@5 | 5.0.9 → 5.0.12 | qhr7, 6j4f, q2hr | ajuste de override existente |
| rollup / picomatch / source-map-js / browserslist (dev) | → 4.70.0 / 4.0.7 / 1.3.0 / 4.29.6 | mw96, c2c7, 68fv, c83g, 73wf | overrides dentro da faixa dos consumidores |
| postcss>nanoid | 3.3.18 → 3.3.20 | — (compatibilidade com postcss 8.5.34; P2 da auditoria) | override |

**Preservados:** cross-spawn 7.1.1 (11.4), dompurify 3.5.0, body-parser 1.20.9, @xmldom/xmldom 0.8.15, brace-expansion@1/@2 e tailwindcss>nanoid. Todos vêm de missões anteriores (#363/#366).

**Decisão de método:**
- `pnpm update --depth Infinity` foi tentado e **descartado**, porque teve dois efeitos indevidos:
  - reescreveu specifiers não relacionados;
  - deduplicou `@smithy/core` de produção para 3.31.1, versão *deprecated* por um bug de redação no logger.
- O lockfile foi refeito a partir do HEAD com bumps diretos e overrides **escopados por faixa de versão**.
- As entradas @smithy/@aws-sdk ficaram inalteradas.

## E. Dependências estruturais (tRPC / Drizzle / XLSX)

- **tRPC 11.6 → 11.8:** é um minor dentro de v11.
  - O advisory (prototype pollution em `formDataToObject`) só é alcançável via `experimental_nextAppDirCaller`, que o projeto **não usa**. A exposição real era NOT_REACHABLE; a atualização é de higiene.
  - Reprodução local de `__proto__[x]`: main **POLLUTED** → branch **not polluted**.
  - Typecheck, build e suíte completa sem regressão.
- **drizzle-orm 0.44 → 0.45.2:** o advisory é sobre escape de `sql.identifier`/`.as()`.
  - O projeto não monta identificadores dinâmicos a partir de entrada do usuário, então a exposição é LOW.
  - Reprodução local: na main, o identificador com crase escapa as aspas; na branch, ele é escapado corretamente.
  - `drizzle-kit generate` não gerou migration ("No schema changes"). **Nenhuma migration foi criada ou aplicada.**
  - O smoke MySQL completo (132 arquivos) passou com `db:migrate:release`.
- **xlsx 0.18.5:** **não alterado.** O pacote está abandonado no npm, e a correção (0.20.3) só existe na CDN da SheetJS.
  - Essa fonte não pôde ser verificada nesta sessão (o proxy bloqueia `cdn.sheetjs.com`), e o prompt proíbe instalar xlsx de fonte não verificada.
  - Trocar de biblioteca exige autorização e análise de impacto: exceljs não lê `.xls`.
  - **Encaminhado para missão própria** (§L e §M).

## F. Baseline de segurança (antes → removidas → final)

| | Entradas |
|---|---|
| Antes | 14 |
| Removidas (corrigidas e comprovadas por `pnpm audit --prod`) | 12: GHSA-23c5-xmqv-rm74, 37qj-frw5-hhjh, 3ppc-4f35-3m26, 43p4-m455-4f4j, 5j98-mcp5-4vw2, 7r86-cg39-jmmj, 8gc5-j5rx-235r, gpj5-g38j-94v9, jmr7-xgp7-cmfj, m7jm-9gc2-mpf2, ph9p-34f9-6g65, r5fr-rjxr-66jc |
| Adicionadas | **0** |
| Final | 2: GHSA-4r6h-8v6p-xvw6, GHSA-5pgg-2g8v-p4x9 (xlsx) |

O histórico das remoções fica registrado na chave `prunedWave1` do arquivo. A chave `pruned`, de missões anteriores, foi preservada. `pnpm audit:gate` passa (2/2 cobertas, 0 stale).

## G. Testes

Ambiente local: Linux, Node 22.23.5, pnpm 10.4.1 e MySQL 8.0.46 **descartável e local**. Nenhum banco real foi copiado.

| Etapa | main | branch |
|---|---|---|
| `pnpm install --frozen-lockfile` | ✅ | ✅ |
| `pnpm check` (tsc) | ✅ | ✅ |
| `pnpm build` | ✅ | ✅ |
| ESLint (`lint-changed.sh`) | — | ✅ (nenhum .ts/.tsx alterado) |
| `pnpm test` | 8.988 aprovados / 0 falhas | **8.988 aprovados / 0 falhas** |
| Sequência do job "Smoke MySQL + Isolamento" (`db:migrate:release`, 59 suítes e `test:smoke:security`) | 132 arquivos / 1.113 testes / 0 falhas / 0 pulados | **132 / 1.113 / 0 / 0** |
| `pnpm audit:gate` | PASS (14 na baseline) | **PASS (2 na baseline)** |

Observações sobre a tabela:
- **Build:** os mesmos 2.277 seletores CSS da main e o bundle do servidor com o mesmo tamanho.
- **ESLint:** em `server/_core`, `server/routers`, `server/parsers` e `scripts`, 62 problemas, idênticos aos da main.
- **`pnpm test`:** 137 arquivos e 1.165 testes pulados (são os smokes MySQL). **Não foram contados como aprovados.**

**Reproduções locais seguras (main × branch):**
- tRPC: prototype pollution corrigida.
- drizzle: escape de identificador corrigido.
- lodash 4.18: rejeita `imports` inválido em `_.template`.
- fast-xml-parser 5.12.1: S3Client real com handler HTTP simulado (ListObjectsV2 com entidades, PutObject, NoSuchKey) produz a mesma saída da main.
- archiver/glob (ZIP), exceljs (escrita e leitura) e xlsx (leitura): resultados idênticos.

Nenhum teste de exploração foi feito contra staging ou produção.

## H. Auditoria independente

Feita por um agente separado, somente leitura, sobre o diff e o lockfile. Resultado: **11/11 PASS, sem P0/P1.**

| Achado | Sev. | Tratamento |
|---|---|---|
| `postcss>nanoid` 3.3.18 fora da faixa `^3.3.20` exigida por postcss 8.5.34 | P2 | **Corrigido** (override 3.3.20; integridade conferida no registry; build e audit:gate refeitos) |
| Overrides fora do pin exato do consumidor: fast-xml-parser sobre @aws-sdk/xml-builder; lodash-es sobre chevrotain | P2 | Mantidos e verificados por teste local de S3 e ZIP. Recomenda-se smoke S3 pós-deploy (§K) |
| Riscos residuais (xlsx, vitest 2, packageManager) | P2 | Documentados em §L |

**Investigação de exposição:**
- xlsx: **PLAUSIBLE**.
  - `server/parsers/xlsxParser.ts` (`XLSX.read`) processa uploads autenticados (operator+) atrás de `FF_CANONICAL_INGESTION`.
  - Mitigações existentes: limite de 50 MB, *magic bytes* e MIME. Não há timeout nem isolamento do parse.
- fast-xml-parser: LOW (só respostas do S3).
- tRPC: NOT_REACHABLE.
- drizzle: LOW.
- glob/minimatch/lodash/tmp: NOT_REACHABLE.
- **Achado lateral (fora do escopo, não verificado):** `server/services/proposalZipGenerator.ts` monta o nome da entrada do ZIP a partir de um `fileName` armazenado. Isso pode permitir *zip-slip* na máquina que extrai o arquivo. Fica registrado para triagem.

## I. PR

| Campo | Valor |
|---|---|
| URL | https://github.com/LeandroCardoso-cmyk/licigov-pro/pull/368 |
| Branch | `fix/security-dependency-hardening-wave1` → `main` |
| Diff líquido | `package.json`, `pnpm-lock.yaml`, `security/audit-baseline.json` e este relatório (`graphify-out/` revertido para o estado da main) |
| Commits | eacca9b overrides transitivos · 9d3e4b1 tRPC 11.8.0 · 7b3e791 drizzle-orm 0.45.2 · 37b5f70 dev tools · d9a7658 baseline 14→2 · 3bf3cd6 graphify revert · 33232c4 nanoid 3.3.20 · 2a67e3f graphify revert · + commit deste relatório |
| Gates em `2a67e3f` | Typecheck + Lint ✅ · Build de Produção ✅ · Auditoria de Dependências ✅ · Testes Automatizados ⏳ · Smoke MySQL + Isolamento ⏳ (estado no momento da escrita; o HEAD final é reportado no fechamento da missão) |
| Merge | **NÃO realizado** (proibido nesta missão) |

## J. Saúde da produção (somente leitura)

- **Deploy ativo:** `eda09a2e` (commit `0fd2b92`, SUCCESS).
- **Tráfego:** 9 requisições em 2 h, 0 respostas 5xx. Nada foi alterado na produção por esta missão.
- **`GET /index.php`:** HTTP 200 após o deploy, às 16:05Z.
- **`/healthz` e `/readyz`:** HTTP 000 a partir desta sessão (bloqueio do proxy), portanto **NOT_VERIFIED**. Nenhuma credencial foi usada e o proxy não foi contornado.
- **Staging:** inalterado (`a84459e` / `3b23a0e2`).
- **Rulesets:** inalterados.

## K. Plano de integração (não executado)

1. **Decisão do Owner:** merge squash do #368 com `expectedHeadSha` = HEAD final e os 5 gates verdes no mesmo SHA.
2. **Deploy automático na Railway:**
   - Acompanhar `preDeployCommand` (`db:migrate:release`). Não deve haver migrations novas.
   - Acompanhar o boot e o status SUCCESS.
3. **Health:** `/healthz` e `/readyz` HTTP 200, verificados de rede com acesso. Se não houver acesso, registrar NOT_VERIFIED.
4. **Smoke funcional pós-deploy:**
   - Upload e download S3 (valida fast-xml-parser 5.12.1 via @aws-sdk).
   - Uma chamada tRPC autenticada qualquer.
   - Geração de ZIP de proposta e exportação Excel.
   - Tudo **em tenant sintético**, nunca na organização 1.
5. **Monitoramento:** 30–60 min de taxa de 5xx e logs de erro (`TRPCError`, `S3`, `XML`, `drizzle`).
6. **Regressão:** se algo quebrar, rollback pelo fluxo padrão da Railway (redeploy de `eda09a2e`), conforme autorização da missão de deploy. Esta missão não autoriza rollback.
7. **Propagação para staging:**
   - Fazer por PR dedicado: branch a partir de `staging`, reaplicando **apenas** os bumps e overrides deste PR, com `pnpm install` regenerando o lockfile **sobre o lockfile da staging**.
   - **Não** fazer merge indiscriminado staging↔main e **não** copiar o lockfile da main por inteiro.
8. **Compatibilidade com os Prompts 14.3 e 15:**
   - As branches dessas missões devem rebasear ou mergear a staging atualizada **depois** do PR de propagação.
   - Em conflito de lockfile, regenerar com `pnpm install`, sem escolher um lado inteiro.
   - Conferir que as versões fixadas são preservadas: tRPC ≥11.8.0, drizzle-orm ≥0.45.2, overrides de fast-xml-parser, glob, minimatch, lodash, tmp e cross-spawn.
   - `pnpm audit:gate` deve passar com a baseline de 2 entradas. Se 14.3 ou 15 reintroduzirem uma versão vulnerável, o gate falha, como esperado.
9. **Branches de evolução:**
   - Mesma regra: aplicar o patch de dependências, não o lockfile.
   - Validar com `pnpm audit --prod` e as suítes.
   - Nunca reampliar a baseline para acomodar regressões.

## L. Passivo residual

| Vulnerabilidade | Motivo de não corrigir | Exposição | Mitigação atual | Próxima ação | Missão própria? |
|---|---|---|---|---|---|
| **xlsx 0.18.5** — GHSA-4r6h (prototype pollution), GHSA-5pgg (ReDoS), high | Sem versão corrigida no npm; fonte CDN não verificável; troca de biblioteca exige autorização | PLAUSIBLE: upload autenticado (operator+) atrás de `FF_CANONICAL_INGESTION` | Limite de 50 MB, *magic bytes*, MIME, autenticação e RBAC | Escolher entre: SheetJS 0.20.3 via tarball verificado (hash fixado) / exceljs para `.xlsx` mais tratamento de `.xls` / parse isolado com timeout | **Sim (P1)** |
| vitest 2.1.9, tinypool 1.1.1 (critical), vite 5.4.20 via vitest (high), @vitest/mocker | Correção exige vitest 4 (major), com impacto em toda a suíte | Dev/CI apenas; não entra no bundle de produção | Executado só em CI e localmente | Migração vitest 2 → 4 | Sim (P2) |
| `packageManager: pnpm@10.4.1` | É decisão de toolchain (CI e Railway); fora do escopo de dependências | Build e CI | A devDependency `pnpm` (audit) já foi corrigida | Bump para ≥10.34.5 com validação de build na Railway | Sim (P2, pequena) |
| mermaid 11.12.0 (8 moderate, 1 low) | Bump de minor de biblioteca de renderização; exige validação visual | Renderização client-side de diagramas | DOMPurify 3.5.0 | Bump para ≥11.16.1 com teste visual | Não (próxima onda) |
| qs 6.13.0 (via express/stripe) | Pin transitivo; override exige validar express 4 | Parsing de query string (DoS) | Limites do express | Override `qs@<6.16.1` → 6.16.x com smoke HTTP | Não (próxima onda) |
| uuid 8/10/11.1.0 | Múltiplos majors transitivos | Baixa (o advisory exige uso específico de buffer) | — | Overrides por faixa (11.1.1+) | Não (próxima onda) |
| glob 10.5.0, 7.2.3 / minimatch 9.0.9, 10.2.5 | Correção só em majors fora da faixa dos consumidores | NOT_REACHABLE (sem padrões de usuário) | — | Acompanhar upstream (archiver, exceljs) | Não |
| mdast-util-to-hast 13.2.0, katex 0.16.25 | Transitivos de renderização markdown | Client-side | Sanitização existente | Overrides de patch | Não (próxima onda) |
| @smithy/config-resolver 4.3.0 (low) | Exige bump do AWS SDK | Baixa | — | AWS SDK ≥3.1074, que também elimina fast-xml-parser | Não (onda AWS) |
| esbuild 0.18/0.21, postcss-selector-parser, @babel/core (dev) | Transitivos de dev | Dev server apenas | — | Junto com vitest 4 | Não |

**Outros itens de backlog:**
- O aviso de *deprecation* do `@ungap/structured-clone` (CWE-502).
- A devDependency `add`, que parece acidental.
- O achado lateral de zip-slip (§H).

## M. Próximo incremento (único)

**Missão dedicada ao `xlsx`**:
- eliminar os 2 últimos high de produção (GHSA-4r6h-8v6p-xvw6 e GHSA-5pgg-2g8v-p4x9);
- adotar a forma de leitura de planilhas autorizada pelo Owner: SheetJS 0.20.3 por tarball de hash fixado e verificado, ou migração da leitura para exceljs com tratamento de `.xls`;
- acrescentar timeout e isolamento ao parse de uploads;
- zerar a baseline do audit-gate.

---

### Métricas comparáveis

| Métrica | Antes | Depois |
|---|---|---|
| `pnpm audit` entradas | 146 | 42 |
| GHSA únicos | 128 | 41 |
| Pacotes com advisories | 31 | 16 |
| high+critical (todas) | 73 | 6 |
| Prod entradas | 50 | 24 |
| Prod high/critical (GHSA únicos) | 14 | 2 |
| Baseline do audit-gate | 14 | 2 |
| P0/P1 de produção corrigidos | — | 12 |
| Riscos mitigados / não mitigados | — | 12 mitigados / 2 (xlsx) não mitigados |
| Atualizações estruturais futuras | — | xlsx, vitest 4, packageManager pnpm, AWS SDK |
