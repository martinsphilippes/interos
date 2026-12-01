# Portal do Contador — Inventário do mock InterSuite

Leitura do mock https://mock.intersuite.com.br/ (título "Intercert Demo") pedida na spec §2, "O que a leitura do mock
ainda não cobriu". Consolida seis relatórios de leitura (M1 a M6, rascunhos de trabalho não versionados) e as capturas
de [`evidencias/`](evidencias/). Requisitos, decisões e dúvidas de negócio ficam em `00`, `02` e `03`; aqui fica só o
que o mock mostra. Cobre o menu do contador, "Minha Chave PIX", a área "Acessando como", a entrada, a moldura e as
áreas fora do menu.

## 0. Como a leitura foi feita

- **Navegador real.** Chromium pelo Playwright, em 29/11/2026 (relógio em UTC), locale pt-BR, 1440x900 (computador) e
  390x844 (celular), contexto limpo a cada execução e tour fechado antes de capturar. HTML puro não serve: até o
  JavaScript rodar, a página mostra "Verificando sessão" e depois "Carregando Tema".
- **Quem leu o quê.** M1: entrada, moldura, tour, perfil, estados globais e áreas fora do menu abertas pela URL. M2:
  Meu escritório. M3: Certificado digital. M4: Meus Clientes, Vendas de Planos, Notas dos Clientes e "Acessando como".
  M5: Financeiro, Minha Chave PIX, Download XMLs e Configurar senha. M6: análise estática do JavaScript que o mock
  entrega ao navegador (rotas, usuário e permissões, listas, validações, regras, provedores), sem executar o material
  baixado; o Playwright só listou scripts e chamadas de cada rota, com as ações de escrita abortadas.
- **Modo demonstração.** O código liga `DEMO_MODE` e fixa um usuário: "Demo Contador", rótulo "Contador", com `is_adm`
  e `accountant` verdadeiros e grupo "Administradores" de nível 1 sem permissões. `is_adm` ignora permissões e apps,
  então o bloqueio por perfil nunca aparece na tela. A sessão fica no `localStorage` e renasce sempre: apagar o
  armazenamento e recarregar a recria idêntica, e gravar `accountant` ou `is_adm` falso antes da carga volta a
  verdadeiro. "Sair" não limpa o navegador. Há um perfil só; não há escolha de perfil nem de empresa.
- **Servidor do mock.** Devolve dados fixos ou o envelope vazio `{"success":true,"data":[],"pagination":{…,
  "per_page":20,"total":0},"message":"OK"}`, inclusive nas gravações; ignora quase todo parâmetro (busca, filtro,
  período, cliente, id de detalhe); várias respostas chegam num formato diferente do que a tela lê (7.4). Nenhuma
  mutação persistiu. O login real recusa o domínio do mock (3.21).
- **Marcadores.** Sem marcador: visto na tela. [CÓDIGO]: lido no JavaScript do mock, não visto. [SIMULADO]: estado
  provocado no navegador de teste, sem nada ir ao servidor nessa chamada: resposta interceptada (atraso, falha de
  rede, `success:false`, status 403 ou dados fictícios evidentes), o arquivo que define o usuário de demonstração
  servido com `accountant` ou `is_adm` falso, ou `listApps` respondido com apps fictícios. [DIVERGE]: o mock difere da
  spec. [NÃO CONFERIDO]: não visto, com o motivo. [DÚVIDA]: pergunta aberta, numerada na seção 8. [PROPOSTA]: sugestão.
- **Shell genérico só por simulação.** A moldura dos usuários que não são contador (trilho de apps, sino, menu com
  Perfil e Ver tutorial, tour de 7 passos, "Ajuda e tutorial") só apareceu com o usuário de demonstração interceptado.
  Uma leitura anterior que parecia mostrá-la era o próprio shell do contador (o M1 corrigiu).
- **Limites de ação.** Nada com efeito fora do mock foi confirmado: pagamento (PIX, boleto, cartão, link), confirmação
  de venda, nova cobrança, pedido de protocolo, emissão, download e instalação de certificado, login no Bird ID, posse
  de e-mail, aceite de termos, senha de emissão, agendamento, contatos por telefone ou WhatsApp, link de indicação,
  download do extrator `.exe`, vídeos de ajuda, troca de senha (do Notas e do perfil), subconta Safe2Pay (inclusive a
  caixa de consentimento do perfil), emissão de NF-e ou NFC-e, envio de certificado A1, dados fiscais e produto da
  área do cliente, geração de chave de API e criação de gateway, grupo, skill, plano ou venda nas áreas internas. O
  M3 manteve no navegador uma trava que abortava `/confirm`, `/new-charge`, `/requestProtocol`, `/soluti/*` e as
  ações de Bird ID, emissão, download, posse de e-mail e anexos; ela disparou uma vez (venda com voucher), e o estado
  seguinte está marcado [SIMULADO].
- **Mutações feitas**, com dados fictícios (textos "Teste Inventario", e-mails `@example.invalid`, CPFs gerados por
  algoritmo): 3 mensagens e 1 exclusão no assistente; 2 vendas pagas e 3 gratuitas de certificado; 1 cliente PF;
  1 importação de 2 linhas; 1 empresa no Notas; 2 gravações de módulos; 6 lançamentos e 1 baixa, 1 edição e 1
  exclusão em ids inexistentes; 2 pedidos de ZIP; 1 login com credencial fictícia (recusado); 1 plano do Notas vazio
  (recusado com 422). Nenhuma persistiu.
- **Artefatos do navegador de teste.** A interface do Chromium estava em inglês: os balões nativos de validação
  ("Please fill out this field.") e o formato `mm/dd/yyyy` dos campos de data nas capturas são do navegador. Os
  acentos trocados nos registros brutos de rede ("ARAÃšJO") vêm da leitura do `text/x-component` sem charset; a tela
  mostra certo, então não entram como defeito (o M4 os listou como defeito; os demais relatórios, como artefato).
- **Dados.** Números de cards, preços, protocolos e datas são exemplo observado, nunca regra. Nomes de pessoas e de
  empresas da demonstração não são reproduzidos.
- **Capturas.** JPEG leve, `<id-da-tela>--<estado>.jpg`; `-390` é celular; `simulado` no nome indica estado provocado.

## 1. Mapa de navegação

Ordem do menu conforme o M1, o M5 e a
[captura do calendário](evidencias/contador-notas-financeiro-escritorio--calendario-com-dados-simulado.jpg).

```text
Entrada (pública)
├── /login ........................... aba "Intercert Demo | Login", título "Email e senha para logar!"
│   ├── ?expired=true[&reason=token_invalid|auth_failed|error] → aviso "Faça o login para continuar."
│   ├── ?unauthorized=true → aviso "Você não tem permissão para acessar esta página."
│   ├── ?callbackUrl=<caminho> → destino depois do login [CÓDIGO]
│   └── "Esqueceu a senha?" → /auth/forgot-password: 404 (/forgot-password, pública no código, também 404)
└── rota inexistente ................. página 404 com "Voltar para a Home" (→ /)
Shell do contador (user.accountant verdadeiro)
├── / ................................ boas-vindas e tour (1ª visita ou /?tutorial=1) | saudação, Mensagem do dia
│                                      e Agenda (demais visitas)
├── Cabeçalho ........................ logo "InterSuite" (→ /accountant) · trilha "Parceiros / Portal do Contador"
│                                      (texto, sem links) · botão "DC · Demo Contador · Contador" → menu: Sair
├── Menu lateral "Menu do portal do contador" (três grupos recolhíveis)
│   ├── MEU ESCRITÓRIO (sempre visível)
│   │   ├── Visão geral .............. /accountant/overview
│   │   ├── Licenças ................. /accountant/licenses
│   │   ├── Minhas comissões ......... /accountant/commissions (abas Certificação · Clientes e licenças)
│   │   ├── Meus planos .............. /accountant/plans
│   │   └── Assistente de IA ......... /accountant/ai-assistant (modal Ganhar créditos)
│   ├── CERTIFICADO DIGITAL (app certificate)
│   │   ├── Dashboard ................ /accountant/certificates/dashboard
│   │   ├── Certificados digitais .... /accountant, destino do logo (abas Bird ID · Vendas · Validades e renovações ·
│   │   │                                Agendamentos; modal Vender certificado)
│   │   └── Clientes ................. /accountant/clients
│   │       └── Importar clientes .... /accountant/clients/import (link na tela)
│   └── NOTAS (app notas)
│       ├── Meus Clientes ............ /accountant/notas/clients (modais Módulos e Vender plano)
│       │   ├── ação Cobranças ....... → /accountant/notas/plan-sales
│       │   └── ação Acessar ......... → área "Acessando como", /accountant/notas/client e subrotas: Dashboard do
│       │                                cliente · /nfe · /nfce · Histórico da nota /invoices · /products · /dre ·
│       │                                /xml · Configurações /settings
│       ├── Notas dos Clientes ....... /accountant/notas/invoices
│       ├── Vendas de Planos ......... /accountant/notas/plan-sales
│       ├── FINANCEIRO (subtítulo fixo)
│       │   ├── Dashboard Financeiro . /accountant/notas/financial
│       │   ├── DRE dos Clientes ..... /accountant/notas/financial/dre[?client=<id>]
│       │   ├── Financeiro dos Clientes /accountant/notas/financial/clients
│       │   ├── Financeiro do Escritório /accountant/notas/financial/office
│       │   └── Minha Chave PIX ...... botão desabilitado ("Em breve"); a rota /accountant/notas/financial/pix abre
│       ├── RELATÓRIOS (subtítulo fixo)
│       │   └── Download XMLs ........ /accountant/notas/reports/xml
│       └── CONFIGURAÇÕES (subtítulo fixo)
│           └── Configurar senha ..... /accountant/notas/settings/password
└── Fora do menu, no mesmo shell ..... /profile "Meu Perfil" (?tab= perfil, informacoes, aplicativos, produtos,
                                       carteira, menu; sem link na interface) e as áreas internas abaixo
```

- **O que o cabeçalho não tem.** Busca, sino, botão de apps, ajuda e seletor de escritório. Abaixo de 768 px a trilha
  some; abaixo de 640 px, o nome e o rótulo do usuário. Na área "Acessando como" a trilha ganha "/ {empresa}" e
  aparecem a faixa âmbar e o menu verde (3.20).
- **Menu lateral.** Fixo, 256 px (288 px a partir de 1280 px), azul-marinho, rolagem própria. Cada grupo tem o botão
  no título (`aria-expanded`, `aria-controls` `nav-office`, `nav-certificate`, `nav-notes`, seta que gira); os
  subtítulos não recolhem; o grupo recolhido fica `aria-hidden` e `inert`; o estado vai para `localStorage`
  `isv2-accountant-nav-collapsed` (ex.: `["office","notes"]`) e vale depois de navegar e recarregar. Item ativo com
  `aria-current="page"` só no caminho exato: em `/profile`, `/settings/*`, `/accountant/clients/import` e
  `/accountant/notas/client/*` nenhum fica ativo.
- **Visibilidade e guarda.** Os grupos acendem pelos apps do usuário [CÓDIGO; SIMULADO com `is_adm` falso]: sem
  apps, só Meu escritório (5 itens); com `certificate`, 8; com `certificate` e `notas`, 18. "Meus planos" só aparece
  para administrador ou para quem tem plano do Notas liberado (`show`) [CÓDIGO]. As 9 rotas de Notas com link no menu
  passam pela guarda "plano Notas" (4.1); sem o app, a tela mostra "App Notas — O app Notas ainda não foi liberado
  para a sua conta. Veja os planos atrelados a você em Meus planos." [SIMULADO]. As demais rotas `/accountant/*` não
  têm guarda: sem o app `certificate`, o Dashboard de certificados abre completo, e com `accountant` falso
  `/accountant/overview` abre no shell genérico [SIMULADO]. A rota de Minha Chave PIX também não tem guarda.
- **Shell genérico** (user.accountant falso) [SIMULADO e CÓDIGO]: cabeçalho "InterSuite Home" com botão "APPs" (só no
  menu clássico), sino e menu Perfil, "Ver tutorial" e Sair; trilho "Menu principal" com um ícone por app e painel "Menu
  de {app}", ou "Menu clássico"; botões flutuantes "Ajuda e tutorial", "Voltar ao topo" e "Anotações" (só na agenda).
  Nada disso existe no shell do contador; detalhes em 3.21.

**Fora do menu do contador.** O perfil muda o layout (flag `accountant`) e o que o menu mostra, não a URL: não há
prefixo por perfil. Fora de `/` e `/accountant/*`, as rotas abrem no shell do contador, guardadas só pelo
`PermissionProvider` (4.1), e o usuário de demonstração passa porque é administrador; `/notas/*` não tem permissão
declarada. Situação de cada rota (M6 e M1; abre, salvo indicação; QUEBRA = "Application error"):

```text
/certificate ...... Home "Dashboard de Vendas" (abre com "❌ Erro ao carregar dashboard")
  Vendas .......... /sales [certificateSales.get_all] · /sales/new [certificateSales.create] · /sales/[uuid] ·
                    /sales/completed · /sales/checkout-card (sem venda em contexto termina em about:blank) ·
                    /sales/dashboard QUEBRA
  BirdID Trial .... /sales/free · /sales/free/new [certificateFreeSales.create] · /sales/free/[uuid] ·
                    /sales/free/completed
  Renovações ...... /renewals · /renewals/dashboard ("Erro interno ao buscar dados do dashboard de renovações.")
  Clientes ........ /persons · /persons/new [persons.create] · /persons/edit/[uuid] · /persons/detail/[uuid] ·
                    /persons/import e subrotas (prepare/automatic, prepare/manual, prepare/ready, upload,
                    review/[id], process/[id])
  Vouchers ........ /vouchers [certificateVouchers.packages.get_all] · /vouchers/new [….packages.create] ·
                    /vouchers/buy [….purchases.purchase] · /vouchers/purchases [….purchases.my_purchases];
                    detalhes de compra, pacote e voucher QUEBRAM com id fictício
  Cupons .......... /coupons · /coupons/[uuid] 404 · /coupons/permissions
  Produtos ........ /products [certificateProducts.get_all] · /userProducts [certificateUserProducts.get_all] ·
                    /products/free [certificateFreeProducts.get_all]
  Usuários ........ /users · /users/new [user.create] · /users/edit/[uuid] · /users/detail/[uuid] · /users/tree
                    (preso em "Carregando a árvore de usuários…")
  Agenda .......... /schedule · /schedule/dashboard QUEBRA · /schedule/settings · /schedule/alerts ("Acesso
                    Restrito" até para o administrador) · /schedule/units · /schedule/new-attendant · /schedule/[uuid]
/wallet ........... /wallet QUEBRA · /commissions · /commissions/[uuid] QUEBRA · /payments [wallet.release_payment] ·
                    /sales/report e /sales [wallet.sales] QUEBRAM · /sales/[uuid] QUEBRA · /repasses
                    [wallet.repasses] QUEBRA · /repasses/detail QUEBRA · /account · /settings [wallet.commission_config]
/settings ......... /settings → /tenant [settings.get_all] · /groups [group.get_all] · /groups/[uuid]/edit ·
                    /payments/gateways · /payments/gateways/edit/[uuid] · /ai-skills [settings.get_all] · /api-keys
                    (preso no carregamento) · /api-keys/new
/notas (interno) .. /notas QUEBRA (só redireciona) · /plans (só administrador) · /user-plans e /sales (exigem plano
                    do Notas)
/gestao ........... /gestao (Minha carteira de empresas, Raio X) · /gestao/new
/erp .............. 13 telas de protótipo com dados fixos (início, clientes, fiscal, financeiro, escritório); ações
                    com alert("… (Simulação)")
/loan ............. apresentação de empréstimos, citada só no tutorial
```

- **404 conferidos.** Entrada e navegação (M1, 28): `/auth/login`, `/signin`, `/forgot-password`, `/recuperar-senha`,
  `/register`, `/logout`, `/perfil`, `/admin`, `/partner`, `/seller`, `/client`, `/apps`, `/home`, `/dashboard`,
  `/primeiro-acesso`, `/accountant/rota-que-nao-existe`, `/auth/forgot-password`, `/reset-password`,
  `/auth/reset-password`, `/first-access`, `/activate`, `/ativar-conta`, `/verify-email`, `/select-profile`,
  `/select-company`, `/choose`, `/onboarding`, `/signup`. Criação por URL (M1): `/settings/groups/new` e
  `/settings/payments/gateways/new` (a criação é por modal). PIX (M5): `/accountant/notas/pix` e
  `/accountant/notas/settings/pix`. Links mortos (M6): `/certificate/coupons/[uuid]` e os herdados do ERP
  (`/certificate/clients/new/{uuid}`, `/invoices/nfe…`, `/invoices/xml…`, `/financials/accounts…`, `/reports/…`,
  `/shipping/manifests/new`).
- **Não abertas:** `/users/{id}`, `/payments/{id}` e `/details/{id}`, destinos de notificação [CÓDIGO].
- O conteúdo das áreas internas está em 3.22.

## 2. Tabela de telas

Todas foram vistas com o único perfil do mock (seção 0). "Perfis" diz quem veria a tela segundo o código.

| id | Rota no mock | Título exibido | Perfis [CÓDIGO] | Objetivo |
| --- | --- | --- | --- | --- |
| contador-escritorio-overview | `/accountant/overview` | Visão geral | contador; blocos de certificado e Notas só com o app | Resumir certificados, licenças e Notas, com atalho para a tela de origem |
| contador-escritorio-licencas | `/accountant/licenses` | Licenças | contador | Contar as licenças dos clientes ativas, a vencer e vencidas, por sistema |
| contador-escritorio-comissoes | `/accountant/commissions` | Minhas comissões | contador | Listar, só para leitura, as comissões por origem, com situação e datas |
| contador-escritorio-planos | `/accountant/plans` | Meus planos | administrador ou quem tem plano liberado | Mostrar os planos do Notas liberados, com preço, custo e margem, e levar à venda |
| contador-escritorio-ia | `/accountant/ai-assistant` | Assistente de IA | contador | Conversar com um assistente fiscal, com ou sem anexo, pagando em créditos |
| contador-certificados-dashboard | `/accountant/certificates/dashboard` | Dashboard | menu: app `certificate`; rota sem guarda | Mostrar os certificados a renovar, a taxa de renovação e as emissões |
| contador-certificados-operacao | `/accountant` | Certificados digitais | idem | Acompanhar validades, vendas, Bird ID e agendamentos e vender certificado |
| contador-certificados-clientes | `/accountant/clients` | Clientes | idem | Manter a carteira de clientes de certificação e ver as indicações |
| contador-certificados-clientes-importacao | `/accountant/clients/import` | Importar clientes | idem | Cadastrar vários clientes de um CSV, com revisão antes de gravar |
| contador-notas-clientes | `/accountant/notas/clients` | Painel do Contador (menu: Meus Clientes) | app `notas` e plano Notas | Cadastrar empresas no Notas e abrir módulos, venda de plano, cobranças e acesso |
| contador-notas-documentos | `/accountant/notas/invoices` | Notas Fiscais dos Clientes (menu: Notas dos Clientes) | idem | Consultar as notas da carteira e baixar PDF e XML de cada uma |
| contador-notas-vendas | `/accountant/notas/plan-sales` | Vendas de Planos | idem | Acompanhar as vendas de plano, da confirmação ao pagamento e à liberação |
| contador-notas-financeiro-dashboard | `/accountant/notas/financial` | Dashboard Financeiro | idem | Ver o que a carteira deve, a margem por cliente e as comissões do mês |
| contador-notas-financeiro-dre | `/accountant/notas/financial/dre` | DRE - Demonstrativo de Resultado (menu: DRE dos Clientes) | idem | Gerar a DRE consolidada ou de um cliente, por período, e imprimir |
| contador-notas-financeiro-clientes | `/accountant/notas/financial/clients` | Financeiro dos Clientes | idem | Consultar, sem editar, receitas, despesas e pendências de um cliente |
| contador-notas-financeiro-escritorio | `/accountant/notas/financial/office` | Financeiro do Escritório | idem | Lançar e acompanhar as receitas e despesas do próprio escritório |
| contador-notas-financeiro-pix | `/accountant/notas/financial/pix` (sem link no menu) | Subconta Safe2Pay e Dados de Recebimento (menu: Minha Chave PIX) | nenhuma guarda | Informar conta, chave PIX e dados da empresa para receber comissões por split |
| contador-notas-relatorios-xml | `/accountant/notas/reports/xml` | Download de XMLs (menu: Download XMLs) | app `notas` e plano Notas | Baixar, por mês, o ZIP de XMLs da carteira ou de um cliente |
| contador-notas-config-senha | `/accountant/notas/settings/password` | Configurar senha | idem | Trocar a senha do Notas ou informar a já trocada, para o login automático |
| shell-notas-acesso-cliente | `/accountant/notas/client` e 7 subrotas | faixa "Acessando como {empresa}"; h1 por subrota | contador, com empresa em contexto | Operar o Notas de uma empresa da carteira sem sair do portal |
| shell-home | `/` | "Bem-vindo ao InterSuite, Demo!" ou "{Bom dia, Boa tarde, Boa noite}, Demo!" | todos | Boas-vindas, tour e ponto de partida com a agenda do dia |
| shell-tour | `/` (modal) | "Bem-vindo ao InterSuite" … "Tudo pronto!" | todos | Apresentar a moldura: 3 passos no contador, 7 no genérico |
| shell-login | `/login` | Email e senha para logar! | público | Autenticar |
| shell-404 | rota inexistente | 404 | todos | Avisar página não encontrada (inclusive "Esqueceu a senha?") |
| shell-carregando | qualquer | Verificando sessão | todos | Carregamento inicial |
| shell-menu-usuario | cabeçalho | — | contador e genérico | Sair (contador); Perfil, Ver tutorial e Sair (genérico) |
| shell-sidebar | todas | Menu do portal do contador | contador | Navegar por grupos recolhíveis |
| shell-perfil | `/profile?tab=…` | Meu Perfil | todos; sem link no contador | Dados pessoais, usuário, apps, produtos, Safe2Pay e layout do menu |
| shell-sem-permissao | várias | Acesso Restrito | todos | Negar acesso |
| shell-nao-contador | `/` e apps | shell genérico | usuário interno [SIMULADO] | Usar os apps do InterSuite |
| shell-configuracoes | `/settings/*` | Configurações do Sistema; Listagem de Grupos; gateways; Skills do Assistente de IA; Chaves de API | administrador | Configurar sistema, grupos, gateways, skills de IA e chaves de API |
| shell-certificacao-usuarios | `/certificate/users/new` | Cadastrar Novo Usuário | administrador (`user.create`) | Criar usuário, inclusive o contador |

Sem captura própria, descritos em 3.21 e 3.22: cabeçalho, notificações, ordenação de apps, recuperação de senha e
primeiro acesso (não existem), sessão e Sair, erro de aplicação, celular da moldura, Notas interno e os apps
Certificação, Carteira, ERP e Gestão.

## 3. Telas

### 3.0 O que vale para todas

- **Moldura.** `<title>` "Intercert Demo" em quase todas as rotas, sem o nome da tela. Sobretítulo "PORTAL DO
  CONTADOR · {TELA}" nas telas de Meu escritório e Certificado digital, menos em Meus planos e no Assistente.
- **Rede.** Server Actions do Next.js: `POST` na própria rota, cabeçalho `next-action` com o id da ação, corpo JSON com
  a lista de argumentos (ou `multipart/form-data`), resposta `text/x-component` em duas linhas (`0:` e `1:<json>`).
  Não há API REST visível; certificados, clientes e perfil passam por um proxy genérico, `fetchApi(["<caminho>",
  {method, body?}])`, que repassa o caminho ao backend (4.9). Toda página faz 3 `POST` ao abrir, `listApps []`,
  `listNotifications [{"page":1,"per_page":15}]` e `getAppSettingsAction []`, sempre com o envelope vazio; o Next
  também pré-carrega (`GET ?_rsc=`) as rotas visíveis do menu.
- **Respostas.** `{success, data, pagination{current_page, last_page, per_page, total, next_page_url,
  prev_page_url}, message}`; erro `{success:false, status, message, errors{campo:[…]}}`; status 403 = conta não
  vinculada ao Notas; 402 = saldo de IA insuficiente [CÓDIGO]. Dinheiro em reais decimais (1.23), nunca em centavos.
- **Navegador.** `localStorage`: a sessão (4.1), `isv2-onboarding-done:{usuário}` e `isv2-accountant-nav-collapsed`;
  `sessionStorage`: só o contexto de "Acessando como" (3.20) e, [CÓDIGO], o cliente pré-selecionado e os dados de
  cartão da venda de certificado (3.7). Sem cookies.
- **URL.** Nenhuma tela guarda aba, filtro, página, período, mês ou conversa; recarregar volta ao padrão. Exceções: a
  DRE aceita `?client=<id>` e o perfil, `?tab=`.
- **Listas.** Mesmo componente: sem ordenação clicável (sem `aria-sort`), vazio em texto centralizado, rodapé "Página
  X de Y · N {itens}" com "Anterior", números (atual ± 2, primeira e última com "…") e "Próxima", botões com
  `aria-label` "Ir para a página N" e `aria-current`; o rodapé some com total zero. As telas pedem 15 por página e o
  mock responde `per_page: 20`.
- **Estados comuns.** Carregando com esqueleto ou indicador e `aria-busy`; erro em `role="alert"` com a mensagem e
  "Tentar novamente", que refaz a chamada; 403 vira a faixa azul "Sua conta ainda não está vinculada ao Notas. Peça a
  liberação do acesso para {fim que varia por tela}." Sem permissão de tela: só por código ou simulação (3.21).
- **Formatos.** Datas DD/MM/AAAA, dinheiro "R$ 1.234,56", negativo com "−".
- **Celular (390 px).** O mock não tem layout de celular: menu lateral fixo de 256 px, sem botão de abrir ou fechar;
  conteúdo com 134 px; documento de 410 a 683 px com rolagem horizontal da página inteira; tabelas em faixas de 36 a
  86 px. Modais, login, 404 e o tour (popover de 340 px) cabem. Cada tela abaixo traz só o que é próprio dela.

### 3.1 Visão geral — `contador-escritorio-overview`

`/accountant/overview`. Sobretítulo "PORTAL DO CONTADOR · VISÃO GERAL"; texto "Resumo dos apps disponíveis para
você, com dashboards e gráficos de cada um."

| Afirmação da spec §2 | Situação |
| --- | --- |
| Blocos autorizados de Certificado Digital, Licenças e Notas | Confirmada: três blocos, nessa ordem. [CÓDIGO] Certificado e Notas dependem do app; Licenças, não; bloco sem app fica cinza, sem clique, com selo "Em breve". Bloco oculto: [NÃO CONFERIDO], perfil único |
| Certificados: renovações e vencimentos, com acesso ao dashboard | Confirmada: "Abrir dashboard" → `/accountant/certificates/dashboard` |
| Licenças: totais e distribuição por sistema | Confirmada: "Ver licenças" → `/accountant/licenses` |
| Notas: clientes, projeção mensal, a receber, recebidos, vencidas e a vencer em 30 dias | Confirmada nos rótulos; valores zerados (resposta em formato que a tela não lê, 7.4) |
| Totais da mesma fonte dos módulos de origem | Certificados e Notas usam as ações do Dashboard e do Dashboard Financeiro; Licenças, a amostra fixa da tela Licenças. Contra as telas operacionais, não fecham (7.3) |

**Estrutura.** Sem abas, filtros, busca, ordenação, paginação ou botões; dois links; grade de duas colunas; nenhum
card clicável.
- *Certificado digital* — "Renovações e vencimentos dos certificados dos seus clientes". Cards Pendentes
  (`pending_total`), Vencidos (`bands.expired`) e Até 30 dias (`bands.d30`); "Urgência dos vencimentos" e
  "Vencimentos nos próximos 12 meses" iguais aos do Dashboard (3.6). Período fixo de 30 dias, sem seletor nem aviso.
- *Licenças* — "Licenças dos clientes nos sistemas da Intercert". Cards Ativas (ponto verde), A vencer (laranja),
  Vencidas (vermelho) e as linhas por sistema da tela Licenças (3.2).
- *Notas* — "Notas e financeiro dos seus clientes", sem link. Cards Clientes ("de N total"), Projeção mensal ("sua
  margem líquida"), A receber ("comissões pendentes"), Já recebido ("total acumulado"); "Mensalidades dos clientes"
  com as barras Vencidas (vermelha) e A vencer (30 dias) (azul). Mês corrente fixo.

| Estado | O que apareceu |
| --- | --- |
| Carregando [SIMULADO] | Certificados: "Carregando certificados..."; Notas: indicador nos quatro cards (`role="status"`, `aria-label="Carregando"`) e "Mensalidades" já com R$ 0,00; Licenças aparece na hora |
| Erro do servidor [SIMULADO] | por bloco, a mensagem recebida e "Tentar novamente"; os outros blocos seguem |
| Falha de rede [SIMULADO] | Notas: "Erro ao carregar o dashboard." + "Tentar novamente"; Certificados: "Carregando certificados..." para sempre |
| Vazio [SIMULADO] | cards 0, "Nenhum certificado pendente de renovação.", "Nenhum vencimento previsto nos próximos 12 meses."; Licenças [CÓDIGO]: "Nenhuma licença ativa nos sistemas Intercert." |
| 403 [SIMULADO] | "Sua conta ainda não está vinculada ao Notas. Peça a liberação do acesso para ver os dados da sua carteira." |

- **Fluxos.** "Abrir dashboard" e "Ver licenças" conferidos; o bloco Notas não leva a lugar nenhum.
- **Rede.** `loadRenewalsSummary [30]` (3.6); `getNotasFinancialDashboardAction [{"month":"2026-11"},100]` (3.13);
  Licenças sem chamada (4.5).
- **Celular.** Documento de 564 px; título quebra; cards de certificados sobrepostos; "Abrir dashboard" fora da área;
  gráfico ilegível.
- **Capturas.** [padrão](evidencias/contador-escritorio-overview--padrao.jpg) ·
  [celular](evidencias/contador-escritorio-overview--padrao-390.jpg)

### 3.2 Licenças — `contador-escritorio-licencas`

`/accountant/licenses`. Sobretítulo "PORTAL DO CONTADOR · LICENÇAS"; texto "Licenças dos seus clientes nos sistemas da
Intercert: ativas, a vencer e vencidas."

| Afirmação | Situação |
| --- | --- |
| Cards de ativas, a vencer, vencidas e quantidade de sistemas | Confirmada: "Licenças ativas", "Licenças a vencer", "Licenças vencidas", "Sistemas" |
| Distribuição por sistema e situação | Confirmada: "Licenças por sistema" — "Situação das licenças dos seus clientes em cada sistema" |
| Exemplos Fiscal, Contábil, Folha e Gestão | Confirmada: "Sistema Fiscal", "Sistema Contábil", "Folha de Pagamento", "Gestão" |
| Catálogo real e janela de vencimento configurada | Não há: números fixos no código, sem chamada; a tela não diz a janela |

- **Estrutura.** Nenhum controle clicável; clicar em linha ou card não faz nada. Cards com as somas e a quantidade de
  sistemas (pontos azul, laranja e azul). Por sistema: nome, barra horizontal empilhada e "N licenças"; a largura é
  proporcional ao maior total e cada segmento à participação da situação (segmento zero não é desenhado); a linha
  recebe foco, tem `aria-label` ("Sistema Fiscal: 18 ativas, 4 a vencer e 2 vencidas") e dica `role="tooltip"` com os
  três números. Exemplo: Fiscal 18/4/2, Contábil 12/3/0, Folha 7/1/1, Gestão 3/0/0. [CÓDIGO] ordem por total
  decrescente, no máximo 8 sistemas e "+ N sistemas fora desta lista." ("+ 1 sistema fora desta lista.").
- **Estados.** [CÓDIGO] carregando com indicador nos cards; vazio "Nenhuma licença ativa nos sistemas Intercert."; não
  há erro (sem chamada). Nenhum visto: não há chamada para interceptar.
- **Rede.** Só a moldura; amostra fixa (4.5).
- **Celular.** Documento de 440 px; cards em colunas de ~40 px com rótulo cortado. Sem captura própria.
- **Capturas.** [padrão com a dica](evidencias/contador-escritorio-licencas--padrao-com-tooltip.jpg)

### 3.3 Minhas comissões — `contador-escritorio-comissoes`

`/accountant/commissions`. Sobretítulo "PORTAL DO CONTADOR · MINHAS COMISSÕES"; texto "Acompanhe o que você tem a
receber e o que já foi pago, por origem."

| Afirmação | Situação |
| --- | --- |
| Abas Certificação e Clientes e licenças | Confirmada: `role="tab"` em lista "Origem das comissões"; Certificação inicial; setas trocam |
| Filtros por status, forma e datas, com Filtrar, Limpar e paginação | Confirmada nos controles. Certificação: filtros enviados e ignorados pelo servidor. Clientes e licenças: filtra no navegador |
| Status Pendente, Recebido/Pago e Estorno | Confirmada: o filtro diz "Recebido" e o selo diz "Pago" |
| Formas Dinheiro e Safe2Pay | Confirmada |
| Certificação: referência, comissionado, tipo, forma, valor, situação, criação e pagamento | Confirmada (8 colunas; pagamento antes de criação) |
| Clientes e licenças: cliente, sistema, forma, valor, situação e datas | Confirmada (7 colunas) |
| Motor, vínculo com a origem, produto, base, teto, percentual, evento | Nada disso aparece: sem regra, base, percentual nem link para a origem |

**Filtros** (iguais nas duas abas, ids `cert-commissions-*` e `systems-commissions-*`; o de uma não vale para a outra;
todos opcionais):

| Campo | Tipo | Opções (valor = rótulo) e padrão |
| --- | --- | --- |
| Status | select | `""` Todos os status (padrão), `pending` Pendente, `received` Recebido, `chargebacked` Estorno |
| Forma de pagamento | select | `""` Todas as formas (padrão), `money` Dinheiro, `safe2pay` Safe2Pay |
| Datas | botão que abre um painel (`aria-expanded`); vira "Datas (1)" ou "Datas (2)" | DATA DE PAGAMENTO De/Até (`start_date`, `end_date`) e DATA DE CRIAÇÃO De/Até (`created_start_date`, `created_end_date`), campos `date` vazios |
| Filtrar · Limpar | botões | Filtrar aplica e volta à página 1 (trocar o select não aplica); Limpar zera os seis campos e recarrega, com o painel aberto |

- **Tabelas.** Sem busca, ordenação, atalhos de período, cards, totais, gráficos ou exportação; linhas sem clique.
  *Certificação*: Referência | Comissionado | Tipo | Forma de pagamento | Valor | Status | Data de pagamento | Data de
  criação; no mock, 5 linhas "Venda não confirmada", "—", "—", selo de forma vazio e "Pendente" duas vezes ("Página 1
  de 1 · 5 comissões"). [CÓDIGO] Referência = `reference`, ou "Venda não confirmada" se a origem contém
  "certificate", senão "—"; Comissionado = nome e sobrenome; Tipo = "Venda direta" quando o comissionado gerou a
  venda, senão "Comissão"; Status = Estorno, Pago (com data de pagamento) ou Pendente; Data de pagamento = selo
  "Estorno", a data ou selo "Pendente". [SIMULADO] com o formato esperado: tipos, selos coloridos, datas e "Página 3
  de 3 · 45 comissões", "Anterior 1 2 3 4 … 7 Próxima". *Clientes e licenças*: Cliente | Sistema | Forma de pagamento |
  Valor | Status | Data de pagamento | Data de criação; 12 linhas fixas no código, 8 por página ("Página 1 de 2 · 12
  comissões"; com um resultado, "1 comissão"); exemplo: 3 pendentes, 8 pagas, 1 estorno.
- **Validação.** Envio vazio recarrega sem filtro. Intervalo invertido: "Até" recebe `min` = "De" e "De" recebe `max` =
  "Até"; o navegador barra com o balão nativo, sem mensagem do mock e sem chamada. Envio completo:
  `{"page":1,"per_page":15,"origin_table":"certificate_sales","status":"received","payment_gateway":"safe2pay",
  "start_date":"2024-10-01","end_date":"2024-10-31","created_start_date":"2024-09-01","created_end_date":"2024-09-30"}`.

| Estado | O que apareceu |
| --- | --- |
| Vazio | aba 2 com Estorno + Dinheiro, e aba 1 [SIMULADO]: cabeçalho e "Nenhuma comissão encontrada.", sem paginação |
| Carregando, aba 1 [SIMULADO] | linhas de esqueleto, `aria-busy` |
| Erro, aba 1 [SIMULADO] | "Erro ao carregar as comissões." + "Tentar novamente"; com `success:false`, a mensagem do servidor |

- **Situações.** Pendente (laranja), Pago (verde), Estorno (vermelho); formas Dinheiro (laranja), Safe2Pay (azul) e
  desconhecida em texto cru cinza ([SIMULADO] "pix"). Só leitura. A aba 2 não carrega nem falha (dados fixos).
- **Rede.** `getWalletCommissionsAction [{page, per_page:15, origin_table:"certificate_sales", …filtros}]`; "Próxima"
  envia `page:2` com o filtro [SIMULADO]. Formatos em 4.4. É a mesma lista de `/wallet/commissions` (3.22).
- **Celular.** Documento de 524 px; abas quebram; Filtrar e Limpar fora; tabela de 880 px numa área de 44 px.
- **Capturas.** [aba Certificação com Datas](evidencias/contador-escritorio-comissoes--aba-certificacao.jpg) ·
  [aba Clientes e licenças](evidencias/contador-escritorio-comissoes--aba-clientes-e-licencas.jpg) ·
  [celular](evidencias/contador-escritorio-comissoes--aba-clientes-e-licencas-390.jpg) ·
  [vazio](evidencias/contador-escritorio-comissoes--vazio.jpg)

### 3.4 Meus planos — `contador-escritorio-planos`

`/accountant/plans`. Título "Meus planos", sem sobretítulo; texto "Planos do Notas que o seu vendedor liberou para você
vender aos seus clientes. O seu acesso é gratuito: quem paga o plano é o cliente, depois do teste grátis."

| Afirmação | Situação |
| --- | --- |
| Somente planos liberados pelo vendedor ou por política comercial | Confirmada no texto; a chamada não leva filtro; [CÓDIGO] a lista não filtra por `show`. A liberação é feita em `/notas/user-plans` (3.22) |
| Preço ao cliente, custo por cliente e margem | Confirmada nos rótulos ("Preço para o cliente", "Você paga por cliente", "Sua margem"); no mock, R$ 0,00 nos três (7.4) |
| CTA para vender leva a Meus Clientes | Confirmada: "Vender o plano {nome}" → `/accountant/notas/clients` |
| …e pode preservar a referência do plano | [DIVERGE]: link fixo, sem parâmetro nem estado guardado ([SIMULADO] com plano nomeado, o mesmo link) |
| Acesso do contador gratuito; cliente paga depois do teste | Confirmada no texto |

- **Estrutura.** Grade de cartões (até 3 colunas), sem abas, filtros, busca ou paginação. Cartão: ícone e nome;
  "PREÇO PARA O CLIENTE" "R$ X /mês"; barra `role="img"` com `aria-label` "Do preço, N% fica com você"; "Você paga por
  cliente"; "Sua margem" em verde; botão-link "Vender o plano {nome}". No mock, dois cartões "Plano" com R$ 0,00.
  [SIMULADO] com o formato esperado: selo "Maior margem" e borda verde (só com mais de um plano e margem positiva),
  selo "Preço editável" com "Você pode ajustar o valor ao vender.", descrição em até 3 linhas. Margem: 6.1.

| Estado | O que apareceu |
| --- | --- |
| Carregando [SIMULADO] | três cartões de esqueleto (`aria-label="Carregando os planos"`) |
| Erro [SIMULADO] | faixa vermelha "Erro ao carregar os planos disponíveis." + "Tentar novamente"; com `success:false`, a mensagem do servidor |
| Vazio [SIMULADO] | caixa tracejada "Nenhum plano liberado ainda" / "Nenhum plano foi liberado para a sua conta ainda. Fale com o seu vendedor para receber os planos que você poderá vender." |

- **Fluxo.** CTA → Meus Clientes, no topo, sem modal, plano ou cliente escolhido.
- **Rede.** `listNotasUserPlansAction []`, a mesma do Vender plano (3.10); formatos em 4.6.
- **Celular.** Documento de 512 px; cartões de 232 px cortados ("Plan…"); introdução em 15 linhas.
- **Capturas.** [padrão](evidencias/contador-escritorio-planos--padrao.jpg) ·
  [vazio, simulado](evidencias/contador-escritorio-planos--vazio.jpg)

### 3.5 Assistente de IA — `contador-escritorio-ia`

`/accountant/ai-assistant`. Título "Assistente de IA", sem sobretítulo; texto "Tire dúvidas fiscais, analise XML/PDFs e
ganhe créditos indicando clientes ou emitindo certificados." O assistente se chama "Solu".

| Afirmação | Situação |
| --- | --- |
| Conversas por escritório | Lista confirmada; recorte por escritório [NÃO CONFERIDO]: um usuário, e a chamada não leva identificação |
| Filtro de cliente e assunto | Controles presentes; [DIVERGE] no efeito: não filtram nem chamam nada |
| Nova conversa | Confirmada: limpa o painel e volta às sugestões; a habilidade escolhida fica |
| Seletor de habilidade, saldo e estimativa de custo | Confirmados: 4 habilidades, "500 créditos disponíveis" (exemplo), "N crédito por mensagem" e "Custo: N créditos" |
| Pergunta e anexo; categorias Fiscal, Simples Nacional, Reforma Tributária e DP; 4 sugestões | Confirmados (mais a categoria "Todos") |
| 1 crédito por texto e 3 por arquivo | Só no modal "Ganhar créditos"; [DIVERGE] no resto: o custo vem da habilidade (5, 10, 3 ou 7) e o envio de teste custou 5 |
| +50 por contratação via indicação e +200 por emissão ou renovação | Anunciados no modal; crédito [NÃO CONFERIDO: parei antes de indicar ou emitir] |
| Sem saldo suficiente, bloquear o envio | Só bloqueia com saldo menor que 1 [SIMULADO]; com saldo 2 e custo 5, envia |

**Estrutura.** Topo: selo verde "N créditos disponíveis" com "+ Ganhar créditos" dentro; botão "Nova conversa".
Coluna das conversas (280 px): select "Cliente" (Todos os clientes e quatro nomes fixos no código, sem relação com a
carteira); pílulas Todos (destacada), Fiscal, Simples Nacional, Reforma Tributária, DP; lista em grupos "HOJE" e
"ANTERIORES" pela data de criação, títulos cortados com reticências, lixeira "Excluir conversa" que só aparece com o
mouse em cima, conversa aberta em azul; sem busca, ordenação ou paginação. Coluna da conversa: select "Habilidade do
assistente" (padrão, a primeira); boas-vindas "Como posso ajudar o seu escritório hoje?" e quatro sugestões, cujo
clique só preenche o campo e põe o foco (não envia, não troca habilidade nem custo); mensagem do usuário à direita,
com o nome do anexo; do assistente à esquerda, com avatar e "Solu", Markdown, "Copiar" ("Copiado" por 2 s) e o custo.

| Habilidade | Custo | Texto de boas-vindas | Departamento |
| --- | --- | --- | --- |
| Análise Fiscal | 5 | Análise de documentos fiscais e tributários com base na legislação vigente. | Fiscal |
| Planejamento Tributário | 10 | Estratégias legais para redução da carga tributária da empresa. | Tributário |
| Contabilidade Geral | 3 | Tire dúvidas sobre princípios e práticas contábeis. | Contabilidade |
| Rotinas do eSocial | 7 | Orientações sobre obrigações do eSocial e folha de pagamento. | RH |

| Sugestão | Subtítulo | Custo no cartão | Texto levado ao campo |
| --- | --- | --- | --- |
| Auditoria de SPED & XML | Validar registros e identificar inconsistências | 3 | Preciso auditar um arquivo SPED Fiscal. Pode me ajudar a identificar inconsistências nos registros? |
| Cálculo de DIFAL e Retenções | Operações interestaduais e substituição tributária | 1 | Como calcular o DIFAL nas operações interestaduais com consumidor final não contribuinte do ICMS? |
| Segregação Simples Nacional | Fator R, anexos e enquadramento correto | 1 | Preciso fazer a segregação de receitas de uma empresa no Simples Nacional. Como identificar o Fator R? |
| Reforma Tributária (IBS/CBS) | Transição, cronograma e impactos práticos | 1 | Pode me explicar as principais mudanças da Reforma Tributária para escritórios de contabilidade? |

**Formulário de mensagem.**

| Campo | Tipo | Obrigatório | Limites e ajuda |
| --- | --- | --- | --- |
| Habilidade do assistente | select | sim | "N crédito por mensagem" ao lado |
| Pergunta | área de texto de 1 linha que cresce até 120 px | texto ou anexo | sem limite; "Digite sua pergunta fiscal... (Shift+Enter para nova linha)"; Enter envia |
| Anexo | arquivo, pelo clipe "Anexar arquivo" | não | `accept=".pdf,.xlsx,.csv,.xml"`, 1 arquivo, até 10 MB [CÓDIGO] |

Validações e avisos (faixa vermelha no canto inferior esquerdo, com X e barra de tempo): sem texto e sem anexo,
"Enviar" (`aria-label="Enviar mensagem"`) fica desabilitado; só com anexo, habilita. Arquivo acima de 10 MB é
ignorado sem aviso; tipo fora da lista é aceito. Anexo aceito mostra o nome, X "Remover arquivo" e o custo "3 créditos
por análise" / "Custo: 3 créditos", em qualquer habilidade. [SIMULADO] sem habilidade: "Nenhuma especialidade
disponível. Cadastre skills em Configurações > Skills de IA." e custo 1; saldo menor que 1: nada sai e abre "Ganhar
créditos"; recusa por saldo (402): a mensagem é retirada e abre o modal; falha de rede: "Erro ao enviar mensagem.
Tente novamente." e o texto digitado se perde (erro do servidor: a mensagem dele, ou "Erro ao enviar mensagem.");
falha ao abrir conversa: "Erro ao carregar a conversa.".

**Modal "Ganhar créditos"** (`role="dialog"`, `aria-modal`; fecha no X "Fechar modal", com Esc e clicando fora; abre
sozinho quando falta saldo): "Como os créditos funcionam" — "1 crédito = 1 pergunta em texto"; "3 créditos = análise
de PDF, planilha ou XML". "Indicar sistemas", selo "+50 créditos" — "Compartilhe seu link de indicação. Cada cliente
que contratar via seu link garante 50 créditos para você.", campo com `https://intersuite.com.br/indicar?ref=contador`
e "Copiar link" (copia). "Emitir certificado digital", selo "+200 créditos" — "Emita ou renove um certificado digital
para um dos seus clientes pelo Portal do Contador. Os créditos são adicionados automaticamente após a emissão.", link
"Ir para Certificados digitais" → `/accountant`, na mesma aba.

| Estado | O que apareceu |
| --- | --- |
| Carregando [SIMULADO] | "0 créditos disponíveis", habilidade vazia, "Nenhuma conversa ainda", campo desabilitado, sem indicador |
| Falha ao carregar [SIMULADO] | igual, com o campo liberado e sem aviso |
| Sem conversas [SIMULADO] | "Nenhuma conversa ainda" |
| Enviando · resposta | campo travado e "Solu" com três pontos; texto letra a letra e, depois de 8 s, "Copiar" e o custo |

- **Fluxos.** (1) Abrir conversa de demonstração: pergunta e resposta com "5 créditos"; a habilidade não muda para a
  da conversa. (2) Pergunta em texto com Análise Fiscal: resposta fixa ("Esta é uma resposta de demonstração. O
  assistente de IA estará disponível em breve com análises fiscais, planejamento tributário e muito mais."), saldo
  500 → 495, conversa nova em "HOJE" com o começo da pergunta (até 50 caracteres) como título. (3) Com anexo CSV
  fictício: a tela estimou 3, o servidor cobrou 5; o anexo não volta. (4) Segunda pergunta na mesma conversa (leva
  `conversation_uuid`): saldo continua 495. (5) Excluir a conversa criada, sem confirmação: somem ela e outra com o
  mesmo id. (6) Ganhar créditos → copiar link → "Ir para Certificados digitais"; parei antes de indicar ou emitir.
  Recarregar devolve saldo e conversas.
- **Arquivos.** Um anexo por mensagem (campo `file`); sem download do anexo, exportação ou impressão.
- **Rede.** `getAiSkills []`, `getAiWallet []`, `getAiConversations []`, `getAiConversation [uuid]`, `sendAiMessage`
  (multipart `message`, `skill_id`, `conversation_uuid` a partir da 2ª, `file`) e `deleteAiConversation [uuid]`;
  formatos em 4.8. Nada gravado no navegador.
- **Celular.** Documento de 606 px; as duas colunas lado a lado e o painel da conversa com 2 px; campo e "Enviar" fora;
  só o modal funciona (358 px); pílulas com 28 px de altura, lixeira de 22x22 px.
- **Capturas.** [padrão](evidencias/contador-escritorio-ia--padrao.jpg) ·
  [Ganhar créditos](evidencias/contador-escritorio-ia--modal-ganhar-creditos.jpg) ·
  [anexo escolhido](evidencias/contador-escritorio-ia--anexo-selecionado.jpg) ·
  [resposta ao teste](evidencias/contador-escritorio-ia--resposta-teste.jpg) ·
  [celular](evidencias/contador-escritorio-ia--padrao-390.jpg)

### 3.6 Dashboard de certificados — `contador-certificados-dashboard`

`/accountant/certificates/dashboard`. Sobretítulo "PORTAL DO CONTADOR · CERTIFICADO DIGITAL"; texto "Vencimentos,
renovações e emissões dos certificados digitais do seu escritório."

| Afirmação | Situação |
| --- | --- |
| Períodos 15/30/45/60/90, com 30 inicial | Confirmada (`select#overview-period`, "Período", "Últimos N dias"); a troca muda o título, mas o servidor ignora o valor |
| Taxa de renovação com contagens | [DIVERGE]: só "40%" e a barra; as contagens ("2 renovados e 3 não renovados") ficam no `aria-label` e no `title` |
| Pendentes, vencidos, próximos 30 dias, emissões do mês | Confirmada: "Pendentes de renovação", "Já vencidos", "Vencem em até 30 dias", "Emitidos neste mês" |
| Alerta de clientes sem contato | Confirmada, sem link nem ação |
| Urgência por faixas; vencimentos em 12 meses; distribuição por certificadora | Confirmadas |
| Próximos vencimentos com link para a lista | Confirmada: três itens e "Ver todos" → `/accountant`, sem filtro |
| Emissões nos últimos seis meses | Confirmada (mai a out/2026, sem o mês corrente) |
| Data de referência consistente | O mock não tem (7.3) |

- **Estrutura.** Sem abas, busca, ordenação ou paginação; nada clicável além do seletor e do link.
  "Taxa de renovação · últimos N dias": número grande e barra `role="img"` com dois trechos (`title` "Renovados: 2" e
  "Não renovados: 3") da mesma cor, e legenda; [CÓDIGO] trecho zero some, total zero pinta a cor de trilho. Quatro
  cards sem apoio. Aviso em faixa laranja clara, sem `role`: "2 certificados pendentes estão sem e-mail nem telefone de
  contato. Complete os dados para conseguir avisar o cliente sobre a renovação." (singular "1 certificado pendente está
  sem e-mail nem telefone de contato." [SIMULADO]; com zero, some). "Urgência dos vencimentos" — "Certificados
  pendentes de renovação. Quanto mais escuro, mais perto de vencer": barra empilhada `role="img"` com `aria-label` que
  soma as faixas ("15 certificados pendentes: 3 vencidos, 5 até 30 dias, …") e `title` por faixa; Vencidos em
  vermelho, as três faixas seguintes em azuis cada vez mais claros, Mais de 90 em cinza; legenda com contagem.
  "Vencimentos nos próximos 12 meses" — "Quantos certificados pendentes vencem em cada mês": barras (Recharts) de nov
  a out, dica "Novembro De 2026 / 3 vencimentos" e tabela só para leitor de tela "Vencimentos por mês" (Mês |
  Quantidade). "Pendentes por certificadora" — "Onde estão os certificados a renovar": nome, número e barra.
  "Próximos vencimentos" — "Os mais urgentes primeiro, incluindo os já vencidos": razão social, "documento ·
  certificadora", um contato (e-mail; sem ele, telefone; [CÓDIGO] senão "Sem contato"), selo de prazo e data.
  "Emissões por mês" — "Certificados emitidos nos últimos 6 meses": barras e tabela para leitor de tela.

| Estado | O que apareceu |
| --- | --- |
| Carregando [SIMULADO] | todo o conteúdo vira "Carregando indicadores..." (sem `role="status"`); o seletor fica |
| Troca de período | sem indicador: números antigos até a resposta; o título muda na hora |
| Erro do servidor [SIMULADO] | `role="alert"` com a mensagem e "Tentar novamente" |
| Falha de rede [SIMULADO] | "Carregando indicadores..." para sempre |
| Vazio [SIMULADO] | "0%", cards 0, aviso some, "Nenhum certificado pendente de renovação.", "Nenhum vencimento previsto nos próximos 12 meses."; [CÓDIGO] "Nenhuma emissão nos últimos 6 meses." |

- **Fluxos.** Abrir; trocar período (nova chamada com o número, mesmos números); "Ver todos" → aba Validades com
  "Vencidos e próximos de vencer". Conferidos.
- **Rede.** `loadRenewalsSummary [N]`, a mesma da Visão geral; `days_left` vem pronto do servidor; formato em 4.2.
- **Celular.** Documento de 546 px; o seletor começa fora da tela. Sem captura própria.
- **Capturas.** [padrão, 30 dias](evidencias/contador-certificados-dashboard--padrao.jpg)

### 3.7 Certificados digitais — `contador-certificados-operacao`

`/accountant`, destino do logo. Sobretítulo "PORTAL DO CONTADOR · CERTIFICADOS DIGITAIS"; texto "Acompanhe a validade
dos certificados dos seus clientes e as renovações pendentes."; botão "Vender certificado" (ícone de carrinho).

| Afirmação | Situação |
| --- | --- |
| Cards Precisam renovar, Já vencidos, Vencem em até 30 dias | Confirmada, com os apoios "Vencidos ou a vencer em até 30 dias", "Certificados com a validade expirada", "Vencem hoje ou nos próximos 30 dias"; [CÓDIGO] calculados no navegador com a data de hoje |
| Aba inicial Validades e renovações | Confirmada; é a terceira das quatro |
| Busca, filtro urgentes/todos e paginação | Confirmada nos controles; a busca vai ao servidor e volta a lista inteira |
| Cliente, documento, protocolo, certificadora, validade e contatos | Confirmada (lista em cartões, não tabela) |
| "Ver venda" refere-se ao protocolo | [DIVERGE]: o rótulo cita o protocolo e a chamada usa o id da linha, mas abre sempre a mesma venda de demonstração; só o bloco de validade é da linha |
| Renovação cria nova solicitação e conserva a validade histórica | Só como texto fixo na aba; comportamento [NÃO CONFERIDO]: botão desabilitado. Pistas no dado: `is_renewed` e `certificate_renewals[]` |
| Renovar desabilitado | Confirmada nos 15 registros, nos dois filtros (`disabled`, `title="Em breve"`); [CÓDIGO] sempre desabilitado |
| Bird ID: protocolo, cliente, documento, produto, tipo, criação, ações | Confirmada; "Ver detalhes" derruba a página (7.10) |
| Vendas: protocolo, cliente, documento, produto, vendedor, valor, situação, criação | Confirmada, mais "Ações", fora da área visível a 1440 px |
| Agendamentos: data e hora, atendente, busca e filtro com 8 situações | Confirmada; lista sempre vazia |
| Vender: catálogo pago e gratuito; vitrine com busca, preço e custo mínimo; Bird ID PF | Confirmada (exemplos e-CNPJ A3 150/90, e-CPF A1 100/60, e-CPF A3 120/70; "Bird ID - Pessoa Física"); a busca não filtra |
| Venda paga: cliente ou cadastro, valor, voucher, cupom, avançar | Confirmada; "Cadastrar Cliente" sai do portal e perde a venda |
| Piso e descontos validados no servidor | Piso só no navegador; voucher e cupom inválidos aceitos em silêncio pelo servidor |
| Protocolo por operação confirmada; origem do parceiro | O mock devolve protocolo já na criação, antes do pagamento; [CÓDIGO] no fluxo real ele nasce depois ("Solicitar protocolo"); vendedor = o contador |
| Serviço oficial de checkout, agendamento e emissão | Gateway Safe2Pay (PIX e boleto) e, [CÓDIGO], endpoints Soluti (6.16) |

**Estrutura.** Cards (`section aria-label="Resumo dos certificados"`, não clicáveis; [CÓDIGO] "…" carregando e "—"
em erro). Abas (`tablist aria-label="Certificados digitais"`; [CÓDIGO] setas, Home e End trocam): Bird ID | Vendas |
Validades e renovações (inicial) | Agendamentos.
- *Validades e renovações* — "Validade dos certificados" / "Vencimento e renovação por cliente". Buscar ("Nome,
  documento ou protocolo"; espera 400 ms e chama o servidor); Exibir: "Vencidos e próximos de vencer" (`attention`,
  padrão; [CÓDIGO] filtro no navegador) e "Todos os certificados" (`all`). Ordem fixa: vencimento mais antigo
  primeiro. Cartão: razão social (cortada, nome no `title`), documento, "Protocolo X · Certificadora", selo de prazo
  (4.2), "Vencimento: dd/mm/aaaa", e-mail e telefone, "Ver venda" (`aria-label` "Ver a venda do protocolo X") e
  "Renovar". 10 por página, paginação no navegador ("Página 1 de 2 · 15 certificados"). Aviso azul fixo: "Uma
  renovação abre uma nova solicitação. O certificado anterior permanece no histórico com sua validade original."
- *Bird ID* — "Clientes Bird ID" / "Certificados Bird ID gratuitos, com agendamento e emissão". Buscar ("Cliente,
  produto ou protocolo"). Protocolo | Cliente | Documento | Produto | Tipo | Criado em | Ações ("Ver detalhes");
  exemplo: 5 linhas BIRD-2026-00N, "Bird ID - Pessoa Física", tipo "Pessoa Física".
- *Vendas* — "Vendas de certificados" / "Do pagamento à emissão, por cliente". Buscar ("Cliente, vendedor ou
  protocolo"). Protocolo | Cliente | Documento | Produto | Vendedor | Valor | Situação | Criado em | Ações (tabela de
  1192 px numa caixa de 1046 px). Exemplo: 10 vendas do contador, 5 "Emitido" + "Baixado", 2 "Emitido", 3 "Em
  validação". Ações: "Ver cobrança" só para "Aguardando pagamento" e "Pendente" [CÓDIGO] e "Ver venda", que aqui abre
  com os dados da própria linha.
- *Agendamentos* — "Agendamentos dos pedidos" / "Veja se o agendamento dos seus clientes já foi atendido". Buscar
  ("Cliente ou protocolo"); Situação (`""` Todos os status e as 8 de 4.2). Protocolo | Cliente | Produto | Agendado
  para | Atendente | Situação | Criado em | Ações. Sempre "Nenhum atendimento encontrado.".

**Modal "Detalhes da venda"** (Ver venda; `role="dialog"`; X "Fechar", "Fechar" no rodapé, Esc). Sobretítulo
"DETALHES DA VENDA", cliente, "Protocolo X" ou "Sem protocolo ainda"; quadros "Valor da venda", "Situação", "Data da
venda". "Informações da venda": "ID da venda" e "Protocolo externo", com "Copiar …"; sem protocolo, "Aguardando
emissão" e, se paga, "Solicitar protocolo" [CÓDIGO] → "Protocolo solicitado! Aguardando a geração..." e, depois de 15
tentativas de 4 s, "O protocolo ainda não foi gerado. Feche e abra a venda em instantes.". "Andamento": Criada →
Confirmada → Paga → Emitida → Baixada, com data e hora ou "—", e o botão da vez: "Pagar", "Validar e emitir" ou
"Instalar certificado"/"Baixar certificado" (vistos os três; só "Pagar" acionado). "Validade do certificado" (só pela
aba Validades); "Cliente" (Nome, Documento, E-mail, Telefone); "Vendedor"; "Produtos" com "Total"; "Cobranças"
("Nenhuma cobrança gerada ainda.").

**Modal "Cobrança da venda"** (Pagar): "Método de Pagamento — Selecione a forma de pagamento para confirmar a venda";
cartões "PIX — À vista" e "Boleto — À vista"; "Confirmar Venda" desabilitado até escolher. **Parou aqui** [NÃO
CONFERIDO: parei antes do envio]. [CÓDIGO] depois: QR Code e "Chave PIX para cópia e cola", válidos 30 min ("Tempo de
Pagamento Expirado — O código PIX não é mais válido. Solicite um novo código ou escolha outro método de pagamento.");
"Imprimir Boleto"; "Link de Pagamento" ("Abrir Link de Pagamento", "Copiar Link"); "Gerar nova cobrança" com "A
cobrança atual será cancelada — Ao gerar a nova cobrança, o código/boleto anterior deixa de valer. Pagamento com cartão
não está disponível nesta troca."; cartão vai para `/certificate/sales/checkout-card`; no modal, "Cartão em
Desenvolvimento".

**Modal "Vender certificado", venda paga.** X "Fechar modal" e Esc fecham ([CÓDIGO] clique fora, não); fechar no meio
perde tudo sem perguntar.
1. Catálogo (aba "Produtos pagos"): "Qual certificado você quer vender?" / "Escolha o produto, informe o cliente e
   siga até a emissão."; "Buscar produto"; cartão com nome, preço, "Custo mínimo R$ X" e "Vender". [CÓDIGO] preço 0:
   "Sem preço de venda definido. Defina um valor maior que zero em Produtos para poder vender."; vazio: "Não há
   produtos liberados para o seu usuário." / "Nenhum produto encontrado para a busca."; "Carregando produtos...".
2. Seleção (sem volta ao catálogo): "Selecionar Cliente", botão-lista "Escolha o cliente..." com "Pesquisar..." (só
   nomes), "Cadastrar Cliente" ([CÓDIGO] exige `persons.create`) e a ajuda "Selecione o cliente que receberá o
   certificado. Você pode cadastrar um novo cliente caso não encontre.".

| Campo | Tipo | Obrig. | Padrão, ajuda e mensagens |
| --- | --- | --- | --- |
| Cliente | lista com busca | sim | "Avançar" desabilitado sem cliente, sem mensagem ([CÓDIGO] "Selecione um cliente para continuar." nunca aparece) |
| Valor | "R$" + número, `step 0.01`, `min` = custo | sim | preço do produto; "Custo mínimo: R$ X"; abaixo do custo, "O valor não pode ser menor que o custo (R$ 90,00)." na hora e de novo ao avançar; zero, negativo ou vazio, "Informe um valor maior que zero." e, ao avançar vazio, "Informe um valor de venda maior que zero." |
| Voucher (opcional) | texto | não | "Digite o código do voucher" |
| Cupom de desconto (opcional) | texto em maiúsculas | não | "Digite o código do cupom"; [CÓDIGO] aceito: "Cupom X aplicado / Desconto: R$ … / Valor final: R$ …" |

3. "Avançar" ("Criando venda...") cria a venda, que já volta com protocolo: com cupom inválido, "Venda criada com
   sucesso." sem desconto nem aviso; com voucher inválido, igual, e o pagamento se confirma sozinho com a primeira
   forma (PIX à vista), chamada abortada pela trava ("Erro no Pagamento / Failed to fetch") [SIMULADO].
4. Pagamento: o mesmo "Método de Pagamento", sem voltar; "Venda criada! Prossiga para o pagamento." só no console.
   **Parou aqui** [NÃO CONFERIDO: parei antes do envio].
5. [CÓDIGO] Depois do pagamento: com Bird ID, login ("Digite os 6 dígitos do app Bird ID", "Validar Código"), posse do
   e-mail ("A Soluti enviou um e-mail de 'Confirmação de posse de email' para …", "Alterar e-mail", "Reenviar
   código"), "Senha de Emissão", "Certificado Validado com Sucesso" e download ("Sobre a Senha de Uso", "Recuperando
   Certificado", "Certificado Baixado com Sucesso!") ou instalação A3 no portal da Soluti; sem Bird ID, "Como validar o
   certificado? — Escolha como continuar com {titular}." + "Este cliente ainda não tem Bird ID ativo. Escolha uma das
   opções para continuar." + "Marcar videoconferência" e "Vender o produto gratuito (Bird ID)" ("Criar Bird ID
   gratuito", desabilitado).

**Modal "Vender certificado", venda gratuita (Bird ID PF).**
1. Aba "Produtos gratuitos": "Escolha o produto gratuito"; cartão "Bird ID - Pessoa Física" / "Este é um produto
   gratuito. Aproveite para criar vendas gratuitas." / "Criar venda". [CÓDIGO] vazio: "Nenhum produto gratuito está
   disponível para o seu usuário."
2. Seleção igual, com "Valor: Grátis — Sem custo para o cliente", voucher e sem cupom. [CÓDIGO] cliente PJ: "Este
   cliente é uma pessoa jurídica — O {produto} é de pessoa física e será emitido para o titular cadastrado em
   {empresa}: {titular} (CPF …). Deseja prosseguir com esse titular?" ("Voltar" / "Prosseguir com o titular") ou "Não
   há titular (pessoa física) cadastrado em {empresa}. Edite o cadastro do cliente e informe o titular para vender
   este produto." (não reproduzido: os clientes do mock são PF).
3. "Avançar" → "Venda criada com sucesso.". [CÓDIGO] verificação de 1,5 s ("Verificando Disponibilidade / Consultando
   base de dados de validação... / Verificamos se você tem registro na base biométrica para validação instantânea.");
   na base, "Ótimas Notícias!" + "Continuar para Validação".
4. Fora da base (o caso do mock): "Validação de Documento" — "Para confirmar sua elegibilidade para videoconferência,
   precisamos verificar um detalhe sobre sua documentação." / "Informação Necessária: Você possui uma Carteira Nacional
   de Habilitação (CNH) emitida após 2016? …" / "Sim — Tenho CNH emitida após 2016" e "Não — Não tenho ou é anterior a
   2016". "Não" → "Atendimento Presencial — A validação de  requer presença em uma de nossas unidades." (nome vazio),
   "Entre em contato clicando em um dos métodos abaixo…", telefone (`tel:`) e WhatsApp (nova aba), sem voltar; os
   contatos não foram clicados. "Sim" → "Confirmação de Elegibilidade — Você informou que possui CNH emitida após
   2016. Com isso, você está apto para realizar a validação por videoconferência. Confirme para prosseguir." + "⚠️ Se
   as informações fornecidas forem falsas, a videoconferência não poderá ser realizada e será necessário agendar um
   atendimento presencial." + "Voltar" / "Confirmar".
5. "Confirmar" → "Termos e Condições": produto, "Cliente: {nome}", "Protocolo da Venda — Protocolo: …", os termos
   "Produto gratuito, sem garantia explícita ou implícita.", "Uso sujeito à disponibilidade e pode ser
   descontinuado.", "Coleta de dados necessária para agendamento e validação.", "Videoconferência obrigatória para
   validação do certificado.", caixa "Li e aceito os termos e condições." e "Aceitar e Agendar" desabilitado. **Parou
   aqui, sem marcar** [NÃO CONFERIDO: parei antes do envio]; [CÓDIGO] marcar já dispara "Gerando código de aceite,
   aguarde...".
6. [CÓDIGO] Depois: "Senha de Emissão" (mín. 6, uma maiúscula, um número, um especial; "Confirme a Senha"),
   "Agendamento de Videoconferência — Selecione o melhor horário…" ("Escolha uma data", "Buscando Horários", "Não há
   horários disponíveis para hoje. Selecione outra data.", "Digite sua senha de emissão", "Confirmar Agendamento"),
   "Agendamento Confirmado!" e "Reagendar Videoconferência".

**Detalhes do Bird ID e do agendamento** [CÓDIGO; o primeiro quebra, o segundo não tem linha]: informações da venda,
Produto, Vendedor, Cliente (com Bird ID "Possui"/"Não possui"), Endereço e "Documentos do cliente" ("Selecionar
documentos", "Enviar", "Visualizar", "Baixar"; JPG, JPEG, PNG ou PDF; "Tipo de arquivo não permitido"); agendamento com
situação e dica, "Agendado para", atendente, linha do tempo (Criado, Agendado para, Atendimento iniciado, Atendimento
finalizado), "Dados do agendamento" e o erro "Não foi possível carregar o atendimento.".

| Estado | O que apareceu |
| --- | --- |
| Vazio natural | Agendamentos: "Nenhum atendimento encontrado." |
| Exceção | Bird ID "Ver detalhes": página inteira em "Application error…" |
| Vazio [CÓDIGO] | Validades "Nenhum certificado nesta visão."; Vendas "Nenhuma venda encontrada." |
| Carregando [CÓDIGO] | "Carregando certificados..." (`role="status"`); cards "…" |
| Erro [CÓDIGO] | "Erro ao carregar as renovações.", "Erro ao carregar as vendas.", "Erro ao carregar os clientes Bird ID.", "Erro ao carregar os atendimentos." com "Tentar novamente"; "Não foi possível carregar a venda." no detalhe |
| Truncado [CÓDIGO] | acima de 500 registros: "Exibindo N de M certificados. Use a busca para refinar." |

- **Situações.** Venda Pendente (cinza), Aguardando pagamento (laranja), Em validação (azul), Emitido (verde) +
  "Baixado" (azul); cobrança, prazo e agendamento em 4.2. Mudanças pela tela: Pagar, Solicitar protocolo, Validar e
  emitir, Instalar ou Baixar; nada de cancelar.
- **Fluxos conferidos.** Validades (buscar, filtrar, paginar); Ver venda → Pagar (parou); venda paga com cupom
  inválido (parou no pagamento) e com voucher inválido (confirmação abortada); venda gratuita ramo "Não" (fim no
  presencial) e "Sim" (parou nos termos); "Cadastrar Cliente" → `/certificate/persons/new`, fora do portal; Vendas →
  Ver venda; depois de 2 vendas pagas e 3 gratuitas criadas com sucesso, Vendas segue com 10 e Bird ID com 5.
- **Downloads.** "Baixar certificado" e "Instalar certificado" não acionados; nenhuma exportação de lista.
- **Rede.** `listCertificateRenewals {is_renewed:false, start_date:"2000-01-01", end_date: hoje + 3650 dias,
  per_page:100, page, search?}` ([CÓDIGO] até 5 páginas); `fetchApi` em `/certificate/sales[?page&search&client]`,
  `/certificate/sales/{uuid}`, `/certificate/sales/free[/{uuid}]`, `/certificate/user-products`,
  `/certificate/free-products`, `POST /certificate/sales` e `POST /certificate/sales/free`; `listSchedules {page,
  search, status?}`; `listPaymentsMethodsLinked [{}]`. [CÓDIGO] `POST …/{uuid}/confirm`, `…/new-charge`,
  `…/requestProtocol`; eventos SSE `PAYMENT_CONFIRMED` e `CERTIFICATE_SALE_EXTERNAL_PROTOCOL_GENERATED`;
  `sessionStorage` `preSelectedClientId` (cliente pré-selecionado) e `checkout_card_data`. Formatos em 4.2.
- **Celular.** Documento de 683 px; "Vender certificado", três abas e a paginação fora da tela; o modal de venda se
  adapta (358 px).
- **Capturas.** [Validades](evidencias/contador-certificados-operacao--padrao.jpg) ·
  [Ver venda](evidencias/contador-certificados-operacao--ver-venda.jpg) ·
  [Bird ID quebra](evidencias/contador-certificados-operacao--bird-id-ver-detalhes-erro.jpg) ·
  [venda paga](evidencias/contador-certificados-operacao--modal-venda-paga.jpg) ·
  [validação do valor](evidencias/contador-certificados-operacao--modal-venda-paga-validacao.jpg) ·
  [pagamento](evidencias/contador-certificados-operacao--modal-venda-pagamento.jpg) ·
  [termos da gratuita](evidencias/contador-certificados-operacao--modal-venda-gratuita-termos.jpg) ·
  [celular](evidencias/contador-certificados-operacao--padrao-390.jpg)

### 3.8 Clientes — `contador-certificados-clientes`

`/accountant/clients`. Sobretítulo "PORTAL DO CONTADOR · CLIENTES"; texto "Seus clientes e as indicações de sistemas
da Intercert feitas pelo escritório."

| Afirmação | Situação |
| --- | --- |
| Carteira pesquisável por cliente, razão social, documento e celular | [DIVERGE]: um campo, "Nome ou documento"; a busca vai ao servidor e volta tudo; Celular sempre "N/D" |
| Coluna Bird ID e ações | Confirmada: "BirdID" (Ativo/Inativo), "Detalhes" e "Editar" |
| Cards de clientes, indicações, negociações e licenças ativas | Confirmada: "Clientes", "Indicações", "Em negociação", "Viraram licença"; [CÓDIGO] só o primeiro vem da API; os outros, da amostra fixa (4.5) |
| Gráfico mensal e conversão indicada → em negociação → licença ativa | Confirmada: "Indicações por mês" (mai a out/2026) e "Funil de indicações" com o percentual sobre a etapa anterior |
| Mesmo cadastro para certificação e Notas | [NÃO CONFERIDO]: no mock são listas separadas (`/persons` aqui, empresas do Notas em 3.10), sem ligação visível |
| Cadastro PF/PJ e campos PF | Confirmada (abaixo) |

- **Estrutura.** Cards não clicáveis. "Meus clientes" — "Clientes cadastrados no seu escritório": link "Importar
  clientes", botão "Novo cliente", "Buscar" ("Nome ou documento"). Nome | Razão social | Documento | Celular | BirdID |
  Ações; exemplo: 10 clientes PF com Nome "N/D", o nome em "Razão social", CPF com máscara, Celular "N/D", BirdID
  "Ativo" (verde, 1) ou "Inativo" (vermelho); "Página 1 de 1 · 10 clientes". "Funil de indicações" — "Da indicação até
  a licença ativa": três barras (Indicadas; Em negociação "· 60% da etapa anterior"; Licença ativa "· 61% da etapa
  anterior"), cada uma `role="img"`. "Indicações por mês" — "Quantas indicações seu escritório fez nos últimos meses":
  área com linha (Recharts) e tabela para leitor de tela; [CÓDIGO] vazio "Nenhuma indicação nos últimos meses."

**Formulário "Cadastrar novo cliente"** (modal; sem `novalidate`; `autocomplete="new-password"` em todos os campos).
Tipo por cartões-rádio: "Pessoa Física (CPF) — Clientes com CPF" (padrão) e "Pessoa Jurídica (CNPJ) — Clientes com
CNPJ". PJ mantém todos os campos do titular e acrescenta a seção do meio.

| Seção | Campo | Tipo e máscara | Obrig. | Placeholder e comportamento |
| --- | --- | --- | --- | --- |
| Dados Pessoais | Documento do Titular | CPF 000.000.000-00 | sim | "Digite o documento do titular"; com 11 dígitos consulta `/services/cpfcnpj/?document=` |
| | Nome do Titular | texto | sim | "Digite o nome do titular"; a consulta de CPF sobrescreve |
| | E-mail | texto | sim | "nome@email.com" |
| | Data de Nascimento | `date` | sim | [CÓDIGO] a consulta de CPF também preenche |
| | Telefone | (00) 0000-0000 | não | "(00) 0000-0000" |
| | Celular | máscara "(11) 9 0000-0000" | sim | placeholder "(00) 90000-0000" |
| Dados Pessoa Jurídica | CNPJ · Razão Social · Nome Fantasia | texto | sim | "Digite o CNPJ", "Digite a razão social", "Digite o nome fantasia"; [CÓDIGO] com 14 dígitos consulta `/services/receitaws/{cnpj}` |
| Endereço | CEP | 00000-000 | sim | com 8 dígitos consulta `/services/viacep/{cep}` e preenche cidade, bairro, rua, estado e IBGE |
| | Cidade · Bairro · Rua · Número | texto | sim | "Digite a cidade", "Digite o bairro", "Digite o endereço", "000" |
| | Complemento | texto | não | "Digite o complemento (opcional)" |
| | Estado | texto | sim | "UF" |
| | IBGE | texto desabilitado | sim | "Digite o código IBGE"; só a busca de CEP preenche |

| Envio | Resultado |
| --- | --- |
| Vazio (PF e PJ) | balão nativo no primeiro campo vazio, um por vez; nenhuma chamada |
| CPF com 11 dígitos | a consulta volta vazia, apaga o nome e mostra "Required" sob ele; [CÓDIGO] "CPF não encontrado" |
| CEP | a consulta volta vazia; Cidade, Bairro, Rua, Estado e IBGE com "Required"; com o IBGE desabilitado, o cadastro não fecha |
| CEP [SIMULADO], e-mail "invalido@" e nascimento 01/01/2030 | só "E-mail inválido"; a data futura passa |
| Nascimento 10/05/2015; CPF 111.111.111-11 | passam |
| Tudo válido | abre "Confirmar cadastro" |

[CÓDIGO] Mensagens previstas e não vistas: "O documento do titular é obrigatório.", "CPF inválido. Use 11 dígitos ou o
formato XXX.XXX.XXX-XX.", "O nome do titular é obrigatório.", "O e-mail é obrigatório.", "A data de nascimento é
obrigatória.", "O número de celular é obrigatório.", "Celular deve ter 11 dígitos numéricos", "Telefone deve ter 10
dígitos numéricos", "O CEP é obrigatório.", "A cidade é obrigatória.", "O número do endereço é obrigatório.", "O
documento é obrigatório.", "O nome é obrigatório.", "O nome fantasia é obrigatório.", "Documento, nome e nome fantasia
são obrigatórios para pessoa jurídica."; na consulta, "O CPF deve ter 11 dígitos", "O CNPJ deve ter 14 dígitos", "O
CNPJ deve estar no formato válido".

- **Modais.** "Confirmar cadastro": blocos "PESSOA FÍSICA" (nome, CPF, NASCIMENTO), "CONTATO" (E-mail, Celular;
  Telefone se houver), "ENDEREÇO" (CEP, "Cidade / Estado", "Logradouro" com número), [CÓDIGO] bloco PJ; bairro, IBGE e
  complemento não aparecem; X, "Voltar" e "Confirmar cadastro". "Detalhes do cliente": nome do titular, selo "BirdID
  ativo/inativo", "Editar"; Nome, Razão social, Documento, E-mail, Celular, Telefone, Endereço, Cidade; "Vendas do
  cliente" (Protocolo | Produto | Valor | Situação | Criado em). "Editar cliente": o mesmo formulário com o documento
  desabilitado e "Atualizar"; abriu vazio, não enviado. Toast "Cliente criado com sucesso!"; [CÓDIGO] "Cliente
  atualizado com sucesso!", "Erro ao salvar cliente:", "Erro de validação: …".
- **Estados.** Com dados (10); qualquer busca devolve os 10; [CÓDIGO] carregando nos cards, "Erro ao carregar os
  clientes."; vazio não lido.
- **Fluxos.** Buscar (sem efeito); Detalhes (vendas de outros clientes); Editar (vazio); cliente PF fictício →
  "Confirmar cadastro" → `POST /persons` → `success:true` com a lista antiga → toast → a lista segue com 10, também
  depois de recarregar; PJ só até as validações.
- **Rede.** `fetchApi /persons?page[&search]` (20 por página); `POST /persons` com documento e telefones sem máscara
  e nascimento DD-MM-AAAA (4.3); [CÓDIGO] `PATCH /persons/{uuid}`. Sem exportação.
- **Celular.** Documento de 536 px; tabela de 880 px numa área de 36 px; botões e ações fora. Sem captura própria.
- **Capturas.** [padrão](evidencias/contador-certificados-clientes--padrao.jpg) ·
  [cadastro PF](evidencias/contador-certificados-clientes--cadastro-pf-validacao.jpg) ·
  [cadastro PJ](evidencias/contador-certificados-clientes--cadastro-pj-validacao.jpg)

### 3.9 Importar clientes — `contador-certificados-clientes-importacao`

`/accountant/clients/import`; link de volta "Clientes"; sobretítulo "PORTAL DO CONTADOR · CLIENTES"; texto "Traga
vários clientes de uma vez, a partir de um arquivo CSV."

| Afirmação | Situação |
| --- | --- |
| Método → Arquivo → Revisão → Resultado | Confirmada (passos numerados; concluídos ganham ✓) |
| Extrator Windows, modelo ou CSV formatado | Confirmada: "Extrair dos certificados", "Preencher o modelo" (padrão), "Já tenho o arquivo" |
| CSV com ponto e vírgula, até 5 MB | Confirmada |
| Documento sem máscara, data DD/MM/AAAA, telefone 10/11, CEP 8 | Confirmada no texto; [DIVERGE] na prática: o leitor aceita CPF com máscara e datas DD/MM/AAAA, DD-MM-AAAA ou AAAA-MM-DD; o modelo traz AAAA-MM-DD e CEP com hífen |
| Inválidas, faltantes e duplicadas antes de gravar, com correção e resultado por linha | Em parte: pendências só como "N pendência(s)"; duplicidade só contra a base, com falso positivo; repetição no arquivo não apontada; correção por "Editar linha"; resultado por linha confirmado |
| Extrator só com componente oficial | Oferecido ("Baixar extrator"; não baixado) |

- **Passo 1, Método** (botões `role="radio"`; o botão de avançar se chama "Já tenho o arquivo" nas três opções).
  "Extrair dos certificados" — "Um programa para Windows lê os certificados digitais instalados no computador e monta
  a lista de clientes."; "Como funciona": "Baixe o extrator e execute no computador onde os certificados dos clientes
  estão instalados.", "O programa lista os certificados válidos do Windows e gera um arquivo CSV com os titulares.",
  "Volte aqui e envie o CSV gerado."; aviso "O certificado só traz nome e documento do titular. Telefone, e-mail,
  nascimento e endereço vêm em branco e precisam ser completados na revisão. Funciona apenas no Windows."; "Baixar
  extrator" ([CÓDIGO] `/intercert-extrator.exe`). "Preencher o modelo" — "Baixe a planilha modelo, preencha os dados
  dos clientes e envie de volta."; passos "Baixe o modelo CSV, já com as colunas configuradas.", "Preencha no Excel,
  LibreOffice ou Google Sheets.", "Salve como CSV, com separador ponto e vírgula (;).", "Volte aqui e envie o arquivo
  preenchido."; aviso "Formato dos dados: CPF e CNPJ só com números; nascimento em DD/MM/AAAA; telefone com DDD (10 ou
  11 dígitos); CEP com 8 dígitos."; "Baixar modelo". "Já tenho o arquivo" — "Envie direto um CSV que já está no
  formato do modelo de importação."; passos "Confira se as colunas seguem o modelo de importação.", "Envie o arquivo
  na próxima etapa.", "Os dados inválidos serão sinalizados para você corrigir antes de importar."
- **Passo 2, Arquivo.** "Envie o arquivo CSV — Os dados são lidos aqui e você revisa tudo antes de importar"; área
  "Clique para selecionar ou arraste o arquivo aqui — Somente .csv, com até 5MB" (um arquivo); escolhido, mostra nome,
  tamanho ("0.3 KB") e "Remover"; "Dados inválidos ou em branco são sinalizados na revisão, onde você pode corrigir
  cada cliente antes de importar."; "Voltar" e "Analisar arquivo" ([CÓDIGO] desabilitado sem arquivo). Erros: `.txt`
  → "Apenas arquivos CSV são permitidos"; 5,3 MB → "Arquivo muito grande. Máximo: 5MB"; só "Nome;CPF" → "Erro ao
  processar o arquivo CSV" (a causa, "Headers obrigatórios faltando: Email, Data de Nascimento, Telefone, CEP,
  Numero", só no console).
- **Passo 3, Revisão** (CSV de teste com 3 linhas fictícias: uma válida, uma inválida e uma com o CPF da primeira).
  Cards "Total no arquivo 3", "Prontos para importar 2", "Com pendências 1", "CPFs já cadastrados 2"; "Revise os
  clientes — Só os clientes completos serão importados. Corrija os que têm pendências ou remova-os da lista."; # |
  Nome | CPF | E-mail | Situação | Ações, 10 por página; situações "Completo" (verde), "N pendência(s)" (laranja) e
  "Já cadastrado" (vermelho, nas três linhas); ações "Editar linha N" e "Remover linha N"; "Voltar" e "Importar 2
  clientes". A linha inválida tinha 6 pendências ([CÓDIGO] "CPF deve ter 11 dígitos", "Email inválido", "Data inválida
  (use DD/MM/YYYY)", "Telefone deve ter 10 ou 11 dígitos", "CEP deve ter 8 dígitos", Número em branco). Modal "Editar
  cliente · linha N": Nome completo*, CPF*, Data de nascimento*, E-mail*, Telefone / celular*, CEP*, Número*, CNPJ
  ("Preencha só para pessoa jurídica"); "Cancelar" e "Salvar"; os erros não são destacados. [CÓDIGO] "Remover da
  importação — Remover {nome} da lista? O cliente sai só desta importação, o arquivo não é alterado."; "Cliente
  atualizado", "Cliente removido da importação", "Nenhum cliente na lista.", "Nenhum cliente com dados completos.
  Corrija os que têm pendências.". Ao importar: "CPFs já cadastrados — 2 clientes da lista já têm cadastro no
  sistema. Se continuar, um novo cadastro será criado para cada um e os antigos permanecem." + nome e CPF + "Para não
  duplicar, feche este aviso e remova esses clientes da lista." + "Voltar à revisão" / "Importar mesmo assim".
- **Passo 4, Resultado.** "Total 2", "Importados 0", "Falhas 2", "Pulados 0"; "Detalhes por cliente — Resultado de
  cada linha do arquivo": "Linha N · {nome} — API não retornou dados válidos — Falhou"; "Revisar dados" e "Concluir". A
  lista de clientes seguiu com 10.
- **Regras do leitor [CÓDIGO].** Cabeçalhos obrigatórios Nome, CPF, Email, Data de Nascimento, Telefone, CEP, Numero;
  "CSV deve conter pelo menos o cabeçalho e uma linha de dados"; "Nenhum cliente encontrado no arquivo"; "CPF é
  obrigatório", "CPF inválido" (só para 11 dígitos iguais), "Email é obrigatório", "Data é obrigatória", "Telefone é
  obrigatório", "CEP é obrigatório"; com CNPJ (14 dígitos), "Razao Social" obrigatória; separação por `;` sem tratar
  aspas; duplicidade por `/persons?search={cpf}` para cada CPF distinto, em lotes de 5.
- **Modelo baixado.** `clientes-template.csv` (2.563 bytes):
  `CNPJ;Razao Social;Nome;CPF;Email;Data de Nascimento;Telefone;CEP;Numero;Complemento` e 29 linhas de exemplo,
  metade incompletas, com datas AAAA-MM-DD, CEP com hífen e 19 linhas PJ; sem Rua, Bairro, Cidade, UF, IBGE nem Nome
  Fantasia.
- **Rede.** `importPersonsFromCSV` (multipart: `1_isJuridical=false` e `1_editedData` com as linhas completas) →
  resultado por linha (4.3). O servidor numerou as linhas 1 e 2; a tela, 1 e 3. O CSV é lido no navegador.
- **Celular.** Documento de 501 px; "Baixar modelo" e o botão de avançar fora. Sem captura própria.
- **Capturas.** [revisão](evidencias/contador-certificados-clientes-importacao--revisao.jpg) ·
  [resultado](evidencias/contador-certificados-clientes-importacao--resultado.jpg)

### 3.10 Meus Clientes — `contador-notas-clientes`

`/accountant/notas/clients`; menu "Meus Clientes"; h1 "Painel do Contador"; texto "Cadastre empresas e acompanhe os
clientes da sua carteira."

| Afirmação | Situação |
| --- | --- |
| Cadastro com nome, e-mail de login, senha provisória e confirmação, mensalidade e descontos anual/bianual | Confirmada: sete campos, nada além (sem CNPJ, telefone nem plano) |
| 15% e 20% como exemplos | Confirmada: padrões "15" e "20" |
| Valor mínimo vem do Notas; excedente repassado via PIX | Confirmada: `getNotasAccountantMeAction` devolve `purchase_price`; "Mínimo R$ 99,90 (valor que você pagou pelo plano)" e "Você pagou R$ 99,90/mês pelo seu plano. O excedente é repassado a você via PIX." |
| "Em teste" e "Ativo" | Confirmada (exemplo: 6 Ativo, 1 Em teste) |
| Bloqueio após teste expirado, só do cliente e da sessão delegada | [NÃO CONFERIDO]: nenhuma empresa bloqueada; só o aviso do cadastro; o código não tem rótulo "Bloqueado" (4.6) |
| Tabela com empresa, e-mail, mensalidade, margem, status e ações Módulos, Vender plano, Cobranças e Acessar | Confirmada; ações habilitadas em todas as linhas |
| Cobranças leva a Vendas de Planos | Confirmada; sem parâmetro, a empresa se perde |
| Seletor de módulos com nomes de empresas | Confirmada (modal Módulos) |
| Venda por empresa, modal em duas etapas, "Vale até" em mês/ano com janela de 12 meses | Confirmada: "Vender plano a {empresa}" / "Etapa 1 de 2: plano e período"; 11/2026 a 10/2027, padrão no mês corrente |
| Valor fixo não editável; a demo não avançou | Confirmada ("Preço fixo: não pode ser alterado"; [CÓDIGO] editável com `edit_sale`, com piso no custo); não avança, causa em 7.4 |

- **Estrutura.** Sem abas, busca, filtros, ordenação, cards ou gráficos (a listagem aceita `search`, mas a tela não
  usa). Cartão "Cadastrar Nova Empresa (Cliente)", recolhido; "Nova empresa" (`aria-expanded`) abre e vira
  "Recolher"; recolhido, o conteúdo fica `aria-hidden` e `inert`. Cartão "Empresas Gerenciadas" com "N empresa(s)".
  Empresa | E-mail | Mensalidade | Sua margem ("+ R$ 50,00" em verde; [CÓDIGO] "—" com mensalidade 0) | Status |
  Ações; "Página 1 de 1 · 7 empresas" (troca de página [NÃO CONFERIDO]). Ações: "Módulos" ([CÓDIGO] "Em breve" sem
  tratador), "Vender plano" (`aria-label` "Vender plano a {empresa}"), "Cobranças" ("Ver as cobranças de {empresa}"),
  "Acessar" ("Acessar como {empresa}"; [CÓDIGO] "Acessando..." e todos travados durante a chamada).

**Formulário "Cadastrar nova empresa"** (`novalidate`). Aviso azul: "Todo cliente novo começa com um teste grátis.
Depois dele o acesso do cliente (e o seu, ao acessar como cliente) fica bloqueado até o pagamento de um plano."

| Grupo | Campo | Tipo | Obrig. | Padrão e ajuda | Mensagens |
| --- | --- | --- | --- | --- | --- |
| Acesso do cliente | Nome da empresa | texto | sim, sem asterisco | 2 a 255 | "Informe o nome da empresa"; [CÓDIGO] "Use até 255 caracteres" |
| | E-mail de login | `email` | sim, sem asterisco | — | "Informe um e-mail válido" (também "abc", "a@b", "a@b.c") |
| | Senha provisória | `password` | sim, sem asterisco | sem mostrar nem medidor | "A senha precisa de ao menos 6 caracteres" |
| | Confirmar senha | `password` | sim, sem asterisco | — | "Confirme a senha"; "As senhas não conferem" |
| Precificação | Mensalidade (R$) | texto decimal | sim, com asterisco | "99,90" (o mínimo); "Mínimo R$ 99,90 (valor que você pagou pelo plano)" | "Informe a mensalidade"; "Mínimo R$ 99,90"; "Use no máximo 2 casas decimais" |
| | Desc. Anual (%) | texto decimal | sim, sem asterisco | "15" | "Informe o desconto anual"; "Use um valor de 0 a 50" |
| | Desc. Bianual (%) | texto decimal | sim, sem asterisco | "20" | "Informe o desconto bianual"; "Use um valor de 0 a 50" |

Linha viva (`aria-live=polite`) "Sua margem: + R$ X por mês", recalculada a cada tecla; some sem número. [SIMULADO] sem
o preço de compra, o rodapé vira "O valor mínimo da mensalidade é conferido pelo Notas ao cadastrar. O excedente é
repassado a você via PIX." Nada é validado antes do primeiro envio; depois, a cada tecla; erro em `<p>` vermelho sob o
campo. Envio vazio mostra quatro mensagens e não chama a rede. Desconto com decimal é aceito. [CÓDIGO] esquema:
mensalidade ≥ 0 com 2 casas, desconto de 0 a 50 ("O desconto máximo é 50%"); erros do servidor mapeados de volta.

**Modal "Módulos de {empresa}"** (fecha no X "Fechar", "Cancelar", Esc e clique fora): "Marque os módulos contratados
por esta empresa."; caixas com os nomes das 7 empresas, desmarcadas; "Cancelar" e "Salvar". [CÓDIGO] com dados reais:
nome, descrição, "R$ X/mês" e selo "No plano" (marcado e travado); "Carregando módulos...", "Erro ao carregar os
módulos." + "Tentar novamente", "Nenhum módulo disponível para esta empresa.", "Esta empresa está no período de teste
grátis.", "Erro ao salvar os módulos.".

**Modal "Vender plano a {empresa}".** Etapa 1:

| Campo | Tipo | Obrig. | Opções, padrão e ajuda |
| --- | --- | --- | --- |
| Plano | select `plan_uuid` | sim | "Selecione o plano" e duas opções "Plano" sem valor |
| Vale até (mês/ano) | select `billing_period` | sim | 11/2026 (padrão) a 10/2027; "O plano fica liberado para o cliente neste mês" |
| Valor da venda (R$) | texto desabilitado | não | vazio; "Preço fixo: não pode ser alterado" |

"Cancelar" e "Próximo". Sem plano, com qualquer opção, com outro mês ou com Enter: "Escolha o plano", sem chamada.
**Parou aqui** [NÃO CONFERIDO: a etapa 2 não abre no mock]. [CÓDIGO] preço editável: "Informe o valor da venda",
"Informe um valor válido", "O preço não pode ser negativo", "O valor máximo é …", "O preço não pode ser menor que o seu
custo (R$ X)", "Use no máximo 2 casas decimais"; sem planos, "Você ainda não tem planos do Notas para vender. Peça a
quem lhe vendeu o plano para associá-lo a você."; erro, "Erro ao carregar os seus planos.".
Etapa 2 [CÓDIGO e DOM oculto], "Etapa 2 de 2: dados de cobrança do cliente", com "Voltar" e "Criar venda de
{mm/aaaa}" ("Criando..."):

| Campo | Obrig. | Máscara e limite | Mensagem |
| --- | --- | --- | --- |
| Nome ou razão social | sim | 100; vem com o nome da empresa | "Informe o nome"; "Use até 100 caracteres" |
| E-mail | sim | 100; vem com o e-mail da empresa | "Informe um e-mail válido" |
| CPF ou CNPJ | sim | máscara, 18 | "Informe um CPF ou CNPJ válido" |
| Nascimento ou abertura | sim | `date` | "Informe uma data de nascimento ou abertura válida (não futura)" |
| Celular · Telefone (opcional) | sim · não | máscara, 16 | "Informe o celular com DDD e o 9 na frente"; "Informe o telefone com DDD" |
| CEP | sim | máscara, 9; "Preenche cidade, estado e bairro"; ao sair chama `lookupNotasCepAction` | "O CEP tem 8 números" |
| Cidade · UF · Código IBGE | sim | 50 · 2 · 7 dígitos | "Informe a cidade"; "Use a sigla de um estado (ex.: SP)"; "O código IBGE tem 7 números" |
| Bairro · Endereço · Número | sim | 50 | "Informe o bairro"; "Informe o endereço"; "Informe o número" |
| Complemento | não | 100 | "Use até 100 caracteres" |

Depois: `createNotasClientSaleAction {plan_uuid, notas_client_id, billing_period, price? (só se editável e diferente),
client}` e o modal "Forma de pagamento" (3.12).

- **Avisos.** Faixa verde `role=status` "Empresa cadastrada." depois de salvar. [CÓDIGO] "{nome} foi cadastrado.
  Deseja vender um plano a ele?" ("Agora não" / "Vender plano"), só quando a criação devolve o registro; "Venda
  criada. Confirme a forma de pagamento em Vendas de Planos." ao fechar o pagamento sem confirmar; "Erro ao acessar o
  cliente.". Nenhuma confirmação antes de Acessar, Salvar módulos ou Cadastrar.

| Estado | O que apareceu |
| --- | --- |
| Carregando [SIMULADO] | 5 linhas-esqueleto, `aria-busy`, opacidade 60%, "0 empresa(s)" |
| Vazio [SIMULADO] | "Nenhuma empresa cadastrada ainda.", sem paginação |
| Erro [SIMULADO] | "Erro ao carregar os clientes." + "Tentar novamente" |
| 403 [SIMULADO] | "Sua conta ainda não está vinculada ao Notas. Peça a liberação do acesso para cadastrar e ver seus clientes." e tabela vazia; o formulário continua disponível |

- **Situações.** Vistas "Ativo" (verde) e "Em teste" (azul); as demais e a derivação em 4.6. A tela não mostra a data
  final do teste (o dado tem `assinatura.expira_em`) e não muda a situação.
- **Fluxos.** (A) Empresa fictícia (mensalidade 129,90, margem "+ R$ 30,00") → `createNotasClientAction` com a senha
  em texto puro → resposta com a lista de 7 → formulário limpa e recolhe, "Empresa cadastrada." → nada muda, nem depois
  de recarregar. (B) Módulos salvos vazios (`[7, []]`) e com 2 marcados (`[7, ["1","3"]]`, ids de empresas como
  chaves de módulo): fecha sem mensagem; reaberto, tudo desmarcado. (C) Vender plano: parou na etapa 1. (D) Cobranças
  → `/accountant/notas/plan-sales`, sem filtro. (E) Acessar → 3.20.
- **Rede.** `listNotasClientsAction [{page:1, per_page:15}]`; `getNotasAccountantMeAction []`;
  `createNotasClientAction [{name, email, password, password_confirmation, custom_monthly_price, annual_discount,
  biennial_discount}]`; `getNotasClientModulesAction [id]` e `updateNotasClientModulesAction [id, [chaves]]`;
  `listNotasUserPlansAction []`; `accessNotasClientAction [id]`. Cadastro, módulos e acesso respondem com a lista de
  empresas (7.4). Sem exportação.
- **Celular.** Título cortado; tabela de 1115 px numa faixa de 36 px; os modais renderizam bem (358 px), mas os botões
  que os abrem ficam fora da área.
- **Capturas.** [padrão](evidencias/contador-notas-clientes--padrao.jpg) ·
  [validação do cadastro](evidencias/contador-notas-clientes--cadastro-validacao.jpg) ·
  [salvo sem persistir](evidencias/contador-notas-clientes--cadastro-salvo-sem-persistir.jpg) ·
  [módulos](evidencias/contador-notas-clientes--modal-modulos.jpg) ·
  [vender plano, etapa 1](evidencias/contador-notas-clientes--vender-plano-etapa-1-validacao.jpg) ·
  [vender plano, celular](evidencias/contador-notas-clientes--vender-plano-etapa-1-390.jpg) ·
  [celular](evidencias/contador-notas-clientes--padrao-390.jpg)

### 3.11 Notas dos Clientes — `contador-notas-documentos`

`/accountant/notas/invoices`; menu "Notas dos Clientes"; h1 "Notas Fiscais dos Clientes".

| Afirmação | Situação |
| --- | --- |
| Consulta por cliente, período, status (Autorizada, Processando, Cancelada, Rejeitada) e tipo (NF-e/NFC-e) | Confirmada, mais "Todos"; [CÓDIGO] a tela rotula "NFS-e", sem opção no filtro |
| Cliente, número, série, tipo, status, emissão e ações | Confirmada nos cabeçalhos; nas linhas do mock só Status tem conteúdo (7.4) |
| Ações documentais do provedor | "PDF" e "XML" |
| Limpar restaura o filtro padrão | Confirmada: zera os cinco campos e busca sem filtro |
| Visão da carteira, sem emissão ou cancelamento | Confirmada nesta tela; a área "Acessando como" emite (3.20) |
| Dados vêm do Notas | Coerente com os textos ("O Notas não devolveu…"); sem serviço real |

- **Estrutura.** Formulário "Filtros de busca": Cliente (select, "Todos os clientes" + as empresas, valor = id), Status
  (Todos, Autorizada, Processando, Cancelada, Rejeitada; valores `autorizada`, `processando`, `cancelada`,
  `rejeitada`), Tipo (Todos, NF-e `NFe`, NFC-e `NFCe`), Data inicial e Data final (`date`), todos vazios por padrão
  (toda a carteira, sem período); "Limpar" e "Filtrar"; o filtro só vale com "Filtrar" ou Enter. Sem busca livre nem
  ordenação. Cliente | Número | Série | Tipo | Status | Emissão | Ações; exemplo: 5 linhas "— | — | — | — | Authorized |
  — | PDF XML"; "Página 1 de 1 · 5 notas". Ações "PDF" e "XML" (`aria-label` "Baixar PDF da nota —"); [CÓDIGO]
  desabilitadas com "Nota sem XML no Notas"; "Baixando..." e as demais travam. Sem cards nem total (o dado traz
  `value`).
- **Validação.** Nenhuma: período invertido e futuro vão sem aviso; [CÓDIGO] com uma data só, a outra vira 1970-01-01
  ou 2999-12-31.
- **Avisos** (faixa acima da tabela): "O Notas não devolveu o PDF desta nota." e "O Notas não devolveu o XML desta
  nota." (`role=alert`); [CÓDIGO] "PDF da nota {número} baixado." / "XML da nota {número} baixado." (`role=status`),
  "Erro ao baixar o PDF da nota." / "Erro ao baixar o XML da nota.".

| Estado | O que apareceu |
| --- | --- |
| Carregando [SIMULADO] | 5 linhas-esqueleto; filtros utilizáveis |
| Vazio [SIMULADO] | "Nenhuma nota encontrada." (pelos filtros não se chega: o mock devolve as mesmas 5) |
| Erro [SIMULADO] | "Erro ao carregar as notas." + "Tentar novamente" |
| 403 [SIMULADO] | "Sua conta ainda não está vinculada ao Notas. Peça a liberação do acesso para ver as notas dos seus clientes." + "Nenhuma nota encontrada." |

- **Situações** [CÓDIGO]. Selo pelo começo do valor: "autoriz" verde, "cancel" cinza, "rejeit" ou "denega" vermelho,
  outro laranja; rótulo do filtro quando o valor bate, senão o texto cru com inicial maiúscula (o mock manda
  `authorized` e sai "Authorized" em laranja). Sem mudança de situação.
- **Fluxos.** Filtrar por cliente, status, tipo e período (`{page:1, per_page:15, client_id:3, status:"cancelada",
  tipo:"NFCe", start_date, end_date}`): sempre as mesmas 5; Limpar; recarregar apaga os filtros. PDF e XML:
  `downloadNotasInvoiceFileAction(1, "pdf"|"xml", undefined)` devolve a lista em vez do arquivo e aparece o aviso.
- **Downloads.** Um a um; [CÓDIGO] resposta `{base64, arquivo, tipo}`, salva como `arquivo` ou `nota-{número}.pdf` /
  `.xml` [NÃO CONFERIDO: o mock não devolve arquivo]. Sem lote, exportação ou impressão.
- **Rede.** `listNotasClientsAction [{per_page:100}]` para o select (60 s em memória [CÓDIGO]);
  `listNotasInvoicesAction [{page, per_page:15, client_id?, status?, tipo?, start_date?, end_date?}]`; formatos em 4.6.
- **Celular.** Filtros em colunas de 36 a 56 px; tabela de 640 px numa faixa de 36 px; PDF e XML fora.
- **Capturas.** [padrão](evidencias/contador-notas-documentos--padrao.jpg) ·
  [erro de download](evidencias/contador-notas-documentos--erro-download.jpg) ·
  [celular](evidencias/contador-notas-documentos--padrao-390.jpg)

### 3.12 Vendas de Planos — `contador-notas-vendas`

`/accountant/notas/plan-sales`; destino de "Cobranças". Texto "Planos do Notas vendidos aos seus clientes, mês a mês."

| Afirmação | Situação |
| --- | --- |
| Cliente, plano, validade, valor, situação e ações | Confirmada nos cabeçalhos: Cliente, Plano, Vale até, Valor, Situação, Ações |
| Atalho de volta para Meus Clientes | Confirmada: "Vender em Meus Clientes" |
| Pagamento confirmado ativa ou prorroga, sem duplicar no reenvio | [NÃO CONFERIDO]: nenhuma venda no mock |

- **Estrutura.** Sem abas, filtros, busca, ordenação, cards ou gráficos. Tabela vazia: "Nenhuma venda de plano aos
  clientes.". [CÓDIGO] Cliente (nome e e-mail), Plano, Vale até (mm/aaaa), Valor, Situação (selo + erro de liberação
  em vermelho) e Ações; 15 por página, "Página X de Y · N vendas".
- **Situações e ações [CÓDIGO].** Aguardando confirmação (laranja): Confirmar, Cancelar. Aguardando pagamento
  (laranja): Cobrança, Cancelar. Pago, liberando o app (azul): nenhuma. Pago, liberação com erro (vermelho, + texto do
  erro): Liberar (`aria-label` "Tentar liberar {cliente} de novo"). Concluída (verde): nenhuma. Derivação em 4.6.
- **Modais [CÓDIGO; nenhum abriu].** "Forma de pagamento" (vira "Nova cobrança" na recobrança e "Cobrança gerada"
  depois): "{plano} para {cliente}, até {mm/aaaa} · {valor}"; "Forma de pagamento" (obrigatória, de
  `listPaymentsMethodsLinked`; "Carregando..." / "Selecione"), "Parcelamento" (com mais de uma regra; "{regra} (até
  Nx)") e "Número de parcelas" ("1x", "2x"…); "Escolha a forma de pagamento e o parcelamento.", "Nenhuma forma de
  pagamento liberada para a sua conta.", "Erro ao carregar as formas de pagamento."; "Confirmar depois" e "Confirmar
  venda" ("Gerando..."), na recobrança "Voltar" e "Gerar nova cobrança"; depois, "Venda confirmada." ou "Nova cobrança
  gerada.", os dados da cobrança e "Concluir". "Cobrança de {cliente}": a cobrança corrente (PIX com QR e chave,
  boleto com linha digitável ou link) ou "Esta venda ainda não tem cobrança. Gere uma nova cobrança."; "Fechar" e "Nova
  cobrança"; "Erro ao carregar o boleto", "Erro ao carregar o link", "Cobrança sem dados de pagamento — Esta cobrança
  não trouxe PIX, boleto nem link. Gere uma nova cobrança.". "Cancelar venda": "Cancelar a venda de {plano} para
  {cliente}? As cobranças pendentes serão canceladas e a venda, excluída." ("Voltar" / "Cancelar venda"). Retornos:
  "Venda criada.", "Venda confirmada.", "Nova cobrança gerada.", "Venda cancelada.", "Cliente liberado.", "Erro ao
  confirmar a venda.", "Erro ao gerar a nova cobrança.", "Erro ao cancelar a venda.", "Erro ao liberar o cliente no
  Notas.".

| Estado | O que apareceu |
| --- | --- |
| Padrão = vazio | "Nenhuma venda de plano aos clientes." |
| Carregando [SIMULADO] | 5 linhas-esqueleto |
| Erro [SIMULADO] | "Erro ao carregar as vendas." + "Tentar novamente" |
| 403 [SIMULADO] | o texto cru "Forbidden" + "Tentar novamente" |

- **Fluxos.** Chegada por "Cobranças" ou pelo menu (mesma lista, sem recorte); "Vender em Meus Clientes" volta.
  Confirmar, cobrança, recobrança, liberar e cancelar: [NÃO CONFERIDO: não há linha].
- **Rede.** `listNotasClientSalesAction [{page:1}]` → vazio. [CÓDIGO] `confirmNotasClientSaleAction(uuid,
  {payment_method_installment, installments?}, recobrança)`, `cancelNotasClientSaleAction(uuid)`,
  `fulfillNotasClientSaleAction(uuid)`. Sem exportação; PIX, boleto e link só no modal de cobrança [CÓDIGO].
- **Celular.** Título em três linhas; tabela de 640 px numa faixa de 86 px.
- **Capturas.** [vazio](evidencias/contador-notas-vendas--vazio.jpg)

### 3.13 Dashboard Financeiro — `contador-notas-financeiro-dashboard`

`/accountant/notas/financial`. Texto "Contas a receber, margens e comissões da sua carteira."

| Afirmação | Situação |
| --- | --- |
| Total a receber, vencido, inadimplentes, total em uso e maiores devedores | Confirmada: "Valor total a receber", "Valor vencido", "Clientes inadimplentes", "Total em uso", "Maiores devedores" |
| Clientes, projeção, a receber e recebido | Confirmada: "Clientes", "Projeção mensal", "A receber", "Já recebido" |
| Regra de projeção declarada | Confirmada, texto literal abaixo (6.8) |
| Resumo por mês com receita total, retido pela plataforma e comissão | Confirmada: "Receita total (clientes)", "Retido pela plataforma", "Sua comissão" |
| Margens: mensalidade, custo, margem, descontos e status | Confirmada: Cliente, Mensalidade, Seu custo, Sua margem, Desc. anual, Desc. bianual, Status |
| Histórico: data, cliente, pago, plataforma, comissão e situação | Colunas confirmadas (Data, Cliente, Total pago, Plataforma, Sua comissão, Status); linhas [NÃO CONFERIDO]: vazio |

- **Estrutura.** Sem abas, gráficos, ordenação, filtro, busca ou paginação nas tabelas; o único filtro é o mês do
  resumo. Seção "Contas a receber", com o botão-link "DRE dos clientes" e o texto "Mensalidades dos seus clientes.
  Vencimento = data de validade do acesso; quem nunca pagou vence na data do cadastro. Cada 30 dias de atraso conta uma
  fatura." Cards (zerados no mock): "Valor total a receber" com "Vencido + a vencer em 30 dias (R$ X)" (X é só a parte a
  vencer); "Valor vencido" com "Mensalidades em atraso"; "Clientes inadimplentes" com "N% dos clientes cobrados";
  "Total em uso" com "N cliente(s)" e "Em dia · R$ X/mês" ou "N em atraso". "Maiores devedores": "N inadimplente(s)",
  vazio "Nenhum cliente em atraso."; [SIMULADO] nome e "R$ 200,00 · 2 mensalidade(s)", sem link. Segunda fileira, a
  mesma do bloco Notas da Visão geral: "Clientes" ("de N total"), "Projeção mensal" ("sua margem líquida"), "A receber"
  ("comissões pendentes"), "Já recebido" ("total acumulado"). "Resumo do Mês (novembro/2026)": formulário "Escolher
  mês" com "Mês" (`month`, padrão o corrente, opcional) e "Filtrar", e os três cards do resumo. "Clientes e Margens":
  Cliente (nome e e-mail) | Mensalidade | Seu custo | Sua margem | Desc. anual | Desc. bianual | Status; exemplo: as 7
  empresas, custo único, descontos 0%, todas "Ativo"; [CÓDIGO] vazio "Nenhum cliente cadastrado ainda."; sem ações;
  até 100 clientes. "Seu custo" é o `purchase_price` da conta ("—" sem ele); margem em 6.1. "Histórico de Comissões":
  vazio "Nenhuma comissão registrada ainda."; [SIMULADO] datas e selos "Recebida" (verde) e "Pendente" (laranja), só
  as recentes.
- **Formulário.** "Escolher mês" vazio não chama o servidor, tira o mês do título e mantém os números; mês futuro é
  aceito; sem mensagem.
- **Aviso [CÓDIGO, nunca aparece: `split` fixo em nulo].** "PIX cadastrado — split inativo", "Cnpj: <documento>",
  "Cadastre seus dados bancários para ativar o split automático." e "Ativar Split" → rota de Minha Chave PIX.
- **Estados.** Vazio: o do mock. Carregando [SIMULADO]: indicador `role="status"` nos cards e "Carregando..." nos
  devedores. [CÓDIGO] erro "Erro ao carregar o dashboard." + "Tentar novamente"; 403 "Sua conta ainda não está
  vinculada ao Notas. Peça a liberação do acesso para ver o financeiro dos seus clientes.".
- **Situações.** Cliente "Ativo" (verde) ou "Inativo" (cinza), pelas mesmas chaves de 4.6; "em teste" não é
  distinguido. Comissão "Recebida" (`paid`) ou "Pendente" (qualquer outro valor).
- **Fluxos.** Trocar o mês e "Filtrar" → `{month:"2026-10"}` e o título "(outubro/2026)", mas os dados seguem de
  novembro; "DRE dos clientes" → DRE consolidada.
- **Rede.** `getNotasFinancialDashboardAction [{"month":"2026-11"},100]` → `{dashboard:{success,data},
  clients:{success,data[],pagination}}`, com `dashboard.data` num formato que a tela não lê (4.7);
  `getNotasAccountantMeAction`.
- **Celular.** Página de 4.982 px de altura; tabelas de 805 e 640 px em faixas de 36 px.
- **Capturas.** [padrão](evidencias/contador-notas-financeiro-dashboard--padrao.jpg)

### 3.14 DRE dos Clientes — `contador-notas-financeiro-dre`

`/accountant/notas/financial/dre`, aceita `?client=<id>`; menu "DRE dos Clientes"; h1 "DRE - Demonstrativo de
Resultado"; texto "Resultado do período, consolidado ou por cliente."

| Afirmação | Situação |
| --- | --- |
| Consolidado ou empresa específica; período inicial e final; atalhos Este mês, Mês anterior, Trimestre e Ano | Confirmados |
| Conta, valor e AV % | Colunas confirmadas; linhas [NÃO CONFERIDO]: sempre "Sem movimentação no período." |
| Imprimir/PDF | Confirmada: chama a impressão do navegador |
| Base do AV % e denominador zero | [NÃO CONFERIDO]; [CÓDIGO] o percentual vem pronto do servidor (6.9) |
| "DRE deste cliente" abre já filtrada | Confirmada: `?client=3` seleciona o cliente e o título vira "DRE — {CLIENTE}" |
| Atalho DRE do Financeiro do Escritório aponta para a DRE dos clientes | Confirmada |

- **Estrutura.** Link "Dashboard financeiro" (seta para a esquerda). Formulário "Filtros do DRE": Cliente ("Todos
  (consolidado)", padrão, e as empresas), De e Até (primeiro e último dia do mês corrente), grupo de botões Período
  (`aria-pressed`: "Este mês" marcado, "Mês anterior", "Trimestre", "Ano") e "Gerar DRE". O atalho aplica e consulta na
  hora; cliente e datas só com "Gerar DRE"; fica marcado o atalho que coincide com o período aplicado. Com hoje =
  29/11/2026: Este mês 01/11–30/11; Mês anterior 01/10–31/10; Trimestre 01/10–31/12 (o civil, com dias futuros); Ano
  01/01–31/12. Cartão do resultado: "DRE - Demonstrativo de Resultado do Exercício"; "DRE Consolidado — N cliente(s)"
  ou "DRE — {CLIENTE}"; "Período: dd/mm/aaaa a dd/mm/aaaa"; "Imprimir / PDF"; Conta | Valor | AV %. [SIMULADO] com
  dados: linha de detalhe recuada e cinza, subtotal em negrito com filetes, resultado com fonte maior e filete duplo,
  negativo "R$ −250,50", AV % com uma casa ("25,1%"), "—" se ausente, "0,0%" se zero; rodapé "Composição: Qtd
  lançamentos 3 · Deduções lançadas R$ 10,00."; "Comparativo com o período anterior" ("Anterior: …"; Conta | Atual |
  Anterior | Variação, com Receita bruta, Receita líquida, Lucro bruto, Resultado operacional, Resultado líquido e
  Margem líquida); "Resultado por cliente", só no consolidado (Cliente com link `?client=<id>`, Receita bruta,
  Resultado líquido, Margem líquida; [CÓDIGO] vazio "Nenhum cliente com movimentação no período.").
- **Validação.** Nenhuma: período invertido aceito e exibido como veio; datas vazias vão sem período e o "Período" some;
  só "De" não faz nada.
- **Estados.** Vazio: "Sem movimentação no período.". Carregando: cartão esmaecido com `aria-busy`. Erro (rede cortada):
  "Erro ao carregar a DRE." + "Tentar novamente". 403 [SIMULADO]: "Sua conta ainda não está vinculada ao Notas. Peça a
  liberação do acesso para ver a DRE.", com filtros e tabela vazia.
- **Fluxos.** A primeira chamada vai sem período (o servidor decide; a tela presume o mês); atalho
  (`{"inicio":"2026-10-01","fim":"2026-10-31"}`); cliente + "Gerar DRE" (`client_id`); `?client=999` vai ao servidor
  como `client_id: 999` e o título fica "DRE Consolidado".
- **Impressão.** `window.print()`, sem download nem janela; na impressão somem menu, cabeçalho, filtros, link e botão.
  O PDF depende do "Salvar como PDF" do navegador; nome do arquivo [NÃO CONFERIDO].
- **Rede.** `getNotasDreAction [{inicio?, fim?, client_id?}]` → vazio; formato esperado em 4.7.
- **Celular.** Atalhos sob o menu lateral; tabela numa faixa de 86 px.
- **Capturas.** [padrão](evidencias/contador-notas-financeiro-dre--padrao.jpg) ·
  [erro de rede](evidencias/contador-notas-financeiro-dre--erro-rede.jpg)

### 3.15 Financeiro dos Clientes — `contador-notas-financeiro-clientes`

`/accountant/notas/financial/clients`. Texto "Movimentações e saldos de cada cliente da sua carteira."

| Afirmação | Situação |
| --- | --- |
| Somente leitura | Confirmada: "N lançamento(s) · somente leitura", sem ações nem inclusão |
| Cliente, vencimento de/até, tipo e situação | Confirmada |
| Cards de receitas, despesas, resultado, em aberto e vencidos | Confirmada: "Receitas (mês)", "Despesas (mês)", "Resultado (mês)", "Em aberto", "Vencidos" |
| Movimentações com descrição, vencimento, valor e status | Colunas confirmadas; linhas [NÃO CONFERIDO]: vazias para todos |

- **Estrutura.** Formulário "Filtros do financeiro dos clientes": Cliente (as empresas; padrão a primeira; sem
  "Todos"), "Vencimento de" e "até" (`date`), Tipo (Todos, Receitas, Despesas), Situação (Todas, Em aberto, Pagas,
  Vencidas), "Filtrar" e o link "DRE deste cliente" (→ DRE com `?client=<id>`). O cliente aplica na hora; os demais só
  com "Filtrar" e só no navegador, sobre as últimas movimentações [CÓDIGO]. Sem "Limpar". Cards zerados, com "Sem
  movimento no mês" e "Nada em aberto"; [SIMULADO] "Margem de 66,7%" (resultado ÷ receitas; sem receitas, "Sem
  receitas no mês"), "Vence hoje: R$ X" e "Até 7 dias: R$ X"; o "(mês)" é o corrente e os cards não seguem os filtros.
  Tabela "Movimentações — {CLIENTE}": Descrição | Vencimento | Valor | Status; vazio "Nenhum lançamento nos filtros
  escolhidos."; [SIMULADO] "Entrada" (verde) ou "Saída" (vermelho) sob a descrição. Sem paginação nem ordenação.
- **Validação.** Nenhuma; período invertido aceito.
- **Estados.** Vazio: o do mock. Carregando: cards em R$ 0,00 sem indicador. Erro (rede cortada): "Erro ao carregar o
  financeiro do cliente." + "Tentar novamente". [CÓDIGO] 403: "Sua conta ainda não está vinculada ao Notas.".
- **Situações [SIMULADO].** Pago (verde), Pendente (laranja), Atrasado (vermelho), Parcial (azul), Cancelado (cinza);
  "Em aberto" = pendente + parcial, "Pagas" = pago, "Vencidas" = atrasado; cancelado só em "Todas".
- **Fluxos e rede.** Trocar o cliente chama `getNotasDashboardAction [{}, idCliente]`, que devolve o mesmo painel de
  escritório para qualquer cliente (4.7); filtrar não chama nada; "DRE deste cliente" abre a DRE filtrada.
- **Celular.** Título e tabela de 640 px passam da área; tabela numa faixa de 36 px.
- **Capturas.** [padrão](evidencias/contador-notas-financeiro-clientes--padrao.jpg)

### 3.16 Financeiro do Escritório — `contador-notas-financeiro-escritorio`

`/accountant/notas/financial/office`. Texto "Receitas, despesas e caixa do seu escritório."

| Afirmação | Situação |
| --- | --- |
| Receitas e despesas do mês, lucro previsto e saldo real | Confirmada: "Receitas (mês)", "Despesas (mês)", "Lucro previsto", "Saldo em caixa (real)" |
| Busca, calendário (anterior, próximo, hoje, resumo, dia), novo lançamento | Confirmados |
| Lista com ações autorizadas | [NÃO CONFERIDO] com dados do mock (lista vazia); [SIMULADO] Baixar, Editar, Excluir |
| Relatório desabilitado | Confirmada ("Em breve" só no `title`) |
| Campos do formulário, frequências e 2 a 60 parcelas | Confirmados; a mais, "Repete até", e "Não repete" como padrão; forma de pagamento é texto livre |
| Valor total x por parcela, baixas, mudança de vencimento | [NÃO CONFERIDO]: nada persiste |

- **Estrutura.** Cards Receitas (verde), Despesas (vermelho), Lucro previsto (azul; vermelho se negativo), Saldo em
  caixa (real); regra em 6.10. "Movimentações": busca ("Buscar movimentações", "Buscar..."; 350 ms; volta à página 1),
  "Calendário", "Relatório" (desabilitado), "DRE" (→ DRE dos clientes) e "Novo Lançamento"; sem filtros de tipo,
  situação ou período. Descrição | Vencimento | Valor | Status | Ações; vazio "Nenhuma movimentação encontrada."; ordem
  fixa por vencimento decrescente; [SIMULADO] despesa "− R$ 40,00" em vermelho, receita em verde, "Página 1 de 3 · 40
  movimentações". Parcela e recorrência não aparecem. Ações [SIMULADO], sem estado desabilitado: Baixar só em Em aberto
  e Vencido; Editar e Excluir em todas ("Dar baixa em {descrição}", "Editar {descrição}", "Excluir {descrição}").

**Formulário "Novo lançamento"** (modal "Dados do lançamento"; asterisco só visual, sem `required`):

| Campo | Tipo | Obrig. | Padrão | Limites e ajuda |
| --- | --- | --- | --- | --- |
| Descrição | texto | sim | — | até 255 |
| Tipo | select | — | Receita | Receita, Despesa |
| Valor (R$) | texto decimal, sem máscara | sim | — | aceita "1,23" e "1.234,56"; "12.5" vira 12,50 |
| Vencimento | data | sim | — | — |
| Forma de pagamento · Nº do documento | texto livre | não | — | até 50; ajuda "Ex.: PIX, boleto" na forma |
| Repetição | select | — | Não repete | Diária, Semanal, Quinzenal, Mensal, Bimestral, Trimestral, Semestral, Anual |
| Repete até | data | não | — | só com repetição |
| Parcelas | texto numérico | não | — | "De 2 a 60; em branco = lançamento único" |
| Observações | área de texto | não | — | até 1000 |
| Já foi pago (cadastrar com baixa) | caixa | não | desmarcada | só no cadastro |

"Cancelar" e "Cadastrar lançamento" ("Salvando..."); [CÓDIGO] fecha também no X, com Esc e clique fora. Mensagens
(nada sai com erro): "Informe a descrição"; "Informe um valor a partir de R$ 0,01" (vazio, "abc", 0, −5); "Use no
máximo 2 casas decimais" ("1,234"); "O valor máximo é R$ 9.999.999.999.999,99"; "Informe o vencimento"; "Use de 2 a 60
parcelas" (1, 61, "2,5", "abc"); "A repetição deve terminar depois do vencimento"; [CÓDIGO] "Use até 255 caracteres",
"Use até 50 caracteres", "Use até 1000 caracteres", "Data inválida" e "Erro ao salvar o lançamento." com os erros por
campo. "Editar lançamento" [SIMULADO]: o mesmo modal com "Salvar alterações", sem Parcelas e "Já foi pago".

- **Modais.** "Calendário": "Mês anterior", "Próximo mês", "Novembro/2026", "Hoje"; "Receitas R$ X · Despesas R$ X ·
  Resultado R$ X" do mês; grade DOM a SÁB (tabela "Vencimentos de novembro/2026"), cada dia um botão ("Dia 29: 0
  lançamentos"), hoje em círculo azul; "Selecione um dia para ver os lançamentos." → "Lançamentos de 29/11/2026" /
  "Nenhum lançamento neste dia."; "Fechar", Esc. [SIMULADO] até 2 descrições por dia (receita verde, despesa vermelha,
  cancelado riscado) e "+2"; lista do dia com descrição, valor e selo; só consulta. [CÓDIGO] "Carregando
  lançamentos...", "Erro ao carregar o calendário.". "Dar baixa" [SIMULADO]: "Marcar {descrição} (R$ 100,00) como
  pago?", "Voltar" e "Dar baixa" ("Baixando..."), sem data, valor ou forma. "Excluir lançamento" [SIMULADO]: "Excluir
  {descrição}? Ele deixa de aparecer no financeiro.", "Voltar" e "Excluir". Faixa de sucesso verde (`role="status"`):
  no mock, "OK"; [CÓDIGO] "Lançamento cadastrado.", "Lançamento atualizado.", "Baixa realizada.", "Lançamento
  excluído.", "Erro ao dar baixa no lançamento.", "Erro ao excluir o lançamento.".
- **Estados.** Vazio: o do mock. Carregando: indicador nos cards e linhas-fantasma. [CÓDIGO] erro "Erro ao carregar as
  movimentações." + "Tentar novamente"; 403 "Sua conta ainda não está vinculada ao Notas. Peça a liberação do acesso
  para ver o financeiro.".
- **Situações.** Em aberto (laranja; pendente e parcial), Pago (verde), Vencido (vermelho; atrasado, calculado pelo
  servidor), Cancelado (cinza). Pela tela: Em aberto ou Vencido → Pago; qualquer → excluído.
- **Fluxos e efeito de salvar.** (1) Receita de 1,23 com forma "PIX" → `saveNotasTransactionAction {descricao, valor:
  1.23, tipo:"receita", data_vencimento:"2026-11-29T00:00:00", forma_pagamento, documento_numero, observacoes}` → "OK" →
  nada na lista, no calendário nem nos cards, nem depois de recarregar. (2) Despesa de 3,00 em 3 parcelas (`valor: 3`,
  `parcelas: 3`): quantos nascem e se o valor é dividido [NÃO CONFERIDO]. (3) Mensal até 28/02/2027
  (`recurrence_type: "mensal"`, `recurrence_end_date`) e quinzenal com 2 parcelas, aceitos juntos: ocorrências [NÃO
  CONFERIDO]. (4) "Já foi pago" → `pago_agora: true`; efeito no saldo [NÃO CONFERIDO]. (5) Baixar, editar e excluir em
  ids inexistentes (`payNotasTransactionAction`, `saveNotasTransactionAction [dados, undefined, id]` com
  `data_pagamento`, `category_id`, `customer_id`, `supplier_id`, `invoice_id`, `documento_tipo`, `parcela_numero` e
  `parcela_total`, `deleteNotasTransactionAction`) → "OK". (6) Calendário: anterior, próximo e "Hoje" refazem a
  consulta. (7) "DRE" → DRE dos clientes, sem filtro.
- **Exportações.** "Relatório" desabilitado; sem exportação nem comprovante.
- **Rede.** `listNotasTransactionsAction` três vezes por carga: lista (`{page, per_page:15, sort_by:"data_vencimento",
  sort_direction:"desc", search?}`), mês (`{vencimento_inicio, vencimento_fim, page, per_page:100}`) e pagos
  (`{status:"pago", page, per_page:100}`).
- **Celular.** Título cortado; cards passam da borda; os cinco controles fora e "Novo Lançamento" não recebe o toque; o
  modal cabe (395 px); o calendário rola na horizontal (560 px em 355).
- **Capturas.** [padrão](evidencias/contador-notas-financeiro-escritorio--padrao.jpg) ·
  [calendário](evidencias/contador-notas-financeiro-escritorio--calendario.jpg) ·
  [calendário com dados, simulado](evidencias/contador-notas-financeiro-escritorio--calendario-com-dados-simulado.jpg) ·
  [novo lançamento](evidencias/contador-notas-financeiro-escritorio--novo-lancamento.jpg) ·
  [validação](evidencias/contador-notas-financeiro-escritorio--validacao-vazio.jpg) ·
  [após salvar](evidencias/contador-notas-financeiro-escritorio--apos-salvar.jpg) ·
  [dar baixa, simulado](evidencias/contador-notas-financeiro-escritorio--confirmar-baixa-simulado.jpg) ·
  [celular](evidencias/contador-notas-financeiro-escritorio--padrao-390.jpg)

### 3.17 Minha Chave PIX — `contador-notas-financeiro-pix`

Item do menu: último do subtítulo FINANCEIRO, `<button disabled>` com `title="Em breve"`, cursor de proibido, texto
cinza, sem `href` nem selo; o clique não navega. A rota `/accountant/notas/financial/pix` abre pela URL, sem item
ativo no menu.

| Afirmação | Situação |
| --- | --- |
| Aparece desabilitado como "Em breve" | Confirmada |
| (não descrito na spec) | [DIVERGE] por acréscimo: a rota abre uma tela completa de recebimento |

- **Tela "Subconta Safe2Pay e Dados de Recebimento".** Nota "Dados de exemplo: os valores reais aparecem quando a
  integração com a API do app Notas for liberada."; bloco "Criar subconta Safe2Pay" — "Preencha todos os dados abaixo
  para criar sua subconta e ativar o split automático." — com "Requisitos para criar a subconta:" que mudam ao
  preencher: "Empresa com CNPJ e endereço completo" (Faltando → Ok); "Dados bancários — preencha abaixo" (Pendente) →
  "Dados bancários preenchidos" (Ok); "Chave PIX cadastrada" (Ok de início, pela chave de exemplo; apagada, Faltando).
  Aviso amarelo "Complete os dados da empresa abaixo" / "Preencha CNPJ, telefone e endereço no formulário abaixo (seção
  3) para a Safe2Pay criar a subconta e ativar o split.". Formulário "Criar Subconta Safe2Pay" ("Os dados bancários
  serão usados pela Safe2Pay para depositar suas comissões automaticamente."), três blocos na mesma página:

| Bloco | Campo | Tipo | Obrig. | Opções, máscara ou placeholder | Mensagem |
| --- | --- | --- | --- | --- | --- |
| 1 Conta bancária | Banco | select | sim | "Selecione o banco" e 001, 033, 077, 104, 237, 260, 336, 341, 422, 748, 756 (com os nomes) | "Selecione o banco" |
| | Tipo de Conta | select | sim | Selecione, Conta corrente, Conta poupança | "Selecione o tipo de conta" |
| | Agência (sem dígito) | numérico | sim | "0001"; 1 a 5 dígitos | "Agência só com números, sem dígito" |
| | Número da Conta | numérico | sim | "12345"; 1 a 12 dígitos | "Informe o número da conta" |
| | Dígito da Conta | texto | não | "6"; 1 caractere | "Dígito inválido" |
| 2 Chave PIX | Tipo da Chave | select | sim | CNPJ (padrão), CPF, E-mail, Telefone, Chave aleatória | — |
| | Chave PIX | texto | sim | vem com uma chave de exemplo | "Informe a chave PIX"; "Chave PIX incompatível com o tipo escolhido" |
| 3 Dados da empresa (usados pela Safe2Pay) | Razão Social | texto | sim | — | "Informe a razão social" |
| | CNPJ | texto | sim | 00.000.000/0000-00 | "Informe um CNPJ com 14 dígitos" |
| | Telefone | texto | sim | (00) 00000-0000 | "Informe o telefone com DDD" |
| | CEP | texto | sim | 00000-000 | "Informe um CEP com 8 dígitos" |
| | Logradouro · Bairro · Cidade | texto | sim | — | "Informe o logradouro"; "Informe o bairro"; "Informe a cidade" |
| | Número | texto | sim | "Nº ou S/N" | "Informe o número ou S/N" |
| | UF | texto | sim | 2 letras, "CE" | "Use a sigla da UF (ex.: CE)" |

- Ajuda do bloco 3: "A Safe2Pay usa o CNPJ e o endereço da sua empresa para abrir a subconta que recebe as comissões."
  Botões "Voltar" (→ Dashboard Financeiro) e "Criar Subconta e Ativar Split".
- **Validação.** Vazio e inválido mostram as mensagens acima, sem chamada (um bloqueio de `POST` ficou ligado e não
  disparou). O CEP só aplica máscara [CÓDIGO]; o CNPJ só confere a quantidade de dígitos. Envio válido [NÃO CONFERIDO:
  parei antes do envio], com os três requisitos em Ok; [CÓDIGO] ele só guarda os dados na página e mostra "Dados
  salvos. A subconta será criada quando a integração com a Safe2Pay for liberada.", sem chamada ao servidor. As
  subcontas Safe2Pay reais aparecem no perfil (aba Carteira) e em `/wallet/account` (3.21, 3.22).
- **Celular.** Uma coluna que cabe nos 134 px; o documento continua com 465 px.
- **Capturas.** [rota oculta](evidencias/contador-notas-financeiro-pix--rota-oculta.jpg); o item desabilitado aparece em
  [Configurar senha](evidencias/contador-notas-config-senha--padrao.jpg) e em
  [grupo recolhido](evidencias/shell-sidebar--grupo-recolhido-e-pix-em-breve.jpg).

### 3.18 Download XMLs — `contador-notas-relatorios-xml`

`/accountant/notas/reports/xml`; menu "Download XMLs"; h1 "Download de XMLs"; texto "Baixe os XMLs das notas dos seus
clientes, mês a mês. O ZIP traz uma pasta por cliente."

| Afirmação | Situação |
| --- | --- |
| Seletor de cliente ou carteira | Confirmada: "Cliente" com "Todos os clientes" (padrão) e as empresas |
| Agrupa por mês com quantidade de notas | Colunas confirmadas (Mês, Notas, Ações); linhas [NÃO CONFERIDO]: "Nenhum XML encontrado." |
| ZIP com pasta por cliente | [NÃO CONFERIDO]: só o texto; o mock não entrega arquivo |

- **Estrutura.** "Cliente" aplica na hora. Mês | Notas | Ações; sem busca, período, ordenação ou paginação; sem
  vários meses, tipo de nota ou XML avulso. [SIMULADO] mês por extenso em minúsculas ("novembro/2026"), do mais recente
  ao mais antigo; quantidade ou "—"; "Baixar ZIP" (`aria-label` "Baixar ZIP de novembro/2026"), "Baixando..." e todos
  travados. [CÓDIGO] "XMLs de novembro/2026 baixados." e "Erro ao baixar os XMLs.".
- **Estados.** Vazio: o do mock. Carregando: linhas-fantasma. Erro (rede cortada): "Erro ao carregar os meses com
  XML." + "Tentar novamente". [CÓDIGO] 403: "Sua conta ainda não está vinculada ao Notas. Peça a liberação do acesso
  para baixar os XMLs.".
- **Exportação.** Com meses simulados, "Baixar ZIP" de todos e do cliente 1 → `downloadNotasXmlAction
  [{"month":"2026-11","client_id":null}]` → envelope vazio; nenhum arquivo e um erro de script (`atob`) sem mensagem.
  Nome e pastas [NÃO CONFERIDO]. [CÓDIGO] contrato `{filename, content_base64}`, salvo como `application/zip`.
- **Rede.** `getNotasXmlMonthsAction [id|undefined]` (4.7).
- **Celular.** Tabela de 640 px numa faixa de 36 px.
- **Capturas.** [padrão](evidencias/contador-notas-relatorios-xml--padrao.jpg)

### 3.19 Configurar senha — `contador-notas-config-senha`

`/accountant/notas/settings/password`. Texto "Troque a sua senha do Notas e mantenha o login automático do Suite
funcionando."

| Afirmação | Situação |
| --- | --- |
| Controles desabilitados | [DIVERGE]: depois que a conta carrega ("Conta no Notas: {e-mail}"), campos e botões ficam habilitados; desabilitados só enquanto carrega e, [CÓDIGO], sem vínculo ou sem conta |
| Senha atual, nova e confirmação; indicar que já trocou no Notas; login automático | Confirmados; o login automático só no texto (o Suite guarda a senha do Notas) |

- **Modo 1, "Trocar a senha do Notas"** (padrão): "A senha é trocada direto no Notas. O Suite atualiza sozinho a senha
  guardada para o login automático." Campos Senha atual ("Informe a senha atual"), Nova senha (ajuda "De 8 a 100
  caracteres"; "Use ao menos 8 caracteres", "Use até 100 caracteres") e Confirmar nova senha ("Confirme a nova senha",
  "As senhas não conferem"); link "Já troquei a senha dentro do Notas" e "Trocar senha" ("Salvando...").
- **Modo 2, "Informar a nova senha do Notas":** "Informe a senha que você usa hoje no Notas para o Suite continuar
  entrando por você. Ela só é salva se o Notas aceitar o login com ela, e a senha do próprio Notas não é alterada."
  Campos Senha atual no Notas (ajuda "De 8 a 100 caracteres", mesmas mensagens) e Confirmar senha ("Confirme a senha",
  "As senhas não conferem"); link "Trocar a senha por aqui" e "Salvar senha".
- Todos os campos com "Mostrar senha"/"Ocultar senha" (`aria-pressed`); sem `maxlength`, medidor ou composição.
  Validações conferidas sem enviar (vazio, curta, diferente, 101 caracteres).
- **Avisos [CÓDIGO].** "Senha alterada.", "Senha atualizada.", "Erro ao trocar a senha.", "Senha atual incorreta.",
  "Erro ao atualizar a senha."; com 403 do Notas a tela passa ao modo 2 com "O Notas não permite trocar a senha de
  contador por aqui. Troque a senha dentro do Notas e informe a nova abaixo, para o Suite continuar entrando por você.".
- **Estados.** Carregando: tudo desabilitado. [CÓDIGO] "Erro ao carregar a conta do Notas." + "Tentar novamente"; "Sua
  conta ainda não está vinculada ao Notas. Peça a liberação do acesso para configurar a senha."; "Sua conta ainda não
  foi liberada no Notas. Peça a liberação do acesso para configurar a senha.".
- **Fluxos e rede.** Alternar os modos: conferido. Trocar e informar: [NÃO CONFERIDO: parei antes do envio].
  `getNotasAccountantMeAction` na carga; [CÓDIGO] `changeNotasPasswordAction` e `updateNotasAccountantPasswordAction`.
- **Celular.** O e-mail da conta passa da borda; botões de mostrar senha com 28 px.
- **Capturas.** [padrão](evidencias/contador-notas-config-senha--padrao.jpg)

### 3.20 Área "Acessando como" — `shell-notas-acesso-cliente`

Entrada `/accountant/notas/client` pela ação "Acessar" de Meus Clientes; subrotas `/nfe`, `/nfce`, `/invoices`,
`/products`, `/dre`, `/xml` e `/settings`.

| Afirmação ("Acessar como cliente") | Situação |
| --- | --- |
| A tela identifica o contexto e permite voltar ao portal | Confirmada: faixa "Acessando como {empresa}" com "Sair do acesso" e o botão "Painel do contador" |
| Sessão delegada curta e auditável, com ator, cliente, início e fim | [NÃO CONFERIDO]: o mock só grava `{id, name, email}` no `sessionStorage`; sem prazo, auditoria nem confirmação |
| Respeitar vigência do plano, módulos e permissões delegadas | Só a configuração da empresa limita o menu |
| Não usar credenciais do cliente | Confirmada: nenhuma senha é pedida |
| Notas dos Clientes como visão, sem emissão pelo contador | [DIVERGE] no conjunto: aqui o contador emite NF-e e NFC-e em nome da empresa (D-N4) |

- **Entrada.** "Acessar" não pede confirmação nem senha e não abre outra aba: `accessNotasClientAction(id)`, navegação
  interna e `sessionStorage` `isv2-notas-acting-client = {"id":…, "name":…, "email":…}`, único registro do contexto.
  Faixa âmbar fixa (`role=status`) "Acessando como **{empresa}**" + "Sair do acesso"; trilha "Parceiros / Portal do
  Contador / {empresa}"; o usuário continua o contador. Menu lateral verde: "Painel do contador" e o grupo com o nome
  da empresa (`nav aria-label="Menu do cliente"`): Dashboard do cliente, NF-e, NFC-e, Histórico da nota, Produtos,
  DRE, XML e Configurações. Recarregar mantém o contexto; "Sair do acesso" e "Painel do contador" voltam a Meus
  Clientes e apagam a chave, sem confirmação.
- **Empresa não configurada** (a "Em teste" do mock): cai em `/client/settings` com "Cadastre os dados da empresa de
  {empresa} para liberar as demais telas. Até lá, todo menu volta para esta página."; os outros sete itens ficam
  desabilitados com `title="Configure os dados da empresa primeiro"`.
- **Sem contexto** (URL direta em navegador limpo): abre com o menu normal, sem faixa, e uma empresa de reserva nos
  textos ("A nota é emitida em nome de Empresa Demo Ltda..", a `DEMO_ACTING_CLIENT` do código).

| Item | Rota | Conteúdo (lido; nada enviado) |
| --- | --- | --- |
| Dashboard do cliente | `/client` | h1 "Financeiro" — "Receitas, despesas e movimentações desta empresa."; cards Receitas (mês), Despesas (mês), Lucro previsto, Saldo em caixa (real); "Movimentações" com "Buscar..." e Descrição, Vencimento, Valor, Status; "Nenhuma movimentação encontrada." |
| NF-e | `/client/nfe` | h1 "Emitir NF-e" — "A nota é emitida em nome de {empresa}."; "Destinatário e pagamento" ("Escolha o destinatário"; forma: Selecione, Dinheiro, PIX, Cartão de débito, Cartão de crédito, Cartão, Boleto); "Itens" ("Escolha o produto", Quantidade 1, Valor unitário (R$), Total, "Remover" desabilitado com um item, "Adicionar item"); "Valores e observações" (Desconto, Frete, Seguro, Outras despesas, Observações "Informações complementares da nota (até 1000 caracteres)"); resumo (Subtotal, Desconto, Acréscimos, Total da nota); "Emitir NF-e" |
| NFC-e | `/client/nfce` | h1 "Emitir NFC-e": igual, com destinatário opcional ("Consumidor não identificado", "Opcional na NFC-e"), "CPF/CNPJ na nota" ("Só números; deixe vazio sem identificação"), sem Frete e Seguro; "Emitir NFC-e" |
| Histórico da nota | `/client/invoices` | h1 "Histórico de notas de {empresa}": a lista de 3.11 sem o filtro Cliente, com as 5 notas do mock, de várias empresas, todas com o nome da empresa acessada |
| Produtos | `/client/products` | h1 "Produtos" — "Produtos de {empresa} no Notas."; "Novo produto"; Buscar ("Nome, código ou código de barras") e Status (Todos, Ativo, Inativo, Descontinuado); Produto, Código, NCM, Estoque, Preço, Status, Ações; "Nenhum produto encontrado." |
| DRE | `/client/dre` | h1 "DRE - Demonstrativo de Resultado", os mesmos filtros e atalhos da 3.14; "Sem movimentação no período." (o M5 leu no código o título "DRE da empresa", sem seletor; vale o visto) |
| XML | `/client/xml` | h1 "XMLs de {empresa}"; Mês, Notas, Ações; "Nenhum XML encontrado." |
| Configurações | `/client/settings` | h1 "Configurações" — "Certificado digital e dados fiscais de {empresa}."; Certificado digital (selo "Nenhum certificado enviado"; arquivo .pfx/.p12, "Certificado A1, até 5 MB"; Senha do certificado; "Enviar certificado"); Identificação (Tipo de pessoa, CNPJ com "Só números. Preenche os dados automaticamente", Razão social, Nome fantasia, IE, IM, Regime tributário (CRT)); Endereço; Emissão de notas (Ambiente: Homologação por padrão ou Produção, "Em produção, as notas emitidas têm valor fiscal."; séries e últimos números; ID do CSC e CSC; Observação padrão); Contato e dados bancários (Telefone, E-mail, Banco, Agência, Conta, Chave PIX); "Cadastrar dados fiscais" |

- **Não acionados.** "Emitir NF-e", "Emitir NFC-e", "Enviar certificado", "Cadastrar dados fiscais" e "Novo produto"
  [NÃO CONFERIDO: parei antes do envio]. [CÓDIGO] "A NF-e exige o destinatário", "Adicione ao menos um item", "Escolha
  o produto", "Informe a quantidade", "Informe o valor"; listas e limites fiscais em 4.6.
- **Rede.** `accessNotasClientAction [id]`; [CÓDIGO] `getNotasCompanyAction`, `saveNotasCompanyAction`,
  `uploadNotasCertificateAction`, `getNotasInvoicePrepareAction` (no mock devolve a lista de notas),
  `emitNotasInvoiceAction`, `listNotasCustomersAction`, `listNotasProductsAction`, `saveNotasProductAction`,
  `deleteNotasProductAction`.
- **Celular.** [NÃO CONFERIDO]: a área só foi vista a 1440 px.
- **Capturas.** [dashboard do cliente](evidencias/shell-notas-acesso-cliente--dashboard.jpg) ·
  [emitir NF-e](evidencias/shell-notas-acesso-cliente--emitir-nfe.jpg) ·
  [empresa em teste](evidencias/shell-notas-acesso-cliente--empresa-em-teste.jpg)

### 3.21 Entrada e moldura — `shell-*`

| Afirmação (spec §1 e §2) | Situação |
| --- | --- |
| `/` mostra boas-vindas, tour e acesso para começar; grupos do menu recolhíveis | Confirmados |
| Tour disponível no perfil (no Interos) | [DIVERGE]: o mock não oferece tour no perfil; só "Rever tutorial" no início e, no shell genérico, "Ver tutorial" |
| Notificações e ordenação de apps anunciadas na introdução | Confirmada e completada: não existem no shell do contador; existem no genérico [SIMULADO] |
| Entrada: login, recuperação de senha, escolha de perfil ou empresa, primeiro acesso | Login confirmado; [DIVERGE] não há recuperação de senha (404), primeiro acesso nem escolha de perfil ou empresa (seção 1) |
| Layout dedicado e URL própria | Shell próprio em `/accountant`, no mesmo aplicativo; rotas dos outros apps abrem dentro dele |
| Escopo só do portal depois de atualizar, por link direto e no login; retorno só para destino permitido | [DIVERGE]: o login volta para `/` ou para `callbackUrl` (qualquer caminho interno ou mesma origem [CÓDIGO]); o contador administrador abre qualquer app; `/accountant/*` sem guarda [SIMULADO] |
| Vínculo pessoa ↔ escritório com funções; seletor de escritório | Não existem: só grupo, permissões por app e a chave "Usuário contador"; [DIVERGE] sem seletor |
| Três controles | Apps vinculados ao usuário acendem os grupos; planos liberados ao usuário alimentam Meus planos; módulos do cliente ficam em Meus Clientes |
| Navegação, busca, notificações e carga inicial só do portal | [DIVERGE]: toda página chama as três ações do shell geral; não há busca |
| Submódulo desligado some do menu e nega página, ação e API | Em parte [SIMULADO]: o grupo some; Notas bloqueia na tela; Certificado abre sem o app |
| Usuário interno não opera o portal como contador | [DIVERGE]: o demo é interno e contador ao mesmo tempo; com `accountant` falso, `/accountant/overview` abre [SIMULADO] |

**Início (`/`)** — dois modos [CÓDIGO, confirmados na tela]:
- *Boas-vindas* (sem a chave `isv2-onboarding-done:{uuid}` ou com `?tutorial=1`): faixa na cor do inquilino
  ([CÓDIGO] padrão `#5ea572`) com imagem; sobretítulo "Portal de Soluções"; h1 "Bem-vindo ao InterSuite, Demo!"; "O
  InterSuite oferece um conjunto completo de aplicações desenvolvidas para impulsionar o seu negócio. Simplifique
  processos, otimize o tempo e concentre-se no que realmente importa."; botões "Iniciar tour" e "Começar a usar" (grava
  a chave e passa ao conteúdo); "O que você vai conhecer no tour": "Seus apps — Cada ícone da barra lateral é um app
  liberado para você.", "Organize do seu jeito — Arraste os ícones para deixar os apps na ordem que preferir.",
  "Notificações — Vendas, pagamentos e agendamentos chegam em tempo real.", "Seu perfil — Acesse sua conta e reveja
  este tutorial quando quiser."; bloco "Suporte": "Canal de suporte em breve — O canal de suporte ainda está sendo
  definido e será divulgado em breve.".
- *Conteúdo* (demais visitas): "{Bom dia, Boa tarde ou Boa noite}, Demo!"; "Mensagem do dia" com "Outra mensagem" (16
  frases no código, como "Vamos bater a meta hoje!"); a data; "← Escolha um app na barra lateral para começar."; link
  "Rever tutorial" (→ `/?tutorial=1`); "Agenda": "Calendário" com "Nova tarefa" desabilitado sem explicação,
  "Anterior", seletor "Novembro de 2026" (painel com ano e meses; fecha com clique fora, não com Esc) e "Próximo";
  "Agenda do Dia" com "Sem tarefas" e "Nenhuma tarefa — Não há tarefas para este dia."; clicar num dia troca a data
  ("Quinta-Feira, 15 De Outubro"). `listAgendaTasksAction([início, fim])` com as seis semanas visíveis volta vazio;
  [CÓDIGO] criar, marcar e excluir tarefa.

**Tour** (driver.js; popover `role=dialog`, "N de T", "Voltar", "Próximo"/"Concluir", "×" com `aria-label="Close"`):
no contador, 3 passos: "Bem-vindo ao InterSuite" — "O InterSuite reúne, em um só lugar, os aplicativos que a sua
empresa liberou para você. Vamos conhecer o básico em poucos passos."; "Precisa de ajuda?" — "O canal de suporte ainda
está sendo definido e será divulgado em breve."; "Tudo pronto!" — "Escolha um app na barra lateral para começar. Bom
trabalho!". [CÓDIGO] São 7 passos, e os sem alvo na tela são descartados; no shell genérico [SIMULADO] aparecem também
"Seus apps" ("Cada ícone é um app liberado para você. Passe o mouse para ver o nome e clique para abrir o menu dele ao
lado."), "Organize do seu jeito" ("Arraste os ícones para reordenar os apps. Pelo teclado, use Alt + ↑ ou ↓ com o
ícone selecionado. A ordem fica salva neste navegador."), "Notificações" ("Avisos de vendas, pagamentos e agendamentos
chegam em tempo real aqui. O número indica o que ainda não foi lido.") e "Seu perfil" ("Acesse seu perfil, saia da
conta e, quando quiser, escolha "Ver tutorial" para rever esta apresentação."). Concluir, fechar no "×", Esc ou clique
fora grava `isv2-onboarding-done:{uuid} = "true"`, nada no servidor; o tour volta com "Iniciar tour", "Rever tutorial"
ou sem a chave e só começa sozinho em `/`. Fechar o tour não troca a boas-vindas pelo conteúdo.

**Login (`/login`)** — sem cabeçalho nem menu; imagem à direita só em telas largas; formulário sem `novalidate`:

| Campo | Tipo | Obrig. | Placeholder | Observação |
| --- | --- | --- | --- | --- |
| Seu email | texto (`type=text`) | sim | "nome@intercert.com.br" | `autocomplete="new-password"` |
| Senha | senha | sim | "••••••••" | `autocomplete="new-password"`; "Mostrar senha"/"Ocultar senha" |

Link "Esqueceu a senha?" (→ 404) e "Entrar". Vazio: só a validação nativa. E-mail "abc": "Por favor, insira um email
válido." (`aria-invalid`), sem chamada; [CÓDIGO] senha vazia, "É necessário inserir uma senha.". Credencial fictícia:
`serverLogin` (multipart `email`, `password`, `hostname`) → `{"success":false,"message":"Domínio mock.intersuite.com.br
não está configurado. Contate o administrador.","status":403}`, aviso com a mensagem e os dois campos limpos: o
inquilino é escolhido pelo domínio. [CÓDIGO] sucesso "Login realizado com sucesso!" e ida para `callbackUrl` ou `/`;
falha "Falha no login."; exceção "Ocorreu um erro inesperado durante o login."; `?next=` é ignorado. Os avisos de
`expired` e `unauthorized` somem da URL depois de exibidos. No celular, cartão de 342 px sem rolagem horizontal.

**Sessão e Sair.** A sessão (4.1) renasce como descrito na seção 0. [CÓDIGO] Fora do modo demonstração: sem usuário,
`serverLogout` e `/login?expired=true`; `getMe` com "Token inválido" → `reason=token_invalid`, outra falha →
`auth_failed`, exceção → `error`. "Sair" (único item do menu do usuário) mostra "Logout realizado com sucesso!" e faz
`POST logoutAndRedirect` → 303 → `/login`, mas o `localStorage` continua com `isAuthenticated: true` e voltar a `/`
entra direto; [CÓDIGO] o botão não chama `clearAuth`.

**Cabeçalho, menu do usuário e notificações.** Cabeçalho fixo de 64 px: logo com o nome do inquilino ([CÓDIGO] imagem
se `getAppSettingsAction` trouxer `logo`; esqueleto enquanto carrega), `aria-label="Portal do Contador, ir para o
início"`; trilha (`nav aria-label="Trilha"`) só em texto; usuário com iniciais, nome e o rótulo "Contador" fixo no
código, não vindo do grupo. [CÓDIGO] barra `role=progressbar` "Carregando a página" na navegação interna. Menu do
usuário: "Sair" em vermelho; o gatilho não tem `aria-expanded`/`aria-haspopup`, Esc não fecha, clique fora fecha. Sem
sino: `listNotifications` roda e o dado é descartado. No shell genérico [SIMULADO]: usuário "Demo Contador ·
Administradores"; sino com contador de não lidas ([CÓDIGO] "9+" acima de 9); gaveta "Notificações" com abas "Não
lidas (0)" e "Lidas" e os vazios "Nenhuma notificação não lida — Você não tem notificações não lidas no momento." e
"Nenhuma notificação lida — Você ainda não leu nenhuma notificação."; [CÓDIGO] "Marcar todas" ("1 notificação marcada
como lida" ou "N notificações marcadas como lidas"), por item ícone, título, resumo, "há X", "Ir para" e "Marcar como
não lida", rodapé "N não lida(s) no total"; Alt+↓ moveu "Certificação" no trilho e a ordem resistiu à recarga
(arrastar com o mouse [NÃO CONFERIDO]: o arraste automatizado não disparou); "Ajuda e tutorial" abre "Ajuda" com
"Tutorial desta tela", "Pesquisar vídeos" e 5 vídeos ("Cadastro de cliente", "Cadastro de usuário", "Venda com Bird
ID", "Venda de Bird ID (novo Bird)", "Venda sem Bird ID"; no Google Drive, não abertos; vazio "Nenhum vídeo
encontrado."); trilha "Certificação › Lista de Vendas" e, em `/accountant/*`, "Accountant | Overview".

**Perfil (`/profile`, "Meu Perfil")** — sem link no shell do contador; abas com `?tab=` (inválida volta a Perfil).
Ao abrir, `fetchApi` em `/persons/user/{uuid}` (devolve clientes de exemplo), `/settings/group`,
`/certificate/user-products/{uuid}/user` (3 produtos), `/user/{uuid}` e `/services/safe2pay/my-marketplaces` (vazios).
- *Perfil — "Dados Pessoais"*: os campos do titular do cadastro de clientes (3.8), com "Documento do Titular" e "IBGE"
  obrigatórios e desabilitados, Número sem limite (aceitou 20 dígitos) e Estado sem máscara (aceitou "XYZ9"); "Cancelar"
  e "Atualizar"; bloco Safe2Pay com a caixa "Criar Subconta no Marketplace da Safe2Pay — Aceito a utilização dos meus
  dados pessoais, para criação de subconta no Marketplace do InterSuite na Safe2Pay" (não marcada). Vazio: só a
  validação nativa; CEP sem resposta apaga cidade, bairro, rua, estado e IBGE com "Required"; com dados, "O documento
  do titular é obrigatório." e "Required" no IBGE: salvar é impossível no demo.
- *Informações — "Informações do Usuário"*: Nome e Sobrenome vazios, E-mail desabilitado e vazio, Grupo* ("Selecione
  uma opção", lista "Nenhum grupo encontrado"); chave "Usuário contador" ("O usuário acessa o Portal do Contador em vez
  dos apps do InterSuite"), desligada para um contador e alterável na tela; sanfona "Alterar senha" (Senha Atual, Nova
  Senha, Confirmar Nova Senha); "Cancelar" e "Atualizar Informações". Mensagens: "Selecione um grupo para o usuário";
  "String must contain at least 6 character(s)"; "Password confirmation doesn't match or current password is
  missing"; [CÓDIGO] "Passwords don't match", "Name is required", "Last name is required", "Current password is
  required". Troca de senha válida [NÃO CONFERIDO: parei antes do envio].
- *Aplicativos*: "Apps Vinculados — Nenhum app vinculado" e "Apps Disponíveis — Nenhum app disponível"; [CÓDIGO] é aqui
  que se liga ao usuário o app que acende os grupos do contador.
- *Produtos — "Produtos Vinculados"*: "Adicionar Produtos"; PRODUTO | VALOR MÍNIMO | VALOR PADRÃO | MIN. SUGERIDO |
  PADRÃO SUGERIDO | EDITAR VALOR | AÇÕES (exemplo: os três produtos de 3.7, editáveis); o modal "Adicionar Produtos ao
  Usuário" ("Seleção de Produtos — Selecione os produtos que deseja vincular ao usuário e configure os valores de
  custo, preço de venda e permissões de edição.") mostra "Erro ao Carregar Produtos do Usuário — Nenhum produto do
  usuário encontrado" e "Tentar Novamente", embora a chamada traga 3; "Adicionar 0 produtos" desabilitado.
- *Carteira — "Subcontas Safe2Pay"*: PADRÃO | NOME | CPF/CNPJ | MARKETPLACE ID | AÇÕES; "Nenhuma subconta encontrada".
- *Menu — "Menu lateral"*: "Escolha como prefere navegar pelo InterSuite. A escolha vale para este navegador e é
  aplicada na hora."; "Apps na lateral" (`dual`, "Em uso") e "Menu clássico" (`classic`), gravados em
  `isv2-sidebar-layout`; sem efeito no shell do contador.
- [DIVERGE]: sem "rever tutorial" nem preferências; quatro das seis abas são de administração de usuário interno.

**Sem permissão** (cinco formas):
1. `/certificate/schedule/alerts`: "Acesso Restrito — Essa página é exclusiva para managers e administradores.", até
   para o administrador demo (o servidor manda `isManagerOrAdmin=false` [CÓDIGO]).
2. Guarda das rotas fora de `/accountant` [SIMULADO]: "Acesso Restrito" com o motivo — "Você precisa estar autenticado
   para acessar esta página." [CÓDIGO], "Você não tem acesso a este aplicativo. Entre em contato com o administrador
   para solicitar acesso." (sem o app) ou "Você não tem as permissões necessárias para acessar esta página." (com o app
   e sem a permissão); "Informações da Tentativa de Acesso" (usuário e e-mail, data e hora UTC, IP e cidade "Não
   disponível"); "Este acesso foi registrado nos logs de segurança do sistema. Tentativas repetidas de acesso não
   autorizado podem resultar em bloqueio da conta."; "Voltar" e "Ir para Home"; rodapé "Precisa de acesso a esta
   funcionalidade? Entre em contato com o administrador do sistema ou envie uma mensagem para o suporte" (WhatsApp).
3. Bloqueio na tela das rotas de Notas sem o app (seção 1). 4. Rotas `/accountant/*` sem guarda (seção 1). 5. Aviso
   do login com `?unauthorized=true`.

**Carregando, 404 e erro de aplicação.** Até o JavaScript rodar, a página é um indicador com "Verificando sessão"
(vem no HTML do servidor). 404: "404 / O que você está procurando não existe. / Desculpe, não conseguimos encontrar
essa página. Tente voltar para a página inicial para continuar a navegação. / Voltar para a Home", HTTP 404, sem
cabeçalho nem menu, também dentro de `/accountant/…`. Erro de aplicação: "Application error: a client-side exception
has occurred while loading mock.intersuite.com.br (see the browser console for more information)." em `/wallet`
("…reading 'total_received'"), `/wallet/sales` e `/wallet/sales/report` (React #310), `/wallet/repasses` ("…reading
'split'"), `/notas` (React #310) e `/certificate/schedule/dashboard` ("…reading 'total'").

**Celular da moldura.** Cabeçalho só com logo e avatar; o resto como em 3.0; o menu do usuário abre dentro da tela.

**Capturas.** [boas-vindas, celular](evidencias/shell-home--primeira-visita-390.jpg) ·
[conteúdo](evidencias/shell-home--pos-onboarding-seletor-mes.jpg) · [tour 1](evidencias/shell-tour--passo-1.jpg) ·
[tour 2](evidencias/shell-tour--passo-2.jpg) · [tour 3](evidencias/shell-tour--passo-3.jpg) ·
[login](evidencias/shell-login--validacao.jpg) · [404](evidencias/shell-404--link-esqueceu-a-senha.jpg) ·
[carregando](evidencias/shell-carregando--verificando-sessao.jpg) ·
[menu do usuário](evidencias/shell-menu-usuario--aberto.jpg) ·
[menu do usuário, celular](evidencias/shell-menu-usuario--aberto-390.jpg) ·
[perfil](evidencias/shell-perfil--aba-perfil-validacao.jpg) ·
[informações](evidencias/shell-perfil--aba-informacoes-alterar-senha-validacao.jpg) ·
[aba Menu](evidencias/shell-perfil--aba-menu.jpg) ·
[acesso restrito](evidencias/shell-sem-permissao--acesso-restrito.jpg) ·
[sem o app, simulado](evidencias/shell-sem-permissao--sem-acesso-ao-app-simulado.jpg) ·
[shell genérico, simulado](evidencias/shell-nao-contador--apps-na-lateral-simulado.jpg) ·
[notificações, simulado](evidencias/shell-nao-contador--notificacoes-simulado.jpg)

### 3.22 Áreas internas abertas pela URL

Abertas no shell do contador, uma rota por vez, sem enviar nada além do indicado. Fora do escopo do portal, mas
mostram de onde vêm dados e regras das telas do contador.

- **Configurações.** `/settings/tenant` "Configurações do Sistema": "Nenhuma configuração encontrada."; [CÓDIGO]
  serviços com "Configurações obrigatórias" e "Configurações opcionais", cada chave com "Adicionar"/"Editar" →
  "Salvar"/"Cancelar" ("O valor não pode ser vazio."), e as chaves mascaradas `siscd_authorization`,
  `siscd_password_ticket`, `siscd_jwt_secret` e `safe2Pay_token`. `/settings/groups` "Listagem de Grupos": busca, "Novo
  Grupo", NOME | AÇÕES, "Sem itens na tabela"; modal "Criar novo Grupo" com Nome* ("Digite o nome do grupo") e
  "Configurar Permissões" ([CÓDIGO] "Permissões para {app}", uma chave por regra); vazio → validação nativa.
  `/settings/payments/gateways` "Listagem de Gateways de Pagamento": "Cadastrar Gateway", NOME | CRIADO EM | AÇÕES;
  modal "Criar Gateway" com "Nome do Gateway*" e pares "Chave"/"Valor" ("Adicionar Configuração"); [CÓDIGO] "O nome do
  gateway é obrigatório", "Confirmar Exclusão de Gateway", "Gateway removido com sucesso!". `/settings/api-keys`
  "Chaves de API" (NOME | USUÁRIO | CHAVE DE API | URL PERMITIDA | EXPIRA EM | ÚLTIMO USO | ATIVA | CRIADA EM | AÇÕES;
  preso no carregamento) e `/new` "Nova Chave de API" (Nome da chave* "Ex: Chave produção site", Usuário* com busca,
  Data de expiração a partir de hoje, URL permitida opcional; "Gerar Chave"; [CÓDIGO] "Chave de API gerada com
  sucesso!" e "Copiar para área de transferência").
- **Skills do assistente** (`/settings/ai-skills`, "Skills do Assistente de IA — Gerencie as especialidades
  disponíveis para os contadores."; "Nova skill"; "Nenhuma skill cadastrada ainda."). Modal "Nova skill": Nome da
  skill* ("Ex: Explicação de Tributos ao Cliente"), Departamento ("Ex: Fiscal e Obrigações"), Código da skill ("Ex:
  2.05"), Créditos por mensagem* (número, padrão 1, de 1 a 10), Ordem (padrão 0), Descrição curta ("Exibida abaixo do
  nome no seletor de skills"), Instruções do agente (system prompt)* ("Cole aqui as instruções completas do
  agente..."), "Skill ativa (visível para contadores)" marcada; "Cancelar" e "Criar skill"; vazio → "Preencha o nome e
  as instruções do agente.". É a habilidade escolhida no Assistente (3.5); as instruções não chegam ao contador.
- **Notas interno.** `/notas/plans` "Planos do Notas" (só administrador): NOME | PREÇO | LIMITE DE CLIENTES | MÓDULOS |
  SITUAÇÃO | NO SUITE | AÇÕES, "Nenhum plano criado no Notas."; modal "Novo plano do Notas" com Nome* (até 255), Preço
  (R$)*, Limite de clientes*, Descrição, "Módulos do plano" ("Nenhum módulo ativo no Notas."), "Soma dos módulos
  selecionados: R$ 0,00" + "Usar como preço do plano", "Outros módulos (um por linha)" e as chaves "Plano ativo" e
  "Adicionar ao catálogo do Suite (para poder vendê-lo)"; vazio → "Informe o nome do plano", "Informe o preço",
  "Informe o limite de clientes", e a tela envia assim mesmo `saveNotasAdminPlanAction` com `"price":"$NaN"`, recusado
  com 422. `/notas/user-plans` "Planos dos usuários": "Selecione um usuário — Escolha um usuário para ver e definir os
  planos do Notas dele."; [CÓDIGO] é onde se libera ao contador o plano com custo e preço, a fonte de Meus planos.
  `/notas/sales` "Vendas de planos": PLANO | COMPRADOR | VENDEDOR | VALOR | SITUAÇÃO | AÇÕES com três linhas "— — —
  R$ 0,00 Aguardando confirmação"; modal "Nova venda de plano" (Plano* com "Plano — R$ 0,00" duas vezes, Comprador,
  valor desabilitado com "Este plano tem preço fixo: o valor não pode ser alterado."); vazio → "Escolha o comprador.".
- **Certificação.** Listagens e cadastros da rede: "Dashboard de Vendas", "Listagem de Vendas de Certificados"
  (situações Emitido e Validação), "Nova Venda" (produtos com "Comprar"), "Listagem de Clientes BirdID", "Nova Venda
  Gratuita", "Listagem de Renovações" (link para a venda com `?from=renewals`), "Listagem de Clientes" (com nova venda
  por cliente, `?clientId=`), "Cadastrar Novo Cliente", "Importação de Clientes" (Extração Automática, Preenchimento
  Manual, Arquivo Pronto), vouchers ("Meus Pacotes de Vouchers", "Novo Pacote de Vouchers" com itens de 10 a 100,
  "Comprar Vouchers", "Minhas Compras de Vouchers"), "Cupons de Desconto" (filtros Todos, Ativos, Inativos; CÓDIGO,
  DESCONTO, VENDEDOR ATRIBUÍDO, PRODUTO, EXPIRA EM, STATUS) e "Permissões de Cupons", produtos ("Listagem de
  Produtos", "Produtos do Usuário" com PREÇO DE VENDA e USUÁRIO PODE EDITAR, "Produtos Gratuitos"), usuários
  ("Listagem de Usuários", "Árvore de Usuários") e agenda ("Agenda" com Calendário e Agendamentos, escopo "Meus
  agendamentos"/"Todos os agendamentos"; "Configurações" com Novo Atendente, "Acesso de Gerente — Concede permissões
  avançadas.", unidades, atendimento próprio e horários). **"Cadastrar Novo Usuário"** (`/certificate/users/new`), onde
  nasce o contador: Nome*, Sobrenome*, E-mail*, Grupo*, Senha*, Confirmar Senha*; chave "Usuário contador — O usuário
  acessa o Portal do Contador em vez dos apps do InterSuite"; "Marketplace" com a caixa da subconta Safe2Pay,
  desabilitada; "Produtos — 0 configurados" com o erro da aba Produtos; "Cadastrar Usuário" desabilitado.
- **Carteira.** "Lista de Comissões" (`/wallet/commissions`): os filtros de Minhas comissões mais Origem; REFERÊNCIA |
  COMISSIONADO | TIPO | FORMA DE PAGAMENTO | VALOR | SISTEMA | STATUS | DATA DE PAGAMENTO | DATA DE CRIAÇÃO | AÇÕES,
  com as mesmas 5 linhas "Venda não confirmada": é o motor da tela do contador. "Pagamentos" (`/wallet/payments`): os
  mesmos filtros e Usuário; [CÓDIGO] liberar e reverter pagamento de comissão. "Conta Safe2Pay / Subconta Safe2Pay"
  (`/wallet/account`). "Configurações" (`/wallet/settings`): "Buscar vendedor", "Tipo de comissão" (Todos,
  Percentual, Padrão), "Destino da comissão" (Todos, Cai para o sistema, Fica com o vendedor); VENDEDOR | GRUPO | PAI |
  COMISSÃO | COMISSÃO; "Nenhum vendedor encontrado.".
- **ERP**, protótipo com dados fixos. "Dashboard Principal" (comissões do mês, de novas vendas, de renovações e
  pendentes; gráfico de 6 meses; vencimentos a pagar; avisos; 6 atalhos); clientes, inclusive "Status Financeiro dos
  Clientes" com Valor Total a Receber, Valor Vencido, Clientes Inadimplentes, Crédito Total em Uso, aging 1-30, 31-60,
  61-90 e 91+ dias e "Maiores Devedores" (o desenho do Dashboard Financeiro, 3.13); fiscal ("Consulta de Documentos
  XML", CTe e NFe, Autorizado/Cancelado/Processando; "Consulta de Notas Fiscais (NF-e)", Autorizada/Cancelada/
  Denegada; "Emissão de Nova Nota Fiscal (NF-e)" com NCM, CFOP, "Salvar Rascunho" e "Emitir NF-e", não acionado);
  financeiro ("Contas a Pagar e Receber" com "Marcar como Paga"; DRE com Receita Operacional Bruta, Deduções, Receita
  Líquida, CPV/CMV, Lucro Bruto, Despesas Operacionais, Resultado Operacional e Resultado Líquido, "Imprimir" e
  "Exportar PDF"; "Central de Relatórios"); escritório ("Protocolo de Envios" Aberto/Finalizado/Cancelado;
  "Faturamento" em lote).
- **Gestão.** "Minha Carteira de Empresas — Gerencie seus clientes e realize diagnósticos empresariais em poucos
  cliques.": cards Empresas cadastradas, Raio X realizados, Pesquisas disponíveis ("créditos"), Minha carteira R$
  ("Equivale a N pesquisas"), "Adicionar saldo", "Ver extrato"; busca por razão social, nome fantasia ou CNPJ; Filtro
  (Todas, Com diagnóstico, Sem diagnóstico, Acompanhamento ativo); Ordenar por (Mais recentes, Nome (A-Z)); EMPRESA |
  CNPJ | ÚLTIMO RAIO X | SITUAÇÃO | RECOMENDAÇÃO | AÇÕES. "Cadastrar empresa": "Informe o CPF do representante e o
  CNPJ da empresa para preencher os dados automaticamente."; representante (CPF*, Nome*, E-mail*, Nascimento*,
  Telefone, Celular*), empresa (CNPJ*, Razão Social*, Nome Fantasia) e endereço com IBGE "Preenchido pelo CEP".
- **Capturas.** [novo grupo](evidencias/shell-configuracoes-grupos--novo-grupo.jpg) ·
  [gateway](evidencias/shell-configuracoes-gateways--cadastrar.jpg) ·
  [nova skill](evidencias/shell-configuracoes-skills-ia--nova-skill.jpg) ·
  [nova chave de API](evidencias/shell-configuracoes-chaves-api--nova-chave.jpg) ·
  [novo usuário](evidencias/shell-certificacao-usuarios--novo-usuario.jpg)

## 4. Entidades e listas de valores observadas

Fonte principal: o código do mock ([CÓDIGO], parte M6), conferido com o que as telas mostram (seção 3). Os nomes de
campo são os do mock. É o modelo do sistema por trás do mock, não o do Interos (que está em `03-especificacao.md`).

### 4.1 Entidades

| Entidade | Campos principais | Onde aparece |
| --- | --- | --- |
| Usuário | `uuid`, `father_uuid` (superior na rede), `group_uuid`, nome e sobrenome, e-mail, `email_verified_at`, `is_adm`, `accountant` ("Usuário contador"), `status`, `apps` | sessão no navegador e cadastro de usuário (3.21, 3.22) |
| Grupo | `uuid`, `name`, `level`, `permissions [{ app, rules [{ key, allowed }] }]` | 3.22 |
| App | `uuid`, `name`, `controller_path`, `color` | menu e trilho de apps (3.21) |
| Inquilino | nome, logo, configurações chave → valor (chaves SISCD e Safe2Pay) | 3.22 |
| Chave de API | nome, usuário, `expires_at`, `allowed_url`, último uso, ativa | 3.22 |
| Cliente da certificação | dono (`user_uuid`), tipo PF ou PJ, titular (documento, nome, e-mail, nascimento, celular, telefone), empresa (CNPJ, razão social, fantasia), endereço com IBGE, `has_birdid` | 3.8 |
| Produto de certificado | nome, `kind` (pf, pj), `policy` (a1, a3), `provider`, `external`, ativo, forma de validação | 3.7 |
| Produto do usuário | produto, `cost`, `sale_price`, `suggested_cost`, `suggested_sale_price`, `edit_sale`, `show` | vitrine da venda (3.7) |
| Venda de certificado | `external_protocol`, `confirmed_at`, `paid_at`, `issued_at`, `downloaded_at`, vendedor, cliente, itens (produto, custo, preço, voucher, cupom, desconto), cobranças, agendamentos, `certificate_renewals` | 3.7 |
| Cobrança | situação, `payment_method`, dados de PIX, boleto ou link, valor, vencimento | 3.7, 3.12 |
| Venda gratuita (Bird ID) | `external_protocol`, pessoa, cliente, vendedor, produto gratuito, agendamento | 3.7 |
| Renovação pendente | venda de origem, `provider`, `protocol`, titular, início e fim da validade, `is_renewed` | 3.6, 3.7 |
| Agendamento | protocolo, situação, `scheduled_at`, início e fim do atendimento, atendente, unidade, pessoa, produto, vendedor, notas, alertas | 3.7 |
| Pacote, voucher e cupom | pacote (itens, validade, destinatário); voucher (código, situação, validade, produto); cupom (`code`, `discount_type`, `discount_value`, usuário, produto, `expires_at`) | 3.22 [CÓDIGO] |
| Comissão | `origin_table`, `reference`, `commissioned`, `generated_by`, `payment_gateway`, `amount`, parte do sistema, situação, datas de pagamento, `chargebacked` | 3.3 |
| Configuração de comissão | vendedor, percentual (0,01 a 100) ou "cai para o sistema" | 3.22 [CÓDIGO] |
| Subconta Safe2Pay | razão social, responsável, documento, e-mail, banco, agência, conta, endereço | 3.17 |
| Contador no Notas | `id`, e-mail, nome, `purchase_price` | 3.10 |
| Plano do Notas e plano liberado | plano (`name`, `price`, `client_limit`, `features`, `trial_days`, `popular`); liberado ao contador (`cost`, `sale_price`, `suggested_*`, `edit_sale`, `show`) | 3.4, 3.22 |
| Empresa do contador no Notas | nome, documento, e-mail, `status`, `account_status`, `empresa_configurada`, mensalidade, descontos anual e bianual, `assinatura { ativa, em_teste, expira_em }`, plano | 3.10 |
| Módulo do Notas | nome, `slug`, preço efetivo ou próprio, contratado | 3.10 |
| Venda de plano | plano, vendedor, comprador, `total_price`, `purchase_date`, `payment_date`, `fulfilled_at`, `fulfillment_error`, `billing_period` (AAAA-MM), cobranças | 3.10, 3.12 |
| Nota fiscal | cliente, número, série, tipo, situação, emissão, `tem_xml`, `url_xml` | 3.11 |
| Lançamento | descrição, valor, valor pago, saldo, tipo, situação, vencimento, pagamento, forma, documento, categoria, cliente, fornecedor, parcela, repetição | 3.16 |
| DRE | escopo, período, resumo, linhas `[{ chave, rotulo, valor, destaque, total, nivel, percentual }]`, comparativo | 3.14 |
| Assistente de IA | habilidade (rótulo, descrição, prompt de sistema, créditos por mensagem, departamento), carteira de créditos, conversa, mensagem (papel, conteúdo, custo, anexos) | 3.5 |
| Notificação | tipo de evento, título, lida, alvo | 3.21 |

### 4.2 Listas de valores

- **Venda de certificado:** pendente → aguardando pagamento → em validação → emitido (derivada das datas).
- **Cobrança:** `pending`, `paid`, `cancelled`, `failed`; por tipo, boleto (código 1 do Safe2Pay), PIX (6), link (7) e
  cartão ("em desenvolvimento").
- **Agendamento:** `pending`, `validated`, `approved`, `issued`, `done`, `rejected`, `revoked`, `cancelled` (mais os
  filtros "sem atendente", "iniciado" e "meus"); alertas `no_return`, `no_response`, `awaiting_rescheduling`,
  `awaiting_documentation`, `incorrect_contact`, `other`. O filtro da tela tem nove opções (3.7).
- **Comissão:** `pending`, `received` (o dado de demonstração vem `paid`), `chargebacked`; formas Dinheiro e Safe2Pay;
  origens venda de certificado e compra de voucher.
- **Empresa no Notas:** Inativo, Pendente, Em teste, Assinatura vencida, Sem assinatura, Ativo.
- **Venda de plano:** `created`, `awaiting_payment`, `releasing`, `release_error`, `completed`.
- **Nota fiscal:** autorizada, processando, cancelada, rejeitada (mais denegada no selo); NF-e e NFC-e (NFS-e prevista
  no código).
- **Lançamento:** receita e despesa; `open`, `paid`, `overdue`, `canceled` (o dado mistura português e inglês); nove
  opções de repetição na tela (3.16).
- **Voucher:** disponível, usado, expirado; pacote ativo, inativo, expirado; cupom por percentual ou valor fixo.
- **Produto de certificado:** PF ou PJ; A1 ou A3; certificadoras dos dados de demonstração: Certisign, Soluti, Valid.
- **Urgência de vencimento:** vencido, até 30, 31 a 60, 61 a 90 e mais de 90 dias; períodos de 15, 30, 45, 60 e 90.
- **Assistente de IA:** quatro habilidades com departamento e custo próprios; quatro atalhos; filtro de assunto com
  Fiscal, Simples Nacional, Reforma Tributária e DP (3.5).
- **Formas de pagamento da nota:** dinheiro, PIX, débito, crédito, cartão, boleto.

## 5. Máquinas de estado observadas

```
Venda de certificado (pelas datas): criada (pendente) --forma confirmada--> aguardando pagamento --pago--> em validação
  --protocolo externo, validação e emissão--> emitido --download ou instalação--> emitido e baixado
  laterais: nova cobrança substitui a pendente; exclusão; renovação cria venda nova ligada à anterior

Cobrança: pendente --> paga | cancelada | falhou

Agendamento: pendente (na fila) --atendente pega--> iniciado --> validado --> aprovado --> emitido --> concluído
  saídas: rejeitado | revogado | cancelado (o cancelado pode ser reaberto)
  laterais: transferir, "sem retorno" gera alerta, reagendar

Venda de plano Notas: criada --forma confirmada--> aguardando pagamento --pago--> liberando
  --liberação ok--> concluída | --erro--> erro de liberação; cancelar a partir de criada ou aguardando pagamento

Empresa no Notas: cadastro --> em teste --plano pago--> ativa --vencimento sem pagamento--> assinatura vencida
  (situação ≠ ativa --> inativo; conta pendente --> pendente)

Comissão: pendente --pagamento (Safe2Pay automático ou dinheiro confirmado à mão)--> recebida --estorno--> estornada
Lançamento: em aberto --baixa--> pago; em aberto --vencimento passa--> vencido; --> cancelado
Voucher: disponível --uso--> usado; disponível --validade--> expirado
Importação: método --> arquivo --> revisão --> processamento --> resultado (com volta à revisão)
```

Notas: a situação da venda de certificado não é gravada, sai das datas. O mesmo status de agendamento ganha rótulos
diferentes em telas diferentes. Nenhuma tela mostra o selo "Bloqueado" da empresa; só "Ativo" e "Em teste" foram vistos
(3.10).

## 6. Regras de negócio que o código do mock deixa ver

São regras do mock, não de produção. Cada uma vira regra do Interos ou do ERP, ou dúvida, na especificação.

1. **Margem** = preço − custo, arredondada em centavos e nunca negativa; sem custo conhecido, sem margem.
2. **Venda de certificado:** valor ≥ custo do produto; produto com preço zero não vende; cliente PJ com produto PF pede
   confirmação do titular; sem titular, bloqueia. O valor mínimo só é conferido no navegador (3.7).
3. **Pagamento:** PIX e boleto mostram código; link gera endereço; venda com voucher é confirmada sozinha; nova
   cobrança invalida a pendente.
4. **Protocolo externo:** depois do pagamento, "Solicitar protocolo" consulta a venda a cada 4 s, no máximo 15 vezes.
5. **Renovação:** abre solicitação nova; o certificado anterior fica no histórico com a validade original. O botão está
   desligado ("Em breve").
6. **Vencimento e urgência:** a lista traz certificados não renovados com fim até hoje + 3.650 dias; "Precisam
   renovar" = vencidos + vencem em até 30 dias; faixas e período do Dashboard na seção 4.2; taxa de renovação =
   renovados ÷ vencendo no período; certificado "sem contato" é o que não tem e-mail ou telefone.
7. **Bird ID gratuito:** consulta a base biométrica; fora dela, pergunta se há CNH emitida depois de 2016 (com CNH,
   videoconferência; sem, atendimento presencial).
8. **Comissão:** dinheiro é confirmado ou revertido à mão; a configuração por vendedor é um percentual de 0,01 a 100 ou
   "cai para o sistema"; o detalhe mostra a distribuição pela rede.
9. **Preço em cascata na rede:** quem não é administrador só cadastra subordinado com custo ≥ preço de venda do
   superior, e preço ≥ custo.
10. **Notas, descontos:** anual e bianual de 0 a 50%, padrão 15% e 20%; o código não mostra como o desconto entra no
    preço cobrado.
11. **Notas, mensalidade mínima:** ≥ o preço que o contador paga pelo plano (`purchase_price`); o excedente "é
    repassado a você via PIX".
12. **Notas, teste grátis:** todo cliente novo começa em teste; depois dele, o acesso do cliente e o do contador ao
    acessar como cliente ficam bloqueados até o pagamento. A duração vem do plano (`trial_days`).
13. **Notas, "Vale até":** mês e ano (`billing_period`); "o plano fica liberado para o cliente neste mês"; janela de 12
    meses a partir do mês corrente; preço fixo salvo se o plano permitir edição.
14. **Notas, "a vencer":** janela de 30 dias (`UPCOMING_DAYS`).
15. **Projeção financeira** (texto literal): "Vencimento = data de validade do acesso; quem nunca pagou vence na data do
    cadastro. Cada 30 dias de atraso conta uma fatura."
16. **DRE:** o AV % vem pronto do servidor em cada linha; linhas de destaque, total e detalhe por nível.
17. **Créditos da IA:** 3 por mensagem com anexo, senão o custo da habilidade (padrão 1); +50 por cliente que contratar
    pelo link de indicação; +200 por emissão ou renovação pelo portal; anexo até 10 MB.
18. **Agendamento:** "sem retorno" gera alerta para gestores; o atendente "pega" o atendimento; a configuração define
    atendentes por horário e o intervalo mínimo para agendar.
19. **Gateways:** PIX com expiração em minutos; parcelamento com vencimento de 0 a 30 dias.

### 6.1 Em breve, desligado ou simulado no próprio mock

| Função | Como está |
| --- | --- |
| Minha Chave PIX (menu) | item cinza "Em breve"; a rota existe e abre pela URL (3.17) |
| Subconta Safe2Pay | salva os dados, mas "a subconta será criada quando a integração com a Safe2Pay for liberada" |
| Renovar certificado, Relatório do Financeiro do Escritório, cartão no modal de venda | desabilitados ou "em desenvolvimento" |
| Bloco da Visão geral sem o app | cinza, sem clique, selo "Em breve" |
| Licenças, indicações e funil | dados fixos no código, sem chamada |
| Canal de suporte | "será divulgado em breve" na capa; a tela de acesso negado aponta para o WhatsApp |
| Telas do ERP | ações respondem "(Simulação)" |
| Modo demonstração | ligado no código, com usuário e empresa fixos e o bloqueio por perfil desligado |

### 6.2 Provedores e serviços externos citados

Safe2Pay (subconta, split, boleto, PIX e link); Soluti/SISCD (agendamento e emissão de certificado); Bird ID; ReceitaWS
(consulta de CNPJ); ViaCEP (CEP); serviços de IP e cidade chamados pelo navegador na tela de acesso negado (3.21).
Nenhum deles está integrado no Interos nem no ERP Intercert (`04-inventario-repositorio.md`).

## 7. Defeitos e incoerências do mock (não copiar)

### 7.1 Celular e acessibilidade
- Todas as telas: menu lateral fixo de 256 px, sem gaveta; sobra 134 px para o conteúdo e a página rola na horizontal
  (`evidencias/contador-escritorio-overview--padrao-390.jpg`, `evidencias/contador-notas-clientes--padrao-390.jpg`).
- Erros de validação sem `aria-invalid` e `aria-describedby`; foco não volta ao botão de origem ao fechar modal; menu
  do usuário sem `aria-expanded` e sem fechar com ESC; botões com `aria-label` "undefined" em Clientes (3.8); botão de
  mostrar senha com 28 px de altura (3.19); "×" com rótulo em inglês.

### 7.2 Estado e navegação
- Nenhuma tela guarda aba, filtro, página ou conversa na URL.
- Item ativo dentro de grupo recolhido fica invisível (`evidencias/shell-sidebar--grupo-recolhido-e-pix-em-breve.jpg`);
  o título da aba é sempre "Intercert Demo".
- Nomes de menu e de tela diferentes: Meus Clientes × "Painel do Contador"; Notas dos Clientes × "Notas Fiscais dos
  Clientes"; Download XMLs × "Download de XMLs"; Minha Chave PIX × título da página.
- "Cobranças" leva a Vendas de Planos sem a empresa; o CTA de Meus planos não leva o plano; "Cadastrar Cliente" sai do
  portal e perde a venda em andamento (3.7); o atalho DRE do Financeiro do Escritório leva à DRE dos clientes.

### 7.3 Números que não fecham entre telas
- Certificados: Visão geral e Dashboard mostram 15/3/5 com data de referência implícita de 27/11/2025; a lista mostra
  15/15/0 pela data do navegador; o mesmo certificado aparece como "vence em 18 dias" e "vencido há 349 dias".
- Gráfico de 12 meses soma 25 vencimentos para 15 pendentes; "2 sem contato" com contato em todos os 15; "Emitidos
  neste mês" mostra outubro; "Os mais urgentes primeiro" omite os mais atrasados.
- Visão geral: Clientes "0 de 0" contra 7 empresas em Meus Clientes; "A receber" e "Já recebido" em R$ 0,00 contra
  comissões listadas em Minhas comissões.
- Licenças: 40 ativas e "viraram licença 11" contra "Clientes 10" na tela Clientes.
- Dashboard Financeiro: "0 de 0" e "Total em uso 0" ao lado de uma tabela com 7 clientes ativos; custo igual para todos
  os clientes apesar de planos diferentes; margem zero em verde.

### 7.4 Dados que não persistem e formatos desencontrados
- O servidor do mock devolve dados fixos ou o mesmo envelope vazio para quase toda chamada; nenhuma mutação persiste:
  cadastro de empresa ("Empresa cadastrada."), cliente ("Cliente criado com sucesso!"), lançamentos ("OK"), módulos,
  perfil (`evidencias/contador-notas-clientes--cadastro-salvo-sem-persistir.jpg`,
  `evidencias/contador-notas-financeiro-escritorio--apos-salvar.jpg`).
- Campos da resposta diferentes dos que a tela lê: comissões da aba Certificação saem "Venda não confirmada"; planos
  saem "Plano" com R$ 0,00; notas fiscais saem "—" com status "Authorized"; Clientes sai "N/D".
- Busca, filtros e período enviados ao servidor e ignorados (certificados, comissões, notas, Dashboard); filtros só no
  navegador (Financeiro dos Clientes, Licenças); a tela pede 15 por página e recebe 20; datas em três formatos no dado;
  acentos codificados duas vezes nas respostas.

### 7.5 Segurança e isolamento
- Rotas `/accountant/*` sem guarda: o Dashboard de certificados abre sem o app liberado
  (`evidencias/shell-sem-permissao--sem-acesso-ao-app-simulado.jpg`); as telas de Notas liberam a tela quando a
  consulta de permissão falha; o contador abre `/settings`, `/certificate`, `/wallet`, `/erp`, `/gestao` e `/notas`
  pela URL (3.22).
- Senha provisória do cliente em texto puro no corpo da chamada (3.10); "Configurar senha" pressupõe guardar a senha do
  contador no Notas (3.19).
- Área "Acessando como" permite emitir NF-e e NFC-e e enviar o certificado A1 do cliente com a senha
  (`evidencias/shell-notas-acesso-cliente--emitir-nfe.jpg`); o contexto fica só no `sessionStorage`.
- Venda com voucher confirma o pagamento sozinha; a venda nasce com protocolo antes do pagamento (3.7).
- "Sair" não limpa a sessão do navegador; a tela de acesso negado consulta serviços externos de IP e cidade pelo
  navegador e afirma um registro que não faz (`evidencias/shell-sem-permissao--acesso-restrito.jpg`).
- CNPJ da subconta validado só pelo tamanho (3.17).

### 7.6 Validação e textos
- CPF sem dígito verificador (111.111.111-11 passa), data futura e idade sem conferência
  (`evidencias/contador-certificados-clientes--cadastro-pf-validacao.jpg`); valor mínimo e duplicidade só no navegador;
  cupom e voucher inválidos aceitos sem aviso.
- Mensagens em inglês ("Required", "String must contain at least 6 character(s)", "Password confirmation doesn't
  match"); status "Authorized" em inglês; erro de digitação "cosulta QSA".
- Asterisco só em Mensalidade, com os sete campos obrigatórios; desconto de dois anos em três grafias; valor sem
  máscara e de leitura ambígua (12.5 vale 12,50; 1.234 é recusado); período invertido aceito na DRE.
- Importação: todo CPF sai "Já cadastrado"; a linha repetida dentro do arquivo não é apontada; "Importar mesmo assim"
  cria cadastro duplicado; o modelo traz exemplos fora da própria regra
  (`evidencias/contador-certificados-clientes-importacao--revisao.jpg`).

### 7.7 Controles mortos, "em breve" e rotas quebradas
- "Esqueceu a senha?" leva a 404 (`evidencias/shell-404--link-esqueceu-a-senha.jpg`); seis rotas quebram com
  "Application error"; "Ver detalhes" do Bird ID derruba a página
  (`evidencias/contador-certificados-operacao--bird-id-ver-detalhes-erro.jpg`).
- "Ver venda" abre sempre a mesma venda, de outro cliente (`evidencias/contador-certificados-operacao--ver-venda.jpg`);
  "Editar" cliente abre vazio; "Detalhes" mostra vendas de outros clientes.
- Seletor de Módulos com nomes de empresas no lugar do catálogo (`evidencias/contador-notas-clientes--modal-modulos.jpg`);
  Vender plano não passa da etapa 1 (`evidencias/contador-notas-clientes--vender-plano-etapa-1-validacao.jpg`).
- Download de XMLs falha em silêncio (erro de script) e o contrato previsto manda o ZIP em base64 dentro da resposta;
  falha de rede deixa "Carregando…" para sempre na Visão geral e no Dashboard.
- Renovar, Relatório e cartão desabilitados sem explicação visível; Minha Chave PIX "Em breve" no menu e aberta pela
  URL (`evidencias/contador-notas-financeiro-pix--rota-oculta.jpg`).
- O tour anuncia apps, arrastar, notificações e perfil que o contador não tem; o perfil não tem link no shell e não
  salva (campos obrigatórios desabilitados, `evidencias/shell-perfil--aba-perfil-validacao.jpg`); notificações são
  buscadas em toda página sem lugar para exibi-las; links do ERP apontam para rotas inexistentes.

### 7.8 Pistas do ERP conferidas (spec §5)
Valores multiplicados por 100: não observados (os preços saem certos). Saldo de voucher "N/D": não há tela de saldo
nesta parte; "N/D" aparece em Clientes. Datas: formatadas na tela, em três formatos no dado. Falta de aviso de venda
repetida: confirmada. Falta da situação vencido ou perdido nas vendas: confirmada.

## 8. Dúvidas sobre o mock

As dúvidas de negócio que mudam o desenho estão em `03-especificacao.md`, seção 5 (D-…), e as decisões da spec §6
(D1 a D13); aqui ficam as de cada tela, remetendo às de lá quando são as mesmas.

- **Visão geral (3.1).** M-1 "Pendentes" inclui os vencidos? M-2 O período de 30 dias do bloco de certificados é fixo
  ou acompanha o Dashboard? M-3 O bloco Notas leva ao Painel financeiro ou a Clientes Notas? M-4 "A receber" é só do
  Notas ou soma certificação e licenças? M-5 Bloco de submódulo desligado some ou aparece "em breve"?
- **Licenças (3.2).** Janela e conceito de "sistema": D-L1. M-6 O contador precisa da lista (cliente, sistema,
  validade, situação)? M-7 Dois módulos do mesmo sistema contam uma ou duas licenças?
- **Minhas comissões (3.3).** Quem vê o quê: D4. M-8 A liquidada é "Recebido" ou "Pago"? M-9 Qual a regra da coluna
  Tipo (venda direta × comissão)? M-10 Que formas de pagamento existem além de Dinheiro e Safe2Pay? M-11 As comissões
  das mensalidades do Notas entram numa terceira aba? M-12 O estorno mostra data, motivo e valor? Existe estorno
  parcial? Precisa de extrato ou exportação?
- **Meus planos (3.4).** Margem, teste e liberação: D-N1, D-N2, D-N9. M-13 O CTA abre a venda com o plano escolhido, e
  para qual cliente? M-14 "Preço editável" tem piso e teto? M-15 Plano marcado para não aparecer some? O destaque
  "Maior margem" é desejado?
- **Assistente de IA (3.5).** Custos e créditos: D11. M-16 A conversa tem cliente? "Assunto" é etiqueta da conversa?
  M-17 Conversas são da pessoa ou do escritório? Quem exclui? Há prazo de guarda? M-18 Os limites de anexo (1 arquivo,
  10 MB, PDF, XLSX, CSV, XML) valem em produção? M-19 Qual é o link oficial de indicação e como a contratação é
  atribuída? O +200 vale uma vez por certificado? M-20 Deve existir extrato de créditos?
- **Dashboard de certificados (3.6).** M-21 "Pendente de renovação" inclui vencido há mais de um ano? M-22 A taxa de
  renovação conta os que venceram ou os que vencem nos últimos 30 dias? M-23 O período afeta só a taxa ou também cards
  e gráficos? M-24 "Emitidos neste mês" é o mês civil ou os últimos 30 dias?
- **Certificados digitais (3.7).** Caminho da jornada: D1. M-25 Na renovação, quem renova, com que preço, e a venda
  nova nasce com cliente e produto da anterior? M-26 O voucher é pacote pré-pago do escritório? Por que dispensa a forma
  de pagamento? M-27 Quem cria cupom, e o desconto pode levar o valor abaixo do custo? M-28 Venda pendente expira ou
  pode ser cancelada? M-29 Nos agendamentos, as situações vêm da certificadora? Quem é o atendente? M-30 O que é a
  coluna Tipo do Bird ID?
- **Clientes e importação (3.8, 3.9).** Cadastro mestre e funil: D-C1, D-C2. M-31 Na importação, cliente já cadastrado
  é atualizado ou pulado? M-32 O contador pode enviar documentos do cliente (Bird ID), e com que base legal?
- **Meus Clientes (3.10).** Margem, teste, "Vale até": D-N1 a D-N3. M-33 CNPJ, nascimento e endereço entram no
  cadastro ou só na primeira venda? M-34 O teto de 50% dos descontos é do Notas ou da política comercial? O bianual
  pode ser menor que o anual? M-35 Os módulos são livres ou só dentro do plano vendido? M-36 "Sua margem" aparece para
  toda a equipe do escritório?
- **Vendas de Planos (3.12).** M-37 "Cancelar venda" exclui ou fica no histórico? M-38 Venda paga com erro de
  liberação: o contador libera sozinho? M-39 Quem libera formas de pagamento e parcelamento ao escritório?
- **Notas dos Clientes e XML (3.11, 3.18).** Situações e XMLs: D-N6, D-N8. M-40 A lista mostra valor, destinatário e
  chave de acesso? M-41 Abre no mês corrente? M-42 Há prazo de consulta ou de guarda dos XMLs? A geração do ZIP é em
  segundo plano, com aviso?
- **Financeiro (3.13 a 3.16).** DRE e caixa: D-N7, D-F1, D-F2. M-43 "Total em uso" é a quantidade de clientes com
  acesso vigente? A inadimplência exclui quem está em teste? M-44 A projeção desconta os descontos e considera quem
  está em teste? M-45 O histórico é de repasses ao contador ou de pagamentos dos clientes? M-46 O Financeiro dos
  Clientes tem visão de todos ou só por empresa? M-47 A forma de pagamento é texto livre ou cadastro? Categoria,
  cliente, fornecedor e nota vinculada entram no formulário? M-48 O que terá o botão Relatório?
- **Chave PIX (3.17).** Provedor e recebedor: D10. M-49 A tela oculta (conta bancária, chave PIX, subconta Safe2Pay
  com split) é o desenho pretendido? Quem altera dados bancários, e com segundo fator?
- **Configurar senha e "Acessando como" (3.19, 3.20).** Emissão e aceite: D-N4, D-N5. M-50 Que itens do menu do
  cliente entram na sessão delegada, e quais só para leitura? M-51 Empresa em teste ou bloqueada: como fica o acesso
  delegado?
- **Entrada e moldura (3.21, 3.22).** Notificações e funções: D-A5, D-A2. M-52 O contador terá tour? Com que passos? O
  "visto" é por pessoa? M-53 A agenda, a mensagem do dia e o calendário da página inicial entram? M-54 O que entra no
  menu do usuário e no perfil (as seis abas do mock)? M-55 Quem altera "Usuário contador" e o grupo (o perfil do mock
  deixa o próprio usuário)? M-56 Gestão e ERP entram no portal? M-57 Registro de outro escritório responde como
  inexistente (spec §1.1) ou "Acesso restrito" (mock)? Proponho valer a spec.

## 9. Fecho de cobertura

| Parte | Telas e áreas | Formulários | Modais | Fluxos | Outros |
| --- | --- | --- | --- | --- | --- |
| M1 Entrada e shell | 19 áreas do shell e da entrada; 63 rotas fora do menu do contador | 11 enviados vazios ou inválidos e 6 só lidos | — | entrada, saída e tour | 30 rotas que respondem 404 |
| M2 Meu escritório | 5 | 3 | 1 | 10 | carregando, erro e vazio provocados |
| M3 Certificado digital | 4 | 9 | 11 | 13 | 23 estados (6 [SIMULADO]) |
| M4 Notas | 4 (com a área "Acessando como") | 5 | 2 | 7 | carregando, vazio, erro e 403 provocados |
| M5 Financeiro, XML e senha | 7 (com a Chave PIX) | 10 | 5 | 12 | |
| M6 Código do mock | cerca de 85 caminhos fora do menu | 143 esquemas de validação | — | — | 163 ações de servidor, 51 chamadas da API, roteiros de tutorial de 88 rotas |
| **Total no navegador** | **20 telas do portal, 19 áreas de shell e entrada, 63 rotas internas** | **44** | **19** | **42** | **80 capturas** em `evidencias/` |

Larguras de 1440 px e 390 px em todas as telas do portal.

O que ficou de fora, e por quê:

- **Efeito fora do mock (parei antes do envio):** confirmação de pagamento, protocolo, emissão, download e instalação
  do A3, login Bird ID, confirmação de e-mail, aceite de termos, senha de emissão, agendamento, troca de senha, chave de
  API, gateway, subconta Safe2Pay, cobrança e repasse, envio de certificado A1 e emissão de nota na área "Acessando
  como".
- **Controles desabilitados ou "em breve":** Renovar, Relatório, cartão, Chave PIX pelo menu.
- **Telas que quebram no próprio mock:** seis rotas com "Application error", detalhe do Bird ID, carteira, painel do
  `/notas` e os dashboards de vendas e de agenda (só código).
- **Perfil único, com o bloqueio por perfil desligado:** outros perfis e "sem permissão" só por interceptação
  ([SIMULADO]).
- **Dados fixos ou vazios:** DRE sem linhas, Download de XMLs sem meses, Vendas de planos e Agendamentos vazios;
  nenhuma mutação ficou gravada, então a persistência real não pôde ser vista; a segunda etapa da venda de plano só foi
  lida no DOM oculto e no código, porque a primeira não avança.
- **Fora do alcance do navegador:** o backend real por trás das chamadas, o catálogo completo de permissões, a duração
  padrão do teste grátis, a forma como os descontos entram no preço e os valores de situação do usuário.

