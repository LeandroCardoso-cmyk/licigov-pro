# COMMERCIAL-GOVERNANCE-FAST-01 — relatório único

> Conta C1 · branch `claude/commercial-readiness-01` (Draft #425 → staging) · 20/12/2026.
> Evidência de automação: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. As "duas pessoas" dos testes de D2 são **duas contas técnicas de fixture**: provam o mecanismo, nunca a existência de duas pessoas.

## 1. Decisão do Owner registrada
O Owner aprovou, no cartão de decisão da thread, **D2** (recuperação excepcional de acesso de órgão sem administrador ativo) e **D3** (alertas de coerência contrato × cliente × licença). **D1** (MFA/rollout), **D4** (preços/oferta/contrato/usuário-piloto) e **D5** (HOM humana do Control Center) seguem pendentes e são decisões humanas separadas; nada neste lote depende delas.

## 2. D3 — alertas informativos de coerência
Entregue (sem migration, sem flag, sem escrita):
- `computeCoherenceAlerts` (puro) + `loadCoherenceSnapshot` (somente `select`, derivado do estado canônico: licença vigente, cliente 1:1 por organização, contratos, último `reason` de concessão/renovação). Três tipos: licença ativa sem cliente; licença ativa sem contrato vigente (subtipos: nenhum, agendado, rascunho, vencido, encerrado; contrato ativo sem término = indeterminado, conta como vigente); cliente suspenso/encerrado com licença ativa.
- Estados que concedem operação seguem `licenseStateAllowsNewOperations` (ativa, a vencer, reativada). Cliente em onboarding/prospect sem contrato é só informativo.
- Visível apenas a quem tem `licensing.manage` (Owner incluso); **painel somente**, nenhum e-mail novo (`PANEL_ONLY_ALERT_TYPES`). Nenhuma mudança de licença/cliente/contrato; `licenseEffect: none` intocado.
- **Exceção justificada: "não comprovada".** Não existe campo próprio; o sistema **não infere** exceção de texto livre. O `reason` da concessão aparece só como contexto. Menor extensão a deliberar (fora deste lote): um registro de exceção comercial (motivo estruturado + vigência) por licença.
- Cliente encerrado com licença ativa sai como `critical` (decisão de severidade minha; ajustável).

## 3. D2 — recuperação excepcional de acesso
**Discovery.** `tenant.support` é acesso técnico sem autoridade institucional e SECURITY-02 proíbe a plataforma de conceder vínculo (só bootstrap `owner` de órgão sem membros). Nenhum mecanismo existente restaurava administrador. Reutilizado sem migration: ledger append-only `institutional_decisions` (CAS por revisão, idempotência, quem registrou), `createInvitation`/aceite canônicos, auditoria do Control Center na mesma transação e autoridade de plataforma relida sob trava.

**Fluxo** (`controlCenter.accessRecovery.*`, exclusivo de Owners): `request` (referência verificável do pedido/autoridade do órgão + justificativa) → `confirm` (2º Owner ≠ solicitante, mesma referência, atestação literal) → `issueInvitation` (convite `admin`, token só por e-mail) → **aceite**, que revalida tudo **sob a trava do órgão na mesma transação do vínculo** e consome a autorização (`executada`). `revoke` por qualquer Owner enquanto não consumida. Confirmação vale 7 dias.

**Recusas (testadas):** sem 2º Owner ativo (indisponível por desenho), órgão inexistente/inativo/sem vínculos, administrador ativo existente, alvo já membro ativo / conta da plataforma / um dos Owners, entrada inválida, solicitante = confirmador, referência divergente, confirmação vencida, revogada, já consumida, Owner rebaixado no meio da cadeia, replay com conteúdo divergente (CONFLICT), usuário comum/anônimo/admin sem Owner (FORBIDDEN). Só papel `admin` (nunca `owner`); sem senha, sem personificação, sem acesso a dados do órgão, sem efeito em outros órgãos.

**Dependência real (bloqueio de uso, não de código):** a recuperação só funciona com **dois Owners ativos e humanos distintos**. Hoje a plataforma tem um Owner conhecido; enquanto não houver segundo Owner legítimo, o fluxo fica fail-closed. Designar o 2º Owner é decisão do Owner (fora deste lote). A independência entre as pessoas é atestação organizacional registrada, não prova do sistema.

**Não entregue (próximo incremento):** tela no Control Center para o fluxo (hoje só API Owner-only) e a HOM humana.

## 4. Corrida "último admin" (`assertNotLastActiveAdmin`)
**Demonstrada:** duas desativações cruzadas simultâneas deixaram o órgão sem administrador em **12/12** tentativas (verificar-depois-agir fora da transação). **Corrigida** no escopo: `mutateMemberGuardingLastAdmin` trava a linha do órgão, relê alvo e contagem sob a trava e muda na mesma transação (`updateMemberRole`, `removeMember`, `deactivateMember`). Prova: 12 rodadas, em cada uma exatamente 1 sucesso e 1 `LAST_TENANT_ADMIN`, sempre 1 admin restante.

## 5. Evidências (banco MySQL descartável local, dados sintéticos; org 1 não tocada)
| Verificação | Resultado |
|---|---|
| Unit D3 + D2 domínio | 15 + 15 verdes |
| Smoke MySQL D2 (13 testes: acesso, negativos, fluxo completo com conta existente e nova, revogação, validade, Owner rebaixado, concorrência de pedidos/confirmações, aceite × revogação, administrador que reaparece, isolamento, caminho normal preservado, último admin) | 13/13, estável em 3 execuções |
| Regressão dirigida (convites, onboarding, organizações, SECURITY-02, ADMIN-4/5/6, ledger de decisões, `pnpm test` unit) | ver §7 |
| typecheck / eslint (arquivos alterados) | limpos |

## 6. Auditor independente (somente leitura)
Sem P0. **P1-1** (teste do último admin podia passar sem exercitar a trava) → corrigido (exige 1 sucesso + 1 `LAST_TENANT_ADMIN` por rodada). P2 corrigidos: rebaixamento sempre via guard; `status` sem `FOR UPDATE`; prefixo de idempotência do consumo reservado e erro de corrida tratado; `validateDecisionRequest` aplicado; replay compara `name`; atestação persistida; texto neutro nas fixtures; testes unitários de domínio. **P2 mantidos como backlog:** auditoria `invite` gravada antes do `createInvitation` (rastro sem convite se ele falhar); possível deadlock entre aceite normal e guard (fail-closed, sem retry); pedido `solicitada` sem validade (fatos reavaliados na confirmação); `logActivity` do órgão registra o Owner da plataforma (transparência desejada, confirmar); `removeMember`/`deactivateMember` ainda em `orgRoleProcedure` (pré-existente).

## 7. Segurança e isolamento
Sem migration, schema, flag, segredo, env, política, RBAC estrutural, licença real ou convite/e-mail reais (e-mail só no provider fake). Nenhuma escrita em staging/produção/tenant remoto/org 1. Não toquei #419/#421/#422/#423 nem branches de C2/C3. Nada de merge/deploy. O CI inclui o novo smoke D2 (`ci.yml`).

## 8. Não verificado
Browser/UX, convite e e-mail reais, HOM humana do Control Center e qualquer prova de que dois Owners são pessoas distintas: **NOT_VERIFIED**. Integração em staging só após o fim do congelamento de C2 e autorização específica.

## 9. Próximo incremento
HOM humana do Control Center (D5), designação do 2º Owner (decisão do Owner) e tela do fluxo D2; integração serial em staging depois do descongelamento de C2.
