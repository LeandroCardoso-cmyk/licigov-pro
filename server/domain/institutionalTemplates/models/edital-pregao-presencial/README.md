# Edital — Pregão Presencial (pacote CANDIDATO `1.0.0-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `edital`; aplicabilidade declarada: `{"modality": "pregao", "form": "presencial"}`
- Fonte: modelo-mestre `EDITAL_PREGAO_PRESENCIAL` `1.0.0-draft` — SHA-256 `dcbf42bdb8d613fbc6169c29fdf61fc706d7873cda30c507422fd63750ecf3f9` (161143 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `5250d692ae117ecf6b00b0d9bd064bf1b3c9b94f8642c22eafabf112c3959661`.
- Entradas: 156 (aiSlot 6, control 3, dataTable 5, docRef 1, variable 141); condições: 46; notas do sistema renderizadas: 0.
- Catálogo `edital-pregao-presencial/1.0.0-draft.c2`: 181 variáveis por fonte — BUDGET 2, CERTAME_CONFIG 12, IDENTITY 18, ITEMS 7, LIFECYCLE 7, NORMATIVE 3, POLICY 29, PROCESS 44, RESULT 14, TR 45.
- Regras governadas: 12.

## Fontes que dependem de extensão ou decisão

- **NORMATIVE** (3): acervo normativo governado (reference set ativo; regulamentos municipais só verificados).
- **RESULT** (14): resultado do certame (sem autoridade na fase de elaboração: omitido, nunca inventado).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.aceitaRegistroCadastral`
- `decisao.adesaoAta`
- `decisao.anexosAdicionais`
- `decisao.beneficioAfastado`
- `decisao.consorcio`
- `decisao.contratoPorEscopo`
- `decisao.cotaReservada`
- `decisao.declaracaoEspecificaObjeto`
- `decisao.exclusivoMeEpp`
- `decisao.exigeAmostra`
- `decisao.exigeBalanco`
- `decisao.exigeCapitalOuPlMinimo`
- `decisao.exigeCatalogo`
- `decisao.exigeGarantiaContratual`
- `decisao.exigeMarcaModelo`
- `decisao.exigeProvaConceito`
- `decisao.formaJulgamento`
- `decisao.instrumentoContratual`
- `decisao.intervaloMinimoLances`
- `decisao.inversaoFases`
- `decisao.matrizDeRiscos`
- `decisao.modalidadeTratamentoRegional`
- `decisao.participacaoCooperativa`
- `decisao.pastaTecnica`
- `decisao.protocoloAntecipado`
- `decisao.regulamentoMunicipalVerificado`
- `decisao.repactuacao`
- `decisao.servicoOuFornecimentoContinuo`
- `decisao.subcontratacao`
- `decisao.tratamentoDadosPessoais`
- `decisao.tratamentoRegional`
- `decisao.visitaTecnicaFacultativa`

## Pendências que exigem pessoa (não simuladas)

- Revisão jurídica do texto-fonte (citações marcadas PARTIALLY_VERIFIED/LEGAL_REVIEW_REQUIRED nas notas da fonte).
- Confirmação humana das escolhas de fonte de cada campo deste catálogo (curadoria técnica não é validação institucional).
- Regulamentos municipais e normas locais citados apenas em notas da fonte: só entram após verificação do texto integral (NORMATIVE).

## Achado editorial do mestre — remissão a item condicional

O motor falha **fechado** (`XREF_TARGET_NOT_RENDERED`) quando a decisão suprime o alvo: há remissão incondicional ao item 9.1.1, que só existe com `decisao.protocoloAntecipado`. Correção editorial do
modelo-mestre (proteger a remissão com a mesma condição do alvo) é decisão de quem mantém o conteúdo; nada é suprimido nem reescrito
automaticamente. O mesmo padrão do item 14.1 existe no Edital BLL vigente (backlog P2, sem alteração no pacote congelado).

> **Correção (MODEL-PORTFOLIO-READINESS-03):** o "padrão do item 14.1" citado acima **não** reproduz a falha: o alvo existe nos dois ramos da inversão de fases.
