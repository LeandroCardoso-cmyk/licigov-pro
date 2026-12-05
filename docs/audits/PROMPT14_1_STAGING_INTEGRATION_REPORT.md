# PROMPT 14.1 — Correções P1, integração do PR #365 em staging e preparação do BLL (Prompt 14.2)

> Relatório único da missão. Evidência programática (Vitest unitário/integrado e MySQL descartável); **nenhum E2E
> visual humano** foi realizado. Nenhum ato humano (aprovação, assinatura, emissão, publicação, parecer) foi praticado
> ou simulado pelo agente.

## A. Objetivo e baseline

| Ref | SHA |
|---|---|
| staging (início) | `7b9b1bea3e67c47355821a2cbc4e6e3cc00cd898` (PROMPT 13, #364) |
| main (início) | `1bf7575c13060813bc9aca1311a8f9e43cd0b046` (hotfix #363) — **não tocada** |
| PR #365 head (início) | `04530dd3fba19fe380b10ba1610e59079ddb452c` (mergeable `clean`, base `staging`) |
| Railway staging (início) | deployment `3dcf3741` SUCCESS @ `7b9b1be`; `/healthz` 200, `/readyz` 200 (`database: ok`) |
| Railway produção (início) | deployment `92bb030b` SUCCESS @ `1bf7575` (main) — **não tocado** |

Objetivo: corrigir os P1 remanescentes do Prompt 14 (frentes A–E), confirmar dependências (G), preparar a habilitação
do modelo BLL só com descoberta/testes locais (F), integrar o PR #365 em `staging` por squash após os gates e
verificar o deploy automático.

## B. Frente A — critério de julgamento (P1) — IMPLEMENTED_AND_TESTED

**Causa:** `isJudgmentCriterionIncompatible` só reconhecia incompatibilidade entre valores conhecidos; valor livre
("menor preço por item", "critério fictício") passava como "não incompatível", e modalidade não mapeada recebia a lista
completa de critérios.

**Correção (fonte única `shared/editalParameterSemantics.ts`, usada por UI e backend):**
- `assessJudgmentCriterion` → `empty | valid | incompatible | unknown_value | modality_unmapped`; normalização canônica
  (`normalizeJudgmentCriterion`); `judgmentCriteriaForModality` devolve `[]` para modalidade não mapeada
  (`registro_de_precos` mapeado: menor preço/maior desconto).
- `generateNotice` (`server/services/procurementProcessService.ts`): valor **novo** inválido ⇒ `BAD_REQUEST` com mensagem
  explicativa, **antes** de IA, idempotência ou escrita (zero efeitos, verificado em MySQL). Valor **legado inalterado**
  (`isNewJudgmentCriterionSubmission` compara com o persistido) é preservado e consultável.
- `editalContext.ts`: critério inválido/legado entra no contexto como "Critério de julgamento registrado: X —
  [REVISAR: …]" e em `missing` — nunca como fato normal.
- `EditalWorkspace.tsx`: aviso `judgment-criterion-invalid` com a mesma semântica.

**Teste antigo alterado deliberadamente:** `p14-edital-normative-pertinence.test.ts` codificava que "menor preço por
item" **não** era incompatível com Pregão — exatamente o defeito desta frente ("por item" é forma de adjudicação, não
critério do art. 33). A asserção foi invertida com justificativa no próprio teste; a preservação do legado é coberta
em `pr09-regeneration-human-state.test.ts` (legado inválido inalterado preservado; novo valor fictício ⇒ BAD_REQUEST
sem efeitos).

## C. Frente B — natureza do objeto (P1) — IMPLEMENTED_AND_TESTED

`classifyObjectNature` passa a analisar o **núcleo do objeto** (remove "contratação de (empresa) para" e corta a
finalidade: "para", "destinados a", "visando", "em atendimento"…). Prioridade: dado estruturado → classificação
existente → inferência textual conservadora → `desconhecida`. Sem IA.
"Computadores para a Secretaria de Obras" ⇒ bens; "materiais para manutenção predial" ⇒ bens (nunca serviço);
"fornecimento de equipamentos com instalação" (misto) ⇒ desconhecida; após a auditoria (P1), serviço associado
expresso **fora** do núcleo também ("a serem instalados pela contratada", "com mão de obra", "com suporte técnico" ⇒
desconhecida) e "registro de preços para futura e eventual aquisição de …" é lido pelo objeto (⇒ bens); regime de execução: bens ⇒ `not_applicable`,
serviço ⇒ `pending`, desconhecido ⇒ `unknown`. Testes: `p14-1-criterion-object-nature.test.ts`.

## D. Frente C — parecer jurídico × alteração material (P1, potencial P0) — IMPLEMENTED_AND_TESTED

**Risco:** um parecer governado devolvido continuava liberando a publicação da Contratação Direta mesmo depois de
alterados fundamento, objeto, contratado, preço ou evidências.

**Correção (reutiliza a infraestrutura existente — `document_references.snapshot` do pedido institucional; sem motor
paralelo, sem migration, sem coluna nova):**
- `requestLegalOpinion` grava, no próprio pedido, a referência reservada `dp-material-fp` cujo snapshot é
  `documentReferenceSnapshot(origin, id, v, fingerprint)`, com o fingerprint material calculado **no servidor**
  (`directMaterialFingerprintSource`: modalidade, fundamento, objeto, contratado {documento, nome, proposta}, preço
  {situação, centavos}); cada evidência do checklist leva o hash do arquivo e entra **sempre** (após a auditoria, P2-2: documentos
  informados pelo solicitante são acrescentados sem substituí-las). Referências do chamador com o id reservado ou com id
  de evidência do servidor são descartadas (não forjável; nenhum router aceita `snapshotSource`).
- Formal × material: caixa, acentos, espaços e pontuação final são normalizados (não invalidam); qualquer mudança de
  valor é material (sem percentual arbitrário).
- `getDirectLegalOpinionTracking`: só parecer governado **correspondente** gera `parecer_disponivel`; divergente ⇒
  `parecer_desatualizado` (com as causas); parecer anterior sem referência material (legado) ⇒
  `parecer_sem_vinculo_material` — conservador e explícito, **sem fabricar hash**. Ambos permitem novo pedido.
- Gate de publicação **inalterado** (continua exigindo `parecer_disponivel` quando o parecer é exigido) ⇒ publicação
  recusada com `DIRECT_LEGAL_OPINION_REQUIRED` nos dois estados novos. O parecer anterior permanece íntegro no histórico.
- `LegalOpinionPanel.tsx`: rótulos/cores dos estados novos.

**Testes:** `p14-1-legal-opinion-material.test.ts` (5) e `p14-1-legal-opinion-material-mysql-smoke.test.ts` (fluxo
governado real do procurador: receber → minutar → assinar → devolver; orgs sintéticas 961411/961412): C1 fundamento
alterado ⇒ desatualizado e publicação recusada; C2 mudança formal ⇒ continua válido; C3 evidência substituída ⇒
desatualizado; C4 legado sem vínculo ⇒ `parecer_sem_vinculo_material`, publicação recusada (flag do parecer desligada
⇒ publica); C5 tenant; C1' parecer correspondente ⇒ publica. Registrado na CI (`ci.yml`).
Regressão da Contratação Direta/parecer: 33 arquivos, 534 testes verdes.

## E. Frente D — contagem de itens pelo vínculo efetivo — IMPLEMENTED_AND_TESTED

**Causa:** `itemsRowView` calculava "pendentes" = Itens da contratação − Itens Inteligentes aprovados (entidades
diferentes; cardinalidade presumida). Ex.: 1 Item Inteligente aprovado vinculado aos 3 itens ⇒ "2 sem aprovação".

**Correção:** `canonicalDocumentItems` classifica **cada** Item da contratação pelo vínculo efetivo
(`priceContext.intelligentItemIds`: Itens Inteligentes existentes e não rejeitados) em exatamente uma categoria —
com II aprovado / com II em análise / sem II — e informa à parte os II aprovados sem vínculo. A contagem fica **fora do
digest das fontes** (replay inalterado). O servidor expõe `summary.itemLinks`; `itemsRowView` exibe
"N Item(ns) da contratação · A com Item Inteligente aprovado · P em análise · S sem Item Inteligente · U aprovado(s) sem
vínculo"; resposta antiga sem `itemLinks` não presume correspondência.
**Cenários testados** (`p14-1-item-link-counts.test.ts`, 7): nenhum II; 3 itens com 1 II; 1 II cobrindo 3 itens;
3 itens com 3 II (2 aprovados + 1 em análise + 1 aprovado sem vínculo); II rejeitado/substituído/apagado e item
retirado; aprovação preservada após atualização de preço; preço demonstrativo. MySQL:
`canonical-quantity-documents-mysql-smoke` confere `summary.itemLinks` real.

## F. Frente E — governança da atualização de preços — VERIFIED + 1 CORREÇÃO (P1)

Verificado no código e nos testes existentes do Prompt 14 (`itemSourceUpdate.ts`, `itemMaterializationService.ts`,
`r9-sem052-*`, `m8-*`, `p0-pilot-hardening`):
- aprovação técnica ≠ financeira: aplicar cotações atualizadas **não** revoga a aprovação técnica (só reabre rejeição),
  com prévia + token CAS + idempotência; evento "aprovação técnica preservada; nova base de preços confirmada";
- cotação fictícia ⇒ média DEMONSTRATIVA, nunca referência (`FICTITIOUS_SOURCE`); preço suspenso não entra no total;
  ausência de preço ⇒ `null`/"indisponível", nunca R$ 0,00; eventos anteriores imutáveis.

**Lacuna encontrada e corrigida:** mudança **material** da descrição/unidade do Item da contratação (inclusive ao
aplicar a proposta de descrição da IA) mantinha **aprovado** o Item Inteligente vinculado — a aprovação técnica passava a
valer para uma especificação que ninguém avaliou. `updateProcurementItem` agora, na **mesma transação** e só quando o
fingerprint (descrição normalizada + unidade canônica) muda, reabre os II vinculados `aprovado → em_analise` via
`transitionItemStatusCAS` (CAS, tenant-scoped), registra `material`/`technicalReviewReopened` no evento do item e um
evento idempotente na linha do tempo. Mudança formal não reabre; cotações são preservadas; nova aprovação humana
restabelece o preço. Documentos já governados continuam protegidos por `assertNotGoverned` (a edição é recusada antes).
Teste MySQL: cenário 11 de `p11-int001-items-without-price-research-mysql-smoke`.

## G. Frente G — dependências — VERIFIED

`pnpm-lock.yaml`: `dompurify@3.5.0`, `cross-spawn@7.1.1` (override `cross-spawn@>=7.0.0 <7.1.1`); correções dos PRs
#362/#363 preservadas; nenhuma versão vulnerável reintroduzida. `pnpm audit:gate` (mesmo script do `ci.yml`):
14 advisories high/critical de produção = baseline 14 → **Gate OK**. Baseline não alterado.

## H. Testes e gates (estado final local)

| Gate | Resultado |
|---|---|
| `tsc --noEmit` | PASS |
| ESLint `--max-warnings 0` nos arquivos alterados/novos | PASS |
| `pnpm build` | PASS |
| Regressão itens/preços/documentos (78 arquivos) | 834/834 PASS |
| Edital/pr09/p0-edital | 68 PASS; pr09 human-state 24 PASS |
| Contratação Direta/parecer | 534 PASS (33 arquivos) |
| Smokes MySQL novos/alterados | p14-1 parecer, p11-int001 (11), canonical-quantity-documents (7) PASS |
| `audit:gate` | PASS (14/14 baseline) |

Nenhum teste pulado foi contado como aprovado (smokes MySQL rodaram com `DATABASE_URL` de MySQL descartável local).
Migrations: **nenhuma** criada ou aplicada.

## I. Frente F — preparação do modelo BLL (Prompt 14.2) — DISCOVERY + EVIDÊNCIA LOCAL

**Flag.** `FF_INSTITUTIONAL_TEMPLATES_V1` **não** é variável de ambiente: avaliação por organização — kill-switch →
override do tenant (`tenant_feature_flags`) → global (`feature_flags`) → `false`; cache de 60 s. Alteração só por admin
da plataforma (`featureFlagAdmin.setTenantFlag`, auditado). Nenhum código grava `feature_flags` global.

**Registro/revisões.** `institutionalTemplates.registration.register` (operator, `confirm:true`); a R2 candidata é
recusada pela API e só entra pelo CLI `scripts/register-model-candidate.ts`. Revisões DRAFT → APPROVED → PUBLISHED
pelo papel manager com **membro real** (a projeção técnica do admin de plataforma não conta). `readiness.evaluate` é
recalculado no publish; `PUBLICATION_BLOCKED` por ITEMS_BACKING, CERTAME_CONFIG, TR_EXACT_PIN, ANNEX_MAPPING,
LEGAL_APPROVAL_EVIDENCE. `authorityValidation = NOT_VALIDATED_POLICY_PENDING`; `recordLegalEvidence` opcional por padrão.

**Binding.** `bindings.set` com escopo exato `{modality:"pregao", form:"eletronica", platform:"bll"}` (sem campos extras).

**Catálogo R1.** 185 variáveis (IDENTITY 18, POLICY 20, PROCESS 19, CERTAME_CONFIG 8, …) registradas por
`governed.record*` (manager). **M1** = manifesto de composição; **M2** = manifesto de emissão
(`templateCompositionService.ts:595-670`).

**R1 × R2.** Diferem só no catálogo: na R2 (1.0.2) as 7 variáveis de publicação passam a não obrigatórias com
`DEFERRED_PUBLICATION` ("A DEFINIR PARA PUBLICAÇÃO"); hash semântico `e62297e1…` → `33ee30bc…`. Promoção pelo runbook
`docs/ops/EDITAL_REVISION2_PUBLICATION_RUNBOOK.md` (decisão D0 do Owner).

**Composição × emissão.** R1 não compõe com dados de publicação ausentes (MISSING_REQUIRED); `contentPending` e
late-bound não bloqueiam a composição; `[REVISAR]`, IA não aceita, fonte alterada e M1 inconsistente bloqueiam a
emissão. Pin exato do TR oficial obrigatório (`TR_OFICIAL_EXATO_NECESSARIO`). Exportação: `exportDocument` (minuta) e
`exportConsolidatedEdital` (emitido).

**Atos humanos necessários (tenant sintético S, Prompt 14.2):** (1) flag por tenant — admin da plataforma; (2) registro
do modelo; (3) aprovação e (4) publicação da revisão — manager real de S; (5) binding do escopo BLL; (6) catálogo de
variáveis institucionais; (7) TR oficial emitido no processo; (8) configuração do certame/itens; (9) revisão humana dos
`[REVISAR]` e emissão. Efeito em outros tenants: **nenhum** (override por tenant; binding/revisões por organização).
Não há marcador "sintético" no schema — a identificação é operacional/documental.

**Bloqueios conhecidos.** R1 exige número do pregão e cronograma; R2 exige a decisão D0; atos humanos; ITEMS_BACKING e
CERTAME_CONFIG não verificados em dados reais; README da R1 aponta problema no "$" do Anexo II do DOCX.

**Evidência regenerada nesta missão** (fixture sintética existente; `P14_EVIDENCE_DIR=<dir> npx vitest run
server/__tests__/unit/p14-edital-bll-composition.test.ts`, 2/2 PASS; arquivos não versionados):

| Artefato | sha256 | Observação |
|---|---|---|
| `edital-bll-sintetico.md` (82 317 B) | `8a46da8229f11455cdb321a1e417009731cacf60079838d08397020966db40df` | 0 `[REVISAR]`; 1 marcador late-bound (`dataEmissaoEdital`) |
| `edital-bll-sintetico.docx` (40 373 B) | `f7ee0a369a9b7bea36dce4beba8e88a34a3d325d87cb49b50a4a9b9d95bc37f9` | DOCX→PDF (LibreOffice): 28 páginas |
| `edital-bll-sintetico.pdf` (94 433 B) | `ebf7c1f22191406ebc034fb5b59740b3a36f233e721fa598d106cc2a506c4b1b` | 28 páginas |

Paginação do PDF: **corpo p. 1–19** (seções 1–34; "Dos Anexos" na p. 19); **Anexo I (TR) p. 20** (referência ao TR
oficial emitido — documento separado); **Anexo II p. 21**; **Anexo III p. 22**; **Anexo IV (minuta de contrato)
p. 23–28**. Cobertura: 34 seções + 4 anexos com texto; valores de publicação com amostra sintética ("Texto sintético de
…"). Inspeção programática (pdftotext/pdfinfo) — **não** é inspeção visual humana.

## J. Auditoria independente, integração e deploy

**Auditoria independente** (agente somente leitura, sobre o delta não commitado; reexecutou 45 testes unitários e `tsc`;
não executou smokes MySQL). Resultado: **sem P0**; 1 P1; 4 P2.

| Achado | Sev. | Tratamento |
|---|---|---|
| Frente B: objeto misto com serviço fora do núcleo ("a serem instalados", "mão de obra", "suporte") classificado como bens ⇒ Edital calaria o regime de execução | P1 | **Corrigido**: busca de serviço associado/execução pelo fornecedor no texto inteiro; casos acrescentados ao teste |
| Frente B: "registro de preços para futura e eventual aquisição…" ⇒ desconhecida (perda de cobertura) | P2-1 | **Corrigido** (prefixo do procedimento removido do núcleo) |
| Frente C: com `documents` do chamador, evidências do servidor saíam sem hash | P2-2 | **Corrigido** (evidências do servidor sempre gravadas com hash) |
| Frente E: nova aprovação após reabertura não confronta as especificações (II "caneta azul" × item "caneta vermelha") | P2-3 | Backlog: exibir a divergência item × II na tela de aprovação |
| Frente A: catálogo **v1** (`canonicalAdapter`, PARAMS `edital.criterioJulgamento`, `required:false`) passa critério legado inválido sem `[REVISAR]` | P2-4 | Backlog; no BLL (catálogo v2) o critério vem de `CERTAME_CONFIG` — checagem dirigida no Prompt 14.2 |

Verificações sem defeito confirmadas pelo auditor: recusa do critério antes de idempotência/IA/escrita; asserção invertida
do teste de pertinência **procede** (não é teste afrouxado); gate de publicação × correspondência material; tenant;
`itemLinkCounts` fora dos digests; CAS/evento/timeline idempotente da reabertura; replay do `runItemsWrite` não
reaplica; `assertNotGoverned` antes; RBAC inalterado.

Pós-correção: `tsc` PASS; p14-1/pertinência/pr09 unit 79/79; regressão Direta/parecer/pr09/edital/UI 40 arquivos,
601/601 PASS (MySQL descartável).


## K. Roteiro do Prompt 14.2 — habilitação controlada do modelo BLL em staging

1. Owner escolhe/confirma o tenant **sintético** S de staging (nunca a organização 1) e a revisão (R1, ou R2 após D0).
2. Admin da plataforma: `featureFlagAdmin.setTenantFlag(S, FF_INSTITUTIONAL_TEMPLATES_V1, true)` (auditado; só S).
3. Pessoa real de S (operator): registrar o modelo (`registration.register`, `confirm:true`; R2 só via CLI candidato).
4. Manager real de S: aprovar e publicar a revisão; tratar `PUBLICATION_BLOCKED` (itens, certame, pin do TR, anexos,
   evidência jurídica quando exigida pela política de S).
5. Manager real de S: `bindings.set({modality:"pregao", form:"eletronica", platform:"bll"})`.
6. Registrar o catálogo institucional de S (`governed.record*`).
7. Processo sintético em S: DFD → ETP → TR **emitido** (pin exato) → itens/certame → compor o Edital.
8. Revisão humana dos `[REVISAR]`/slots E2 por pessoa real; emissão interna; `exportConsolidatedEdital` DOCX/PDF.
9. Evidências: hashes M1/M2 e dos arquivos, páginas e início de cada anexo, comparação com esta evidência local;
   classificação MECHANISM_ONLY para tudo o que não tiver ato humano real.

### J.2 Gates finais, merge e deploy (pós-integração)

| Gate (§17) | Evidência |
|---|---|
| CI 5/5 no HEAD final do PR | `cf042c44047ce8403c422ea243b749932fd730df`: Typecheck + Lint, Testes Automatizados, Build de Produção, Auditoria de Dependências, Smoke MySQL + Isolamento — **success**; "Deploy (Preparação)" skipped (esperado em PR). O smoke novo do parecer × estado material, o INT-001 (cenário 11) e o de quantidade prevista rodaram no job MySQL (success). |
| Sem P0 / P1 corrigidos | Auditoria independente: 0 P0; 1 P1 corrigido (`cf042c4`); P2-3/P2-4 no backlog |
| Sem migrations | `git diff origin/staging...HEAD` sem arquivos em `drizzle/`/migrations |
| main intacta | `1bf7575` antes e depois |
| Merge | squash do PR #365 com `sha=cf042c4` (expected head) ⇒ staging `a84459e299cc074334b4e759944e93739645f2b1`; pai `7b9b1be`; **árvore idêntica** ao HEAD do PR (`71de1127…`) |
| CI pós-merge | não existe workflow disparado por push em `staging` (nenhum run para `a84459e`) — a validação é a CI do PR no mesmo tree |
| Deploy automático | Railway staging `3b23a0e2-6f16-4367-886b-6df9520eb8ae` @ `a84459e` — **SUCCESS** (criado 02:49:35Z, concluído 02:51:24Z) |
| Predeploy | `db:release:predeploy`: lock de migração obtido; "Migrations aplicadas (ou já em dia)" (49 ms — nenhuma nova); reference set V1 `noop` (`332a9cb3…`); "instalar ≠ ativar" |
| Boot | `[BOOT][staging][DB] ✓ Schema validado (ledger aplicado + estruturas críticas presentes) — sem mutação em runtime`; "Servidor pronto" |
| Health | `/healthz` 200 e `/readyz` 200 (`database: ok`) às 03:20Z |
| Erros | logs do deployment filtrados por error/warn: nenhum; HTTP ≥ 500 no deployment: nenhum retornado |
| Produção | Railway produção segue em `92bb030b` @ `1bf7575` (main) — nada alterado |

Nenhuma escrita em banco remoto, SQL manual, migration remota, alteração de secrets/flags/policies/bindings, operação
sobre organização real ou chamada paga de IA foi feita. Nenhum ato institucional humano foi praticado ou simulado.

### J.3 Riscos e pendências

- **Produção com cross-spawn 7.1.0**: a main recebeu só o hotfix #363 (7.1.0); a correção 7.1.1 (GHSA-w3gc-668g-rf8f)
  está em staging. Hotfix de produção separado, **não misturado** a este merge funcional (fora do escopo autorizado).
- P2-3 (nova aprovação não confronta item × II) e P2-4 (critério legado no catálogo v1) — backlog.
- Validação funcional em staging com pessoa real (homologação visual) **não realizada**: as evidências são programáticas.

## Classificação final

- **Técnica:** `STAGING_INTEGRATION_VERIFIED` — PR #365 integrado por squash com CI 5/5 no HEAD exato, árvore idêntica,
  deploy automático SUCCESS, predeploy/ledger/boot/health verificados, sem erros/5xx, main e produção intactas.
- **Funcional:** `PARTIAL` — frentes A–E implementadas e testadas (programático + MySQL descartável); E2E visual humano
  e a habilitação real do modelo BLL (Prompt 14.2) pendentes; P2-3/P2-4 no backlog.
