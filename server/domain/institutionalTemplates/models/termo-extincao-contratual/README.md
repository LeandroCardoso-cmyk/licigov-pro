# Termo de Extinção Contratual (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `extincao`
- Fonte: modelo-mestre `EX_TERMO_EXTINCAO_CONTRATUAL` `1.0.0-draft` — SHA-256 `dd37bd92a9424a1c59a11714568dfea25ae80c3dfc7ee7ee36ccba836cf98f73` (15152 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `20dcd8892891fddc5fd9882a33d9e14e5c5395d41af8f9cb359729153b1b23f9`.
- Entradas: 50 (dataTable 1, variable 49); condições: 18; notas do sistema renderizadas: 0.
- Catálogo `termo-extincao-contratual/1.0.0-draft.c2`: 60 variáveis por fonte — CONTRACT 8, IDENTITY 5, LIFECYCLE 2, PROCESS 45.
- Regras governadas: 0.

## Fontes que dependem de extensão ou decisão

- **CONTRACT** (8): dados do CONTRATO (sujeito documental próprio).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.exigeGarantiaContratual`
- `decisao.extincaoCulpaAdministracao`
- `decisao.extincaoDireitoContratado`
- `decisao.extincaoExecucaoGarantia`
- `decisao.extincaoReequilibrioPendente`
- `decisao.extincaoRemanescente`
- `decisao.extincaoRetencaoCreditos`
- `decisao.extincaoSaldoAPagar`
- `decisao.extincaoTransicao`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).
