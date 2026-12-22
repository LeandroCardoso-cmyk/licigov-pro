# PROMPT 14.3 — Composição documental com referência PRELIMINAR (minuta exata do TR) e coerência financeira BUDGET × ITEMS

> Branch `feat/preliminary-document-composition` (base `origin/staging`), PR para `staging`, **sem merge**.
> Evidência de MECANISMO (testes automatizados em banco descartável, tenants sintéticos): `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.
> Nenhuma revisão humana foi simulada; nenhuma emissão/publicação institucional real; nenhuma operação remota (staging/produção/org 1).

## 1. Resumo executivo

O LiciGov Pro passa a permitir **compor e exportar a minuta do Edital** tomando como base a **minuta exata do Termo de Referência** (rascunho
canônico: id + versão ordinal do histórico append-only + sha256 do conteúdo), **antes** de o TR ser emitido — sem emitir prematuramente o TR
e sem enfraquecer a emissão: a **emissão do Edital continua exigindo a referência OFICIAL exata** e todos os controles existentes.
A referência preliminar é um contrato **aditivo e disjunto** (`preliminaryPins` / `preliminaryDocuments` / `preliminaryDocRefs`), nunca dentro
de `officialPins`/`officialDocRefs`. Também foi implementada a verificação de **coerência BUDGET × ITEMS** (candidata P1), sem inventar,
zerar ou substituir valores e sem vazamento de sigilo. **Classificação: `PR_READY_FOR_INTEGRATION`.**

## 2. Escopo e diretrizes aplicadas

LICIGOV-FAST (reutilizar → integrar → corrigir → estender; nenhum motor novo), motor documental compartilhado (composer2/M1/M2/revalidação),
isolamento multi-tenant, replay/idempotência, CAS, SOURCE_CHANGED/COMPOSITION_DRIFT preservados, regra P0 (agente nunca se apresenta como
pessoa que revisou). Fora de escopo e **não feito**: migrations, escrita remota, flags/secrets/bindings remotos, Revisão 2 remota, IA paga,
nova tentativa de credenciais de staging.

## 3. Diagnóstico (Graphify/código real)

- O pin do TR oficial era exigido na composição (bridge `TR_OFICIAL_EXATO_NECESSARIO`, adapter, projeções) e na emissão (revalidação).
- `generated_documents` é o rascunho único por processo/tipo, sem coluna de versão; `generated_document_edits` é o ledger append-only
  (hash anterior/novo) ⇒ a **versão ordinal** é derivável sem schema novo. `generateTR` grava `trparams:<digest>` nas fontes do rascunho.
- Snapshots `official_documents` com status `gerado` ficam obsoletos após edição humana ⇒ **não** servem como referência preliminar.
- BUDGET (`julgamento.valorEstimado`) é derivado dos itens no caminho real (`canonicalProcurementContext`), mas o catálogo declarava a
  validação "Soma dos itens" sem executá-la. A fixture sintética do BLL era incoerente (R$ 9.876,54 × itens 25,50/51,00) — **somente fixture**.

## 4. Frente A — referência preliminar distinta da oficial

- Domínio: `server/domain/institutionalTemplates/preliminaryReference.ts` (tipos, texto institucional, validação de forma, revisão pelo ledger).
- Contrato: `TemplateComposeRequest.preliminaryDocuments`; `ManifestCore.preliminaryDocRefs?` (ausente quando vazio ⇒ **hashes de M1/M2
  históricos inalterados**); `validateManifest` recusa chave extra, `referenceStatus` ≠ `PRELIMINARY`, ordem duplicada com oficial e
  **qualquer M2 (ISSUANCE) com referência preliminar**.
- Servidor valida tudo (`preliminaryReferenceService.ts` + `server/db/draftRevisions.ts`, leituras tenant-scoped): tenant (outro órgão ≡
  inexistente), processo, tipo, estado real, conteúdo não vazio, **hash exato**, **versão exata** (ledger não verificável ⇒ recusa).
- Texto do anexo/referência: *"Documento de referência: Termo de Referência — minuta preliminar, versão N, ainda não emitida oficialmente
  (estado). A versão oficial emitida substituirá esta referência antes da emissão deste documento."* (sem id/hash no texto; ficam no M1).
- Oficial **e** preliminar para o mesmo tipo ⇒ recusa (`OFFICIAL_AND_PRELIMINARY_PIN` / `REFERENCE_NOT_PINNED`); nenhum ⇒ `TR_OFICIAL_EXATO_NECESSARIO`.
- Persistência: `document_composition_references` (FK para `official_documents`) **nunca** recebe a preliminar; `persistManifest` confere a
  existência do rascunho no tenant.

## 5. Frente B — reaproveitamento das informações do TR da versão exata

- Projeção `TR_OBJECT` com minuta: relê o rascunho exato (processo/tipo/hash) e rotula a origem **"TR (minuta preliminar)"** com ref
  `{draftId, revision, contentHash, referenceStatus: PRELIMINARY}`.
- Parâmetros estruturados do TR: reaproveitados **somente** se o marcador `trparams:` da minuta exata = digest atual
  (`checkPreliminaryTrLineage`). Divergente ⇒ `TR_PRELIMINARY_SOURCE_CHANGED`; parâmetros presentes sem marcador ⇒
  `TR_PRELIMINARY_LINEAGE_UNAVAILABLE` — falha fechada explicada, nunca mistura de versões.
- Preparação do Edital: `trPin.state = "PRELIMINARY"` (distinto de `VALID` oficial), mesmas pendências/projeções; classes de informação
  (existente / declarada / preliminar / oficial / pendente) visíveis por origem.

## 6. Frente C — emissão exige referência oficial

- `createTemplateIssuanceHook`: M1 com `preliminaryDocRefs` ⇒ `PRELIMINARY_REFERENCE_NOT_ISSUABLE` (antes de qualquer revalidação).
  Os gates comuns da promoção também recusam antes (ex.: `EMISSION_TR_NOT_EMITTED`, marcadores) — defesa em profundidade.
- Sem promoção automática preliminar → oficial (mesmo com o TR emitido, a minuta do Edital continua preliminar até a pessoa recompor).
- `changedAuthorities` passa a acusar `preliminary:<papel>` ⇒ troca de versão da minuta ou preliminar → oficial habilita a recomposição
  governada da Revisão 1 (R3) com CAS; replay da mesma composição permanece convergente.
- Inspeção da revisão: `preliminaryReferences[{kind, revision, stale}]` + pendência **só de emissão**; minuta do TR alterada ⇒ `stale` e o
  pin antigo é recusado (`PRELIMINARY_PIN_MISMATCH`).

## 7. Frente D — coerência BUDGET × ITEMS

`budgetItemsCoherence.ts` (puro): sigiloso / sem total / sem quadro ⇒ não aplicável; item sem valor ⇒ `ITEM_VALUES_MISSING`; soma ≠ total além
de 1 centavo por item (arredondamento por linha) ⇒ `TOTAL_MISMATCH`. Divergência mantém o valor declarado + marcador `[REVISAR: …]` **sem
valores**; a emissão reverifica sobre a recomposição (`BUDGET_ITEMS_DIVERGENT`) — apagar o marcador não libera. Valores negativos,
fracionários ou textuais (cotação fictícia/indisponível) nunca contam como valor. A fixture do harness BLL passou a ser **coerente por
construção** (como o caminho real); cenários de divergência definem o quadro explicitamente.

## 8. Frente E — compatibilidade da Revisão 2 candidata

Somente local (banco descartável, `publishBllModel(org, 2)` do helper existente): compor com a minuta do TR **sem** número/datas do pregão
(7 variáveis diferidas, "A DEFINIR PARA PUBLICAÇÃO"), preencher o número depois e recompor (capability da R2). Nenhum conteúdo/hash de modelo
alterado; **nada registrado/aprovado/publicado/vinculado remotamente**.

## 9. Frente F — UI do Edital

Reuso dos componentes existentes (sem central paralela): `EditalTemplateBridgeCard` lista **TR oficial** e **Minuta preliminar do TR**
(versão, estado, hash curto, "ainda não emitida oficialmente") no mesmo grupo; aviso de pendência só de emissão; aviso de minuta alterada
(seleção explícita presa a id+versão+hash — nada é escolhido automaticamente); aviso "há TR oficial emitido: selecione-o e recomponha";
mensagens operacionais para `PRELIMINARY_REFERENCE_NOT_ISSUABLE`, `BUDGET_ITEMS_DIVERGENT` e minuta alterada; payload disjunto
(`trPinsPayload`: `officialPins` **ou** `preliminaryPins`). Nova rota somente leitura `editalTrDraftCandidate`; `generateNotice`,
`editalTemplatePreparation` e `editalTemplatePreflight` aceitam `preliminaryPins` (zod `.strict()`).

## 10. Testes (A–O)

| Id | Cobertura | Onde |
|---|---|---|
| A | R1 composta com minuta do TR | unit `p143-…composition` §A; MySQL P1 passo 1 |
| B | R2 com publicação diferida, preenchida e recomposta | MySQL P2 |
| C | reuso do TR só da mesma minuta (linhagem) | unit §C; MySQL P1 (preparação PRELIMINARY) |
| D | DOCX/PDF sem emissão | MySQL P1 passo 2, P2 |
| E | emissão bloqueada com preliminar | MySQL P1 passos 3/6 (promoção + hook), P2 |
| F | alteração do TR detectada | unit §F; MySQL P1 passo 4 |
| G | recomposição com oficial | MySQL P1 passo 7 |
| H | coerência orçamentária | unit §H/I/J |
| I | sigilo sem vazamento | unit (sigiloso divergente: sem valor nem marcador) |
| J | preços fictícios/indisponíveis | unit (negativo/fracionário/texto/ausente) |
| K | outro tenant / outro processo | MySQL P1 (NOT_FOUND / `PRELIMINARY_PIN_NOT_FOUND`) |
| L | hash/versão/id forjados, oficial+preliminar | unit §L; MySQL P1 (zero escrita) |
| M | CAS/idempotência/replay | MySQL P1 (replay convergente, recomposição com hash visto) |
| N | históricos oficiais e M1/M2 preservados | unit (sem chave ⇒ hash idêntico); suites existentes |
| O | não regressão | suíte unit+client completa; smokes MySQL relacionados |

Arquivos novos: `server/__tests__/unit/p143-preliminary-document-composition.test.ts` (18),
`client/src/components/procurement/editalTrPreliminary.test.ts` (11),
`server/__tests__/integration/p143-preliminary-tr-edital-mysql-smoke.test.ts` (2 jornadas, registrado no gate `mysql-smoke` do CI).

## 11. Evidências (MECHANISM_ONLY)

Fixture equivalente ao 004/2026 (Notebook 10 · Monitor 15 · Mouse 30). Hashes em `docs/audits/evidence/p143/evidence.json`.

| Minuta | composedOutputHash | PDF (pág.) | DOCX sha256 | Anexos |
|---|---|---|---|---|
| R1 preliminar (TR minuta v1) | `41e3290e…0bded` | 26 · `b6bd7f23…` | `6ab54b8f…` | I–IV |
| R1 recomposta com TR oficial | `302c9467…dc61` | 26 · `9bccdbe1…` | `3f46bcd7…` | I–IV |
| R2 preliminar + publicação diferida | `cdaa854d…e6` | 26 · `5df95bea…` | `e182d8b3…` | I–IV |
| R2 preliminar, número preenchido | `131b057e…5c94` | 26 · `02044e10…` | `f348a499…` | I–IV |

Comparação com a referência 34 seções / 28 páginas (homologação 14.2, fixture diferente — 2 itens de expediente): a contagem por
cabeçalhos Markdown (`^#{1,2} `, inclui título e anexos) dá 38; estrutura de seções e os 4 anexos preservados; 26 páginas com o quadro de 3
itens. Após a recomposição oficial, a emissão segue recusada por **3 marcadores de trechos do modelo** (narrativas sem ato humano) —
`BLOCKED_HUMAN_REVIEW`, como deve ser: a automação não pratica revisão humana.

## 12. Auditoria independente (somente leitura)

Sem P0. **P1 (cliente)**: seleção explícita da minuta seguia silenciosamente novas versões (o id do rascunho é estável) — **corrigido**
(id de seleção = id+versão+hash; aviso de seleção desatualizada; teste). P2 corrigidos: `stale` também para falha de linhagem
(`TR_PRELIMINARY_*`); preliminar registrada no M1 mesmo com `docRef` não renderizado (a recusa de emissão não depende da renderização);
preparação com oficial+preliminar ⇒ `INVALID` (consistente com composição); mensagem genérica de `SOURCE_UNAVAILABLE` preservada.
P2 registrados (não impeditivos): (a) minuta com estado `rejeitado` é referenciável (rotulada "devolvida para ajustes") — decisão de produto;
(b) hash do rascunho não é reconferido dentro da transação do M1 — uma edição concorrente gera M1 já desatualizado, detectado pela revisão
e recusado na emissão (integridade preservada).

## 13. Gates

`tsc --noEmit` ✅ · `eslint --max-warnings 0` (arquivos alterados) ✅ · suíte unit server + client: 265 arquivos, 3.365 testes ✅ (o guard
R11-B1 exigiu registrar o novo smoke no CI — feito) · `pnpm build` ✅ · `pnpm audit:gate` ✅ (14/14 baseline, inalterada) · smokes MySQL
relacionados (descartável) — ver §14. Os 5 gates de CI são acompanhados no PR.

**PR:** [#370](https://github.com/LeandroCardoso-cmyk/licigov-pro/pull/370) → `staging` (sem merge).

**Adendo — baseline de segurança (Prompt 11.5.1 / PR #369).** A staging `703711a08f53da4e413f871310a1da7d36790ff8` foi incorporada à
branch por **merge normal** (sem rebase/force-push), sem conflitos. `package.json`, `pnpm-lock.yaml` e `security/audit-baseline.json` do
HEAD são **idênticos** aos da staging (`git diff origin/staging HEAD` vazio nesses arquivos): nenhuma versão nova resolvida, lockfile não
regenerado à parte, baseline não reampliada. `pnpm audit --prod`: únicas high/critical remanescentes são as **duas do `xlsx`**
(GHSA-4r6h-8v6p-xvw6, GHSA-5pgg-2g8v-p4x9). Sobre o HEAD com a nova baseline: `pnpm install --frozen-lockfile` ✅, `tsc` ✅, testes p143
(unit + client) ✅, `audit:gate` ✅ (2/2); os 5 gates de CI rodam sobre esse mesmo HEAD no PR #370.

**CI — falha pré-existente corrigida.** No HEAD `919f5ceb`, o gate *Smoke MySQL + Isolamento* falhou em
`pr16-required-document-evidence-mysql-smoke` D3 (fora do diff desta missão). Causa raiz: o teste usava `docs[0]` de
`listRequiredDocuments` (sem ORDER BY; id = hash que inclui o workspace aleatório) e, em parte das execuções, pegava o item
"Autorização da autoridade competente", barrado antes pelo gate `AUTHORIZATION_DECISION_REQUIRED` (PROMPT 13). Reproduzido
localmente (1/12 falhas com o mesmo erro); correção só na seleção do item no teste (determinística, excluindo esse item) ⇒ 0/12.
Nenhum teste pulado/desativado; regra do serviço inalterada.

## 14. MySQL descartável

`mysql:8.4` local (container efêmero, removido ao final), migrations do repositório, órgãos sintéticos 99643x. Smokes executados:
`p143-preliminary-tr-edital`, `templates-edital-bll-e2e`, `integrated-journeys`, `templates-edital-deferred-publication`,
`templates-edital-context-reuse`, `templates-edital-process-bridge`, `fast-pr2-budget-allocation`, `e2-slot-resolution`
— **8 arquivos, 109 testes verdes** (reexecutado o p143 + BLL E2E após as correções da auditoria). Nenhum banco remoto tocado.

## 15. Concorrência com outras sessões

Prompt 15 (`claude/typed-contracting-subject-iwq2ep`) altera `canonicalAdapter.ts`/`canonicalSources.ts` (casos PROCESS e imports) e
trechos de `procurementProcessRouter.ts` fora de `generateNotice`/`editalTemplate*`: conflitos esperados apenas **triviais de import**.
Prompt 11.4 (main) não é afetado. Nenhuma branch/worktree de outra sessão foi alterada. Integração recomendada: merge deste PR primeiro
(aditivo), depois rebase do Prompt 15 resolvendo imports.

## 16. Riscos e pendências

- Decisão de produto: aceitar minuta do TR `rejeitado` como base de composição (hoje aceita, rotulada).
- DFD/ETP como referência preliminar: contrato pronto (`PRELIMINARY_DRAFT_TYPE`), sem uso no modelo atual.
- Homologação visual/E2E em staging **não** realizada (credenciais de staging recusadas no 14.2; proibido insistir) — validação apenas
  programática; não declarar E2E visual.
- Sem migrations; sem mudança de schema.

## 17. Classificação

**`PR_READY_FOR_INTEGRATION`** — implementação, testes A–O, auditoria independente (P1 corrigido), gates locais verdes; aguardando CI e
revisão humana do PR. Nenhum merge, deploy, escrita remota ou ato institucional realizado.
