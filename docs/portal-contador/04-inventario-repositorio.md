# Portal do Contador — Inventário do repositório (etapa 1)

Documento da etapa 1 da seção 4 de `docs/portal-contador/00-prompt-original.md`. Registra o que o Interos e o ERP
Intercert já têm, o que se reutiliza, o que precisa de extensão e as armadilhas que quebrariam as cinco regras da
seção 1.1. Não desenha a fundação. Sugestão vem marcada [PROPOSTA]; o que não pôde ser provado vem marcado
[NÃO CONFERIDO].

## 0. Escopo e método

| Item | Valor |
| --- | --- |
| Interos | `/home/user/interos`, commit `ea15ec4`. Os commits seguintes até `e01dab5` só acrescentam documentos e imagens em `docs/portal-contador/`: as citações de código valem nos dois |
| ERP Intercert | `/home/user/martinsphilippes/intercerterp`, commit `1fca43b`, somente leitura |
| Fontes | 15 relatórios de leitura: R01 a R12 (Interos) e E01 a E03 (ERP) |
| Com verificação independente prévia | R06 (catálogo comercial), R10 (IA), E01 (API do ERP), E02 (escritório contábil no ERP) |
| Sem verificação prévia | R01 a R05, R07 a R09, R11, R12 e E03 |
| Executado nesta etapa | Nada: sem build, testes, seed nem servidor. Só leitura de arquivos e buscas |

Linha de base do Interos antes de qualquer mudança (logs gerados antes desta leitura, no mesmo commit):

| Verificação | Resultado |
| --- | --- |
| `npm run lint` | ok |
| `npm run typecheck` | ok |
| `npm test` | 913 testes em 69 arquivos, todos passando |
| `npm run check:access` | 0 pendências ("Cobertura completa") |

O que reconferi. Reabri no código as afirmações que sustentam as seções 1, 2, 3 e 6, começando pelos relatórios
sem verificação. Foram mais de 150 afirmações, em mais de 100 arquivos dos dois repositórios, mais as contagens
refeitas por busca: leituras de `users` e de `clients`, chamadas de `list()` sem filtro, rotas, handlers, isenções,
mocks de banco e operações da API do ERP.

| Relatório | O que foi reaberto nesta etapa |
| --- | --- |
| R01 | cookie e guardas (`session.ts`), rota de sessão, `authAdmin`, proxy, `safeNext` (duas cópias), destinos `/meu-dia`, PWA, modo demonstração, buscas por MFA e sessão delegada |
| R02 | regras `"all"`, I4, I6, modo restrito, precedência em `effective()`, os cinco pontos sem público, `check:access` (regex, alias, guardas), testes congelados |
| R03 | layout `(app)`, catch-all, `TopBar`, `AppShell`, busca global, `hrefAccessMap`, notificações, presença |
| R04 | `db.ts` (`getById`, `list`, `create`, `update`, `remove`, `batchSet`), `docdb.ts` (escritas), política RLS, contagens de `list()`, `schema.test.ts`, e2e, mocks de banco, seed |
| R05 | `findDuplicates`, `createClient`, `replaceDoc`, `addressSchema`, `erp_links`, leituras de `clients` |
| R07 | funções de `api-*.ts`, chamadores, conversão de centavos, credencial por família, mensagens de erro, avisos a aprovadores |
| R08 | `sourceKey`, `mensalidade_n`, estorno, título de comissão, `payment_events`, provedor, recorrência de títulos, `roundCents`, visibilidade de comissão |
| R09 | projeção do Portal do Cliente, `StoredFileOwnerKind`, 403 de documentos, `writeZip`, `report.exported`, handlers `"*"`, agendadores, `runReportSchedule` |
| R11 | validação da origem, `findMatchingClient`, herança de `leadId`, gate de MQL e pontuação do seed |
| R12 | contagem de leituras de `users`, 19 dos 22 pontos de vazamento (ao menos em parte), drawer e esquema de usuário, `sendEmail`, documentos citados |
| E03 | rota de certificado, famílias de escopo, `requireSellerNode`, regras §22/§43/§45/§46, Tela 67, `findDuplicates` e renovações da rede, ausência de extrator, contagem de linhas |
| E01, E02 (spot) | admin sem convite, reenvio de convite, entrega do link, código de vínculo, leitor somente consulta, entrega de pacote, contagem das 46 operações |

Coluna de evidência. "conferido" = reabri o arquivo e a linha nesta etapa. "do relatório" = vem do relatório citado,
sem reabrir. Nos relatórios R06, R10, E01 e E02, "do relatório" já passou por um segundo leitor.
Caminhos sem prefixo são do Interos; `ERP:` indica o repositório do ERP.

Correções em relação aos relatórios (este documento já traz o texto corrigido):

| # | Relatório | Antes | Depois | Evidência |
| --- | --- | --- | --- | --- |
| 1 | R07 | "A Torre devolve todos os blocos, contratados ou não" (armadilha da regra 3), apoiada no comentário do cliente do Interos | Com licença v2 aplicada, bloco de módulo não contratado vem `null` no `resumo` e a rota própria responde `409 modulo_nao_contratado`. Item suspenso, vencido ou `read_only` continua "contratado". Empresa sem licença, sem controle de módulos e sem contrato de provisionamento recebe tudo. O comentário `src/server/erp/api-torre.ts:4-6` está desatualizado | `ERP:src/domain/tower/handlers.ts:18-31`; `ERP:src/domain/tower/common.ts:212-215`; `ERP:src/domain/tenancy/contracted.ts:5-16`, `:20-24` (conferido) |
| 2 | R04 | "287 chamadas `list(COLLECTIONS.x)` sem filtro, de 767" | 321 chamadas sem opções, em 287 linhas, de cerca de 800 chamadas `list(COLLECTIONS.…)` em `src` | busca por expressão regular (conferido) |
| 3 | R05 | "28 leituras internas que listam a coleção `clients` inteira" | 31 leituras sem filtro em 20 arquivos, 27 fora de `src/server/clients`. A única leitura filtrada é `src/server/erp/companies-overview.ts:47` | busca (conferido) |
| 4 | R04 | Mock de `@/server/db` "copiado em 11 arquivos" | 12 arquivos: os 9 `guards-*`, `scope.test.ts`, `sla/department-defaults.test.ts` e `auth/session-cookie.test.ts` | busca (conferido) |
| 5 | R01 | "73 chamadas `list<User>(COLLECTIONS.users …)`" | 74 leituras em lista em 54 arquivos (73 `list` e 1 `recent`, da busca global); 52 sem filtro | busca (conferido) |
| 6 | R09 | "Dezenove [rotas] chamam `requireApiPermission`" | 19 chamadas em 15 arquivos de `src/app/api` (19 handlers guardados = 43 contados − 24 isentos) | busca (conferido) |

### 0.1 Atualização: o PR #57 entrou no `main` depois desta leitura

A leitura foi feita sobre `ea15ec4` (base `4b8d247`). Depois dela entrou no `main` o PR #57, "trava de sessão (acesso
rápido sem ERP e sem gestão de logins)", trazido para este branch em `340f583`. Ele não toca o catálogo do portal nem
as coleções, mas muda a sessão e o login. O que muda neste inventário:

| Item | Antes (o que este documento registra) | Depois do PR #57 |
| --- | --- | --- |
| Cookie de sessão (F10, seção 4.1) | `{ uid, iat, exp }` em `session.ts:46-50` | `{ uid, iat, iatMs, exp, via }` em `session.ts:64-70`; `via` (`auth` ou `demo`) vai no trecho assinado; `createSession` exige a marca; cookie sem ela é tratado como não verificado |
| Resolução da sessão (seção 4.1) | `getCurrentUser` em `session.ts:128-157` | `session.ts:160-191`, com `withSessionLock` no fim: em produção, sessão que não é `auth` perde as chaves do ERP e da gestão de logins, papéis e perfis (`src/server/auth/session-lock.ts`) |
| Acesso rápido em produção (X13, A5.1, T10) | entra como qualquer usuário ativo, sem senha | continua entrando, agora sem ERP e sem gestão de logins. A arquitetura registra que o acesso rápido está ligado em produção e que "o resto do INTEROS continua aberto a qualquer visitante" enquanto ele estiver (`docs/arquitetura.md`, "Trava de sessão"). Para o portal: pré-requisito de produção (`03`, seção 1.3) |
| Revogação (A2.6) | senha trocada pela própria pessoa não revoga cookies antigos | a entrada por link de e-mail e a tela de nova senha cortam as sessões anteriores ao início da entrada (`src/server/auth/session-revocation.ts`, `revokeSessionsBefore`; `/api/auth/session` responde 409 se o corte for posterior). Continua valendo: `sessionsRevokedAt` é da pessoa inteira e sair só apaga o cookie |
| Microsoft (T3) | o tenant aceita contas externas? | a arquitetura exige o provedor restrito ao tenant da empresa: o contador entra com e-mail e senha (`03`, D-A4) |
| Contagens do catálogo (V1, V9, seção 8) | 319 ações, 579 chaves; 373 funções `use server` | 320 ações e 580 chaves (nova `admin.integracoes.erp-testar`); 374 funções `use server` |

As citações de linha deste documento para `src/server/auth/session.ts`, `src/app/api/auth/session/route.ts`,
`src/server/auth/auth-admin.ts`, `src/server/auth/supabase-identity.ts`, `src/server/auth/demo-actions.ts`,
`src/server/admin/actions.ts`, `src/components/auth/reset-password-form.tsx` e `src/components/auth/session-client.ts`
referem-se a `4b8d247`; esses arquivos mudaram. As conclusões sobre o isolamento não mudam: a sessão interna continua
lendo só `interos_session` e só a coleção `users`.

## 1. Fatos do código da seção 1.2

| # | Fato (como a especificação escreve) | Veredito | Evidência | O que muda para o portal |
| --- | --- | --- | --- | --- |
| F1 | Os módulos inicio, operacao e performance têm regra padrão "all". Um papel "contador" em ROLE_KEYS enxergaria Meu Dia, Clientes 360º e Tarefas. | Confirmado | `src/domain/permissions/inicio.ts:14`, `operacao.ts:14`, `performance.ts:14`; telas Meu Dia (`inicio.ts:28`), Tarefas (`operacao.ts:24`) e Clientes (`operacao.ts:229`) com `rule: "all"` (conferido). Papel novo recebe de 75 a 87 chaves internas, conforme o departamento (do relatório R02, execução em memória) | Papel novo não isola. `financeiro.valores` e `gestao.relatorios` também abrem a qualquer papel (do relatório). Com papel existente, Clientes 360º tem escopo "empresa" (`operacao.ts:545-556`, conferido); com papel novo cai em "meus" (`src/server/auth/permissions.ts:165-171`, conferido), mas a tela e o cadastro seguem abertos. Exige o passo zero da seção 1.3 |
| F2 | O invariante I4 proíbe negar inicio.acessar e inicio.meu-dia.ver. O modo restrito também mantém o módulo Início. | Confirmado | `src/server/auth/invariants.ts:30`, `:209-214`; `src/server/auth/permissions.ts:73`, `:219-226` (conferido) | I4 vale na gravação de perfil e exceção, não na resolução: um passo zero dentro de `resolvePermissions` não é barrado. O modo restrito isenta o módulo inteiro. A Visão geral do portal precisa de proteção equivalente para o parceiro [PROPOSTA] |
| F3 | ACCESS_DENIED_REDIRECT, a página inicial, o proxy, o login e o manifest mandam todo mundo para /meu-dia. | Confirmado, com nuance | `src/server/auth/session.ts:31`; `src/app/page.tsx:6`; `src/proxy.ts:26` (só em `/login` com cookie, `:18`); `src/app/(auth)/login/page.tsx:21`; `src/app/manifest.ts:9`. Também `src/components/auth/login-form.tsx:63`, `oauth-return.tsx:12-15`, `:36`, `reset-password-form.tsx:59`, `public/sw.js:69`, `:80`, `:87` e 18 `redirect(ACCESS_DENIED_REDIRECT)` em 17 páginas (conferido) | Quatro nós do Financeiro têm destino próprio (`src/domain/permissions/financeiro.ts:971`, `:1124`, `:1160`, `:1304`, conferido): o destino é por tela, não por público. Com o passo zero e esses pontos intactos, `/meu-dia` nega e redireciona para si mesmo (`src/app/(app)/meu-dia/page.tsx:32`, conferido): laço |
| F4 | safeNext, no login e no retorno do OAuth, aceita qualquer caminho interno. | Confirmado | `src/app/(auth)/login/page.tsx:13-17`; `src/components/auth/oauth-return.tsx:12-15` (conferido) | As duas cópias divergem: só a do OAuth recusa `/\`. As duas rodam antes de se saber quem é o usuário. A restrição ao portal tem de acontecer no servidor, depois da sessão criada. Sem teste hoje (V33) |
| F5 | src/app/(app)/layout.tsx só chama requireUser() e monta o AppShell com busca global, notificações, presença e softphone. | Parcial | `src/app/(app)/layout.tsx:14` (única guarda), `:17-25` (menu e links), `:26` (presença só gestores e 4 papéis), `:30` (contagem do sino), `:56` (mapa de rotas), `:60` (softphone só com Twilio e chave); `src/components/layout/top-bar.tsx:88`, `:94` (busca e sino sempre) (conferido) | O essencial confirma: o layout não confere chave nem público. Presença e softphone são condicionais. O portal não reaproveita o `AppShell` (seção 4.3) |
| F6 | User.role e User.departmentId são obrigatórios e descrevem a equipe interna. As regras do catálogo avaliam papel e departamento. | Confirmado | `src/domain/types.ts:269-270`; `src/server/admin/schemas.ts:58-59`; `src/domain/permissions/rules.ts:49-61` (conferido) | A obrigação é do TypeScript e do zod; o banco é `jsonb`. As nove formas da DSL não leem público, escritório nem vínculo. Papel ausente nega `{ role }`, mas `"all"` passa (`rules.ts:50`) |
| F7 | O Interos roda com uma organização só (ORG_ID é constante do processo). organizationId não separa um escritório do outro. | Confirmado | `src/server/db.ts:15`, `:45-56`, `:100`; `src/domain/constants.ts:534` (conferido) | O recorte por escritório é camada nova sobre `db.ts`, com o escritório em todo documento do portal [PROPOSTA] |
| F8 | A ativação de módulos de hoje é por organização (organizations.inactiveModules), não por escritório. | Confirmado | `src/domain/types.ts:238-243`; `src/server/auth/permission-store.ts:37`; `src/server/auth/permissions.ts:245-247` (conferido) | O resolvedor recebe o conjunto ativo por chamada (`permissions.ts:52-61`, do relatório): aceita um conjunto por requisição; só a fonte é por organização. A granularidade é o módulo de topo |
| F9 | Não existe cadastro de escritório parceiro. "Contador" e "parceiro" aparecem hoje só como canal de lead e como segmento comercial dos pacotes do ERP. | Parcial | Nenhuma coleção de escritório em `COLLECTIONS` (`src/domain/types.ts:28-185`, do relatório). Canal de lead `types.ts:455-457`; segmento `src/domain/products/commercial.ts:45` (conferido) | O "só" não é exato: também canal de campanha (`src/components/marketing/marketing-model.tsx:40-41`), tipo de empresa na criação no ERP (`src/server/erp/provisioning.ts:83`; `src/server/erp/actions.ts:287`) e `ErpLink.erpKind` (`src/domain/erp/types.ts:72`) (conferido). Hoje um escritório só existe como `Client` comum |
| F10 | Não existe sessão delegada nem tour de boas-vindas para reaproveitar. | Confirmado | Cookie só com `{ uid, iat, exp }` (`src/server/auth/session.ts:46-50`); buscas por `impersonat`, `onBehalfOf`, `joyride`, `tourSeen` sem resultado (conferido). `src/lib/intro.ts` é a abertura em vídeo, sem passos (do relatório R03) | Há três caminhos de "agir como outro", nenhum auditado como sessão delegada: acesso rápido da demonstração, senha redefinida pelo administrador e `currentUserFor` (seção 6, regra 5) |
| F11 | /portal/[token] já é o Portal do Cliente, público. /portal-contador não pode entrar em PUBLIC_PATHS nem ser confundido com ele. | Confirmado | `src/proxy.ts:11`, `:16`; `next.config.ts:17` (conferido) | `/portal-contador` não casa com `/portal`: o limite é a barra. `/portal/contador` casaria, seria público e disputaria `[token]`. O nome "portal" já tem dono: `src/server/portal/`, coleção `portal_links`, eventos `portal.*` (`src/domain/constants.ts:475-477`, conferido) |

### 1.1 Achados que a 1.2 não lista

| # | Achado | Evidência | Efeito para o portal |
| --- | --- | --- | --- |
| X1 | O catch-all `(app)/[...slug]` chama `notFound()` antes da guarda e responde dentro do shell interno | `src/app/(app)/[...slug]/page.tsx:38-41`; `src/app/(app)/not-found.tsx:19` (botão para `/meu-dia`) (conferido) | Toda URL sem rota própria passa pelo layout de `(app)` (sessão, menu, mapa de rotas, sino) e recebe o 404 interno. Vale para `/portal-contador/<inexistente>` se o grupo do portal não tiver catch-all e not-found próprios. Leitura das regras do roteador, sem execução [NÃO CONFERIDO em execução] |
| X2 | 74 leituras em lista da coleção `users`, 52 sem filtro | 74 leituras em 54 arquivos; 22 com `where` (8 por `active`, 11 por departamento ou papel, 3 por e-mail ou gestor) (conferido por busca). Os 22 pontos em que um parceiro apareceria estão na tabela logo abaixo | O parceiro entraria em seletores de responsável, ranking, metas, campanhas, credor de título, Dashboard do Gestor, busca, filas e ramais, signatários, relatórios, automações e acesso rápido. Não existe função central de "usuários internos" |
| X3 | Cinco pontos resolvem permissões só com id, papel e departamento | `src/server/auth/permission-store.ts:68-70` (`permissionsByUser`); `src/server/auth/invariants.ts:34-41`, `:76-82` (`AccessUser`, `permissionsInState`); `src/server/admin/access.ts:59` (`loadAccessState`); `src/server/auth/permissions.ts:321-333` (`defaultPermissionsFor`, `permissionsOf`); `src/server/auth/access-admin.ts:220-228` (`roleDefaults`) (conferido) | Um campo de público no `User` se perde nesses caminhos e o parceiro volta a ser resolvido como interno. O passo zero só vale se os cinco levarem o público |
| X4 | `setPresence` roda com sessão pura; `searchGlobal` pede uma chave que todos têm | `src/server/users/presence.ts:17-45` (só `requireUser`; grava presença, emite `user.updated`, distribui a fila da Central); `src/server/search/actions.ts:15-16` (`inicio.barra-superior.busca.ver`, regra `"all"`); isenções em `src/domain/permissions/exemptions.ts:73-84` (conferido) | O passo zero não alcança `setPresence`. `searchGlobal` só fecha se o Início for negado ao parceiro. Um teste guiado só pelos `guards` do catálogo não exercita as isentas |
| X5 | `loadAccessDocs`, em falha, devolve todos os módulos ativos | `src/server/auth/permission-store.ts:50-53`; `src/server/auth/session.ts:149-156` (conferido) | Escolha feita para não deslogar a equipe. Vínculo, escritório ativo e submódulos do portal não podem pegar carona: no portal, falha de leitura nega |
| X6 | `update`, `remove` e `create` com id não conferem dono | `src/server/db.ts:161-172`, `:174-178`, `:180-182`; `src/server/docdb.ts:500-513` (conferido) | `update` em id inexistente cria documento sem `organizationId`; `create` com id sobrescreve. Alteração e exclusão do portal vão em transação, com leitura travada e conferência do escritório [PROPOSTA] |
| X7 | `list()` sem `where` devolve a coleção inteira e nada impede o uso | 321 chamadas sem opções em 287 linhas (conferido por busca); `eslint.config.mjs` só com as regras do Next e `check:access` sem regra de dados (do relatório R04) | Código do portal não pode reaproveitar consultas internas nem chamar `list()` genérico. Precisa de barreira verificável (seção 4.4) |
| X8 | Pontos cegos do `check:access` | Só `route.ts` sob `src/app/api` (`scripts/check-access/analyze.ts:328`); `export const GET = handle` não conta (`:141-152`; `src/app/api/cron/sweep/route.ts:41-42`); nomes de guarda fixos (`:69-71`); nenhum `layout.tsx` analisado. `src/app/chat/embed/route.ts` e `src/app/chat/widget.js/route.ts` não têm guarda nem isenção e o total fecha em 0 (conferido) | O aceite "check:access cobre o grupo do portal em modo estrito" passaria com rota desprotegida fora de `/api` ou exportada por alias |
| X9 | `hrefAccessMap` manda ao navegador todas as rotas do catálogo, visíveis ou não | `src/server/auth/navigation.ts:61-71` (conferido); 94 rotas (do relatório R02, execução em memória) | Reaproveitado no shell do portal, entrega o mapa das rotas internas. Recortar por público |
| X10 | O escopo de dados interno não recorta escritório | Tela sem `scope` vale "empresa"; `scopeAllows` sem pessoas devolve `true` (`src/server/auth/scope.ts:144`, `:156-163`, do relatório R02) | `resolveDataScope`, `filterByScope` e `canSeeRecord` não servem de barreira do portal |
| X11 | Fora da requisição ninguém revalida usuário nem vínculo | `currentUserFor` não olha `active` nem `sessionsRevokedAt` (`src/server/auth/session.ts:123-125`, conferido); jobs com ator de sistema (`src/server/finance/billing.ts:14`, do relatório R09). Precedente que revalida: `runReportSchedule` (`src/server/reports/schedules.ts:159-170`, conferido) | Job, exportação e entrega de arquivo do portal releem usuário, vínculo e submódulo na execução |
| X12 | Handlers `"*"` e espelho na linha do tempo | Evento com `clientId` grava `clients.lastInteractionAt` (`src/server/events/handlers/client.ts:7-11`) e vai para `timeline_events` salvo `timeline: false` (`src/server/events/emit.ts:96`); handler que falha só grava `meta.handlerErrors`, sem nova tentativa (`emit.ts:116-128`) (conferido) | Ação do portal sobre um cliente mexe em dado e fluxo internos. Crédito ou benefício apoiado só em handler pode se perder |
| X13 | O modo demonstração entra como qualquer usuário ativo, sem senha, e não registra a entrada | `src/server/auth/demo.ts:24-39` (conferido); `src/server/auth/demo-actions.ts:13-22` (do relatório R01); tipos de evento de usuário só `user.created`, `user.updated`, `user.deleted` (`src/domain/constants.ts:321-322`, `:426`, conferido) | Usuário do portal semeado aparece no acesso rápido; um interno entra como contador sem rastro |

Os 22 pontos de X2 (usuário parceiro ativo, gravado em `users`):

| # | Ponto | Evidência |
| --- | --- | --- |
| 1 | Responsável de tarefa | `src/server/tasks/queries.ts:230-235` (conferido) |
| 2 | Reatribuição de etapa da jornada (reusa o item 1) | `src/server/workflow/queries.ts:256-259` (conferido) |
| 3 | Responsável e equipe de implantação | `src/server/implementation/queries.ts:122-126` (conferido) |
| 4 | Usuários ativos do CS | `src/server/cs/queries.ts:65-68` (conferido) |
| 5 | Responsável do lead e da importação | `src/server/marketing/queries.ts:78-88` (conferido) |
| 6 | Ranking individual | `src/server/performance/ranking.ts:87` (conferido) |
| 7 | "Ver colaborador" em Meu Desempenho e Bônus | `src/server/performance/queries.ts:73-90` (do relatório R12) |
| 8 | Participantes de campanha | `src/server/performance/queries.ts:515-524` (conferido) |
| 9 | Metas por colaborador | `src/server/kpis/queries.ts:398-401`, `:536-553` (do relatório) |
| 10 | Credor de título manual | `src/server/commissions/queries.ts:780` (conferido) |
| 11 | Escopo de comissões no formato antigo | `src/server/commissions/queries.ts:65` (do relatório) |
| 12 | Dashboard do Gestor, escopo Empresa | `src/server/management/queries.ts:151` (conferido) |
| 13 | Busca global (resultado "usuario") | `src/server/search/queries.ts:245`, `:391-394` (conferido) |
| 14 | `/admin/usuarios` e índice `/admin` | `src/server/admin/queries.ts:24-28` (conferido); `:87-104`, `:195-218` (do relatório) |
| 15 | Abas Perfis e Módulos (usuários afetados) | `src/server/admin/access.ts:42-66`, `:211-232` (conferido) |
| 16 | Gestor de departamento | `src/server/admin/queries.ts:122-133` (conferido); `src/components/admin/departments-grid.tsx:119-122` (do relatório) |
| 17 | Membros de fila da Central | `src/server/conversations/queries.ts:570` (conferido); `src/server/conversations/queues.ts:123-125` (do relatório) |
| 18 | Ramais do PABX | `src/app/(app)/comunicacao/pabx/page.tsx:36-43` (conferido) |
| 19 | Signatários do lado Intercert | `src/app/(app)/financeiro/contratos/[id]/page.tsx:298`; `src/app/(app)/financeiro/assinaturas/page.tsx:215` (conferido) |
| 20 | Filtro "colaborador" e destinatários de relatório | `src/server/reports/build.ts:1048-1054` (conferido); `src/app/(app)/gestao/relatorios/page.tsx:132-137` (do relatório) |
| 21 | Opções do construtor de processos e das automações | `src/server/process-engine/queries.ts:114-117` (conferido); `src/server/automations/queries.ts:104-120` (do relatório) |
| 22 | Acesso rápido do login | `src/server/auth/demo.ts:24-31` (conferido) |

## 2. Tabela 3.1 conferida

| Contrato | O que a especificação diz que existe | Veredito por item | O que falta de fato |
| --- | --- | --- | --- |
| 1. Carteira | `clients` com documento e responsáveis; Cliente 360 | `clients`: confirmado (`src/domain/types.ts:323-357`; documento `:326`; responsáveis internos `:338-342`, conferido). Cliente 360: confirmado (`src/server/clients/queries.ts:504`, conferido); devolve entidades inteiras e usuários internos (do relatório R05) | Cadastro do escritório e vínculos escritório ↔ cliente e usuário ↔ escritório: confirmado que não existem. Falta também: unicidade por documento (hoje só aviso, `src/server/clients/actions.ts:102-127`, conferido), dígito verificador, situação de cliente de carteira, cadastro sem jornada interna, projeção, paginação, importação em lote, nascimento e IBGE (seção 4.5) |
| 2. Indicação | Leads e oportunidades; `origin` = chave de `lead_sources` com canais contador, parceiro e indicação | Confirmado, com nuance: `Lead.origin` (`types.ts:482`), `Client.origin` (`:329`), canais (`:455-457`), chaves no seed (`scripts/seed/catalog.ts:223-229`) (conferido). A origem é texto livre validado só por tamanho (`src/server/marketing/schemas.ts:74`) e o webhook aceita texto novo (`src/server/marketing/service.ts:190-196`) (conferido). `indicacao` é indicação de cliente; `parceiro` é "revendas e integradores" | Atribuição ao escritório: falta no lead, na oportunidade e no cliente, e também em `Contract`, `ClientProduct`, `Commission` e `ErpLink` (do relatório R11). A origem não chega à oportunidade nem ao contrato. `Lead` não tem documento |
| 3. Certificado | Só o tipo de produto "certificado"; jornada no ERP | Confirmado, com correção de nome: é categoria (`Product.category`), não tipo (`src/domain/constants.ts:218`, `:234`, conferido). Produto do seed "Certificado Digital A1" (`scripts/seed/catalog.ts:64`, conferido) | Decisão 1. O ERP não tem API de certificados (seção 5.3). No Interos não há protocolo, validade, certificadora, voucher, cupom nem Bird ID |
| 4. Plano e comissão | Motor com idempotência por `sourceKey`, gatilho na N-ésima mensalidade, estorno com motivo; `payables` com `suppliers`; `billing`; `payment_events` | `sourceKey`: confirmado (`src/server/commissions/engine.ts:192-193`; `store.ts:16-18`, conferido); a chave não leva o beneficiário. N-ésima mensalidade: confirmado com defeito: o N só é gravado em regra de recorrência (`src/server/commissions/service.ts:109`); em adesão e hardware o motor usa a 3ª (`rules.ts:83`) (conferido). Estorno com motivo: confirmado (`service.ts:220`, conferido). `payables` com `suppliers`: parcial; o título de comissão tem sempre credor "colaborador" (`payables.ts:69-71`, conferido). `billing`: confirmado; toda cobrança nasce de contrato assinado (do relatório R08). `payment_events`: confirmado (`src/server/finance/service.ts:1515-1531`, conferido), mas só age com provedor, que não existe | Comissionado externo: confirmado (`Commission.userId` obrigatório, `src/domain/types.ts:1984`; sem vendedor não nasce comissão, `engine.ts:159-160`, conferido). Provedor de pagamento e repasse: confirmado (só o manual, `src/server/integrations/billing-provider.ts:118-121`; "Asaas / Iugu" com `implemented: false`, `status.ts:124-126`, conferido). Safe2Pay não aparece no código. Falta também: preço, custo, margem e liberação de plano por escritório; ligação pacote → contrato → cobrança (seção 4.6); teto de comissão |
| 5. Notas e DRE | Nenhuma integração com serviço de notas | Confirmado: `internotas` não aparece em `src` (conferido); a nota da própria Intercert é emitida fora e registrada (do relatório R06) | Contrato de API (decisão 9). A Torre do ERP já tem totais fiscais, financeiros e DRE por grupo, mas não lista lançamentos, documentos nem XML e não abre DRE por conta (seção 5.1) |
| 6. Consulta e falhas | `emitEvent`, `nextNumber`, `runTransaction`, `failAction`; "nada novo" | Os quatro existem (`src/server/events/emit.ts:76`; `src/server/db.ts:294`; `src/server/docdb.ts:670`; `src/server/auth/errors.ts:45`, conferido). "Nada novo": parcial | Numeração por organização (`db.ts:272`, conferido), que expõe volume; evento sem escritório e fora da transação da mutação; handler que falha não se repete (X12); não há helper de versão otimista (do relatório R04); paginação só em memória (do relatório R12); `roundCents` existe e ninguém chama (`src/domain/finance-registry.ts:45`, conferido) |

## 3. Seção 5 ("não duplicar") conferida

| Onde | O que já existe (especificação) | Veredito | Nota e evidência |
| --- | --- | --- | --- |
| Interos | Clientes e Cliente 360 (`clients`, `src/server/clients`) | Confirmado | Seção 2, contrato 1; seção 4.5 |
| Interos | `client_products`, `contracts` (`endDate`, `autoRenew`), `erp_links`, `erp_licenses` | Confirmado, com nuances | `src/domain/types.ts:34`, `:953`, `:992`, `:172`, `:176` (conferido). `client_products` não tem vigência; `erp_licenses` não tem vencimento preenchido; contrato e licença só se ligam por texto livre; `erp_links` é 1:1 sem escritório; o seed não cria `erp_*` (do relatório R05) |
| Interos | `products`, `product_modules`, `product_packages`, `docs/central-de-produtos.md` | Confirmado | Três catálogos que não se falam; só `products` entra em proposta e contrato; sem custo nem margem (seção 4.6) |
| Interos | Motor de comissões por vendedor interno (`src/server/commissions`) | Confirmado | Seção 2, contrato 4 |
| Interos | Leads com canal contador, parceiro e indicação (`src/domain/types.ts`, Marketing) | Confirmado | `types.ts:455-457`; seed `scripts/seed/catalog.ts:223-229` (conferido) |
| Interos | Portal do Cliente por token (`buildPortalContent`) | Confirmado, com ressalvas | `src/server/portal/content.ts:240` (conferido). Projeta um cliente só, sem categoria, com `spread` em `:122` e chave posicional (seção 4.9) |
| Interos | Contratos, cobranças, contas a pagar, cadastros financeiros, chamados e base de conhecimento | Confirmado, com local diferente | Contas a pagar e fornecedores moram em `src/server/commissions/` (`payables.ts`, `suppliers.ts`); cadastros em `src/server/finance-registry/` (conferido). A base de conhecimento é de suporte a produto, não tributária (do relatório R10) |
| Interos | Agentes de IA internos e provedor de LLM, sem saldo nem créditos (`src/server/ai`) | Confirmado | Seção 4.10 |
| Interos | Internotas só como produto do catálogo (`scripts/seed/catalog.ts`) | Confirmado | `scripts/seed/catalog.ts:59` (conferido). Existe no seed, não em código de `src` |
| ERP | Escritório contábil em `/contabil/*`, regras §21 e §22 | Confirmado | Só telas e server actions, sem API de serviço (seção 5.2) |
| ERP | Rede de certificação em `/rede/*`, regras §43, §45 e §46 | Confirmado | `ERP:docs/regras-assumidas.md:913`, `:965`, `:995`, `:1008` (conferido). O contador não vende pela rede (`ERP:src/domain/network/sales.ts:50`, conferido) (seção 5.3) |
| ERP | API para o Interos em `/api/interos/v1` e `/v2`; `docs/interos/` | Confirmado | 46 operações em 43 `route.ts` (conferido). Nenhuma contábil nem de certificado (seção 5.1) |
| ERP | Pistas: InterSuite como referência, defeitos a não repetir, menu do protótipo | Confirmado | `ERP:docs/regras-assumidas.md:965` (referência e defeitos), `:361` (itens do menu não implementados) (conferido) |

## 4. Subsistemas do Interos

### 4.1 Identidade, sessão e entrada (R01)

(a) O que existe.
- Login no Supabase Auth pelo navegador; `POST /api/auth/session` troca o token pelo cookie `interos_session` (HMAC,
  `{ uid, iat, exp }`, 14 dias, `path=/`, sem `domain`) se `app_metadata.interos_uid` for de um `users` ativo
  (`src/server/auth/session.ts:41-50`, `:87-98`; `src/app/api/auth/session/route.ts:18-59`; `supabase-identity.ts:44`, conferido).
- `getCurrentUser` relê `users/{uid}` a cada requisição, exige `active === true` e cookie posterior a `sessionsRevokedAt`
  (`session.ts:128-157`, conferido; sem teste, V33). `authAdmin` cria e revoga logins por SQL, sem service role key, e
  aceita senha ausente (`src/server/auth/auth-admin.ts:1-12`, `:43-84`, conferido).
- Não há convite por e-mail, segundo fator nem sessão delegada. O único e-mail de identidade é a recuperação do
  Supabase, pedida pelo navegador (`src/components/auth/forgot-password-dialog.tsx:21-22`, do relatório).

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Autenticar o contador | Supabase Auth + cookie | Reutilizar | Nada no cookie |
| Revogação que vale em sessão aberta | `active` e `sessionsRevokedAt` por requisição | Reutilizar; complementar com vínculo e com execução fora de requisição | `session.ts:146-148`, `:123-125` |
| Criar o login do convidado | `authAdmin.createUser` sem senha | Reutilizar | Action nova do portal, com a reversão de `src/server/admin/actions.ts:313-317` |
| Convite por e-mail | Recuperação do Supabase; `sendEmail` (Resend) sem uso no ciclo de usuário | Complementar | T1 |
| Primeiro acesso e redefinição | `/ativar-conta`, `/redefinir-senha` | Reutilizar com destino por público | `reset-password-form.tsx:59`; textos "e-mail corporativo" |
| Escritório ativo | Nada | Implementar | [PROPOSTA] cookie separado, `httpOnly`, assinado com outro rótulo, `path=/`, com `{ uid, escritório }`; a autoridade é sempre o vínculo lido no banco |
| Destino pós-login e rota de retorno | `/meu-dia` fixo; `safeNext` no cliente | Complementar | [PROPOSTA] função pura única no servidor, usada pela raiz, pelo login e por `POST /api/auth/session` |
| Segundo fator | Nada; `verifyAccessToken` não lê o nível de autenticação | Implementar, se a decisão 8 pedir | `src/server/auth/supabase-identity.ts:27-48` |
| Demonstração com usuários do portal | Acesso rápido | Reutilizar com rótulo e destino próprios | `src/server/auth/demo.ts:24-31`; T10 |

(c) Pontos de extensão.
- `src/domain/types.ts:265` (`User`): campo opcional de público, ausente = interno. Quebra: typecheck.
- `session.ts:31`, `:201-209`, `:222-233`: destino de negação pelo público antes do `redirectTo` da tela. Quebra: V24
  só se a constante mudar de nome.
- `src/app/page.tsx:6`, `login/page.tsx:21`, `src/proxy.ts:26`: o proxy não conhece o usuário. Se passar a mandar para
  `/`, a raiz tem de mandar cookie recusado para `/login?sessao=expirada`, senão nasce laço (do relatório R01).
- `POST /api/auth/session` devolve o destino validado; `establishSession` hoje descarta o corpo
  (`src/components/auth/session-client.ts:12-24`, do relatório).
- `src/app/manifest.ts:9`, `public/sw.js:69-87`, `next.config.ts:14-25` (`no-store` só para `/portal/:path*`).
- Testes a criar: `getCurrentUser`, proxy (`/portal-contador` não é público), `safeNext` (V33).

### 4.2 Catálogo e resolução de permissões (R02)

(a) O que existe.
- Catálogo estático módulo → tela → seção → ação, um arquivo por módulo (totais em V1). `PermissionKey` deriva de
  `MODULES` e da tupla `MODULE_KEYS` (`src/domain/permissions/catalog.ts:20-29`; `types.ts:8`, do relatório).
- `resolvePermissions`: módulo inativo → exceção → modo restrito → perfil do papel → regra → pais
  (`src/server/auth/permissions.ts:199-264`, conferido). Os invariantes I1 a I6 barram a gravação, não a leitura
  (`src/server/auth/invariants.ts:139-262`, do relatório).
- `check:access` percorre todo `page.tsx` e todo `"use server"` de `src` (`scripts/check-access/analyze.ts:305`,
  conferido): um grupo `(contador)` entra sozinho no modo estrito para páginas e actions; para rotas, ver X8.

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Declarar módulo, telas, seções e ações | `ModuleDef`, `ScreenDef`, `SectionDef`, `ActionDef` | Reutilizar | Arquivo novo em `src/domain/permissions/`; `MODULE_KEYS`; `MODULES`; `MODULE_ACCESS` (`src/domain/constants.ts:67-80`) |
| Negar o interno ao parceiro e o portal ao interno | Só o teste de módulo inativo | Complementar: passo zero antes de `permissions.ts:245`, depois de levar o público aos cinco pontos (X3) | `permissions.ts:63-68`, `:232-264` |
| Submódulo desligado por escritório | Conjunto ativo por chamada, origem `modulo-inativo` | Complementar | [PROPOSTA] submódulo = `ModuleDef` de público parceiro; para o parceiro, conjunto = ativos da organização ∩ habilitados no escritório (T11) |
| Função no escritório (responsável, operador, consulta) | Perfil por papel aplicado por chamada (`roleProfile`) | Complementar | [PROPOSTA] perfil da função no lugar do perfil do papel; "consulta" nega todas as ações do portal |
| Menu do portal | `deriveNavigation`, `filterNavigation` | Reutilizar com recorte | A seção do menu é o módulo; não há subgrupo em `NavDef` |
| Recorte de dados | `scope.ts` por pessoa e departamento | Implementar à parte | Telas do portal com `scope: null` (X10) |
| Cobertura estrita | `check:access` | Reutilizar e complementar | [PROPOSTA] cobrir `route.ts` em todo `src/app`, alias de handler e isenção sem alvo antes do primeiro módulo (X8) |
| Teste de isolamento derivado do catálogo | `PERMISSION_NODES`, `resolvePermissions` puro, `asCurrentUser` | Reutilizar | Percorrer os nós internos com usuário parceiro e, à parte, as `EXEMPTIONS` de `kind: "action"` |
| Gestão de acessos do parceiro | Abas Perfis e Módulos, sem filtro por público | Complementar ou implementar à parte | `src/server/auth/access-admin.ts:149-228`; `src/server/admin/access.ts:176-232` |

(c) Pontos de extensão.
- `permissions.ts:63-68` (`PermissionSubjectInput`), `:232-264` (`effective`), `:273-292` (escopos de telas de outro
  público), `:309-333`; `permission-store.ts:32`, `:57`, `:68-70`; `invariants.ts:34-41`, `:76-82`.
- I4 por público e I6 para concessão de chave do portal (`invariants.ts:30`, `:229-232`): T13.
- Origem nova em `src/domain/permissions/effective.ts:14` exige rótulo nos dois `Record<PermissionOrigin, …>` (V30).
- Quebram: V1 a V8, V10 a V14, V16, V18 a V23 (seção 7).

### 4.3 Shell interno e navegação (R03)

(a) O que existe.
- Um shell só: `(app)/layout.tsx` (F5). `AppShell` importa `TopBar`, `PresenceSelect` e `Softphone` de forma fixa
  (`src/components/layout/app-shell.tsx:9-17`, conferido).
- `TopBar` monta sempre busca, ajuda, sino e menu do usuário (`top-bar.tsx:86-98`, conferido).
- Navegação 100% derivada do catálogo: `NAVIGATION`, `MOBILE_NAV`, `QUICK_ACTIONS` (`src/domain/permissions/nav-table.ts:18-71`,
  do relatório), filtradas no servidor (`src/server/auth/navigation.ts:24-71`).
- "Chat" é o chat do site, público (`src/proxy.ts:11`); o shell não tem chat. Não há tour.

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Shell enxuto | `AppShell` acoplado | Implementar compondo peças | Layout e shell novos no grupo do portal; `AppShell` intocado |
| Menu lateral com grupos recolhíveis | `Sidebar` | Complementar | Logo para `/meu-dia` (`sidebar.tsx:115`, conferido), rodapé, chave de `localStorage` |
| Barra superior | `TopBar` com busca, presença e sino fixos | Implementar | Reaproveita `UserMenu`, `InterosMark` |
| Menu do usuário | `UserMenu` mostra papel · departamento | Complementar | `user-menu.tsx:129-131` (conferido); `ShellUser` exige os dois |
| Celular, cabeçalho e página | `MobileNav`, `QuickActionsSheet`, `PageContainer`, `PageHeader`, `NavIcon`, `AccessProvider`, `VersionWatcher` | Reutilizar | Itens do portal por prop |
| Erro e não encontrado | `AppErrorView` (botão "Ir para Meu Dia", `app-error-view.tsx:93-97`, conferido); `(app)/not-found.tsx` | Complementar o erro; implementar o 404 | `error.tsx`, `not-found.tsx` e catch-all no grupo do portal (X1) |
| Notificações | `notify`, `listNotifications` por `userId` | Complementar | `Notification` sem escritório (`src/domain/types.ts:1731-1741`, conferido); listas e barra importam actions internas |
| Busca | `searchGlobal` com cache compartilhado | Implementar própria, ou nenhuma na primeira entrega [PROPOSTA] | Buscas por tela, como a seção 2 descreve |
| Presença, softphone | `PresenceSelect`, `Softphone` | Não reutilizar | — |
| Seletor de escritório, tour | Nada | Implementar (tour só se o dono quiser) | Shell do portal |

(c) Pontos de extensão.
- `(app)/layout.tsx:14`: desviar o público parceiro antes de montar o `AppShell`. É reforço; o layout não revalida
  na navegação (A1.3). Sem verificador para layout (X8).
- Grupo do portal com `[...resto]/page.tsx` e `not-found.tsx` próprios. Quebra: V4, V5, V9.
- `hrefAccessMap` recortado por público. Quebra: V17 só se rota omitida deixar de equivaler a "não visível".
- `nav.mobile` ou `nav.quickAction` em tela do portal: quebra V15.
- Props novas em `Sidebar`, `UserMenu`, `AppErrorView` e `NotificationsBell` (href fixo `/notificacoes`), com o valor de
  hoje como padrão. Nenhum teste cobre esses componentes (do relatório R03).

### 4.4 Dados, migrations, seed e testes (R04)

(a) O que existe.
- Uma tabela por coleção no schema `interos` (`id`, `data jsonb`), com índice de organização, GIN `jsonb_path_ops` e
  RLS de política única `using (true)` para `interos_app` (`supabase/migrations/20261001000000_interos_docstore.sql:47-61`,
  conferido). `db.ts` só recorta a organização (F7, X6, X7); `docdb.collection()` e `docdb.sql()` contornam até isso (A2.17).
- `runTransaction` trava por documento (lock consultivo + `FOR UPDATE`), aplica as escritas no fim e repete em
  `40001`/`40P01` (`src/server/docdb.ts:615-688`, do relatório).
- O seed limpa todas as coleções de `COLLECTIONS` e recria (`scripts/seed.ts:32-39`, conferido). `npm test` roda 69
  arquivos puros, com o mock de `@/server/db` copiado em 12 (conferido); `test:db` roda 16 (do relatório). Não há e2e:
  `package.json:15` aponta para `scripts/e2e.ts`, que não existe (conferido).

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Coleções do portal | `COLLECTIONS` + `create_doc_table` | Reutilizar | `src/domain/types.ts:28-185`; migration nova ordenada depois de `20261127000000` |
| Leitura e escrita recortadas | Só organização | Implementar por cima, sem mudar `db.ts` | [PROPOSTA] módulo único de dados do portal que recebe o contexto resolvido no servidor e sempre filtra pelo escritório |
| Detalhe de outro escritório = inexistente | `getById` devolve `null` para outra organização | Complementar com a mesma forma | Wrapper novo |
| Alterar e apagar só o próprio | `update`, `remove` sem dono | Implementar em transação | X6 |
| Um vínculo ativo por par | Id determinístico + sentinela em `erp_links` | Reutilizar o padrão | `src/server/erp/links.ts:16-18`, `:56-70` (do relatório) |
| Idempotência | `createIfAbsent` | Reutilizar | `src/server/db.ts:239-256` |
| Filtro por escritório | GIN atende igualdade; `in` não usa índice | Reutilizar | Campo de primeiro nível, sempre `==` (do relatório R04) |
| Barreira verificável | Teste de grafo de imports | Reutilizar a técnica | [PROPOSTA] `no-restricted-imports` para `@/server/db` e `@/server/docdb` nas pastas do portal + teste estático no molde de `tests/permissions/script-imports.test.ts` |
| Seed com dois escritórios | Passos, `Store`, ids legíveis | Complementar | Arquivo de dados próprio, fora de `USER_SPECS` (V22) |
| Teste de isolamento entre escritórios | `*.dbtest.ts` com prefixo e limpeza | Reutilizar | Gravar `organizationId` e limpar o que criar (V27) |

(c) Pontos de extensão.
- `COLLECTIONS` + migration: quebra V25 até a migration existir.
- `scripts/seed.ts` (passos), `scripts/seed/org.ts:106-126` (logins), `scripts/seed/verify.ts` (invariantes novos;
  mensagem "(a)-(w)"). Quebra: V26, V27.
- `tests/permissions/fixtures.ts`: campo opcional de público e lista de parceiros sintéticos.
- [PROPOSTA] helper compartilhado de banco em memória, em vez de uma 13ª cópia do mock.

### 4.5 Clientes, carteira e vínculo com o ERP (R05)

(a) O que existe.
- `clients` não tem unicidade por documento: `findDuplicates` só avisa, compara com o escopo de quem cadastra e
  devolve os dados do coincidente; `createClient` não confere e inicia a jornada de workflow
  (`src/server/clients/actions.ts:102-180`, conferido). O recorte é por dono interno (F1).
- `updateClient` regrava o documento inteiro e o `addressSchema` descarta `lat` e `lng` (`actions.ts:74-84`;
  `src/server/clients/schemas.ts:65-79`, conferido). A ficha lê o financeiro com `listBillingsSwept`, que grava na
  leitura (`src/server/clients/queries.ts:548`, conferido).
- `erp_links` liga um cliente a uma empresa do ERP; o estado "encerrado" está no tipo e nada o grava
  (`src/domain/erp/types.ts:74`, conferido). Não há certificado do cliente, importação de clientes nem "janela de
  vencimento de licenças" (do relatório R05).

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Cliente mestre único | `clients` + `contacts` | Complementar | [PROPOSTA] criação com trava transacional por documento, cobrindo também `updateClient` e `completeBillingData` (`src/server/finance/service.ts:638-671`, do relatório) |
| Carteira do escritório | Nada | Implementar | [PROPOSTA] escritório ativo → vínculos ativos → ids → `getManyByIds` → projeção |
| Busca na carteira | `matchesSearch` (privada) | Reutilizar a regra | Exportar de `src/server/clients/queries.ts:189-196` |
| Formulário PF/PJ | `addressSchema`, `isValidCpf`, `isValidCnpj` | Complementar | Nascimento e IBGE; IBGE em `Address` exige mudar o esquema e o formulário interno |
| Aviso de duplicado sem vazar | `maskDuplicatesOutOfScope` como modelo | Complementar | `findDuplicates` não serve (devolve dados) |
| Importação Método → Arquivo → Revisão → Resultado | `parseCsv`, `CsvInput`, `ImportReportView`, laço de `importLeads` | Complementar | Revisão antes de gravar; 5 MB não cabe numa Server Action de 1 MB (seção 4.9) |
| Contatos | `createContact` | Reutilizar só a criação | Editar pelo caminho interno troca signatários de contrato (A1.22) |
| Licenças ativas, a vencer e vencidas | `client_products`, `contracts.endDate`, `isContractExpired`, `erp_licenses` | Complementar | Função pura nova; janela e fonte: T25 e dúvidas de negócio |
| Detalhe do cliente | `getClient360` como modelo | Implementar leitura própria | Não chamar `getClient`, `getClient360` nem `listClients` do portal |

(c) Pontos de extensão.
- `COLLECTIONS`: vínculo escritório ↔ cliente como entidade própria (nunca campo em `clients`) [PROPOSTA]. Quebra V25.
- `Client` e `Address`: só campos opcionais; campo novo na raiz sobrevive à edição interna, dentro de `Address` não.
- Estado novo em `CLIENT_STATUS` obriga todos os `Record<ClientStatus, …>` (do relatório).
- Seed de clientes de carteira: V26 exige jornada para todo cliente não cancelado.

### 4.6 Catálogo comercial e ativação de módulos (R06, verificado)

(a) O que existe.
- Três catálogos que não se falam: `products` (único usado em proposta, contrato, cobrança, comissão),
  `product_modules` (ficha e preço versionado das unidades do ERP) e `product_packages` (pacotes por segmento),
  esses dois só em `/admin/produtos` (do relatório).
- `quote` é pura e evita cobrança dupla, mas só é chamada no navegador (`src/components/products/price-simulator.tsx:39`,
  conferido). Não há custo, margem, revenda nem liberação por escritório (busca, conferido).
- `segment` descreve o comprador e nenhum código filtra por ele. As unidades de emissão 04.01 a 04.03 ficam de fora
  por decisão do ERP (`src/domain/erp/packages.ts:5-8`, conferido).
- O seed apaga `product_modules`, `product_packages` e as coleções `erp_*` e não as recria (do relatório).

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Meus planos | `product_packages` ou `products` categoria `notas` | Complementar (decisão 9) | Leitura nova com projeção; nunca `loadProductManagement()` |
| Liberação do plano ao escritório | Nada | Implementar | Coleção nova, versionada como o preço [PROPOSTA] |
| Preço, custo e margem | `PackageVersion.monthly` e `setup` | Reutilizar como preço de tabela; implementar custo e margem | Mensalidade por cliente com mínimo é dado novo |
| Vender plano com valor do servidor | `quote` | Reutilizar no servidor | Conferir antes "à venda", unidades vendáveis e liberação; nunca devolver `packageComparison`, `warnings`, `note` |
| Módulos do cliente | `reviewLicenseChange`, `submitLicenseChange` | Reutilizar o serviço; action nova | `canApprove: false`; sem repassar `controlMode`, `display`, `startEmpty` |
| Limite por contrato e delegação | Nada | Implementar | Conjunto permitido conferido antes do envio |
| Em teste | `trial` com `until` por unidade | Reutilizar | O da empresa (`trial`, `validUntil`) nunca é preenchido |
| Desligar o portal inteiro | `inactiveModules` | Reutilizar, se o módulo for desativável | T12 |

(c) Pontos de extensão.
- `catalog.ts:20`, `types.ts:8`, `constants.ts:67` + arquivo novo do módulo: V1, V2, V9, V10, V18.
- Segundo portão por submódulo em `permissions.ts:245`, se não for `ModuleDef` próprio: nova origem (V30).
- `EVENT_TYPES` para liberar e vender plano; `scripts/seed/catalog.ts:671` para semear fichas e pacotes.

### 4.7 Cliente HTTP do ERP (R07)

(a) O que existe.
- Transporte único `erpRequest` (`src/server/erp/http.ts:169`) com uma credencial por família, do deploy inteiro
  (`http.ts:73-77`, conferido). Repete 1 vez em GET e 0 em escrita; dois envelopes de erro; `ErpError`.
- Funções: 7 em `api-provisionamento.ts`, 7 em `api-licencas.ts`, 2 em `api-torre.ts` (conferido). Não há suspender
  nem reativar. `resendInvite`, `listCompanies` e `getProvisioningStatus` não têm chamador (conferido).
- Centavos só viram reais na tela (`src/components/erp/erp-format.ts:72`, conferido); `roundCents` não é usado.
- Sem variáveis de ambiente a integração fica inerte (`getErpConfig()` devolve `null`, do relatório).
  `setErpFetch` troca o `fetch` do processo inteiro (`http.ts:62`, conferido).
- `tests/erp/fake-erp.ts` só cobre a família de licenças (do relatório).

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Transporte, erros, rastreio | `erpRequest`, `ErpError`, `erpErrorSummary` | Reutilizar | Traduzir `not_found` em "inexistente" antes de mostrar (`src/server/erp/errors.ts:92-93`, conferido) |
| "Configuração pendente" | `erpIntegrationState` | Reutilizar só o booleano | Nomes de variáveis não saem do servidor |
| Criar empresa do cliente | `createCompany`, `provisionCompany` | Complementar | Action própria; nunca devolver `convite.link` (seção 5.1) |
| Suspender e reativar | Rotas no ERP, sem função | Complementar | Duas funções em `api-provisionamento.ts` |
| DRE, financeiro e totais fiscais | `torre/financeiro`, `torre/fiscal` no ERP | Complementar | `getTowerFinance`, `getTowerFiscal` em `api-torre.ts` |
| XML e ZIP | `http.ts` só JSON (`accept` fixo; corpo não JSON cortado em 300 caracteres) | Integrar quando o ERP publicar | T28 |
| Dublê do ERP | `fake-erp.ts` | Complementar | Rotas `/empresas` e `/torre` (V28) |
| Adaptador de demonstração | Nada | Implementar na porta | [PROPOSTA] porta do Notas no molde de `getBillingProvider()`; nunca `setErpFetch` fora de teste |
| Conversão de dinheiro | Nada no servidor | Implementar | [PROPOSTA] todo campo terminado em `Centavos` vira reais com `roundCents` na fronteira |

(c) Pontos de extensão.
- `api-torre.ts`, `api-provisionamento.ts` (funções novas); corrigir o comentário `api-torre.ts:4-6` (seção 8).
- `http.ts`: resposta binária ou texto longo; métodos só GET, POST, PUT. Quebra: V29.
- `config.ts` (`ErpApi`, `ERP_ENV_VARS`) só se houver credencial nova; variável nova entra em `.env.example`.
- `ErpChangeRequest`: campo opcional de origem (escritório, usuário do portal) para auditoria.

### 4.8 Comissões, cobranças, pagamentos e contas a pagar (R08)

(a) O que existe.
- Motor v2: uma comissão por `sourceKey`, criada com `createIfAbsent`, com transições condicionadas ao status lido
  (seção 2, contrato 4). Nasce do contrato de venda e o beneficiário é o vendedor interno.
- Estorno pelo pagamento (`payment.reversed`) e manual com motivo. Título `pag_<id>` em `payables`, com credor
  "colaborador"; pagamento é registro manual (do relatório).
- Provedor de cobrança só manual; webhook `/api/webhooks/cobranca` responde 503 (do relatório).
- Repetição só em despesa: mensal ou anual, até 48 parcelas (`src/server/commissions/schemas.ts:90-94`, `:114`,
  conferido). Não há lançamentos de caixa (do relatório).

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Minhas comissões, aba Clientes e licenças | Motor completo | Complementar | [PROPOSTA] beneficiário externo no mesmo motor, com sufixo do beneficiário na `sourceKey` só para o externo |
| Aba Certificação | Nada no Interos | Depende das decisões 1 e 4 | Comissão de indicação já existe na rede do ERP (seção 5.3) |
| Situações Pendente, Pago, Estorno | 9 situações do motor | Reutilizar com mapeamento | [PROPOSTA] `paga` → Pago; `estornada` → Estorno; demais abertas → Pendente |
| Pagar o escritório | Título em `payables` | Complementar | Credor "fornecedor" + `supplierId`; `Supplier` já tem `pixKey` e `bank` (`src/domain/types.ts:2048-2059`, conferido) |
| Cobrança de plano com confirmação | `BillingProvider`, `registerPayment`, `payment_events` | Complementar | Adaptador real; um provedor por processo |
| Dashboard financeiro de Notas | Aging e resumo por cliente | Complementar | Filtro por lista de clientes da carteira |
| Financeiro do Escritório | `payables` é a despesa da Intercert | Implementar com coleção própria | Reaproveitar regra e componente, nunca os dados |
| Regras e componentes | `roundCents`, `formatCurrency`, `accountBalance`, `CommissionStatusBadge`, `CashFlowCard` | Reutilizar | Painéis internos importam actions internas: não reutilizar |

(c) Pontos de extensão.
- `Commission` (tipo de beneficiário), `reconcileContract`, escopo de regra de parceiro (`Record` em
  `src/domain/commissions.ts:72`: V30), `ensurePayableForCommission`, `reverseCommission`.
- `commissionAllowed` esconde comissão sem `userId` até do Financeiro (`src/server/commissions/access.ts:76-80`, conferido).
- [PROPOSTA] corrigir `service.ts:109` em PR próprio antes de regra de parceiro "na N-ésima mensalidade".
- Não há teste do motor, de `registerPayment`, da régua nem dos títulos recorrentes (V33).

### 4.9 Portal do Cliente, arquivos, eventos e agendadores (R09)

(a) O que existe.
- `buildPortalContent` é pura, monta o objeto campo a campo e tem teste de vazamento no JSON
  (`src/server/portal/content.ts:240`; `tests/portal/portal.test.ts:225-228`); todo caso inválido devolve `null`
  (`src/server/portal/service.ts:431-443`) (conferido).
- `stored_files` guarda em partes de 2 MB com SHA-256; dono só `"lead_consent" | "client_document"`
  (`src/domain/types.ts:1237`, conferido); `readChunk` e `streamFile` não conferem dono (do relatório).
- Eventos: X12; o prefixo `portal.` já é do Portal do Cliente (F11). Agendadores: `/api/cron/sweep` diário (`vercel.json`)
  e `/api/cron/central` a cada 5 min, por `pg_cron` configurado à mão (`supabase/agendador-central.sql:43-57`, conferido).
- `writeZip` monta em memória, sem ZIP64 (`src/server/finance/docx.ts:94`, conferido). Não há fila de jobs nem emissor
  de `report.exported` (conferido).

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Projeção explícita | Padrão de `buildPortalContent` | Reutilizar o padrão; projeções novas | [PROPOSTA] uma função pura por visão, sem `spread`, com teste de vazamento que inclua marcadores de outro escritório |
| "Não é seu" = "não existe" | `portalInvoiceFile` devolve `null` para tudo | Reutilizar o padrão | Não copiar `documentErrorResponse` (403, `src/server/clients/documents.ts:521-524`, conferido) |
| Anexos e arquivos | `stored_files` | Complementar | Dono novo; cota por escritório no `check` de `createPendingFile` |
| ZIP com pasta por cliente | `writeZip` | Complementar | Montador genérico com teto de tamanho (T40) |
| DRE em PDF, CSV, XLSX | `pdfkit`, `reportToCsv`, `reportToXlsx` | Complementar | Exportadores exigem `ReportData` interno |
| Evento em toda ação | `emitEvent`, `auditChanges` | Complementar | [PROPOSTA] prefixo próprio; escritório em `payload`; sem `clientId` por padrão (T45) |
| Job que revalida | `runReportSchedule` | Reutilizar o padrão | Passo novo em `runCentralSweep` ou varredura nova |
| Acesso curto e auditado | Registro de 15 minutos das gravações (`src/app/api/voice/recordings/[id]/route.ts:14-18`, do relatório) | Reutilizar o padrão | Base para "ver como parceiro" e sessão delegada |

(c) Pontos de extensão.
- `EVENT_TYPES` + `EVENT_TYPE_LABELS` (V30); mapas opcionais de ícone, área e domínio.
- `handlers/client.ts`: não tocar `lastInteractionAt` para tipos do portal, se o evento levar `clientId`.
- `src/domain/audit-format.ts:144`, `:147-161`: mascarar PIX, banco e valores do portal.
- `StoredFileOwnerKind` e cota; `htmlErrorPage` com `back` do portal; extrair montador de ZIP (V32).
- `scripts/check-access/analyze.ts:328` e `:141-152` (X8): V9 sobe.

### 4.10 IA (R10, verificado)

(a) O que existe.
- `provider.ts`: API Messages da Anthropic por `fetch`, sem SDK; modelo `INTEROS_AI_MODEL`, padrão `claude-sonnet-5`;
  30 s; uma mensagem só, sem histórico, anexo, streaming nem `usage`; toda falha vira `null` (do relatório).
- Cinco agentes de sugestão por regras, com LLM opcional. Os construtores de contexto não conferem quem chama e o
  `AgentRun` devolvido leva o contexto inteiro ao navegador (do relatório).
- Não há saldo, crédito, medição nem coleção de conversa de IA. A base de conhecimento é de suporte a produto.
  O ERP não tem IA (do relatório).

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Falar com o provedor | `completeWithLlm` | Complementar | Função nova com `messages[]`, blocos de conteúdo, `usage` e motivo da falha; `agents.ts` intocado |
| Configuração pendente | `isLlmAvailable()` | Reutilizar só o booleano | `getIntegrationStatus()` não vai ao portal |
| Conversas e mensagens por escritório | Nada (`conversations` é a Central) | Implementar | Coleções novas com outro nome |
| Habilidade, assunto e custo | Nada | Implementar | O mock se contradiz: 1 e 3 créditos no modal, 5, 10, 3 e 7 por habilidade na tela (do relatório) |
| Saldo, reserva e estorno | `runTransaction` + desenho do Estoque | Implementar a regra | [PROPOSTA] saldo e movimentos imutáveis na mesma transação; reserva órfã liberada na próxima reserva e na varredura diária |
| Crédito por evento, uma vez | `createIfAbsent` | Implementar | Handler sozinho não basta (X12): serviço que confirma o fato chama o crédito, ou reconciliação |
| Anexo | `stored_files` em partes | Complementar | A pergunta leva só o id (limite de 1 MB da Server Action) |
| Texto da resposta | `Markdown` do Suporte | Complementar | Citação, tabela e recusa de link interno |
| Agentes internos | `runAgent`, `build*Context`, `getAgentSuggestions` | Não reutilizar | — |

(c) Pontos de extensão.
- `provider.ts` (função nova; T46 a T49), `COLLECTIONS`, `StoredFileOwnerKind`, `EVENT_TYPES`, catálogo do portal com
  chave literal (o verificador só confere literal, `scripts/check-access/analyze.ts:366-369`, do relatório).
- Não há teste de `src/server/ai` (conferido por busca): criar com `fetch` simulado.

### 4.11 Leads, funil e atribuição ao parceiro (R11)

(a) O que existe.
- Funil por ids: `Lead` → gate de MQL → `Client` + `Opportunity` → ganho → `Contract` → `client_products` e comissões
  → liberação → go-live. Venda é a oportunidade ganha (do relatório).
- `createLead` roda sem sessão ("SEM validação de sessão", `src/server/marketing/service.ts:2-4`, conferido).
- A passagem para Vendas reaproveita cliente por telefone, e-mail ou nome, nunca por documento
  (`findMatchingClient`, `service.ts:159-165`, conferido). `createOpportunity` copia `client.leadId`
  (`src/server/sales/service.ts:190-195`, conferido): oportunidades futuras herdam o lead da indicação.
- Gate de MQL: contato, interesse, consentimento LGPD e pontuação mínima = limiar "morno"
  (`src/server/marketing/scoring.ts:100-127`, conferido). Com a pontuação do seed, contador (25) + Internotas (10) =
  35 < 40 (`scripts/seed/catalog.ts:264-267`, conferido).

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Registrar a indicação | `createLead` | Complementar | Atribuição em `options` e `LeadCaptureSource` nova; nunca `createLeadAction` |
| Saber qual escritório indicou | Nada | Implementar | [PROPOSTA] entidade de indicação; lead, oportunidade e contrato só levam a referência |
| Propagar até o contrato | Cadeia `leadId` → `opportunityId` → `contractId` | Complementar | `handoffToSales`, `ensureContractForOpportunity` |
| Funil indicada → negociação → licença ativa | Status do lead, etapas da oportunidade, contrato, produto | Complementar por projeção | Sem status novo em `LeadStatus` (seis mapas exaustivos, do relatório) |
| Gráfico mensal e cards | Agregação de `getMarketingOverview` | Reutilizar o padrão, não a função | Consulta própria filtrada pelo escritório |
| Indicação repetida | Dedup de lead e de cliente | Complementar | Por escritório + documento; resposta igual para novo e existente |
| Vendedor responsável | `qualifyLead` aceita `sellerId` | Reutilizar | Vendedor do cadastro do parceiro; nunca o usuário do portal como dono |
| Captação por API | Webhook com token único | Não reutilizar | O token não identifica o escritório |

(c) Pontos de extensão.
- Campos opcionais de atribuição em `Lead`, `Opportunity`, `Contract`; `SOURCE_LABELS` (V30); handler novo para marcos.
- `findMatchingClient` com documento; decidir a herança em `createOpportunity`.
- Não há teste de `createLead`, `handoffToSales`, `qualifyLead` nem `findMatchingClient` (conferido por busca).

### 4.12 Usuários, administração e kit de interface (R12)

(a) O que existe.
- Criação com "Senha inicial" digitada pelo administrador (`src/components/admin/new-user-dialog.tsx:120`;
  `src/server/admin/schemas.ts:66-71`, conferido); desativação completa; exclusão bloqueada só por tarefas abertas
  e liderados (do relatório). Nenhum e-mail sai no ciclo; `sendEmail` existe
  (`src/server/integrations/providers.ts:161`, conferido).
- O drawer exige papel e departamento internos e oferece qualquer papel (`src/components/admin/user-drawer.tsx:188`,
  conferido). Tela administrativa nova segue o precedente `admin.empresas-erp` (`src/domain/permissions/admin.ts:851-871`,
  do relatório).
- Kit: `KpiStrip`, `StatCard`, `Table`, `FilterBar`, `Tabs`, `Dialog`, `Drawer`, `SidePanelShell`, `EmptyState`,
  `Skeleton`. Faltam paginação no servidor, cabeçalho ordenável, gráficos prontos, Stepper, calendário genérico,
  campo de moeda, máscaras, seletor de mês e erro inline (do relatório).

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Convite com situação, validade e reenvio | Nada | Implementar | [PROPOSTA] vínculo usuário × escritório com situação (convidado, ativo, suspenso, desligado) |
| Desligar do escritório | `setUserActive` | Complementar | Por vínculo; a pessoa inteira só quando perde o último vínculo |
| Tela interna "Parceiros" | Padrão das telas `admin` | Reutilizar o padrão | `admin.ts` (`nav.order` 10) ou módulo próprio (T14); card em `src/app/(app)/admin/page.tsx` |
| Usuários do escritório na tela interna | `UsersTable`, `UserDrawer`, `NewUserDialog` | Não reutilizar | Presos a papel, departamento, metas e salário |
| Kit de interface | Componentes de `src/components/ui` | Reutilizar e completar | [PROPOSTA] PR pequeno de kit antes das telas |
| Importação, calendário, impressão, exportação | CSV do Marketing, `TaskCalendar`, `PrintButton`, `reportTo*` | Complementar | Mover para lugar comum; tipo de entrada mais estreito nos exportadores |

(c) Pontos de extensão.
- Função única de "usuários internos ativos" e troca das 52 leituras sem filtro, ou coleção própria (T5).
- Actions de `/admin/usuarios` recusam alvo de outro público; `loadAccessState` exclui parceiros (A5.4, A5.5).
- `indexFromScorecard` lança com departamento ausente (`src/server/kpis/operation-health.ts:289-292`, conferido).
- Quebram: V1, V4, V9, V11 (tela em `admin`), V14.

## 5. ERP Intercert

### 5.1 API do ERP para o Interos (E01, verificado)

(a) O que existe. 46 operações em 43 `route.ts` sob `/api/interos` (total conferido): provisionamento (12), Torre
(13), módulos v1 (10) e licenças v2 (11) (divisão do relatório). Autenticação `Bearer <id>.<segredo>` com três
famílias de escopo (`ERP:src/lib/service/credentials.ts:29-33`, conferido). A Torre só entrega agregados, com
dinheiro em centavos e sufixo `Centavos`; o DRE vem por grupo, já com sinal, sem conta nem mês (do relatório).

Exposto por API × só tela:

| Capacidade | Hoje | Evidência |
| --- | --- | --- |
| Empresas: criar, consultar, listar, vincular, suspender, reativar, administradores, convites, módulos, unidade inicial, retomar | API v1 | E01 §5.1 (do relatório) |
| Licença: catálogo, retrato, simulação, histórico, sincronização, uso, erros, pedidos de módulo | API v2 | E01 §5.4 (do relatório) |
| Torre: resumo, fiscal (totais por modelo e situação), financeiro (posição, vencido, aging, saldos, DRE por grupo) | API v1 | `ERP:src/domain/tower/handlers.ts:18-31` (conferido) |
| Lista de lançamentos, lista de documentos fiscais, XML por documento, DRE por conta e mês | Não existe; serviços internos existem (`queryInstallments`, `periodDocuments`, `computeDre`) | E01 fichas P1 a P4 e P8 (do relatório) |
| Pacote mensal de XML | Tela e e-mail do ERP, fora da API | E01 §9 (do relatório) |
| Carteira contábil, vínculo escritório ↔ empresa, leitura somente consulta, entregas | Só tela e server action | Seção 5.2 |
| Certificados (Tela 67 e rede) | Só tela e server action | Seção 5.3 |
| Senha, login automático, sessão delegada | Não existe | E01 §10 (do relatório) |

Destaques para o isolamento:
- E-mail com acesso ao ERP vira administrador da empresa nova sem convite. Em `POST /v1/empresas` e
  `POST …/administradores`, se o e-mail já é de usuário do ERP (salvo administrador da plataforma, demonstração,
  login desativado, suspenso ou inativo), o ERP só acrescenta a empresa e o perfil de administrador, e devolve
  `convite: null` (`ERP:src/domain/tenancy/provisioning.ts:349-361`, conferido). Um contador com usuário no ERP que
  informe o próprio e-mail passa a administrar a empresa do cliente.
- O reenvio de convite alcança qualquer usuário convidado da empresa (por `idUsuario` ou `email`), não só o
  administrador, e gera link novo (`provisioning.ts:576-590`, conferido). O padrão de entrega é `interos`: o link
  volta na resposta (`provisioning.ts:134-138`, conferido); com `erp`, volta quando o e-mail não sai (do relatório).
  O link define a senha: é credencial.

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Meus Clientes: criar, consultar, suspender | Rotas v1 | Reutilizar com projeção | `contaInterosId` resolvida no servidor; descartar `convite.link`; recusar antes e-mail de usuário do portal ou do escritório |
| Módulos do cliente | Rotas v2 | Reutilizar | Limite por contrato e delegação é regra do Interos |
| DRE por grupo, cards financeiros, totais fiscais | `torre/financeiro`, `torre/fiscal`; o `resumo` já traz o bloco fiscal completo | Integrar por API | Funções novas em `api-torre.ts` (seção 4.7) |
| Lançamentos, documentos, XML, DRE por conta | Nada | Complementar no ERP | Fichas P1 a P4 e P8 em `docs/portal-contador/contrato-erp-contabil.md` [PROPOSTA] |
| Configurar senha | `convites/reenviar` (só antes da ativação) | Reutilizar com alvo restrito | Ficha P5, ou encaminhar ao "Esqueci minha senha" do ERP |
| Acessar como cliente | Nada na API | Implementar no ERP ou só encaminhar | Ficha P6 (a mais cara) |

(c) Pontos de extensão (pedidos à equipe do ERP, repositório somente leitura). Escopos novos na família `torre`
(T26); rotas no padrão `serviceRoute`; exemplos conferidos por `ERP:tests/interos-contrato-torre.test.ts`;
[PROPOSTA] campo que obrigue convite (T31). No Interos: `api-torre.ts`, `api-provisionamento.ts` (seção 4.7).

### 5.2 Escritório contábil e vínculo com empresas (E02, verificado)

(a) O que existe. No ERP o escritório é uma empresa `kind: "accounting"`, no mesmo shell das outras; só o menu muda
(`ERP:src/components/shell/nav.ts:281-284`, conferido). Telas `/contabil/*`: painel, clientes PF/PJ com ficha 360°,
grupos, equipe, entregas e certificados. O cliente contábil é cadastro próprio do escritório, com CPF/CNPJ único por
escritório (`ERP:docs/regras-assumidas.md:336`, conferido). Nada disso tem API de serviço.

Vínculo escritório ↔ empresa. O escritório emite um código de 10 caracteres, só o hash é gravado, validade de 30 dias,
só PJ; a empresa aceita com `admin.integrations`; CNPJ conferido só quando os dois lados têm; uma empresa tem um só
escritório ativo (`ERP:src/domain/accounting/link.ts:22-48`, `:64-80`, conferido). O aceite grava `company_relations`
com escopos fixos `fiscal.leitura` e `pacote.entrega` (`link.ts:90`, conferido). Lacunas:

| Lacuna | Evidência |
| --- | --- |
| Só `fiscal.leitura` é conferido, numa única chamada; `pacote.entrega` e `certificado.acompanhamento` nunca são conferidos | `ERP:src/domain/tenancy/relations.ts:20-24`, `:80`; `link.ts:149`; `ERP:src/domain/accounting/deliveries.ts:40` (conferido) |
| Não há escopo financeiro nem de folha | `relations.ts:20-24` (conferido) |
| O leitor "somente consulta" alcança qualquer coleção da empresa vinculada | `link.ts:150` (conferido); `ERP:tests/multiempresa-vinculos.test.ts:52` (do relatório) |
| A relação é recriada sozinha como ativa quando falta e o cliente está ativo: apagar não revoga | `link.ts:147-148` (conferido) |
| Autorização de certificados sobrevive ao desfazimento e passa ao escritório seguinte; validade do A1 sai pelo retrato fiscal sem ela | `link.ts:85`, `:115-121`, `:174`, `:200` (do relatório) |
| `validUntil` existe e ninguém lê; leitura e entrega não olham a situação das empresas | `ERP:src/lib/db/schema.ts:1491`; `relations.ts:74-77` (do relatório) |
| Pacote entregue baixa por id fora da carteira visível e sem `data.export` | `ERP:src/app/api/files/[id]/route.ts:24`, `:33-36` (do relatório) |
| Módulo desligado cai em "consulta histórica" e a entrega continua chegando | `ERP:src/lib/modules/access.ts:50-53` (conferido); `deliveries.ts:31-51` (do relatório) |

(b) Reúso.

| Necessidade do portal | O que existe | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Vínculo escritório ↔ cliente com origem, situação, autorização e histórico | `company_relations` e o fluxo de código | Implementar no Interos copiando o modelo, sem as lacunas | [PROPOSTA] consentimento por categoria mora no vínculo e morre com ele; uma porta por categoria |
| Carteira, grupos, equipe | Telas `/contabil/*` | Não há como reutilizar por API | Regras servem de referência |
| Download XMLs | Pacote ZIP por empresa e período | Integrar após rota nova no ERP | Listar e baixar pacotes já gerados [PROPOSTA] |
| Ver como parceiro, somente leitura | `ReadOnlyStore` | Reutilizar a ideia | Invólucro que nega gravação e mantém a trilha |
| Financeiro do Escritório | Módulo financeiro genérico do ERP; sem recorrência | Decisão do dono | Do financeiro, o pacote "Escritório contábil" do Interos só traz 18.01 e 18.02 (`src/domain/erp/packages.ts:59-65`, conferido) |

(c) Pontos de extensão (pedidos ao ERP). Expor `relationsOf` por rota (T34); listar e baixar pacotes; limitar as
coleções do leitor; conferir `pacote.entrega`; zerar a autorização de certificados ao desfazer.

### 5.3 Rede de certificação e certificados (E03)

(a) O que existe.
- A jornada está pronta e testada no domínio do ERP, em duas portas sobre `certificate_requests`: a Tela 67 do
  escritório (`/contabil/certificados`) e a venda da rede (`/rede/vendas`). O domínio soma 5.568 linhas em
  `src/domain/network/*.ts`, `certificates.ts`, `cert-catalog.ts` e `routines/network.ts` (contagem conferida).
- Não há API de certificados. A única rota é `POST /api/certificados/[id]`, que baixa o `.pfx` com sessão de usuário do
  ERP e senha (`ERP:src/app/api/certificados/[id]/route.ts:11-12`, conferido); as famílias de escopo não têm certificado (5.1).
- O contador não vende pela rede (`ERP:src/domain/network/sales.ts:45-53`, recusa em `:50`, conferido). Cupom,
  voucher, Bird ID gratuito e aviso de venda repetida são só da venda do parceiro (`ERP:docs/regras-assumidas.md:995`,
  conferido); a Tela 67 recusa produto gratuito (`ERP:src/domain/accounting/certificates.ts:286-299`, conferido) e
  usa "uma solicitação aberta por cliente".
- Situações da solicitação: aguardando pagamento, validação, pronto para emitir, emitindo, falha, aguardando
  autorização, pronto para baixar, baixado, cancelada (`ERP:src/domain/accounting/common.ts:61-72`, conferido). Não há
  "revogado" nem entidade de agendamento (busca, conferido).
- Certificadora, gateway, agenda e WhatsApp não existem; pagamento, validação e emissão são registro manual da equipe
  (do relatório). O ERP registra que vai substituir o InterSuite, "só dados de demonstração — não há migração"
  (`ERP:docs/regras-assumidas.md:913`, conferido). Não há extrator de certificados (busca, conferido).

(b) Reúso (vale para o caminho (a) da decisão 1).

| Necessidade do portal | O que existe no ERP | Decisão | Onde mexer |
| --- | --- | --- | --- |
| Cards e aba Validades e renovações | `certificateOverview`, `listKnownCertificates` | Integrar por API | Rota nova no ERP; projeção no Interos |
| Renovar ligado ao anterior | `createCertificateRequest` com `kind: "renewal"` | Integrar por API | Rota de mutação idempotente |
| Dashboard | `renewalPanel` | Integrar e complementar | Períodos de 15 e 45 dias, distribuição por certificadora e emissões de seis meses não existem |
| Vendas e protocolos | `listCertificateRequests`; protocolo `CERT-0001` por empresa | Integrar por API | Guardar no Interos só a referência [PROPOSTA] |
| Agendamentos | Campos de validação na solicitação | Complementar | Sem atendente e sem revogação |
| Vender certificado com piso, voucher, cupom, gratuito | Contador: só preço da rede | Integrar; o resto depende de extensão no ERP | Dúvida de negócio já registrada pelo E03 |
| Clientes com coluna Bird ID, importação CSV | Contador usa `accounting_clients`, sem Bird ID; sem importação | Implementar no Interos | Sobre o cliente mestre (seção 4.5) |
| Download do `.pfx` | Rota com senha do usuário do ERP | Encaminhar ao ERP | [PROPOSTA] a chave privada não passa pelo Interos |

Os três caminhos da decisão 1 (do relatório E03): (a) consumir por API pede família nova e rotas no ERP, e um
contexto de serviço, porque as funções exigem `ctx.user`; (b) assumir as regras pede reescrever o domínio da rede,
multiempresa por construção, sobre um Interos de organização única; (c) só encaminhar funciona hoje, mas exige
segundo login e mostra ao contador o menu inteiro do escritório no ERP.

(c) Pontos de extensão (pedidos ao ERP). Família `certificados` em `SCOPE_FAMILIES`; rotas de leitura e mutação;
variante de `findDuplicates` que não revele outra empresa (A2.19); aviso assinado a cada transição. No Interos:
`api-certificados.ts` sobre `http.ts`, credencial em `config.ts` e `.env.example`.

## 6. Armadilhas por regra da 1.1

Quando o fato já está descrito acima, a linha só remete.

Regra 1 — o usuário do portal nunca recebe página, dado, ação ou API de rota interna.

| # | Armadilha | Por quê | Evidência |
| --- | --- | --- | --- |
| A1.1 | Papel novo e módulo novo não isolam | Regras `"all"` e I4 | F1, F2 |
| A1.2 | Laço de redirecionamento | Negar o Início sem trocar o destino | F3 |
| A1.3 | Guarda no layout não basta | O layout não revalida na navegação; o de `(app)` só pede sessão | F5; `node_modules/next/dist/docs/01-app/02-guides/authentication.md:1352` (conferido) |
| A1.4 | 404 dentro do shell interno | Catch-all antes da guarda | X1 |
| A1.5 | Server Action e API são alcançáveis direto | Action é POST na rota; o proxy não roda em `/api` nem em caminho terminado em extensão | `…/02-guides/data-security.md:291`; `…/03-api-reference/03-file-conventions/proxy.md:249-251`; `src/proxy.ts:39` (conferido) |
| A1.6 | Actions isentas fora do passo zero | `setPresence`, `searchGlobal`, `demoSignInAction` | X4 |
| A1.7 | Parceiro resolvido como interno | Público perdido no caminho | X3 |
| A1.8 | Cobertura estrita com rota cega | Pontos cegos do verificador | X8 |
| A1.9 | Mapa de rotas internas no navegador | `hrefAccessMap` | X9 |
| A1.10 | Busca global não serve ao portal | Cache de 30 s compartilhado, 16 coleções lidas sem recorte, links internos | `src/server/search/queries.ts:86-88`, `:221-232` (conferido) |
| A1.11 | Notificação interna chega ao parceiro | `notify` escolhe destinatário por pessoa, papel ou departamento; o sino e a lista só filtram `userId` | `src/app/(app)/layout.tsx:30`; `src/server/notifications.ts:45-50`; exemplo `src/server/finance/service.ts:2445-2455` (conferido) |
| A1.12 | Parceiro em `users` entra em listas e atribuições internas | 22 pontos; pode receber tarefa, meta, fila, ramal, título | X2 |
| A1.13 | Parceiro como dono interno | `Lead.ownerId`, `Opportunity.ownerId`, `contract.sellerId` dão notificação com link interno, pontos, bônus e comissão de vendedor | `src/server/marketing/service.ts:319-328` (do relatório R11); `src/server/commissions/engine.ts:159` (conferido) |
| A1.14 | Retorno do login leva a rota interna | `safeNext` aceita qualquer caminho; o proxy grava `next` para toda rota não pública | F4; `src/proxy.ts:30` (conferido) |
| A1.15 | Peças candidatas a reúso apontam para `/meu-dia` | Logo, voltar, erro, 404, offline | `sidebar.tsx:115`; `app-error-view.tsx:93-97`; `(app)/not-found.tsx:19` (conferido); `top-bar.tsx:46`; `src/app/offline/page.tsx:21` (do relatório) |
| A1.16 | `/portal/contador` seria público | Prefixo do Portal do Cliente | F11 |
| A1.17 | Subdomínio não separa nada | O proxy decide pelo caminho; o mesmo deploy responde tudo; cookie preso ao host | `src/proxy.ts:13-16`; `src/server/auth/session.ts:89-96` (conferido) |
| A1.18 | IA interna alcançável | `getAgentSuggestions` por POST, chaves `"all"` em módulos por papel; contexto inteiro no retorno | Seção 4.10 (do relatório R10) |
| A1.19 | Leituras de produto, licença e ERP levam dado interno | `loadProductManagement`, `Product` com comissão e perfil fiscal, `quote` com `packageComparison`, `getErpCompanyView`, `ErpEmpresa.contaInterosId` | Seções 4.6 e 4.7; `src/server/erp/provisioning.ts:85` (conferido) |
| A1.20 | Estado de integração revela ambiente | `getIntegrationStatus()` traz nomes de variáveis | `src/server/integrations/status.ts:217-245` (do relatório R10) |
| A1.21 | Evento do portal dispara efeito interno | Linha do tempo, `lastInteractionAt`; tipo interno reusado credita gamificação e KPI; automações e processos recebem todo tipo | X12; `src/server/events/handlers/gamification.ts:18-29`, `handlers/index.ts:30-31` (do relatório R09) |
| A1.22 | Cadastro pelo caminho interno | `createClient` inicia jornada e funil; `updateClient` regrava; `updateContact` troca signatários de contrato | Seção 4.5; `src/server/clients/actions.ts:337-341` (do relatório) |
| A1.23 | Menu do usuário mostra papel e departamento internos | `UserMenu`, `ShellUser` | `user-menu.tsx:129-131` (conferido) |
| A1.24 | Login forçado por outro site (hipótese) | `POST /api/auth/session` não confere `Origin`; a conferência do Next cobre só Server Actions | `src/app/api/auth/session/route.ts:41-53`; `…/02-guides/server-actions.md:82` (conferido) [NÃO CONFERIDO em execução] |
| A1.25 | Marca e textos da equipe | Metadados INTEROS, abertura em vídeo em qualquer rota, "colaboradores autorizados" na privacidade | `src/app/layout.tsx:19-41`; `src/lib/intro.ts`; `src/app/(auth)/privacidade/page.tsx:20` (do relatório R01) |

Regra 2 — só registros do escritório ativo; o resto responde como inexistente.

| # | Armadilha | Por quê | Evidência |
| --- | --- | --- | --- |
| A2.1 | Organização não separa | Constante do processo | F7 |
| A2.2 | Consultas internas leem a base inteira | `list()` sem `where`; filtro posterior por dono interno | X7; `src/server/marketing/queries.ts:78-88` (conferido) |
| A2.3 | Escrita por id sem dono | `update`, `remove`, `create(id)` | X6 |
| A2.4 | Somas e painéis da organização | `sumField`, `txSumField`, `orgQuery` | `src/server/db.ts:118-146` (do relatório R04) |
| A2.5 | Escritório vindo do navegador | Não há escritório na sessão | `src/server/auth/session.ts:46-50` (conferido) |
| A2.6 | Revogação parcial | `sessionsRevokedAt` é do usuário inteiro; sair só apaga o cookie; senha trocada pela pessoa não revoga; aba antiga envia ação ao escritório novo | `session.ts:100-103`, `:148`; `reset-password-form.tsx:56-59` (conferido) |
| A2.7 | Revogar e reemitir no mesmo segundo derruba o cookie novo | `iat` em segundos contra revogação em milissegundos | `session.ts:148`; `auth-admin.ts:80-84` (conferido); `session.ts:64` (do relatório) |
| A2.8 | Job revoga tarde | Ninguém revalida fora da requisição | X11 |
| A2.9 | Cache sem escritório na chave | Padrão de cache de módulo | `src/server/search/queries.ts:221` (conferido); `src/server/kpis/formulas.ts:171-173` (do relatório) |
| A2.10 | Numeração revela volume | `nextNumber`, `COM-`, `PAG-` por organização | `src/server/db.ts:272` (conferido); `src/server/commissions/store.ts:21-32` (do relatório) |
| A2.11 | "Não é seu" responde diferente de "não existe" | Página: `notFound` × `redirect`; action: `BusinessError` × `PermissionError`; arquivo: 403 × 404; ERP: mensagem própria | `src/server/clients/documents.ts:521-524`; `src/server/erp/errors.ts:92-93` (conferido); `src/app/(app)/clientes/[id]/page.tsx:59-61` (do relatório) |
| A2.12 | Arquivo de outro escritório | `readChunk` e `streamFile` não conferem dono; cota de 3 GB e 10 envios por pessoa são da organização | Seção 4.9 (do relatório R09) |
| A2.13 | Chave posicional aponta para outro registro | Ordem recalculada a cada requisição | `src/server/portal/content.ts:236`; `service.ts:436-437` (conferido) |
| A2.14 | Financeiro sem recorte | Escopo ausente = empresa; comissão visível por `userId`; settings únicos; fornecedores com PIX e banco de todos; webhook acha cobrança só por `externalId` | `src/server/finance/queries.ts:59-71`; `src/server/commissions/access.ts:108-112` (conferido); `src/server/finance/webhook.ts:31` (do relatório) |
| A2.15 | ERP aceita qualquer empresa | Credencial do deploy; listas de toda a credencial; `POST /v1/empresas` é oráculo; idempotência por credencial sem expirar | `src/server/erp/http.ts:73-77` (conferido); seção 5.1 (do relatório E01) |
| A2.16 | "Um vínculo por par" sem trava | Leitura por consulta não trava linha inexistente | `src/server/docdb.ts:382`, `:625`; padrão em `src/server/erp/links.ts:16-18` (do relatório) |
| A2.17 | Atalho para fora do filtro | `docdb.collection(string)`, `docdb.sql()` | `src/server/docdb.ts:694-709` (do relatório R04) |
| A2.18 | Deduplicação revela outra carteira | Varre a empresa; devolve dados ou status; funde indicação com cliente existente | `src/server/clients/actions.ts:108`, `:120`; `src/server/marketing/service.ts:159-165` (conferido) |
| A2.19 | ERP revela certificado de outro canal | Aviso de venda repetida e "renovado" comparam a rede inteira | `ERP:src/domain/network/sales.ts:173-195`; `ERP:src/domain/network/renewals.ts:96-106` (conferido) |
| A2.20 | Origem forjável | Texto livre; webhook grava qualquer origem | Seção 2, contrato 2 (conferido) |
| A2.21 | Contexto de outro escritório | `DomainEvent` e `Notification` sem escritório; relatório Auditoria sem coluna de escritório | `src/domain/types.ts:1731-1741` (conferido); `types.ts:1683-1700`, `src/server/reports/build.ts:786-809` (do relatório) |
| A2.22 | Visibilidade para cima na rede | Níveis acima veem vendas e renovações do escritório contador | `ERP:docs/regras-assumidas.md:975` (conferido) |

Regra 3 — só clientes com vínculo ativo e só as categorias autorizadas.

| # | Armadilha | Por quê | Evidência |
| --- | --- | --- | --- |
| A3.1 | Documento sai inteiro | `select()` não projeta; o repositório trata documento lido como passável ao cliente | `src/server/docdb.ts:351-355`; `docs/arquitetura.md:66` (do relatório R04) |
| A3.2 | Projeção sem categoria | `buildPortalContent` não conhece categoria; `spread` em itens | `src/server/portal/content.ts:122` (conferido) |
| A3.3 | Ficha interna como fonte | `getClient360` e listas levam campos e usuários internos; seções ≠ categorias | Seção 4.5 (do relatório R05) |
| A3.4 | Leitura que grava | `listBillingsSwept` marca vencidas e emite evento | `src/server/finance/billing.ts:265-302` (conferido) |
| A3.5 | Torre sem vínculo | O vínculo do ERP cobre só fiscal; a Torre não olha vínculo; suspenso e vencido contam como contratados; empresa sem licença recebe tudo | Seção 0, correção 1; seção 5.2 |
| A3.6 | Copiar o vínculo do ERP com as lacunas | Leitor sem limite de coleção, escopos não conferidos, consentimento que migra | Seção 5.2 |
| A3.7 | Retrato de licença velho ou ausente | Mudança automática do ERP só vira histórico; vínculo sem alteração não tem retrato | `src/server/erp/inbound.ts:268-279`; `src/domain/erp/companies.ts:116` (do relatório R05) |
| A3.8 | Vínculo ERP ativo não prova vínculo de carteira | `getErpLink` só olha cliente ↔ empresa | `src/server/erp/links.ts:30-33` (do relatório) |
| A3.9 | XML traz dado pessoal | O destinatário quebra a garantia atual da Torre | E01 ficha P3 (do relatório) |
| A3.10 | Indicação vira acesso | Cliente reaproveitado na passagem para Vendas não pode gerar vínculo automático | `src/server/marketing/service.ts:541-552` (do relatório R11) |
| A3.11 | Dois códigos de vínculo | Interos ↔ empresa (72 h) e escritório ↔ empresa (30 dias) | `src/server/erp/provisioning.ts:292-300` (do relatório); `ERP:src/domain/accounting/link.ts:22-24` (conferido) |
| A3.12 | Prompt e anexo de IA | A montagem do prompt é a fronteira; conversa e anexo revalidam o vínculo ao ler | Seção 4.10 (do relatório R10) |
| A3.13 | ZIP de carteira | A autorização do stream é conferida uma vez; conferir cada cliente dentro do laço | `src/app/api/clientes/[id]/documentos/[arquivo]/route.ts:42-48` (do relatório R09) |
| A3.14 | Auditoria em claro | PIX, banco e valores do portal fora das listas de mascaramento | `src/domain/audit-format.ts:144`, `:147-161` (do relatório R09) |

Regra 4 — submódulo desligado some do menu e nega página, ação e API, sem apagar registros.

| # | Armadilha | Por quê | Evidência |
| --- | --- | --- | --- |
| A4.1 | Ativação por organização e por módulo de topo | Um módulo único "contador" não desliga submódulo | F8 |
| A4.2 | Falha abre | Leitura de ajustes em erro liga tudo | X5 |
| A4.3 | Esconder no menu não nega | O menu deriva de `has("<tela>.ver")` | `src/domain/permissions/navigation.ts:26-31` (do relatório R03) |
| A4.4 | `deactivatable` com efeito global | `true`: interruptor derruba todos os escritórios e documento antigo com `activeModules` faz o módulo nascer desligado; `false`: entra nos sempre ativos | `src/server/auth/permissions.ts:70`; `src/server/auth/access-admin.ts:312-329` (conferido); `permissions.ts:138-146` (do relatório) |
| A4.5 | Dependência escrita com `can` | `{ can: "<chave interna>" }` é sempre falso para o parceiro com passo zero | `src/domain/permissions/rules.ts:59` (do relatório R02) |
| A4.6 | Varreduras não sabem de submódulo | Comissões, títulos recorrentes, régua e ERP rodam na organização inteira | `src/server/automations/sweeps.ts:520-527` (do relatório R08) |
| A4.7 | "Não configurado" não é negação | Hoje vira mensagem amigável | `src/server/erp/tower-view.ts:112` (do relatório R07) |
| A4.8 | Sem ponto único na API | `requireApiPermission` só avalia a chave | `src/server/auth/session.ts:246-251` (conferido) |
| A4.9 | Semântica do ERP | "Desligado" mantém leitura e as entregas seguem chegando | Seção 5.2 |
| A4.10 | Dois interruptores | Desligar no Interos não desliga o acesso direto ao ERP | `ERP:src/lib/modules/catalog.ts:585-589` (do relatório E03) |

Regra 5 — usuário interno não opera o portal como contador; "ver como" é só leitura e auditado.

| # | Armadilha | Por quê | Evidência |
| --- | --- | --- | --- |
| A5.1 | Acesso rápido | Entra como qualquer usuário ativo, sem rastro | X13 |
| A5.2 | Senha conhecida pelo interno | Quem gere acessos redefine a senha do contador; a criação exige senha digitada por quem cria | `src/server/admin/actions.ts:447-484` (do relatório); `src/server/admin/schemas.ts:66-71`; `new-user-dialog.tsx:120` (conferido) |
| A5.3 | Ninguém concede chave do portal | I6 só deixa conceder o que o ator tem | `src/server/auth/invariants.ts:229-232` (conferido) |
| A5.4 | Administração sem filtro por público | Árvore, perfis por papel, módulos e "N usuários afetados" | `src/server/auth/access-admin.ts:149-155`, `:200-203`; `src/server/admin/access.ts:179`, `:211-232` (conferido) |
| A5.5 | Parceiro vira interno pela tela | O drawer exige papel e departamento e oferece qualquer papel, inclusive `admin` | `src/components/admin/user-drawer.tsx:188`; `src/server/admin/schemas.ts:56-60` (conferido) |
| A5.6 | Papel novo em `ROLE_KEYS` | Vira perfil editável, opção de select e destinatário "Papel: x" | `src/server/admin/access.ts:179` (conferido); `src/server/automations/queries.ts:116` (do relatório) |
| A5.7 | Capacidades pelo papel | `isAdmin`, `isManager`, `isDirector` saem do papel e são lidos fora do resolvedor | `src/server/auth/session.ts:109-117` (conferido); 21 linhas (do relatório R02) |
| A5.8 | Serviços sem permissão | `provisionCompany`, `submitLicenseChange`, `linkWithCode` não conferem; `canApprove` vem do chamador; o ERP só vê a credencial | `src/server/erp/changes.ts:327-328`, `:342` (do relatório R07) |
| A5.9 | Um ator só | "Ver como" e sessão delegada precisam de convenção `onBehalfOf` | `src/domain/types.ts:1686-1687` (do relatório R09) |
| A5.10 | Administrar empresa do cliente pelo ERP | E-mail com acesso vira administrador sem convite; reenvio devolve link | Seção 5.1 |
| A5.11 | Alteração de licença bloqueia o outro lado | Uma alteração aberta por empresa | `src/server/erp/changes.ts:380-384` (do relatório R06) |
| A5.12 | Crédito de IA gasto pelo interno | Ajuste manual precisa de action própria e evento | Seção 4.10 (do relatório R10) |
| A5.13 | Esconder é só no cliente | `AccessProvider` não nega; a negação está em cada action | `src/components/auth/access-provider.tsx:3-7` (do relatório R03) |
| A5.14 | Modelo do ERP oposto | Administrador da plataforma opera como qualquer empresa; equipe de certificação lê todos os escritórios | `ERP:src/lib/permissions.ts:281-289` (do relatório E02) |

## 7. Testes e verificadores que quebram ao acrescentar o módulo

| # | Arquivo:linha | O que fixa | Como atualizar |
| --- | --- | --- | --- |
| V1 | `tests/permissions/catalog.test.ts:32-38` | 12 módulos, 78 telas, 170 seções, 319 ações, 579 chaves (conferido) | Trocar os cinco números e o título a cada PR que mexer no catálogo |
| V2 | `catalog.test.ts:41-44` | `MODULES` na ordem de `MODULE_KEYS`; `MODULE_ACCESS` com as mesmas chaves (do relatório) | Chave em `src/domain/permissions/types.ts:8` e `src/domain/constants.ts:67-80` |
| V3 | `catalog.test.ts:29`, `:46-55` | Chave pt-kebab, prefixo do módulo, `.ver` em tela e seção (do relatório) | `portal-contador.<tela>.ver`; códigos em maiúsculas só como rótulo |
| V4 | `catalog.test.ts:204-205` | 105 páginas em `src/app` (conferido) | Somar cada `page.tsx`, inclusive catch-all do portal |
| V5 | `catalog.test.ts:206-215` | Toda página é rota de tela ou isenção; toda rota tem página (do relatório) | Tela e página no mesmo PR |
| V6 | `catalog.test.ts:241-254` | Mapa fixo de abas `?aba=` (do relatório) | Incluir tela do portal com abas |
| V7 | `catalog.test.ts:142-154` | `nav.order` contíguo e `href` único por módulo (do relatório) | Ordem 1..n no módulo novo; `admin` seguiria com 10 |
| V8 | `catalog.test.ts:68-71` | Nós `protected` = `PROTECTED_KEYS` (do relatório) | Só se o portal marcar chave protegida (I4 por público) |
| V9 | `tests/permissions/check-access.test.ts:109-111` | 105 páginas (10 isentas), 373 funções (3 isentas), 43 handlers (24 isentos) (conferido) | Atualizar a cada página, action e rota; sobem também se o verificador passar a ver alias e `route.ts` fora de `/api` |
| V10 | `tests/permissions/legacy.ts:15` | `MODULES_AFTER_T0 = ["comunicacao"]` (conferido) | Acrescentar o módulo; sem isso falham `equivalence.test.ts` e `navigation.test.ts:27` |
| V11 | `legacy.ts:18-83` | `KEYS_AFTER_T0`, `HREFS_AFTER_T0` (conferido `:83`) | Chaves e hrefs da tela de parceiros, se ficar em módulo existente |
| V12 | `legacy.ts:91-94` | `isAfterT0Href` supõe rota = `/<módulo>` (conferido) | Chave `portal-contador` para rota `/portal-contador` evita lista manual |
| V13 | `tests/permissions/equivalence.test.ts:484-489` | `admin` tem todas as chaves pela regra padrão (conferido) | Quebra com o passo zero; filtrar os módulos de parceiro |
| V14 | `equivalence.test.ts:262-273` | Ações do módulo `admin` equivalem a `isAdmin` (do relatório) | Tela de parceiros em `admin` com regra diferente quebra (T14) |
| V15 | `tests/permissions/navigation.test.ts:30-38` | `MOBILE_NAV` e `QUICK_ACTIONS` congelados, sem filtro (conferido) | Não declarar `nav.mobile` nem `quickAction` no portal, ou filtrar o módulo no teste |
| V16 | `navigation.test.ts:164-184` | T10: módulos ≠ `inicio`/`admin`; tudo desligado = só `inicio` (do relatório) | Passa se o módulo novo for desativável ou negado ao interno |
| V17 | `navigation.test.ts:119-145` | `hrefAccessMap` ≡ `canSeeHref` (do relatório) | Rota omitida tem de equivaler a "não visível" |
| V18 | `tests/permissions/precedence.test.ts:112-119` | Ativos = `admin`, `inicio`, `vendas` (conferido) | Quebra se o módulo novo tiver `deactivatable: false` |
| V19 | `tests/permissions/restricted.test.ts:146-148` | Isentos do modo restrito iguais no cliente e no servidor (conferido) | Mudar `permissions.ts:73` e `src/components/admin/access-model.ts:97` juntos |
| V20 | `restricted.test.ts:150-174` | Rascunho da interface = origem do servidor em todo nó (conferido) | Quebra com o passo zero; tirar da árvore os nós do outro público ou ensinar `draftDecision` |
| V21 | `tests/permissions/guards-admin.test.ts:26-28` | `futurePending` vazio (do relatório) | Não usar `futureGuards` para ação sem função |
| V22 | `tests/permissions/fixtures.ts:23-31`, `:49-51` | Usuários do seed e 80 combinações papel × departamento (conferido) | Usuários do portal fora de `USER_SPECS`; papel novo entra em todas as comparações |
| V23 | `tests/permissions/invariants.test.ts:171-234` | I4 e I6 (do relatório) | Mudam se houver "nunca negada" por público ou regra de concessão nova |
| V24 | `tests/permissions/guards-suporte.test.ts:91` e demais `guards-*` | Leem o código e procuram `redirect(ACCESS_DENIED_REDIRECT)` (conferido) | Quebram só se a constante mudar de nome |
| V25 | `tests/docdb/schema.test.ts:27-31` | Toda coleção de `COLLECTIONS` tem migration (conferido) | Migration no mesmo PR da coleção |
| V26 | `scripts/seed/verify.ts:50-60` | Cliente não cancelado com jornada; `mrr` = soma dos ativos (do relatório) | Cliente de carteira sem jornada precisa de regra própria |
| V27 | `scripts/seed/verify.ts:214-220`, `:251-273`, `:306` | Todo documento com `organizationId`; `inicio` e `admin` ativos; mensagem "(a)-(w)" (do relatório) | Teste de banco limpa o que cria; invariantes novos do portal |
| V28 | `tests/erp/erp-provisioning.dbtest.ts:89-101` | Depende do 404 de `POST /empresas` no ERP simulado (do relatório) | Se o dublê ganhar `/empresas`, a limpeza apaga `erp_links` e `erp_licenses` |
| V29 | `tests/erp/http.test.ts:52-60`, `:137-142` | Formato de `apis`; resposta sem envelope vira `http_<status>` (do relatório) | Mudam com família nova ou resposta binária |
| V30 | Typecheck de mapas exaustivos | `EVENT_TYPE_LABELS` (`src/domain/event-labels.ts:8`), `Record<PermissionOrigin,…>` (`access-admin.ts:51-59`, `access-model.ts:16`), `SOURCE_LABELS` (`src/server/marketing/service.ts:235-237`), `src/domain/commissions.ts:72`, `MODULE_ACCESS`, `Record<SweepKey,…>` (do relatório) | Rótulo para cada valor novo |
| V31 | `tests/permissions/script-imports.test.ts:44-65` | Serviço usado pelo seed não alcança `next/navigation` (do relatório) | Serviços do portal chamados pelo seed sem `redirect` |
| V32 | `tests/finance/contract-templates.test.ts`, `indices-sources.test.ts`, `signature.dbtest.ts` | Importam `writeZip`/`readZip` (do relatório) | Manter as assinaturas ao extrair o montador de ZIP |
| V33 | Sem teste hoje | `getCurrentUser`, proxy, `safeNext`, motor de comissões, `registerPayment`, provedor de IA, motor de eventos, `createLead` e `handoffToSales` (conferido por busca em `tests/`) | Criar junto com a mudança que os toca |

## 8. Documentação desatualizada

| Onde | O que diz | O que o código mostra |
| --- | --- | --- |
| `docs/arquitetura.md:581` | 11 módulos, 66 telas, 133 seções, 250 ações (460 chaves) | 12, 78, 170, 319 e 579 (V1) (conferido) |
| `docs/arquitetura.md:36` | `db.ts` exporta `batch` | O nome é `batchSet` (`src/server/db.ts:185`); `batch` é do docdb (conferido) |
| `docs/arquitetura.md:736`; `package.json:15`; `vitest.config.mts:4` | E2E `77-acessos.mjs` "na pasta de e2e"; `test:e2e` → `scripts/e2e.ts`; "scripts próprios com Playwright" | Não há pasta nem script de e2e (conferido) |
| `docs/arquitetura.md:118` | "fundo claro na área de conteúdo" | Tema único escuro (`docs/design-system.md:3`; `src/app/globals.css:47`, `:149`, do relatório R12) |
| `docs/arquitetura.md:49` | `PageHeader` em `src/components/layout/` | Está em `src/components/ui/page-header.tsx:24` (conferido) |
| `docs/design-system.md:90` | `AppShell { user, sections, unreadCount, quickActions?, showPresence?, children }` | Também `mobileNav`, `links`, `softphone` (`app-shell.tsx:49-71`, do relatório) (conferido o texto) |
| `docs/arquitetura.md:721` | Isenções de webhook e cron "listado em `scripts/check-access/analyze.ts`" | Estão em `src/domain/permissions/exemptions.ts` (conferido) |
| `docs/arquitetura.md:570` | Contador `counter_<prefixo>_<ano>` | `counter_${ORG_ID}_<prefixo>_<ano>` (`src/server/db.ts:272`) (conferido) |
| `docs/arquitetura.md:598-612` | Hierarquia (item 2) antes do valor próprio (item 3); modo restrito à parte | O código avalia o valor próprio antes dos pais e o modo restrito entre exceção e perfil (`permissions.ts:217-259`); muda a origem, não o resultado (conferido) |
| `docs/arquitetura.md:1203` | `quote` "roda na tela e no servidor" | Só `price-simulator.tsx:39` a chama (conferido) |
| `docs/central-de-produtos.md:321` | "boletos Bradesco já existentes" | Não há Bradesco no código; o boleto é registrado à mão (conferido o texto; resto do relatório R06) |
| `src/domain/permissions/vendas.ts:329`, `cs.ts:180` | `applyAt` em `context.ts:85` e `:288` | As chamadas estão em `src/server/ai/context.ts:76` e `:279` (conferido) |
| `src/server/erp/api-torre.ts:4-6` | "A Torre NÃO conhece o contrato" | Correção 1 da seção 0 (conferido) |
| `src/domain/types.ts:1238` | Envio pendente "descartado em 24 h" | `STORED_FILE_PENDING_TTL_MS` = 2 h (`src/domain/stored-files.ts:25`) (conferido) |
| `src/server/erp/catalog-store.ts:8`; `src/domain/permissions/admin.ts:896` | "rotina diária" do catálogo | Checagem a cada 6 h dentro da rotina de 5 min (do relatório R07) (conferido o texto) |
| `src/domain/permissions/exemptions.ts:76`, `:82` | "Hoje: requireUser (search/actions.ts:13)", "(presence.ts:18, 34)" | `search/actions.ts:15`; `presence.ts:19` (conferido) |

## 9. Dúvidas técnicas

As dúvidas de negócio ficam para a lista final de [DÚVIDA] da especificação. Aqui ficam as técnicas, sem repetição.

Identidade e sessão
- T1. E-mail de convite: recuperação do Supabase (texto e remetente no painel) ou `sendEmail` do Resend? No painel:
  validade do link, limite de envio, SMTP próprio (`README.md:51`: sem ele os e-mails não chegam) e endereços de
  retorno permitidos. (R01, R12)
- T2. Quais métodos de entrada estão ligados no projeto Supabase além de senha e Microsoft (link mágico, código por
  e-mail, cadastro aberto)? O servidor aceita qualquer access token válido (`src/server/auth/supabase-identity.ts:27-48`). (R01)
- T3. Microsoft para o contador: o app do Entra ID aceita contas externas? O Supabase une a identidade `azure` ao login
  com o mesmo e-mail? Não há código que faça esse vínculo. (R01, R12)
- T4. Mesma pessoa nos dois públicos: `createUser` recusa e-mail repetido (`src/server/admin/actions.ts:282-283`). Com um
  só login, qual público vale? (R01, R12)
- T5. Contador em `users` com campo de público (exige tratar os 22 pontos de X2 e a tela de usuários) ou coleção
  própria com o mesmo id (exige segundo caminho de identidade, contra `docs/arquitetura.md:575-576`)? (R01, R12)
- T6. Que `role` e `departmentId` o parceiro recebe: papel novo, papel existente sem capacidade, ou campos opcionais
  para o público parceiro? (R01, R02, R12)
- T7. Ids dos usuários do portal: `user_<chave>` ou prefixo próprio? `scripts/seed/verify.ts:229` exige `user_<uid>` nas
  exceções. (R04)
- T8. Subdomínio (decisão 5): cookie preso ao host; retornos de OAuth e e-mail usam a origem atual e precisam estar na
  lista do Supabase; PWA com nome e `start_url` próprios? (R01, R03)
- T9. A regra de limite de `/portal/*` no firewall da Vercel (`docs/arquitetura.md:829`) casa por `/portal/` ou por
  prefixo `/portal`? Por prefixo, pega `/portal-contador`. (R01)
- T10. O ambiente de demonstração do portal fica com `NEXT_PUBLIC_DEMO_MODE=true`? O acesso rápido listaria os
  usuários do portal e entraria sem senha (X13). (R01, R04, R12)

Autorização
- T11. Submódulo como `ModuleDef` próprio (reaproveita "módulo inativo" e agrupa o menu) ou grupo de telas de um
  módulo único (pede passo e origem novos e grupo em `NavDef`)? (R02, R03, R06)
- T12. Módulo do portal com `deactivatable: true` (interruptor geral; risco de nascer desligado em documento antigo)
  ou `false` (sempre ativo; quebra V18)? (R02, R06)
- T13. Com o passo zero, I6 impede qualquer interno de conceder chave do portal. Quem define as permissões das
  funções do escritório, e por qual tela? (R02)
- T14. Telas internas de gestão de parceiros no módulo `admin` (V14 exige equivalência a `isAdmin`) ou em módulo
  próprio? (R02, R12)
- T15. A recusa do parceiro em `setPresence` e nas demais isentas fica na action, numa guarda comum de público, ou
  nas duas? (R02, R03)

Dados, ambiente e testes
- T16. Dados de produção que o repositório não mostra: `organizations/{ORG_ID}` tem `activeModules` sem
  `inactiveModules` (módulo novo nasceria desligado)? `products` tem Internotas e Certificado? `lead_sources` tem
  `contador`, `parceiro` e `indicacao`, e qual `lead_scoring` vale? `clients` já tem documento repetido (impede índice
  único)? (R05, R06, R11)
- T17. Isolamento só na aplicação (servidor, testes, lint), sem RLS por escritório, é aceitável? RLS exigiria mudar
  como o docdb abre conexões. (R04)
- T18. Volume por escritório nas coleções grandes (notas, lançamentos, protocolos): vale a premissa de "milhares de
  docs" (`docs/arquitetura.md:62-63`)? Define paginação em memória ou no banco. (R04)
- T19. E2E: recriar no repositório ou validar ponta a ponta com `test:db` e roteiro manual? Os scripts citados nos
  documentos não existem. (R04)
- T20. O workflow "Preparar produção" apaga todas as coleções (`scripts/seed.ts:32-39`). Continua valendo depois de
  haver escritório real? (R04, R06)
- T21. Posso subir o Postgres 16 local deste ambiente para `npm run test:db`? O CI usa 17. (R04)
- T22. Cliente só de carteira em `clients`: filtrar as 31 leituras sem filtro (seção 0, correção 3) ou criar estado que
  elas ignorem? (R05)
- T23. Desvincular cliente da carteira mexe em `erp_links` (o estado "encerrado" nunca é gravado) ou só no vínculo do
  portal? (R05)
- T24. Nascimento e IBGE no cadastro mestre `clients` ou na solicitação de certificado? IBGE em `Address` some na
  edição interna (seção 4.5). (R05)
- T25. Fonte da "janela de vencimento" de licenças: `noticeDays` do contrato (padrão 30), constantes do CS (90/60/120)
  ou configuração nova? Nenhuma existe para licença. (R05)

ERP e integrações
- T26. Rotas novas do ERP (lançamentos, documentos, XML) com escopos novos na família `torre` ou credencial e família
  novas, com limite e trilha próprios? (R07, E01)
- T27. Limite de 240 leituras por minuto por credencial e por instância vale em produção? Haverá rota consolidada
  por carteira? E quais escopos tem a credencial da Torre em produção? (R07, E01)
- T28. XML e pacote vêm como binário ou como JSON com o conteúdo? `serviceRoute` só responde JSON e `http.ts` só lê
  JSON. (R07, E01)
- T29. Catálogo de módulos no modo demonstração: sem ERP não há `erp_catalogs`, e gravar recorte de teste mistura com
  homologação ou produção. (R07)
- T30. `linkWithCode` gera chave de idempotência nova a cada chamada: deve ser estável por tentativa se o portal
  reaproveitar o vínculo por código? (R07)
- T31. Pedir ao ERP um campo que obrigue convite (responder `409` quando o e-mail já existe) ou só recusar no Interos
  e-mails de usuários do portal e do escritório? (E01)
- T32. Homologação: a credencial de licenças só alcança uma lista de empresas e a primeira licença de empresa nova
  falha com `403 company_not_allowed`. Como testar "criar empresa" pelo portal sem intervenção manual? (E01)
- T33. Produção do ERP ainda responde `503 servico_nao_configurado` e o catálogo v2 está como "proposta". Há data? As
  unidades 04.01 a 04.03 continuam não vendáveis no catálogo publicado? (E01, R06)
- T34. Expor por API o vínculo escritório ↔ empresa do ERP (`relationsOf`, sem uso hoje) ou manter vínculo próprio no
  Interos? O escritório do portal é a mesma empresa `kind: "accounting"` do ERP, e qual a chave comum? (E01, E02)
- T35. Como o escritório vira nó contador da rede? Hoje só por tela (`/rede/novo`). (E03)
- T36. Em que modo estão `MULTIEMPRESA_ISOLAMENTO` e o controle de módulos (`legacy`, `shadow`, `enforced`) do ERP em
  homologação e produção? Em `legacy` e `shadow` toda checagem de módulo devolve `full`. (E01, E02)
- T37. Possível defeito no ERP, não provado: `linkedSnapshot` filtra por `issueDate` e o esquema só tem `issuedAt`.
  E `fiscal_documents` inclui notas recebidas? (E01)
- T38. Divergências entre documento e código do ERP (`modulosContratados`, `409 modulo_nao_contratado`,
  `empresa_ja_vinculada`, cursor não opaco, `usage` sem valor, reenvio a qualquer convidado): reportar à equipe do ERP
  ou só registrar? (E01)

Arquivos, jobs e eventos
- T39. Cota de arquivos: o portal divide os 3 GB da organização (já repartidos entre documentos e comprovantes LGPD)
  ou ganha fatia e teto por escritório? Tamanho e tipos do anexo da IA? (R09, R10)
- T40. ZIP de XML montado na requisição (até 300 s, em memória, sem ZIP64) ou por job com arquivo guardado; manter
  `writeZip` ou aceitar dependência nova? (R09, R12)
- T41. A rotina de 5 minutos depende de SQL rodado à mão no Supabase. Está ativa em produção? (R09)
- T42. Criar testes do motor de eventos (espelho na linha do tempo, handlers `"*"`) antes de mexer nele? (R09)
- T43. Reenvio de evento de pagamento depois de erro volta "já processado" sem baixar
  (`src/server/finance/service.ts:1528-1531`). É o comportamento desejado com provedor? (R08)
- T44. Frequências diária, semanal e quinzenal do Financeiro do Escritório: gerar adiantado, como
  `ensureRecurringPayables` faz com 30 dias, ou tudo até um limite? (R08)
- T45. Evento do portal leva `clientId`? Com ele, entra na linha do tempo interna, atualiza `lastInteractionAt`, aparece
  no histórico do contrato e pode disparar automações (X12). (R09, R10)

IA
- T46. SDK oficial da Anthropic ou manter `fetch` (`src/server/ai/provider.ts:3`)? Conversa, anexo, `usage` e erros
  tipados pesam a favor do SDK; `docs/arquitetura.md:24` pede registrar dependência nova. (R10)
- T47. Análise longa de arquivo: limite de tamanho na primeira entrega ou processamento assíncrono? Timeout de 30 s e
  nenhuma fila de jobs. (R10)
- T48. `max_tokens` de 2.000 a 4.000 e `stop_reason: "max_tokens"` sem tratamento: dimensionar e tratar truncamento como
  falha com estorno [NÃO CONFERIDO contra a API]. (R10)
- T49. Mesma chave e modelo dos agentes internos (`ANTHROPIC_API_KEY`, `INTEROS_AI_MODEL`) ou próprios do portal? A
  mesma chave divide o limite do provedor com os agentes internos. (R10)
