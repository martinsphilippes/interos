# Portal do Contador no INTEROS — prompt original

Fonte: prompt do Philippe Martins de 29/11/2026, transcrito sem alterar o conteúdo. As tabelas, que chegaram
achatadas no texto colado, foram remontadas em Markdown. Mock de referência: https://mock.intersuite.com.br/
(título "Intercert Demo"). Este arquivo é a fonte dos requisitos; os demais documentos desta pasta o citam por
número de seção.

---

Implemente no repositório existente do Interos um Portal do Contador modular, voltado para escritórios contábeis
parceiros ou clientes. A referência funcional é o mock InterSuite. Use a identidade, os componentes e as convenções
do Interos. O contador externo deve entrar diretamente no seu portal e operar somente sobre seu escritório e sua
carteira autorizada.

## Como usar esta especificação

A seção de telas registra o comportamento visível no mock. Os códigos, controles de acesso, integrações e critérios
de aceite são requisitos para a implementação no Interos. A visita cobriu as rotas do menu e as principais abas e
formulários. O mock usa dados demonstrativos, apresenta controles desabilitados e não expõe contratos privados de
integração. A leitura não confirmou pagamentos, emissões, repasses, persistência das mutações nem a segunda etapa da
venda de plano. Não copie números dos cards, preços de exemplo, identidades ou valores zerados como regras de
produção.

Antes de editar, localize autenticação, menus, permissões, parceiros, empresas, carteira, comercial, catálogo,
comissões, integrações e o mecanismo de ativação de módulos. Reaproveite os recursos existentes e apresente, no
relatório de entrega, o que foi reutilizado e o que exigiu extensão. Execute a implementação por etapas. Se faltar
uma integração, entregue as partes independentes e indique a configuração pendente na capacidade afetada, sem
simular sucesso em produção. Preserve as jornadas dos usuários internos.

Leia antes de editar: CLAUDE.md, AGENTS.md, docs/arquitetura.md (principalmente Autorização, Portal do Cliente,
Integração com o ERP Intercert, Regras de acesso a dados, Convenções de Server Actions e Motor de eventos),
docs/design-system.md, docs/contexto-negocio.md, docs/central-de-produtos.md e
docs/especificacao-complementar-telas.md.

Regras de trabalho:

- **Mock.** A referência fica em https://mock.intersuite.com.br/ (título "Intercert Demo"). Ela é referência, não
  molde: a interface final segue o design system do Interos. Defeito do mock não é copiado, entra numa lista do que
  corrigir.
- **Não invente.** O que este documento registra vem da leitura do mock. Sugestão sua vem marcada [PROPOSTA]. O que
  nem o mock nem este documento deixam claro vira [DÚVIDA] numa lista para eu responder.
- **Não duplique.** Vale a regra de docs/especificacao-complementar-telas.md: existe, reutilizar; existe em parte,
  complementar; não existe, implementar; duplicado, consolidar. A seção 5 mostra por onde começar a procurar.
- **A convenção do repositório vence este documento.** Onde um nome, código, formato ou padrão daqui conflitar com o
  que o repositório já adota, siga o repositório e registre a diferença no relatório de entrega.
- **Um ponto de parada.** Na etapa 1 da seção 4, depois do inventário do repositório e antes de escrever a fundação,
  me apresente o inventário, a matriz de reúso, o mapa de módulos e as respostas ou dúvidas da seção 6. Só siga
  depois da minha aprovação.
- **Antes de cada PR:** `npm run lint && npm run typecheck && npm test && npm run check:access && npm run build`, e
  `npm run test:db` se mexer em docdb ou em migrations.

## 1. Acesso, carteiras e administração

- Cadastre o módulo pai CONTADOR no catálogo de módulos do Interos. Use um layout dedicado e uma URL própria,
  sugerida como /portal-contador, adaptando à convenção do repositório. Reutilize a autenticação existente. O escopo
  ativo do usuário externo é exclusivamente o portal, inclusive após atualização, navegação por link direto e
  autenticação. Rota de retorno só pode apontar a destino permitido.
- Crie ou reaproveite vínculo entre escritório parceiro e usuário, com status, função e permissões. Preveja
  responsável do escritório, operador e consulta. O usuário de consulta não executa mutações. Convites e
  desligamentos seguem o fluxo já existente. Se houver acesso legítimo a mais de um escritório, o seletor mostra
  apenas vínculos ativos. A troca invalida os dados e caches do contexto anterior.
- No cadastro interno do parceiro, ofereça gestão do portal e de submódulos, usuários convidados, vínculo a clientes
  da carteira e vendedor responsável. Gestor interno precisa da permissão administrativa correspondente. Ações
  sensíveis como configurar planos, alterar carteira e permitir acesso delegado exigem permissões explícitas.
- Diferencie três controles. A ativação comercial define os módulos do portal do escritório. O perfil define o que
  cada usuário daquele escritório pode fazer. O contrato do cliente final define os módulos do produto Notas daquele
  cliente. A tela "Módulos" na carteira Notas edita o terceiro controle, com limites ditados pelo contrato e pela
  delegação autorizada.
- Em todo acesso, resolva no servidor a identidade, o escritório ativo, o módulo habilitado, a permissão da ação e,
  quando aplicável, o vínculo com a empresa e o recurso solicitado. Aplique a regra em rotas, APIs, consultas,
  gravações, busca, dashboards, arquivos, exportações e tarefas assíncronas. Use as políticas de dados já adotadas
  pelo Interos. Revalide a autorização ao executar um job e ao entregar arquivos. Revogação deve bloquear novas
  ações mesmo em sessão já aberta.
- Para o parceiro externo, a navegação, a busca, as notificações e o carregamento inicial apresentam somente dados e
  funções do portal. Se um submódulo for desativado, esconda seus atalhos e restrinja seus endpoints, mantendo os
  registros vinculados. Dependências entre submódulos devem ser explícitas e links cruzados devem respeitar as
  permissões.

### 1.1 Regras de isolamento, cada uma com teste automático

1. Usuário do portal nunca recebe página, dado, resultado de ação ou resposta de API de rota interna. Vale também
   para busca global, notificações, chat e telefonia do shell.
2. Usuário do portal só lê e altera registros do escritório ativo. Registro de outro escritório responde como
   inexistente.
3. O portal só mostra clientes ligados ao escritório por vínculo explícito e ativo, e só as categorias de dado que o
   vínculo autoriza.
4. Submódulo desligado para o escritório some do menu e nega página, ação e API, sem apagar registros.
5. Usuário interno não opera o portal como contador. Se houver "ver como parceiro", é somente leitura e auditado.

### 1.2 Fatos do código que tornam o isolamento difícil

Um papel novo ou um módulo novo no catálogo, sozinhos, não isolam o contador:

- Os módulos inicio, operacao e performance têm regra padrão "all". Um papel "contador" em ROLE_KEYS enxergaria Meu
  Dia, Clientes 360º e Tarefas.
- O invariante I4 (src/server/auth/invariants.ts) proíbe negar inicio.acessar e inicio.meu-dia.ver. O modo restrito
  das exceções também mantém o módulo Início (RESTRICTED_EXEMPT_MODULES).
- ACCESS_DENIED_REDIRECT, a página inicial, o proxy, o login e o manifest mandam todo mundo para /meu-dia.
- safeNext, no login e no retorno do OAuth, aceita qualquer caminho interno. Para o contador, a rota de retorno
  precisa ficar restrita às rotas do portal.
- src/app/(app)/layout.tsx só chama requireUser() e monta o AppShell com busca global, notificações, presença e
  softphone.
- User.role e User.departmentId são obrigatórios e descrevem a equipe interna. As regras do catálogo avaliam papel e
  departamento.
- O Interos roda com uma organização só (ORG_ID é constante do processo). organizationId não separa um escritório do
  outro.
- A ativação de módulos de hoje é por organização (organizations.inactiveModules), não por escritório. A ativação
  comercial por escritório é mecanismo novo.
- Não existe cadastro de escritório parceiro. "Contador" e "parceiro" aparecem hoje só como canal de lead e como
  segmento comercial dos pacotes do ERP.
- Não existe sessão delegada nem tour de boas-vindas para reaproveitar.
- /portal/[token] já é o Portal do Cliente, público. /portal-contador não pode entrar em PUBLIC_PATHS nem ser
  confundido com ele.

### 1.3 Direção recomendada

[PROPOSTA], a validar lendo o código. Ela mantém o mecanismo único de autorização que docs/arquitetura.md exige, sem
um segundo sistema de usuários, permissões ou menu:

- **Público do usuário.** Campo no User (por exemplo audience: "interno" | "parceiro", ausente = interno). O vínculo
  entre usuário e escritório é entidade própria, porque um usuário pode ter mais de um. O escritório ativo fica na
  sessão.
- **Passo zero na precedência de resolvePermissions:** módulo interno nega tudo para o público parceiro; módulo do
  portal nega tudo para o público interno. Assim requireScreen, requirePermission, requireApiPermission, a navegação
  derivada do catálogo e o check:access continuam valendo.
- **Grupo de rotas e shell próprios,** por exemplo src/app/(contador)/portal-contador/..., enxutos. Nada do AppShell
  interno é reaproveitado sem passar pelo recorte.
- **Início e destino de acesso negado por público,** sem laço de redirecionamento. Para o parceiro, a Visão geral do
  portal assume o papel que o Meu Dia tem no I4.
- **Recorte de dados obrigatório.** Toda leitura e escrita do portal recebe o escritório ativo da sessão, nunca do
  navegador, e filtra por ele. Detalhe por id confere o dono. Código do portal não chama list() genérico.
- **Dados internos por projeção explícita.** Clientes, licenças, comissões e cobranças chegam por funções com lista
  de campos permitidos, como buildPortalContent faz no Portal do Cliente. Nenhum id interno ou campo sensível sai.
- **Vínculo entre escritório e cliente como entidade própria:** origem, situação, quem autorizou, o que autoriza e
  histórico.
- **Submódulos por escritório:** um registro único dos submódulos do portal (chave, rótulo, ícone, telas,
  dependências, padrão) e a lista de habilitados no cadastro do escritório. O menu do portal deriva daí.
- **Acesso:** reaproveite Supabase Auth, authAdmin, /ativar-conta e /redefinir-senha. Depois do login, cada público
  cai na sua área.
- **Lado interno:** telas para a equipe Intercert gerir parceiros, declaradas no catálogo como qualquer tela
  interna.
- **Eventos e auditoria:** toda ação do portal emite evento com o usuário e o escritório. Tipos novos entram em
  EVENT_TYPES.

Se você achar um desenho melhor ao ler o código, proponha na etapa 1 com prós e contras. As cinco regras da 1.1 não
mudam.

## 2. Módulos e telas

Os caminhos abaixo usam a base /accountant do mock. O caminho inicial / mostra boas-vindas, tour e acesso para
começar. No Interos, abra a Visão geral como destino operacional e mantenha o tour disponível no perfil, se houver
infraestrutura de onboarding. Os grupos do menu podem ser recolhidos. O mock anuncia notificações e ordenação de
apps na introdução, sem confirmação de funcionamento dessas ações.

| Código sugerido | Tela | Caminho no mock, relativo a /accountant |
| --- | --- | --- |
| CONTADOR.ESCRITORIO.OVERVIEW | Visão geral | /overview |
| CONTADOR.ESCRITORIO.LICENCAS | Licenças | /licenses |
| CONTADOR.ESCRITORIO.COMISSOES | Minhas comissões | /commissions |
| CONTADOR.ESCRITORIO.PLANOS | Meus planos | /plans |
| CONTADOR.ESCRITORIO.IA | Assistente de IA | /ai-assistant |
| CONTADOR.CERTIFICADOS.DASHBOARD | Dashboard | /certificates/dashboard |
| CONTADOR.CERTIFICADOS.OPERACAO | Certificados digitais | base /accountant |
| CONTADOR.CERTIFICADOS.CLIENTES | Clientes | /clients e /clients/import |
| CONTADOR.NOTAS.CLIENTES | Meus Clientes | /notas/clients |
| CONTADOR.NOTAS.DOCUMENTOS | Notas dos Clientes | /notas/invoices |
| CONTADOR.NOTAS.VENDAS | Vendas de Planos | /notas/plan-sales |
| CONTADOR.NOTAS.FINANCEIRO.DASHBOARD | Dashboard Financeiro | /notas/financial |
| CONTADOR.NOTAS.FINANCEIRO.DRE | DRE dos Clientes | /notas/financial/dre |
| CONTADOR.NOTAS.FINANCEIRO.CLIENTES | Financeiro dos Clientes | /notas/financial/clients |
| CONTADOR.NOTAS.FINANCEIRO.ESCRITORIO | Financeiro do Escritório | /notas/financial/office |
| CONTADOR.NOTAS.RELATORIOS.XML | Download XMLs | /notas/reports/xml |
| CONTADOR.NOTAS.CONFIG.SENHA | Configurar senha | /notas/settings/password |

Os códigos da tabela são nomes funcionais. Ao declarar no catálogo de acessos, use a convenção do repositório:
chaves estáveis em pt-kebab, com módulo `<m>.acessar`, tela `<m>.<tela>.ver`, seção e ação. O teste de integridade
do catálogo (tests/permissions/catalog.test.ts) recusa chave fora desse padrão, então os códigos em maiúsculas ficam
como rótulo, nunca como chave. Entregue a correspondência entre código, chave e rota no relatório.

"Minha Chave PIX" aparece desabilitado como "Em breve". Mantenha a capacidade indisponível enquanto não houver fluxo
de configuração e validação do recebedor. Diferencie permissões para consultar, cadastrar, importar, vender,
renovar, exportar, operar financeiramente, administrar módulos do cliente e acessar de forma delegada.

### Meu escritório

- **Visão geral.** Exiba blocos autorizados de Certificado Digital, Licenças e Notas. Certificados trazem
  renovações/vencimentos com acesso ao dashboard. Licenças trazem totais e distribuição por sistema. Notas agrega
  clientes, projeção mensal, valores a receber e recebidos, mensalidades vencidas e a vencer em 30 dias. Os totais
  devem vir da mesma fonte dos módulos de origem.
- **Licenças.** Cards de ativas, a vencer, vencidas e quantidade de sistemas. Distribuição por sistema e situação.
  Exemplos no mock são Fiscal, Contábil, Folha e Gestão. Use o catálogo real e a janela de vencimento configurada
  para licenças.
- **Minhas comissões.** Abas Certificação e Clientes e licenças. Ambas filtram por status, forma e datas, com
  Filtrar, Limpar e paginação. Status visíveis incluem Pendente, Recebido/Pago e Estorno. O mock exibe Dinheiro e
  Safe2Pay como formas. Na certificação, mostre referência, comissionado, tipo, forma, valor, situação e datas de
  criação e pagamento. Na outra aba, mostre cliente, sistema, forma, valor, situação e datas. Use o motor do Interos
  e mantenha vínculo com a origem. Quando aplicável às regras já cadastradas no Interos, respeite produto, base de
  cálculo, teto, percentual e evento de aquisição, incluindo regras ligadas a uma mensalidade específica. Não
  presuma que todos os produtos comissionam.
- **Meus planos.** Liste somente os planos Notas liberados pelo vendedor ou por política comercial do escritório.
  Exiba preço ao cliente, custo por cliente e margem. CTA para vender leva a Meus Clientes e pode preservar a
  referência do plano. O acesso do contador é apresentado como gratuito e o cliente é o pagador após o teste grátis.
- **Assistente de IA.** Conversas por escritório, filtro de cliente e assunto, nova conversa, seletor de habilidade,
  saldo, estimativa de custo, pergunta e anexo. Categorias observadas: Fiscal, Simples Nacional, Reforma Tributária
  e DP. Sugestões incluem auditoria de SPED/XML, DIFAL e retenções, segregação do Simples/Fator R e IBS/CBS. O mock
  anuncia 1 crédito por pergunta em texto, 3 por análise de arquivo, +50 após contratação por indicação e +200 após
  emissão ou renovação concluída. Parametrize as regras, explicite o custo antes do envio e credite por evento
  confirmado uma única vez. Use saldo transacional, reserve recursos conforme a arquitetura existente e trate falhas
  sem débito em duplicidade. Sem saldo suficiente, bloqueie o envio. Isole anexos e conversas por vínculo.

### Certificado digital

- **Dashboard.** Períodos de 15/30/45/60/90 dias, com 30 como seleção inicial observada. Exiba taxa de renovação com
  contagens, pendentes, vencidos, próximos 30 dias, emissões do mês e alerta de clientes sem contato. Inclua
  urgência por faixas de vencimento, vencimentos em 12 meses, distribuição por certificadora, próximos vencimentos
  com link para a lista e emissões nos últimos seis meses. Defina uma data de referência consistente entre gráficos
  e lista. A demonstração exibiu divergências de datas e contagens entre telas.
- **Certificados digitais.** Cards Precisam renovar, Já vencidos e Vencem em até 30 dias. Aba inicial Validades e
  renovações, com busca, filtros de urgentes/todos e paginação. Exiba cliente, documento, protocolo, certificadora,
  validade e contatos. "Ver venda" refere-se ao protocolo. Renovação cria nova solicitação ligada à anterior e
  conserva o certificado original com a validade histórica. O botão Renovar estava desabilitado nos registros
  visitados.
- **Bird ID, Vendas e Agendamentos.** Bird ID lista protocolos associados ao produto gratuito, cliente, documento,
  produto, tipo, criação e ações. Vendas acompanha do pagamento à emissão com protocolo, cliente, documento,
  produto, vendedor, valor, situação e criação. Agendamentos acrescenta data/hora e atendente e oferece busca e
  filtro de situação. Opções observadas: Aguardando atendimento, Validado, Aprovado, Emitido, Concluído, Rejeitado,
  Revogado e Cancelado. Modele pagamento, agendamento e emissão como eventos relacionados, com status fornecidos
  pelo sistema responsável.
- **Vender certificado.** Modal com catálogo pago e gratuito. A vitrine paga tem busca, preço e custo mínimo
  (exemplos e-CNPJ A3, e-CPF A1 e e-CPF A3). A gratuita apresenta Bird ID PF. Na venda paga selecione cliente ou
  abra cadastro, informe valor e, se aplicáveis, voucher e cupom, e avance. Valide elegibilidade, piso e descontos
  no servidor conforme o catálogo e integração disponíveis. Gere protocolo por operação confirmada e registre a
  origem do parceiro. Use o serviço oficial de certificação para as etapas de checkout, agendamento e emissão
  efetivamente disponíveis. Preserve rastreio de transições, falhas e reenvios.
- **Clientes.** Carteira pesquisável por cliente, razão social, documento e celular, com coluna Bird ID e ações.
  Cards de clientes, indicações, negociações e licenças ativas. Inclua gráfico mensal de indicações e conversão por
  etapa: indicada → em negociação → licença ativa. Um cliente pode participar de certificação e Notas por vínculos
  distintos com o mesmo cadastro, sem duplicar o cadastro mestre.
- **Cadastro e importação.** Cadastro PF/PJ. No formulário PF, observe documento e nome do titular, e-mail,
  nascimento, telefone opcional, celular e endereço (CEP, cidade, bairro, rua, número, complemento opcional, UF e
  IBGE). Mapeie campos de PJ ao contrato real. Importação em Método → Arquivo → Revisão → Resultado. Opções:
  extrator Windows de metadados de certificados, preenchimento de modelo ou CSV já formatado. CSV com ponto e
  vírgula e até 5 MB, documento sem máscara, data DD/MM/AAAA, telefone com DDD de 10/11 dígitos e CEP de 8 dígitos.
  Mostre linhas inválidas, faltantes e duplicadas antes de gravar, com correção e resultado por linha. Disponibilize
  a opção de extrator apenas se existir um componente oficial disponível que exporte metadados sem acessar ou
  transmitir chaves privadas.

Antes de escrever regra de certificado, leia a seção 5. O ERP Intercert já tem essa jornada com regras aprovadas:
preço mínimo, voucher, cupom, Bird ID gratuito, renovação ligada à anterior e aviso de venda repetida. A decisão 1
da seção 6 define se o Interos integra, assume ou só encaminha.

### Notas

- **Meus Clientes.** Cadastro de empresa com nome, e-mail de login, senha provisória e confirmação no mock,
  mensalidade e descontos anual/bianual (15% e 20% como exemplos iniciais; use configuração comercial). Adote
  convite ou credencial inicial pelo fluxo de identidade existente. O valor mínimo vem do Notas, e a interface
  informa que o excedente é repassado via PIX. Modele "Em teste", "Ativo" e bloqueio após teste expirado sem plano
  pago. O bloqueio afeta o cliente e a sessão delegada sobre aquela empresa, não todo o portal do contador. Tabela
  com empresa, e-mail, mensalidade, margem, status e ações Módulos, Vender plano, Cobranças e Acessar. Cobranças
  leva a Vendas de Planos no mock; no Interos, mantenha a empresa em contexto ao navegar. O seletor demonstrativo de
  módulos mostrou nomes de empresas no lugar do catálogo; use o catálogo de módulos contratáveis do Notas.
- **Vender plano e Vendas de Planos.** Venda iniciada por empresa. O modal anuncia duas etapas. Na primeira,
  seleciona-se plano e "Vale até" em mês/ano, com janela exibida de 12 meses e valor fixo não editável. Documente a
  regra de validade final e a segunda etapa a partir do contrato real, pois a demo não avançou com as opções
  genéricas. Vendas de Planos lista cliente, plano, validade, valor, situação e ações, com atalho de volta para Meus
  Clientes. Pagamento confirmado ativa/prorroga conforme contrato; reenvio do evento não duplica venda, acesso ou
  comissão.
- **Acessar como cliente.** Implemente sessão delegada, curta e auditável somente se houver capacidade autorizada no
  Notas/Interos. Registre o ator original, cliente, início e fim. A tela identifica o contexto e permite voltar ao
  portal. Respeite vigência do plano, módulos contratados e permissões delegadas. Não use credenciais do cliente
  para se passar por ele.
- **Notas dos Clientes.** Consulta por cliente, período, status (Autorizada, Processando, Cancelada, Rejeitada) e
  tipo (NF-e/NFC-e). Exiba cliente, número, série, tipo, status, emissão e ações documentais permitidas pelo
  provedor. Limpar restaura o filtro padrão. Esta é uma visão da carteira fiscal, sem inferir emissão ou
  cancelamento pelo contador. Os dados vêm do Notas.
- **Download XMLs.** Seletor de cliente ou carteira autorizada. Agrupe por mês, mostre quantidade de notas e exporte
  ZIP com pasta por cliente. Busque XMLs no serviço de origem, use nomes seguros e informe indisponibilidades. Toda
  seleção, geração e recuperação aplica o mesmo filtro de carteira.
- **Configurar senha.** No mock, os controles aparecem desabilitados. A tela descreve senha atual, nova,
  confirmação, opção de indicar que já trocou no Notas e login automático. Use SSO ou fluxo oficial do provedor. Com
  integração habilitada, implemente a operação autorizada sem armazenar senha legível ou expô-la em logs. Na falta
  do contrato, ofereça o destino oficial de gestão da conta quando conhecido.

No catálogo do interos existe o produto Internotas (categoria notas), sem integração com serviço de notas nem com
provedor de pagamento. Tudo o que esta seção lê ou grava no Notas depende do contrato de API e das credenciais de
teste (decisões 9 e 10 da seção 6). Até lá, entregue a tela com a configuração pendente indicada, sem simular
sucesso.

### Financeiro dentro de Notas

- **Dashboard Financeiro.** Mostre total a receber, vencido, inadimplentes, total em uso e maiores devedores, mais
  clientes, projeção, a receber e recebido. O mock declara como regra de projeção: vencimento pela validade do
  acesso, ou data do cadastro para quem nunca pagou, e cada 30 dias de atraso conta uma fatura. Reproduza apenas
  como projeção onde compatível com teste grátis e cobrança real, com explicação na interface. Faturas emitidas e
  pagamentos confirmados prevalecem para conciliação. Resumo por mês com receita total, retido pela plataforma e
  comissão; tabela de margens (mensalidade, custo, margem, descontos e status); histórico (data, cliente, pago,
  plataforma, comissão e situação).
- **DRE dos Clientes.** Consolidado da carteira autorizada ou empresa específica. Período inicial/final e atalhos
  Este mês, Mês anterior, Trimestre e Ano. Exiba conta, valor e AV %, com imprimir/PDF no escopo autorizado. Valide
  a fonte, regime de apuração e base do percentual conforme as regras do Interos/Notas; trate denominador zero de
  forma explícita. "DRE deste cliente" abre a mesma tela já filtrada. O atalho DRE do Financeiro do Escritório
  apontava para a DRE dos clientes; rotule o destino com clareza e mantenha o escopo dos clientes separado das
  receitas e despesas do escritório.
- **Financeiro dos Clientes.** Somente leitura. Cliente, vencimento de/até, tipo receitas/despesas e situação em
  aberto/pagas/vencidas. Cards de receitas, despesas, resultado, em aberto e vencidos. Movimentações com descrição,
  vencimento, valor e status.
- **Financeiro do Escritório.** Receitas e despesas do mês, lucro previsto e saldo real. Busca de movimentações,
  calendário de vencimentos, lista com ações autorizadas e novo lançamento. Calendário oferece mês
  anterior/próximo/hoje, resumo de receitas/despesas/resultado e seleção do dia. Relatório estava desabilitado.
  Formulário contém descrição, tipo receita/despesa, valor, vencimento, forma de pagamento, documento, observações,
  baixa inicial, repetição e parcelas. Frequências: diária, semanal, quinzenal, mensal, bimestral, trimestral,
  semestral e anual; campo de 2 a 60 parcelas, vazio para lançamento único. Use as regras financeiras existentes
  para valor total x valor por parcela, baixas e mudanças no vencimento. Separe a previsão da movimentação
  efetivamente liquidada. Não use recebíveis de clientes como caixa do escritório.

As regras financeiras existentes ficam em src/server/finance, src/server/finance-registry e nas contas a pagar
(payables). Elas cuidam do financeiro da própria Intercert: reaproveite regra e componente, nunca os dados.

### Como atender o Notas sem documentação de terceiro

Não há documentação da API do Notas. O portal não depende dela: trate a fonte de notas como uma porta com
adaptadores.

- **Porta.** Uma interface única no servidor com as operações que as telas pedem: empresas, módulos, documentos
  fiscais, XML, DRE, lançamentos, acesso e senha. As telas só conhecem a porta.
- **Adaptador do ERP Intercert** [PROPOSTA], a confirmar na decisão 9. O contrato entre Interos e ERP já existe e
  tem cliente em src/server/erp. A documentação está no repositório do ERP: docs/interos/contrato-interos-erp-v1.md,
  docs/interos/torre-indicadores.md e docs/INTEGRATIONS/INTEROS/contrato-interos-erp-v2.md.
- **Adaptador de demonstração.** Só em desenvolvimento e teste, alimentado pelo seed. Nunca ligado em produção.
- **Outro provedor.** Se o Notas for um serviço de terceiro, ele entra como mais um adaptador quando o contrato
  existir. Até lá, a capacidade fica com a configuração pendente indicada.

| Tela | O que a API do ERP já entrega | O que falta |
| --- | --- | --- |
| Meus Clientes | Criar empresa com convite, consultar, listar, suspender e reativar em /api/interos/v1/empresas; cliente em api-provisionamento.ts | Situação "Em teste" e validade, que ficam no contrato e na cobrança do Interos |
| Módulos | Catálogo, licença, simulação e histórico em /api/interos/v2; cliente em api-licencas.ts | Limite por contrato e por delegação |
| Vender plano e Vendas de Planos | Nada a buscar: pacotes (product_packages), contratos e cobranças são do Interos, que envia a licença ao ERP | Venda iniciada pelo contador, com preço e custo do escritório |
| Dashboard Financeiro | Nada a buscar se a Intercert cobra a mensalidade: cobranças, margens e comissões são do Interos | Decisão 10 e recorte por escritório |
| DRE dos Clientes | DRE gerencial por competência, com grupos, em .../torre/financeiro | Função cliente no Interos: api-torre.ts hoje só chama resumo e adoção |
| Financeiro dos Clientes | Posição a receber e a pagar, vencidos e aging em .../torre/financeiro | Rota nova no ERP: lista paginada de lançamentos |
| Notas dos Clientes | Totais por modelo e situação em .../torre/fiscal | Rota nova no ERP: lista paginada de documentos fiscais |
| Download XMLs | O ERP já monta o pacote mensal de XML para o escritório vinculado | Rota nova no ERP: XML por documento e pacote por período |
| Configurar senha | Reenvio de convite em .../convites/reenviar | Troca de senha e login automático não existem na API |
| Acessar como cliente | No ERP, o escritório vinculado já lê a empresa em modo somente consulta | Sessão delegada a partir do portal |
| Financeiro do Escritório | O pacote "Escritório contábil" do ERP já inclui o financeiro do escritório | Decidir se o portal reaproveita esse financeiro ou cria o próprio |

Regras para o adaptador do ERP:

- O repositório do ERP é somente leitura para nós. Para cada rota nova, escreva a ficha do contrato em
  docs/portal-contador/contrato-erp-contabil.md, no formato das fichas de torre-indicadores.md: escopo, parâmetros,
  paginação, resposta e erros. Entregue a tela com a configuração pendente até o ERP publicar a rota.
- A API do ERP devolve dinheiro em centavos inteiros (valorCentavos). Converta na fronteira, como manda a seção 3.2.
- O ERP já tem o vínculo entre escritório e empresa com aceite das duas partes, por código de vínculo. Considere
  reaproveitar esse modelo na decisão 3.

### O que a leitura do mock ainda não cobriu

Antes de codar cada módulo, confira no mock o que está registrado acima e complete o que falta. Se o ambiente não
alcançar mock.intersuite.com.br, ou se o mock pedir login, me peça o acesso. Enquanto isso, siga com o que está aqui
e marque o que não pôde conferir como [NÃO CONFERIDO].

Como ler. Abra o mock num navegador de verdade; o Playwright já é dependência de desenvolvimento. A página inicial
só mostra "Verificando sessão" até o JavaScript rodar, então leitura de HTML puro não serve. Nunca grave credenciais
no repositório: use variáveis de ambiente só na execução.

O que completar:

- Entrada: login, recuperação de senha, escolha de perfil ou empresa, primeiro acesso.
- Cada perfil de usuário que o mock oferecer, porque o menu pode mudar.
- Todos os itens de menu e submenu, até o último nível, e os links do cabeçalho e do menu do usuário.
- Em cada tela: abas, filtros, busca, ordenação, paginação, colunas das tabelas, cards e indicadores, gráficos,
  botões e ações por linha.
- Todo formulário: rótulo, tipo, obrigatoriedade, máscara, opções, valor padrão e texto de ajuda de cada campo.
  Envie vazio e com dado inválido para registrar validações e mensagens.
- Todo modal, painel lateral, assistente em passos, confirmação e aviso.
- Estados: vazio, carregando, erro e sem permissão.
- Situações (badges) de cada entidade e as mudanças que a tela permite.
- Fluxos de ponta a ponta, passo a passo, com atenção ao que a leitura não confirmou: pagamentos, emissões,
  repasses, persistência das mutações e a segunda etapa da venda de plano.
- Exportações, downloads, impressões e envios de arquivo.
- Chamadas de rede e dados guardados no navegador que revelem o modelo de dados.
- Largura de computador (1440 px) e de celular (390 px).

Não confirme ação que pareça ter efeito fora do mock, como envio de e-mail, WhatsApp ou cobrança. Registre a tela e
pare antes do envio.

O que entregar em docs/portal-contador/:

- 01-inventario-mock.md: mapa de navegação em árvore; tabela de telas (id, rota, título, perfis, objetivo em uma
  frase); uma seção por tela com o que foi conferido e completado; entidades e listas de valores observadas;
  máquinas de estado; fluxos; defeitos e incoerências do mock; dúvidas.
- evidencias/: capturas em JPEG leve, nomeadas pelo id da tela e pelo estado.
- Um fecho de cobertura: quantas telas, formulários, modais e fluxos foram conferidos, e o que ficou de fora e por
  quê.

## 3. Contratos entre módulos e integridade

1. **Parceiro → carteira → operações.** Cliente mestre e vínculo de carteira alimentam seletores, certificados,
   notas, planos, financeiro, DRE, exportações e IA. Chaves externas devem incluir a origem e o contexto.
   Desvincular interrompe novos acessos e preserva registros históricos conforme política existente.
2. **Indicação → CRM → licença → comissão/créditos.** Use o funil existente e mantenha origem atribuível. A
   contratação confirmada atualiza o funil, a situação da licença e os benefícios configurados.
3. **Protocolo → venda/agendamento → emissão → validade → renovação.** Registre a relação entre protocolos e os
   eventos elegíveis para comissão e créditos. Não sobrescreva a emissão anterior.
4. **Plano liberado → venda → cobrança → pagamento → acesso e comissão.** Guarde o preço e o custo vigentes na
   venda, identificadores externos e status conciliável. Trate estorno e cancelamento por eventos próprios.
5. **Notas e lançamentos de clientes → consulta/XML e DRE.** As fontes de dados são a fiscal e a financeira
   autorizadas. O caixa interno do escritório tem origem própria e permissões próprias.
6. **Consulta e falhas.** Paginação, filtros coerentes, estados vazio/carregando/erro e data/BRL em pt-BR. Valores
   em centavos ou decimal fixo. Use chaves idempotentes por evento, validação de versão/transação nas mudanças
   concorrentes e trilha de auditoria com ator, contexto, ação, recurso e hora. Use auditoria e observabilidade
   existentes sem gravar segredos.

### 3.1 O que o repositório já oferece para cada contrato

| Contrato | Já existe no interos | Falta |
| --- | --- | --- |
| 1. Carteira | Cadastro de clientes com documento e responsáveis (clients), Cliente 360 | Cadastro do escritório; vínculos entre escritório e cliente e entre usuário e escritório |
| 2. Indicação | Leads e oportunidades; a origem do lead é origin, chave de lead_sources, com canais "contador", "parceiro" e "indicação" | A origem não diz qual escritório indicou: falta a atribuição ao parceiro no lead, na oportunidade e no cliente |
| 3. Certificado | Só o tipo de produto "certificado"; a jornada inteira está no ERP (seção 5) | Decisão 1 da seção 6 |
| 4. Plano e comissão | Motor de comissões com idempotência por sourceKey, gatilho na N-ésima mensalidade paga e estorno com motivo; títulos em payables com fornecedores (suppliers); cobranças (billing); eventos de pagamento sem duplicar (payment_events) | O comissionado hoje é usuário interno (Commission.userId): falta o comissionado externo; falta o provedor de pagamento e de repasse do Notas |
| 5. Notas e DRE | Nenhuma integração com serviço de notas | Contrato de API (decisão 9) |
| 6. Consulta e falhas | emitEvent para auditoria e linha do tempo, nextNumber para numeração transacional, runTransaction do docdb, failAction nas actions | Nada novo: é seguir o que existe |

### 3.2 Convenções do repositório que valem para o portal

- **Banco.** Coleção nova entra em COLLECTIONS e numa migration com `select interos.create_doc_table('<nome>');`,
  aplicada antes do deploy. O schema interos nunca é exposto a anon nem a authenticated.
- **Dados só no servidor** (src/server/db.ts e src/server/docdb.ts). O Supabase no navegador serve só para
  autenticar. Não há política por usuário no banco: o recorte por escritório é feito nas consultas do servidor.
- **Autorização.** Página chama requireScreen; Server Action chama requirePermission e trata erro com failAction;
  API chama requireApiPermission. Toda tela, seção e ação nova entra no catálogo src/domain/permissions.
- **Eventos.** Toda mutação relevante emite evento com emitEvent. Tipos novos entram em EVENT_TYPES.
- **Datas e dinheiro.** Datas em ISO 8601. Dinheiro no portal segue o repositório: número em reais com duas casas,
  arredondado com roundCents (src/domain/finance-registry.ts) e exibido com formatCurrency. Esse é o decimal fixo
  que o item 6 acima pede. Centavos inteiros aparecem só na fronteira: a API do ERP devolve valorCentavos e
  provedores de pagamento costumam usar centavos. Converta ao entrar e ao sair, e nunca guarde as duas formas na
  mesma coleção.
- **Tarefas agendadas.** Os agendadores existentes são /api/cron/sweep e /api/cron/central.
- **Arquivos.** Use src/server/files (stored_files) e o padrão das rotas de download em src/app/api.

## 4. Ordem de entrega e aceite

1. Inventário do repositório e integração do módulo pai, layout, convites, carteira e isolamento.
2. Telas e dados por módulos, começando por clientes e visão geral. Acrescente certificação, licenças e catálogo.
   Depois conecte Notas, financeiro, comissões, exportações e IA.
3. Validação com dois escritórios e carteiras distintas. Prove isolamento de menus, URL direta, APIs, listas,
   agregações, documentos e conversas. Verifique habilitação por escritório, permissões por função, efeito de
   revogação e independência dos módulos contratados pela empresa final.
4. Valide ponta a ponta em ambiente de teste: importação com linhas válidas/inválidas/duplicadas; indicação até
   licença; venda/renovação sem duplicação; venda de plano e expiração do teste; troca de empresa em DRE e XML;
   recorrência e baixa contábil no escopo correto; reenvio de evento externo e saldo de IA insuficiente.
5. Entregue implementação, migrações versionadas quando necessárias, testes executados e uma matriz "tela do mock →
   rota no Interos → módulo → fonte de dados → status". Liste integrações, fórmulas ou ações ainda dependentes de
   contrato, credencial ou confirmação operacional. Preserve a navegação interna e os dados existentes.

### 4.1 Aceite adicional

O trabalho só está pronto quando estes pontos também passam:

- **Parada na etapa 1.** Depois do inventário e antes de escrever a fundação, você me apresentou o inventário, a
  matriz de reúso, o mapa de módulos e as dúvidas, e eu aprovei.
- **Isolamento de rotas.** Um teste percorre todas as telas, ações e APIs do catálogo interno com um usuário do
  portal e confere a negação. A lista sai do catálogo, para não ficar desatualizada.
- **Isolamento entre escritórios.** O escritório A não lista, não abre por id, não busca, não exporta e não altera
  nada do escritório B.
- **Vínculo.** Cliente sem vínculo ativo não aparece; categoria de dado não autorizada não sai do servidor.
- **Rota de retorno.** Para o contador, destino fora do portal é descartado no login e no retorno do OAuth.
- **Funções.** O usuário de consulta não executa mutação, nem chamando a action ou a API diretamente.
- **Cobertura.** npm run check:access cobre o grupo de rotas do portal em modo estrito.
- **Banco.** Toda coleção nova entra em COLLECTIONS e numa migration.
- **Demonstração.** O seed cria dois escritórios, usuários nas três funções, vínculos e dados de cada módulo, para
  eu navegar.
- **Interface.** Estados vazio, carregando e erro; uso no celular; textos em português.
- **Documentação.** Seção "Portal do Contador" em docs/arquitetura.md, com as decisões e o porquê.
- **PRs pequenos.** Documentos primeiro, fundação depois, um módulo por PR.

## 5. O que já existe: não duplicar

Antes de implementar, cruze cada função da seção 2 com o que o Interos e o ERP Intercert já fazem.

| Onde | O que já existe | Onde olhar |
| --- | --- | --- |
| Interos | Clientes e Cliente 360 | coleção clients, src/server/clients |
| Interos | Produtos do cliente, contratos com vigência e licenças do ERP | client_products, contracts (endDate, autoRenew), erp_links, erp_licenses |
| Interos | Catálogo, módulos e pacotes comerciais | products, product_modules, product_packages, docs/central-de-produtos.md |
| Interos | Motor de comissões, hoje por vendedor interno | src/server/commissions |
| Interos | Leads com canal "contador", "parceiro" e "indicação" | src/domain/types.ts, módulo Marketing |
| Interos | Portal do Cliente por token, bom modelo de projeção segura | src/server/portal (buildPortalContent) |
| Interos | Contratos, cobranças, contas a pagar, cadastros financeiros, chamados e base de conhecimento | módulos Financeiro e Suporte |
| Interos | Agentes de IA internos e provedor de LLM, sem saldo nem créditos | src/server/ai |
| Interos | Internotas só como produto do catálogo | scripts/seed/catalog.ts |
| ERP Intercert | Escritório contábil: carteira, clientes, grupos, entregas, certificados e equipe | rotas /contabil/*, docs/regras-assumidas.md §21 e §22 |
| ERP Intercert | Rede de certificação: vendas, clientes, vouchers, cupons, renovações, preços em cascata e financeiro por camada | rotas /rede/*, docs/regras-assumidas.md §43, §45 e §46 |
| ERP Intercert | API para o Interos: empresas, licenças e Torre de Controle com fiscal, financeiro e DRE | rotas /api/interos/v1 e /api/interos/v2; docs/interos/ no repositório do ERP |

O ERP fica no repositório martinsphilippes/Intercerterp, somente leitura para nós. O guia
docs/referencia/Intercert_ERP_Tela_67_Certificados_Digitais_Comentada.pdf de lá descreve a jornada de certificados do
Portal do Contador.

Pistas do ERP, a conferir contra a seção 2. A documentação do ERP registra o InterSuite como referência de: nova
venda; vendas pendentes, em validação e emitidas; BirdID gratuito; pacotes de vouchers; cupons; renovações por
consultor. Registra também defeitos a não repetir: valores multiplicados por 100 na tela, saldo de voucher "N/D",
datas sem formatação, falta de aviso de venda repetida e falta da situação vencido ou perdido. O protótipo do Portal
do Contador de lá tinha no menu Clientes e licenças, Minhas comissões e Análise e BPO.

Comece já na etapa 1 a matriz pedida no item 5 da seção 4, em docs/portal-contador/02-matriz-mock-x-existente.md.
Acrescente a ela, para cada função do mock: onde já existe (Interos, ERP ou nenhum), a decisão proposta (reutilizar,
complementar, integrar por API ou implementar) e de onde vem a regra de negócio. Mantenha a matriz atualizada até a
entrega.

## 6. Decisões a confirmar comigo antes da fundação

Responda cada uma com o que o repositório e o mock mostrarem. O que eles não responderem, pergunte na parada da
etapa 1.

1. **Certificados e rede.** O ERP já tem as regras aprovadas. São três caminhos: (a) o Interos consome o ERP por API
   (src/server/erp/*); (b) o Interos assume as regras e o ERP deixa de tê-las; (c) o portal só leva o contador até o
   ERP. Qual vale?
2. **Quem entra no portal.** Só escritórios contábeis ou também Master, Regional e Revenda da rede de certificação?
3. **Vínculo entre contador e cliente.** Como nasce (indicação, cadastro pela Intercert, convite), quem aprova e o
   que cada vínculo autoriza ver: financeiro, fiscal, folha, certificados. Precisa de aceite do cliente final?
4. **Comissão do contador.** Usa o motor atual, feito para vendedor interno, ou regra própria de parceiro? Como vira
   pagamento?
5. **Endereço e marca.** /portal-contador no mesmo domínio ou subdomínio próprio? Marca Interos, Intercert ou do
   portal?
6. **Integrações reais.** Cobrança, emissão e validação de certificados, WhatsApp e e-mail: o que existe hoje e o
   que fica como registro manual identificado?
7. **Dados do InterSuite.** Há dado real a migrar ou só demonstração?
8. **Segundo fator.** O contador entra só com e-mail e senha ou precisa de autenticação em duas etapas?
9. **Notas.** Não há documentação de API de terceiro. A proposta é o ERP Intercert atender o Notas pelo contrato que
   já existe, com as rotas novas listadas em "Como atender o Notas sem documentação de terceiro". Confirme comigo:
   o "Notas" do mock passa a ser o ERP Intercert, continua sendo o Internotas do catálogo ou é outro serviço? Se for
   de terceiro, onde estão o contrato de API (clientes, planos, módulos contratáveis, notas, XML, DRE, lançamentos,
   sessão delegada, senha ou SSO) e as credenciais de teste?
10. **Pagamento e repasse.** Qual provedor (o mock mostra Safe2Pay e PIX), quem recebe a mensalidade, como o
    excedente chega ao escritório e como se valida o recebedor da "Minha Chave PIX"?
11. **Assistente de IA.** Quem paga os créditos, os valores anunciados (1, 3, +50 e +200) valem em produção, e qual
    provedor e modelo usar?
12. **Extrator Windows.** Existe componente oficial que exporta metadados de certificados sem tocar em chave
    privada?
13. **Prioridade.** Em que ordem de negócio os submódulos devem entrar, já que Notas e certificados dependem de
    integração externa?

## 7. Especificação por módulo

Antes de codar cada submódulo, registre a especificação dele em docs/portal-contador/03-especificacao.md, sempre
nesta ordem. Seja curto; o que não se aplicar, diga que não se aplica.

1. Problema
2. Objetivo
3. Requisitos funcionais
4. Regras de negócio
5. Casos especiais
6. Fluxo do usuário
7. Papéis e permissões
8. Estrutura do banco de dados
9. APIs e integrações
10. Automações
11. Relatórios
12. Dashboards
13. Indicadores
14. Auditoria
15. Segurança
16. Melhorias futuras

Inclua também:

- A lista de submódulos proposta: chave, nome, telas, dependências entre submódulos e se nasce ligado ou desligado.
- Para cada submódulo, em relação ao mock: o que dá para automatizar, que cliques dá para cortar, que erros do
  usuário dá para prevenir, que avisos automáticos fazem sentido e onde IA ajuda de verdade.
- A lista de [DÚVIDA] e as decisões da seção 6.
