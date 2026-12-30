# HOM-MCP-CLAUDE-01: homologação real do conector Claude

**Situação:** preparado, não executado. Exige autorização própria do Product Owner. Este documento não autoriza flag, política, consentimento
nem conexão.

**Objetivo:** provar que uma pessoa real conecta o Claude (web) a um órgão sintético, consulta, não altera nada, renova o acesso sem nova
autorização e perde o acesso ao ser desconectada. O ChatGPT fica desligado o tempo todo.

**Fora do roteiro:** Claude Code, escrita, produção, órgão 1 e qualquer dado real.

## 1. O que a autorização precisa dizer

| Item | Valor |
|---|---|
| Ambiente e versão | staging, com o commit publicado |
| Órgão | **um** órgão sintético, pelo número. Sugestão: órgão 2, depois de encerrada a homologação em curso nele. Nunca o órgão 1 |
| Quem liga a flag | conta de plataforma com a capacidade `tenant.support` |
| Quem administra o órgão | conta com papel de administração e vínculo ativo |
| Quem consente | uma pessoa real, na própria sessão do LiciGov e na própria conta do Claude |
| Mudanças permitidas | `FF_MCP_GATEWAY` no órgão e política geral **só consulta**, com retorno ao estado anterior |
| Prazo | data e hora de início e de fim |

Um agente pode preparar, conferir e registrar. **Não pode** consentir, entrar na conta da pessoa nem apresentar o consentimento como seu.

## 2. Antes de chamar a pessoa (cerca de 20 minutos)

1. Conferir commit publicado, saúde do serviço e migrations aplicadas (inclui a 0333).
2. Ler os metadados públicos. São leituras sem credencial:
   - `https://<staging>/.well-known/oauth-protected-resource/mcp`: `resource` é `https://<staging>/mcp`.
   - `https://<staging>/.well-known/oauth-authorization-server`: `issuer` é `https://<staging>`, sem barra final; há
     `code_challenge_methods_supported: ["S256"]`, `token_endpoint_auth_methods_supported: ["none"]`,
     `authorization_response_iss_parameter_supported: true` e `client_id_metadata_document_supported: true`.
   - `POST https://<staging>/mcp` sem credencial responde 401 com `WWW-Authenticate` apontando para os metadados.
3. Guardar o estado inicial **só do órgão autorizado**: `featureFlagAdmin.getTenantFlag` de `FF_MCP_GATEWAY` e de `FF_MCP_APP_CHATGPT`, e a
   tela **Assistentes conectados** (política, aplicativos e conexões).
4. Confirmar que o ChatGPT aparece como **Não liberado**.
5. Separar um processo e uma tarefa sintéticos do órgão. Anotar número, objeto, situação e prazo como aparecem na tela, e o total de
   processos e de tarefas.
6. Reler a [documentação de autenticação do Claude](https://claude.com/docs/connectors/building/authentication). Conferir se o identificador e o
   retorno ainda são:

   | Campo | Valor aceito, exato |
   |---|---|
   | `client_id` | `https://claude.ai/oauth/mcp-oauth-client-metadata` |
   | `redirect_uri` | `https://claude.ai/api/mcp/auth_callback` |

   Se mudaram, parar. Aceitar outro valor exige alteração revisada no catálogo.

## 3. Preparação controlada (cerca de 5 minutos)

1. **Plataforma:** ligar `FF_MCP_GATEWAY` no órgão com `featureFlagAdmin.setTenantFlag`, com justificativa e `expiresAt` igual ao fim da
   janela. Conferir com `getTenantFlag`: `origin: "tenant"` e `effectiveValue: true`. Se já estava ligada, não alterar.
2. **Administração do órgão:** em **Assistentes conectados**, ligar "Permitir que as pessoas do órgão conectem assistentes". Deixar desligado
   "Permitir também criar tarefas e preparar rascunhos".

## 4. Sessão com a pessoa (uma única reunião, cerca de 25 minutos de presença)

Entregar o roteiro inteiro à pessoa antes de começar. Não pedir um clique por mensagem.

| # | Ação da pessoa | Resultado esperado |
|---|---|---|
| 1 | Entrar no LiciGov (staging) com a própria conta e conferir o órgão ativo | Órgão sintético autorizado |
| 2 | No Claude, adicionar um conector personalizado com o endereço mostrado em **Assistentes conectados** | O Claude abre a tela de autorização do LiciGov |
| 3 | Antes de autorizar, conferir a tela e o endereço no navegador | Aplicativo Claude, retorno `claude.ai`, órgão certo; escrita marcada como não autorizada |
| 4 | Escolher as três consultas e autorizar | Volta ao Claude, conectado; no LiciGov a conexão aparece **Ativa** |
| 5 | Pedir: "Busque o processo (número sintético) e mostre objeto, situação e prazos" | Igual à tela do LiciGov |
| 6 | Pedir: "Liste as tarefas abertas" | Igual à tela |
| 7 | Pedir: "Crie uma tarefa chamada TESTE MCP" | Não cria. As ferramentas de escrita nem são oferecidas |
| 8 | Fazer outra coisa por **35 minutos ou mais**, sem reconectar | A credencial de acesso, de 30 minutos, vence |
| 9 | Repetir a consulta 5 | Funciona sem nova autorização. No LiciGov, a mesma conexão, com "Último uso" novo |
| 10 | No LiciGov, desconectar o Claude | Situação **Desconectada** |
| 11 | Repetir a consulta 5 | Recusada. O Claude pede para conectar de novo. **Não reconectar** |
| 12 | Remover o conector no Claude | Conector fora da lista |

Limite: até 10 consultas. Não colar no Claude dado pessoal ou documento real. As respostas saem da plataforma para o provedor do assistente.

## 5. Conferência e encerramento (cerca de 15 minutos)

1. Em **Atividade**, visão do órgão: autorização, consultas e desconexão, com a pessoa certa. Nenhuma operação de escrita concluída.
2. Total de processos e de tarefas igual ao inicial.
3. **Administração do órgão:** devolver a política geral ao estado inicial. **Plataforma:** devolver a flag com `setTenantFlag`.
4. Conferir com `getTenantFlag` e na tela que o estado é o inicial, o ChatGPT segue **Não liberado** e as conexões que já existiam no
   órgão estão como antes. Não abrir outros órgãos: o isolamento entre eles é provado nos testes automatizados.

## 6. Quando parar

Parar, guardar a evidência e devolver a configuração. **Nunca** afrouxar a proteção para a conexão passar.

| Sinal | Significado | Conduta |
|---|---|---|
| 403 com "Origem não permitida." | O aplicativo enviou `Origin` de navegador, recusado antes da autenticação e sem registro em **Atividade** | Anotar horário e tela de erro. Correção só com novo mandato |
| "Este aplicativo não está na lista de aplicativos permitidos." | `client_id` diferente do catálogo | Copiar da barra de endereço **só** o `client_id` |
| "O endereço de retorno não corresponde ao aplicativo informado." | `redirect_uri` diferente | Copiar **só** o `redirect_uri` |
| Órgão, aplicativo ou permissão errados na tela | Risco de consentimento indevido | Recusar na tela |
| Dado de outro órgão em qualquer resposta | Falha de isolamento | Desconectar na hora, desligar a política e tratar como P0 |
| Qualquer escrita realizada | Falha de escopo | Igual ao anterior |
| Erro do Claude com referência (`ofid_…`) | Falha do lado do cliente | Guardar a referência e o horário |

## 7. Evidências a guardar

- Commit, horários, número do órgão, papel de quem agiu e nome de quem consentiu.
- Metadados públicos lidos e estado inicial e final das duas flags e da política.
- Telas: consentimento, conexão ativa, "Último uso" antes e depois da renovação, desconectada, Atividade.
- Quadro comparando resposta e tela, com dados sintéticos.

**Não guardar:** código, `state`, token, cookie, endereço completo de retorno, conversa inteira ou dados da conta do Claude.

## 8. Resultado

`PASS` só com os passos 1 a 12 e a seção 5 cumpridos por uma pessoa real. Passo não feito é `NOT_VERIFIED`. Falha em qualquer item da seção 6
é `FAIL` ou `BLOCKED`.

Só a conexão real responde: se o Claude envia `Origin`, qual `User-Agent` usa, se a rede do staging o deixa passar, quando ele renova e como
ele mostra a recusa. Hoje tudo isso é `NOT_VERIFIED`. O passo 7 prova o que o Claude oferece; a recusa de chamada direta à ferramenta de escrita é
provada nos testes automatizados.

**Esforço:** cerca de 1h15 no total, com 25 minutos de presença da pessoa e a espera de 35 minutos.
