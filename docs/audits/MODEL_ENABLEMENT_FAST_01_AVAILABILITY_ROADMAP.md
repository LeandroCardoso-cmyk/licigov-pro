# MODEL-ENABLEMENT-FAST-01 — Disponibilização governada: registro generalizado, autoridade da adjudicação e roteiro operacional

**Data:** 16/12/2026 · **Base:** `staging` @ `844bfdc02621af25f5593d5f25073891e3c5820a` (PR #403).
**Natureza:** preparação técnica. **Nenhuma candidata foi registrada em staging ou em tenant real; nada foi aprovado, publicado, adotado,
vinculado ou promovido.** Nenhuma revisão humana, parecer ou ato institucional foi realizado ou simulado. Evidência dos testes:
`MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED` (tenants sintéticos descartáveis em MySQL local).

Atualiza a matriz de [`OPERATIONAL_READINESS_02_MODEL_AVAILABILITY_MATRIX.md`](OPERATIONAL_READINESS_02_MODEL_AVAILABILITY_MATRIX.md) (o
impedimento 3.1 lá registrado foi resolvido aqui; o restante permanece válido).

---

## 1. Registro governado generalizado (DEC-ME01)

**Causa demonstrada (antes):** a ponte controlada (`scripts/register-model-candidate.ts` + `candidateRegistrationService`) estava fixada em
`BLL_MODEL_KEY`, só tinha pino de catálogo para `EDITAL_PREGAO_ELETRONICO_BLL@1.0.2-draft` e exigia identidade de **Edital** com a Revisão 1
**publicada** — nenhum outro modelo chegava a um tenant por caminho governado.

**Agora:**
- **Allowlist versionada** `server/domain/institutionalTemplates/candidateRegistrationAllowlist.ts` (`cand-reg-allowlist/1`): para cada pacote,
  `modelKey`, versão lógica, versão de catálogo, natureza documental, identificador, hash semântico, SHA-256 canônico do catálogo e do
  mapeamento, SHA-256 da fonte congelada, linhagem (base + hash da base + `patchSetSha256`) e, no modo de revisão, a linha de base.
  Os pinos são **conferidos em teste contra o pacote compilado** e **recalculados na execução**; o hash que o executor informa só
  **confirma** o pino — pacote fora da allowlist ou hash divergente ⇒ recusa sem escrita.
- **Modo `REVISION_ON_EXISTING_IDENTITY`** (BLL 1.0.2): comportamento histórico **intacto** (mesmos pinos, `verifyCandidatePackage`, linha de
  base publicada, lock por identidade).
- **Modo `FIRST_REGISTRATION`** (novo): sem identidade do modelo no tenant ⇒ cria **identidade + 1ª revisão DRAFT + procedência** (origem
  PLATFORM, linhagem do pacote). Unicidade da identidade (natureza + identificador); retomada só de identidade criada pela própria ferramenta
  contendo apenas o DRAFT do pino; lock por (órgão, natureza, identificador); flag exigida e plano refeito dentro do lock; DRAFT exclusivo por
  hash; procedência com chave determinística e retomada limitada; pós-condição de exatamente uma revisão. Não simula revisão publicada
  anterior; 1ª revisão DRAFT ≠ revisão aprovada.
- **CLI:** `--model-key` (padrão BLL, compatível), `--mode=list` (somente leitura, sem banco), confirmação `REGISTER_CANDIDATE_DRAFT:<org>:new:<slug>:<hash12>`
  no primeiro registro; mantidas as guardas de `--allow-production`, `--expect-database`, executor **autenticado** (e-mail/senha do sistema,
  membro ativo com papel ≥ operador) e autoridade declarada amarrada ao executor. A API pública **continua** registrando só o pacote vigente.

### Cobertura (19 pacotes, 13 grupos)

| Grupo | Pacote registrável (versão · hash) | Modo |
|---|---|---|
| Edital Pregão BLL | `EDITAL_PREGAO_ELETRONICO_BLL@1.0.2-draft` · `33ee30bc…` | revisão sobre identidade existente (base 1.0.1 publicada) |
| DFD | `DFD_FORMALIZACAO_DEMANDA@1.0.0-draft` · `f24d5710…` | primeiro registro |
| ETP | `ETP_ESTUDO_TECNICO_PRELIMINAR@1.0.0-draft` · `2761bb89…` | primeiro registro |
| TR | `TR_TERMO_REFERENCIA_BENS_SERVICOS@1.0.0-draft.dr01` · `e78c12a3…` | primeiro registro |
| Pesquisa de Preços | `PP_PESQUISA_PRECOS@1.0.0-draft.dr01` · `c9a759c9…` | primeiro registro |
| Projeto Básico | `PB_PROJETO_BASICO_ENGENHARIA@1.0.0-draft.dr01` · `d13577dd…` | primeiro registro |
| **Contratação Direta** | `CD_INSTRUCAO_CONTRATACAO_DIRETA@1.0.0-draft.dr01` · **`1856aad26d7ab004952ae3d132a144a6ba86cc35c90eb5acae1182ed245e8c62`** | primeiro registro |
| Editais de Pregão | Compras.gov `1.0.0-draft.dr01` `35b4b4e9…` · Presencial `1.0.0-draft.dr01` `16f374a0…` | primeiro registro |
| Editais de Concorrência | BLL `1.0.1-draft.dr01` `912e7e55…` · Compras.gov `fde45d72…` · Presencial `35024301…` | primeiro registro |
| Contratos | bens `c952ed38…` · obras `08b6e2e5…` · serviços `fc88792f…` (`1.0.0-draft`, c3) | primeiro registro |
| Termo aditivo / Apostilamento / Extinção | `6c322d88…` · `2eb6b3ae…` · `20dcd889…` | primeiro registro |
| Parecer jurídico | `eb5366d5…` (c2) | primeiro registro |

**Fora por decisão registrada:** Ata de Registro de Preços (bloqueios D08–D11/D13 e `SRP_WITHOUT_ATA_LOCAL_PRACTICE`); BLL `1.0.2-draft.dr01`
(OWN-01 — implicaria aceitar o delta da 1.0.2); bases superadas por DR01 (registra-se a candidata vigente da linha; nenhuma candidata nova
foi criada). BLL 1.0.1 permanece o pacote vigente (preset da API), intacto.

## 2. Autoridade da forma de adjudicação (OWN-03 · HF-VIS-01)

- **Ponto único:** fato `selection.adjudicationForm` no ledger EXISTENTE do Contexto Canônico (sem migration), só fonte `user`, ator humano,
  append-only, CAS sobre o valor visto, evento "Forma de adjudicação confirmada" na linha do tempo. Tela: quadro **Forma de adjudicação** em
  Itens da contratação (uma decisão, uma confirmação; usuário e data registrados automaticamente). Piso: operador (o mesmo de confirmar os
  parâmetros do TR, onde essa decisão já era registrada nos catálogos que a têm) — ajustável por decisão do Owner.
- **Estrutura dos Itens = sugestão factual** ("Sugestão pela estrutura atual dos Itens: por item"), nunca decisão; cadastro de itens/lotes,
  registro legado sem ator, texto da IA ou outra fonte nunca confirmam.
- **Reutilização:** Edital (ramo item × lote só com decisão confirmada e coerente com os lotes; pendente ⇒ lacuna `[REVISAR]` na minuta
  progressiva e recusa na emissão; conflito estrutura × decisão ⇒ `ADJUDICATION_CONFLICT`; "global" ⇒ `ADJUDICATION_UNSUPPORTED`), TR
  (`resolveTrSelectionDecisions` + fallback sem modelo) e ETP (bloco de decisões e guarda de afirmações). Critério de julgamento permanece
  decisão distinta (configuração do certame), intocado.
- **Dependências:** a decisão entra nos dados da fonte da composição ⇒ alterá-la torna a minuta composta desatualizada (`SOURCE_CHANGED` na
  emissão; recomposição governada permitida) e muda o hash de geração de ETP/TR (`selectionDecisionsDigest`).
- **PR #403:** `SELECTION_ADJUDICATION_CONFLICT` preservado (hook de emissão); `SELECTION_ADJUDICATION_PRESUMED` deixa de ocorrer no fluxo
  (o valor só chega à composição quando confirmado) — substituído pela pendência vinculante, mais forte.
- **Modelo histórico:** BLL 1.0.1 intacta (hash `e62297e1…`, AST e ramos). Com decisão confirmada "por item", os itens 1.4/20.2 passam a ter
  **lastro em decisão autoritativa**; "por lote" seleciona o ramo de lote; sem decisão, nenhum ramo é escolhido.

**Delta documental (DR02):** com o ponto único, **não é necessária** nova revisão para coerência item × lote. Permanece só a questão jurídica
JUR-06 (adequação da redação fixa de 1.4/20.2 e ausência de ramo "global" nos editais). A proposta DR02 da OPERATIONAL-READINESS-02 fica
**não preparada** (não registrada, não aprovada); se JUR-06 pedir ramo "global", a menor derivação rastreável é um patch-set sobre a **1.0.1**
(não sobre a 1.0.2, para não incorporar o delta dela), com novo pino na allowlist e revisão competente antes de qualquer registro.

**Impacto operacional (a comunicar):** Editais por modelo **sem** a forma de adjudicação confirmada passam a ter a lacuna e não são emitidos
até a confirmação (um clique, com a sugestão à vista). Minutas compostas antes desta versão recebem `SOURCE_CHANGED` na emissão e devem ser
recompostas após a confirmação. Nenhum registro legado é convertido em decisão.

## 3. Matriz de disponibilização (atualizada)

| Etapa | Antes | Agora |
|---|---|---|
| Registro DRAFT no tenant (candidatas não-BLL) | ⛔ sem caminho governado | ✅ caminho governado (CLI controlada, allowlist, primeiro registro) — **execução depende de autorização própria** |
| Revisão humana | ⏳ | ⏳ inalterada (JUR-01…JUR-06, ENG-01, D12/ADI 6890, ACT-D01…D14) |
| Adoção / publicação interna / binding | ⏳ caminho existente | ⏳ inalterado (órgão, por pessoa com papel) |
| Elaboração por modelo | ⏳ | ⏳ após registro + publicação + binding |
| Emissão oficial (Edital) | ✅ com bloqueios | ✅ com bloqueios + **forma de adjudicação confirmada** exigida |
| ARP | ⛔ | ⛔ inalterado |

Nenhuma candidata está disponível em tenant algum por efeito desta entrega.

## 4. Roteiro operacional consolidado (decisões agrupadas, sem repetição de cláusulas compartilhadas)

1. **Jurídico — um pacote, uma decisão por cláusula compartilhada:** DOC-READINESS-01 (D01–D07, D12 + tese da ADI 6890 no inteiro teor),
   pacote contratual (DOC-D08…D11, ACT-D01…D14), JUR-01 (exclusividade territorial) e **JUR-06** (redação 1.4/20.2 e ramo global). O núcleo
   comum dos seis editais é UMA redação. Resultado entra só como evidência legítima (tipo, referência verificável, SHA-256 do documento) —
   nunca hash de texto gerado por IA.
2. **Engenharia:** ENG-01 (projeto executivo/art. 18, § 3º).
3. **Owner (plataforma):** OWN-01 (BLL DR01 ⇔ delta 1.0.2), OWN-02 (registro/publicação/binding das candidatas), autorização específica de
   cada **execução** de registro (organização sintética de staging identificada; depois, tenants reais só por decisão do próprio órgão).
   ACERVO (notas internas na fonte congelada) com o curador.
4. **Execução técnica do registro (após 3):** `pnpm tsx scripts/register-model-candidate.ts --mode=list` → `--mode=plan` (somente leitura) por
   pacote → `--mode=execute` com executor autenticado, `--expect-database`, `--confirm` exato. Resultado: DRAFT + procedência, nada mais.
5. **Órgão (tenant sintético de staging; depois o real):** revisão no sistema → aprovação → publicação interna → disponibilização → binding
   por escopo exato — por pessoas com papel, nunca agente; organização 1 nunca é usada para teste.
6. **Homologação complementar agrupada:** (a) registro DRAFT de CD DR01 + 1 pacote de cada grupo em tenant sintético; (b) forma de
   adjudicação: pendente → confirmação → Edital BLL 1.0.1 com ramo coerente, ETP/TR reutilizando; alteração ⇒ `SOURCE_CHANGED` e
   recomposição; (c) emissão bloqueada sem decisão. Classificação `BLOCKED_HUMAN_REVIEW` onde a etapa exigir pessoa real.

A preparação técnica não constitui autorização de registro, adoção ou uso institucional.
