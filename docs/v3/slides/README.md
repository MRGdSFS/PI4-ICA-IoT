# Slides da apresentação da v3

O deck (19 slides) está em <https://claude.ai/artifact/2qBSjCL5BGR2qhhG6n3QNA>. Ele é privado: para o
resto da equipe abrir, compartilhe pelo menu **Share** da página. Pelo mesmo menu dá para apresentar e
exportar em PDF ou PowerPoint.

Esta pasta guarda as fontes do deck:

- `deck.json`: ordem dos slides, seções e fontes (Space Grotesk e DM Sans)
- `deck.css`: o visual compartilhado (cores, tamanhos, cartões, tabela, escala do índice u)
- `slides/*.html`: um slide por arquivo. As notas para quem apresenta ficam no `<aside>` de cada um.

| Bloco | Slides |
|---|---|
| Abertura | capa |
| Problema e solução | problema, solucao, hardware |
| Dados e modelo | dados, indice, modelo, validacao |
| Como a estação funciona | decisao, regras, offline, aplicacao |
| Engenharia | travamento, investigacao, testes |
| Resultado e fechamento | ciclo, demo, proximos, fim |

Os números vêm de `notebooks/modelo_umidade.ipynb` (validação do modelo) e dos testes de bancada descritos em
[`../estacao.md`](../estacao.md). O gráfico do slide `ciclo` usa as leituras do canal do ThingSpeak em 28/11/2026.
