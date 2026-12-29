# Compatibilidade do MCP Gateway com o ChatGPT

**Situação:** `COMPATIBILITY_LOCAL_PASS` · `CONNECTION_REAL_NOT_VERIFIED` · **desligado em todos os órgãos**

O ChatGPT consta do catálogo fechado de aplicativos (`server/domain/mcp/clients.ts`) com a identidade e o endereço de retorno estáveis
publicados pela OpenAI, mas com `available: false`. A compatibilidade foi provada por testes locais, que o ligam só na memória do teste.
Nenhuma conta real foi conectada.

Desligado, o ChatGPT é recusado em qualquer órgão, sejam quais forem a flag e a política: tela de consentimento, autorização, recusa, troca
do código, renovação e uso, inclusive de conexão que já existisse. Só a revogação continua possível.

**Por que no catálogo:** a flag `FF_MCP_GATEWAY` e a política valem para o órgão, não para um aplicativo. Sem este bloqueio, todo órgão
habilitado para o Claude aceitaria também o ChatGPT. Ligar o ChatGPT muda o código, passa por revisão e exige homologação própria.

## Fonte e valores

Fonte: [OpenAI — Authentication](https://developers.openai.com/plugins/build/auth), consultada em 28/12/2026 e transcrita no mandato da
missão. O ambiente de desenvolvimento não acessa `developers.openai.com` nem `chatgpt.com`: a página e o documento do cliente não foram relidos
durante a implementação.

| Campo | Valor do catálogo, por comparação exata |
|---|---|
| Identificador (CIMD) | `https://chatgpt.com/oauth/client.json` |
| Endereço de retorno | `https://chatgpt.com/connector_platform_oauth_redirect` |
| Método no endpoint de token | `none`, com PKCE S256 |

O identificador é comparado com o catálogo. O servidor nunca busca esse endereço.

## Requisitos da identidade estável

| Requisito | Onde está | Prova |
|---|---|---|
| `authorization_response_iss_parameter_supported: true` | `authorizationServerMetadata` | teste de elegibilidade |
| `iss` em toda resposta redirecionada, em sucesso e recusa | `authorizationResponse`, única saída para o aplicativo | todos os aplicativos, três formatos de endereço |
| Mesmo emissor em `issuer`, `authorization_servers` e `iss`, sem normalizar | função `issuer` | comparação exata |
| Pedido inválido não redireciona | `validateAuthorizationRequest` | identificadores e retornos parecidos |
| PKCE S256, `state` intacto e `resource` conferido na autorização e na troca | `authorizationService` | recusas dirigidas |
| Audiência, papel, vínculo, política e flag relidos a cada chamada | `resolvePrincipal` | dois órgãos sintéticos, também com MySQL |

`resource` é opcional, como já era: ausente, a credencial nasce presa a este servidor; presente e diferente, o pedido é recusado.

## O que não é aceito

- Endereços por conexão: `https://chatgpt.com/connector/oauth/{callback_id}` e `https://chatgpt.com/oauth/{callback_id}/client.json`.
- Curingas, registro dinâmico, `private_key_jwt` e o antigo identificador provisório `licigov-chatgpt`.
- Requisições a `/mcp` com cabeçalho `Origin` de outro site, inclusive `https://chatgpt.com`. Não se sabe se o ChatGPT envia esse cabeçalho.

Se a tela de gerenciamento do ChatGPT mostrar valores diferentes dos desta página, a conexão falha com "aplicativo não permitido" ou
"endereço de retorno não corresponde". A correção é uma decisão nova, não um ajuste na hora.

## Como repetir a prova

```bash
pnpm exec vitest run exp-v21-b
# Com MySQL descartável, já migrado (pnpm db:migrate:release):
DATABASE_URL=... pnpm exec vitest run server/__tests__/integration/exp-v21-b-gateway-mysql-smoke.test.ts
```

`server/__tests__/fixtures/chatgpt-client-metadata.json` não é cópia do documento publicado.
Identificador, retorno e método `none` vêm da fonte acima. `client_name`, `grant_types`, `response_types` e a preferência singular
`private_key_jwt` são hipóteses do teste.

## Roteiro da homologação real (não executado)

Exige autorização própria, versão publicada em staging e um único órgão sintético. Só consulta.

Antes de tudo, uma mudança revisada liga o ChatGPT no catálogo (`available: true`). Ela alcança **todo** órgão com flag e política ligadas:
conferir quais são, ou definir antes uma autorização por aplicativo e órgão.

1. Registrar a versão publicada e conferir que `/.well-known/oauth-authorization-server` e `/.well-known/oauth-protected-resource/mcp` mostram o mesmo emissor.
2. Uma pessoa autorizada liga a flag no órgão sintético. A administração do órgão liga a política **somente para consulta**.
3. Criar o conector no ChatGPT com o endereço `/mcp`. **Antes de autorizar**, comparar na tela de gerenciamento o identificador e o retorno com a tabela acima. Se diferirem, parar.
   Se a criação já falhar com 403 e a mensagem "Origem não permitida.", o ChatGPT enviou o cabeçalho `Origin`: parar e registrar. Essa recusa vem antes da autenticação e não aparece na trilha do LiciGov.
4. Uma pessoa lê a tela de consentimento, confere o nome "ChatGPT", o retorno `chatgpt.com` e o órgão sintético, e autoriza. Nenhuma automação faz isso.
5. Pedir uma consulta simples e conferir o resultado com a tela do LiciGov. Conferir a trilha de uso.
6. Pedir uma alteração. As ferramentas de escrita não devem aparecer para o ChatGPT, e nada pode ter mudado no LiciGov.
7. Aguardar mais de 30 minutos e repetir a consulta, para provar a renovação.
8. Desconectar no LiciGov e confirmar que a consulta seguinte falha.
9. Remover o conector no ChatGPT, desligar a política e a flag, e conferir as duas.

Um 403 com `access_denied` tem outra causa: flag, política ou vínculo da pessoa. Liberar uma origem exige decisão própria.
