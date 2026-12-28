# Expansão v2.1 — base comum e divisão por caminho

Contrato técnico das frentes A, B, D e E. A frente de vídeo está fora da engenharia: nenhum código, dependência ou etapa de CI.
Este arquivo descreve só código. Estado, decisões e evidências ficam no registro de coordenação.

## Base

- Nasce de `staging` em `60f51cead27563ecf7b2005634fda0caf311f228` (árvore `4c121b424e6fd82e555b0452d3a0d401dab06659`).
- Não contém e não importa ramos da Minuta Assistida. Se ela entrar em `staging`, só a C1 traz o novo `staging` para cá.
- Ramos: `coord/expansao-v21-base` (contrato), `feat/expansao-v21-c1-assistente` (E), `feat/expansao-v21-c2-julgamento` (A),
  `feat/expansao-v21-c3-mcp` (B), `feat/expansao-v21-c3-control` (D), `integration/expansao-v21` (só C1).

## Quem escreve onde

| Dono | Caminhos |
|---|---|
| **C1 (comum)** | `drizzle/**`, `server/routers.ts`, `server/_core/**`, `server/services/aiExecutionEngine.ts`, `server/services/cognitive/**`, `server/services/institutionalIntegration/**`, `server/domain/institutionalIntegration/**`, `server/services/institutionalTemplates/**`, `server/domain/institutionalTemplates/**`, `server/domain/cognitiveTask.ts`, `server/domain/businessDomain.ts`, `server/services/moduleLicense*`, `server/services/aiUsageMeter.ts`, `server/parsers/**`, `server/services/*ngestion*`, `client/src/App.tsx`, `client/src/components/DashboardLayout.tsx`, `client/src/config/**`, `package.json`, `pnpm-lock.yaml`, `.github/**`, `graphify-out/**` |
| **C1 (E)** | `**/institutionalConsultation*`, `**/assistant*`, `client/src/components/tirar-duvidas/**`, `client/src/pages/TirarDuvidas.tsx`, testes `exp-v21-e-*` |
| **C2 (A)** | `server/domain/bidJudgment/**`, `server/services/bidJudgment/**`, `server/db/bidJudgment*.ts`, `server/routers/bidJudgmentRouter.ts`, `client/src/components/judgment/**`, `client/src/pages/CentralJulgamento*.tsx`, testes `exp-v21-a-*` |
| **C3 (B)** | `server/mcp/**`, `server/domain/mcp/**`, `server/services/mcp/**`, `server/db/mcp*.ts`, `server/routers/mcpConnectionsRouter.ts`, `client/src/components/integrations/**`, testes `exp-v21-b-*` |
| **C3 (D)** | `server/routers/controlCenter{Finance,Insights}Router.ts`, `server/db/controlCenterInsights.ts`, `server/db/aiUsage.ts`, `server/domain/controlCenterAlerts.ts`, `server/services/controlCenterAlertsService.ts`, `client/src/components/control-center/**`, `client/src/pages/control-center/**`, testes `exp-v21-d-*` |

Precisa de um arquivo da C1? Publique no registro o patch e o motivo. A C1 aplica na base ou na integração. Enquanto isso, siga no que não depende dele.

## Banco

- Só a C1 escreve `drizzle/schema.ts`, migrations e journal. Só mudança aditiva, provada em MySQL descartável.
- Números definitivos: **0329** E, **0330** B (MCP), **0331** D (Control Center), **0332** A (Central), todos publicados pela C1 em `integration/expansao-v21`. A troca em relação à reserva inicial evita um buraco no journal enquanto a Central não pede tabelas.
- C2 e C3 publicam a tabela pedida (colunas, chaves, índices, por quê não serve uma existente) e programam contra uma interface de
  repositório, com implementação em memória nos testes, até a C1 publicar a migration na base.
- Toda tabela de órgão tem `organization_id NOT NULL`, e toda consulta filtra por ele.

## Contratos comuns

1. **IA:** só por `executeCognitiveTask`. Tarefa nova é pedida à C1. Entradas de anexo ou licitante são dado, nunca instrução.
   Saída estruturada com `responseSchema`, revalidada no servidor. Falha, corte e provedor de teste nunca aparecem como resposta completa.
2. **Consumo:** `recordAiUsage` já é chamado pelo motor, com órgão, tarefa e `correlationId`. Não contar de novo. Custo desconhecido fica desconhecido, não zero.
3. **Arquivos:** `validateUploadContent` + `parserRegistry` com `extractionMode: "document"`, que traz página de origem por bloco.
   PDF sem texto termina em `OCR_REQUIRED`, visível para a pessoa.
4. **Permissão:** `tenantProcedure` para leitura, `orgRoleProcedure("operator")` para trabalho preparatório. Nada desta expansão usa `institutionalProcedure`: não há ato oficial.
5. **Liberação:** A e B nascem desligadas por órgão (`FF_JUDGMENT_CENTRAL`, `FF_MCP_GATEWAY`, por `isFeatureEnabled`). Sem linha na tabela de flags, ficam desligadas. Ninguém altera flag em ambiente compartilhado.
6. **E → A:** o Tira Dúvidas só encaminha. O destino é declarado em `server/domain/assistantHandoff.ts`; A aparece como indisponível até a C1 integrar a fatia.
   A nunca é acionada por texto de conversa.
7. **B → domínios:** ferramenta chama o mesmo serviço que a tela usa, com o mesmo papel e órgão. Lista fechada de ferramentas. Nenhuma emite, aprova, assina, habilita, julga ou publica.

## Fixtures

Só dados sintéticos e identificados como tal, em banco descartável. Nenhum dado da organização 1. Texto neutro: nada de "conferido" ou "revisado" sem pessoa.

## Entrega de cada fatia

PR em rascunho contra `coord/expansao-v21-base`. A CI não roda sozinha nessa base: dispare `ci.yml` no seu ramo com `lint_base=coord/expansao-v21-base`.
No registro: base, HEAD, PR, execução da CI, comandos e resultados, achados da auditoria, limites e o que ficou `PARTIAL`, `BLOCKED` ou `NOT_VERIFIED`.

Ordem de integração: E1, depois A1 e A2 junto com B1, D1 e D2, depois E2, E3, A3, A4, B2, B3, D3 e D4. A ordem não impede trabalho em paralelo.
