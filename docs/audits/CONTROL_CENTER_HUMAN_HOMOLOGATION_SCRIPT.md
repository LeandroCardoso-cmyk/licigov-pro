# LiciGov Control Center — Roteiro de homologação humana (ADMIN-1 → ADMIN-6)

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
| P2 | Designar o Owner da plataforma na staging (sai do modo de transição) | Owner | `pnpm platform:owner:bootstrap` — instruções exatas na seção **0-A** (simular antes; comando governado e auditado; não existe botão na interface) |
| P3 | Uma segunda conta da equipe da plataforma (admin) para testar delegação e segregação | Owner | Tela "Equipe da plataforma" (promoção auditada) |
| P4 | **Dados 100% sintéticos e identificados**: cliente "Cliente SINTÉTICO HOMOLOGAÇÃO AAAA-MM-DD", contrato "HOMOLOG-…", notas "NF-HOMOLOG-…" | Executor | — |
| P5 | **Proibido** usar a organização 1 (Prefeitura de Moreira Sales — dados reais) ou qualquer órgão real em licenças, vínculos ou testes. Para licenças, usar um órgão sintético explicitamente identificado, criado para a homologação | Executor | — |
| P6 | Políticas de ambiente (`PLATFORM_ADMIN_MFA_REQUIRED`, `CONTROL_CENTER_ALERT_EMAILS_ENABLED`, `MODULE_LICENSE_ENFORCEMENT`) permanecem **desligadas** até decisão do Owner (tabela da seção **0-C**). Os passos que dependem delas ficam `BLOCKED` até a decisão. Antes de ligar o MFA obrigatório, **toda a equipe da plataforma cadastra o MFA**. Desde o ADMIN-6, com a política ligada, cadastrar exige a senha atual **e** uma autorização de uso único emitida pelo Owner — saber só a senha não basta | Owner | Variáveis do serviço na Railway (alteração de secret/flag é ato do Owner) |
| P7 | E-mail: na staging o provider é o do ambiente (Brevo). Enfileirar alertas com a política ligada **envia e-mail real** à equipe — só com decisão do Owner | Owner | — |

## 0-A. Designação do Owner — `pnpm platform:owner:bootstrap` (instruções exatas)

> Executado **pelo responsável da plataforma**, num terminal com acesso ao banco do ambiente (ex.: `railway run` no
> serviço da staging, ou `DATABASE_URL` da staging exportada localmente). **Nunca** pelo agente de IA: designar o Owner
> remoto é ato humano. Não roda no boot do servidor e as variáveis abaixo **não** vão para o ambiente do serviço.
> Testado pelo agente apenas num banco local descartável com contas sintéticas (`LOCAL_PASS`).

Pré-condições: a conta escolhida já existe e já é admin de plataforma (`role = admin`); não há Owner ativo.

1. **Simular** (nada é gravado; mostra o ambiente, a conta e o que cada outro admin mantém):
   ```bash
   PLATFORM_OWNER_BOOTSTRAP_DRY_RUN=yes \
   PLATFORM_OWNER_BOOTSTRAP_EMAIL=<e-mail da conta do Owner> \
   pnpm platform:owner:bootstrap
   ```
   Saída esperada: `Ambiente: staging. SIMULAÇÃO (nada será gravado).` e a lista `usuário id=N: mantém …`.
2. **Conferir a lista.** Ao sair do modo de transição, os outros admins passam a ter **apenas** as capacidades
   concedidas (lista vazia = nenhum acesso ao Control Center até o Owner conceder). Se isso não for o desejado, parar.
3. **Designar** (informar a quantidade de admins afetados exibida na simulação; sem outros admins, omitir o ACK):
   ```bash
   PLATFORM_OWNER_BOOTSTRAP_CONFIRM=yes \
   PLATFORM_OWNER_BOOTSTRAP_EMAIL=<e-mail da conta do Owner> \
   PLATFORM_OWNER_BOOTSTRAP_ACK_AFFECTED_ADMINS=<quantidade listada> \
   PLATFORM_OWNER_BOOTSTRAP_OPERATOR="<nome de quem executa>" \
   pnpm platform:owner:bootstrap
   ```
   Saída esperada: `Owner designado (usuário id=N). Auditoria registrada (platform-owner-bootstrap-…)`. ACK ausente ou
   diferente da quantidade ⇒ recusa sem gravar nada. Repetir o comando com o mesmo e-mail ⇒ `Nada a fazer`.
4. Registrar na tabela de resultados o id de correlação impresso (evidência da auditoria).

## 0-B. Recuperação governada do MFA — `pnpm platform:mfa:grant`

Só quando **ninguém pode emitir a autorização pelo Control Center** (ex.: o único Owner perdeu o autenticador e os
códigos de recuperação, com a política de MFA obrigatório ligada). Mesmo executor e mesmo cuidado da seção 0-A.

```bash
PLATFORM_MFA_GRANT_CONFIRM=yes \
PLATFORM_MFA_GRANT_EMAIL=<e-mail da conta admin> \
PLATFORM_MFA_GRANT_REASON="<motivo, 5 a 500 caracteres>" \
[PLATFORM_MFA_GRANT_RESET_EXISTING=yes] \
pnpm platform:mfa:grant
```

- Emite **uma** autorização de cadastro, de uso único, válida por 24 h, vinculada à conta; o código aparece **uma vez**
  no terminal (só o hash fica no banco). Emitir de novo revoga a anterior.
- MFA ainda ativo na conta ⇒ recusa, salvo `PLATFORM_MFA_GRANT_RESET_EXISTING=yes` (remove o MFA perdido e encerra as
  sessões da conta, na mesma transação, auditado).
- A pessoa usa o código em **Control Center → Segurança → Cadastrar MFA**, junto com a própria senha.
- Não cria conta, não promove, não troca senha e não liga política nenhuma.

## 0-C. Ativação de políticas (decisões do Owner — nenhuma está ligada; o agente não altera variáveis)

| Política / variável | Padrão | O que muda ao ligar | Pré-condições antes de ligar | Como desfazer |
|---|---|---|---|---|
| `MODULE_LICENSE_ENFORCEMENT` (+ `MODULE_LICENSE_ENFORCEMENT_ORG_IDS`) | `off` | `observe`: só registra em log a decisão por órgão/módulo. `enforce`: recusa **novas** operações exclusivas de módulo não contratado, expirado ou suspenso (consulta e exportação do histórico nunca são bloqueadas). Fora da lista de órgãos, nada muda | (1) Licenças sintéticas conferidas no bloco 1; (2) pares de licença legados ambíguos reconciliados por pessoa (enquanto houver, a mutação é recusada com `BLOCKED_DATA_RECONCILIATION`; nada é escolhido automaticamente); (3) rollout: `observe` com 1 órgão sintético → leitura dos logs `module_license_evaluated` → `enforce` no órgão sintético → órgãos reais **um a um**, com contrato comercial vigente; (4) nunca `*` sem deliberação | Voltar para `off` (efeito na próxima requisição; nada é gravado) |
| `PLATFORM_ADMIN_MFA_REQUIRED` | `false` | Conta da equipe da plataforma sem sessão com MFA só abre a página Segurança; cadastrar passa a exigir senha atual **e** autorização de uso único do Owner (seção 0-B para o caso extremo). Contas de órgão não mudam | Owner designado (0-A); **toda** a equipe com MFA ativo e códigos de recuperação guardados offline; preferencialmente 2 Owners (passo 8 do checklist); chave dedicada já configurada, se for adotada | Voltar para `false` (login só com senha para quem não tem MFA) |
| `CONTROL_CENTER_ALERT_EMAILS_ENABLED` | `false` | Permite ao Owner enfileirar os alertas do back-office no `email_outbox` (**envia e-mail real** à equipe) | Destinatários confirmados; provider de e-mail do ambiente conferido; teste só com decisão do Owner | Voltar para `false` (o botão some; nada já enviado é desfeito) |
| `PLATFORM_MFA_ENCRYPTION_KEY` (+ `_PREVIOUS` na rotação) | ausente (chave derivada do `JWT_SECRET`) | Segredos e códigos de recuperação **novos** passam a usar a chave dedicada; os existentes são recifrados no próximo uso de cada conta. Rotacionar o `JWT_SECRET` deixa de afetar o MFA | Segredo aleatório com 32+ caracteres, guardado só no cofre do ambiente; valor inválido não derruba o app, mas recusa cadastros novos com aviso. Conferir em **Segurança → Proteção do MFA no servidor**. Depois de ligar, **cada pessoa gera novos códigos de recuperação** (os antigos continuam presos à chave anterior) | Rotação: mover a chave atual para `_PREVIOUS` e definir a nova; remover `_PREVIOUS` — ou rotacionar o `JWT_SECRET` depois de adotar a chave dedicada — só quando o painel mostrar 0 "a recifrar" **e** nenhuma "conta com códigos de recuperação na chave anterior". Remover a chave dedicada com registros nela os torna ilegíveis (exigem novo cadastro) |
| Preço do modelo de IA configurado e câmbio USD→BRL | sem preço (custo "não estimado") | O painel passa a estimar o custo das chamadas **novas** do modelo (o passado não é reescrito) | Preço **oficial** publicado pelo provedor para o modelo efetivamente chamado — nunca um preço presumido; câmbio definido pelo Owner | Nova versão da tabela de preços (mudança de código, com PR) |

## 0-D. Checklist do Owner (15 passos, na ordem)

| # | Passo [HUMANO] | Referência |
|---|---|---|
| 1 | Confirmar que tudo acontece na **staging**; produção intocada | P1 |
| 2 | Escolher a conta nominal do Owner (admin existente, e-mail próprio, senha forte e exclusiva) | 0-A |
| 3 | Rodar a **simulação** do bootstrap e conferir os admins afetados | 0-A passo 1–2 |
| 4 | Rodar o bootstrap com `CONFIRM`, `ACK` e `OPERATOR`; anotar o id de correlação | 0-A passo 3–4 |
| 5 | Entrar com o Owner: selo "Owner da plataforma", sem aviso de modo de transição | 1.2 |
| 6 | Cadastrar o MFA do Owner (senha atual + aplicativo autenticador) e guardar os 10 códigos de recuperação **offline** | 5.1 |
| 7 | Sair e entrar de novo com o código; testar um código de recuperação | 5.2–5.3 |
| 8 | Designar um **segundo Owner** (Equipe → conceder "Owner da plataforma", com motivo) e repetir 6–7 com ele — evita depender da seção 0-B | 1.3 |
| 9 | Conceder à equipe só as capacidades necessárias (menor privilégio) | 1.3–1.4 |
| 10 | Cada membro cadastra o próprio MFA; conferir em Equipe que todos têm MFA ativo | 5.1, 5.9 |
| 11 | Decidir a chave dedicada do MFA; se adotada, configurar, pedir que cada pessoa entre com o MFA e gere novos códigos de recuperação, e conferir o painel "Proteção do MFA no servidor" (0 a recifrar; nenhuma conta com códigos na chave anterior) | 0-C |
| 12 | Decidir `PLATFORM_ADMIN_MFA_REQUIRED` (só depois do passo 10) e executar 5.7 e 5.10 | 0-C |
| 13 | Executar os blocos 1 a 5 com dados sintéticos e preencher a tabela de resultados | 1–6 |
| 14 | Executar o bloco 9 (Contratação Direta sem o módulo Contratos) num órgão sintético | 9 |
| 15 | Deliberação comercial: preço de IA/câmbio, rollout do enforcement, alertas por e-mail — registrar a decisão | 0-C |

## 1. Acesso e autoridade (ADMIN-1)

| Passo | Ação [HUMANO] | Resultado esperado |
|---|---|---|
| 1.1 | Entrar com uma conta de órgão (não admin) e abrir `/admin` | Tela "Acesso restrito" ("O LiciGov Control Center é exclusivo da equipe da plataforma…") com o botão "Voltar à área do órgão"; nenhuma tela do Control Center aparece |
| 1.2 | Entrar com o Owner | Vai direto ao Control Center; selo "Owner da plataforma"; nenhum aviso de "modo de transição" |
| 1.3 | Equipe da plataforma → conceder `commercial.manage` à segunda conta, com motivo | Concessão aparece no histórico com autor, data e motivo |
| 1.4 | Entrar com a segunda conta | Vê Clientes/Solicitações/Documentos; **não** vê Financeiro nem Licenças |
| 1.5 | Visão geral → bloco de enforcement comercial | "Desligado (padrão)"; não existe controle na interface para ligar |
| 1.6 | (ADMIN-6) Com a segunda conta **sem** `tenant.support`, tentar consultar/alterar a flag de um órgão (diálogo de flags do órgão) | Recusado com mensagem de acesso; com a capacidade concedida, funciona e fica auditado |

## 2. Gestão comercial (ADMIN-2)

| Passo | Ação [HUMANO] | Resultado esperado |
|---|---|---|
| 2.1 | Clientes → criar o cliente sintético (P4) | Cliente em "Prospecção"; registro auditado |
| 2.2 | Registrar uma interação (ligação/reunião) | Linha do tempo append-only; não há edição nem exclusão |
| 2.3 | **Clientes → abrir o cliente sintético → cartão "Propostas"**: criar proposta com valor em reais (ex.: 1.500,50/mês, 12 meses) → enviar → aceitar. (O menu antigo "Propostas" em `/admin/propostas` abre a tela legada de gestão comercial — não usar neste roteiro) | Valor exibido igual ao digitado; transições auditadas; clique duplo não duplica |
| 2.4 | Criar contrato a partir da proposta aceita; tentar ativar sem arquivo | Ativação recusada: exige o contrato assinado anexado |
| 2.5 | Anexar PDF sintético (assinado) e ativar | Contrato "Vigente"; arquivo com SHA-256; download por link temporário |
| 2.6 | Documentos da empresa → enviar uma certidão sintética com validade; enviar uma **nova versão** do mesmo tipo; arquivar a versão anterior (botão "Arquivar", motivo com 5+ caracteres); ligar "Mostrar arquivados" | Só a versão mais recente não arquivada leva o selo "Vigente"; a anterior aparece como "Versão anterior" e, depois de arquivada, "Arquivado" com o motivo; nada é excluído |
| 2.7 | (ADMIN-6) Baixar o documento arquivado | Download por link temporário; a auditoria do download registra que o documento estava arquivado; o selo de validade aparece só na versão vigente |

## 3. Financeiro do fornecedor (ADMIN-3)

| Passo | Ação [HUMANO] | Resultado esperado |
|---|---|---|
| 3.1 | Owner concede `finance.manage` à segunda conta (ou usa o Owner) | Financeiro aparece no menu |
| 3.2 | Financeiro → contrato sintético → registrar empenho original (ex.: 10.000,00) | Saldo = empenhado; livro append-only |
| 3.3 | Registrar reforço (1.000,00) e anulação (500,00) com justificativa | Saldo recalculado; anulação acima do disponível é recusada |
| 3.4 | Registrar nota emitida FORA do sistema (competência do mês anterior, retenções informadas) | Líquido calculado pelo servidor; segunda nota ativa na mesma competência é recusada; número repetido entre notas ativas é recusado — inclusive com espaços ou caixa diferentes (`nf-homolog-1` = `NF-HOMOLOG-1`) |
| 3.5 | Registrar recebimento parcial e depois total | Situação "Recebida" ao quitar; valor acima do líquido é recusado |
| 3.6 | Estornar um recebimento com justificativa; cancelar a nota (só sem recebimento confirmado) e refaturar a competência | Cancelamento com recebimento confirmado é recusado; após estorno, cancela e refatura |
| 3.7 | Conferir que nada foi emitido, cobrado ou enviado ao banco | Não existe emissão de NF, boleto, cobrança ou integração bancária |
| 3.8 | (ADMIN-6) Após cancelar uma nota, registrar outra com o **mesmo número** | Aceita (o número da nota cancelada fica livre) com o aviso de reaproveitamento; a auditoria registra qual nota cancelada teve o número reaproveitado |
| 3.9 | (ADMIN-6) Encerrar um contrato sintético (Clientes → cliente → cartão "Contratos" → "Encerrar", com motivo); depois tentar registrar reforço de empenho e nota de competência **posterior** ao encerramento | Data de encerramento gravada; reforço recusado ("contrato encerrado"); nota de competência posterior recusada; nota de competência anterior ao encerramento continua aceita (faturamento de serviço já prestado) |

## 4. Painel do Owner, custo de IA e alertas (ADMIN-4)

| Passo | Ação [HUMANO] | Resultado esperado |
|---|---|---|
| 4.1 | Visão geral (conta com `finance.manage`) → "Financeiro do fornecedor" | Faturado, recebido, a receber e vencido batem com os lançamentos do bloco 3; aging e 12 meses coerentes |
| 4.2 | "Uso e custo de IA" (exige `finance.manage`) | Tabela por mês/organização; metodologia e versão da tabela de preços visíveis. Hoje o modelo configurado **não tem preço oficial na tabela**: aparece o aviso "O modelo configurado (…) não tem preço na tabela …" e o custo como "não estimado" (nunca zero). A metodologia informa que embeddings (busca semântica/RAG) ainda não são medidos |
| 4.3 | Usar uma funcionalidade de IA num órgão sintético e recarregar o painel | Chamadas/tokens do mês aumentam (custo segue "não estimado" enquanto não houver preço oficial); nenhum texto de prompt ou documento aparece |
| 4.4 | "Alertas do back-office" | Contrato a vencer em **até 30 dias** (o selo "a vencer" na ficha do contrato usa janela maior, de 60 dias — diferença conhecida), nota vencida, empenho com saldo < 10% e licenças a vencer aparecem conforme os dados (documentos da empresa não geram alerta: a validade aparece no selo da própria tela); conta sem a área não vê o alerta |
| 4.5 | Com a política de e-mail **desligada** | Aviso "Envio por e-mail desligado neste ambiente"; nenhum botão de envio |
| 4.6 | (Só após decisão do Owner — P6/P7) ligar `CONTROL_CENTER_ALERT_EMAILS_ENABLED`, enviar os alertas duas vezes | 1ª vez: e-mails novos na fila; 2ª vez: "0 novo(s)" (idempotente) — **envia e-mail real à equipe** |

## 4-A. Consumo de IA de um único órgão (CONTROL-CENTER-SCOPE-01)

> **Não executar sem autorização própria do Owner.** A decisão de 28/12/2026 mantém o Control Center fechado para leitura autenticada na
> staging. Este bloco só vale depois de a mudança estar integrada e publicada na staging e de um mandato específico de homologação. O
> órgão 3 (sintético) é exemplo do endereço; confirmar antes que ele continua sintético.

**Endereço direto.** Entrar sempre por ele, nunca por `/login` sozinho nem por `/admin`, que abrem a Visão geral de todos os órgãos:

`https://licigov-pro-staging.up.railway.app/admin/financeiro/consumo-ia/3`

Sem sessão, a tela de login recebe esse endereço como retorno e volta a ele, inclusive com MFA. Mês opcional: `?mes=2026-12`. Exige conta
da equipe da plataforma com `finance.manage`.

**O que a página inclui, só do órgão do endereço:** custo estimado e comparação com o mês anterior, chamadas medidas, processos com vínculo,
execuções sem medição, tarefas (com tempo, falhas e reaproveitamentos), módulos, etapas, modelos e seis meses. O corte é feito na consulta
ao banco. A resposta não traz lista de órgãos nem total da plataforma, e o menu desta página não carrega o seletor "Ambiente institucional".

**O que continua global:** Visão geral, Clientes, Organizações, as demais telas do menu e todas as abas do Financeiro, inclusive a aba
"Consumo de IA". O botão "Sair para o Financeiro de todos os órgãos" e os itens do menu levam a elas. A tecla ESC e Ctrl+Home também saem
desta página. "Esqueci minha senha" e o cadastro obrigatório de MFA perdem o retorno: nesses casos, abrir de novo o endereço direto.

| Passo | Ação [HUMANO] | Resultado esperado |
|---|---|---|
| 4-A.1 | Em janela anônima, abrir o endereço direto e entrar com a conta autorizada | Volta para o mesmo endereço; a Visão geral não aparece |
| 4-A.2 | Fechar o aviso "Atalhos de Teclado" pelo botão, sem ESC, e conferir o cabeçalho | Nome do órgão sintético, "Órgão nº 3" e o mês; nenhum outro órgão na tela |
| 4-A.3 | Ler os quatro cartões | "Execuções sem medição" diz "neste órgão"; o valor principal desconhecido aparece como "não estimado" ou "parcial". Limite conhecido: a legenda pequena do custo pode dizer "sem custo" ou "-100%", e a dos processos "US$ 0,00", quando só há chamadas sem tarifa; anotar, não é zero comprovado |
| 4-A.4 | Recarregar a página e trocar o mês | Continua no órgão 3 |
| 4-A.5 | Encerrar em "Sair", sem abrir outros itens do menu | Volta ao login |

## 5. Segurança da equipe da plataforma (ADMIN-4)

| Passo | Ação [HUMANO] | Resultado esperado |
|---|---|---|
| 5.1 | Segurança → Cadastrar MFA (pede a **senha atual**); digitar a chave no aplicativo autenticador do próprio celular (ou usar o endereço `otpauth://` exibido; não há QR code); confirmar com o código | Senha errada é recusada; MFA ativo; 10 códigos de recuperação exibidos uma única vez; outras sessões da conta encerradas |
| 5.2 | Sair e entrar de novo | Após a senha, pede o código; código errado é recusado; o mesmo código não vale duas vezes; após 5 erros no mesmo desafio é preciso digitar a senha de novo; muitos erros seguidos na conta bloqueiam temporariamente (mensagem neutra) |
| 5.3 | Entrar usando um código de recuperação | Entra; restam 9; o mesmo código não volta a valer |
| 5.4 | Abrir o Control Center em dois navegadores; em um deles, "Encerrar outras sessões" | O outro navegador perde a sessão no próximo clique |
| 5.5 | Owner → Equipe → "Redefinir MFA" da segunda conta (com motivo **e a senha atual do Owner**) | MFA da segunda conta removido e sessões dela encerradas; auditoria com o motivo |
| 5.6 | Conta de órgão | Login inalterado (sem etapa de código) |
| 5.7 | (Só após decisão do Owner — P6) ligar `PLATFORM_ADMIN_MFA_REQUIRED` | Conta da plataforma sem sessão com MFA: só a tela Segurança abre até cadastrar e entrar de novo — também não acessa órgãos (acesso técnico) nem funções administrativas; conta com MFA: acesso normal; contas de órgão: inalteradas |
| 5.8 | Desativar o próprio MFA com um código **e a senha atual** | MFA removido; sessões encerradas; login volta a ser só senha (se a política estiver desligada) |
| 5.9 | (ADMIN-6) Gerar novos códigos de recuperação (código do autenticador + senha atual) | 10 códigos novos exibidos uma vez; os anteriores deixam de valer |
| 5.10 | (ADMIN-6, só com a política ligada — P6) A segunda conta sem MFA tenta cadastrar só com a senha; depois o Owner usa Equipe → "Autorizar cadastro" (motivo + senha do Owner) e entrega o código à pessoa por canal seguro | Sem autorização: recusa com orientação; com o código: cadastro concluído; o mesmo código não vale de novo; o Owner não emite autorização para si mesmo (usa a seção 0-B) |
| 5.11 | (ADMIN-6) Segurança → "Proteção do MFA no servidor" (Owner) | Mostra se a proteção usa chave dedicada ou derivada do segredo de sessão, quantos cadastros estão na chave atual / a recifrar / ilegíveis e quantas contas têm códigos de recuperação na chave anterior (a própria conta afetada também vê o aviso para gerar novos códigos); a chave nunca aparece |

## 9. Contratação Direta sem o módulo Contratos (ADMIN-6 — só com enforcement em órgão sintético)

> Só executar depois da decisão do Owner de ligar `MODULE_LICENSE_ENFORCEMENT=enforce` **apenas** para um órgão
> sintético identificado (`MODULE_LICENSE_ENFORCEMENT_ORG_IDS=<id do órgão sintético>`). Enquanto o enforcement estiver
> desligado, este bloco fica `BLOCKED` (com ele desligado, nada é recusado por licença).

| Passo | Ação [HUMANO] | Resultado esperado |
|---|---|---|
| 9.1 | No órgão sintético com licença só de **Contratação Direta**: concluir a ratificação de uma dispensa sintética | Jornada da Direta inalterada |
| 9.2 | Gerar o contrato derivado da contratação direta ratificada: `/contratos` → novo contrato → origem "Da Contratação Direta" → informar o ID da contratação (ainda não há atalho dentro da tela da Direta) | Permitido sem o módulo Contratos (o contrato é a conclusão da própria Direta); o contrato gerado pode ser editado e ter seus documentos gerados |
| 9.3 | Tentar criar um contrato manual (Contratos → novo contrato) no mesmo órgão | Recusado por licença (exclusivo do módulo Contratos). Observação: o registro de contrato vigente legado e a importação de contrato externo ainda não passam pelo gate de licença (pendência conhecida, não bloqueia este bloco) |
| 9.4 | Tentar gerar o contrato de uma Direta **não ratificada** | Recusado: exige ratificação vigente |

## 6. Resultados (preencher — um agente de IA não preenche)

| Passo | Resultado (PASS/FAIL/BLOCKED) | Pessoa | Data/hora | Evidência |
|---|---|---|---|---|
| 0-A, 0-D, 1.1 … 5.11, 4-A.1 … 4-A.5, 9.1 … 9.4 | `NOT_VERIFIED` | — | — | — |

## 7. Evidência programática relacionada (não substitui este roteiro)

Classificação: `LOCAL_PASS` + CI (bancos MySQL descartáveis, dados sintéticos, e-mail só pelo provider fake, storage
simulado). Nenhum destes testes é revisão humana, aceite do cliente ou homologação funcional.

| Bloco do roteiro | Teste automatizado |
|---|---|
| 1 | `server/__tests__/integration/admin-1-control-center-mysql-smoke.test.ts` (autoridade, capacidades, licenças, enforcement desligado) |
| 2 | `server/__tests__/integration/admin-2-control-center-mysql-smoke.test.ts` (CRM, propostas, contratos, documentos, upload governado) |
| 3 | `server/__tests__/integration/admin-3-control-center-finance-mysql-smoke.test.ts` (empenhos, faturamento, recebimentos, concorrência) |
| 4 e 5 | `server/__tests__/integration/admin-4-control-center-security-insights-mysql-smoke.test.ts` (painel, custo de IA, alertas, MFA, sessões, política de MFA em toda a superfície autenticada) |
| 4-A | `server/__tests__/integration/exp-v21-d-economics-mysql-smoke.test.ts` (entrada de um órgão restrita na consulta) e `client/src/control-center-organization-ai-usage.test.ts` |
| 1 → 5 encadeados | `server/__tests__/integration/admin-5-control-center-journey-mysql-smoke.test.ts` (jornada J-CC num único cenário; prova que a organização 1 não muda) |
| ADMIN-6 (0-A, 0-B, 1.6, 2.6–2.7, 3.8–3.9, 5.x, 9) | `server/__tests__/integration/admin-6-control-center-mysql-smoke.test.ts` (desafio de login de uso único e concorrente, bloqueio por conta, autorização de cadastro, recuperação por linha de comando, bootstrap com ACK, rebaixamento concorrente, 9 combinações de licença, nota, contrato encerrado, documentos arquivados, organização 1 intocada); `server/__tests__/unit/admin-6-mfa-crypto.test.ts` (chave dedicada, AAD, rotação, legado) |
| Migrations 0322 → 0326 | `server/__tests__/integration/control-center-032{2,3,4,5,6}-migration-mysql-smoke.test.ts` (fresh e upgrade com dados) |

## 8. Limites conhecidos (não bloqueiam a homologação técnica; dependem de decisão do Owner)

- Preço oficial do modelo canônico configurado (hoje "não estimado") e câmbio USD→BRL do custo de IA.
- Ligar as políticas de MFA obrigatório, de alertas por e-mail e o enforcement comercial (tabela 0-C).
- Sem a chave dedicada (`PLATFORM_MFA_ENCRYPTION_KEY`), rotacionar o `JWT_SECRET` invalida os segredos de MFA
  cadastrados (todos recadastram). Com ela configurada, os segredos recifrados e os códigos de recuperação regenerados,
  a rotação do `JWT_SECRET` não afeta o MFA (o painel mostra quando ainda há códigos na chave anterior).
- Reconciliação humana dos pares de licença legados ambíguos; enforcement comercial segue desligado.
- Sem QR code no cadastro do MFA: chave digitada manualmente ou endereço `otpauth://` (o segredo nunca vai a serviço
  externo de QR) — melhoria de UX futura, só com biblioteca local.
- Limites de tentativa do login por senha e do código MFA por IP ficam em memória (uma réplica); o limite por conta do
  segundo fator é somado no banco.
