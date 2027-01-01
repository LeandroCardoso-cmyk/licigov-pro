# Control Center — cobertura e atribuição da medição de IA

Referência do que o medidor (`ai_usage_ledger`) registra, do que o painel consegue vincular e do que segue desconhecido.
Missão CONTROL-CENTER-METERING-CLOSURE-02. Base: staging `4b55bb63`. Regras de custo: `AI_COST_ENFORCEMENT.md` e `server/domain/aiCostMethodology.ts`.

## O que cada registro significa

| Registro | Quando existe | Custo |
|---|---|---|
| `ai_usage_ledger` | Chamada que respondeu, uma linha por chamada, na conclusão | Estimado: tokens informados pelo provedor × tarifa vigente naquele instante |
| `cognitive_provenance` | Toda execução do motor: concluída, degradada, falha e reaproveitamento | Nenhum |
| Reserva do `costBudget` | Antes da chamada, para recusar o que passa do orçamento | Teto conservador. **Não é consumo** e não aparece no painel |
| Fatura lançada em Despesas | Quando o Owner registra | Substitui a estimativa daquele provedor no mês |

Reaproveitamento (`is_replay = 1`) não chama o provedor e não gera linha no medidor. Falha na chamada também não gera linha, embora o
provedor possa cobrá-la. Já a resposta recebida e reprovada na validação da saída gera linha, porque foi medida antes.

## Matriz por chamada

"Informa" = a própria chamada declara. "Recuperado" = o painel localiza na leitura, sem gravar nada.

| Origem | Tarefa | Módulo | Etapa | Processo |
|---|---|---|---|---|
| DFD (campos e justificativa) | `GENERATE_DOCUMENT` e afins | Informa | Informa | Informa |
| ETP e TR | Geração e revisão | Informa | **Recuperado** pelo documento gerado | **Recuperado** pelo documento gerado |
| Edital | Geração | Informa | **Recuperado** pelo documento gerado | **Recuperado** pelo documento gerado |
| Central de Julgamento | Análise assistida | Informa | Informa | Informa |
| Itens do contrato, comparação da Direta | Itens, conferência | Informa | Não informa | Informa |
| Minuta de contrato | Copilotos | **Recuperado** pela linha do tempo | Não informa | **Recuperado** pela linha do tempo |
| Justificativa da contratação direta | Copilotos | **Recuperado** pela linha do tempo | Não informa | **Recuperado** pela linha do tempo |
| Tira-Dúvidas (tela e MCP) | `LEGAL_ANALYSIS` | **Recuperado** pela consulta | Não se aplica | Não se aplica |
| Parecer (raciocínio) e copilotos avulsos | Raciocínio | Não informa, sem registro que comprove | Não informa | Não informa |
| Sugestões do assistente, marco legal, documentos da Direta | Diversas | Informa | Não informa | Não informa |
| `invokeLLM` legado | — | Não informa | Não informa | Não informa |
| Embeddings | — | Fora do medidor | — | — |

Geração que não chegou a virar documento (recusada ou descartada) não tem artefato ligado e continua sem etapa e sem processo.

## Regras de vínculo

1. Vale primeiro o que a chamada informou; depois, a proveniência da mesma execução (mesmo órgão, correlação e tarefa).
2. Só então entra o registro da mesma operação: documento gerado, consulta do Tira-Dúvidas ou evento da linha do tempo.
3. Mais de um valor possível deixa a chamada sem vínculo. Nada é rateado.
4. Toda leitura é restrita ao órgão da chamada. A correlação de outro órgão nunca serve de prova.
5. O painel mostra quantas chamadas têm vínculo informado, localizado, inaplicável ou ausente.

## Execuções sem medição

`missing` compara, por operação e tarefa, o número de execuções que produziram saída com o número de linhas do medidor.
`beforeMeter` é a parte anterior à primeira linha já gravada no ambiente: o medidor só existe desde 07/12/2026.
As demais causas possíveis são falha ou demora (2 s) da gravação, que é de melhor esforço para não atrapalhar quem usa a IA.
`failedUnmetered` conta falhas na chamada ao provedor sem linha no medidor: pode não ter havido cobrança, mas nada prova isso.
`extraAttempts` conta novas tentativas de chamadas medidas; é informativo e não altera saldo.

Efeito no dinheiro: execução sem medição gera a lacuna `execucao_sem_medicao`; falha na chamada, `falha_sem_medicao`. Sem nenhuma chamada medida, o custo do cliente é desconhecido;
com chamadas medidas, é um piso e o saldo aparece como parcial. Fatura lançada do provedor cobre a lacuna dele no consolidado.
Saldo parcial não sustenta alerta de queda: um órgão com falhas frequentes fica sem esse alerta até a fatura ou a medição na origem.

## Virada de tarifa

A tarifa do `gemini-3.8-flash` dobrou em 01/01/2027 (UTC). O painel avisa no mês da virada, para modelo usado, e o alerta de custo atípico cita
a mudança quando ela cai na janela comparada. A simulação avisa quando a média usada é
de antes da mudança. Custos gravados não são recalculados.

## Limites conhecidos

- A contagem é por operação: execuções idênticas na mesma correlação geram um só registro de proveniência. O número pode subestimar.
- Operação que cruza a meia-noite UTC do fim do mês pode aparecer em dois meses.
- A visão de todos os órgãos percorre a linha do tempo inteira, que não tem índice por data. Com um órgão, usa o índice do órgão.
- Gravar etapa, processo e resultado na origem, e uma chave por chamada, depende de mudança no motor e nos serviços de outras frentes.
