# Contrato — Obras e serviços de engenharia (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `contrato`
- Fonte: modelo-mestre `CT_CONTRATO_OBRAS_ENGENHARIA` `1.0.0-draft` — SHA-256 `0b4e4d61789f8122c3759d3ef656e84c887b2c06359ad1e7d3425efe3763a142` (53431 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `08b6e2e59111c13e0760e26f057f41823a44e4485c98c164c0390f3dacb186c7`.
- Entradas: 78 (aiSlot 3, dataTable 2, variable 73); condições: 18; notas do sistema renderizadas: 0.
- Catálogo `contrato-obras-engenharia/1.0.0-draft.c3`: 90 variáveis por fonte — BUDGET 1, CONTRACT 18, IDENTITY 8, LIFECYCLE 1, NORMATIVE 2, POLICY 13, PROCESS 23, TR 24.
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

## Revisão candidata c3 (CONTRACTUAL-OPERATIONAL-FINAL-01)

Edições curadas sobre a AST/catálogo/mapeamento versionados: DOC-D08 (divulgação no PNCP como condição de eficácia, art. 94), DOC-D09 (liquidação distinta do prazo de pagamento) e DOC-D10 (vinculação e interpretação harmônica, sem prevalência automática do contrato sobre o edital). A fonte Markdown não é versionada: a AST c3 não é reproduzível apenas por `sourceSha256` (declarado em `provenance.json`). Revisão jurídica **PENDENTE**; candidato **não promovido**.
