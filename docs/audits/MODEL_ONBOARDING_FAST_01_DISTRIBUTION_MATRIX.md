# MODEL-ONBOARDING-FAST-01 — Matriz enxuta de distribuição (para deliberação futura do Owner)

> **Natureza:** documento informativo. **Nenhum pacote foi promovido** nesta missão. A elegibilidade vigente é a do código
> (`server/domain/institutionalTemplates/distributionEligibility.ts`, versão `platform-distribution/1`).
> Distribuir um pacote **≠** aprová-lo juridicamente **≠** ato de qualquer prefeitura.

## 1. Elegibilidade vigente (fail-closed)

| Pacote | Versão | Tipo | Escopo | Distribuído? | Base |
|---|---|---|---|---|---|
| `EDITAL_PREGAO_ELETRONICO_BLL` | 1.0.1-draft | edital | pregão / eletrônica / BLL | **SIM** (único) | Já era distribuído antes desta missão. Pino exato: sha da fonte `6795b2ab…`, hash semântico `e62297e1…`, catálogo `edital-pregao-eletronico-bll/1.0.1-draft.c2` (`793c0281…`) |

Regras do código: candidato nunca é distribuível, mesmo se listado; qualquer divergência de pino (fonte, hash semântico recalculado, catálogo,
versão) retira o pacote; pino ou pacote duplicado faz a carga falhar. Catálogo, presets de registro, plano de adoção, preparação em lote,
adoção coordenada e derivação por pacote vigente leem **todos** a mesma fonte (`distributablePackages()`).

## 2. Pacotes potenciais — 17 (hoje NÃO distribuídos)

| # | Pacote (modelKey) | Versão candidata mais recente no repositório | Tipo | Escopo declarado |
|---|---|---|---|---|
| 1 | `DFD_FORMALIZACAO_DEMANDA` | 1.0.0-draft | dfd | — (não declarado) |
| 2 | `ETP_ESTUDO_TECNICO_PRELIMINAR` | 1.0.0-draft | etp | — |
| 3 | `PP_PESQUISA_PRECOS` | 1.0.0-draft.dr01 | pesquisa_precos | — |
| 4 | `TR_TERMO_REFERENCIA_BENS_SERVICOS` | 1.0.0-draft.dr01 | tr | — |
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
um pedido de contrato sem natureza. Pacotes sem escopo declarado (#1–5, #14–17) vinculam só no escopo vazio do tipo.

## 3. Excluídos de promoção por decisão do mandato

| Pacote | Motivo |
|---|---|
| `CD_INSTRUCAO_CONTRATACAO_DIRETA` 1.0.0-draft.dr01 (CD DR01 rev1) | Fora de promoção |
| `CD_INSTRUCAO_CONTRATACAO_DIRETA` 1.0.0-draft.dr01.cdp1 (CD-PROG-01) | Fora de promoção; a rev2 registrada pelo Owner na org3 permanece **DRAFT** |
| `EDITAL_PREGAO_ELETRONICO_BLL` 1.0.2-draft / 1.0.2-draft.dr01 | Fora de promoção; segue só pelo pino de registro técnico de candidatas |
| `RP_ATA_REGISTRO_PRECOS` (ARP) | Fora de promoção |

## 4. Ato futuro para incluir um pacote (quando o Owner deliberar)

1. Decisão da plataforma registrada (revisão do conteúdo, alcance e versão exata). Não é ato de prefeitura.
2. Marcar a versão como não candidata no registro de pacotes.
3. Acrescentar o pino exato em `PLATFORM_DISTRIBUTION_PINS`, com recálculo de sha da fonte, hash semântico e sha canônico do catálogo, e o campo `basis`.
4. PR para `staging` com os testes de elegibilidade atualizados (o teste unitário trava a lista vigente) e smoke de adoção do pacote.
5. Nenhuma outra mudança de código é necessária: o onboarding e a adoção coordenada passam a oferecer o pacote automaticamente.
