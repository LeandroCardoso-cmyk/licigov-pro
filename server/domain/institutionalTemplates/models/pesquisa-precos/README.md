# Relatório de Pesquisa de Preços (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `pesquisa_precos`
- Fonte: modelo-mestre `PP_PESQUISA_PRECOS` `1.0.0-draft` — SHA-256 `7d413dd7fd567cf2785e0962ce93122700fbd949a7322dfe423ace83847f3e1d` (18391 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `053a0f954a7d08d3200a0cbca8c2e8733e27efb4128f5b64b87d158de364b8da`.
- Entradas: 44 (control 1, dataTable 4, variable 39); condições: 14; notas do sistema renderizadas: 0.
- Catálogo `pesquisa-precos/1.0.0-draft.c2`: 54 variáveis por fonte — BUDGET 2, IDENTITY 2, ITEMS 1, LIFECYCLE 3, NORMATIVE 4, POLICY 1, PRICE_RESEARCH 2, PROCESS 39.
- Regras governadas: 0.

## Fontes que dependem de extensão ou decisão

- **NORMATIVE** (4): acervo normativo governado (reference set ativo; regulamentos municipais só verificados).
- **PRICE_RESEARCH** (2): pesquisa de preços governada (itens canônicos + preço de referência).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.contratacaoDireta`
- `decisao.ppAtualizacaoPrecos`
- `decisao.ppInsumosEngenharia`
- `decisao.ppPesquisaDireta`
- `decisao.ppPrecoContratacaoDireta`
- `decisao.ppPrecosSuficientes`
- `decisao.ppSistemaCustosMunicipal`
- `decisao.recursosUniao`
- `decisao.regulamentoMunicipalVerificado`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).
