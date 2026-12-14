# TR — Termo de Referência (bens e serviços) (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `tr`
- Fonte: modelo-mestre `TR_TERMO_REFERENCIA_BENS_SERVICOS` `1.0.0-draft` — SHA-256 `bd1d8b62210f417cc0ea2c660704e82ec38c17d0c8a14b1150eff830ea01fb1b` (29034 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `ff24e0f3ba1f411e4540aad92a2a73668491bba33eaa4c28f8543ae2cbf8f915`.
- Entradas: 98 (control 1, dataTable 1, variable 96); condições: 33; notas do sistema renderizadas: 0.
- Catálogo `tr-bens-servicos/1.0.0-draft.c2`: 120 variáveis por fonte — BUDGET 2, ETP 1, IDENTITY 4, ITEMS 2, LIFECYCLE 2, POLICY 2, PRICE_RESEARCH 1, PROCESS 46, TR 60.
- Regras governadas: 0.

## Fontes que dependem de extensão ou decisão

- **ETP** (1): documento oficial do ETP (por referência exata, não por dados).
- **PRICE_RESEARCH** (1): pesquisa de preços governada (itens canônicos + preço de referência).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.beneficioAfastado`
- `decisao.consorcio`
- `decisao.declaracaoEspecificaObjeto`
- `decisao.exigeAmostra`
- `decisao.exigeBalanco`
- `decisao.exigeCatalogo`
- `decisao.exigeGarantiaContratual`
- `decisao.exigeProvaConceito`
- `decisao.fundamentacaoEtp`
- `decisao.garantiaProduto`
- `decisao.indicacaoMarca`
- `decisao.matrizDeRiscos`
- `decisao.pastaTecnica`
- `decisao.remuneracaoVariavel`
- `decisao.repactuacao`
- `decisao.responsavelTecnicoHabilitado`
- `decisao.servicoOuFornecimentoContinuo`
- `decisao.subcontratacao`
- `decisao.tratamentoDadosPessoais`
- `decisao.visitaTecnicaFacultativa`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).
