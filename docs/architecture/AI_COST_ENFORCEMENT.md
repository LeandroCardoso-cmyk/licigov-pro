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
| ETP/TR (`generateStructuredAuthoring`) | Abre um envelope de **US$ 1,00** (US$ 0,50 até 31/12/2026). Se o orçamento recusar, retorna `PRECONDITION_FAILED` sem chamar a IA. |
| Contrato (`generateContractDocument`) | Abre um envelope de **US$ 2,00** (US$ 1,00 até 31/12/2026), compartilhado pelos 3 copilotos. Um piso de saída das 3 execuções planejadas é checado antes da primeira chamada. Qualquer recusa resulta em `PRECONDITION_FAILED`, e nenhuma minuta parcial é gerada. |

Na HOM-FAST-01, as operações autorizadas somavam US$ 0,50 + 0,50 + 1,00 = **US$ 2,00**. Com os padrões de 2027, somam US$ 4,00. É teto de reserva, não gasto esperado.

## Condições da garantia (declaradas, não presumidas)

1. **Tokenização:** a premissa é de no máximo 1 token por byte UTF-8 de entrada (subpalavras com *byte-fallback*). Não foi comprovada contra o tokenizador do provedor.
2. **Raciocínio do Gemini 3.8:** a premissa é que os tokens de raciocínio consomem o mesmo `maxOutputTokens` (há evidência de truncamento medido em RAG-QUALITY-003). A premissa é **verificada após cada resposta**: saída reportada acima do teto bloqueia o envelope.
3. **Tarifa:** tabela `2026-12-09.v2`, camada paga Standard. Não inclui free tier, desconto de cache, armazenamento de cache, embeddings nem infraestrutura. A fatura real do provedor não é integrada.
4. **Escopo do envelope:** uma operação ou requisição. Não existe teto global por tenant ou por dia entre operações, porque isso exige persistência própria (backlog). A rota de geração contratual não tem `idempotencyKey`, então cada clique é uma operação nova, com envelope próprio.
5. A configuração efetiva de staging (`AI_MODEL`, `AI_MAX_ATTEMPTS`) não foi lida, para não expor secrets. O controle resolve esses valores em runtime, e o log estruturado `cognitive_budget_reserved` registra modelo, tentativas e teto de cada execução.

## Impacto e compatibilidade

- Políticas (`maxCost`, `maxContext`, modelos) inalteradas. A ordem oficial das etapas do pipeline também é preservada (não há estágio novo).
- Outros consumidores cognitivos, sem `costBudget`, seguem como antes. Aplicar `maxCost` globalmente mudaria esse comportamento: com `AI_MAX_ATTEMPTS ≥ 5`, toda GENERATE_DOCUMENT seria recusada, e o mesmo aconteceria com qualquer `AI_MODEL` fora do cronograma. Por isso a aplicação global fica no backlog, como decisão explícita.

## Auditoria independente (achado P1-1) e decisão de 01/01/2027

Os valores **já cadastrados** no cronograma dobram a tarifa do `gemini-3.8-flash` a partir de 01/01/2027. Com `maxOutputTokens = 32.000` e 2 tentativas, o teto por execução passa a ≈ US$ 0,55 (ETP). Com isso, os orçamentos da HOM-FAST-01 recusavam ETP, TR e Contrato antes de qualquer chamada. A recusa é governada: `PRECONDITION_FAILED`, sem cobrança.

O teto de saída **não** foi reduzido silenciosamente, porque isso poderia afetar a qualidade documental. Em vez disso, os orçamentos passaram a ser configuráveis em `server/config/ai.ts`:

- `AI_BUDGET_DOCUMENT_AUTHORING_USD`
- `AI_BUDGET_CONTRACT_GENERATION_USD`

**Decisão do Owner (01/01/2027):** elevar os tetos para US$ 1,00 por documento (ETP e TR) e US$ 2,00 por minuta contratual, por ENV nos ambientes e, em seguida, como padrão do código. Um ambiente sem a variável passa a ter o mesmo teto. A justificativa da contratação direta (US$ 0,50), o Tira-Dúvidas, a tabela de tarifas e o mecanismo de recusa não mudaram. Um `maxOutputTokens` por operação continua possível, mas não foi adotado.

O teto por documento também é o usado pelas sugestões de campo da minuta e pela análise assistida da Central de Julgamento, que leem o mesmo valor.

**Backlog (P2):**
- reserva em duas fases dos 3 copilotos, para não haver gasto com recusa parcial;
- recusa registrada também na proveniência cognitiva (hoje só em log estruturado);
- `costGuard` do replay marcado como pertencente à execução original;
- teto agregado por tenant/dia (exige persistência própria);
- `idempotencyKey` na rota de geração contratual;
- evidência de staging da premissa de raciocínio do Gemini 3.8.

## Garantia financeira: o que está demonstrado e o que não está (CA-AIC02, CA-AIC06, CA-AIC11)

**Integração técnica: concluída.** Toda execução de ETP, TR e Contrato passa pelo engine. O teto é calculado com o provider e o modelo efetivos, reservado de forma síncrona antes da chamada e recusado quando não cabe. Todas as tentativas entram no cálculo. Toda tentativa iniciada conta como consumida.

**Garantia financeira absoluta: NÃO demonstrada.** Ela depende de condições externas que este repositório não consegue provar.

### Premissas da entrada faturável e da saída com raciocínio

| Componente | Delimitação | Estado |
|---|---|---|
| Entrada | Tokens ≤ bytes UTF-8 de `systemInstruction` + `contents` + `responseSchema`, mais sobrecarga fixa. | **Premissa externa não demonstrada.** Não há contagem do provedor (`countTokens`) antes da chamada. A relação entre tokens e bytes do tokenizador do `gemini-3.8-flash` não é comprovável aqui. |
| Saída visível | `generationConfig.maxOutputTokens` = teto enviado (`gemini.ts:133`). | Enviado pelo adapter. É um limite do provedor. |
| Raciocínio (thinking) | Supõe-se que cabe dentro de `maxOutputTokens`. Para o 3.8 o adapter **não** envia `thinkingConfig`: `shouldDisableThinking` só cobre 2.5 (`gemini.ts:145`), e o aviso do provedor indica que 3.6+ recusa `thinking_budget`. | **Premissa externa não demonstrada.** A evidência do repositório (RAG-QUALITY-003) é indireta. A verificação **depois** da resposta só **detecta** a violação e bloqueia o envelope: ela **não é garantia preventiva**. |
| Tentativas | `AI_MAX_ATTEMPTS` efetivo (clamp 1..5). SDK `@google/generative-ai@0.24.1`: um único `fetch` por chamada, sem retry interno. | Demonstrado no código e no SDK instalado. |
| Tarifa | `2026-12-09.v2`, camada paga Standard. | Fonte registrada. A fatura real não é integrada. |

### O adapter efetivo corresponde às premissas?

- Em staging/produção, o boot só aceita `AI_PROVIDER=gemini` com credencial (`validateAiProviderConfig`) e exige modelo pinado (`requirePinnedModel`). O provider efetivo é o `GeminiProvider`, e o mock é proibido (AI-015).
- O adapter envia exatamente o que o teto conta (system, contents, responseSchema normalizado, que é subconjunto do schema contado). Envia também `maxOutputTokens`. Não envia tools nem `thinkingConfig`.
- **Não verificado:** os valores efetivos de `AI_MODEL` e `AI_MAX_ATTEMPTS` em staging, que não foram lidos para não expor secrets. O controle usa esses valores em runtime: um modelo sem tarifa é recusado, e mais tentativas aumentam a reserva.

### Envelope por requisição × garantia agregada

- O envelope limita **uma invocação** de cada operação. **Não existe** teto persistido agregado entre requisições, nem por tenant ou por dia.
- ETP/TR: a rota tem idempotência (`runReplaySafeGeneration`). Um replay com a mesma chave não chama a IA. Uma nova geração com outra chave abre novo envelope.
- Contrato: a rota **não tem `idempotencyKey`**. Cada acionamento é uma nova operação, com novo envelope de US$ 1,00.
- O agregado de US$ 2,00 da HOM-FAST-01 vale **somente** se cada operação for acionada **exatamente uma vez**. Isso é uma condição operacional, não um controle técnico.

### Gasto parcial dos copilotos

- Os 3 copilotos reservam de forma síncrona assim que chegam ao engine, e as chamadas já iniciadas não são canceladas.
- Se um copiloto for recusado por saldo, os outros que já reservaram **chamam o provedor e podem ser cobrados**. O gasto continua dentro do envelope de US$ 1,00, mas a minuta é recusada.
- **Ausência de minuta parcial ≠ ausência de cobrança parcial.** O piso de saída checado antes da 1ª chamada reduz esse risco, mas não o elimina, porque a entrada varia entre os copilotos.

### Estado da autorização cognitiva da HOM-FAST-01

**BLOCKED.** O limite superior não é demonstrável de forma preventiva sem uma destas condições:
- **(a)** confirmação do provedor de que o raciocínio do `gemini-3.8-flash` é limitado por `maxOutputTokens`, ou desligamento comprovado do thinking;
- **(b)** contagem prévia da entrada pelo provedor (`countTokens`) ou confirmação da relação tokens ≤ bytes;
- **(c)** aceite explícito do Owner dessas premissas como risco residual, junto com o acionamento único de cada operação.

Sem uma dessas condições, os tetos apresentados são **limites condicionados**, não garantia financeira.

## Tira-Dúvidas (TIRA-DUVIDAS-COST-GUARD-01)

**Causa raiz:** `answerConsultation` chamava `executeCognitiveTask` duas vezes no pior caso (resposta e nova chamada quando a primeira é cortada por tamanho), nenhuma delas com `costBudget`. O motor calculava o teto, mas não o aplicava.

| Limite | Variável | Default | Cobre |
|---|---|---|---|
| Mensagem | `AI_BUDGET_CONSULTATION_MESSAGE_USD` | US$ 0,50 | As duas chamadas e todas as tentativas de cada uma, no mesmo envelope `CognitiveCostBudget`. |
| Órgão, 24 horas corridas | `AI_BUDGET_CONSULTATION_ORG_24H_USD` | US$ 10,00 | Todas as mensagens do órgão, em qualquer conversa, pessoa ou rota (`assistant.send`, `institutionalConsultation.ask`, replay). |

- Os defaults são proteção técnica, não política comercial. Valor malformado (por exemplo, `0,50`) vira 0 e bloqueia.
- **Reserva durável:** antes da chamada, a consulta trava a linha do órgão, soma os débitos das últimas 24 horas e grava a própria reserva em `context_snapshot.costGuard`. Não há tabela nem migration nova. Sem reserva gravada não há chamada.
- **Débito:** ao terminar, a reserva vira o débito conservador do envelope (teto × tentativas iniciadas). Queda do servidor ou falha ao liquidar mantém a reserva cheia até sair da janela.
- **Três valores distintos:** `committedMicroUsd` (débito, usado no limite), `estimatedMicroUsd` (tokens reportados × tarifa, informativo) e `billedMicroUsd` (fatura do provedor, não integrada, sempre `null`). O custo não é devolvido ao órgão.
- **Recusa:** a pergunta fica no histórico com o motivo em linguagem comum (`AI_BUDGET_REFUSED`). Se só a segunda chamada não couber, a primeira resposta é entregue com aviso.
- **Repetição:** a rota avulsa deriva o id da consulta do `correlationId`, que o cliente pode repetir. A criação do registro é exclusiva: o mesmo id nunca é executado duas vezes.
- **Limite temporário de um só órgão:** a flag por órgão `FF_CONSULTATION_TEMPORARY_COST_LIMIT`, ligada e desligada por `featureFlagAdmin.setTenantFlag` (auditada, recusada em produção), acrescenta um teto de US$ 0,50 somado em 7 dias corridos. Vale o menor saldo entre ele e os limites gerais, então ele nunca amplia nada.
  - É lida dentro da transação da reserva, sem cache. Só a linha do próprio órgão conta: a flag global não a liga.
  - Só o desligamento explícito a encerra. A superfície recusa expiração, porque expirar devolveria saldo sem decisão de ninguém.
  - Leitura impossível recusa a pergunta. O órgão 1, com dados reais, não pode recebê-la.
  - Os logs `consultation_cost_reserved` e `consultation_cost_settled` mostram `temporaryLimitMicroUsd` e o débito de cada mensagem.

**Limites conhecidos:** consultas anteriores a esta versão não têm débito gravado e não entram na soma. Enquanto uma pergunta está em andamento, ela reserva até o teto por mensagem; com o limite do órgão igual ao da mensagem, as perguntas do órgão são atendidas uma por vez. As premissas de tokenização e raciocínio descritas acima continuam valendo.
