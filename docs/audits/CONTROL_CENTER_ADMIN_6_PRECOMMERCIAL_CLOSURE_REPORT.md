# LiciGov Control Center — ADMIN-6: fechamento pré-comercial (relatório)

> **Data de referência:** 07/12/2026. **Destino:** staging. **Homologação humana:** `NOT_VERIFIED`.
> **Liberação comercial: NÃO DECLARADA.** Nenhuma política foi ligada, nenhum secret foi alterado, nenhuma conta real
> foi modificada e o Owner não foi designado remotamente. A organização 1 (dados reais de Moreira Sales) não foi usada
> como fixture nem como alvo; os testes integrados conferem, no fim, que ela não mudou.

## A. Objetivo e linha de base

Consolidar o Control Center (back-office interno do fornecedor), corrigir os riscos materiais apontados no ciclo
ADMIN-1 → ADMIN-5 e preparar a homologação humana e a operação comercial — sem expandir escopo e sem reabrir os ciclos
anteriores.

| Item | Valor |
|---|---|
| `main` | `772ab15` (intocada) — deploy de produção intocado |
| `staging` (base) | `c8811c6` — deploy `1d44188c` SUCCESS |
| Última migration aplicada antes | `0325` |
| Branch de trabalho | `feat/admin-6-precommercial-closure` |
| Orquestração | 3 investigadores somente leitura (segurança/autoridade; licenciamento/storage; IA/financeiro/documentos) → um único integrador → um auditor independente somente leitura |

## B. Diagnóstico (causas confirmadas no código)

| Frente | Causa encontrada |
|---|---|
| A1 | Cadastrar/desativar MFA exigia só a sessão; com a política ligada, quem soubesse apenas a senha de uma conta sem MFA conseguia registrar o próprio autenticador. Bootstrap do Owner tirava, sem aviso, as capacidades implícitas dos outros admins |
| A2 | O desafio de login (JWT curto) podia ser reutilizado dentro da validade; não havia id persistido nem consumo atômico |
| A3 | Limite de tentativas só em memória e por IP; falhas do segundo fator não eram auditadas |
| A4 | Segredo TOTP cifrado com chave derivada do `JWT_SECRET` (rotacionar a sessão apagaria todos os MFAs); sem AAD por conta; códigos de recuperação em SHA-256 simples |
| A5 | Isenções da política de MFA por prefixo de rota (`startsWith`) |
| A6 | Não há biblioteca de QR instalada; gerar QR por serviço externo exporia o segredo |
| A7 | Rotas legadas com `adminProcedure` genérico (flags por órgão, catálogo global de plataformas, custo de IA, assinaturas, deploy/estabilidade, lista de órgãos); várias escritas não revalidavam a autoridade dentro da transação |
| B1 | `createFromDirectProcurement` exigia o módulo Contratos: a Contratação Direta não concluía a própria jornada |
| C | Falha depois do upload apagava o objeto mesmo quando o commit podia ter ocorrido (commit ambíguo ⇒ objeto referenciado apagado) |
| D1 | Medidor de IA sem limite de tempo (resposta já paga presa no pool) |
| D2 | Modelo configurado sem preço oficial (custo sempre "não estimado"); metodologia dizia que embeddings eram "locais" |
| D3 | Número da nota sem normalização (`nf-1` ≠ `NF-1`); reuso do número de nota cancelada sem rastro |
| D4 | Contrato encerrado aceitava reforço de empenho e nota nova; o encerramento não gravava data |
| D5 | Documentos arquivados sem marcação de "vigente"; download de arquivado não identificado na auditoria; router legado devolvia `fileKey`/`fileUrl` crus |

## C. Implementação (integrador único)

**Frente A — segurança administrativa e MFA**
- Migration **0326** aditiva: tabela `platform_security_tickets` (hash único do tíquete, finalidade `mfa_login` |
  `mfa_enrollment`, conta, `token_version`, tentativas, validade, consumo/revogação, correlação) e índice por
  conta/finalidade/data; coluna anulável `commercial_contracts.terminated_on`. Nenhuma migration anterior alterada.
- **A2:** desafio de login com id próprio (só o hash no banco), validade de 5 min, vínculo com conta e `tokenVersion`,
  consumo atômico com `FOR UPDATE` na mesma transação da verificação do código; sucesso revoga os demais desafios abertos.
- **A3:** 5 tentativas por desafio e 10 falhas por conta em 15 min, **somadas no banco** (valem entre instâncias);
  bloqueios auditados com minimização (sem código, sem segredo); mensagens neutras. O limite em memória por IP continua.
- **A1:** senha atual exigida para cadastrar, desativar, regenerar códigos e redefinir MFA de outro membro (nunca
  registrada). Com `PLATFORM_ADMIN_MFA_REQUIRED` ligada, o cadastro exige **autorização de uso único** emitida pelo
  Owner (24 h, vinculada à conta e à `tokenVersion`, só o hash no banco, reemissão revoga a anterior, auditada; o Owner
  não autoriza a si mesmo). Recuperação extrema por `pnpm platform:mfa:grant` (fail-closed: confirmação, e-mail, motivo;
  reset do MFA existente só com flag explícita). Bootstrap do Owner com **simulação** e **ACK** da quantidade de admins
  afetados, rótulo do operador e ambiente na auditoria.
- **A4:** formato `v2.<kid>.<iv>.<tag>.<ct>` com AAD por conta; chave dedicada opcional `PLATFORM_MFA_ENCRYPTION_KEY`
  (+ `_PREVIOUS` para rotação) com separação de domínio (cifragem × HMAC); sem chave, deriva do segredo de sessão com
  rótulo próprio (ninguém é bloqueado); valor inválido não derruba o app nem cai silenciosamente para a derivada
  (recusa cadastros novos com aviso); v1 só leitura; recifragem preguiçosa no próximo uso; códigos de recuperação em
  HMAC com `alg`/`kid` (SHA-256 legado continua verificável). Painel "Proteção do MFA no servidor" sem revelar a chave.
- **A5:** isenções da política de MFA em lista fechada de procedures.
- **A6:** sem QR (nenhuma biblioteca local já instalada; serviço externo exporia o segredo). Mantidas a chave manual e o
  endereço `otpauth://`, em pt-BR. Registrado como melhoria futura.
- **A7:** flags por órgão → `tenant.support`; catálogo global de plataformas, deploy e estabilidade → estratégico (Owner);
  custo de IA e assinaturas legadas → `finance.manage`; lista de órgãos → `commercial.manage` ou `tenant.support`.
  Revalidação da autoridade **dentro** das transações (licenças, ativação de órgão, mutações comerciais/financeiras),
  com `PlatformAuthorityChangedError` (FORBIDDEN) e nada gravado no rebaixamento/revogação concorrente.

**Frente B — licenciamento**
- **B1:** `createFromDirectProcurement` aceita licença de Contratos **ou** de Contratação Direta; o serviço exige o
  workspace da Direta no próprio órgão e, quando autorizado só pela Direta, ratificação vigente "ratificado". Demais
  gates inalterados.
- **B3:** fail-closed preservado; `BLOCKED_DATA_RECONCILIATION` preservado; integridade diferente de `ok` passa a gerar
  log `warn`. **B4:** plano de rollout na seção 0-C do roteiro. `MODULE_LICENSE_ENFORCEMENT` **não** foi ativado.

**Frente C — storage:** `compensateStoredObject` só apaga quando a falha é comprovadamente anterior ao commit (recusa
planejada, chave duplicada ou erro lançado dentro do corpo da transação, marcado por `txBody`); em commit ambíguo
preserva o objeto e registra `storage_orphan_candidate`. Chaves de evidência com `randomUUID`.

**Frente D:** D1 limite de 2 s no medidor, log `ai_usage_record_timeout` (resultado desconhecido), sem segunda gravação;
D2 nenhum preço inventado — aviso explícito no painel quando o modelo configurado não tem preço; metodologia corrigida
(embeddings remotos não medidos; retentativas falhas não registradas); D3 número normalizado (caixa/espaços),
`reusedCancelledInvoiceId` no retorno e na auditoria, aviso na tela; D4 encerramento grava `terminated_on`, recusa
reforço e notas de competência posterior (competência anterior continua aceita); D5 `isCurrent` (maior versão não
arquivada por tipo), selos "Vigente"/"Versão anterior"/"Arquivado", auditoria do download com `archived`, router legado
com a mesma projeção governada (sem `fileKey`/`fileUrl`) e `checkExpiring` só sobre vigentes; D6 ajustes de texto e
avisos na interface.

**Frente E:** roteiro `docs/audits/CONTROL_CENTER_HUMAN_HOMOLOGATION_SCRIPT.md` atualizado — 0-A bootstrap com
instruções exatas, 0-B recuperação do MFA, 0-C tabela de ativação de políticas, 0-D checklist do Owner em 15 passos,
correções (2.3 propostas em Clientes → detalhe; 2.6/2.7; 4.2–4.4; texto "Acesso restrito"), novos passos 1.6, 3.8–3.9,
5.9–5.11 e bloco 9 (Direta sem Contratos). Jornadas institucionais preservadas. `.env.example` documentado.

## D. Testes e gates (execução real)

Classificação: `LOCAL_PASS` (MySQL 8 local, bancos descartáveis, dados sintéticos, storage e e-mail simulados) + CI no
HEAD final (seção G). Nenhum destes testes é revisão humana nem homologação.

| Gate | Resultado |
|---|---|
| `pnpm check` (tsc) | OK no estado final |
| Lint de não-regressão (`eslint --max-warnings 0` nos `.ts/.tsx` alterados) | OK — dívida herdada de `stabilityRouter.ts` (imports sem uso) e `aiUsageRouter.ts` (`any`) corrigida por estar em arquivos tocados |
| Suíte Vitest completa (sem banco) | 699 arquivos / 11.051 testes: 1 falha no guard R11.3 (não reconhecia as procedures de capacidade, que derivam de `platformAdminProcedure`) — guard estendido, sem afrouxar; arquivo repetido: 18/18 |
| Todos os smokes MySQL da CI + `test:smoke:security` (159 arquivos, sequencial) | **159/159 arquivos, 1.342/1.342 testes** (commit da implementação) |
| Smoke novo `admin-6-control-center-mysql-smoke.test.ts` | 26/26 após as correções da auditoria (inclui o teste concorrente com prova negativa e o modo `observe`) |
| Migration 0326 (`control-center-0326-migration-mysql-smoke.test.ts`) | E1 FRESH e E2 UPGRADE 0325→0326 com dados — OK; regressões das migrations 0316–0325 atualizadas e OK |
| Smokes reexecutados após as correções | ADMIN-3, ADMIN-4 e ADMIN-6 (40/40); p16 e prompt09 (10/10) |
| Unitários novos | `admin-6-mfa-crypto` (14/14, inclui rotação × códigos de recuperação) e `admin-6-ai-usage-meter-timeout` (5/5) |
| `pnpm build` | OK |
| `pnpm audit:gate` | OK — 0 high/critical (baseline 0); SheetJS 0.20.3 verificado |
| `pnpm platform:owner:bootstrap` e `pnpm platform:mfa:grant` | Executados **só** num banco local descartável criado para isso e removido em seguida: sem confirmação ⇒ recusa; simulação lista os admins afetados; sem ACK ⇒ recusa; com ACK ⇒ Owner designado e auditado; repetição ⇒ "nada a fazer"; autorização emitida com 24 h, só hash, reemissão revoga a anterior, motivo e conta inexistente validados |

## E. Auditoria independente e correções

Auditor independente, somente leitura, sobre o delta completo (não escreveu o patch). Resultado: **nenhum P0; 3 P1; 9 P2.**
Os três P1 e dois P2 de integridade foram corrigidos na mesma execução, com teste dirigido a cada um.

| Achado | Classe | Correção | Evidência |
|---|---|---|---|
| Códigos de recuperação presos à chave anterior deixam de valer, em silêncio, ao retirar a chave (remover `_PREVIOUS` ou rotacionar o `JWT_SECRET` depois de adotar a chave dedicada) — a recifragem preguiçosa move só o segredo TOTP | P1 | `recoveryCodesOnInactiveKey`; o painel "Proteção do MFA" conta as contas afetadas, a própria conta vê o aviso para gerar novos códigos; `.env.example` e roteiro (0-C, 0-D passo 11, 5.11) exigem regenerar antes de retirar a chave | `admin-6-mfa-crypto.test.ts` (cenário da auditoria: TOTP legível, código antigo inválido após a rotação, aviso antes; códigos novos sobrevivem) |
| Em `observe`, o caminho "só pela Direta" recusava Direta não ratificada (e recusava mais quem tinha mais licença) | P1 | módulo autorizador só no modo `enforce`; em `observe` o contexto segue sem restrição | smoke ADMIN-6: "modo observe: só registra" (órgão só com Direta e órgão sem licença) |
| Limite de 10 falhas por conta contornável com N desafios simultâneos (soma lida antes da trava da conta) | P1 | soma das falhas movida para depois da trava do registro de MFA (primeira leitura consistente ⇒ enxerga as falhas confirmadas) | smoke ADMIN-6 "sob CONCORRÊNCIA": 14 desafios simultâneos ⇒ exatamente 10 falhas e 1 bloqueio; **prova negativa**: com a ordem antiga o mesmo teste falha (14 ≠ 10) |
| Chave do parecer externo de aditivo sem nonce (dois envios no mesmo milissegundo compartilhariam o objeto) | P2 (integridade) | nonce numérico como no fluxo da Direta | smokes p16 e prompt09 |
| Nota ativa legada gravada com espaços ("NF 100") não era detectada contra "NF100" | P2 (integridade) | conferência legada com a mesma normalização no SQL (`REGEXP_REPLACE`), sem trava (linhas legadas não são mais criadas) | smoke ADMIN-6 D3 (caso legado) |

P2 restantes (registrados no backlog, seção H): ratificação conferida fora da transação no caminho "só Direta" (não é
regressão); autoria do comando `platform:mfa:grant` sem rótulo de operador; ACK do bootstrap confere a quantidade, não
os ids; `setTenantFlag` sem revalidação dentro da transação; `revokeOthers` invalida a autorização aberta e o limitador
`user:<id>` compartilhado entre `resetMfa`/`issueGrant` (Owner equipando mais de 10 pessoas em 15 min); fallback
`updatedAt` de contratos encerrados antes do ADMIN-6; chave do storage no log `storage_orphan_candidate` (padrão
preexistente); `void nowMs` cosmético.

Verificação dirigida das correções (mesmo auditor, delta das correções): os quatro itens **OK**, sem P0/P1; dois P2
novos registrados no backlog.

Verificado sem achados pelo auditor: migration 0326 aditiva e journal coerente; A2 (uso único, concorrência, revogação
dos demais desafios, só hash); A1 (senha nas cinco operações, autorização consumida na mesma transação, autoemissão
recusada, política desligada sem exigência nova); A4 (sem padrão, sem fallback silencioso, AAD, HKDF, v1 só leitura,
comparação em tempo constante); A5; A7 (revalidação com `FOR SHARE` e mapeamento coerente com o cliente); C (`txBody`);
D1–D5; nenhum `process.env` novo no servidor; nada sensível em log ou auditoria; enforcement `off` por padrão.

## F. Segurança, integridade e proibições

- Nenhum merge em `main`, deploy manual, rollback, SQL/DDL remoto, `db:push` remoto, alteração de secret/flag, bootstrap
  remoto, designação de Owner, alteração de usuário/licença/empenho real, envio de e-mail real, emissão fiscal, cobrança
  ou integração bancária.
- Bootstrap e emissão de autorização testados **somente** em banco local descartável criado e removido no próprio teste.
- Organização 1: nunca usada; snapshot comparado ao fim do smoke ADMIN-6.
- Preservados: SheetJS 0.20.3, baseline high/critical vazia, Constituição, LICIGOV-MODULAR, Back-office do Fornecedor,
  Cognitive Kernel, AIExecutionEngine, motor documental compartilhado e migration 0325. Sem renovação inteligente.
- Nenhum segredo em log; a senha de reautenticação e os códigos nunca são persistidos em claro.

## G. Entrega

- Um único PR de `feat/admin-6-precommercial-closure` para `staging` (nunca `main`), com os 5 gates da CI
  (Typecheck + Lint; Testes Automatizados; Smoke MySQL + Isolamento; Build de Produção; Auditoria de Dependências).
- Merge **squash** em `staging` condicionado ao HEAD final auditado, aos 5 gates verdes e às proteções do branch.
- Verificação do deploy **automático** da staging (sem deploy manual): commit do deploy, predeploy aplicando a migration
  aditiva 0326, boot com "Schema validado", `/healthz` e `/readyz`, logs sem erro e nenhuma política ligada.
- Os números do PR, os ids das execuções da CI, o SHA do merge e o id do deploy ficam registrados no **adendo pós-merge**
  ao fim deste arquivo (publicado no próprio branch da missão depois da verificação; não altera código).

## H. Situação por frente, pendências do Owner e roteiro

| Frente | Desenvolvimento | Testes | Integração | Operação | Pendências |
|---|---|---|---|---|---|
| A — segurança e MFA | Concluído | `LOCAL_PASS` + CI | Em staging (`f0b686d`, deploy `9e28638e`) | Políticas desligadas | Designar Owner; MFA da equipe; decidir chave dedicada e MFA obrigatório |
| B — licenciamento | Concluído | `LOCAL_PASS` (9 combinações) + CI | Em staging (`f0b686d`, deploy `9e28638e`) | Enforcement `off` | Reconciliação humana dos pares ambíguos; decisão de rollout |
| C — storage | Concluído | `LOCAL_PASS` + CI | Em staging (`f0b686d`, deploy `9e28638e`) | — | Varredura de órfãos (backlog) |
| D — IA, financeiro, documentos | Concluído | `LOCAL_PASS` + CI | Em staging (`f0b686d`, deploy `9e28638e`) | Preço de IA "não estimado" | Preço oficial e câmbio |
| E — homologação | Roteiro atualizado | CLIs testadas em banco descartável | Em staging (`f0b686d`, deploy `9e28638e`) | `NOT_VERIFIED` | Execução humana |

**Pendências mínimas do Owner (atos humanos — o agente não executa):**
1. Designar o Owner na staging com `pnpm platform:owner:bootstrap` (simular antes; seção 0-A).
2. Cadastrar o MFA do Owner, designar um segundo Owner e cadastrar o MFA de toda a equipe.
3. Decidir a chave dedicada do MFA e, depois, `PLATFORM_ADMIN_MFA_REQUIRED` (seção 0-C).
4. Executar o roteiro de homologação humana e preencher a tabela de resultados.
5. Deliberar: preço oficial de IA e câmbio; rollout do enforcement por órgão; alertas por e-mail.

**Roteiro:** designação do Owner → segurança das contas (MFA da equipe, segundo Owner, chave dedicada, política) →
homologação humana (roteiro 0-D, blocos 1–5 e 9) → deliberação comercial (preço, enforcement, alertas).

**Backlog P2 (não bloqueia):**
- Licenciamento: `registerInForceContract` e `importExternalContract` sem gate de licença; atalho na tela da Direta para
  gerar o contrato derivado (hoje via `/contratos` → novo contrato → "Da Contratação Direta"); ratificação conferida
  fora da transação no caminho "só Direta" (reusar `withRatificationStillApplicable`).
- Segurança: login por senha com limite só em memória por IP (uma réplica); `staff.list`/`overview` legíveis por
  qualquer admin; `admin:bootstrap` cria admins sem passar pelo Owner; com a política desligada a autorização de
  cadastro fornecida não é consumida; ACK do bootstrap por quantidade (não por ids); `platform:mfa:grant` sem rótulo de
  operador; `setTenantFlag` sem revalidação dentro da transação; limitador `user:<id>` compartilhado entre `resetMfa` e
  `issueGrant`; `revokeOthers` invalida a autorização aberta; QR local (só com biblioteca local, nunca serviço externo);
  no sucesso do login com MFA, a revogação dos outros desafios abertos pode, sob concorrência, gerar deadlock com outra
  verificação da mesma conta (preexistente: a transação vítima é desfeita sem gravar nada e responde erro em vez de
  "etapa expirada" — não reabre o limite).
- IA: `gemini.ts` com `?? 0` em tokens ausentes (deveria ser "sem medição"); embeddings remotos não medidos;
  `usageContext` sem chamadores (`invokeLLM`/`executeAITask` não são usados hoje).
- Comercial/documentos: limiar do alerta de contrato (30 dias) × selo da ficha (60 dias); documentos da empresa sem
  alerta de vencimento no back-office; `proposalZipGenerator` (sem chamadores) incluiria arquivados; fallback
  `updatedAt` de contratos encerrados antes do ADMIN-6; varredura de órfãos do storage inexistente (os candidatos ficam
  só no log `storage_orphan_candidate`, que inclui a chave do objeto); a conferência de número de nota legada lê o
  snapshot da transação (um cancelamento concorrente de nota legada pode gerar um conflito espúrio — basta repetir).

---

## Adendo pós-merge (evidência da entrega — 07/12/2026)

| Etapa | Evidência |
|---|---|
| PR | #381, `feat/admin-6-precommercial-closure` → `staging`; commits `afbeac9` (implementação), `7f0906b` (correções da auditoria), `612b855` e `155d888` (documentação) |
| CI no HEAD final `155d888` | execução 47852873865 — **5/5 gates verdes**: Typecheck + Lint; Testes Automatizados; Smoke MySQL + Isolamento (inclui "Smoke — ADMIN-6", 26 testes, e a migration 0326, 2 testes); Build de Produção; Auditoria de Dependências. "Deploy (Preparação)" pulado (não se aplica a PR) |
| Pré-condições do merge | base `c8811c6` inalterada; `mergeable_state: clean`; HEAD auditado = HEAD da CI = SHA esperado no merge. A API de proteção do branch não é legível por esta integração (403) — as proteções foram respeitadas pelo próprio GitHub (`clean`) |
| Merge | **squash** em `staging` com SHA esperado `155d888` ⇒ commit `f0b686d` |
| Deploy automático da staging | `9e28638e` — SUCCESS (15:38:54 → 15:41:11 UTC), commit `f0b686d`, sem deploy manual |
| Predeploy | migrations versionadas sob advisory lock (285 ms); reference data `noop` (instalar ≠ ativar) |
| Boot | `[BOOT][staging][DB] ✓ Schema validado (ledger aplicado + estruturas críticas presentes)` — o boot falha fechado se o ledger estiver atrás do journal (que inclui a 0326) |
| Saúde | `/healthz` e `/readyz` HTTP 200, `database: ok`; nenhum log `warn`/`error` após o boot |
| Intocados | `main` (`772ab15`) e produção; nenhuma variável/secret/flag alterada por esta missão |

**Limitação registrada:** sem credencial comprovadamente somente leitura para o banco da staging, nenhuma consulta foi
feita a ele. A aplicação da 0326 é evidenciada pelo predeploy concluído e pela validação de schema do boot, não por
consulta direta. O estado das políticas (todas desligadas por padrão) não foi relido nas variáveis do serviço, para não
acessar credenciais; esta missão não alterou nenhuma.

Homologação humana: `NOT_VERIFIED`. Liberação comercial: **NÃO DECLARADA**.
