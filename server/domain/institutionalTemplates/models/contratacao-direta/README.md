# Instrução da Contratação Direta (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `contr_direta`
- Fonte: modelo-mestre `CD_INSTRUCAO_CONTRATACAO_DIRETA` `1.0.0-draft` — SHA-256 `873fab069548fc17ba3c4f3a38c55abda7c355f32009e62e83fd194293d760c2` (23385 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `a183f8bbca8f204d1bd323dcdabe181dc49bcb9763d5296c342b1f0c9f06ec05`.
- Entradas: 73 (dataTable 2, variable 71); condições: 22; notas do sistema renderizadas: 0.
- Catálogo `contratacao-direta/1.0.0-draft.c2`: 84 variáveis por fonte — BUDGET 2, ETP 1, IDENTITY 6, LEGAL_OPINION 3, LIFECYCLE 3, NORMATIVE 5, POLICY 1, PRICE_RESEARCH 1, PROCESS 61, TR 1.
- Regras governadas: 0.

## Fontes que dependem de extensão ou decisão

- **ETP** (1): documento oficial do ETP (por referência exata, não por dados).
- **LEGAL_OPINION** (3): dados do PARECER (sujeito documental próprio).
- **NORMATIVE** (5): acervo normativo governado (reference set ativo; regulamentos municipais só verificados).
- **PRICE_RESEARCH** (1): pesquisa de preços governada (itens canônicos + preço de referência).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.avisoDispensa`
- `decisao.empresarioExclusivo`
- `decisao.etpElaborado`
- `decisao.habilitacaoSimplificada`
- `decisao.hipoteseContratacaoDireta`
- `decisao.instrumentoContratual`
- `decisao.parecerJuridico`
- `decisao.parecerTecnico`
- `decisao.precoAcimaEstimado`
- `decisao.regulamentoMunicipalVerificado`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).
