# LiciGov Control Center — Relatório consolidado da missão ADMIN-1 → ADMIN-5 (dez/2026)

> Missão mestre "LICIGOV CONTROL CENTER — ADMIN-1 → ADMIN-4 + PREPARAÇÃO TÉCNICA DO ADMIN-5" (06/12/2026), executada por
> agente de IA com integrador único, auditoria independente somente leitura por incremento e entrega pela staging.
> **Homologação humana: NOT_VERIFIED. Liberação comercial: NÃO DECLARADA.** Nenhum passo humano foi simulado.

## 1. Quadro consolidado

| Incremento | Desenvolvimento | CI | Integração | Deployment | Ativação operacional | Homologação |
|---|---|---|---|---|---|---|
| ADMIN-1 — fundação (autoridade por capacidades, motor de licenças, clientes comerciais, enforcement desligado) | PASS | PASS (5/5) | PASS — PR #376, squash `4eda1bf` | STAGING_TECHNICAL_PASS (deploy `92d33d01`) | NOT_APPLICABLE (modo transição; Owner não designado — decisão do Owner) | NOT_VERIFIED |
| ADMIN-2 — gestão comercial (CRM, propostas, contratos, documentos, upload governado) | PASS | PASS (5/5) | PASS — PR #377, squash `fdb941c` | STAGING_TECHNICAL_PASS (deploy `aca4e545`) | NOT_APPLICABLE | NOT_VERIFIED |
| ADMIN-3 — financeiro do fornecedor (empenhos, faturamento, recebimentos) | PASS | PASS (5/5) | PASS — PR #378, squash `283ab4a` | STAGING_TECHNICAL_PASS (deploy `3af4efe5`) | NOT_APPLICABLE | NOT_VERIFIED |
| ADMIN-4 — painel do Owner, custo de IA, alertas, MFA e sessões | PASS | PASS (5/5 no head `a3b076a`) | PASS — PR #379, squash `aa5bbc8` | STAGING_TECHNICAL_PASS (deploy `5fee6b0a`; 0325 aplicada no predeploy) | BLOCKED — políticas `PLATFORM_ADMIN_MFA_REQUIRED` e `CONTROL_CENTER_ALERT_EMAILS_ENABLED` desligadas por padrão (decisão do Owner) | NOT_VERIFIED |
| ADMIN-5 — jornada integrada descartável + roteiro de homologação humana | PASS | PASS (5/5 no head `35e1eb4`) | PASS — PR #380, squash `c8811c6` | STAGING_TECHNICAL_PASS (deploy `1d44188c`; sem migration nova) | NOT_APPLICABLE | NOT_VERIFIED (roteiro pronto para execução humana) |

Legenda: `STAGING_TECHNICAL_PASS` = build e deploy automáticos da staging concluídos, migrations aplicadas pelo predeploy
canônico sob advisory lock, boot com schema validado, `/readyz` e `/healthz` 200. Não é homologação funcional.

## 2. O que foi entregue

- **ADMIN-1 — fundação.**
  - Autoridade de plataforma por capacidades: `platform.owner`, `commercial.manage`, `finance.manage`, `licensing.manage` e `tenant.support`.
  - Dois modos de operação:
    - **transição**, que preserva o acesso atual de todos os admins;
    - **governado**, com Owner designado só pelo bootstrap explícito.
  - Motor único de licenças: atômico, com CAS, idempotente e com histórico append-only. Duplicidade legada fica em `BLOCKED_DATA_RECONCILIATION`.
  - Clientes comerciais separados dos tenants.
  - Enforcement comercial central desligado por padrão.
  - Migration 0322 aditiva.
- **ADMIN-2 — gestão comercial.**
  - CRM append-only.
  - Propostas com valor em centavos, CAS e idempotência.
  - Contratos comerciais separados dos institucionais: a ativação exige o contrato assinado anexado.
  - Upload governado: chave emitida pelo servidor, SHA-256 e download assinado e auditado.
  - Documentos da empresa versionados.
  - Migration 0323 aditiva.
- **ADMIN-3 — financeiro do fornecedor.**
  - Empenhos em livro append-only: original, reforço e anulação limitada ao saldo.
  - Faturamento por competência, com nota emitida fora do sistema, retenções informadas e líquido calculado no servidor.
  - Recebimentos e estornos.
  - Cancelamento com CAS, só sem recebimento confirmado.
  - Migration 0324 aditiva. Empenhos legados intocados.
  - Sem banco, nota fiscal ou cobrança.
- **ADMIN-4 — painel do Owner, custo de IA, alertas e segurança.**
  - Painel com indicadores reais.
  - Medidor de IA append-only com metodologia explícita: modelo efetivo, tokens reportados (incluindo raciocínio) e custo estimado em micro-US$ com versão da tabela. Modelo sem preço aparece como "não estimado".
  - Alertas idempotentes no `email_outbox`, só com a política ligada.
  - MFA TOTP opcional.
  - Revogação de sessão no servidor (`tv`) e método de autenticação na sessão (`amr`).
  - Política `PLATFORM_ADMIN_MFA_REQUIRED` com portão único (`requireUser`, `adminProcedure`, upload REST).
  - Migration 0325 aditiva.
  - As duas políticas novas estão **desligadas**.
- **ADMIN-5 — preparação técnica da homologação.**
  - Jornada integrada J-CC num único cenário encadeado, em MySQL descartável, com prova de que a organização 1 não muda.
  - Roteiro de homologação humana em `docs/audits/CONTROL_CENTER_HUMAN_HOMOLOGATION_SCRIPT.md`.

## 3. Evidências

| Incremento | PR | Head validado na CI | Squash na staging | Deploy automático (staging) |
|---|---|---|---|---|
| ADMIN-1 | #376 | `8689654` (5/5) | `4eda1bf` | `92d33d01` SUCCESS |
| ADMIN-2 | #377 | `71de9c4` (5/5) | `fdb941c` | `aca4e545` SUCCESS |
| ADMIN-3 | #378 | `ad08dcb` (5/5) | `283ab4a` | `3af4efe5` SUCCESS |
| ADMIN-4 | #379 | `a3b076a` (5/5) | `aa5bbc8` | `5fee6b0a` SUCCESS |
| ADMIN-5 | #380 | `35e1eb4` (5/5) | `c8811c6` | `1d44188c` SUCCESS |

**Gates de CI em cada PR:**
1. Typecheck + Lint;
2. Testes Automatizados;
3. Smoke MySQL + Isolamento, com etapas próprias para os smokes do ADMIN-0.1 ao ADMIN-5 e para o `test:smoke:security`;
4. Build de Produção;
5. Auditoria de Dependências (0 high/critical).

**Verificação de cada deploy:**
- predeploy `db:release:predeploy` com migrations sob advisory lock;
- boot "Schema validado", que prova pelo hash que a migration mais recente do build está aplicada;
- `/readyz` e `/healthz` 200.

**Auditoria independente somente leitura por incremento:**
- todos os P0 e P1 do escopo foram corrigidos na própria rodada;
- no ADMIN-4 houve ainda uma revisão focada no delta corrigido, sem P0/P1.

## 4. Decisões do Owner (nada disso foi executado pelo agente)

1. Designar o Owner da plataforma com `pnpm platform:owner:bootstrap`: comando governado, executado por pessoa autorizada. Até lá vale o modo de transição.
2. Reconciliar os pares de licença legados ambíguos (`BLOCKED_DATA_RECONCILIATION`). Não há reconciliação automática.
3. Ativar o enforcement comercial (`MODULE_LICENSE_ENFORCEMENT`): quando e para quais órgãos.
4. Mapear o contrato derivado da Contratação Direta: hoje exige o módulo `contratos` quando o enforcement está ligado.
5. Documentos legados da empresa sem upload governado: reenviar como nova versão quando necessário.
6. Arquivos arquivados continuam baixáveis, com histórico auditado. Decisão de produto.
7. Empenhos legados em `proposal_requests` foram mantidos como estão, sem reinterpretar a escala monetária.
8. Numeração de NF única só entre notas ativas: confirmar a regra.
9. Contrato encerrado aceitar nota ou reforço dentro da vigência original.
10. Preço oficial do modelo canônico configurado (`gemini-3.8-flash`, hoje "não estimado") e câmbio USD→BRL.
11. Ligar `PLATFORM_ADMIN_MFA_REQUIRED`. Antes disso, **toda a equipe cadastra o MFA**.
12. Ligar `CONTROL_CENTER_ALERT_EMAILS_ENABLED`. Isso **envia e-mail real** pela Brevo da staging.
13. Rotacionar o `JWT_SECRET` invalida os MFA cadastrados: todos precisam recadastrar.
14. Executar a homologação humana pelo roteiro e decidir a promoção staging → produção, que está fora desta missão.

## 5. Backlog P2 (não bloqueia; registrado nos PRs)

- **ADMIN-1:**
  - routers técnicos (`featureFlagAdmin`, `deployment`, `stability`, `aiUsage`) ainda dependem de `adminProcedure`, sem mapeamento para capacidades. Desde o ADMIN-4 passam pelo portão de MFA;
  - `startOnboarding` cria o órgão e só depois vincula o cliente. Uma falha é recuperável repetindo com o mesmo slug;
  - escritores legados de licença continuam exportados, sem chamadores;
  - `licensedFeatures` da fachada legada é ignorado;
  - no modo governado, um admin não-Owner não consegue se autorrebaixar.
- **ADMIN-2:**
  - arquivos arquivados continuam baixáveis;
  - leituras legadas de `companyDocuments` ainda devolvem `fileKey`/`fileUrl`;
  - o limite do body parser (cerca de 7,8 MB efetivos) devolve um 413 genérico;
  - as listas expõem `idempotencyKey`/`correlationId`;
  - `files.*` responde NOT_FOUND antes de checar a capacidade.
- **ADMIN-3:**
  - nota com líquido zero aparece como "Recebida";
  - a carteira está limitada a 500 contratos;
  - há deadlocks possíveis por gap lock entre contratos distintos (o rollback é limpo);
  - `activeFiles` aparece duplicado;
  - o diálogo mantém a chave depois de `IDEMPOTENCY_KEY_REUSED`.
- **ADMIN-4:**
  - Fluxo do MFA:
    - não pede reautenticação por senha antes de cadastrar ou desativar o MFA;
    - os hashes dos códigos de recuperação não usam HMAC com chave;
    - o desafio não tem `jti` de uso único;
    - o AES-GCM não usa AAD;
    - o MFA de um admin rebaixado não pode ser redefinido;
    - a isenção é por prefixo (`security.self.*`).
  - Contagem, logs e operação:
    - o rate limit não é distribuído;
    - as falhas de MFA não são auditadas;
    - o fuso fica em UTC, não em São Paulo;
    - o medidor de IA roda sem timeout;
    - nenhum chamador de `invokeLLM` passa `usageContext`;
    - o login depende da 0325 aplicada antes do código, o que o predeploy garante.

## 6. Limites respeitados

**Não houve:**
- merge em `main` ou deploy em produção;
- deploy ou rollback manual;
- SQL ou DDL remoto, nem `db:push`;
- alteração de migration já aplicada;
- alteração de secret ou flag remota;
- bootstrap remoto de Owner;
- alteração de usuário real, licença real, órgão ou tenant remoto;
- envio de e-mail real;
- integração bancária, nota fiscal ou cobrança;
- force push ou bypass de hook ou de CI.

**Banco e dados:**
- Nenhuma consulta remota ao banco da staging. Não havia credencial comprovadamente read-only, então não consultei.
- A organização 1 (Prefeitura de Moreira Sales) não foi usada em nenhum teste. A jornada do ADMIN-5 **prova** que ela não muda.
- Testes só em bancos MySQL locais descartáveis, com dados sintéticos identificados.

**Preservados:** Prompt 16, LICIGOV-MODULAR, SheetJS 0.20.3 e o baseline vazio de vulnerabilidades high/critical.

**Atos humanos:** nenhum foi simulado. A homologação segue `NOT_VERIFIED`.

## 7. Próximo incremento de valor

Depois da homologação humana e da designação do Owner, o próximo incremento é a **renovação comercial a partir do alerta**: o alerta de contrato a vencer abre uma proposta de renovação já preenchida. O incremento reaproveita o fluxo de propostas e contratos do ADMIN-2 e a vigência do ADMIN-3, sem criar um motor novo. Ele fecha o ciclo comercial do fornecedor dentro do Control Center.

