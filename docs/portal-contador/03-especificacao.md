# Portal do Contador — Especificação (etapa 1)

Situação (01/12/2026): **desenho do isolamento (seção 1) e mapa de submódulos (seção 2) aprovados** pelo dono do produto.
Decisões tomadas: D2, D-A1, D-A2 (funções fixas), D13 (ordem dos submódulos) e, em 01/12/2026, D3 (aceite do cliente),
D-C1 (correção só por pedido), D-C2/D-C3 (cadastro do contador fica na carteira até a Intercert aprovar) e D-L1
(licença pelo contrato no Interos), e mais tarde em 01/12/2026 D4 (comissões), D-C4, D-A5, D-F1 e a direção de D9 e
de Notas: dados (seção 4.1); as demais decisões da seção 4 seguem abertas. Implementado: a fundação inteira (seção 8, PRs 2 e 3); o resumo técnico está
em `docs/arquitetura.md`, seção "Portal do Contador". Carteira entregue: consulta (seção 7.1) e cadastro pelo contador,
pedido de correção e regra de aceite (seção 7.2); importação por planilha e aceite pelo Portal do Cliente ficam para
depois. Licenças entregue (seção 7.3). Comissões entregue (seção 7.4): regras e motor no Interos e a tela "Minhas
comissões"; a comissão de certificados chega com a venda pelo portal. Avisos do portal entregues (seção 7.5, D-A5).
Certificados, fase 1 entregue (seção 7.6): catálogo com o perfil do certificado, venda simples pelo Interos com aceite
na compra, cobrança e fila de emissão com validade (`/certificados`); fase 2 entregue (seção 7.7): venda e consulta
pelo Portal do Contador, com a comissão do escritório; fase 3 entregue (seção 7.8): avisos de emissão, cancelamento e
certificado a vencer (30, 15 e 7 dias). Venda de módulos do ERP pelo portal entregue (seção 7.9): configuração do pacote,
contrato da venda do escritório com o pacote no item e a tela "Venda de sistemas".

Fontes: requisitos em `00-prompt-original.md` (citado como "spec §N"); o que o mock mostra em `01-inventario-mock.md`;
tela a tela, o que já existe, em `02-matriz-mock-x-existente.md`; o que o código tem, com evidência arquivo:linha, em
`04-inventario-repositorio.md`; rotas do ERP em `contrato-erp-contabil.md`.

Marcadores: **[PROPOSTA]** sugestão minha; **[DÚVIDA]** algo que nem o código nem o mock respondem; **Dn** decisão n
da spec §6; **Pn** ficha de rota nova do ERP.

---

## 1. Desenho do isolamento: a decisão que vem antes de tudo

### 1.1 O problema em uma frase

O Interos foi construído para uma equipe interna: toda sessão válida entra no shell interno, várias telas têm regra
"todos" (Meu Dia, Clientes 360º, Tarefas, Performance), dezenas de pontos listam a coleção `users` inteira, e o único
recorte de dados é a organização, que é uma só. O contador externo precisa entrar no mesmo sistema sem enxergar nada
disso.

Fatos que decidem o desenho (conferidos no código; detalhes e linhas no `04`):

- Toda guarda interna (`requireUser`, `requireScreen`, `requirePermission`, `requireApiPermission`) passa por
  `getCurrentUser`, que lê **só** o cookie `interos_session` e **só** a coleção `users`
  (`src/server/auth/session.ts:160-191`).
- O cookie carrega `{ uid, iat, iatMs, exp, via }` (`session.ts:64-70`): `via` diz, dentro do trecho assinado, se a
  sessão veio de login verificado (`auth`) ou do acesso rápido (`demo`). Não há lugar para o escritório ativo.
- **O acesso rápido do modo demonstração estava ligado em produção quando esta análise foi feita.** O titular o desligou
  em 29/11/2026 (`NEXT_PUBLIC_DEMO_MODE=false` em Production e Preview; conferido em 01/12/2026: `/api/health` com
  `demoMode: false` e login sem os cartões; registro da entrada em produção em `docs/central-de-produtos.md`, §21). Antes disso, a trava de sessão do PR #57 tirava das sessões `demo` as
  chaves do ERP e da gestão de logins, mas "o resto do INTEROS continua aberto a qualquer visitante enquanto o acesso
  rápido estiver ligado" (`docs/arquitetura.md`, seção "Trava de sessão").
- `can()` sem permissões anexadas cai na matriz padrão do papel (`src/server/auth/permissions.ts:331-333`). Há cinco
  pontos que resolvem permissões só com id, papel e departamento. Um parceiro resolvido por qualquer um deles vira
  interno.
- O layout interno só exige sessão (`src/app/(app)/layout.tsx:14`) e monta busca global, notificações, presença e
  softphone. `setPresence` roda com sessão pura; a busca exige uma chave que todos têm.
- O catch-all `src/app/(app)/[...slug]/page.tsx` responde a qualquer URL sem página, dentro do shell interno.
- 74 leituras de lista da coleção `users`, 52 sem filtro: um parceiro guardado em `users` aparece em 22 pontos internos
  (seletores de responsável, ranking, metas, credor de contas a pagar, filas da Central, signatários, `/admin/usuarios`,
  acesso rápido do modo demonstração).
- `User.role` e `User.departmentId` são obrigatórios e só têm valores internos; `isAdmin`, `isManager` e `isDirector`
  derivam do papel.
- `list()`, `update()`, `remove()` e `create()` de `src/server/db.ts` não conferem dono; o banco tem RLS com política
  única. Não existe recorte por escritório em lugar nenhum.
- `authAdmin` trabalha pelo `interos_uid` guardado no Supabase Auth, não pela coleção `users`
  (`src/server/auth/auth-admin.ts`): o login pode apontar para qualquer id.

### 1.2 Três desenhos avaliados

| | A. Público no `User` (spec §1.3) | **B. Identidade e sessão próprias do parceiro (recomendado)** | C. Público no `User` com cookie separado |
| --- | --- | --- | --- |
| Onde mora o contador | `users`, com `audience: "parceiro"` | coleção nova `partner_users`, fora de `users` | `users`, com `audience` |
| Sessão | o mesmo cookie `interos_session` | cookie próprio `interos_partner_session` com o escritório ativo | cookie próprio |
| Regra 1 (nada interno) | **falha aberta**: cada guarda, action isenta, layout e um dos cinco pontos de resolução precisa lembrar do público; esquecer um devolve de 75 a 87 chaves internas ao contador, conforme o departamento | **falha fechada**: o contador não tem sessão interna, então toda página, action e API interna (inclusive as isentas e o layout) o trata como não autenticado | falha fechada nas guardas |
| Vazamento inverso (contador nas listas internas) | 22 pontos a filtrar hoje e todo `list<User>` futuro | **nenhum**: o contador não está em `users` | 22 pontos a filtrar |
| `role` e `departmentId` obrigatórios | papel e departamento fictícios, ou afrouxar o tipo (40 e 69 linhas de uso) | não se aplica: o parceiro tem função no escritório (responsável, operador, consulta) | papel fictício |
| `/admin/usuarios` | o parceiro aparece; um administrador pode dar a ele papel interno, até admin | não aparece; gestão em tela própria | aparece |
| Regra 5 (interno não opera o portal) | depende do passo zero | por construção: o interno não tem sessão do portal | por construção |
| Mecanismo de autorização | um só (catálogo + passo zero) | **um só**: o mesmo catálogo, o mesmo resolvedor com passo de público, a mesma navegação derivada e o mesmo `check:access` | um só |
| Reaproveita | `getCurrentUser`, revogação, `/api/auth/session` sem mudança | Supabase Auth, `authAdmin`, `/ativar-conta`, `/redefinir-senha`, `/api/auth/session` (com um ramo), o catálogo e o resolvedor | quase tudo |
| Custo novo | filtros espalhados e testes de equivalência | módulo de sessão do parceiro, três guardas com nome próprio, ramo no endpoint de sessão e no proxy, revogação do parceiro, extensão do `check:access` | filtros + sessão |
| Contra | o risco está no que alguém esquecer amanhã | duas coleções de identidade: quem for funcionário e contador precisa de dois logins (e-mails diferentes, porque o Supabase Auth exige e-mail único) | soma os contras de A e B |

**Recomendo B.** É o único desenho em que as regras 1 e 5 valem por construção, sem depender de lembrar de cada
ponto do código interno, hoje e nos próximos anos. Ele mantém o que a spec §1.3 pede de essencial: um só mecanismo
de autorização (catálogo, resolvedor, navegação derivada, `check:access`), o passo zero por público, grupo de rotas e
shell próprios, destino por público, recorte por escritório, projeção explícita, vínculos como entidades e submódulos
por escritório. O que muda é o lugar da identidade: fora de `users`. É uma segunda coleção de pessoas, não um segundo
sistema de autenticação nem de permissões; é o preço da falha fechada, e acho que vale.

O sistema por trás do mock mostra na prática o risco do desenho A. Lá o contador é um usuário comum com a chave
"Usuário contador" no cadastro; o menu do contador aparece conforme os apps ligados ao usuário, mas as rotas
`/accountant/*` não têm guarda: o painel de certificados abre sem o app liberado, e as telas de Notas liberam a tela
quando a consulta de permissão falha (`01`, seções de shell e defeitos). É exatamente a classe de erro que o desenho B
elimina por construção.

### 1.3 Como o desenho B funciona

**Identidade.** `partner_users` guarda a pessoa externa (nome, e-mail, situação, revogação). O login continua no
Supabase Auth, criado por `authAdmin` com `interos_uid = pu_<id>`. O prefixo `pu_` impede colisão com ids internos.

**Sessão.** Cookie `interos_partner_session`, HMAC com chave derivada de rótulo próprio (o mesmo padrão que separa a
sessão interna dos tokens do CSAT), `httpOnly`, 14 dias, preso ao host. Payload `{ uid, oid, iat, iatMs, exp, via }`, em que `oid`
é o escritório ativo; `via` e `iatMs` seguem a sessão interna desde o PR #57. **Em produção, só login verificado
(`via: "auth"`) abre o portal**: cookie do parceiro sem essa marca é recusado, não apenas travado como a sessão interna
do acesso rápido. O corte de sessões da pessoa (entrada por link de e-mail, senha trocada, vínculo desligado) usa o
mesmo procedimento de `revokeSessionsBefore` (`src/server/auth/session-revocation.ts`), aplicado a `partner_users`. Em **toda requisição** o servidor lê, numa só ida ao banco (`getAll`), a pessoa, o vínculo
pessoa ↔ escritório e o escritório, e confere: pessoa ativa; cookie posterior a `sessionsRevokedAt`; vínculo ativo;
escritório ativo. Qualquer falha de leitura **nega** (falha fechada, ao contrário do modo degradado interno, que libera
a matriz padrão). Um navegador tem um público por vez: emitir um cookie apaga o outro.

**Escritório ativo.** O `oid` do cookie é só a escolha; a autoridade é o vínculo lido do banco. O seletor mostra só
vínculos ativos. Trocar de escritório reemite o cookie, revalida o layout do portal e faz navegação completa (limpa o
cache do roteador). Ações que criam registros recebem o escritório que a página exibia e o servidor confere com o da
sessão: aba antiga, depois de uma troca, recebe "O escritório ativo mudou; recarregue a página" em vez de gravar no
escritório errado. Vínculo desativado no meio da sessão: o portal pede para escolher outro escritório (nunca troca
sozinho); sem nenhum, encerra a sessão com aviso.

**Catálogo.** Um módulo novo, `contador`, é o módulo pai CONTADOR da spec. Suas telas ganham um campo de submódulo
(seção 2). O resolvedor ganha o passo de público antes do módulo inativo:

1. nó do módulo `contador` com público interno → negado (origem `publico`);
2. nó de qualquer outro módulo com público parceiro → negado (origem `publico`);
3. tela de submódulo desligado no escritório → negada (origem `submodulo-inativo`);
4. daí em diante, a precedência atual (exceção do usuário, perfil, regra padrão, hierarquia).

A DSL ganha a regra `{ partnerRole: ... }` (responsável, operador, consulta). Um teste de integridade garante que nó do
portal só usa `"all"`, `partnerRole`, `partnerExtra` (o liberado a um operador, desde 28/12/2026) e combinações delas, e
que nó interno nunca usa as do parceiro. O módulo
`contador` não é desativável por organização e não aparece nas abas "Perfis e acessos" e "Módulos da empresa" de
`/admin/usuarios`: sem isso ele viraria um interruptor que derruba o portal de todos os escritórios e apareceria na
árvore de todo papel interno.

**Guardas.** Três funções com nome próprio, para o verificador distinguir: `requirePortalScreen` (página),
`requirePortalPermission` (Server Action) e `requirePortalApiPermission` (rota de API), mais `canPortal` (que lê só as
permissões anexadas, nunca a matriz padrão de um papel). Elas aceitam só chaves `contador.*`; as guardas internas
recusam chaves `contador.*` (tipo e verificador). Ação marcada como mutação é recusada para a função consulta mesmo com
ajuste individual: o usuário de consulta não grava nem chamando a action ou a API direto.

**`check:access`.** Passa a conhecer as guardas do portal e cobra, em modo estrito: página de
`src/app/(contador)/` chama `requirePortalScreen` com a tela dona da rota; página fora dele não usa guarda do portal;
toda função exportada de `src/server/accountant-portal/**` com `"use server"` chama `requirePortalPermission` com a
chave dona; rota em `src/app/api/portal-contador/**` usa `requirePortalApiPermission`; o layout do portal exige
sessão do parceiro. Os pontos cegos que o inventário achou (route.ts fora de `src/app/api`, `export const GET =
handle`, layout) entram na mesma mudança.

**Rotas e shell.** Grupo `src/app/(contador)/portal-contador/` com layout próprio (`PortalShell`): menu derivado das
telas do módulo `contador` agrupadas pelos grupos da seção 2.3, nome do escritório ativo, seletor de escritório, menu
do usuário com função no escritório (no lugar de "papel · departamento"), sem busca global, presença, softphone nem
notificações internas. Catch-all e `not-found` próprios do portal, para URL inexistente sob `/portal-contador/` não
cair no catch-all interno. Componentes de apresentação do kit são reaproveitados; `AppShell`, `TopBar`, busca global,
presença e softphone não.

**Entrada.** O `/login` atual continua sendo a única tela de login. Depois que o Supabase confirma a identidade,
`/api/auth/session` procura o `uid` em `users` (sessão interna) ou em `partner_users` (sessão do parceiro, com o último
escritório usado se ainda ativo, senão o primeiro ativo) e **devolve o destino**, calculado no servidor: o `next`
pedido só vale se for do público certo (parceiro: só `/portal-contador` e abaixo; interno: nunca `/portal-contador`);
senão, o início do público. O formulário de login e o retorno do OAuth passam a usar esse destino. O proxy ganha um
ramo para `/portal-contador` (sem cookie do parceiro → `/login?next=…`) e manda o parceiro que chega a rota interna
para `/portal-contador`; `/login` com cookie do parceiro leva ao portal. Nada entra em `PUBLIC_PATHS`, e
`/portal-contador` não casa com `/portal` (o proxy compara por igualdade ou por `"/portal/"` com barra,
`src/proxy.ts:16`). `/ativar-conta` e `/redefinir-senha` continuam, com o destino final decidido pelo servidor (hoje
vão fixos para `/meu-dia`).

**Destino de acesso negado por público.** Parceiro: `/portal-contador?erro=sem-permissao`. A Visão geral faz para o
parceiro o papel que o Meu Dia faz no invariante I4: `contador.acessar` e `contador.visao-geral.ver` não podem ser
negados a vínculo ativo, então não há laço. Interno: continua `/meu-dia`.

**Convite e desligamento.** Não existe convite por e-mail no Interos hoje: o administrador digita a senha inicial e o
único e-mail é o de recuperação do Supabase, pedido em `/ativar-conta`. Para o parceiro (decidido em D-A1): a
equipe Intercert convida o primeiro login de cada escritório, como responsável; depois disso, o responsável convida os
demais logins do mesmo escritório e escolhe a função de cada um. Em qualquer dos dois casos o servidor cria o login sem
senha e envia, pelos canais já integrados (`sendOrRecord`: e-mail por Resend ou SMTP, WhatsApp), uma mensagem com o
link de `/ativar-conta`, sem segredo nenhum; a pessoa define a senha pelo e-mail do Supabase. Sem canal configurado, a
tela mostra a mensagem para envio manual, identificado como tal. Desligar o vínculo bloqueia a próxima requisição da
pessoa naquele escritório, mesmo com a sessão aberta; sem nenhum vínculo ativo, a pessoa é desativada, o login é
desligado e as sessões são revogadas.

**Dados.** Todo acesso a dados do portal passa por uma camada única que recebe o escopo da sessão (`PortalScope`:
escritório, pessoa, função, submódulos) e nunca um escritório vindo do navegador:

- coleções do portal têm `officeId`; a camada sempre filtra por ele;
- leitura por id de registro de outro escritório devolve "não encontrado" (página `notFound`, action "Registro não
  encontrado", rota de arquivo 404, nunca 403);
- clientes chegam só pelo vínculo escritório ↔ cliente ativo, e só as categorias que ele autoriza; o portal se refere
  a um cliente pelo id do vínculo, nunca pelo id interno do cliente;
- dados internos (cliente, licenças, comissões, cobranças) saem por funções de projeção com lista de campos permitidos,
  no molde de `buildPortalContent`, com teste que procura vazamento no JSON;
- lint (`no-restricted-imports`) e teste de grafo de imports impedem código do portal de importar `db`, `docdb` e as
  consultas internas;
- cache com chave que inclui o escritório; numeração visível ao contador por escritório.

**Eventos.** Toda ação do portal emite evento com a pessoa e o escritório. [PROPOSTA] `DomainEvent` ganha `officeId`
opcional; eventos do portal nascem com `timeline: false` salvo quando importam à linha do tempo do cliente, e nunca
levam conteúdo sensível (pergunta ao assistente, nome de arquivo, valores fora da categoria autorizada). Tipos novos
entram em `EVENT_TYPES` e em `EVENT_TYPE_LABELS`.

**Lado interno.** Telas em Administração › Parceiros, declaradas no catálogo como qualquer tela interna (seção 6.7).

**"Ver como parceiro".** Fora da fundação. Se entrar depois: página interna somente leitura, com chave própria
sensível, evento de auditoria por abertura, renderizando os componentes do portal com os dados projetados, sem nunca
emitir cookie do parceiro.

**Modo demonstração.** Com `NEXT_PUBLIC_DEMO_MODE=true`, o acesso rápido do login deixa qualquer visitante entrar como
qualquer usuário interno; em produção ele está desligado desde 29/11/2026 (seção 1.1). Fora de produção, os usuários do portal do
seed entram num grupo próprio do acesso rápido, para navegar a demonstração. Em produção, o acesso rápido nunca lista
nem cria sessão de parceiro. **Pré-requisito para escritórios e clientes reais no portal: o acesso rápido desligado em
produção** — cumprido em 29/11/2026 (roteiro em `docs/central-de-produtos.md`, §20). Se algum dia ele for religado,
qualquer visitante volta a entrar como usuário interno e ver clientes, financeiro e contratos, inclusive os dados que o
portal mostra e a Administração › Parceiros: nenhum escritório real pode estar ativo nessa condição.

### 1.4 Cada regra da spec §1.1, como fica garantida e qual teste a prova

| Regra | Garantia | Teste automático |
| --- | --- | --- |
| 1. Nada interno para o portal | o parceiro não tem sessão interna; passo de público nega todo nó interno; shell próprio; catch-all próprio | (a) para todo nó do catálogo fora de `contador`, a resolução do parceiro é falsa, em todas as funções e com todos os submódulos; (b) `getCurrentUser` devolve null só com o cookie do parceiro e com cookie interno forjado com `uid` de parceiro; (c) toda função isenta de `EXEMPTIONS` chama guarda baseada em sessão interna ou exige token; (d) roteiro Playwright que entra como parceiro do seed e percorre todas as rotas de tela do catálogo interno e todas as rotas de `/api`, esperando redirecionamento ou 401/403/404. A lista sai do catálogo e de `EXEMPTIONS` |
| 2. Só o escritório ativo | `PortalScope` da sessão; camada de dados com `officeId`; id de outro escritório = inexistente | conjunto com escritórios A e B no banco simulado: cada consulta, busca, agregação, exportação e gravação do portal com o escopo de A não lista, não abre por id, não altera nada de B |
| 3. Só clientes com vínculo ativo e categorias autorizadas | vínculo escritório ↔ cliente como entidade; projeção por categoria | cliente sem vínculo, com vínculo suspenso, encerrado ou pendente não aparece; categoria não autorizada não aparece no JSON |
| 4. Submódulo desligado | passo `submodulo-inativo` no resolvedor; a camada de dados também confere | com o submódulo desligado: some do menu, a página redireciona, a action recusa, a API responde 403; ligar de novo mostra os mesmos registros |
| 5. Interno não opera o portal | o interno não tem sessão do portal; passo de público nega `contador.*` ao interno | resolução interna sem nenhuma chave `contador.*`; guardas do portal com só o cookie interno redirecionam |
| Função consulta | regra padrão + recusa estrutural de mutação | toda ação de mutação do módulo `contador` é falsa para consulta, inclusive com ajuste individual, chamando a action direto |
| Rota de retorno | destino decidido no servidor por público | `next` fora do portal é descartado para o parceiro no login e no retorno do OAuth; `next` do portal é descartado para o interno |

### 1.5 O que muda no código existente (fundação)

Arquivos internos tocados, todos com teste: `src/server/auth/session.ts` (guardas recusam chaves `contador.*`; nada
muda para o interno), `src/server/auth/session-revocation.ts` (o corte de sessões passa a servir também a
`partner_users`), `src/server/auth/permissions.ts` (passo de público e de submódulo), `src/domain/permissions/*`
(módulo `contador`, regra `partnerRole`, campo de submódulo e grupo de menu nas telas do portal), `src/server/admin/*`
e `src/components/admin/*` (esconder o módulo `contador` de Perfis e de Módulos da empresa),
`src/app/api/auth/session/route.ts` (ramo do parceiro e destino), `src/proxy.ts` (ramo do portal), formulários de login,
retorno do OAuth e redefinição de senha (destino vindo do servidor), `scripts/check-access/analyze.ts`, testes com
contagens fixas do catálogo (lista no `04`, seção 7), `src/domain/types.ts` e `supabase/migrations/` (coleções novas).
As jornadas internas não mudam de comportamento.

---

## 2. Mapa de módulos

### 2.1 Os três controles (spec §1)

| Controle | O que define | Onde fica | Quem altera |
| --- | --- | --- | --- |
| Ativação comercial | quais submódulos do portal o escritório tem | `partner_offices.submodules` | equipe Intercert (`admin.parceiros.submodulos.editar`) |
| Perfil | o que cada pessoa daquele escritório pode fazer | função no vínculo pessoa ↔ escritório + ajustes individuais dentro dos submódulos ligados | equipe Intercert; responsável do escritório dentro do que ele mesmo tem [PROPOSTA] |
| Contrato do cliente final | quais módulos do Notas aquele cliente usa | licença do cliente no ERP (`erp_licenses`), limitada pelo contrato e pela delegação | o contador, na tela Módulos, dentro desses limites; o ERP aplica |

### 2.2 Submódulos [PROPOSTA]

| Chave | Nome | Telas | Depende de | Nasce | Fonte dos dados | Bloqueio externo |
| --- | --- | --- | --- | --- | --- | --- |
| `escritorio` | Meu escritório (base) | Visão geral, Perfil e segurança, Equipe | — | sempre ligado, não desligável | composição dos outros submódulos | — |
| `carteira` | Carteira de clientes | Clientes (lista, ficha, cadastro, importação), Indicações | `escritorio` | ligado | `clients` + vínculo escritório ↔ cliente + `leads` | — |
| `licencas` | Licenças | Licenças | `carteira` | ligado | `client_products` + `contracts` (e `erp_licenses`) | janela de vencimento (D-L1) |
| `comissoes` | Minhas comissões | Comissões (abas Clientes e licenças; Certificação) | `carteira` | desligado | motor de comissões com beneficiário escritório | D4 decidida (seção 7.4); aba Certificação depende de D1 |
| `notas` | Notas: venda e gestão | Meus planos, Clientes Notas, Vendas de planos, Painel financeiro, Módulos do cliente | `carteira` | desligado | `product_packages`, contratos, cobranças do Interos; ERP para empresa e licença | D9, D10 |
| `notas-dados` | Notas: dados dos clientes | Notas fiscais, Download de XMLs, DRE dos clientes, Financeiro dos clientes | `carteira` | desligado | porta do Notas (adaptador do ERP) | D9; rotas novas do ERP (P1–P4, P8) |
| `acesso-delegado` | Acessar como cliente | ação em Clientes Notas | `notas` | desligado; exige permissão interna explícita | ERP (P6) | D9; aceite do ERP |
| `certificados` | Certificado digital | Painel, Certificados (abas Validades, Bird ID, Vendas, Agendamentos), Vender certificado | `carteira` | desligado | ERP, pela API de certificados que ainda não existe | D1 |
| `financeiro-escritorio` | Financeiro do escritório | Financeiro do escritório | `meus-clientes` | desligado | coleções próprias do escritório; nunca os dados da Intercert | nenhum: entregue (`05`, 8.6) |
| `assistente` | Assistente de IA | Assistente | `escritorio` (o cliente da pergunta usa `meus-clientes`) | desligado | API da Anthropic e coleções próprias do escritório | nenhum: entregue (`05`, 8.7) |
| — | Chave PIX | Chave PIX | — | **indisponível** ("Em breve"), não é interruptor | — | D10 |

Dependência é explícita: não se liga submódulo sem os de que ele depende; desligar um deles avisa quais caem junto.
Desligar esconde atalhos e nega página, action e API; os registros ficam.

### 2.3 Menu do portal [PROPOSTA]

O mock é referência, não molde. Duas mudanças em relação a ele: uma carteira só (o mock tem "Clientes" em Certificado
digital e "Meus Clientes" em Notas, para o mesmo cadastro) e o caixa do escritório separado dos dados dos clientes (o
mock põe "Financeiro do Escritório" dentro de Notas, e o atalho DRE dele leva à DRE dos clientes).

- **Meu escritório:** Visão geral · Clientes · Licenças · Minhas comissões · Financeiro do escritório · Assistente de IA
- **Certificado digital:** Painel · Certificados
- **Notas:** Meus planos · Clientes Notas · Vendas de planos · Painel financeiro · Notas fiscais · DRE dos clientes ·
  Financeiro dos clientes · Download de XMLs
- **Configurações:** Perfil e segurança · Equipe · Chave PIX (em breve)

Grupos recolhíveis, como no mock. Item de submódulo desligado não aparece.

### 2.4 Correspondência código → chave → rota

As chaves seguem o catálogo (`<m>.<tela>.ver` em pt-kebab; o teste de integridade recusa os códigos em maiúsculas, que
ficam como rótulo). Rotas em português, como as internas.

| Código da spec | Tela | Rota no mock (`/accountant`…) | Tela no catálogo | Rota no Interos | Submódulo |
| --- | --- | --- | --- | --- | --- |
| CONTADOR.ESCRITORIO.OVERVIEW | Visão geral | `/overview` | `contador.visao-geral` | `/portal-contador` | `escritorio` |
| CONTADOR.ESCRITORIO.LICENCAS | Licenças | `/licenses` | `contador.licencas` | `/portal-contador/licencas` | `licencas` |
| CONTADOR.ESCRITORIO.COMISSOES | Minhas comissões | `/commissions` | `contador.comissoes` (seções por aba) | `/portal-contador/comissoes?aba=clientes\|certificacao` | `comissoes` |
| CONTADOR.ESCRITORIO.PLANOS | Meus planos | `/plans` | `contador.planos` | `/portal-contador/notas/planos` | `notas` |
| CONTADOR.ESCRITORIO.IA | Assistente de IA | `/ai-assistant` | `contador.assistente` | `/portal-contador/assistente` | `assistente` |
| CONTADOR.CERTIFICADOS.DASHBOARD | Dashboard | `/certificates/dashboard` | `contador.certificados-painel` | `/portal-contador/certificados/painel` | `certificados` |
| CONTADOR.CERTIFICADOS.OPERACAO | Certificados digitais | base `/accountant` | `contador.certificados` (seções por aba) | `/portal-contador/certificados?aba=validades\|bird-id\|vendas\|agendamentos` | `certificados` |
| CONTADOR.CERTIFICADOS.CLIENTES | Clientes | `/clients`, `/clients/import` | `contador.clientes` (seção `importacao` com página própria) | `/portal-contador/clientes`, `/portal-contador/clientes/importar` | `carteira` |
| CONTADOR.NOTAS.CLIENTES | Meus Clientes | `/notas/clients` | `contador.notas-clientes` | `/portal-contador/notas/clientes` | `notas` |
| CONTADOR.NOTAS.DOCUMENTOS | Notas dos Clientes | `/notas/invoices` | `contador.notas-documentos` | `/portal-contador/notas/documentos` | `notas-dados` |
| CONTADOR.NOTAS.VENDAS | Vendas de Planos | `/notas/plan-sales` | `contador.notas-vendas` | `/portal-contador/notas/vendas` | `notas` |
| CONTADOR.NOTAS.FINANCEIRO.DASHBOARD | Dashboard Financeiro | `/notas/financial` | `contador.notas-painel` | `/portal-contador/notas/painel` | `notas` |
| CONTADOR.NOTAS.FINANCEIRO.DRE | DRE dos Clientes | `/notas/financial/dre` | `contador.notas-dre` | `/portal-contador/notas/dre` | `notas-dados` |
| CONTADOR.NOTAS.FINANCEIRO.CLIENTES | Financeiro dos Clientes | `/notas/financial/clients` | `contador.notas-financeiro-clientes` | `/portal-contador/notas/financeiro-clientes` | `notas-dados` |
| CONTADOR.NOTAS.FINANCEIRO.ESCRITORIO | Financeiro do Escritório | `/notas/financial/office` | `contador.financeiro` | `/portal-contador/financeiro` | `financeiro-escritorio` |
| CONTADOR.NOTAS.RELATORIOS.XML | Download XMLs | `/notas/reports/xml` | `contador.notas-xml` | `/portal-contador/notas/xml` | `notas-dados` |
| CONTADOR.NOTAS.CONFIG.SENHA | Configurar senha | `/notas/settings/password` | `contador.perfil` (seção `seguranca`) | `/portal-contador/perfil?aba=seguranca` | `escritorio` |
| (fora da tabela da spec) | Minha Chave PIX | `/notas/financial/pix` (oculta no menu) | `contador.pix` | `/portal-contador/pix` (indisponível) | — |
| (fora da tabela da spec) | Acessar como cliente | `/notas/client/*` | ação `contador.notas-clientes.acessar-como` | a definir com P6 | `acesso-delegado` |
| (fora da tabela da spec) | Equipe do escritório | não existe no mock | `contador.equipe` | `/portal-contador/equipe` | `escritorio` |
| (fora da tabela da spec) | Boas-vindas e tour | `/` | sem tela; tour no Perfil | — | `escritorio` |

"Configurar senha": no mock é a senha do contador no Notas, que o InterSuite guarda para entrar sozinho lá. Guardar
senha de outro sistema contraria a spec. [PROPOSTA] A tela vira "Perfil e segurança" (a senha do próprio portal, pelo
Supabase) e, se o Notas for o ERP, a gestão de acesso do cliente fica em Clientes Notas (reenviar convite, só antes da
ativação, sem mostrar o link ao contador).

---

## 3. Papéis e permissões no portal

Funções do vínculo pessoa ↔ escritório, padrão [PROPOSTA]:

| Ação | Responsável | Operador | Consulta |
| --- | --- | --- | --- |
| Consultar (ver telas dos submódulos ligados) | sim | sim | sim |
| Cadastrar e editar cliente da carteira | sim | sim | não |
| Importar clientes | sim | sim | não |
| Indicar cliente | sim | sim | não |
| Vender plano ou certificado | sim | sim | não |
| Renovar certificado | sim | sim | não |
| Exportar (XML, CSV, PDF) | sim | sim | não por padrão (ajustável) |
| Operar o financeiro do escritório | sim | não, até o responsável liberar aquela pessoa em Equipe; a chave Pix, nunca | não |
| Administrar módulos do cliente | sim | não por padrão (ajustável) | não |
| Acessar como cliente | só com o submódulo ligado e permissão interna explícita | idem | não |
| Convidar, mudar a função e desligar logins do escritório | sim (decidido em D-A1) | não | não |
| Ver margem e valores do escritório | sim | sim (ajustável) | sim (ajustável) |

Invariantes do portal [PROPOSTA], no molde dos I1–I6 internos e avaliados no estado resultante:

- **P1** todo escritório ativo tem ao menos um responsável ativo (implementado contando também o convidado: ele só
  entra com o escritório ativo, e a primeira entrada aceita o convite — sem isso, o primeiro escritório nunca ativaria);
- **P2** ninguém muda a própria função nem desativa o próprio vínculo;
- **P3** `contador.acessar` e `contador.visao-geral.ver` não podem ser negados a vínculo ativo (destino de acesso
  negado);
- **P4** consulta nunca recebe ação de mutação;
- **P5** ajuste individual só com chaves `contador.*`, dentro dos submódulos ligados, e quem ajusta só concede o que
  tem.

---

## 4. Decisões da spec §6

Para cada uma: o que o repositório e o mock mostram, o que recomendo e o que preciso de você.

**D1. Certificados e rede.** O ERP tem a jornada inteira com regras aprovadas, mas só em telas e Server Actions: a
única rota de certificado em `src/app/api/**` baixa o `.pfx` com sessão de usuário do ERP, e a interface de serviço do
Interos não tem família de escopo de certificados. Para o contador, o ERP só aplica preço da rede e renovação ligada à
anterior; voucher, cupom, Bird ID gratuito e aviso de venda repetida são da venda de Master, Regional e Revenda, e o
mock mostra os três na venda do contador. No ERP não há integração real com certificadora, pagamento ou agenda: tudo é
registro manual da equipe de certificação (o código do mock cita Soluti/SISCD para agendamento e emissão; se essa
integração for necessária, ela entra no ERP, dentro da D1). Assumir as regras no Interos (caminho b) seria reescrever cerca de 5.500
linhas de domínio. **Recomendo (a) em duas fases:** leitura (validades, protocolos e vendas da carteira do escritório)
e depois mutações (nova venda, renovação), quando o ERP publicar a API. Até lá o submódulo `certificados` fica
desligado e o bloco da Visão geral mostra "em breve". **Preciso:** do seu sim e de saber se a equipe do ERP aceita
entregar a família "certificados"; e se o contador vende com voucher, cupom e Bird ID gratuito (exige mudança no ERP)
ou não.
  **01/12/2026:** o titular pediu a explicação. A pergunta que decide: daqui para frente, o sistema oficial dos
  certificados é o ERP (caminho a, com a API de certificados do ERP) ou o Interos (caminho b, com integração direta com
  a certificadora e sem depender do ERP)? A comissão de venda de certificado (D4) espera essa resposta, porque precisa
  da fonte das vendas.
  **Decidido (01/12/2026, segunda rodada):** o certificado é vendido pelo Interos e pelo Portal do Contador, para quem
  usa o ERP e para quem não usa; depois de paga a venda, validação e emissão ficam no Interos (fila da equipe de
  certificação: agendamento, validação, protocolo, emissão, validade e aviso de renovação em 30, 15 e 7 dias). A
  integração direta com a certificadora vem depois.

**D2. Quem entra no portal.** O ERP tem a rede (Master, Regional, Revenda, Contador) com portal próprio em `/rede`, e
nela o nível de cima lê certificados e vendas dos de baixo sem aceite. **Recomendo:** só escritórios contábeis nesta
fase; a rede continua no ERP. O cadastro nasce com `kind: "contabil"`, para crescer depois sem refazer. **Decidido (29/11/2026):**
só escritórios contábeis.

**D3. Vínculo entre contador e cliente.** O ERP tem vínculo escritório ↔ empresa com aceite das duas partes por
código, mas só para PJ, com um escritório ativo por empresa, escopos que não andam juntos e nenhuma rota na API. No
Interos o cliente final não tem login. **Recomendo** vínculo próprio no Interos (`partner_client_links`), com:
origem (indicação convertida, cadastro pela equipe Intercert com evidência, pedido do escritório, importação);
categorias (cadastro, licenças, certificados, fiscal, financeiro, folha); aceite do cliente obrigatório para fiscal,
financeiro, folha e DRE, dado pelo **Portal do Cliente por token**, que já existe, com registro de evidência no molde
dos comprovantes LGPD; desvínculo que interrompe acessos novos e guarda o histórico. **Decidido (01/12/2026):** fiscal,
financeiro e folha só valem com o aceite do próprio cliente; cadastro, licenças e certificados valem com a autorização
registrada pela Intercert. **Ainda preciso:** se um cliente pode ter dois escritórios (um para certificado, outro para
Notas).

**D4. Comissão do contador.** O motor atual tem idempotência por `sourceKey`, gatilho na N-ésima mensalidade e
estorno com motivo, mas só comissiona usuário interno, a chave não inclui o beneficiário e não há teto. **Recomendo**
estender o mesmo motor com beneficiário (escritório), incluir o beneficiário na `sourceKey`, cadastrar regras de
parceiro por produto, e pagar por título em contas a pagar com o escritório como fornecedor, com pagamento registrado
à mão até existir provedor. A aba Certificação depende de D1 (o ERP já calcula a comissão de indicação do contador na
rede). **Preciso:** as regras de comissão do contador (produtos, base, percentual, gatilho, teto) e se ele vê só as
próprias comissões ou as do escritório inteiro.
**Decidido (01/12/2026):** o escritório ganha comissão pela indicação de clientes ao ERP e pela venda de certificados;
tudo configurável no Interos; o escritório acompanha as comissões do escritório inteiro. Especificação na seção 7.4
(a venda de certificados entra quando D1 definir a fonte das vendas).

**D5. Endereço e marca.** O cookie é preso ao host e os retornos de login usam a origem atual; subdomínio exige outra
sessão e endereços novos na lista do Supabase. **Recomendo** o mesmo domínio, em `/portal-contador`, e marca "Portal
do Contador · Intercert" com o design system do Interos (o contador conhece a Intercert; Interos é o nome da
ferramenta interna). **Preciso:** a marca; e se o contador instala um aplicativo próprio no celular (manifest com nome e
início próprios) ou usa o navegador.

**D6. Integrações reais.** No Interos: e-mail (Resend ou SMTP) e WhatsApp têm integração configurável
(`sendOrRecord`); assinatura pela Clicksign; cobrança só no modo manual (Asaas e Iugu citados no código, webhook de
cobrança responde 503). No ERP: certificados todos em registro manual. Não dá para ver pelo repositório o que está
configurado em produção. O código do mock cita os provedores do sistema por trás dele: Safe2Pay (subconta, split,
boleto, PIX e link), Soluti/SISCD (agendamento e emissão de certificado), Bird ID, ReceitaWS (consulta de CNPJ) e
ViaCEP; nenhum deles está integrado no Interos nem no ERP. **Recomendo:** convites e avisos pelos canais existentes; cobrança, repasse, emissão e
validação de certificado como registro manual identificado até D1 e D10. **Preciso:** confirmar o que está ligado em
produção.

**D7. Dados do InterSuite.** A documentação do ERP registra o InterSuite como portal antigo com só dados de
demonstração, sem migração (`docs/regras-assumidas.md:913` do ERP). **Recomendo:** nenhuma migração. **Preciso:**
confirmação.

**D8. Segundo fator.** Não existe; o servidor aceita qualquer token válido do Supabase e o navegador descarta a sessão
do Supabase depois do login, o que complica cadastrar um fator. **Recomendo:** fundação com e-mail e senha mais
revogação por vínculo; TOTP do Supabase como entrega própria logo depois, obrigatório para o responsável e para ações
sensíveis (dados bancários, exportação de XML). **Preciso:** se o segundo fator é condição para entrar em produção.

**D9. O que é o "Notas".** O catálogo do ERP tem um produto só ("ERP Intercert", 67 unidades comerciais) e nada marca
quais unidades formam o Notas; o Internotas existe só como produto do catálogo antigo do Interos. A API do ERP já
entrega empresas (criar com convite, listar, consultar), licenças (catálogo, retrato, simulação, histórico) e Torre
(agregados fiscais, posição financeira e DRE gerencial por grupo); falta lista de lançamentos, lista de documentos
fiscais, XML e DRE por conta e mês (fichas P1–P8 no `contrato-erp-contabil.md`). **Recomendo:** "Notas" = um pacote de
unidades do ERP (emissão fiscal mais financeiro básico) em `product_packages`, vendido pelo contador; a porta do Notas
com adaptador do ERP. **Preciso:** confirmação; se é outro serviço, onde estão o contrato de API e as credenciais de
teste; data das credenciais de produção do ERP.
**Direção (01/12/2026):** as regras do Notas são configuráveis no Interos, nada fixo no código — margem, teste grátis e
até quando o acesso vale (D-N1 a D-N3) viram cadastro. Falta confirmar o que forma o produto "Notas" no catálogo.
**Decidido (01/12/2026, segunda rodada):** o escritório vende os módulos do ERP (pacotes da Gestão de Produtos) e
certificados digitais (por exemplo, o A1). O ganho do escritório é a comissão configurável (regras da seção 7.4), sobre
o preço da tabela da Intercert; o escritório pode dar desconto até o limite configurado por produto (0% = sem
desconto). Quem compra pelo portal e ainda não é cliente vira cliente na venda (sem duplicar pelo CPF/CNPJ) e entra
na carteira do escritório.

**D10. Pagamento e repasse.** Não há provedor integrado. O mock esconde uma tela completa de subconta Safe2Pay com split
atrás do item "Minha Chave PIX", e o código dele cobra por boleto, PIX ou link do Safe2Pay. **Recomendo:** até a decisão, a venda de plano gera contrato e cobranças no Interos com
baixa manual; o excedente do contador vira título a pagar ao escritório; a Chave PIX fica indisponível. **Preciso:** o
provedor; quem recebe a mensalidade; como e quando o excedente chega ao escritório; como se valida o recebedor (mesmo
CNPJ do escritório? quem pode trocar a conta?).
**Decidido (01/12/2026, segunda rodada):** cobrança no Interos com baixa manual por enquanto; a Intercert cobra o
cliente e paga a comissão do escritório por título (seção 7.4). Em seguida, integração com o Bradesco por API
(boletos, recebimentos, conciliação e controle financeiro), depois de concluído o que está planejado para o portal.

**D11. Assistente de IA.** O Interos chama a API da Anthropic sem saldo, créditos, medição nem histórico; o mock não
tem IA de verdade (resposta fixa), anuncia 1 e 3 créditos mas cobra pelo custo da habilidade (5, 10, 3 ou 7; no código,
3 fixos com anexo, senão o custo da habilidade) e mistura assunto e habilidade. **Recomendo:** razão de créditos transacional com custos em configuração, reserva antes da
chamada e estorno em falha, crédito por evento confirmado uma vez só; anexos no armazenamento existente com cota
própria; conversa por escritório e por cliente vinculado; habilidades cadastradas pela equipe interna, como no mock
(que tem tela interna de skills com custo de 1 a 10 créditos e prompt de sistema). **Preciso:** quem paga os créditos;
se 1, 3, +50 e +200 valem;
cota grátis mensal; modelo. **Revista em 28/12/2026** (`05`, 8.7): a Intercert paga; 100 perguntas por mês em cada escritório,
ajustáveis, no lugar dos créditos, sem bônus nem excedente; um assistente só, sem habilidades; a conversa é da pessoa, que
pode compartilhar; o arquivo não é guardado.

**D12. Extrator Windows.** Nada no Interos nem no ERP. **Recomendo:** esconder a opção até existir componente oficial
que exporte metadados sem tocar na chave privada; oferecer modelo e CSV. **Preciso:** se existe esse componente.

**D13. Prioridade.** Recomendo começar pelo que tem dado no Interos e deixar para depois o que depende de terceiros:

1. Fundação (acesso, escritório, vínculos, shell, Visão geral, Administração › Parceiros, seed).
2. Carteira e indicações (cliente mestre sem duplicar, vínculo, cadastro, importação, indicação com atribuição).
3. Licenças.
4. Comissões (aba Clientes e licenças).
5. Notas: venda e gestão (Meus planos, Clientes Notas, Vendas de planos, Painel financeiro), com cobrança manual.
6. Notas: dados dos clientes, conforme o ERP publicar as rotas.
7. Financeiro do escritório (entregue em 28/12/2026: `05`, 8.6).
8. Certificado digital, quando houver API (D1).
9. Assistente de IA (entregue em 28/12/2026: `05`, 8.7).
10. Acesso delegado (P6) e Chave PIX (D10).

~~**Preciso:** sua ordem.~~ **Decidido (01/12/2026):** a ordem recomendada acima.

### 4.1 Decisões de 01/12/2026 (segunda rodada)

| Item | Decisão do titular | Efeito |
| --- | --- | --- |
| D4 | Comissão pela indicação de clientes ao ERP e pela venda de certificados; tudo configurável no Interos; o escritório acompanha as comissões do escritório inteiro | Seção 7.4; certificados esperam D1 |
| D9, D-N1 a D-N3 | Regras do Notas configuráveis no sistema, nada fixo (margem, teste, até quando o acesso vale) | Cadastro de regras no submódulo Notas |
| Notas: dados | Sem depender do ERP: integrações próprias, bem feitas, para não esperar rotas novas | A especificação do submódulo avalia as fontes (API da Torre que já existe; direto na fonte onde faltar) [PROPOSTA a detalhar] |
| D-F1 | ~~Reaproveitar o financeiro do ERP~~ Revista em 28/12/2026: versão simples no Interos, sem esperar o ERP | `05`, 8.6 |
| D-A5 | Licença a vencer e pedidos aprovados ou recusados avisam o contador; aviso para cada pessoa e para o escritório | Notificações do portal |
| D-C4 | Licença ativa = quando o ERP aplica a licença | Gatilho "licença aplicada pelo ERP" (seção 7.4) |
| D1 | Explicação pedida (resposta na própria D1) | Aguardando: o sistema oficial dos certificados é o ERP ou o Interos? |
| Acesso rápido | Desligar antes de tudo | Já estava desligado desde 29/11/2026 (seção 1.1) |
| D1 (segunda rodada) | Certificado vendido pelo Interos e pelo portal, para quem usa o ERP ou não; validação e emissão no Interos | Módulo de certificados no Interos (fila, validade, renovação) |
| D9 (segunda rodada) | O escritório vende módulos do ERP (pacotes da Gestão de Produtos) e certificados; ganha comissão configurável; desconto até o limite por produto; comprador novo vira cliente na venda | Venda pelo portal reaproveitando o caminho venda → contrato → cobrança → comissão |
| D10 (segunda rodada) | Cobrança no Interos com baixa manual por enquanto | Depois: integração com o Bradesco por API (boletos, recebimentos, conciliação, controle financeiro) |
| D9-V1 (01/12, terceira rodada) | Venda de módulos do ERP pelo portal gera o contrato direto, sem passar pelo funil do comercial | Contrato "aguardando contrato" com o escritório (seção 7.9); fora do funil, das metas e da gamificação |
| D9-V2 (01/12, terceira rodada) | Comissão da venda de módulos pelo portal: só o escritório | Contrato sem vendedor interno; regra da família do escritório |
| D9-V3 (01/12, terceira rodada) | Pacote no contrato: produto "ERP Intercert" do catálogo + o pacote guardado no item | Item com o pacote, a versão de preço e os módulos (unidades do ERP), assinado no documento |
| D9-V4 (01/12, terceira rodada) | Desconto do escritório com limite por pacote | Configuração do pacote em Produtos › Pacotes (sem limite cadastrado, sem desconto) |

---

## 5. Dúvidas de negócio [DÚVIDA]

Só as que mudam o desenho ou a regra. As técnicas estão no `04`, seção 9; as de cada tela do mock, no `01`.

Fundação e acesso

- **D-A1** ~~Quem cadastra escritórios e convida pessoas?~~ **Decidido (29/11/2026):** só o Interos (a equipe
  Intercert) cadastra o escritório e convida o primeiro login, como responsável. Depois disso o responsável convida os
  demais logins do mesmo portal, na tela Equipe. [PROPOSTA] Só o responsável convida (operador e consulta não), e ele
  pode convidar outro responsável, para o escritório não depender de uma pessoa só (invariante P1).
- **D-A2** ~~As três funções são fixas ou ajustáveis por pessoa?~~ **Decidido (01/12/2026):** fixas (o sistema define
  o que cada função faz, igual em todos os escritórios); ajuste por pessoa entra depois, se fizer falta. No código:
  perfil e exceção de papel interno não se aplicam ao parceiro, e a função consulta nunca recebe ação que grava. O
  primeiro ajuste por pessoa veio em 28/12/2026: o responsável libera o Financeiro a um operador (`05`, 8.6).
- **D-A3** Uma pessoa que é funcionária da Intercert e contadora existe? (no desenho B, precisa de dois logins com
  e-mails diferentes)
- **D-A4** ~~O login com Microsoft vale para o contador?~~ Respondida pela arquitetura: o provedor Microsoft só pode
  ser ligado restrito ao tenant da empresa (`docs/arquitetura.md`, "Trava de sessão"). O contador entra com e-mail e
  senha.
- **D-A5** ~~Notificações do portal: quais eventos avisam o contador, e o aviso é por pessoa ou por escritório?~~
  **Decidido (01/12/2026):** licença a vencer e pedido aprovado ou recusado avisam o contador (e, com a seção 7.4, a
  comissão elegível, paga ou estornada); o aviso vai para cada pessoa e para o escritório.
- **D-A6** O escritório parceiro que também é cliente da Intercert tem um cadastro só (o escritório aponta para o
  cliente existente)?
- **D-A7** A abertura em vídeo do Interos toca para o contador?

Carteira, licenças e comissões

- **D-C1** ~~O contador edita dados do cadastro mestre?~~ **Decidido (01/12/2026):** não edita; pede correção e a
  equipe Intercert aprova antes de gravar.
- **D-C2** ~~Cliente cadastrado pelo contador entra no funil interno?~~ **Decidido (01/12/2026):** fica só na carteira
  do escritório, fora do funil, até a Intercert aprovar (aprovado, vira lead com origem "Contador parceiro").
- **D-C3** ~~A indicação exige CPF/CNPJ?~~ Decorre de D-C2: o cadastro pede CPF/CNPJ válido (deduplicação e atribuição),
  e a Intercert decide o caso de documento já em atendimento sem revelar nada ao escritório.
- **D-C4** ~~Qual marco conta como "licença ativa" no funil de indicação: ganho, liberação financeira, go-live ou
  licença aplicada no ERP?~~ **Decidido (01/12/2026):** quando o ERP aplica a licença (a primeira alteração de módulos
  confirmada pelo ERP para a empresa do cliente).
- **D-L1** ~~Licença "a vencer": qual janela? O que é "sistema"?~~ **Decidido (01/12/2026):** o contrato no Interos;
  "a vencer" = fim da vigência nos próximos 30 dias (ajustável); "sistema" = produto do catálogo. [PROPOSTA, aplicada
  na seção 7.3] O ajuste é por escritório, pela equipe Intercert (Administração › Parceiros), de 1 a 180 dias.

Notas

- D-N1 a D-N3: **direção de 01/12/2026** — configuráveis no Interos (ver D9), sem valor fixo no código.
- **D-N1** Margem = mensalidade do cliente − custo do plano (por plano) ou − preço único por cliente? O custo é
  negociado por escritório? (No código do mock: preço − custo, nunca negativa; descontos padrão 15% e 20%, teto de 50%.)
- **D-N2** Duração do teste grátis, onde se configura, e o que o contador pode fazer com empresa bloqueada. (No código
  do mock a duração vem do plano, `trial_days`.)
- **D-N3** "Vale até {mês}": acesso até o último dia do mês? Cobra-se uma mensalidade ou a soma dos meses? Onde entram
  os descontos anual e bianual?
- **D-N4** O contador emite nota ou envia o certificado A1 do cliente na sessão delegada? (o mock oferece; a spec diz
  que não se infere emissão)
- **D-N5** A sessão delegada precisa de aceite do cliente?
- **D-N6** NFS-e entra? Quais situações de nota o contador vê (o ERP tem 12, o mock 4)?
- **D-N7** DRE: base do AV % (receita bruta ou líquida), regime (competência, como a do ERP, ou caixa), e "Trimestre"
  é o civil corrente ou os três últimos meses fechados?
- **D-N8** Download de XMLs: nome do ZIP e das pastas, eventos (cancelamento, carta de correção) e notas de entrada
  entram?
- **D-N9** No mock, a equipe interna libera planos por usuário (tela interna do Notas). O portal propõe liberar por
  escritório, como política comercial. Vale?

Financeiro do escritório

- **D-F1** ~~Construir no Interos, reaproveitar o financeiro do ERP (exige o escritório como empresa do ERP e rotas
  novas) ou deixar fora?~~ ~~**Decidido (01/12/2026):** reaproveitar o financeiro do ERP.~~ **Revista (28/12/2026):**
  construir no Interos (`05`, 8.6).
- **D-F2** Com parcelas, o valor é o total (dividido, como em contas a pagar) ou o de cada parcela? Repetição e
  parcelas convivem? **Como ficou (28/12/2026):** a pessoa escolhe entre o total e o de cada parcela; repetir e parcelar
  não se misturam [PROPOSTA].

---

## 6. Especificação da fundação (o primeiro submódulo a codar)

Escopo: acesso, escritório, pessoas, vínculos, shell e isolamento; a Visão geral nasce com o bloco do escritório e os
blocos dos submódulos ainda vazios.

### 6.1 Problema
O contador parceiro não tem acesso ao Interos, e o Interos não tem como recebê-lo sem expor dados e funções internas
(seção 1.1).

### 6.2 Objetivo
O contador entra direto no seu portal, opera só sobre o escritório ativo e a carteira autorizada, e a equipe Intercert
administra escritórios, pessoas, submódulos e vínculos, com as cinco regras da spec §1.1 provadas por teste.

### 6.3 Requisitos funcionais
1. Login pelo `/login` atual; destino por público decidido no servidor.
2. Primeiro acesso por `/ativar-conta`; troca de senha por `/redefinir-senha` e pelo Perfil.
3. Shell do portal com menu derivado do catálogo e dos submódulos ligados, seletor de escritório e menu do usuário.
4. Visão geral com nome do escritório, função da pessoa, submódulos ligados e atalhos.
5. Perfil e segurança: nome, e-mail, troca de senha, sair, rever o tour [PROPOSTA].
6. Administração › Parceiros (interno): lista e cadastro de escritórios; situação; submódulos; pessoas (convidar,
   mudar função, desligar, reenviar convite); vínculos com clientes (criar, categorias, suspender, encerrar, histórico);
   vendedor responsável.
7. Equipe (portal, para o responsável): convidar os demais logins do escritório, escolher a função de cada um,
   reenviar convite e desligar (decidido em D-A1).

### 6.4 Regras de negócio
- Escritório: CNPJ válido (dígito verificador) e único entre escritórios; situações `implantacao`, `ativo`, `suspenso`,
  `encerrado`; só `ativo` dá acesso; suspenso mostra aviso e nega tudo.
- Pessoa: e-mail único entre pessoas do portal; não pode ser e-mail de usuário interno.
- Vínculo pessoa ↔ escritório: um por par; situações `convidado`, `ativo`, `suspenso`, `desligado`; invariantes P1–P5.
- Vínculo escritório ↔ cliente: um por par; situações `pendente` (aguardando aceite), `ativo`, `suspenso`, `encerrado`;
  categorias com quem autorizou e quando; encerrar não apaga registros; reativar guarda o histórico.
- Submódulos: dependências explícitas; `escritorio` sempre ligado.

### 6.5 Casos especiais
- Pessoa com vários escritórios: o seletor mostra só os ativos; sem nenhum, sem acesso.
- Vínculo desligado com a sessão aberta: a próxima requisição nega; o portal pede outro escritório ou encerra.
- Troca de escritório em outra aba: ação de criação recusada por escritório divergente.
- Cookie do parceiro e cookie interno no mesmo navegador: emitir um apaga o outro.
- Banco indisponível: o portal mostra erro e não libera nada.
- URL inexistente sob `/portal-contador/`: 404 do portal.
- Interno que abre `/portal-contador`: vai para o login e dali para o Meu Dia.

### 6.6 Fluxo do usuário
1. A equipe Intercert cadastra o escritório e liga os submódulos.
2. Convida a pessoa (função responsável). A pessoa recebe a mensagem, abre `/ativar-conta`, define a senha pelo e-mail
   do Supabase e entra.
3. O login a leva à Visão geral do escritório. Com vários escritórios, ao último usado.
4. O responsável convida os demais logins do escritório (operador, consulta ou outro responsável) na tela Equipe
   (decidido em D-A1).
5. A equipe Intercert vincula clientes à carteira (ou o vínculo nasce de indicação e aceite, nos submódulos seguintes).

### 6.7 Papéis e permissões
Portal: módulo `contador`, telas `contador.visao-geral`, `contador.perfil`, `contador.equipe`, regras por função
(seção 3). Interno: tela `admin.parceiros` com seções Dados, Submódulos, Equipe, Carteira e Histórico; ações
`admin.parceiros.criar`, `.editar`, `.submodulos.editar`, `.equipe.convidar`, `.equipe.editar`, `.equipe.desligar`,
`.carteira.editar` (sensível) e, nos submódulos seguintes, `.planos.configurar` e `.acesso-delegado.permitir`
(sensíveis). Padrão: só administrador (o teste de equivalência exige isso para telas de Administração); diretoria e
gestão comercial por ajuste de perfil.

### 6.8 Estrutura do banco de dados
Migration nova `supabase/migrations/20261201000000_portal_contador.sql`, com `select interos.create_doc_table(…)` para
quatro coleções, todas em `COLLECTIONS`:

| Coleção | Id | Campos principais |
| --- | --- | --- |
| `partner_offices` | automático | `name`, `legalName`, `document` (CNPJ), `kind: "contabil"`, `status` + motivo, data e autor da mudança, `submodules[]`, `salesRepId` (usuário interno), `clientId?` (o escritório como cliente da Intercert), contato, `createdAt/By`, `updatedAt/By` |
| `partner_users` | `pu_<automático>` | `name`, `email` (minúsculas), `phone?`, `active`, `sessionsRevokedAt?`, `lastLoginAt?`, `lastOfficeId?`, `tourSeenAt?`, `createdAt/By` |
| `partner_memberships` | `<officeId>__<partnerUserId>` (garante um por par) | `officeId`, `partnerUserId`, `role`, `status`, `grants?` (ajustes `contador.*`), `invitedAt/By`, `activatedAt?`, `endedAt/By/Reason?` |
| `partner_client_links` | `<officeId>__<clientId>` | `officeId`, `clientId`, `status`, `origin`, `categories[]` (categoria, quem autorizou, quando, evidência), `referralId?`, `startedAt`, `endedAt/By/Reason?` |

Toda gravação que lê e escreve o mesmo documento usa `runTransaction`. Índice: igualdade em `officeId` já é atendida
pelo índice GIN de `data` que toda tabela ganha.

### 6.9 APIs e integrações
Supabase Auth (login, recuperação de senha); `authAdmin` (criar login sem senha, desativar, revogar); `sendOrRecord`
(convite por e-mail ou WhatsApp, ou registro manual identificado). Nenhuma rota de API pública nova na fundação.

### 6.10 Automações
Convite com reenvio; desativação automática da pessoa sem vínculo ativo; revogação de sessão ao desligar.

### 6.11 Relatórios
Não se aplica na fundação. Os eventos novos entram no relatório Auditoria existente, com filtro por escritório.

### 6.12 Dashboards
Visão geral do portal (base). Do lado interno, a lista de parceiros com contagens (pessoas ativas, clientes vinculados,
submódulos).

### 6.13 Indicadores
Escritórios ativos, pessoas ativas por escritório, convites pendentes, vínculos de carteira por situação.

### 6.14 Auditoria
Eventos com ator, escritório, ação, recurso e hora, com `changes` de/para: `partner.office_created`,
`partner.office_updated`, `partner.office_status_changed`, `partner.office_submodules_changed`, `partner.user_invited`,
`partner.user_activated`, `partner.membership_changed`, `partner.membership_ended`, `partner.client_link_created`,
`partner.client_link_changed`, `partner.client_link_ended`, `partner.login`, `partner.office_switched` (nomes
finais seguem a convenção de `EVENT_TYPES`).

### 6.15 Segurança
Seção 1 inteira. Mais: limite de tentativas de login fica no Supabase; nenhuma senha passa pelo servidor do Interos;
nenhum link de convite com segredo; cabeçalhos `no-store` nas páginas do portal; em produção, sessão de parceiro só
por login verificado; escritórios e clientes reais só depois da virada que desliga o acesso rápido em produção.

### 6.16 Melhorias futuras
Segundo fator (D8); "ver como parceiro" somente leitura; notificações do portal; busca do portal recortada por
escritório; aplicativo próprio no celular (D5).

---

## 7. Submódulos frente ao mock: o que melhorar

Especificação completa de cada submódulo (os 16 itens) entra aqui antes de codá-lo. Por ora, o que a leitura do mock
já mostra:

| Submódulo | Automatizar | Cortar cliques | Prevenir erro | Aviso automático | Onde IA ajuda de verdade |
| --- | --- | --- | --- | --- | --- |
| Meu escritório | totais da mesma fonte das telas de origem (no mock eles divergem) | todo card abre a lista já filtrada (no mock nenhum card é clicável) | — | resumo do que precisa de ação hoje | resumo semanal da carteira |
| Carteira | CEP com cidade, UF e IBGE; dígito verificador; deduplicação por CPF/CNPJ | importação direto do modelo; revisão com correção na própria linha | documento repetido; data e telefone inválidos antes de gravar | indicação que virou negociação ou licença | mapear colunas de planilha fora do modelo |
| Licenças | situação calculada pela janela de vencimento | do card para a lista filtrada (o mock só tem resumo) | — | licença vence em N dias | — |
| Comissões | geração pelo motor no pagamento confirmado | filtros na URL (o mock perde tudo ao recarregar) | — | comissão liberada, paga ou estornada | — |
| Notas: venda | teste grátis que bloqueia sozinho; pagamento que ativa ou prorroga | "Meus planos" abre a venda com o plano escolhido; "Cobranças" mantém a empresa | mensalidade abaixo do mínimo; bianual menor que anual; e-mail do cliente igual ao do contador | teste acaba em 3 dias; mensalidade atrasada | sugestão de plano pelo volume de notas |
| Notas: dados | ZIP de XML gerado em segundo plano, com aviso | período padrão no mês corrente | período longo demais | nota rejeitada do cliente | auditoria de XML (rejeições, CFOP e CST incoerentes) |
| Certificado digital | renovação que cria a solicitação ligada à anterior | renovar da própria lista | venda repetida; valor abaixo do mínimo | vencimento em 30, 15 e 7 dias; cliente sem contato | prioridade de quem renovar primeiro |
| Financeiro do escritório | recorrência e parcelas, com o centavo que sobra na última | baixa no próprio lançamento | repetição e parcelas em conflito | contas a vencer | categorização de lançamentos |
| Assistente de IA | devolução do lugar quando a pergunta falha | perguntas de exemplo; cliente da conversa | o que não cabe no mês é dito antes do envio | 80% e fim das perguntas do mês | é o próprio submódulo |

### 7.1 Carteira — fase consulta (submódulo `carteira`)

Primeira entrega do submódulo: o escritório **vê** os clientes que a Intercert vinculou à carteira dele, cada um só nas
categorias autorizadas. Cadastro pelo contador, indicação, importação e pedido de vínculo ficam para a fase seguinte,
porque dependem de D3 e D-C1 a D-C4 (abaixo, item 16).

1. **Problema.** Hoje o contador não vê no Interos quais clientes estão sob a responsabilidade dele, nem o que pode
   consultar de cada um; pergunta à Intercert por e-mail ou telefone.
2. **Objetivo.** Lista e ficha dos clientes da carteira, com a autorização de cada categoria à vista (quem autorizou e
   quando), sem nenhum dado interno da Intercert.
3. **Requisitos funcionais.** Lista em `/portal-contador/clientes` com busca por nome ou documento e filtro por
   categoria, na URL (`?q=`, `?categoria=`); ficha em `/portal-contador/clientes/[id]`; bloco "Carteira" na Visão geral
   com o total e o atalho para a lista; celular com cartões (sem tabela larga).
4. **Regras de negócio.** Só cliente com vínculo ATIVO com o escritório ativo (regras 2 e 3). Identificação mínima
   (nome fantasia, CPF/CNPJ e categorias) para todo vínculo ativo, porque qualquer categoria precisa identificar o
   cliente; razão social, endereço, telefone, e-mail, site e contato principal só com a categoria **cadastro**
   [PROPOSTA]. Nunca: valores (mensalidade), saúde, responsáveis internos, notas, etiquetas, origem, campanha,
   jornada, preferências de comunicação.
5. **Casos especiais.** Vínculo suspenso ou encerrado some da lista e a ficha responde "não encontrado" (não "sem
   permissão"); cliente de outro escritório idem; cliente removido do cadastro some; categoria retirada vale na
   próxima requisição.
6. **Fluxo do usuário.** Visão geral → "Ver carteira" → lista (busca/filtro) → ficha → voltar com o filtro preservado.
7. **Papéis e permissões.** Tela `contador.clientes` (submódulo `carteira`), regra "all": as três funções consultam.
   Sem ações nesta fase.
8. **Banco de dados.** Nada novo: `partner_client_links` (já existe) + leitura de `clients` e `contacts` pela camada
   escopada (`scope.ts`), que devolve só a projeção.
9. **APIs e integrações.** Nenhuma.
10. **Automações.** Nenhuma nesta fase (aviso de vínculo novo entra com as notificações do portal, D-A5).
11. **Relatórios.** Nenhum.
12. **Dashboards.** Bloco da Visão geral (total da carteira, da mesma fonte da lista).
13. **Indicadores.** Clientes ativos na carteira; por categoria autorizada.
14. **Auditoria.** Leitura não gera evento; as mudanças do vínculo já são auditadas (Administração › Parceiros).
15. **Segurança.** Projeção montada no servidor; a página não recebe o documento interno; teste prova que campo interno
    nunca sai e que vínculo inativo ou de outro escritório dá "não encontrado".
16. **Melhorias futuras e pendências.** Fase seguinte, depois das decisões: cadastro e edição pelo contador (D-C1,
    D-C2), indicação com atribuição e deduplicação por documento (D-C3, D-C4), importação por planilha, pedido de
    vínculo com aceite do cliente pelo Portal do Cliente (D3); resumo semanal da carteira.

### 7.2 Carteira — cadastro pelo contador e pedido de correção (submódulo `carteira`)

Decisões D-C1, D-C2/D-C3 e D3 (01/12/2026).

1. **Problema.** O contador não tem como trazer à Intercert um cliente novo nem avisar que um cadastro está errado,
   a não ser por fora do sistema, sem registro.
2. **Objetivo.** O escritório cadastra o cliente na carteira (fica aguardando a Intercert, fora do funil) e pede
   correção de cadastro; a Intercert decide numa fila só, com histórico.
3. **Requisitos funcionais.** Portal: "Cadastrar cliente" na lista de Clientes; "Pedir correção" na ficha (só com a
   categoria cadastro); "Enviados à Intercert" com a situação de cada pedido. Administração › Parceiros: aba
   Solicitações na ficha do escritório (aprovar ou recusar, com motivo) e o total pendente na lista.
4. **Regras de negócio.** Cadastro: CPF ou CNPJ válido, nome, contato com telefone ou e-mail; o mesmo documento não
   pode ter dois cadastros pendentes no escritório. Aprovado, vira lead no funil com origem "Contador parceiro" e o
   escritório como autor; recusado, com motivo (ou "já em atendimento pela Intercert", sem dizer de quem). Correção: só
   de cliente com vínculo ativo e a categoria cadastro; só os campos de contato e endereço, nome fantasia e razão
   social (nunca o documento); só o que muda; aprovada, grava no cadastro mestre com o evento de auditoria do cliente.
   Aceite (D3): fiscal, financeiro e folha não podem ser concedidos pela Intercert; só valem com autorização do próprio
   cliente (o aceite pelo Portal do Cliente entra com o submódulo que usa esses dados).
5. **Casos especiais.** Documento que já é cliente ou lead: a Intercert vê o aviso na fila; o escritório nunca. Pedido
   já decidido não decide de novo (duas pessoas na fila ao mesmo tempo). Cliente que saiu da carteira com pedido
   pendente: a Intercert ainda decide; o escritório deixa de ver a ficha.
6. **Fluxo do usuário.** Contador: Clientes → Cadastrar cliente → enviado; acompanha em "Enviados à Intercert".
   Intercert: Parceiros → escritório → Solicitações → aprovar ou recusar.
7. **Papéis e permissões.** `contador.clientes.cadastrar` e `contador.clientes.pedir-correcao` (responsável e operador;
   a consulta é recusada pela trava estrutural); `admin.parceiros.solicitacoes.decidir` (administrador; trava de
   sessão).
8. **Banco de dados.** Coleção nova `partner_requests` (migration `20261202000000_portal_contador_solicitacoes.sql`):
   escritório, tipo, situação, quem pediu, dados do cadastro ou da correção, decisão (quem, quando, motivo), lead
   gerado.
9. **APIs e integrações.** `createLead` do Marketing (origem `contador`); atualização do cliente com `client.updated`.
10. **Automações.** Nenhuma nova (avisos ao escritório entram com as notificações do portal, D-A5).
11. **Relatórios.** Eventos novos no relatório de Auditoria.
12. **Dashboards.** Pendentes na lista de Parceiros.
13. **Indicadores.** Cadastros enviados, aprovados e recusados por escritório.
14. **Auditoria.** `partner.request_created`, `partner.request_approved`, `partner.request_rejected`; a correção aplicada
    também gera `client.updated` na timeline do cliente.
15. **Segurança.** Escritório só vê os próprios pedidos e nunca os dados internos da decisão além do motivo; a correção
    confere vínculo e categoria no servidor; nada grava no cadastro mestre sem a Intercert.
16. **Melhorias futuras.** Importação por planilha (o mesmo pedido, em lote); aceite do cliente pelo Portal do Cliente
    para fiscal, financeiro e folha; conversão do lead em cliente vinculando à carteira do escritório sozinha.

### 7.3 Licenças (submódulo `licencas`)

Decisão D-L1 (01/12/2026): a licença é o produto contratado pelo cliente no Interos; "a vencer" é o fim da vigência do
contrato nos próximos 30 dias (ajustável); "sistema" é o produto do catálogo.

1. **Problema.** O contador não sabe quais clientes da carteira estão com o sistema da Intercert vencido, perto do fim
   do contrato ou suspenso; descobre quando o cliente reclama ou para de usar. O mock só mostra totais de uma amostra
   fixa, sem dizer de quem são.
2. **Objetivo.** Situação das licenças dos clientes da carteira, por sistema, e a lista de quem precisa de atenção, da
   mesma leitura na tela e na Visão geral, sem valores.
3. **Requisitos funcionais.** Tela `/portal-contador/licencas`: cartões Ativa, A vencer, Vencida, Suspensa e Sistemas;
   cada cartão de situação abre a lista filtrada (`?situacao=`, na URL; clicar de novo mostra todas); "Licenças por
   sistema" com a barra empilhada por situação (até 8 sistemas, o resto contado); lista com o cliente (link para a
   ficha), sistema, plano, documento, fim da vigência, "renova automaticamente" (quando a vencer), "em implantação" e a
   situação; celular com a lista em cartões. Bloco "Licenças" na Visão geral com os quatro totais, cada um abrindo a
   lista filtrada. Administração › Parceiros: campo "Licenças a vencer (dias)" no cadastro do escritório (vazio = 30).
4. **Regras de negócio.** Licença = produto do cliente não cancelado, de contrato não cancelado. Situação: produto
   suspenso → suspensa; fim da vigência antes de hoje → vencida; de hoje até hoje + janela → a vencer; o resto
   (inclusive sem prazo e em implantação) → ativa. Janela por escritório, de 1 a 180 dias, padrão 30 [PROPOSTA]. Datas
   no fuso da operação. Só clientes com vínculo ativo e a categoria licenças (vale com a autorização registrada pela
   Intercert, D3). O contrato só conta se for do mesmo cliente do produto. Ordem: vencida, a vencer, suspensa, ativa;
   dentro de cada uma, pelo fim da vigência e pelo nome.
5. **Casos especiais.** Contrato com renovação automática: o Interos renova antes do fim (aditivo de renovação) e a
   licença sai de "a vencer" sozinha; o selo "renova automaticamente" evita alarme falso. Produto sem contrato
   (legado): ativa, sem prazo. Cada produto contratado é uma licença (dúvida M-7 do `01`): dois produtos do mesmo
   cliente contam dois; módulos que são produtos diferentes no catálogo aparecem como sistemas diferentes. Vínculo
   encerrado ou sem a categoria: as licenças somem na próxima requisição. Carteira sem licenças: estado vazio com a
   explicação. Filtro inválido na URL: ignorado (mostra todas). A lista responde à dúvida M-6 do `01` [PROPOSTA]: o
   contador precisa saber de quem é a licença, não só os totais.
6. **Fluxo do usuário.** Visão geral → bloco Licenças → "A vencer" → lista filtrada → ficha do cliente → voltar; ou
   menu Meu escritório → Licenças.
7. **Papéis e permissões.** Tela `contador.licencas` (submódulo `licencas`, que depende de `carteira`), regra "all":
   as três funções consultam; sem ações. O campo da janela usa `admin.parceiros.editar` (já existente).
8. **Banco de dados.** Nenhuma coleção nova: leitura de `client_products` e `contracts` (vigência e renovação
   automática) pela camada escopada (`licenseRecords` em `scope.ts`); campo opcional `licenseWindowDays` em
   `partner_offices` (documento JSON, sem migration; ausente = 30).
9. **APIs e integrações.** Nenhuma. A licença aplicada no ERP (`erp_licenses`) fica de fora: pela D-L1, a fonte é o
   contrato no Interos.
10. **Automações.** Nenhuma nesta fase; o aviso "licença vence em N dias" entra com as notificações do portal (D-A5).
11. **Relatórios.** Nenhum.
12. **Dashboards.** Cartões e barras da tela; bloco da Visão geral, da mesma função (`getOfficeLicenses`).
13. **Indicadores.** Licenças por situação; sistemas; licenças por sistema e situação.
14. **Auditoria.** Leitura não gera evento; a mudança da janela entra em `partner.office_updated` ("Janela de licenças
    a vencer").
15. **Segurança.** Projeção montada no servidor sem valores (mensalidade, adesão, equipamentos) e sem número nem dados
    do contrato além da vigência e da renovação; o teste no banco prova escritório isolado, categoria exigida,
    cancelados fora, contrato de outro cliente ignorado e nenhum valor na saída.
16. **Melhorias futuras.** Aviso automático de vencimento (D-A5); situação no ERP (`erp_licenses`) ao lado da do
    contrato; exportar a lista; filtro por sistema na URL; pedido de renovação pelo contador, no mesmo fluxo dos
    pedidos da Carteira.

### 7.4 Comissões (submódulo `comissoes`)

Decisões D4 e D-C4 (01/12/2026). Primeira fase: a indicação de clientes (aba "Clientes e licenças" do mock). A venda de
certificados (aba "Certificação") entra quando D1 definir a fonte das vendas, com as mesmas regras configuráveis.

1. **Problema.** O escritório indica clientes à Intercert e não sabe quanto vai receber nem quando; a Intercert
   calcula à parte, sem regra única, sem histórico e sem título em Contas a Pagar.
2. **Objetivo.** Comissão do escritório calculada pelo mesmo motor das comissões internas, com regras configuráveis no
   Interos, paga por título em Contas a Pagar e acompanhada no portal pelo escritório inteiro.
3. **Requisitos funcionais.**
   - Financeiro › Comissões › Regras: duas abrangências novas, "Todos os escritórios" e "Exceção por escritório", com
     os mesmos campos das regras internas (produto ou categoria; adesão, mensalidade ou hardware; percentual ou valor;
     base contratada ou recebida; gatilho; a partir de qual mensalidade e por quantas; carência; vigência; soma ou
     substitui), mais o **teto por contrato** e o gatilho novo **"licença aplicada pelo ERP"** (D-C4), que também vale
     para as regras internas.
   - Indicação: o cadastro aprovado (seção 7.2) grava no lead o escritório que indicou; a venda que nasce desse lead
     (oportunidade, contrato) é do escritório.
   - Motor: em todo contrato de venda de cliente indicado, calcula também as comissões do escritório, no mesmo ciclo das
     internas (prevista, em carência ou aguardando recebimento, elegível, título, paga; cancelada, bloqueada, estornada).
   - Título: na primeira comissão elegível, o escritório vira fornecedor em Contas a Pagar (CNPJ, e-mail e telefone do
     cadastro), e a comissão gera o título na categoria "Comissão de parceiro", no dia de pagamento das comissões.
   - Portal (`/portal-contador/comissoes`, segundo PR desta seção): totais (a receber, pagas e previstas), lista com
     cliente, sistema, tipo de receita, competência, valor, situação e datas; filtros na URL; celular com cartões;
     bloco na Visão geral.
4. **Regras de negócio.**
   - Precedência para o escritório: exceção do escritório, depois todos os escritórios; em cada nível, produto, depois
     categoria, depois geral; "soma" compõe como nas regras internas.
   - Regras de vendedor (padrão, vendedor, contrato) nunca valem para escritório, e as de escritório nunca valem para
     vendedor; o padrão do cadastro do produto só vale para vendedor. Sem regra de escritório aplicável, o escritório
     não recebe. A comissão do vendedor do mesmo contrato não muda.
   - "Licença aplicada pelo ERP": cumprido na primeira alteração de módulos confirmada pelo ERP para a empresa do
     cliente (no ambiente ligado); a mensalidade continua exigindo o recebimento de cada parcela.
   - Teto por contrato: a soma das comissões da regra no contrato não passa do teto; as já adquiridas contam primeiro;
     a parcela que cruza o teto recebe o que resta; as seguintes não nascem.
   - Escritório encerrado: o que não foi adquirido é cancelado e nada novo nasce; escritório suspenso ou em implantação
     segue calculando, e o Financeiro pode bloquear a comissão [PROPOSTA].
5. **Casos especiais.** Cadastro recusado (inclusive "já em atendimento"): sem indicação. Indicação corrigida pela
   Intercert para outro escritório: o que o anterior não adquiriu é cancelado e o novo passa a calcular. Contrato
   cancelado: o pendente é cancelado; o pago só sai por estorno manual com motivo (como hoje). Regra alterada:
   pendentes recalculadas, adquiridas não mudam. ERP não configurado ou empresa não vinculada: a regra com gatilho
   "licença aplicada" fica aguardando.
6. **Fluxo do usuário.** Intercert: Financeiro › Comissões › Regras → "Todos os escritórios" → nova regra (por exemplo,
   10% da mensalidade, da 1ª à 12ª, na licença aplicada pelo ERP) → as vendas de clientes indicados passam a calcular.
   Financeiro: Comissões (o escritório aparece como beneficiário) → Contas a Pagar → pagar. Escritório: Visão geral →
   Minhas comissões → filtro por situação.
7. **Papéis e permissões.** Regras: as chaves atuais (`financeiro.comissoes.regras.*`); a exceção por escritório usa
   "Alterar regras", como a regra por vendedor. Comissões e títulos: as chaves atuais do Financeiro. Portal: tela
   `contador.comissoes` (submódulo `comissoes`) para responsável e operador [PROPOSTA]: são valores do escritório, e a
   função consulta não vê.
8. **Banco de dados.** Sem coleção nova e sem migration: `commission_rules` (abrangências `parceiro` e `escritorio`,
   `officeId`, `maxAmount`, gatilho `licenca_aplicada`), `commissions` (`officeId`; `userId` vazio na comissão do
   escritório), `leads.partnerReferral` (escritório e pedido), `partner_offices.supplierId`, `suppliers` e `payables`
   (credor fornecedor). Leitura de `erp_change_requests` (alterações de módulos aplicadas pelo ERP).
9. **APIs e integrações.** Nenhuma chamada nova: o motor lê o que o Interos já grava quando o ERP confirma a licença.
10. **Automações.** O motor roda nos gatilhos de hoje (venda ganha, assinatura, pagamento, cobrança vencida,
    cancelamento, liberação e varredura diária) e também quando o ERP confirma uma alteração de módulos
    (`erp.license_changed`). O aviso ao escritório entra com as notificações do portal (D-A5).
11. **Relatórios.** O relatório de comissões e o Contas a Pagar mostram o escritório como beneficiário e credor.
12. **Dashboards.** Portal: totais e o bloco da Visão geral (segundo PR).
13. **Indicadores.** Comissão prevista, a receber e paga por escritório; indicações que viraram licença (D-C4).
14. **Auditoria.** Os eventos de hoje (`commission.calculated`, `commission.released`, `commission.cancelled`,
    `payable.created`, `commission_rule.changed`), com o escritório no payload.
15. **Segurança.** O escritório só vê as próprias comissões, pela camada escopada; a projeção do portal não leva base
    de cálculo, número do contrato, vendedor, regra interna nem o título. As comissões do escritório não aparecem para
    vendedor nem gestor de vendas, só para quem vê todas no Financeiro.
16. **Melhorias futuras.** Certificados (D1); aviso de comissão (D-A5); extrato mensal; pagamento pelo provedor (D10);
    teto por escritório e mês; exceção por contrato para escritório.

### 7.5 Avisos do portal (decisão D-A5)

Decisão D-A5 (01/12/2026): licença a vencer e pedido aprovado ou recusado avisam o contador (e, com a seção 7.4, a
comissão); o aviso vai para cada pessoa e para o escritório.

1. **Problema.** O portal só mostra o que mudou quando a pessoa entra e procura: licença perto do fim, pedido decidido
   pela Intercert e comissão liberada passam despercebidos.
2. **Objetivo.** O escritório fica sabendo, sem procurar, do que mudou ou pede ação: cada pessoa vê o aviso no portal
   e o escritório recebe por e-mail.
3. **Requisitos funcionais.** Sino no cabeçalho do portal com o número de avisos não lidos e os mais recentes; tela
   `/portal-contador/avisos` com todos, "marcar como lido" e "marcar todos como lidos"; cada aviso leva à tela do
   assunto. E-mail ao endereço do escritório (cadastro em Administração › Parceiros) com o mesmo texto e o link do
   portal. Eventos: licença que entra em "a vencer" (por licença e fim de vigência, uma vez), pedido de cadastro ou de
   correção aprovado ou recusado (com o motivo), comissão liberada, paga ou estornada.
4. **Regras de negócio.** Cada pessoa só recebe aviso do que pode ver: licença (quem vê Licenças), pedido (quem vê
   Clientes), comissão (quem vê Minhas comissões: responsável e operador); só vínculo ativo (convidado recebe depois
   de aceitar). Um aviso por evento e pessoa: repetir o evento ou a varredura não duplica. Escritório suspenso ou
   encerrado não recebe. E-mail ao escritório: um por pedido e por comissão; as licenças a vencer do dia vão num e-mail
   só, por escritório [PROPOSTA].
5. **Casos especiais.** Pessoa desligada: deixa de ver (a leitura confere o vínculo a cada requisição). Mais de um
   escritório: cada um tem os seus avisos. Licença renovada: o aviso antigo fica; um fim de vigência novo gera aviso
   novo. Sem e-mail no cadastro do escritório: só o aviso no portal. Sem provedor de e-mail configurado: o e-mail fica
   registrado na Central para envio manual, como os demais do Interos.
6. **Fluxo do usuário.** Varredura diária, decisão da Intercert ou o motor de comissões geram o aviso → a pessoa vê o
   sino no portal → abre o aviso → cai na tela do assunto; o e-mail leva ao mesmo lugar.
7. **Papéis e permissões.** Tela `contador.avisos` (base, regra "all"); "marcar como lido" muda só o estado de leitura
   da própria pessoa, sem gravar dado do escritório (`mutation: false`, como "trocar de escritório").
8. **Banco de dados.** Coleção nova `partner_notices` (migration): escritório, pessoa, tipo, título, texto, link,
   entidade, chave do evento e lido em; id determinístico por evento e pessoa.
9. **APIs e integrações.** E-mail pelo `sendOrRecord` da Central (provedor quando configurado; senão, registro).
10. **Automações.** Varredura diária "Avisos do Portal do Contador" (licenças a vencer); handlers de
    `partner.request_approved`, `partner.request_rejected`, `commission.released`, `commission.paid` e
    `commission.reversed` (só com escritório).
11. **Relatórios.** Nenhum.
12. **Dashboards.** Não lidos no sino.
13. **Indicadores.** Avisos por tipo; e-mails não entregues (Central).
14. **Auditoria.** O e-mail fica na Central com a entidade do escritório; o aviso guarda o evento de origem.
15. **Segurança.** A pessoa só lê os próprios avisos do escritório ativo, pela camada escopada; o texto de comissão
    não leva base de cálculo, regra nem contrato; o e-mail vai só ao endereço cadastrado do escritório.
16. **Melhorias futuras.** Preferências por pessoa (e-mail individual, WhatsApp); aviso de convite e de vínculo novo
    na carteira; resumo semanal.

### 7.6 Certificados digitais no Interos (decisão D1, segunda rodada)

Decisões de 01/12/2026: o certificado é vendido pelo Interos e pelo Portal do Contador, para quem usa o ERP e para quem
não usa; a venda é simples (sem contrato para assinar: o comprador aceita os termos na compra); depois de paga, a
validação e a emissão ficam no Interos, pela equipe de certificação. Em fases: (1) catálogo, venda pelo Interos,
cobrança e fila de emissão; (2) venda e consulta pelo portal; (3) avisos de renovação.

1. **Problema.** O certificado é vendido hoje no ERP, pela rede, com registro manual; o Interos não vê a venda, a
   cobrança, a validade nem a renovação, e o escritório não vende pelo portal. A renovação se perde.
2. **Objetivo.** Vender certificado pelo Interos e pelo portal com a cobrança no Interos, acompanhar a emissão numa fila
   da equipe de certificação, guardar a validade e renovar no tempo certo, com a comissão de quem vendeu.
3. **Requisitos funcionais.**
   - Catálogo: produto da categoria "Certificado digital" com o perfil do certificado (validade em meses; mídia:
     arquivo A1, token, cartão ou nuvem; titular CPF, CNPJ ou os dois) e a venda no portal (ligada ou não, desconto
     máximo em %).
   - Venda simples: cliente (existente ou criado na venda, sem duplicar pelo CPF/CNPJ), titular (documento, nome,
     e-mail e telefone), produto, desconto até o limite, vencimento e forma de pagamento; o aceite dos termos fica
     registrado (data e quem vendeu). Gera o pedido de certificado, a venda no financeiro e a cobrança na hora.
   - Fila da certificação (Operação › Certificados): aguardando pagamento → pago (a agendar) → agendado (data e
     modalidade: videoconferência ou presencial) → emitido (protocolo da certificadora e data de emissão; a validade
     é calculada) ou cancelado (com motivo).
   - Validade: certificados emitidos com o fim da validade; "a vencer" nos próximos 30 dias; renovar cria uma venda
     nova ligada à anterior (fase 3, com os avisos de 30, 15 e 7 dias).
4. **Regras de negócio.**
   - Preço: o preço de adesão do produto (tabela da Intercert); desconto até o máximo do produto [PROPOSTA: o mesmo
     limite vale para a venda interna].
   - Venda simples: o aceite é registrado como a assinatura do comprador, com a evidência "aceite na compra"; sem
     signatário da Intercert; uma cobrança de adesão, gerada na hora, com o vencimento escolhido.
   - Só o pedido pago vai para o agendamento; o pagamento é a baixa da cobrança (manual hoje; Bradesco depois).
   - Emissão: protocolo obrigatório; validade = data de emissão + meses de validade do produto.
   - Cancelar: só antes da emissão; com a cobrança em aberto, ela é cancelada junto; com a cobrança paga, o estorno é
     feito antes no Financeiro [PROPOSTA]. O contrato é a fonte da venda: cancelar pela fila cancela o contrato, e o
     contrato cancelado no Financeiro cancela o pedido ainda não emitido (o mesmo caminho nos dois casos).
   - A venda simples termina no pagamento: não tem liberação para implantação, nem aditivo, nem a tarefa "Liberar
     contrato pago"; paga, sai das filas de trabalho de contratos do Financeiro (continua no filtro "pago").
   - Um pedido aberto por titular e produto (pedido novo do mesmo certificado com outro aberto é recusado).
   - Comissão pelas regras (vendedor; escritório na venda pelo portal), base adesão; sem projeto de implantação e sem
     produto do cliente (o certificado não entra em Licenças nem na receita recorrente).
   - A chave privada nunca passa pelo Interos: o titular baixa o A1 no sistema da certificadora.
5. **Casos especiais.** Titular pessoa física (CPF) sem empresa: o cliente é a própria pessoa. Pagamento estornado
   antes da emissão: o pedido volta a "aguardando pagamento"; depois da emissão, o pedido não muda (o acerto é do
   Financeiro). Cobrança vencida: a régua de cobrança de sempre. Renovação antes do fim: a venda nova guarda o pedido
   anterior (só a partir de um certificado emitido). Contrato cancelado direto no Financeiro: o pedido em andamento é
   cancelado junto, com o motivo do Financeiro.
6. **Fluxo do usuário.** Comercial: Operação › Certificados → Vender certificado → cobrança na hora → Financeiro dá
   baixa → a certificação agenda → emite (protocolo) → a validade fica no pedido. Escritório (fase 2): Portal →
   Certificados → Vender certificado.
7. **Papéis e permissões.** Tela `operacao.certificados` com as ações vender, agendar, emitir e cancelar
   [PROPOSTA: ver = comercial, financeiro, administrativo, implantação, suporte, gestores e diretoria/admin; vender =
   comercial e gestores; agendar e emitir = administrativo e gestores; cancelar (sensível) = diretoria/admin e os
   gestores do Administrativo e de Vendas; ajustável em Administração › Acessos].
8. **Banco de dados.** Coleção nova `certificate_orders` (migration). `Product.certificate` e `Product.partnerSale`;
   `Contract.saleMode` ("venda_simples"); o vínculo com o escritório na venda pelo portal (fase 2).
9. **APIs e integrações.** Nenhuma nesta fase (a certificadora entra depois).
10. **Automações.** O pagamento aprovado leva o pedido a "pago"; o estorno o devolve; a varredura de validade e os
    avisos vêm na fase 3.
11. **Relatórios.** Certificados vendidos e emitidos por período e canal (fase 3).
12. **Dashboards.** Contagem por situação na fila.
13. **Indicadores.** Vendidos, emitidos, tempo do pagamento à emissão, a vencer, renovados.
14. **Auditoria.** Eventos do pedido (criado, pago, agendado, emitido, cancelado) na timeline do cliente.
15. **Segurança.** Dados do titular só para quem tem a tela; nenhuma chave privada; no portal, só os pedidos dos
    clientes da carteira com a categoria certificados (fase 2).
16. **Melhorias futuras.** Integração com a certificadora (agenda e emissão); lembrete ao titular por e-mail e
    WhatsApp; voucher, cupom e Bird ID; certificados no Portal do Cliente; comprovante da venda com o aceite (hoje o
    "Ver contrato" da tela do contrato no Financeiro mostra o modelo-padrão de contrato com o item do certificado)
    [PROPOSTA, fase 2].

### 7.7 Certificados pelo Portal do Contador (fase 2 da seção 7.6)

Decisões de 01/12/2026 (D1, D4, D9, segunda rodada): o escritório vende certificado aos clientes da carteira e a quem
ainda não é cliente da Intercert; a comissão do escritório é configurável no Interos (regras da família do escritório,
seção 7.4); o desconto do escritório vai até o máximo do produto. A venda é a mesma venda simples da seção 7.6.

1. **Problema.** O escritório indica o certificado por fora (ou o cliente compra em outro lugar): a Intercert não sabe
   quem vendeu, a comissão é acertada à mão e a renovação se perde. O escritório não enxerga as validades da carteira.
2. **Objetivo.** O escritório vende pelo portal com a cobrança no Interos, acompanha os pedidos e as validades dos
   clientes da carteira e recebe a comissão pela regra do escritório, sem ver nada fora da sua carteira.
3. **Requisitos funcionais.**
   - Tela Certificados (`/portal-contador/certificados`, submódulo `certificados`, que depende da Carteira): cartões
     por situação (em andamento, emitidos válidos, vencem em 30 dias, vencidos) que filtram a lista na URL; a lista
     traz os pedidos que o escritório vendeu e os dos clientes da carteira com a categoria certificados.
   - Vender certificado: cliente da carteira (com a categoria certificados) ou cliente novo (CPF/CNPJ, nome, e-mail,
     telefone); titular; certificado (só os liberados para o portal no catálogo); desconto até o máximo do produto;
     vencimento e forma de pagamento (boleto ou PIX); a declaração de que o cliente aceitou os termos. A cobrança sai
     na hora no Financeiro da Intercert, que emite o boleto e dá a baixa.
   - Visão geral: bloco com os pedidos em andamento e os que vencem em 30 dias.
4. **Regras de negócio.**
   - Venda simples da seção 7.6 com o canal "portal": o aceite fica como a assinatura do comprador, com a evidência
     "aceite declarado pelo escritório <escritório> (<pessoa>) no Portal do Contador"; cobrança única de adesão.
   - Atribuição: o contrato guarda o escritório (`partnerOfficeId`); o motor de comissões usa esse vínculo antes da
     indicação pelo lead e as regras da família do escritório (com o filtro de categoria); não há vendedor interno.
     [DÚVIDA] A regra da família do escritório para a categoria certificado vale também quando o cliente indicado pelo
     escritório compra o certificado da Intercert; separar as duas origens (venda pelo portal × indicação) fica para
     quando a Intercert quiser pagar diferente.
   - Cliente novo: nasce na venda (prospect, tag certificado) e entra na carteira do escritório com as categorias
     cadastro e certificados, origem "venda pelo portal" [PROPOSTA].
   - CPF/CNPJ de cliente da Intercert fora da carteira do escritório (ou sem a categoria certificados): a venda é
     recusada com mensagem neutra, que não revela dados do cliente; o escritório pede o vínculo pelo cadastro de
     cliente da Carteira [PROPOSTA].
   - O portal mostra o valor final antes de confirmar; o preço aparece só nos pedidos que o próprio escritório vendeu
     [PROPOSTA].
   - Vendem o responsável e o operador; a função consulta só vê. Formas de pagamento: boleto ou PIX [PROPOSTA].
   - Renovar: a partir de um certificado emitido que o escritório vê, de cliente que continua na carteira com a
     categoria certificados.
5. **Casos especiais.** Cliente da carteira sem a categoria certificados: fora da venda e da lista. Vínculo encerrado
   depois da venda: o escritório continua vendo o pedido que vendeu; os pedidos novos do cliente, não. Escritório
   encerrado: a comissão segue a seção 7.4. Duplicidade: um pedido em andamento por titular e produto (seção 7.6).
6. **Fluxo do usuário.** Portal → Certificados → Vender certificado → confere o valor e o aceite → pedido "aguardando
   pagamento" → a Intercert cobra o cliente → pago → agendado → emitido (aviso ao escritório na fase 3).
7. **Papéis e permissões.** `contador.certificados.ver` (as três funções, com o submódulo ligado);
   `contador.certificados.vender` (responsável e operador).
8. **Banco de dados.** Sem coleção nova: `Contract.partnerOfficeId`; `CertificateOrder.officeId` e a pessoa do
   escritório que vendeu; origem nova de vínculo da carteira (`venda_portal`).
9. **APIs e integrações.** Nenhuma.
10. **Automações.** As da seção 7.6 (pagamento, estorno, cancelamento) e a comissão do escritório pelo motor.
11. **Relatórios.** Vendas de certificado por escritório (fase 3).
12. **Dashboards.** Cartões da tela e o bloco da Visão geral.
13. **Indicadores.** Vendidos pelo escritório, emitidos, a vencer na carteira, renovados.
14. **Auditoria.** Eventos do pedido com a pessoa do escritório como autora (tipo de ator "parceiro").
15. **Segurança.** Dados só pela camada de escopo do portal; nada de cliente fora da carteira; recusa neutra; nenhum
    valor interno (custo, regra de comissão) na tela.
16. **Melhorias futuras.** Avisos de pedido emitido e cancelado e de renovação (fase 3); boleto/PIX visível no portal;
    venda de módulos do ERP pelo portal.

### 7.8 Avisos de certificado (fase 3 da seção 7.6)

Decisões que valem: D-A5 (o aviso vai para cada pessoa e para o escritório) e D1 (certificados no Interos e no portal).

1. **Problema.** O escritório só sabe que o certificado foi emitido, cancelado ou está vencendo se abrir a tela; a
   renovação se perde e o cliente fica sem certificado.
2. **Objetivo.** Avisar quem acompanha o certificado na hora certa — emissão, cancelamento e os marcos antes do fim da
   validade —, sem repetir aviso e sem lembrar o que já foi renovado.
3. **Requisitos funcionais.** Avisos no sino e em `/portal-contador/avisos` (tipos "Certificado emitido", "Pedido de
   certificado cancelado" e "Certificado a vencer") e e-mail ao endereço do escritório: um por emissão ou cancelamento
   e um resumo por dia dos certificados a vencer.
4. **Regras de negócio.**
   - Quem acompanha o pedido: o escritório que vendeu e os escritórios com o cliente na carteira com a categoria
     certificados; dentro de cada um, as pessoas que veem a tela Certificados (as três funções, com o submódulo ligado).
   - A vencer: marcos de 30, 15 e 7 dias antes do fim da validade, um aviso por marco; pela faixa (se a varredura de
     um dia não rodar, o marco avisa no dia seguinte). Certificado com renovação vendida (não cancelada) não é lembrado.
   - Cancelamento: o aviso não leva o motivo registrado pela Intercert (pode ser interno).
   - Idempotente: um aviso por evento (ou marco) e pessoa e um e-mail por evento; repetir não duplica.
5. **Casos especiais.** Escritório suspenso ou sem o submódulo: nada. Pessoa em dois escritórios que acompanham o mesmo
   pedido: um aviso em cada escritório. Certificado vencido: sem lembrete (a tela mostra "Vencido").
6. **Fluxo do usuário.** Aviso → abre a tela Certificados já filtrada → Renovar (a mesma venda da seção 7.7).
7. **Papéis e permissões.** Chave `contador.certificados.ver` para receber (`NOTICE_REQUIRED_KEY`).
8. **Banco de dados.** Sem coleção nova: `partner_notices` e o registro de e-mails de sempre.
9. **APIs e integrações.** O e-mail sai pelo provedor conectado; sem provedor, fica registrado na Central.
10. **Automações.** Handlers de `certificate.order_emitted` e `certificate.order_cancelled`; a varredura diária
    `avisos_portal` (a mesma das licenças) lembra os certificados a vencer.
11. **Relatórios.** Nenhum novo.
12. **Dashboards.** Nenhum novo (o card "Vencem em 30 dias" da tela já existe).
13. **Indicadores.** Avisos e e-mails por varredura (no resumo da automação em Administração › Automações).
14. **Auditoria.** O aviso guarda o evento de origem; o e-mail fica na Central de Atendimento.
15. **Segurança.** Mesma projeção da tela (sem preço de pedido de outro canal, sem contato do titular, sem motivo
    interno).
16. **Melhorias futuras.** Lembrete ao titular do certificado (e-mail e WhatsApp, com opt-out); aviso interno ao
    vendedor para a renovação dos certificados vendidos pela Intercert; relatório de vendas e renovações por escritório.

### 7.9 Venda de módulos do ERP pelo Portal do Contador (D9, terceira rodada)

Decisões de 01/12/2026 (D9-V1 a D9-V4): o contrato nasce direto da venda do escritório, sem funil; comissão só do
escritório; o pacote entra no contrato pelo produto "ERP Intercert" com o pacote guardado no item; desconto com limite
por pacote. Em dois PRs: (1) configuração do pacote, contrato e regras no servidor; (2) a tela do portal — os dois
entregues em 01/12/2026.

1. **Problema.** O escritório indica o ERP por fora e a venda depende do comercial da Intercert; os pacotes da Gestão
   de Produtos só existem nas telas de Produtos e não chegam ao contrato, então o preço vendido, a versão e os módulos
   não ficam registrados no que o cliente assina.
2. **Objetivo.** O escritório vende um pacote do ERP pelo portal com o preço da tabela (e desconto até o limite do
   pacote); a venda vira o contrato de sempre — assinatura do cliente, cobrança, liberação, implantação — com o pacote,
   a versão e os módulos no item e a comissão do escritório.
3. **Requisitos funcionais.**
   - Produtos › Pacotes: por pacote, "Venda pelo Portal do Contador" — ligada ou não, o produto do contrato (normalmente
     "ERP Intercert", categoria ERP) e o desconto máximo do escritório (%).
   - Portal (PR 2), submódulo novo "Venda de sistemas": vender um pacote à venda para um cliente da carteira ou para um
     cliente novo, com quem assina pelo cliente (nome e e-mail), dia de vencimento, prazo, forma de pagamento e
     observação; acompanhar as vendas do escritório pela situação do contrato.
4. **Regras de negócio.**
   - Pacote à venda no portal: situação "à venda", com a venda pelo portal ligada, produto do contrato ativo e versão
     vigente na data da venda; preço = mensalidade e implantação da versão vigente; desconto (%) sobre os dois, até o
     máximo do pacote.
   - Item do contrato: produto do contrato, nome "<produto> — <pacote>", valores da versão e o pacote (id, nome, versão,
     unidades); o pacote entra no snapshot e no hash do documento assinado.
   - Contrato: "aguardando contrato", signatário do cliente (informado pelo escritório) e o da Intercert da configuração
     de assinatura; mensal; vencimento e prazo informados (padrão 12 meses); implantação contratada; escritório no
     contrato (`partnerOfficeId`); sem vendedor interno (comissão só do escritório, D9-V2); fora do funil (D9-V1).
   - Depois: o caminho de sempre — o Financeiro confere, gera o documento e envia para assinatura (tarefa "Emitir
     contrato e cobrança"); assinado, cobrança; pago, liberação e projeto de implantação; produtos do cliente em
     implantação desde a venda.
   - Cliente: da carteira do escritório (vínculo ativo) ou novo — nasce na venda e entra na carteira com cadastro e
     licenças, origem "venda pelo portal" [PROPOSTA]; documento de cliente fora da carteira: recusa neutra (como na 7.7).
   - Uma venda em andamento por cliente e pacote (contrato não cancelado e ainda não liberado) [PROPOSTA].
   - Vendem o responsável e o operador; a função consulta só vê.
5. **Casos especiais.** Pacote que sai de venda ou troca de versão depois da venda: o contrato fica com o que foi
   vendido. Contrato cancelado no Financeiro: a venda aparece cancelada no portal e as comissões pendentes caem (motor).
   Cliente que já usa o ERP: a venda segue igual; a licença no ERP é aplicada pela Intercert na implantação.
6. **Fluxo do usuário.** Portal → Venda de sistemas → escolhe cliente e pacote → confere o valor → informa quem assina
   → a Intercert envia o contrato ao cliente → assinado e pago → implantação.
7. **Papéis e permissões.** Portal: tela `contador.vendas` e ação `contador.vendas.vender` (responsável e operador), no
   submódulo "Venda de sistemas", que a Intercert liga por escritório. Interno: a configuração do pacote usa a ação de
   editar pacotes que já existe.
8. **Banco de dados.** Sem coleção nova: `ProductPackage.partnerSale`, `ProposalItem.erp`, `Contract.partnerOfficeId`
   (já existe) e a pessoa do escritório que vendeu no contrato.
9. **APIs e integrações.** Nenhuma nova; a licença no ERP continua aplicada pela Intercert (provisionamento de sempre)
   [PROPOSTA: depois, a liberação pode preencher a licença com os módulos do contrato].
10. **Automações.** As do contrato de sempre (tarefa do Financeiro, cobrança, liberação, comissões do escritório).
11. **Relatórios.** Vendas por escritório (depois).
12. **Dashboards.** Situação das vendas na tela do portal (PR 2).
13. **Indicadores.** Vendas do escritório, valor mensal vendido, tempo até a assinatura e até a liberação.
14. **Auditoria.** Configuração do pacote auditada (`product_package.updated`); contrato com a origem "Portal do
    Contador" no evento de criação e a pessoa do escritório que vendeu.
15. **Segurança.** O escritório só vende para a própria carteira ou para cliente novo; recusa neutra; nenhum dado
    interno (custo, regra de comissão) no portal.
16. **Melhorias futuras.** Módulos avulsos além do pacote; simulação de preço no portal; a liberação preencher a
    licença no ERP; proposta para o cliente aceitar antes do contrato.

Defeitos do mock a não copiar: lista completa no `01`. Os mais graves: celular inutilizável (menu fixo de 256 px, 134
px de conteúdo); nenhuma tela guarda estado na URL; números que não fecham entre telas; cadastro que diz "Empresa
cadastrada" e não grava; senha provisória em texto puro; seletor de módulos com nomes de empresas; emissão de nota pelo
contador na área "Acessando como"; guarda das telas de Notas que libera a tela quando a consulta falha (o portal nega
quando não consegue conferir); venda de certificado criada, com protocolo, antes do pagamento; valor mínimo e
duplicidade conferidos só no navegador (o portal confere no servidor).

---

## 8. Plano de entrega depois da aprovação

1. **PR 1 (este):** documentos da etapa 1 (`00` a `04`, contrato com o ERP, evidências).

Pré-requisito fora dos PRs, antes de convidar o primeiro escritório real: o acesso rápido desligado em produção (seção
1.3, "Modo demonstração") — cumprido em 29/11/2026.
2. **PR 2, fundação, parte 1:** as quatro coleções e a migration (a sessão do parceiro precisa delas para conferir
   pessoa, vínculo e escritório a cada requisição), módulo `contador` no catálogo, passo de público e de submódulo no
   resolvedor, sessão e guardas do parceiro, `check:access` estendido, proxy, login e destinos por público, shell do
   portal e Visão geral base; testes das regras 1, 2, 4 e 5, da função consulta e da rota de retorno.
3. **PR 3, fundação, parte 2:** Administração › Parceiros, convite pelo Interos, tela Equipe (o responsável convida os
   demais logins), desligamento, seletor de escritório, seed com dois escritórios, pessoas nas três funções e vínculos;
   teste da regra 3; seção "Portal do Contador" em `docs/arquitetura.md`.
4. **Um PR por submódulo**, na ordem de D13, cada um com a especificação dos 16 itens registrada antes nesta pasta e a
   matriz `02` atualizada.

Antes de cada PR: `npm run lint && npm run typecheck && npm test && npm run check:access && npm run build`, e
`npm run test:db` quando houver migration (o Postgres 16 deste ambiente está instalado e parado; dá para subi-lo).
