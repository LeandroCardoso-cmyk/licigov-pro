# Edital — Concorrência Eletrônica — Compras.gov.br (pacote CANDIDATO `1.0.1-draft`)

**Estado:** elaboração técnica assistida + validação técnica de fidelidade (atividades A e B). **Revisão jurídica: PENDENTE.**
**Aprovação/ativação institucional: inexistente.** Pacote candidato — não registrável pela API, fora dos presets e da adoção, sem binding.
Evidência de testes: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.

- Tipo documental do motor: `edital`; aplicabilidade declarada: `{"modality": "concorrencia", "form": "eletronica", "platform": "compras-gov"}`
- Fonte: modelo-mestre `EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV` `1.0.1-draft` — SHA-256 `41ea00abba4f1d5e06df0b106e43125084fae10ab98768fc7a87ac42fca30900` (170938 bytes). A fonte **não** é versionada.
- Compilação: `tpl-master-compiler/2`, gate de paridade PASS; hash semântico da AST `6ce2613cc06606ac50565f178a6c62525aae95f6179c5c19d4265199266bb96b`.
- Entradas: 169 (aiSlot 6, control 4, dataTable 5, docRef 1, variable 153); condições: 53; notas do sistema renderizadas: 0.
- Catálogo `edital-concorrencia-eletronica-comprasgov/1.0.1-draft.c2`: 195 variáveis por fonte — BUDGET 2, CERTAME_CONFIG 16, IDENTITY 20, ITEMS 7, LIFECYCLE 7, NORMATIVE 5, POLICY 28, PROCESS 50, RESULT 14, TR 46.
- Regras governadas: 18.

## Fontes que dependem de extensão ou decisão

- **NORMATIVE** (5): acervo normativo governado (reference set ativo; regulamentos municipais só verificados).
- **RESULT** (14): resultado do certame (sem autoridade na fase de elaboração: omitido, nunca inventado).

## Decisões de composição (tomadas por pessoa no processo; nunca presumidas)

- `decisao.aceitaRegistroCadastral`
- `decisao.adesaoAta`
- `decisao.anexosAdicionais`
- `decisao.beneficioAfastado`
- `decisao.conducaoCertame`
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
- `decisao.exigeGarantiaProposta`
- `decisao.exigeMarcaModelo`
- `decisao.exigeProvaConceito`
- `decisao.formaJulgamento`
- `decisao.instrumentoContratual`
- `decisao.inversaoFases`
- `decisao.matrizDeRiscos`
- `decisao.modalidadeTratamentoRegional`
- `decisao.participacaoCooperativa`
- `decisao.pastaTecnica`
- `decisao.recursosUniao`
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

O motor falha **fechado** (`XREF_TARGET_NOT_RENDERED`) quando a decisão suprime o alvo: o item 14.1 só existe sem inversão de fases e recebe remissões incondicionais. Correção editorial do
modelo-mestre (proteger a remissão com a mesma condição do alvo) é decisão de quem mantém o conteúdo; nada é suprimido nem reescrito
automaticamente. O mesmo padrão do item 14.1 existe no Edital BLL vigente (backlog P2, sem alteração no pacote congelado).

> **Correção (MODEL-PORTFOLIO-READINESS-03):** o item 14.1 **não** reproduz a falha. Na AST compilada a âncora existe nos dois ramos da inversão de fases, e o modelo
> compõe em ambos (teste `model-portfolio-readiness-03`). Resta só a leitura jurídica de que a remissão serve aos dois ramos.
