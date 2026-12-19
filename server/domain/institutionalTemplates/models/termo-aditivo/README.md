# Termo Aditivo (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `aditivo`
- Fonte: modelo-mestre `TA_TERMO_ADITIVO` `1.0.0-draft` — SHA-256 `e4436499fc39efd771594f463e7954850ffda1bb7481d563039ea7bd6419dc7b` (21490 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `6c322d88d3b82b59320fd556c94db9b34df137f4a03e8d78a6dccfbd291451b3`.
- Entradas: 78 (dataTable 4, variable 74); condições: 23; notas do sistema renderizadas: 0.
- Catálogo `termo-aditivo/1.0.0-draft.c3`: 99 variáveis por fonte — CONTRACT 16, IDENTITY 6, LEGAL_OPINION 1, LIFECYCLE 2, NORMATIVE 2, POLICY 2, PROCESS 70.
- Regras governadas: 0.

## Fontes que dependem de extensão ou decisão

- **CONTRACT** (16): dados do CONTRATO (sujeito documental próprio).
- **LEGAL_OPINION** (1): dados do PARECER (sujeito documental próprio).
- **NORMATIVE** (2): acervo normativo governado (reference set ativo; regulamentos municipais só verificados).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.aditivoAcrescimoQuantitativo`
- `decisao.aditivoAlteracaoFormaPagamento`
- `decisao.aditivoAlteracaoQualitativa`
- `decisao.aditivoAlteracaoRegimeFornecimento`
- `decisao.aditivoAtrasoContratado`
- `decisao.aditivoFalhaProjeto`
- `decisao.aditivoNovosPrecosUnitarios`
- `decisao.aditivoParecerJuridico`
- `decisao.aditivoProrrogacaoVigencia`
- `decisao.aditivoReequilibrio`
- `decisao.aditivoReflexoFinanceiro`
- `decisao.aditivoSubstituicaoGarantia`
- `decisao.aditivoSupressaoAcima25Consensual`
- `decisao.aditivoSupressaoQuantitativa`
- `decisao.aditivoTipoProrrogacao`
- `decisao.assinaturaEletronica`
- `decisao.exigeGarantiaContratual`
- `decisao.origemContratacao`
- `decisao.regulamentoMunicipalVerificado`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).

## Revisão candidata c3 (CONTRACTUAL-OPERATIONAL-FINAL-01)

Edições curadas sobre a AST/catálogo/mapeamento versionados: ACT-D07 (preâmbulo sem o número do parecer; vínculo na formalização), DOC-D08 (divulgação no PNCP como condição de eficácia) e DOC-D11 (valor vigente antes do termo distinto da base do art. 125). A fonte Markdown não é versionada: a AST c3 não é reproduzível apenas por `sourceSha256` (declarado em `provenance.json`). Revisão jurídica **PENDENTE**; candidato **não promovido**.
