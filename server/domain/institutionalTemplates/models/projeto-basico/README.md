# Projeto Básico — obras e serviços de engenharia (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `projeto_basico`
- Fonte: modelo-mestre `PB_PROJETO_BASICO_ENGENHARIA` `1.0.0-draft` — SHA-256 `db6413af57028eb399eaed6f37fcaf65908b5718a3514197c3a973dfe1b8e1ee` (24035 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `e975453883fb1a0800ab0723a89023c76ae8625946fd333fe574c541f3d3cea7`.
- Entradas: 84 (dataTable 2, variable 82); condições: 16; notas do sistema renderizadas: 0.
- Catálogo `projeto-basico/1.0.0-draft.c3`: 96 variáveis por fonte — BUDGET 2, ETP 1, IDENTITY 4, ITEMS 1, LIFECYCLE 2, NORMATIVE 2, POLICY 1, PROCESS 46, TR 37.
- Regras governadas: 1 (`R_PB_ENGENHARIA_NAO_APLICA_A_BENS_E_SERVICOS`: só obra e serviço comum/especial de engenharia).

## Fontes que dependem de extensão ou decisão

- **ETP** (1): documento oficial do ETP (por referência exata, não por dados).
- **NORMATIVE** (2): acervo normativo governado (reference set ativo; regulamentos municipais só verificados).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.consorcio`
- `decisao.exigeBalanco`
- `decisao.exigeGarantiaContratual`
- `decisao.indicacaoMarca`
- `decisao.levantamentos`
- `decisao.matrizDeRiscos`
- `decisao.pastaTecnica`
- `decisao.projetoExecutivoPosterior`
- `decisao.regulamentoMunicipalVerificado`
- `decisao.subcontratacao`
- `decisao.visitaTecnicaFacultativa`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).
