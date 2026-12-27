# Tira Dúvidas — curadoria inicial do conhecimento (EXP-V21)

> Inventário do acervo que o Tira Dúvidas consulta, casos sintéticos e lacunas. "Vigente" abaixo é o estado **gravado no acervo**;
> ninguém o confrontou com a fonte oficial nesta missão. A validação do gabarito é do Owner e, quando preciso, de profissional jurídico.

## Fontes no acervo

| Fonte | Âmbito | Versão no acervo | Data registrada | Papel |
|---|---|---|---|---|
| Lei nº 14.133/2021 | Federal | 1.0.0 | 2021-04-01 | Norma |
| LC nº 123/2006 | Federal | 1.1.0 | 2006-12-15 | Norma |
| Decreto nº 11.462/2023 (registro de preços) | Federal | 1.0.0 | 2023-03-31 | Norma; alcance municipal a confirmar |
| IN SEGES/ME nº 65/2021 (pesquisa de preços) | Federal | 1.0.0 | 2021-07-08 | Norma; não obriga município por si só |
| Manual de licitações do TCU, 5ª edição | Federal | 5.0.0 | não registrada | Orientação |
| Prejulgado nº 27 do TCE-PR | Estadual (PR) | 1.0.0 | não registrada | Entendimento de controle |
| Orientações técnicas do TCE-PR | Estadual (PR) | 1.0.0 | não registrada | Orientação |
| Lei municipal nº 769/2021 | Só o município de origem | 1.0.0 | 2021-03-03 | Norma local, isolada por órgão |

## Casos sintéticos

Automatizados em `server/__tests__/unit/exp-v21-e-knowledge-cases.test.ts`. Medem se a fonte certa é recuperada e se a ressalva aparece, com
IA simulada. **Não medem** a qualidade jurídica do texto de uma IA real.

| Caso | Pergunta | Esperado |
|---|---|---|
| TD-01 | Dispensa por valor | Recupera o art. 75 |
| TD-02 | Continuação "E se for uma obra?" | Mantém o tema e o art. 75 |
| TD-03 | Inexigibilidade | Recupera o art. 74 |
| TD-04 | Modalidades | Recupera o art. 28 |
| TD-05 | Prejulgado nº 27 | Recupera o prejulgado |
| TD-06 | Registro de preços | Recupera o decreto ou a lei |
| TD-07 | Resposta com valor em reais | Avisa da atualização anual |
| TD-08 | Tratamento a ME/EPP em outro município | Não mostra a norma municipal alheia |

Os casos da Central de Julgamento (EV-01 a EV-15) são outro conjunto e ficam com a Central.

## Lacunas para decisão do Owner

1. Decreto anual de atualização dos valores da Lei nº 14.133 (art. 182): ausente. Afeta toda pergunta sobre limites.
2. Conferir na fonte oficial o texto e as alterações posteriores da Lei nº 14.133 e da LC nº 123.
3. Registrar data e endereço exato do manual do TCU, do prejulgado e das orientações do TCE-PR.
4. IN SEGES nº 58/2022 (ETP) e nº 81/2022 (TR): ausentes; confirmar se interessam a órgãos municipais.
5. Súmulas e acórdãos citados nas skills do Owner: candidatos, fora do acervo até cotejo com o texto oficial e o tema.
6. Práticas locais das skills: entram como configuração do órgão, nunca como regra geral.
