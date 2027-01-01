# Sistema visual do LiciGov Pro

Contrato dos tokens, variantes e padrões de tela do frontend. A fonte é `client/src/index.css` (tokens) e
`client/src/components/ui/*` (componentes). Guardas automáticas: `client/src/lib/visualSystem.test.ts`.

## Princípios
1. **Ler sem esforço.** O servidor passa o dia na tela, muitas vezes em monitor grande. Legibilidade vem antes de densidade.
2. **Hierarquia por superfície, não por enfeite.** Fundo (`canvas`) → cartão (`card`) → realce (`accent`). Sombra discreta.
3. **Uma cor de ação.** Ação principal usa `primary`. Âmbar, verde, vermelho e azul indicam situação.
4. **Pendência sempre à vista.** `[REVISAR]`, bloqueios e avisos nunca ficam só em hover, tooltip ou área recolhida.
5. **A aparência não muda o fluxo.** Nenhum campo, ordem, permissão, texto normativo ou exportação oficial depende destes tokens.

## Tipografia
| Classe | Tamanho a 100% | Uso |
|---|---|---|
| `text-2xs` | 13px | chips, contadores e metadados curtos (piso do produto) |
| `text-xs` | 14px | texto auxiliar, legenda e origem de dados |
| `text-sm` | 15px | corpo das telas, campos, botões e tabelas |
| `text-base` | 16px | leitura de documentos e títulos de cartão |
| `text-lg` a `text-2xl` | 19 a 26px | seções e títulos de página |

- A raiz (`html`) cresce para 106,25% a partir de 1536px de largura e 112,5% a partir de 2200px. Só vale em `@media screen`:
  impressão pelo navegador não muda, e DOCX/PDF oficiais são gerados no servidor, sem este CSS.
- Não use `text-[11px]` ou similar. Se `2xs` não couber, o problema é de layout.
- Números em tabela usam `tabular-nums`. Família do sistema com `Inter` quando instalada; nenhuma fonte é baixada.
- O zoom do navegador não é bloqueado (`maximum-scale` foi retirado).

## Cores e superfícies
| Token | Papel |
|---|---|
| `canvas` | fundo da área de trabalho |
| `card` / `popover` | superfícies de conteúdo e menus |
| `primary` | ação principal, item ativo e link |
| `accent` | realce suave de hover e seleção (não é cor de marca) |
| `brand` | ciano da marca, só em degradê de identidade |
| `border` × `input` | divisória × contorno de campo (`input` tem contraste mínimo de 3:1) |
| `muted-foreground` | texto secundário (mínimo de 4,5:1 sobre `card`, `canvas` e `muted`) |
| `amber-700` | texto de aviso; escurecido para manter 4,5:1 sobre âmbar translúcido |

Texto de situação usa o tom 700 no claro e 300/400 no escuro. No escuro o botão primário é claro com texto escuro.

## Componentes compartilhados
- `Button`: `default`, `outline`, `secondary`, `ghost`, `link`, `destructive`; alturas 40 (padrão), 36 (`sm`) e 44 (`lg`).
- `Input`, `Textarea`, `Select`, `Label`: 40px de altura, contorno `input`, foco com contorno e anel.
- `Table`, `Tabs`, `Dialog`, `Sheet`, `AlertDialog`, `Badge`, `StatusBadge`, `Section`, `EmptyState`.
- `PageShell`/`PageHeader`: cabeçalho de página. Página sem `PageShell` usa a classe `page-canvas` na raiz, que cancela o
  respiro do shell (`--shell-gap`) para o cabeçalho encostar nas bordas.
- `DocumentMarkdownView`: leitura de minutas a 16px, com largura de leitura limitada. Editor de texto em 15px com entrelinha de 28px.

## Menu lateral
Os rótulos "Visão geral", "Contratações", "Apoio e modelos" e "Administração" são só visuais (`MENU_GROUPS` em
`DashboardLayout.tsx`). A ordem, as rotas e as condições de exibição continuam em `menuItems`. O item fica ativo também nas
subrotas e leva `aria-current="page"`. O Control Center mantém a lateral escura para não ser confundido com o ambiente do órgão.

## Acessibilidade
Contraste AA, foco visível por teclado, `prefers-reduced-motion`, zoom de 200% sem rolagem lateral e nomes acessíveis em
botões só com ícone. Contraste, piso tipográfico e zoom têm teste automático.

## Como migrar uma tela
1. Troque cor fixa neutra (`gray-*`, `slate-*`) por token semântico e botão com cor fixa por `Button` ou `bg-primary`.
2. Remova tamanho arbitrário; escolha um passo da escala.
3. Campo nativo: `border-input`, `text-sm`, `focus:border-ring` e anel de foco.
4. Confira claro, escuro, 1366, 1920, celular e zoom de 200%, com estados vazio, carregando e erro.

Fora do padrão por decisão: a página inicial pública (`Home`), que tem identidade própria.

## Convivência com outras frentes
- Os tokens têm efeito global. Uma tela nova que use a escala e os tokens herda o padrão sem alteração.
- A Central de Julgamento (`components/judgment/*`, `CentralJulgamento.tsx`) recebeu o padrão só por tokens e componentes
  comuns e entra na guarda automática de microtexto (`visualSystem.test.ts`). Ajuste próprio nela deve ser feito depois de integradas as mudanças em andamento naqueles arquivos.
- Conflito provável em integração: `DashboardLayout.tsx`, `ProcessoLicitatorio.tsx`, `index.css` e textos de classe em
  `components/procurement/*`. São linhas de apresentação: preserve a lógica do outro lado e reaplique as classes.

## Orientação para simplificar fluxos depois
A próxima melhoria é de fluxo, não de aparência: reduzir decisões na tela, manter uma ação principal por etapa e juntar avisos
repetidos. Faça sobre estes componentes, sem criar segundo conjunto de tokens nem telas paralelas.
