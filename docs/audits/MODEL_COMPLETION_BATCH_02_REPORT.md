# MODEL-COMPLETION-BATCH-02 — relatório técnico (C1, 20/12/2026)

> **Natureza:** evidência técnica `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Nenhuma revisão jurídica, aprovação ou ato de órgão foi simulado.
> Base: staging `9d5d97797cee7322653c1b4a770804e2f4bd8188`. Sem migration, schema, flag, RBAC, binding, secret ou liberação de candidato.

## 1. Descoberta (reaproveitamento primeiro)
O motor compartilhado, os catálogos/AST, os pinos e os testes de composição já cobriam os 13 candidatos (#412–#418, DOC-MODELS, DOC-READINESS-01).
Compor, replay, M1, vínculo por natureza, termos por sujeito e isolamento já estavam comprovados em MySQL real. **Lacuna real:** a exportação
DOCX/PDF só era conferida para alguns modelos e só com `DOC_MODELS_ARTIFACT_DIR`; quatro dos cinco editais e o PB sem prova de paridade nos dois formatos.
Não houve necessidade de alterar código de produção: nenhum defeito de motor foi encontrado.

## 2. O que foi feito (patch mínimo, só teste)
`server/__tests__/integration/doc-models-candidates-mysql-smoke.test.ts`:
- `assertExportParity` (sempre ativo): exporta pela rota real (`exportDraftSnapshot`, pin por conteúdo) em **DOCX e PDF** e exige que cada trecho amostrado
  da minuta persistida (até 24 por documento, comparação sem acentos/pontuação, após o texto legível do marcador late-bound) esteja nos dois arquivos, **sem tolerância de falta** (DOCX e PDF), com a marca MINUTA, assinatura `%PDF-` e sem `{{ }}`/nota do sistema/marcador late-bound no texto bruto exportado. **Limite:** a paridade vale para a amostra (não para cada linha da minuta; tabelas e linhas curtas ficam fora).
- Cobertura nova: os 5 editais (antes só 1), Pesquisa/ETP/TR/PB, 3 contratos, parecer, aditivo, apostilamento, extinção, contratos múltiplos e instrução da Contratação Direta — 22 exportações, amostra 100% presente no DOCX e no PDF (`paridade.json`, gerado com `DOC_MODELS_ARTIFACT_DIR`).
- Teste final trava a presença dos 13 candidatos + instrução direta na prova de paridade.
- Negativos comuns da família: Visualizador não compõe (FORBIDDEN), pin de conteúdo divergente recusado com código tipado (não INTERNAL_SERVER_ERROR), minuta com hash inalterado.
- Correção de higiene do próprio teste: a remoção de rascunhos do banco descartável entre editais também remove o histórico de edições.

## 3. Tabela por pacote
| Pacote | Estado anterior | Feito / reutilizado | Teste executado neste lote | Apto tecnicamente | Distribuível/emitível |
|---|---|---|---|---|---|
| Edital Pregão Compras.gov | candidato, composição provada | reutilizado + paridade DOCX/PDF | smoke MySQL (amostra 24/24 DOCX e PDF) | sim (minuta) | **não** (candidato) |
| Edital Pregão presencial | idem, sem export provado | paridade DOCX/PDF | idem | sim | não |
| Edital Concorrência BLL / Compras.gov / presencial | idem; regra "bem comum" da BLL provada | paridade DOCX/PDF | idem | sim | não |
| Projeto Básico (engenharia) | candidato; D3 obra preservado | paridade DOCX/PDF | idem | sim | não (ENG-01/D05) |
| Contratos bens / obras / serviços | candidatos por natureza; coexistem | paridade DOCX/PDF | idem | sim | não |
| Termo aditivo / apostilamento / extinção | candidatos, termo exato por sujeito | paridade DOCX/PDF (2 termos cada) | idem | sim | não (ACT/DOC) |
| Parecer jurídico | candidato, autoria/pin exato | paridade DOCX/PDF | idem | sim | não (JUR) |
| CD DR01 / CD-PROG-01 | registro restrito org 3 já implementado | instrução composta e exportada em DOCX/PDF; rev1/rev2/binding **intocados** | idem | sim | não (fora de promoção) |
| BLL 1.0.2 / DR01, ARP | pinos e bloqueios decididos | preservados; nenhuma promoção | unit de elegibilidade (192 testes dirigidos de 9 arquivos, executados neste lote) | n/a | não |
| 5 modelos distribuídos | `platform-distribution/2` | **inalterados** | `model-distribution-batch-01` smoke | sim | sim (já eram) |

## 4. Pacote único de decisões humanas (agrupadas, cada uma uma vez)
Pertencem a pessoas competentes; o agente não as tomou:
1. **JUR-05 / D01–D07, D12** — aceitar, ajustar ou rejeitar cada redação das candidatas DR01 (cláusulas compartilhadas dos editais uma só vez). Jurídico (D05 também engenharia).
2. **JUR-01** — fundamento da eventual exclusividade territorial (e se o ente a adota).
3. **D12-tese** — conferência da tese ADI 6890 no inteiro teor (ramo emergencial da Direta).
4. **ENG-01 / D05** — projeto executivo faseado / exceção do art. 18, § 3º no caso concreto; liberação do PB.
5. **ACT/DOC (D08–D11, ACT-D07)** — prazo de liquidação próprio e citação do número do parecer no instrumento final (norma institucional).
6. **ACERVO** — aplicar as notas A à fonte congelada em nova versão do Modelo-Mestre (Owner).
7. **ARP/SRP** — hipóteses SRP e remoção de bloqueios; **BLL 1.0.2** — deliberação de conteúdo.
8. **Distribuição** — decisão do Owner sobre incluir qualquer das 13 candidatas em `PLATFORM_DISTRIBUTION_PINS` (ato descrito na matriz MODEL-ONBOARDING-FAST-01 §4).

## 5. Fora de escopo / não feito
Navegador real (não executado: sem tenant sintético em staging autorizado nesta rodada) — **NOT_VERIFIED**. Integração em staging aguarda liberação do congelamento (#419/#421 em andamento por C2) ou autorização do Owner.
