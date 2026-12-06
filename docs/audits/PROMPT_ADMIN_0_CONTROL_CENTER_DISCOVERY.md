# PROMPT ADMIN-0 — Discovery do LiciGov Control Center e Gestão Comercial Institucional

> **Natureza:** investigação e planejamento. **Nenhum** código de produção alterado, nenhuma migration criada, nenhum push/PR/merge/deploy, nenhum acesso de escrita remoto, nenhuma operação sobre a organização 1, nenhum e-mail enviado.
> **Data:** 06/12/2026 · **Branch:** `claude/licigov-control-center-discovery-6gnh5r` (versionado no ADMIN-0.1, commit exclusivamente documental)
> **Reproduções:** exclusivamente em MySQL 8.0.46 **local e descartável** (bancos `lg_main` e `lg_stg` criados nesta sessão via migrations de cada ramo), organizações sintéticas `996401/996402`, usuários `syn-*@teste.local`.
> **Método:** três investigadores somente leitura em paralelo (A: segurança/RBAC/licenciamento; B: comercial/documentos/faturamento; C: interfaces/indicadores/automações) + integrador, que conferiu os achados P0/P1 no código e os reproduziu localmente. Divergências entre investigadores foram resolvidas no código (ver nota em §D).

---

## A. Resumo executivo

1. **Não existe hoje um Control Center.** Existe um conjunto de telas administrativas soltas, sem layout próprio e sem guarda de rota por papel: `/admin` (parcial), `/admin/organizacoes` (**funcional** — onboarding com convite do owner), `/admin/propostas` = `/gestao-comercial` (lista + registro de empenho), `/admin/documentos` (**upload quebrado**), `/admin/ai-costs` (tela sem dados: rastreador nunca é chamado), `/admin/platforms` e `/admin/publication-logs` (funcionais, fora do comercial).
2. **Domínio comercial atual = uma tabela de manifestação de interesse** (`proposal_requests`) com **um** empenho e **um** contrato por linha, **sem vínculo com `organizations`**. Não há entidade de cliente, contrato comercial, empenho múltiplo, nota fiscal, recebimento, competência ou histórico de licença.
3. **Segurança — main precisa de hotfix seletivo** (já corrigido na staging, **não** promovido):
   - **B1 reproduzido localmente:** na main, um **viewer** de um órgão **ativa licença `enterprise` até 2099** e **desativa** módulos do próprio órgão. Sem tenant cruzado. A ativação só falha por acidente em MySQL com `STRICT_TRANS_TABLES` (bug de `DATETIME` independente); a **desativação funciona em qualquer modo**. Hoje o impacto é limitado porque **a licença não é aplicada no backend de nenhum módulo** — mas o registro de licença fica adulterável e sem auditoria.
   - **B2 confirmado:** na main, "Ativar assinatura" grava `subscriptions.userId = proposalId` (assinatura ativa de 1 ano para um usuário aleatório). Só admin dispara. Staging desativou (LR-03).
4. **Integridade comercial — aberto também na staging (P0 de integridade):** `valorEmpenho` em reais gravado em coluna de **centavos**. Reproduzido: UI envia `parseFloat("1500.50")` → banco grava **`1501`** (esperado `150050`): valor 100× menor e centavos arredondados. `observacoes` digitadas são **descartadas silenciosamente** (zod remove a chave).
5. **RBAC de plataforma — aberto em main e staging (P1):** "admin de plataforma" = `users.role === 'admin'`, sem distinção de Owner. Qualquer admin promove/rebaixa qualquer usuário, inclusive a si; **reproduzido: o único admin rebaixa a si mesmo e a plataforma fica com 0 admins**. Auditoria gravada após a mutação e não fail-closed. Sem MFA; logout não revoga o token.
6. **Recomendação arquitetural: opção A** — evoluir `/admin` com `AdminLayout` + guarda `PlatformAdminRoute`, reutilizando `adminProcedure`, `tenantOnboardingService`, `licensed_modules`, `email_outbox` + dispatcher, `audit_logs` e `storage.ts`. Novo domínio de dados `commercial_*` **segregado** dos dados dos tenants (sem `organizationId` como chave de tenant; referência ao cliente por `client_organization_id`).
7. **Constituição:** as exclusões (empenho, liquidação, pagamento, ERP) são do lado do **órgão**. Propõe-se cláusula complementar de **"Back-office do Fornecedor"** (§O) para decisão do Owner — não alterada nesta missão.
8. **Antes da primeira contratação comercial:** hotfix seletivo B1/B2 na main (H1), correção do valor monetário do empenho, proteção do último admin + auditoria fail-closed, vínculo proposta → organização, desativação/reativação auditada de órgão e UI de licença por organização (§T).

---

## B. Baselines verificadas

| Item | Esperado | Verificado |
|---|---|---|
| `origin/main` | `70d96c2d32af6300879b865ff2449c71fbd1e8dd` | ✅ idêntico |
| `origin/staging` | `7bfeb8f402348f7ecf48e7e3ba98f98901a82b82` | ✅ idêntico (HEAD local desta sessão = staging) |
| merge-base | — | `7ec253fb3a…`; staging está **44 commits à frente**, main tem **8 commits** que a staging não tem (hotfixes de dependências/segurança aplicados direto na main) |
| PRs abertos | — | #343, #341, #328, #319 (→ staging); #337, #296, #290 (→ main). Último merge: #367 → staging (Prompts 15/15.1/15.2) |
| Prompt 16 (LICIGOV-MODULAR) | outra sessão | **Nenhuma branch remota** com "modular"/"prompt16" visível — não houve interferência; nada foi lido ou escrito nela |
| Railway | somente leitura, se necessário | **Não consultado** (desnecessário para as conclusões; nenhuma afirmação deste relatório depende de estado remoto) |
| Graphify | `graphify-out/graph.json` | Presente (06/12). `explain "commercial"`: `commercialRouter` grau 27 (adminProcedure/publicProcedure, enqueueEmail, rateLimit, legacyEndpointGuard, cnpjValidator). O grafo não acrescentou estruturas além das encontradas no código |

---

## C. Inventário de funcionalidades (com evidência)

Legenda: **F** implementado e funcional · **SI** backend sem interface · **IB** interface sem backend funcional · **P** parcial · **L** legado · **D** desativado · **N** não implementado · **NV** não verificado.

| Capacidade | Status | Evidência (staging, salvo indicação) |
|---|---|---|
| Criar órgão + convite do owner (onboarding) | **F** | `server/routers/tenantOnboardingRouter.ts:12-31` (adminProcedure) → `server/services/tenantOnboardingService.ts:188-225`; recuperação idempotente de órfão `:149-186` (audita `tenant.onboarding_recovered`); UI `client/src/pages/AdminOrganizacoes.tsx:66` |
| Criar órgão sem convite (caminho paralelo) | **P/L** | `organizationsRouter.ts:314-330` `adminCreate` — só `console.info`, sem auditoria |
| Desativar/reativar órgão | **N** (só SQL) | guard existe (`server/_core/trpc.ts:96-112,199` — órgão inativo fica somente leitura), mas não há procedure; pendência registrada em `docs/handoffs/LAUNCH_READY_FINAL_CLOSURE_HANDOFF.md:34` |
| Solicitação pública de proposta | **F** | `/solicitar-proposta` (`client/src/App.tsx:265`), `commercialRouter.ts:70` publicProcedure, rate limit 5/15min por IP (`rateLimiter.ts:113-117`, in-memory), honeypot, validação de CNPJ, dedup 24h (COM-01), aviso interno por `email_outbox` |
| Pipeline comercial | **P** | `CommercialProposalsTable.tsx:14-20` — tabela filtrável por 5 status; única ação: registrar empenho |
| Mudar status da proposta | **SI** | `commercial.updateStatus` (`:163`) sem UI e **sem máquina de estados** |
| Registrar empenho | **P (defeituoso)** | `:176-195` — valor em escala errada, observações descartadas, sobrescreve empenho anterior, sem auditoria |
| Anexar empenho/contrato | **SI** | `uploadEmpenho`/`uploadContrato` (`:212`, `:238`) aceitam `fileUrl/fileKey` livres do cliente; sem upload real; sem UI |
| Ativar assinatura por empenho | **D** (staging) / **L perigoso** (main) | staging `:205-210` `throwLegacyEndpointDisabled`; main `:142-202` |
| Vigência do contrato comercial | **SI** | `statusVigencia` calculado só na gravação de `uploadContrato`; sem rotina de recálculo |
| Licenciamento por organização | **SI** | `moduleLicensingRouter.ts` (staging: só admin de plataforma, auditado); **não há UI** de concessão; `LicensedModulesPanel.tsx`/`LicensingDashboard.tsx` só listam |
| Aplicação da licença no backend | **N** | único consumidor de `isModuleLicensed`: `businessDomainRouter.getDomainStatus` (`:64-71`, informativo). Nenhum router de módulo verifica licença; `WorkspaceSelector.tsx:15-19` usa flags fixas |
| Histórico de licença | **N** | upsert sobrescreve a linha; só o JSON em `audit_logs` preserva o passado |
| Feature flags por tenant | **SI** | `featureFlagAdminRouter` (adminProcedure, `routers.ts:170`), sem UI |
| Documentos da empresa — listar/vencimento | **P** | `companyDocumentsRouter.ts` `list`, `checkExpiring` (`:143`, não usado pela UI) |
| Documentos da empresa — upload | **IB** | `AdminDocuments.tsx:33` chama `companyDocuments.upload` (inexistente) com `fileData` base64; `create` (`:32-97`) espera `fileUrl/fileKey/…` |
| Pacote/ZIP de documentos | **D** (removido por segurança) | `generateDocuments` removido no PR 0 (`commercialRouter.ts:148-156`); resta `server/routers/proposalRouter.ts.backup:51` (morto, não importado) |
| Usuários/admins da plataforma | **P** | `adminRouter.ts:15-55` (`listUsers`, `promoteToAdmin`, `demoteFromAdmin`, `getAuditLogs`, `getUserStats`) — sem proteção do último admin |
| Logs de auditoria (UI) | **SI** | `admin.getAuditLogs` existe; rota `/audit-logs` comentada (`App.tsx:262`) |
| Custos de IA | **IB** (sem dados) | `aiUsage.*` (adminProcedure) lê `ai_usage_tracking`, que não tem `organizationId`; `aiUsageTracker.ts:46-149` **não é chamado por ninguém** |
| Financeiro legado (assinaturas, inadimplência, contratos no limite, relatórios) | **D** | rotas comentadas `App.tsx:253-258`; placeholder "Em breve" `Admin.tsx:118-140` |
| Stripe | **L** | `createCheckoutSession` desativado na staging (LR-07); **`cancelSubscription`/`createBillingPortal` ainda chamam Stripe** (`billingRouter.ts:57,81`); `stripeService.ts:4` lê `process.env` direto |
| Notas fiscais, recebimentos, competências, retenções | **N** | — |
| Alertas automáticos de vencimento | **N** | todos sob demanda e por tenant (§J) |
| MFA | **N** | — |

---

## D. Comparação main × staging (escopo administrativo/comercial)

| Arquivo | main (70d96c2) | staging (7bfeb8f) |
|---|---|---|
| `server/routers/moduleLicensingRouter.ts` | `activateModule`/`deactivateModule` em `tenantProcedure` puro; `expirationDate` string livre; sem auditoria | `platformLicensingProcedure` (`role==='admin' && platformAdminAccess`), tenant explícito auditado, auditoria fail-closed **antes** da mutação, data futura validada (SEC-04/LR-04) |
| `server/db/businessDomains.ts` | `createdAt` ISO em `DATETIME` (falha em modo estrito); reativação podia duplicar | upsert na mesma linha; data corrigida |
| `server/routers/commercialRouter.ts` | `protectedProcedure` + checagem inline `role!=='admin'` (equivalente em efeito); `activateSubscription` ativo e com `userId` livre | tudo em `adminProcedure`; `activateSubscription` desativado (LR-03); dedup COM-01; aviso por outbox |
| `client/src/pages/CommercialManagement.tsx` | envia `userId: proposalId` | removido; descrição aponta para Administração › Organizações |
| `client/src/pages/Admin.tsx` | usa `(trpc as any).proposals?.list` (router inexistente → contagem sempre 0) | ajustado para `commercial.list` |
| `server/routers/billingRouter.ts` / `/planos` | checkout Stripe por usuário **ativo** (trial 30 dias); `/planos` renderiza `Plans` | checkout desativado (LR-07); `/planos` → `/solicitar-proposta` |
| `server/_core/trpc.ts` | — | órgão inativo somente leitura (LR-06); `assertInstitutionalRoleAtLeast` (LR-05) |
| `drizzle/schema.ts` / migration 0320 | `planSlug/planName/planPrice` NOT NULL | anuláveis |
| `PRODUCT_NORTH_STAR.md` | sem itens :104-105 e sem Decisão 13 | inclui exclusão de empenho/liquidação/pagamento e Decisão 13 |
| `companyDocumentsRouter.ts`, `AdminDocuments.tsx`, `adminRouter.ts`, `organizationsRouter.ts`, `server/_core/index.ts` | idênticos | idênticos |

> Nota de integração: o investigador C afirmou que na main `commercial.list` era acessível a qualquer usuário logado. **Conferido no código: incorreto** — `origin/main:server/routers/commercialRouter.ts:85-86` faz checagem inline de `role==='admin'`.

---

## E. Mapa das interfaces existentes

Guardas de rota: `AuthenticatedRoute` (`App.tsx:68-95`, só login) e `withAuthenticatedShell` (`:103-110`, login + `DashboardLayout`). **Não há guarda por papel no roteamento**; cada página faz (ou não) o teste `user.role !== 'admin'`. Sidebar: só "Plataformas" e "Organizações" têm `adminOnly` (`DashboardLayout.tsx:61-62,256`).

| Rota | Página | Guard no client | Layout | Backend | Classificação |
|---|---|---|---|---|---|
| `/admin` | `Admin.tsx` | role (`:37`) | nenhum | `admin.*`, `commercial.list`; KPIs via **tenantProcedure** (`processes.list`, `directContracts.list`, `contracts.analytics.getOverview`) | **P** — sem org selecionada os KPIs falham ("X-Organization-Id obrigatório"); com org, mostram **uma** org (não a plataforma) e geram um audit log por chamada; "Gestão Financeira" é placeholder |
| `/admin/organizacoes` | `AdminOrganizacoes.tsx` | role (`:77`) | DashboardLayout | `organizations.adminList`, `tenantOnboarding.create` | **F** |
| `/admin/propostas`, `/gestao-comercial` | `CommercialManagement.tsx` | **nenhum** (servidor barra) | nenhum | `commercial.list`, `registerEmpenho` | **P** (duas rotas, mesma tela) |
| `/admin/documentos` | `AdminDocuments.tsx` | **nenhum** | nenhum | `companyDocuments.list` ok; upload chama procedure inexistente | **IB** |
| `/admin/ai-costs` | `AIUsageDashboard.tsx` | **nenhum** | nenhum | `aiUsage.*` (adminProcedure) | **IB** (sem dados) |
| `/admin/platforms` | `AdminPlatforms.tsx` | role (`:24`) | DashboardLayout | `platforms.list` | **F** (catálogo de plataformas de disputa — não comercial) |
| `/admin/publication-logs` | `PublicationLogs.tsx` | role (`:51`) | importa DashboardLayout direto | `platforms.listPublications` | **F** |
| `/admin/assinaturas`, `/admin/inadimplencia`, `/admin/contratos-limite`, `/admin/relatorios-financeiros`, `/audit-logs` | — | — | — | — | **D** (comentadas, `App.tsx:253-262`) |

Admin de plataforma **sem organização**: as procedures `adminProcedure` funcionam (não dependem de tenant), mas o `DashboardLayout` dispara queries de tenant que falham (`useOrgRole` → `role=null`), poluindo a navegação.

---

## F. Mapa de routers, serviços e tabelas

| Camada | Artefato | Papel no Control Center |
|---|---|---|
| Procedures | `adminProcedure` (`trpc.ts:42-52`: só `role==='admin'`); `tenantProcedure` (`:79-176`: membership; admin de plataforma exige `X-Organization-Id` + auditoria `platform_admin_tenant_access` fail-closed, projeção sintética de owner com `platformAdminAccess:true`); `institutionalProcedure` (`:237-245`: exige membership real) | base de autorização reutilizável |
| Routers | `adminRouter`, `organizationsRouter` (adminList/adminCreate), `tenantOnboardingRouter`, `commercialRouter`, `companyDocumentsRouter`, `moduleLicensingRouter`, `businessDomainRouter`, `featureFlagAdminRouter`, `aiUsageRouter`, `platformsRouter`, `billingRouter` (legado), `notificationsRouter` | |
| Serviços | `tenantOnboardingService`, `moduleLicensingService`, `moduleFeatureFlagService`, `emailOutboxService` + `emailDispatcher`, `legacyEndpointGuard`, `rateLimiter`, `observabilityService.structuredLog`, `storage.ts` (`storagePut`, `storagePutStream`, URL pré-assinada 1h, `storageObjectStatus`), `aiUsageTracker` (não usado), `stripeService` (legado) | |
| Tabelas da plataforma | `users` (`role user|admin`, `tokenVersion`), `organizations` (nome, cnpj único anulável, slug, esfera, UF, município, `ativo` — **sem contatos/endereço**), `organization_members` (owner>admin>manager>operator>viewer), `invitations`, `licensed_modules` (`schema.ts:5095`; sem unicidade org+domínio, datas em varchar), `module_dependencies`, `module_feature_flags`, `proposal_requests` (`:449-495`), `company_documents` (`:501-534`, global, versão por `previousVersionId`), `audit_logs`, `activity_logs`, `email_outbox` (`:1728`), `outbox_events` (sem consumidor), `notifications` (por usuário), `ai_usage_tracking` (`:780`, sem org) | |
| Tabelas legadas (modelo individual) | `subscription_plans` (`:304`), `subscriptions` (`:342`, por `userId`), `usage_tracking` (`:381`), `payments` (`:395`), `contract_renewals` (`:545`, por `subscriptionId`); `invoice_installments` criada em `0010` e removida em `0013` (comentário órfão `schema.ts:539-541`) | **não reutilizar como dado** |
| Domínio do tenant (não reutilizar para a empresa) | `contractsRouter`/Contract Workspace, aditivos, `departmentOperation.calendar` — todos `tenantProcedure` com `organizationId` do órgão | segregação obrigatória |

Business Domain Registry (`server/domain/businessDomain.ts:14-19`): **5 módulos licenciáveis** — `processo_licitatorio`, `contratacao_direta`, `contratos`, `parecer_juridico`, `gestao_departamento`; `contratacao_direta` e `contratos` dependem de `processo_licitatorio` (`:58-80`; a dependência faltante só gera aviso). **Pesquisa de Preços** é workflow interno de `processo_licitatorio` (`:50-56`, `supportedWorkflows`); **Itens Inteligentes** é conceito interno da pesquisa (`server/domain/priceResearchReviewGroups.ts:10-12`). Nenhum dos dois é módulo licenciável hoje.

---

## G. Achados de segurança e integridade

Evidência das reproduções: [`docs/audits/evidence/admin-0/`](evidence/admin-0/README.md) (testes e logs sanitizados).

### G1 — B1: autolicenciamento por membro comum — **P0 na main** · corrigido na staging
- **Código:** `origin/main:server/routers/moduleLicensingRouter.ts:29-56` — mutações em `tenantProcedure` (sem piso de papel); `plan`, `expirationDate` (string livre) e `licensedFeatures` escolhidos pelo chamador; sem auditoria.
- **Reprodução local (main, banco `lg_main`):**
  - `viewer` do órgão A → `deactivateModule` → `{"success":true,"active":false}` (**qualquer `sql_mode`**).
  - `viewer` → `activateModule({plan:"enterprise", expirationDate:"2099-12-31"})`:
    - com `STRICT_TRANS_TABLES` (padrão do MySQL 8): `INTERNAL_SERVER_ERROR` — `Incorrect datetime value '…Z' for column 'created_at'` (bug independente que **mascara** a falha de autorização);
    - sem modo estrito: **sucesso** — `licensed_modules` = `{plan:"enterprise", active:1}`, `validateLicense → {licensed:true, active:true}`.
  - owner do órgão A pedindo órgão B via `X-Organization-Id` → `FORBIDDEN`, nada gravado (**sem tenant cruzado**: `tenantService.ts:72-79`).
- **Reprodução local (staging, banco `lg_stg`):** viewer → `FORBIDDEN "O licenciamento de módulos é gerido pela administração da plataforma."` em ativar e desativar; nada gravado.
- **Alcançabilidade:** qualquer usuário autenticado com membership ativa, via chamada tRPC direta (não há botão na UI). **Pré-condição:** conta no órgão. **Proteção existente:** isolamento de tenant. **Impacto atual:** baixo-moderado (a licença não bloqueia nada no backend — G7), mas o registro comercial fica adulterável sem rastro e o desligamento de módulo por um viewer pode afetar navegação/relatórios. **Impacto futuro:** crítico assim que a licença passar a ser aplicada (incremento do LICIGOV-MODULAR). Por isso **P0** para a main.
- **O `sql_mode` de produção não foi verificado** (Railway não consultado, por não ser necessário à decisão): o hotfix vale para qualquer modo.

### G2 — B2: assinatura ativada para usuário errado — **P1 (integridade) na main** · desativado na staging
- `origin/main:client/src/pages/CommercialManagement.tsx:43` envia `{proposalId, userId: proposalId}`; `origin/main:server/routers/commercialRouter.ts:142-202` cria `subscriptions` ativa de 1 ano para `userId` livre (sem relação com o órgão) e marca a proposta `activated`. Auditoria depois da escrita.
- **Pré-condições:** admin de plataforma + proposta em `empenho_received`. Sem escalada de privilégio por terceiros. **Efeito:** `limitsMiddleware.ts:8-10` (usado por `billingRouter`) passa a conceder limites ao usuário errado; o órgão não recebe acesso.
- Não reproduzido em banco (é determinístico pelo código; a staging já recusa com `FORBIDDEN` e teste `launch-ready-convergence-mysql-smoke.test.ts:244`).
- **Verificação recomendada (somente leitura, quando autorizado):** consultar em produção se existe `subscriptions` criada por esse caminho (`audit_logs.details LIKE 'Assinatura ativada via empenho%'`). **Não executado.**

### G3 — Empenho em escala monetária errada + observações descartadas — **P0 (integridade), main e staging**
- UI: `CommercialManagement.tsx:30` `valorEmpenho: parseFloat(...)`; campo `step="0.01"` "Valor do Empenho (R$)" (`RegisterEmpenhoDialog.tsx:60-66`). Backend: `z.number()` sem `.int()` (`commercialRouter.ts:182`), gravado sem conversão (`server/db/commercial.ts:82-94`) em `int` comentado "Valor em centavos" (`schema.ts:479`).
- **Reprodução local (staging):** `parseFloat("1500.50")` → persistido **`valorEmpenho: 1501`**, `observacoes: null`, `status: empenho_received`. Esperado: `150050` e a observação.
- Também: reregistro **sobrescreve** o empenho anterior; sem auditoria; sem máquina de estados.

### G4 — Admin de plataforma: autorrebaixamento, último admin, autoconcessão — **P1, main e staging**
- `adminRouter.ts:15-41`: `promoteToAdmin`/`demoteFromAdmin` com checagem inline; qualquer admin altera qualquer usuário, inclusive a si.
- **Reprodução local (staging):** único admin → `demoteFromAdmin({userId: self})` → `ok`; admins: **1 → 0**. Recuperação só por `pnpm admin:bootstrap` (comando técnico — contraria o objetivo "sem intervenção técnica").
- Auditoria (`audit_logs`) gravada **depois** do `updateUserRole` e não fail-closed (`server/db/admin.ts:20-24`). Sem teste Vitest para estas procedures.
- Mitigação existente: o usuário é relido do banco a cada request (`sdk.ts:136`) — rebaixamento tem efeito imediato.
- **Papéis (B3) — distinção atual:**

| Papel desejado | Como existe hoje |
|---|---|
| Owner da empresa (Cardoso Consultoria) | **não existe** — confundido com `users.role='admin'` |
| Administrador de plataforma | `users.role='admin'` (`schema.ts:16`), sem allowlist/flag em `server/config` |
| Owner institucional (órgão) | `organization_members.role='owner'` — protegido (não alterável/removível: `organizationsRouter.ts:158,208,260`) |
| Administrador do órgão | `organization_members.role='admin'` — autopromoção bloqueada (`:165-167`), último admin protegido (`:172-174`), auditoria em `activity_logs` |
| Usuário comum | `manager/operator/viewer` |

  Acesso técnico a tenants: sem impersonação; admin de plataforma entra via header explícito e auditado, com projeção de owner (`trpc.ts:88-147`), mas **atos institucionais exigem membership real** (`institutionalProcedure`) — separação de autoridade institucional preservada. Delegação comercial/financeira: **não existe** granularidade (todo admin pode tudo).

### G5 — Sessões e MFA — **P2**
JWT 24h (`sdk.ts:63-66`); `tokenVersion` só incrementa na redefinição de senha (`passwordResetService.ts:206`); logout só limpa o cookie (`authRouter.ts:119-125`); rebaixamento/desativação não incrementam `tokenVersion` (mitigado pela releitura). MFA inexistente. Para contas com poder comercial/financeiro sobre todos os clientes, MFA (ao menos TOTP para admin de plataforma) torna-se **P1 antes de escalar a operação**.

### G6 — Documentos e arquivos (B4) — **P1 funcional / P2 segurança**
- `companyDocuments.create` e `commercial.uploadEmpenho/uploadContrato` aceitam `fileUrl/fileKey` **fornecidos pelo cliente**, sem upload no servidor nem verificação do objeto (`companyDocumentsRouter.ts:48-52,81-87`; `commercialRouter.ts:212-236,274`). Só admin → P2, mas permite registrar arquivo inexistente ou URL externa arbitrária num documento oficial da empresa.
- `storage.ts:103-105` `normalizeKey` não valida prefixo nem `..`.
- `delete` físico (`server/db/commercial.ts:142-146`): quebra a cadeia `previousVersionId`, deixa objeto órfão no S3, auditoria sem id.
- Versionamento não transacional (corrida possível).
- **Endpoint público de geração por ID sequencial: inexistente** em main e staging (Express registra só health, ingestão protegida por flag e tRPC — `server/_core/index.ts:68-87`). Resta o arquivo morto `server/routers/proposalRouter.ts.backup:51` (`generateDocuments: publicProcedure`) — **remover** para evitar reintrodução acidental. **Não reintroduzir** pacote por ID: pacotes futuros devem ser gerados por `adminProcedure`, com ID opaco, URL pré-assinada curta e auditoria.

### G7 — Licença não aplicada no backend — **P2 hoje / pré-requisito do LICIGOV-MODULAR**
Comentário da staging (`moduleLicensingRouter.ts:10`) menciona "gate `isModuleLicensed`", mas o gate não existe nos routers de módulo. Não confundir: **licença comercial** (o órgão contratou o módulo?) ≠ **autorização institucional** (este usuário pode praticar este ato no órgão?). As duas checagens devem coexistir e ser independentes.

### G8 — Outros — **P2**
`cancelSubscription`/`createBillingPortal` ainda chamam Stripe; `stripeService.ts:4` lê `process.env` direto (viola `server/config/*`); rate limit da proposta pública in-memory (não compartilhado entre réplicas); `adminCreate` sem auditoria; CNPJ não validado no onboarding; `docs/business-domains/licensing.md` diverge do schema; `LEGACY_INVENTORY.md:200-206` descreve Commercial erroneamente como "propostas de fornecedores em licitação".

---

## H. Lacunas comerciais

1. **Cliente institucional sem identidade comercial:** `organizations` não tem contatos, endereço, responsável comercial nem situação comercial (prospect / em implantação / ativo / suspenso / encerrado).
2. **Proposta não vira cliente:** sem `organizationId` em `proposal_requests`; o admin redigita tudo em `/admin/organizacoes` (viola "uma informação, um preenchimento").
3. **Sem contrato comercial** como entidade: um órgão pode ter vários contratos (ex.: contratação direta inicial + nova licitação), com vigência, valor global, valor mensal, aditivos, renovações.
4. **Sem empenho múltiplo:** exercícios financeiros, reforços, anulações, saldo.
5. **Sem faturamento/recebimento:** competência mensal, previsão, NF emitida externamente, bruto/retenções/líquido, envio/protocolo, recebimento, conciliação declarada, pendências.
6. **Licença desconectada do contrato:** não há vínculo licença ↔ contrato/vigência; renovação e expiração não são derivadas do contrato.
7. **Sem desativação/reativação auditada de órgão** (só SQL).
8. **Documentos da empresa sem upload funcional, sem alertas, sem pacote seguro**, e sem registro de **qual versão** foi usada em cada proposta/contratação/faturamento.
9. **Sem indicadores de plataforma** (MRR contratado, faturado, recebido, a receber, a vencer).
10. **Custos de IA sem dados** (tracker não chamado; tabela sem org).

## I. Lacunas de UX

1. Sem layout administrativo: páginas ora com `DashboardLayout` (orientado a tenant, dispara queries que falham sem org), ora sem shell.
2. Sem guarda de rota por papel (`AdminRoute` = só login); `/admin/documentos`, `/admin/ai-costs`, `/admin/propostas` não verificam papel no client (servidor barra, mas a tela abre e quebra).
3. Navegação: só 2 itens `adminOnly` na sidebar; `/admin` alcançável apenas por uma página legada.
4. `/admin` mistura KPIs de **um** tenant com indicadores de plataforma.
5. Rotas duplicadas (`/gestao-comercial` = `/admin/propostas`).
6. Upload de documentos quebrado; `DocumentUploadDialog` sem tipo `outros`, só PDF.
7. Formulário de empenho perde observações sem aviso e aceita reais sem deixar clara a escala.
8. Licença por órgão sem tela (só API).

---

## J. Modelo de dados recomendado (proposta — **nenhuma migration criada**)

Princípios: dados do **fornecedor** em tabelas `commercial_*` próprias, acessadas **só** por `platformAdmin*Procedure`; nunca expostas a `tenantProcedure`. Referência ao órgão por `client_organization_id → organizations.id` (o órgão é o **cliente**, não o tenant dono do dado). Valores monetários em **`bigint` centavos** (`*_cents`) + `currency CHAR(3) DEFAULT 'BRL'`; conversão reais→centavos **no servidor** a partir de **string decimal** (`"1500,50"`/`"1500.50"` → `150050`, sem `parseFloat`). Toda mutação com `created_by`, `correlation_id`, `audit_logs` fail-closed. Exclusão lógica (`archived_at`), nunca física, para registros com efeito comercial.

| Tabela | Campos principais | Observações |
|---|---|---|
| `commercial_clients` | `id`, `organization_id` (UNIQUE, FK, **anulável** enquanto prospect), `cnpj`, `legal_name`, `status` (`prospect|onboarding|active|suspended|terminated`), `account_owner_user_id`, `notes`, timestamps | 1:1 com organização após conversão; evita duplicar `organizations` |
| `commercial_contacts` | `client_id`, `name`, `role`, `email`, `phone`, `is_primary`, `kind` (`gestor_contrato|fiscal|financeiro|ti|outro`) | |
| `proposal_requests` (existente) | **+ `client_id`**, **+ `converted_organization_id`**, `converted_at`, `converted_by` | migração aditiva; preserva histórico |
| `commercial_proposals` | `client_id`, `proposal_request_id?`, `number`, `version`, `modules_json`, `monthly_value_cents`, `total_value_cents`, `valid_until`, `status` (`draft|sent|accepted|rejected|expired`), `document_snapshot_id` | proposta personalizada versionada |
| `commercial_contracts` | `client_id`, `number`, `procurement_ref` (processo/modalidade do órgão — **declarado**), `signed_at`, `start_date`, `end_date`, `monthly_value_cents`, `total_value_cents`, `status` (`draft|active|expired|terminated`), `parent_contract_id?` | N por cliente |
| `commercial_contract_amendments` | `contract_id`, `kind` (`prorrogacao|acrescimo|supressao|reajuste|reequilibrio|apostilamento`), `effective_date`, `new_end_date?`, `delta_value_cents?`, `document_id` | renovação = aditivo de prazo |
| `commercial_commitments` (empenhos recebidos) | `contract_id`, `fiscal_year`, `number`, `issued_at`, `kind` (`original|reforco|anulacao`), `parent_commitment_id?`, `amount_cents` (anulação com sinal negativo ou `kind`), `document_id`, `notes` | saldo = soma por empenho original; histórico imutável |
| `commercial_invoices` (competência/faturamento) | `contract_id`, `commitment_id?`, `competence` (`YYYY-MM`), `expected_amount_cents`, `invoice_number` (NF **emitida externamente**), `issued_at`, `gross_cents`, `withholdings_json` (ISS/IR/INSS/CSLL/PIS/COFINS declarados), `net_cents`, `status` (`forecast|issued|sent|protocolized|paid|partially_paid|overdue|cancelled`), `sent_at`, `protocol_ref` | UNIQUE (`contract_id`,`competence`) |
| `commercial_receipts` | `invoice_id`, `received_at`, `amount_cents`, `reference` (OB/comprovante declarado), `document_id`, `reconciled_by` | conciliação **declarada**, sem integração bancária |
| `commercial_documents` (evolução de `company_documents`) | manter `company_documents` + **`file_status`**, `archived_at`, `sha256`, `uploaded_via` (servidor) | upload só pelo servidor; versões preservadas |
| `commercial_document_usages` | `document_id` (versão exata), `used_in_type` (`proposal|contract|invoice|renewal`), `used_in_id`, `used_at` | "qual certidão foi enviada com a NF de março" |
| `licensed_modules` (existente) | **+ UNIQUE(`organization_id`,`business_domain_code`)**, **+ `contract_id?`**, datas para `DATE`/`DATETIME` | |
| `licensed_module_history` | `licensed_module_id`, `action` (`activate|deactivate|renew|expire|change_plan`), `before_json`, `after_json`, `actor_user_id`, `correlation_id`, `at` | histórico append-only |
| `platform_staff` (ou campo) | `user_id`, `capabilities` (`platform.owner`, `commercial.manage`, `finance.manage`, `licensing.manage`, `tenant.support`) | ver §K — distingue Owner de admin e permite delegação |

---

## K. Arquitetura recomendada

| Critério | A. Evoluir `/admin` com layout próprio | B. Workspace separado na mesma app | C. App administrativa independente |
|---|---|---|---|
| Segurança | boa, se houver guarda por papel no client **e** `platformAdmin*Procedure` no servidor | idêntica a A | isolamento de origem maior, mas duplica auth/sessão |
| Custo / time-to-market | **baixo / semanas** | baixo-médio | alto (build, deploy, auth, CI duplicados) |
| Reutilização | máxima (tRPC, AppRouter, componentes, storage, outbox) | máxima | baixa |
| Manutenção | um código, um deploy | idem | dois produtos |
| Isolamento | lógico (procedures + tabelas `commercial_*`) | idem | físico |
| Governança | `audit_logs` único | idem | auditoria fragmentada |
| Escalabilidade | suficiente para o volume previsto (dezenas/centenas de órgãos) | idem | desnecessária agora |

**Recomendação: A** (que, bem feita, coincide com B): prefixo `/admin/*` com **`AdminLayout`** próprio que **não** monta queries de tenant nem envia `X-Organization-Id`; guarda **`PlatformAdminRoute`** na composição de rotas (padrão de `withAuthenticatedShell`); servidor com **`platformAdminProcedure`** (= `adminProcedure` + checagem de capacidade) e, para atos de alto impacto, **`platformOwnerProcedure`**. **C não se justifica** (o código não oferece base e contraria LICIGOV-FAST). Reavaliar C apenas se surgir exigência de rede/SSO separado para a equipe interna.

Autoridade:
- **`platform.owner`** (Owner da empresa): única capacidade que promove/rebaixa staff, altera capacidades e pode ser a última conta protegida.
- **`commercial.manage` / `finance.manage` / `licensing.manage`**: delegáveis a colaboradores.
- **`tenant.support`**: acesso técnico auditado a tenants (fluxo atual por header), **sem** autoridade institucional (mantém `institutionalProcedure`).
- Implementação mínima: manter `users.role='admin'` como porta de entrada e acrescentar capacidades (tabela `platform_staff` ou coluna JSON validada), com bootstrap do primeiro `platform.owner` pelo comando já existente `pnpm admin:bootstrap`.

---

## L. Estrutura proposta de navegação (`AdminLayout`)

```
LiciGov Control Center
├── Visão geral            (dashboard do Owner — indicadores abaixo)
├── Comercial
│   ├── Solicitações       (proposal_requests; converter em cliente)
│   ├── Propostas          (commercial_proposals)
│   └── Clientes           (commercial_clients + organização + contatos + situação)
├── Contratos
│   ├── Contratos comerciais / aditivos / renovações
│   └── Empenhos recebidos (original, reforço, anulação, saldo)
├── Faturamento
│   ├── Competências (previsão × emitido)
│   ├── Notas fiscais (registro de NF externa, retenções, envio, protocolo)
│   └── Recebimentos e pendências
├── Licenças               (por cliente: módulos, vigência, histórico — moduleLicensing)
├── Implantação            (onboarding, convites, recuperação — tenantOnboarding)
├── Documentos da empresa  (certidões, validade, versões, pacotes)
├── Operação
│   ├── Uso da plataforma  (orgs, usuários ativos, documentos gerados)
│   ├── Custos de IA
│   └── Plataformas / Registros de publicação (existentes)
└── Administração
    ├── Equipe e capacidades (platform.owner)
    └── Auditoria (admin.getAuditLogs)
```

Indicadores do dashboard (§13 do prompt), todos de **fontes reais** e com estado vazio explícito ("sem dados") — nunca números fictícios: clientes por situação (`commercial_clients`), propostas por status, contratos vigentes e a vencer (30/60/90 dias), **receita recorrente contratada** (Σ `monthly_value_cents` de contratos ativos), faturada (Σ `gross_cents` por competência), recebida (Σ `commercial_receipts`), a receber (faturado − recebido), saldo de empenhos, documentos a vencer, licenças a vencer, utilização (orgs/usuários ativos, documentos gerados — agregação **sem conteúdo** de tenant), custos de IA (após instrumentar `llm.ts`). Indicadores **institucionais dos órgãos** (processos, prazos) continuam no workspace do órgão e **não** entram no Control Center além de contagens agregadas.

---

## M. Estratégia de reutilização (REUTILIZAR → INTEGRAR → CORRIGIR → ESTENDER → CRIAR)

| Necessidade | Ação | Artefato |
|---|---|---|
| Criar cliente/órgão + convite | **Reutilizar** | `tenantOnboardingService` (inclusive recuperação de órfão) — acrescentar parâmetro `proposalRequestId` para pré-preencher |
| Conceder licença | **Reutilizar + estender** | `moduleLicensingRouter` (staging) + UI + histórico + vínculo a contrato |
| Desativar/reativar órgão | **Estender** | guard `assertOrganizationWritable` já existe; criar procedure auditada |
| Alertas e lembretes | **Reutilizar** | `email_outbox` + `emailDispatcher` (idempotência, retries) + `notifications`/`communicationLayer`; agendamento por função idempotente no boot (padrão dispatcher) **ou** script `scripts/ops` via Railway cron — sem nova fila |
| Upload de documentos | **Reutilizar** | `storagePut/storagePutStream` + padrão da rota de ingestão (streaming, limites) — rota admin dedicada; chave gerada no servidor: `commercial/{entidade}/{id}/{timestamp}-{filename}` |
| Versões de documentos | **Corrigir** | `company_documents` (`version`/`previousVersionId`) + transação + exclusão lógica |
| Auditoria | **Reutilizar + corrigir** | `audit_logs` (`createAuditLog`) — tornar fail-closed antes da mutação, como em `auditLicensingMutation` |
| Usuários/staff | **Corrigir** | `adminRouter` — último owner, autoalteração, auditoria |
| Pipeline | **Corrigir** | `commercialRouter` (máquina de estados, centavos, observações) |
| Contratos/empenhos/faturamento | **Criar** (justificado: não há estrutura reutilizável do lado da empresa; `contract_renewals`/`payments` são por `userId`/Stripe; o módulo Contratos é dado do tenant) | `commercial_*` |
| Stripe/assinaturas individuais | **Não reutilizar** | manter legado desativado; desativar `cancelSubscription/createBillingPortal`; remover rotas mortas em incremento de limpeza |

---

## N. Compatibilidade com LICIGOV-MODULAR (Prompt 16)

- O Control Center **consome** o registry de domínios e o `moduleLicensingService`; não redefine módulos. Se o Prompt 16 acrescentar/renomear domínios (ex.: elevar Pesquisa de Preços a módulo), a tela de licenças lê `ALL_BUSINESS_DOMAIN_CODES` dinamicamente.
- **Contrato de interface proposto entre as duas frentes:** (1) `licensed_modules` com UNIQUE (org, domínio) e histórico; (2) um único ponto de decisão `isModuleLicensed(orgId, code, now)` usado por um middleware `requireLicensedModule(code)` nos routers de módulo (responsabilidade do MODULAR); (3) o Control Center apenas escreve licenças via `platformLicensingProcedure`.
- Separação conceitual a preservar: **licença comercial** (Control Center) × **autorização institucional** (RBAC do órgão) × **feature flag** (liberação técnica).
- Pontos de atenção de conflito: `drizzle/schema.ts` (`licensed_modules`), `moduleLicensingRouter.ts`, `businessDomain.ts`. Recomenda-se que o ADMIN-1 só toque nesses arquivos **depois** do merge do Prompt 16 na staging, ou com coordenação explícita.

---

## O. Proposta de evolução constitucional (para decisão do Owner — **não aplicada**)

Fundamento: `PRODUCT_NORTH_STAR.md` :54, :63-65, :90-108 (em especial :94, :99, :104, :105), :395 (Decisão 1), :413-428 (Decisão 13) e Regra de Ouro :436-448 (Q4/Q5) — todas redigidas do ponto de vista do **órgão público**.

**Redação proposta — nova seção "Back-office do Fornecedor (LiciGov Control Center)":**

> **§X. Back-office do Fornecedor.** As exclusões deste documento referentes a ERP, gestão financeira, empenho, liquidação, pagamento, faturamento e cobrança aplicam-se às funcionalidades oferecidas aos **órgãos públicos clientes** e permanecem integralmente válidas.
>
> Fica admitido, exclusivamente para uso interno da **empresa fornecedora do LiciGov Pro** e de sua equipe autorizada, um ambiente administrativo de plataforma (**LiciGov Control Center**) destinado à gestão comercial da própria plataforma: clientes institucionais, propostas, contratos comerciais firmados com órgãos, **registro declarado** de empenhos recebidos, registro de notas fiscais **emitidas externamente**, recebimentos e conciliação **declarada**, documentos empresariais, licenciamento, implantação, suporte, custos e indicadores.
>
> Esse ambiente: (a) **não** é oferecido nem visível aos órgãos clientes; (b) **não** emite documentos fiscais, **não** realiza cobrança automatizada, checkout, assinatura por usuário ou integração bancária obrigatória; (c) **não** substitui sistema contábil da empresa; (d) mantém seus dados segregados dos dados dos tenants e sob autorização exclusiva de plataforma, com auditoria; (e) não confere à empresa autoridade sobre atos institucionais dos órgãos.
>
> Na Regra de Ouro, as perguntas Q4 e Q5 não se aplicam ao back-office do fornecedor; aplica-se, em seu lugar, o teste: *"isto ajuda a empresa a administrar comercialmente o LiciGov Pro sem transformar o produto em ERP para o órgão?"*

Ajustes correlatos sugeridos: nota cruzada em `LAUNCH_READY_COMMERCIAL_MODEL_DECISION.md:18` e no `CLAUDE.md` ("Jamais propor features de ERP…" → "…para os órgãos clientes; ver §X").

---

## P. Plano de implementação em incrementos entregáveis

| Incremento | Escopo | Prioridade | Entrega |
|---|---|---|---|
| **H1 — Hotfix seletivo da main** | B1 (`platformLicensingProcedure` + auditoria + correção de `DATETIME`/upsert), B2 (desativar `activateSubscription` e remover o envio da UI), desativar checkout Stripe por usuário na main | **P0** | ver §T |
| **ADMIN-1 — Integridade e autoridade** (staging) | empenho em centavos via string decimal + `.int()` + observações + auditoria + máquina de estados; `adminRouter`: proteção do último admin, proibição de autorrebaixamento, auditoria fail-closed; uploads de `fileUrl` livre desativados; remover `proposalRouter.ts.backup` | P0/P1 | testes Vitest + smoke MySQL |
| **ADMIN-2 — Shell do Control Center** | `AdminLayout`, `PlatformAdminRoute`, navegação §L, `/admin` sem KPIs de tenant, unificação de rotas duplicadas | P1 | sem migration |
| **ADMIN-3 — Cliente institucional** | `commercial_clients`/`contacts`; conversão "Solicitação → Cliente → Órgão + convite" reutilizando onboarding com pré-preenchimento; desativar/reativar órgão auditado | P1 | migration aditiva |
| **ADMIN-4 — Licenças na UI** | tela por cliente (ativar, desativar, vigência, plano), UNIQUE + histórico, vínculo a contrato | P1 | migration aditiva; coordenar com MODULAR |
| **ADMIN-5 — Documentos da empresa** | upload server-side (stream → S3), versões preservadas, exclusão lógica, alertas de validade, registro de uso por versão | P1 | |
| **ADMIN-6 — Contratos e empenhos** | `commercial_contracts`, aditivos, `commercial_commitments` (reforço/anulação/saldo) | P1 (antes da 1ª contratação, se a operação precisar registrar o contrato no sistema) / P2 | |
| **ADMIN-7 — Faturamento e recebimentos** | competência, previsão, NF externa, retenções, envio/protocolo, recebimento, pendências | P2 (pode iniciar após a operação; até lá, registro manual) | |
| **ADMIN-8 — Dashboard do Owner** | indicadores reais §L | P2 | |
| **ADMIN-9 — Automações** | rotina diária idempotente → `email_outbox` (certidões, contratos, licenças, competência sem NF, recebimento em atraso, implantação parada) | P2 | |
| **ADMIN-10 — Endurecimento** | MFA TOTP para staff, revogação de sessão no logout/rebaixamento (`tokenVersion`), capacidades delegáveis, instrumentar custos de IA em `llm.ts` | P1 antes de delegar a terceiros / P2 | |

---

## Q. Testes e critérios de aceite

- **H1 (main):** portar `server/__tests__/unit/launch-ready-lane-b.test.ts` (SEC-04) e `integration/launch-ready-lane-b-mysql-smoke.test.ts` (seção SEC-04) + `launch-ready-convergence*` (LR-03). Aceite: viewer/operator/manager/admin/owner do órgão → `FORBIDDEN` sem escrita; admin de plataforma sem header → `BAD_REQUEST`; com header → só o órgão alvo; auditoria gravada antes; `activateSubscription` → `FORBIDDEN` sem escrita; ativação funciona com `STRICT_TRANS_TABLES`.
- **Empenho:** `"1500,50"` e `"1500.50"` → `150050`; rejeitar `1500.505`, negativos, `NaN`; observações persistidas; segundo empenho não sobrescreve (após ADMIN-6); auditoria presente; transição inválida de status → `BAD_REQUEST`.
- **Staff:** último `platform.owner` não pode ser rebaixado; ninguém altera o próprio papel; auditoria fail-closed (falha do log ⇒ nada muda); não-owner não promove.
- **Documentos:** upload só pelo servidor; chave gerada no servidor; `fileUrl` de cliente rejeitado; exclusão lógica preserva cadeia de versões; versão usada registrada.
- **Isolamento:** nenhuma procedure `commercial_*` acessível por `tenantProcedure`; usuário de tenant (inclusive owner) → `FORBIDDEN` em todas; nenhum dado comercial aparece em respostas do workspace do órgão.
- **Dashboard:** com banco vazio, todos os indicadores mostram "sem dados" (não zero fictício); valores batem com somatórios SQL de fixture sintética.
- **Automações:** rotina idempotente (rodar 2× não duplica `email_outbox` — chave idempotente por entidade+data); provider `fake` em teste; **nenhum envio real**.
- Proporcionalidade (LICIGOV-FAST §9): suíte dirigida por incremento + `pnpm test:smoke:security`; suíte completa só no gate de staging.
- Homologação integrada em staging com **tenant sintético identificado**; nunca organização 1.

---

## R. Migrations potencialmente necessárias (não criadas, não aplicadas)

1. `licensed_modules`: UNIQUE (`organization_id`,`business_domain_code`) — **exige deduplicação prévia** (main pode ter linhas duplicadas por reativação); `contract_id` anulável; tipos de data.
2. `licensed_module_history` (nova).
3. `proposal_requests`: `client_id`, `converted_organization_id`, `converted_at`, `converted_by`; avaliar **correção de dados** de `valorEmpenho` gravados em reais (exige inspeção humana caso a caso — não presumir).
4. `commercial_clients`, `commercial_contacts` (novas).
5. `commercial_proposals` (nova).
6. `commercial_contracts`, `commercial_contract_amendments` (novas).
7. `commercial_commitments` (nova).
8. `commercial_invoices`, `commercial_receipts` (novas).
9. `company_documents`: `archived_at`, `sha256`, `file_status`; `commercial_document_usages` (nova).
10. `platform_staff` (ou coluna de capacidades em `users`).
11. `ai_usage_tracking`: `organization_id` (quando instrumentar).

Todas aditivas; geradas com `pnpm db:generate`, aplicadas com `pnpm db:migrate`, primeiro em staging.

---

## S. Dependências e riscos

| Risco | Mitigação |
|---|---|
| Conflito com Prompt 16 em `licensed_modules`/`moduleLicensingRouter`/`businessDomain` | sequenciar ADMIN-4 após merge do MODULAR; contrato de interface §N |
| Hotfix na main divergir da staging (main tem 8 commits próprios) | cherry-pick cirúrgico dos trechos SEC-04/LR-03/LR-07 + testes, não merge da staging |
| Dados históricos de `valorEmpenho` em escala errada | levantamento somente leitura autorizado; correção por decisão humana registrada |
| Assinaturas indevidas criadas pela main (B2) | consulta somente leitura autorizada a `audit_logs`/`subscriptions`; tratamento por decisão do Owner |
| Desvio de escopo para ERP | cláusula §O + teste da Regra de Ouro adaptado; sem emissão fiscal, sem integração bancária, sem cobrança automática |
| Concentração de poder em `role='admin'` | capacidades + `platform.owner` + MFA antes de delegar |
| Rotina agendada em processo web único | idempotência via `email_outbox`; alternativa Railway cron por script |
| `sql_mode` de produção desconhecido | hotfix independente do modo; verificação somente leitura opcional |
| Limites desta investigação | Railway e banco de produção **não** consultados; E2E visual **não** executado (apenas análise estática e testes programáticos locais); B2 não reproduzido em banco (determinístico pelo código) |

---

## T. Recomendação de tratamento imediato (P0/P1)

### Plano de hotfix seletivo para a main — **H1** (não executado)
Branch `hotfix/main-licensing-commercial-sec` a partir de `origin/main`; PR → main **após** validação em staging (já contém as correções):
1. `server/routers/moduleLicensingRouter.ts`: copiar `platformLicensingProcedure`, `isFutureCalendarDate`, `auditLicensingMutation` e a troca de `tenantProcedure` → `platformLicensingProcedure` nas duas mutações (diff integral em `git diff origin/main origin/staging -- server/routers/moduleLicensingRouter.ts`).
2. `server/db/businessDomains.ts`: correção do `DATETIME` e upsert na mesma linha (trecho `:83-99` da staging).
3. `server/routers/commercialRouter.ts`: apenas `activateSubscription` → `adminProcedure` + `throwLegacyEndpointDisabled` (trazer `server/services/legacyEndpointGuard.ts` se ausente na main).
4. `client/src/pages/CommercialManagement.tsx` / `CommercialProposalsTable.tsx`: remover ação "Ativar assinatura".
5. `server/routers/billingRouter.ts`: `createCheckoutSession` desativado (LR-07) — coerência com a decisão de 26/11.
6. Testes: `unit/launch-ready-lane-b.test.ts` (SEC-04), seção SEC-04 do smoke MySQL, LR-03 do `launch-ready-convergence*`.
7. **Não** trazer o resto da staging (Prompts 15.x, LR-05/06, schema 0320) — promoção integral fora de escopo.

### Antes da primeira contratação comercial
1. **H1** na main (P0).
2. **Empenho em centavos + observações + auditoria** (P0 integridade) — ou, alternativamente imediato, **ocultar o botão "Registrar empenho"** até a correção.
3. **Último admin + autoalteração + auditoria fail-closed** no `adminRouter` (P1).
4. **Desativar `uploadEmpenho`/`uploadContrato` com `fileUrl` livre** e **remover `proposalRouter.ts.backup`** (P1/P2, custo mínimo).
5. **Vínculo proposta → cliente/organização** com pré-preenchimento do onboarding (P1).
6. **Desativar/reativar órgão auditado** (P1 — hoje só por SQL).
7. **UI de licença por organização** (P1 — hoje só por chamada técnica).
8. **Upload de documentos da empresa funcional** (P1 — certidões são exigidas em toda contratação).
9. Decisão do Owner sobre a cláusula §O.

### Pode evoluir após o início da operação
Contratos comerciais múltiplos e empenhos com reforço/anulação (se o primeiro contrato puder ser registrado no modelo atual corrigido), faturamento/recebimentos, dashboard do Owner, automações de alerta, capacidades delegáveis, MFA (obrigatório antes de delegar a terceiros), custos de IA, limpeza do legado Stripe.

---

### Anexo — reprodução local (comandos)
```bash
# MySQL 8 local descartável; worktrees em scratchpad (main e staging), deps por pnpm
DATABASE_URL=mysql://lg:***@localhost:3306/lg_main npx drizzle-kit migrate      # main
DATABASE_URL=mysql://lg:***@localhost:3306/lg_stg  npx drizzle-kit migrate      # staging
npx vitest run server/__tests__/repro/b1-licensing-repro.test.ts               # B1 (main e staging)
npx vitest run server/__tests__/repro/f-b3-repro.test.ts                       # G3 e G4 (staging)
```
Testes e logs sanitizados: [`docs/audits/evidence/admin-0/`](evidence/admin-0/README.md).
