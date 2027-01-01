# MODEL-PORTFOLIO-READINESS-03: prontidão técnica do portfólio de modelos

> **Natureza:** evidência técnica `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Nenhuma revisão jurídica, aprovação, publicação, vínculo ou ato de
> órgão foi praticado ou simulado. Base: `staging` `4b55bb6`. Sem migration, schema, flag, pino, binding, config ou mudança no motor comum.

## 1. O portfólio real

O registro em código tem **20 modelos em 32 versões**. Não são "5 + 13": os 5 distribuídos são versões exatas de 5 modelos, e três deles (BLL, Pesquisa de
Preços e TR) têm outras versões preservadas ao lado. A tabela completa, com hashes, escopo, origem, regras e pendências, é gerada do próprio registro:

- [`model-portfolio-readiness-03/MATRIX.md`](model-portfolio-readiness-03/MATRIX.md): leitura humana.
- [`model-portfolio-readiness-03/matrix.json`](model-portfolio-readiness-03/matrix.json): hashes completos, para auditoria.
- Conferir: `pnpm tsx scripts/model-portfolio-readiness.ts`. Regravar após mudança consciente: `--write`. O teste `model-portfolio-readiness-03` acusa deriva.

| Situação técnica | Versões | O que significa |
|---|---|---|
| `DISTRIBUIDO` | 5 | pino exato da plataforma; revisão jurídica **continua pendente** |
| `PRONTO_PARA_REVISAO` | 4 | Projeto Básico, termo aditivo, extinção e parecer: falta só deliberação humana |
| `PRONTO_PARA_REVISAO_COM_LIMITE` | 9 | 5 editais, 3 contratos e apostilamento: há lacuna técnica que limita parte do uso |
| `RETIDO` | 4 | BLL 1.0.2, BLL DR01, CD-DR01 e CD-PROG-01, por decisão já registrada |
| `BLOQUEADO_JURIDICO` | 1 | Ata de Registro de Preços (`SRP_WITHOUT_ATA_LOCAL_PRACTICE`) |
| `BASE_PRESERVADA` | 9 | versões mantidas íntegras como base de derivação |

"Pronto para revisão" não é elegibilidade de distribuição: nenhuma das versões fora dos 5 pinos pode ser adotada pelo catálogo.

## 2. Delta desde o lote anterior (#422)

- Nenhum arquivo de modelo mudou entre o lote anterior e a base desta entrega. O motor e os serviços mudaram, por isso as provas em banco foram refeitas.
- A prova de composição e de paridade DOCX/PDF dos 13 candidatos e da instrução direta foi **reutilizada**, não duplicada.

## 3. O que foi corrigido

**Projeto Básico aceitava objeto que não é de engenharia.** O modelo é de obras e serviços de engenharia, mas não tinha regra de aplicabilidade: compunha para
"bem comum", e a própria prova em banco fazia isso. Acrescentada a regra governada `R_PB_ENGENHARIA_NAO_APLICA_A_BENS_E_SERVICOS`, espelho da que o TR já tem para
obra. Aceita obra e serviço comum ou especial de engenharia; recusa os demais antes de compor, com explicação e sem gravar nada; natureza ausente continua exigida.
A regra não integra o hash semântico nem o catálogo: os pinos da candidata permanecem iguais (`d13577dd…`).

**Regras governadas não eram cobertas por nenhum pino.** Uma alteração em `rules.json`, inclusive de modelo distribuído, passava sem que pino ou allowlist
acusassem. O digest das regras das 32 versões entrou na matriz, com teste de deriva. Os pinos não foram alterados.

**Achado editorial antigo corrigido nos READMEs.** Três READMEs diziam que a remissão ao item 14.1 falha com inversão de fases. Não falha: o alvo existe nos dois
ramos, e as seis candidatas de edital compõem em ambos.

## 4. Lacunas que não foram corrigidas aqui, e por quê

| Ref. | Lacuna | Por que não é mecânica |
|---|---|---|
| PORT-04 | As três Concorrências exigem Projeto Básico para obra, mas o Anexo I cita sempre o Termo de Referência. Para obra, o edital **compõe com o anexo errado**. | Depende do motor comum (§5) e de nova revisão do texto. **Recomendação: não distribuir nenhuma das três para obra antes disso.** |
| PORT-02 | Nenhum edital de Pregão conhece a natureza do objeto; nada recusa obra (art. 29, parágrafo único). Alcança a BLL distribuída. | Muda catálogo de modelo distribuído ou o motor. |
| PORT-01 | O Pregão Presencial não confere se o protocolo antecipado termina antes da sessão. A regra da Concorrência Presencial exige dia anterior, mas o catálogo fala em data e hora. | Há duas leituras; é escolha de conteúdo. |
| PORT-03 | O Pregão Presencial não pergunta sobre recursos da União; a Concorrência Presencial pergunta e veda. | Decisão jurídica sobre o alcance da vedação. |
| PORT-05 | A instrução da contratação direta cita só o TR, mesmo para obra. | Variante de catálogo de versão retida. |
| ACT-INDICE | O contrato não registra índice nem data-base do reajuste. | Exige campo novo e fonte oficial. |

## 5. Contrato proposto ao motor comum (não implementado)

**Objetivo:** permitir Anexo I condicional (TR × Projeto Básico) sem exigir os dois documentos oficiais.

- **Hoje:** `officialReferenceNeeds` e `loadCanonicalInputs` (`templateCompositionService.ts`) tratam todo `docRef` de bloco como obrigatório, em qualquer ramo. O composer
  (`composer2.ts`, `case "docRef"`) já avalia só o ramo escolhido e recusa com `REFERENCE_NOT_PINNED`.
- **Delta:** classificar como condicional o `docRef` que só existe dentro de `when`/`choice`, com a mesma semântica das citações em linha com `requiredWhen`: pino lido se
  informado; sem pino, o composer decide pelo ramo ativo.
- **Invariantes:** `docRef` incondicional segue obrigatório; a emissão nunca aceita lacuna no ramo ativo; pino informado para ramo inativo não entra em `officialDocRefs`;
  hash e M1 dos modelos atuais não mudam, porque nenhum deles tem `docRef` condicional.
- **Testes mínimos:** ramo TR só com TR; ramo PB só com PB; ramo PB sem pino na emissão ⇒ recusa; pino de outro órgão ⇒ recusa; replay dos modelos existentes idêntico.
- **Depois:** nova revisão candidata das três Concorrências com o anexo condicional e as remissões textuais ao TR revistas (33 ocorrências por edital), com revisão jurídica.

**Proposta à integração contínua:** os testes em banco da família de modelos (`doc-models-candidates`, `model-*`, `templates-*`, `hom-model-journey-01`) não rodam no CI. Recomenda-se
incluir ao menos `doc-models-candidates` e `model-distribution-batch-01` no job de isolamento.

## 6. Provas

Banco MySQL 8 descartável, órgãos sintéticos, rotas reais.

| Critério | Prova |
|---|---|
| Referência exata TR/PB/ETP; modelo por modalidade, forma e natureza; RBAC; pino divergente; isolamento | `doc-models-candidates` (6) |
| Imutabilidade e adoção só do que é distribuído | `model-distribution-batch-01`, `model-onboarding-fast-01`, `model-enablement-fast-01` (20) |
| Contrato oriundo de contratação direta, licitação e legado | `direct-contract-model-adoption-01`, `contractual-readiness-01`, `closure-01-legacy-rescission`, `legacy-contracts-continuity` (13) |
| Parecer interno e externo; atribuição; contrato × papel | `p16-…-external-legal-opinion`, `new006-…-rbac`, `new007-…-rbac`, `integrated-journeys` |
| Decisão pendente bloqueia (Ata) | `doc-models-transversal-extensions` (`BLOCKED_FOR_LEGAL_REVIEW`, nada gravado) |
| Matriz × registro, regras, bloqueios, limites | `model-portfolio-readiness-03` (15) |

Amostra do Projeto Básico com natureza "obra": DOCX e PDF exportados pela rota real, com paridade conferida, marca de minuta e ETP citado por versão e hash.

## 7. Decisões pendentes

As decisões estão agrupadas na [matriz, seção 2](model-portfolio-readiness-03/MATRIX.md), com quem decide, alternativas e referência exata conferida em teste. Nenhuma foi tomada. Ordem sugerida:

1. **Jurídico, uma sessão:** JUR-05 (redações DR01), JUR-01, D07-a, JUR-06 e D12-TESE; depois DOC-D08 a D11, ACT-D07 e ACT-EXTINCAO-PUB.
2. **Engenharia:** ENG-01, e PORT-04 em conjunto com a curadoria.
3. **Owner:** OWN-01, OWN-02, OWN-DIST; PORT-01 a PORT-05 com a curadoria.
4. **Órgão:** DOC-D09-PRAZO e ARP-SRP.

**Limite documental:** roteiros anteriores citam "ACT-D01 a ACT-D14" e "INST-01", mas o repositório só descreve ACT-D06 e ACT-D07. Os demais itens não puderam ser agrupados por conteúdo
(`NOT_VERIFIED`); é preciso localizar o pacote de origem.

## 8. Não verificado

- Navegador e tenant real de staging: fora da autorização desta entrega.
- Estado vivo de flags, vínculos e rascunhos em ambientes compartilhados: não consultado.
