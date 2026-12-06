# Fixtures de planilhas (dados 100% fictícios)

Usadas pelos testes de compatibilidade e segurança da leitura de planilhas (PROMPT 11.6 —
`server/__tests__/unit/prompt11-6-spreadsheet-sandbox.test.ts`). Nenhum documento real de prefeitura.

| Arquivo | Conteúdo |
|---|---|
| `itens-biff8.xls` | XLS binário legado (BIFF8, contêiner OLE/CFB) com 2 itens — prova que `.xls` continua suportado |
| `sheetjs-mixed.xlsx`, `sheetjs-inline.xlsx` | XLSX produzidos por outro gerador (tipos mistos, strings inline) |
| `xlsx-goldens.json` | Saída de referência da versão ANTERIOR do leitor (SheetJS 0.18.5, `cellDates:true`, `sheet_to_json(header:1, defval:"")`, TZ=UTC; datas como `{date: ISO}`) para o corpus de `helpers/xlsxCorpus.ts` e os dois XLSX acima |

Os goldens não devem ser regenerados com a versão nova: servem para provar paridade com a anterior.
