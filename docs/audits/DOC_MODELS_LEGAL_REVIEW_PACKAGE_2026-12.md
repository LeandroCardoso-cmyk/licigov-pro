# DOC-MODELS — Pacote técnico de revisão jurídico-documental dos 20 modelos (OPERATIONAL-CLOSURE-01, 14/12/2026)

> **Natureza deste documento:** material técnico preparado pela plataforma para **apoiar** a revisão jurídica humana. Não é parecer,
> não é aprovação e não declara conferência. Toda evidência automatizada aqui citada é `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.
> Nenhum texto bruto das fontes foi copiado (as fontes contêm dados institucionais reais e **não** são versionadas): este pacote traz só
> identidade, hashes, contagens, localização das marcações e decisões estruturais. Reconciliação: [`DOC_MODELS_RECONCILIATION_2026-12.md`](DOC_MODELS_RECONCILIATION_2026-12.md) §14.

## 1. As 7 etapas — nunca confundir

| # | Etapa | Quem age | Estado nos 20 modelos | O que esta missão fez |
|---|---|---|---|---|
| 1 | **Curadoria técnica** (compilação com gate de paridade, catálogo, regras, sanitização) | plataforma | concluída (pacotes candidatos) | correções versionadas (`.c3`) em 7 catálogos |
| 2 | **Revisão assistida** (material técnico, pendências localizadas, artefatos sintéticos) | plataforma | **este pacote** | preparada |
| 3 | **Revisão jurídica humana** do texto-fonte e das escolhas de fonte | profissional jurídico real | PENDENTE em todos | nenhuma ação (ato humano) |
| 4 | **Promoção** do candidato a modelo de catálogo | plataforma, após a etapa 3 | nenhum promovido (BLL 1.0.2 segue candidata) | nenhuma |
| 5 | **Adoção** pelo órgão (cópia governada do catálogo para o tenant) | órgão | só a BLL 1.0.1 tem adoção histórica (org **sintética** 3); os 19 candidatos não são adotáveis | nenhuma |
| 6 | **Aprovação / publicação / binding** pelo órgão | autoridade do órgão | nenhum binding real criado | nenhuma |
| 7 | **Emissão** de documento oficial em processo real | servidor do órgão no fluxo documental | nenhuma emissão real; a HOM-20 **não** comprovou emissão oficial do Edital v4 | nenhuma |

Publicar um template no catálogo interno **não** é publicar documento oficial; composição em banco descartável **não** é disponibilidade
institucional; PASS de exportação **não** é inspeção individual de cada artefato.

## 2. Ata de registro de preços — questão objetiva para a revisão jurídica

- **Código preservado:** `SRP_WITHOUT_ATA_LOCAL_PRACTICE` (`LEGAL_REVIEW_BLOCKED_KINDS.ata_rp`; vínculo recusado com `BLOCKED_FOR_LEGAL_REVIEW`).
- **Natureza do bloqueio:** é um **limite deliberado da plataforma** (fail-closed) motivado por uma **prática institucional declarada na fonte**
  (no SRP, o contrato é firmado em lugar da ata). **Não** é decisão institucional registrada no sistema — nenhum ato de órgão foi
  registrado nem simulado. Só a revisão jurídica humana, seguida de decisão da autoridade do próprio órgão, pode levantá-lo.
- **Pergunta objetiva:** *"No Sistema de Registro de Preços do órgão, a formalização deve ocorrer por Ata de Registro de Preços (arts. 82 a
  86 da Lei 14.133/2021), com o contrato derivado da ata, ou a prática local de firmar contrato diretamente, sem ata, é juridicamente
  admissível? Se a Ata for exigível: (a) a ata pode decorrer de contratação direta (art. 82, § 6º)? (b) admite-se adesão por órgão não
  participante e com qual prazo para efetivação? (c) qual o marco inicial e o prazo para assinatura da ata?"*
- **Efeito de cada resposta:** "Ata exigível" ⇒ revisão do texto do pacote (decisões `decisao.origemAta`, `decisao.adesaoAta`,
  `srp.prazoEfetivacaoAdesao`) e só então promoção; "prática sem ata admissível" ⇒ o pacote permanece fora do catálogo e o SRP segue pelo
  contrato. Em nenhum caso a plataforma escolhe.

## 3. Como ler as pendências

- **Na fonte:** contagem das marcações `LEGAL_REVIEW_REQUIRED`, `PARTIALLY_VERIFIED` e `HUMAN_DECISION_REQUIRED` no modelo-mestre, com o
  local (número da seção/cláusula; `Lnnn` = linha da fonte identificada pelo SHA-256 quando a seção não tem número).
- **No catálogo:** variáveis cuja descrição carrega a marcação — são campos que exigem decisão humana ou revisão antes de qualquer uso real.
- **Remissões ambíguas** (17.1.8, 9.1.1, 14.1) **não** foram corrigidas automaticamente: vão a este material (nada de pós-processador destrutivo).

## 4. Artefatos sintéticos para leitura humana

Ver §5 (tabela com hashes). Dados 100% sintéticos, gerados em MySQL descartável pelo exportador exato (o mesmo da produção), com a marca
"MINUTA — NÃO EMITIDA OFICIALMENTE".

## 5. Artefatos sintéticos (SHA-256 do pacote ZIP)

Gerados em 14/12/2026 pelo smoke `doc-models-candidates-mysql-smoke` com `DOC_MODELS_ARTIFACT_DIR` (fora do repositório; entregues à parte
como `doc-models-artefatos-sinteticos-2026-12-14.zip`). Cada pacote: DOCX + PDF + `manifest.json` + `LEIA-ME.txt` (o do Edital inclui o TR oficial
citado e o consolidado). Verificação automática do texto do DOCX: nenhum `{{`, nenhuma nota de sistema, nenhuma referência institucional real.
`[REVISAR]` = lacuna explícita da minuta progressiva (dado pendente na origem; a emissão segue bloqueada até resolvê-la). Inspeção visual do
agente (DFD e instrução da Direta) **não** substitui leitura humana.

| Macrogrupo / artefato | SHA-256 (ZIP) | Bytes | Marcadores `[REVISAR]` no DOCX |
|---|---|---|---|
| `A-licitacao/01-dfd` | `fff9b7bb19beb473e3c08b0ed47225da333c9a45959c838d2a1c48ec15d72c0b` | 16073 | 0 |
| `A-licitacao/01b-pesquisa-precos` | `495382aed9433b28ecd6a8d7c45c87a855c883654f13e9d4cedb68c174b76896` | 22329 | 0 |
| `A-licitacao/02-etp` | `bac7c6d2b05f438d032edcacaf379b02ef5b1501d21f493e5c09380530cb09ea` | 25037 | 0 |
| `A-licitacao/03-tr` | `70e6477ecd04358a63beb9b10163506914c0845bc031993e442b35cdf6f6b19a` | 25286 | 0 |
| `A-licitacao/03b-projeto-basico` | `0f072f3b0b673f6fc4b793d465d6846071c229ac6e52dfec08757e6d2dd448d7` | 29629 | 0 |
| `A-licitacao/04-edital-pregao-eletronico-comprasgov` | `25067ee2ea6c6522c56a59f32f8ffc5b5ae366d27828b4d09c6231f158a72c77` | 287449 | 3 |
| `B-direta/instrucao-contratacao-direta` | `e3d0ec689fb17499489d77f57a4a2ffd0249a65ce73c4d4db06237ca55896470` | 21777 | 2 |
| `C-contratos/contrato-aquisicao-bens` | `8792e356c3b59e9e63d504d83c52f3938f383d0167ce6e9cc101b317a4621bb2` | 51326 | 13 |
| `C-contratos/contrato-obras-engenharia` | `458d096c441c9f28b1c4710f720e40a15d0f79bc1bda4805e7461893295bd2a4` | 56446 | 13 |
| `C-contratos/contrato-prestacao-servicos` | `ce2ffd90bdc720a8952e5bfff61a682738ed3c70bade8bb0400c3e11cc90e4d1` | 50216 | 13 |
| `C-contratos/multiplos-contratos-1` | `a951e708fe6b295df6a59a87e765999604544f6fff3e8273b084a4189d482f17` | 49298 | 15 |
| `C-contratos/multiplos-contratos-2` | `fc502451ec5d5ed38462d91622977273beae6f6a042da8e973aaf2d794f0f6f8` | 49268 | 15 |
| `C-contratos/termo-aditivo` | `04b63c3c7c1454c89dfc966b71b34b8af412d6e608d1fa31654413d42e315279` | 16189 | 6 |
| `C-contratos/termo-apostilamento` | `6f95af9362c8348cb10e247cc1a4e62aa62258f1f73cb14b399dbc59042a8098` | 12952 | 1 |
| `C-contratos/termo-extincao-contratual` | `4413d459226da83d557c9ea8bafe14e91ac99b7f31bfbe2ed9d7d3c537ac5558` | 17149 | 1 |
| `D-parecer/parecer-juridico` | `c0c293243b3e54d4a1b418d4f40f4cf24be85b46a05fdb3a7d3735b628fc178f` | 19596 | 0 |

## 6. Ficha por modelo

### F.1 — EDITAL_PREGAO_ELETRONICO_BLL · `1.0.1-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `edital-pregao-eletronico-bll`; tipo do motor `edital` |
| Fonte | SHA-256 `6795b2abc858…` (não versionada); estado declarado na fonte: `FROZEN_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `edital-pregao-eletronico-bll/1.0.1-draft.c2`; AST `e62297e16e4d…`; mapeamento `731559a54c8e…`; 185 variáveis (86 obrigatórias, 54 condicionais `requiredWhen`); 13 regras governadas |
| Fontes de dados | BUDGET 2, CERTAME_CONFIG 17, IDENTITY 18, ITEMS 7, LIFECYCLE 7, NORMATIVE 4, POLICY 28, PROCESS 43, RESULT 14, TR 45 |
| Transformações (esta rodada) | nenhuma (vigente 1.0.1 e candidata 1.0.2 intactas) |
| Pendências jurídicas na fonte | fonte congelada (`FROZEN_FOR_LEGAL_REVIEW`); ver §3 da reconciliação |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 0 variável(is); LEGAL_REVIEW_REQUIRED em 0 |
| Decisões condicionais (controle) | 35: `controle.dataDivulgacaoPrevista`, `controle.orcamentoSigilosoSimNao`, `controle.utilizaSrp`, `decisao.aceitaRegistroCadastral`, `decisao.adesaoAta`, `decisao.anexosAdicionais`, `decisao.beneficioAfastado`, `decisao.consorcio`… |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 86 campos obrigatórios + 54 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | histórico da HOM-20 (não regerado; sem Edital v5) |
| Limitações | 1.0.2 é candidata não promovida; HOM-20 não comprovou emissão oficial do Edital v4 |
| Elegibilidade | 1.0.1: adoção histórica na org sintética 3 (vigente); 1.0.2: candidata NÃO adotável |

### F.2 — EDITAL_PREGAO_ELETRONICO_COMPRASGOV · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `edital-pregao-eletronico-comprasgov`; tipo do motor `edital` |
| Fonte | SHA-256 `d499a98d6139…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `edital-pregao-eletronico-comprasgov/1.0.0-draft.c2`; AST `4d02bd254f56…`; mapeamento `f92c15480d15…`; 184 variáveis (86 obrigatórias, 54 condicionais `requiredWhen`); 12 regras governadas |
| Fontes de dados | BUDGET 2, CERTAME_CONFIG 15, IDENTITY 18, ITEMS 7, LIFECYCLE 7, NORMATIVE 5, POLICY 27, PROCESS 44, RESULT 14, TR 45 |
| Transformações (esta rodada) | nenhuma no pacote |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 25 (ANEXO I, ANEXO III, 1, 2, 4, 7, 9, 11, 12, 15…); PARTIALLY_VERIFIED 1 (7); HUMAN_DECISION_REQUIRED 20 (ANEXO IV, 1, 2, 4, 5, 6, 7, 8, 9, 14…) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 1 variável(is): `processo.uasgCodigo`; LEGAL_REVIEW_REQUIRED em 0 |
| Decisões condicionais (controle) | 34: `controle.dataDivulgacaoPrevista`, `controle.orcamentoSigilosoSimNao`, `controle.utilizaSrp`, `decisao.aceitaRegistroCadastral`, `decisao.adesaoAta`, `decisao.anexosAdicionais`, `decisao.beneficioAfastado`, `decisao.consorcio`… |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 86 campos obrigatórios + 54 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `A-licitacao/04-edital-pregao-eletronico-comprasgov` (ZIP DOCX+PDF) |
| Limitações | remissão condicional 17.1.8 (ambígua → revisão) |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.3 — EDITAL_PREGAO_PRESENCIAL · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `edital-pregao-presencial`; tipo do motor `edital` |
| Fonte | SHA-256 `dcbf42bdb8d6…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `edital-pregao-presencial/1.0.0-draft.c2`; AST `5250d692ae11…`; mapeamento `ad75b9a35c29…`; 181 variáveis (83 obrigatórias, 53 condicionais `requiredWhen`); 12 regras governadas |
| Fontes de dados | BUDGET 2, CERTAME_CONFIG 12, IDENTITY 18, ITEMS 7, LIFECYCLE 7, NORMATIVE 3, POLICY 29, PROCESS 44, RESULT 14, TR 45 |
| Transformações (esta rodada) | nenhuma no pacote |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 33 (ANEXO I, ANEXO III, 1, 2, 4, 7, 8, 9, 10, 11…); PARTIALLY_VERIFIED 7 (2, 7, 8, 9, 11, 17); HUMAN_DECISION_REQUIRED 25 (ANEXO IV, 1, 2, 4, 5, 6, 7, 9, 10, 11…) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 2 variável(is): `decisao.protocoloAntecipado`, `processo.justificativaFormaPresencial`; LEGAL_REVIEW_REQUIRED em 1: `instituicao.canalRecursos` |
| Decisões condicionais (controle) | 35: `controle.dataDivulgacaoPrevista`, `controle.orcamentoSigilosoSimNao`, `controle.utilizaSrp`, `decisao.aceitaRegistroCadastral`, `decisao.adesaoAta`, `decisao.anexosAdicionais`, `decisao.beneficioAfastado`, `decisao.consorcio`… |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 83 campos obrigatórios + 53 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | composto no smoke (sem pacote exportado nesta rodada; mesmo exportador do Compras.gov) |
| Limitações | remissão 9.1.1 (ambígua → revisão) |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.4 — EDITAL_CONCORRENCIA_ELETRONICA_BLL · `1.0.1-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `edital-concorrencia-eletronica-bll`; tipo do motor `edital` |
| Fonte | SHA-256 `bf24b8f013fb…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `edital-concorrencia-eletronica-bll/1.0.1-draft.c2`; AST `9788e81b4ec6…`; mapeamento `3c666b93a344…`; 196 variáveis (81 obrigatórias, 62 condicionais `requiredWhen`); 18 regras governadas |
| Fontes de dados | BUDGET 2, CERTAME_CONFIG 18, IDENTITY 20, ITEMS 7, LIFECYCLE 7, NORMATIVE 4, POLICY 29, PROCESS 49, RESULT 14, TR 46 |
| Transformações (esta rodada) | nenhuma no pacote |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 28 (ANEXO I, ANEXO III, 1, 2, 4, 7, 9, 11, 12, 14…); PARTIALLY_VERIFIED 9 (1, 3, 7, 9, 14, 15, 17, 24, L51); HUMAN_DECISION_REQUIRED 23 (ANEXO IV, 1, 4, 5, 6, 7, 9, 10, 14, 15…) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 2 variável(is): `contratacao.regimeExecucao`, `julgamento.prazoEmpateFicto`; LEGAL_REVIEW_REQUIRED em 1: `julgamento.prazoEmpateFicto` |
| Decisões condicionais (controle) | 38: `controle.dataDivulgacaoPrevista`, `controle.documentoDefinicaoObjeto`, `controle.orcamentoSigilosoSimNao`, `controle.utilizaSrp`, `decisao.aceitaRegistroCadastral`, `decisao.adesaoAta`, `decisao.anexosAdicionais`, `decisao.beneficioAfastado`… |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 81 campos obrigatórios + 62 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | composto no smoke (sem pacote exportado nesta rodada; mesmo exportador do Compras.gov) |
| Limitações | 14.1 com inversão de fases (ambígua → revisão); recusa bem comum por regra legal |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.5 — EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV · `1.0.1-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `edital-concorrencia-eletronica-comprasgov`; tipo do motor `edital` |
| Fonte | SHA-256 `41ea00abba4f…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `edital-concorrencia-eletronica-comprasgov/1.0.1-draft.c2`; AST `6ce2613cc066…`; mapeamento `5e4239040847…`; 195 variáveis (82 obrigatórias, 61 condicionais `requiredWhen`); 18 regras governadas |
| Fontes de dados | BUDGET 2, CERTAME_CONFIG 16, IDENTITY 20, ITEMS 7, LIFECYCLE 7, NORMATIVE 5, POLICY 28, PROCESS 50, RESULT 14, TR 46 |
| Transformações (esta rodada) | nenhuma no pacote |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 30 (ANEXO I, ANEXO III, 1, 2, 4, 7, 9, 11, 12, 14…); PARTIALLY_VERIFIED 8 (1, 3, 7, 9, 14, 17, 24, L53); HUMAN_DECISION_REQUIRED 23 (ANEXO IV, 1, 2, 4, 5, 6, 7, 8, 9, 14…) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 3 variável(is): `contratacao.regimeExecucao`, `julgamento.prazoEmpateFicto`, `processo.uasgCodigo`; LEGAL_REVIEW_REQUIRED em 1: `julgamento.prazoEmpateFicto` |
| Decisões condicionais (controle) | 37: `controle.dataDivulgacaoPrevista`, `controle.documentoDefinicaoObjeto`, `controle.orcamentoSigilosoSimNao`, `controle.utilizaSrp`, `decisao.aceitaRegistroCadastral`, `decisao.adesaoAta`, `decisao.anexosAdicionais`, `decisao.beneficioAfastado`… |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 82 campos obrigatórios + 61 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | composto no smoke (sem pacote exportado nesta rodada; mesmo exportador do Compras.gov) |
| Limitações | 14.1 com inversão de fases (ambígua → revisão) |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.6 — EDITAL_CONCORRENCIA_PRESENCIAL · `1.0.1-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `edital-concorrencia-presencial`; tipo do motor `edital` |
| Fonte | SHA-256 `b44d17090297…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `edital-concorrencia-presencial/1.0.1-draft.c2`; AST `579fbfbb117f…`; mapeamento `b2de598f2caa…`; 193 variáveis (81 obrigatórias, 59 condicionais `requiredWhen`); 20 regras governadas |
| Fontes de dados | BUDGET 2, CERTAME_CONFIG 12, IDENTITY 21, ITEMS 7, LIFECYCLE 7, NORMATIVE 3, POLICY 29, PROCESS 52, RESULT 14, TR 46 |
| Transformações (esta rodada) | nenhuma no pacote |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 39 (ANEXO I, ANEXO III, 1, 2, 4, 7, 8, 9, 10, 11…); PARTIALLY_VERIFIED 15 (1, 2, 3, 7, 8, 9, 11, 14, 15, 17…); HUMAN_DECISION_REQUIRED 27 (ANEXO IV, 1, 2, 4, 5, 6, 7, 9, 10, 11…) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 6 variável(is): `contratacao.regimeExecucao`, `decisao.protocoloAntecipado`, `habilitacao.prazoRetiradaEnvelopes`, `instituicao.canalRecursos`, `julgamento.prazoEmpateFicto`, `processo.justificativaFormaPresencial`; LEGAL_REVIEW_REQUIRED em 1: `julgamento.prazoEmpateFicto` |
| Decisões condicionais (controle) | 39: `controle.dataDivulgacaoPrevista`, `controle.documentoDefinicaoObjeto`, `controle.orcamentoSigilosoSimNao`, `controle.utilizaSrp`, `decisao.aceitaRegistroCadastral`, `decisao.adesaoAta`, `decisao.anexosAdicionais`, `decisao.beneficioAfastado`… |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 81 campos obrigatórios + 59 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | composto no smoke (sem pacote exportado nesta rodada; mesmo exportador do Compras.gov) |
| Limitações | — |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.7 — DFD_FORMALIZACAO_DEMANDA · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `dfd`; tipo do motor `dfd` |
| Fonte | SHA-256 `b59bde0bb503…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `dfd/1.0.0-draft.c3`; AST `f24d5710697a…`; mapeamento `7afde1ea9d9b…`; 35 variáveis (22 obrigatórias, 6 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | IDENTITY 2, LIFECYCLE 2, NORMATIVE 2, PROCESS 29 |
| Transformações (esta rodada) | catálogo `.c3`: titular da unidade requisitante opcional com guarda de presença (sem assinatura duplicada); AST recompilada (hash novo) |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 1 (6); PARTIALLY_VERIFIED 3 (1, 9); HUMAN_DECISION_REQUIRED 3 (5, 7, 9) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 1 variável(is): `dfd.alinhamentoPlanejamento`; LEGAL_REVIEW_REQUIRED em 0 |
| Decisões condicionais (controle) | 4: `decisao.dfdContratacoesVinculadas`, `decisao.dfdEstimativaValor`, `decisao.regulamentoMunicipalVerificado`, `decisao.situacaoPca` |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 22 campos obrigatórios + 6 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `A-licitacao/01-dfd` |
| Limitações | — |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.8 — ETP_ESTUDO_TECNICO_PRELIMINAR · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `etp`; tipo do motor `etp` |
| Fonte | SHA-256 `b016aaefe528…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `etp/1.0.0-draft.c3`; AST `2761bb89eacf…`; mapeamento `c41eec53cfca…`; 92 variáveis (37 obrigatórias, 42 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | BUDGET 2, IDENTITY 2, ITEMS 2, LIFECYCLE 3, NORMATIVE 2, PRICE_RESEARCH 1, PROCESS 79, TR 1 |
| Transformações (esta rodada) | catálogo `.c3` (versão); a citação da Pesquisa mantém o título, porque o texto diz só "no documento" (auditoria) |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 5 (3, 5, 8, 14, 15); PARTIALLY_VERIFIED 10 (3, 5, 6, 8, 15, L40, L335); HUMAN_DECISION_REQUIRED 4 (3, 14, 15, L33) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 7 variável(is): `decisao.contratacaoDireta`, `decisao.etpParcelamento`, `decisao.indicacaoMarca`, `dfd.alinhamentoPlanejamento`, `etp.atoDesignacaoEquipe`, `etp.justificativaArt49Lc123`; LEGAL_REVIEW_REQUIRED em 7: `decisao.etpLevantamentoMercado`, `decisao.indicacaoMarca`, `etp.decisaoArt18Par3`, `etp.justificativaIndicacaoMarca`, `etp.justificativaLevantamentoNaoAplicavel`, `etp.justificativaResultadosNaoAplicavel` |
| Decisões condicionais (controle) | 21: `controle.orcamentoSigilosoSimNao`, `controle.utilizaSrp`, `decisao.beneficioAfastado`, `decisao.bensConsumo`, `decisao.contratacaoDireta`, `decisao.dfdContratacoesVinculadas`, `decisao.etpCompraOuLocacao`, `decisao.etpConclusao`… |
| Remissões / citações | citação de documento oficial: `pesquisaPrecos.referencia`→PESQUISA (título + versão); remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 37 campos obrigatórios + 42 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `A-licitacao/02-etp` |
| Limitações | — |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.9 — TR_TERMO_REFERENCIA_BENS_SERVICOS · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `tr-bens-servicos`; tipo do motor `tr` |
| Fonte | SHA-256 `bd1d8b62210f…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `tr-bens-servicos/1.0.0-draft.c3`; AST `65a6fa831265…`; mapeamento `2c3d0a3c3ee8…`; 120 variáveis (58 obrigatórias, 42 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | BUDGET 2, ETP 1, IDENTITY 4, ITEMS 2, LIFECYCLE 2, POLICY 2, PRICE_RESEARCH 1, PROCESS 46, TR 60 |
| Transformações (esta rodada) | catálogo `.c3`: citação versionada do ETP (o texto já nomeia o documento); Pesquisa mantém o título |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 5 (2, 7, 8); PARTIALLY_VERIFIED 18 (1, 2, 3, 4, 5, 6, 7, 8, 9, 10); HUMAN_DECISION_REQUIRED 3 (5, 7, 11) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 0 variável(is); LEGAL_REVIEW_REQUIRED em 3: `decisao.fundamentacaoEtp`, `decisao.remuneracaoVariavel`, `tr.justificativaAusenciaEtp` |
| Decisões condicionais (controle) | 23: `controle.etpResultadosPretendidos`, `controle.orcamentoSigilosoSimNao`, `controle.utilizaSrp`, `decisao.beneficioAfastado`, `decisao.consorcio`, `decisao.declaracaoEspecificaObjeto`, `decisao.exigeAmostra`, `decisao.exigeBalanco`… |
| Remissões / citações | citação de documento oficial: `etp.referencia`→ETP (versão + hash), `pesquisaPrecos.referencia`→PESQUISA (título + versão); remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 58 campos obrigatórios + 42 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `A-licitacao/03-tr` |
| Limitações | — |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.10 — PP_PESQUISA_PRECOS · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `pesquisa-precos`; tipo do motor `pesquisa_precos` |
| Fonte | SHA-256 `7d413dd7fd56…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `pesquisa-precos/1.0.0-draft.c3`; AST `ccb35851bf8a…`; mapeamento `291c7fc486fc…`; 54 variáveis (29 obrigatórias, 17 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | BUDGET 2, IDENTITY 2, ITEMS 1, LIFECYCLE 3, NORMATIVE 4, POLICY 1, PRICE_RESEARCH 2, PROCESS 39 |
| Transformações (esta rodada) | catálogo `.c3`: citação versionada |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 4 (2, 5, 7); PARTIALLY_VERIFIED 3 (2, 8, L39); HUMAN_DECISION_REQUIRED 4 (2, 5, 7) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 4 variável(is): `decisao.contratacaoDireta`, `pesquisaPrecos.justificativaMenosDeTresPrecos`, `politica.criteriosAnaliseCriticaPrecos`, `processo.fundamentoContratacaoDireta`; LEGAL_REVIEW_REQUIRED em 4: `decisao.ppPrecoContratacaoDireta`, `decisao.recursosUniao`, `pesquisaPrecos.normaFederalAplicavel`, `politica.criteriosAnaliseCriticaPrecos` |
| Decisões condicionais (controle) | 11: `controle.dataDivulgacaoPrevista`, `controle.orcamentoSigilosoSimNao`, `decisao.contratacaoDireta`, `decisao.ppAtualizacaoPrecos`, `decisao.ppInsumosEngenharia`, `decisao.ppPesquisaDireta`, `decisao.ppPrecoContratacaoDireta`, `decisao.ppPrecosSuficientes`… |
| Remissões / citações | citação de documento oficial: `pesquisaPrecos.referencia`→PESQUISA (versão + hash); remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 29 campos obrigatórios + 17 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `A-licitacao/01b-pesquisa-precos` |
| Limitações | — |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.11 — PB_PROJETO_BASICO_ENGENHARIA · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `projeto-basico`; tipo do motor `projeto_basico` |
| Fonte | SHA-256 `db6413af5702…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `projeto-basico/1.0.0-draft.c3`; AST `e975453883fb…`; mapeamento `2a6b18b7ed60…`; 96 variáveis (67 obrigatórias, 18 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | BUDGET 2, ETP 1, IDENTITY 4, ITEMS 1, LIFECYCLE 2, NORMATIVE 2, POLICY 1, PROCESS 46, TR 37 |
| Transformações (esta rodada) | catálogo `.c3`: citação versionada do ETP |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 2 (10, L49); PARTIALLY_VERIFIED 9 (3, 5, 6, 7, 8, 11, L49); HUMAN_DECISION_REQUIRED 3 (10, 13, L49) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 1 variável(is): `decisao.projetoExecutivoPosterior`; LEGAL_REVIEW_REQUIRED em 1: `decisao.projetoExecutivoPosterior` |
| Decisões condicionais (controle) | 12: `controle.orcamentoSigilosoSimNao`, `decisao.consorcio`, `decisao.exigeBalanco`, `decisao.exigeGarantiaContratual`, `decisao.indicacaoMarca`, `decisao.levantamentos`, `decisao.matrizDeRiscos`, `decisao.pastaTecnica`… |
| Remissões / citações | citação de documento oficial: `etp.referencia`→ETP (versão + hash); remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 67 campos obrigatórios + 18 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `A-licitacao/03b-projeto-basico` |
| Limitações | dados de engenharia são campos governados (sem fonte de engenharia própria) |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.12 — CD_INSTRUCAO_CONTRATACAO_DIRETA · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `contratacao-direta`; tipo do motor `contr_direta → instrucao_direta` |
| Fonte | SHA-256 `873fab069548…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `contratacao-direta/1.0.0-draft.c3`; AST `8ba77b4635e6…`; mapeamento `acd827b142f5…`; 84 variáveis (32 obrigatórias, 45 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | BUDGET 2, ETP 1, IDENTITY 6, LEGAL_OPINION 3, LIFECYCLE 3, NORMATIVE 5, POLICY 1, PRICE_RESEARCH 1, PROCESS 60, TR 2 |
| Transformações (esta rodada) | catálogo `.c3`: citação versionada de ETP e Pesquisa; documento de definição do objeto (TR) mantém o título; parecer passou a fonte CONDICIONAL no motor (sem exigência estática) |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 5 (1, 2, 5, 6, 9); PARTIALLY_VERIFIED 9 (1, 3, 5, 6, 9, 10, 11, L42); HUMAN_DECISION_REQUIRED 4 (5, 6, 7, 9) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 5 variável(is): `cd.fatoEmergencial`, `cd.hipoteseHabilitacaoSimplificada`, `cd.justificativaPrecoAcimaEstimado`, `cd.justificativaSemAviso`, `decisao.habilitacaoSimplificada`; LEGAL_REVIEW_REQUIRED em 3: `cd.demonstracaoRequisitos`, `cd.justificativaSemEtp`, `decisao.etpElaborado` |
| Decisões condicionais (controle) | 10: `decisao.avisoDispensa`, `decisao.empresarioExclusivo`, `decisao.etpElaborado`, `decisao.habilitacaoSimplificada`, `decisao.hipoteseContratacaoDireta`, `decisao.instrumentoContratual`, `decisao.parecerJuridico`, `decisao.parecerTecnico`… |
| Remissões / citações | citação de documento oficial: `etp.referencia`→ETP (versão + hash), `pesquisaPrecos.referencia`→PESQUISA (versão + hash), `referencia.documentoDefinicaoObjeto`→TR (título + versão); remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 32 campos obrigatórios + 45 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `B-direta/instrucao-contratacao-direta` |
| Limitações | `referencia.documentoDefinicaoObjeto` cita sempre o TR; citar o Projeto Básico exige variante do catálogo (o motor já aceita `PROJETO_BASICO`) |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.13 — CT_CONTRATO_AQUISICAO_BENS · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `contrato-aquisicao-bens`; tipo do motor `contrato` |
| Fonte | SHA-256 `a1742487ef54…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `contrato-aquisicao-bens/1.0.0-draft.c2`; AST `8d8862a553a2…`; mapeamento `6f297a5dd885…`; 88 variáveis (54 obrigatórias, 21 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | BUDGET 1, CONTRACT 15, IDENTITY 8, LIFECYCLE 1, NORMATIVE 2, POLICY 13, PROCESS 20, TR 28 |
| Transformações (esta rodada) | sem mudança de pacote; motor: identidade por sujeito (vários contratos por processo) |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 5 (CLÁUSULA DÉCIMA, CLÁUSULA SÉTIMA, CLÁUSULA NONA, CLÁUSULA VIGÉSIMA); PARTIALLY_VERIFIED 18 (CLÁUSULA SÉTIMA, CLÁUSULA VIGÉSIMA, CLÁUSULA NONA, CLÁUSULA DÉCIMA, CLÁUSULA QUINTA, CLÁUSULA SEXTA, CLÁUSULA QUARTA, CLÁUSULA TERCEIRA, CLÁUSULA OITAVA, L43); HUMAN_DECISION_REQUIRED 1 (CLÁUSULA DÉCIMA) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 2 variável(is): `decisao.assinaturaEletronica`, `sancoes.autoridadeSancaoInidoneidade`; LEGAL_REVIEW_REQUIRED em 1: `decisao.testemunhas` |
| Decisões condicionais (controle) | 14: `controle.utilizaSrp`, `decisao.assinaturaEletronica`, `decisao.assistenciaTecnica`, `decisao.contratoPorEscopo`, `decisao.exigeGarantiaContratual`, `decisao.matrizDeRiscos`, `decisao.origemContratacao`, `decisao.prazoValidadeMinimo`… |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 54 campos obrigatórios + 21 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `C-contratos/contrato-aquisicao-bens` e `C-contratos/multiplos-contratos-1|2` |
| Limitações | coexistência com obras/serviços depende da dimensão natureza (PR separado, migration) |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.14 — CT_CONTRATO_OBRAS_ENGENHARIA · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `contrato-obras-engenharia`; tipo do motor `contrato` |
| Fonte | SHA-256 `0b4e4d61789f…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `contrato-obras-engenharia/1.0.0-draft.c2`; AST `3636e1add4fe…`; mapeamento `d7245d5e4230…`; 90 variáveis (54 obrigatórias, 23 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | BUDGET 1, CONTRACT 18, IDENTITY 8, LIFECYCLE 1, NORMATIVE 2, POLICY 13, PROCESS 23, TR 24 |
| Transformações (esta rodada) | idem (identidade por sujeito) |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 6 (CLÁUSULA DÉCIMA, CLÁUSULA SÉTIMA, CLÁUSULA NONA, CLÁUSULA VIGÉSIMA); PARTIALLY_VERIFIED 19 (CLÁUSULA SÉTIMA, CLÁUSULA VIGÉSIMA, CLÁUSULA NONA, CLÁUSULA DÉCIMA, CLÁUSULA QUINTA, CLÁUSULA SEXTA, CLÁUSULA QUARTA, CLÁUSULA TERCEIRA, CLÁUSULA OITAVA, L44); HUMAN_DECISION_REQUIRED 2 (CLÁUSULA DÉCIMA) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 4 variável(is): `contratacao.prazoGarantiaObra`, `decisao.assinaturaEletronica`, `decisao.garantiaObraSuperior`, `sancoes.autoridadeSancaoInidoneidade`; LEGAL_REVIEW_REQUIRED em 3: `decisao.garantiaSeguroRetomada`, `decisao.projetoExecutivoPosterior`, `decisao.testemunhas` |
| Decisões condicionais (controle) | 14: `controle.utilizaSrp`, `decisao.assinaturaEletronica`, `decisao.exigeAsBuilt`, `decisao.exigeGarantiaContratual`, `decisao.garantiaObraSuperior`, `decisao.garantiaSeguroRetomada`, `decisao.matrizDeRiscos`, `decisao.origemContratacao`… |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 54 campos obrigatórios + 23 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `C-contratos/contrato-obras-engenharia` |
| Limitações | idem; `periodicidadeMedicao` enum × string (P2) |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.15 — CT_CONTRATO_PRESTACAO_SERVICOS · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `contrato-prestacao-servicos`; tipo do motor `contrato` |
| Fonte | SHA-256 `e3b68d4d776a…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `contrato-prestacao-servicos/1.0.0-draft.c2`; AST `2b031a75beaa…`; mapeamento `12004772049b…`; 88 variáveis (53 obrigatórias, 22 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | BUDGET 1, CONTRACT 15, IDENTITY 8, LIFECYCLE 1, NORMATIVE 2, POLICY 14, PROCESS 21, TR 26 |
| Transformações (esta rodada) | idem (identidade por sujeito) |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 6 (CLÁUSULA DÉCIMA, CLÁUSULA SÉTIMA, CLÁUSULA NONA, CLÁUSULA VIGÉSIMA); PARTIALLY_VERIFIED 19 (CLÁUSULA SÉTIMA, CLÁUSULA VIGÉSIMA, CLÁUSULA NONA, CLÁUSULA DÉCIMA, CLÁUSULA QUINTA, CLÁUSULA SEXTA, CLÁUSULA QUARTA, CLÁUSULA TERCEIRA, CLÁUSULA OITAVA, L43); HUMAN_DECISION_REQUIRED 2 (CLÁUSULA DÉCIMA, CLÁUSULA QUARTA) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 4 variável(is): `contratacao.medidasGarantiaTrabalhista`, `decisao.assinaturaEletronica`, `decisao.dedicacaoExclusivaMaoDeObra`, `sancoes.autoridadeSancaoInidoneidade`; LEGAL_REVIEW_REQUIRED em 1: `decisao.testemunhas` |
| Decisões condicionais (controle) | 15: `controle.utilizaSrp`, `decisao.assinaturaEletronica`, `decisao.contratoPorEscopo`, `decisao.dedicacaoExclusivaMaoDeObra`, `decisao.exigeGarantiaContratual`, `decisao.forneceMateriais`, `decisao.matrizDeRiscos`, `decisao.origemContratacao`… |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 53 campos obrigatórios + 22 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `C-contratos/contrato-prestacao-servicos` |
| Limitações | idem |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.16 — TA_TERMO_ADITIVO · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `termo-aditivo`; tipo do motor `aditivo` |
| Fonte | SHA-256 `e4436499fc39…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `termo-aditivo/1.0.0-draft.c2`; AST `8c9ab7ebb6bf…`; mapeamento `05dd8c87fb45…`; 99 variáveis (28 obrigatórias, 50 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | CONTRACT 16, IDENTITY 6, LEGAL_OPINION 1, LIFECYCLE 2, NORMATIVE 2, POLICY 2, PROCESS 70 |
| Transformações (esta rodada) | sem mudança de pacote; motor: rascunho/linhagem por contrato |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 3 (CLÁUSULA —); PARTIALLY_VERIFIED 5 (CLÁUSULA —); HUMAN_DECISION_REQUIRED 0 |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 2 variável(is): `decisao.aditivoReequilibrio`, `decisao.assinaturaEletronica`; LEGAL_REVIEW_REQUIRED em 1: `decisao.aditivoSupressaoAcima25Consensual` |
| Decisões condicionais (controle) | 19: `decisao.aditivoAcrescimoQuantitativo`, `decisao.aditivoAlteracaoFormaPagamento`, `decisao.aditivoAlteracaoQualitativa`, `decisao.aditivoAlteracaoRegimeFornecimento`, `decisao.aditivoAtrasoContratado`, `decisao.aditivoFalhaProjeto`, `decisao.aditivoNovosPrecosUnitarios`, `decisao.aditivoParecerJuridico`… |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 28 campos obrigatórios + 50 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `C-contratos/termo-aditivo` |
| Limitações | parecer em todo aditivo × `addendumRequiresLegalOpinion`; base do art. 125 (revisão jurídica) |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.17 — AP_TERMO_APOSTILAMENTO · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `termo-apostilamento`; tipo do motor `apostilamento` |
| Fonte | SHA-256 `91d04bc39ce9…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `termo-apostilamento/1.0.0-draft.c3`; AST `2eb6b3ae5016…`; mapeamento `bb4ae941b1d0…`; 51 variáveis (15 obrigatórias, 26 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | CONTRACT 9, IDENTITY 4, LIFECYCLE 1, PROCESS 37 |
| Transformações (esta rodada) | catálogo `.c3`: índice de reajuste passa a vir do CONTRATO (`reajuste.indice`), nunca do processo nem da IA |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 2 (L12, L115); PARTIALLY_VERIFIED 6 (L43, L58, L67, L76, L85, L96); HUMAN_DECISION_REQUIRED 1 (L115) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 1 variável(is): `decisao.apostilaCienciaContratado`; LEGAL_REVIEW_REQUIRED em 0 |
| Decisões condicionais (controle) | 7: `decisao.apostilaAlteracaoRazaoSocial`, `decisao.apostilaCienciaContratado`, `decisao.apostilaCompensacaoFinanceira`, `decisao.apostilaEmpenhoDotacao`, `decisao.apostilaProrrogacaoCronograma`, `decisao.apostilaReajuste`, `decisao.apostilaRepactuacao` |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 15 campos obrigatórios + 26 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `C-contratos/termo-apostilamento` |
| Limitações | **produção bloqueada**: o contrato não registra índice nem data-base; não há série oficial integrada |
| Elegibilidade | NÃO elegível para produção (fonte do índice) |

### F.18 — EX_TERMO_EXTINCAO_CONTRATUAL · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `termo-extincao-contratual`; tipo do motor `extincao → rescisao` |
| Fonte | SHA-256 `dd37bd92a942…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `termo-extincao-contratual/1.0.0-draft.c2`; AST `20dcd8892891…`; mapeamento `9d8d292ec54c…`; 60 variáveis (22 obrigatórias, 27 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | CONTRACT 8, IDENTITY 5, LIFECYCLE 2, PROCESS 45 |
| Transformações (esta rodada) | sem mudança de pacote; motor: rascunho/linhagem por contrato |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 0; PARTIALLY_VERIFIED 4 (1, 3, 6, 7); HUMAN_DECISION_REQUIRED 0 |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 1 variável(is): `extincao.prazoDevolucaoBens`; LEGAL_REVIEW_REQUIRED em 1: `decisao.extincaoCulpaAdministracao` |
| Decisões condicionais (controle) | 9: `decisao.exigeGarantiaContratual`, `decisao.extincaoCulpaAdministracao`, `decisao.extincaoDireitoContratado`, `decisao.extincaoExecucaoGarantia`, `decisao.extincaoReequilibrioPendente`, `decisao.extincaoRemanescente`, `decisao.extincaoRetencaoCreditos`, `decisao.extincaoSaldoAPagar`… |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 22 campos obrigatórios + 27 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `C-contratos/termo-extincao-contratual` |
| Limitações | incisos dos arts. 137/139 só por numeral |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica humana |

### F.19 — PJ_PARECER_JURIDICO_CONTRATACOES · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `parecer-juridico`; tipo do motor `parecer → parecer_inicial` |
| Fonte | SHA-256 `a49e0574104c…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `parecer-juridico/1.0.0-draft.c2`; AST `eb5366d564e0…`; mapeamento `21c64d2c8e11…`; 61 variáveis (33 obrigatórias, 24 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | BUDGET 1, IDENTITY 1, LEGAL_OPINION 52, NORMATIVE 2, PROCESS 5 |
| Transformações (esta rodada) | sem mudança de pacote; motor: rascunho/linhagem por parecer |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 1 (L185); PARTIALLY_VERIFIED 2 (L59, L139); HUMAN_DECISION_REQUIRED 0 |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 0 variável(is); LEGAL_REVIEW_REQUIRED em 0 |
| Decisões condicionais (controle) | 2: `decisao.criteriosPrioridadeParecer`, `decisao.minutaPadraoParecer` |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 33 campos obrigatórios + 24 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | `D-parecer/parecer-juridico` |
| Limitações | conteúdo é ato do procurador (BLOCKED_FOR_LEGAL_REVIEW) |
| Elegibilidade | candidato NÃO adotável; elegível à revisão jurídica |

### F.20 — RP_ATA_REGISTRO_PRECOS · `1.0.0-draft`

| Item | Conteúdo |
|---|---|
| Identidade | slug `ata-registro-precos`; tipo do motor `ata_rp` |
| Fonte | SHA-256 `8f9d131e9ca0…` (não versionada); estado declarado na fonte: `READY_FOR_LEGAL_REVIEW` |
| Pacote candidato | catálogo `ata-registro-precos/1.0.0-draft.c2`; AST `01f39afb474f…`; mapeamento `52d4e1d914fd…`; 42 variáveis (22 obrigatórias, 11 condicionais `requiredWhen`); 0 regras governadas |
| Fontes de dados | IDENTITY 7, LIFECYCLE 5, NORMATIVE 3, POLICY 6, PROCESS 13, RESULT 3, TR 5 |
| Transformações (esta rodada) | nenhuma (bloqueio preservado) |
| Pendências jurídicas na fonte (contagem e local) | LEGAL_REVIEW_REQUIRED 4 (CLÁUSULA SÉTIMA, CLÁUSULA QUINTA, CLÁUSULA OITAVA, L31); PARTIALLY_VERIFIED 8 (CLÁUSULA SÉTIMA, CLÁUSULA NONA, CLÁUSULA DÉCIMA, CLÁUSULA QUINTA, CLÁUSULA SEXTA, CLÁUSULA QUARTA, CLÁUSULA OITAVA, CLÁUSULA SEGUNDA); HUMAN_DECISION_REQUIRED 2 (CLÁUSULA NONA, CLÁUSULA QUINTA) |
| Pendências marcadas no catálogo | HUMAN_DECISION_REQUIRED em 1 variável(is): `srp.prazoEfetivacaoAdesao`; LEGAL_REVIEW_REQUIRED em 1: `decisao.origemAta` |
| Decisões condicionais (controle) | 5: `decisao.adesaoAta`, `decisao.origemAta`, `decisao.quantidadeMinimaAta`, `decisao.regulamentoMunicipalVerificado`, `decisao.semQuantitativoTotal` |
| Remissões / citações | sem `document_ref` no catálogo; remissões internas ambíguas vão ao material de revisão |
| Requisitos de dados | 22 campos obrigatórios + 11 condicionais; campos humanos por registro governado (CAS + idempotência); sujeito pinado quando contrato/parecer |
| Artefato sintético | não aplicável (composição recusada por bloqueio jurídico) |
| Limitações | `SRP_WITHOUT_ATA_LOCAL_PRACTICE`; concordância "do {{MODALIDADE}}"; assinatura por fornecedor |
| Elegibilidade | NÃO elegível (bloqueio jurídico) |

