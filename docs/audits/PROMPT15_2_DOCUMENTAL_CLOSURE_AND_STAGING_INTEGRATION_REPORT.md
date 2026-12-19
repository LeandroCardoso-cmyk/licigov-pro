# PROMPT 15.2 — Fechamento do ciclo documental, integridade material e integração controlada em staging

> PR #367 · branch `claude/typed-contracting-subject-iwq2ep` · base `staging`
> Evidência de testes: **MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED** (MySQL 8 descartável, órgãos sintéticos 961531/961532;
> nenhum dado da organização 1). Nenhuma revisão, aprovação ou ratificação humana foi simulada.

## A. Objetivo e baseline

- Objetivo: fechar o ciclo documental. Isso inclui a emissão oficial do DFD na Licitação e na Contratação Direta, a integridade material residual da instrução da Direta e um status coerente após reabertura. O PR #367 (incluindo a migration 0321) segue para a staging pelo pipeline canônico.
- Baseline:
  - staging `0b5f520` (#372), com o #370 já incorporado;
  - branch em `43ed9ac` (Prompt 15.1), seguido do merge normal da staging `d365b15`. Não houve rebase nem force-push.
- Frente A:
  - SheetJS 0.20.3 chegou pela staging, com o host oficial da CDN liberado no ambiente de desenvolvimento;
  - baseline do audit gate: **0** (`[]`), sem ampliação.

## B. Causas encontradas (discovery dirigido, código conferido)

| Frente | Causa real | Natureza |
|---|---|---|
| B/C — DFD não emitível | `PROMOTABLE_KINDS` e enums do router não incluíam `dfd` | limitação técnica (não havia decisão institucional contrária) |
| D — governança concorrente | proposta, contratado e justificativas eram verificados fora da transação de escrita | janela TOCTOU com a ratificação |
| D — geração genérica | `documentEngine.generate` aceitava as linhagens da Direta | contorno da guarda (anexava versão depois da ratificação) |
| E — status pós-reabertura | status, listagem e herança de contrato liam a ratificação sem considerar a reabertura | status afirmava autorização vigente |
| F — integridade do parecer | o valor da proposta selecionada não entrava no fingerprint material | parecer não ficava desatualizado quando o preço mudava |
| H — evidências | substituir anexo e retirar validação ficavam livres após a ratificação | troca da base material da decisão |

## C. Implementação (reuso primeiro; nenhum motor novo)

- **DFD oficial (B/C).** O DFD entra no pipeline comum `promoteOfficialDocument`, com os mesmos controles de ETP/TR:
  - mínimo manager com membership relida;
  - `expectedContentHash`, idempotência, GET_LOCK por linhagem, ledger `official_document_promotions` e bloqueio `[REVISAR]`.
  O DFD é a raiz da cadeia (fonte sempre atual). Regenerar um DFD emitido é recusado (`OFFICIAL_DOCUMENT_REQUIRES_NEW_VERSION_CYCLE`), sob o mesmo padrão de ETP/TR. Na tela, `OfficialPromotionSection` foi reutilizada no `DFDWorkspace`. A emissão antecipada não é obrigatória: ETP e TR continuam usando o DFD como fonte, emitido ou não.
- **DFD importado.** A emissão é ato **novo**, datado agora, com `metadata.importedSource=true`; não certifica a origem externa.
  - A descendência é derivada do marcador **ou** do ledger `generated_document_edits` (`import_promote`/`import_replace`, até a última regeneração completa).
  - Assim, a marca sobrevive à edição que resolve o `[REVISAR]`.
- **Governança material da Direta (D/H).** Nova guarda `runUnderDirectInstruction`:
  - trava o workspace (FOR UPDATE), lê os fatos (FOR SHARE) e grava na mesma transação, em READ COMMITTED (evita o gap lock da 1ª versão de linhagem, achado do PROMPT 09);
  - cobre proposta, escolha do contratado (com o documento de razão da escolha), justificativa da contratação e justificativa de preço.
  - `runWithDirectInstructionLock` decide sobre a linha **relida sob trava**:
    - complementação (primeiro anexo; validar) é permitida mesmo com a instrução protegida;
    - substituição de evidência e retirada de validação exigem instrução editável.
  - `documentEngine.generate` recusa qualquer tipo do domínio `contratacao_direta` (`GOVERNED_LINEAGE`).
- **Status (E).** Nova base `RECORDED_RATIFIED_REOPENED`:
  - o status cai para "em andamento" e a nota informa: "Contratação anteriormente autorizada; instrução reaberta para ajustes. Nova decisão da autoridade competente é necessária para prosseguir.";
  - o ato anterior é preservado e não conta como "ponteiro sem ato";
  - a herança de contrato exige ratificação aplicável à instrução atual;
  - uma nova decisão restabelece o status, e o ledger mantém as duas decisões.
- **Parecer (F).** Fingerprint material v3 = v2 + valor da proposta selecionada.
  - v1 e v2 são comparados pela versão gravada, com as limitações declaradas.
  - Pedidos novos gravam a v3.
- **G — parecer × ratificação.** Não foi inventada política. A exigência de parecer antes da ratificação é decisão jurídica do órgão e fica registrada como pendente de definição. O controle vinculante existente (publicação) foi mantido.
- **I — ingestão.** A ordem de travas foi revisada sem ciclo encontrado. A intermitência de CSV não reapareceu, então não houve mudança.
- **J — identidade e reconciliação.** Sem alteração de código.
- **L/M — experiência e terminologia.** Mensagens operacionais curtas, no vocabulário existente.

## D. Arquivos alterados

- **Servidor:**
  - `services/documentPromotionService.ts`, `services/procurementProcessService.ts`, `services/directInstructionGuard.ts`;
  - `services/directProcurementService.ts`, `services/contractInheritanceService.ts`;
  - `routers/procurementProcessRouter.ts`, `routers/directProcurementRouter.ts`, `routers/documentEngineRouter.ts`;
  - `db/directProcurement.ts`, `db/procurement.ts`;
  - `domain/emissionPreconditions.ts`, `domain/draftRegeneration.ts`, `domain/directLegalOpinionTracking.ts`, `domain/directProcurementWorkspace.ts`.
- **Cliente:** `procurement/OfficialPromotionSection.tsx`, `procurement/DFDWorkspace.tsx`, `direct-procurement/labels.ts`.
- **Testes:**
  - novo smoke `integration/p15-2-documental-closure-mysql-smoke.test.ts`, registrado em `test:smoke:security`;
  - ajustes de mocks (ledger de promoções e guarda) e de duas expectativas superadas por decisão desta missão (DFD agora emitível; fórmula v3).
- **Sem migrations novas.** A única migration do PR continua sendo a 0321.

## E. Testes (MySQL real, órgãos sintéticos)

Smoke `p15-2-documental-closure`:

- **K1 — Licitação 004/2026** (Notebook 10, Monitor 15, Mouse 30):
  - `[REVISAR]` bloqueia; operador recebe FORBIDDEN; hash divergente dá CONFLICT; outro órgão recebe NOT_FOUND;
  - emissão com domínio, tenant, versão e hash corretos, e ledger com ator manager;
  - replay idempotente; `EMISSION_NO_CHANGES`; regeneração recusada;
  - o rascunho editado não altera a versão emitida, e o resumo indica divergência;
  - exportação DOCX/PDF da versão emitida.
- **K2 — Direta 002/2026:**
  - DFD oficial em `contratacao_direta` sem ratificação; a instrução continua `em_elaboracao`;
  - Edital recusado; geração genérica recusada em 7 tipos;
  - DFD importado, editado e emitido grava `importedSource`; o DFD próprio não grava.
- **K3 — Dispensa (governança):**
  - proposta, contratado, as duas justificativas, retirada de validação e substituição de anexo recusados com zero efeito;
  - complementação permitida;
  - dois "primeiros" anexos concorrentes: um entra e o outro é recusado;
  - 3 rodadas de ratificação × proposta/contratado concorrentes: nada gravado depois da decisão.
- **K4 — Inexigibilidade 003/2026:**
  - status, listagem e nota coerentes após a reabertura; ato histórico preservado;
  - herança de contrato recusada, depois restabelecida com a nova decisão (2 decisões no ledger).
- **K5 — Parecer:** mudar o valor da proposta selecionada desatualiza o parecer; voltar ao valor original restabelece; o pedido grava a v3.
- **Migration 0321** (`contracting-subjects-0321-migration` + `p15-contracting-subject`):
  - fresh, upgrade 0320→0321, replay idempotente e advisory lock `licigov_pro_migrate_release`: PASS.

Resultados agregados (estado final da árvore): ver a seção I.

## F. Auditoria independente (somente leitura) e correções

O auditor não editou nada.

- **P0:** nenhum (tenant, RBAC e autoria intactos; escritas embrulhadas usam o `tx`; ordem de travas estável; v1/v2 compatíveis byte a byte).
- **P1:** três, todos corrigidos e cobertos por teste.
  1. Nota "sem ato" após reabertura. Corrigido: o ato existe e é histórico; a nota de reabertura tem precedência.
  2. `importedSource` sumia na 1ª edição. Corrigido com a descendência pelo ledger de edições.
  3. Geração genérica em justificativas, ratificação e aviso da Direta. Corrigido: domínio inteiro governado.
- **P2 corrigidos no escopo:**
  - "primeiro anexo" e "retirada de validação" agora são decididos sobre a linha relida sob trava;
  - READ COMMITTED na guarda nova.
- **P2 em backlog (pré-existentes, fora do escopo):**
  - revalidação do DFD/ETP/TR oficial dentro da transação de regeneração lê snapshot sem trava (mesmo padrão já existente);
  - herança de contrato lê decisão e estado fora de transação; `createFromDirectProcurement` sem proposta não exige ratificação;
  - `syncContextualChecklist` roda fora da guarda.

## G. Segurança e integridade

- **Tenant:** toda leitura e escrita nova filtra por órgão; o teste cruzado dá NOT_FOUND.
- **RBAC no backend:** emissão manager+, com membership relida.
- **Imutabilidade:** versão emitida não muda com edição posterior.
- **Idempotência e replay:** cobertos.
- **Ledger:** promoções e decisões append-only.
- **Dados reais:** nenhum nos testes, logs ou fixtures.

## H. Gates locais (estado final)

| Gate | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | PASS |
| `pnpm check` (tsc) | PASS |
| ESLint `--max-warnings 0` nos arquivos alterados (regra da CI: `lint-changed.sh`) | PASS (o `pnpm lint` global tem dívida preexistente, fora do delta) |
| `pnpm build` | PASS |
| `pnpm audit:gate` | PASS — 0 advisories high/critical; baseline 0 |
| Vitest completo | PASS — 9446/9446 |
| Smokes MySQL (153 arquivos) | PASS — 1269/1269 |

## I. Resultados agregados de testes

- Vitest completo (`pnpm test`): **525 arquivos / 9446 testes PASS**, 0 falhas. Os 151 arquivos (1268 testes) pulados são os smokes que exigem MySQL, executados abaixo.
- Todos os smokes MySQL do repositório (`*mysql-smoke.test.ts`, `--no-file-parallelism`, MySQL 8 descartável): **153 arquivos / 1269 testes PASS**, 0 falhas. Incluem o novo `p15-2-documental-closure`, os 146 da CI e `test:smoke:security`.
- Teste pulado não foi contado como aprovado.

## J. CI (5 gates)

typecheck+lint-changed, unit, mysql-smoke, build e audit/security, executados no HEAD do PR. O resultado vai para a descrição do PR.

## K. Preflight operacional de staging (somente leitura)

- **Projeto e serviços:**
  - projeto `licigov-pro` no Railway, ambiente `staging`, serviço `licigov-pro`, banco `MySQL`;
  - origem: branch `staging` com `checkSuites=true`; o deploy automático espera a CI.
- **Deploy vigente:** SUCCESS no SHA `0b5f520`, igual à `origin/staging`.
- **Predeploy canônico:** `pnpm db:release:predeploy`, que executa `migrate-release` com advisory lock e `MIGRATION_DATABASE_URL` (o nome da variável foi conferido; o valor não foi lido).
  - Boot: "Schema validado (ledger aplicado + estruturas críticas presentes) — sem mutação em runtime".
- **Health:** `/livez`, `/healthz` e `/readyz` com 200 e `database: ok`.
- **Backup:** mecanismo oficial do Railway (snapshots de volume do MySQL, agenda diária). Último antes da integração: 2026-12-06 07:17 UTC (442 MB, expira 2026-12-12). É verificável.
- **Contagens agregadas do legado:** não executadas. Não há meio somente leitura autorizado sem ler a credencial do banco, e ela não foi exposta.
- **Delta de schema em relação à staging:** apenas `0321_contracting_subjects` (sql, snapshot, journal, schema.ts).

## L. Integração em staging

Condicionada aos gates. Sequência:

1. merge **squash** do PR #367 com `expectedHeadSha`;
2. deploy automático (CI da staging → build → predeploy aplica a 0321 sob o advisory lock);
3. verificação de SHA, logs do predeploy, ledger no boot, `/livez`, `/healthz`, `/readyz` e ausência de 5xx.

Sem deploy ou rollback manual e sem SQL remoto. Resultado registrado na descrição do PR #367 e no relatório final da missão; não há commit documental na staging depois do deploy.

## M. Reconciliação

**NOT_EXECUTED.** Não existe execução remota comprovadamente somente leitura com saída agregada sem ler a credencial do banco. Nenhuma escrita remota foi feita, e a organização 1 não foi tocada.

## N. Classificações

| Dimensão | Classificação |
|---|---|
| Desenvolvimento | ver relatório final (gates locais PASS) |
| Integração (staging) | ver relatório final |
| Migration 0321 | local PASS (fresh/upgrade/replay/lock); staging: ver relatório final |
| Reconciliação | NOT_EXECUTED |
| Homologação humana | NOT_VERIFIED |

## O. Roteiro de homologação humana (preparado, não executado)

Executar em staging, com tenant sintético identificado e por pessoas reais.

1. **Licitação.** Criar o processo, gerar o DFD e revisar, removendo os `[REVISAR]` com conferência real. Um gestor emite o DFD; conferir a versão emitida, a exportação DOCX/PDF e a recusa de regeneração. Seguir com ETP e TR.
2. **Dispensa.**
   - Registrar proposta e contratado e emitir o DFD.
   - A autoridade real ratifica. Conferir a recusa de alterar proposta, contratado e justificativas e de substituir evidência, e a permissão de anexar o primeiro documento.
3. **Reabertura.** A autoridade reabre com fundamento. Conferir a nota de reabertura e a herança de contrato recusada; a autoridade decide de novo e o contrato pode ser criado.
4. **Parecer.**
   - Pedir o parecer; o jurídico assina e devolve.
   - Alterar o valor da proposta selecionada: o parecer deve aparecer desatualizado.
5. **DFD importado.** Importar, editar e emitir; conferir o aviso de origem importada.

## P. Riscos e próximo incremento

- **Risco residual:** P2 de backlog da seção F (pré-existentes).
- **Decisão jurídica pendente (G):** parecer obrigatório antes da ratificação, por modalidade.
- **Próximo incremento de valor:** homologação humana do roteiro O em staging e, em seguida, a decisão G, para fechar a jornada Dispensa ponta a ponta com o servidor público.
