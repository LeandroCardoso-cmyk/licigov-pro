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
| `PRONTO_PARA_REVISAO` | 7 | Projeto Básico, 3 contratos, termo aditivo, extinção e parecer: falta deliberação humana. No Projeto Básico, os dados de engenharia são informados por pessoa (sem fonte própria) |
| `PRONTO_PARA_REVISAO_COM_LIMITE` | 6 | 5 editais e apostilamento: há lacuna técnica que limita parte do uso |
| `RETIDO` | 4 | BLL 1.0.2, BLL DR01, CD-DR01 e CD-PROG-01, por decisão já registrada |
| `BLOQUEADO_JURIDICO` | 1 | Ata de Registro de Preços (`SRP_WITHOUT_ATA_LOCAL_PRACTICE`) |
| `BASE_PRESERVADA` | 9 | versões mantidas íntegras como base de derivação |

"Pronto para revisão" não é elegibilidade de distribuição: nenhuma das versões fora dos 5 pinos pode ser adotada pelo catálogo.

## 2. Delta desde o lote anterior (#422)

- Nenhum arquivo de modelo mudou entre o lote anterior e a base desta entrega. O motor e os serviços mudaram, por isso as provas em banco foram refeitas.
- A prova de composição e de paridade DOCX/PDF dos 13 candidatos e da instrução direta foi **reutilizada**, não duplicada.

## 3. O que foi corrigido

**Projeto Básico aceitava objeto que não é de engenharia.** O modelo é de obras e serviços de engenharia, mas não tinha regra de aplicabilidade: compunha para
"bem comum", e a própria prova em banco fazia isso. Acrescentada a regra governada `R_PB_ENGENHARIA_NAO_APLICA_A_BENS_E_SERVICOS`, no mesmo formato da que o TR já tem
para obra. Aceita obra e serviço comum ou especial de engenharia; recusa os demais antes de compor, com explicação e sem gravar nada. Natureza ausente continua virando
lacuna `[REVISAR]` na minuta e sendo exigida na emissão.
A regra não integra o hash semântico nem o catálogo: os pinos da candidata permanecem iguais (`d13577dd…`).
**Efeito em rascunho existente:** a regra também vale na conferência e na emissão. Um rascunho de Projeto Básico composto antes com natureza que não é de engenharia passa a ser
recusado, e um composto sem natureza pode aparecer como desatualizado. Não se verificou se há rascunho assim em ambiente compartilhado.

**Regras governadas não eram cobertas por nenhum pino.** Uma alteração em `rules.json`, inclusive de modelo distribuído, passava sem que pino ou allowlist
acusassem. O digest das regras das 32 versões entrou na matriz, com teste de deriva. Os pinos não foram alterados.

**Achado editorial antigo corrigido nos READMEs.** Três READMEs diziam que a remissão ao item 14.1 falha com inversão de fases. Não falha: o alvo existe nos dois
ramos; a BLL distribuída e as seis candidatas de edital compõem em ambos.

## 4. Lacunas que não foram corrigidas aqui, e por quê

| Ref. | Lacuna | Por que não é mecânica |
|---|---|---|
| PORT-04 | As três Concorrências exigem Projeto Básico para obra, e o item 1.1.1 diz que o Anexo I é o projeto básico. Mas título e referência exata do anexo só aceitam Termo de Referência: **o Projeto Básico oficial não pode ser citado**, e o edital compõe com um TR no lugar. | Depende do motor comum (§5) e de nova revisão do texto. **Recomendação: não distribuir nenhuma das três para obra antes disso.** |
| PORT-02 | Nenhum edital de Pregão conhece a natureza do objeto; nada recusa obra nem os demais objetos do art. 29, parágrafo único. Alcança a BLL distribuída. | Muda catálogo de modelo distribuído ou o motor. |
| PORT-01 | O Pregão Presencial não confere se o protocolo antecipado termina antes da sessão. O catálogo dele fala em "anterior à data/horário". Na Concorrência Presencial, a regra exige dia anterior e o próprio catálogo diz "anterior ou igual à abertura". | Há duas leituras; é escolha de conteúdo. |
| PORT-03 | O Pregão Presencial não pergunta sobre recursos da União; a Concorrência Presencial pergunta e veda. | Decisão jurídica sobre o alcance da vedação. |
| PORT-05 | A instrução da contratação direta cita só o TR, mesmo para obra. | Variante de catálogo de versão retida. |
| PORT-06 | O TR distribuído recusa obra, mas aceita serviço especial de engenharia, para o qual as Concorrências exigem Projeto Básico. | Muda regra de modelo distribuído. |
| ACT-INDICE | Não há série oficial do índice nem cálculo; o reajuste por apostila segue com produção bloqueada. Índice e data-base já são campos governados. | Exige fonte oficial e responsável pelo cálculo. |

## 5. Contrato proposto ao motor comum (não implementado)

> Atualização: PORT-04 foi resolvida nas candidatas `.port04` das três Concorrências, com a extensão do motor comum. Ver
> [`PORT_04_DOCREF_PB_CLOSURE_01.md`](PORT_04_DOCREF_PB_CLOSURE_01.md). O texto abaixo registra a proposta original.

**Objetivo:** permitir Anexo I condicional (TR × Projeto Básico) sem exigir os dois documentos oficiais.

- **Hoje:** `officialReferenceNeeds` e `loadCanonicalInputs` (`templateCompositionService.ts`) tratam todo `docRef` de bloco como obrigatório, em qualquer ramo. O composer
  (`composer2.ts`, `case "docRef"`) já avalia só o ramo escolhido e recusa com `REFERENCE_NOT_PINNED`.
- **Delta:** classificar como condicional o `docRef` que só existe dentro de `when`/`choice`, com a mesma semântica das citações em linha com `requiredWhen`: pino lido se
  informado; sem pino, o composer decide pelo ramo ativo.
- **Invariantes:** `docRef` incondicional segue obrigatório; a emissão nunca aceita lacuna no ramo ativo; pino informado para ramo inativo, oficial ou de minuta
  preliminar, não entra nas referências do documento (hoje o composer registra o pino preliminar mesmo sem renderizar o bloco);
  hash e M1 dos modelos atuais não mudam, porque nenhum deles tem `docRef` condicional.
- **Testes mínimos:** ramo TR só com TR; ramo PB só com PB; ramo PB sem pino na emissão ⇒ recusa; pino de outro órgão ⇒ recusa; replay dos modelos existentes idêntico.
- **Depois:** nova revisão candidata das três Concorrências com o anexo condicional e revisão jurídica. As demais menções ao TR no texto já
  são cobertas pela cláusula de equivalência do item 1.1.1.

**Integração contínua:** nada a propor. Os testes em banco da família de modelos já rodam no job de smoke e isolamento do CI.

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

1. **Jurídico, uma sessão:** JUR-05 (redações DR01), JUR-01, D07-a, JUR-06 e D12-TESE; depois DOC-D08 a D11, ACT-D07, ACT-DISPENSA e ACT-EXTINCAO-PUB. JUR-REV (texto integral) acompanha todas as versões.
2. **Engenharia:** ENG-01, e PORT-04 em conjunto com a curadoria.
3. **Owner:** OWN-01, OWN-02, OWN-DIST e ACT-INDICE; PORT-01 a PORT-06 com a curadoria.
4. **Órgão:** DOC-D09-PRAZO e ARP-SRP.

**Sobre as siglas ACT:** ACT-D01 a D13 constam do código como decisões de **produto** já aplicadas (`server/domain/contractLifecycle.ts`), e não são reabertas aqui. Continuam pendentes apenas os
pontos jurídicos do pacote contratual (ACT-D07, dispensa do art. 53, § 5º, prazo de liquidação e publicidade da extinção). Não há descrição de ACT-D14 nem de INST-01 no repositório (`NOT_VERIFIED`).

## 8. Não verificado

- Navegador e tenant real de staging: fora da autorização desta entrega.
- Estado vivo de flags, vínculos e rascunhos em ambientes compartilhados: não consultado.
- README do TR distribuído diz "Regras governadas: 0", mas há 1. Resíduo anterior, mantido para não tocar na pasta de modelo distribuído.

## 9. Auditoria independente (somente leitura)

Resultado: 0 P0, 4 P1 e 11 P2. Os P1 eram afirmações erradas do relatório e da matriz (cobertura no CI, siglas ACT, índice de reajuste e revisão integral omitida em 10 modelos); todos
corrigidos, com teste para o último. Dos P2, dez foram corrigidos ou registrados como limite ou decisão; o README do TR consta do §8.
