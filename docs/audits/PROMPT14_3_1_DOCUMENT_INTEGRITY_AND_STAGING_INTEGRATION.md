# PROMPT 14.3.1 — Integridade concorrente, correções residuais e integração controlada do PR #370

> Data: 05–06/12/2026 · PR: [#370](https://github.com/LeandroCardoso-cmyk/licigov-pro/pull/370) (squash em `staging`)
> Evidência documental: **MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED**. Nenhuma confirmação humana foi simulada.

## 1. Resumo executivo

O PR #370 (Prompts 14.3 e 14.3.1) foi integrado por squash em `staging`.
- O SHA esperado era `466d3b64`; o resultado é `411bc968`, com árvore idêntica ao HEAD validado.
- O deploy automático foi verificado (§17).
- O defeito P1 de consistência foi corrigido. Antes, a referência preliminar ao TR era validada fora da transação que grava a composição, e uma edição concorrente da minuta podia ser registrada no M1 com estado divergente.
- Agora a composição trava a minuta do TR pelo mesmo caminho dos escritores e recusa a gravação de qualquer divergência antes do commit.

Também foram feitas as seguintes correções:
- O histórico de revisões passou a ser verificado por continuidade da cadeia.
- O TR devolvido para ajustes só é usado com ciência explícita.
- Foi eliminado um deadlock real reproduzido no smoke.

A auditoria independente encontrou 1 P1 (mensagem de orientação) e 4 P2. O P1 e 2 dos P2 foram corrigidos; os outros 2 P2 não se aplicam, porque o 14.3 nunca chegou a um ambiente persistente.

## 2. Escopo e restrições respeitadas

**Feito:**
- correções na branch do PR #370;
- testes em MySQL descartável (Docker local);
- auditoria independente somente leitura;
- Graphify canônico;
- push normal;
- merge squash do #370 em `staging` com `sha` esperado;
- comentário técnico no PR #367.

**Não feito:**
- merge em `main`;
- merge ou push no #367;
- migrations;
- SQL remoto de escrita;
- operações em tenants remotos;
- mudança de flags, secrets, policies ou bindings;
- uso da organização 1;
- Revisão 2 remota;
- IA paga;
- atos humanos simulados;
- emissão;
- deploy ou rollback manual;
- mudança de baseline;
- force-push.

## 3. Preflight

| Item | Valor |
|---|---|
| Base `staging` | `703711a0` (contida na branch) |
| HEAD inicial | `79befff6` (CI 5/5 verde) |
| HEAD final do PR | `466d3b642429142e2f9b97314ef965f00de235fd` |
| `main` | `c52aadec` (inalterada) |
| Migrations/schema/deps no diff | nenhuma (`drizzle/`, `package.json`, `pnpm-lock.yaml` intocados) |
| Proteção de `staging` | branch não protegida; nenhum ruleset aplicável |
| PR | `mergeable=true`, `mergeable_state=clean`, não draft |

## 4. Frente A — ponto de consistência transacional (P1)

**Antes (14.3).** O pin preliminar era validado (id + revisão + hash) antes da transação `template.compose`. Entre a validação e o commit, uma edição humana do TR podia ser commitada. O M1 registrava então a referência a um estado que já não existia.

A reprodução foi feita com as duas checagens desligadas temporariamente: o cenário A do P3 compôs com sucesso sobre a minuta alterada.

**Depois (14.3.1).** A primeira etapa da transação de composição é `confirmPreliminaryReferencesTx`, executada antes de `getManifest` e da gravação do M1. Ela faz três coisas:
1. Trava a minuta com `SELECT … WHERE organization_id, process_id, kind FOR UPDATE`. É o mesmo índice e a mesma ordem usados por `applyDraftContentMutationTx` e pela recomposição e revinculação do draftAdapter.
2. Lê o ledger `generated_document_edits` daquela minuta.
3. Compara com a referência do M1: processo, tipo, hash, revisão (histórico verificável), estado, título normalizado e linhagem `trparams:`.

Qualquer divergência gera `PRELIMINARY_SOURCE_CHANGED`. A transação inteira é desfeita, sem gravar M1, rascunho ou versão técnica. A versão escolhida nunca é trocada por outra.

**Caminhos cobertos.** O único gravador de M1 é `insertGenerationManifest`, chamado só por `generateTemplatedDocument`. Isso cobre composição nova, replay, ressincronização, recomposição R3 e revinculação. Se o M1 tem `preliminaryDocRefs` e não há porta de confirmação, a composição é recusada (`PRELIMINARY_CONSISTENCY_UNAVAILABLE`).

**Deadlock real (encontrado e eliminado).** A primeira versão do lock causou um deadlock:
- a composição tomava um lock S pela PK e depois varria `idx_gd_org` em `FOR UPDATE` para o Edital;
- a edição humana do TR fazia o inverso (X no índice, depois a PK);
- o InnoDB escolhia a edição como vítima.

O lock pelo caminho dos escritores eliminou o ciclo. Depois disso, 5 execuções completas do smoke P3 rodaram sem deadlock (3 antes e 2 depois das correções da auditoria).

**Ledger sem `FOR SHARE` (achado P2 da auditoria).**
- Todo escritor do ledger trava antes a linha da minuta, que já está em X na composição.
- Por isso a leitura sem lock, feita depois de adquirido o lock, vê o histórico final.
- Um `FOR SHARE` travaria gaps do índice de escopo `(org, processo, tipo, criado_em)` e poderia fechar ciclo com a edição de outra minuta do mesmo processo, como o Edital.
- A ordem dos locks com várias referências é determinística: pelo tipo, na ordem do índice, e depois pelo id.

## 5. Frente B — continuidade do histórico (ledger e minutas legadas)

`assessDraftHistory` classifica o histórico em quatro estados:

| Estado | Condição | Versão |
|---|---|---|
| `VERIFIED_FROM_CREATION` | criação no ledger + cadeia contínua até o conteúdo atual | 1 + alterações |
| `VERIFIED` | origem governada (autor registrado, C.4B.3A) + cadeia contínua | 1 + alterações |
| `LEGACY_PARTIAL` | sem autor e sem criação no ledger | **nenhuma** (não selecionável) |
| `INCONSISTENT` | elo perdido, criação fora da 1ª posição ou hash final ≠ conteúdo | **nenhuma** |

- O cálculo no pin (`viewOf`) e no ponto de consistência usa as mesmas regras: mesma normalização de título, mesmo `structuredParamsMarker` e mesma `governedOrigin`.
- **Correção do P1 da auditoria.** A mensagem para minuta legada sugeria "salvar uma nova versão" como saída. Isso não funciona, porque a edição preserva o autor nulo e não grava a criação. A mensagem agora orienta usar o TR oficial emitido, no servidor e na tela. Ancorar o histórico de minutas legadas é decisão de produto e não foi presumida.

## 6. Frente C — TR devolvido para ajustes (`rejeitado`)

- **Servidor.** Uma minuta `rejeitado` exige `acknowledgeReturnedForAdjustments === true` (`PRELIMINARY_SOURCE_RETURNED_ACK_REQUIRED`).
  - O zod do router é estrito, então o cliente não consegue enviar `expected`.
  - A ciência automática só existe na revalidação de um M1 que já registrou `rejeitado`, com estado e linhagem iguais.
- **Tela.**
  - O estado real é destacado ("devolvida para ajustes").
  - Aviso e caixa de ciência aparecem só quando essa minuta está selecionada.
  - A ciência fica presa ao TR selecionado.
  - A minuta nunca é reescolhida automaticamente a partir da composição anterior.
- **Documento.** O texto da referência diz "(devolvida para ajustes)", nunca "aprovado" ou "emitido".
- Não há mudança de estado da minuta nem emissão.

## 7. Frente D — verificação dirigida de coerência

Itens revisados sem defeito:
- O BUDGET vem sempre da Pesquisa de Preços.
- Sob sigilo, as chaves de valor ficam ausentes.
- Valor zero nunca substitui ausência.
- ITEMS sem itens gera `CANONICAL_ITEMS_REQUIRED`.
- A emissão recalcula a coerência a partir dos valores canônicos, então apagar o `[REVISAR]` não desbloqueia.
- As mensagens de divergência trazem só códigos, nunca valores.

## 8. Frente E — emissão, replay e transição preliminar → oficial

- Um M1 com referência preliminar continua não emitível (`PRELIMINARY_REFERENCE_NOT_ISSUABLE`).
- Um M2 com `preliminaryDocRefs` é inválido.
- A troca de minuta, ou de preliminar para oficial, é mudança de autoridade: recomposição governada com CAS.
- A assinatura de `changedAuthorities` passou a incluir o estado e a linhagem da minuta. Uma mudança só de estado agora permite recompor.
- O replay é idempotente: duas composições concorrentes terminam ambas *fulfilled*, com um único M1.
- `structuredParamsDigest` só entra no M1 quando existe (chave ausente caso contrário), então hashes de manifests sem digest não mudam.

## 9. Testes de reprodução e dirigidos (A–U)

| Bloco | Onde | Resultado |
|---|---|---|
| A content drift, B B→C→B (REVISION), C estado, D linhagem | smoke P3 (MySQL) | recusados antes do commit |
| Lock wait da edição durante a composição | P3 via `performance_schema.data_lock_waits` | observado |
| E duas composições concorrentes | P3 | ambas *fulfilled*, 1 M1 |
| F/G replay | P3 | idempotente |
| I–L histórico (vazio, duplicado, elo perdido, hash final, legado) | unit `p1431-…` (19 testes) | OK |
| M rejeitado: sem ciência / com ciência / TR inalterado / texto | P3 + unit + client | OK |
| N rejeitado posterior ⇒ desatualizado | P3 | OK |
| O emissão com preliminar | P3 | `PRELIMINARY_REFERENCE_NOT_ISSUABLE` |
| Q/S outro tenant, outro tipo | P3 | "não encontrada" |
| UI da Frente C (4 testes) | `editalTrPreliminary.test.ts` (13 no total) | OK |

## 10. Evidências documentais

Composição local em MySQL descartável, tenant sintético. A classificação é MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.

| Artefato | M1 | PDF sha256 | DOCX sha256 | Observações |
|---|---|---|---|---|
| R1 preliminar | `tplm1_6d38263e15c24e7565` | `a9e14d8a166125a1…` | `5581c66507b34921…` | ref. "minuta preliminar, versão 1 … (em elaboração)" |
| R1 oficial recomposto | `tplm1_e3bb97ab558572244a` | `b0036ebe1a5ae098…` | `ec611753778184d7…` | ref. "versão oficial emitida"; emissão BLOCKED_HUMAN_REVIEW (3 `[REVISAR]`) |
| R2 diferida | `tplm1_7d13993b45de2d66a9` | `9bbd984d34aa8b81…` | `bcb2d598ee5447a6…` | 8 placeholders; 7 campos diferidos |
| R2 preenchida | `tplm1_ee43b448988ea9e246` | `618344823f67a3ed…` | `e64ed09df6a78024…` | 4 placeholders restantes |

- **Estrutura de cada artefato:**
  - 26 páginas no total, 18 de corpo;
  - Anexo I começa na p. 19, II na p. 20, III na p. 21 e IV na p. 22;
  - 38 seções;
  - 3 marcadores `[REVISAR]`;
  - marca MINUTA presente.
- **`composedOutputHash` idêntico ao 14.3 nos 4 artefatos.** Exemplos: R1 preliminar `41e3290e…`, R1 oficial `302c9467…`. Só os ids de M1 mudaram, porque agora a linhagem fica registrada.
- As correções da auditoria não alteram o conteúdo composto.

## 11. Auditoria independente do delta (somente leitura)

**Resultado:** nenhum P0.

| Achado | Classe | Tratamento |
|---|---|---|
| Mensagem de minuta legada sugere saída inexistente | P1 | **corrigido** (`466d3b64`) |
| `FOR SHARE` do ledger trava gaps ⇒ possível ciclo com edição do Edital | P2 | **corrigido** (leitura sem lock, justificativa no código) |
| Ordem de locks com várias referências | P2 | **corrigido** (ordem por tipo e depois por id; hoje o router só aceita TR) |
| M1 do 14.3 sem digest aparece desatualizado | P2 | não se aplica: o 14.3 nunca foi integrado a ambiente persistente; não há M1 do 14.3 fora de bancos descartáveis |
| `inlineText` no título altera replay de M1 do 14.3 | P2 | idem |

Verificado sem defeito: cobertura de caminhos, locks contra o próprio TR, coerência pin × confirm, ciência de `rejeitado`, tenant e sigilo, emissão, guard arquitetural T2 e ausência de `process.env` direto.

## 12. Correções residuais

| Commit | Conteúdo |
|---|---|
| `694900ed` | Frentes A/B/C, revalidação, testes, Graphify |
| `466d3b64` | Achados da auditoria (P1 + 2 P2), Graphify |

A mensagem do squash herdou do commit intermediário a frase "lê o ledger FOR SHARE". O estado final é leitura sem lock (§4).

## 13. Gates locais

| Gate | Resultado |
|---|---|
| `pnpm check` (tsc) | OK |
| ESLint nos arquivos do delta | OK |
| Suíte completa antes da auditoria | 516 arquivos aprovados, 9326 testes (147 arquivos pulados por exigirem MySQL) |
| Suíte `server/__tests__` depois da auditoria | 400 arquivos aprovados / 147 pulados; 7961 testes aprovados |
| Smoke p143 (R1, R2, P3) no MySQL descartável | 3/3 em 5 execuções completas, sem deadlock |
| Bloco CI de templates + c4b1/c4b2/c4a/document-engine-race | 38 arquivos, 303 testes |

## 14. Gates de CI (HEAD final `466d3b64`)

| Gate | Resultado |
|---|---|
| Typecheck + Lint | success |
| Testes Automatizados | success |
| Smoke MySQL + Isolamento | success |
| Build de Produção | success |
| Auditoria de Dependências (não regressão) | success |

Dependências preservadas:
- tRPC 11.8.0 e Drizzle ORM 0.45.2;
- correções transitivas do 11.5;
- baseline apenas com as 2 exceções XLSX (GHSA-4r6h-8v6p-xvw6, GHSA-5pgg-2g8v-p4x9).

Nenhuma versão nova foi resolvida.

## 15. Merge controlado

As 10 condições foram reconfirmadas imediatamente antes do merge:
- base `703711a0` inalterada;
- HEAD `466d3b64`;
- diff sem migrations, schema ou dependências;
- 5/5 checks verdes;
- sem ruleset ou proteção bloqueante;
- sem conflitos (`clean`);
- não draft;
- escopo restrito ao #370;
- `main` intocada;
- nenhuma migration a aplicar.

`PUT /pulls/370/merge` com `merge_method=squash` e `sha=466d3b64…` resultou em `merged=true`, SHA `411bc968743218a31980294ceb73c31d15581fdb`. A árvore `39836cbb…` é idêntica ao HEAD do PR.

## 16. Deploy automático (Railway, ambiente `staging`)

| Item | Evidência |
|---|---|
| Deployment | `e7437b32-802b-4200-acfe-133c23b9cd10`, disparado automaticamente pelo push em `staging` |
| Commit implantado | `411bc968743218a31980294ceb73c31d15581fdb` (árvore `39836cbb…` = HEAD validado `466d3b64`) |
| Build | concluída às 03:42:37Z (`pnpm run build`; imagem `sha256:e52c1a40…`) |
| Predeploy | migrations: "aplicadas (ou já em dia)" em 61 ms, sob lock `licigov_pro_migrate_release`; **nenhuma migration nova no diff**, ledger inalterado. Reference data: `noop` (setId=1, contentHash `332a9cb3…`) |
| Boot | `[BOOT][staging][DB] ✓ Schema validado (ledger aplicado + estruturas críticas presentes) — sem mutação em runtime`; servidor pronto às 03:43:18Z |
| Status | `SUCCESS` às 03:43:21Z. O deployment anterior (`01ca9fce`, `703711a0`) passou a `REMOVED` |
| Deploy ou rollback manual | nenhum |

## 17. Verificação pós-deploy

| Verificação | Resultado |
|---|---|
| `GET /healthz` | 200 `{"status":"ok","checks":{"database":"ok"}}` |
| `GET /readyz` | 200 `{"status":"ok","checks":{"database":"ok"}}` |
| `system.health` | `ok=true`, `env=staging`, `db/s3/ai=true`, `uptime=46s` (nova instância) |
| HTTP 5xx desde 03:42Z | **nenhum**. Todas as requisições durante a troca de instância retornaram 200 |
| Logs `level:error` do deployment | nenhum |
| `main` | `c52aadec` (inalterada) |
| Produção | último deployment `776ee8ab` (`main` `c52aadec`, 05/12 17:27Z), inalterado; nenhuma ação em produção |

Não foram feitas escrita remota, operações em tenant nem chamadas autenticadas de negócio. A jornada funcional na UI é responsabilidade da homologação humana (§21).

## 18. Coordenação com o PR #367 (Prompt 15)

Foi publicado um comentário técnico no #367 ([link](https://github.com/LeandroCardoso-cmyk/licigov-pro/pull/367#issuecomment-7450909993)) com:
- o novo SHA de `staging`;
- os contratos alterados (`canonicalAdapter.ts`, `canonicalSources.ts`, `procurementProcessRouter.ts`, contratos de contexto e referência, guarda de sujeito);
- a exigência de preservar a referência preliminar, o ponto de consistência e a emissão governada;
- a orientação de incorporar `staging` antes dos gates finais.

Nenhum push foi feito na branch do #367. A migration 0321 **não** foi autorizada e será avaliada separadamente.

## 19. Riscos e pendências

1. **Homologação funcional na UI:** `BLOCKED_HUMAN_REVIEW`. A seleção do TR (oficial × minuta), a ciência de minuta devolvida e a recomposição precisam de uma pessoa real em staging.
2. **Ancoragem do histórico de minutas legadas (`LEGACY_PARTIAL`):** decisão de produto pendente. Hoje a única saída é o TR oficial emitido.
3. **Prompt 15 (#367):** precisa incorporar `staging` (`411bc968`) e preservar os contratos listados.
4. **Revisão 2 BLL:** registro, aprovação e vinculação remotos continuam fora de escopo e não autorizados.

## 20. Classificação técnica

**STAGING_INTEGRATION_VERIFIED.**
- Correções implementadas, testadas e auditadas, sem P0/P1 abertos.
- CI 5/5 no HEAD final.
- Merge controlado com SHA esperado.
- Deploy automático `SUCCESS` sem migrations novas.
- Health, readiness e `system.health` OK, sem 5xx.
- `main` e produção preservadas.

## 21. Classificação da homologação funcional (separada)

**BLOCKED_HUMAN_REVIEW.** O mecanismo foi validado por testes automatizados e evidência MECHANISM_ONLY. A revisão humana na UI de staging (seleção do TR, ciência, recomposição e conferência dos `[REVISAR]`) não foi realizada, e o agente não a simula.
