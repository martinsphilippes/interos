# Portal do Contador — Contrato com o ERP Intercert (rotas existentes e fichas de rotas novas)

## 1. Para que serve e estado

- **O que é.** Proposta do Interos para a equipe do ERP Intercert. Reúne as rotas da API do ERP que o adaptador do ERP
  da porta de Notas usa hoje e as fichas das rotas que faltam às telas de Notas do Portal do Contador (especificação,
  seção 2, "Como atender o Notas sem documentação de terceiro", `:319-354`).
- **Quem decide.** Se o "Notas" do portal é o ERP Intercert é decisão do dono do produto (decisão 9 da seção 6 da
  especificação, `:531-535`). Este documento descreve só o adaptador do ERP, um dos adaptadores da porta (`:324-331`).
  Se a decisão for outra, ele vira referência, não contrato.
- **Estado.** Nada aqui está implementado no ERP. Cada ficha da seção 5 é [PROPOSTA] até a equipe do ERP aceitar.
  Aceita, ela entra na documentação do ERP (lista em 5.0) e só então o adaptador a chama. Até lá a tela é entregue com
  a configuração pendente indicada, sem simular sucesso (`:284-287`, `:349-351`).
- **Base.** ERP no commit `1fca43b`, lido em 29/11/2026, sem executar nada (nem build, nem teste, nem servidor).
  Caminho sem prefixo é do repositório do ERP; `Interos:` marca arquivo deste repositório; "especificação" é
  `docs/portal-contador/00-prompt-original.md`, citada por linha. Marcas: [PROPOSTA], [DÚVIDA], [NÃO CONFERIDO].

| Ficha | Rota ou campo | Tela do portal | Prioridade [PROPOSTA] |
| --- | --- | --- | --- |
| P1 | `GET .../torre/financeiro/lancamentos` | Financeiro dos Clientes | alta: sem ela não há movimentações |
| P2 | `GET .../torre/fiscal/documentos` | Notas dos Clientes, Download XMLs | alta: sem ela não há lista de notas |
| P3 | `GET .../torre/fiscal/documentos/{idDocumento}/xml` | Notas dos Clientes | média |
| P4 | `GET .../torre/fiscal/xml` | Download XMLs | alta para esta tela |
| P5 | `POST .../usuarios/recuperar-senha` | Configurar senha | baixa: o ERP já tem `/recuperar-senha` |
| P6 | `POST .../acessos-delegados` | Acessar como cliente | depende de o ERP aceitar; a mais cara |
| P7 | campo `term` em `GET /api/interos/v2/companies/{companyId}/license` | Meus Clientes | baixa: a fonte é o Interos |
| P8 | `GET .../torre/financeiro/dre` | DRE dos Clientes | média: sem ela a DRE sai só por grupo |
| P9 | campo `exigirConvite` em `POST /api/interos/v1/empresas` e `POST .../administradores` | Meus Clientes | defesa adicional da regra 2.10 |

`...` = `/api/interos/v1/empresas/{idEmpresa}`. P1 a P8 seguem a numeração do levantamento da API feito pelo Interos;
P9 nasceu da conferência desse levantamento no código.

**Ordem** [PROPOSTA]: primeiro as funções cliente das rotas que já existem (seção 4), que acendem DRE por grupo, cards
do Financeiro dos Clientes e totais de Notas sem mudança no ERP; depois as fichas, na prioridade acima.

## 2. Regras da fronteira (valem para todo o adaptador)

### 2.1 Autenticação e famílias de escopo

- `Authorization: Bearer <id>.<segredo>`. O ERP guarda só o hash do segredo em `INTEROS_CREDENCIAIS` e compara em tempo
  constante (`src/lib/service/credentials.ts:121-134`).
- Três famílias que não se misturam (`credentials.ts:29-33`): `provisionamento` (`provisionamento:leitura`,
  `provisionamento:escrita`), `torre` (`torre:resumo`, `torre:detalhe`, `torre:transacoes`) e `licencas`
  (`erp.license.read`, `erp.license.write`, `erp.modules.read`, `erp.modules.write`, `erp.usage.read`). Credencial com
  escopos de duas famílias é descartada inteira (`:82-83`). Escopos exatos, sem hierarquia
  (`docs/interos/torre-indicadores.md:36-43`).
- No Interos, uma variável por família (`Interos:src/server/erp/config.ts:21-31`) e `credentialFor` escolhe pela
  família (`Interos:src/server/erp/http.ts:73-77`). A porta lê `erpIntegrationState()`
  (`Interos:src/server/erp/config.ts:125-150`) para dizer "configuração pendente" por capacidade, sem chamar a rede;
  `erpRequest` sem configuração lança `not_configured` (`Interos:src/server/erp/http.ts:172-177`).
- Produção do ERP ainda sem credenciais: responde `503 servico_nao_configurado`
  (`docs/interos/contrato-interos-erp-v1.md:68`). [NÃO CONFERIDO]: variáveis de ambiente não são legíveis daqui.
- [PROPOSTA] Credencial separada para o portal em cada família que ele usa (por exemplo `interos-portal-torre-prd`),
  sem família nova. O limite por minuto é contado pelo `id` da credencial (`src/lib/service/http.ts:67-69`), a trilha de
  leitura também (`src/lib/service/idempotency.ts:103-106`) e o registro de idempotência é por credencial (`:42-44`):
  o portal deixa de gastar a cota das telas internas e a trilha do ERP separa as duas origens. No Interos isso pede
  variável nova e ramo novo em `credentialFor`. [DÚVIDA] A equipe do ERP prefere isso a escopos novos nas credenciais
  atuais?

### 2.2 Assinatura

- `X-Interos-Signature: t=<unix>,v1=<hex>`, com `v1 = HMAC-SHA256(segredo, "<t>.<corpo bruto>")`, janela de ±5 min e
  comparação em tempo constante (`src/lib/service/signature.ts:8-23`; `docs/interos/credenciais.md:59-70`).
- Sempre exigida no `PUT /api/interos/v2/companies/{companyId}/license`; sem segredo no ERP, `503 signing_not_configured`
  (`src/app/api/interos/v2/_lib.ts:73-81`). No provisionamento e nos módulos v1, só quando a credencial tem `assinatura`
  (`src/lib/service/http.ts:174-181`; `src/app/api/interos/v1/_modules.ts:47-56`). Leituras nunca.
- O Interos só assina com `sign: true` e com o segredo das licenças (`Interos:src/server/erp/http.ts:175-176`, `:195`).
  Se a credencial de provisionamento ganhar `assinatura` (a ficha P6 exige), o cliente do Interos precisa assinar
  também essa família.

### 2.3 Idempotência

- Provisionamento: `Idempotency-Key` (8 a 128 caracteres) obrigatória em todo `POST` e `PUT` (`http.ts:160-161`),
  registrada por credencial e chave, sem expiração (`idempotency.ts:42-44`; contrato v1 `:238`). Mesma chave e mesmo
  conteúdo: resposta original com `Idempotent-Replayed: true`. Conteúdo diferente: `422 idempotencia_conflito`. Ainda
  em processamento: `409 solicitacao_em_andamento` com `Retry-After: 5` (`http.ts:183-192`; `idempotency.ts:79-84`).
  Depois de `4xx`, corrigir e usar chave nova; depois de `5xx`, rede ou tempo esgotado, repetir com a mesma chave
  (contrato v1 `:225-227`).
- Regra do portal: a chave é o id do registro da operação, gravado no Interos antes da chamada, como a criação interna
  já faz (`Interos:src/server/erp/provisioning.ts:5-7`). Nunca deriva de dado digitado pelo contador (e-mail, CNPJ):
  como o registro é por credencial e não expira, chave derivada de dado colidiria entre escritórios.
- Licenças v2: `X-Interos-Event-Id` (8 a 200 caracteres) mais assinatura. Mesmo evento e corpo: resposta original;
  corpo diferente: `409 event_replay_mismatch`; em processamento: `409 event_in_progress` (`v2/_lib.ts:82-104`).
  `licenseVersion` só cresce (contrato v2, `docs/INTEGRATIONS/INTEROS/contrato-interos-erp-v2.md:55-57`, `:168-169`).
- Torre: só `GET`, sem chave. O cursor vale só para a mesma rota, empresa, período, unidades e filtros
  (`src/domain/tower/common.ts:166-172`, `:199-208`).

### 2.4 Versão

- Versão no caminho (`/api/interos/v1`, `/api/interos/v2`) e, no provisionamento e na Torre, no cabeçalho
  `API-Version: v1` (`http.ts:17`, `:85-90`). Módulos v1 e licenças v2 levam a versão em `meta.apiVersion`
  (`v2/_lib.ts:21-22`).
- Dentro da v1 só mudanças compatíveis: campos novos nas respostas, valores novos em enumerações, operações e filtros
  novos, campos opcionais novos nas requisições (contrato v1 `:719-723`). Todas as fichas da seção 5 cabem na v1. O
  consumidor ignora campo desconhecido e trata valor de enumeração desconhecido como "outro" (`:724`).
- Torre: `meta.versaoIndicadores = "2026-11-v1"` (`common.ts:25`). Fórmula ou critério novo gera versão nova; campo
  novo, não (`torre-indicadores.md:948-949`). O adaptador guarda a versão junto de cada número lido.
- Catálogo v2 ainda `2.0.0-proposta` (`src/lib/modules/units-v2.generated.ts:2`).

### 2.5 Dinheiro e unidades

- A Torre devolve dinheiro em centavos inteiros com sufixo `Centavos`, que pode ser negativo (contrato v1 `:563`;
  `torre-indicadores.md:61`). O nome varia (`valorCentavos`, `saldoCentavos`, `receitaLiquidaCentavos`, ...).
  Quantidades em milésimos (`Milesimos`), percentuais em pontos-base (`Bps`) (`torre-indicadores.md:62-63`).
  Provisionamento e v2 não devolvem dinheiro: a telemetria `usage` só traz contagens
  (`src/domain/licensing/usage.ts:34-41`).
- Regra do adaptador (especificação `:434-438`): na entrada do Interos, todo campo terminado em `Centavos` vira reais
  com duas casas, `roundCents(v / 100)` (`Interos:src/domain/finance-registry.ts:45-47`); `null` continua `null`;
  negativo é válido. `Bps` vira percentual (÷ 100) e `Milesimos` vira unidade (÷ 1000). Os tipos da porta só têm reais
  e nenhuma coleção guarda as duas formas. Nenhuma rota usada ou proposta aqui recebe dinheiro do Interos; se vier a
  receber, a conversão de saída (reais para centavos) também fica no adaptador.
- Hoje o Interos só converte na tela (`fmtTower`, `Interos:src/components/erp/erp-format.ts:72`): o portal não
  reaproveita essa conversão, ela nasce no adaptador.
- No DRE os valores já vêm com sinal (despesa e dedução negativas) e os rótulos com "(−)" e "(+)"
  (`src/domain/finance-reports.ts:17-30`): o adaptador não inverte sinal.

### 2.6 Limites por minuto e dosagem das chamadas do portal

- Provisionamento e Torre: 60 escritas e 240 leituras por minuto, por credencial e por instância do ERP; acima disso,
  `429 limite_excedido` com `Retry-After` (`src/lib/service/http.ts:65-78`, `:136-140`). O contrato manda tratar como
  ritmo máximo, não como garantia de recusa (contrato v1 `:672-683`).
- Licenças v2 e módulos v1 não têm limite por minuto (`v2/_lib.ts:34-48`; `v1/_modules.ts:43-65`), mas os `GET` deles
  gravam: aplicam transições vencidas e registram a confirmação antes de responder
  (`src/app/api/interos/v2/companies/[companyId]/license/route.ts:11-14`).
- Hoje a credencial é a mesma das telas internas do Interos. Regras do portal [PROPOSTA]:
  1. Nenhuma chamada ao ERP por tecla ou troca de filtro no navegador. Filtro que a rota não tem é aplicado no
     servidor do Interos sobre o que já foi lido.
  2. Fotografia por empresa, rota e período, em reais, com `meta.geradoEm` e `versaoIndicadores`, para as visões de
     carteira: a DRE consolidada é soma de fotografias, não N chamadas por abertura de tela. Releitura como o contrato
     recomenda, todo dia os últimos 35 dias e no dia 5 o mês anterior (contrato v1 `:630-633`), porque cancelamento
     posterior muda período já lido (`torre-indicadores.md:920-923`).
  3. Concorrência limitada e orçamento por minuto do portal abaixo do limite da credencial.
  4. `429` e `409 solicitacao_em_andamento`: esperar `Retry-After` e repetir (o cliente já faz, com espera de até 2 s,
     `Interos:src/server/erp/http.ts:67`, `:245-250`). `409 modulo_nao_contratado` e bloco `null` no `resumo` são o
     estado "módulo não contratado pelo cliente", sem repetição (`common.ts:214-215`;
     `src/domain/tower/handlers.ts:21-31`). No Interos esse código cai hoje no tipo genérico `conflict`
     (`Interos:src/server/erp/errors.ts:74-83`): o adaptador decide pelo código.

### 2.7 A credencial alcança todas as empresas ligadas: todo recorte é do Interos

- Sem a lista `empresas`, a credencial alcança toda empresa ligada ao Interos, com `interosAccountId` preenchido
  (`docs/interos/credenciais.md:75-80`; `src/domain/tenancy/provisioning.ts:152-156`;
  `src/lib/integrations/interos-auth.ts:47-50`). A API não conhece escritório contábil: não há família de escopo da
  área contábil (`credentials.ts:29-33`) e nenhum dos 43 arquivos `route.ts` de `src/app/api/interos/**` trata carteira,
  vínculo contábil, entrega ou certificado. A Torre lê qualquer empresa ligada pelo `idEmpresa` do caminho
  (`common.ts:182-185`).
- Antes de cada chamada o Interos resolve, no servidor: escritório ativo da sessão → vínculo ativo escritório ↔
  cliente → categoria de dado autorizada nesse vínculo → submódulo ligado para o escritório → situação do cliente no
  contrato do Interos (teste, bloqueio) → `erp_links` ativo do cliente (`Interos:src/server/erp/links.ts:30-33`) →
  `idEmpresa`. O `idEmpresa` nunca vem de parâmetro de página, action ou API do portal. Cliente fora da carteira
  responde como inexistente sem chamar o ERP (a mensagem do ERP para `404` é outra,
  `Interos:src/server/erp/errors.ts:92-93`).
- Depois da chamada, a resposta passa por projeção com lista de campos por categoria: `torre/financeiro` traz DRE,
  posição, aging e saldos de contas numa resposta só (`src/domain/tower/operations.ts:262-299`); `resumo` traz todos
  os blocos contratados (`handlers.ts:18-34`).
- O ERP não sabe de revogação no Interos. A Torre continua respondendo para empresa suspensa (contrato v1 `:558`) e,
  para ela, suspenso e vencido continuam contratados (`src/domain/tenancy/contracted.ts:14`, `:23-24`). Vínculo
  revogado, teste vencido e submódulo desligado são barrados no Interos a cada chamada e também na leitura de
  fotografia.

### 2.8 `X-Interos-Actor` com identificador pseudônimo

- O ERP só grava quem agiu, além da credencial, no `PUT` da licença (`v2/companies/[companyId]/license/route.ts:28`),
  na aplicação de módulos v1 (`v1/companies/[companyId]/modules/apply/route.ts:20`) e no cancelamento de operação
  (`v1/operations/[operationId]/cancel/route.ts:14`), até 200 caracteres. Provisionamento e Torre não leem o cabeçalho:
  a auditoria da empresa registra `servico:<id da credencial>` (`provisioning.ts:52-58`; contrato v1 `:692-693`) e a
  leitura só conta credencial, operação, empresa e dia (`idempotency.ts:103-117`).
- Hoje o Interos manda `"<nome> (<id>)"` (`Interos:src/server/erp/changes.ts:484`). Pelo portal vai um identificador
  pseudônimo, estável e opaco, que só o Interos resolve (por exemplo `ptl_` mais um hash de usuário e escritório),
  nunca nome ou e-mail do contador. A trilha com ator, escritório, cliente, ação, recurso e hora é do Interos
  (especificação `:409-412`). As fichas P5 e P6 pedem que o provisionamento passe a gravar o cabeçalho.

### 2.9 O que nunca pode chegar ao contador

1. **`convite.link`.** É credencial de uso único: define a senha do administrador do cliente (contrato v1 `:228-230`,
   `:701-702`; `src/app/api/interos/v1/_lib.ts:9-19`). O padrão de `entregaConvite` é `interos`, que devolve o link
   (`provisioning.ts:134-138`); com `erp`, o link volta quando o ERP não consegue enviar o e-mail (`:310-311`; contrato
   v1 `:380-381`). O adaptador cria com `entregaConvite: "erp"` e tira `convite.link` da projeção. Com `entregue: false`
   o portal diz que o convite não saiu e oferece o reenvio, sem mostrar link. A action interna que mostra o link a quem
   criou (`Interos:src/server/erp/actions.ts:322-324`) não é reaproveitada. [DÚVIDA] Sem canal de e-mail no ERP, quem
   entrega o convite ao cliente?
2. **Listas da credencial inteira.** `GET /api/interos/v1/empresas` (nome e e-mail dos administradores, contagem de
   usuários, motivo de suspensão e referência de contrato de todas as empresas ligadas; `provisioning.ts:176-241`,
   `:705-718`), `GET /api/interos/v2/companies` e `GET /api/interos/v1/companies` (nome, CNPJ e situação de todas;
   `src/app/api/interos/v2/companies/route.ts:9-25`), `GET /api/interos/v2/errors` e
   `GET /api/interos/v2/upsell-requests` (com `note`, texto livre; `upsell-requests/route.ts:14`). Nenhuma filtra por
   escritório. A porta não tem operação que as use.
3. **Textos livres internos e ids internos.** `empresa.suspensao.motivo`, `historicoSituacao[].motivo`,
   `contrato.referencia`, `implantacao.ultimoErro`, administradores que o escritório não cadastrou, `contaInterosId`
   (é o id interno do cliente no Interos, `Interos:src/server/erp/provisioning.ts:85`), mensagens de `warnings` e
   `rejectedItems` da licença. O objeto `empresa` nunca vai inteiro ao navegador.
4. **Dado pessoal de terceiros.** A Torre não devolve nome, CPF/CNPJ, e-mail, telefone nem endereço de cliente
   (contrato v1 `:642-646`; `tests/interos-torre.test.ts:546-563`). P1 (`descricao`), P3 e P4 (XML) quebram essa
   garantia: ver seção 6.

### 2.10 E-mail que já tem acesso ao ERP vira administrador da empresa nova sem convite

- Em `POST /api/interos/v1/empresas` e em `POST .../administradores`, se o e-mail do administrador já é de um usuário
  do ERP (ativo, ou convidado em outra empresa), o ERP só acrescenta a empresa nova e o perfil de administrador a esse
  usuário: sem link, sem aceite, e a pessoa entra com a senha que já tem; `convite` vem `null`
  (`provisioning.ts:349-361`; contrato v1 `:373-374`). E-mail reservado (equipe da plataforma, demonstração, login desativado) dá
  `409 email_reservado`; usuário suspenso ou inativo dá `409 usuario_bloqueado` (`:351-353`).
- Risco: o contador que tem usuário no ERP (escritório que também é empresa do ERP) informa o próprio e-mail, ou o de
  um colega, e passa a administrar a empresa do cliente fora da autorização e da auditoria do Interos. A API não desfaz
  isso: a administração de usuários é do próprio cliente, dentro do ERP (contrato v1 `:418-419`).
- Regra do portal: antes de chamar, o Interos recusa como administrador do cliente o e-mail de qualquer usuário do
  escritório ativo (todas as funções) e de usuário interno do Interos. Quando o escritório também é empresa do ERP
  ligada ao Interos, recusa também os e-mails de `administradores[]` dessa empresa (`provisioning.ts:200`, `:231`). Os
  demais usuários do escritório no ERP não aparecem em rota nenhuma (a empresa só traz administradores e contagens,
  `provisioning.ts:199-237`): esse resto de risco é o que a ficha P9 fecha.
- `convite: null` numa criação feita pelo portal vira evento de auditoria e revisão da equipe Intercert.
- Mesmo cuidado no reenvio: `convites/reenviar` aceita qualquer usuário convidado da empresa, por `idUsuario` ou
  `email`, e só exclui o administrador da plataforma (`provisioning.ts:583-586`). O portal só reenvia para o
  administrador que o próprio escritório cadastrou (id guardado no Interos na criação) e dosa os reenvios, porque cada
  um invalida o link anterior (contrato v1 `:426`; `provisioning.ts:318-327`).

## 3. Tabela da porta

Uma operação por necessidade das telas de Notas (especificação `:324-325`), com nome em inglês. Toda operação recebe o
contexto já resolvido no servidor (escritório, cliente), devolve reais e nenhum id do ERP, e responde "configuração
pendente" quando a rota não existe ou a família não está configurada.

| Operação da porta | Tela do portal | Rota do ERP | Existe hoje? | Escopo da credencial | Observações |
| --- | --- | --- | --- | --- | --- |
| `listCompanies`, `getCompany` | Meus Clientes | `GET /api/interos/v1/empresas/{idEmpresa}`, uma por empresa da carteira | sim, com cliente no Interos (`getCompany`) | `provisionamento:leitura` | A lista nasce no Interos (vínculos ativos do escritório e `erp_links`); nunca `GET /api/interos/v1/empresas`. Projeção mínima (2.9) |
| `createCompany` | Meus Clientes (cadastro) | `POST /api/interos/v1/empresas` | sim, com cliente no Interos (`createCompany`) | `provisionamento:escrita` | CNPJ obrigatório, ao menos um módulo, administrador por convite, sem senha provisória; e-mail do escritório barrado (2.10); `entregaConvite: "erp"` |
| `getCompanyLicense` | Meus Clientes (situação), Módulos | `GET /api/interos/v2/companies/{companyId}/license` | sim, com cliente no Interos (`getLicenseStatus`); campo `term`: não, ficha P7 | `erp.license.read` | Leitura com efeito; "Em teste" e validade vêm do contrato do Interos (seção 6) |
| `getModuleCatalog` | Módulos | `GET /api/interos/v2/catalog` | sim, com cliente no Interos (`importErpCatalog`) | `erp.license.read` | Ler a cópia do Interos (`erp_catalogs`), nunca por tela; só unidades vendáveis do tipo da empresa |
| `simulateCompanyModules` | Módulos | `POST /api/interos/v2/companies/{companyId}/license/simulate` | sim, com cliente no Interos (`simulateLicense`) | `erp.license.read` | Não grava; sem assinatura |
| `changeCompanyModules` | Módulos | `PUT /api/interos/v2/companies/{companyId}/license` | sim, com cliente no Interos (`putLicense`, via `changes.ts`) | `erp.license.write` + assinatura + `X-Interos-Event-Id` | Retrato completo; limite por contrato e por delegação aplicado no Interos antes (seção 6); `X-Interos-Actor` pseudônimo |
| `listModuleHistory` | Módulos | `GET /api/interos/v2/companies/{companyId}/license/history` | sim, com cliente no Interos (`getLicenseHistory`) | `erp.license.read` | 100 retratos, sem paginação |
| `getFiscalSummary` | Notas dos Clientes (totais) | `GET .../torre/fiscal` | sim, sem cliente no Interos (o mesmo corpo vem em `resumo`, que tem cliente) | `torre:resumo` | `409 modulo_nao_contratado` = cliente sem fiscal |
| `listFiscalDocuments` | Notas dos Clientes; Download XMLs (meses) | `GET .../torre/fiscal/documentos` | não: ficha P2 | `torre:documentos` (novo) | |
| `getFiscalXml` | Notas dos Clientes (ação XML) | `GET .../torre/fiscal/documentos/{idDocumento}/xml` | não: ficha P3 | `torre:xml` (novo) | Dado pessoal |
| `buildXmlPackage` | Download XMLs | `GET .../torre/fiscal/xml` | não: ficha P4 | `torre:xml` (novo) | ZIP com pasta por cliente montado no Interos |
| `getDre` | DRE dos Clientes | `GET .../torre/financeiro` (grupos); `GET .../torre/financeiro/dre` (contas e meses) | grupos: sim, sem cliente no Interos; contas e meses: não, ficha P8 | `torre:resumo` | Consolidado e AV % calculados no Interos |
| `getFinancialPosition` | Financeiro dos Clientes (cards) | `GET .../torre/financeiro` | sim, sem cliente no Interos (posição, recebido e pago também em `resumo`, que tem cliente) | `torre:resumo` | Só com a categoria financeira autorizada no vínculo |
| `listFinancialEntries` | Financeiro dos Clientes (movimentações) | `GET .../torre/financeiro/lancamentos` | não: ficha P1 | `torre:lancamentos` (novo) | |
| `resendInvite` | Configurar senha (administrador que ainda não ativou) | `POST .../convites/reenviar` | sim, com cliente no Interos (`resendInvite`, sem chamador) | `provisionamento:escrita` | Alvo só o administrador cadastrado pelo escritório; link nunca ao contador |
| `startPasswordRecovery` | Configurar senha (administrador já ativo) | `POST .../usuarios/recuperar-senha` | não: ficha P5 | `provisionamento:escrita` | Sem a rota, o destino oficial é a tela `/recuperar-senha` do ERP |
| `startDelegatedAccess`, `endDelegatedAccess` | Acessar como cliente | `POST .../acessos-delegados`, `POST .../acessos-delegados/{idAcesso}/encerrar` | não: ficha P6 | `provisionamento:acesso` (novo) | Pode não ser aceita pelo ERP |
| `suspendCompany`, `reactivateCompany` | nenhuma tela do contador (bloqueio pela cobrança do Interos) | `POST .../suspender`, `POST .../reativar` | sim, sem cliente no Interos | `provisionamento:escrita` | Alternativa: retrato v2 em teste, que o ERP suspende sozinho depois da carência |

Fora da porta: Vender plano, Vendas de Planos e Dashboard Financeiro não chamam o ERP (pacotes, contratos, cobranças e
comissões são do Interos, especificação `:337-338`). Financeiro do Escritório: seção 6.

## 4. Rotas existentes que o adaptador usa

### 4.1 Provisionamento (`/api/interos/v1`, erro `{ erro: { codigo, mensagem, ... }, requestId }`)

Erros comuns a toda alteração: `400 json_invalido`, `400 idempotencia_obrigatoria`, `401 nao_autenticado`,
`403 sem_permissao`, `403 empresa_nao_permitida`, `404 nao_encontrado`, `409 solicitacao_em_andamento`, `413`,
`422 validacao` (todos os campos de uma vez), `422 idempotencia_conflito`, `429 limite_excedido`, `500 erro_interno`,
`503 servico_nao_configurado` (contrato v1 `:179-207`; `src/lib/service/http.ts:97-115`).

#### `GET /api/interos/v1/empresas/{idEmpresa}` — consultar empresa

- **Escopo** `provisionamento:leitura` · **operação** `empresas.consultar` · **parâmetros** só o caminho · **sem
  paginação**.
- **Resposta** `200 { empresa }`, o objeto do §8.0 (contrato v1 `:312-333`; `tenantView`, `provisioning.ts:189-242`):
  `idEmpresa`, `contaInterosId`, `tipo`, `razaoSocial`, `nomeFantasia`, `cnpj`, `situacao` (ativa, inativa, suspensa),
  `suspensao`, `historicoSituacao`, `modulos`, `contrato`, `implantacao`, `unidades`, `administradores` (nome, e-mail,
  convite), `usuarios` (contagens), `ultimaAtividadeEm`, `vinculadaEm`, `atualizadaEm`.
- **Erros**: `404 nao_encontrado` (inexistente ou não ligada ao Interos), `403 empresa_nao_permitida` (credencial com
  lista), `401`, `403 sem_permissao`, `429`, `500`, `503`.
- **Evidência**: `src/app/api/interos/v1/empresas/[idEmpresa]/route.ts:7-10`.
- **Cliente no Interos**: `getCompany` (`Interos:src/server/erp/api-provisionamento.ts:109-111`); hoje só chamada na
  recuperação de `conta_ja_vinculada`.
- **No portal**: `listCompanies` e `getCompany`, com a projeção da regra 2.9.

#### `POST /api/interos/v1/empresas` — criar empresa contratante

- **Escopo** `provisionamento:escrita` · **operação** `empresas.criar` · **parâmetros** corpo `{ contaInterosId,
  empresa { tipo (varejo | escritorio_contabil), razaoSocial, nomeFantasia?, cnpj, ... }, unidadeInicial?, modulos[]
  (ao menos um), administrador { nome, email, telefone? }, entregaConvite? (interos | erp), contrato? }` e
  `Idempotency-Key` · **sem paginação**.
- **Resposta** `201` criada ou `200` já existia para esta conta (`criacao: "ja_existia"`, nada alterado):
  `{ empresa, convite }`, com `convite { idUsuario, entrega, entregue, canal, detalhe, expiraEm, link, linkRedigido }`
  ou `null` (e-mail que já tinha acesso). Na repetição pela mesma chave, `link: null` e `linkRedigido: true`
  (`src/app/api/interos/v1/_lib.ts:13-19`).
- **Erros**: `409 cnpj_em_uso` (o CNPJ é de empresa do ERP sem vínculo com esta conta: revela que é cliente do ERP),
  `409 conta_ja_vinculada` (traz `idEmpresa`), `409 email_reservado`, `409 usuario_bloqueado`, `500 erro_interno` com a
  etapa `falhou` (repetir com a mesma chave ou `implantacao/retomar`), mais os comuns.
- **Evidência**: `src/app/api/interos/v1/empresas/route.ts:12-18` → `provisionTenant` (`provisioning.ts:449-519`):
  validação `:450-468`, conta e CNPJ `:473-483`, etapas `:490-516`; contrato v1 §8.2 (`:340-383`).
- **Cliente no Interos**: `createCompany` (`Interos:src/server/erp/api-provisionamento.ts:105-107`, 58 s, sem
  repetição), chamada pelo fluxo interno (`Interos:src/server/erp/provisioning.ts:96`), que o portal não reaproveita
  como está. O aviso de `Interos:src/server/erp/api-provisionamento.ts:7-9` ("chave nova reaplica a criação inteira")
  ficou velho: o ERP devolve a empresa como está (`provisioning.ts:480-483`; `docs/interos/pendencias-integracao.md:22`).
- **No portal** (`createCompany`): `contaInterosId` nasce no servidor; e-mail barrado pela regra 2.10; erros traduzidos
  sem revelar se o CNPJ é cliente do ERP; diferenças do formulário do mock na seção 6.

#### `POST /api/interos/v1/empresas/{idEmpresa}/convites/reenviar` — reenviar convite

- **Escopo** `provisionamento:escrita` · **operação** `empresas.reenviar_convite` · **parâmetros** corpo `{ idUsuario }`
  ou `{ email }`, mais `entregaConvite?`; `Idempotency-Key` · **sem paginação**.
- **Resposta** `200 { empresa, convite }`. Link novo; o anterior deixa de valer (contrato v1 `:424-428`).
- **Erros**: `404 nao_encontrado` (pessoa fora da empresa ou administrador da plataforma), `409 convite_ja_aceito`
  (quem já ativou o acesso usa "Esqueci minha senha"), `422 validacao` (sem `idUsuario` nem `email`),
  `423 empresa_suspensa`, `423 empresa_inativa`, mais os comuns.
- **Evidência**: `src/app/api/interos/v1/empresas/[idEmpresa]/convites/reenviar/route.ts:9-13` → `resendTenantInvite`
  (`provisioning.ts:576-590`; alvo `:583-586`; `assertOperable` `:592-595`).
- **Cliente no Interos**: `resendInvite` (`Interos:src/server/erp/api-provisionamento.ts:135-137`), sem chamador.
- **No portal**: `resendInvite` (Configurar senha), só para o administrador cadastrado pelo escritório (2.10), com
  `entregaConvite: "erp"` e o link fora da projeção.

#### `POST /api/interos/v1/empresas/{idEmpresa}/suspender` e `POST .../reativar`

- **Escopo** `provisionamento:escrita` · **operações** `empresas.suspender`, `empresas.reativar` · **parâmetros**
  suspender `{ modo (bloqueio | somente_leitura), motivo, referenciaContrato? }`; reativar `{ motivo?,
  referenciaContrato? }`; `Idempotency-Key` · **sem paginação**.
- **Resposta** `200 { empresa }`. Suspender no mesmo modo e reativar empresa não suspensa não mudam nada
  (`provisioning.ts:669`, `:684`). `bloqueio` encerra as sessões; os dois modos retêm as tarefas pendentes
  (`:671-673`; contrato v1 `:501-524`).
- **Erros**: `422 validacao` em `modo` e `motivo` (`provisioning.ts:663-666`), mais os comuns.
- **Evidência**: `.../suspender/route.ts:9-12` → `suspendTenant` (`provisioning.ts:660-680`);
  `.../reativar/route.ts:9-12` → `reactivateTenant` (`:682-692`).
- **Cliente no Interos**: nenhum (`api-provisionamento.ts` não tem suspender nem reativar).
- **No portal**: `suspendCompany` e `reactivateCompany`, sem tela do contador. [DÚVIDA] O bloqueio depois do teste é
  disparado pela cobrança do Interos ou fica só no retrato v2?

`GET /api/interos/v1/status` (qualquer escopo; `src/app/api/interos/v1/status/route.ts:7-9`; cliente
`getProvisioningStatus`, `Interos:src/server/erp/api-provisionamento.ts:78-80`, sem chamador) serve só ao diagnóstico
da configuração.

### 4.2 Torre de Controle (`GET /api/interos/v1/empresas/{idEmpresa}/torre/...`)

Parâmetros comuns: `de` e `ate` obrigatórios, `AAAA-MM-DD`, inclusivos, até 400 dias, recorte no fuso do ERP;
`idUnidade` opcional (`torre-indicadores.md:70-79`; `common.ts:95-133`). Erros: `401`, `403 sem_permissao`,
`404 nao_encontrado` (empresa não ligada, antes de validar parâmetro), `409 modulo_nao_contratado`, `422 validacao`,
`429`, `500`, `503` (`torre-indicadores.md:1000-1007`; `common.ts:182-215`). Toda resposta traz `meta` com
`modulosContratados` (`common.ts:228-237`), campo que o tipo do Interos ainda não tem
(`Interos:src/server/erp/api-torre.ts:13-20`).

#### `GET .../torre/fiscal`

- **Escopo** `torre:resumo` · **operação** `torre.fiscal` · **parâmetros** `de`, `ate`, `idUnidade` · **sem
  paginação**.
- **Resposta** (ficha em `torre-indicadores.md:1123-1135`): `meta`; `noPeriodo { autorizadas QV, simuladas QV,
  documentosEmitidos N, documentosEmitidosSimulados N, faturamentoFiscal {...}, pendentesEntreEmitidos QV, rejeicoes N,
  cancelamentos QV, porModelo [ { modelo E (nfce, nfe, nfse), ..., porSituacao SQV[] } ] }`; `posicaoAtual { pendencias,
  porModelo[] }`. Só totais: sem lista, número, série, chave nem XML.
- **Erros**: os comuns; `409 modulo_nao_contratado` sem `fiscal` (`handlers.ts:98`).
- **Evidência**: `.../torre/fiscal/route.ts:8` → `towerFiscal` (`src/domain/tower/handlers.ts:97-100`) → `fiscalBlock`
  (`src/domain/tower/operations.ts:307-355`).
- **Cliente no Interos**: nenhum. O mesmo corpo vem no bloco `fiscal` de `resumo` (`handlers.ts:29-30`;
  `torre-indicadores.md:1029`), que tem cliente, mas `resumo` é a consulta mais pesada (contrato v1 `:636-638`).
  [PROPOSTA] `getTowerFiscal` em `Interos:src/server/erp/api-torre.ts`.
- **No portal**: `getFiscalSummary`.

#### `GET .../torre/financeiro`

- **Escopo** `torre:resumo` · **operação** `torre.financeiro` · **parâmetros** `de`, `ate`, `idUnidade` · **sem
  paginação**.
- **Resposta** (ficha em `torre-indicadores.md:1106-1121`): `meta`; `noPeriodo { recebido, pago, dre {
  receitaLiquidaCentavos, lucroBrutoCentavos, resultadoOperacionalCentavos, resultadoCentavos, cmvCentavos, grupos [ {
  grupo E, rotulo S, valorCentavos C } ], foraDoResultado [...], conferenciaDiferencaCentavos, itensSemClassificacao } }`;
  `posicaoAtual { dataReferencia, aReceber { emAberto, vencido, venceHoje, proximos7Dias }, aPagar { ..., aAutorizar },
  saldoContasCentavos, aging { aReceber, aPagar }, contas [...] }`. O DRE é gerencial por competência e só por grupo do
  período inteiro (`operations.ts:276-291`); a posição é "agora", não segue `de` e `ate`. Grupos de `foraDoResultado`:
  compras_mercadorias, investimentos, adiantamentos_rede e financiamentos (este desde o PR #39 do ERP, 17/12/2026: os
  empréstimos passam a esse grupo e os juros vão para despesas_financeiras).
- **Erros**: os comuns; `409 modulo_nao_contratado` sem `financeiro` (`handlers.ts:92`).
- **Evidência**: `.../torre/financeiro/route.ts:8` → `towerFinance` (`handlers.ts:91-94`) → `financeDetail`
  (`operations.ts:262-299`).
- **Cliente no Interos**: nenhum. O bloco `financeiro` de `resumo` traz só recebido, pago e posição, sem DRE, aging e
  contas (`operations.ts:254-257`; `torre-indicadores.md:1028`). [PROPOSTA] `getTowerFinance` em `api-torre.ts`.
- **No portal**: `getDre` (grupos) e `getFinancialPosition` (cards). `contas` (saldos bancários do cliente) e `aging`
  só saem com a categoria financeira autorizada.

#### `GET .../torre/resumo` (alternativa que já tem cliente)

- **Escopo** `torre:resumo` · **operação** `torre.resumo` · **parâmetros** `de`, `ate`, `idUnidade` · **sem
  paginação**. Todos os blocos contratados; bloco de módulo não contratado vem `null` (`handlers.ts:18-34`).
- **Cliente no Interos**: `getTowerSummary` (`Interos:src/server/erp/api-torre.ts:30-32`). O comentário de
  `Interos:src/server/erp/api-torre.ts:4-6` ("a Torre NÃO conhece o contrato") ficou velho
  (`docs/interos/pendencias-integracao.md:27`).
- **No portal**: só se a fotografia diária já ler `resumo` para outro fim; para uma tela, as rotas próprias acima.

### 4.3 Licenças v2 (`/api/interos/v2`, envelope `{ data, meta }` e erro `{ error: { code, message, details }, meta }`)

Erros comuns: `401 unauthenticated`, `403 insufficient_scope`, `403 company_not_allowed`, `404 company_not_found`,
`500 internal_error`, `503 integration_not_configured` (`src/app/api/interos/v2/_lib.ts:16-26`, `:34-48`;
`docs/interos/credenciais.md:119-128`). Sem limite por minuto e sem `API-Version` no cabeçalho.

#### `GET /api/interos/v2/catalog`

- **Escopo** `erp.license.read` · **parâmetros** nenhum · **sem paginação**.
- **Resposta**: catálogo v2 inteiro com `ETag` (`src/app/api/interos/v2/catalog/route.ts:7-9`); cada unidade traz
  `sellable`, `includedInParent` e `companyKinds` (`docs/interos/pendencias-integracao.md:33`).
- **Cliente no Interos**: `importErpCatalog` (`Interos:src/server/erp/catalog-store.ts:87-153`, chamada em `:94`); a
  cópia em `erp_catalogs` é lida por `getCurrentCatalog` (`:65`).
- **No portal**: `getModuleCatalog` lê a cópia do Interos; nunca chama o ERP por tela.

#### `GET /api/interos/v2/companies/{companyId}/license`

- **Escopo** `erp.license.read` · **parâmetros** só o caminho · **sem paginação**.
- **Resposta** `data`: `companyId`, `companyName`, `appliedVersion`, `commercialStatus`, `display`, `displays`, `limits`,
  `effective` (por chave v1: `unit`, `on`, `state`, `notice`), `rejectedItems`, `warnings`, `appliedAt`,
  `nextTransitionAt`, `runtime`, `sync`; `ETag` com a versão (`.../license/route.ts:8-18`; `licenseStatus`,
  `src/domain/licensing/license.ts:442-456`). Não traz `validUntil` nem `trial.until` (ficha P7). Leitura com efeito:
  aplica transições vencidas e registra a confirmação (`.../license/route.ts:11-14`).
- **Erros**: os comuns.
- **Cliente no Interos**: `getLicenseStatus` (`Interos:src/server/erp/api-licencas.ts:61-63`). Complemento opcional:
  `GET /api/interos/v1/companies/{companyId}/modules` (`erp.modules.read`, estado operacional por chave v1, também com
  efeito; `src/app/api/interos/v1/companies/[companyId]/modules/route.ts:8-15`), cliente `getRuntimeModules`
  (`api-licencas.ts:155-157`).
- **No portal**: `getCompanyLicense`.

#### `POST /api/interos/v2/companies/{companyId}/license/simulate`

- **Escopo** `erp.license.read` · **parâmetros** corpo com o retrato completo · **sem paginação**. Não grava e não
  confere assinatura (`.../license/simulate/route.ts:8-18`).
- **Resposta**: o plano (`changes`, `rejectedItems`, `warnings`, `effective`, `companyState`, `nextTransitionAt`,
  `simulation.impacts[]` com `blockers` e `obligations`) (contrato v2 `:180-183`; tipo
  `Interos:src/server/erp/api-licencas.ts:87-101`).
- **Erros**: `400 invalid_request` (JSON inválido), mais os comuns.
- **Cliente no Interos**: `simulateLicense` (`api-licencas.ts:104-106`).
- **No portal**: `simulateCompanyModules`.

#### `PUT /api/interos/v2/companies/{companyId}/license`

- **Escopo** `erp.license.write` · **parâmetros** corpo com o retrato completo (até 512 KB); cabeçalhos
  `X-Interos-Signature`, `X-Interos-Event-Id` e `X-Interos-Actor` (opcional) · **sem paginação**.
- **Resposta**: `201 applied`, `200 stale` ou `200 duplicate`, `422 rejected` no envelope de sucesso: `{ status,
  appliedVersion, runtimeVersion, rejectedItems, warnings, effective, nextTransitionAt }` (`.../license/route.ts:24-33`).
- **Erros**: `400 invalid_request`, `400 event_id_required`, `401 signature_required`, `401 signature_invalid`,
  `409 event_replay_mismatch`, `409 event_in_progress`, `409 license_busy`, `503 signing_not_configured`
  (`v2/_lib.ts:16-19`, `:73-104`), mais os comuns.
- **Cliente no Interos**: `putLicense` (`api-licencas.ts:122-136`, sem repetição, `acceptStatuses: [422]`), enviada por
  `sendLicenseChange` (`Interos:src/server/erp/changes.ts:525`, chamada em `:545`) depois de `submitLicenseChange`
  (`:342`).
- **No portal**: `changeCompanyModules`, com o limite por contrato e por delegação aplicado antes (seção 6) e
  `X-Interos-Actor` pseudônimo (2.8).

#### `GET /api/interos/v2/companies/{companyId}/license/history`

- **Escopo** `erp.license.read` · **parâmetros** só o caminho · **sem paginação** (100 retratos fixos,
  `.../license/history/route.ts:15`). Com efeito, como o `GET` da licença (`:11-14`).
- **Resposta**: retratos (`kind: snapshot`: versão, situação, origem, `clientId`, `eventId`, data, itens recusados) e
  transições locais (`kind: transition`) (`:19-22`).
- **Cliente no Interos**: `getLicenseHistory` (`api-licencas.ts:168-174`).
- **No portal**: `listModuleHistory`, sem `clientId` nem `eventId` na projeção.

### 4.4 Rotas que o adaptador do portal não chama

- `GET /api/interos/v1/empresas`, `GET /api/interos/v2/companies`, `GET /api/interos/v1/companies`,
  `GET /api/interos/v2/errors`, `GET /api/interos/v2/upsell-requests`: listas da credencial inteira (2.9). No Interos,
  `listCompanies` e `listLicenseCompanies` existem (`api-provisionamento.ts:113`; `api-licencas.ts:30`); a segunda serve
  à busca interna por CNPJ (`Interos:src/server/erp/provisioning.ts:323`) e fica fora da porta.
- `POST /api/interos/v1/empresas/{idEmpresa}/administradores`: mesma armadilha do e-mail (2.10); o portal não troca o
  administrador do cliente.
- `POST /api/interos/v1/empresas/vincular`: usa o código empresa ↔ Interos (72 h, gerado pelo administrador da empresa
  no ERP; contrato v1 `:469-499`). Fica no fluxo interno (`linkWithCode`, `Interos:src/server/erp/provisioning.ts:292`)
  até a decisão 3. Não confundir com o código escritório ↔ empresa (30 dias, `src/domain/accounting/link.ts:24`).
- `PUT /api/interos/v1/empresas/{idEmpresa}/modulos`: com licença v2 aplicada responde `409 licenca_governa` (contrato
  v1 `:413-415`); os módulos mudam pelo retrato v2.
- Módulos v1 que gravam (`apply`, `baseline`, `operations/.../cancel`): legado; "a licença v2 é o caminho de gravação do
  Interos" (`docs/modulos/contrato-interos-erp-v1.md:43-44`).
- Avisos do ERP para o Interos (`POST /api/webhooks/erp`; contrato v2 `:185-208`): rota interna, fora do alcance do
  portal (regra 1 da seção 1.1 da especificação).

## 5. Fichas de rotas novas

### 5.0 Convenções das fichas

- **Formato.** O das fichas da §7.4 de `docs/interos/torre-indicadores.md` (`:1009-1175`): título com método e caminho;
  primeiro marcador com escopo, operação, parâmetros e paginação; depois a data de referência; depois a resposta (nas
  listas, "Item" e "Além da página") em notação compacta `nome Tipo`, com os valores de enumeração entre parênteses.
  Tipos da legenda da §7.1 (`:955-982`): `C` centavos (pode ser negativo), `M` milésimos, `B` pontos-base, `N` contagem,
  `D` data `AAAA-MM-DD` no fuso do ERP, `I` instante UTC, `id` identificador opaco, `S` texto, `E` lista fechada,
  `L` booleano, `?` pode ser `null`; grupos `QV = { quantidade N, valorCentavos C }`, `SQV = { situacao E, quantidade N,
  valorCentavos C }` e `meta`. Cada ficha acrescenta **Erros**, **Serviço do ERP a reaproveitar** e **Tela do portal que
  depende dela**. Nome de rota, escopo, operação e campo são sugestão do Interos.
- **Paginação (P1, P2, P4).** A da Torre (`torre-indicadores.md:98-105`): por chave, ordem total terminada num id, cursor
  opaco amarrado à consulta (`common.ts:166-172`, `:199-208`; `src/domain/tower/pagination.ts:23-39`), `totais` iguais em
  todas as páginas. **Em memória**: cada página relê o recorte inteiro do período e só então corta (`pageBy`,
  `pagination.ts:60-69`), então percorrer N páginas custa N leituras completas; `listAll` para em 100.000 registros sem
  avisar (`src/lib/db/index.ts:85`; `torre-indicadores.md:916-917`). Por isso as listas abaixo trazem `totais.truncado L`.
  Cancelamento ou baixa posterior muda período já lido (`torre-indicadores.md:920-923`); `meta.geradoEm` diz quando foi
  lido. Nas fichas da Torre (P1 a P4 e P8) o período é obrigatório e de até 400 dias, menos em P3 (`common.ts:95-124`;
  `src/domain/reports.ts:47`).
- **Parâmetros novos** (formato da §7.2; `de`, `ate`, `idUnidade` e `cursor` como já estão lá, `:984-998`):

| Nome | Formato | Obrigatório | Padrão | Limites / regras | Rotas |
| --- | --- | --- | --- | --- | --- |
| `tipo` | `receber` \| `pagar` \| `todos` | não | `todos` | | `financeiro/lancamentos` |
| `situacao` | `em_aberto` \| `pagas` \| `vencidas` \| `canceladas` \| `todas` | não | `todas` | `todas` exclui canceladas, como a tela do ERP | `financeiro/lancamentos` |
| `modelo` | `nfe` \| `nfce` \| `nfse` | não | todos | | `fiscal/documentos`, `fiscal/xml` |
| `situacao` | valores de situação fiscal separados por vírgula | não | todas | cada valor da lista do item da P2 | `fiscal/documentos` |
| `situacao` | `autorizado` \| `cancelado` \| `todas` | não | `todas` | | `fiscal/xml` |
| `limite` | inteiro | não | 100 | 1 a 500 | `financeiro/lancamentos`, `fiscal/documentos` |
| `limite` | inteiro | não | 20 | 1 a 50 (o item traz o conteúdo do arquivo) | `fiscal/xml` |
| `detalhe` | `grupos` \| `contas` | não | `grupos` | | `financeiro/dre` |
| `porMes` | `1`/`true` \| `0`/`false` | não | `0` | | `financeiro/dre` |

- **Erros (todas as fichas da Torre: P1 a P4 e P8).** Nenhum código novo: os da §7.3 (`401 nao_autenticado`,
  `403 sem_permissao`, `404 nao_encontrado`, `422 validacao`, `429 limite_excedido`, `500 erro_interno`,
  `503 servico_nao_configurado`) e `409 modulo_nao_contratado` (`common.ts:214-215`; contrato v1 `:197`). Em
  `422 validacao`, `erro.campos[].campo` passa a admitir também `tipo`, `modelo`, `detalhe` e `porMes`. P5, P6 e P9 usam
  os erros do §5 do contrato v1 (`:179-207`); P7, os da v2 (4.3).
- **O que cada rota aceita pede no ERP.** Escopo novo em `SCOPE_FAMILIES` (`src/lib/service/credentials.ts:29-33`) e no
  gerador (`scripts/interos/credencial.mjs:13-17`); handler ao lado de `towerFinance` e `towerFiscal`
  (`src/domain/tower/handlers.ts:91-100`) e arquivo de rota no padrão de
  `src/app/api/interos/v1/empresas/[idEmpresa]/torre/financeiro/route.ts:1-8`; ficha na §7.4, linhas na §2 e na §7.2 e
  parágrafo na §4 de `torre-indicadores.md`; linhas no contrato v1 (§3, §12.1, §18); exemplo em `docs/interos/exemplos/`
  com chamada em `tests/interos-contrato-torre.test.ts`, que falha com exemplo órfão (`:132-136`). No Interos: função
  cliente em `api-torre.ts` ou `api-provisionamento.ts` e as rotas no ERP simulado de `tests/erp/fake-erp.ts`.

### P1 — `GET /api/interos/v1/empresas/{idEmpresa}/torre/financeiro/lancamentos` [PROPOSTA]

- **Escopo** `torre:lancamentos` (novo; alternativa mais barata: `torre:transacoes`, "uma linha por venda ou por
  devolução", `torre-indicadores.md:43`) · **operação** `torre.financeiro.lancamentos` · **parâmetros** `de`, `ate`,
  `idUnidade`, `tipo`, `situacao`, `limite`, `cursor` · **paginada** (por chave, em memória: ver 5.0); ordem
  `vencimento` asc, `idParcela` asc.
- **Data de referência**: `vencimento` da parcela (data de calendário, já no dia local); `de` e `ate` recortam o
  vencimento. `situacaoVencimento` e `diasAtraso` usam hoje no fuso do ERP (`totais.dataReferencia`). Uma linha por
  parcela.
- **Item**: `idParcela id`, `idTitulo id`, `numeroTitulo N?`, `parcela N`, `parcelas N`, `tipo E` (receber, pagar),
  `descricao S?`, `numeroDocumento S?`, `origem E?` (manual, venda, venda_cartao, devolucao, compra, pedido_compra,
  recebimento_compra, servico, renegociacao, devolucao_fornecedor, comissao, cte_frete, importacao), `idCategoria id?`,
  `nomeCategoria S?`, `idUnidade id?`, `idParte id?`, `tipoParte E?` (cliente, fornecedor), `emissao D`,
  `competencia D`, `vencimento D`, `valorCentavos C`, `pagoCentavos C`, `abatidoCentavos C`, `encargosCentavos C`,
  `saldoCentavos C`, `situacao E` (em_aberto, parcial, paga, cancelada, renegociada), `situacaoVencimento E` (vencida,
  vence_hoje, a_vencer, paga, cancelada, renegociada), `diasAtraso N`, `ultimaBaixaEm D?`. Valor desconhecido de
  enumeração passa como está (`torre-indicadores.md:67`). Sem o nome da parte: `partyName` existe na consulta
  (`src/app/(app)/financeiro/queries.ts:154`) e fica fora pela §12.7 do contrato v1. `descricao` é texto livre do título
  (`queries.ts:157`) e pode citar pessoa ([DÚVIDA] na seção 6).
- **Além da página**: `totais { dataReferencia D, quantidade N, truncado L, receber { quantidade N, valorCentavos C,
  pagoCentavos C, saldoCentavos C }, pagar { quantidade N, valorCentavos C, pagoCentavos C, saldoCentavos C },
  emAberto { receber QV, pagar QV }, vencido { receber QV, pagar QV } }` (os `QV` pelo saldo).
- **Erros**: os de 5.0; `409 modulo_nao_contratado` sem `financeiro`; `422 validacao` também em `tipo` e `situacao`.
- **Serviço do ERP a reaproveitar**: `queryInstallments(ctx, kind, p)`
  (`src/app/(app)/financeiro/queries.ts:93-188`), a consulta única da tela e da exportação de contas a receber e a
  pagar. Mapa: `de` → `p.f.dueFrom` (`:107`), `ate` → `p.f.dueTo` (`:108`); `situacao` em_aberto → `open`, pagas →
  `paid`, vencidas → `overdue`, canceladas → `cancelled`, todas → sem filtro, que já exclui canceladas (`:98-106`);
  `tipo` → `kind` `receivable` ou `payable` (`TitleKind`, `src/domain/finance.ts:26`); unidade por `p.f.branch`
  (`branchScope`, `queries.ts:59-61`), uma chamada por unidade como em `perUnit` (`src/domain/tower/operations.ts:45-47`);
  origens em `ORIGIN_LABEL` (`queries.ts:14-29`); `situacaoVencimento` = `dueState` (`src/domain/finance.ts:770-777`);
  página por `pageBy` (`pagination.ts:60-69`). Abertura como `towerFinance`: `openTower` com `requires: ["financeiro"]`
  (`handlers.ts:91-94`; `common.ts:182-239`), no contexto técnico restrito à empresa (`systemCtx`,
  `src/lib/core/ctx.ts:58-65`).
- **Tela do portal que depende dela**: Financeiro dos Clientes, tabela de movimentações (descrição, vencimento, valor,
  situação; filtros cliente, vencimento de/até, tipo e situação; especificação `:304-306`). Os cards saem de
  `GET .../torre/financeiro`, que já existe.

### P2 — `GET /api/interos/v1/empresas/{idEmpresa}/torre/fiscal/documentos` [PROPOSTA]

- **Escopo** `torre:documentos` (novo; alternativa: `torre:transacoes`) · **operação** `torre.fiscal.documentos` ·
  **parâmetros** `de`, `ate`, `idUnidade`, `modelo`, `situacao`, `limite`, `cursor` · **paginada** (por chave, em
  memória: ver 5.0); ordem `emitidoEm` asc, `idDocumento` asc.
- **Data de referência**: `issuedAt` (emissão), recorte [00:00 local de `de`, 00:00 local do dia seguinte a `ate`) no
  fuso do ERP, a mesma base de `fiscal.noPeriodo.documentosEmitidos` (`torre-indicadores.md:394`). Inutilizações ficam
  fora; simulação entra e vem marcada; documento sem filial só entra sem `idUnidade` (`:403`). Só documentos emitidos
  pela empresa: notas de fornecedor ficam em `receipts`, não em `fiscal_documents` (`src/lib/db/schema.ts:834`;
  `docs/evolucao/inventario-fiscal-documents.md:43`).
- **Item**: `idDocumento id`, `modelo E` (nfce, nfe, nfse), `serie S?`, `numero N?`, `numeroRps N?`,
  `chaveAcesso S?`, `situacao E` (rascunho, pendente, na_fila, processando, autorizado, rejeitado, denegado, erro,
  cancelado, descartado), `tipoOperacao E?` (saida, entrada), `finalidade E?` (normal, complementar, ajuste,
  devolucao), `emitidoEm I`, `data D`, `autorizadoEm I?`, `canceladoEm I?`, `protocolo S?`, `valorCentavos C`,
  `simulado L`, `contingencia L`, `idUnidade id?`, `temXml L`. Sem destinatário: `recipientName` e `recipientDoc` existem
  no documento (`schema.ts:891`) e ficam fora pela §12.7 do contrato v1. A lista de `situacao` tem 10 valores, não os 12 da Torre: `inutilizado` nunca
  aparece (inutilização é excluída, `src/domain/fiscal/reports.ts:52`) e contingência não é situação do documento, vai
  em `contingencia L` (seção 7).
- **Além da página**: `totais { quantidade N, valorCentavos C, comXml N, semXml N, truncado L, porSituacao SQV[],
  porMes [ { mes S (AAAA-MM), quantidade N, comXml N } ] }`.
- **Erros**: os de 5.0; `409 modulo_nao_contratado` sem `fiscal`; `422 validacao` também em `modelo` e `situacao`.
- **Serviço do ERP a reaproveitar**: `periodDocuments(ctx, f: FiscalReportFilter)`
  (`src/domain/fiscal/reports.ts:49-53`), que já filtra `model` (`:44`) e `includeSimulated` (`:52`) e é a seleção que
  `fiscalBlock` usa
  (`src/domain/tower/operations.ts:310`, `:314`); filtro de unidade `inUnits` (`common.ts:259-261`); situações em
  português por `FISCAL_STATUS_PT` e `pt` (`common.ts:273-276`, `:284-298`); campos de `fiscal_documents`
  (`schema.ts:883-899`); valores de finalidade em `PURPOSE_LABEL` (`src/domain/fiscal/service.ts:45`). `queryDocuments`
  (`src/app/(app)/fiscal/queries.ts:26-80`) não serve sem projeção: um modelo por chamada e devolve o documento inteiro
  (`...x`, `:73`), com destinatário.
- **Tela do portal que depende dela**: Notas dos Clientes (cliente, número, série, tipo, status, emissão; filtros
  cliente, período, status e tipo; especificação `:272-275`). Mapa do filtro do mock: Autorizada = `autorizado`; Processando =
  `na_fila,processando`; Cancelada = `cancelado`; Rejeitada = `rejeitado,denegado,erro`. Download XMLs: lista de meses
  por `totais.porMes`.

### P3 — `GET /api/interos/v1/empresas/{idEmpresa}/torre/fiscal/documentos/{idDocumento}/xml` [PROPOSTA]

- **Escopo** `torre:xml` (novo e próprio: é a única rota que entrega dado pessoal) · **operação**
  `torre.fiscal.documento_xml` · **parâmetros** só o caminho (sem período: `de` e `ate` são ignorados e
  `meta.periodo` é `null`) · **sem paginação**.
- **Data de referência**: não se aplica; é a cópia do XML armazenado no ERP no instante da consulta.
- **Resposta**: `meta`; `documento { idDocumento id, modelo E, serie S?, numero N?, chaveAcesso S?, situacao E,
  emitidoEm I, simulado L }`; `arquivo { nome S, tipo S, tamanhoBytes N, sha256 S, xml S }?`; `motivoAusencia E?`
  (nao_armazenado, ilegivel). `arquivo` vem `null` com o motivo quando o ERP não tem o XML, sem código de erro novo. O
  XML vai como texto UTF-8 dentro do JSON, porque `serviceRoute` só responde JSON (`src/lib/service/http.ts:85-90`).
- **Erros**: os de 5.0; `404 nao_encontrado` para documento inexistente ou de outra empresa, com a mesma resposta;
  `409 modulo_nao_contratado` sem `fiscal`. `readFile` recusa arquivo de outra empresa com erro genérico
  (`src/lib/core/files.ts:218`), que `serviceRoute` transformaria em `500` (`http.ts:114`): a rota traduz para `404` ou
  `motivoAusencia`.
- **Serviço do ERP a reaproveitar**: `ctx.store.get("fiscal_documents", id)` no Store restrito à empresa (`systemCtx`,
  `src/lib/core/ctx.ts:58-65`) e `readFile(ctx, d.xmlFileId)` (`src/lib/core/files.ts:216-221`), a mesma leitura do
  pacote contábil, inclusive para XML ausente e ilegível (`src/domain/fiscal/export.ts:184-197`); o registro em `files`
  já tem `name`, `mime`, `sizeBytes` e `sha256` (`files.ts:200-213`). Conferir `companyId` no código da rota, não só no
  Store, porque o isolamento do Store tem chave de desligar (`MULTIEMPRESA_ISOLAMENTO`,
  `src/lib/db/scoped-store.ts:23-32`). Auditar cada leitura na empresa, como o download de entrega
  (`src/app/api/files/[id]/route.ts:31-32`).
- **Tela do portal que depende dela**: Notas dos Clientes, ação "XML" de cada linha ("ações documentais permitidas
  pelo provedor", especificação `:272-275`).

### P4 — `GET /api/interos/v1/empresas/{idEmpresa}/torre/fiscal/xml` (XML do período, para o pacote) [PROPOSTA]

- **Escopo** `torre:xml` · **operação** `torre.fiscal.xml` · **parâmetros** `de`, `ate`, `idUnidade`, `modelo`,
  `situacao`, `limite` (1 a 50, padrão 20), `cursor` · **paginada** (por chave, em memória: ver 5.0; cada página lê só
  os arquivos dela); ordem `emitidoEm` asc, `idDocumento` asc.
- **Data de referência**: `issuedAt` no fuso do ERP, com a seleção do pacote contábil: documentos `autorizado` e
  `cancelado` emitidos no período, simulação incluída e marcada (`src/domain/fiscal/export.ts:169`, `:182`).
- **Item**: `idDocumento id`, `modelo E`, `serie S?`, `numero N?`, `chaveAcesso S?`, `situacao E` (autorizado,
  cancelado), `emitidoEm I`, `data D`, `simulado L`, `pasta S` (xml/autorizadas/{modelo}, xml/canceladas/{modelo},
  xml/SIMULACAO-sem-validade-fiscal/{autorizadas|canceladas}/{modelo}), `arquivo { nome S, tamanhoBytes N, sha256 S,
  xml S }?`, `motivoAusencia E?` (nao_armazenado, ilegivel).
- **Além da página**: `totais { documentos N, comXml N, ausentes N, simulados N, tamanhoBytes N, truncado L, porMes [ {
  mes S (AAAA-MM), documentos N, comXml N } ] }`.
- **Erros**: os de 5.0; `409 modulo_nao_contratado` sem `fiscal`; `422 validacao` também em `modelo`, `situacao` e
  `limite`.
- **Serviço do ERP a reaproveitar**: a seleção e a convenção de pastas de `buildAccountingPackage`
  (`src/domain/fiscal/export.ts:166-198`; pastas em `:190-192`), sem o que grava (`saveFile` `:313`, auditoria do pacote
  `:314`, entrega ao escritório `:316-322`) e sem relatórios CSV, entradas, SPED e Sintegra (`:199-281`). Paginado e em
  JSON porque `serviceRoute` só responde JSON (`http.ts:85-90`) e cada rota tem 60 s (`maxDuration`,
  `.../torre/financeiro/route.ts:5`; contrato v1 `:679`). O Interos monta o ZIP com pasta por cliente, nomes seguros e o
  relatório de indisponíveis a partir de `motivoAusencia`. Notas de entrada (NF-e de fornecedor e CT-e) ficam fora: o
  pacote as busca em `entriesBook` (`src/domain/fiscal/entries.ts:340`; `export.ts:208-230`), só com o recurso
  `livroEntradas` (`:210`). Alternativa descartada, a confirmar: expor os ZIP já gerados (`packageHistory`,
  `export.ts:421-425`); exigiria resposta binária, só existe quando o cliente gerou o pacote (a rotina mensal nasce
  desligada, `:392`) e os CSV trazem CPF/CNPJ (`:167`, `:201-207`).
- **Tela do portal que depende dela**: Download XMLs ("Baixar ZIP" por mês, ZIP com pasta por cliente, especificação
  `:276-278`; carteira inteira = uma varredura por empresa da carteira).

### P5 — `POST /api/interos/v1/empresas/{idEmpresa}/usuarios/recuperar-senha` [PROPOSTA]

- **Escopo** `provisionamento:escrita` · **operação** `empresas.recuperar_senha` · **parâmetros** corpo `{ idUsuario }`
  ou `{ email }`; cabeçalhos `Idempotency-Key` (obrigatório, `http.ts:160-161`) e `X-Interos-Actor` (pseudônimo, 2.8) ·
  **sem paginação**.
- **Data de referência**: instantes em UTC. Link de uso único com validade de 24 h (`ADMIN_RECOVERY_HOURS`,
  `src/domain/users.ts:110`); gerar outro invalida o anterior; a senha atual vale até a pessoa definir a nova, e então as
  sessões anteriores caem (`completeRecovery`, `src/lib/auth/provider.ts:86-92`).
- **Resposta** `200`: `empresa` (objeto do §8.0 do contrato v1); `recuperacao { idUsuario id, entregue L, canal S,
  detalhe S, expiraEm I }`. O link nunca volta na resposta: só o e-mail do ERP o entrega. Sem canal de e-mail
  (`entregue: false`), a pessoa usa "Esqueci minha senha" na tela do ERP (`src/app/(auth)/recuperar-senha/page.tsx`;
  `requestRecovery`, `provider.ts:73-84`). Repetição com a mesma chave devolve a resposta original sem gerar outro link.
- **Erros**: os do §5 do contrato v1; `404 nao_encontrado` (pessoa fora da empresa, ou administrador da plataforma, como
  em `provisioning.ts:585`); `422 regra_de_negocio` (convite pendente: usar `convites/reenviar`; pessoa não ativa);
  `409 conflito` (pessoa com acesso a outra empresa: a senha vale em todas); `423 empresa_suspensa`,
  `423 empresa_inativa` (`assertOperable`, `provisioning.ts:592-595`).
- **Serviço do ERP a reaproveitar**: o mecanismo de `adminStartRecovery(ctx, id, origin)`
  (`src/domain/users.ts:1025-1059`: `resetTokenHash`, `resetExpiresAt`, link `/redefinir-senha`, e-mail e auditoria),
  com o autor de serviço `serviceCtx`
  (`provisioning.ts:52-59`) e a busca do alvo de `resendTenantInvite` (`:583-586`). Atenção: `serviceCtx` tem
  `isAdmin: true` (`:57`), e com isso `assertManagesWholeUser` e `assertCanTakeOver` não barram nada
  (`users.ts:295`, `:313`). A rota precisa recusar ela mesma a pessoa com acesso a outra empresa. Troca de senha por
  valor fica fora: "Senha nunca passa pelo Interos" (`docs/regras-assumidas.md:1166`; contrato v1 `:282`).
- **Tela do portal que depende dela**: Configurar senha (administrador do cliente que já ativou o acesso e esqueceu a
  senha). Necessidade baixa: sem a rota, o portal aponta para `/recuperar-senha` do ERP, o destino oficial que a
  especificação pede na falta do contrato (`:279-282`).

### P6 — `POST /api/interos/v1/empresas/{idEmpresa}/acessos-delegados` (sessão delegada) [PROPOSTA]

Sessão curta, auditada, sem credencial do cliente e, nesta versão, só de leitura. Pode não ser aceita pelo ERP: a
documentação dele registra "Não criar: portal do contador separado" (`docs/evolucao/05-nao-duplicar.md:89`) e "Portal
do contador é um só", apontando para `/contabil` (`docs/MODULE_CATALOG/catalogo-v2.md:997`).

- **Escopo** `provisionamento:acesso` (novo, na família `provisionamento`, só em credencial com `assinatura`) ·
  **operação** `empresas.acesso_delegado` · **parâmetros** corpo `{ ator { id S, idEscritorio S }, motivo S, modo E
  (somente_leitura), duracaoMinutos N (5 a 60; padrão 30) }`, com `id` e `idEscritorio` pseudônimos do Interos (o mesmo
  `ator.id` vai em `X-Interos-Actor`); cabeçalhos `Idempotency-Key`, `X-Interos-Signature` e `X-Interos-Actor` · **sem
  paginação**.
- **Data de referência**: instantes em UTC. O link de entrada vale uma vez e por 60 s. A sessão dura `duracaoMinutos`,
  não se renova e cai antes com `encerrar`, com a suspensão da empresa ou com o vínculo revogado no Interos (que chama
  `encerrar`).
- **Resposta** `201`: `acesso { idAcesso id, modo E (somente_leitura), criadoEm I, expiraEm I, linkExpiraEm I, link S?,
  linkRedigido L }`; `empresa` (§8.0). Este `link` é o único que o Interos entrega ao navegador do contador: o portal
  redireciona na hora, sem exibir nem gravar. Na repetição pela mesma chave, `link: null` e `linkRedigido: true`, como no
  convite (`src/app/api/interos/v1/_lib.ts:13-19`). Rotas irmãs: `POST .../acessos-delegados/{idAcesso}/encerrar` →
  `200 { acesso }`; `GET .../acessos-delegados` (paginada por cursor, `limite` 1 a 100, padrão 50, como o §4.6 do contrato
  v1) → `itens [ { idAcesso id, ator { id S, idEscritorio S }, modo E, criadoEm I, expiraEm I, encerradoEm I?,
  motivoEncerramento E? (pedido, expirado, empresa_suspensa, revogado) } ]`, para a auditoria dos dois lados.
- **Erros**: os do §5 do contrato v1; `401 assinatura_obrigatoria`, `401 assinatura_invalida`; `403 sem_permissao`
  (credencial sem `provisionamento:acesso`); `423 empresa_suspensa` (modo bloqueio), `423 empresa_inativa`;
  `422 validacao` em `ator`, `motivo`, `modo` e `duracaoMinutos`. Cliente bloqueado no contrato do Interos (teste vencido
  sem plano) é recusado pelo Interos antes de chamar.
- **Serviço do ERP a reaproveitar**: sessão por segredo com hash na coleção `sessions` (`src/lib/auth/provider.ts:50-66`)
  e montagem da sessão (`getSession`, `src/lib/server/session.ts:34-75`); Store somente leitura restrito à empresa
  (`readOnly(scopeStore(unscoped(store), companyId))`, `src/domain/accounting/link.ts:150`; `readOnly`,
  `src/lib/db/read-only.ts:68`); empresa em somente leitura (`companyReadOnly`, `src/domain/tenancy/status.ts:34-37`);
  encerramento de sessões por empresa (`revokeSessionsOfCompany`, `status.ts:55`, usado em `provisioning.ts:672`);
  auditoria com autor de serviço (`serviceCtx`, `provisioning.ts:52-59`); ator por cabeçalho
  (`v2/companies/[companyId]/license/route.ts:28`). Não existe e teria de ser criado: o token de entrada de uso único, a
  página que troca o token por sessão e a identidade da sessão delegada. Toda sessão do ERP nasce de um usuário ativo da
  coleção `users`, com perfil na empresa (`session.ts:40-58`); busca por `impersonat`, `autoLogin`, `magic link`,
  `actingAs` e `SSO` em `src/`: nada. O único contexto "delegado" do ERP só cria convite na rede de certificação
  (`delegatedCtx`, `src/domain/network/nodes.ts:63-68`). Nenhuma senha do cliente ou do contador passa pelo Interos nem
  fica guardada.
- **Tela do portal que depende dela**: Acessar como cliente (sessão delegada curta e auditável, com ator, cliente,
  início e fim, contexto visível e volta ao portal; especificação `:268-271`). Emissão de nota, certificado e dados
  fiscais do cliente, que o mock oferece na área delegada, ficam fora desta versão.
  Alternativa sem rota nova, se o ERP recusar: o contador entra no ERP com usuário próprio de um escritório que é empresa
  do ERP e lê o cliente vinculado pelo código de 30 dias em `/contabil/clientes/{id}`, só fiscal e só consulta
  (`src/domain/accounting/link.ts:141-151`); o portal só leva até lá, sem login automático. [DÚVIDA] A empresa cliente
  deve ver, na auditoria dela no ERP, o nome do escritório que acessou?

### P7 — campo `term` em `GET /api/interos/v2/companies/{companyId}/license` ("Em teste" e validade) [PROPOSTA]

- **Escopo** `erp.license.read` · **operação** leitura de licença (existente) · **parâmetros** nenhum · **sem
  paginação**. Não é rota nova: campo novo numa resposta existente, mudança compatível.
- **Data de referência**: instante da consulta, depois de aplicadas as transições vencidas (`applyDueTransitions`,
  `.../license/route.ts:12`).
- **Resposta** (acréscimo em `data`, em inglês como o resto da v2): `term { commercialStatus E, companyState E (active,
  inactive, trial, activation_scheduled, suspension_scheduled, suspended, expired, read_only), companyNotice S?,
  activationAt I?, validUntil I?, trialUntil I?, graceUntil I?, nextTransitionAt I? }`. `companyState` é o estado efetivo
  depois de teste, carência e vigência.
- **Erros**: os da v2 (4.3).
- **Serviço do ERP a reaproveitar**: `companyCap(snapshot, now)` (`src/domain/licensing/effective.ts:187-200`) sobre
  `lic.snapshot`, dentro de `licenseStatus` (`src/domain/licensing/license.ts:442-456`); estados em `ITEM_STATES`
  (`effective.ts:16`); carência de 7 dias em `LICENSE_POLICY` (`:14`); o retrato já guarda `activationAt`, `validUntil` e
  `trial.until` (`:27-29`).
- **Tela do portal que depende dela**: Meus Clientes (selo "Em teste", fim do teste, carência em curso; especificação
  `:256-258`) e o aviso de bloqueio em Acessar como cliente. Necessidade baixa: a fonte de teste e vigência é o Interos (contrato v2 `:43`); o
  campo só mostra o que o ERP está de fato aplicando.

### P8 — `GET /api/interos/v1/empresas/{idEmpresa}/torre/financeiro/dre` (DRE por conta e por mês) [PROPOSTA]

- **Escopo** `torre:resumo` · **operação** `torre.financeiro.dre` · **parâmetros** `de`, `ate`, `idUnidade`, `detalhe`,
  `porMes` · **sem paginação** (até 14 meses, pelo limite de 400 dias).
- **Data de referência**: data de competência dos itens (`competenceItems`, `src/domain/finance-reports.ts:115`); CMV
  pela data de cada venda e devolução (`:142-155`); rede de certificação pela data de cada venda paga (`:157-170`). Fuso
  do ERP.
- **Resposta**: `meta`; `meses [ { mes S (AAAA-MM), rotulo S } ]?`; `grupos [ { grupo E, rotulo S, valorCentavos C,
  meses [ { mes S, valorCentavos C } ]?, contas [ { idCategoria id?, rotulo S, valorCentavos C, meses [ ... ]? } ]? } ]`;
  `subtotais { receitaLiquida, lucroBruto, resultadoOperacional, resultado: { rotulo S, valorCentavos C, meses [ ... ]? }
  }`; `foraDoResultado [ ...como grupos ]`; `conferenciaDiferencaCentavos C`; `itensSemClassificacao N`. Valores de
  `grupo`: os 11 da ficha de `financeiro` (`torre-indicadores.md:1119-1121`); fora do resultado: compras_mercadorias,
  investimentos, adiantamentos_rede e financiamentos (ERP PR #39, 17/12/2026: os empréstimos passam a esse grupo; os
  juros vão para despesas_financeiras). `contas` só com `detalhe=contas` (`idCategoria` `null` nas linhas calculadas:
  devoluções de vendas, custo das vendas e das devoluções, rede); `meses` só com `porMes=1`. Valores com sinal e
  rótulos com "(−)" e "(+)" (2.5).
- **Erros**: os de 5.0; `409 modulo_nao_contratado` sem `financeiro`; `422 validacao` também em `detalhe` e `porMes`.
- **Serviço do ERP a reaproveitar**: `computeDre(ctx, { from, to, branchIds })`
  (`src/domain/finance-reports.ts:113-206`), que já calcula `sections[].lines[]` com `categoryId`, `months` e `total`
  (`:43-57`, `:66-76`); meses por
  `monthsBetween` (`:98-102`); ordem e posição dos subtotais em `dreRows` (`:209-224`); tradução atual, só por grupo, em
  `financeDetail` (`src/domain/tower/operations.ts:276-291`). Nome de categoria é cadastro da própria empresa, permitido
  pela §12.7 (contrato v1 `:644-645`).
- **Tela do portal que depende dela**: DRE dos Clientes (conta, valor, AV %; por cliente e consolidado; especificação
  `:298-303`). Consolidado somado no Interos. [PROPOSTA] AV % calculado no Interos sobre `receitaLiquida`, com "não se aplica" para base zero ou
  negativa; [DÚVIDA] base e regime: o DRE do ERP é gerencial por competência e difere da receita comercial e do
  faturamento fiscal por definição (contrato v1 `:617-623`).

### P9 — campo `exigirConvite` em `POST /api/interos/v1/empresas` e `POST .../administradores` [PROPOSTA]

- **Escopo** `provisionamento:escrita` · **operações** `empresas.criar` e `empresas.administrador` (existentes) ·
  **parâmetros** campo opcional novo no corpo, `exigirConvite L` (padrão `false`, o comportamento de hoje);
  `Idempotency-Key` como hoje · **sem paginação**. Mudança compatível (contrato v1 `:719-723`).
- **Data de referência**: não se aplica.
- **Resposta**: a de hoje. Com `exigirConvite: true`, o administrador é sempre usuário novo com convite; e-mail que já
  tem acesso ao ERP é recusado antes de gravar qualquer coisa.
- **Erros**: os de hoje (§8.2 e §8.8 do contrato v1) mais `409 email_ja_cadastrado` (código novo). A conferência
  acontece na validação, antes da etapa `empresa` (`provisioning.ts:450-468`), para a recusa não deixar empresa criada;
  hoje `email_reservado` e `usuario_bloqueado` só aparecem na etapa `administrador`, depois de empresa, unidade e módulos
  gravados (seção 7).
- **Serviço do ERP a reaproveitar**: a busca do e-mail de `ensureTenantAdmin` (`findOne(base, "users", [["eq", "email",
  email]])`, `provisioning.ts:349`), antecipada para a validação de `provisionTenant` (`:450-468`) e de
  `inviteTenantAdmin` (`:564-573`).
- **Tela do portal que depende dela**: Meus Clientes (cadastro, especificação `:254-256`). Sem a ficha, vale só a
  barreira do Interos (2.10).

## 6. Lacunas que não são rota

1. **Limite de módulos por contrato e por delegação.** O retrato v2 tem itens, estados, vigência, teste, filiais e
   limites de usuários, dispositivos, filiais e documentos fiscais (`src/domain/licensing/effective.ts:22-54`; contrato
   v2 `:227-234`), mas não tem teto por contrato comercial nem por delegação ao escritório. O ERP só recusa o que não é
   vendável, do tipo da empresa ou com dependência faltando (`rejectedItems`, contrato v2 `:177`). A tela Módulos filtra
   no Interos (unidades vendáveis do tipo da empresa ∩ contrato do cliente ∩ delegação autorizada ao escritório) e só
   então monta o retrato completo. A aprovação de desligamento do fluxo atual avisa usuários internos com link interno
   (`Interos:src/server/erp/changes.ts:445-454`, `:467-477`): o portal precisa de regra própria.
2. **Vínculo escritório ↔ empresa do ERP não exposto por API.** Existe no ERP (`accounting_clients` e
   `company_relations`; `src/domain/accounting/link.ts:36-126`; `src/domain/tenancy/relations.ts:17-24`), com aceite das
   duas partes por código de 10 caracteres e 30 dias (`link.ts:24`, `:36-48`, `:64-95`). Nenhuma rota de `/api/interos/**` lê ou cria esse
   vínculo, e `relationsOf` não tem chamador (`relations.ts:84-92`). O vínculo do ERP só autoriza `fiscal.leitura` e
   `pacote.entrega` (`link.ts:90`), sem financeiro; uma empresa só tem um escritório ativo (`:76-77`) e só PJ se vincula
   (`:40`). O Interos mantém vínculo próprio, com categorias e aceite (decisão 3; especificação `:134`, `:353-354`).
   Rota de leitura sobre `relationsOf` fica como [PROPOSTA] sem ficha, a pedir só se a decisão 3 adotar o vínculo do ERP.
3. **Situação "Em teste" e validade da empresa.** `empresa.situacao` só tem `ativa`, `inativa` e `suspensa`
   (`src/domain/tenancy/status.ts:16-26`). Teste e vigência são da licença v2 (`commercialStatus`, `trial.until`,
   `validUntil`; `effective.ts:26-29`), com 7 dias de carência e suspensão local depois (`:14`, `:164-168`, `:187-200`), e
   o `GET` da licença não devolve as datas (`license.ts:449-455`). A fonte é o Interos ("o que a empresa contratou: ...
   vigência, teste, estado comercial", contrato v2 `:43`). "Em teste", "Ativo" e "Bloqueado" saem do contrato e da
   cobrança do Interos; P7 só mostra o que o ERP aplica. Como a Torre continua respondendo (2.7), o bloqueio por teste
   vencido também barra no Interos as leituras e a sessão delegada.
4. **Emissão fiscal ainda não vendável.** Emissão de NF-e, NFC-e e NFS-e (`04.01`, `04.02`, `04.03`) está com
   `sellable: false` (`src/lib/modules/units-v2.generated.ts:102-107`, `:116-121`, `:130-135`): só depois da
   homologação, e quem já tem mantém (contrato v2 `:12`). NF-e e NFC-e são só do tipo varejo (`companyKinds` nos mesmos trechos). Os
   pacotes do Interos já deixam a emissão de fora (`Interos:src/domain/erp/packages.ts:6-8`). Empresa nova criada pelo
   portal não emite até lá: Notas dos Clientes e Download XMLs ficam vazios por falta de emissão, não de rota. A tela
   diz "emissão não liberada para este cliente", não "nenhuma nota".
5. **O Notas só existe para quem é cliente do ERP.** A API só responde por empresas do ERP ligadas ao Interos
   (`docs/interos/credenciais.md:80`; `provisioning.ts:152-156`). Cliente do contador que não usa o ERP não tem nota,
   lançamento nem DRE por esta API (decisão 9).
6. **Cadastro de Meus Clientes.** O mock cadastra nome, e-mail de login e senha provisória (especificação `:254-256`). O
   ERP exige CNPJ válido e sem outra empresa (`provisioning.ts:458`, `:475-477`) e ao menos um módulo (`:465`), e cria o
   administrador por convite, sem senha (`docs/regras-assumidas.md:1166`). O formulário do portal ganha CNPJ e perde a
   senha provisória; criar no ERP exige o cliente no Interos (`Interos:src/server/erp/provisioning.ts:96-103`).
7. **PDF da nota.** O mock tem "PDF" por nota. O ERP só guarda a URL do PDF do provedor (`danfeUrl`, `schema.ts:889`,
   gravada em `src/domain/fiscal/service.ts:1360`) e imprime o documento auxiliar pelo navegador
   (`src/app/(app)/fiscal/_components/print-page.tsx:32`). Sem ficha. [DÚVIDA] Mostrar só o XML ou pedir o link do
   provedor na P2? [NÃO CONFERIDO] se esse link abre sem autenticação.
8. **Notas de entrada.** `fiscal_documents` só tem documentos emitidos pela empresa (`schema.ts:834`); entradas ficam em
   `receipts` e o pacote as inclui por `entriesBook` (P4). [DÚVIDA] Entram no Download XMLs? Se sim, parâmetro novo na
   P4.
9. **Financeiro do Escritório.** Sem API: no ERP é o módulo financeiro genérico na empresa do escritório, com
   "parametrização enxuta" (`docs/matriz-gestao-contabil.md:39`) e sem cobrança recorrente
   (`docs/MODULE_CATALOG/catalogo-v2.md:531`). Fica fora da porta até o dono decidir entre financeiro próprio do portal e
   o do ERP (especificação `:345`).
10. **Desfazer cliente criado pelo portal.** Não há rota para desvincular ou trocar a conta de uma empresa (procedimento
    assistido pelo suporte) nem aviso de provisionamento do ERP para o Interos (contrato v1 `:817-818`). Excluir o
    cliente no portal desfaz o vínculo no Interos; no ERP, no máximo suspende pela cobrança.
11. **LGPD e categoria de dado.** O consentimento do cliente ao escritório no ERP cobre só `fiscal.leitura` e
    `pacote.entrega` (`link.ts:90`); a Torre entrega financeiro e DRE ao Interos sem olhar vínculo nenhum
    (`handlers.ts:91-94`). XML (P3, P4) e `descricao` de lançamento (P1) levam dado de terceiros que a Torre hoje não
    entrega (contrato v1 `:642-646`). [DÚVIDA] Base legal e aceite: o vínculo do Interos, o do ERP ou os dois
    (decisões 3 e 9)?
12. **Homologação.** A credencial de licenças da homologação é restrita a uma lista, e empresa nova só entra nela com
    nova publicação do ERP: a primeira licença de uma empresa criada pelo portal falha com `403 company_not_allowed`
    (`docs/interos/credenciais.md:88-91`). [DÚVIDA] Como testar "criar empresa" de ponta a ponta? E há data para as
    credenciais de produção e para a validação do catálogo `2.0.0-proposta`?
13. **Configurar senha do mock.** A tela do mock troca a senha do contador no Notas e guarda essa senha para o "login
    automático do Suite" (`Interos:docs/portal-contador/evidencias/contador-notas-config-senha--padrao.jpg`). Não se
    faz isso:
    senha nunca passa pelo Interos (`docs/regras-assumidas.md:1166`). O login automático vira a sessão delegada (P6, sem
    senha); a senha do administrador do cliente segue convite (existe) ou recuperação (P5 ou `/recuperar-senha` do ERP);
    contador com usuário próprio no ERP troca a senha no próprio ERP.

## 7. Divergências entre documento e código do ERP (para a equipe do ERP)

Achadas no levantamento da API e na conferência deste documento, todas reabertas no código. Nenhuma impede o
adaptador; o Interos segue o código.

| # | O documento diz | O código faz | Evidência |
| --- | --- | --- | --- |
| 1 | `meta` da Torre sem `modulosContratados` | toda resposta da Torre traz `meta.modulosContratados` | `docs/interos/torre-indicadores.md:81-96`, `:981-982`; contrato v1 `:570` × `src/domain/tower/common.ts:45-46`, `:236`; `docs/interos/exemplos/torre-09-financeiro.json:30` |
| 2 | "A Torre não cria códigos de erro novos"; a tabela de erros da Torre não tem `409` | `409 modulo_nao_contratado` quando a empresa não contratou o módulo da rota (o contrato v1 §5 já lista) | `torre-indicadores.md:115-123`, `:1002-1007` × `common.ts:214-215`; contrato v1 `:197` |
| 3 | Tabela de erros do contrato v1 §5 | o código lança também `409 empresa_ja_vinculada` e `503 assinatura_nao_configurada`, ausentes de todo `docs/` | contrato v1 `:179-207` × `src/domain/tenancy/provisioning.ts:636`; `src/lib/service/http.ts:176` |
| 4 | "Cursores são opacos" | o cursor de `GET /api/interos/v1/empresas` é o `idEmpresa` em claro; `limite` inválido nunca dá erro (vira 50, 1 ou 100) | contrato v1 `:165` × `provisioning.ts:707`, `:713-717` |
| 5 | Convite "de administrador" (§7.3); mensagem "administrador convidado"; rota "para um administrador ainda não ativado" | `convites/reenviar` aceita qualquer usuário convidado da empresa e só exclui o administrador da plataforma | contrato v1 `:279-285`; `provisioning.ts:575`, `:580`; `src/app/api/interos/v1/empresas/[idEmpresa]/convites/reenviar/route.ts:8` × `provisioning.ts:584-586` |
| 6 | `contingencia` e `inutilizado` são valores de `situacao` fiscal | nenhum documento fica em `contingency` (a NFC-e em contingência é `queued` com `contingency: true`; a lista de situações do documento tem 11 valores, sem ela); inutilização tem `originType: "disable"`, que `periodDocuments` exclui, então `inutilizado` nunca sai em `porSituacao` | `torre-indicadores.md:402-403`, `:1134-1135`; `common.ts:294-295` × `src/domain/fiscal/service.ts:29-41`, `:1733`, `:1915`; `src/domain/fiscal/reports.ts:52` |
| 7 | Telemetria v2 traz "vendas e pedidos on-line (quantidade e valor total)" | `usage` devolve só contagens | contrato v2 `:243` × `src/domain/licensing/usage.ts:36-38` |
| 8 | Segredo com 43 caracteres base64url | o ERP aceita de 32 a 256 caracteres (o gerador emite 43) | contrato v1 `:79`; `docs/interos/credenciais.md:22` × `src/lib/service/credentials.ts:122`, `:152` |
| 9 | Torre: 240 consultas por minuto "por credencial" | a contagem é por credencial e por instância (o contrato v1 §14 diz; a Torre não) | `torre-indicadores.md:53-54` × `http.ts:65-78`; contrato v1 `:682-683` |
| 10 | §4.2: datas de referência da Torre "no fuso da empresa" | fuso único da instalação (`APP_TIMEZONE`), como o próprio §12.2 diz | contrato v1 `:124` × `:566`; `common.ts:232`; `src/lib/dates.ts:7` |
| 11 | §1: "Duas credenciais, sem mistura" | são três famílias: provisionamento, Torre e licenças | contrato v1 `:55-56` × `credentials.ts:29-33`; `credenciais.md:14-18` |
| 12 | §8.2: e-mail reservado ou bloqueado, "nada é gravado" | em `POST /api/interos/v1/empresas` a etapa `administrador` recusa o e-mail depois de empresa, unidade inicial e módulos gravados; a implantação fica `falhou` e a recusa vale para a chave | contrato v1 `:375-376` × `provisioning.ts:349-353`, `:490-516`, `:283`; `http.ts:203-207` |

Outros achados para a equipe do ERP (não são divergência de documento):

- Não achei teste do ERP para `email_reservado`, `usuario_bloqueado` nem para o vínculo direto de e-mail que já tem
  acesso (busca em `tests/`): o caminho da regra 2.10 não está coberto.
- `linkedSnapshot` filtra e agrupa documentos fiscais por `issueDate` (`src/domain/accounting/link.ts:172`, `:182`), mas
  `fiscal_documents` só tem `issuedAt` (`src/lib/db/schema.ts:886-896`). [NÃO CONFERIDO] o efeito, porque nada foi
  executado: a grade por mês da ficha do cliente contábil pode vir vazia ou cair em `createdAt`.
