# PROMPT 15.1 — Fechamento arquitetural, governança material e excelência operacional da Contratação Direta

**Classificação: `DIRECT_PROCUREMENT_CLOSURE_PARTIAL`**: o código, os testes, a auditoria e os gates estão concluídos no escopo autorizado.
O que falta para a classificação `PR_READY` está fora do alcance desta missão: a compatibilidade com o PR #370 (Prompt 14.3/14.3.1) ficou `NOT_VERIFIED`, porque o #370 ainda não foi integrado à `staging` (ver seção N). Também não houve homologação humana.

> Toda evidência deste relatório é programática: testes Vitest e MySQL **descartável** local, com tenants sintéticos 961511/961512/961521/961522/961411/961412.
> Ratificações, reaberturas, pareceres e emissões feitos nos testes são `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Não são decisão de autoridade, revisão humana nem parecer jurídico.
> Não houve E2E visual. Nada foi aplicado em banco remoto: nenhuma migration remota, nenhuma reconciliação remota e nenhuma operação na organização 1.

---

## A. Resumo executivo

1. **Governança da instrução depois da decisão da autoridade (Frentes C/D/E/F).** O estado da instrução é derivado **só de atos registrados** — o ledger `institutional_decisions` (ratificação e reabertura), as publicações e os contratos registrados — e nunca do nome da etapa. Há quatro estados:

   | Estado | Quando |
   |---|---|
   | `em_elaboracao` | antes da ratificação |
   | `protegida` | depois de "ratificado" |
   | `reaberta` | depois de reabertura governada |
   | `historica` | há publicação ou contrato registrado |

   - A guarda transacional fica no backend e é a **primeira trava** da transação: `FOR UPDATE` na mesma linha do workspace que a ratificação trava.
   - Ela recusa alteração material com a instrução protegida ou histórica, com zero efeito e mensagem que indica o caminho legítimo.
2. **Reabertura governada (Frente D)**, implementada **sem migration e sem arquitetura nova**: reutiliza o mesmo ledger, o mesmo CAS por revisão e a mesma idempotência.
   - Exige responsável, cargo, data, referência e justificativa; o piso é manager.
   - Fica amarrada à ratificação exata (evidência `ratification:<id>` calculada sob lock).
   - A ratificação anterior continua preservada, mas deixa de se aplicar: publicar exige nova decisão da autoridade.
3. **Fingerprint material do parecer v2 (Frente A).** Passa a incluir a quantidade prevista (Contexto Canônico) e o lote de cada item.
   - Pedidos v1 continuam sendo comparados pela fórmula v1, sem reinterpretação, e a correspondência informa a limitação.
   - Uma versão de fórmula desconhecida nunca "corresponde" por presunção.
4. **Concorrência (Frente B).** A aprovação de Item Inteligente com especificação divergente revalida o digest **sob lock**, dentro da transação. Ratificação × edição ficam serializadas pela linha do workspace.
   - Teste de corrida: o J3 rodou 3× estável, nenhum item foi gravado depois da proteção.
   - A auditoria mostrou que o snapshot REPEATABLE READ precisava de leitura travante; isso foi corrigido.
5. **Identidade e proveniência (Frentes G/H).**
   - `businessDomainOfSubject` não tem mais fallback para `processo_licitatorio`: o domínio vem do tipo validado na fronteira, e falha de resolução gera erro tipado.
   - A validação de identidade é positiva: só `created`/`demonstrated` com tipo e órgão válidos.
   - A unicidade é global entre domínios.
6. **Reconciliação (Frente I).**
   - Escopo de escrita por organização, com digest do escopo.
   - Organização 1 protegida (recusada antes de qualquer escrita).
   - Revalidação por lote (`FOR UPDATE` no registro + reclassificação + equivalência).
   - Uma divergência concorrente nunca vira sucesso.
   - Nenhuma execução remota.
7. **Parecer (Frente J).** `getLegalOpinion` exige o workspace de origem. Um parecer de outro workspace ou de outro órgão devolve `NOT_FOUND` neutro.
8. **Documentos da Direta (Frentes K/L/M).**
   - Exportação DOCX/PDF de DFD/ETP/TR pela própria interface da Direta.
   - Emissão oficial de **ETP/TR** pelo pipeline comum, com domínio `contratacao_direta`. O Edital é recusado.
   - A terminologia passou a ser "DFD externo (não elaborado no sistema)", em vez de sugerir que o DFD é desnecessário.
9. **Experiência do servidor (Frente N).**
   - Card "Situação da instrução", com o histórico de reaberturas e o formulário de reabertura, ao lado da ratificação.
   - Aviso de instrução protegida nos documentos preparatórios.
   - Selos de versão emitida.

## B. Baseline

| Item | Valor |
|---|---|
| Branch | `claude/typed-contracting-subject-iwq2ep` (PR #367 → `staging`) |
| HEAD de partida | `eb4d0d6` (CI 5/5 verde nesse SHA) |
| `staging` | `703711a` (#369 incorporado em `a0ad9b8`) |
| PR #370 | aberto, **não integrado** (head `694900e`) |
| Baseline de vulnerabilidades | 2 high de produção (XLSX — Prompt 11.6), mantida |
| Migration 0321 | **inalterada** (aditiva). Nenhuma migration nova |

## C. Integridade material (Frente A + E)

- **v1 (legado).** Modalidade, fundamento, objeto, contratado, preço e digests dos documentos preparatórios e dos itens (descrição/unidade).
  - É **byte a byte** a fórmula anterior; nenhum parecer já emitido passa a divergir por mudança de fórmula.
- **v2 (pedidos novos).** v1 + quantidade prevista (`items.<id>.plannedQuantity` do Contexto Canônico) + lote, por item ativo.
  - A ordem visual não é material. `"10"` e `"10.0"` são o mesmo valor; quantidade desconhecida (`null`) é distinta.
- **Comparação.** Cada pedido é comparado **pela versão que gravou** (`currentMaterialSourceByVersion`). Na correspondência v1 aparece a limitação "quantidades/lotes não integravam o vínculo".
- **Material × complementação × ajuste formal (Frente E).**
  - **Material:** fundamento, objeto, contratado, preço, itens (descrição, unidade, quantidade, lote, inclusão/retirada), DFD/ETP/TR e flags de exigência do fluxo.
  - **Complementação** (não passa pela guarda): anexar comprovante, validar documento do checklist, registrar publicação, registrar evento.
  - **Formal:** caixa, acentos, espaços e pontuação final do fundamento (não altera o fingerprint).
- **Evidência.** J1 (alterar a quantidade deixa o parecer desatualizado; reverter restaura) e os unitários `p15-1-direct-governance.test.ts` (v1/v2, versão desconhecida).

## D. Governança (Frentes C, D, F)

- **Domínio puro:** `server/domain/directInstructionGovernance.ts`.
- **Guarda:** `server/services/directInstructionGuard.ts`.
  - `assertDirectInstructionWritableTx` faz `FOR UPDATE` no workspace como 1ª leitura, lê o ledger com **leituras travantes** (`FOR SHARE`) e recusa com `PRECONDITION_FAILED`.
  - É no-op quando o id não é workspace da Direta (a Licitação não muda).
- **Caminhos cobertos pela guarda transacional:**
  - itens e lotes (`runItemsWrite`);
  - Itens Inteligentes (`applyGovernedItemTransition`, `resolveItemIdentity`, `applyItemSourceUpdate`);
  - rascunhos DFD/ETP/TR (geração com replay seguro e edição governada);
  - importação/promoção documental e de pesquisa de preços;
  - fundamento legal e forma de condução (UPDATE estreito + procedimento + evento na mesma transação);
  - exigências do fluxo (`configureFlags`, só quando há mudança).
- **Recusa antecipada (sem transação):** proposta, escolha do contratado e justificativas. A janela residual está registrada no backlog.
- **Publicação.**
  - Recusada quando a ratificação foi reaberta.
  - Os atos de publicação são gravados **sob o lock do workspace**, com a ratificação lida revalidada (corrida publicação × reabertura, achado da auditoria).
- **Reabertura (`recordDirectInstructionReopening`).**
  - Fluxo da transação: lock → replay por chave → fatos sob lock → regra de estado → `planDecision` (CAS) → insert → evento de timeline, com deadlock retry.
  - No replay com a mesma chave e evidência diferente, o resultado é **conflito**.
- **Estado histórico.** Nenhuma alteração direta e nenhuma reabertura. As correções seguem os atos próprios: retificação, aditivo e apostilamento.
- **Emissão de ETP/TR com a instrução protegida** continua permitida: o conteúdo já está congelado pela guarda, e emitir não o altera.

## E. Concorrência (Frente B)

- `assertDerivedSpecificationAcknowledged(…, tx)` relê os itens no executor da transação e trava o item de origem antes do CAS da aprovação.
- A ordem de travas é estável: **workspace → item → Item Inteligente**.
  - Exceção não cíclica: a promoção de importação trava a sessão antes do workspace (backlog).
- **J3:** ratificação × duas criações de item concorrentes, em 3 rodadas, com 3 execuções estáveis.
  - Só dois desfechos são possíveis: item gravado antes da decisão, ou recusa `DIRECT_INSTRUCTION_PROTECTED`.
  - Nenhum item tem `created_at` posterior ao `recorded_at` da ratificação.
- **Defeito encontrado e corrigido nesta rodada.**
  - Ao trocar o `FOR UPDATE` inicial por uma leitura simples (para evitar gap lock), o snapshot REPEATABLE READ passou a ser aberto antes da espera, e o ledger lido ficava desatualizado. O J3 detectou isso.
  - Correção: `FOR UPDATE` volta a ser a primeira leitura, e os fatos são lidos com `FOR SHARE`.
  - O gap lock curto em ids de Licitação é um custo aceito e documentado.

## F. Identidade e proveniência (Frentes G, H)

- **Validação positiva.**
  - `registrationAdmits(registration, kind, org)` admite só `created`/`demonstrated` com tipo e órgão válidos.
  - `classifyChildReference` classifica um registro fora do contrato como `conflicting`.
- **Unicidade global.** `registerContractingSubjectTx` recusa um id que já existe no outro domínio, em qualquer órgão.
- **Sem fallback de domínio.**
  - `businessDomainOfSubject(org, id, validatedKind?)` lança `ContractingSubjectUnresolvedError` (NOT_FOUND/INTERNAL) em falha de leitura ou identidade não inequívoca.
  - `subjectKind` passou a ser **obrigatório** em `generateDocument` e `generateDFDJustificationDraft`: nenhuma geração grava proveniência sem o tipo validado. Os três chamadores de produção (router) já o passavam; as 62 chamadas diretas de teste passaram a declarar `"licitacao"`.
  - Os routers passam `subject.kind` validado (DFD/ETP/TR, emissão).
  - Rótulos históricos já gravados não são alterados.
- **Leitura de linhagem oficial (autoridade upstream)** usa `businessDomainForLineageRead`, que não grava proveniência:
  - registro do próprio órgão fora do contrato, ou id ambíguo no órgão, gera erro tipado;
  - tipo registrado ou presença única dão o domínio real;
  - sujeito inexistente no órgão segue no rótulo da Licitação, sempre filtrado pelo órgão.
- **Testes com DB mockado.** Usam fakes explícitos (`server/__tests__/helpers/directSubjectFakes.ts`), e o comportamento real é coberto pelos smokes MySQL. A rodada completa dos 151 smokes revelou os caminhos que os fakes encobriam; eles foram corrigidos (achado 8).

## G. Reconciliação (Frente I)

- `applyContractingSubjectReconciliation({ organizationId? })` recusa a organização 1 (`RECONCILIATION_ORG_PROTECTED`) e escopos inválidos.
  - O digest é global ou do escopo; o gate de divergência vale só no escopo; uma org protegida é recusada também no modo global.
- **Por lote:**
  - `FOR UPDATE` no registro;
  - reclassificação (`RECONCILIATION_PLAN_CHANGED`);
  - equivalência (`RECONCILIATION_CONCURRENT_DIVERGENCE`);
  - INSERT com contagem exata.
- **Script `scripts/ops/contracting-subject-reconcile.ts`:** `--organization-id`; org 1 gera `ConfigError`; o dry-run é gated pelo digest do escopo.
- **Testes:** M2/R1–R3 da 0321 (bancos dedicados) e J6.
- **Nenhuma execução remota.** Falta uma trava entre execuções concorrentes do script (`GET_LOCK`); a revalidação por lote cobre a integridade (backlog).

## H. Parecer (Frente J)

- `getLegalOpinion({ workspaceId, requestId })` chama `requireWs` e exige que a solicitação esteja entre as originadas pelo workspace (`listLegalOpinionRequestsForOrigin`). Caso contrário, devolve `NOT_FOUND` neutro.
- O RBAC/contrato foi atualizado: `direct-procurement-rbac-contract`, `new007` (unitário e smoke).
- Segue registrado: `ratify` não verifica o parecer, mas a publicação verifica (gate `DIRECT_LEGAL_OPINION_REQUIRED`).

## I. Documentos (Frentes K, L, M)

- **Exportação (K).** `PreparatoryDocumentsSection` usa o exportador canônico (`procurementProcess.exportDocument` tipado).
  - A minuta sai identificada como não emitida.
  - Há aviso de edições não salvas.
  - J4: exportação DOCX na Direta; outro órgão recebe `NOT_FOUND`.
- **Emissão (L).** `promoteOfficial`/`officialSummary` com `subjectKind`, e `requireEmissionSubject` validando o tipo de documento para o sujeito.
  - `documentPromotionService` recebe `subject` (domínio, objeto e número vêm do sujeito).
  - J4 verifica: emissão de ETP por manager com `business_domain = contratacao_direta`; operador recebe FORBIDDEN; Edital é recusado; tipo errado não resolve.
  - **DFD não é emitível** nem na Licitação: emitir DFD seria uma capacidade nova (fora do escopo).
- **Terminologia (M).** "DFD externo (não elaborado no sistema)" e "Elabora o DFD no sistema", porque `sem_dfd` **não** significa que o DFD é desnecessário (art. 72, I).

## J. Experiência do servidor (Frente N)

- `InstructionGovernanceCard`: situação da instrução, histórico de reaberturas e formulário de reabertura (só para quem decide), com texto que corresponde à ação ("Registrar reabertura").
  - A tela explica que reabrir não é revogação nem anulação e que será necessária uma nova decisão da autoridade.
- Aviso de instrução protegida nos documentos preparatórios (leitura, exportação e histórico continuam disponíveis).
- Selo de versão emitida por documento.
- Invalidação de cache cruzada: ratificação, reabertura, documentos.
- Nenhum campo novo obrigatório fora da reabertura, que é o único ponto com efeito jurídico-operacional relevante (LICIGOV-FAST).

## K. Migration 0321 (Frente P)

**Inalterada.** Nenhuma correção se mostrou necessária e nenhuma migration nova foi criada. Sugestões para uma migration futura (exigem autorização específica):
- `CHECK` em `registration`/`kind`;
- alinhamento de charset/collation (o smoke desta rodada encontrou "Illegal mix of collations" `utf8mb4_unicode_ci` × `utf8mb4_0900_ai_ci` ao juntar `procurement_items` e `institutional_decisions`).

## L. Testes e gates (estado final)

| Gate | Resultado |
|---|---|
| `pnpm install --frozen-lockfile` | sem mudança de dependências (lockfile intocado) |
| `pnpm check` (tsc) | ✅ limpo |
| eslint (arquivos alterados, `--max-warnings 0`) | ✅ limpo |
| `pnpm test` (suíte completa, sem DB) | ✅ local: 516 arquivos / 9329 testes aprovados, 0 falhas (arquivos só-DB pulados nesta execução, cobertos na linha abaixo) |
| Smokes MySQL (todos `*mysql-smoke*`, local, descartável) | ✅ 151/151 arquivos, 1261/1261 testes, 0 falhas, em série (`--no-file-parallelism`, ~17 min) |
| `pnpm build` | ✅ |
| `pnpm audit:gate` | ✅ 2/2 (baseline), nada novo |

- **Novos:** `server/__tests__/unit/p15-1-direct-governance.test.ts` (16) e `server/__tests__/integration/p15-1-direct-governance-mysql-smoke.test.ts` (J1–J6, registrado em `test:smoke:security`).
- **Jornadas sintéticas:**
  - **002/2026** — Dispensa de materiais de limpeza (J1);
  - **003/2026** — Inexigibilidade de capacitação (J2): proteção → reabertura → correção → nova ratificação → publicação → histórica;
  - **004/2026** — Licitação com Notebook 10, Monitor 15 e Mouse 30 (J5; também no smoke P15 A).
- **Testes ajustados** a comportamentos alterados de propósito: p14-1, p15 G, sem042 (flags antes da ratificação), new007 (workspace obrigatório), new016 (tipo validado), contractingSubjectScope (emissão nos dois sujeitos) e 12 testes com DB mockado (fakes explícitos).

## M. Auditoria independente (somente leitura do delta)

**Resultado:** sem P0; 4 P1 e 6 P2. Todos os P1 foram corrigidos e retestados.

| # | Sev. | Achado | Situação |
|---|---|---|---|
| 1 | P1 | `resolveItemIdentity` (Direta) fora da guarda | ✅ guarda como 1ª instrução |
| 2 | P1 | `applyItemSourceUpdate` fora da guarda | ✅ processo lido antes, guarda → lock do item; mudança de processo vira CONFLICT |
| 3 | P1 | Corrida publicação × reabertura | ✅ atos de publicação sob lock do workspace com a ratificação revalidada |
| 4 | P1 | `configureFlags` mudava o gate depois da ratificação | ✅ guarda sob o lock quando há mudança (reenvio sem mudança não escreve) |
| 5 | P2 | `configureProcedure` gravava fora da transação guardada | ✅ procedimento e evento na mesma transação |
| 6 | P2 | Gap lock da guarda em ids de Licitação | ⚠️ mantido como custo aceito: a "correção" abria o snapshot antes da trava (regressão detectada pelo J3) |
| 7 | P2 | Recusa antecipada sem DB na Licitação | ✅ no-op sem DB (a guarda transacional é a autoridade) |
| 8 | P2→P1 | Fakes mascaram chamadores sem tipo (`upstreamAuthority.ts:64`, `contractItemIntelligenceService.ts:297`) | ✅ promovido a P1 (a rodada completa dos smokes mostrou Licitações legítimas quebrando). `subjectKind` obrigatório na geração e resolvedor de leitura de linhagem. `contractItemIntelligenceService` segue estrito: o item real sempre resolve |
| 9 | P2 | Promoção de importação trava a sessão antes do workspace (sem ciclo hoje) | backlog |
| 10 | P2 | Replay da reabertura ignorava evidência diferente | ✅ conflito; coberto no J2 |

## N. PR, CI e compatibilidade com o #370 (Frente O)

- **PR #367** (`claude/typed-contracting-subject-iwq2ep` → `staging`): atualizado com este incremento, **sem merge**.
- **PR #370:** aberto e não integrado à `staging`.
  - Teste de merge somente local (`git merge-tree`) com o head `694900e`: o código mescla sem conflito (inclusive `procurementProcessRouter.ts` e os adaptadores de templates institucionais). Os conflitos aparecem só em artefatos gerados de `graphify-out/`.
  - Compatibilidade funcional: **`NOT_VERIFIED`**. Quando o #370 entrar na `staging`, incorporar a `staging` nesta branch, regenerar o Graphify e rodar de novo os smokes da Direta e da emissão.
- SHA final, resultado dos 5 gates e resultado dos smokes: registrados na descrição do PR #367 (evita commit só documental depois da CI).

## O. Plano de integração — Prompt 15.2 (21 itens)

1. Aguardar a integração do PR #370 na `staging` (sem ação desta branch).
2. Incorporar `origin/staging` nesta branch por merge normal (sem rebase nem force-push).
3. Resolver conflitos de `graphify-out/` regenerando pelo mecanismo canônico (sem edição manual).
4. Rodar `pnpm install --frozen-lockfile`, `pnpm check` e o lint dos alterados.
5. Rodar `pnpm test` completo.
6. Rodar `test:smoke:security`, as smokes de emissão (c4b1/c4b2/new016) e as da Direta (p13, p14-1, p15, p15-1, sem042).
7. Conferir que os adaptadores de templates do #370 recebem o domínio do sujeito (Direta × Licitação) sem fallback.
8. Revisar a CI dos 5 gates no HEAD exato.
9. Revisar a descrição do PR e registrar o SHA de base.
10. Solicitar ao Owner a decisão de merge do #367 na `staging` (squash, `expectedHeadSha`) — **não autorizado nesta missão**.
11. Após o merge autorizado: verificar o deploy automático de staging (commit, predeploy, boot, health, logs).
12. Aplicar a 0321 **apenas em staging**, pelo `db:migrate:release` do deploy, com autorização específica.
13. Rodar o preflight da reconciliação em staging (dry-run, por escopo de organização sintética) — sem escrita.
14. Revisar o plano (classes, colisões, organização 1 sempre fora do escopo de escrita).
15. Aplicar a reconciliação **por organização sintética**, com o digest do escopo, mediante autorização específica.
16. Verificar a idempotência da reconciliação (2ª execução sem efeito) e o relatório de contagens.
17. Homologação integrada em staging com pessoa real: jornadas 002, 003 e 004/2026 (inclusive reabertura e nova ratificação por autoridade real do tenant sintético).
18. Registrar a evidência como homologação humana somente quando houver participação humana efetiva; senão, `BLOCKED_HUMAN_REVIEW`.
19. Plano de produção: janela, backup verificado e aplicação da 0321 pelo mesmo mecanismo de release.
20. **Rollback** da 0321: a migration é aditiva, então o rollback é **lógico** (desativar o consumo pelo código anterior; a tabela permanece). **Nunca `DROP TABLE`** como rollback: o registro é trilha de auditoria.
21. Monitorar em produção os logs `direct_instruction_*`, as recusas `DIRECT_INSTRUCTION_PROTECTED` e os erros `ContractingSubjectUnresolvedError` nas primeiras 72h.

## P. Próximo incremento (único)

**Emissão oficial de DFD pelo pipeline comum (Licitação e Direta)**, com a mesma governança de ETP/TR (manager, hash revisado, replay e domínio do sujeito).
- Fecha a cadeia documental oficial **DFD → ETP → TR → Edital**, que é o fluxo central do produto.
- Na Direta, permite instruir o art. 72, I, com versão oficial emitida, sem documento externo.

### Backlog (P2/preexistentes, não bloqueiam)

- Janela residual nas escritas de workspace só com recusa antecipada (proposta, escolha do contratado, justificativas): levar para transação com a guarda.
- Promoção de importação: guarda antes do lock da sessão.
- `GET_LOCK` entre execuções do script de reconciliação.
- `deriveDirectProcurementStatus` mostra "ratificado" depois da reabertura (o card de governança mostra o estado correto).
- `insertProcess`/`insertDirectProcurementWorkspace` usados por testes sem registro na 0321.
- Limpeza de smokes: o registro `contracting_subjects` sobrevive ao processo apagado. Corrigido no helper `cleanupOrgs`, no data039 e no integrated-journeys; outros smokes que reutilizam ids fixos podem precisar do mesmo ajuste quando rodados duas vezes no mesmo banco (a CI usa banco novo).
- `CHECK`s e collation da 0321 numa migration futura autorizada.
