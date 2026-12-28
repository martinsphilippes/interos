# Portal do Contador — Matriz mock × existente

Situação (01/12/2026): fundação entregue (partes 1 e 2: Visão geral com o bloco do escritório, Perfil e segurança,
Equipe, seletor de escritório, Administração › Parceiros, convites, carteira com categorias, sessão, guardas e
coleções). Esta matriz é mantida até a entrega (spec §4, item 5, e §5): cada PR de submódulo atualiza as
linhas que tocou. Status `entregue` = a linha já está no Interos.

Como ler:

- **Onde existe:** Interos (este repositório), ERP (Intercert ERP, somente leitura para nós) ou nenhum.
- **Decisão:** reutilizar (usa como está), complementar (existe em parte; estender), integrar por API (o dado ou a
  regra é do ERP), implementar (não existe), não fazer.
- **Regra vem de:** onde está a regra de negócio que vale (spec, mock, Interos, ERP ou decisão pendente).
- **Status:** `fundação` (entra na fundação), `pronto` (sem bloqueio além de especificar e codar), `decisão Dn`
  (espera resposta da spec §6), `ERP Pn` (espera rota nova do ERP; fichas em `contrato-erp-contabil.md`),
  `indisponível` (fica desligado e identificado).

Evidências de cada linha: `01-inventario-mock.md` (o que o mock mostra), `04-inventario-repositorio.md` (o que o código
tem, com arquivo:linha) e `03-especificacao.md` (chaves, rotas e submódulos).

---

## 1. Tela do mock → rota no Interos → submódulo → fonte de dados → status

| Tela do mock | Rota no mock | Rota no Interos | Submódulo | Fonte de dados | Status |
| --- | --- | --- | --- | --- | --- |
| Boas-vindas e tour | `/` | sem tela; tour no Perfil | `escritorio` | — | fundação (tour opcional) |
| Visão geral | `/accountant/overview` | `/portal-contador` | `escritorio` | resumos de cada submódulo, da mesma fonte das telas de origem | entregue (bloco do escritório, função e submódulos contratados); blocos chegam com cada submódulo |
| Licenças | `/accountant/licenses` | `/portal-contador/licencas` | `licencas` | `client_products` + `contracts` dos clientes vinculados com a categoria licenças | entregue (`03`, seção 7.3): cartões que abrem a lista filtrada, barras por sistema e lista; janela por escritório (padrão 30) |
| Minhas comissões | `/accountant/commissions` | `/portal-contador/comissoes` | `comissoes` | motor de comissões do Interos com beneficiário escritório; aba Certificação depende de D1 | entregue (seção 7.4 do `03`): cartões por situação, filtro de competência na URL e lista; certificação espera D1 |
| Meus planos | `/accountant/plans` | `/portal-contador/notas/planos` | `notas` | `product_packages` + política comercial do escritório (nova) | decisão D9, D-N1 |
| Assistente de IA | `/accountant/ai-assistant` | `/portal-contador/assistente` | `assistente` | API da Anthropic + `partner_ai_*`, coleções próprias do escritório | entregue (`05`, 8.7), com fonte oficial, que o mock não tem, e perguntas por mês no lugar dos créditos |
| Dashboard de certificados | `/accountant/certificates/dashboard` | cartões de `/portal-contador/certificados` | `certificados` | Interos (`certificate_orders`, seções 7.6 e 7.7 do `03`) | entregue: cartões por situação (em andamento, válidos, vencem em 30 dias, vencidos, cancelados) que filtram a lista na URL |
| Certificados digitais (validades, Bird ID, vendas, agendamentos) | `/accountant` | `/portal-contador/certificados` | `certificados` | Interos (`certificate_orders`, seções 7.6 e 7.7 do `03`) | entregue: pedidos vendidos pelo escritório e os da carteira com a categoria certificados, validade, agendamento e protocolo; Bird ID fora (D1) |
| Vender certificado (modal) | `/accountant` | ação em `/portal-contador/certificados` | `certificados` | Interos (venda simples com aceite na compra, seções 7.6 e 7.7 do `03`) | entregue: cliente da carteira ou novo (entra na carteira), desconto até o máximo do produto, recusa neutra fora da carteira, renovar |
| Clientes (carteira) | `/accountant/clients` | `/portal-contador/clientes` e `/portal-contador/clientes/[id]` | `carteira` | `clients` + vínculo escritório ↔ cliente + `partner_requests` + `leads` | entregue: lista, busca, filtro por categoria, ficha, cadastro de cliente (aguarda a Intercert; aprovado vira lead) e pedido de correção |
| Importação de clientes | `/accountant/clients/import` | `/portal-contador/clientes/importar` | `carteira` | `clients` + vínculo; revisão antes de gravar (nova) | pronto |
| Meus Clientes (Notas) | `/accountant/notas/clients` | `/portal-contador/notas/clientes` | `notas` | vínculo + ERP (`/v1/empresas`) + contrato e cobrança do Interos | decisão D9, D10 |
| Módulos do cliente (modal) | `/accountant/notas/clients` | ação em Clientes Notas | `notas` | ERP v2 (licença) + limite por contrato (novo) | decisão D9 |
| Vender plano (modal) | `/accountant/notas/clients` | ação "Vender sistema" em `/portal-contador/vendas` | `vendas` | `product_packages`, `contracts`, cobranças do Interos (seção 7.9 do `03`) | entregue: pacote liberado pela Intercert, cliente da carteira ou novo, desconto até o máximo do pacote, quem assina pelo cliente e as condições; contrato para a assinatura do cliente e comissão só do escritório |
| Vendas de Planos | `/accountant/notas/plan-sales` | `/portal-contador/vendas` | `vendas` | contratos do escritório (seção 7.9 do `03`) | entregue: etapas (em preparação, assinatura, pagamento, implantação, cancelada) que filtram a lista na URL, valores e módulos; bloco na Visão geral |
| Acessar como cliente | `/accountant/notas/client/*` | a definir | `acesso-delegado` | ERP (sessão delegada não existe) | ERP P6; D-N4, D-N5 |
| Notas dos Clientes | `/accountant/notas/invoices` | `/portal-contador/notas/documentos` | `notas-dados` | ERP Torre fiscal (agregados hoje) | ERP P2 |
| Dashboard Financeiro | `/accountant/notas/financial` | `/portal-contador/notas/painel` | `notas` | cobranças, margens e comissões do Interos, recortadas pelo escritório | decisão D10 |
| DRE dos Clientes | `/accountant/notas/financial/dre` | `/portal-contador/notas/dre` | `notas-dados` | ERP Torre financeiro (DRE por grupo hoje) | função cliente nova; ERP P8 para conta e mês; D-N7 |
| Financeiro dos Clientes | `/accountant/notas/financial/clients` | `/portal-contador/notas/financeiro-clientes` | `notas-dados` | ERP Torre financeiro (posição e aging hoje) | ERP P1 |
| Financeiro do Escritório | `/accountant/notas/financial/office` | `/portal-contador/financeiro` (e `/honorarios`, `/resultado`, `/ajustes`) | `financeiro-escritorio` | `partner_finance_*`, coleções próprias do escritório | entregue (`05`, 8.6), com honorários, cobrança com Pix e resultado, que o mock não tem |
| Minha Chave PIX | `/accountant/notas/financial/pix` (oculta no menu) | `/portal-contador/pix` | — | — | indisponível (D10) |
| Download XMLs | `/accountant/notas/reports/xml` | `/portal-contador/notas/xml` | `notas-dados` | ERP (pacote mensal existe só como tela e serviço) | ERP P3, P4; D-N8 |
| Configurar senha | `/accountant/notas/settings/password` | `/portal-contador/perfil` (card Segurança: troca pelo link do e-mail) | `escritorio` | Supabase Auth (senha do próprio portal) | entregue |
| Perfil | menu do usuário | `/portal-contador/perfil` | `escritorio` | `partner_users` | entregue (dados, escritório e função; edição pelo responsável na parte 2) |
| Equipe do escritório | não existe no mock | `/portal-contador/equipe` | `escritorio` | `partner_memberships` | entregue (D-A1: o responsável convida, muda a função e desliga) |
| Administração › Parceiros (interno) | não existe no mock | `/admin/parceiros` e `/admin/parceiros/[id]` | módulo interno `admin` | `partner_offices`, `partner_users`, `partner_memberships`, `partner_client_links` | entregue |

---

## 2. Função por função

### 2.1 Entrada, shell e acesso

| Função | Onde existe | Decisão | Regra vem de | Observação |
| --- | --- | --- | --- | --- |
| Login por e-mail e senha | Interos (`/login`, Supabase Auth) | complementar | Interos | destino por público decidido no servidor |
| Login com Microsoft | Interos (provedor `azure`) | decisão D-A4 | — | depende do aplicativo no Entra ID aceitar contas de fora |
| Primeiro acesso e recuperação de senha | Interos (`/ativar-conta`, `/redefinir-senha`) | complementar | Interos | hoje vão fixos para `/meu-dia` |
| Convite | nenhum (só senha digitada pelo administrador) | implementado | spec §1 | login sem senha + mensagem pelo `sendOrRecord`; a primeira entrada aceita o convite |
| Desligamento e revogação | Interos (usuário inteiro) | implementado | spec §1 | revogação por vínculo, conferida a cada requisição; sem vínculo restante, pessoa e login desativados |
| Escritório ativo e seletor | nenhum | implementado | spec §1 | cookie do parceiro com `oid`, autoridade no vínculo; troca sem renovar a sessão |
| Pessoa com vários escritórios | ERP (escritório ↔ equipe) | implementar no Interos | spec §1 | o ERP não expõe por API |
| Funções responsável, operador, consulta | nenhum | implementar | spec §1 | regra `partnerRole` no catálogo |
| Shell (menu, cabeçalho, menu do usuário) | Interos (`AppShell`) | complementar | design system | shell próprio; reaproveita só componentes de apresentação |
| Menu em grupos recolhíveis | Interos (uma seção por módulo, sem subgrupo) | complementar | mock | grupo por tela do portal |
| Tour de boas-vindas | nenhum (a abertura em vídeo não é tour) | implementar ou não fazer | spec §2 | [PROPOSTA] três passos, "já vi" por pessoa |
| Notificações | Interos (só por usuário interno) | implementar | spec §1 | entregue (seção 7.5 do `03`, D-A5): coleção `partner_notices` por pessoa, sino e tela de avisos, e-mail ao escritório; certificados emitido, cancelado e a vencer (30, 15 e 7 dias) na seção 7.8 |
| Ordenar apps arrastando | mock (anunciado) | não fazer | — | sem valor para o trabalho do contador |
| Busca no cabeçalho | Interos (busca global, carrega coleções inteiras) | não reutilizar | spec §1 | só buscas por tela, recortadas pelo escritório |
| Isolamento entre escritórios | nenhum (só organização) | implementar | spec §1.1 | camada de dados do portal; seção 1 do `03` |

### 2.2 Meu escritório

| Função | Onde existe | Decisão | Regra vem de | Observação |
| --- | --- | --- | --- | --- |
| Visão geral: bloco Certificados | Interos (`certificate_orders`) | implementar | Interos (D1, seção 7.7) | entregue: em andamento, vencem em 30 dias, vencidos e válidos (a mesma leitura da tela) |
| Visão geral: bloco Licenças | Interos | complementar | Interos + D-L1 | entregue: mesma função de resumo da tela Licenças (`getOfficeLicenses`) |
| Visão geral: bloco Notas | Interos (cobranças) + ERP | complementar | D10 | mesma função de resumo do Painel financeiro |
| Licenças: ativas, a vencer, vencidas, sistemas | Interos (`client_products`, `contracts.endDate`) | complementar | Interos + D-L1 | entregue: + suspensas e a lista; janela por escritório (padrão 30); sistema = produto do catálogo |
| Comissões: Clientes e licenças | Interos (motor de comissões) | complementar | Interos + D4 | entregue (seção 7.4 do `03`): família de regras do escritório, gatilho licença aplicada pelo ERP (D-C4), teto, título ao escritório como fornecedor e a tela do portal |
| Comissões: Certificação | Interos (motor de comissões) | complementar | Interos (D1, D4) | entregue: a venda pelo portal é do escritório (`partnerOfficeId`) e gera a comissão pela regra da família do escritório; aparece em "Minhas comissões" |
| Comissões: filtros, paginação | Interos (`FilterBar`; sem paginação no servidor) | complementar | spec §3 item 6 | filtros na URL |
| Comissões: pagamento ao escritório | Interos (contas a pagar; fornecedor só em título manual) | complementar | Interos + D4 | título com o escritório como fornecedor; baixa manual |
| Meus planos: lista de planos liberados | Interos (`product_packages`, preço de tabela) | complementar | D9, D-N1 | liberação por escritório, custo por cliente e mínimo são dados novos |
| Meus planos: preço, custo, margem | nenhum | implementar | D-N1 | o mock mostra duas noções de margem |
| Assistente: transporte até o provedor | Interos (`src/server/ai/provider.ts`) | entregue (`05`, 8.7) | Interos | SDK oficial em `src/server/ai/client.ts`; a chamada dos agentes não mudou |
| Assistente: conversas, habilidades, assuntos | nenhum | entregue, sem habilidades | D11 revista | um assistente só; a conversa pode dizer de que cliente se fala |
| Assistente: créditos (saldo, custo, crédito por evento) | nenhum | trocado por perguntas do mês | D11 revista | reserva antes e devolução na falha; sem bônus nem excedente |
| Assistente: anexos | Interos (`stored_files`) | entregue, sem guardar o arquivo | D11 revista | um por pergunta; conta por três |

### 2.3 Certificado digital

| Função | Onde existe | Decisão | Regra vem de | Observação |
| --- | --- | --- | --- | --- |
| Painel (períodos, taxa de renovação, urgência, certificadoras) | Interos (`certificate_orders`) | implementar | Interos (D1, seção 7.6) | fase 1 entregue no interno: contagem por situação e "a vencer em 30 dias"; painel do portal na fase 2 |
| Validades e renovações | Interos (`certificate_orders`) | implementar | Interos (D1, seção 7.6) | fase 1 entregue: validade = emissão + meses do produto; renovação ligada ao pedido emitido; avisos 30/15/7 na fase 3 |
| Bird ID | ERP (só na venda de Revenda para cima) | não fazer na fase 1 | D1 | [DÚVIDA] certificado em nuvem entra como mídia "nuvem" do produto; Bird ID gratuito não foi pedido |
| Vendas (pagamento → emissão) | Interos (financeiro + `certificate_orders`) | implementar | Interos (D1, seção 7.6) | fase 1 entregue: cobrança no Interos com baixa manual (Bradesco depois); a baixa leva o pedido a "pago" |
| Agendamentos | Interos (`certificate_orders.schedule`) | implementar | Interos (D1, seção 7.6) | fase 1 entregue: data, hora, modalidade e observação; as oito situações do mock ficam em pago/agendado/emitido/cancelado [PROPOSTA] |
| Vender certificado: catálogo, preço mínimo | Interos (produto "Certificado digital" com perfil e desconto máximo) | implementar | Interos (D1, seção 7.6) | fase 1 entregue: preço = adesão do produto; desconto até o máximo do produto |
| Vender certificado: voucher e cupom | ERP (só na venda da rede) | não fazer na fase 1 | D1 | [PROPOSTA] o desconto até o limite do produto substitui o cupom |
| Aviso de venda repetida | Interos | implementar | Interos (D1, seção 7.6) | fase 1 entregue: um pedido em andamento por titular e produto (a venda repetida é recusada) |

### 2.4 Carteira (Clientes)

| Função | Onde existe | Decisão | Regra vem de | Observação |
| --- | --- | --- | --- | --- |
| Cliente mestre | Interos (`clients`) | complementar | Interos | sem unicidade por documento nem dígito verificador |
| Vínculo escritório ↔ cliente | ERP (só PJ, sem API) | implementar no Interos | D3 | `partner_client_links` com categorias |
| Aceite do cliente | ERP (empresa com login) | implementar | D3 | [PROPOSTA] pelo Portal do Cliente por token |
| Cadastro PF e PJ | Interos (sem PF, nascimento nem IBGE) | complementar | mock + D-C1 | |
| Busca por nome, razão social, documento, celular | Interos (`matchesSearch` privada; lista sem paginação) | complementar | mock | |
| Indicação | Interos (leads; origem é só o canal) | complementar | Interos + D-C3 | `partnerOfficeId` e `referralId` no lead, na oportunidade e no contrato |
| Funil indicada → negociação → licença ativa | Interos (lead → oportunidade → contrato) | complementar | D-C4 | o terceiro marco está em aberto |
| Importação CSV com revisão | Interos (`parseCsv`, `ImportReport` dos leads, sem revisão) | complementar | spec §2 | Server Action aceita 1 MB: arquivo sobe em partes |
| Extrator Windows | nenhum | não fazer | D12 | |

### 2.5 Notas

| Função | Onde existe | Decisão | Regra vem de | Observação |
| --- | --- | --- | --- | --- |
| Criar empresa do cliente com convite | ERP (`POST /v1/empresas`); Interos (`createCompany`) | integrar por API | ERP | barrar e-mail do próprio escritório como administrador; nunca mostrar `convite.link` |
| Suspender e reativar empresa | ERP (rotas existem) | integrar por API | ERP | o Interos não tem função cliente para elas |
| Situação "Em teste", "Ativo", bloqueado | ERP (teste por unidade) | implementar no Interos | D-N2 | teste da empresa não existe em lugar nenhum |
| Mensalidade, mínimo, descontos anual e bianual | nenhum | implementar | D-N1, D-N3 | política comercial por escritório |
| Módulos do cliente | ERP v2 (licença); Interos (`reviewLicenseChange`, `submitLicenseChange`) | integrar por API | ERP + contrato | limite por contrato e por delegação é novo; uma alteração aberta por empresa |
| Vender plano | Interos (pacotes; venda → contrato → cobrança) | complementar | D9, D9-V1 a D9-V4 | entregue (seção 7.9): o contrato guarda o pacote, a versão e os módulos; fora do funil; sem vendedor; o pacote acompanha o item quando o Financeiro edita os itens |
| Vendas de planos e cobranças | Interos (contratos e cobranças) | complementar | D10 | sem provedor: baixa manual |
| Acessar como cliente | nenhum (o ERP só tem retrato fiscal somente leitura) | integrar por API | P6 | sessão curta, auditada, sem credencial do cliente |
| Notas dos clientes (lista) | ERP (só totais na Torre) | integrar por API | ERP | P2; 12 situações no ERP |
| Download de XMLs | ERP (pacote mensal por tela e e-mail) | integrar por API | ERP | P3, P4; ZIP sem ZIP64 no Interos hoje |
| DRE dos clientes | ERP (DRE gerencial por grupo, período inteiro) | integrar por API | ERP | função cliente nova; P8 para conta e mês |
| Financeiro dos clientes | ERP (posição e aging) | integrar por API | ERP | P1 para a lista |
| Painel financeiro (a receber, inadimplência, margens) | Interos (cobranças, comissões) | complementar | D10 | recorte pelo escritório |
| Senha do contador no Notas | mock (guarda a senha) | não fazer | spec §2 | vira Perfil e segurança |

### 2.6 Financeiro do escritório

| Função | Onde existe | Decisão | Regra vem de | Observação |
| --- | --- | --- | --- | --- |
| Lançamento de receita e despesa | Interos (só despesa, em contas a pagar) | entregue (`05`, 8.6) | D-F1 revista | coleções próprias do escritório; nunca os dados da Intercert |
| Parcelas 2 a 60 | Interos (2 a 48, valor total dividido) | entregue | D-F2 | pelo valor total ou pelo de cada parcela |
| Oito frequências de repetição | Interos (mensal e anual) | entregue | spec §2 | muda "só este" ou "este e os próximos" |
| Baixa inicial e baixa posterior | Interos (contas a pagar) | entregue | Interos | também em parte e em lote |
| Calendário de vencimentos | Interos (`TaskCalendar`, de tarefas) | entregue | mock | o dia filtra a lista |
| Previsto x realizado | Interos (contas a pagar) | entregue | spec §2 | saldo só com o realizado; previsão à parte |

---

## 3. Funções do mock que não entram, e por quê

| Função | Motivo |
| --- | --- |
| Senha provisória digitada pelo contador para o cliente | convite pelo fluxo de identidade (spec §2); o mock ainda manda a senha em texto puro |
| Guardar a senha do contador no Notas para entrar sozinho | a spec proíbe guardar senha legível; usar SSO ou fluxo oficial |
| Emitir nota e enviar certificado A1 do cliente na área "Acessando como" | a spec diz que a tela não infere emissão pelo contador; D-N4 |
| Ordenar apps arrastando | sem valor operacional |
| Persona "Solu" no assistente | D11 |
| Extrator Windows | D12 |
