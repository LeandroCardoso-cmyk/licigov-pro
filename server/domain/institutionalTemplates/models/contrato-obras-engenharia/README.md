# Contrato — Obras e serviços de engenharia (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `contrato`
- Fonte: modelo-mestre `CT_CONTRATO_OBRAS_ENGENHARIA` `1.0.0-draft` — SHA-256 `0b4e4d61789f8122c3759d3ef656e84c887b2c06359ad1e7d3425efe3763a142` (53431 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `3636e1add4fe4382b26b56d3232589b2f5ad7a7a0c4bd49986e3c953dd13ee94`.
- Entradas: 78 (aiSlot 3, dataTable 2, variable 73); condições: 18; notas do sistema renderizadas: 0.
- Catálogo `contrato-obras-engenharia/1.0.0-draft.c2`: 90 variáveis por fonte — BUDGET 1, CONTRACT 18, IDENTITY 8, LIFECYCLE 1, NORMATIVE 2, POLICY 13, PROCESS 23, TR 24.
- Regras governadas: 0.

## Fontes que dependem de extensão ou decisão

- **CONTRACT** (18): dados do CONTRATO (sujeito documental próprio).
- **NORMATIVE** (2): acervo normativo governado (reference set ativo; regulamentos municipais só verificados).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.assinaturaEletronica`
- `decisao.exigeAsBuilt`
- `decisao.exigeGarantiaContratual`
- `decisao.garantiaObraSuperior`
- `decisao.garantiaSeguroRetomada`
- `decisao.matrizDeRiscos`
- `decisao.origemContratacao`
- `decisao.projetoExecutivoPosterior`
- `decisao.reformaEdificioEquipamento`
- `decisao.regulamentoMunicipalVerificado`
- `decisao.subcontratacao`
- `decisao.testemunhas`
- `decisao.tratamentoDadosPessoais`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).
