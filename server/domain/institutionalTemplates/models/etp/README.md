# ETP — Estudo Técnico Preliminar (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Disponibilização técnica como modelo de plataforma (MODEL-DISTRIBUTION-BATCH-01, `platform-distribution/2`): a versão `1.0.0-draft` é oferecida para adoção pelos órgãos por pino exato, **mantendo a revisão jurídica PENDENTE** e todos os controles de autoria, aprovação, publicação e autoridade institucional do órgão. Distribuir ≠ aprovar juridicamente ≠ ato de prefeitura. As demais versões deste modelo (ex.: base sem DR01) seguem candidatas, fora dos presets e da adoção. Evidência dos testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `etp`
- Fonte: modelo-mestre `ETP_ESTUDO_TECNICO_PRELIMINAR` `1.0.0-draft` — SHA-256 `b016aaefe5289d59385e3e71283a5ffb7d713d437252d51e2e9fe927ac18b56a` (27034 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `2761bb89eacf66c8c830087b98a8b8190b28b1f05030bef67c61ccebe05159f1`.
- Entradas: 74 (control 1, dataTable 4, variable 69); condições: 33; notas do sistema renderizadas: 0.
- Catálogo `etp/1.0.0-draft.c3`: 92 variáveis por fonte — BUDGET 2, IDENTITY 2, ITEMS 2, LIFECYCLE 3, NORMATIVE 2, PRICE_RESEARCH 1, PROCESS 79, TR 1.
- Regras governadas: 0.

## Fontes que dependem de extensão ou decisão

- **NORMATIVE** (2): acervo normativo governado (reference set ativo; regulamentos municipais só verificados).
- **PRICE_RESEARCH** (1): pesquisa de preços governada (itens canônicos + preço de referência).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.beneficioAfastado`
- `decisao.bensConsumo`
- `decisao.contratacaoDireta`
- `decisao.dfdContratacoesVinculadas`
- `decisao.etpCompraOuLocacao`
- `decisao.etpConclusao`
- `decisao.etpImpactosAmbientais`
- `decisao.etpLevantamentoMercado`
- `decisao.etpManutencaoAssistencia`
- `decisao.etpParcelamento`
- `decisao.etpProvidencias`
- `decisao.etpRequisitos`
- `decisao.etpResultados`
- `decisao.indicacaoMarca`
- `decisao.regulamentoMunicipalVerificado`
- `decisao.responsavelTecnicoHabilitado`
- `decisao.servicoOuFornecimentoContinuo`
- `decisao.situacaoPca`
- `decisao.tratamentoRegional`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).
