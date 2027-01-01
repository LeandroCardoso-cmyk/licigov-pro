# Exclusividade facultativa de MEI no Edital: pacote para revisão jurídica (MEI-DOC-JOURNEY-01)

> Evidência `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. O texto abaixo é **proposta de redação**: não foi revisado, aprovado, registrado em
> órgão, publicado nem distribuído. Os modelos anteriores não mudaram.

## 1. O que a norma diz e o que o sistema faz

| Ponto | Norma | Comportamento |
|---|---|---|
| Opção por MEI | LC nº 123/2006, art. 48, IV (incluído pela LC nº 238/2026): a administração **poderá** destinar itens exclusivamente a MEI até a metade do valor do art. 75, II, da Lei nº 14.133/2021 | Opção do servidor em Itens da contratação. Nada vem marcado e o sistema não recomenda |
| Vigência | LC nº 238/2026, art. 10, II: 01/01/2027 | Antes disso, a opção é recusada |
| Limite | Parâmetro anual (art. 182 da Lei nº 14.133/2021) | Lido da referência normativa ativa na data do edital; ausente, futura ou não ativada ⇒ "não verificado" e a opção não é aceita. O limite de 2026 nunca é reaproveitado |
| Unidade | Item ou, na disputa por lote, lote | O valor comparado é o do item (quantidade × preço de referência) ou a soma do lote |
| Exclusividade de ME/EPP | Art. 48, I: **deverá** | Continua como opção distinta, com a cláusula de sempre. Deixar aberta a disputa dentro do limite pede fundamento (art. 49) |
| Motivação | Opção facultativa e exceção do art. 49 | O fundamento é escrito pela pessoa no próprio registro da decisão (mínimo de 20 caracteres) |

O valor do limite e a vigência são da referência normativa (`docs/ops/legal-reference/LEGAL_REFERENCE_V2_2027_ACTIVATION.md`); este pacote não os repete em código.

## 2. Redação proposta

Inserida na Seção 7, depois da cláusula de participação exclusiva de ME/EPP, que não foi alterada. Aparece só quando há item ou lote com a opção confirmada:

> **Participação exclusiva de MEI.** Nos itens ou lotes identificados no quadro do item 1.3 como "Exclusiva para MEI (art. 48, IV, da LC nº 123/2006)", a participação é exclusiva de microempreendedor individual (MEI), nos termos do art. 48, inciso IV, da Lei Complementar nº 123/2006, incluído pela Lei Complementar nº 238/2026, conforme decisão fundamentada constante do processo.
>
> Nos itens ou lotes de que trata este item não se aplica o empate ficto do item 7.6.

As remissões são calculadas na composição. Não há exigência de habilitação, sanção ou declaração nova: o modelo já pede o CCMEI ao MEI.

## 3. Versões candidatas

| Modelo | Ancestral | Candidata | Situação |
|---|---|---|---|
| Pregão Eletrônico BLL | 1.0.1-draft (distribuída) | 1.0.1-draft.mei1 | Candidata. Não incorpora a 1.0.2 nem a DR01, retidas por OWN-01 |
| Pregão Eletrônico Compras.gov | 1.0.0-draft.dr01 | 1.0.0-draft.dr01.mei1 | Candidata |
| Pregão Presencial | 1.0.0-draft.dr01 | 1.0.0-draft.dr01.mei1 | Candidata |
| Concorrência Eletrônica BLL, Eletrônica Compras.gov e Presencial | revisão do Anexo I condicional (PORT-04) | a derivar | Aguarda a revisão da PORT-04. O mesmo texto já é verificado, em teste, sobre as versões DR01 |

ETP, TR e Projeto Básico não ganharam texto novo: o quadro de itens deles já tem a coluna "Regime de participação" e passa a mostrar a opção registrada.

## 4. Perguntas ao jurídico

- **MEI-01 (redação):** aceitar, ajustar ou rejeitar a cláusula da seção 2.
- **MEI-02 (empate ficto):** confirmar que, em item exclusivo de MEI, o empate ficto dos arts. 44 e 45 não se aplica, como o modelo já diz para a exclusividade de ME/EPP.
- **MEI-03 (processos em transição):** qual data define o regime quando a fase preparatória começou em 2026. Hoje vale a data prevista de divulgação do edital e, sem ela, a da sessão.

Continuam abertas e não foram decididas aqui: JUR-01 (base da exclusividade territorial), D07-a (limite por lote) e JUR-06.
