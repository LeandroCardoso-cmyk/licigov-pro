# PROMPT 12: integridade cognitiva e proveniência dos copilotos (relatório consolidado)

> Dossiê versionado da entrega do PR #361 (`fix/cognitive-evidence-integrity`), consolidado no PROMPT 11.2 a partir da
> descrição do PR, que antes era a única cópia. Evidências produzidas por agente são `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.
> Plano de verificação de contaminação histórica: [`GOV-017_HISTORICAL_CONTAMINATION_READONLY_PLAN.md`](GOV-017_HISTORICAL_CONTAMINATION_READONLY_PLAN.md) (não executado).

## Objetivo
Correção da integridade cognitiva e da proveniência dos copilotos (Prompt 12): GOV-017, GOV-018, GOV-019, GOV-020, IA-024, IA-025, IA-026. Base: `staging` @ `e674f2e`.

## Causa
- **GOV-017:** `institutionalRetrievalService` devolvia conteúdo FIXO (ex.: "processo 2024/0042", "TR-2024/0001") atribuído a qualquer órgão como se fosse o histórico dele.
- **GOV-018:** a "confiança 85%" era aritmética sobre relevâncias fixas, sem calibração.
- **GOV-019:** uma falha da IA virava silenciosamente uma "recomendação" montada a partir das evidências.
- **GOV-020:** esse texto chegava ao formulário da justificativa e às minutas como se fosse redação da IA.
- **IA-024:** a resposta efetiva da IA era descartada.
- **IA-025:** o `ContextPackage` era calculado e não era repassado.
- **IA-026:** três execuções cognitivas por sugestão.

## O que muda
- **Recuperação:** só evidência real.
  - Base normativa vem do corpus oficial (trechos verbatim, escopo por tenant).
  - Conhecimento institucional vem do Knowledge Graph do próprio órgão, com filtro duplo por `organizationId`.
  - Documentos/TRs/histórico/templates sem fonte real devolvem `[]`.
  - O prompt declara explicitamente a ausência de evidência institucional.
- **Estado da análise:** a confiança percentual foi substituída por `analysis` (`completed | partial | evidence_only | failed`, contagens de copilotos e cobertura de evidências), em `shared/copilotAnalysis.ts`.
  - É consumido por Contratação Direta, Contratos, Parecer e Workspace (servidor e cliente).
  - Minutas antigas continuam legíveis (`confidence` legado, somente leitura).
- **Falha explícita:** o erro do provider é registrado (tenant + correlationId) e propagado como `failed`, nunca como análise.
- **Sugestão de justificativa (Contratação Direta):**
  - Uma única execução com fatos declarados do processo, instruções, structured output, `contextPackage` e ator.
  - Parse fail-closed (JSON + Zod strict).
  - Citações conferidas contra o corpus, por sentença e na forma canônica; as inexistentes são removidas.
  - Números e valores não declarados são marcados `[REVISAR]`.
  - Nada é persistido sem o aceite humano (inalterado).
- **Minuta de contrato:** os itens recuperados aparecem como evidência para a redação, não como cláusulas. Rodapé e timeline refletem o estado real da análise.
- **Isolamento:** um `ContextPackage` de outro órgão é recusado (fail-closed).
- **Plano read-only** de verificação de contaminação histórica: `docs/audits/GOV-017_HISTORICAL_CONTAMINATION_READONLY_PLAN.md` (**não executado**).

## Testes
- `tsc --noEmit` 0; `eslint --max-warnings 0` nos arquivos alterados: 0; `pnpm build` OK (1º commit).
- Novo `prompt12-cognitive-evidence-integrity.test.ts` (28 testes), cobrindo:
  - reprodução do GOV-017;
  - isolamento do KG;
  - falha total e parcial;
  - IA-025 e IA-026;
  - saneamento e fail-closed;
  - aceite humano;
  - casos da auditoria.
- Novo smoke MySQL `prompt12-cognitive-integrity-mysql-smoke.test.ts` (órgãos sintéticos 960905/960906), incluído na CI.
- Suíte completa sem DB (1º commit): 500 arquivos, 9.083 testes, 0 falhas. Suítes afetadas após as correções da auditoria: 23 arquivos, 658 testes. Smokes MySQL 8 isolados: 8 arquivos, 163 testes.
- **Qualidade real da IA: NOT_VERIFIED.** Só foram usados o provider mock e stubs, que comprovam o mecanismo, não a qualidade da redação.

## Auditoria independente (read-only)
- P0: nenhum.
- P1: 4 achados, todos corrigidos no 2º commit, com testes:
  - citações em forma variada;
  - remoção que apagava o texto em volta;
  - `R$` sem separador de milhar;
  - minuta rotulada como "gerada por IA".
- P2: backlog (busca LIKE do KG, writer de datetime do KG, normas estaduais para órgãos de outros estados, mock contado como análise, endpoints do Copilot Center com `confidence`, componentes demo não roteados).

## Fora do escopo
Nenhum dado histórico foi alterado. Nenhum banco remoto foi acessado. Nenhuma mudança em ambiente, secrets ou flags. Não declara STAGING_READY: é necessária a re-homologação humana.

## Integração com o Prompt 11 (PROMPT 11.2)

- **Integração:** feita por merge de `staging` (PR #362 de dependências + PR #360 do Prompt 11). Os conflitos textuais ficaram restritos a `graphify-out/*`, regenerados pelo wrapper canônico. O `ci.yml` foi mesclado sem conflito e mantém os dois smokes (INT-001 e Prompt 12).
- **Auditoria independente da integração** (somente leitura). Parecer: **APTO COM RESSALVAS**, sem P0 e sem P1 causado pela integração. Pontos verificados:
  - o mock provider não muda o resultado dos testes do Prompt 11;
  - recuperação de evidência e grounding usam o mesmo corpus e o mesmo validador de citações;
  - o piso `operator` de `aiAssistant` e `drafting` foi preservado;
  - a correção do GOV-017 se mantém;
  - valores monetários e replay seguem coerentes entre as duas entregas.
- **P1 preexistente corrigido no PROMPT 11.2:** rotas de IA ainda acionáveis pelo Visualizador.
  - `copilot.createSession`, `executeCopilot`, `compareRecommendations` e `closeSession` passam a exigir `orgRoleProcedure("operator")`.
  - `legalOpinionWorkspace.loadReasoning` passa a exigir `orgRoleProcedure("operator")`, e o cliente só solicita o Reasoning para operador ou acima.
  - Regressão coberta no cenário 7 do smoke `p11-int001-…` (Visualizador recebe FORBIDDEN).
- **P2 registrados para o backlog:**
  - trechos de orientação e manual (TCU, Prejulgado 27 do TCE-PR) classificados como `norma_oficial` em `institutionalRetrievalService`, o que contradiz o GOV-009;
  - `price.referenceValue` de justificativa anterior a 20/10/2026 enviado à IA sem `assertPriceLineageStillEligible`, risco da mesma família do GOV-017;
  - Knowledge Graph gravável por viewer e tratado como "conhecimento institucional";
  - correlationId fixo em `retrieveFromLegal`;
  - `confidence` percentual ainda exposto em `compareRecommendations` e em componentes legados.
