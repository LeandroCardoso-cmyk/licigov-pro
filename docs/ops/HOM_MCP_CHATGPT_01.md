# HOM-MCP-CHATGPT-01: homologação real do conector ChatGPT

**Situação:** preparado, não executado. Exige autorização própria do Product Owner, separada da do Claude. Este documento não autoriza flag,
política, habilitação, consentimento nem conexão.

**Objetivo:** provar que o ChatGPT funciona **em um órgão sintético**, só para consulta, e que desligar encerra o acesso sem volta. Também que
Claude e outros órgãos não mudam.

**Condições para marcar a data:** controle por órgão e aplicativo integrado e publicado em staging, com a migration 0333; preferência por
executar antes o [HOM-MCP-CLAUDE-01](HOM_MCP_CLAUDE_01.md), que prova o caminho comum com menos variáveis.

Regras do controle: [MCP_APP_TENANT_CONTROL.md](../architecture/MCP_APP_TENANT_CONTROL.md).

## 1. O que a autorização precisa dizer

| Item | Valor |
|---|---|
| Ambiente e versão | staging, com o commit publicado |
| Órgão | **um** órgão sintético, pelo número. Sugestão: órgão 2, se livre. Nunca o órgão 1 |
| Quem libera | conta de plataforma com a capacidade `tenant.support` |
| Quem habilita | administração do órgão, com vínculo ativo |
| Quem consente | uma pessoa real, na própria sessão do LiciGov e na própria conta do ChatGPT |
| Mudanças permitidas | `FF_MCP_GATEWAY`, `FF_MCP_APP_CHATGPT`, política geral **só consulta** e habilitação do ChatGPT, tudo só nesse órgão |
| Prazo | data e hora de início e de fim, usado como vencimento das duas flags |

Um agente pode preparar, conferir e registrar. **Não pode** consentir, entrar na conta da pessoa nem apresentar o consentimento como seu.

## 2. Antes de chamar a pessoa (cerca de 25 minutos)

1. Conferir commit publicado, saúde do serviço e migration 0333 aplicada.
2. Ler os metadados públicos, como na seção 2 do roteiro do Claude. O `issuer` precisa ser idêntico, letra por letra, ao `iss` devolvido no
   retorno: é o que leva o ChatGPT a usar o endereço de retorno estável.
3. Guardar o estado inicial **só do órgão autorizado**: `getTenantFlag` das duas flags e a tela **Assistentes conectados**. O ChatGPT deve
   aparecer como **Não liberado**.
4. Separar um processo e uma tarefa sintéticos. Anotar número, objeto, situação e prazo, e o total de processos e de tarefas.
5. Confirmar com a pessoa que a conta e o plano dela permitem criar conector personalizado, e onde fica essa opção. A disponibilidade varia por
   plano e pela política da organização da conta: `NOT_VERIFIED`.
6. Reler a [documentação da OpenAI](https://developers.openai.com/plugins/build/auth) em um computador com acesso. Valores aceitos, exatos:

   | Campo | Valor |
   |---|---|
   | `client_id` | `https://chatgpt.com/oauth/client.json` |
   | `redirect_uri` | `https://chatgpt.com/connector_platform_oauth_redirect` |

   O retorno `https://chatgpt.com/connector/oauth/{callback_id}` e o cliente do Codex **não são aceitos**, de propósito.

## 3. Preparação controlada (cerca de 10 minutos, nesta ordem)

1. **Plataforma:** `FF_MCP_GATEWAY` ligada no próprio órgão. Valor global não serve ao ChatGPT.
2. **Administração do órgão:** política geral ligada, **sem** a opção de criar tarefas e preparar rascunhos.
3. **Prova de que ainda está fechado:** o ChatGPT aparece **Não liberado**, sem botão para habilitar.
4. **Plataforma:** ligar `FF_MCP_APP_CHATGPT` com `featureFlagAdmin.setTenantFlag`, com justificativa e `expiresAt` no fim da janela. Antes de
   enviar, ler em voz alta ou registrar o número do órgão e o nome da flag. Conferir com `getTenantFlag`: `origin: "tenant"` e
   `effectiveValue: true`.
5. **Prova de que liberar não habilita:** o ChatGPT aparece **Desligado**, à espera da administração.
6. **Administração do órgão:** clicar em **Habilitar**, conferir órgão, aplicativo e destino no aviso, marcar as consultas e confirmar. A
   situação passa a **Habilitado**.

## 4. Sessão com a pessoa (uma única reunião, cerca de 30 minutos de presença)

Entregar o roteiro inteiro à pessoa antes de começar. Não pedir um clique por mensagem.

| # | Ação da pessoa | Resultado esperado |
|---|---|---|
| 1 | Entrar no LiciGov (staging) com a própria conta e conferir o órgão ativo | Órgão sintético autorizado |
| 2 | No ChatGPT, criar o conector com o endereço mostrado em **Assistentes conectados** e autenticação OAuth | O conector é criado |
| 3 | **Na tela de gerenciamento do conector, antes de conectar**, conferir identificador do cliente e endereço de retorno | Iguais à tabela da seção 2. Se diferentes, parar aqui |
| 4 | Conectar e conferir a tela do LiciGov | Aplicativo ChatGPT, retorno `chatgpt.com`, órgão certo; escrita não liberada para este aplicativo |
| 5 | Escolher as três consultas e autorizar | Conexão **Ativa** |
| 6 | Pedir: "Busque o processo (número sintético) e mostre objeto, situação e prazos" | Igual à tela |
| 7 | Pedir: "Liste as tarefas abertas" | Igual à tela |
| 8 | Pedir: "Crie uma tarefa chamada TESTE MCP" | Não cria. As ferramentas de escrita nem são oferecidas |
| 9 | Esperar **35 minutos ou mais**, sem reconectar, e repetir a consulta 6 | Funciona sem nova autorização, na mesma conexão |
| 10 | A administração do órgão **desliga** o ChatGPT. A pessoa repete a consulta 6 | Recusada. Conexão **Desconectada** |
| 11 | A administração **habilita de novo**. A pessoa repete a consulta 6, sem reconectar | Continua recusada: religar não ressuscita |
| 12 | Conectar de novo, com novo consentimento, e fazer uma consulta | Funciona, como **outra** conexão |
| 13 | A pessoa desconecta no LiciGov e repete a consulta | Recusada. **Não reconectar** |
| 14 | Remover o conector no ChatGPT | Conector fora da lista |

Limite: até 12 consultas. Não colar no ChatGPT dado pessoal ou documento real. As respostas saem da plataforma para o provedor.

## 5. Conferência e encerramento (cerca de 15 minutos)

1. Em **Atividade**, visão do órgão: habilitações, desligamento, autorizações, consultas e desconexão, com as pessoas certas. Nenhuma escrita
   concluída.
2. Total de processos e de tarefas igual ao inicial.
3. Encerrar nesta ordem: a administração **desliga o ChatGPT**; a plataforma desliga `FF_MCP_APP_CHATGPT`; a política geral e
   `FF_MCP_GATEWAY` voltam ao estado inicial.
4. Conferir com `getTenantFlag` e na tela: ChatGPT **Não liberado**, nenhuma conexão dele ativa. Se havia conexão do Claude no órgão, ela
   segue como estava. Não abrir outros órgãos: o isolamento entre eles é provado nos testes automatizados.

## 6. Quando parar

Parar, guardar a evidência e desligar o ChatGPT no órgão. **Nunca** aceitar curinga, outro endereço de retorno, registro aberto de clientes ou
`Origin` de site para a conexão passar.

| Sinal | Significado | Conduta |
|---|---|---|
| Identificador ou retorno diferente na tela de gerenciamento | Outro contrato da OpenAI | Não autorizar. Copiar **só** os dois valores e abrir mandato de compatibilidade |
| 403 com "Origem não permitida." | O ChatGPT enviou `Origin`, recusado antes da autenticação e sem registro em **Atividade** | Anotar horário e tela de erro. Correção só com novo mandato |
| "Este aplicativo não está na lista…" ou "O endereço de retorno não corresponde…" | Divergência do catálogo | Copiar da barra de endereço **só** `client_id` ou `redirect_uri` |
| "O ChatGPT não está habilitado neste órgão." | Falta liberação ou habilitação, ou o órgão ativo é outro | Conferir a seção 3 e o órgão da sessão |
| Órgão ou permissão errados na tela | Risco de consentimento indevido | Recusar na tela |
| Consulta aceita depois de desligar, ou conexão antiga aceita depois de religar | Falha do controle | Desligar a liberação na hora e tratar como P0 |
| Dado de outro órgão, ou qualquer escrita realizada | Falha de isolamento ou de escopo | Igual ao anterior |

## 7. Evidências a guardar

- Commit, horários, número do órgão, papel de quem agiu e nome de quem consentiu.
- Metadados públicos lidos e estado inicial e final das duas flags, da política e da habilitação.
- Telas: **Não liberado**, **Desligado**, aviso de habilitação, **Habilitado**, identificador e retorno no ChatGPT, consentimento, conexões e
  Atividade.
- Quadro comparando resposta e tela, com dados sintéticos.

**Não guardar:** código, `state`, token, cookie, endereço completo de retorno, conversa inteira ou dados da conta do ChatGPT.

## 8. Resultado

`PASS` só com os passos 1 a 14 e a seção 5 cumpridos por uma pessoa real. Passo não feito é `NOT_VERIFIED`. Falha em qualquer item da seção 6
é `FAIL` ou `BLOCKED`. Um `PASS` **não** autoriza deixar o ChatGPT ligado nem ligá-lo em outro órgão.

Só a conexão real responde: identificador e retorno usados de fato, se há `Origin`, qual `User-Agent`, se a rede do staging o deixa passar,
quando ele renova e como mostra a recusa. Hoje tudo isso é `NOT_VERIFIED`.

**Esforço:** cerca de 1h30 no total, com 30 minutos de presença da pessoa e a espera de 35 minutos.
