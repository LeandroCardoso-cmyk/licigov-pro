# DFD — Documento de Formalização da Demanda (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Disponibilização técnica como modelo de plataforma (MODEL-DISTRIBUTION-BATCH-01, `platform-distribution/2`): a versão `1.0.0-draft` é oferecida para adoção pelos órgãos por pino exato, **mantendo a revisão jurídica PENDENTE** e todos os controles de autoria, aprovação, publicação e autoridade institucional do órgão. Distribuir ≠ aprovar juridicamente ≠ ato de prefeitura. As demais versões deste modelo (ex.: base sem DR01) seguem candidatas, fora dos presets e da adoção. Evidência dos testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

| Arquivo | Conteúdo |
|---|---|
| `mapping.json` | `tpl-master-mapping/2` curado: 31 placeholders → variáveis; 7 condições (grupo exatamente-um do PCA). |
| `catalog.v2.json` | `tpl-catalog/2` (`dfd/1.0.0-draft.c3`): 31 variáveis renderizáveis + 4 decisões de composição. |
| `ast.json` / `report.json` / `provenance.json` | Compilados por `pnpm templates:compile-master` (gate de paridade PASS). |
| `sourcePackage.json` | Identidade da fonte (SHA-256 do modelo-mestre e do relatório de controle). A fonte **não** é versionada. |
| `legalReview.json` | `PENDENTE_REVISAO_JURIDICA` (o rótulo READY_FOR_LEGAL_REVIEW é declaração da fonte, não aprovação). |
| `rules.json` | Sem regras governadas nesta versão (nenhuma regra determinística sustentada pela fonte além do catálogo). |

## Fontes de cada campo (curadoria)
- **Projeções canônicas (ZERO_REENTRY):** objeto (`processo.objetoResumido`), unidade requisitante (`processo.secretariaRequisitante`,
  `demand.requestingUnit`), sede (`instituicao.municipioSede`). Nome do ente: cadastro (IDENTITY). Número/ano: processo.
- **Ciclo de vida do documento oficial:** número do DFD e data de emissão (`documento.*`, LIFECYCLE, "a preencher" até a emissão).
- **Unidade requisitante (campos humanos, PROCESS governado):** responsável, contato, titular, justificativas, quantidade, prazo,
  prioridade, PCA, alinhamento orçamentário, contratações vinculadas e indicações de servidores. Os campos 3.x são de preenchimento humano
  obrigatório (a nota permite proposta da IA a partir de documentos do processo; o vazio bloqueia a emissão — por isso não são `aiSlot`).
- **Regulamento municipal:** NORMATIVE, bloco `SE_REGULAMENTO_MUNICIPAL_VERIFICADO` nasce desativado
  (MUNICIPAL_REGULATION_SOURCE_NOT_VERIFIED). A nota da fonte cita um decreto real; notas não são renderizadas e o número não entra na AST.

## Decisões que exigem confirmação humana/jurídica (não simuladas)
1. Citações da base legal marcadas PARTIALLY_VERIFIED na fonte (arts. 7º, 12, 18, 72 e 117) — revisão jurídica.
2. Orientação institucional sobre urgência e prazos mínimos (LEGAL_REVIEW_REQUIRED na nota do item 6).
3. Ativação do regulamento municipal (verificação do texto integral pela Procuradoria).
4. Situação do PCA do exercício (dado institucional do exercício, não decisão do redator).
5. Separação nome/cargo do responsável: o contexto canônico guarda `demand.responsibleParty` como texto único; o modelo pede nome e cargo
   separados — mantidos como campos humanos (nenhuma divisão automática de texto livre).
6. Supressão da assinatura duplicada quando responsável = titular (nota da fonte): não implementada no motor (backlog de excelência).
