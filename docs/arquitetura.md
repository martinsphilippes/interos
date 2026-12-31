# INTEROS — Arquitetura e convenções (leitura obrigatória antes de codar)

## Stack (decidida, não rediscutir)
- Next.js 16 App Router + React 19 + TypeScript estrito. Tailwind v4. Deploy na Vercel com as funções em `gru1`
  (São Paulo, `regions` no vercel.json), perto do banco (Supabase `sa-east-1`): cada tela faz várias leituras e a ida
  e volta até os EUA multiplicava a latência.
- Banco: Postgres do Supabase (projeto `interos` (`vqkpyjpwxsmsqfgpdjao`), região `sa-east-1`, migrado do Firestore em 10/2026). Acesso
  **somente pelo servidor** (Server Components, Server Actions, Route Handlers) com o papel `interos_app` pela
  `DATABASE_URL` (pooler em modo transação). Modelo de documentos: uma tabela por coleção no schema `interos`
  (`id text`, `data jsonb`), que **não** é exposto pela Data API; RLS ligado com política só para `interos_app`.
  `src/server/docdb.ts` reproduz a API do Firestore Admin (doc/set/update/where/runTransaction/FieldValue), então os
  serviços não mudaram. Schema em `supabase/migrations/`.
- Produção, banco (14/12/2026): a `DATABASE_URL` da Vercel usa `interos_app.<ref>` pelo pooler (porta 6543) desde a
  publicação de 14/12, 17:36 (Brasília). Antes usava o `postgres`, cuja senha foi trocada em seguida. Consequências:
  - o **Instant Rollback** só serve para publicações a partir de 14/12, 17:36: as anteriores têm a URL antiga e não
    acessam o banco;
  - o segredo `DATABASE_URL` do GitHub, usado só pelo fluxo "Preparar produção" (que apaga e recria o banco), ficou
    com a senha antiga e não conecta, de propósito. O CI usa Postgres local e não depende dele;
  - no Supabase, a migration base aparece em 7 partes (`interos_docstore_1_base` a `interos_docstore_8_auth_list`),
    porque foi aplicada assim em 10/2026. As outras 20 casam com os arquivos pelo nome, e a versão registrada é a hora
    da aplicação, não o prefixo do arquivo. Por isso a produção lista 27 migrations para 21 arquivos.
- Login: Supabase Auth (e-mail/senha; Microsoft via provedor `azure`). O cliente do Supabase no navegador
  (`src/lib/supabase/client.ts`) é usado **só** para autenticar; nenhum dado é lido do navegador.
- Datas: sempre strings ISO 8601 (`new Date().toISOString()`), nunca `Timestamp`. Ordenação lexicográfica funciona.
  Para mostrar ou agrupar por dia ou mês, use `formatDate` e `dateKey` de `@/lib/format` (fuso de São Paulo). Nunca
  recorte o texto, porque depois das 21h o dia em UTC já é o seguinte. Datas vindas de fora, como as do ERP, podem
  chegar em UTC ou com fuso (`-03:00`): compare pelo tempo (`Date.parse`), não pelo texto. Para a mais recente de uma
  lista, use `latestInstant` de `@/lib/format`; para a ordem de dois avisos do ERP, `atOrAfter` de
  `@/domain/erp/events`.
- Dinheiro: números em reais com centavos (ex.: `1234.5`). Formatação com `formatCurrency` de `@/lib/format`.
- Sessão: cookie `interos_session` emitido pelo servidor (HMAC com `SESSION_COOKIE_SECRET`, 14 dias) depois que o
  Supabase Auth confirma a identidade em `/api/auth/session`. `requireUser()` em toda página/ação. Revogação:
  `users.sessionsRevokedAt` × hora da sessão (`iatMs`: o início da entrada, em ms, tomado antes de perguntar ao
  Supabase). Logins são vinculados ao usuário por `auth.users.raw_app_meta_data.interos_uid` e
  geridos por `authAdmin` (`src/server/auth/auth-admin.ts`, funções SQL restritas). Ver `src/server/auth/session.ts`.
- Renovação: com "Lembrar meu acesso", abrir uma página renova a validade por mais 14 dias (`src/proxy.ts`, no máximo uma
  vez por dia; só o `exp` muda, então um corte continua derrubando o cookie). Vale também para o Portal do Contador.
- Arquivo aberto pelo endereço (`/api/…`): rota de arquivo usa `fileDenied` e `fileProblem` (`src/server/files/http.ts`).
  Sem sessão, vai ao login e volta ao arquivo; os outros erros são página legível. JSON só para a chamada da tela.
- Multiempresa: todo documento tem `organizationId`. Onda 1 usa a organização única `intercert`
  (`ORG_ID` em `src/server/db.ts`). Toda consulta filtra por `organizationId`.

## Dependências já instaladas (não rode `npm install`; se faltar algo, registre no relatório)
postgres (postgres.js), @supabase/supabase-js (só Auth no navegador), zod, date-fns, lucide-react, recharts, @dnd-kit/{core,sortable,utilities}, clsx,
tailwind-merge, class-variance-authority, @radix-ui/react-{dialog,dropdown-menu,tabs,popover,select,tooltip,checkbox,
switch,avatar,scroll-area,separator,label,progress,slot}, cmdk, sonner, server-only. Dev: tsx, dotenv, playwright,
vitest (`npm test` puros; `npm run test:db` integração com Postgres).

## Estrutura de pastas
```
src/domain/types.ts        tipos de TODAS as entidades (fonte da verdade do modelo de dados)
src/domain/constants.ts    departamentos, papéis, navegação, rótulos, tipos de evento
src/lib/utils.ts           cn()
src/lib/format.ts          formatCurrency, formatDate, formatRelative, initials
src/server/db.ts           acesso a dados: col, getById, list, create, update, remove, batch, nextNumber
src/server/docdb.ts        documentos no Postgres com a API do Firestore Admin (transações, FieldValue)
src/server/auth/auth-admin.ts logins no Supabase Auth (criar, senha, desativar, encerrar sessões, excluir)
supabase/migrations/       schema do banco (uma tabela por coleção; funções de patch e de gestão de logins)
src/server/auth/session.ts requireUser, getCurrentUser, requireScreen/requirePermission (fachada de autorização)
src/server/auth/permissions.ts resolução das permissões efetivas, can, canSeeHref (sem dependências de servidor)
src/server/auth/scope.ts   escopo de dados por tela (resolveDataScope)
src/domain/permissions/    catálogo de acessos (módulo → tela → seção → ação → escopo) e DSL de regras
src/server/events/         motor de eventos: emitEvent, registerHandler, handlers/
src/server/notifications.ts
src/server/<modulo>/queries.ts   leituras (server-only)
src/server/<modulo>/actions.ts   Server Actions ('use server') com validação zod
src/components/ui/         kit de UI (Button, Card, Badge, Drawer, Modal, Tabs, Table, Input, Select...)
src/components/layout/     AppShell, Sidebar, TopBar, MobileNav, PageHeader, GlobalSearch
src/components/<modulo>/   componentes do módulo (client components quando precisam de estado)
src/app/(auth)/login       login
src/app/(app)/...          rotas autenticadas (layout aplica requireUser e o AppShell)
src/app/(contador)/portal-contador  Portal do Contador (público parceiro: requirePartner e shell próprio)
src/server/auth/partner-session.ts  sessão e guardas do parceiro (requirePortalScreen/requirePortalPermission)
src/server/accountant-portal/       única camada de dados do portal (escopo do escritório ativo)
src/app/(cliente)/app/[office]      app do cliente do escritório (AppInter, terceiro público: requireAppPage e shell próprio)
src/app/{compartilhado,cobranca}/[token]  páginas públicas do escritório: documentos e cobrança por link, só leitura
src/server/auth/app-session.ts      sessão e guardas do app do cliente (requireAppPage/requireAppAction/requireAppRequest)
src/server/client-app/     camada do app do cliente; só data.ts lê o banco (o que a pessoa alcança)
src/domain/partners/       tipos, submódulos, destinos por público e menu do portal (puro)
scripts/seed.ts            dados demonstrativos (idempotente, IDs determinísticos)
```

## Regras de acesso a dados
- Use `where` de igualdade (`==`, `in`, `array-contains`) via `list()` e ordene/filtre em memória. (A regra nasceu
  dos índices compostos do Firestore; no Postgres não quebra, mas mantê-la deixa as consultas simples e cobertas pelos
  índices `organization_id` e GIN de `data`.)
- Coleção nova: entra em `COLLECTIONS` e numa migration nova com `select interos.create_doc_table('<nome>');`
  (o teste `tests/docdb/schema.test.ts` falha se faltar). Aplique a migration no Supabase antes do deploy.
- Volume de uma organização é pequeno (milhares de docs). Ler a coleção filtrada por `organizationId` (+ 1 ou 2
  igualdades) e agregar em memória é a abordagem padrão.
- Histórico cresce sem limite: leia só o que a tela usa. `listLatest(coleção, campo, valores, ordem, n)` traz os `n`
  mais recentes de cada valor numa consulta só (ex.: o último cálculo de saúde dos clientes da página).
- IDs: automáticos (20 caracteres, `autoId` do docdb) em runtime; no seed use IDs determinísticos (`client_001`).
- Nunca use `Timestamp` ou `FieldValue.serverTimestamp()`; use `nowIso()`.
- Documentos lidos do banco são objetos simples (JSON) e podem ser passados a Client Components.

## Convenções de Server Actions
```ts
'use server'
import { z } from 'zod'
import { failAction, requirePermission } from '@/server/auth/session'
export async function createTask(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const user = await requirePermission('operacao.tarefas.criar') // chave do catálogo; nega com PermissionError
    const data = schema.parse(input)                               // ZodError -> { ok: false, error }
    ...
    await emitEvent({ ... })
    revalidatePath('/tarefas')
    return { ok: true, data: { id } }
  } catch (error) {
    return failAction(error, 'Não foi possível criar a tarefa')
  }
}
```
- `ActionResult<T> = { ok: true; data: T } | { ok: false; error: string }` (em `src/domain/types.ts`).
- Ações recebem objetos simples (não FormData) e são chamadas de Client Components com `useTransition`. Exceção: as
  que recebem arquivo (certificado do Bradesco, planilha de cadastro de produtos) usam FormData e conferem tamanho e
  tipo no servidor; o corpo das Server Actions vai até 2 MB (`experimental.serverActions.bodySizeLimit` em
  `next.config.ts`). Arquivo maior vai por rota de API em partes, como os documentos do cliente.
- Toda mutação relevante emite um evento (`emitEvent`) — o evento alimenta timeline, notificações, SLA e KPIs.
  Não coloque regra de negócio dentro de componentes.

## Motor de eventos
- `emitEvent({ type, actor, clientId?, entity?, title, description?, payload?, timeline? })` grava em `events`,
  grava em `timeline_events` quando há `clientId` (timeline = true por padrão) e executa os handlers registrados
  para o tipo (e para `'*'`). Handlers ficam em `src/server/events/handlers/` e são registrados em `handlers/index.ts`.
- Tipos de evento em `EventType` (`src/domain/constants.ts`). Adicione novos ali, nunca strings soltas.

## Workflow e gates
- `workflow_templates` define etapas (`stages`) com gate: campos obrigatórios, checklist, aprovação, SLA em horas,
  papel/departamento responsável e tarefas automáticas.
- `workflow_instances` = jornada de um cliente (1 por processo comercial). `workflow_steps` = uma etapa da instância.
- `completeGate(stepId, payload)` valida o gate e, via evento `workflow.stage.completed`, conclui a etapa, cria a
  próxima, atribui responsável, cria tarefas, inicia SLA e notifica.

## SLA (motor reutilizável)
- `sla_rules` configuráveis por chave (`suporte.critico`, `workflow.financeiro`...). `sla_instances` vinculadas a
  entidades (tarefa, etapa de workflow, chamado). Estado calculado na leitura por `computeSlaState()`:
  `dentro_do_prazo | em_atencao | em_risco | violado | pausado | concluido`.
- Horário comercial: seg–sex 08:00–18:00 (America/Sao_Paulo), feriados em `settings`.
- A regra vale pela CHAVE (quem inicia o SLA a referencia); o campo `department` da regra só identifica a regra nos
  relatórios. Chaves usadas: `suporte.<prioridade>` (chamados), `implantacao.projeto`, a regra da etapa ou
  `workflow.<etapa>` (jornada), `tarefa.padrao` (passo de fluxo com horas).
- **SLA padrão por departamento** (`tarefa.<departamento>`, `src/domain/sla-defaults.ts`): toda tarefa criada aberta e
  sem SLA próprio (`createTaskInternal`: manual, recorrente, automática, passo de fluxo sem horas) inicia o SLA da
  regra do seu departamento, se ativa e de tarefas; sem data de entrega, a tarefa recebe o vencimento do SLA. Quem
  inicia SLA próprio passa `departmentSla: false`. Configurado em Administração › Configurações › Regras de SLA.

## UI
- Identidade: fundo claro na área de conteúdo, sidebar escura (navy `#0B1F3A`), acento laranja Intercert
  `#F26A21`, secundário azul-petróleo `#0E7C9B`. Cores semânticas: verde = concluído/positivo, âmbar = atenção,
  vermelho = crítico/atrasado, azul = informação/processo. Tokens em `src/app/globals.css`.
- Mobile first para uso operacional: navegação inferior no celular, drawers em vez de páginas para detalhes,
  alvos de toque ≥ 44px, tabelas viram cards em telas pequenas.
- Textos da interface em português do Brasil. Identificadores em inglês.
- Estados obrigatórios em toda lista/tela: vazio, carregando (loading.tsx), erro.
- Sem números fixos "de enfeite": todo indicador vem do banco.
- Tela que cresce com a carteira manda uma página por vez, com os filtros e a página na URL; os indicadores seguem
  contando tudo no servidor. Peças: `pageOf` (`src/lib/paging.ts`), que devolve `Paged<T>`, e `UrlSearch` e
  `UrlPagination` (`src/components/ui/url-nav.tsx`), que gravam `q` e `pagina`; mudar filtro ou busca volta para a
  primeira página. Usam: `/clientes`, `/cs`, `/cs/riscos`, `/cs/saude`, `/cs/upsell` e as listas do Portal do Contador.
  Caso medido (29/12/2026): a matriz cliente × produto (`/cs/upsell`) com 1.110 clientes e 144 produtos tinha 113 MB e
  derrubava o navegador; com 25 clientes por página, abre.
- Troca de versão com a aba aberta (sem depender da Skew Protection da Vercel): uma Server Action da versão anterior
  recebe 404 e o Next lança `UnrecognizedActionError`; `AppErrorView` (`src/components/layout/app-error-view.tsx`,
  usada por `src/app/(app)/error.tsx` para as páginas e por `src/app/error.tsx` para o próprio shell: presença,
  softphone, notificações, e as páginas públicas, sem o atalho "Ir para Meu Dia") reconhece (`isNewVersionError`, `src/lib/version.ts`), explica que o envio não foi salvo e
  recarrega depois de 2,5 s (trava de 30 s no `sessionStorage` contra laço; dentro dela o texto pede para recarregar à
  mão); após a recarga o `VersionWatcher` mostra um toast "repita a ação" (marca `NEW_VERSION_NOTICE_KEY`). A busca
  global, que chama a action fora de transição, trata a rejeição com mensagem própria. Antes disso, `VersionWatcher` (shell) compara `NEXT_PUBLIC_BUILD_ID` (id do deploy embutido em
  `next.config.ts`) com `GET /api/versao` ao voltar para a aba e a cada 10 min, e avisa com um toast fixo "Recarregar"
  (não recarrega sozinho: pode haver formulário aberto).

## Saúde da carteira (health score, `src/server/cs/{health,service,queries}.ts`, `/cs/saude`)
- Nota de 0 a 100 por cliente ativo ou em implantação, com sete fatores e pesos em `settings.health_score`. A varredura
  diária `saude_clientes` recalcula todos (`recalculateAllHealth`); abrir `/cs/saude` também dispara, depois da resposta.
- **Histórico só cresce quando a nota ou o nível muda** (`planHealth`): nota repetida atualiza o último registro de
  `health_scores` (`computedAt`, fatores) e guarda em `since` o primeiro cálculo com ela. Cliente e conta de CS só são
  gravados quando algo muda. Registros anteriores a 30/12/2026, um por dia, são juntados na leitura (`healthPeriods`).
- Na rodada, quem não tem aviso é gravado em lote; quem muda de nível é gravado e avisado
  (`customer.health_changed`) um por um: se a rodada parar no meio, quem faltou é avisado na próxima, uma vez só.

## Circuito de receita (venda → contrato → financeiro → comissões → contas a pagar → implantação)
- **Venda** = `Opportunity` com stage `ganho` (não existe entidade Venda). No ganho a oportunidade recebe
  `saleNumber` (VEN-AAAA-NNNN) e o bloco `closing` (forma de pagamento, dia de vencimento, 1º vencimento, prazo,
  recorrência, parcelas da adesão, contato responsável, implantação contratada, observações). Campos opcionais:
  vendas antigas continuam válidas.
- **Contrato** nasce por um único caminho (`ensureContractForOpportunity`, idempotente por oportunidade) e herda o
  `closing`; `contract.items` (líquidos de desconto, `contractEffectiveItems`) é a fonte única para `client_products`
  e comissões. Status não mudaram (`aguardando_contrato → … → liberado | cancelado`); `cancelContract` (com motivo,
  evento `contract.cancelled`) é o único caminho de cancelamento, inclusive via churn.
- **Financeiro**: cobranças (`buildBillingPlan`: forma de pagamento e adesão parcelada), `registerPayment` é o único
  caminho de recebimento, vencidas detectadas na leitura (`listBillingsSwept`: até 5 são gravadas na hora; com mais, a
  tela só mostra e a varredura grava) e pela varredura `cobrancas_vencidas`, de hora em hora no horário comercial
  (`markOverdue`: em lotes, com o evento `payment.overdue` por cobrança e, acima de 5, um aviso só por pessoa; a de
  boleto do banco espera o dia em que o pagamento feito no vencimento aparece: `isUnpaid`);
  `contratos_alertas` cobra contratos parados e aditivos que já valem sem a assinatura do cliente (setting
  `financeiro_alertas`).
  **Situação da assinatura** (`src/domain/contract-billing-early.ts`, `src/server/finance/signature-situation.ts`): as
  cobranças saem depois que todos assinam, com duas saídas para quem tem `financeiro.cobrancas.gerar`. «Já assinado
  fora» anexa o arquivo (documentos do cliente, ligado ao contrato) e o contrato conta como assinado (`signedOutside`,
  provedor `externo`). «Cobrar agora, assinar depois» (`billingBeforeSignature`: motivo, prazo e autor) libera as
  cobranças com a assinatura pendente: o status segue o da assinatura, itens e condições que mudam o boleto travam
  enquanto houver cobrança, as próximas mensalidades seguem depois do primeiro pagamento, a liberação para implantação
  continua exigindo a assinatura e o prazo vencido vira só tarefa do vendedor (`contratos_alertas`).
  **Cobrança sem contrato** (`src/domain/standalone-billing.ts`, `src/server/finance/standalone.ts`): «Nova cobrança» em
  Cobranças cria uma cobrança só do cliente (`contractId` ausente, `reference` AV-AAAA-NNNN no lugar do número do
  contrato, `description` com o que é cobrado; uma por mês quando repete, até 24). Boleto, envio, régua, nota, baixa,
  estorno, cancelamento e portal são os mesmos; não entra em MRR, comissão nem liberação. Escopo: o vendedor do
  cliente (`billingScopeKey`). A saída do cliente (churn total) cancela as que estão em aberto. Código que lê
  `billing.contractId` trata a ausência (`isStandaloneBilling`), nunca como erro.
  Uma tarefa financeira por etapa do contrato: "Emitir contrato e cobrança" (no ganho) é concluída na assinatura,
  quando nasce "Gerar cobrança e liberar"; a liberação conclui o que restar.
- **Liberação** (`releaseContract`) emite `financial.released` e cria o projeto de implantação com `saleSnapshot`
  (handoff: card "Dados da venda"; `implementationRequired=false` vira aviso no projeto e badge na lista/kanban).
- **Resumo do contratado** (`src/components/finance/contract-summary*`): mesmo componente na página do contrato,
  painel lateral, documento, implantação e Cliente 360º (Visão geral em modo `rows="essential"` e aba Financeiro).
- **Meu Dia é um só, parametrizado pelo perfil** (`src/server/meu-dia/queries.ts`): equipe financeira/gestor
  financeiro/admin/diretoria recebem cobranças vencidas, vencimentos em 3 dias, fila de contratos, títulos a
  aprovar/pagar/vencidos e comissões elegíveis sem título; vendedor recebe contratos das próprias vendas aguardando
  assinatura e cobrança vencida de cliente seu. Tudo entra nas prioridades (com link real) e no bloco "Financeiro
  do dia"; o card "Pendências" soma exatamente o que entrou.

## Motor de comissões (v2, `src/server/commissions/*`)
- Regras (`commission_rules`) com precedência **contrato > vendedor > produto/categoria > padrão > Product.commission**;
  gatilhos (`venda`, `contrato_assinado`, `primeiro_pagamento`, `pagamento`, `permanencia`,
  `pagamento_e_permanencia`, `mensalidade_n`, `licenca_aplicada`), base contratado/recebido, carência, competências
  recorrentes, vigência, teto por contrato (`maxAmount`), `overridesDefault` e motivo obrigatório em exceção por
  contrato. Regras antigas valem como "padrão".
- Comissão = documento por `sourceKey` (`contractId|revenueType|productId[#n]|slot|ruleId`), id determinístico
  `com_<sha1>` criado com `createIfAbsent` (nunca duplica), código COM-AAAA-NNNNN, `ruleSnapshot` congelado e
  `calc.steps` (memória de cálculo). Ciclo: `prevista → em_carencia | aguardando_recebimento → liberada ("Elegível")
  → titulo_gerado → paga`, mais `cancelada`, `bloqueada`, `estornada`.
- Reconciliação idempotente (`reconcileContractCommissions`) disparada por `opportunity.won`, `contract.signed`,
  `payment.approved`, `payment.overdue`, `contract.cancelled`, `financial.released`, alteração de regra/itens e pela
  varredura diária `comissoes` (carência vencida). `src/server/sales/commissions.ts` é só compatibilidade (delega).
- Visibilidade no servidor (`permissions.ts`): financeiro/admin/diretoria veem tudo; gestor, a equipe
  (`getPerformanceAccess`); vendedor, só as próprias — vale para /financeiro/comissoes, relatório e o bloco
  "Minhas comissões" do Meu Desempenho (`getUserCommissionsDigest`).
- **Escritório parceiro (Portal do Contador, D4; `docs/portal-contador/03-especificacao.md`, seção 7.4)**: família
  própria de regras — abrangências `parceiro` (todos os escritórios) e `escritorio` (exceção, `officeId`), com a
  mesma composição — que nunca se mistura com a de vendedor; `Product.commission` só vale para vendedor. A indicação
  vem do cadastro aprovado do escritório (`lead.partnerReferral`); o contrato da venda desse lead gera também as
  comissões do escritório (`officeId`, `userId` vazio, chave `...|ruleId|esc:<escritório>`), no mesmo ciclo. Gatilho
  `licenca_aplicada` (D-C4): a primeira alteração de módulos aplicada pelo ERP para o cliente (`erp_change_requests`,
  ambiente ligado), com o handler de `erp.license_changed` (`reconcileClientCommissions`). Teto por contrato
  (`maxAmount`, `capAmounts`) para qualquer regra. Escritório encerrado: pendentes canceladas. O título vai para o
  escritório como fornecedor (`ensurePartnerOfficeSupplier`: mesmo CNPJ reaproveitado, senão `sup_parceiro_<id>`;
  `partner_offices.supplierId`), categoria `comissao_parceiro`. Visibilidade pelo dono `commissionOwnerId`
  (`escritorio:<id>`): só a visão "todas" (Financeiro) inclui a do escritório; vendedor e gestor de vendas nunca.

## Boleto, baixa bancária, estorno e régua (etapa 4, `src/server/finance/*`)
- **Boleto (D20)**: `Billing` ganhou campos opcionais `provider`, `externalId`, `chargeStatus`, `paymentUrl`, `boleto`
  (linha digitável, nosso número, código de barras, PDF → documento "Boleto", emitido em, banco) e `pix`. Sem provedor
  conectado (situação atual) o boleto é emitido no banco/ERP e **registrado** na cobrança (`registerBoleto`, evento
  `billing.updated` com `changes`); a geração (`generateBillings`, a próxima recorrência e os aditivos) nunca chama o
  provedor: a cobrança nasce `chargeStatus: "aguardando_emissao_manual"` sem provedor e `"emissao_agendada"` com ele
  (`initialChargeStatus`, Bradesco 2b-2c-1). Ações no
  painel da cobrança: Registrar boleto · Enviar boleto · 2ª via (mesmo helper) · Cobrar por WhatsApp/e-mail; badge e
  filtro "Boleto" (sem boleto · emitido · pago) em Cobranças e Contas a Receber.
- **Contrato do adaptador de cobrança** (`src/server/integrations/billing-provider.ts`, a implementar quando o
  provedor for definido — Asaas, Iugu, banco): `createCharge` (chamado SÓ por `src/server/finance/bank-emission.ts`,
  com a cobrança já gravada e reservada — uma emissão por vez), `emissionLeadDays?` (dias antes do vencimento em que o
  boleto vai ao banco; padrão 20), `getChargeStatus`/`getChargeDetail?` (conciliação; o detalhe traz também a multa e
  os juros do boleto), `listPayments?` (cobranças pagas num período: a conciliação diária numa chamada só),
  `findCharge?` (procura a cobrança pelo id achado no provedor e confere com a do INTEROS: emissão em dúvida), `cancelCharge` (em
  `cancelBilling`/`cancelContract` e no aditivo, via `cancelChargeAtProvider`; falha não impede o cancelamento local,
  fica em nota; `alreadyPaid` — boleto já pago ou com pagamento em processamento — impede: `cancelBilling` recusa, e
  `cancelContract`/`rebuildFutureBillings` deixam a cobrança em aberto com `recordKeptPaidBilling`, nota e aviso ao
  Financeiro, para a conciliação dar a baixa), `handleWebhook` (valida a
  assinatura/token PRÓPRIOS do provedor e devolve `payments[] { externalId, eventId, status, paidAmount, paidAt }`).
  A rota `/api/webhooks/cobranca` responde 503 sem provedor e, com ele, chama `applyWebhookPayments` →
  `registerPayment(source: "provedor")`. Depois marque `implemented: true` no catálogo (`status.ts`).
- **Bradesco (provedor escolhido em 02/12/2026; especificação em `docs/integracao-bradesco.md`)**: parte 1 pronta —
  coleção `bank_integrations` (id `bradesco__<ambiente>`) com o certificado digital do mTLS cifrado no cofre
  (`src/server/integrations/vault.ts`; `.pfx` antigo lido com `node-forge`), dados públicos do certificado, parte
  pública para cadastrar no banco e chave Pix no formato do DICT (`src/domain/banking.ts`); painel em Administração ›
  Integrações com a lista do que falta; ação `admin.integracoes.bradesco-configurar`. Credenciais (`BRADESCO_*`) só
  na Vercel. O catálogo de integrações (`cobranca`) já lista o Bradesco com `implemented: false`. Parte 2a
  (Manual do Desenvolvedor mTLS v1.0.0): `src/server/integrations/bradesco/client.ts` pede o token
  (`/auth/server-mtls/v2/token`, mTLS, formulário client_credentials) em `openapisandbox.prebanco.com.br`
  (homologação) ou `openapi.bradesco.com.br` (produção), com cache em memória e cifrado no documento;
  «Testar conexão» (`admin.integracoes.bradesco-testar`) e certificado autoassinado gerado no servidor para a
  homologação. A emissão (Cobrança com QR Code, partes 2b-1 a 2b-2c) está em `docs/integracao-bradesco.md`.
- **Emissão no banco (Bradesco 2b-2c-1; `src/server/finance/bank-emission.ts`, regras puras em
  `src/domain/billing-emission.ts`)**: o boleto vai ao banco N dias antes do vencimento (padrão 20, de 1 a 60, nos
  dados da cobrança do Bradesco) pela varredura `emissao_boletos` (horária: `/api/cron/banco` e, depois da resposta, ao
  abrir Cobranças ou Contas a receber) ou por «Emitir no banco» (`financeiro.cobrancas.boleto.emitir`). Reserva
  `emissionClaimedAt` numa transação antes da chamada (fora da transação); o resultado é gravado numa segunda
  transação que relê a cobrança. Recusa → `emissionError` (a varredura tenta de novo no dia seguinte); sem resposta
  conclusiva ou reserva com mais de 5 minutos → `emissionUncertain` ("Emissão em dúvida", nada é reenviado até
  conferir no Net Empresa: «Achei o boleto no banco» se existe — `adoptBankBoleto` consulta pelo nosso número
  informado (`findCharge?` do provedor), confere com a cobrança e só então liga; já pago, `adoptBankBoletoAndCheck`
  dá a baixa pelo caminho da conciliação — ou «Liberar nova emissão» se não existe). Boleto registrado com
  diferenças (`emissionProblems`, "a conferir"): `recheckBankBoleto` refaz a conferência pelo `findCharge?` com o nosso
  número da cobrança (passou → grava o boleto; `recheckBankBoletoAndCheck` dá a baixa do já pago) e
  `writeOffBankBoleto` pede a baixa (`cancelCharge`): a cobrança em aberto fica "aguardando emissão manual", sem
  boleto (decisão D-c: sem nova emissão automática); na cancelada ou paga no meio da emissão ("a baixar") só a marca
  sai. `registerPayment` de origem automática apaga `emissionProblems` (o próprio boleto foi pago). `cancelBilling` e
  `registerBoleto` recusam durante uma emissão. Sem provedor conectado a varredura é ignorada e a ação recusa.
- **PDF do boleto (Bradesco 2b-2d-1; regras puras em `src/domain/boleto-print.ts`, desenho em
  `src/server/finance/boleto-pdf.ts`)**: `GET /api/financeiro/cobrancas/[id]/boleto` (seção
  `financeiro.cobrancas.boleto.ver` + `financeiro.valores.ver` + `contractAccessById`; «Boleto em PDF» no menu da
  cobrança só quando `hasPrintableBoleto`) desenha na hora, com pdfkit e qrcode, o boleto emitido pelo INTEROS no
  banco: recibo do pagador com o QR Code do Pix e ficha de compensação com o código de barras ITF. Antes de desenhar
  confere a linha digitável e o código de barras entre si e com o contrato de cobrança de agora
  (`boletoRegistrationIssues`); não confere → 409 com o motivo. Nada é gravado. Razão social e endereço do
  beneficiário vêm dos dados do contrato de cobrança (`collection.beneficiaryName/beneficiaryAddress`). O mesmo PDF
  sai para o cliente pelo Portal do Cliente (2b-2d-2a, `portalBoletoPdf`; ver "Portal do Cliente") e nas mensagens de
  cobrança: o link `{linkBoleto}` e o anexo do e-mail (2b-2d-2b; ver "Canais").
- **Enviar boletos em lote (`/financeiro/cobrancas/enviar`, chave `financeiro.cobrancas.boleto.enviar-em-lote`; regras
  puras em `src/domain/boleto-send.ts`, motor em `src/server/finance/boleto-send.ts`)**: duas vias sobre a mesma lista de
  boletos em aberto emitidos pelo INTEROS. A situação fica na cobrança (`Billing.boletoSend`: via, status, tentativa,
  celular, quem mandou e `ref`, o nosso número: boleto trocado pode ir de novo) e só muda em transação, então as vias
  andam juntas sem repetir cliente. Antes de qualquer mensagem, `boletoSendBlock` + a conferência do PDF
  (`boletoPrintModel`): paga, cancelada, vencida, sem celular, sem consentimento ou boleto que não confere ficam em «Não dá
  para enviar», com o motivo. Quem recebe é o cliente (`src/domain/billing-recipient.ts`): contato «Contador» nunca entra.
  O campo «WhatsApp» vale com celular ou fixo (`whatsappDigits`); no campo «Telefone», só o celular.
  O cliente pode ter um segundo WhatsApp (`Client.whatsapp2`). «Outro número» (uma linha, ou várias marcadas em «Enviados» e
  «Falharam») manda pela Meta para o número escolhido, mesmo que o boleto já tenha saído: `queueBoletoSends` com `chosen`
  confere que o número é do cadastro (`billingNumbers`), grava `chosen` e guarda os envios de antes em `boletoSend.before`.
  Desistir do reenvio, ou dispensar a falha dele, volta a valer o último que saiu (`withoutResend`).
  Em cada linha, «Ver boleto» abre o PDF e «Ver portal» gera um link do portal (`createPortalLinkAction`, com a chave de
  Contratos e 30 dias, como o da mensagem). É outro link: o que foi na mensagem só
  aparece no chat da Central, para quem tem `comunicacao.central.link-cliente.ver`.
  - *Pela Meta*: `queueBoletoSends` põe na fila; `runBoletoQueue` roda depois da resposta (200 s) e na varredura da
    Central a cada 5 minutos (100 s), das 8h às 20h, 4 por vez, uma rodada só (`lease` no setting `envio_boletos`). Cada
    boleto é reservado antes de ir, e a comunicação nasce com o id reservado: rodada interrompida não repete. Limite diário
    da conta lido da Meta (250 números novos em 24 h até saber), com folga de 4%. A recusa diz o que fazer
    (`refusalKind`): da conta para a fila, devolve a mensagem e avisa; de ritmo ou de rede antes de a mensagem ir, espera a
    próxima rodada; do cliente vira falha. Sem resposta depois de mandar, a falha é marcada como incerta. Cinco falhas
    seguidas param a fila. Os avisos da Meta (entregue, lida, recusada) chegam por `syncBoletoSends`.
  - *Pelo WhatsApp do aparelho*: `stepDeviceSends` separa as próximas conversas (texto pronto, com os dados da cobrança e os
    links do PDF e do portal) e guarda o que a pessoa fez. O navegador só abre outro programa depois de um clique, então é um clique por
    conversa; o envio é da pessoa e o INTEROS nunca aperta enviar (os termos do WhatsApp proíbem automatizar). No Safari do
    iPhone e do iPad a conversa abre por `wa.me`, que ele entrega direto ao aplicativo; com `whatsapp://`, ele perguntaria
    a cada conversa. O endereço tem folga para o limite do Windows (cerca de 2 mil letras). A lógica da tela está em
    `src/components/finance/device-run.ts`: prepara três à frente, e o que não chegou ao servidor fica no navegador
    (`outbox`) para não haver envio em dobro. O link separado e não enviado é revogado.
  - *O texto da via do aparelho* é da empresa: «Editar a mensagem» (chave `financeiro.cobrancas.boleto.mensagem.editar`,
    gestores) guarda em `settings/mensagem_boleto` (`boleto-message.ts`), com quem mudou e a mudança na auditoria. Regras em
    `src/domain/boleto-text.ts`: os dados entram como `{chave}`, e a prévia da tela e o envio usam a mesma função. O que a
    cobrança não tem (Pix, links, nome do contato) sai com o rótulo, sem deixar sobra. Não salva texto com dado que não
    existe, sem nenhuma forma de pagar ou grande demais para o endereço do Windows. A conversa separada guarda o texto com que
    foi montada (`boletoSend.text`), então o registro é do que o cliente recebeu, mesmo que alguém edite no meio.
  - *«Variar as palavras»* (mesma chave; `value.vary` da mesma configuração, desligada de fábrica): cada cobrança recebe o
    texto da empresa com alguns trechos trocados por outros de mesmo sentido. A lista das trocas é fixa e fica em
    `src/domain/boleto-variation.ts`, sem IA: para ensinar uma frase nova, acrescente um grupo lá e leia as combinações no
    contexto. A troca é feita no texto ainda com as `{chaves}`, então dado de cliente nunca muda; o sorteio sai do id da
    cobrança (só a saudação acompanha a hora) e nunca passa do tamanho do endereço do Windows.
  - *O texto da via da Meta* também é da empresa (`value.metaText` da mesma configuração; sem ele, `DEFAULT_BOLETO_META_TEXT`),
    com regras próprias em `src/domain/boleto-meta-text.ts`: os `{dados}` viram as posições `{{1}}`, `{{2}}`… do modelo.
    `saveBoletoMetaMessage` só grava depois que a Meta aceita analisar. Mudar o texto cria modelo, então pede as duas chaves:
    a do texto e a de editar modelos (Canais e filas).
  - Os modelos da Meta (`boleto_pdf_botao_vN`, com os botões que copiam o código e o Pix, e `boleto_pdf_codigo_vN`, sem
    botões e com rodapé, porque a Meta recusa dois modelos iguais) têm o mesmo texto e são criados pela tela. Recusado ou com
    o texto mudado, sai uma versão nova: a Meta não deixa reaproveitar o nome, e o aprovado com outro texto não é enviado.
    Boleto sem Pix vai no sem botões. Cada envio leva um link novo do portal; o registro guarda a mensagem sem ele, e a recusa
    da Meta o revoga.
  - Modelo pertence à conta do WhatsApp (WABA ID): o que não está na conta configurada fica `desativado`
    (`syncTemplatesFromMeta`, que roda na hora quando o WABA ID muda) e não conta, então a tela oferece criar de novo.
  - WhatsApp parado (Central, «WhatsApp parado»): os botões do quadro ficam inativos com o motivo, `requireSending` pergunta à
    Meta antes de testar, enfileirar ou criar mensagem, e a fila espera (`queueHold`) e segue sozinha quando ele volta. A
    fila parada por recusa da conta só anda com «Já resolvi, continuar», que confere na hora se já resolveu.
- **Baixa (D21)**: `registerPayment` é o caminho ÚNICO e é transacional (status conferido dentro da transação:
  duas baixas concorrentes → só uma). Entrada ganha `source` (manual | provedor | conciliacao), `externalPaymentId`,
  `providerEventId`, `provider`. Deduplicação de evento externo na coleção `payment_events` (id `<provedor>_<eventId>`,
  `createIfAbsent` ANTES da baixa; reenvio → `alreadyProcessed: true`, sem erro). Tolerância (setting
  `financeiro_baixa`, só para baixa automática): recebido < cobrança − tolerância → NÃO baixa; grava
  `partialPaidAmount/partialPaidAt`, registra pendência no contrato (ou avisa o Financeiro quando já liberado) e
  devolve `partial: true`. `payment.approved` leva `source`, `externalPaymentId` e `changes` (status/paidAmount/paidAt).
  Reserva cuja tentativa terminou em erro, ou parou no meio (sem resultado há mais de 10 minutos), é refeita
  (`paymentEventRetryable`); a transação impede a baixa em dobro. Varredura `conciliacao_bancaria`
  (`src/server/finance/bank-payments.ts`, regras puras em `src/domain/bank-payment.ts`): só age com provedor
  conectado, de hora em hora no horário comercial (`/api/cron/banco`); com `listPayments`, lê os pagos até ontem em
  fatias de até 10 dias, de onde a última rodada parou (setting `conciliacao_banco`, `bank-payments-state.ts`; sem a
  marca, desde a emissão do boleto em aberto mais antigo, de 7 a 60 dias), e só os emitidos antes disso são consultados
  um a um (`getChargeDetail`/`getChargeStatus`); sem a lista, ou quando ela falha, todos os abertos com `externalId`,
  4 ao mesmo tempo, cada um uma vez por dia (`boleto.checkedAt`), até o prazo da rodada. O motivo da falha fica no
  resumo e, com 24 h, vira um aviso ao gestor do Financeiro e aos administradores. Valor pago fora da faixa que o boleto
  aceita → baixa pelo valor da cobrança com aviso; cobrança cancelada ou já paga por outro caminho → só aviso, uma vez
  (decisões de 10/12/2026, RN12 em `docs/integracao-bradesco.md`). Sem provedor fica "ignorada: provedor de cobrança
  não conectado" em /admin/automacoes. «Conferir pagamento no banco» (`checkBankPaymentAction`, chave
  `financeiro.cobrancas.boleto.conferir`, capacidade `bankCheck` só com o provedor conectado): `checkBankPayment`
  consulta uma cobrança na hora e, se paga, aplica o mesmo `applyBankPayment` em nome de quem clicou; senão devolve a
  situação no banco sem mudar nada. `useFinanceAction.run` aceita o tom do aviso (sucesso, informação ou atenção).
  Boleto baixado pelo banco (2b-2d-3, RN14): a varredura também consulta o boleto vencido enquanto a data-limite para
  pagamento não é conhecida ou depois dela (`needsWriteOffCheck`; vencimento mais antigo primeiro); baixado →
  `dropWrittenOffBoleto` (transação: o boleto sai da cobrança em aberto para `writtenOffBoletos`, `chargeStatus`
  "aguardando_emissao_manual", evento `billing.updated` e aviso ao Financeiro uma vez) — sem boleto, mensagens, régua,
  PDF e portal já não o levam; em aberto → `rememberPaymentDeadline` grava `boleto.paymentDeadline`. O «Conferir
  pagamento» faz o mesmo na hora (tipo `boleto_baixado`). `byExternalId` inclui os nossos números do histórico: um
  pagamento atrasado do boleto que saiu ainda acha a cobrança.
- **Estorno (D22)**: `reversePayment({ billingId, reason })` (requireFinanceOperator, motivo obrigatório): cobrança
  paga volta a `aberta`/`vencida` pela data, `paidAt/paidAmount` limpos e guardados em `reversedPayments[]`, evento
  `payment.reversed` com `changes`. Handler (`src/server/commissions/reversal.ts`): comissão elegível/com título que
  depende da cobrança → título não pago é cancelado e a comissão volta a "aguardando recebimento"; título pago não é
  tocado (estorno manual da comissão) e o gestor financeiro é avisado. Contrato "pago" (não liberado) volta a
  aguardar pagamento; liberado não regride (aviso ao Financeiro).
- **Canais (D23)**: helper ÚNICO `sendOrRecord` (`src/server/integrations/communications.ts`) envia pelo provedor
  quando conectado; senão registra manual (wa.me/mailto) — usado por Financeiro, Central de Vendas, Caixa de Entrada
  e Suporte. Respeita `Client.communicationOptOut` (registro `nao_enviada`) e aceita id determinístico (régua).
  `sendBillingMessage(billingId, { channel: whatsapp | email | ambos, text?, includeBoleto? })`: destinatário =
  contato do contrato → e-mail de cobrança da venda → contato principal → cliente; setting `cobranca_canais`
  (principal WhatsApp, complementar e-mail, `enviarEmailJuntoAoWhatsapp`). Webhook do WhatsApp valida
  `X-Hub-Signature-256` (App Secret) e processa `statuses` (entregue/lida/falha em `communications`).
  `sendOrRecord` aceita `attachments` (só no e-mail que o INTEROS envia pelo provedor; o registro ganha a linha
  "Anexo: <arquivos>"). Boleto emitido pelo INTEROS (Bradesco 2b-2d-2b): o `{linkBoleto}` é o PDF no portal
  (`generatedBoletoRef`/`boletoLinkLine` em `billing-message.ts`; o link nasce no envio, como o `{linkPortal}` — ver
  "Portal do Cliente") e o e-mail com o boleto («Enviar boleto», «2ª via» ou texto com `{linkBoleto}`) leva o PDF
  anexo (`billingBoletoPdf`, gerado na hora); PDF que não sai não segura a mensagem (motivo no log).
- **Régua (D24)**: setting `regua_cobranca` { ativa (padrão **false**), diasUteis, marcos [{ id, nome, offsetDias
  (negativo = antes, positivo = depois), canal, template, ativo }], pausarQuando }. Varredura `regua_cobranca`
  (`src/server/finance/regua.ts`, diária + preguiçosa em Cobranças/Contas a Receber): executa cada marco UMA vez por
  cobrança (comunicação `comm_regua_<billingId>_<marcoId>[_canal]` via `createIfAbsent`; tarefa por processId
  `regua:<billingId>` + título), com folga de 2 dias; canal não conectado → registro "não enviada" + tarefa ao
  Financeiro com texto e link prontos; evento `billing.reminder_due`. Prévia honesta em Configurações › Cobrança.
  Meu Dia deriva "vencem nos próximos N dias" do menor marco antes do vencimento quando a régua está ativa.

### Carnê (`src/domain/carne.ts`, `src/server/finance/carne*.ts`, `src/components/finance/carne.tsx`)

«Gerar carnê», no cartão Cobrança do contrato, imprime juntos os boletos das próximas mensalidades (padrão 6 meses, até
24), para quem quer pagar pelo papel. Só contrato mensal e já liberado.

- **Folha = cobrança normal** com boleto registrado no banco. A marca `Billing.carne {id, sheet, total}` diz o carnê;
  não há coleção nova. Boleto já emitido é aproveitado; os meses que ainda não existem são criados antes
  (`generateNextBillings`), e a rotina de cobrança recorrente não os repete.
- **Passos:** prévia (não grava) → `prepareCarne` (cria e marca) → a tela emite um boleto por vez por
  `emitBillingAtBankAction` → PDF. Parou no meio: o contrato mostra quantos boletos faltam, com o botão para emitir. O
  PDF só sai com todos conferidos.
- **PDF** (`GET /api/financeiro/contratos/[id]/carne?carne=`): capa e 3 tiras por A4, com canhoto, código de barras na
  medida oficial e QR Code do Pix. Gerado na hora, só com as folhas a pagar.
- **WhatsApp:** folha de carnê não entra em «Enviar boletos» (a já enviada continua lá). «Desfazer» tira a marca, e os
  boletos voltam para a lista.
- **Cancelamento, aditivo e reajuste** baixam os boletos como sempre; `noticeCarneCancelled` avisa o Financeiro para
  recolher o papel, e o contrato mostra quantas folhas foram canceladas. A prévia avisa quando o reajuste cai no meio.
- **Tela «Carnês»** (`/financeiro/carnes`, tela `financeiro.carnes`, `src/server/finance/carne-batch.ts`,
  `carnes-view.tsx`): *Gerar* marca até 50 clientes, com a mesma quantidade de meses; *Prontos* lista os carnês (também
  os feitos no contrato) em Emitindo, Para imprimir, Com problema e Impresso (`Billing.carne.printedAt`), para abrir um a
  um. Cada carnê começa na primeira mensalidade que o cliente ainda não recebeu pelo WhatsApp, ou no mês escolhido. Fica
  de fora, com o motivo, quem já tem carnê a pagar, tem mensalidade para emissão manual ou dado que o banco recusaria.
  - *Fila* (configuração `carnes_em_lote`, um item por contrato, com o carnê já numerado): `runCarneQueue` monta as
    folhas e emite, depois da resposta da tela (200 s), no agendador de 5 minutos (com o tempo que sobrar) e, com a tela
    aberta, assim que a rodada anterior acaba. Uma rodada por vez (`lease`); a que morre no meio recomeça pelo que falta.
  - *Problemas*: recusa pula o resto daquele cliente e segue nos outros; 5 clientes recusados seguidos ou 2 dúvidas do
    banco param a fila, com aviso. Sem banco pronto (certificado), tudo espera. No fim, quem pediu é avisado.

## Aditivos, renovação, cobrança recorrente e 3ª mensalidade (etapa 5, `src/server/finance/*`)
- **Aditivo (D25)** = coleção `contract_amendments` (`cta_<contractId>_<n>`, número `<CT>-A<nn>`), UM em andamento
  por contrato, só depois da assinatura (antes dela itens/condições mudam direto no contrato, com `versionPatchIfSent`
  guardando o snapshot em `previousVersions[]` kind "revisao"). Fluxo `rascunho → aguardando_assinatura → assinado →
  aplicado` (ou `cancelado`); `requiresSignature=false` = ajuste interno aplicado direto. O servidor calcula
  `before`/`after` (`ContractSnapshot`, `src/domain/contract-snapshot.ts`) e `changes` (de → para via `auditChanges`);
  `sendAmendmentForSignature` fixa `documentHash` e copia os signatários do contrato; assinatura manual com evidência
  (mesmo diálogo do contrato). `applyAmendment` é transacional (versão conferida): contrato ← `after`, `version+1`,
  entrada `previousVersions` kind "aditivo", `amendmentIds`; depois `contract.updated` (changes), `client_products`
  sincronizados (item novo → ativo; removido → cancelado com `cancelReason`; MRR do cliente), cobranças futuras
  refeitas (`rebuildFutureBillings`: mensalidades EM ABERTO com competência ≥ vigência canceladas e recriadas com a
  MESMA numeração/competência/vencimento; adesão/hardware a mais → cobrança avulsa; id `bill_<c>_<tipo><n>[_r<k>]`),
  comissões reconciliadas (só previstas/em carência mudam) e aviso ao gestor de Implantação para itens novos —
  **nenhum projeto novo**. Item incluído por aditivo carrega `ProposalItem.since` { amendmentId, installment,
  setupInstallment?, hardwareInstallment? }: o motor só planeja parcelas a partir daí (`planSlots`), nunca sobre
  mensalidades pagas antes do item existir. Documento: `?versao=N` (snapshot histórico, faixa "somente leitura"),
  `?aditivo=<id>` (termo com condições anteriores × novas, assinaturas e hash); seção "Aditivos aplicados" no
  contrato consolidado. Eventos `contract.amendment_created|sent|signed|applied|cancelled`. `createManualContract`
  não é mais o caminho para alterar contrato vigente. A mensalidade que esperava alguém emitir o boleto
  (`aguardando_emissao_manual`) é recriada ainda à espera, mesmo com o banco conectado: o boleto dela pode já existir.
- **Contrato sem prazo final e contrato anterior ao INTEROS (29/12/2026, `src/domain/contract-term.ts`)**: `termMonths` 0
  = vale até ser cancelado (sem `endDate` nem renovação, mensalidades no horizonte rolante). As telas dizem «Sem prazo
  final», «desde <data>» e renovação «não se aplica»; o valor do 1º ano conta 12 meses. No aditivo de condições o prazo
  fica travado: trocar 0 por N meses deixaria o contrato sem fim de vigência nem renovação.
  `origin: "anterior"` = assinado fora do INTEROS e trazido já liberado, sem signatários (`legacyContractIds` = números
  no sistema antigo). Uma nota ocupa o lugar das etapas, da assinatura e da liberação; o documento do modelo não é
  mostrado nem baixado (não é o que o cliente assinou), nem no portal. Preço, itens e condições mudam por **aditivo sem
  assinatura**: sem signatários esse é o padrão, e `requiresSignature: true` é recusado ao criar.
- **Cobrança recorrente (D24b)**: `extendBillingPlan`/`generateNextBillings(contractId, actor, { months?, horizonMonths? })`
  idempotentes por id determinístico (`createBillingWithDeterministicId`); contrato de prazo fixo completa
  `termInstallments`; contrato com `autoRenew` ou sem prazo tem horizonte rolante (setting
  `financeiro_alertas.horizonteCobrancasMeses`, padrão 3) pela varredura diária `cobrancas_recorrentes`, que respeita o
  prazo da rodada e, no dia seguinte, continua dos contratos que faltaram. Botão
  "Gerar próximas cobranças (N)" no card de cobranças (`pendingRecurringInstallments`). "Vencido" é estado DERIVADO
  (`isContractExpired`: liberado com `endDate` < hoje): fora do MRR/contratos ativos (overview, workspace,
  recorrência, resumo do cliente, KPI `contractEndOfMrr`) e badge nas listas/página — nada gravado no banco.
- **Renovação (D26)**: fechamento da venda e contrato ganham `autoRenew`, `renewalTermMonths`, `readjustment`
  { nenhum | percentual(percent) | indice(id do cadastro de índices) } e `noticeDays` (opcionais). Renovar = aditivo
  kind "renovacao": `endDate` = max(endDate, hoje) + meses, `termMonths` PRESERVADO, mensalidades do novo prazo geradas
  (`generateNextBillings`, descontando as que o horizonte já criou além do fim anterior). A data-base que cai do fim
  atual da vigência (inclusive) até o mês da renovação é decidida no MESMO aditivo (`readjust`): reajuste aplicado,
  «mantido» (índice ≤ 0) ou «dispensado» quando o CS escolhe «Sem reajuste» num contrato com regra (`waived`; contrato
  sem regra não grava nada). «Conforme o contrato» (sem escolha ou a própria regra) segue as MESMAS travas da rotina:
  acumulado acima de 25% em módulo ou regra trocada depois da data-base → renova sem reajuste (`readjustNote` no texto)
  e a data-base, agora dentro da vigência, vira tarefa ao Financeiro pela rotina. Índice do período ainda não
  publicado — inclusive o mês anterior à data-base quando a renovação vem antes de o reajuste entrar (antecedência
  `noticeDays`) — → renova sem reajuste com `readjustment.pending=true` e a varredura `reajustes_contratos` aplica na
  data-base com o acumulado certo. A escolha da renovação vale só para essa data-base (a regra do contrato não muda);
  escolha explícita fora de data-base (inclusive «Sem reajuste» em contrato com regra), índice diferente do contrato
  ainda não publicado ou acima de 25% é recusada com mensagem. Contrato com regra e uma data-base ANTERIOR ainda
  pendente: a da renovação espera (as datas-base são decididas na ordem) — escolha explícita é recusada dizendo qual
  falta decidir; «conforme» renova e deixa a dela para a rotina. O termo da renovação só fala de reajuste quando decide
  (ou deixa aguardando) a data-base, com o nome do índice. Renovações antigas (sem `annualModel`) contam como
  data-base decidida. Pelo CS: `completeRenewal(renewalId, termMonths, notes, actor,
  { readjustment?, requiresSignature? })` (source `renovacao_cs`; com assinatura fica `em_negociacao` até aplicar no
  Financeiro). Automática: `autoRenewContracts` (`src/server/finance/renewals.ts`, dentro da varredura
  `renovacoes`): liberado + `autoRenew` + fim em até `noticeDays` (padrão 30) → aditivo `renovacao_automatica`
  aplicado 1x (a vigência estendida sai da janela; aditivo aberto bloqueia). `ensureRenewals` não abre renovação
  de CS para contratos com `autoRenew`. Evento `contract.renewed` (+ `renewal.completed` com `amendmentId`).
  Previstas de recorrência limitadas ao fim da vigência (`recurringHorizon`).
- **Reajuste anual (`src/domain/readjustment.ts` + `src/server/finance/readjustments.ts`)**: data-base = aniversário do
  dia da ASSINATURA do contrato (`signedAt`, quando todos assinaram; sem assinatura registrada no sistema, o início da
  vigência — `readjustmentBaseDate` em `src/server/finance/readjustment-base.ts`), + 12, 24… meses, dia limitado ao fim
  do mês. Percentual fixo do contrato ou acumulado
  COMPOSTO de 12 meses do índice até o mês anterior à data-base (ou o último publicado, no máximo 3 meses de atraso);
  acumulado negativo segue a regra do índice (`negativePolicy`: manter = sem aditivo, «mantido»; reduzir). Varredura
  diária `reajustes_contratos` (liberados com regra; orçamento de 25 s dentro do limite de 45 s da execução do cron,
  o resto fica para o dia seguinte e aparece no resumo): data-base que chegou e não foi decidida (cobrança ANUAL: 30
  dias antes, para a parcela do ano já sair reajustada) → aditivo kind "reajuste" (`createAmendment(…, { readjust })`,
  sem assinatura, vigente na data-base, `source` `reajuste_automatico`) aplicado na hora (mensalidades em aberto e
  ainda não vencidas com competência ≥ mês da data-base refeitas — no contrato anual, também a parcela que vence nos
  30 dias antes dela —; comissões e produtos como em todo aditivo; o `since` dos itens é preservado); índice não
  publicado espera até 45 dias (`READJUSTMENT_GRACE_DAYS`); depois disso, aditivo em andamento, índice fora do
  cadastro, acumulado BRUTO acima de 25% em módulo (`MAX_AUTO_PERCENT`; vale também para o negativo com «manter») ou
  regra trocada por aditivo vigente depois da data-base (`readjustmentRuleSince`; nem prévia de «entra sozinho») →
  tarefa ao Financeiro "Reajuste não aplicado" (uma por data-base, concluída sozinha quando a data-base é decidida por
  qualquer caminho), sem aplicar sozinho. A data-base igual ou depois do fim da vigência fica para a renovação. Prévia
  30 dias antes de o reajuste entrar (cobrança anual: 60 dias antes da data-base; índice atrasado na janela também
  avisa) ao gestor do Financeiro e ao dono do contrato (link do contrato) e ao CS do cliente (link da ficha do
  cliente), sem valores em R$ (notificação única por chave). Datas-base a partir de quando o sistema acompanha o
  contrato (`readjustmentFloor`: o mais tardio entre `READJUSTMENT_TRACKING_SINCE` e a criação do contrato) são
  decididas NA ORDEM — a seguinte espera a anterior, nenhuma some sem registro; antes disso, só a mais recente (a
  tarefa de atraso de uma data-base que ficou para trás ou foi decidida por outro caminho é cancelada pela rotina).
  Períodos SEM regra efetiva ficam em `Contract.readjustmentGaps` (gravados pelo aditivo: regra incluída num contrato
  que nunca teve → `{ to }`; removida ou cobrança que virou única → `{ from }`; reincluída → fecha o período e grava
  `readjustmentRuleSince`, para a pendente da regra antiga ir ao Financeiro); datas-base dentro deles não viram
  pendência nem travam as seguintes. Regra TROCADA (havia e continua havendo) grava `readjustmentRuleSince`. Tarefa de
  data-base coberta por aditivo ainda em andamento não é cancelada. Prévia sem o índice do período e prévia com o percentual
  têm chaves próprias (a com número sai quando o índice é publicado). Cada
  data-base é decidida UMA vez:
  `Contract.readjustmentLog` (aplicado/mantido/dispensado; fora do snapshot e do hash), gravado na mesma transação do
  aditivo; `coveredAnniversaries` também conta aditivos não cancelados com `readjust` e renovações antigas aplicadas
  (sem `annualModel`), com ou sem percentual. «Registrar sem aumento» (índice ≤ 0) só com a data-base chegada; cartão e
  servidor (`applyReadjustmentNow`/`skipReadjustment`, só contrato liberado) seguem a mesma regra. Na página do contrato, cartão "Reajuste anual" (seção `financeiro.contratos.reajuste.ver`: situação,
  prévia com o último índice, histórico; mensalidades e motivo mascarados sem "Visualizar valores", como no
  `redactContract`) com "Aplicar reajuste" (até 60 dias antes; percentual informado fica `manual`; exige ver os
  valores) e "Não reajustar" (motivo) — `financeiro.contratos.reajuste.{aplicar,dispensar}`. O índice escolhido
  guarda o nome (`indexName`) para o documento e o portal; reenviar a mesma regra só com o nome acrescentado não é
  mudança (nem aditivo «sem alteração»). Eventos `contract.readjusted` e `contract.readjustment_skipped` (descrição sem
  valores; o motivo fica no payload). Na ficha do cliente e no Histórico do projeto de implantação, sem "ver
  valores", título, descrição e motivo dos eventos saem com os R$ mascarados (`redactTimelineEvent`), como no
  histórico do contrato.
- **3ª mensalidade (D27)**: `Commission.gateBillingId`/`expectedAt` gravados pelo motor (gatilho `mensalidade_n` e
  parcelas aguardando recebimento) — "Previsão (vencimento da 3ª mensalidade)" em Minhas comissões e no painel.

## Contas a pagar (`payables`)
- Um título por comissão elegível (`pag_<commissionId>`, `createIfAbsent`; `_2`, `_3`… depois de cancelado),
  código PAG-AAAA-NNNNN, vencimento no `diaPagamento` (setting `comissoes_pagamento`) do mês seguinte à
  elegibilidade. Fluxo `previsto → aprovado → a_pagar → pago` (pagar marca a comissão `paga` na mesma transação);
  cancelar antes de pago devolve a comissão a Elegível; estorno de comissão paga gera título negativo
  (`estorno_comissao`). Títulos manuais permitidos. Aprovar/pagar/estornar: gestor financeiro, admin, diretoria.
- **Contas a Pagar geral (D28, mesma coleção e mesma tela)**: `suppliers` (cadastro simples: nome único, documento,
  contato, PIX/banco, categoria, ativo; eventos `supplier.created|updated` com changes) em
  `/financeiro/contas-a-pagar/fornecedores`; `Payable` ganhou `supplierId`, `costCenter`, `installment/installments`
  (parcelamento: N títulos `pag_<base>_p<n>` com centavos exatos e vencimentos mensais), `seriesId`/`recurrence`
  { frequency mensal|anual, dayOfMonth, until? } (série: título-modelo com `seriesId` = próprio id; varredura
  `contas_recorrentes` cria a próxima ocorrência `pag_rec_<série>_<AAAA-MM>` 30 dias antes, origem `recorrencia`,
  idempotente e respeitando `until`), `attachmentIds` (documentos `entityType: "payable"`) e `overdueNotifiedAt`
  (varredura `contas_a_pagar_vencidas`: aviso ÚNICO ao gestor do Financeiro e a quem aprovou/programou). Categorias
  (`PayableCategory` aberto a chaves novas) e centros de custo vêm do setting `contas_a_pagar` (fixas do circuito
  sempre válidas; rótulos em `payableCategoryLabel`). Filtros por categoria, credor, centro, origem, competência,
  vencimento e série; relatório `contas_a_pagar` (competência, status derivado "vencido", CSV/XLSX/PDF) e card
  "Fluxo de caixa simplificado" (cobranças abertas/vencidas × títulos abertos por mês de vencimento, só dados reais).

## Metas, indicadores e gamificação por departamento

- **Metas de referência = meta do KPI** (`src/domain/reference-goals.ts`, `src/server/kpis/reference-goals.ts`): cada meta
  de referência pertence a um departamento e corresponde a um KPI (CSAT, SLA de solução e reincidência → Suporte; churn →
  CS; implantações no prazo e ativação em 7 dias → Implantação; crescimento de MRR → Financeiro; ticket médio → Vendas).
  A meta mensal do KPI é a fonte única: `getReferenceGoals()` usa a meta do KPI quando ele existe e tem meta, senão o
  setting `metas_referencia`; salvar a aba (`upsertSetting`) leva os valores aos KPIs (`syncReferenceGoalsToKpis`). Todos
  os leitores (Gestor, Cockpit, CS, Recorrência, Suporte, relatórios, /sla, insights) usam `getReferenceGoals()`. A aba
  mostra as metas com o departamento, filtro e de onde vem o valor.
- **Gamificação**: `pontos` é o padrão da empresa; `pontosPorDepartamento` guarda só as regras que diferem para um
  departamento (`pointsForRule`: próprio do departamento de quem recebe, senão o padrão). Níveis e ranking continuam da
  empresa (multiplicadores por departamento para o ranking normalizado).
- Atalhos (`GoalsShortcuts`) ligam Performance › Metas, Administração › Indicadores, Metas de referência e Regras de SLA.

## Faturamento — notas fiscais das cobranças (fase 1, `src/server/finance/invoices.ts`, `/financeiro/faturamento`)

- **Hoje a nota é emitida fora** (emissor da prefeitura/SEFAZ/ERP) e **registrada no INTEROS**; a emissão automática por
  um emissor (Focus NFe, NFE.io…) é a fase seguinte e entra como provedor, sem mudar a fila.
- **Configuração fiscal** (setting `fiscal`, `src/domain/fiscal.ts#normalizeFiscalSettings`): controle ligado/desligado,
  regime, inscrições, CNAE, códigos padrão (serviço/ISS para NFS-e; NCM/CFOP para NF-e), **nota por tipo de cobrança**
  (`rules`: adesão/mensalidade/hardware/serviço → `nfse` | `nfe` | `nenhuma`; padrão NFS-e para serviço/software e
  NF-e para hardware), **momento** em que a cobrança entra na fila (`vencimento` com `leadDays` dias antes, ou
  `pagamento`) e `since` (cobranças com vencimento anterior não entram — o passado não inunda a fila). Sem nada salvo,
  valem os padrões e a tela avisa. **Perfil fiscal do produto** (`Product.fiscal`: natureza software/equipamento/serviço,
  códigos e descrição na nota), editado na mesma aba e substituído inteiro (campo apagado some).
- **Situação da cobrança** (`invoiceQueueState`, calculada na leitura): `a_faturar`, `aguardando`, `emitida`, `enviada`,
  `dispensada`, `sem_nota`, `fora`. A cobrança guarda a nota vigente (`invoiceId`, `invoiceNumber`, `invoiceKind`,
  `invoiceSentAt`) e a dispensa (`invoiceWaived`, com motivo).
- **Dados para emitir** (`getInvoiceIssueData`): tomador (dados de faturamento mesclados cliente + venda), itens da
  cobrança a partir dos itens do contrato com desconto (`invoiceItems`: valor do tipo da cobrança; proporcionais quando a
  cobrança difere da soma — reajuste, parcela — e a soma bate com a cobrança), códigos do produto ou padrão, e as
  pendências que travam a emissão. Botões de copiar na tela.
- **Registrar** (`POST /api/financeiro/notas`, multipart — PDF até 3 MB, XML até 1 MB; chave
  `financeiro.faturamento.registrar` + ver valores): número, série, emissão (não futura), chave (NF-e, 44 dígitos com DV)
  ou código de verificação (NFS-e), valor, PDF/XML (conferidos: `%PDF-` e `<`). O XML da NF-e preenche número/série/chave
  e é conferido contra o informado. Duplicidade (mesmo tipo+série+número sem zeros à esquerda, ou mesma chave) recusada,
  salvo nota cancelada. A cobrança recebe a nota numa **transação** (duas notas ao mesmo tempo: só uma entra; os
  arquivos da outra são apagados). Arquivos em `invoice_files` (base64), servidos por
  `/api/financeiro/notas/[id]/[pdf|xml]` (escopo da cobrança).
- **Cancelar** (motivo): a nota fica `cancelada` no histórico e a cobrança volta para "A faturar". **Dispensar**
  (motivo) tira da fila; **desfazer** devolve.
- **Enviar** (`sendInvoice`): e-mail/WhatsApp pelo `sendOrRecord` (sem canal conectado = envio manual registrado);
  texto da configuração (`{cliente}`, `{nota}`, `{valor}`, `{cobranca}`, `{linkPortal}`); `{linkPortal}` cria link do
  Portal do Cliente. Marca `sentAt` na nota e `invoiceSentAt` na cobrança.
- **Portal do Cliente**: a cobrança com nota emitida mostra "Nota fiscal · NF-e nº…" com PDF/XML pela rota
  `/portal/[token]/nota/[chave]/[pdf|xml]` (mesmo token, sem registrar acesso, só nota emitida da própria cobrança; a
  chave posicional vem de `orderPortalBillings`, a mesma ordem da página).
- **Permissões** (tela `financeiro.faturamento`, item de menu depois de Cobranças): seção `configuracao.ver`; ações
  `registrar`, `enviar`, `cancelar`, `dispensar`, `dados.consultar`, `arquivos.baixar` e `configuracao.editar`
  (diretoria/admin ou gestor do Financeiro). Escopo pelos donos do contrato (`assertBillingAccess`).
- Eventos: `invoice.issued|cancelled|sent|waived|waiver_removed`, `fiscal.settings_updated|product_updated`.
- Coleções: `invoices`, `invoice_files` (migration `20261029000000_faturamento_notas.sql`).

## Estoque de equipamentos (fase 2, `src/server/stock/*`, `/estoque`)

- **Regras puras** em `src/domain/stock.ts`: `applyStockMove` (entrada/reserva/liberação/saída/devolução/ajuste; nada
  fica negativo, saída sem reserva só usa o disponível, ajuste não desce abaixo do reservado), custo médio ponderado na
  entrada (`averageCostAfterEntry`; devolução e ajuste não mexem nele), `allocateReservation` pela origem do item
  (`estoque` | `estoque_ou_compra` | `sob_demanda`), `contractStockDemand` (linhas do contrato × itens vinculados ao
  produto × unidades por produto), `fillPendingReservations` (entrada preenche as reservas com falta, mais antigas
  primeiro), números de série normalizados (`parseSerials`, `serialDocId`).
- **Coleções** (migration `20261030000000_estoque.sql`): `stock_items` (saldo `onHand`/`reserved`/`avgCost`, origem,
  mínimo, `products` vinculados, `lowStockAlertAt`), `stock_movements` (cada movimento com o saldo depois — a trilha de
  auditoria), `stock_serials` (id `<item>__<série>`; `em_estoque` | `entregue` | `baixado`, com contrato/cliente),
  `stock_reservations` (id `rsv_<contrato>_<item>`: pedida, separada, entregue, devolvida; `ativa` | `atendida` |
  `cancelada`). Configuração no setting `estoque` (departamento responsável, reserva na assinatura, aviso de mínimo).
- **Transações**: toda movimentação lê item (+ reserva e séries) e grava saldo + movimento juntos
  (`docdb.runTransaction`): duas saídas simultâneas do último disponível → só uma passa.
- **Eventos**: `contract.signed` → `onContractSignedStock` (reserva idempotente pelo id determinístico; falta avisada ao
  responsável, chave `stock_missing_<contrato>`); `contract.cancelled` → `releaseContractReservations` (separado volta;
  entregue vira devolução pendente, aviso `stock_return_<contrato>`). Handler em `src/server/events/handlers/stock.ts`.
  Emite `stock.item_created|item_updated|entry|exit|returned|adjusted|reserved|reservation_released|low|settings_updated`
  (os de contrato vão para a timeline do cliente).
- **Liberar com o contrato valendo** (botão Liberar): o separado volta ao disponível; o já entregue fica com o cliente
  (reserva fecha como atendida). Reserva cancelada sem nada com o cliente pode ser refeita pelo contrato (mesmo id).
- **Séries**: id do documento sem colisão (caracteres fora de `A-Z0-9-` viram `_<hex>_`). **Valor** digitado lido por
  `parseMoneyInput` ("1.234,56", "1.500", "12.50").
- **Aviso de mínimo**: quando o disponível fica abaixo do mínimo, um aviso ao gestor do departamento responsável (sem
  gestor: o departamento; sem ninguém: diretoria/admin); a marca `lowStockAlertAt` só limpa quando o disponível volta.
- **Permissões** (tela `operacao.estoque`, item de menu depois de SLA; Administrativo, Financeiro, Implantação, gestores,
  diretoria/admin): seções `custos.ver` (custos e valor em estoque) e `configuracao.ver` (aba); ações `itens.editar`,
  `entrada.registrar`, `saida.registrar` (saída, devolução; Administrativo e Implantação), `reservas.gerenciar`,
  `ajustar` e `configuracao.editar` (diretoria/admin ou gestor do Administrativo). Cartão "Equipamentos" no contrato
  para quem vê a tela Estoque.

## Compras (fase 3, `src/server/purchases/*`, `/compras`)

- **Regras puras** em `src/domain/purchases.ts`: `purchaseNeed` (sugerido = falta das reservas + mínimo − disponível −
  já pedido em pedidos abertos), `needsApproval` (ligada e total ACIMA do limite), `statusAfterReceipt`, `orderTotal`,
  `payableDueDate`.
- **Coleções** (migration `20261031000000_compras.sql`): `purchase_orders` (PC-AAAA-NNNN pelo contador transacional;
  `rascunho → aguardando_aprovacao → aprovado → parcial → recebido`, `cancelado`; devolvido volta a rascunho com
  `rejectedReason`; linhas com `received`; histórico) e `purchase_receipts` (linhas recebidas com séries e o movimento de
  estoque, NF, título gerado ou erro). Configuração no setting `compras` (aprovação, limite, categoria e prazo do título).
- **Recebimento** (`receivePurchaseOrder`): pré-valida (situação, quantidade restante, séries obrigatórias/repetidas/já
  cadastradas); reserva as quantidades no pedido numa transação (dois recebimentos simultâneos não passam do pedido);
  `registerEntry` por linha (com `purchaseOrderId` no movimento; preenche reservas que esperavam); linha que falha volta
  a "a receber"; título via `createManualPayable` (fornecedor, categoria do setting, vencimento = recebimento + prazo,
  parcelas do pedido); aviso ao gestor do Financeiro. Erro no título fica no recebimento (`payableError`).
- **Permissões** (tela `operacao.compras`, menu depois de Estoque; Administrativo, Financeiro, gestores, diretoria/admin):
  seção `configuracao.ver`; ações `pedidos.editar`, `aprovar` e `configuracao.editar` (diretoria/admin ou gestor do
  Administrativo), `receber`.
- Eventos: `purchase.order_created|updated|submitted|approved|rejected|cancelled`, `purchase.received`,
  `purchase.settings_updated`.

## Certificados digitais (seção 7.6 do Portal do Contador, fase C1, `src/server/certificates/*`, `/certificados`)

- **Regras puras** em `src/domain/certificates.ts`: perfil do produto (`Product.certificate`: validade em meses, mídia,
  titular e-CPF/e-CNPJ/ambos; `Product.partnerSale`: à venda pelo portal e desconto máximo), `holderMatches`,
  `certificatePrice` (desconto em centavos), `canTransition` (fila `aguardando_pagamento → pago → agendado → emitido`;
  estorno devolve pago/agendado; cancelar só antes da emissão) e `validityEnd` (emissão + meses; dia que não existe vira
  o último do mês).
- **Coleção** (migration `20261204000000_certificados.sql`): `certificate_orders` (CERT-AAAA-NNNNN pelo contador
  transacional; titular, produto, preço de lista, desconto e preço, canal `interno|portal`, escritório e vendedor,
  contrato e cobrança, aceite, agendamento, protocolo, emissão e validade, renovação de, histórico). O campo de topo
  `holderDocument` (só dígitos) atende a regra "um pedido em andamento por titular e produto".
- **Venda simples** (`createSimpleSaleContract` em `src/server/finance/service.ts`): contrato de item único SEM contrato
  para assinar — o aceite dos termos na compra fica registrado como a assinatura do comprador (manual, com a evidência;
  `signatureEnvelopeId: aceite_<pedido>`), `saleMode: "venda_simples"`, e a cobrança da adesão sai na hora pelo
  `generateBillings` de sempre. Por isso os gates do Financeiro valem sem exceção nova. A venda simples **não tem
  liberação** (`releaseContract` recusa; sem projeto de implantação nem produto do cliente, então também não vira
  licença no Portal do Contador) nem aditivo (`createAmendment` recusa), não gera a tarefa "Liberar contrato pago"
  (`contractAlerts`) e, paga, sai das filas de trabalho de contratos (`inContractQueueGroup`). Na tela do contrato, o
  cartão de liberação dá lugar a "Venda de certificado", com o atalho para a fila, e o de aditivos não aparece. O 1º
  vencimento é gravado como nas condições do contrato (`dueIso`, meio-dia UTC).
- **Cliente**: o existente pelo CPF/CNPJ ou um novo (`ensureClientByDocument`, sem duplicar) [PROPOSTA: nasce
  "prospect", tag `certificado`, sem jornada de vendas].
- **Sincronia com o Financeiro** (`src/server/events/handlers/certificates.ts`): `payment.approved` leva o pedido a
  "pago"; `payment.reversed` devolve "pago"/"agendado" a "aguardando pagamento" (emitido não muda);
  `contract.cancelled` cancela o pedido ainda não emitido — o contrato é a fonte da venda. Cancelar pela fila
  (`cancelCertificateOrder`, só com a cobrança sem pagamento) cancela o contrato e o handler cancela o pedido (o mesmo
  caminho do cancelamento feito no Financeiro). Toda troca de situação é transação condicionada à situação lida.
- **Comissões**: a venda interna leva o vendedor no contrato e passa pelo motor (`reconcileContractCommissions`) com as
  regras configuradas; a venda pelo portal leva o escritório (`Contract.partnerOfficeId`), que o motor usa antes da
  indicação pelo lead (`isCommissionable` também aceita o contrato só com o escritório), e paga pela regra da família
  do escritório (com o filtro de categoria).
- **Venda pelo Portal do Contador** (seção 7.7, `sellCertificateFromPortal`): cliente da carteira com a categoria
  certificados ou cliente novo — que nasce na venda e entra na carteira do escritório (`linkClientFromPortalSale`,
  origem `venda_portal`, categorias cadastro e certificados). Documento de cliente fora da carteira (ou sem a
  categoria): recusa neutra (`PORTAL_SALE_REFUSAL`), sem revelar nada do cliente. O pedido guarda o escritório e o
  nome dele; a fila interna mostra "vendido pelo escritório X (pessoa)". O vencimento é conferido antes de criar o
  cliente (recusa não deixa cliente sem venda).
- **Permissões** (tela `operacao.certificados`, menu Operação depois de Compras) [PROPOSTA]: veem gestores,
  diretoria/admin e Vendas, Financeiro, Administrativo, Implantação e Suporte; `vender` (Vendas), `agendar` e `emitir`
  (Administrativo), `cancelar` (diretoria/admin e gestores do Administrativo e de Vendas). A chave privada do
  certificado nunca passa pelo Interos.
- Eventos: `certificate.order_created|order_paid|order_scheduled|order_emitted|order_cancelled`.

## Venda de pacotes do ERP pelo Portal do Contador (seção 7.9, `src/server/partner-sales/*`)

- **Configuração do pacote** (Produtos › Pacotes, `updatePackagePartnerSale`, chave `admin.produtos.pacotes.editar`):
  `ProductPackage.partnerSale` — ligada, produto do contrato (produto ativo da categoria ERP do catálogo; dele vêm
  implantação, comissão e fiscal) e desconto máximo do escritório; auditada em `product_package.updated`.
- **Oferta** (`portalErpOffers`): pacotes à venda, com a venda pelo portal ligada, produto do contrato ativo e versão
  vigente com valor; nomes dos módulos pela ficha comercial ou, sem ela, pelo catálogo do ERP.
- **Venda** (`sellErpPackageFromPortal`): cliente da carteira (vínculo ativo com o cadastro) ou novo — que nasce na venda
  e entra na carteira com cadastro e licenças (`linkClientFromPortalSale`, origem `venda_portal`); recusa neutra
  (`PORTAL_ERP_SALE_REFUSAL`); desconto até o máximo do pacote; uma venda em andamento por cliente e pacote; tudo que o
  contrato recusaria é conferido antes de criar o cliente novo.
- **Contrato** (`createPartnerSaleContract` em `src/server/finance/service.ts`): o de sempre, sem funil — "aguardando
  contrato", signatário do cliente informado pelo escritório e o da Intercert da configuração de assinatura, mensal,
  implantação contratada, `partnerOfficeId` e `partnerSellerName`, sem `sellerId` (comissão só do escritório), produtos
  do cliente em implantação e a tarefa "Emitir contrato e cobrança" (a mesma do ganho da venda, concluída na
  assinatura). Item: produto do contrato, "<produto> — <pacote>", valores da versão e `ProposalItem.erp` (pacote,
  versão, unidades e nomes), que entra no snapshot/hash assinado; o PDF lista os módulos no item e o campo de modelo
  `contrato.modulos` traz a lista. As comissões acompanham a edição dos itens também no contrato só com o escritório, e
  a origem do ERP (pacote ou módulo avulso, que não se edita na tela) volta ao item pela chave `erpKey` (tela antiga: na
  ordem do mesmo produto) em `updateContractItems` e no aditivo (`reattachErpRefs`); a ficha do contrato mostra o pacote
  e os módulos no item. Módulo avulso ligado no ERP entra por aditivo aplicado na hora, assinado depois; desligado, sai
  por aditivo de retirada sem assinatura (`src/server/erp/contract-sync.ts`, etapas 2b-1 e 2c da seção 22.1 de
  `docs/central-de-produtos.md`). Nos aditivos do ERP, a mensalidade com boleto já emitido fica como está. A varredura
  diária `licencas_erp` (`src/server/erp/license-sweep.ts`, etapa 2c-2) tira na data o módulo com desligamento
  agendado (a mesma retirada, `removeErpModules`) e avisa o vendedor do fim do teste grátis.
- **Portal** (`/portal-contador/vendas`, tela `contador.vendas`, submódulo `vendas`, que depende da Carteira): leitura por
  `officeSaleContracts` em `scope.ts` (contratos com `partnerOfficeId` do escritório, sem as vendas de certificado) e
  projeção em `src/server/accountant-portal/sales.ts` (etapa pela situação do contrato — em preparação, assinatura,
  pagamento, implantação, cancelada —, valores, pacote e módulos; nunca signatários, cobranças, dono interno ou notas).
  Venda pela action `sellErpPackageAction` (`contador.vendas.vender`: responsável e operador). Bloco na Visão geral.

## Arquivos em partes, comprovantes LGPD e documentos do cliente (`src/server/files/*`, `src/server/marketing/consent-evidence.ts`, `src/server/clients/documents.ts`)

- **Por que em partes**: o corpo de cada requisição a uma função na Vercel tem limite de ~4,5 MB. Arquivos grandes
  sobem em partes de 2 MB (`STORED_FILE_CHUNK_BYTES`), guardados no próprio banco (Supabase, região sa-east-1, sem
  link público e sem segredo novo). A resposta em stream passa desse limite (conferido em produção em 10/11/2026 com
  9 MB numa resposta só): abrir/baixar pode ser link direto. Regras puras em `src/domain/stored-files.ts`; no navegador,
  envio/remontagem genéricos em `src/components/files/stored-file-transfer.ts` e a área de escolher arquivos (botão,
  arrastar, colar print) em `src/components/files/file-drop-zone.tsx`.
- **Coleções** (migration `20261101000000_arquivos_em_partes.sql`): `stored_files` (dono `ownerKind` + `ownerId`, nome
  seguro, tipo definido pela extensão, tamanho, `sha256`, `chunkSize`/`chunkCount`, `enviando → ativo → removido`,
  miniatura, quem enviou, registro da remoção e `purgedAt`) e `stored_file_chunks` (id `<arquivo>__<nº>`, base64).
  Genérico: outro dono (ex.: anexos de chamado, PDFs de nota acima de 3 MB) só precisa de rotas e regras próprias.
- **Store** (`src/server/files/store.ts`): `createPendingFile` → `writeChunk` (tamanho exato da parte; só quem abriu o
  envio; registra a parte em `received`) → `completeFile` (todas as partes recebidas, tamanho e SHA-256 conferidos; só
  então `ativo`; conteúdo diferente encerra o envio e apaga as partes) → `readChunk`/`streamFile`; `removeFile` (marca
  quem/quando/por quê, apaga a miniatura e depois as partes, sem derrubar a chamada se apagar falhar).
- **Concorrência e limites**: abrir envio passa por uma trava única da organização (advisory lock da transação) — limite
  do dono, no máximo 10 envios abertos por pessoa e o espaço total (`STORED_FILES_ORG_MAX_BYTES`, 3 GB de arquivos ≈ 4 GB
  no banco; soma calculada no banco) não são furados por pedidos simultâneos. Com a trava, tudo é lido na conexão da
  própria transação (`txList`, `txSumField`, `tx.getUnlocked`, `tx.sum`; as regras do dono recebem a transação): quem
  segura a trava nunca espera outra conexão do pool — senão, com tantas aberturas simultâneas quanto conexões, o processo
  travava. Os descartes (abandonados, nova tentativa do mesmo arquivo) rodam antes da trava, cada um na sua transação; a
  espera pela trava tem limite (`tx.lockTimeout`, 10 s; passou, erro 5xx e o navegador tenta de novo). Gravar parte,
  concluir e remover travam o documento do arquivo: nenhuma parte muda depois da conferência nem entra depois da remoção.
- **Histórico sem perda**: `historyLoggedAt`/`removalLoggedAt` marcam que o evento foi registrado; se a conclusão ou a
  remoção gravou e o evento falhou, a nova tentativa (do navegador ou de quem removeu) registra uma vez.
- **Limpeza**: envio aberto há mais de 2 h é abandonado — descartado (até 20) a cada abertura de envio e pela varredura
  diária `arquivos_pendentes` (vira `removido` "Envio não concluído", fora da ficha, e perde as partes); remoção
  interrompida (`purgePending`) é completada. Cada item é independente; no máximo 200 por execução.
- **Comprovantes do consentimento** (dono `lead_consent`; regras em `src/domain/consent-evidence.ts`): imagem, PDF,
  áudio, vídeo, e-mail e documento (lista por extensão, sem HTML/SVG), até 50 MB por arquivo e 20 por lead; o mesmo
  arquivo (SHA-256) não entra duas vezes. Rotas `src/app/api/marketing/leads/[id]/consentimento` (abrir o envio) e
  `.../[arquivo]` (`PUT ?parte=N`, `POST` conclui, `GET` abre/baixa; `?parte=N` devolve uma parte). O navegador
  (`src/components/marketing/consent-evidence-transfer.ts`) calcula o SHA-256 antes de enviar, envia com até 3
  tentativas por parte e, para arquivos acima de 4 MB, remonta parte a parte e confere o SHA-256 antes de abrir/baixar.
  Telas: "Novo lead" (anexar, arrastar, colar print; sobe depois de salvar — com comprovantes a janela vira "Lead
  cadastrado", mostra o envio, permite cancelar e, se algo falhar, tentar de novo) e a ficha do lead (lista, abrir,
  baixar, anexar mais, remover com motivo, registro dos removidos; não fecha no meio de um envio). Link direto com
  sessão expirada ou arquivo removido mostra página legível (não JSON). Cada requisição tem tempo-limite de 2 min.
- **Permissões** (tela `marketing.leads`): abrir/baixar = ver a tela + lead no escopo (viewGuard da rota `GET`);
  `marketing.leads.consentimento.anexar` (todos com o módulo; inclui remover o PRÓPRIO comprovante até 1 hora depois de
  anexar) e `marketing.leads.consentimento.remover` (gestores; qualquer comprovante, sensível). Remover exige motivo.
- Eventos (histórico do lead): `lead.consent_evidence_added` (nome, tamanho, SHA-256) e `lead.consent_evidence_removed`
  (motivo).
- **Documentos do cliente** (dono `client_document` = cliente; regras em `src/domain/client-documents.ts`; aba
  Documentos do Cliente 360º): vários arquivos de uma vez (até 20 por vez, 50 MB cada, 100 por cliente): PDF, PDF
  assinado (`.p7s`), imagem, Word/Excel/PowerPoint/OpenDocument, CSV, TXT, XML, ZIP e e-mail (lista por extensão, sem
  HTML/SVG). Nome e categoria vêm sugeridos pelo nome do arquivo ("contrato_social.pdf" → "Contrato social"; "Cartão
  CNPJ", documentos dos sócios, comprovante de endereço, alvará, certidão, procuração…) e podem ser ajustados antes de
  enviar. Ao concluir o envio, o servidor cria o `Document` com o MESMO id do arquivo (`fileId`, `fileName`, `sha256`,
  `url` = rota interna; data = conclusão do envio) numa transação com a trava de versões do cliente: duas conclusões ao
  mesmo tempo (nova tentativa do navegador) dão um documento só, e a versão sai uma de cada vez. O registro no histórico
  é reservado com o arquivo travado (`claimHistoryLog`; se o evento falhar, `releaseHistoryClaim` devolve a reserva):
  uma vez só. Um arquivo concluído sem documento (a função caiu no meio) ganha o documento no próximo envio do mesmo
  arquivo, com quem enviou como autor. Versão pelo nome (sem diferença de maiúsculas e acentos), igual para link e
  arquivo. O registro por link continua (Drive, assinatura digital, ERP). A aba confere os documentos de cadastro de
  pessoa jurídica (`CLIENT_ESSENTIAL_DOCUMENTS`: contrato social e cartão CNPJ — pela categoria ou, nos antigos, pelo
  nome; CPF não confere) com atalho que abre o seletor no próprio clique e só dá a categoria ao primeiro arquivo dele.
  Limites: o cliente precisa existir (rotas e serviço); 1 GB por cliente; os documentos usam até 2,5 GB do espaço da
  organização (`CLIENT_DOCUMENTS_ORG_MAX_BYTES`), deixando 0,5 GB para os comprovantes LGPD.
  Rotas `src/app/api/clientes/[id]/documentos` (abrir o envio) e `.../[arquivo]` (`PUT ?parte=N`, `POST` conclui com
  `{ title, category }`, `GET` abre — PDF, imagem e texto no navegador; o resto e `?download=1` baixam — em stream,
  com `maxDuration` 300 s para conexões lentas). Remover (link ou arquivo, só os da própria aba — documento de contrato,
  cobrança ou chamado pertence àquela tela): motivo obrigatório; arquivo tem o conteúdo apagado; o `Document` é
  marcado com ele travado (duas remoções ao mesmo tempo: uma vale, a outra recebe "já foi removido"; um registro só) e
  fica `status: "removido"` com quem/quando/por quê, fora das listas, dos portões do workflow (`documentsCount`) e dos
  documentos do contrato (`isActiveDocument`). Permissões: abrir = seção `operacao.clientes.documentos.ver` + cliente
  no escopo (viewGuard da rota `GET`); `operacao.clientes.documentos.anexar` (todos; inclui remover o PRÓPRIO até 1 hora
  depois) e `operacao.clientes.documentos.remover` (gestores; qualquer documento da aba; sensível). Editar nome e
  categoria (`updateClientDocumentAction`; o arquivo não muda): quem enviou, com `anexar`, ou gestores com
  `operacao.clientes.documentos.editar` (qualquer documento da aba); documento removido não se edita; com outro nome a
  versão é recalculada pelos demais documentos do cliente (mesmo nome = v2, v3…). Eventos (histórico do cliente):
  `document.added`, `document.updated` (antes → depois de nome, categoria e versão) e `document.removed` (motivo). O link registrado pela aba é sempre do próprio cliente
  (`entityType` "client"; o formulário não escolhe outro vínculo). Na tela, o envio continua se a pessoa trocar de aba
  (o aviso de fechar a página vale até o fim) e "Cancelar envio" ignora o segundo clique de um clique duplo em "Enviar".

## Cadastros financeiros (etapa CP/CR 1, `src/server/finance-registry/*`, `/financeiro/cadastros`)
- **Coleções novas** (regra `if false`, só servidor): `financial_accounts` (conta financeira: nome, tipo
  corrente|poupanca|cartao|dinheiro|investimento|outro, `initialBalance`, `currency` "BRL", banco/agência/conta só
  informativos), `cost_centers` (nome, descrição) e `finance_categories` (mesma entidade nos dois níveis: `parentId`
  null = categoria com `costCenterId` OBRIGATÓRIO; `parentId` = mãe = subcategoria SEM centro próprio, herda tipo e
  centro). Todas com `archived` (+ `archivedAt/By`, `archiveReason`): nada é excluído, arquiva/reativa com motivo.
  `legacyKey` guarda a chave antiga do setting `contas_a_pagar` (importação manual); `mergedIntoId` marca a origem de
  uma mesclagem.
- **Regras puras** em `src/domain/finance-registry.ts` (testes em `tests/finance/registry.test.ts`): `validateCategory`
  (categoria sem centro recusada; subcategoria exige mãe ativa de nível 1, herda o tipo, centro próprio recusado; nome
  único entre as ATIVAS do mesmo nível/tipo; tipo não muda com subcategorias ou uso), `resolveEffectiveCostCenter`
  (título/lançamento → próprio → categoria → mãe → "Sem centro de custo"; base das etapas 4 e 7), `planArchiveCategory`
  (subcategorias que vão junto + uso), `planApplyCostCenter`, `planMoveSubcategories` (mesma tipo, sem nome repetido na
  destino), `planMergeCategories` (subcategorias e registros da origem vão para a destino; origem arquivada),
  `planLegacyImport` (idempotente, só cria), `accountBalance` (saldo inicial + entradas − saídas; sem lançamentos = saldo
  inicial) e `registryProblems` (invariantes do `verify.ts`, item (w)).
- **Títulos**: `Payable.categoryId`/`costCenterId` (opcionais, gravados a partir da etapa 4) são a referência NOVA; a
  contagem de uso e a mesclagem usam só eles. `Payable.category` (chave) e `costCenter` (nome) continuam como estão; a
  tela mostra à parte "títulos antigos pela configuração" (`legacyKey`). Lançamentos de caixa (etapa 2) entram em
  `listCategoryReferences` e `accountBalance`.
- **Centro de custo em uso** (categorias ativas apontando para ele) não é arquivado: aplique outro centro antes.
- **Importar da configuração atual** (manual, `financeiro.cadastros.importar`): cria centros de
  `contas_a_pagar.centrosDeCusto` e categorias de DESPESA de `contas_a_pagar.categorias` + fixas do circuito, com o
  centro mais usado nos títulos daquela categoria ou um centro padrão escolhido; o que já existe (mesma chave antiga ou
  mesmo nome) fica como está. Não altera títulos nem o setting.
- **Eventos** (auditoria "de → para" + motivo, fora da timeline do cliente): `financial_account.*`, `cost_center.*`,
  `finance_category.*` (created/updated/archived/reactivated; `merged`; `bulk_updated` com `payload.kind`
  aplicar_centro|mover_subcategorias) e `finance_registry.imported`. Entidades no relatório de Auditoria: "Conta
  financeira", "Centro de custo", "Categoria financeira", "Cadastros financeiros"; histórico também na própria tela.
- **Índices de reajuste** (aba `?aba=indices`, `src/server/finance-registry/indices.ts`, coleção
  `readjustment_indices`): cada índice tem a fonte (`bcb_sgs` com o código da série, `ipea_icti` ou `manual`), a regra do
  acumulado negativo e `values` (AAAA-MM → variação % do mês, com a origem). Os 5 padrão (ids fixos `ipca` 433,
  `igpm` 189, `inpc` 188, `igpdi` 190 no SGS do Banco Central e `icti` na planilha .xlsx da Carta de Conjuntura do IPEA,
  variação calculada pelo número-índice) são criados na primeira leitura e não trocam de fonte. Busca automática:
  varredura diária `indices_reajuste` (antes de `renovacoes` e `reajustes_contratos`; cada fonte em paralelo com limite de 15 s) só quando pode
  haver mês novo (defasagem 1 mês no BCB, 2 no ICTI; ou a cada 7 dias para revisões) e o botão "Atualizar agora". O
  valor oficial sempre vence: lançamento manual só em mês que a fonte não trouxe (ou índice manual); quando o oficial
  sai diferente do lançado, aviso ao gestor do Financeiro. Série SGS precisa ser MENSAL de variação (dia 01, um valor
  por mês, |v| ≤ 50) e ter valores nos últimos 24 meses — senão a busca fica em erro. Mês novo →
  evento `readjustment_index.values_updated` e aviso ao gestor do Financeiro (se há contratos indexados); a prévia de
  todos os contratos que usam o índice é calculada na leitura, então já mostra o valor novo. Busca falhando há 3 dias
  → aviso único (o erro de uma busca cuja fonte foi trocada no meio é descartado). Desativar exige nenhum contrato
  ativo, aditivo em andamento ou venda ganha que ainda não gerou contrato usando o índice; desativado que ainda tem
  contrato continua sendo buscado. As listas de índice da venda (contexto do diálogo de ganho), das condições/aditivo e
  da renovação do CS vêm do cadastro (`normalizeReadjustment` recusa índice inexistente ou desativado, exceto o que o
  registro já usa, e grava `indexName`). "Ver meses" mostra a próxima data-base de cada contrato pela mesma regra do
  cartão (aditivos e renovações antigas contam).
- **Acesso**: tela `financeiro.cadastros` (padrão = público de Contas a Pagar: equipe financeira e gestores; gestor fora
  do Financeiro só consulta), abas = seções `financeiro.cadastros.{contas,centros,categorias,indices}.ver`; índices:
  `financeiro.cadastros.indices.{criar,editar,arquivar,atualizar}` com a mesma regra das demais ações; 12 ações com padrão =
  quem opera Contas a Pagar/Fornecedores (administrador, diretoria, papel ou departamento Financeiro). Sem item de menu:
  entra pelo cabeçalho de Contas a Pagar e por Configurações › Contas a pagar. Saldo sob "Visualizar valores" (editar
  conta exige a chave).

## Numeração transacional (`nextNumber` em `src/server/db.ts`)
- Coleção `counters` (`counter_<prefixo>_<ano>`), `runTransaction`, inicializada a partir do maior número já gravado
  (`initFrom`). Usada por VEN, CT, PR, COM e PAG; formatos antigos preservados, sem renumerar documentos.
  `verify.ts` confere que nenhum contador fica abaixo do maior número existente.

## Regras de comissão v3, planos e remuneração variável
- **Regra** (`commission_rules`, campos novos opcionais): código, descrição, plano (`planId`), prioridade explícita,
  base bruta/líquida (deduções % ou R$)/referência fixa, **teto da base** e **teto do valor final** (independentes),
  mensalidades exatas (`installments`, ex.: [1, 3, 6] — nunca "todas" por padrão), gatilho `faturamento` (gera na
  emissão da cobrança) além dos de pagamento, e `reverseOnCancel`. Sequência da base em `rules.ts#evaluateSlot`:
  contratado/recebido → natureza (`shapeBase`) → teto da base → % ou valor → teto da comissão; tudo na memória de cálculo.
- **Prioridade** (`effectivePriority`): explícita ou automática pela especificidade — contrato 0 > vendedor + produto/
  serviço/plano 10 > vendedor 15 > plano 20 > produto/serviço 30 > categoria 35 > geral 40 > `Product.commission`. A
  primeira **exclusiva** encerra; **cumulativas** (`overridesDefault: false`) somam. Regras antigas mantêm o resultado
  (hash das 407 comissões do seed idêntico antes/depois).
- **Serviço** = produto da categoria `servico`/`consultoria` ou natureza fiscal `servico` (`isService`). **Plano** =
  `commercial_plans` (Admin › Produtos › Planos), escolhido no item da proposta/venda (`planId`/`planName` em
  `OpportunityProduct`/`ProposalItem`, preservados no contrato, aditivos e edição de itens).
- **Versões / não retroatividade**: salvar/ativar grava `commission_rule_versions` (`crv_<regra>_<n>`, regra inteira,
  quem, motivo, resumo de → para). O motor aplica a versão vigente na **data da venda** (`rulesAsOf`); regra anterior ao
  versionamento ganha a v1 retroativa na 1ª alteração. Reaplicar às pendentes de vendas anteriores
  (`financeiro.comissoes.regras.reaplicar`, diretoria) grava a versão `retroactive`. Elegíveis, pagas, estornadas e
  canceladas por uma pessoa nunca mudam; o estorno no cancelamento segue a versão em que a comissão nasceu.
- **Sem comissão em dobro** (`engine.ts#heldSlots`): a parcela que já tem comissão adquirida (elegível, com título, paga ou
  bloqueada) de uma regra exclusiva não ganha outra quando a regra é trocada ou reaplicada; a adesão comissionada inteira
  também não volta parcela a parcela. Vale separado para vendedor e escritório parceiro. A pendente cancelada pelo próprio
  motor é **retomada** quando volta a valer (troca desfeita, teto aumentado); a cancelada por uma pessoa, não.
- **Três tetos independentes**: da base (`baseCap`), de cada comissão (`amountCap`) e por contrato (`maxAmount`).
- **Simulador**: `simulate.ts` (puro, mesmo motor) + `simulation.ts`/`simulateCommissionAction`; simula também o rascunho
  em edição. Mostra regra aplicada, base, %, tetos, valor e as regras que casaram mas perderam na prioridade.
- **Controle**: status exibidos `commissionDisplayStatus` (Prevista, Aguardando condição, Liberada, Aprovada = título
  aprovado/a pagar, Paga, Cancelada, Estornada, Bloqueada) sem status gravado novo; colunas plano, regra/versão e datas
  prevista/efetiva de pagamento.
- **Remuneração variável** (`/financeiro/remuneracao-variavel`, `src/server/variable-pay/*`, puro em
  `src/domain/variable-pay.ts`): por colaborador e competência, comissões adquiridas + bônus (apurado ou projeção) +
  prêmios (metas de vendas + campanhas com `prizeAmount` em R$ que terminam na competência; ganha quem bateu a meta ou
  os `prizeWinners` primeiros — `campaignPrizeWinners`; campanha ainda não terminada entra com alerta "em apuração"),
  com pendentes e alertas. "Fechar competência" congela em `variable_pay_closings`
  (`vpc_<AAAA-MM>_v<n>`) e a tela mostra o que mudou depois. Escopo = o de Comissões. Atalhos no Painel de Vendas.
- Testes: `tests/commissions/rules-v3.test.ts` (COM.01–08, combinação, prioridade, versões, formulário, status),
  `variable-pay.test.ts`, `rules-versions.dbtest.ts` e `rules-swap.dbtest.ts` (troca de regra; serviço + motor no banco).

## Autorização (catálogo, precedência, escopo, invariantes, helpers)
Um só mecanismo: `session.ts` continua o único ponto de identidade (papéis de `ROLE_KEYS`, sessão por cookie) e as
permissões são uma camada sobre ele; não há segundo sistema de usuários, de permissões nem de menu. O frontend só
**esconde**; quem autoriza é sempre o servidor (página, Server Action, API).

### Catálogo (`src/domain/permissions/`, puro, um arquivo por módulo)
- Hierarquia MÓDULO `<m>.acessar` → TELA `<m>.<tela>.ver` → SEÇÃO/ABA `<m>.<tela>.<secao>.ver` → AÇÃO
  `<m>.<tela>[.<secao>].<verbo>` → ESCOPO por tela. 11 módulos, 66 telas, 133 seções, 250 ações (460 chaves na união
  literal `PermissionKey`). Rótulos de negócio em português em cada nó (a interface nunca mostra a chave técnica).
- Cada nó tem uma **regra padrão** na DSL (`"all"`, `any`, `all`, `role`, `department`, `manager`, `director`,
  `managerOf`, `can`) que reproduz o comportamento anterior à etapa (teste T0 contra a cópia congelada dos predicados
  antigos em `tests/permissions/legacy.ts`); `evaluateRule` é o único avaliador e `describeRule` gera o texto da
  interface ("Administrador, gestores ou departamento Financeiro").
- Extensões: `moduleGate: "ativo"` (tela que só exige o módulo ativo, ex.: Relatórios), `modules` (tela aberta por
  qualquer de vários módulos, ex.: Comissões = Financeiro ∨ Vendas), `virtual` (capacidade transversal sem página, ex.:
  `financeiro.valores` — "Visualizar valores"), `requireScreenAny` (página compartilhada, ex.: `/admin/configuracoes`),
  `redirectTo`, `nav` (menu/celular/atalho "+", com `nav.rule`/`quickAction.rule`), `guards` (funções que a chave
  protege, com qualificador `#função?<condição>` quando a chave depende do argumento — criar × editar), `checkedIn`
  (chave exigida ALÉM do dono quando uma condição ocorre), `viewGuards` (leituras protegidas por tela/seção),
  `SETTING_PERMISSION` (chave de edição de cada configuração de `upsertSetting`), `scope` (abaixo) e `applyAt`
  (documentação de onde o escopo é aplicado). `MODULE_ACCESS` segue exportado como fachada histórica.
- **Chaves protegidas** (`PROTECTED_KEYS`): `inicio.acessar`, `inicio.meu-dia.ver`, `admin.acessar`,
  `admin.usuarios.ver/editar`, `admin.acessos.ver/gerir` — base dos invariantes.

### Precedência (determinística — `resolvePermissions` em `src/server/auth/permissions.ts`)
1. **Módulo inativo na empresa** nega tudo do módulo para todos, admin incluído. `organizations/{org}.inactiveModules`
   (os desligados) tem prioridade sobre `activeModules` (forma antiga, lista dos ligados); sem nenhum dos dois, todos
   ativos (`activeModulesOfOrganization`). `inicio` e `admin` nunca são desativados. Dados não são apagados.
2. **Hierarquia por E**: efetivo(ação) = valor(ação) ∧ efetivo(seção pai) ∧ efetivo(tela) ∧ efetivo(módulo). Negar a
   tela nega todas as suas seções e ações; conceder uma ação não abre a tela.
3. **Valor próprio de cada nó** = exceção do usuário (`permission_profiles/user_<uid>`) ?? ajuste do perfil do papel
   (`permission_profiles/role_<papel>`) ?? regra padrão. Em cada nível há um só valor por chave: o mais específico vence.
   Com a exceção em **modo restrito** (`restricted: true`), um nó não marcado vale: `true` se está no caminho até um
   item marcado como Permitir; o valor do perfil/regra se está dentro de um item marcado; `false` nos demais casos
   (o módulo Início segue sempre o perfil).
4. **Escopo por tela** = exceção ?? perfil ?? padrão do papel (`scope.defaultByRole` + `overrides`), sempre dentro de
   `scope.allowed` (`clampScope`); telas com `sameAs` herdam o escopo da tela indicada (ex.: Visão Geral, Assinaturas,
   Cobranças, Contas a Receber e Recorrência seguem **Contratos**; Kanban/Treinamentos/Go-live seguem **Projetos**).
5. **Sem atalho para admin**: nenhum `role === "admin"` em `can`; o admin tem tudo porque as regras padrão o incluem e os
   invariantes impedem retirar dele as chaves protegidas.
6. Cada chave registra a **origem** (`padrao`, `perfil`, `excecao`, `modulo-inativo`, `hierarquia`) — é o que a seção
   "Acesso efetivo" do drawer mostra.

### Leitura e helpers
- `getCurrentUser` (cache por requisição) lê o usuário e, num `getAll`, perfil do papel + exceção + organização
  (`src/server/auth/permission-store.ts`) e anexa `user.permissions`. Falha nessa leitura → log + matriz padrão + todos
  os módulos ativos: nunca desloga (A4.6). Permissões de OUTRO usuário: `resolvePermissionsForUser(idOuUsuario)`.
- Importe de `@/server/auth/session`: `can(user, chave)`, `canAny`, `canSeeHref(user, href)`; **páginas**
  `requireScreen(tela | seção, { redirectTo? })` / `requireScreenAny([...])` (padrão `/meu-dia?erro=sem-permissao`);
  **actions** `requirePermission(chave)` → `PermissionError`, tratada por `failAction(error, fallback)` (relança
  redirect/notFound com `unstable_rethrow`; mensagens de `BusinessError`/`PermissionError` chegam ao usuário, erros
  técnicos viram o fallback + log); **APIs** `requireApiPermission(chave)` → usuário ou `Response` 401/403 JSON.
  Código puro (serviços usados pelo seed, testes) importa `can` de `@/server/auth/permissions` e as classes de erro de
  `@/server/auth/error-classes` (sem `next/navigation`).
- `generateMetadata` de páginas de detalhe confere permissão e escopo antes de ler dados; sem acesso, título genérico.
- Predicados antigos (`canAccessModule`, `canOperateFinance`, `canOperateImplementation/Support`, `canEditArticles`,
  `canAccessReport`, `canApproveGoLive`…) mantêm nome e assinatura e delegam para `can`. As guardas locais
  (`requireAdmin`, `requireFinanceOperator`, `requireCsUser`, `requireSalesUser`, `requireOperator`, `requireWith`) e os
  `fail()` locais foram removidos; `requireRole` fica exportado sem chamadores (compatibilidade).
- Aprovação por terceiros tem chave própria: `operacao.workflow.aprovar-qualquer` (gates de outro responsável) e
  `implantacao.go-live.aprovar-qualquer` (go-live de projeto alheio ou com "exige gestor").

### Escopo de dados (`src/server/auth/scope.ts`)
- `ScopeKind = "meus" | "equipe" | "departamento" | "unidades" | "empresa"`; `resolveDataScope(user, tela)` →
  `{ kind, userIds?, departmentKeys?, initialKind, poolUnassigned }` com a semântica de "equipe"/"departamento" de cada
  tela (`scope.variants`, descrita na interface). "unidades" vale "empresa" (não há unidade no modelo; não é oferecido).
- Helpers: `scopeAllows`, `filterByScope`, `canSeeRecord(user, tela, donos)`. Listas filtram na consulta do servidor;
  detalhe por id fora do escopo → página de acesso negado; action sobre registro fora do escopo → `PermissionError`;
  id inexistente continua `notFound`/`BusinessError`.
- Cada módulo concentra dono/escopo/capacidades num `access.ts`: `src/server/sales/access.ts`
  (`opportunityInScope`/`proposalInScope`/`visitInScope`, `assert*Access`), `finance/access.ts` (donos do contrato =
  vendedor com fallback oportunidade → cliente, ou responsável financeiro; cobrança e aditivo herdam do contrato;
  `contractAccessById`, `assert*Access`) + `finance/redact.ts` (A13), `commissions/access.ts`
  (`commissionVisibility`, `payableVisibility`, `assert*Access`), `implementation/access.ts` (donos = responsável ∪
  equipe; treinamento = instrutor ∪ donos), `cs/access.ts` (dono = responsável da conta de CS ou `ownerCsId`),
  `support/access.ts` (dono = atendente; chamado sem atendente fica na fila), `marketing/access.ts` (leads sem dono
  visíveis a quem pode atribuir/assumir), `clients/access.ts` e os resolvedores de Meu Dia/Tarefas/Performance/Gestão.
  Os resolvedores antigos que ainda existem (`resolveScope`, `resolveCommissionScope`…) são fachadas sobre o núcleo.
- Padrão = comportamento anterior (testes de equivalência em `tests/permissions/scope.test.ts`); onde não havia
  recorte, o padrão é "empresa" e o CEO/CTO pode restringir.
- Cliente 360: cada aba é uma seção (`operacao.clientes.<aba>.ver`, dados de aba negada não são lidos) e as abas de
  Implantação, Suporte, CS e Financeiro aplicam o escopo da tela dona (`getClient360(id, { sections, user })`).

### "Visualizar valores" (A13)
`financeiro.valores.ver` (e `financeiro.contratos.valores.ver`): sem a chave o servidor zera as quantias
(`redactContract`, `redactBilling`, `redactClientFinancialSummary`…) e a interface mostra "Restrito" — o número nunca vai
ao navegador. Linha digitável e PIX copia-e-cola também saem (codificam o valor).

### Navegação (A11)
`NAVIGATION`, `MOBILE_NAV` e `QUICK_ACTIONS` DERIVAM de `nav` das telas do catálogo
(`src/domain/permissions/nav-table.ts`; valores em `src/domain/navigation.ts`, só servidor). No servidor
(`src/server/auth/navigation.ts`): `filterNavigation` (layout, drawer e `/menu`), `filterMobileNav`,
`filterQuickActions`, `filterShellLinks`, `visibleScreens`, `hrefAccessMap`. O `AccessProvider`
(`src/components/auth/access-provider.tsx`) oferece `useCanSee(href)`, `<ScreenLink>` e `<CanSee>` para esconder links;
cada módulo passa capacidades calculadas no servidor aos Client Components (`SalesAccessProvider`,
`FinanceAccessProvider`, `MarketingAccessProvider`, props `capabilities`). Salvar perfil/exceção/módulos revalida o
layout: o menu muda na próxima navegação.

### Trava de sessão: acesso rápido sem ERP e sem gestão de logins

O cookie de sessão guarda, dentro do trecho assinado, **como a sessão foi criada** (`via`): `auth` quando o Supabase
Auth conferiu a identidade (`/api/auth/session`: senha, link de senha ou Microsoft) e `demo` no acesso rápido da tela
de login (`NEXT_PUBLIC_DEMO_MODE`). `createSession` exige a marca; cookie emitido antes dela existir volta sem `via` e
é tratado como não verificado (na dúvida, fecha).

Em produção (`NODE_ENV=production`, o que inclui toda publicação na Vercel), toda sessão que não seja `auth` perde, em
`getCurrentUser`, um conjunto fixo de chaves (`src/server/auth/session-lock.ts`):

- **ERP**: `operacao.clientes.erp*`, `admin.empresas-erp.ver` e `admin.integracoes.erp-*` — ver, alterar, aprovar,
  criar empresa, Torre, catálogo, reenvio e teste de conexão;
- **logins, papéis e perfis**: `admin.usuarios.criar`, `.redefinir-senha`, `.ativar`, `.excluir`, `.alterar-papel` e
  `admin.acessos.gerir`; e o acesso externo do Portal do Contador: toda gravação de `admin.parceiros.*` (escritório,
  situação, submódulos, convite/função/desligamento de pessoas — o convite cria o login — e a carteira de clientes).

A trava **não depende do ambiente do ERP** (nem de haver ERP ligado), por três motivos:

1. Um login fabricado é para sempre. Se a metade de logins só valesse "com o ERP em produção", qualquer visitante
   criaria um usuário com senha (ou trocaria a senha de um administrador) **antes** da virada e usaria esse login
   depois — o `/api/auth/session` não tem como saber como uma senha passou a existir.
2. `ERP_INTERCERT_AMBIENTE` é só um rótulo. Com a trava amarrada a ele, `homologacao` apontando para o endereço de
   produção abriria o ERP de produção ao acesso rápido.
3. Desligar a integração não pode reabrir a gestão de logins.

Como páginas, actions, abas, menu e mapa de rotas leem `user.permissions`, a máscara num ponto só cobre tudo. A trava é
por **sessão**, não por pessoa: quem entra com e-mail e senha (ou Microsoft) tem o que o perfil concede. Fora de
produção (`next dev` e testes) ela não vale, para o desenvolvimento local sem o Supabase Auth.

O que foi retirado fica em `CurrentUser.sessionLock` (`reason`: `acesso-rapido` ou `sessao-antiga`; `keys`) e serve só
para explicar: mensagem própria nas actions (`SESSION_LOCK_MESSAGE`), aviso de entrada no Meu Dia, aviso no lugar da aba
Módulos ERP, do painel do ERP em Integrações e no topo de Usuários. Os avisos citam só a metade que a pessoa perdeu
(`src/lib/session-lock-text.ts`). Proteção e explicação são separadas: o painel do ERP em Integrações (tela sem chave
do ERP) só recebe dados de clientes se quem pediu tem `operacao.clientes.erp.ver` (`getErpAdminSummary`), e o
`TabErp` confere a mesma chave antes de ler o ERP. Rotinas e webhooks não passam por sessão e não são afetados.

O que a trava **não** esconde (dados do INTEROS em telas sem chave do ERP):

- o catálogo de módulos importado do ERP, em Gestão de Produtos (nomes e situação de venda; nenhum dado de cliente);
- o que o INTEROS já registrou a partir do ERP na linha do tempo, nas tarefas e nas notificações do cliente — inclusive
  o antes e depois de cada alteração de módulos, o motivo, os limites atingidos e os pedidos de módulo.

Limites, que a trava não resolve sozinha:

- **O resto do INTEROS continua aberto** a qualquer visitante enquanto o acesso rápido estiver ligado (clientes,
  financeiro, contratos…). A trava cobre o ERP e a porta para fabricar logins; a proteção completa é desligar o
  acesso rápido.
- **Outras publicações com o mesmo banco**: uma publicação anterior a esta versão não tem a trava. A proteção de
  publicações da Vercel (Deployment Protection) precisa continuar ligada para todo endereço que não seja o domínio de
  produção, e não se publica de novo um commit anterior à trava (ver o roteiro em `docs/central-de-produtos.md` §20).
- **Senha conhecida de mais gente**: o login por senha vale o que a senha vale. Os logins do seed nasceram com a
  mesma senha; cada pessoa que opera o ERP precisa de uma senha só dela.
- **Link de senha**: o Supabase só pode redirecionar para endereços exatos do INTEROS (sem curinga), ou um link de
  redefinição poderia entregar a sessão a outro site (README › Supabase). E o endereço de e-mail que a Central de
  Atendimento recebe nunca pode ser o de um login (a Central segue aberta ao acesso rápido).
- **Microsoft**: o provedor só pode ser ligado restrito ao tenant da empresa (o Supabase pode associar uma conta
  Microsoft a um login existente pelo e-mail).

Duas peças em volta da trava fecham caminhos de borda:

- Entrar por um link de e-mail (claim `amr` do token com `recovery`, `invite`, `magiclink`…), ou com o pedido
  explícito da tela "definir nova senha" (`revokeOtherSessions`), encerra as sessões do INTEROS abertas antes
  (`src/server/auth/session-revocation.ts`, chamado por `src/app/api/auth/session/route.ts`). Como funciona:
  - a hora de toda sessão verificada (`iatMs` no cookie) é o instante em que a entrada **começou**, antes de perguntar
    ao Supabase se o token vale; o corte (`sessionsRevokedAt`) é em milissegundos, nunca volta para trás e tem novas
    tentativas. Na troca pelo e-mail, o corte é o início da própria entrada; o cookie novo tem a mesma hora e vale;
  - trocar a senha encerra no Supabase todas as outras sessões da pessoa, e o Supabase recusa o token de uma sessão
    encerrada (`/auth/v1/user`). Então quem sabia a senha antiga não entra de novo, e toda entrada dele conferida
    antes da troca tem hora anterior ao corte e cai — mesmo que fique entrando de novo, com ou sem o pedido de
    encerrar (sem janela no mesmo segundo);
  - o administrador (senha redefinida, papel trocado, login desativado) encerra primeiro as sessões no Supabase e só
    depois grava o corte (`src/server/auth/auth-admin.ts`), pelo mesmo motivo;
  - corte posterior ao início da entrada (as sessões foram encerradas enquanto ela acontecia, ou um corte no futuro):
    a entrada é recusada com 409 e aviso, em vez de emitir um cookie que já nasceria encerrado.
  Se o corte não for gravado, ninguém entra (503). Na tela de nova senha (`src/components/auth/session-client.ts`):
  - a sessão do link é aberta uma vez e reaproveitada nas tentativas seguintes (se o Supabase disser que ela acabou,
    a tela mostra "link inválido"); a senha é gravada uma vez (se a resposta da gravação se perdeu, "igual à atual" na
    nova tentativa com a MESMA senha prova que ela foi gravada; com outra, por exemplo a antiga, continua recusa);
  - gravada a senha, os campos travam e o botão vira "Entrar": refaz só a entrada (depois de um token recusado, renova
    o token antes). A sessão do link fica só naquela página, mantida em erro 5xx e em token recusado (401), e no
    computador o navegador pergunta antes de recarregar ou fechar;
  - **corte pendente**: gravada a senha, fica neste navegador, por 24 h, uma marca por pessoa, com o id dela no
    Supabase (`sub`, nunca o e-mail). Se a pessoa sair da página sem concluir (link "Voltar para o login", celular, aba
    recarregada), a próxima entrada DELA aqui — senha, Microsoft ou outro link — pede o corte e apaga a marca (um 409
    também a apaga: o corte já existe). A marca só pede para encerrar as sessões da própria pessoa: uma marca a mais
    não abre nada.
  Limites: entrando por outro aparelho (ou com o armazenamento do navegador bloqueado), o corte pendente não acontece —
  basta pedir outro link em "Esqueci minha senha" (ou um administrador redefinir a senha). E a hora da sessão e o corte
  vêm do relógio dos servidores da Vercel (sincronizados): a folga é o tempo de uma ida ao Supabase; para tirar até
  isso, as duas horas teriam de vir do relógio do banco (uma ida a mais por entrada).
- A edição de usuário grava sobre o documento atual, sob trava de linha, e recusa se papel ou situação mudaram desde a
  leitura em que as chaves foram conferidas (`src/server/admin/user-store.ts`). Sem isso, a sessão travada — que
  mantém a chave de editar cadastro — poderia, repetindo edições "sem mudança", desfazer uma desativação ou troca de
  papel. Quem não vê o salário não o grava (vale o do documento atual).

Testes: `tests/auth/session-lock.test.ts` (regra, caminho real do clique ao cookie, toda action do ERP recusada, toda
chave que guarda função de `src/server/erp` na lista, corte das sessões pelo link de e-mail, hora da sessão no início
da entrada e recusa 409), `tests/auth/session-cookie.test.ts`, `tests/auth/session-client.test.ts` e
`tests/auth/supabase-identity.test.ts` (nova senha com nova tentativa, 401 tentável, método de entrada do token),
`tests/auth/auth-admin.test.ts` (Supabase primeiro, corte depois), `tests/admin/update-user.test.ts` (edição de usuário
pela sessão travada), `tests/erp/admin-view.test.ts` e `tests/erp/tab-erp.test.ts` (dados do ERP só com a chave) e, no
banco, `tests/auth/session-revocation.dbtest.ts`, `tests/admin/user-store.dbtest.ts` e `tests/docdb/docdb.dbtest.ts`.

### Administração de acessos (`/admin/usuarios`)
- Abas `?aba=usuarios|perfis|modulos`. **Perfis e acessos**: árvore Módulo › Tela › Seção › Ação com Padrão/Permitir/Negar
  por nó, badge "Ajustado", escopo por tela, busca, "Só ajustados", restaurar padrão, motivo e últimas alterações.
  **Módulos da empresa**: liga/desliga com aviso de quantos usuários perdem acesso (Início e Administração travados).
  Drawer do usuário: **Exceções de acesso** (motivo obrigatório; bloqueada para o próprio usuário), **Acesso efetivo**
  (origem de cada decisão) e **Histórico de acesso**. As abas aparecem para quem tem a seção `.ver` e ficam somente
  leitura sem `admin.acessos.gerir` (padrão: só admin).
- **Exceções do usuário, dois modos** (`permission_profiles/user_<uid>.restricted`):
  - «Papel + exceções» (padrão): a pessoa recebe tudo o que o papel libera; Permitir/Negar ajustam itens.
  - «Só o que eu marcar» (`restricted: true`): tudo começa bloqueado (origem `restrito`). Permitir num item libera o
    caminho até ele (origem `caminho`) e, dentro dele, o que o papel dá; tela aberta por mais de um módulo fica dentro
    de qualquer um deles. O módulo Início segue sempre o papel. O caminho entra na anti-escalada (I6).
  - Cada nó do editor diz de onde vem a decisão ("Liberado pelo papel Gestor", "caminho até um item que você
    marcou", "Bloqueado: não marcado"). Antes de salvar, `previewUserPermissionOverrides` devolve a prévia exata
    (telas por módulo e quanto vem do papel sem marcação) e a interface pede confirmação.
- Leituras em `src/server/admin/access.ts`; helpers puros (árvore, validação, diff "de → para") em
  `src/server/auth/access-admin.ts`; actions `savePermissionProfile`, `saveUserPermissionOverrides`,
  `previewUserPermissionOverrides`, `saveActiveModules` em `src/server/admin/actions.ts` (só chaves do catálogo com valor booleano e escopos permitidos;
  `__proto__` recusado). `saveActiveModules` grava `inactiveModules` e `activeModules` (compatibilidade).

### Invariantes (A9 — `src/server/auth/invariants.ts`, puro)
Avaliados no **estado resultante** de criar/editar/ativar/excluir usuário e de salvar perfil, exceção e módulos:
- **I1** sempre existe ≥ 1 usuário ativo com `admin.acessos.gerir` + `admin.usuarios.editar` efetivas (só acusa quando
  a mudança quebra a condição);
- **I2** ninguém edita as próprias exceções, perde por perfil/módulo/cadastro uma chave protegida que tinha, se
  desativa/exclui ou muda o próprio papel — exceto a troca do próprio papel **confirmada** na tela
  (`confirmSelfRoleChange` → `selfRoleConfirmed`; ex.: o administrador passa a gestor): vale só com OUTRO administrador
  ativo depois da troca (I1 sem contar quem troca), nunca dá chave nem escopo que a pessoa não tinha (I6) e encerra a
  sessão de quem trocou (as chaves protegidas perdidas são justamente o efeito pedido);
- **I3** o perfil `admin` não aceita negar chaves protegidas;
- **I4** `inicio` e `admin` sempre ativos; `inicio.acessar`/`inicio.meu-dia.ver` nunca negados (evita laço de redirect);
- **I5** não se exclui quem é gestor de departamento;
- **I6** anti-escalada: só quem tem `admin.acessos.gerir` edita perfis/exceções/módulos; o ator só concede chaves e
  escopos que ele próprio tem; atribuir/retirar o papel `admin` exige `admin.acessos.gerir`.
Violação → `BusinessError` com mensagem amigável + evento `permissions.blocked`. Sem bypass hardcoded.

### Auditoria
`permissions.updated` (perfil, exceção ou módulos; `payload.changes` por chave com rótulos de negócio — "Contas a
Pagar › Visualizar: Padrão (permitido) → Negado" —, ator, alvo, motivo), `permissions.blocked`, `user.updated` (com o
que mudou; salário ocultado), `user.deleted`, `department.updated`. Histórico no drawer e na aba Perfis.

### Como adicionar tela ou ação
1. Declare no arquivo do módulo em `src/domain/permissions/` — chave estável em pt-kebab, rótulo de negócio, regra
   padrão (= quem deve ver/fazer hoje), `routes` da página, `guards` da action (`arquivo#função`, com `?condição`
   quando a chave depende do argumento), `nav` se tiver item de menu, `scope` se a tela lista registros com dono.
2. Página: `const user = await requireScreen("<m>.<tela>")` (seção: a chave da seção) — antes de ler qualquer dado;
   `generateMetadata` de detalhe confere acesso antes de ler.
3. Server action: `const user = await requirePermission("<chave>")` como primeira linha dentro do `try`, `catch` com
   `failAction`; registro por id → confira o escopo (`canSeeRecord`/`assert*Access` do módulo).
4. API: `requireApiPermission("<chave>")` (ou token de webhook/cron, listado em `scripts/check-access/analyze.ts`).
5. Interface: esconda botões com capacidades calculadas no servidor (props/contexto), nunca decida no cliente.
6. Rode `npm test` (integridade do catálogo, cobertura, equivalência, precedência, invariantes) e
   `npm run check:access` (estrito: sai 1 com qualquer pendência).
7. Tela ou ação do Portal do Contador: declare em `src/domain/permissions/contador.ts` (com `submodule`, `portalNav`
   e, em toda ação, `mutation`), use as guardas do parceiro e leia dados só por `src/server/accountant-portal/`
   (seção "Portal do Contador").

### Verificador de cobertura (A15/A21 — `npm run check:access`)
Estrito por padrão (sai 1 com pendência; `-- --report` só lista; `-- --json`). Confere: toda `page.tsx` chama
`requireScreen` da tela dona da rota (exceto as públicas isentas); toda função exportada de arquivo `"use server"` tem
dono no catálogo e chama `requirePermission` com a chave dona (ou `checkedIn`); todo `route.ts` tem
`requireApiPermission` ou isenção justificada (webhook/cron com token); chaves literais usadas no código existem no
catálogo; toda rota de tela tem página; todo guard aponta para função existente. Portal do Contador: página do grupo
`(contador)` só em `/portal-contador` (e vice-versa), com `requirePortalScreen` (a isenta, com `requirePartner`); layout
do grupo com `requirePartner`; função/API com dono no portal com `requirePortalPermission`/`requirePortalApiPermission`;
e nenhuma chave do público errado em guarda nenhuma (categoria "audiência trocada"). App do cliente do escritório: não
tem catálogo (quem usa não tem função nem permissão a configurar); página do grupo `(cliente)` só em `/app`, com
`requireAppPage`; rota do grupo com `requireAppRequest`; função de `src/server/client-app` com `requireAppAction`.

### Testes
`npm test` (vitest, puros): catálogo, DSL, precedência, módulos (`inactiveModules`), invariantes, T0 de equivalência,
escopo contra os resolvedores antigos, navegação, erros, verificador, um arquivo `guards-<módulo>.test.ts` por
módulo e `script-imports.test.ts` (serviços usados pelo seed/scripts não podem alcançar `next/navigation`). `npm run test:db` (docdb, transações concorrentes e authAdmin num Postgres real; CI sobe o serviço). E2E `77-acessos.mjs` (T1–T10) na pasta de e2e.

## Auditoria via eventos (D16 + D29, etapa 6B)
- Não há coleção de auditoria: cada mudança relevante emite evento com `actorId`, `occurredAt` e
  `payload.changes {campo: {from, to}}` + `payload.reason` (`auditChanges`/`describeChanges` em `src/server/audit.ts`).
  Valores de pessoas vão pelo NOME (responsáveis, gestor); salário só "valor anterior → novo valor" (nunca o número).
- **Cobertura** (inventário em `scratchpad/circuito/auditoria-inventario.md`): itens e condições do contrato e
  signatários (`contract.updated` SEMPRE, também na revisão que gera versão — `versioned`/`version` no payload), envio
  para assinatura, assinatura manual, liberação (`financial.released`), status derivado após baixa/estorno
  (`contract.updated` kind `status_derivado`, fora da timeline do cliente), dados de faturamento (`client.updated`,
  "— → valor"), pendência (`payment.pending`) e resolução (`contract.pendency_resolved`, novo), cancelamento de
  cobrança (`billing.cancelled` + `Billing.cancelledAt/cancelledBy/cancelReason`, também gravados nos cancelamentos em
  lote do contrato e do aditivo), baixa/estorno, cancelamento de contrato, aditivos/renovação, comissões, regras,
  títulos, fornecedores, `settings.updated` (inclusive os writers próprios `saveGoLiveSettings`, índices da Saúde da
  operação/Desempenho e regras de SLA — kind `sla_rule`), produtos (`product.updated`: preços, comissão, ativo),
  automações (`automation.rule_updated`), metas (`goal.*`), regra de bônus (contra a versão ativa), cadastro do cliente,
  transferência de oportunidade, acessos e usuários/departamentos. Escritas em `settings` que só gravam marcador de
  varredura ou o PADRÃO na primeira leitura não são auditadas (não são decisão de pessoa).
- **Payload imutável**: nada reescreve `payload` depois da gravação. Metadados de execução ficam em `meta`
  (`DomainEventMeta`: `handlerErrors`, `automation { ruleId, depth }` gravado NA CRIAÇÃO a partir do escopo
  `src/server/automations/scope.ts`, `support { postGoLive… }`), escritos por `writeEventMeta` (merge em `meta.*`).
  Leitor da cadeia de automação aceita o formato antigo `payload.__automation`. `handlerErrors` no topo é legado.
- **Formatação** (`src/domain/audit-format.ts`, puro): `CHANGE_FIELD_LABELS` (fallback = nome do campo; o evento pode
  trazer `payload.labels`), `formatChangeValue` (situações, datas, booleanos, quantias, listas de pessoas),
  `changeLines`/`summarizeChanges`, `redactChanges` (A13: sem "Visualizar valores" as quantias saem do objeto ANTES de
  ir à tela; sensíveis como salário sempre mascarados) e `eventChanges` (lê também o formato antigo `payload.from/to`
  de `*.status_changed`/`*.stage_changed`).
- **Timeline**: `emitEvent` copia `changes` e `reason` para `timeline_events`; `Timeline` mostra "Ver alterações (N)"
  colapsável (`ChangeList`) com "campo: antes → depois" e o motivo. Cliente 360 e Implantação redigem quantias pela
  permissão do usuário. Eventos anteriores à etapa só mostram alterações no histórico do contrato e no relatório.
- **Histórico do contrato** (`getContract`): lido de `events` do cliente com `belongsToContractHistory` — entra o
  evento com `payload.contractId` = este contrato ou cujo `entityId` é o contrato/uma cobrança/aditivo/projeto/oportunidade
  dele; `payload.contractId` de OUTRO contrato nunca entra; comissões/títulos/indicadores ficam fora (tela própria).
- **Relatório "Auditoria"** (`REPORT_KEYS`, `buildAudit` em `src/server/reports/build.ts`): eventos do período com
  alterações ou motivo; filtros período (dia), usuário (quem fez), tipo de entidade, tipo de evento e texto (sem
  acento); colunas quando, quem, evento, entidade, título, alterações (resumo "campo: de → para") e motivo; CSV/XLSX/PDF
  pela rota existente (PDF troca "→" por "->", fonte padrão). Acesso: seção `gestao.relatorios.auditoria.ver` e
  exportação `gestao.relatorios.auditoria.exportar` (padrão diretoria e administrador; ajustável por perfil/exceção);
  escopo da tela Relatórios aplicado pelo ator; quantias só com "Visualizar valores". Sem hash chain.

## Portal do Cliente (D31, etapa 6B, `src/server/portal/*`, `src/app/portal/[token]`)
- **Modelo**: coleção `portal_links` (regra `if false`, coberta em `scripts/test-rules.ts`). Id = **sha256 do token** em
  hex (64); o token são 32 bytes aleatórios (`randomBytes`) em base64url (43 caracteres), devolvido **uma vez** por
  `createPortalLink` e **nunca gravado em claro**; `portal_links` só tem o hash. Exceção (30/12/2026, pedido do titular):
  a mensagem que levou o link guarda o texto enviado cifrado (`communications.sealedBody`, `vault.ts`; ver "Chat" em
  Central de Atendimento). Campos: `clientId`, `contractId?` (de onde foi
  gerado; o portal mostra o CLIENTE inteiro), `label?`, `origin` ("manual" | "mensagem"), `communicationId?`,
  `expiresAt`, `revokedAt/revokedBy/revokeReason?`, `createdBy/createdByName`, `lastAccessAt?`, `accessCount`,
  `lastAccessEventDay?`. Regras puras em `src/domain/portal.ts` (formato, validade 1–365 dias — padrão 90 na tela,
  30 nas mensagens —, estado ativo/revogado/expirado, 1 evento de acesso por dia, `{linkPortal}`, máscara);
  token/hash em `src/server/portal/token.ts`.
- **Página pública** `src/app/portal/[token]/page.tsx`: fora de `(app)` (modelo `/csat`), `/portal` em `PUBLIC_PATHS`
  do proxy, `dynamic = "force-dynamic"`, metadata `robots: noindex/nofollow` e `referrer: no-referrer`; `next.config.ts`
  envia `Cache-Control: no-store, max-age=0`, `X-Robots-Tag: noindex, nofollow, noarchive` e `Referrer-Policy:
  no-referrer` em `/portal/:path*` (conferido com `next build && next start`: `Cache-Control: no-store, max-age=0`; só o
  `next dev` força `no-cache, must-revalidate` em toda página). Isenção
  justificada no catálogo (`EXEMPTIONS`). Fluxo (`loadPortalForToken`): formato → hash → transação que confere o link
  (existe, da organização, não revogado, não expirado) e grava SÓ `lastAccessAt`, `accessCount` e, no 1º acesso do dia
  (São Paulo), `lastAccessEventDay` + evento `portal.accessed` (ator "Cliente (portal)"). Inexistente, revogado,
  expirado, malformado ou falha técnica → a MESMA resposta "Link inválido ou expirado" (200, sem dados).
- **Conteúdo** (`buildPortalContent`, puro, `src/server/portal/content.ts`): contratos do cliente não cancelados, não
  vencidos e com documento gerado (ou liberados) — Resumo do contratado com `rows="client"` (sem venda, vendedor,
  situação financeira interna, contato, observações) — o documento do contrato assinado **não** vai ao portal
  (decisão do titular, 29/12/2026: nem o botão «Ver contrato assinado», nem o texto na página); cobranças não canceladas (em aberto/vencidas todas; pagas, as 12 mais recentes) com
  tipo, parcela, competência, valor, vencimento, situação (aberta vencida = vencida, sem gravar) e pago em; linha
  digitável/PDF/link de pagamento/PIX **só quando existem** na cobrança. Nenhum id interno sai (chaves posicionais
  `c1`/`b1`). Sem boleto: botão "Solicitar 2ª via pelo WhatsApp" (wa.me do setting opcional
  `cobranca_canais.whatsappCobranca`); sem número configurado, só um texto (nenhum botão sem ação). Se o banco baixou o
  boleto da cobrança (Bradesco 2b-2d-3, `writtenOffBoleto`), `boletoWrittenOff` leva a explicação ("O prazo para pagar
  … terminou em dd/mm/aaaa" quando a data-limite já tinha passado na baixa; senão, "foi cancelado no banco"). A página só lê com
  `list/getById` (não usa `listBillingsSwept`, que grava vencidas).
- **PDF do boleto emitido pelo INTEROS (Bradesco 2b-2d-2a)**: a cobrança em aberto/vencida com `hasPrintableBoleto` e
  sem PDF anexado leva `boletoRef` = nosso número (11 dígitos, impresso no boleto — não é id interno) e a página mostra
  «Abrir boleto (PDF)» para `portalBoletoPath(token, nossoNumero)` = `/portal/[token]/boleto/[nossoNumero]`. A rota
  (`portalBoletoPdf`): formato do token e do nosso número → link usável (sem registrar acesso) → cliente existe → a
  cobrança do cliente com aquele nosso número e boleto imprimível → `billingBoletoPdf` (import dinâmico: pdfkit fora da
  página). Inválido → 404 genérico; o link vale e o boleto não (pago, cancelado, substituído, a conferir, baixado pelo
  banco, de outro cliente) → 303 para a página do portal; PDF que não sai (contrato de cobrança incompleto, conferência, nosso número
  repetido) → 503 com aviso ao cliente e o motivo só em `console.error`, sem o token. O nosso número (e não a chave
  posicional `b1`, que muda quando outra cobrança é paga) deixa o link estável para as mensagens (2b-2d-2b). Isenção
  justificada no catálogo (`EXEMPTIONS`).
- **Ações internas** (`src/server/portal/actions.ts`): `createPortalLinkAction` e `sendPortalLinkAction`
  (`financeiro.contratos.portal.gerar`), `revokePortalLinkAction` (`financeiro.contratos.portal.revogar`); escopo:
  contrato informado → `assertContractAccess`; senão `assertClientContractsAccess` (o cliente precisa de ao menos um
  contrato visível na tela Contratos). Seção `financeiro.contratos.portal.ver` (card) — as três com a regra de quem
  opera o Financeiro (= `financeiro.contratos.editar`), ajustáveis por perfil/exceção. Card `PortalLinksCard` na página
  do contrato e na aba Financeiro do Cliente 360: gerar (validade/rótulo; link exibido uma vez com Copiar/Abrir/Enviar
  por WhatsApp ou e-mail via `sendOrRecord`, templateKey `portal_link`, entidade `portal_link`) e lista dos ativos
  (rótulo, origem, criado por/em, expira, último acesso, nº de acessos) com "Revogar" (confirmação + motivo opcional).
- **`{linkPortal}` nas mensagens — decisão**: como o token só existe na criação e `portal_links` não o guarda,
  NÃO há "link ativo mais recente" reaproveitável. Cada envio cujo texto contém `{linkPortal}` gera um link NOVO
  (`createMessagePortalLink`: origem "mensagem", **30 dias**, rótulo "Cobrança · Mensalidade 3" / "Régua · 7 dias antes
  · …", `communicationId` da comunicação que o levou), listado na ficha com a origem e revogável. Motivos: o token nunca
  persiste; cada link tem dono/rastro próprio (qual mensagem o levou) e validade curta; revogar um não derruba os
  outros. Regras: `renderBillingTemplate` preserva o marcador (ou remove, com `linkPortal: ""` — tarefa/notificação da
  régua, que não chegam ao cliente); `sendBillingMessage` só cria o link se algum canal pode entregar (conectado, ou
  envio manual pela tela; régua sem canal conectado → sem link) e, na cobrança manual, só com
  `financeiro.contratos.portal.gerar` (`checkedIn` em `sendBillingMessageAction`); falha ao gerar → a mensagem segue
  sem o link (como antes); nenhum canal entregou → o link é revogado pelo sistema. Comunicação (`recordText` em
  `sendOrRecord`), evento e tarefa gravam o texto com o link **mascarado** (`redactPortalUrl`); o wa.me/mailto com o
  link real só volta à tela que enviou. verify.ts (v) acusa token em claro em qualquer texto gravado.
- **`{linkBoleto}` do boleto emitido pelo INTEROS (Bradesco 2b-2d-2b)**: o PDF do boleto no portal
  (`portalBoletoUrl(<link do portal>, nosso número)` = `/portal/<token>/boleto/<nosso número>`), do MESMO link novo do
  `{linkPortal}` (um link por envio; rótulo "Boleto · Mensalidade 3" no «Enviar boleto»). Regras: `generatedBoletoRef`
  = `hasPrintableBoleto` sem PDF anexado ao boleto (o anexado vence; senão o link de pagamento); `boletoLines(…, {
  linkMarker })` põe o marcador numa linha do texto padrão do «Enviar boleto»/«2ª via» (a tela troca para o fluxo do
  link gerado no servidor, como no `{linkPortal}`); `renderBillingTemplate` o preserva para o envio (ou some, com
  `linkBoleto: ""` — tarefa/notificação da régua); o modelo do WhatsApp com a variável `linkBoleto` recebe o link; o
  mesmo `checkedIn` de `financeiro.contratos.portal.gerar` decide se o link é gerado. Marcador sozinho numa linha é
  trocado sem deixar linha em branco (`fillBoletoLink`/`fillPortalLink`). O registro mascara o link do boleto com
  marcador próprio, antes do link do portal (`redactPortalUrl`).
- **URL absoluta**: `NEXT_PUBLIC_APP_URL` (configure em produção) → `VERCEL_PROJECT_PRODUCTION_URL` → cabeçalhos da
  requisição (ação, página, cron). Fora de requisição e sem env, nenhum link de mensagem é gerado.
- **Eventos**: `portal.link_created` (`changes` status → ativo e validade), `portal.link_revoked` (`changes` ativo →
  revogado + `reason`), `portal.accessed` (1×/dia por link, `changes.lastAccessAt`) — rótulos, ícones, timeline do
  cliente e relatório de Auditoria (entidade "Link do portal do cliente").
- **Rate limit**: fica na infraestrutura (Vercel Firewall/WAF para `/portal/*`); o token de 256 bits torna adivinhação
  inviável e cada acesso válido é contado.

## Portal do Contador (público parceiro, `src/app/(contador)`, `src/server/auth/partner-session.ts`, `src/server/accountant-portal/*`)
Desenho, decisões e plano em `docs/portal-contador/` (`03-especificacao.md`). Fundação implementada (partes 1 e 2: o
que segue abaixo); cada submódulo entra num PR próprio, na ordem de D13.
- **Público próprio (desenho B)**: a pessoa do portal fica em `partner_users` (id `pu_…`, que é também o `interos_uid`
  do login no Supabase Auth), nunca em `users`. Vínculo pessoa ↔ escritório em `partner_memberships` (id
  `<officeId>__<partnerUserId>`, função fixa `responsavel | operador | consulta` — D-A2 —, situação e `extras`, o que o
  responsável libera àquela pessoa, regra `{ partnerExtra }` no catálogo), escritório em
  `partner_offices` (situação, submódulos contratados), carteira em `partner_client_links` (id `<officeId>__<clientId>`,
  categorias autorizadas). Tipos e regras puras em `src/domain/partners/*`; migration
  `20261201000000_portal_contador.sql`.
- **Sessão** (`partner-session-token.ts`, puro): cookie `interos_partner_session`, HMAC com rótulo próprio
  (`interos-partner-session-v1`: um cookie nunca vale pelo outro público), payload `{ uid, oid, iat, iatMs, exp, via }`,
  14 dias; em produção só `via: "auth"` (o acesso rápido nunca abre o portal). Emitir o cookie de um público apaga o do
  outro. `getCurrentPartner` lê pessoa, vínculo e escritório num `getAll` a cada requisição e confere pessoa ativa,
  cookie posterior a `sessionsRevokedAt`, vínculo ativo no escritório do cookie, escritório ativo e documentos da
  organização; falha de leitura lança (nunca libera, ao contrário do modo degradado interno).
- **Entrada**: a mesma `/api/auth/session`. Identidade `pu_…` fora de `users` → pessoa ativa, ao menos um vínculo ativo
  em escritório ativo (o último usado, se ainda vale; senão o primeiro por nome), o mesmo corte de sessões da equipe
  interna (em `partner_users`) e cookie próprio. O destino é decidido no servidor (`safeNextFor`,
  `src/domain/partners/redirects.ts`): parceiro só `/portal-contador…`, interno nunca o portal; a resposta traz
  `redirectTo` e o login, o retorno do OAuth e a tela de nova senha só seguem esse valor.
- **Proxy**: `/portal-contador` só com o cookie do parceiro (sem ele, login com `next`); o parceiro numa rota interna
  volta ao portal; `/login?sessao=expirada` apaga os dois cookies. `/portal` (Portal do Cliente) segue público.
- **Autorização**: módulo `contador` no catálogo (`src/domain/permissions/contador.ts`, `deactivatable: false`): telas
  com `submodule` e `portalNav`, regras só com `"all"`, `{ partnerRole }` e `{ partnerExtra }`, toda ação com `mutation`. No resolvedor,
  antes de qualquer regra: passo de público (nó do outro público = negado, origem `publico`: nem o admin interno tem
  chave `contador.*`, nem o parceiro chave interna); submódulo desligado (origem `submodulo-inativo`); função consulta
  em ação que grava (origem `funcao`). Perfil e exceção não se aplicam ao parceiro, e a administração de acessos interna
  só trata `INTERNAL_MODULES`/`INTERNAL_PERMISSION_NODES` (recusa ajuste de chave do portal).
- **Guardas**: páginas `requirePortalScreen` (negado → `/portal-contador?erro=sem-permissao`; a Visão geral nunca é
  negada a um vínculo ativo, então não há laço), Server Actions `requirePortalPermission(chave, { officeId })` (recusa
  quando o escritório ativo mudou em outra aba), APIs `requirePortalApiPermission` (401/403 em JSON). As guardas
  internas leem só `interos_session` e `users`: para elas a pessoa do portal não está autenticada, por construção.
- **Dados**: só por `src/server/accountant-portal/scope.ts` (`PortalScope` montado no servidor a partir da sessão;
  `listOwn` filtra pelo escritório na consulta e de novo no resultado; `getOwn` de outro escritório devolve null, "não
  encontrado"). O ESLint (`eslint.config.mjs`) prende a fronteira: telas, componentes e APIs do portal só importam do
  servidor `@/server/accountant-portal/*` e `@/server/auth/partner-session`, e de componentes só `ui/`, `auth/`,
  `portal-contador/` e o contêiner de página; na camada de dados, só `scope.ts` importa `db`/`docdb`.
- **Submódulos** (`src/domain/partners/submodules.ts`): registro único com dependências; `effectiveSubmodules` liga
  sempre a base (`escritorio`) e derruba quem depende de submódulo desligado; lista ausente ou inválida = só a base.
  Desligar esconde do menu e nega tela, ação e API, sem apagar registro.
- **Interface**: shell próprio (`src/components/portal-contador/portal-shell.tsx`): menu por grupos derivado do
  catálogo, gaveta no celular, sem busca, notificações, chat ou telefonia internos; 404, erro e carregamento do portal;
  `robots: noindex`.
- **Administração › Parceiros** (`/admin/parceiros` e a ficha `/admin/parceiros/[id]`, tela `admin.parceiros`, só
  administrador por padrão): cadastro (CNPJ válido e único; nasce em implantação com os submódulos padrão), situação
  (ativar exige responsável — P1; suspender e encerrar pedem motivo e derrubam o acesso na hora), submódulos (com as
  dependências), equipe, carteira e histórico. Regras em `src/server/partners/service.ts` (um só lugar para a
  administração e para a tela Equipe do portal; toda mudança de equipe trava o escritório na transação); ações em
  `src/server/partners/admin-actions.ts`; leituras em `src/server/partners/admin-queries.ts`.
- **Convite e aceite**: a pessoa é uma só em todos os escritórios (e-mail único entre as pessoas do portal; nunca o
  e-mail de um usuário interno). O convite cria o login no Supabase Auth sem senha (`interos_uid = pu_…`), grava o
  vínculo como convidado e manda a mensagem por `sendOrRecord` (sem e-mail configurado, o `mailto` pronto volta para
  quem convidou) com o caminho de `/ativar-conta` — nenhum segredo no link. A primeira entrada (e a troca de escritório)
  aceita o convite: vínculo convidado → ativo, evento `partner.user_activated`. Desligar a pessoa do último escritório
  desativa a pessoa e o login (sessões encerradas em `partner_users`); convidar de novo religa.
- **Senha sem e-mail** (`src/domain/partners/password.ts`): na ficha do escritório, "Definir senha" (chave
  `admin.parceiros.equipe.senha`, travada no acesso rápido) grava uma senha provisória no login e encerra as sessões da
  pessoa (`authAdmin.updateUser`: Supabase e corte do INTEROS) e SÓ DEPOIS liga `partner_users.mustChangePassword` com
  `passwordSetAt` — na ordem inversa, uma sessão antiga ainda viva usaria o caminho do primeiro acesso. A janela mostra
  a mensagem pronta (endereço configurado, e-mail e senha) para mandar por WhatsApp, avisa quando o escritório ainda não
  está ativo e quando a provisória foi digitada à mão (a pessoa pode seguir com ela; melhor a sorteada) e, ao convidar
  pela administração, abre sozinha só para login novo (`createdPerson`; quem já tem login em outro escritório não tem a
  senha trocada sem querer). Com a marca ligada, `requirePortalScreen` manda toda página para
  `/portal-contador/criar-senha` (isenta, sem dados) antes de ler qualquer dado, o layout mostra só "Sua senha de
  acesso", `requirePortalPermission` recusa tudo menos `contador.perfil.senha` e `requirePortalApiPermission` recusa
  tudo. `savePortalPasswordAction` grava a senha da própria pessoa: no primeiro acesso, só com sessão aberta depois de
  `passwordSetAt` (repetir a provisória vale como seguir com ela); depois, em Perfil e segurança, com a senha atual. A
  conferência é no próprio Supabase Auth (`checkPassword`, grant password no servidor; só "credenciais inválidas" conta
  como senha errada; a senha não vai para log nem para eventos). Gravar encerra todas as sessões da pessoa e reemite o
  cookie deste navegador para ela seguir. Entrar pela tela de nova senha do link de e-mail ("Ativar minha conta",
  "Esqueci minha senha") desliga a troca obrigatória. "Continuar com a senha atual" (`keepPortalPasswordAction`, mesma
  chave e mesma conferência de sessão) desliga a troca obrigatória sem mexer na senha nem nas sessões: a pessoa fica com
  a provisória (quem a definiu continua sabendo; dá para trocar em Perfil e segurança). Eventos `partner.password_set`,
  `partner.password_changed` e `partner.password_kept` no histórico do escritório. Limite conhecido: a conferência da
  senha atual usa o limite por IP do Supabase Auth (o do servidor).
- **Equipe** (`/portal-contador/equipe`): todos veem quem tem acesso (nome, e-mail, função, situação e as datas do
  vínculo — nunca a atividade da pessoa em outros escritórios); só o responsável convida, muda a função, reenvia o
  convite e desliga (D-A1), sempre no escritório da sessão, com no máximo `PORTAL_INVITES_PER_DAY` (20) convites e
  reenvios por dia pelo portal (o e-mail sai em nome da Intercert); a própria linha não tem ações (P2). O componente
  `TeamManager` (`src/components/portal-contador/team-manager.tsx`) é o mesmo na ficha da administração, com as ações
  de cada lado passadas por props.
- **Seletor de escritório**: aparece no cabeçalho com mais de um escritório (vínculos ativos ou convidados em
  escritórios ativos). `switchOfficeAction` reemite o cookie para o escolhido com a mesma hora de sessão e o mesmo
  "lembrar meu acesso" (a troca não renova a sessão), grava o último escritório e o evento `partner.office_switched`;
  a página recarrega inteira.
- **Meus clientes** (`/portal-contador/meus-clientes`, tela `contador.meus-clientes`, submódulo próprio;
  `docs/portal-contador/05-modulos-de-trabalho.md`, 8.1): base do escritório em `partner_office_clients` (id
  `<escritório>__<documento>`), separada de `clients` e do funil. Regras puras em `src/domain/partners/office-clients.ts`
  (as mesmas na revisão do navegador e na gravação), serviço em `src/server/partners/office-clients.ts`, leitura da
  planilha em `office-clients-sheet.ts`. "Indicar" cria o pedido de cadastro de sempre. O evento
  `partner.office_clients_changed` leva só autor e quantidade. CNPJ alfanumérico: `isValidCnpjAny`. Etiquetas e o
  responsável por departamento (`tags`, `owners`) mudam em lote por `changeClientGroup` (só a diferença, na transação).
- **TaskInter** (`/portal-contador/tarefas` e `/tarefas/rotinas`, tela `contador.tarefas`, submódulo `tarefas`, desligado
  por padrão, sobre Meus clientes; `05-modulos-de-trabalho.md`, 8.2): rotinas em `partner_routines` e tarefas em
  `partner_tasks` (id `<rotina>__<documento>__<competência>`). Regras puras em `src/domain/partners/office-tasks.ts`: o
  planejador `planTasks` compara o que as rotinas pedem com o que existe e nunca toca no que alguém mexeu; `changeTask`
  aplica cada mudança. Dias úteis em `bank-calendar.ts` e rotinas prontas em `routine-starters.ts`. Serviço em
  `src/server/partners/tasks.ts`: gerar trava o documento do escritório e as tarefas da janela (FOR UPDATE), em lotes de
  5.000; o que foi adiado para fora da janela é procurado pela competência antes de criar. Roda ao salvar rotina, depois
  da resposta (`after`) ao mudar cliente, e na varredura diária `tarefas_escritorios` (com o aviso do dia, um por pessoa).
  Como a varredura roda fora do Next, `partners/tasks.ts` não pode depender de `next/navigation` (`script-imports.test.ts`).
- **Relatórios por e-mail** (`/portal-contador/relatorios`, tela `contador.relatorios`, na base do portal;
  `05-modulos-de-trabalho.md`, 8.3): assinaturas em `partner_report_subscriptions` (id `<escritório>__<pessoa>__<relatório>`),
  com data e resultado dos últimos envios, nunca o conteúdo. Regras puras em `src/domain/partners/office-reports.ts`
  (quando sai e `buildReport`, que monta o que cada pessoa lê), dados em `src/server/accountant-portal/reports.ts` (as
  leituras das telas, para os números não divergirem), HTML e texto em `src/server/partners/report-email.ts` e o envio em
  `src/server/partners/reports.ts`: a varredura `relatorios_escritorios` reserva o envio na transação antes de chamar o
  provedor (`sendEmails`, em lote). Não passa pela Central: o relatório traz clientes do escritório. As varreduras do
  portal percorrem os escritórios por `eachOffice` (três por vez, até o prazo, sem que a falha de um pare os outros).
- **DriveInter** (`/portal-contador/documentos`, tela `contador.documentos`, submódulo `documentos`, desligado por
  padrão, sobre Meus clientes; `05-modulos-de-trabalho.md`, 8.4): um documento por arquivo em `partner_files` (cliente,
  pasta e mês; a "pasta" é um rótulo, não uma árvore) e o espaço e as pastas do escritório em `partner_drives`, que é a
  trava de tudo o que muda espaço, pastas ou nomes. Regras puras em `src/domain/partners/office-drive.ts` (inclusive
  `placeGuesser`, que lê cliente, pasta e mês no nome do arquivo). O conteúdo sobe em partes (limite de 4,5 MB por pedido
  na Vercel) e desce em stream, por `src/server/partners/drive.ts` e `drive-content.ts`; cada arquivo diz onde está:
  `objetos` (`src/server/files/object-storage.ts`, protocolo S3 assinado sem SDK, variáveis `FILES_S3_*`) ou `banco`
  (`partner_file_parts`, espaço de teste). Ligar o armazenamento não move os antigos. A rede fica fora das transações, e a
  conclusão relê tudo e confere o SHA-256. Só o servidor fala com o armazenamento; o .zip é montado enquanto desce
  (`src/server/files/zip.ts`). Links para o cliente em `partner_shares` (id = SHA-256 do token), na página pública
  `/compartilhado/[token]`. Varredura diária `documentos_escritorios`. Anexos do TaskInter: `taskId` no arquivo.
- **AppInter, lado do escritório** (`/portal-contador/app`, tela `contador.app`, submódulo `app-cliente`, desligado por
  padrão, sobre o DriveInter; `05-modulos-de-trabalho.md`, 8.5): pedidos, documentos no app, solicitações, quem usa e
  ajustes. Leituras em `src/server/accountant-portal/client-app*.ts`; gravações em `src/server/partners/client-app*.ts`,
  os mesmos serviços do app do cliente. O app em si é outro público: ver "App do cliente do escritório".
- **Financeiro do escritório** (`/portal-contador/financeiro`, `/honorarios`, `/resultado` e `/ajustes`, tela
  `contador.financeiro`, submódulo `financeiro-escritorio`, desligado por padrão; `05-modulos-de-trabalho.md`, 8.6): nada a
  ver com as finanças da Intercert. Lançamentos em `partner_finance_entries`, repetições e honorários em
  `partner_finance_rules` (honorário: `hon__<cliente>`), ajustes em `partner_finance_settings` e links de cobrança em
  `partner_finance_links` (id = SHA-256 do token). Regras puras em `src/domain/partners/office-finance.ts` (o planejador
  `planEntries` e `changeEntry`, que aplica cada mudança), `office-fees.ts` e `office-charges.ts` (Pix, o que o cliente vê e
  a mensagem). Serviço em `src/server/partners/finance.ts`: **toda mudança passa por `inFinance`, que trava o documento de
  ajustes do escritório**; é uma por vez em cada um, e repetir não duplica. O lançamento de repetição tem id
  `<repetição>__<mês ou dia>` e só é gravado até o fim do mês seguinte (`plannedUntil`); dali em diante a tela o calcula com o
  mesmo id (`projectedEntries`), e mexer nele o grava. Dinheiro é somado em centavos (`sumAmounts`), nunca com decimais. O
  saldo parte do informado e soma as baixas no banco (`sumBy`). Varredura diária `financeiro_escritorios`.
- **Cobrança do escritório** (`src/server/partners/finance-charges.ts`): a página pública `/cobranca/[token]`, só leitura, e as
  contas no app do cliente mostram a mesma coisa (`chargeView`): só receita em aberto daquele cliente, a até 35 dias do
  vencimento. O aviso "Já paguei" entra por `tellPayment` e não dá baixa. O BR Code é montado em `pixCode`, com o CRC de
  `pay-code.ts`; o QR Code, em `src/lib/qr.ts`.
- **Assistente de IA** (`/portal-contador/assistente`, tela `contador.assistente`, submódulo `assistente`, desligado por
  padrão; `05-modulos-de-trabalho.md`, 8.7): conversas em `partner_ai_chats`, perguntas em `partner_ai_turns` (id
  `<escritório>__<código do navegador>`: reenviar não pergunta de novo) e o mês em `partner_ai_usage` (id
  `<escritório>__<AAAA-MM>`), que é a trava do limite. Regras puras em `src/domain/partners/office-assistant.ts` (cota,
  `chatHistory` e `AnswerBuilder`, que numera as fontes) e em `src/domain/personal-data.ts` (`hidePersonalData` e, por título
  de coluna, `hidePersonalCells`). Serviço em `src/server/partners/assistant.ts`: `startQuestion` reserva o lugar no mês, e
  `settle` fecha a pergunta uma vez só, com a resposta ou com a devolução; as travas vão sempre na ordem uso do mês,
  conversa, pergunta. A rede fica fora das transações. A conversa com o modelo está em
  `src/server/ai/office-assistant.ts` (SDK oficial; a única ferramenta é a pesquisa em `OFFICIAL_DOMAINS`). A rota
  (`src/server/accountant-portal/assistant-http.ts`) recebe um formulário, com o arquivo, e responde em linhas JSON;
  `after` segura a função até gravar, mesmo com a tela fechada. O texto da resposta vira árvore em `src/lib/markdown.ts`, sem
  HTML e com o trabalho limitado, e é desenhado por `components/ui/markdown.tsx`, o mesmo da base de conhecimento. Varredura
  diária `assistente_escritorios`.
- **XMLInter** (`/portal-contador/xml`, tela `contador.xml`, submódulo `xml`, desligado por padrão, sobre Meus clientes;
  `05-modulos-de-trabalho.md`, 8.8): as notas em `partner_xmls` (id `<escritório>__<chave>`), o XML comprimido em
  `partner_xml_files`, o mês de cada cliente já somado em `partner_xml_months`, os números de cada série em
  `partner_xml_series`, importações e exportações em `partner_xml_moves` e o uso do escritório em `partner_xml_boxes`, que é
  **a trava de toda mudança**: `inBook` a pega primeiro, e o resto da transação lê sem travar. As telas leem os cartões do mês
  e as séries, nunca somam as notas. Regras puras em `src/domain/partners`: `fiscal-xml.ts` (o leitor, que só roda no
  servidor), `fiscal-keys.ts` (tipos e chaves de acesso, que a tela também usa), `office-xml.ts` (de quem é a nota, `mergeXmls`
  e o que cada mudança faz nos cartões), `xml-series.ts` (o que falta), `xml-export.ts` (pastas e planilha), `xml-texts.ts` e
  `xml-views.ts`. No navegador, `components/portal-contador/xml-send.ts` abre os .zip (`src/lib/zip-read.ts`, sem biblioteca) e
  manda só os XML, em lotes: até 200 arquivos, 3,5 MB comprimidos e 16 MB abertos, três ao mesmo tempo. Reenviar um lote não
  duplica: cada nota tem um id só, e o lote já recebido é reconhecido pelo número. Quem conduz a importação é `xml-run.ts`,
  fora do React: ela continua quando a página muda, com a janela no `ShellSlot` da casca do portal. Encerrar também é uma rota
  (`PUT`), que o navegador repete até o resumo voltar e que fecha a porta para lote atrasado. O servidor não confia no que o
  navegador leu: abre com limite de tamanho (`xml-read.ts`), sem DTD nem entidades externas, e grava em blocos de 300
  (`src/server/partners/xml.ts`). Quem espera a vez no mesmo escritório fica numa fila do processo (`src/lib/keyed-queue.ts`),
  sem segurar conexão do banco; entre processos, vale a trava, com 10 s de limite (503, e o navegador tenta de novo). O que
  pode demorar (desfazer, ligar notas ao cliente novo, excluir por CNPJ) devolve `done`, e a tela repete (`inTurns`). A
  exportação conta as notas fora da trava, o .zip é montado enquanto desce (`xml-content.ts`), e só depois de entregue inteiro
  o mês conta como exportado. Cadastrar cliente em qualquer tela liga as notas dele (`client-sync.ts`). Varredura diária
  `notas_escritorios`.
- **ConnectInter** (`/portal-contador/conversas`, `/envios`, `/envios/novo`, `/envios/[id]`, `/modelos` e `/ajustes`, tela
  `contador.conversas`, submódulo `conversas`, desligado por padrão, sobre DriveInter; `05-modulos-de-trabalho.md`, 8.9; na
  Meta, `integracao-connectinter.md`): o WhatsApp de cada escritório, por um aplicativo da Meta separado do da Central. Sem as
  quatro `CONNECTINTER_META_*` (`chat-app.ts`), a sessão do parceiro nem recebe o submódulo. Números em
  `partner_chat_channels` (id `<escritório>__<número>`, com a chave da conta e o PIN cifrados pelo cofre), contatos e conversas
  em `partner_chats`, mensagens em `partner_chat_messages`, envios em `partner_chat_batches` e `partner_chat_batch_items`,
  modelos em `partner_chat_templates`, ajustes em `partner_chat_settings`, o mês de cada número em `partner_chat_usage` (id
  `<número>__<AAAA-MM>`) e avisos por tratar em `partner_chat_inbox`. Regras puras em `src/domain/partners/office-chat*.ts`.
  Serviço em `src/server/partners/chat/`: o aviso da Meta é gravado antes do 200 (`inbox.ts`), tratado em seguida
  (`events.ts`) e, se falhar, refeito pela rotina; repetido ou fora de ordem dá no mesmo. A mensagem é gravada antes de ir, com
  id tirado do clique (`send.ts`), e a situação dela só muda em `applyState` (`states.ts`), que acerta junto a conversa, o
  lote, o arquivo e o mês. **Ordem das travas**: a conversa; depois, de uma vez, mensagem, item do lote e arquivo; por último,
  o mês e o número. Nenhuma transação fica aberta enquanto se fala com a Meta. O envio em lote anda em rodadas com prazo
  (`runBatches`): cada linha é reservada antes de ir, e a rotina continua o que parou. Arquivos recebidos e mandados ficam em
  `partner_files`, fora das telas do DriveInter até alguém guardá-los (`status: "conversa"`). A autorização do escritório é uma
  ida e volta à página da Meta (`chat-connect.ts`), presa por cookie ao navegador e ao escritório em que começou.
  O que manda mensagem ou espera a Meta é rota (`chat-http.ts`), não ação. No navegador, `use-chats.ts` pergunta a cada 5 s
  (20 s com a tela parada, nada com a aba escondida) se algo mudou, comparando o pulso de cada número, e só então relê;
  `use-outbox.ts` guarda o que está saindo e insiste sem internet, sempre com o mesmo id. Rotina a cada 5 minutos em
  `/api/cron/conversas` (`sweep.ts`): avisos, mensagens sem resposta, envios, arquivos, quem espera e a saúde dos números.
  Demonstração em `scripts/seed/office-chat.ts`.
- **Ações nas telas do portal** (`components/portal-contador/use-run.ts`): `useRun` chama a server action fora da transição
  (dentro dela, o Next seguraria a troca de página até a resposta) e só o `router.refresh()` vai numa. `callAction` troca o
  pedido que não chegou ao servidor por um aviso de conexão, e deixa passar o desvio para o login e a troca de versão, que a
  tela de erro trata (`useRaise`). Em botão novo, usar um dos dois, e não a ação direto.
- **Carteira e regra 3**: `partner_client_links` com categorias autorizadas (quem autorizou e quando); só vínculo ATIVO
  e com a categoria vale no portal (`linkedClientIds`, `clientLinkFor`, `linkedClientSummaries` em `scope.ts`, que
  devolvem só nome e documento do cliente). Criar, mudar categorias (categoria nova exige quem autorizou), suspender,
  encerrar e reabrir geram eventos também na timeline do cliente.
- **Carteira, fase consulta** (`/portal-contador/clientes` e a ficha `/portal-contador/clientes/[id]`, tela
  `contador.clientes`, submódulo `carteira`): `src/server/accountant-portal/portfolio.ts` monta a projeção — nome,
  documento e categorias para todo vínculo ativo; razão social, endereço, contatos e o contato principal só com a
  categoria cadastro; nunca valores, saúde, responsáveis internos, notas, etiquetas, origem ou jornada. Busca e filtro
  na URL; vínculo inativo ou de outro escritório dá "não encontrado". A Visão geral conta pela mesma leitura.
- **Pedidos do escritório** (seção 7.2; decisões D-C1, D-C2/D-C3 e D3 de 01/12/2026): coleção `partner_requests`. O
  escritório cadastra cliente (CPF/CNPJ válido, contato; fica na carteira aguardando a Intercert, fora do funil) e pede
  correção de cadastro (só de cliente com vínculo ativo e a categoria cadastro; só os campos de contato, endereço, nome
  fantasia e razão social; só o que muda — `correctionDiff` em `src/domain/partners/links.ts`). A Intercert decide na
  aba Solicitações da ficha do escritório (`admin.parceiros.solicitacoes.decidir`, na trava de sessão): aprovar o
  cadastro cria lead com origem `contador` (`createLead` do Marketing); aprovar a correção grava no cadastro mestre com
  `client.updated`; recusar exige motivo, e "já em atendimento" não diz ao escritório de quem é. A decisão é um claim
  na transação (ninguém decide duas vezes; se a aplicação falha, o pedido volta à fila). Regras em
  `src/server/partners/requests.ts`; o escritório vê a projeção de `src/server/accountant-portal/requests.ts`.
- **Aceite do cliente (D3)**: fiscal, financeiro e folha só valem com autorização do próprio cliente
  (`CLIENT_CONSENT_CATEGORIES`): a Intercert não as concede, e `linkAllows` ignora concessão registrada pela Intercert
  para elas. O aceite pelo Portal do Cliente entra com o submódulo que usa esses dados.
- **Licenças** (`/portal-contador/licencas`, tela `contador.licencas`, submódulo `licencas`; seção 7.3, decisão D-L1):
  a licença é o produto do cliente no Interos (`client_products`) dos clientes com vínculo ativo e a categoria
  licenças; a situação vem do produto e da vigência do contrato (`licenseSituation` em
  `src/domain/partners/licenses.ts`): suspensa, vencida, a vencer (fim da vigência nos próximos N dias, N =
  `licenseWindowDays` do escritório, de 1 a 180, padrão 30) ou ativa; produto ou contrato cancelado não conta.
  `getOfficeLicenses` (`src/server/accountant-portal/licenses.ts`) alimenta a tela e o bloco da Visão geral e nunca
  leva valores nem dados do contrato além da vigência.
- **Auditoria**: eventos `partner.*` (escritório, situação, submódulos, convite, reenvio, aceite, função,
  desligamento, carteira, pedidos e troca de escritório) com `entity = partner_office`, que formam o histórico da
  ficha.
- **Seed e acesso rápido**: `scripts/seed/partners.ts` cria dois escritórios ativos, pessoas nas três funções (uma em
  dois escritórios, outra só convidada) e carteiras com vínculo ativo, suspenso e encerrado, sem login no Supabase Auth.
  `scripts/seed/office-finance.ts` põe o Financeiro do escritório Alfa em uso (honorários, contas, chave Pix inventada, um
  cliente em atraso e um pagamento avisado). `scripts/seed/office-assistant.ts` traz conversas prontas do Assistente de IA,
  sem chamar a IA. `scripts/seed/office-xml.ts` traz as notas de dois meses do XMLInter, um cliente em cada situação, pelas
  mesmas regras da importação (`xml-book.ts`); os XML inventados vêm de `fiscal-samples.ts`, que os testes também usam.
  Fora de produção, os cards "Portal do Contador" do acesso rápido entram como essas pessoas (`demoPartnerSignInAction`,
  cookie `demo`); em produção nem aparecem, e o cookie `demo` de parceiro nunca vale.
- **Testes**: `tests/portal-contador/` — isolamento derivado do catálogo (regras 1, 4 e 5, integridade, destinos por
  público), regras da equipe (P1, P2, submódulos, convite, permissões por função), sessão e guardas, proxy, rota de
  entrada (aceite do convite), fronteira de imports (com o ESLint do projeto), `scope.dbtest.ts` (regra 2 e a sessão no
  Postgres real), `partners.dbtest.ts` (cadastro, convite com login real, aceite, P1/P2, desligamento, carteira e
  regra 3, ações do portal, troca de escritório, janela de licenças e indicação gravada no lead), `licenses.test.ts`
  (situação, janela e resumo), `licenses.dbtest.ts` (licenças só da carteira do escritório, sem valores),
  `commissions.test.ts` (grupos, rótulos e quem vê), `commissions.dbtest.ts` (comissões só do escritório, sem dado
  interno), `notices.test.ts` e `notices.dbtest.ts` (quem recebe, idempotência, leitura só dos próprios avisos e os
  três gatilhos), `bank-calendar.test.ts`, `office-tasks.test.ts` e `office-tasks.dbtest.ts` (prazos, planejador,
  gerações simultâneas, isolamento e aviso do dia do TaskInter), `office-reports.test.ts`, `office-reports.dbtest.ts` e
  `each-office.test.ts` (quando sai, o que cada função lê, e-mail, envio em lote, um envio por período e novas tentativas),
  `office-drive.test.ts` e `office-drive.dbtest.ts` (reconhecimento pelo nome, envio em partes, espaço e nomes simultâneos,
  pasta reservada, lixeira, links e limpeza), `client-app.test.ts`, `client-app-office.test.ts`, `pay-code.test.ts` e
  `web-push.test.ts` (regras do AppInter, código da guia e aviso cifrado), `client-app.dbtest.ts` (serviços e sessão) e
  `client-app-screens.dbtest.ts` (rotas, ações e telas dos dois lados, por papel), com `tests/files/zip.test.ts` e
  `tests/integrations/object-storage.test.ts`, `office-finance.test.ts`, `office-fees.test.ts` e `office-charges.test.ts`
  (repetição, honorários, Pix e cobrança), `office-finance.dbtest.ts` (geração e baixas simultâneas, isolamento, avisos),
  `finance-screens.dbtest.ts` (telas, ações e planilha, por papel) e `client-app-bills.dbtest.ts` (o que o cliente vê no link
  e no app), `office-assistant.test.ts`, `office-assistant-ai.test.ts` e `assistant-file.test.ts` (cota, dado pessoal, conversa
  com a IA simulada de `fake-anthropic.ts` e leitura do arquivo), `office-assistant.dbtest.ts` (limite com perguntas
  simultâneas, falhas e varredura) e `assistant-screens.dbtest.ts` (tela, ações e rota, por papel), com
  `tests/lib/markdown.test.ts`, `office-chat*.test.ts`, `meta-connect.test.ts` e `chat-state.test.ts` (regras do ConnectInter:
  contato, janela, avisos da Meta, modelos, lote e o que a tela junta) e `chat-*.dbtest.ts` (chegada, envio, organização,
  lote, números, rotina, telas e rotas por papel, sobre a Meta simulada de `chat-world.ts`); o motor tem `tests/commissions/`
  (regras puras e ponta a ponta no banco).
- **Comissões do escritório** (seção 7.4; D4 e D-C4): calculadas pelo motor de comissões (seção "Motor de
  comissões" acima), pagas por título com o escritório como fornecedor. Tela `/portal-contador/comissoes` (tela
  `contador.comissoes`, submódulo `comissoes`, responsável e operador): `commissionRecords` em `scope.ts` lê só as
  comissões com o `officeId` do escritório ativo (coleção na lista de `OfficeOwnedCollection`), com o nome do cliente
  e as datas do título; `getOfficeCommissions` (`src/server/accountant-portal/commissions.ts`) projeta cliente, sistema,
  parcela, competência, valor, situação (`portalCommissionGroup` em `src/domain/partners/commissions.ts`: prevista, a
  receber, paga, cancelada) e datas — nunca base de cálculo, regra, contrato, vendedor ou título. Bloco na Visão geral
  pela mesma função.
- **Avisos** (seção 7.5; decisão D-A5): coleção `partner_notices` (um aviso por evento e pessoa, id `noticeId`). O
  serviço `noticeOffice` (`src/server/partners/notices.ts`) avisa cada pessoa com vínculo ativo que pode ver o assunto
  (`NOTICE_REQUIRED_KEY` em `src/domain/partners/notices.ts`: a chave da tela, pela função e pelos submódulos) e manda
  um e-mail ao endereço do escritório pelo `sendOrRecord` (um por evento; sem provedor, fica registrado na Central).
  Gatilhos (`src/server/partners/notice-triggers.ts`): handlers de `partner.request_approved`/`_rejected` e de
  `commission.released`/`.paid`/`.reversed` (só com escritório), de `certificate.order_emitted`/`_cancelled` (a quem
  acompanha o pedido: o escritório que vendeu e os com o cliente na carteira com a categoria certificados; sem o
  motivo interno do cancelamento), e a varredura diária `avisos_portal` (licenças que entraram em "a vencer" e
  certificados nos marcos de 30, 15 e 7 dias — `certificateReminderMark`, sem os já renovados —, pela mesma leitura
  das telas, com um e-mail de resumo por escritório e dia). No portal: sino no
  cabeçalho (layout) e `/portal-contador/avisos` (`contador.avisos`); "marcar como lido" muda só a leitura da pessoa
  (`markMyNoticesRead` em `scope.ts`, `mutation: false`).
- **Certificados** (`/portal-contador/certificados`, tela `contador.certificados`, submódulo `certificados`, que depende
  da Carteira; seção 7.7, D1): leitura por `certificateOrderRecords` em `scope.ts` (os pedidos que o escritório vendeu
  e os dos clientes da carteira com a categoria certificados) e projeção em `src/server/accountant-portal/certificates.ts`
  (situação pela validade: em andamento, válido, vence em 30 dias, vencido, cancelado; preço só nos pedidos do
  escritório; nunca contrato, cobrança, vendedor interno ou contato do titular). Venda e renovação pela action
  `sellPortalCertificateAction` (`contador.certificados.vender`: responsável e operador) → `sellCertificateFromPortal`
  (seção "Certificados digitais"). Bloco na Visão geral com a mesma leitura da tela.
- **Pré-requisito de produção**: nenhum escritório real com o acesso rápido ligado em produção. Cumprido: o titular o
  desligou em 29/11/2026 (`NEXT_PUBLIC_DEMO_MODE=false`; `docs/portal-contador/03-especificacao.md`, seção 1.3).

## App do cliente do escritório (AppInter, terceiro público, `src/app/(cliente)`, `src/server/auth/app-session.ts`, `src/server/client-app/*`)
Especificação em `docs/portal-contador/05-modulos-de-trabalho.md`, 8.5. É o app que cada escritório dá aos clientes dele, em
`/app/<endereço>`, com a marca do escritório.
- **Público próprio**: a pessoa fica em `partner_app_people` (id `ap_…`), nunca em `users` nem em `partner_users`, e não tem
  login no Supabase Auth. Um acesso por escritório; `clientIds` são as empresas e `folders`, as pastas que ela vê (ausente =
  todas, menos as reservadas).
- **Pasta reservada**: `folders` sozinho não a abre; é preciso `reserved`, que só o responsável dá. A regra é uma só
  (`seesFolder` e `openFolders` em `client-app.ts`) e recebe as reservadas do escritório (`reservedFolders`): sessão, avisos,
  resumo do dia, pedidos que se repetem e telas do escritório passam por ela. Motivo: quem convida recebe o link, e com ele
  entra como o cliente. Por isso `assertManages` não deixa quem não é responsável mexer no acesso de quem tem a marca, e dar
  a marca recomeça o acesso (`restarted`: convite, código, aparelhos e sessões de antes deixam de valer), como faz a troca de
  contato (`contactReplaced`).
- **Gravações da pessoa**: a busca por contato lê sem travar, e quem vai ser gravado é relido travado (`lockPeople`): o
  documento é regravado inteiro, e uma leitura velha devolveria o convite gasto. Ordem das travas: pessoa → app; solicitação
  → pessoa → espaço do DriveInter → arquivos.
- **Sessão** (`app-session-token.ts`, puro): cookie `interos_app`, com `Path=/app/<endereço>`, HMAC com rótulo próprio, 365
  dias e renovação pelo uso. A cada pedido o servidor confere no banco app, escritório, módulo, pessoa, corte de sessões e
  empresas ativas: encerrar um acesso ou desligar o módulo vale no próximo toque. `ctx.hidden` são as pastas reservadas que
  não aparecem nesta sessão. **Prévia** ("ver como o cliente"): outro cookie, 30 minutos, presa ao vínculo de quem a abriu;
  `requireAppAction` e `requireAppRequest(…, "gravar")` a recusam, e ela mostra o menor alcance entre o de quem a abriu e o
  da pessoa escolhida.
- **Entrada**: convite de uso único (7 dias) ou código por e-mail (10 minutos). O banco guarda só o hash, e o do código leva
  o segredo do servidor. Abrir o convite não o gasta, porque o WhatsApp visita o endereço. `requestCodeAction` responde
  igual para quem tem e para quem não tem acesso, e a recusa do código demora sempre o mesmo. Limites de código: por pessoa
  (`codeSlots`) e por app (`ClientApp.codes`, `APP_CODES_PER_DAY`).
- **Camada de dados**: `src/server/client-app/data.ts` é o único arquivo que lê o banco, sempre a partir do `AppContext`, e
  devolve um resumo próprio, nunca o documento gravado. As pastas da pessoa entram na consulta (`seenBy`), e não depois dela:
  filtrar uma página já limitada esconderia documento. Pelo mesmo motivo, "Para pagar" tem consulta própria. As gravações
  são dos serviços de `partners/`. O lint confere as fronteiras; o `check:access`, as guardas.
- **Documento no app** = o mesmo `partner_files`, com `inApp` (para o índice) e `app` (vencimento, valor, código, visto e
  pago). Quem muda isso é `changeFile` (`office-drive.ts`): na lixeira ou em outro cliente, sai do app. Vencimento, valor e
  código são lidos do PDF no navegador (`pay-code.ts` confere os dígitos; código errado seria imposto pago errado).
  A resposta a uma solicitação usa o mesmo caminho: `replyTicket` publica o anexo com os dados da guia (`guides`) e tira do
  app a que venceu (`replaces`), tudo na mesma transação.
- **Envio do cliente**: rotas em `/app/<endereço>/arquivos` (e não em `/api`, porque é onde o cookie vale), sobre o mesmo
  envio em partes do DriveInter. O destino é decidido em `http.ts`, nunca pelo navegador. Arquivo repetido só é reconhecido
  se foi a própria pessoa que o mandou: responder "já temos" entregaria o arquivo a quem só sabe o hash.
- **Mandar de novo não duplica**: a tela gera um número por envio (`useSendId`), que vira o id da solicitação ou da mensagem
  (`requestKey`, misturado ao da pessoa). O anexo guarda as conversas em que entrou (`ticketIds`): quem vê uma delas o abre.
- **Contas com o escritório** (`/pagamentos`, seção 8.6): `ctx.bills` diz se o escritório cobra pelo app e, na prévia, se quem
  abriu vê o financeiro dele; `seesBills` exige ainda a pasta Financeiro, a mesma das guias. `BILL_FIELDS` lista o que sai do
  lançamento: a observação e o histórico, não. Uma conta alheia, cancelada ou distante responde "não encontrado".
- **Pedidos** (`partner_app_asks`): os que se repetem têm id `<regra>__<documento>__<competência>`. `planAsks` compara o que
  as regras pedem com o que existe; `syncOfficeAsks` roda ao mudar regra, cliente ou acesso (`after`) e na varredura
  `pedidos_app`.
- **Avisos** (`client-app-news.ts` decide quem; `client-app-notify.ts`, por onde): Web Push sem biblioteca nem serviço
  contratado (`src/server/integrations/web-push.ts`; a chave deriva de `SESSION_COOKIE_SECRET`, e trocar o segredo faz cada
  aparelho se inscrever de novo) ou, sem ele, e-mail assinado com o nome do escritório. O navegador tem uma inscrição só:
  `saveDevice` tira o aparelho de quem o tinha no escritório, e sair do app o desliga. O resumo do dia é a varredura
  `avisos_app`, de horário próprio (`ownTime`): só roda por `/api/cron/avisos-app` (12h UTC), nunca na rodada geral, e
  reserva cada pessoa antes de escrever para ela (`claimDigests`).
- **Instalação**: manifesto, ícone e logo por escritório (`brand.tsx`), sem sessão, porque o celular os busca sem o cookie. O
  ícone é desenhado só no endereço da marca atual (`appIconPath`, com `brandVersion`), que a CDN guarda; outro leva a ele.
  `public/sw.js` abre a janela do app certo ao tocar no aviso. A abertura animada do INTEROS nunca toca em `/app`.
- **Seed**: `scripts/seed/client-app.ts`, app `alfa-contabilidade`, com três pessoas, pedidos e solicitações. Para abrir o
  app na demonstração sem e-mail configurado: "Ver como o cliente", ou um convite novo (o endereço aparece na tela).

## Assinatura eletrônica (Clicksign, `src/server/finance/{contract-templates,contract-document,docx,signature-inbox,signature-clicksign,signature-webhook}.ts`, `/financeiro/assinaturas`)

- **Tela em abas** (`?aba=`, `ASSINATURAS_TABS`): `fila` (aguardando / prontos, como antes), `entrada` (documentos
  criados direto na Clicksign, à espera do cliente certo), `modelos` e `configuracao`. Chaves novas:
  `financeiro.assinaturas.{entrada,modelos,configuracao}.ver`, `.entrada.vincular`, `.modelos.editar` e
  `.configuracao.editar` (só gestão); escolher modelo/autenticação no contrato usa `financeiro.contratos.assinatura.editar`.
- **Signatários do contrato** (`SignatureCard` + `src/components/finance/signer-options.ts`): quem assina é escolhido
  entre os contatos do cliente e a equipe ativa da Intercert (testemunha/representante), nunca digitado solto — e a
  regra vale no servidor: `addSignerAction` recebe `{ source: contact | user, id, role }` e `addSignerFrom` resolve
  nome/e-mail do cadastro (contato precisa ser do cliente do contrato e ter e-mail que a assinatura aceite,
  `isSignerEmail` = `z.email()`, pois o cadastro de contatos/usuários é mais frouxo; usuário precisa estar ativo; na
  criação do contrato o signatário do cliente só é semeado com um e-mail que passe nessa regra). Quem
  já assina sai da lista; contato sem e-mail ou com e-mail inválido aparece desabilitado com o motivo. Remover, lembrar
  e assinar à mão (contrato e aditivo) identificam o signatário pelo e-mail gravado sem revalidá-lo (`signerEmailRef`),
  para contratos antigos que copiaram o e-mail do contato principal sem conferir. Com a Clicksign ligada, nome sem sobrenome é
  apontado com link para corrigir no cadastro. "Cadastrar novo contato" (`addContactAsSignerAction`: chave de
  assinatura + `operacao.clientes.contatos.editar` + cliente no escopo de Clientes, a opção só aparece quando a action
  vai aceitar) valida tudo ANTES de gravar (e-mail ainda não signatário, papel, nome para a Clicksign) e só então cria
  o contato (`src/server/clients/contacts.ts#createContact`, o mesmo caminho da action de Clientes) e o adiciona.
  `addSigner` também barra nome sem sobrenome/com números quando a Clicksign está configurada.
- **Signatário ligado ao contato** (`src/domain/contract-signers.ts`): o signatário que veio de um contato do cliente
  guarda `contactId` (contato do fechamento/principal na criação, `addSignerFrom` contato, `addContactAsSigner`).
  Editar o contato (`clients/actions#updateContact`) chama `syncContractSignersFromContact`: contratos do cliente ainda
  não enviados (sem envelope, não cancelados/liberados/assinados) passam a ter o nome e o e-mail novos — pelo vínculo
  ou, em signatário antigo sem vínculo, pelo e-mail E nome antigos; quem já assinou e quem assina pela Intercert não
  mudam; só sincroniza quando o nome ou o e-mail do contato mudou.
  «Corrigir» no signatário (`editSignerAction`, chave de assinatura; gravar no contato exige também
  `operacao.clientes.contatos.editar` + cliente no escopo; recusado em contrato já enviado) troca nome/e-mail/papel e,
  marcado por padrão, atualiza o contato (ou o cadastra), levando a correção aos outros contratos não enviados; e-mail
  de OUTRO contato é recusado. Corrigido só no contrato, o signatário perde o vínculo (`contactId` só fica quando nome e
  e-mail batem com o contato), e nada depois desfaz a correção.
  Contrato refeito da mesma venda (`ensureContractForOpportunity` com contrato cancelado da oportunidade e o MESMO
  contato do fechamento) reaproveita os signatários do último cancelado (`reuseSigners`: pendentes, sem evidência,
  ligados ao contato com os dados atuais, sem vínculo como estavam), se houver quem assine pelo cliente; a Intercert
  vem sempre da configuração atual. Avisos no cartão e confirmação antes de enviar (`signerWarnings`, calculados na
  página para quem edita ou envia): nome com cara de teste ("TESTE", "Fulano"…) e alguém da equipe Intercert
  assinando como contratante sem ser contato do cliente.
- **Configuração** (settings `assinatura_eletronica`): quem assina pela Intercert (padrão: usuário ativo chamado
  Hércules, trocável; com usuário escolhido, nome/e-mail seguem o cadastro) e a autenticação padrão (`email` = código por
  e-mail; também `whatsapp`, `sms`, `icp_brasil`). O signatário entra com `party: "contratada"` na criação do contrato e
  ao gerar o documento (`withCompanySigner`; quem já tem papel "Contratada" conta como ele).
- **Modelos** (`contract_templates`): `interos` (título + cláusulas com `{{variáveis}}`, impressas depois dos dados do
  contrato) ou `word` (.docx da Clicksign; arquivo por versão em `contract_template_files`, id `<modelo>_v<N>`, imutável).
  Variáveis ligadas a `CONTRACT_FIELDS` (sugestão pelo nome: `{{razao_social}}` → `contratante.razao_social`) ou a texto
  fixo; gravada sem ligação sai lacuna (é escolha, e bate com o "Sem campo" da tela); só uma variável que não está na
  lista gravada (modelo antigo, texto editado) com o nome exato de um campo, `{{contratante.cidade}}`, é preenchida;
  apelidos não são adivinhados ao gerar. O endereço do cliente existe inteiro
  (`contratante.endereco`) e em partes (logradouro, número, complemento, bairro, cidade, cidade/UF, UF, CEP); número,
  complemento e bairro saem vazios quando faltam (`empty: "vazio"`, não lacuna); só complemento é `optional`.
  `{{numero}}` é o número do contrato, salvo quando o modelo tem um logradouro separado e nenhuma outra variável já é
  o número do endereço (`suggestField(nome, irmãs)`): aí é o número do endereço. `contrato.produto` é o nome dos
  produtos dos itens, sem repetir ("ERP X e TEF Y"): é o que modelos chamam de "Sistema", "Sistema Operacional" ou
  "Produto" (`contrato.itens` é a lista com quantidades). O diálogo de variáveis mostra, no que
  está sem ligação, a sugestão pelo nome (`suggestUnbound`) com "usar" por linha e "Usar as N sugestões" no rodapé;
  nada é aplicado sozinho (sem campo pode ser escolha, e salvar por outro motivo não grava o que ninguém pediu). Parte do
  endereço ligada ao endereço completo num modelo que também imprime outras partes (`suspiciousBindings`: «Logradouro»
  → endereço completo ao lado de «Número»/«Bairro» repetiria tudo) vira aviso no cartão do modelo e "trocar" no
  diálogo. Só esse caso: ligações de outra família (valor × por extenso, cidade × cidade/UF, produto × itens) costumam
  ser de propósito, e aviso que não some vira ruído. Mudar
  texto, arquivo ou ligações sobe a versão. Envio do Word por `POST /api/financeiro/modelos` (multipart; acima do
  limite das Server Actions), até 4 MB.
- **Dados obrigatórios do modelo** (`templateDataGaps` em `src/domain/contract-templates.ts`): toda variável do modelo
  precisa de texto fixo ou de um campo com dado. Só o complemento é `optional`; 1º vencimento e condição de pagamento
  são obrigatórios quando o modelo os usa (editáveis nas condições); início/fim da vigência são `afterRelease` (só
  existem depois da liberação), então a variável precisa de texto fixo no modelo (pendência `apos_liberacao`; o cartão
  do modelo e o seletor de campos avisam). Cada campo tem `source` (cliente, contato, signatário, contrato, Intercert).
  A prontidão é sempre a do PRÓXIMO envio — `documentReadiness(contract)` em `contract-document.ts`: modelo atual
  (escolhido ou padrão, não a fotografia do envio anterior) e o signatário da Intercert incluído como o envio o
  incluirá; é leve (cliente, oportunidade, contatos, organização, modelo; não lê o Word nem o detalhe do contrato). O
  cartão de assinatura mostra "N de M variáveis preenchidas" e cada pendência com onde corrigir; o botão de gerar/
  reenviar fica desabilitado; a fila "Prontos para gerar" faz o mesmo para quem pode enviar (`documentReadinessMany`:
  configuração, organização e modelos uma vez, clientes/oportunidades/contatos em lote; até 40 contratos, acima disso
  e se o cálculo falhar — registrado no log — o envio confere);
  `sendForSignature` recusa com a lista ("preencha no cadastro: …; ligue no modelo: {{x}}; use texto fixo…") e passa o
  documento já calculado ao provedor (`createEnvelope(contract, cliente, document)`), que não relê o contrato. A
  prévia (PDF/Word) também inclui o signatário da Intercert e continua disponível com as lacunas, para conferência.
  O cartão do modelo em Assinaturas › Modelos lista o que ele exige do cadastro (`templateRequirements`).
- **Corrigir dali mesmo** (painel de pendências do cartão Assinatura, `groupReadinessGaps` em
  `src/domain/document-readiness.ts`): as pendências saem agrupadas por onde se corrigem, cada grupo com um botão.
  Dados do cliente → cartão «Cliente e faturamento» do contrato (rola, destaca e foca o 1º campo: `goToSection` em
  `src/lib/go-to-section.ts`, ids em `contract-sections.ts`); itens/valores e condições → os cartões do contrato; quem
  assina pela Intercert → Assinaturas › Configuração; variável sem ligação ou só depois da liberação → Assinaturas ›
  Modelos com `?ligar=<modelo>` (abre o «Ligar variáveis» direto, para quem tem `financeiro.assinaturas.modelos.editar`).
  CPF de quem assina pelo cliente: informado ali mesmo (`setRepresentativeDocumentAction`, mesmas exigências de
  cadastrar contato pelo contrato: `financeiro.contratos.assinatura.editar` + `operacao.clientes.contatos.editar` +
  cliente no escopo) — grava no contato que é a pessoa (`resolveClientRepresentative`, a mesma regra do documento) ou,
  se o signatário ainda não é contato, cadastra o contato com nome, e-mail e CPF. Nunca em outra pessoa: a tela manda
  quem ela mostrava (`expected`) e o servidor recusa se o signatário mudou; ambíguo, contato que já tem CPF (trocar é
  na ficha do contato) e "signatário" com o nome da empresa também são recusados. O histórico registra que o CPF foi
  informado, sem o número. Dados do cliente levam ao cartão do contrato só para quem o edita (senão, ao cadastro do
  cliente); a configuração da assinatura, só para quem pode alterá-la. Sem signatário do cliente: «Adicionar
  signatário» abre o formulário no próprio cartão.
- **Representante do cliente** (`contratante.representante`, `_email`, `_cpf`): o 1º signatário, na ordem do
  contrato, qualificado como contratante, representante legal ou procurador (`clientRepresentative`, pela mesma regra
  de `clicksignRole`: fora Intercert, testemunha, avalista e fiador). O CPF vem do contato que É essa pessoa
  (`resolveRepresentativeDocument`, no domínio — a mesma regra na leitura e na escrita, nesta ordem: 1) o contato que
  é a pessoa, por `resolveClientRepresentative` — e-mail E nome batem (o único contato com o e-mail, mas com outro
  nome, é `outro_nome`; sem contato com o e-mail, vale o contato SEM e-mail com o mesmo nome — com o nome da empresa,
  só se o CPF já estiver na ficha), mesmo que o nome seja igual ao do cliente quando o contato JÁ tem CPF (empresário individual, lead com o
  nome da pessoa) — com o nome do cliente e sem CPF é `empresa` (o CPF de uma pessoa vai na ficha do contato, nunca
  pelo contrato num contato "Padaria X"). Conflito nos contatos (`outro_nome`, `nome`, `cpf`) vale sempre, mesmo com o
  nome do cliente: o link de assinatura vai para aquele e-mail, então nenhum CPF entra. Contato sem CPF que é o próprio
  cliente pessoa física (faturamento com CPF no nome dele) usa o CPF do faturamento; 2) sem
  contato, o signatário com o nome de quem está no documento de faturamento, que é um CPF: o próprio cliente pessoa
  física; 3) sem contato, o signatário com o nome do cliente: a empresa (`empresa`, sem CPF de ninguém): o único
  contato do cliente com o e-mail do signatário ou, se o e-mail for compartilhado (ex.: financeiro@), o que tem o mesmo
  nome (o mesmo contato cadastrado mais de uma vez, com mesmo nome e e-mail, vale como uma pessoa se houver um só CPF);
  nunca "o que tem CPF" entre pessoas diferentes (CPF de outra pessoa no contrato é pior do que a pendência). `Contact.document` é
  validado por `isValidCpf` (`src/domain/documents.ts`) e editável em Clientes e no "cadastrar novo contato" do
  contrato. A pendência diz quem é e o que fazer (cadastrar o CPF do contato; escolher como signatário um contato do
  cliente; e-mail compartilhado sem contato com o nome; duplicados com CPFs diferentes). Na sugestão de variáveis, `{{cpf}}` ao lado de um `{{cnpj}}`
  é o CPF do representante.
- **Documento**: `sendForSignature` fixa o modelo no contrato (`documentTemplate`: id, versão, `contentHash` e, no
  modelo INTEROS, o texto) e ele entra no código de integridade (`contractDocumentHash`; contrato sem modelo mantém o
  hash antigo). `GET /api/financeiro/contratos/[id]/documento?formato=pdf|docx` gera o PDF (pdfkit) ou o Word preenchido
  (troca as variáveis mesmo partidas em vários `<w:t>`, sem dependência externa). Antes de gerar = prévia com o modelo
  atual; contrato gerado antes dos modelos continua sem cláusulas.
- **Caixa de entrada** (`signature_inbox`, id `clicksign_<envelope>`): `recordExternalEnvelope` é idempotente e sugere o
  cliente pelo CNPJ/CPF, e-mail do cliente ou contato, ou domínio corporativo (ignora quem assina pela Intercert);
  vincular cria o documento na ficha do cliente (e no contrato, se escolhido); ignorar pede motivo e pode ser desfeito.
- **Envio pela Clicksign** (`src/server/integrations/clicksign.ts` + `signature-clicksign.ts`): com
  `CLICKSIGN_API_TOKEN`, `activeSignatureProvider()` é a Clicksign (API v3; `CLICKSIGN_ENV` = `sandbox` padrão ou
  `producao`). "Enviar para assinatura" confere os nomes (nome e sobrenome, sem números) e o celular quando a
  autenticação é SMS/WhatsApp, cria o envelope (pt-BR, finalização automática, bloqueio após recusa, lembrete a cada 3
  dias), sobe o Word preenchido ou o PDF com os metadados `interos_contract_id`/`interos_number`/`interos_version`, cria
  cada signatário com o papel (`clicksignRole`) e a autenticação, ativa e dispara o e-mail. Falha no meio apaga o
  rascunho. O contrato guarda `signatureDocumentId` e `providerSignerId` em cada signatário; lembrete sai por
  `notifySigner`; gerar de novo, mudar o contrato ou cancelá-lo cancela o documento antigo na Clicksign (melhor esforço).
  O cliente da API repete em 429/5xx e devolve o erro da Clicksign legível.
- **Avisos** (`POST /api/webhooks/clicksign`, `signature-webhook.ts`): `Content-Hmac` conferido com
  `CLICKSIGN_WEBHOOK_SECRET` (503 sem o segredo, 401 inválido). O contrato vem dos metadados (ou do id do documento) e o
  aviso só vale para o envio ATUAL: versão diferente, envelope diferente (`interos_envelope_id` nos metadados; sem ele,
  o id do documento) ou contrato encerrado são ignorados, inclusive dentro da transação. `sign` marca o signatário
  (método `provedor`); `refusal` marca recusado e avisa o dono e o gestor do Financeiro; `auto_close` (logo depois da
  última assinatura) marca quem está no envelope — quem entrou no contrato depois do envio fica pendente e o contrato
  não fecha; `close`/`document_closed` não marcam ninguém (finalização manual com assinatura parcial vira nota + aviso);
  `cancel`/`deadline` viram nota + aviso. O envelope é criado com `deadline_partial_signature_action: canceled` (prazo
  vencido com assinatura parcial cancela em vez de finalizar). "Assinado por todos" sai do estado gravado
  (`ensureSignedAnnounced`): qualquer aviso confere contrato assinado e não anunciado, reserva em transação
  (`signedAnnounceClaimAt`, vence em 2 min) e anuncia uma vez (`announceContractSigned`, compartilhado com o registro
  manual, grava `signedAnnouncedAt`); falha depois de gravar a assinatura é refeita na reentrega. Documento sem contrato
  vai para a caixa de entrada (id `clicksign_<chave do documento>`; todos contam como assinados só no `auto_close`).
  A recusa grava `refusalNoticePending` no signatário junto com o status; a nota e o aviso saem enquanto estiver
  pendente (falha depois de gravar é refeita na reentrega). Todo aviso do envio atual (inclusive recusa, cancelamento e
  prazo) confere se o contrato precisa ser concluído/anunciado.
- **Envio robusto**: falha antes de ativar apaga o rascunho; depois de ativar, o envio fica gravado mesmo se o e-mail
  falhar (o lembrete reenvia); a gravação final é em transação, relendo o contrato — se ele foi assinado ou reenviado
  enquanto o envelope novo era criado (ou cancelado, alterado para nova versão), o envio novo é cancelado na
  Clicksign e o usuário é avisado; o documento anterior
  é cancelado só depois de gravar o envio (ou a versão) novo; o modelo enviado é o mesmo que fica gravado. Chamadas à
  API têm tempo-limite de 20 s; 429/5xx repetem; tempo-limite/falha de rede repete tudo menos POST (criar ou mandar
  e-mail de novo poderia duplicar). Todo cancelamento de envio na Clicksign (reenvio, nova versão, contrato cancelado,
  conflito) que a Clicksign não confirma vira nota no contrato com o envelope a cancelar lá (`cancelClicksignSend`);
  documento já cancelado lá não gera nota; já FINALIZADO gera a nota "já estava finalizado, confira" (os avisos dele
  passam a ser ignorados). Cancelar o contrato e criar versão nova gravam em transação e cancelam o envio EM VIGOR no
  momento da escrita (`writeContractReturningSend`), não o lido no início; alterar itens/condições recusa a gravação se
  o envio, a assinatura, a versão ou o status mudaram desde a leitura. O envio também é desfeito se o conteúdo do
  contrato (itens, valores, condições, signatários) mudou enquanto o envelope era criado.
- **PDF assinado** (`signed_files`, um por envio: `contract_<id>_<envelope>`; aditivo mantém o envelope): ao finalizar, o PDF assinado é baixado (link da API ou do aviso; https, até 20 MB)
  e guardado no INTEROS, porque os links da Clicksign expiram. `GET /api/financeiro/contratos/[id]/assinado` (mesmo
  acesso do documento; se ainda não guardado, busca na hora) e `GET /api/financeiro/assinaturas/entrada/[id]/arquivo`
  (`financeiro.assinaturas.entrada.ver`).
- **Tela**: a aba Configuração mostra a conexão (token, ambiente de testes x produção, segredo dos avisos), o endereço do
  webhook e os eventos a marcar na Clicksign. Sem o token, tudo segue manual com evidência. O ambiente de testes da
  Clicksign não tem validade jurídica. Não há autenticação gov.br na Clicksign (alternativas: ICP-Brasil, biometria).
- **Testar conexão** (`checkClicksignConnectionAction` → `checkClicksignConnection`, chave
  `financeiro.assinaturas.configuracao.testar`, mesma regra de quem vê a aba): os selos só dizem o que está na Vercel; o
  botão consulta a Clicksign na hora, só leitura (`GET /envelopes?page[size]=1` e `GET /webhooks`, 1 nova tentativa e
  10 s por chamada). Diz se a chave foi aceita (401/403 → apagada, errada ou do outro ambiente) e confere os webhooks
  (`src/domain/clicksign-connection.ts`): o do INTEROS (caminho `/api/webhooks/clicksign`) ativo, com os eventos de
  `CLICKSIGN_WEBHOOK_EVENTS` (só `upload` é dispensável), endereço exato em https (barra no fim ou http:// recebem 308,
  e a Clicksign não segue redirecionamento), segredo igual ao `CLICKSIGN_WEBHOOK_SECRET` (comparado no servidor; o
  segredo nunca vai para a tela) e no domínio deste INTEROS. Rota, selo e teste leem o segredo pelo mesmo
  `clicksignWebhookSecret()` (sem espaço/quebra de linha nas pontas), para o teste não dizer "confere" quando a rota
  recusaria. Há sempre UM principal (o melhor para manter: pronto; recebe neste domínio; recebe em outro domínio;
  depois o que dá menos trabalho de corrigir), não o primeiro da lista, e só ele recebe instruções de correção — nunca
  instruções concorrentes. Os demais com o caminho do INTEROS são sobras: neste domínio, "pode apagá-lo"; em outro
  domínio, "se for um endereço antigo deste INTEROS, pode apagá-lo; se for outro sistema, não mexa" (só protocolo,
  domínio e caminho). O principal só sai deste domínio ou dos que já recebem os avisos: um de outro domínio que não
  funciona pode ser outro sistema e nunca recebe instrução de correção ("cadastre o endereço abaixo"). Endereço errado
  pesa mais que inativo + segredo + eventos juntos (o exato sempre é o principal; "edite o endereço" nunca colide com
  outro já cadastrado). Neste domínio cada um aparece como foi cadastrado ("usuário:senha@" trocado por "•••@"; a
  Clicksign não aceita dois iguais; se dois saírem iguais na tela, ganham a posição na lista), para a tela dizer sem
  ambiguidade qual manter, de qual copiar o segredo e qual apagar. Os de outros serviços (ex.: Pluga): só o domínio.

## Central de Atendimento (módulo Comunicação, `src/server/conversations/*`, `/comunicacao`)

Fase 1 da Central omnichannel: WhatsApp e e-mail numa tela só. Nada é duplicado — mensagens continuam em
`communications` (agora com `conversationId` e `address`), o envio continua pelo helper único `sendOrRecord`, o SLA
pelo motor único (`entityType: "conversa"`), as permissões pelo catálogo (`src/domain/permissions/comunicacao.ts`).

- **Conversa** (`conversations`): uma aberta por canal + contato. A chave do contato vem de `src/domain/phone.ts`
  (DDD + 8 últimos dígitos: une o celular com e sem o 9, que o WhatsApp costuma omitir). Id determinístico
  `cv_<hash do contato>_<n>` criado com `createIfAbsent`: duas mensagens simultâneas do mesmo número abrem UMA conversa.
  Status `nova → na_fila | em_atendimento ⇄ aguardando_cliente → encerrada`.
- **WhatsApp de quem não mostra o telefone**: quem usa nome de usuário pode esconder o número, e a Meta manda só o código
  da pessoa ("BR.…"), que vira o `address` (chave `u:<código>`). Cada mensagem guarda o código (`whatsappUserId`; o aviso
  de entrega traz o de quem recebeu pelo telefone): é por ele que quem já conversou com o número à mostra continua na
  mesma conversa. O telefone vale mais que o código: quando aparece, `moveContact` leva as conversas para ele; na troca
  de número, para o código novo. O código é cheio de dígitos e não é telefone: `digitsOnly` dá vazio para ele, e nada o
  compara, mascara ou disca. A pessoa é lembrada pela última conversa em que alguém a identificou. Sem número não há
  envio pelo aparelho (`unreachableReason`): desconectado ou parado, nada sai; fora das 24 h, só modelo aprovado.
- **Entrada** (`inbound.ts`, chamada pelo webhook do WhatsApp): (1) aviso repetido do provedor é ignorado — a
  comunicação tem id derivado do id da Meta; (2) identificação única (`identity.ts`: contato > cliente > lead >
  desconhecido; o lead passa a ser reconhecido; número de mais de um cliente — ex.: o contador de vários — não
  vincula sozinho: a conversa chega sem cliente, com `sharedClientCount`, e o atendente escolhe em «Quem é?», que
  lista todos por empresa, sem nada marcado); (3) conversa encontrada ou aberta e distribuída; (4) chamado aberto
  do cliente recebe a mensagem também (comportamento anterior); (5) registro técnico em `channel_events`.
- **Filas** (`service_queues`, `queues.ts`): criadas na primeira leitura (Suporte N1/N2, Financeiro, Comercial,
  Atendimento geral = padrão) com os usuários ativos de cada departamento; depois o gestor edita em
  `/comunicacao/canais?aba=filas`. Entrada sem menu (fase 1): chamado aberto → Suporte; lead → Comercial; resto → padrão.
  Distribuição pura em `src/domain/conversations.ts#pickAssignee` (menor carga, rodízio, responsável primeiro, manual),
  só para quem está **online** e abaixo do limite. Roda ao chegar mensagem, ao ficar online (`setPresence`), ao
  encerrar/transferir e ao abrir a Central (no máximo a cada 30 s). Fila sem operador: o que espera nela fica visível
  para todos os operadores (ninguém deixa de ver).
- **Janela de 24 h do WhatsApp**: fora dela a Meta recusa texto livre. Com o canal conectado e a janela fechada, o
  operador usa um **modelo aprovado** (botão «Enviar modelo» ou «Novo atendimento» com modelo) ou envia pelo aparelho.
  Cobrança, link do portal e nota fiscal seguem a mesma regra, e o chamado diz antes de escrever o que vai acontecer
  (`getTicketChannelStatus`, a mesma regra de `replyToTicket`).
- **Credenciais do WhatsApp** (`integrations/whatsapp-credentials.ts`): documento `whatsapp` de `channel_connections`,
  segredos cifrados (`vault.ts`), com as variáveis `WHATSAPP_*` de reserva campo a campo. Por virem do banco, o estado é
  assíncrono: `isWhatsappConnected()`, e não `isConnected`. Pausado: nada sai, tudo continua entrando.
- **WhatsApp parado** (`src/domain/whatsapp-health.ts`): ter token e número não quer dizer que envia. O motivo (token vencido,
  sem permissão, bloqueio, número em outra conta, sem cartão…) fica em `channel_connections/whatsapp.problem` e entra por
  dois caminhos: a recusa de um envio, na resposta ou no aviso que chega depois (`noteWhatsappRefusal`), e a leitura do
  número (`checkWhatsappSending`: a cada 5 minutos, ao salvar as credenciais, no «Verificar de novo» e no «Testar
  conexão»). A leitura limpa o tira sozinha; o que só o envio mostra (permissão, registro, nome) sai quando uma pessoa manda
  conferir. `templatesOnly`: só o modelo parou, e a resposta dentro das 24 h segue. Resposta da Meta sobre um token já
  trocado não vale (`since`). Nunca configurado não é parado: aí só existe a via do aparelho.
- **Quem envia** (`whatsappRoute`, em `communications.ts`): regra única para texto livre (só até 24 h da última mensagem do
  cliente) e modelo. Quando a Meta não entregaria, `sendBillingMessage`, `sendInvoice` e `sendPortalLink` recusam com o
  motivo antes de gerar link; com `device: true` a pessoa envia pelo aparelho dela e fica o registro manual; a automação
  registra `nao_enviada` com o motivo. Na tela, o botão que depende da Meta fica inativo, com o motivo escrito ao lado
  (`WhatsappStopNote`), e o que abre o WhatsApp do aparelho continua ativo. Botão colorido inativo é cinza em todo o
  sistema (`button-variants.ts`).
- **Arquivos do WhatsApp** (`media.ts`; guia da Meta em `docs/integracao-whatsapp.md`): `communications.media` nasce
  `pendente`, o webhook responde e baixa o arquivo com `after()`; o que falhar volta no agendador (`media.status` é a
  fila; `nextAttemptAt` é a reserva) até 7 dias. O conteúdo fica em `stored_files` (dono `conversation_media` = conversa,
  teto próprio de 2 GB) e abre por `/api/conversas/<id>/midia/<mensagem>`, com a conversa no escopo da Central, do
  Histórico ou da Central de Comando. Anexo sobe em partes por `/api/conversas/<id>/anexos` e a mensagem sai com id
  `cmout_<arquivo>` (uma vez só). Citação: `replyToExternalId`. Aviso do próprio WhatsApp (troca de número): canal
  `interno`, `templateKey: "aviso_canal"`, sem chamar ninguém. Outro número da conta: só registro técnico.
- **Anexo e link das mensagens enviadas (30/12/2026)**: a cobrança que saiu pela Meta mostra no chat o PDF (abrir e
  baixar) e o link que o cliente recebeu. O PDF do cabeçalho do modelo é guardado depois do envio (`storeSentDocument`:
  `communications.media` + `stored_files`, dono `sent_document` = comunicação; falhar não afeta o envio). Mensagem
  anterior a isso: a rota gera o boleto de novo, se a cobrança ainda tem o boleto daquele envio (`boletoSend.ref`;
  paga também gera). A cobrança sem `conversationId` abre pela conversa em que aparece (`isBillingMessageOf`). O link:
  `sendOrRecord` grava `sealedBody` (texto enviado, AES-256-GCM) quando `body` sai mascarado, e `buildThread` só o abre
  com `comunicacao.central.link-cliente.ver` (padrão: gestão e Financeiro; ele abre o portal do cliente sem senha); sem
  a permissão, aparece o aviso `PORTAL_URL_HIDDEN`. Mensagem antiga não tem como mostrar o link: o token não existe
  mais. Abrir o link pelo chat conta como acesso do cliente ao portal. Na conversa, só o texto da equipe vira link.
- **Nota interna**: `communications` do canal `interno` com `templateKey: "nota_interna"`, ligada só à conversa
  (sem `clientId`: não aparece em outras telas). Transferência grava nota; o SLA continua de onde estava.
- **Escopo** (`comunicacao.central`): "meus" = comigo + sem responsável nas minhas filas (e filas sem operador);
  gestão = empresa. Fora do escopo, a conversa por id responde "não encontrada" (actions e `?conversa=`).
- **Tela**: 3 colunas (lista | conversa | contexto do cliente), atualização automática a cada 15 s com a aba visível
  (fase 1 sem tempo real). Usuário desativado sai das filas e as conversas dele voltam para a fila.
- **Registros técnicos** (`channel_events`): contato mascarado, nunca o texto; retenção de 30 dias (limpeza pelo
  agendador). Leitura em `/comunicacao/canais?aba=registros` (filtros por canal, resultado e busca) e saúde do canal.
- **Variáveis de mensagem** (`src/domain/message-variables.ts`): lista única para modelos ({{n}} ligado a uma variável),
  respostas rápidas (`{contato}`, `{operador}`…) e régua (`{valor}`, `{linkBoleto}`…). Variável sem valor bloqueia o
  envio — nunca sai «{contato}» para o cliente.
- **Modelos do WhatsApp** (`message_templates`, `templates.ts`): id `tpl_<nome>_<idioma>`; sincronizados com a Meta
  (Graph, WABA ID) a cada hora pelo agendador ou no botão; sem a conta configurada, ficam
  como rascunho. Contexto `conversa` (Central) ou `cobranca` (régua: cada etapa de WhatsApp pode apontar um modelo;
  sem valor para alguma variável, a régua cai no texto livre).
- **Respostas rápidas** (`quick_replies`, `quick-replies.ts`): «/atalho» no campo de mensagem; da empresa ou de uma
  fila; contagem de uso.
- **Mensagens automáticas** (setting `central_automaticas`, `auto-messages.ts`): tudo nasce desligado. Menu de
  boas-vindas (a resposta escolhe a fila; regra pura `pickMenuOption` exige o número no começo), fora do horário
  (setting `horario_comercial` + feriados), aviso de posição na fila, cliente sem resposta (lembrete → encerramento) e
  encerramento (o operador pode desmarcar). Só saem pelo provedor conectado e dentro da janela; nunca viram registro
  manual; cada tipo no máximo 1×/12 h por conversa.
- **Agendador** (`scheduler.ts`, `/api/cron/central`, `CRON_SECRET`): pg_cron + pg_net do Supabase a cada 5 min
  (`supabase/agendador-central.sql`, rodado uma vez no SQL Editor com o domínio principal, `interos.com.br`), instalado
  quando o plano da Vercel só agendava uma vez por dia. A chave nasce no Vault (`interos_cron_secret`) e vai para a
  `CRON_SECRET` da Vercel, que é «sensível» (não dá para ler depois de gravada); a variável só vale depois do Redeploy.
  As rotas de agendador usam a mesma guarda (`cronAuthorized`, `src/server/auth/cron-secret.ts`): comparação em
  tempo constante e chave aparada (espaço ou quebra de linha colados junto na Vercel não derrubam o agendador).
  O primeiro uso não dispara mensagens antigas: as automáticas nascem desligadas e, no WhatsApp, só saem dentro da
  janela de 24 h. Passos independentes: menu sem resposta (10 min), transbordo,
  distribuição, posição na fila, cliente sem resposta, limpeza de registros e sincronização de modelos.

- **Histórico** (`history.ts`, `/comunicacao/historico`, tela `comunicacao.historico`): conversas encerradas no escopo
  próprio da tela (operador: as suas; gestor: a equipe; direção: todas). Busca no contato e, com 3+ letras, no texto das
  mensagens do período (até 12 meses, 500 linhas; CSV até 5.000, com proteção contra fórmula). **Reabrir** volta para
  quem atendeu se a pessoa estiver disponível, senão para a fila; o SLA recomeça; recusa se o contato já tem outra
  conversa aberta no canal.
- **E-mail de entrada** (`/api/webhooks/email`): Resend (`email.received` + leitura do conteúdo na API, assinatura Svix
  com `RESEND_WEBHOOK_SECRET`) ou formato próprio/Postmark com `EMAIL_INBOUND_TOKEN`. Corta a parte citada, ignora
  respostas automáticas e e-mails do próprio remetente. A conversa guarda o assunto e o Message-ID do cliente: a
  resposta sai «Re: <assunto>», encadeada (`In-Reply-To`), com `reply_to` = `EMAIL_REPLY_TO` e a assinatura do operador.
- **Por pessoa** (`User.central`, ficha do usuário › Atendimento na Central, chave `comunicacao.canais.filas.editar`):
  recebe ou não conversas, filas (em `service_queues.memberIds`), limite próprio e canais (respeitados por
  `pickAssignee`/`isAvailableFor`) e assinatura de e-mail.
- **Cliente 360 › Atendimentos**: conversas do cliente (só metadados), conversas e 1ª resposta média em 90 dias, «Como
  falar com eles» (janela do WhatsApp por número e recusas de comunicação) e «Iniciar conversa».
- **Caixa de Entrada do Marketing**: só mensagens de leads e números desconhecidos (as de clientes ficam na Central),
  com a situação da conversa; assumir aqui assume a conversa.
- **Chamado**: aviso da conversa de origem; resposta por WhatsApp/e-mail sai pela conversa da Central do contato
  (`replyFromTicket`), então a resposta do cliente volta para a mesma conversa e o Cliente 360 vê tudo.
- **Ativação dos canais** (`activation.ts`, `/comunicacao/ativacao`, fase 0): checklist lido da configuração real
  (existência das variáveis, nunca os valores; mensagens recebidas; filas; última execução do agendador, gravada em
  `central_agendador.lastRunAt`) e a **política de gravação** (`politica_gravacao`: aviso, retenção, quem ouve, motivo).
- **Pausas** (fase 2): presença `pausa` com `User.pauseReasonKey` (motivos em `central_pausas`, aba Canais › Motivos de
  pausa). Em pausa, a distribuição não entrega conversa (só `online` recebe).
- **Ligar da conversa** (botão «Ligar» no cabeçalho, `call-button.tsx`, chave `comunicacao.ligacoes.ligar`): números
  conhecidos (`ConversationDetail.call`: o da conversa no WhatsApp, contato, telefone do chat, lead, cliente e demais
  contatos; `callNumbers` em `domain/conversation-call.ts`) ou outro digitado. Com o softphone pronto
  (`softphone-bridge.ts`), a ligação sai por ele com o parâmetro `conversation` e a rota outgoing grava
  `conversationId` (só se a conversa estiver no escopo de quem liga). Sem telefonia, abre o `tel:` do aparelho e o
  atendente registra o resultado (`registerConversationCall`: voip, `status: "manual"`). Na conversa, toda ligação
  vira um registro com ícone de telefone (`callThreadText`), nunca mensagem.
- **Aba Equipe na Central** (`?painel=equipe`, quem tem `comunicacao.central.distribuir`): `getTeamNow` (o mesmo
  cálculo da Central de Comando, no escopo da Central) mostra estado, carga/limite e as conversas de cada atendente.
  Ações: passar para outra pessoa e devolver para a fila (`redistributeConversation`, com nota; a fila é distribuída
  na hora e a tela diz para quem foi) e liberar o atendente (`releaseOperator`: devolve todas as conversas abertas
  para a fila e, se marcado, deixa a pessoa «Ausente» para sair da distribuição).
- **Central de Comando** (`supervision.ts`, `/comunicacao/supervisao`, tela `comunicacao.supervisao`, escopo: equipe do
  gerente; direção, empresa): indicadores do dia, operadores (estado, pausa, carga, conversas), filas e gargalos,
  conversa acompanhada ao vivo com **sussurro** (nota `templateKey: "sussurro"` + aviso ao operador), assumir e
  **escalar** (`Conversation.escalatedAt`: topo da lista). **Registro de supervisão** em `supervision_logs` (acompanhar
  conta o tempo por batimento de 60 s da tela; intervalo > 2 min abre outra sessão). **Painel para TV** em
  `/comunicacao/supervisao/tv`.
- **Alertas do gerente** (`central_alertas`, desligados por padrão; passo do agendador): fila cheia, SLA em risco,
  cliente sem resposta e pausa longa, como notificação ao gestor do operador ou do departamento da fila (sem gestor,
  admins), cada um no máximo a cada `repeatMinutes` (estado em `central_alertas_estado`).
- **Telefonia** (fase 3, `src/server/telephony/*`, adaptador `src/server/integrations/twilio.ts`): ligação = comunicação
  `voip` com id `call_<hash do CallSid>` (avisos repetidos não duplicam), `callStatus`, números, fila, gravação e
  recado. Rotas da Twilio em `/api/voice/{incoming,outgoing,dial-result,voicemail,recording}` (assinatura
  X-Twilio-Signature conferida). Recebida: no horário e com alguém disponível (ramal + online + atende na Central, nas
  filas do número) toca em todos; senão, correio de voz. Softphone no navegador (`@twilio/voice-sdk`, token em
  `/api/voice/token`; links `tel:` do INTEROS ligam por ele), transferência direta para ramal ou número. Gravações
  servidas por `/api/voice/recordings/<acesso>` depois de `openRecordingAction` (escopo, política, motivo e registro em
  `recording_access_logs`); o agendador apaga as vencidas. Telas: Ligações, Correio de voz e PABX (ramais, números,
  horários, provedor e tarifas, qualidade, histórico de mudanças e acessos às gravações).
- **Supervisão de ligações** (fase 4, `src/server/telephony/monitor.ts`): a ligação começa como ponte simples; quando o
  gerente pede para ouvir (Central de Comando › Ligações em andamento), a perna filha é redirecionada para a conferência
  `sup_<id>` e a principal entra nela pelo `dial-result` (estado em `Communication.monitor`: movendo → ativa →
  encerrada). O softphone do gerente liga com o parâmetro `monitor` (rota outgoing confere a permissão
  `comunicacao.supervisao.ligacoes`) e entra mudo; os modos mudam o participante pela API (ouvir = mudo, sussurrar =
  coaching só para o atendente, entrar = fala com todos). O atendente vê no softphone quem está e em que modo
  (`callMonitorNoticeAction`). A conferência é gravada como segunda parte (`recordingParts`); a duração final soma o
  antes e o depois. Cada modo vira uma linha no registro de supervisão; `/api/voice/monitor-end` fecha quando o gerente
  sai.
- **Relatórios da Central** (fase 4, `src/server/reports/central.ts`, na Central de Relatórios): «Atendimentos por
  fila» (conversas e ligações recebidas, 1ª resposta, atendimento médio, perdidas) e «Ligações e custo de telefonia»
  (custo estimado = minutos iniciados × tarifa do PABX; manuais sem custo).
- **Envio agendado de relatórios** (`src/server/reports/schedules.ts`, coleção `report_schedules`, passo do
  agendador): diário, semanal ou mensal, período relativo (ontem, semana anterior, mês anterior…), CSV/XLSX/PDF, só
  para pessoas do INTEROS. Cada destinatário recebe o relatório montado com o próprio acesso (quem não vê o tipo é
  pulado); se quem agendou perde a exportação, o envio pausa. Sem e-mail configurado, vai como notificação com o link.
- **Novos canais** (fase 5): `ConversationChannel` = whatsapp, email, instagram, messenger, telegram, chat
  (`src/domain/channels.ts`). Nos canais por id (Instagram, Messenger, Telegram, chat) a chave de contato é
  `<prefixo>:<id do provedor>` (`ig:`, `fb:`, `tg:`, `ch:`), nunca comparada com telefone/e-mail; a pessoa é
  reconhecida pela conversa anterior do mesmo id já identificada (ou, no chat, pelo e-mail/telefone do formulário).
  Envio pelo `sendOrRecord` (`channelConnected`/`deliver` em `src/server/integrations/communications.ts`). Canal que
  nenhuma fila atende cai na fila padrão.
  - **Instagram e Messenger** (`src/server/integrations/meta-social.ts`): conexão pela tela com o login da Meta
    (`/api/integrations/meta/callback`, «state» em cookie); o token da página fica cifrado em `channel_connections`
    (`src/server/integrations/vault.ts`, AES-256-GCM). Webhook `/api/webhooks/meta` com assinatura do App Secret.
    Janela: 24 h normal; até 7 dias com a etiqueta HUMAN_AGENT; automáticas só nas primeiras 24 h.
  - **Telegram** (`src/server/integrations/telegram.ts`): token do bot colado na tela; o INTEROS registra o webhook com
    segredo próprio (conferido em `/api/webhooks/telegram`). Só conversas privadas.
  - **Chat do site** (`src/server/conversations/site-chat*.ts`): `<script src="/chat/widget.js?k=…">` no site abre um
    iframe `/chat/embed` (HTML próprio, CSP com nonce e `frame-ancestors` dos sites permitidos). API pública
    `/api/chat/{start,messages}`: token HMAC do visitante, limites por IP (hash) e por minuto, e o visitante só vê as
    mensagens do canal `chat` das conversas dele (nota interna e sussurro nunca saem).

## Integração com o ERP Intercert (`src/server/erp/*`, `src/domain/erp/*`, aba Módulos ERP da ficha)

Visão completa, decisões, homologação e ativação gradual em `docs/central-de-produtos.md`. Pontos que valem para quem
mexer no código:

- **Inerte sem configuração.** `getErpConfig()` devolve `null` sem `ERP_INTERCERT_URL` + `ERP_INTERCERT_AMBIENTE`; toda
  leitura e toda escrita passam por ele. A aba mostra o que falta; a rotina e o painel de Integrações não fazem nada.
- **Cliente HTTP único** (`http.ts`): envelopes `{data, meta}` e `{erro}`/`{error}`, `X-Request-Id`, idempotência,
  assinatura HMAC (`signature.ts`), repetição só em falha temporária, `redirect: "error"`, `setErpFetch` para testes.
- **Licença = retrato completo** (`changes.ts`): `reviewLicenseChange` (plano puro de `domain/erp/license.ts` +
  simulação) → `submitLicenseChange` (transação: alteração aberta, versão base, nova versão) → `sendLicenseChange`
  (marca o envio sob trava e não envia o que foi cancelado) → `finish`/`failed` → `reconcileChange` pelo histórico do
  ERP. O id da alteração é o `X-Interos-Event-Id`; nova tentativa reenvia o mesmo corpo. Primeira licença exige a
  leitura do ERP; desligamento exige a simulação.
- **Concorrência**: uma alteração aberta por empresa; `baseVersion` conferida na transação (`versao_mudou`).
- **Estados** (`domain/erp/status.ts`): comercial × operacional × sincronização → rótulo principal; a Torre
  (`domain/erp/tower.ts`) separa módulo desativado, sem movimento e dado indisponível.
- **Rotina**: passo "ERP Intercert" do agendador de 5 minutos (`sweep.ts`): reenvios só de licença do ambiente
  configurado e conferência do catálogo a cada 6 horas.
- **Avisos do ERP** (`inbound.ts`, `POST /api/webhooks/erp`, isento de sessão em `exemptions.ts`): assinatura
  `X-ERP-Signature` com `ERP_INTERCERT_SEGREDO_EVENTOS` (sem ele, 503); `receiveErpEvent` reserva o registro em
  `erp_events` numa transação (id = ambiente + hash do `eventId`; repetida = 200 sem refazer; em andamento há menos de
  2 min = 503; depois disso é retomada) e só então processa. Licença aplicada/recusada chama `reconcileChange` (a verdade
  é o histórico do ERP); pedido de módulo e limite viram tarefa com id fixo (`createTaskInternal({ id })`, que só cria
  se o id não existe) e linha no histórico (`erp.module_requested`, `erp.limit_reached`, `erp.license_transition`,
  uma vez por registro). `sync.stale` fica em um registro por empresa. Detalhes em `docs/central-de-produtos.md`,
  seção 17.
- **Permissões**: seções `operacao.clientes.erp.ver`, `erp-historico.ver`, `erp-torre.ver`; ações `erp.alterar`,
  `erp.aprovar`, `erp.provisionar`, `admin.integracoes.erp-catalogo`, `admin.integracoes.erp-reprocessar`.
- **Testes**: `tests/erp/*.test.ts` (puros e cliente HTTP), `tests/erp/erp-changes.dbtest.ts` (serviço contra o ERP
  simulado de `tests/erp/fake-erp.ts`) e `tests/erp/erp-events.dbtest.ts` (avisos do ERP pela função do webhook).

## Gestão de Produtos (`src/server/products/*`, `src/domain/products/*`, abas de /admin/produtos)

Camada comercial por cima do catálogo do ERP (fases 7 e 8 da Central de Produtos; visão de negócio em
`docs/central-de-produtos.md`, seção 16).

- **Catálogo em uso.** `getCommercialCatalog()` usa o catálogo do ERP importado no ambiente configurado; sem a
  integração ligada, usa o **catálogo de referência** embutido (`src/server/products/catalog-reference.json`, só no
  servidor): cópia enxuta do catálogo v2 do ERP, na mesma versão e com o mesmo conteúdo comercial, sem rotas,
  permissões e descrições. A cada versão nova do ERP, refazer com
  `npx tsx scripts/catalog-reference.ts <catalogo-modulos-erp-v2.json do ERP>`. A tela sempre diz qual está em uso. Os
  códigos são os do ERP: fichas, preços e pacotes continuam valendo quando o catálogo oficial chegar; ficha com código
  que saiu do catálogo aparece como "fora do catálogo" para revisão.
- **Coleções.** `product_modules` (id = código da unidade comercial; ficha + versões de preço embutidas) e
  `product_packages` (pacote + versões embutidas). Migration `20261126120000_gestao_produtos.sql`.
- **Versões (preço e pacote).** Nunca reescritas: nova versão começa hoje ou depois e depois do início da última ativa
  (linha do tempo simples); `validTo` é derivado da próxima (`withValidity`). Só se cancela versão que começa hoje ou
  depois (fica no histórico; a anterior volta a valer). Toda gravação lê e escreve o documento dentro de
  `runTransaction` (a leitura trava o documento): duas versões para a mesma data ao mesmo tempo, uma vale.
- **Modelos de preço.** fixo; por quantidade (base com N incluídas + valor por unidade adicional); por faixa (valor da
  faixa em que a quantidade cai). Implantação é cobrança única. Valores em reais com 2 casas (`money`).
- **Sem cobrança dupla** (`quote`, roda na tela e no servidor): unidade do pacote não é cobrada de novo; dentro do
  pacote só a quantidade além da incluída (por quantidade: unidades adicionais; por faixa: diferença para a 1ª faixa);
  sem ficha "à venda" ou sem preço vigente = linha "sem preço" e total incompleto (nunca se inventa preço); não
  homologada ou descontinuada = indisponível; dependências técnicas e comerciais que faltam são apontadas, não
  incluídas sozinhas.
- **Regras de gravação.** "À venda" só para unidade que o ERP vende (`isUnitSellable`); dependência comercial só de
  unidade do catálogo e nunca dela mesma; pacote nasce em definição, nome único (sem acento e caixa) e só com unidades
  do catálogo; "à venda" exige versão vigente ou agendada sem código fora do catálogo.
- **Acessos.** Abas por seção (`admin.produtos.modulos.ver`, `.pacotes.ver`, `.simulador.ver`) e ações
  `admin.produtos.modulos.editar` (ficha), `admin.produtos.modulos.precificar` (versões de preço, sensível) e
  `admin.produtos.pacotes.editar` (pacotes, sensível). Padrão: administrador; libere por perfil (ex.: diretoria vê e
  simula).
- **Auditoria.** Eventos `product_module.updated`, `product_price.created/cancelled`, `product_package.created/updated`
  e `product_package.version_created/version_cancelled`, com o antes e o depois em `payload.changes`.
- **Importação da planilha de cadastro** (`src/server/products/import/*`, `import-actions.ts`, botão "Importar
  planilha" na aba Produtos; regras de negócio em `docs/central-de-produtos.md`, seção 25). As etapas:
  - `workbook.ts` confere o zip e lê só as abas e faixas do modelo, com valores simples (resultado da fórmula, texto do
    link).
  - `parse.ts` valida as células por posição, com o cabeçalho conferido (`layout.ts`, modelo 1.0).
  - `plan.ts` compara com o cadastro (`state.ts`) e monta o plano por registro: criar, alterar com de → para, ou sem
    mudança. Também confere as permissões de cada gravação e calcula a impressão digital (`planDigest`).
  - `apply.ts` grava pelos mesmos serviços das telas: `createCatalogProduct`/`updateCatalogProduct`
    (`src/server/admin/product-service.ts`), `saveProductFiscal`, `saveTemplate`, `saveStockItem` e os de
    `src/server/products/service.ts`. Emite também o resumo `product_import.applied`.

  Sem estado entre prévia e gravação: a gravação reenvia o arquivo e o servidor recalcula o plano. A gravação só
  acontece se a impressão digital for igual à da prévia. Não há transação única: a idempotência (casa por código, SKU
  e nome) torna a reimportação o caminho de recuperação. Chave `admin.produtos.importar` (sensível); cada gravação
  exige também a chave da tela correspondente (`checkedIn` no catálogo). A página tem `maxDuration` de 300 s.
- **Modelo da planilha** (botão "Baixar modelo"; rota `GET /api/produtos/modelo`, `?modelo=vazio` para o em branco;
  regras em `docs/central-de-produtos.md`, seção 25.1):
  - `template.ts`, `template-sheets.ts` e `template-kit.ts` geram o .xlsx com ExcelJS a partir do `layout.ts` do
    importador. Antes de entregar, conferem cada coluna e faixa de linhas contra o layout: as duas pontas não divergem
    em silêncio.
  - `export.ts` converte o cadastro (`loadImportContext` em `state.ts`, o mesmo estado da prévia) em células no
    vocabulário do leitor e anota no Leia-me o que ficou de fora.
  - A garantia de que baixar e importar sem mexer não muda nada é testada em `tests/products/template.test.ts` e em
    `import.dbtest.ts`.
  - Mesma chave do importador. Cada parte além dos produtos exige também a permissão de ver a tela dela. Sem evento
    de auditoria, como a exportação de relatórios.

## Qualidade
- `npm run lint && npm run typecheck && npm test && npm run check:access && npm run build` devem passar antes de considerar uma entrega pronta.
- Banco local: Postgres 15+ e `DATABASE_ADMIN_URL=postgres://postgres@127.0.0.1:5432/interos npm run db:local`
  (aplica o stub do Supabase e as migrations); `.env.local` com `DATABASE_URL=postgres://interos_app:local@127.0.0.1:5432/interos`.
  Seed: `npm run seed`. Dev: `npm run dev` (porta 3000) com `NEXT_PUBLIC_DEMO_MODE=true` para o acesso rápido (o
  login por senha exige um projeto Supabase). Usuário demo local: `hercules@intercert.com.br` / `interos123`. Abra
  por `http://localhost:3000`: por `127.0.0.1`, o Next 16 bloqueia os recursos de desenvolvimento de outra origem e a
  página não hidrata (os botões não respondem).
