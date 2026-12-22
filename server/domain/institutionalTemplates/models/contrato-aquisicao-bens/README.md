# Contrato — Aquisição de bens (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `contrato`
- Fonte: modelo-mestre `CT_CONTRATO_AQUISICAO_BENS` `1.0.0-draft` — SHA-256 `a1742487ef544577efea54e06cdd1c4298abb8679de96e2dc4d40166405d08b2` (49367 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `c952ed38a6ae7fef8d0fca0210ceff16bd391fd8aaac7fce00b4a1519eac2756`.
- Entradas: 76 (aiSlot 3, dataTable 2, variable 71); condições: 18; notas do sistema renderizadas: 0.
- Catálogo `contrato-aquisicao-bens/1.0.0-draft.c3`: 88 variáveis por fonte — BUDGET 1, CONTRACT 15, IDENTITY 8, LIFECYCLE 1, NORMATIVE 2, POLICY 13, PROCESS 20, TR 28.
- Regras governadas: 0.

## Fontes que dependem de extensão ou decisão

- **CONTRACT** (15): dados do CONTRATO (sujeito documental próprio).
- **NORMATIVE** (2): acervo normativo governado (reference set ativo; regulamentos municipais só verificados).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.assinaturaEletronica`
- `decisao.assistenciaTecnica`
- `decisao.contratoPorEscopo`
- `decisao.exigeGarantiaContratual`
- `decisao.matrizDeRiscos`
- `decisao.origemContratacao`
- `decisao.prazoValidadeMinimo`
- `decisao.reformaEdificioEquipamento`
- `decisao.regulamentoMunicipalVerificado`
- `decisao.servicoOuFornecimentoContinuo`
- `decisao.subcontratacao`
- `decisao.testemunhas`
- `decisao.tratamentoDadosPessoais`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).

## Revisão candidata c3 (CONTRACTUAL-OPERATIONAL-FINAL-01)

Edições curadas sobre a AST/catálogo/mapeamento versionados: DOC-D08 (divulgação no PNCP como condição de eficácia, art. 94), DOC-D09 (liquidação distinta do prazo de pagamento) e DOC-D10 (vinculação e interpretação harmônica, sem prevalência automática do contrato sobre o edital). A fonte Markdown não é versionada: a AST c3 não é reproduzível apenas por `sourceSha256` (declarado em `provenance.json`). Revisão jurídica **PENDENTE**; candidato **não promovido**.
