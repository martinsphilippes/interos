# Portal do Contador

Documentação do Portal do Contador no Interos: o portal em que escritórios contábeis parceiros operam sobre o próprio
escritório e a carteira autorizada. Referência funcional: o mock InterSuite (https://mock.intersuite.com.br/).

Situação (01/12/2026): **etapa 1 aprovada** — desenho do isolamento e mapa de submódulos aceitos; decisões D2 (só
escritórios contábeis), D-A1 (o Interos convida o primeiro login; o responsável convida os demais), D-A2 (funções fixas)
e D13 (ordem dos submódulos) tomadas. **Fundação implementada**: coleções, catálogo, sessão e guardas do parceiro,
entrada e destinos por público, proxy, shell, Visão geral, Perfil, Equipe, seletor de escritório, Administração ›
Parceiros (cadastro, situação, submódulos, convites, carteira e histórico) e seed (resumo técnico em
`docs/arquitetura.md`, seção "Portal do Contador"). Escritório real só depois de desligar o acesso rápido em produção.

| Documento | O que tem |
| --- | --- |
| [`00-prompt-original.md`](00-prompt-original.md) | O pedido do dono do produto, transcrito. É a fonte dos requisitos ("spec §N" nos outros documentos). |
| [`01-inventario-mock.md`](01-inventario-mock.md) | O que o mock mostra: mapa de navegação, telas, formulários, situações, fluxos, defeitos, dúvidas e o fecho de cobertura. |
| [`02-matriz-mock-x-existente.md`](02-matriz-mock-x-existente.md) | Tela do mock → rota no Interos → submódulo → fonte de dados → status, e, por função, onde já existe e o que se reutiliza. Atualizada a cada PR. |
| [`03-especificacao.md`](03-especificacao.md) | O desenho recomendado do isolamento (com as alternativas), o mapa de submódulos, a correspondência código → chave → rota, as decisões da spec §6, as dúvidas de negócio e a especificação da fundação. |
| [`04-inventario-repositorio.md`](04-inventario-repositorio.md) | O que o Interos e o ERP já têm, com evidência arquivo:linha: fatos da spec conferidos, reúso, armadilhas por regra de isolamento e testes que quebram. |
| [`05-modulos-de-trabalho.md`](05-modulos-de-trabalho.md) | O portal como sistema de trabalho do contador (27/12/2026): módulos, ordem, bloqueios, decisões pendentes e a especificação de cada um. |
| [`contrato-erp-contabil.md`](contrato-erp-contabil.md) | Rotas do ERP que o portal usa e as fichas das rotas novas que ele precisa, no formato das fichas da Torre. |
| [`evidencias/`](evidencias/) | Capturas do mock (JPEG leve), nomeadas pela tela e pelo estado. |

Carteira entregue (`03`, seções 7.1 e 7.2: consulta, cadastro pelo contador, pedido de correção e regra de aceite) e
Licenças entregue (`03`, seção 7.3), Comissões entregue (`03`, seção 7.4: regras e motor no Interos, tela "Minhas
comissões") e Avisos do portal (`03`, seção 7.5, D-A5). Certificados (D1): no Interos (`03`, seção 7.6) e pelo
portal, com a venda pelo escritório e a comissão dele (`03`, seção 7.7), e os avisos de emissão, cancelamento e
validade (`03`, seção 7.8). Venda de módulos do ERP pelo escritório: `03`, seção 7.9. Decisões da segunda rodada de
01/12/2026 em `03`, seção 4.1. Módulos de trabalho do contador (`05`): Meus clientes com importação (8.1), TaskInter
(8.2), Relatórios por e-mail (8.3), DriveInter (8.4), AppInter (8.5: o app do cliente do escritório), Financeiro do
escritório (8.6: honorários, contas, cobrança com Pix e resultado), Assistente de IA (8.7), XMLInter fase 1 (8.8) e
ConnectInter fase 1 (8.9: o WhatsApp do escritório; na Meta, [passo a passo](../integracao-connectinter.md)) entregues; os
demais, com a ordem e o que trava cada um, na tabela do `05`.
