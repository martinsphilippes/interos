# Portal do Contador

Documentação do Portal do Contador no Interos: o portal em que escritórios contábeis parceiros operam sobre o próprio
escritório e a carteira autorizada. Referência funcional: o mock InterSuite (https://mock.intersuite.com.br/).

Situação (29/11/2026): **etapa 1 aprovada** — desenho do isolamento e mapa de submódulos aceitos; decisões D2 (só
escritórios contábeis) e D-A1 (o Interos convida o primeiro login; o responsável convida os demais) tomadas; D-A2 e D13
aguardam confirmação. Nenhum código do portal foi escrito ainda.

| Documento | O que tem |
| --- | --- |
| [`00-prompt-original.md`](00-prompt-original.md) | O pedido do dono do produto, transcrito. É a fonte dos requisitos ("spec §N" nos outros documentos). |
| [`01-inventario-mock.md`](01-inventario-mock.md) | O que o mock mostra: mapa de navegação, telas, formulários, situações, fluxos, defeitos, dúvidas e o fecho de cobertura. |
| [`02-matriz-mock-x-existente.md`](02-matriz-mock-x-existente.md) | Tela do mock → rota no Interos → submódulo → fonte de dados → status, e, por função, onde já existe e o que se reutiliza. Atualizada a cada PR. |
| [`03-especificacao.md`](03-especificacao.md) | O desenho recomendado do isolamento (com as alternativas), o mapa de submódulos, a correspondência código → chave → rota, as decisões da spec §6, as dúvidas de negócio e a especificação da fundação. |
| [`04-inventario-repositorio.md`](04-inventario-repositorio.md) | O que o Interos e o ERP já têm, com evidência arquivo:linha: fatos da spec conferidos, reúso, armadilhas por regra de isolamento e testes que quebram. |
| [`contrato-erp-contabil.md`](contrato-erp-contabil.md) | Rotas do ERP que o portal usa e as fichas das rotas novas que ele precisa, no formato das fichas da Torre. |
| [`evidencias/`](evidencias/) | Capturas do mock (JPEG leve), nomeadas pela tela e pelo estado. |

Próximo passo: a fundação, em dois PRs, e depois um PR por submódulo (`03`, seção 8).
