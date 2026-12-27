# LiciGov Pro — Instruções para o Agente

> 📜 **Constituição do Produto:** [`docs/architecture/PRODUCT_NORTH_STAR.md`](docs/architecture/PRODUCT_NORTH_STAR.md)
> é a filosofia permanente do LiciGov Pro e a **fonte oficial da verdade**, com precedência
> sobre qualquer documento de visão anterior. Toda implementação futura deve respeitá-la
> (missão, posicionamento não-ERP, IA supervisionada, Regra de Ouro, princípios arquiteturais).

## Idioma (regra permanente do Owner)
**Sempre responder em português do Brasil — tudo:** mensagens ao usuário, resumos, perguntas, relatórios, comentários de código,
mensagens de commit, descrições de PR e documentação. Termos técnicos sem tradução consagrada (nomes de APIs, comandos, código)
ficam como estão.

## LICIGOV-FAST — simplicidade operacional e velocidade de entrega (diretriz permanente do Owner)
> Complementa — sem substituir — as regras abaixo. Em caso de conflito aparente, preservam-se os controles de segurança e a velocidade vem de **remover trabalho**, nunca de enfraquecer o backend.

**Minuta primeiro (decisão do Owner, 26/12/2026):** ler [`docs/architecture/LICIGOV_FAST_MINUTA_PRIMEIRO.md`](docs/architecture/LICIGOV_FAST_MINUTA_PRIMEIRO.md) antes de propor mudança na experiência documental.

O LiciGov Pro existe para tornar departamentos de licitações mais rápidos, organizados e seguros. A complexidade técnica é absorvida pela arquitetura, **não transferida ao servidor público**. Todo campo obrigatório, aprovação, confirmação ou etapa precisa de justificativa concreta; não criar processo artificial só porque a arquitetura comporta controles sofisticados.

1. Uma informação, um preenchimento. 2. Uma decisão, uma confirmação. 3. Governança automática e, preferencialmente, invisível. 4. Complexidade proporcional ao risco. 5. Elaboração sem burocracia artificial. 6. Reutilizar dados contextuais já disponíveis. 7. Aprovação humana só onde for juridicamente/operacionalmente necessária. 8. Correção incremental em vez de reescrita. 9. Testes proporcionais ao risco (sem repetir a suíte completa sem motivo concreto). 10. Entrega funcional antes de refinamento opcional.

**Preservar sempre:** isolamento multi-tenant, RBAC, integridade, versionamento, provenance/lineage, replay safety, idempotência, ledger auditável, observabilidade e aprovação humana nas decisões juridicamente relevantes. Governança não é sinônimo de formulário.

**Plataforma × prefeitura × documento (nunca misturar):**
- *Governança da plataforma* — produto, curadoria, versões e disponibilização dos templates mantidos pelo LiciGov Pro. Decisão técnica de desenvolvimento **não** exige ato administrativo.
- *Governança do tenant* — decisões institucionais da prefeitura sobre seus modelos e procedimentos. Só autoridade da própria organização as toma; o Owner da plataforma **não** simula aprovação de prefeitura. Nunca criar atos administrativos fictícios.
- *Workflow documental* — elaboração, revisão, análise jurídica quando aplicável e finalização de documentos de processos. Publicar template no catálogo interno **≠** publicar documento oficial.
- Desenvolvimento/testes: tenant ou ambiente **sintético explicitamente identificado**. A organização 1 contém referências reais (Moreira Sales): **nunca** reclassificá-la em silêncio como sintética.

**Como aplicar nos formulários/contratos:** identificar automaticamente o usuário autenticado e registrar data/hora, tenant, versão, correlation id e histórico (ver `server/services/institutionalTemplates/electronicAuthority.ts`); pedir fundamento institucional (autoridade/cargo/ato) **somente** onde o contrato o exige de fato (ex.: evidência jurídica). O texto de confirmação deve corresponder exatamente à ação ("Registrar política", não "Confirmo a APROVAÇÃO desta revisão"). Seleção de modelo simples; a versão usada fica **fixada no documento** (replay); hash semântico, provenance, lineage e binding ficam numa área técnica avançada.

### LICIGOV-FAST — regras de execução (missão de integração, out/2026)
- **REUTILIZAÇÃO PRIMEIRO:** REUTILIZAR → INTEGRAR → CORRIGIR → ESTENDER → CRIAR. Criar algo novo só depois de demonstrar que não há o que reutilizar/estender.
- **GRAPHIFY FIRST:** antes de implementar uma estrutura potencialmente existente, consultar o grafo (`graphify-out/graph.json`, `bash tools/graphify/run.sh explain "X"`) e **confrontar com o código real** — nunca classificar algo como ausente sem conferir o código. Consulta dirigida, não auditoria geral.
- **MOTOR DOCUMENTAL COMPARTILHADO:** todo documento institucional (DFD, ETP, TR, Edital, Parecer, Contrato, Aditivo) usa o mesmo motor — templates/revisões/bindings, catálogo de variáveis, resolvedores contextuais, composição, revisão, exportação, versionamento, provenance/lineage e isolamento por tenant (`server/domain/institutionalTemplates/*`, `server/services/institutionalTemplates/templateCompositionService.ts`, `TemplateDocumentKind`). Cada tipo traz só sua estrutura, variáveis, regras de completude e fontes. **Nunca** criar um motor por tipo de documento.
- **PROCESSOS LEGADOS:** entrada independente em qualquer etapa (licitação anterior só para acompanhamento, contrato vigente, aditivo, contratação direta, parecer) sem recriar DFD/ETP/TR/Edital anteriores; pedir apenas o dado da operação atual; distinguir informação declarada × importada × verificada × pendente; nunca aprovar/recriar documento histórico por presunção.
- **HOMOLOGAÇÃO INTEGRADA EM STAGING:** validar jornadas reais (cenários integrados, não validações fragmentadas) em staging isolado — banco, secrets e storage próprios, tenant sintético identificado — antes de promover a produção. Nunca copiar banco de produção nem compartilhar `DATABASE_URL`. Não declarar E2E visual quando só houve teste programático.
- **VELOCIDADE DE ENTREGA:** diagnóstico, implementação e validação na mesma rodada; corrigir bloqueios encontrados na própria rodada; sem auditorias repetitivas sem evidência concreta; operações remotas persistentes pedidas num **único checkpoint** objetivo.

## O que é este projeto
Plataforma SaaS especializada em automação documental, apoio operacional e inteligência aplicada
para departamentos de licitações e jurídico-administrativo de órgãos públicos.

**Definição oficial:** "Camada inteligente operacional do departamento de licitações."

Fluxo principal de documentos: **DFD → ETP → TR → Edital**

## O que o LiciGov Pro É
- Sistema satélite especializado
- Plataforma de engenharia documental
- Plataforma de apoio técnico-jurídico
- Sistema operacional do departamento de licitações
- Copiloto inteligente para elaboração documental

## O que o LiciGov Pro NÃO É (nunca propor features dessas categorias)
- ERP municipal
- Sistema contábil ou financeiro
- Sistema tributário, de RH ou patrimonial
- Portal completo de compras
- Plataforma completa de pregão eletrônico
- Publicação automatizada no PNCP ou em plataformas de disputa (registro declarado de publicação é permitido)
- Aplicativo nativo Android/iOS (acesso por web responsiva/PWA)
- Banco de preços próprio ou integração comercial com bancos de preços
- Checkout automatizado, assinatura individual por usuário, gestão de empenho/liquidação/pagamento

## Stack
- **Frontend:** React 19 + TypeScript + Vite 7 + TailwindCSS 4 + wouter (roteamento) + TanStack Query + Radix UI / shadcn + TipTap (editor) + Recharts
- **Backend:** Node.js + TypeScript + Express 4 + tRPC 11 (com superjson)
- **ORM:** Drizzle ORM
- **Banco:** MySQL (via `mysql2`)
- **Storage:** AWS S3 (`@aws-sdk/client-s3`)
- **Infraestrutura:** Railway
- **Testes:** Vitest (obrigatório — migrations, staging e testes são regras fundamentais)
- **IA:** multi-provider via `server/_core/llm.ts` — default Gemini 2.5 Flash (`@google/generative-ai`); Claude e OpenAI preparados (ver `docs/architecture/AI_PROVIDER_CONFIG.md`)
- **Auth:** JWT em cookie HTTP-only via `jose` + bcrypt (email/senha próprio)
- **E-mail transacional:** Brevo (convites e recuperação de senha) — provider `console`/`fake` em dev
- **Billing:** Stripe (`billingRouter`) — **legado preservado, desativado na jornada comercial** (checkout por usuário recusado; decisão de 26/11/2026). Modelo vigente: licenciamento institucional por organização (`docs/architecture/LAUNCH_READY_COMMERCIAL_MODEL_DECISION.md`)
- **Config:** leitura de env centralizada em `server/config/*` (nunca `process.env` direto)
- **Package manager:** pnpm (`pnpm@10.4.1`)
- **Runtime dev:** `tsx watch`; build de produção com `vite build` + `esbuild`

## Estrutura de pastas
```
licigov-pro/
├── client/src/
│   ├── _core/hooks/     # useAuth
│   ├── lib/trpc.ts      # Client tRPC
│   └── pages/           # Rotas (wouter)
├── server/
│   ├── _core/
│   │   ├── index.ts     # Entry point Express
│   │   ├── trpc.ts      # Procedures: publicProcedure / protectedProcedure / adminProcedure
│   │   ├── context.ts   # createContext (auth)
│   │   ├── sdk.ts       # JWT (jose) — auth próprio email/senha
│   │   ├── llm.ts       # Abstração LLM multi-provider
│   │   ├── ai/          # Providers de IA (gemini, mock, adapter, policy)
│   │   └── env.ts       # @deprecated — re-exporta server/config (compat)
│   ├── config/          # Leitura/validação de env (fonte única: env.ts, ai.ts, aws.ts, auth.ts, email.ts…)
│   ├── routers.ts       # AppRouter (60+ sub-routers)
│   ├── routers/         # Um arquivo por sub-router (authRouter, billingRouter, contractsRouter…)
│   ├── bootstrap.ts     # Bootstrap institucional / admin inicial
│   ├── db/              # Camada de dados Drizzle
│   ├── domain/          # Regras de negócio
│   ├── kernel/          # Núcleo institucional
│   ├── middleware/      # Middlewares Express
│   ├── parsers/         # Parsing de documentos
│   ├── providers/       # Integrações externas
│   ├── rag/             # RAG sobre Lei 14.133/2021
│   ├── services/        # email/ (Brevo), invitations, exports, etc.
│   ├── storage.ts       # Upload/download S3
│   └── __tests__/       # Testes Vitest (unit + integration)
├── drizzle/
│   ├── schema.ts        # ~297 tabelas MySQL
│   └── migrations/      # migrations obrigatórias
├── shared/              # Tipos e constantes compartilhados
├── docs/architecture/   # Documentação arquitetural (PRODUCT_NORTH_STAR, AI_PROVIDER_CONFIG…)
├── scripts/             # schema-audit.ts, ai-models.ts
└── .githooks/           # pre-commit (grafo Graphify), ativado pelo script `prepare`
```

## Como rodar (comandos)
Requer **pnpm** e um MySQL acessível via `DATABASE_URL`.

```bash
pnpm install            # instala deps + configura git hooks (script `prepare`)
cp .env.example .env    # preencher DATABASE_URL, JWT_SECRET, GEMINI_API_KEY…

# Desenvolvimento (tsx watch, APP_ENV=development)
pnpm dev
pnpm dev:staging        # APP_ENV=staging

# Qualidade
pnpm check              # tsc --noEmit (type-check)
pnpm lint               # eslint . --max-warnings 0
pnpm format             # prettier --write .

# Testes (Vitest)
pnpm test               # vitest run (suíte completa)
pnpm test:smoke:security # smoke de isolamento multi-tenant / RBAC

# Banco (Drizzle Kit)
pnpm db:generate        # gerar migration a partir do schema (obrigatório ao mudar schema)
pnpm db:migrate         # aplicar migrations
pnpm db:push            # push direto — SÓ em dev/local, NUNCA em produção
pnpm db:audit           # auditoria de schema

# Build / produção
pnpm build              # vite build + esbuild do server → dist/
pnpm start              # node dist/index.js
pnpm start:staging      # APP_ENV=staging

# Utilitários
pnpm ai:models          # inspeciona modelos de IA disponíveis
```

**Ambiente:** `APP_ENV` (development | staging | production) tem **precedência sobre `NODE_ENV`**.
**CI (GitHub Actions):** `ci.yml`, `schema-audit.yml`, `db-backup.yml`, `ai-models.yml`.
**Git hooks:** `.githooks/pre-commit` mantém o grafo Graphify sincronizado (não bloqueia o commit se ausente).

## Módulos oficiais (arquitetura funcional)
| Módulo | Descrição | Status |
|---|---|---|
| **Licitações** | DFD → ETP → TR → Edital | Funcional ponta a ponta (smoke integrado J1); Edital BLL por modelo institucional — core do MVP |
| **Contratação Direta** | Dispensa, Inexigibilidade, Credenciamento | Parcial (workspace, documentos, contrato derivado; entrada sem DFD) |
| **Parecer Jurídico** | Parecer inicial, adjudicação, favorável/desfavorável | Parcial (workspace + assinatura; entrada via solicitação institucional) |
| **Contratos e Aditivos** | Geração contratual, aditivos, reaproveitamento processual | Parcial (Contract Workspace, aditivos/apostilamentos, contrato vigente legado; ativação de minuta pendente de definição jurídica) |
| **Gestão** | Calendário, protocolos, andamento, indicadores, produtividade | Implementado |
| **Documentos** | Upload, versionamento, histórico, rastreabilidade | Parcial |
| **IA** | Geração contextual, validação, revisão, apoio jurídico-operacional | Em desenvolvimento |
| **Administração** | Usuários, permissões, auditoria, logs, configurações | Parcial |

> Estado detalhado e prioridades P0/P1/P2: [`roadmap/PRODUCT_ROADMAP.md`](roadmap/PRODUCT_ROADMAP.md) (mapa de reutilização do ciclo out/2026).

## Módulo Gestão — o que já existe
- Kanban com 7 colunas e drag & drop
- Lista com busca em tempo real
- Calendário com tarefas por dia (grid mensal, navegação, legenda)
- Dashboard analítico: 4 KPIs + 4 gráficos
- Modal de detalhes integrado
- Comentários e anexos (backend completo, limite 10MB, upload S3)
- 7 status: Pendente, Em Andamento, Pausada, Atrasada, Aguardando Informação, Concluída, Cancelada
- 4 prioridades: Baixa, Média, Alta, Urgente (cores diferenciadas)
- Indicadores visuais de prazo (4 cores: verde >7d, amarelo 3-7d, laranja 1-3d, vermelho vencido)
- Relatório PDF/Markdown e Excel com formatação
- Vinculação com processos licitatórios

## Variáveis de ambiente necessárias
> Referência completa e comentada em [`.env.example`](.env.example). Leitura sempre via `server/config/*`.

```env
# Servidor — APP_ENV tem precedência sobre NODE_ENV
NODE_ENV=development
APP_ENV=development           # development | staging | production
PORT=3000

# Banco (MySQL ou compatível)
DATABASE_URL=mysql://usuario:senha@host:3306/licigov

# Auth / sessão
JWT_SECRET=string-longa-minimo-32-chars
SESSION_TTL_HOURS=24          # 1..720 (default 24)
ALLOW_PUBLIC_REGISTRATION=false  # fail-closed; NUNCA true em produção
# Bootstrap do admin de plataforma NÃO roda mais no boot do servidor — é um comando
# explícito (`pnpm admin:bootstrap`, ver ADMIN_BOOTSTRAP_* em .env.example).

# IA — default Gemini; multi-provider (ver docs/architecture/AI_PROVIDER_CONFIG.md)
GEMINI_API_KEY=sua-chave-gemini
# AI_PROVIDER=gemini           # gemini | claude | openai (default: gemini)
# AI_MODEL=gemini-2.5-flash
# ANTHROPIC_API_KEY=           # Claude (contrato preparado)
# OPENAI_API_KEY=              # OpenAI (contrato preparado)

# E-mail transacional (Brevo) — convites e recuperação de senha
# EMAIL_PROVIDER=console       # brevo | console | fake (default: console em dev, brevo em staging/prod)
# EMAIL_ENABLED=false
# BREVO_API_KEY=               # obrigatórias em staging/produção (fail-closed)
# BREVO_SENDER_EMAIL=
# BREVO_SENDER_NAME=LiciGov Pro
# APP_BASE_URL=http://localhost:3000

# AWS S3 — obrigatório em produção
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
AWS_S3_REGION=us-east-1
AWS_S3_BUCKET=
```

> **Legado Manus:** variáveis `OAUTH_SERVER_URL`, `VITE_APP_ID`, `OWNER_OPEN_ID`, `BUILT_IN_FORGE_API_*`
> não são mais usadas após a Fase 2 do plano de recuperação (ver skill `manus-migration`).

## Integrações externas planejadas
- **CATMAT/CATSER:** `https://dadosabertos.compras.gov.br` — API pública, sem autenticação
  - CATMAT: `GET /modulo-material/4_consultarItemMaterial?descricaoItem=X`
  - CATSER: `GET /modulo-servico/6_consultarItemServico?descricaoItem=X`
- **RAG sobre Lei 14.133/2021:** base de conhecimento em `server/services/`

## Documentos que o sistema gera
- **DFD** — Documento de Formalização da Demanda (art. 12, § 1º)
- **ETP** — Estudo Técnico Preliminar (art. 18)
- **TR** — Termo de Referência (art. 6º, XXIII)
- **Edital** — Modalidade, Formato (Presencial/Eletrônico), Critério de Julgamento, Regime de Contratação
- **Parecer** — Inicial, adjudicação, favorável/desfavorável
- **Contrato** — Geração contratual com reaproveitamento de dados processuais
- **Aditivo** — Prorrogação, acréscimo, reequilíbrio

## Princípio central da IA
> "O diferencial do sistema NÃO é apenas gerar texto com IA.
> O diferencial é estruturar tecnicamente a contratação pública com inteligência operacional,
> padronização e segurança jurídica."

Toda saída de IA deve ser: **editável, revisável e validada por humano.**

## Regras do agente

### Regras fundamentais (não negociáveis)
- TypeScript strict em todos os arquivos novos
- Migrations obrigatórias para toda mudança de schema (nunca db:push em produção)
- Staging obrigatório antes de produção
- Testes Vitest obrigatórios para lógica de negócio nova
- Rastreabilidade obrigatória (logs, auditoria, versionamento)

### Ao trabalhar em `server/_core/llm.ts`
- Manter a mesma assinatura de `invokeLLM(params: InvokeParams): Promise<InvokeResult>`
- Multi-provider: default Gemini 2.5 Flash (`@google/generative-ai`); Claude/OpenAI selecionáveis via `AI_PROVIDER`
- Ler configuração via `server/config/*` (nunca `process.env` direto — `server/_core/env.ts` é re-export deprecado)

### Ao trabalhar em autenticação
- `signSession` e `verifySession` com `jose` já existem — reutilizar
- Auth próprio: email + senha com bcrypt (já implementado)
- Sessão via cookie HTTP-only com JWT

### Ao trabalhar com storage (S3)
- Uploads sempre via AWS S3 — nunca base64 em banco
- Organizar chaves S3 por: `{modulo}/{processoId}/{timestamp}-{filename}`

### Ao gerar documentos com IA
- Sempre passar por `server/_core/llm.ts` (nunca chamar Gemini diretamente nos routers)
- Incluir artigo relevante da Lei 14.133/2021 no prompt
- Retornar JSON estruturado validado com Zod
- Sempre incluir aviso de revisão obrigatória ao usuário

### Ao mexer no banco (Drizzle)
- Schema em `drizzle/schema.ts`; camada de acesso em `server/db/`
- Nunca string interpolation — sempre parâmetros Drizzle
- Sempre gerar migration (`pnpm db:generate`) e aplicar com `pnpm db:migrate` — nunca só `db:push` em produção
- Numeração de processos: transação atômica (padrão AAAA/NNNN)

### Agentes de IA, confirmações humanas e evidências (P0 — permanente)
> Origem: auditoria pré-emissão H5 (nov/2026). Dossiê: [`docs/audits/HOMOLOGATION_H1_H5_EVIDENCE_RECLASSIFICATION.md`](docs/audits/HOMOLOGATION_H1_H5_EVIDENCE_RECLASSIFICATION.md).

**Agentes de IA não podem se apresentar como pessoas que realizaram uma confirmação humana.** Sem participação humana efetiva, é proibido:
marcar declarações pessoais de responsabilidade ("Confirmo, como pessoa responsável…"); confirmar atos em nome de autoridades; aceitar revisões
como humanas; substituir `[REVISAR]` por declarações de conferência; reconhecer desvios estruturais para liberar emissão; usar identidades técnicas
distintas como prova de pessoas distintas; declarar aprovação jurídica inexistente. O backend não distingue uma automação que usa a sessão de
alguém de um clique humano: a regra é operacional e vale mesmo quando a tela "deixa". Automação de homologação usa `scripts/homologation-e2e.ts`
(`replaceReviewMarkersForMechanismOnly`, `MECHANISM_ONLY_EMISSION_REASON`, `assertNoFictitiousReviewClaim`) e toda evidência que produz é
`MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Etapas que exigem decisão humana não são executadas pelo agente: o relatório as classifica como
`BLOCKED_HUMAN_REVIEW` (classificação de relatório; não é um estado do sistema) até uma pessoa real agir. Testes automatizados em banco descartável
não são evidência de revisão; prefira textos neutros nas fixtures (há legados com "conferido" — ver o dossiê).
Delegação formal futura só com proveniência explícita (`docs/architecture/DELEGATED_EXECUTION_AND_HUMAN_REVIEW_SPEC.md`), nunca por declaração do agente.

### Jamais
- Propor features de ERP, contabilidade, tributação ou RH **para os órgãos clientes** (fora do escopo). O back-office interno
  da empresa (LiciGov Control Center: clientes, licenças, contratos comerciais e receita do fornecedor) segue a seção
  "Back-office do Fornecedor" de `docs/architecture/PRODUCT_NORTH_STAR.md`.
- Hardcodar chaves de API
- Fazer push direto em produção sem staging
