# MCP Gateway: habilitação por órgão e aplicativo

**Situação:** implementado e provado localmente. O ChatGPT está desligado em todos os órgãos. Nenhuma conexão real foi feita
(`CONNECTION_REAL_NOT_VERIFIED`).

## O que cada controle decide

| Camada | Quem decide | Onde fica | Claude e Claude Code | ChatGPT |
|---|---|---|---|---|
| Reconhecimento | Código revisado | `server/domain/mcp/clients.ts`: `available`, identidade e retorno exatos | sim | sim |
| Flag geral | Plataforma, por órgão | `FF_MCP_GATEWAY` | exigida | exigida |
| Política geral | Administração do órgão | `mcp_org_policies` | exigida | exigida |
| **Liberação do aplicativo** | Plataforma, por órgão | `FF_MCP_APP_CHATGPT` em `tenant_feature_flags` | não se aplica | **exigida** |
| **Habilitação do aplicativo** | Administração do órgão | `mcp_org_app_policies` | não se aplica | **exigida** |
| Consentimento | Cada pessoa, na tela | `mcp_connections` | exigido | exigido |
| Vínculo e papel | Órgão | `organization_members` | relidos a cada chamada | relidos a cada chamada |

Todos valem juntos. Estar no catálogo é ser reconhecido, não autorizado. A liberação da plataforma não substitui a decisão do órgão, e
nenhuma das duas substitui o consentimento da pessoa.

## Regras que não mudam

1. **Sem herança.** `isExplicitlyEnabledForTenant` lê só o registro do próprio órgão, tanto da liberação quanto da flag geral. Valor global,
   percentual parcial e registro vencido não servem ao ChatGPT. A leitura não usa cache.
2. **Sem linha, desligado.** A migration 0333 não cria nenhuma habilitação. Erro de leitura recusa.
3. **Só consulta.** `maxScopes` é o teto do ChatGPT em qualquer órgão, mesmo com a escrita liberada na política geral. A administração
   escolhe quais das três consultas permitir. Ferramenta fora do teto não aparece na lista e é recusada pelo executor, com registro.
4. **Uma regra só.** `clientAccess` responde pela tela, autorização, troca do código, renovação e cada chamada ao `/mcp`.
5. **O órgão vem do servidor:** da sessão, ao consentir, e da conexão gravada, no uso. Nunca do que o aplicativo informa.
6. **Religar não ressuscita.** Ver abaixo.

## Desligar e religar

Cada conexão do ChatGPT guarda `grant_key`: resumo da versão da habilitação (`row_version`) e do vínculo da pessoa (`id` e `updatedAt`)
no momento do consentimento. A cada uso e renovação o resumo é recalculado. Se mudou, a conexão termina e a resposta é 401. Conexão usada
enquanto o ChatGPT está desligado recebe 403 e também termina.

A habilitação guarda ainda a versão da política geral em que foi decidida (`general_row_version`) e só vale enquanto as duas coincidirem. Se
alguém mudar só a política geral, como faz um build anterior, o ChatGPT fica desligado até nova decisão do órgão.

| Mudança | Efeito nas conexões do ChatGPT no órgão | Para voltar |
|---|---|---|
| Órgão desliga, religa ou muda as consultas | terminam na mesma transação | novo consentimento |
| Órgão liga ou desliga só a escrita, na política geral | continuam, ainda só para consulta | nada |
| Órgão desliga a política geral | terminam, e o ChatGPT também é desligado | religar a política **e** o ChatGPT, e novo consentimento |
| Plataforma desliga ou religa a liberação ou a flag geral | terminam na mesma transação | novo consentimento |
| Liberação vence | recusadas na hora | nova liberação encerra as antigas; novo consentimento |
| Plataforma prorroga liberação ainda vigente | continuam | nada |
| Pessoa suspensa, reativada ou com papel trocado | recusadas; terminam no uso seguinte | novo consentimento |

Nada disso toca conexões do Claude, do Claude Code ou de outros órgãos: `grant_key` fica nulo para aplicativos sem controle próprio.
Revogar, pela tela ou pelo aplicativo, funciona com o ChatGPT desligado.

**Limite de consistência.** Para o ChatGPT, todas as decisões e o vínculo são relidos no banco a cada chamada. A flag geral também passa pelo
cache comum, de até 60 segundos por instância: ao religá-la, outra instância pode recusar por esse tempo, sem encerrar a conexão. Para o
Claude, a flag geral segue a regra anterior, com o mesmo cache.

## Quem altera e o que fica registrado

- **Liberação:** `featureFlagAdmin.setTenantFlag`, com a capacidade `tenant.support`, justificativa, chave de idempotência e prazo opcional.
  Em produção a escrita desta flag é recusada: levar o ChatGPT à produção exige decisão e código próprios.
- **Habilitação:** `mcpConnections.setAppPolicy`, em **Assistentes conectados**. Exige papel de administração com vínculo real no órgão,
  o órgão lido na tela igual ao da sessão, e a versão lida (`expectedRowVersion`). Versão antiga recebe conflito. Repetir o mesmo estado
  não muda nada nem derruba conexões.
- **Trilha:** a mudança, o fim das conexões e os registros são gravados juntos ou não são gravados. `activity_logs` guarda pessoa, órgão,
  aplicativo, estado anterior e posterior, consultas, conexões encerradas e identificador de correlação. Quando a mudança é da plataforma, o
  registro da flag traz o aplicativo, a nova versão e quantas conexões terminaram. `mcp_access_log` mostra a
  mudança em **Atividade**. Nenhum dos dois guarda código, token ou conteúdo.

## Banco

Migration `0333_mcp_app_policies`: tabela `mcp_org_app_policies` (chave: órgão e aplicativo) e coluna anulável `mcp_connections.grant_key`.
É aditiva e pode ser reaplicada. Não preenche dados. O build anterior ignora as duas estruturas.

- **Antes de aplicar:** passo de release (`pnpm db:migrate:release`), com autorização. O servidor não altera o banco ao iniciar.
- **Voltar atrás, nesta ordem:** (1) desligar `FF_MCP_APP_CHATGPT` nos órgãos em que estiver ligada, o que encerra as conexões do ChatGPT;
  (2) publicar o build anterior. Nele o ChatGPT é recusado em todo órgão. Não é preciso desfazer a migration. **Não pular o passo 1:** o build
  anterior altera a flag geral sem encerrar conexões, e uma conexão antiga ainda no prazo poderia valer de novo quando o build atual voltasse.

## Ligar em um órgão (só com autorização própria)

1. Confirmar órgão, versão publicada e aplicativo. O órgão 1 é real e fica fora de qualquer teste.
2. A plataforma libera `FF_MCP_APP_CHATGPT` para aquele órgão, **com prazo de vencimento** e justificativa. `FF_MCP_GATEWAY` também precisa
   estar ligada no próprio órgão. Não há tela para essas flags: usa-se a procedure `featureFlagAdmin.setTenantFlag`, e antes e depois dela
   `getTenantFlag`, conferindo `organizationId`, `flagName`, `origin: "tenant"` e `effectiveValue`.
3. A administração do órgão abre **Assistentes conectados**, liga a política geral **sem escrita** e habilita o ChatGPT. O aviso
   mostra órgão, aplicativo, destino dos dados e consultas.
4. Cada pessoa autoriza a própria conexão.

Para desligar: a administração do órgão desliga o ChatGPT. Em seguida a plataforma retira a liberação. Qualquer uma das duas já basta para
impedir o uso.

Roteiros: [HOM-MCP-CLAUDE-01](../ops/HOM_MCP_CLAUDE_01.md) e [HOM-MCP-CHATGPT-01](../ops/HOM_MCP_CHATGPT_01.md).

## Limites conhecidos

- **SQL avulso nas flags é proibido.** Não passa pelos serviços e não sobe a versão: uma conexão que ninguém usou enquanto estava desligado
  poderia voltar a valer. O mesmo vale para a flag geral alterada por um build anterior (ver "Voltar atrás").
- O vínculo tem precisão de um segundo: suspender e reativar dentro do mesmo segundo da última alteração não é percebido.
- Uma consulta já em andamento quando o ChatGPT é desligado termina; a seguinte é recusada.
- Acrescentar outro aplicativo controlado exige uma entrada no catálogo com `control`. Nada mais.

## Como repetir a prova

```bash
pnpm exec vitest run mcp-app-tenant-control exp-v21-b
# Com MySQL descartável, já migrado (pnpm db:migrate:release):
DATABASE_URL=... pnpm exec vitest run --no-file-parallelism \
  server/__tests__/integration/exp-v21-b-gateway-mysql-smoke.test.ts \
  server/__tests__/integration/exp-v21-migrations-mysql-smoke.test.ts
```
