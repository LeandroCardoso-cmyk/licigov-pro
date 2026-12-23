# Guia operacional curto — implantação de um órgão cliente e suporte (COMMERCIAL-READINESS-01)

> Uso interno da equipe do fornecedor. Não é material comercial, não define preço, prazo nem condição de contratação.
> Tudo abaixo reutiliza telas e rotas existentes; nenhum passo aqui altera política, flag ou licença por conta própria.

## 1. Antes de começar (fora do sistema)
- A contratação do órgão é um procedimento administrativo **formalizado fora do LiciGov Pro**. O Control Center só registra o que já foi assinado.
- Conferir: cliente cadastrado, proposta aceita, contrato comercial **com arquivo assinado** (o sistema recusa ativar sem ele).

## 2. Implantação (Control Center — Owner ou capacidade comercial)
1. **Cliente → implantar órgão** (reutiliza `tenantOnboarding.create`): cria a organização e convida o primeiro administrador. Repetir com os mesmos dados é seguro (recupera, não duplica).
2. **Vincular** o cliente à organização (1:1).
3. **Licenças por módulo** (somente Owner ou `licensing.manage`): conceder com vigência. O estado aparece como Ativa, A vencer, Agendada, Suspensa ou Expirada.
4. O enforcement de licença segue `off` por padrão. Ligar por órgão (`observe` → `enforce`) é decisão do Owner, por variável de ambiente, nunca por concessão para contornar o gate.

## 3. Primeiro acesso do órgão (administrador)
1. Aceitar o convite → tela de boas-vindas com **Primeiros passos**:
   1. Confirmar a identidade do órgão (`/personalizacao-documentos`).
   2. Convidar a equipe (`/usuarios`) — papéis: Administrador, Gestor, Operador, Visualizador.
   3. Adotar os modelos distribuídos (`/modelos-institucionais`) — só os modelos distribuídos pela plataforma; candidatos não aparecem.
   4. Iniciar o primeiro processo (`/processos`).
2. Gestor e operador veem só "Iniciar o primeiro processo"; o visualizador vê "Acompanhar os processos". A autoridade real continua no backend.

## 4. Quando o órgão vê "esta nova operação não está disponível"
- Significa módulo não contratado, suspenso, agendado ou expirado **e** enforcement ligado para aquele órgão.
- Continuam disponíveis: consultas, exportações, continuação de trabalho já iniciado, aditivos/apostilamentos, parecer externo registrado, dispensa fundamentada e emissão. Só **nova** abertura exclusiva do módulo é recusada.
- Atendimento: conferir a licença no Control Center (estado e vigência), renovar/reativar com motivo (auditado). Não conceder licença só para "destravar" sem lastro contratual.

## 5. Recuperação de acesso do órgão
- Convite expirado ou pendente: reemitir pelo administrador do órgão (Usuários). Órgão **sem nenhum membro**: repetir a implantação com os mesmos dados.
- Órgão que perdeu o único administrador: existe a **recuperação excepcional de acesso** (Control Center, `controlCenter.accessRecovery.*`, exclusiva de Owners da plataforma). Exige referência verificável do pedido/autoridade do órgão e justificativa, **dois Owners distintos** (um solicita, outro confirma; sem segundo Owner ativo ela fica indisponível por desenho) e restabelece só o administrador indicado, por convite canônico de papel `admin` (nunca `owner`; sem senha, sem acesso a dados do órgão). O aceite do convite revalida tudo e consome a autorização. Interface: Control Center → **Recuperação de acesso** (`/admin/recuperacao-acesso`, visível só ao Owner; mostra "indisponível" quando não há dois Owners ativos; a atestação de independência é declaração pessoal do segundo Owner e nunca vem marcada). Detalhes e limites: `docs/audits/COMMERCIAL_GOVERNANCE_FAST_01_REPORT.md` e `docs/audits/COMMERCIAL_OPS_UI_01_REPORT.md`. Não editar banco de produção sem checkpoint do Owner.
- Revogação: desativar o membro em Usuários; o sistema recusa remover ou rebaixar o último administrador (admin ou owner); a conferência agora é feita na mesma transação, sob trava do órgão, então alterações simultâneas não deixam o órgão sem administrador.

## 6. O que este guia não cobre
Preço, comissão, câmbio, condições comerciais, política de MFA obrigatório, rollout do enforcement e emissão fiscal/cobrança — decisões do Owner (ver relatório).
