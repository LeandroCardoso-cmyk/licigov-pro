# Parecer Jurídico — contratações (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `parecer`
- Fonte: modelo-mestre `PJ_PARECER_JURIDICO_CONTRATACOES` `1.0.0-draft` — SHA-256 `a49e0574104c3e0b2fdf2b2359d9b10d77803ef1ff4fda3d80ae69610d0660f9` (16411 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `eb5366d564e0e2614e6423b7a3eeb95bdd28b2beec5f7c80afed8ddd473cbdb4`.
- Entradas: 57 (dataTable 1, variable 56); condições: 9; notas do sistema renderizadas: 0.
- Catálogo `parecer-juridico/1.0.0-draft.c2`: 61 variáveis por fonte — BUDGET 1, IDENTITY 1, LEGAL_OPINION 52, NORMATIVE 2, PROCESS 5.
- Regras governadas: 0.

## Fontes que dependem de extensão ou decisão

- **LEGAL_OPINION** (52): dados do PARECER (sujeito documental próprio).
- **NORMATIVE** (2): acervo normativo governado (reference set ativo; regulamentos municipais só verificados).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.criteriosPrioridadeParecer`
- `decisao.minutaPadraoParecer`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).
