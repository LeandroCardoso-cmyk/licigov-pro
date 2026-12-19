# Ata de Registro de Preços (candidata técnica — bloqueada para revisão jurídica) (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `ata_rp`
- Fonte: modelo-mestre `RP_ATA_REGISTRO_PRECOS` `1.0.0-draft` — SHA-256 `8f9d131e9ca0a4f6b1620155f32eafc348820a009f42926703b1e108c2e08068` (19295 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `01f39afb474f46f1af92122a8d2aa00c88ddab7885625bb747b68cb9e1cab912`.
- Entradas: 37 (dataTable 3, variable 34); condições: 7; notas do sistema renderizadas: 0.
- Catálogo `ata-registro-precos/1.0.0-draft.c2`: 42 variáveis por fonte — IDENTITY 7, LIFECYCLE 5, NORMATIVE 3, POLICY 6, PROCESS 13, RESULT 3, TR 5.
- Regras governadas: 0.

## Fontes que dependem de extensão ou decisão

- **NORMATIVE** (3): acervo normativo governado (reference set ativo; regulamentos municipais só verificados).
- **RESULT** (3): resultado do certame (sem autoridade na fase de elaboração: omitido, nunca inventado).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.adesaoAta`
- `decisao.origemAta`
- `decisao.quantidadeMinimaAta`
- `decisao.regulamentoMunicipalVerificado`
- `decisao.semQuantitativoTotal`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).

## Bloqueio jurídico preservado — `SRP_WITHOUT_ATA_LOCAL_PRACTICE`

A prática local registrada no acervo é de SRP **sem** Ata formalizada. Este pacote é apenas a **estrutura técnica candidata** da Ata:
o estado `BLOCKED_FOR_LEGAL_REVIEW` permanece até parecer jurídico formal e decisão institucional da própria prefeitura. O motor
não compõe a Ata (`KIND_TARGETS.ata_rp = []`) e a fonte `RESULT` (fornecedores/preços registrados) não tem autoridade na elaboração —
é omitida, nunca inventada. Decisões pendentes: origem da ata em contratação direta (art. 82, § 6º); admissão/vedação de adesão e prazo;
marco inicial e prazo de assinatura; cláusulas de regra institucional (5.3, 7.2–7.5, 8); concordância editorial "do {{MODALIDADE_LICITACAO}}".
