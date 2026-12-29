/**
 * Catálogo de acessos — módulo Portal do Contador (`contador.acessar`).
 *
 * Só o público parceiro enxerga este módulo: o resolvedor nega todo nó `contador.*` ao público interno e todo nó
 * interno ao parceiro (passo de público, src/server/auth/permissions.ts). As telas declaram o submódulo dono
 * (ativação comercial por escritório) e o item do menu do portal (`portalNav`). As regras usam só "all", `partnerRole`
 * (funções fixas: responsável, operador, consulta) e `partnerExtra` (o liberado a um operador); toda ação declara
 * `mutation`.
 *
 * Páginas: `requirePortalScreen`. Server Actions: `requirePortalPermission`. Rotas de API: `requirePortalApiPermission`
 * (src/server/auth/partner-session.ts). Desenho em docs/portal-contador/03-especificacao.md.
 */
import type { AccessRule, ModuleDef } from "./types";

/** O financeiro do escritório: o responsável e o operador a quem ele liberar. */
const FINANCE = { any: [{ partnerRole: "responsavel" }, { partnerExtra: "financeiro" }] } as const satisfies AccessRule;

export const CONTADOR = {
  key: "contador",
  label: "Portal do Contador",
  // Público parceiro com vínculo ativo num escritório ativo (o resto é conferido pela sessão do parceiro).
  rule: "all",
  deactivatable: false,
  screens: [
    {
      key: "contador.visao-geral",
      module: "contador",
      label: "Visão geral",
      description:
        "Início do portal: o escritório ativo, a função da pessoa, os submódulos contratados e os resumos de cada um. Destino de todo acesso negado no portal (nunca negada a um vínculo ativo).",
      routes: ["/portal-contador"],
      submodule: "escritorio",
      portalNav: { group: "escritorio", order: 1, icon: "LayoutDashboard" },
      rule: "all",
      sections: [],
      actions: [
        {
          key: "contador.visao-geral.trocar-escritorio",
          label: "Trocar de escritório (quem tem acesso a mais de um)",
          verb: "trocar-escritorio",
          // Não grava dado do escritório: reemite o cookie para outro escritório com vínculo ativo da mesma pessoa.
          rule: "all",
          mutation: false,
          guards: ["src/server/accountant-portal/session-actions.ts#switchOfficeAction"],
        },
      ],
      scope: null,
    },
    {
      key: "contador.meus-clientes",
      module: "contador",
      label: "Meus clientes",
      description:
        "Base própria de clientes do escritório (seção 8.1): cadastro, busca, importação por planilha e a indicação de um cliente à Intercert. Não é a carteira autorizada pela Intercert nem vira lead sozinha.",
      routes: ["/portal-contador/meus-clientes", "/portal-contador/meus-clientes/importar"],
      submodule: "meus-clientes",
      portalNav: { group: "trabalho", order: 1, icon: "ContactRound" },
      rule: "all",
      sections: [],
      actions: [
        {
          key: "contador.meus-clientes.gerir",
          label: "Cadastrar, editar, inativar e reativar cliente do escritório",
          verb: "gerir",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: [
            "src/server/accountant-portal/office-client-actions.ts#saveOfficeClientAction",
            "src/server/accountant-portal/office-client-actions.ts#setOfficeClientStatusAction",
            "src/server/accountant-portal/office-client-actions.ts#tagOfficeClientsAction",
            "src/server/accountant-portal/xml-actions.ts#registerXmlClientsAction",
          ],
        },
        {
          key: "contador.meus-clientes.importar",
          label: "Importar clientes por planilha",
          verb: "importar",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: ["src/server/accountant-portal/office-client-actions.ts#readOfficeClientsFileAction", "src/server/accountant-portal/office-client-actions.ts#importOfficeClientsAction"],
        },
        {
          key: "contador.meus-clientes.indicar",
          label: "Indicar um cliente do escritório à Intercert",
          verb: "indicar",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: ["src/server/accountant-portal/office-client-actions.ts#referOfficeClientAction"],
        },
      ],
      scope: null,
    },
    {
      key: "contador.tarefas",
      module: "contador",
      label: "Tarefas",
      description:
        "TaskInter (seção 8.2): as tarefas do escritório no mês, em lista ou calendário, com etapas, responsável, histórico e as que pedem atenção (atrasadas, de hoje e dos próximos 7 dias). O responsável vê também o quadro da equipe e as rotinas que geram as tarefas.",
      routes: ["/portal-contador/tarefas"],
      submodule: "tarefas",
      portalNav: { group: "trabalho", order: 2, icon: "ListChecks", label: "TaskInter" },
      rule: "all",
      sections: [
        { key: "contador.tarefas.equipe.ver", label: "Quadro da equipe (carga e pontualidade por pessoa)", rule: { partnerRole: "responsavel" } },
        { key: "contador.tarefas.rotinas.ver", label: "Rotinas do escritório", rule: { partnerRole: "responsavel" }, routes: ["/portal-contador/tarefas/rotinas"] },
      ],
      actions: [
        {
          key: "contador.tarefas.executar",
          label: "Criar, fazer, passar, dispensar e reabrir tarefa",
          verb: "executar",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: [
            "src/server/accountant-portal/task-actions.ts#createTaskAction",
            "src/server/accountant-portal/task-actions.ts#changeTasksAction",
            "src/server/accountant-portal/client-app-actions.ts#createTicketTaskAction",
          ],
        },
        {
          key: "contador.tarefas.configurar",
          label: "Criar, mudar, pausar e excluir rotina; definir quem cuida de cada cliente",
          verb: "configurar",
          rule: { partnerRole: "responsavel" },
          mutation: true,
          guards: [
            "src/server/accountant-portal/task-actions.ts#saveRoutineAction",
            "src/server/accountant-portal/task-actions.ts#setRoutineActiveAction",
            "src/server/accountant-portal/task-actions.ts#removeRoutineAction",
            "src/server/accountant-portal/task-actions.ts#addStarterRoutinesAction",
            "src/server/accountant-portal/task-actions.ts#setClientOwnersAction",
          ],
        },
      ],
      scope: null,
    },
    {
      key: "contador.documentos",
      module: "contador",
      label: "Documentos",
      description:
        "DriveInter (seção 8.4): os arquivos do escritório por cliente, pasta e mês, com busca, download e a visão de quem ainda não tem documento no mês. As pastas reservadas só aparecem para o responsável.",
      routes: ["/portal-contador/documentos"],
      submodule: "documentos",
      portalNav: { group: "trabalho", order: 3, icon: "FolderOpen", label: "DriveInter" },
      rule: "all",
      viewGuards: [
        { guard: "src/app/api/portal-contador/documentos/[arquivo]/route.ts#GET", label: "Abrir ou baixar um arquivo" },
        { guard: "src/app/api/portal-contador/documentos/zip/route.ts#GET", label: "Baixar vários arquivos num .zip" },
        { guard: "src/app/api/portal-contador/documentos/route.ts#GET", label: "Arquivos anexados a uma tarefa do TaskInter" },
      ],
      sections: [
        { key: "contador.documentos.links.ver", label: "Links criados para os clientes do escritório", rule: { partnerRole: ["responsavel", "operador"] } },
        { key: "contador.documentos.lixeira.ver", label: "Lixeira", rule: { partnerRole: ["responsavel", "operador"] } },
      ],
      actions: [
        {
          key: "contador.documentos.organizar",
          label: "Enviar, renomear, mover, excluir e restaurar arquivo",
          verb: "organizar",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: [
            "src/server/accountant-portal/drive-actions.ts#changeFilesAction",
            "src/app/api/portal-contador/documentos/route.ts#POST",
            "src/app/api/portal-contador/documentos/[arquivo]/route.ts#PUT",
            "src/app/api/portal-contador/documentos/[arquivo]/route.ts#POST",
            "src/app/api/portal-contador/documentos/[arquivo]/route.ts#DELETE",
          ],
        },
        {
          key: "contador.documentos.compartilhar",
          label: "Criar e cancelar link para o cliente do escritório baixar arquivos",
          verb: "compartilhar",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: ["src/server/accountant-portal/drive-actions.ts#createShareAction", "src/server/accountant-portal/drive-actions.ts#revokeShareAction"],
        },
        {
          key: "contador.documentos.configurar",
          label: "Criar, renomear e excluir pasta; apagar arquivos da lixeira de vez",
          verb: "configurar",
          rule: { partnerRole: "responsavel" },
          mutation: true,
          guards: [
            "src/server/accountant-portal/drive-actions.ts#saveFolderAction",
            "src/server/accountant-portal/drive-actions.ts#removeFolderAction",
            "src/server/accountant-portal/drive-actions.ts#purgeTrashAction",
          ],
        },
      ],
      scope: null,
    },
    {
      key: "contador.app",
      module: "contador",
      label: "App dos clientes",
      description:
        "AppInter (seção 8.5): o aplicativo do cliente com a marca do escritório. Aqui ficam os documentos pedidos e os que faltam, o que foi para o app (visto, pago), as solicitações dos clientes e quem tem acesso. Pedidos e documentos de pastas reservadas só aparecem para o responsável, que também cuida da marca e dos pedidos que se repetem.",
      routes: ["/portal-contador/app"],
      submodule: "app-cliente",
      portalNav: { group: "trabalho", order: 4, icon: "Smartphone", label: "AppInter" },
      rule: "all",
      sections: [
        { key: "contador.app.acessos.ver", label: "Quem de cada cliente tem acesso ao app", rule: { partnerRole: ["responsavel", "operador"] } },
        { key: "contador.app.ajustes.ver", label: "Marca do app e pedidos que se repetem", rule: { partnerRole: "responsavel" } },
      ],
      actions: [
        {
          key: "contador.app.atender",
          label: "Pedir documento aos clientes, responder solicitações e transformá-las em tarefa",
          verb: "atender",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: [
            "src/server/accountant-portal/client-app-actions.ts#createAsksAction",
            "src/server/accountant-portal/client-app-actions.ts#changeAsksAction",
            "src/server/accountant-portal/client-app-actions.ts#removeAsksAction",
            "src/server/accountant-portal/client-app-actions.ts#openClientTicketAction",
            "src/server/accountant-portal/client-app-actions.ts#replyClientTicketAction",
            "src/server/accountant-portal/client-app-actions.ts#changeClientTicketAction",
            "src/server/accountant-portal/client-app-actions.ts#createTicketTaskAction",
          ],
        },
        {
          key: "contador.app.publicar",
          label: "Pôr documento e guia no app do cliente, corrigir e tirar",
          verb: "publicar",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: [
            "src/server/accountant-portal/client-app-actions.ts#publishFilesAction",
            "src/server/accountant-portal/client-app-actions.ts#unpublishFilesAction",
          ],
        },
        {
          key: "contador.app.convidar",
          label: "Dar, mudar, devolver e encerrar o acesso de alguém do cliente",
          verb: "convidar",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: [
            "src/server/accountant-portal/client-app-actions.ts#grantAccessAction",
            "src/server/accountant-portal/client-app-actions.ts#inviteClientsAction",
            "src/server/accountant-portal/client-app-actions.ts#editAccessAction",
            "src/server/accountant-portal/client-app-actions.ts#reinviteAction",
            "src/server/accountant-portal/client-app-actions.ts#setAccessActiveAction",
          ],
        },
        {
          key: "contador.app.ver-como",
          label: "Ver o app como o cliente vê (30 minutos, só para olhar)",
          verb: "ver-como",
          // Não grava dado do escritório: abre uma prévia de leitura no próprio navegador.
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: false,
          guards: ["src/server/accountant-portal/client-app-actions.ts#previewAppAction"],
        },
        {
          key: "contador.app.configurar",
          label: "Criar o app, mudar a marca e os pedidos que se repetem",
          verb: "configurar",
          rule: { partnerRole: "responsavel" },
          mutation: true,
          guards: [
            "src/server/accountant-portal/client-app-actions.ts#saveAppAction",
            "src/server/accountant-portal/client-app-actions.ts#saveAskRuleAction",
            "src/server/accountant-portal/client-app-actions.ts#setAskRuleActiveAction",
            "src/server/accountant-portal/client-app-actions.ts#removeAskRuleAction",
            "src/server/accountant-portal/client-app-actions.ts#addStarterAsksAction",
          ],
        },
      ],
      scope: null,
    },
    {
      key: "contador.xml",
      module: "contador",
      label: "Notas em XML",
      description:
        "XMLInter (seção 8.8): os XML das notas dos clientes do escritório, por cliente e mês, com o que falta, o que não tem autorização, a busca, a conferência pela relação de chaves e o histórico das importações e exportações.",
      routes: ["/portal-contador/xml"],
      submodule: "xml",
      portalNav: { group: "trabalho", order: 5, icon: "ReceiptText", label: "XMLInter" },
      rule: "all",
      viewGuards: [
        { guard: "src/server/accountant-portal/xml-actions.ts#readXmlNoteAction", label: "Produtos, impostos e eventos de uma nota" },
        { guard: "src/server/accountant-portal/xml-actions.ts#checkXmlKeysAction", label: "Conferir uma relação de chaves de acesso" },
        { guard: "src/app/api/portal-contador/xml/[nota]/route.ts#GET", label: "Baixar o XML de uma nota" },
      ],
      sections: [],
      actions: [
        {
          key: "contador.xml.importar",
          label: "Importar os XML das notas",
          verb: "importar",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: ["src/app/api/portal-contador/xml/route.ts#POST", "src/server/accountant-portal/xml-actions.ts#finishXmlImportAction"],
        },
        {
          key: "contador.xml.conferir",
          label: "Pedir o que falta ao cliente, marcar sem movimento e dispensar número",
          verb: "conferir",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: [
            "src/server/accountant-portal/xml-actions.ts#markXmlAskedAction",
            "src/server/accountant-portal/xml-actions.ts#setXmlNoMovementAction",
            "src/server/accountant-portal/xml-actions.ts#excuseXmlNumbersAction",
            "src/server/accountant-portal/xml-actions.ts#restoreXmlNumbersAction",
          ],
        },
        {
          key: "contador.xml.exportar",
          label: "Exportar as notas em .zip ou planilha",
          verb: "exportar",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: [
            "src/server/accountant-portal/xml-actions.ts#startXmlExportAction",
            "src/app/api/portal-contador/xml/exportar/[id]/route.ts#GET",
            "src/app/api/portal-contador/xml/planilha/route.ts#GET",
          ],
        },
        {
          key: "contador.xml.excluir",
          label: "Excluir notas e desfazer uma importação",
          verb: "excluir",
          rule: { partnerRole: "responsavel" },
          mutation: true,
          guards: [
            "src/server/accountant-portal/xml-actions.ts#undoXmlImportAction",
            "src/server/accountant-portal/xml-actions.ts#removeXmlNotesAction",
            "src/server/accountant-portal/xml-actions.ts#removeXmlOrphansAction",
          ],
        },
      ],
      scope: null,
    },
    {
      key: "contador.relatorios",
      module: "contador",
      label: "Relatórios",
      description:
        "Relatórios por e-mail (seção 8.3): o resumo do dia, o da semana e o fechamento do mês, com a prévia de como chegam, os últimos envios e quem recebe. Cada pessoa liga os próprios; o responsável define os de todos. O conteúdo segue as permissões de quem recebe (o operador recebe as próprias tarefas).",
      routes: ["/portal-contador/relatorios"],
      submodule: "escritorio",
      portalNav: { group: "trabalho", order: 6, icon: "MailCheck" },
      rule: "all",
      sections: [{ key: "contador.relatorios.equipe.ver", label: "Quem recebe no escritório, com os envios de todos", rule: { partnerRole: "responsavel" } }],
      actions: [
        {
          key: "contador.relatorios.receber",
          label: "Ligar ou desligar os próprios relatórios e pedir um na hora",
          verb: "receber",
          // Só a preferência da própria pessoa e um e-mail para ela mesma: não muda dado do escritório.
          rule: "all",
          mutation: false,
          guards: ["src/server/accountant-portal/report-actions.ts#setMyReportAction", "src/server/accountant-portal/report-actions.ts#sendMyReportAction"],
        },
        {
          key: "contador.relatorios.configurar",
          label: "Definir quem do escritório recebe cada relatório",
          verb: "configurar",
          rule: { partnerRole: "responsavel" },
          mutation: true,
          guards: ["src/server/accountant-portal/report-actions.ts#setPersonReportAction"],
        },
      ],
      scope: null,
    },
    {
      key: "contador.assistente",
      module: "contador",
      label: "Assistente de IA",
      description:
        "Assistente de IA (seção 8.7): perguntas fiscais, contábeis e de departamento pessoal, com a resposta apoiada em fonte oficial. A conversa é de quem perguntou, até a pessoa compartilhar com o escritório. Tem limite de perguntas por mês.",
      routes: ["/portal-contador/assistente"],
      submodule: "assistente",
      portalNav: { group: "trabalho", order: 7, icon: "Sparkles" },
      rule: "all",
      sections: [{ key: "contador.assistente.uso.ver", label: "Quanto cada pessoa usou no mês e o aviso do limite", rule: { partnerRole: "responsavel" } }],
      actions: [
        {
          key: "contador.assistente.perguntar",
          label: "Perguntar, avaliar a resposta e cuidar das próprias conversas",
          verb: "perguntar",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: [
            "src/app/api/portal-contador/assistente/route.ts#POST",
            "src/server/accountant-portal/assistant-actions.ts#changeChatAction",
            "src/server/accountant-portal/assistant-actions.ts#removeChatAction",
            "src/server/accountant-portal/assistant-actions.ts#rateAnswerAction",
          ],
        },
      ],
      scope: null,
    },
    {
      key: "contador.financeiro",
      module: "contador",
      label: "Financeiro",
      description:
        "Financeiro do escritório (seção 8.6): receitas, despesas e caixa do próprio escritório, os honorários de cada cliente, a cobrança com Pix e o resultado. Só o responsável e o operador a quem ele liberar, na Equipe. Não mostra comissão nem dado financeiro dos clientes.",
      routes: ["/portal-contador/financeiro", "/portal-contador/financeiro/honorarios", "/portal-contador/financeiro/resultado", "/portal-contador/financeiro/ajustes"],
      submodule: "financeiro-escritorio",
      portalNav: { group: "escritorio", order: 2, icon: "Wallet" },
      rule: FINANCE,
      sections: [],
      actions: [
        {
          key: "contador.financeiro.lancar",
          label: "Lançar, alterar, dar baixa, cancelar e cobrar",
          verb: "lancar",
          rule: FINANCE,
          mutation: true,
          guards: [
            "src/server/accountant-portal/finance-actions.ts#createEntryAction",
            "src/server/accountant-portal/finance-actions.ts#changeEntriesAction",
            "src/server/accountant-portal/finance-actions.ts#changeFollowingAction",
            "src/server/accountant-portal/finance-actions.ts#chargeClientAction",
          ],
        },
        {
          key: "contador.financeiro.honorarios",
          label: "Definir, reajustar e encerrar honorários, na tela ou por planilha",
          verb: "honorarios",
          rule: FINANCE,
          mutation: true,
          guards: ["src/server/accountant-portal/finance-actions.ts#saveFeesAction", "src/server/accountant-portal/finance-actions.ts#readFeesFileAction"],
        },
        {
          key: "contador.financeiro.ajustar",
          label: "Acertar o saldo do caixa e mudar os ajustes",
          verb: "ajustar",
          rule: FINANCE,
          mutation: true,
          guards: ["src/server/accountant-portal/finance-actions.ts#setBalanceAction", "src/server/accountant-portal/finance-actions.ts#savePreferencesAction"],
        },
        {
          key: "contador.financeiro.pix",
          label: "Cadastrar, mudar e retirar a chave Pix que recebe dos clientes",
          verb: "pix",
          // É para onde vai o dinheiro: não se libera a mais ninguém.
          rule: { partnerRole: "responsavel" },
          mutation: true,
          guards: ["src/server/accountant-portal/finance-actions.ts#savePixAction"],
        },
        {
          key: "contador.financeiro.exportar",
          label: "Baixar os lançamentos em planilha",
          verb: "exportar",
          rule: FINANCE,
          mutation: false,
          guards: ["src/app/api/portal-contador/financeiro/route.ts#GET"],
        },
      ],
      scope: null,
    },
    {
      key: "contador.clientes",
      module: "contador",
      label: "Clientes",
      description:
        "Carteira do escritório: os clientes com vínculo ativo, cada um só nas categorias autorizadas, com quem autorizou e quando; o escritório cadastra cliente (fica aguardando a Intercert) e pede correção de cadastro.",
      routes: ["/portal-contador/clientes", "/portal-contador/clientes/[id]"],
      submodule: "carteira",
      portalNav: { group: "escritorio", order: 4, icon: "Briefcase", label: "Carteira Intercert" },
      rule: "all",
      sections: [],
      actions: [
        {
          key: "contador.clientes.cadastrar",
          label: "Cadastrar cliente na carteira (fica aguardando a Intercert, fora do funil)",
          verb: "cadastrar",
          // Decisão D-C2 (01/12/2026): o cadastro fica na carteira até a Intercert aprovar.
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: ["src/server/accountant-portal/request-actions.ts#requestClientRegistrationAction"],
        },
        {
          key: "contador.clientes.pedir-correcao",
          label: "Pedir correção do cadastro de um cliente da carteira",
          verb: "pedir-correcao",
          // Decisão D-C1 (01/12/2026): o contador não edita o cadastro mestre; pede e a Intercert aprova.
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: ["src/server/accountant-portal/request-actions.ts#requestClientCorrectionAction"],
        },
      ],
      scope: null,
    },
    {
      key: "contador.licencas",
      module: "contador",
      label: "Licenças",
      description:
        "Licenças dos clientes da carteira (categoria licenças): os produtos contratados no Interos, por sistema (produto do catálogo), ativas, a vencer (janela do escritório, padrão 30 dias), vencidas e suspensas, pela vigência do contrato (D-L1). Sem valores.",
      routes: ["/portal-contador/licencas"],
      submodule: "licencas",
      portalNav: { group: "escritorio", order: 5, icon: "KeyRound" },
      rule: "all",
      sections: [],
      actions: [],
      scope: null,
    },
    {
      key: "contador.comissoes",
      module: "contador",
      label: "Minhas comissões",
      description:
        "Comissões do escritório inteiro pelas indicações que viraram venda (D4): previstas, a receber e pagas, com cliente, sistema, parcela, competência, valor e datas. Sem base de cálculo, regra, contrato ou vendedor. Responsável e operador; consulta não vê valores do escritório.",
      routes: ["/portal-contador/comissoes"],
      submodule: "comissoes",
      portalNav: { group: "escritorio", order: 6, icon: "HandCoins" },
      rule: { partnerRole: ["responsavel", "operador"] },
      sections: [],
      actions: [],
      scope: null,
    },
    {
      key: "contador.avisos",
      module: "contador",
      label: "Avisos",
      description:
        "Avisos da pessoa no escritório ativo (D-A5): licença a vencer, pedido aprovado ou recusado, comissão liberada, paga ou estornada e certificado emitido, cancelado ou a vencer (30, 15 e 7 dias) — cada um só para quem pode ver o assunto. Também no sino do cabeçalho.",
      routes: ["/portal-contador/avisos"],
      submodule: "escritorio",
      portalNav: { group: "escritorio", order: 7, icon: "Bell" },
      rule: "all",
      sections: [],
      actions: [
        {
          key: "contador.avisos.marcar-lido",
          label: "Marcar avisos como lidos",
          verb: "marcar-lido",
          // Só o estado de leitura da própria pessoa: não grava dado do escritório (como trocar de escritório).
          rule: "all",
          mutation: false,
          guards: ["src/server/accountant-portal/notice-actions.ts#markPortalNoticesReadAction"],
        },
      ],
      scope: null,
    },
    {
      key: "contador.certificados",
      module: "contador",
      label: "Certificados",
      description:
        "Certificado digital (seção 7.7; D1): os pedidos que o escritório vendeu e os dos clientes da carteira com a categoria certificados — em andamento, válidos, que vencem em 30 dias, vencidos e cancelados — e a venda pelo escritório (cliente da carteira ou novo; desconto até o máximo do produto; cobrança pela Intercert). Preço só nos pedidos do escritório.",
      routes: ["/portal-contador/certificados"],
      submodule: "certificados",
      portalNav: { group: "certificados", order: 1, icon: "BadgeCheck" },
      rule: "all",
      sections: [],
      actions: [
        {
          key: "contador.certificados.vender",
          label: "Vender certificado (cliente da carteira ou novo; a cobrança sai pela Intercert)",
          verb: "criar",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: ["src/server/accountant-portal/certificate-actions.ts#sellPortalCertificateAction"],
        },
      ],
      scope: null,
    },
    {
      key: "contador.vendas",
      module: "contador",
      label: "Venda de sistemas",
      description:
        "Venda de pacotes do ERP Intercert pelo escritório (seção 7.9; D9): os contratos que o escritório vendeu, com a situação (em preparação, aguardando a assinatura do cliente, aguardando o pagamento, em implantação, cancelado) e o valor; vender um pacote à venda para um cliente da carteira ou novo, com desconto até o máximo do pacote. Fora do funil do comercial; comissão do escritório.",
      routes: ["/portal-contador/vendas"],
      submodule: "vendas",
      portalNav: { group: "escritorio", order: 8, icon: "ShoppingCart" },
      rule: "all",
      sections: [],
      actions: [
        {
          key: "contador.vendas.vender",
          label: "Vender pacote do ERP (contrato para a assinatura do cliente)",
          verb: "criar",
          rule: { partnerRole: ["responsavel", "operador"] },
          mutation: true,
          guards: ["src/server/accountant-portal/sale-actions.ts#sellErpPackageAction"],
        },
      ],
      scope: null,
    },
    {
      key: "contador.equipe",
      module: "contador",
      label: "Equipe",
      description:
        "Pessoas com acesso ao escritório, com função e situação. O responsável convida os demais logins, muda a função, libera o financeiro a um operador, reenvia o convite e desliga (decisão D-A1); operador e consulta só veem a lista.",
      routes: ["/portal-contador/equipe"],
      submodule: "escritorio",
      portalNav: { group: "escritorio", order: 3, icon: "Users" },
      rule: "all",
      sections: [],
      actions: [
        {
          key: "contador.equipe.convidar",
          label: "Convidar pessoa para o escritório e reenviar convite",
          verb: "convidar",
          rule: { partnerRole: "responsavel" },
          mutation: true,
          guards: ["src/server/accountant-portal/team-actions.ts#invitePortalMemberAction", "src/server/accountant-portal/team-actions.ts#resendPortalInviteAction"],
        },
        {
          key: "contador.equipe.editar",
          label: "Mudar a função de uma pessoa do escritório e liberar o financeiro a um operador",
          verb: "editar",
          rule: { partnerRole: "responsavel" },
          mutation: true,
          guards: ["src/server/accountant-portal/team-actions.ts#changePortalMemberRoleAction", "src/server/accountant-portal/team-actions.ts#setPortalMemberExtraAction"],
        },
        {
          key: "contador.equipe.desligar",
          label: "Desligar pessoa do escritório",
          verb: "desligar",
          rule: { partnerRole: "responsavel" },
          mutation: true,
          guards: ["src/server/accountant-portal/team-actions.ts#endPortalMembershipAction"],
        },
      ],
      scope: null,
    },
    {
      key: "contador.perfil",
      module: "contador",
      label: "Perfil e segurança",
      description: "Dados da pessoa, escritório e função ativos, troca de senha (na própria tela, com a senha atual) e saída.",
      routes: ["/portal-contador/perfil"],
      submodule: "escritorio",
      portalNav: { group: "configuracoes", order: 1, icon: "UserCog" },
      rule: "all",
      sections: [],
      actions: [
        {
          key: "contador.perfil.senha",
          label: "Criar a própria senha ou seguir com a provisória (primeiro acesso) e trocá-la",
          verb: "senha",
          // Não grava dado do escritório, só a senha da própria pessoa: vale também para a função consulta. É a única
          // ação liberada enquanto a senha provisória não foi trocada (requirePortalPermission).
          rule: "all",
          mutation: false,
          guards: ["src/server/accountant-portal/password-actions.ts#savePortalPasswordAction", "src/server/accountant-portal/password-actions.ts#keepPortalPasswordAction"],
        },
      ],
      scope: null,
    },
  ],
} as const satisfies ModuleDef;
