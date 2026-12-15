# AI-COST-ENFORCEMENT-01: controle preventivo de consumo cognitivo

Resolve o impedimento **HF-R03-COST-01** da HOM-FAST-01: não havia limite superior verificável do custo de uma geração de IA **antes** da chamada paga.

## Causa-raiz (confirmada no código)

- `maxCost` existe em `AI_EXECUTION_POLICIES` e nas políticas das Cognitive Tasks, mas **nenhum executor o lê**. Ele é só declarativo e não tem unidade definida.
- Sem `maxOutputTokens` explícito, ETP/TR (autoria estruturada) e os copilotos contratuais enviam `maxContext` (32.000) como teto de **saída**. A entrada não tinha delimitação prévia.
- `withRetry` executa até `AI_MAX_ATTEMPTS` tentativas: default 2, com clamp em 5. O SDK `@google/generative-ai@0.24.1` faz uma única requisição `fetch` por tentativa, sem retry interno.
- `AI_MODEL` pode sobrescrever o modelo canônico (`gemini-3.8-flash`). O adapter não envia `thinkingBudget` para o 3.8.
- `aiUsageMeter` grava em `ai_usage_ledger` **depois** da resposta. A gravação é *best effort*: serve para contabilizar, não para impedir gasto.
- A minuta contratual executa 3 copilotos em `Promise.all`, sem nenhum teto agregado.

## Controle (reuso do motor existente, sem migration e sem alterar políticas)

| Peça | Papel |
|---|---|
| `server/domain/aiCostCeiling.ts` | Calcula o teto conservador **puro** de uma execução. Usa o modelo efetivo (`provider.modelId`) e a tarifa do cronograma versionado (`aiCostMethodology`): entre a vigente e a da janela da execução, vale a **maior**. A entrada é limitada pelos bytes UTF-8 de system, user e `responseSchema`, mais uma sobrecarga fixa. A saída é limitada por `maxOutputTokens`. O total é multiplicado pelo número máximo de tentativas. Quando não é demonstrável, a execução é recusada (fail-closed). |
| `server/services/cognitiveCostBudget.ts` | Envelope vinculante por operação. A reserva é **síncrona** e acontece antes da chamada. Na liquidação, cada tentativa iniciada conta com o teto integral; só as tentativas nunca iniciadas devolvem saldo. Se a premissa for violada, o envelope bloqueia novas chamadas. O envelope separa reservado, consumido (conservador), estimado e confirmado (este último não é integrado e fica sempre `null`). |
| `executeCognitiveCore` | Recebe `costBudget?` como parâmetro opcional. Com ele, reserva antes de `resilientAiCall`, conta as tentativas iniciadas e liquida **antes** do medidor. Sem ele, o comportamento é idêntico ao anterior: o teto é só exposto em `costGuard`. |
| ETP/TR (`generateStructuredAuthoring`) | Abre um envelope de **US$ 0,50**. Se o orçamento recusar, retorna `PRECONDITION_FAILED` sem chamar a IA. |
| Contrato (`generateContractDocument`) | Abre um envelope de **US$ 1,00**, compartilhado pelos 3 copilotos. Um piso de saída das 3 execuções planejadas é checado antes da primeira chamada. Qualquer recusa resulta em `PRECONDITION_FAILED`, e nenhuma minuta parcial é gerada. |

As operações autorizadas na HOM-FAST-01 somam US$ 0,50 + 0,50 + 1,00 = **US$ 2,00**.

## Condições da garantia (declaradas, não presumidas)

1. **Tokenização:** a premissa é de no máximo 1 token por byte UTF-8 de entrada (subpalavras com *byte-fallback*). Não foi comprovada contra o tokenizador do provedor.
2. **Raciocínio do Gemini 3.8:** a premissa é que os tokens de raciocínio consomem o mesmo `maxOutputTokens` (há evidência de truncamento medido em RAG-QUALITY-003). A premissa é **verificada após cada resposta**: saída reportada acima do teto bloqueia o envelope.
3. **Tarifa:** tabela `2026-12-09.v2`, camada paga Standard. Não inclui free tier, desconto de cache, armazenamento de cache, embeddings nem infraestrutura. A fatura real do provedor não é integrada.
4. **Escopo do envelope:** uma operação ou requisição. Não existe teto global por tenant ou por dia entre operações, porque isso exige persistência própria (backlog). A rota de geração contratual não tem `idempotencyKey`, então cada clique é uma operação nova, com envelope próprio.
5. A configuração efetiva de staging (`AI_MODEL`, `AI_MAX_ATTEMPTS`) não foi lida, para não expor secrets. O controle resolve esses valores em runtime, e o log estruturado `cognitive_budget_reserved` registra modelo, tentativas e teto de cada execução.

## Impacto e compatibilidade

- Políticas (`maxCost`, `maxContext`, modelos) inalteradas. A ordem oficial das etapas do pipeline também é preservada (não há estágio novo).
- Outros consumidores cognitivos, sem `costBudget`, seguem como antes. Aplicar `maxCost` globalmente mudaria esse comportamento: com `AI_MAX_ATTEMPTS ≥ 5`, toda GENERATE_DOCUMENT seria recusada, e o mesmo aconteceria com qualquer `AI_MODEL` fora do cronograma. Por isso a aplicação global fica no backlog, como decisão explícita.

## Auditoria independente (achado P1-1) e decisão pendente

Os valores **já cadastrados** no cronograma dobram a tarifa do `gemini-3.8-flash` a partir de 01/01/2027. Com `maxOutputTokens = 32.000` e 2 tentativas, o teto por execução passa a ≈ US$ 0,55 (ETP). Com isso, os orçamentos padrão recusam ETP, TR e Contrato antes de qualquer chamada. A recusa é governada: `PRECONDITION_FAILED`, sem cobrança.

O teto de saída **não** foi reduzido silenciosamente, porque isso poderia afetar a qualidade documental. Em vez disso, os orçamentos passaram a ser configuráveis em `server/config/ai.ts`:

- `AI_BUDGET_DOCUMENT_AUTHORING_USD`
- `AI_BUDGET_CONTRACT_GENERATION_USD`

Os defaults continuam os da HOM-FAST-01. Antes de 01/01/2027, o Owner precisa decidir entre duas opções:

- **(a)** elevar os orçamentos por ENV;
- **(b)** definir um `maxOutputTokens` por operação, validado quanto à qualidade.

**Backlog (P2):**
- reserva em duas fases dos 3 copilotos, para não haver gasto com recusa parcial;
- recusa registrada também na proveniência cognitiva (hoje só em log estruturado);
- `costGuard` do replay marcado como pertencente à execução original;
- teto agregado por tenant/dia (exige persistência própria);
- `idempotencyKey` na rota de geração contratual;
- evidência de staging da premissa de raciocínio do Gemini 3.8.
