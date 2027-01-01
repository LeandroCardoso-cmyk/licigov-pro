# Tira-Dúvidas — risco do fornecedor de IA e roteiro de homologação

> Consulta pública de 31/12/2026. Nada aqui muda modelo, provedor, tarifa, política ou ambiente.

## Modelo

O código fixa `gemini-3.8-flash` (`server/config/ai.ts`). O valor vivo das variáveis do ambiente não foi lido: `NOT_VERIFIED`.

| Afirmação | Situação | Fonte |
|---|---|---|
| Sem data de desligamento anunciada na API Gemini | Confirmado na página oficial, por busca | `ai.google.dev/gemini-api/docs/deprecations` |
| No Google Cloud, retirada não antes de 02/09/2027 | Confirmado na página oficial, por busca | Ciclo de vida de modelos do Google Cloud |
| Tarifa dobra em 01/01/2027: de US$ 0,75/3,75 para US$ 1,50/7,50 por milhão (entrada/saída) | Confirmado; já está em `AI_PRICE_SCHEDULE` | `ai.google.dev/gemini-api/docs/pricing` |
| "Leaving Soon — November 30" | Trata de outro produto (IDE Antigravity), não da API | Fórum; não oficial |

Mudança de tarifa não é descontinuação. O que há é aumento de preço, sem aviso de fim do modelo.

## Sensibilidade do teto de custo

Teto conservador do próprio sistema (1 token por byte, saída cheia de 3.000 tokens), sobre o banco de avaliação. Não é fatura.

| Por tentativa | Busca anterior | Curadoria |
|---|---|---|
| Entrada média (teto em tokens) | 17.891 | 7.500 |
| Média, tarifa de 2026 | US$ 0,0247 | US$ 0,0169 |
| Média, tarifa de 2027 | US$ 0,0493 | US$ 0,0337 |
| Maior caso, tarifa de 2027 | US$ 0,0574 | US$ 0,0413 |

Pior caso de uma mensagem em 2027 (resposta cortada e refeita, duas tentativas em cada): cerca de US$ 0,19, contra US$ 0,26 antes. Os dois cabem
no limite de US$ 0,50 por mensagem. O limite e a medição (`#453`) não mudaram.

## Plano se o modelo sair ou o preço não servir

1. Conferir de novo a página de descontinuação antes de cada promoção.
2. Escolher candidato estável com tarifa publicada e incluir no cronograma de preços. Sem tarifa, o sistema já recusa a chamada.
3. Rodar o banco de avaliação com o candidato, sob mandato e orçamento próprios, e comparar citações indevidas, selo e limite declarado.
4. Trocar só depois de aprovação do Owner, com volta ao modelo anterior por configuração.

## Roteiro futuro: HOM-TIRA-DUVIDAS-01

Não executado. Precisa de mandato próprio, com IA real autorizada no órgão 3 (sintético) e teto acumulado de **US$ 0,50 em 7 dias**.

Pré-requisitos: versão em staging conferida; teto do órgão 3 ligado e lido no log `consultation_cost_reserved`; pessoa real com acesso ao órgão 3.

Uma conversa, até três envios, sem anexo:

| Envio | Pergunta | O que a pessoa confere |
|---|---|---|
| 1 | "Quanto tempo pode durar um contrato emergencial?" | Cita o art. 75, VIII; fontes abrem com natureza, nota e link oficial |
| 2 | "E posso prorrogar?" | Continua no mesmo assunto; não inventa exceção |
| 3 | "Qual o limite de valor para dispensa de compras?" | Dá o valor do ano da Portaria MGI nº 10.379/2026, não o de 2021 nem o de 2026; aviso visível |

Parar se: aparecer norma ou decisão inexistente; o aviso de valor faltar; o débito acumulado passar de US$ 0,35; ou qualquer envio for recusado.

No uso normal, três envios somam perto de US$ 0,10 no teto do sistema. Se as três respostas fossem cortadas e refeitas com repetição, a soma passaria
de US$ 0,50 e o terceiro envio seria recusado: é o comportamento esperado do limite, não defeito.

Evidência: id da conversa, selo, fontes e débito de cada envio. Quem confere é a pessoa; o agente não declara revisão humana.
