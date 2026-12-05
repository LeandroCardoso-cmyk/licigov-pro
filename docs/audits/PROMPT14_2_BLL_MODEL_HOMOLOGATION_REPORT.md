# PROMPT 14.2 — Habilitação governada e homologação assistida do modelo completo de Edital BLL

> **Classificação final: `BLOCKED`.** O staging foi verificado (SHA, deployment, `APP_ENV`, health/readiness), mas **nenhuma sessão
> autenticada estava disponível**: as três credenciais que o ambiente da sessão fornece (`HOMOLOG_EMAIL`, `HOMOLOG_EMAIL_2`,
> `LICIGOV_STAGING_SMOKE_EMAIL`) foram recusadas pelo staging ("E-mail ou senha incorretos", `UNAUTHORIZED`), uma tentativa cada.
> Nenhuma delas é de admin da plataforma. O agente não tentou de novo, não procurou credenciais alternativas, não leu o banco
> diretamente e não contornou o RBAC. Por isso, **nenhuma mutação foi feita no staging**: flag, registro, aprovação, publicação,
> binding, catálogo, processo e composição ficaram intocados.
> Todo o resto da missão foi executado localmente: confirmação do modelo, investigação do pin do TR, mapa do catálogo, evidência
> DOCX/PDF, smoke MySQL descartável e proposta de D0. Essa evidência é `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Nenhum ato
> humano foi praticado ou simulado.

## 1. Baseline e ambiente

| Item | Valor observado (05/12/2026) | Classe |
|---|---|---|
| Repositório | `LeandroCardoso-cmyk/licigov-pro` | VERIFIED |
| `origin/staging` | `a84459e299cc074334b4e759944e93739645f2b1` (PR #365) | VERIFIED (= esperado) |
| `origin/main` | `1bf7575c13060813bc9aca1311a8f9e43cd0b046` | VERIFIED (= esperado; não tocada) |
| Railway staging | projeto `licigov-pro`, env `staging` (`e7cc21d0…`), serviço `licigov-pro`, deployment `3b23a0e2-6f16-4367-886b-6df9520eb8ae` SUCCESS @ `a84459e`, branch `staging` | VERIFIED |
| `APP_ENV` | log de boot do deployment: `[BOOT][staging][CONFIG] APP_ENV=staging`; schema validado sem mutação em runtime | VERIFIED |
| Banco | serviço `MySQL` (`mysql:9`) **do próprio env staging**, volume `mysql-volume` (`e912c006…`). Nenhuma variável/secret lida | VERIFIED (isolamento por env) |
| Health / readiness | `GET /healthz` 200 e `GET /readyz` 200, `database: ok` (`licigov-pro-staging.up.railway.app`) | VERIFIED |
| Produção | não consultada além da listagem de envs; nada alterado | NOT_APPLICABLE |

Sessões paralelas (Prompt 15 e Prompt 11.4): nenhuma branch, worktree ou ambiente delas foi tocado.

## 2. Tenant "Prefeitura Sintética — Homologação 02"

| Verificação | Resultado | Classe |
|---|---|---|
| Nome e ID exatos | **não confirmados**: exigem sessão autenticada (`organizations.listMine`/`getCurrent`) | BLOCKED |
| Natureza sintética | os dossiês indicam pelo menos **duas** organizações sintéticas em staging: org 2 (`homologacao-sintetica`, H1–H5) e "organização sintética 3" (Prompt 11). O nome "Homologação 02" **não** basta para escolher entre elas, e o schema não tem marcador de sintético. Pela regra da missão, nenhum ID foi presumido | BLOCKED |
| Memberships, papéis, organização ativa | não verificáveis sem sessão | BLOCKED |
| Processos 001/2026 a 004/2026 | não consultados | BLOCKED |

Nenhuma consulta foi feita à organização 1.

## 3. Flag `FF_INSTITUTIONAL_TEMPLATES_V1`

**Contrato confirmado no código** (`server/routers/featureFlagAdminRouter.ts`, `featureFlagAdminService`): `getTenantFlag`/`setTenantFlag`
usam `adminProcedure` (admin **da plataforma**). A escrita é um UPSERT do override do tenant, idempotente (`idempotencyKey`), com
justificativa obrigatória e auditoria na mesma transação (ator, `correlationId`, `requestId`). Precedência: kill-switch → override do
tenant → global → `false`, com cache de 60 s. Superfície de UI: `TemplateActivationCard` em **/modelos-institucionais**, só para
admin da plataforma e para a organização ativa (o `organizationId` vem de `getCapabilities` e nunca é digitado).

| Estado anterior | Estado posterior | Ator | Auditoria | Classe |
|---|---|---|---|---|
| não lido (sem sessão admin) | **inalterado** | — | — | BLOCKED |

A configuração global e outros tenants não foram tocados.

## 4. Modelo, identidade, revisão e hashes (verificado no repositório)

| Item | Revisão 1 (alvo desta missão) | Revisão 2 (candidata; **não** registrada) |
|---|---|---|
| `modelKey` / slug | `EDITAL_PREGAO_ELETRONICO_BLL` / `edital-pregao-eletronico-bll` | mesmo |
| Versão lógica | `1.0.1-draft` | `1.0.2-draft` (`status: CANDIDATE_NOT_PUBLISHED`) |
| Hash semântico da AST | `e62297e16e4d3c2e0bbef5d288f1a0e675675c4d741f6b2afe1d5c265431da5d` ✅ = esperado | `33ee30bc76b79fa92dfe7952e5e6fbce1c5e830d8da9227d3333bac68a63c0cd` |
| Catálogo | `edital-pregao-eletronico-bll/1.0.1-draft.c2` (185 variáveis) | `…/1.0.2-draft.c3` |
| Fonte (MD aprovado) | SHA-256 `6795b2abc858660d5658d8ce55afa3633cdbab772e1a7e32fd771cec43997904`, 149 770 B | mesma |
| Mapeamento | SHA-256 `731559a54c8e47473a3fb3cc560fef9a17153918d606438dda4e2f7bc14b5f7a` | mesmo |
| Escopo declarado | `{modality:"pregao", form:"eletronica", platform:"bll"}` | mesmo |
| Pacote aprovado | `APROVADO_PELA_PROCURADORIA_EXTERNO_AO_SISTEMA` (DOCX `5927f257…`, relatório de controle 1.0.1); `manifestSha256: null` (não inventado) | mesma evidência (ver D0) |
| Registrável pela API | sim (`getModelPackage` devolve só não-candidatos) | não: só pelo CLI `scripts/register-model-candidate.ts` |

A aprovação histórica do modelo-mestre prova a **procedência** do pacote. Ela **não** substitui as decisões da organização sintética
(aprovar, publicar, vincular). O estado no tenant (revisão já cadastrada?) **não foi verificado** (BLOCKED).

## 5. Atores e decisões efetivamente registradas

**Nenhuma.** Nenhum registro, aprovação, publicação, binding, decisão governada, aceite de IA, resolução de `[REVISAR]` ou emissão
foi praticado no staging. O agente não marcou declarações e não usou projeção técnica de admin como membership.

## 6. Prontidão e bindings

**Staging:** não avaliado (BLOCKED).

**Contrato (código):** `readiness.evaluate` é recalculado no `publish`. Com as capacidades integradas, `TR_EXACT_PIN`, `ITEMS_BACKING` e
`CERTAME_CONFIG` checam **capacidade do sistema**, não dados do processo. O único check de política do tenant é
`LEGAL_APPROVAL_EVIDENCE` (`TENANT_TEMPLATE_POLICY`): ele só bloqueia se a política do órgão exigir evidência jurídica, e nesse caso
exige correspondência exata entre versão lógica, SHA-256 da fonte e hash semântico. Atos institucionais (`approve`, `publish`, `bind`,
`policy`, `evidence`, `govern`, `review`) exigem **membership real** (`requireInstitutionalAuthority`). A política do órgão pode elevar
o piso de aprovar/publicar, nunca reduzi-lo.

**Evidência local (`MECHANISM_ONLY`):** `templates-edital-bll-e2e-mysql-smoke.test.ts` rodou contra MySQL 8.4 descartável (container
local, órgãos sintéticos 981xxxxxx): **9/9 PASS**. Cobertura: pacote → DRAFT → evidência → APPROVED → READY → PUBLISHED → binding
exato → ITEMS → TR por pin → campos governados → M1 → revisão → M2 → emissão → DOCX/PDF; sigilo; regras governadas;
replay/idempotência; concorrência; `SOURCE_CHANGED` entre M1 e M2; cross-tenant adversarial; multi-modelo. Testes unitários da R2,
do bridge e do cartão do bridge: 5 arquivos, **75/75 PASS**.

**Binding pretendido (contrato real):** `bindings.set({documentKind:"edital", scope:{modality:"pregao", form:"eletronica", platform:"bll"},
identityId, pinnedRevisionId, confirm:true})`. O schema é estrito: sem `effectiveFrom` (a vigência é do servidor). As dimensões
`regime`/`criterion` existem no escopo persistido, mas **não** fazem parte do escopo BLL. Um binding com elas fica não mapeável pelo
bridge (`recoverComposedEditalContext` ⇒ `AMBIGUOUS`). Por isso não se deve copiar o escopo de bindings históricos de outro tenant.

## 7. Parâmetros institucionais — mapa LICIGOV-FAST das 185 variáveis (Revisão 1)

| Fonte | Total | Obrigatórias | Condicionais (`requiredWhen`) | Opcionais | Quem preenche |
|---|---|---|---|---|---|
| IDENTITY | 18 | 18 | 0 | 0 | **Cadastro do órgão**: uma vez por tenant; município/UF já projetados do cadastro |
| POLICY | 28 | 20 | 7 | 1 | **Perfil de Licitações do órgão** (`recordLicitacoesProfile`/`recordOrganizationFields`): uma vez por tenant, reaproveitado em todos os editais |
| TR | 45 | 16 | 16 | 13 | **Fluxo do TR** (`trStructuredParams`; `processo.objetoCompleto` projetado do TR oficial): zero reentrada no Edital |
| PROCESS | 43 | 19 | 19 | 5 | Processo + decisões do certame (`recordProcessFields`); objeto resumido e secretaria **projetados** |
| CERTAME_CONFIG | 17 | 8 | 7 | 2 | Configuração do certame: modo de disputa, forma de julgamento, cronograma e endereço BLL |
| ITEMS | 7 | 2 | 2 | 3 | **Itens da contratação** (quadro e regime de participação): canônico |
| BUDGET | 2 | 1 | 1 | 0 | Data-base / divulgação do orçamento (`recordBudget*`) |
| NORMATIVE | 4 | 1 | 2 | 1 | Base normativa governada |
| LIFECYCLE | 7 | 1 | 0 | 6 | Preenchidas **na emissão** (`dataEmissaoEdital` é late-bound e não bloqueia a composição) |
| RESULT | 14 | 0 | 0 | 14 | **Pós-certame**: saem como "a preencher" e nunca bloqueiam |

Na prática:
- **~54 valores institucionais** (IDENTITY + POLICY) são preenchidos uma vez por órgão e reaproveitados.
- **~60 valores** vêm do TR, dos Itens ou de projeções, sem nova digitação.
- **27 variáveis** só se aplicam na emissão ou depois do certame.
- Os **32 `decisao.*`** são escolhas de composição (consórcio, subcontratação, inversão de fases, instrumento…). Só as aplicáveis ao objeto exigem resposta.
- O que exige pessoa **por processo**, na R1: critério (`menor preço` | `maior desconto`), modo de disputa, forma de julgamento,
  prazo de validade da proposta, parâmetro de exequibilidade, gestor/fiscal, índice de reajuste, signatário e os **7 dados de publicação**
  (número do pregão, abertura com data e hora, início/fim do recebimento com hora, data de divulgação).

Nenhum dado da organização 1 foi usado. A evidência local usa só a fixture sintética do repositório.

## 8. Bloqueios de composição (contrato real)

1. **Flag do tenant** desligada ⇒ `FEATURE_OFF` ⇒ o workspace usa o **gerador legado** (14 seções). Esse é o motivo de o servidor ainda ver o resumido.
2. **Sem binding exato** ⇒ `NOT_BOUND` ⇒ legado governado.
3. **Binding resolvido sem pin do TR** ⇒ `PRECONDITION_FAILED TR_OFICIAL_EXATO_NECESSARIO`, **antes de qualquer efeito** (ver §9).
4. **R1:** os 7 dados de publicação ausentes ⇒ `MISSING_REQUIRED` (a composição não ocorre).
5. Regras governadas: maior desconto + orçamento sigiloso ⇒ `MODEL_RULE_VIOLATED`. Autoridade de regra indisponível ⇒ `RULE_VALIDATION_UNAVAILABLE`.
6. Não bloqueiam a composição: `contentPending`, late-bound e variáveis RESULT. Bloqueiam a **emissão**: `[REVISAR]`, IA não aceita, fonte alterada e M1 inconsistente.

## 9. Exigência do TR oficial — onde atua

| Etapa | Atua? | Onde | Efeito |
|---|---|---|---|
| Publicação do template | **Não** (só capacidade) | `readinessMatrix.ts:192-195` | `TR_EXACT_PIN` = PASS quando o sistema suporta pin exato; não pede TR de processo nenhum |
| Composição (bridge) | **Sim** | `editalBridgeService.ts:139-142` | BOUND sem `officialPins.TR` ⇒ `TR_OFICIAL_EXATO_NECESSARIO`, zero writes. A UI (`EditalTemplateBridgeCard`) só oferece TRs **emitidos** e, sem nenhum, mostra a mensagem `TR_OFICIAL_EXATO_NECESSARIO` |
| Composição (adapter) | **Sim** | `canonicalAdapter.ts:82-106` | `OFFICIAL_PIN_REQUIRED` / `OFFICIAL_PIN_NOT_FOUND` (exige `status === "emitido"`) / `OFFICIAL_PIN_MISMATCH` (versão/hash) / `OFFICIAL_PIN_STALE` (não é a vigente) |
| Projeções do TR | **Sim** | `editalProjections.ts:35-41` | a projeção (`processo.objetoCompleto`) só deriva do documento **emitido** e exato |
| Emissão (M2) | **Sim** | `templateCompositionService.ts` (revalidação sem `officialPins` ⇒ `resolveOfficialDocuments`) | TR reemitido entre M1 e M2 ⇒ `SOURCE_CHANGED`, emissão bloqueada (provado em E6) |

- **Anexo I:** é um `docRef {kind:"TR", mode:"EXACT_PINNED", role:"termo-referencia"}` (único docRef da AST). Na minuta ele vira página
  própria: "Documento de referência: Termo de Referência (… versão oficial emitida no processo)". O TR é um **documento separado**, não copiado.
- **M1** grava `officialDocRefs` (documentId + versão + contentHash) e é apontado pela minuta (`sources: tpl-m1:<id>`).
- **M2** revalida contra a autoridade atual.
- **Caminho para referência preliminar a uma minuta de TR: não existe.** O validador da AST (`ast2.ts:309`) só admite `EXACT_PINNED`,
  e o adapter só aceita `status === "emitido"`.

**Conclusão:** hoje, **compor** a minuta do Edital BLL exige um TR **oficialmente emitido** no processo. A exigência vale na
composição e na emissão. Isso contraria a diretriz LICIGOV-FAST (elaborar, visualizar e exportar minutas sem pendência vinculante).
Código não alterado nesta missão.

**Menor patch seguro (missão corretiva futura; não implementado):**
1. `officialPins.TR` passa a aceitar uma variante explícita `{ kind:"PRELIMINARY_DRAFT", draftId, version, contentHash }`. Ela é validada
   no servidor contra `generated_documents` do mesmo tenant e processo, tipo `tr`, com hash `draftContentHash`. A AST não muda e continua `EXACT_PINNED`.
2. M1 registra a referência com `referenceStatus:"PRELIMINARY"`. O Anexo I renderiza "Termo de Referência — MINUTA PRELIMINAR (versão N,
   hash …) — **não emitido**", e a capa e o rodapé da minuta já trazem "MINUTA — NÃO EMITIDA".
3. Projeções do TR **não** derivam da minuta preliminar: continuam pendência explícita, por conservadorismo.
4. Emissão: a revalidação recusa M1 com referência preliminar (`TR_PRELIMINARY_REFERENCE_REQUIRES_OFFICIAL`). Para emitir, é preciso
   recompor com o TR oficial. M1/M2, `SOURCE_CHANGED` e os gates permanecem.
5. Testes: composição com TR preliminar (permitida, marcada); emissão recusada; troca para TR oficial ⇒ nova versão; cross-tenant; replay.

## 10. Resultado pela interface real

**Não executado (BLOCKED).** Sem sessão não foi possível abrir o processo 004/2026, ver a resolução do binding, compor nem exportar.
Também não foi possível confirmar no staging que o fluxo **não** cai no gerador de 14 seções. Pelo contrato (§8), com a flag desligada ele cai.

## 11. M1 / M2

Staging: inexistentes para esta missão (NOT_VERIFIED). Local: M1 e M2 gerados e conferidos pelo smoke E1/E4/E6 (MECHANISM_ONLY). M2 só
existe após emissão. Nenhuma emissão foi feita em staging, e nenhuma deveria ocorrer sem revisão humana real.

## 12. DOCX/PDF — evidência local (fixture sintética do repositório)

`P14_EVIDENCE_DIR=<dir> npx vitest run server/__tests__/unit/p14-edital-bll-composition.test.ts` ⇒ 2/2 PASS. Arquivos não versionados.

| Artefato | sha256 | Observação |
|---|---|---|
| `edital-bll-sintetico.md` (82 317 B) | `8a46da8229f11455cdb321a1e417009731cacf60079838d08397020966db40df` | **idêntico** ao do Prompt 14.1 (determinístico) |
| `edital-bll-sintetico.docx` (40 373 B) | `bd08a0b39c96b6c876c12a81b5654300c3e09297d33ff915c21d71f277734969` | difere do 14.1 só pelos carimbos de data do ZIP. `word/document.xml` = `a177dce017aa1a6d4ae8f41833a9d3270e0f2a9a250366a86b48d77f27fd10d0`, idêntico em duas execuções |
| `edital-bll-sintetico.pdf` (94 433 B) | `ca28a1a2da1d4e3fbe7e43405328ac2ef943db33e9d943ac0e1fcf93ef5e3e99` | PDFKit, 28 páginas. Difere do 14.1 só pela `CreationDate` |

**"$" do Anexo II:** o defeito **não existe no DOCX gerado pelo runtime**. O DOCX gerado tem 0 objetos OMML (`m:oMath`), o Anexo II é
tabela real (`<w:tbl>`) com cabeçalhos "Preço unitário (R$)" e "Preço total (R$)", e o PDF mostra as mesmas colunas. O defeito existe
só no **DOCX congelado do pacote-mestre** (`5927f257…`, achado `DOCX-ANEXO-II-PRECO`), que é evidência de linhagem e não runtime,
preservado sem alteração. Classificação: **resolvido no runtime; sem ação**. Os 12 `<w:tbl>` incluem tabelas de layout sem borda
(`cantSplit`) que mantêm blocos juntos, como as alíneas 9.8 e as assinaturas. São intencionais.

## 13. Comparação com o Edital resumido

| | Gerador legado (staging hoje, flag OFF) | Modelo BLL R1 (evidência local) |
|---|---|---|
| Estrutura | 14 seções fixas (`EDITAL_SECTION_NORMATIVE_BASIS`: preâmbulo … disposições/anexos) | 34 seções + 4 anexos; 64 títulos |
| Cláusulas numeradas `N.M.` | — | 239 |
| Palavras | — | 11 713 (MD); PDF: 9 043 no corpo + 2 861 nos anexos |
| Origem do texto | IA generativa (chamada paga por geração) | texto jurídico **aprovado** (MD `6795b2ab…`) + variáveis governadas + 6 slots de IA com aceite humano |
| Reprodutibilidade | não determinística | determinística (mesmo MD byte a byte) |

Cobertura temática conferida no texto local: participação, ME/EPP (art. 48/49 LC 123, cota/exclusividade por item), habilitação
(jurídica, fiscal, técnica, econômico-financeira), recursos, sanções (tabela de multas), reajuste/repactuação/reequilíbrio (art. 124),
contratação e obrigações, Anexos II–IV.
Rodapé "MINUTA — NÃO EMITIDA OFICIALMENTE · … Página N de 28" e capa com "Status: RASCUNHO" presentes. Nenhuma ocorrência de
"Moreira"/"Sales". Nenhum `[REVISAR]` na fixture (54 marcas "Texto sintético de …"/"a preencher", esperadas na amostra).
**Isto é inspeção programática, não avaliação humana de conteúdo.**

## 14. Páginas do corpo e anexos (PDF local)

Corpo: **p. 1–19** (seções 1–34). Anexo I (referência ao TR): **p. 20**. Anexo II: **p. 21**. Anexo III: **p. 22**. Anexo IV (minuta de
contrato): **p. 23–28**. Total: 28. Igual ao 14.1. Com 19 páginas de corpo, o documento está próximo da referência de ~20 páginas do
Owner, sem inflar o texto. A avaliação comercial e jurídica cabe a uma pessoa.

## 15. Segurança, isolamento e controles adicionais

- **Escritas no staging: zero.** Leituras: `/healthz`, `/readyz` e três `auth.login` recusados (sem sessão criada). Railway: só leitura
  (deployments, domínios, inventário do env, log de boot filtrado). **Nenhum secret ou variável lido.**
- Cross-tenant, replay e concorrência: provados localmente (E4, E5, E7).
- Critério de julgamento no catálogo v2: `julgamento.criterioJulgamento` é **enum** (`menor preço` | `maior desconto`), fonte `PROCESS`
  governada (`recordProcessFields`), não o PARAMS legado. Um valor legado inválido não satisfaz o enum e não entra como fato. O P2-4
  do 14.1 (catálogo v1) **não** afeta o BLL.
- Publicação interna do template ≠ binding ≠ composição ≠ emissão ≠ publicação externa: são procedimentos e permissões distintos no
  router (`publish`/`bind`/`compose.generate`/promoção). A composição **não** consulta parecer (runbook §3).
- **Achado P2 (fixture):** na amostra local, §4.1 diz "valor total estimado R$ 9.876,54" (fonte BUDGET), enquanto o quadro de itens
  tem valores vazios e a capa diz "sem valores estimados". Não existe conferência cruzada BUDGET × ITEMS na composição. No staging,
  o total viria de `recordBudgetDisclosure` (decisão humana). Recomendo uma regra governada de coerência (backlog; sem implementação nesta missão).
- Viewer somente leitura: não verificado na interface (NOT_VERIFIED). Os testes de router existentes cobrem o piso de papel.
- Docker/MySQL local usado só para o smoke descartável. Nenhum dado de staging ou produção copiado.

## 16. Limitações

- Sem sessão autenticada: as seções 2, 3, 5, 6 (staging), 10 e 11 (staging) não foram executadas.
- O agente **não** pode substituir os atos humanos (§17). Mesmo com credenciais técnicas, registro/aprovação/publicação/binding
  feitos pelo agente seriam MECHANISM_ONLY e não homologação.
- Inspeção de DOCX/PDF programática (pdftotext/XML), não visual.
- Nenhuma chamada paga de IA foi feita.

## 17. Proposta de D0 — Revisão 2 (somente staging, tenant sintético; **decisão do Owner, não autorizada nesta missão**)

| Ponto | Conteúdo |
|---|---|
| Benefício comercial | o servidor compõe e exporta a minuta **antes** de definir número do pregão e cronograma, que é o momento real de elaboração. Esses dados entram na publicação |
| Diferença de catálogo | só 7 variáveis: `processo.numeroPregao`, `dataAbertura`, `horarioAbertura`, `dataInicioRecebimentoPropostas`, `dataFimRecebimentoPropostas`, `horarioFimRecebimentoPropostas` (`required:false`, `completionPolicy: DEFERRED_PUBLICATION`, texto "A DEFINIR PARA PUBLICAÇÃO") e `controle.dataDivulgacaoPrevista` (control-only, diferida). AST, mapeamento e texto jurídico **idênticos** |
| Impacto na composição | remove o bloqueio `MISSING_REQUIRED` dos dados de publicação. **Não** remove o pin do TR (§9) |
| Controles preservados na emissão | `[REVISAR]`, aceite de IA, `SOURCE_CHANGED`, M1/M2, pin do TR, revisão humana. Diferimento ≠ dispensa: o texto "A DEFINIR" fica visível na minuta |
| Evidência jurídica exigida | D1 do runbook: novo ato da Procuradoria que cubra `1.0.2-draft`, ou decisão registrada de que o ato do `1.0.1-draft` cobre o conteúdo idêntico (`basisReference`/`reason`). Só é exigida se a política do tenant pedir `LEGAL_APPROVAL_EVIDENCE` |
| Identificadores | `PACKAGE_VERSION=1.0.2-draft` · `REV2_SEMANTIC_HASH=33ee30bc76b79fa92dfe7952e5e6fbce1c5e830d8da9227d3333bac68a63c0cd` · `REV1_SEMANTIC_HASH=e62297e16e4d3c2e0bbef5d288f1a0e675675c4d741f6b2afe1d5c265431da5d` · `SOURCE_SHA256=6795b2abc858660d5658d8ce55afa3633cdbab772e1a7e32fd771cec43997904` · catálogo `edital-pregao-eletronico-bll/1.0.2-draft.c3` |
| Procedimento staging | (1) R1 publicada e vinculada no tenant sintético S, com S confirmado; (2) `register-model-candidate.ts --mode=snapshot/plan --organization-id=<S>` executado **pelo Owner**, num shell com o `DATABASE_URL` do staging (o agente não manuseia esse secret); (3) D1 conforme a política de S; (4) execute com credencial de operador real de S; (5) aprovar e publicar por manager real de S; (6) troca atômica do binding R1→R2 (D5), com retorno pelo mesmo mecanismo (D6). **Nunca** com `--organization-id=1` nem em produção |

## 18. Próximo incremento de maior valor comercial

**Referência preliminar ao TR na composição do Edital (patch do §9).** Hoje, mesmo com flag, binding e R2, o servidor só vê o Edital
completo depois de **emitir** o TR. Isso inverte o trabalho real: o Edital e o TR são elaborados juntos e emitidos na fase interna.
O patch (bridge + adapter + M1 + bloqueio na emissão, sem motor novo, sem migration e preservando M1/M2) libera elaborar, ver e exportar
a minuta completa já na primeira rodada. Combinado com a R2 (D0), elimina os dois bloqueios prematuros do fluxo.

---

## Ponto de parada — decisões humanas necessárias (na ordem)

1. **Credencial/sessão (Owner).** As credenciais do ambiente da sessão estão desatualizadas. Para retomar, o Owner pode
   (a) atualizar `HOMOLOG_EMAIL`/`HOMOLOG_PASSWORD` (e `_2`) no ambiente da sessão com usuários **reais** do tenant sintético, só para
   o preflight de leitura; e (b) executar pessoalmente o passo 2 (a ativação exige admin da plataforma, que o agente não deve operar).
2. **Ativação da flag (admin da plataforma, pessoa real).** Tela **/modelos-institucionais**, com a organização ativa = tenant sintético
   confirmado (conferir nome, ID e slug no seletor de organização; **nunca** a org 1). No cartão "Ativação", ligar
   `FF_INSTITUTIONAL_TEMPLATES_V1` com justificativa (ex.: "Homologação sintética do modelo BLL R1 — Prompt 14.2, staging"). Efeito:
   override só desse tenant, auditado. Propaga em até 60 s.
3. **Registro do modelo (operator real de S)**, na mesma tela: preset `EDITAL_PREGAO_ELETRONICO_BLL`. Conferir hash `e62297e1…1da5d`
   e versão `1.0.1-draft`, e reutilizar a identidade se já existir.
4. **Aprovar → publicar** a revisão (manager real de S; aprovação ≠ publicação). Se aparecer `PUBLICATION_BLOCKED`, informar o check.
5. **Binding** `{pregao, eletronica, bll}` com a revisão publicada (manager real de S).
6. **Perfil de Licitações e cadastro do órgão** (~54 valores, uma vez) e **decisões do certame** do processo 004/2026 (§7), com valores
   sintéticos expressamente identificados.
7. **TR do 004/2026 emitido** por pessoa real, enquanto o patch do §9 não existir. Ou aguardar o patch, que é a recomendação LICIGOV-FAST.
8. **Compor** no workspace do Edital (selecionar o TR oficial no cartão do modelo) e exportar a minuta DOCX/PDF.

Já preparado pelo agente para a retomada: identificadores e hashes (§4), contrato do binding (§6), mapa de preenchimento (§7),
bloqueios esperados (§8–9), linha de base de qualidade (§12–14) e D0 (§17).
