# CONTRACTUAL-OPERATIONAL-FINAL-01 — Pacote para revisão competente

> **Natureza:** revisões CANDIDATAS (c3) dos modelos contratuais, preparadas por decisão de produto do Owner (14/12/2026) para revisão jurídica
> competente. **Nenhuma redação está aprovada juridicamente; nenhum candidato foi promovido; nenhum ato institucional foi praticado.**
> Evidência dos mecanismos: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED` (testes em banco descartável, tenant sintético).
> Limitação: o pacote DOC-REVIEW-FAST-01 (relatório consolidado/backlog/matriz) não estava disponível no ambiente desta missão; os achados foram
> tratados a partir da descrição do mandato, confrontada com o texto real dos candidatos.

## 1. Modelos afetados e versões

| Modelo | Antes | Depois | Itens |
|---|---|---|---|
| contrato-aquisicao-bens | `1.0.0-draft.c2` | `1.0.0-draft.c3` | DOC-D08, DOC-D09, DOC-D10 |
| contrato-prestacao-servicos | `1.0.0-draft.c2` | `1.0.0-draft.c3` | DOC-D08, DOC-D09, DOC-D10 |
| contrato-obras-engenharia | `1.0.0-draft.c2` | `1.0.0-draft.c3` | DOC-D08, DOC-D09, DOC-D10 |
| termo-aditivo | `1.0.0-draft.c2` | `1.0.0-draft.c3` | ACT-D07, DOC-D08, DOC-D11 |

Hashes semânticos e do mapeamento recalculados (`report.json`, `provenance.json`); `provenance.json` declara `curatedEdits` e que a AST c3 **não é
reproduzível apenas pela fonte Markdown** (não versionada). As revisões c2 permanecem no histórico git; documentos já emitidos/adotados não mudam.

## 2. Diferenças (antes → depois)

### DOC-D08 — publicidade (art. 94)
- **Contratos (antes):** "O extrato deste contrato e de seus aditamentos será divulgado no PNCP, como condição de eficácia, no prazo de …, contado
  da assinatura, e mantido à disposição do público no sítio eletrônico oficial do CONTRATANTE."
- **Contratos (depois):** "Este contrato e seus aditamentos serão divulgados no PNCP, condição indispensável para a sua eficácia (art. 94 da Lei nº
  14.133/2021), no prazo de [20 dias úteis — licitação | 10 dias úteis — contratação direta], contados da data de sua assinatura, sem prejuízo de
  sua manutenção à disposição do público no sítio eletrônico oficial do CONTRATANTE (art. 91)."
- **Termo aditivo:** mesma correção ("Este termo aditivo será divulgado no PNCP, condição indispensável para a sua eficácia …").
- **Não tratado (backlog):** `termo-extincao-contratual` cita "extrato deste termo" (regime próprio da extinção; avaliação jurídica separada).

### DOC-D09 — liquidação × pagamento
- **Antes:** "O pagamento será efetuado no prazo de {prazoPagamento}, contado {marcoInicialPagamento}, mediante a apresentação do documento fiscal e
  após a liquidação da despesa pelo fiscal do contrato." / "… e o prazo de pagamento terá início com a sua reapresentação."
- **Depois:** "A liquidação da despesa será realizada pela fiscalização e pela gestão do contrato após o recebimento do objeto e a apresentação do
  documento fiscal, nos prazos definidos nos documentos da contratação ou em regulamento do CONTRATANTE. O pagamento será efetuado no prazo de
  {prazoPagamento}, contado {marcoInicialPagamento}, condicionado à prévia liquidação da despesa." / "… e os prazos de liquidação e de pagamento terão
  início com a sua reapresentação."
- **Pendência competente:** prazo de liquidação próprio (variável dedicada) depende de definição institucional — nenhum prazo foi inventado.

### DOC-D10 — coerência com o edital
- **Antes:** "Havendo divergência entre os documentos, prevalecem, nesta ordem: este contrato; o Termo de Referência [Projeto Básico]; [o edital;] a
  proposta do CONTRATADO."
- **Depois:** "Integram este contrato, independentemente de transcrição, [o edital e seus anexos,] o Termo de Referência [Projeto Básico] e a proposta
  do CONTRATADO, aos quais este instrumento se vincula (art. 92, II). Os documentos interpretam-se de forma harmônica e sistemática; nenhuma
  disposição deste contrato inova ou contraria as condições [do edital e de seus anexos,] do Termo de Referência [Projeto Básico] e da proposta que o
  fundamentaram."

### DOC-D11 — limites do art. 125 (termo aditivo)
- **Antes:** `contrato.valorInicialAtualizado` (base do art. 125) era usado também como "valor atualizado antes deste termo" (quadro-resumo e
  cláusula de valor) — mistura de bases semânticas (achado TA-F1 do mapeamento).
- **Depois:** linhas distintas no quadro-resumo — "Valor inicial atualizado (base dos limites do art. 125)" (`contrato.valorInicialAtualizado`) e
  "Valor do contrato vigente antes deste termo" (`contrato.valorAtual`, nova variável do sujeito CONTRATO); a cláusula de valor usa o valor vigente
  ("passa de {valorAtual} para {valorAtualizadoPosterior}"); o percentual do acréscimo/supressão continua referido ao valor inicial atualizado.
- **Exemplo demonstrado (teste MySQL):** inicial 100,00; acréscimo anterior 20,00 (vigente 120,00); novo acréscimo 5,00 (5% da base) ⇒ base 100,00,
  vigente 120,00, resultante 125,00 — sem compensação entre acréscimos e supressões e sem metodologia de atualização inventada (valores informados
  e conferidos por pessoa; calculadora segue pendente).

### ACT-D07 — parecer sem dependência circular (termo aditivo)
- **Antes:** o preâmbulo trazia ", o parecer jurídico {parecer.referencia}" — citar o número do parecer dentro da versão examinada cria nova versão
  e invalida o parecer (o vínculo exige a versão exata).
- **Depois:** ", o parecer jurídico prévio sobre esta minuta (art. 53, § 4º), cuja identificação e vínculo com a versão examinada constam do registro
  de formalização deste termo" — o vínculo parecer ↔ versão é gravado no ledger (registro externo/solicitação interna) e citado no evento de
  formalização; a versão examinada não é alterada. `parecer.referencia` saiu do catálogo/mapeamento (achado TA-C3-PARECER-VINCULO).
- **Pendência competente:** se a norma institucional exigir o NÚMERO do parecer dentro do instrumento final, isso depende de decisão competente
  (não implementado; cenário bloqueado).

## 3. Mecanismos operacionais entregues (resumo)
Formalização governada do contrato interno (versão exata + assinatura externa declarada + controle jurídico da versão), ingresso de contrato
externo (declarado, sem atos retroativos), divulgação/urgência (art. 94) como registro, eficácia como indicador, extinção por hipótese
(arts. 137–139), formalização do apostilamento (art. 136), controle jurídico exigido para TODO aditivo (parecer da versão ou dispensa fundamentada —
art. 53, §§ 4º e 5º). Detalhes técnicos: `server/services/contractLifecycleService.ts`, `server/domain/contractLifecycle.ts`.

## 4. Decisões pendentes (competência jurídica/institucional)
1. Prazo de liquidação próprio (DOC-D09) — valor/regulamento institucional.
2. Citação do número do parecer no instrumento final (ACT-D07) — norma institucional.
3. Hipóteses de dispensa da análise jurídica (art. 53, § 5º) — ato da autoridade jurídica máxima do órgão; o sistema só registra o ato informado.
4. Publicidade do termo de extinção (backlog do D08).
5. Revisão jurídica das redações c3 antes de qualquer promoção.

## Auditoria independente do delta (somente leitura)

Resultado: **P0 = 0, P1 = 2 (corrigidos), P2 = 9 (4 corrigidos, 5 em backlog)**. Sem bypass de tenant ou RBAC e sem simulação de ato humano ou jurídico.

| Achado | Tratamento |
|---|---|
| P1-1 — a formalização não relia, sob a trava, o registro externo de controle jurídico (corrida com novo registro desfavorável) | **Corrigido**: o registro corrente é relido com `FOR UPDATE` dentro da transação; se divergir, a operação retorna CONFLICT (mesmo padrão do aditivo). |
| P1-2 — aditivos de prazo/qualitativo ficaram sem caminho na UI para registrar parecer ou dispensa | **Corrigido**: o formulário sempre exibe o controle jurídico (ACT-D06). |
| P2-4 — divulgação sem recheque de status sob trava | **Corrigido**: status relido sob `FOR UPDATE`. |
| P2-6 — controle jurídico declarado com data posterior à assinatura | **Corrigido** no ingresso externo (art. 53: controle prévio). |
| P2-7 — apostila formalizável em contrato extinto | **Corrigido**: exige contrato vigente/aditado/apostilado sob trava. |
| P2-1 — parecer interno sobre o contrato não vincula a versão da minuta na solicitação | **Corrigido em OPERATIONAL-STABILIZATION-01**: a solicitação fixa no servidor a versão vigente da minuta (id + versão + snapshot do hash do conteúdo, `referenceDocumentId` = contrato); a formalização recomputa o vínculo; parecer obsoleto ou sem hash continua recusado (TERM_STALE). A minuta não é alterada. |
| P2-2/P2-3 — mesma chave com payload diferente / pedidos concorrentes com a mesma chave | Backlog (respostas seguras; nada é gravado em duplicidade). |
| P2-5 — contratos vigentes anteriores à NEW-022 sem decisão de ativação | Backlog (exige decisão de produto sobre ingresso a posteriori). |
| P2-8 — minuta não vai mais para `rescindido` (apenas `arquivado`) | Comportamento intencional: extinção (arts. 137–139) pressupõe contrato formalizado. |
| P2-9 — `missingActivationFields` aceita valor 0 | Backlog (pode haver contratos sem valor estimável; decisão de produto). |
