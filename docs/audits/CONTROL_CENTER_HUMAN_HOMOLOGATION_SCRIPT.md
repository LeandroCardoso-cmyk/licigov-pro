# LiciGov Control Center — Roteiro de homologação humana (ADMIN-1 → ADMIN-4)

> **Situação deste roteiro:** `NOT_VERIFIED`. Nenhum passo abaixo foi executado por pessoa. A automação do agente cobriu
> apenas testes programáticos em bancos **descartáveis** (classificação `LOCAL_PASS` / CI) e verificação técnica do
> deploy na staging (`STAGING_TECHNICAL_PASS`: build, migrations no predeploy, boot com schema validado, `/readyz` e
> `/healthz`). **Liberação comercial: NÃO DECLARADA.**
>
> Regra permanente (CLAUDE.md — "Agentes de IA, confirmações humanas e evidências"): um agente de IA não executa nem
> declara os passos marcados como **[HUMANO]**. Cada passo só vira `PASS` com o nome da pessoa, a data/hora e a evidência
> (captura de tela ou id de auditoria) registrados na tabela de resultados.

## 0. Pré-requisitos (decisões e atos do Owner — nada disso é feito pelo agente)

| # | Pré-requisito | Quem | Como |
|---|---|---|---|
| P1 | Ambiente: **staging** (`licigov-pro-staging.up.railway.app`), nunca produção | Owner | — |
| P2 | Designar o Owner da plataforma na staging (sai do modo de transição) | Owner | `pnpm platform:owner:bootstrap` com a conta do Owner, executado pelo responsável da plataforma (comando governado e auditado; não existe botão na interface) |
| P3 | Uma segunda conta da equipe da plataforma (admin) para testar delegação e segregação | Owner | Tela "Equipe da plataforma" (promoção auditada) |
| P4 | **Dados 100% sintéticos e identificados**: cliente "Cliente SINTÉTICO HOMOLOGAÇÃO AAAA-MM-DD", contrato "HOMOLOG-…", notas "NF-HOMOLOG-…" | Executor | — |
| P5 | **Proibido** usar a organização 1 (Prefeitura de Moreira Sales — dados reais) ou qualquer órgão real em licenças, vínculos ou testes. Para licenças, usar um órgão sintético explicitamente identificado, criado para a homologação | Executor | — |
| P6 | Políticas de ambiente (`PLATFORM_ADMIN_MFA_REQUIRED`, `CONTROL_CENTER_ALERT_EMAILS_ENABLED`) permanecem **desligadas** até decisão do Owner. Os passos que dependem delas ficam `BLOCKED` até a decisão. Antes de ligar o MFA obrigatório, **toda a equipe da plataforma cadastra o MFA** (com a política ligada, quem tiver a senha de uma conta sem MFA conseguiria cadastrar o próprio autenticador) | Owner | Variáveis do serviço na Railway (alteração de secret/flag é ato do Owner) |
| P7 | E-mail: na staging o provider é o do ambiente (Brevo). Enfileirar alertas com a política ligada **envia e-mail real** à equipe — só com decisão do Owner | Owner | — |

## 1. Acesso e autoridade (ADMIN-1)

| Passo | Ação [HUMANO] | Resultado esperado |
|---|---|---|
| 1.1 | Entrar com uma conta de órgão (não admin) e abrir `/admin` | Acesso recusado; nenhuma tela do Control Center aparece |
| 1.2 | Entrar com o Owner | Vai direto ao Control Center; selo "Owner da plataforma"; nenhum aviso de "modo de transição" |
| 1.3 | Equipe da plataforma → conceder `commercial.manage` à segunda conta, com motivo | Concessão aparece no histórico com autor, data e motivo |
| 1.4 | Entrar com a segunda conta | Vê Clientes/Solicitações/Documentos; **não** vê Financeiro nem Licenças |
| 1.5 | Visão geral → bloco de enforcement comercial | "Desligado (padrão)"; não existe controle na interface para ligar |

## 2. Gestão comercial (ADMIN-2)

| Passo | Ação [HUMANO] | Resultado esperado |
|---|---|---|
| 2.1 | Clientes → criar o cliente sintético (P4) | Cliente em "Prospecção"; registro auditado |
| 2.2 | Registrar uma interação (ligação/reunião) | Linha do tempo append-only; não há edição nem exclusão |
| 2.3 | Criar proposta com valor em reais (ex.: 1.500,50/mês, 12 meses) → enviar → aceitar | Valor exibido igual ao digitado; transições auditadas; clique duplo não duplica |
| 2.4 | Criar contrato a partir da proposta aceita; tentar ativar sem arquivo | Ativação recusada: exige o contrato assinado anexado |
| 2.5 | Anexar PDF sintético (assinado) e ativar | Contrato "Vigente"; arquivo com SHA-256; download por link temporário |
| 2.6 | Documentos da empresa → enviar uma certidão sintética com validade; arquivar a versão anterior | Versões preservadas; arquivamento lógico com motivo |

## 3. Financeiro do fornecedor (ADMIN-3)

| Passo | Ação [HUMANO] | Resultado esperado |
|---|---|---|
| 3.1 | Owner concede `finance.manage` à segunda conta (ou usa o Owner) | Financeiro aparece no menu |
| 3.2 | Financeiro → contrato sintético → registrar empenho original (ex.: 10.000,00) | Saldo = empenhado; livro append-only |
| 3.3 | Registrar reforço (1.000,00) e anulação (500,00) com justificativa | Saldo recalculado; anulação acima do disponível é recusada |
| 3.4 | Registrar nota emitida FORA do sistema (competência do mês anterior, retenções informadas) | Líquido calculado pelo servidor; segunda nota ativa na mesma competência é recusada; número repetido entre notas ativas é recusado |
| 3.5 | Registrar recebimento parcial e depois total | Situação "Recebida" ao quitar; valor acima do líquido é recusado |
| 3.6 | Estornar um recebimento com justificativa; cancelar a nota (só sem recebimento confirmado) e refaturar a competência | Cancelamento com recebimento confirmado é recusado; após estorno, cancela e refatura |
| 3.7 | Conferir que nada foi emitido, cobrado ou enviado ao banco | Não existe emissão de NF, boleto, cobrança ou integração bancária |

## 4. Painel do Owner, custo de IA e alertas (ADMIN-4)

| Passo | Ação [HUMANO] | Resultado esperado |
|---|---|---|
| 4.1 | Visão geral (conta com `finance.manage`) → "Financeiro do fornecedor" | Faturado, recebido, a receber e vencido batem com os lançamentos do bloco 3; aging e 12 meses coerentes |
| 4.2 | "Uso e custo de IA" | Tabela por mês/organização; metodologia e versão da tabela de preços visíveis; modelo sem preço oficial aparece como "não estimado" (nunca zero) |
| 4.3 | Usar uma funcionalidade de IA num órgão sintético e recarregar o painel | Chamadas/tokens do mês aumentam; nenhum texto de prompt ou documento aparece |
| 4.4 | "Alertas do back-office" | Contrato a vencer (≤ 30 dias), nota vencida, empenho com saldo < 10% e licenças a vencer aparecem conforme os dados; conta sem a área não vê o alerta |
| 4.5 | Com a política de e-mail **desligada** | Aviso "Envio por e-mail desligado neste ambiente"; nenhum botão de envio |
| 4.6 | (Só após decisão do Owner — P6/P7) ligar `CONTROL_CENTER_ALERT_EMAILS_ENABLED`, enviar os alertas duas vezes | 1ª vez: e-mails novos na fila; 2ª vez: "0 novo(s)" (idempotente) — **envia e-mail real à equipe** |

## 5. Segurança da equipe da plataforma (ADMIN-4)

| Passo | Ação [HUMANO] | Resultado esperado |
|---|---|---|
| 5.1 | Segurança → Cadastrar MFA; digitar a chave no aplicativo autenticador do próprio celular; confirmar com o código | MFA ativo; 10 códigos de recuperação exibidos uma única vez; outras sessões da conta encerradas |
| 5.2 | Sair e entrar de novo | Após a senha, pede o código; código errado é recusado; o mesmo código não vale duas vezes |
| 5.3 | Entrar usando um código de recuperação | Entra; restam 9; o mesmo código não volta a valer |
| 5.4 | Abrir o Control Center em dois navegadores; em um deles, "Encerrar outras sessões" | O outro navegador perde a sessão no próximo clique |
| 5.5 | Owner → Equipe → "Redefinir MFA" da segunda conta (com motivo) | MFA da segunda conta removido e sessões dela encerradas; auditoria com o motivo |
| 5.6 | Conta de órgão | Login inalterado (sem etapa de código) |
| 5.7 | (Só após decisão do Owner — P6) ligar `PLATFORM_ADMIN_MFA_REQUIRED` | Conta da plataforma sem sessão com MFA: só a tela Segurança abre até cadastrar e entrar de novo — também não acessa órgãos (acesso técnico) nem funções administrativas; conta com MFA: acesso normal; contas de órgão: inalteradas |
| 5.8 | Desativar o próprio MFA com um código | MFA removido; sessões encerradas; login volta a ser só senha (se a política estiver desligada) |

## 6. Resultados (preencher — um agente de IA não preenche)

| Passo | Resultado (PASS/FAIL/BLOCKED) | Pessoa | Data/hora | Evidência |
|---|---|---|---|---|
| 1.1 … 5.8 | `NOT_VERIFIED` | — | — | — |

## 7. Evidência programática relacionada (não substitui este roteiro)

Classificação: `LOCAL_PASS` + CI (bancos MySQL descartáveis, dados sintéticos, e-mail só pelo provider fake, storage
simulado). Nenhum destes testes é revisão humana, aceite do cliente ou homologação funcional.

| Bloco do roteiro | Teste automatizado |
|---|---|
| 1 | `server/__tests__/integration/admin-1-control-center-mysql-smoke.test.ts` (autoridade, capacidades, licenças, enforcement desligado) |
| 2 | `server/__tests__/integration/admin-2-control-center-mysql-smoke.test.ts` (CRM, propostas, contratos, documentos, upload governado) |
| 3 | `server/__tests__/integration/admin-3-control-center-finance-mysql-smoke.test.ts` (empenhos, faturamento, recebimentos, concorrência) |
| 4 e 5 | `server/__tests__/integration/admin-4-control-center-security-insights-mysql-smoke.test.ts` (painel, custo de IA, alertas, MFA, sessões, política de MFA em toda a superfície autenticada) |
| 1 → 5 encadeados | `server/__tests__/integration/admin-5-control-center-journey-mysql-smoke.test.ts` (jornada J-CC num único cenário; prova que a organização 1 não muda) |
| Migrations 0322 → 0325 | `server/__tests__/integration/control-center-032{2,3,4,5}-migration-mysql-smoke.test.ts` (fresh e upgrade com dados) |

## 8. Limites conhecidos (não bloqueiam a homologação técnica; dependem de decisão do Owner)

- Preço oficial do modelo canônico configurado (hoje "não estimado") e câmbio USD→BRL do custo de IA.
- Ligar as políticas de MFA obrigatório e de alertas por e-mail.
- Rotacionar o `JWT_SECRET` invalida os segredos de MFA cadastrados (todos recadastram).
- Reconciliação humana dos pares de licença legados ambíguos; enforcement comercial segue desligado.
- Sem QR code no cadastro do MFA (chave digitada manualmente) — melhoria de UX futura.
