# GOV-017 — Plano de verificação histórica (somente leitura)

> **Status:** plano preparado no Prompt 12; **não executado**. Qualquer execução em banco remoto (staging ou produção)
> depende de **autorização específica** do Owner, por ambiente, e deve ser feita por quem tem acesso autorizado.
> Nada aqui altera, exclui, substitui ou invalida registros. A simples ocorrência de uma expressão **não prova**
> contaminação.

## 1. O que procurar

Até o Prompt 12, `server/services/institutionalRetrievalService.ts` devolvia conteúdo fixo atribuído ao tenant
solicitante. Esses textos podiam chegar a registros por dois caminhos:

| Caminho | Como o texto chegava | Onde pode ter ficado gravado |
|---|---|---|
| Contratação Direta → "Usar sugestão" → aceite humano | `motivation`/`benefits` recebiam "Considere: …" com as evidências fixas | `contract_justifications`; `official_documents` (`document_type = 'justificativa_contratacao'`) |
| Contratos → gerar minuta | `consolidated.suggestions` viravam **cláusulas** ("CLÁUSULA n. Considere: …") e metadados | `contract_ws_documents.content/metadata`; `official_documents` (contrato/aditivo/apostilamento/rescisão) |
| Parecer Jurídico → apoio do copiloto | `recommendations`/`explainability` exibidos (não persistidos pela leitura) | rascunhos de parecer **somente se** a pessoa copiou o texto manualmente |
| Workspace → orquestrar | resposta só exibida; timeline registra apenas o resumo | `workspace_events` (resumo sem conteúdo) |
| Copilot Center | `copilot_recommendations` (sugestões "Considere: …" e `confidence`) | `copilot_recommendations`, traces |

Marcadores de alta especificidade (o conteúdo fixo exato):

- `2024/0042` + `equipamentos de informática concluído com sucesso`
- `2024/0078` + `serviços terceirizados de limpeza`
- `TR-2024/0001` (materiais de escritório) · `TR-2024/0015` (manutenção predial)
- `Procedimentos para aquisição de bens comuns conforme especificações técnicas do setor requisitante`
- `Orientações sobre pesquisa de preços e formação de preço de referência para processos licitatórios`
- `Modelo padrão de Termo de Referência para aquisições de bens comuns conforme Lei 14.133/2021`
- Em minutas: `CLÁUSULA` seguido de `Considere:`

## 2. Critérios para evitar falso positivo

1. **Exigir o par número + descrição** (ex.: `2024/0042` **e** "equipamentos de informática"). Um órgão real pode
   ter um processo legítimo 2024/0042 — sem a descrição fixa, é ocorrência, não evidência.
2. **Conferir a data**: só registros criados **depois** da introdução do conteúdo fixo e **antes** do deploy da
   correção podem ter vindo dele.
3. **Conferir a origem**: `basedOnSuggestion = true` nos metadados do documento oficial da justificativa indica que a
   pessoa partiu de uma sugestão; `false` torna a origem automática improvável.
4. Os trechos genéricos (`Procedimentos para aquisição…`) só contam se aparecerem **literalmente**.

## 3. Consultas (somente leitura, parametrizadas, sem conteúdo integral)

Rodar com usuário **somente leitura** (perfil `audit`), uma organização por vez, devolvendo **apenas metadados**
(id, organização, tipo, versão, status, datas, autor, flag de aceite) — nunca o texto integral de órgãos reais.

```sql
-- Justificativas de contratação direta (registro + documento oficial)
SELECT cj.id, cj.organization_id, cj.workspace_id, cj.created_at
FROM contract_justifications cj
WHERE cj.organization_id = ?
  AND (CONCAT_WS(' ', cj.need, cj.motivation, cj.benefits, cj.alternatives) LIKE '%2024/0042%equipamentos de inform%'
    OR CONCAT_WS(' ', cj.need, cj.motivation, cj.benefits, cj.alternatives) LIKE '%2024/0078%terceirizados de limpeza%'
    OR CONCAT_WS(' ', cj.need, cj.motivation, cj.benefits, cj.alternatives) LIKE '%TR-2024/0001%'
    OR CONCAT_WS(' ', cj.need, cj.motivation, cj.benefits, cj.alternatives) LIKE '%TR-2024/0015%');

SELECT od.id, od.tenant_id, od.document_type, od.version, od.status, od.author, od.created_at,
       JSON_EXTRACT(od.metadata, '$.basedOnSuggestion') AS based_on_suggestion
FROM official_documents od
WHERE od.tenant_id = ?
  AND od.document_type IN ('justificativa_contratacao', 'contrato', 'aditivo', 'apostilamento', 'rescisao')
  AND (od.content LIKE '%2024/0042%equipamentos de inform%' OR od.content LIKE '%2024/0078%terceirizados de limpeza%'
    OR od.content LIKE '%TR-2024/0001%' OR od.content LIKE '%TR-2024/0015%'
    OR od.content REGEXP 'CLÁUSULA [0-9]+\\. Considere:');

-- Minutas do Contract Workspace
SELECT d.id, d.organization_id, d.contract_id, d.kind, d.created_at
FROM contract_ws_documents d
WHERE d.organization_id = ?
  AND (d.content LIKE '%2024/0042%' OR d.content LIKE '%TR-2024/00%' OR d.content REGEXP 'CLÁUSULA [0-9]+\\. Considere:');
```

> Os nomes das colunas devem ser conferidos no `drizzle/schema.ts` vigente antes da execução (a consulta é ajustada,
> nunca o banco).

## 4. Classificação de cada ocorrência

| Classe | Critério | Ação permitida |
|---|---|---|
| **Confirmada** | par número + descrição fixa, data na janela, origem por sugestão | registrar no relatório; **comunicar a organização** para revisão humana |
| **Provável** | trecho genérico literal, data na janela | idem, sinalizando a incerteza |
| **Falso positivo** | só o número, sem a descrição fixa | descartar com justificativa |

Para cada ocorrência registrar: organização (id), natureza (justificativa/minuta/documento oficial), origem
(`basedOnSuggestion`, autor), **versão** e **estado** (rascunho × emitido/assinado), e a evidência de aceite humano.
Documento **emitido/assinado** nunca é alterado pelo sistema: a correção, se houver, é ato do próprio órgão (nova
versão, retificação), com autoridade competente.

## 5. Fora do escopo deste plano

- Organização 1 (referências reais): execução **só** com autorização específica e devolvendo apenas metadados.
- Nenhuma alteração automática, nenhuma "limpeza" em lote, nenhuma invalidação de documento histórico.
