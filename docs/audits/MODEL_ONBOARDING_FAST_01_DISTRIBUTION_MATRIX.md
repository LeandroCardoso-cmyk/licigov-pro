# MODEL-ONBOARDING-FAST-01 — Matriz enxuta de distribuição (para deliberação futura do Owner)

> **Natureza:** documento informativo. A elegibilidade vigente é a do código
> (`server/domain/institutionalTemplates/distributionEligibility.ts`, versão **`platform-distribution/2`**, MODEL-DISTRIBUTION-BATCH-01).
> O lote 1 (DFD, PP DR01, ETP, TR DR01) foi promovido por decisão do Owner (D1–D5); os demais pacotes seguem não distribuídos.
> Distribuir um pacote **≠** aprová-lo juridicamente **≠** ato de qualquer prefeitura (a revisão jurídica permanece `PENDENTE_REVISAO_JURIDICA`).

## 1. Elegibilidade vigente (fail-closed)

| Pacote | Versão | Tipo | Escopo | Distribuído? | Base |
|---|---|---|---|---|---|
| `EDITAL_PREGAO_ELETRONICO_BLL` | 1.0.1-draft | edital | pregão / eletrônica / BLL | **SIM** | Já era distribuído antes desta missão. Pino exato: sha da fonte `6795b2ab…`, hash semântico `e62297e1…`, catálogo `edital-pregao-eletronico-bll/1.0.1-draft.c2` (`793c0281…`) |
| `DFD_FORMALIZACAO_DEMANDA` | 1.0.0-draft | dfd | — (escopo vazio) | **SIM** (lote 1) | Pino: fonte `b59bde0b…`, hash semântico `f24d5710…`, catálogo `dfd/1.0.0-draft.c3` (`d9e92d64…`) |
| `PP_PESQUISA_PRECOS` | 1.0.0-draft.dr01 | pesquisa_precos | — | **SIM** (lote 1, D2) | Pino: fonte `7d413dd7…`, hash semântico `c9a759c9…`, catálogo `pesquisa-precos/1.0.0-draft.c3.dr01` (`d7fd3501…`). A base 1.0.0-draft segue candidata |
| `ETP_ESTUDO_TECNICO_PRELIMINAR` | 1.0.0-draft | etp | — | **SIM** (lote 1) | Pino: fonte `b016aaef…`, hash semântico `2761bb89…`, catálogo `etp/1.0.0-draft.c3` (`e0d7aaa1…`). Cita a Pesquisa oficial por referência exata |
| `TR_TERMO_REFERENCIA_BENS_SERVICOS` | 1.0.0-draft.dr01 | tr | — (D3: vazio + regra de não aplicação a obra) | **SIM** (lote 1, D2/D3) | Pino: fonte `bd1d8b62…`, hash semântico `e78c12a3…`, catálogo `tr-bens-servicos/1.0.0-draft.c3.dr01` (`6b1e6e05…`). A base 1.0.0-draft segue candidata |

Regras do código: candidato nunca é distribuível, mesmo se listado — **exceto** a versão exata liberada por um pino com `releasesCandidate` (os 4 do lote 1; a liberação do `candidate` ocorre no registro de pacotes só quando a identidade recalculada casa com o pino); qualquer divergência de pino (fonte, hash semântico recalculado, catálogo,
versão) retira o pacote; pino ou pacote duplicado faz a carga falhar. Catálogo, presets de registro, plano de adoção, preparação em lote,
adoção coordenada e derivação por pacote vigente leem **todos** a mesma fonte (`distributablePackages()`).

## 2. Pacotes potenciais — 13 (hoje NÃO distribuídos; DFD, ETP, PP DR01 e TR DR01 passaram ao §1)

| # | Pacote (modelKey) | Versão candidata mais recente no repositório | Tipo | Escopo declarado |
|---|---|---|---|---|
| 5 | `PB_PROJETO_BASICO_ENGENHARIA` | 1.0.0-draft.dr01 | projeto_basico | — |
| 6 | `EDITAL_PREGAO_ELETRONICO_COMPRASGOV` | 1.0.0-draft.dr01 | edital | pregão / eletrônica / compras-gov |
| 7 | `EDITAL_PREGAO_PRESENCIAL` | 1.0.0-draft.dr01 | edital | pregão / presencial |
| 8 | `EDITAL_CONCORRENCIA_ELETRONICA_BLL` | 1.0.1-draft.dr01 | edital | concorrência / eletrônica / BLL |
| 9 | `EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV` | 1.0.1-draft.dr01 | edital | concorrência / eletrônica / compras-gov |
| 10 | `EDITAL_CONCORRENCIA_PRESENCIAL` | 1.0.1-draft.dr01 | edital | concorrência / presencial |
| 11 | `CT_CONTRATO_AQUISICAO_BENS` | 1.0.0-draft | contrato | natureza: bens |
| 12 | `CT_CONTRATO_OBRAS_ENGENHARIA` | 1.0.0-draft | contrato | natureza: obras-engenharia |
| 13 | `CT_CONTRATO_PRESTACAO_SERVICOS` | 1.0.0-draft | contrato | natureza: serviços |
| 14 | `PJ_PARECER_JURIDICO_CONTRATACOES` | 1.0.0-draft | parecer | — |
| 15 | `TA_TERMO_ADITIVO` | 1.0.0-draft | aditivo | — |
| 16 | `AP_TERMO_APOSTILAMENTO` | 1.0.0-draft | apostilamento | — |
| 17 | `EX_TERMO_EXTINCAO_CONTRATUAL` | 1.0.0-draft | extincao | — |

**Pendência comum a todos:** são candidatos (`candidate: true`) e não têm decisão de distribuição da plataforma. Esta matriz **não** avalia a
qualidade jurídica do conteúdo de cada um. Isso cabe à revisão própria antes de qualquer inclusão.

**Observação de escopo (comprovada no smoke MO-03):** o escopo vazio não funciona como curinga. Um contrato vinculado por natureza não resolve
um pedido de contrato sem natureza. Pacotes sem escopo declarado (PB e #14–17) vinculam só no escopo vazio do tipo. **TR (lote 1, D3):** o vínculo de escopo vazio atende qualquer natureza; por isso o pacote carrega a regra governada `R_TR_BENS_SERVICOS_NAO_APLICA_A_OBRA` (natureza governada «obra» não compõe o TR de bens e serviços; comprovado no smoke BD-4).

## 3. Excluídos de promoção por decisão do mandato

| Pacote | Motivo |
|---|---|
| `CD_INSTRUCAO_CONTRATACAO_DIRETA` 1.0.0-draft.dr01 (CD DR01 rev1) | Fora de promoção |
| `CD_INSTRUCAO_CONTRATACAO_DIRETA` 1.0.0-draft.dr01.cdp1 (CD-PROG-01) | Fora de promoção; a rev2 registrada pelo Owner na org3 permanece **DRAFT** |
| `EDITAL_PREGAO_ELETRONICO_BLL` 1.0.2-draft / 1.0.2-draft.dr01 | Fora de promoção; segue só pelo pino de registro técnico de candidatas |
| `RP_ATA_REGISTRO_PRECOS` (ARP) | Fora de promoção |

## 4. Ato futuro para incluir um pacote (quando o Owner deliberar)

1. Decisão da plataforma registrada (revisão do conteúdo, alcance e versão exata). Não é ato de prefeitura.
2. Acrescentar o pino exato em `PLATFORM_DISTRIBUTION_PINS`, com recálculo de sha da fonte, hash semântico e sha canônico do catálogo, o campo `basis` e `releasesCandidate: true` (a condição `candidate` é liberada no registro de pacotes só quando a identidade exata casa com o pino).
3. A rota técnica de registro de CANDIDATA (allowlist `cand-reg-allowlist/1`) deixa de valer para a versão liberada: a adoção usa o fluxo normal.
4. PR para `staging` com os testes de elegibilidade atualizados (o teste unitário trava a lista vigente) e smoke de adoção do pacote com os pinos reais (ver `model-distribution-batch-01-mysql-smoke`).
5. Nenhuma outra mudança de código é necessária: o onboarding e a adoção coordenada passam a oferecer o pacote automaticamente.
