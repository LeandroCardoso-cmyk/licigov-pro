# Portfólio de modelos: matriz técnica de prontidão (gerada)

> Arquivo GERADO por `pnpm tsx scripts/model-portfolio-readiness.ts --write`. Não edite à mão: o teste de deriva compara com o registro real.
> Evidência: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Pronto para revisão ≠ aprovado juridicamente ≠ distribuído ≠ vinculado num órgão.

**20 modelos, 32 versões no registro, 5 distribuídas.** DISTRIBUIDO: 5 · RETIDO: 4 · BASE_PRESERVADA: 9 · PRONTO_PARA_REVISAO: 7 · BLOQUEADO_JURIDICO: 1 · PRONTO_PARA_REVISAO_COM_LIMITE: 6.

## 1. Versões por família

| Família | Modelo | Versão | Escopo | Situação técnica | Distribuído | Registro | Hash semântico | Regras | Decisões pendentes | Lacunas |
|---|---|---|---|---|---|---|---|---|---|---|
| EDITAL_PREGAO | `EDITAL_PREGAO_ELETRONICO_BLL` | 1.0.1-draft | pregao / eletronica / bll | DISTRIBUIDO | sim | CATALOGO_DA_PLATAFORMA | `e62297e1` | 13 (`82c6306d`) | JUR-REV, JUR-05, JUR-01, D07-a, JUR-06, PORT-02 | GAP-NATUREZA-PREGAO |
| EDITAL_PREGAO | `EDITAL_PREGAO_ELETRONICO_BLL` | 1.0.2-draft | pregao / eletronica / bll | RETIDO (fora de promoção; aguarda OWN-01) | não | ALLOWLIST_RASCUNHO | `33ee30bc` | 13 (`848a60c8`) | JUR-REV, JUR-05, JUR-01, D07-a, JUR-06, PORT-02, OWN-01, OWN-DIST | GAP-NATUREZA-PREGAO |
| PLANEJAMENTO | `DFD_FORMALIZACAO_DEMANDA` | 1.0.0-draft | — | DISTRIBUIDO | sim | CATALOGO_DA_PLATAFORMA | `f24d5710` | 0 (`27aa40f4`) | JUR-REV, JUR-05, ACERVO | — |
| PLANEJAMENTO | `ETP_ESTUDO_TECNICO_PRELIMINAR` | 1.0.0-draft | — | DISTRIBUIDO | sim | CATALOGO_DA_PLATAFORMA | `2761bb89` | 0 (`67af2ae4`) | JUR-REV, JUR-05, ACERVO | — |
| PLANEJAMENTO | `PP_PESQUISA_PRECOS` | 1.0.0-draft | — | BASE_PRESERVADA | não | SEM_ROTA | `ccb35851` | 0 (`b9d817b0`) | — | — |
| PLANEJAMENTO | `TR_TERMO_REFERENCIA_BENS_SERVICOS` | 1.0.0-draft | — | BASE_PRESERVADA | não | SEM_ROTA | `65a6fa83` | 1 (`278b259c`) | — | — |
| PLANEJAMENTO | `PB_PROJETO_BASICO_ENGENHARIA` | 1.0.0-draft | — | BASE_PRESERVADA | não | SEM_ROTA | `e9754538` | 1 (`cf6adfc2`) | — | — |
| EDITAL_PREGAO | `EDITAL_PREGAO_ELETRONICO_COMPRASGOV` | 1.0.0-draft | pregao / eletronica / compras-gov | BASE_PRESERVADA | não | SEM_ROTA | `4d02bd25` | 12 (`fbfd7cd4`) | — | — |
| EDITAL_PREGAO | `EDITAL_PREGAO_PRESENCIAL` | 1.0.0-draft | pregao / presencial | BASE_PRESERVADA | não | SEM_ROTA | `5250d692` | 12 (`d5cd0899`) | — | — |
| EDITAL_CONCORRENCIA | `EDITAL_CONCORRENCIA_ELETRONICA_BLL` | 1.0.1-draft | concorrencia / eletronica / bll | BASE_PRESERVADA | não | SEM_ROTA | `9788e81b` | 18 (`d0bf3cc2`) | — | — |
| EDITAL_CONCORRENCIA | `EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV` | 1.0.1-draft | concorrencia / eletronica / compras-gov | BASE_PRESERVADA | não | SEM_ROTA | `6ce2613c` | 18 (`dc8eaffb`) | — | — |
| EDITAL_CONCORRENCIA | `EDITAL_CONCORRENCIA_PRESENCIAL` | 1.0.1-draft | concorrencia / presencial | BASE_PRESERVADA | não | SEM_ROTA | `579fbfbb` | 20 (`8000217a`) | — | — |
| CONTRATACAO_DIRETA | `CD_INSTRUCAO_CONTRATACAO_DIRETA` | 1.0.0-draft | — | BASE_PRESERVADA | não | SEM_ROTA | `8ba77b46` | 0 (`8f0523f1`) | — | — |
| CONTRATO | `CT_CONTRATO_AQUISICAO_BENS` | 1.0.0-draft | bens | PRONTO_PARA_REVISAO | não | ALLOWLIST_RASCUNHO | `c952ed38` | 0 (`225ebd47`) | JUR-REV, DOC-D08-D10, DOC-D09-PRAZO, OWN-02, OWN-DIST | — |
| CONTRATO | `CT_CONTRATO_OBRAS_ENGENHARIA` | 1.0.0-draft | obras-engenharia | PRONTO_PARA_REVISAO | não | ALLOWLIST_RASCUNHO | `08b6e2e5` | 0 (`4d259df4`) | JUR-REV, DOC-D08-D10, DOC-D09-PRAZO, OWN-02, OWN-DIST | — |
| CONTRATO | `CT_CONTRATO_PRESTACAO_SERVICOS` | 1.0.0-draft | servicos | PRONTO_PARA_REVISAO | não | ALLOWLIST_RASCUNHO | `fc88792f` | 0 (`5139c578`) | JUR-REV, DOC-D08-D10, DOC-D09-PRAZO, OWN-02, OWN-DIST | — |
| PARECER | `PJ_PARECER_JURIDICO_CONTRATACOES` | 1.0.0-draft | — | PRONTO_PARA_REVISAO | não | ALLOWLIST_RASCUNHO | `eb5366d5` | 0 (`c01636fb`) | JUR-REV, OWN-02, OWN-DIST | — |
| REGISTRO_DE_PRECOS | `RP_ATA_REGISTRO_PRECOS` | 1.0.0-draft | — | BLOQUEADO_JURIDICO (SRP_WITHOUT_ATA_LOCAL_PRACTICE) | não | SEM_ROTA | `01f39afb` | 0 (`1d4628ee`) | ARP-SRP, JUR-REV, OWN-DIST | — |
| TERMO_CONTRATUAL | `TA_TERMO_ADITIVO` | 1.0.0-draft | — | PRONTO_PARA_REVISAO | não | ALLOWLIST_RASCUNHO | `6c322d88` | 0 (`334d9c9e`) | JUR-REV, DOC-D11, ACT-D07, ACT-DISPENSA, OWN-02, OWN-DIST | — |
| TERMO_CONTRATUAL | `AP_TERMO_APOSTILAMENTO` | 1.0.0-draft | — | PRONTO_PARA_REVISAO_COM_LIMITE | não | ALLOWLIST_RASCUNHO | `2eb6b3ae` | 0 (`cd729e2e`) | JUR-REV, ACT-INDICE, OWN-02, OWN-DIST | GAP-SERIE-INDICE |
| TERMO_CONTRATUAL | `EX_TERMO_EXTINCAO_CONTRATUAL` | 1.0.0-draft | — | PRONTO_PARA_REVISAO | não | ALLOWLIST_RASCUNHO | `20dcd889` | 0 (`3b003bb4`) | JUR-REV, ACT-EXTINCAO-PUB, OWN-02, OWN-DIST | — |
| EDITAL_PREGAO | `EDITAL_PREGAO_ELETRONICO_BLL` | 1.0.2-draft.dr01 | pregao / eletronica / bll | RETIDO (fora de promoção; aguarda OWN-01 (implica o delta da 1.0.2)) | não | SEM_ROTA | `aa9d22e3` | 13 (`b0f78c68`) | JUR-REV, JUR-05, JUR-01, D07-a, JUR-06, PORT-02, OWN-01, OWN-DIST | GAP-NATUREZA-PREGAO |
| EDITAL_PREGAO | `EDITAL_PREGAO_ELETRONICO_COMPRASGOV` | 1.0.0-draft.dr01 | pregao / eletronica / compras-gov | PRONTO_PARA_REVISAO_COM_LIMITE | não | ALLOWLIST_RASCUNHO | `35b4b4e9` | 12 (`49323c35`) | JUR-REV, JUR-05, JUR-01, D07-a, JUR-06, PORT-02, OWN-02, OWN-DIST | GAP-NATUREZA-PREGAO |
| EDITAL_PREGAO | `EDITAL_PREGAO_PRESENCIAL` | 1.0.0-draft.dr01 | pregao / presencial | PRONTO_PARA_REVISAO_COM_LIMITE | não | ALLOWLIST_RASCUNHO | `16f374a0` | 12 (`93929db2`) | JUR-REV, JUR-05, JUR-01, D07-a, JUR-06, PORT-01, PORT-02, PORT-03, OWN-02, OWN-DIST | GAP-NATUREZA-PREGAO |
| EDITAL_CONCORRENCIA | `EDITAL_CONCORRENCIA_ELETRONICA_BLL` | 1.0.1-draft.dr01 | concorrencia / eletronica / bll | PRONTO_PARA_REVISAO_COM_LIMITE | não | ALLOWLIST_RASCUNHO | `912e7e55` | 18 (`2e98f92b`) | JUR-REV, JUR-05, JUR-01, D07-a, JUR-06, PORT-04, OWN-02, OWN-DIST | GAP-DOCREF-CONDICIONAL |
| EDITAL_CONCORRENCIA | `EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV` | 1.0.1-draft.dr01 | concorrencia / eletronica / compras-gov | PRONTO_PARA_REVISAO_COM_LIMITE | não | ALLOWLIST_RASCUNHO | `fde45d72` | 18 (`026d6e67`) | JUR-REV, JUR-05, JUR-01, D07-a, JUR-06, PORT-04, OWN-02, OWN-DIST | GAP-DOCREF-CONDICIONAL |
| EDITAL_CONCORRENCIA | `EDITAL_CONCORRENCIA_PRESENCIAL` | 1.0.1-draft.dr01 | concorrencia / presencial | PRONTO_PARA_REVISAO_COM_LIMITE | não | ALLOWLIST_RASCUNHO | `35024301` | 20 (`caa9329c`) | JUR-REV, JUR-05, JUR-01, D07-a, JUR-06, PORT-01, PORT-04, OWN-02, OWN-DIST | GAP-DOCREF-CONDICIONAL |
| PLANEJAMENTO | `PP_PESQUISA_PRECOS` | 1.0.0-draft.dr01 | — | DISTRIBUIDO | sim | CATALOGO_DA_PLATAFORMA | `c9a759c9` | 0 (`407cc22b`) | JUR-REV, JUR-05, ACERVO | — |
| PLANEJAMENTO | `TR_TERMO_REFERENCIA_BENS_SERVICOS` | 1.0.0-draft.dr01 | — | DISTRIBUIDO | sim | CATALOGO_DA_PLATAFORMA | `e78c12a3` | 1 (`64c4af99`) | JUR-REV, JUR-05, PORT-06, ACERVO | — |
| PLANEJAMENTO | `PB_PROJETO_BASICO_ENGENHARIA` | 1.0.0-draft.dr01 | — | PRONTO_PARA_REVISAO | não | ALLOWLIST_RASCUNHO | `d13577dd` | 1 (`481dc655`) | JUR-REV, JUR-05, ENG-01, ACERVO, OWN-02, OWN-DIST | — |
| CONTRATACAO_DIRETA | `CD_INSTRUCAO_CONTRATACAO_DIRETA` | 1.0.0-draft.dr01 | — | RETIDO (fora de promoção; aguarda JUR-05/D12 e D12-TESE) | não | ALLOWLIST_RASCUNHO | `1856aad2` | 0 (`f4aa7251`) | JUR-REV, JUR-05, D12-TESE, PORT-05, OWN-DIST | GAP-PB-NA-DIRETA |
| CONTRATACAO_DIRETA | `CD_INSTRUCAO_CONTRATACAO_DIRETA` | 1.0.0-draft.dr01.cdp1 | — | RETIDO (fora de promoção; registro restrito ao destino exato do pino, preservado em rascunho) | não | ALLOWLIST_RASCUNHO_DESTINO_EXATO | `9a140bfb` | 0 (`ac64078a`) | JUR-REV, JUR-05, D12-TESE, PORT-05, OWN-DIST | GAP-PB-NA-DIRETA |

## 2. Decisões humanas pendentes (agrupadas)

| ID | Quem decide | Pergunta | Alternativas | Versões alcançadas |
|---|---|---|---|---|
| JUR-05 | Jurídico | Aceitar, ajustar ou rejeitar cada redação proposta: candidatas DR01 (D02 a D07 e D12) e notas D01/D03, uma vez por cláusula compartilhada. | (1) aceitar a redação proposta; (2) ajustar a redação; (3) rejeitar e manter a redação da base | 15 |
| JUR-REV | Jurídico | Revisão jurídica do texto integral do modelo, pela ficha própria. Decidir cláusulas específicas não encerra esta revisão. | (1) sem ressalvas; (2) com ajustes indicados por cláusula; (3) recusar o modelo | 23 |
| JUR-01 | Jurídico e Órgão | Existe fundamento para a exclusividade territorial e o ente a adota? | (1) não usar o ramo de exclusividade (só prioridade); (2) usar com o fundamento próprio indicado no processo | 8 |
| D07-a | Jurídico e Curadoria do acervo | Como tratar "lote" no limite de benefícios ME/EPP e em que forma (texto único ou condicional)? | (1) manter o texto único por item; (2) incluir tratamento expresso de lote; (3) ramo condicional item × lote | 8 |
| JUR-06 | Jurídico | A redação fixa dos itens 1.4/20.2 é adequada e os editais precisam de ramo para adjudicação global? | (1) manter sem ramo global; (2) criar ramo global em nova revisão candidata; (3) ajustar a redação de 1.4/20.2 | 8 |
| D12-TESE | Jurídico | A tese da ADI 6890, no inteiro teor, confirma a redação do ramo emergencial da contratação direta? | (1) confirma; (2) confirma com ajuste; (3) não confirma | 2 |
| ENG-01 | Engenharia e Jurídico | Em que condições se admite o projeto executivo posterior (D05) e a exceção do art. 18, § 3º? | (1) vedar o ramo de projeto executivo posterior; (2) admitir faseado, com aprovação prévia de cada etapa; (3) admitir só na hipótese do art. 18, § 3º demonstrada | 1 |
| DOC-D08-D10 | Jurídico | Aceitar as redações c3 dos contratos: divulgação no PNCP (D08), liquidação × pagamento (D09) e coerência com o edital (D10). | (1) aceitar; (2) ajustar; (3) recusar e pedir nova redação (a anterior, c2, foi tratada como erro no pacote de revisão) | 3 |
| DOC-D09-PRAZO | Órgão e Jurídico | Há prazo de liquidação próprio do órgão a constar do contrato? | (1) remeter aos documentos da contratação ou regulamento (redação atual); (2) criar variável própria com o prazo institucional | 3 |
| DOC-D11 | Jurídico | Aceitar no aditivo a divulgação no PNCP (D08) e a separação entre valor inicial atualizado (base do art. 125) e valor vigente (D11). | (1) aceitar; (2) ajustar | 1 |
| ACT-D07 | Jurídico e Órgão | O número do parecer precisa constar do próprio termo aditivo? | (1) não: vínculo por versão exata no registro de formalização (redação atual); (2) sim: exige desenho próprio para não invalidar a versão examinada | 1 |
| ACT-EXTINCAO-PUB | Jurídico | Qual o regime de publicidade do termo de extinção (o modelo ainda cita "extrato deste termo")? | (1) manter a divulgação por extrato; (2) alinhar à redação D08 (divulgação do instrumento no PNCP) | 1 |
| ACT-DISPENSA | Jurídico e Órgão | Em que hipóteses a análise jurídica prévia é dispensável no órgão (art. 53, § 5º)? | (1) há ato da autoridade jurídica máxima definindo as hipóteses; (2) não há ato: o parecer é exigido em todo termo | 1 |
| ACT-INDICE | Owner da plataforma e Jurídico | Qual a fonte oficial da série do índice e quem responde pelo cálculo do reajuste por apostila? Índice e data-base já são campos governados. | (1) integrar série oficial com cálculo rastreável; (2) aceitar percentual informado por pessoa, com memória de cálculo anexa; (3) manter o reajuste por apostila bloqueado | 1 |
| ARP-SRP | Jurídico e Órgão | No registro de preços do órgão a formalização exige Ata ou a prática de contrato sem ata é admissível? Se a Ata for exigível: pode vir de contratação direta, admite adesão (e em que prazo) e qual o marco para assinatura? | (1) Ata exigível: revisar o pacote antes de qualquer promoção; (2) contrato sem ata admissível: a Ata segue fora do catálogo | 1 |
| ACERVO | Curadoria do acervo e Owner da plataforma | Levar as notas internas corrigidas à fonte congelada, em nova versão do Modelo-Mestre? | (1) gerar nova versão da fonte; (2) manter a fonte e conservar o delta só por conjunto de patches | 5 |
| OWN-01 | Owner da plataforma | O delta da BLL 1.0.2 (dados de publicação diferidos) é aceito? A DR01 da BLL depende dele. | (1) aceitar 1.0.2 e seguir para a DR01; (2) manter só a 1.0.1; (3) derivar as correções diretamente da 1.0.1 em nova candidata | 2 |
| OWN-02 | Owner da plataforma e Órgão | Registrar a candidata num órgão sintético autorizado e, depois, publicar e vincular internamente? | (1) autorizar o registro como rascunho; (2) aguardar a revisão jurídica | 13 |
| OWN-DIST | Owner da plataforma | Incluir o modelo na distribuição da plataforma (novo pino exato, em entrega própria)? | (1) incluir por lote, por família; (2) incluir individualmente; (3) não incluir agora | 18 |
| PORT-01 | Curadoria do acervo e Jurídico | No presencial, o protocolo antecipado dos envelopes pode terminar no mesmo dia da sessão? | (1) exigir dia anterior (regra atual da Concorrência Presencial) também no Pregão Presencial; (2) admitir o mesmo dia, como sugere o catálogo da própria Concorrência ("Anterior ou igual à abertura"), e ajustar a regra dela; (3) comparar data e hora (depende do motor de regras) | 2 |
| PORT-02 | Curadoria do acervo e Jurídico e Owner da plataforma | Como impedir que um edital de Pregão sirva a obra, serviço especial de engenharia ou serviço técnico especializado de natureza predominantemente intelectual (art. 29, parágrafo único)? | (1) nova revisão candidata dos três editais com a natureza do objeto no catálogo e regra governada; (2) checagem comum no motor pela natureza governada do processo; (3) manter como orientação e decisão humana da modalidade | 5 |
| PORT-03 | Jurídico e Curadoria do acervo | O Pregão Presencial deve perguntar e vedar transferência voluntária da União, como faz a Concorrência Presencial? | (1) levar a mesma decisão e regra a uma nova revisão candidata; (2) manter a diferença, com justificativa registrada | 1 |
| PORT-04 | Curadoria do acervo e Jurídico e Engenharia | Como a Concorrência de obra deve citar o Projeto Básico no Anexo I (o item 1.1.1 o prevê, mas a referência exata do anexo só aceita Termo de Referência)? | (1) nova revisão candidata com Anexo I condicional, após o motor aceitar referência condicional; (2) modelo próprio de concorrência para obras; (3) restringir por regra os modelos atuais a bens e serviços especiais | 3 |
| PORT-05 | Curadoria do acervo e Jurídico e Engenharia | A instrução da contratação direta deve citar o Projeto Básico quando o objeto for obra ou serviço de engenharia? | (1) variante de catálogo com a citação do Projeto Básico; (2) manter o Termo de Referência só para obra ou serviço comum de engenharia na hipótese do art. 18, § 3º, demonstrada no estudo técnico | 2 |
| PORT-06 | Curadoria do acervo e Engenharia e Jurídico | O Termo de Referência de bens e serviços pode servir a serviço especial de engenharia? Hoje só recusa obra, enquanto as Concorrências exigem Projeto Básico para os dois. | (1) estender a recusa a serviço especial de engenharia (altera regra de modelo distribuído); (2) manter, com justificativa registrada | 1 |

## 3. Lacunas técnicas

- **GAP-DOCREF-CONDICIONAL**: Para obra, o item 1.1.1 diz que o Anexo I é o projeto básico, mas o anexo tem título e referência exata só de Termo de Referência: o Projeto Básico oficial não pode ser citado. O Anexo I condicional depende de o motor comum deixar de exigir pino de `docRef` em ramo não selecionado e de nova revisão candidata.
- **GAP-NATUREZA-PREGAO**: O catálogo do edital não declara `processo.naturezaObjeto`; nenhuma regra governada pode recusar obra.
- **GAP-PB-NA-DIRETA**: O catálogo da instrução da contratação direta cita só o Termo de Referência.
- **GAP-SERIE-INDICE**: Não há série oficial do índice nem cálculo da variação: o percentual do reajuste por apostila não pode ser digitado como se fosse calculado. A ficha F.17 mantém a produção bloqueada.
