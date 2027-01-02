# Participação ME/EPP/MEI: decisão única em Itens (PARTICIPATION-GOVERNANCE-CLOSURE-01)

> Evidência `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Nenhum mérito jurídico foi decidido aqui; as perguntas da seção 5 são para o Jurídico.

## 1. Contrato

O regime de participação é decidido **uma vez**, em Itens da contratação: um padrão e, quando preciso, exceções por unidade de disputa (item, ou
lote quando a disputa é por lote). Quadro de itens, cláusulas de exclusividade de ME/EPP e de MEI, alcance da exclusividade, cota reservada,
ETP, TR e exportações leem essa decisão. As decisões do certame não perguntam mais "há exclusividade de ME/EPP?", "há cota reservada?" nem "qual o
alcance da exclusividade?".

Continuam no certame, por serem outras decisões: percentual da cota reservada, prioridade regional, subcontratação de ME/EPP e afastamento do
tratamento diferenciado (`decisao.beneficioAfastado`), este com aviso quando contradiz o quadro de itens.

## 2. Limites e conferência

- Limite e data vêm da referência normativa vigente na data do edital (divulgação prevista ou sessão). Sem data, valor ou referência, o limite fica
  **não verificado**; valor de outro ano nunca é usado. Comparação em centavos, inclusiva, sobre preço × quantidade
  em aritmética exata, arredondado uma vez ao centavo (com quantidade fracionada, o total impresso no quadro pode diferir em um centavo); por lote, a soma do lote.
- No registro, o servidor confere valor, limite, unidade e fundamento e guarda o que conferiu junto da decisão (`conferenciaParticipacao`, seção ITEMS
  do registro do processo). Nenhum modelo declara esse caminho, então nenhum cliente o escreve e ele não aparece em documentos.
- O fundamento tem campo próprio. Observação do registro e justificativa de ato formal não valem como fundamento do art. 49.
- ETP, TR e Projeto Básico mostram o regime registrado; quem confere a decisão antes do ato oficial é o Edital.
- Na contratação direta não há Edital vinculado: o registro confere órgão, papel, limite e fundamento, mas não a versão do modelo.

| Situação | Registro | Minuta e exportação | Emissão do Edital |
|---|---|---|---|
| Exclusiva de ME/EPP acima do limite | Recusado; a decisão anterior permanece | Saem com a lacuna marcada | Barrada |
| Exclusiva de ME/EPP com limite não verificado | Aceito | Saem com a lacuna marcada | Barrada até verificar |
| Aberta (ou com cota) dentro do limite, sem fundamento | Recusado | Saem com a lacuna marcada | Barrada |
| Aberta com limite não verificado | Aceito; o fundamento pode ser adiantado | Normal, com aviso em Itens | Permitida |
| Aberta acima do limite | Aceito | Normal | Permitida |

**Cota reservada:** os Editais que declaram a regra de divisibilidade do objeto não são compostos com cota (nem como minuta), porque falta esse dado nos Itens (PART-05). A trava é do
modelo e já valia para quem marcava a cota no certame; agora ela acompanha a escolha feita em Itens.

## 3. O que pede nova conferência

Pede: item ou lote que passou a caber no limite e está aberto sem fundamento; valor de unidade exclusiva ou de exceção fundamentada; item incluído
depois; mudança da forma de disputa; mudança do limite ou da sua fonte; exclusiva que passou do limite. **Não pede:** mudança de valor em unidade
aberta que continua acima do limite, mudança de data que mantém o mesmo limite, alterações em outros dados do processo, nem valor ou item novo quando a
escolha foi registrada antes de haver data (não havia valor conferido com que comparar; o limite atual sempre é aplicado). Quando a escolha ainda
cabe, a mesma opção pode ser registrada de novo, com o fundamento anterior à mão.

## 4. Registros antigos, versões e reversão

- Marcações antigas do certame são preservadas no histórico e não têm mais efeito. Se divergem do regime dos Itens, nenhuma é escolhida: a minuta
  sai com a lacuna e a emissão espera a decisão em Itens. Se coincidem, nada é pedido.
- Registro antigo com `decisao.beneficioAfastado` verdadeiro vale como exceção já decidida até haver nova decisão em Itens.
  O campo segue no certame, então marcá-lo depois também encerra essa pendência no registro antigo (ver PART-01).
- Documentos emitidos não mudam. Uma minuta antiga pode aparecer desatualizada uma vez, porque o alcance da exclusividade passa a ter redação derivada.
- Nenhum texto, regra ou catálogo de modelo mudou: a origem das três variáveis é resolvida pelo motor, igual em todos os Editais. Por isso **não há
  versão candidata nova** e os hashes, inclusive da BLL 1.0.1 distribuída e das candidatas `.mei1` e `.port04`, são os mesmos.
- Sem migration. Reverter o código mantém os registros legíveis, com uma ressalva que já existia: processo com opção por MEI (`meiBasis`) só é lido a
  partir do PR #465. Nesse caso a correção é para frente (reaplicar a versão nova), sem editar o registro.

## 5. Perguntas agrupadas ao Jurídico

1. **MEI-01, MEI-02, MEI-03:** redação da cláusula de MEI, empate ficto e data em processos de transição (`MEI_DOC_JOURNEY_01_LEGAL_REVIEW.md`).
2. **PART-01:** o fundamento do art. 49 escrito em Itens basta, ou o afastamento deve constar também do texto do Edital (`decisao.beneficioAfastado`)?
3. **PART-02:** lei local mais favorável pode autorizar exclusividade acima do limite do art. 48, I? Hoje o sistema recusa.
4. **PART-03:** exclusividade com limite não verificável deve continuar impedindo só a emissão, como está, ou também o registro?
5. **PART-04:** item exclusivo de ME/EPP inclui o MEI na redação atual. Quando há itens só de MEI e itens de ME/EPP no mesmo edital, a redação é suficiente?
6. **PART-05:** a cota reservada segue bloqueada por falta de dado de divisibilidade do objeto. Qual evidência o órgão deve registrar?
