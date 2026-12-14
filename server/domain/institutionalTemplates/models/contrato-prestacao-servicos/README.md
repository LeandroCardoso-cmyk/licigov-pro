# Contrato — Prestação de serviços (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `contrato`
- Fonte: modelo-mestre `CT_CONTRATO_PRESTACAO_SERVICOS` `1.0.0-draft` — SHA-256 `e3b68d4d776ab9ae49aa1c12408deee48b9a213d16dcf5a4f22c8aabb9898672` (52837 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `2b031a75beaa3a0a1c0e09933755dd2c75e2b7d9e5e561b97c855010ae36a5f8`.
- Entradas: 75 (aiSlot 3, dataTable 2, variable 70); condições: 20; notas do sistema renderizadas: 0.
- Catálogo `contrato-prestacao-servicos/1.0.0-draft.c2`: 88 variáveis por fonte — BUDGET 1, CONTRACT 15, IDENTITY 8, LIFECYCLE 1, NORMATIVE 2, POLICY 14, PROCESS 21, TR 26.
- Regras governadas: 0.

## Fontes que dependem de extensão ou decisão

- **CONTRACT** (15): dados do CONTRATO (sujeito documental próprio).
- **NORMATIVE** (2): acervo normativo governado (reference set ativo; regulamentos municipais só verificados).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.assinaturaEletronica`
- `decisao.contratoPorEscopo`
- `decisao.dedicacaoExclusivaMaoDeObra`
- `decisao.exigeGarantiaContratual`
- `decisao.forneceMateriais`
- `decisao.matrizDeRiscos`
- `decisao.origemContratacao`
- `decisao.reformaEdificioEquipamento`
- `decisao.regulamentoMunicipalVerificado`
- `decisao.repactuacao`
- `decisao.servicoOuFornecimentoContinuo`
- `decisao.subcontratacao`
- `decisao.testemunhas`
- `decisao.tratamentoDadosPessoais`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).
