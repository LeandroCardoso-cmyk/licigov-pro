# Compatibilidade do MCP Gateway com o ChatGPT

**Situação:** `COMPATIBILITY_LOCAL_PASS` · `CONNECTION_REAL_NOT_VERIFIED` · **desligado em todos os órgãos**

O ChatGPT consta do catálogo fechado de aplicativos (`server/domain/mcp/clients.ts`) com a identidade e o endereço de retorno estáveis
publicados pela OpenAI. Estar no catálogo não autoriza: ele só funciona no órgão em que a plataforma o liberou **e** a administração do
órgão o habilitou, e só para consulta. Regras, armazenamento e forma de ligar e desligar:
[MCP_APP_TENANT_CONTROL.md](MCP_APP_TENANT_CONTROL.md).

A compatibilidade foi provada por testes locais. Nenhuma conta real foi conectada.

## Fonte e valores

Fonte: [OpenAI — Authentication](https://developers.openai.com/plugins/build/auth), consultada em 28/12/2026 e transcrita no mandato da
missão. O ambiente de desenvolvimento não acessa `developers.openai.com` nem `chatgpt.com`: a página e o documento do cliente não foram relidos.
Em 30/12/2026, uma busca restrita aos domínios da OpenAI trouxe resumos dessa documentação: o servidor que publica o emissor e devolve `iss`
recebe o retorno estável da tabela, e `https://chatgpt.com/oauth/client.json` aparece como identificador em um exemplo. É indício, não leitura
direta. A conferência definitiva é na tela de gerenciamento do ChatGPT, antes de autorizar.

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
pnpm exec vitest run exp-v21-b mcp-app-tenant-control
# Com MySQL descartável, já migrado (pnpm db:migrate:release):
DATABASE_URL=... pnpm exec vitest run server/__tests__/integration/exp-v21-b-gateway-mysql-smoke.test.ts
```

`server/__tests__/fixtures/chatgpt-client-metadata.json` não é cópia do documento publicado.
Identificador, retorno e método `none` vêm da fonte acima. `client_name`, `grant_types`, `response_types` e a preferência singular
`private_key_jwt` são hipóteses do teste.

## Homologação real (não executada)

Exige autorização própria. Roteiro: [HOM-MCP-CHATGPT-01](../ops/HOM_MCP_CHATGPT_01.md).
