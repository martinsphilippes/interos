# Central de Produtos, Módulos e Licenciamento — ERP Intercert

Documento da integração do INTEROS com o ERP Intercert: auditoria, arquitetura, decisões, o que já está pronto (aba
**Módulos ERP** da ficha do cliente), homologação ponta a ponta, ativação gradual e o plano das próximas fases da
Central de Produtos. Resumo técnico também em `docs/arquitetura.md` › "Integração com o ERP Intercert".

---

## 1. Problema

Hoje, ligar ou desligar um módulo do ERP para um cliente é feito à mão, no próprio ERP, sem ligação com o contrato do
INTEROS. Consequências: cliente usando o que não contratou (receita perdida), cliente pagando pelo que não usa
(cancelamento), desligamentos que quebram operação em andamento (caixa aberto, nota pendente) e nenhum histórico de quem
mudou o quê.

## 2. Objetivo desta fase

Gerir os módulos do ERP **por empresa, a partir do INTEROS**, com revisão do impacto antes de enviar, aprovação para o
que é arriscado, envio seguro (sem duplicar, sem desligar nada por omissão) e auditoria completa — e preparar a base
(catálogo, vínculo, estados, eventos) para a Central de Produtos completa (fases seguintes, item 14).

---

## 3. Auditoria (fases 1 e 2)

**INTEROS:** não tinha nenhuma integração com o ERP; produtos e contratos existem, mas sem ligação com módulos.

**ERP Intercert** (repositório `Intercerterp`, somente leitura para nós). A integração está em **duas branches
divergentes**, que precisam ser unificadas pelo time do ERP:

| Branch | O que tem | Contrato |
| --- | --- | --- |
| `claude/eager-tesla-oark2w` | Provisionamento (criar/vincular empresa, convite) e Torre de Controle | `/api/interos/v1/empresas…`, em português, `Bearer <id>.<segredo>` |
| `claude/intercert-erp-modularization-8wzm4r` | Módulos v1 e Licenças v2 (catálogo, licença, simulação, histórico, uso) | `/api/interos/v1/companies…` e `/api/interos/v2…`, em inglês, `Bearer <token>` + HMAC |

A `master` do ERP não tem API para o INTEROS. Um merge de teste das duas branches deu **11 arquivos em conflito**.

> **Atualização (27/11/2026):** as duas branches foram unificadas e estão na `master` do ERP (PR #8 do repositório do
> ERP): as APIs ficam num endereço só e as três credenciais usam `Bearer <id>.<segredo>`, com escopos de uma família
> cada. O que ainda falta do lado do ERP está na seção 14.

**Riscos encontrados no ERP (para o time do ERP decidir):**

1. As duas branches usam o mesmo prefixo `/api/interos/v1` com contratos diferentes (rotas e envelopes em conflito).
2. Três vocabulários de módulo convivem: módulos amplos do provisionamento (`vendas`, `fiscal`…), chaves v1
   (`vendas.pdv`…) e códigos do catálogo v2 (`07.01`…).
3. A API v1 de módulos ignora a restrição `companyIds` da credencial (segurança: uma credencial restrita enxerga outras
   empresas).
4. `POST /empresas` com chave de idempotência nova reaplica a criação inteira.
5. A Torre de Controle devolve dados de módulos não contratados (o INTEROS cruza com o contrato antes de mostrar).
6. O catálogo v2 ainda está marcado como "proposta" (aguarda validação do titular).
7. Testes, agendamentos e encerramentos só são aplicados pela rotina diária do ERP (até 24 h depois da data).
8. Empresas suspensas mantêm ligadas unidades não vendáveis.
9. `upsell-requests` expõe o nome completo de quem pediu (dado pessoal enviado ao INTEROS).
10. Um evento usado por uma requisição inválida fica preso àquele corpo (reenvio corrigido → 409); um número de versão
    recusado nunca mais é aceito. O INTEROS já gera evento e versão novos por lote.

---

## 4. Responsabilidades

| Assunto | Quem é dono |
| --- | --- |
| O que a empresa **contratou** (licença desejada, versão, motivo, aprovação) | INTEROS |
| O que está **ligado de fato**, configuração da empresa, pendências operacionais | ERP |
| Catálogo técnico de módulos (códigos, dependências, situação técnica) | ERP (o INTEROS importa por versão) |
| Preço, pacote comercial, proposta, contrato e cobrança | INTEROS (fases seguintes) |
| Permissões dos funcionários do cliente dentro do ERP | ERP (o INTEROS não mexe) |

---

## 5. Arquitetura e decisões

### 5.1 Fluxo de uma alteração

```
preparar (seleção na tela, guardada na sessão)
  → revisar no servidor: plano completo (dependências + cascata) + simulação do ERP + se exige aprovação
  → confirmar (motivo obrigatório)  ── exige aprovação e a pessoa não pode aprovar → "aguardando aprovação"
  → envio assinado do retrato completo (PUT v2, versão nova, evento = id da alteração)
  → resposta do ERP: aplicada | recusada | conflito | falhou (nova tentativa com a MESMA chave)
  → reconciliação pelo histórico do ERP quando a resposta se perde
```

### 5.2 Decisões

- **Um caminho de escrita só:** o retrato completo da licença (`PUT /api/interos/v2/companies/{id}/license`), sempre
  com códigos de unidade explícitos (nunca o código do módulo inteiro, que ligaria unidades futuras sozinho).
- **Versão monotônica emitida pelo INTEROS:** `max(versão emitida, versão aplicada no ERP) + 1` a cada lote.
- **Idempotência:** o id da alteração é o `X-Interos-Event-Id`; toda nova tentativa reenvia **o mesmo corpo com a mesma
  chave**; o ERP devolve a resposta original em vez de aplicar de novo.
- **Concorrência:** uma alteração aberta por empresa; a confirmação confere, em transação, que a versão que a pessoa
  revisou ainda é a atual ("outra pessoa alterou… o estado foi recarregado"; a seleção pendente é mantida).
- **Aprovação:** exigida para desligamento com pendência, obrigação ou cascata, para suspensão e somente leitura e para
  passar a aplicar o contrato no ERP. Quem pediu não aprova o próprio pedido; quem tem a permissão de aprovar e pede
  envia direto (registrado como aprovado por ele). Aprovadores recebem notificação com link para a aba. Mudar só a
  exibição do que está desligado (seção 18) nunca pede aprovação (decisão de 27/11).
- **Travas de segurança:** a primeira licença parte do que a empresa usa hoje no ERP e **não sai sem essa leitura**
  (sem ela desligaria tudo que não estivesse na lista); **desligamento não sai sem a simulação** do ERP (ela mostra o
  que está em andamento); empresa de demonstração do ERP não pode ser vinculada em produção.
- **Novas tentativas:** só para falhas temporárias (rede, tempo esgotado, ERP indisponível, empresa ocupada
  `license_busy`), em 1, 5, 15, 60, 360 e 720 minutos (no máximo 8), pela rotina de 5 minutos. Credencial recusada não
  é repetida sozinha: a pessoa corrige e usa "Tentar de novo" (ou Administração › Integrações › "Reenviar pendentes").
- **Catálogo por versão:** importado e guardado com a diferença para a versão anterior; conferido a cada 6 horas;
  itens novos (ex.: módulo 51) aparecem sozinhos na aba e avisam quem administra a integração.
- **Estados independentes** por unidade: comercial (INTEROS), operacional (ERP: ativo, em encerramento, consulta
  histórica, inativo, aguardando configuração) e sincronização (sincronizado, processando, aguardando aprovação, falha,
  divergente). O rótulo principal mostra o mais importante para agir.
- **Datas do contrato já alcançadas (12/12/2026):** o ERP aplica sozinho, no instante devido, o desligamento e a
  ativação agendados e o fim do teste (na primeira leitura da empresa ou, no mais tardar, na rotina diária dele, às
  05:47 de Brasília), sem retrato novo. A aba compara com o que o contrato manda **agora**: desligamento agendado
  vencido e desligado no ERP = "Desativado"; ativação vencida e ligada = "Ativo"; teste vencido fica com o ERP
  ("Em teste" com o aviso da carência, depois "Desativado" com "Teste encerrado sem contratação."), sem divergência.
  Desligado no contrato com o ERP encerrando (pendências, até 15 dias) é "Em encerramento", não divergência. Continua
  divergente o que o ERP não aplicou: ligado depois do desligamento vencido, desligado antes do fim do teste ou depois
  da ativação vencida. Na homologação do ERP a rotina diária não roda (prévia da Vercel): vale só a primeira leitura.
- **Leitura do ERP em sequência (12/12/2026):** a aba, a revisão, a aprovação e a Torre leem a licença v2 e, depois
  dela, os módulos v1 (`readErpState`). Cada leitura aplica no ERP o que venceu, sob uma trava por empresa, e quem
  encontra a trava ocupada segue com o estado gravado. Em paralelo, a primeira leitura depois do instante voltaria com
  metade do estado anterior (divergência falsa ou aviso faltando até recarregar). Licença sem resposta (tempo esgotado
  ou rede): os módulos não são tentados, e a tela não espera o dobro. Teste: `tests/erp/read-erp-state.test.ts` (3).
- **Ambientes separados** (`homologacao` / `producao`): vínculos, catálogo e histórico nunca se misturam; a rotina só
  reenvia alterações do ambiente configurado.
- **Integração inerte sem variáveis de ambiente:** nada é lido nem enviado; a aba explica o que falta.

### 5.3 Onde está no código

| Camada | Arquivos |
| --- | --- |
| Domínio puro | `src/domain/erp/catalog.ts` (catálogo, papéis, dependências), `license.ts` (plano e retrato), `status.ts` (estados), `tower.ts` (blocos da Torre), `packages.ts` (pacotes de partida), `types.ts` |
| Servidor | `src/server/erp/config.ts`, `http.ts` (cliente HTTP, envelopes, repetição), `signature.ts` (HMAC), `errors.ts`, `api-licencas.ts`, `api-provisionamento.ts`, `api-torre.ts`, `catalog-store.ts`, `links.ts`, `changes.ts` (revisão, envio, aprovação, cancelamento, reconciliação, rotina), `provisioning.ts`, `company-view.ts`, `tower-view.ts`, `admin-view.ts`, `sweep.ts`, `actions.ts`, `inbound.ts` (avisos do ERP, seção 17) |
| Interface | `src/components/erp/*` (aba, árvore, revisão, detalhe do item, alteração em andamento, histórico, Torre, vínculo, criação da empresa, painel de Integrações) |
| Rotina | passo "ERP Intercert" do agendador de 5 minutos (`/api/cron/central`) |
| Webhook | `src/app/api/webhooks/erp/route.ts` (avisos do ERP na hora, seção 17) |
| Banco | `supabase/migrations/20261126000000_erp_intercert.sql`, `20261127000000_erp_eventos.sql` |

---

## 6. O que a aba Módulos ERP entrega (pedido "Tela de gestão de módulos ERP por empresa")

| Pedido | Como ficou |
| --- | --- |
| 1. Aba na ficha da empresa | Aba **Módulos ERP**; cabeçalho fixo com nome da empresa no ERP e ID ERP (copiar), modo de controle, versão da licença; catálogo por família com busca, filtro por estado (12 filtros) e seções recolhíveis; cada linha com nome, descrição, estado e chave liga/desliga quando aplicável; detalhe do item com dependências, configuração pendente e uso sob demanda; recursos da plataforma marcados como obrigatórios |
| 2. Mesmos módulos no provisionamento | Assistente "Criar empresa no ERP": dados da empresa → módulos a partir de um pacote (personalização desta empresa mostrada) → administrador e convite → revisão do conjunto final (com dependências) → resultado |
| 3. Revisão e confirmação | Várias alterações preparadas e revisadas juntas; dependências incluídas e cascata mostradas com confirmação; simulação do ERP com pendências, obrigações, integrações afetadas e política; motivo; resultado devolvido pelo ERP; em falha ou concorrência a seleção é mantida, o estado é recarregado e dá para retomar sem duplicar |
| 4. Permissões internas | Ver, alterar, aprovar, ver histórico, ver Torre e criar/vincular, separadas no catálogo; escopo de cliente conferido no servidor; histórico com empresa, autor, data, motivo, antes/depois e referência da operação no ERP |
| 5. Torre de Controle | Contratadas, configuradas e ativas; blocos com "ativo", "sem movimento", "módulo desativado" (com a data) e "dados indisponíveis"; períodos anteriores à desativação consultáveis; uso e limites |
| 6. Homologação ponta a ponta | Ver item 12 |
| 7. Tirar e esconder por unidade (fase A, 27/11) | Padrão da empresa no topo da aba ("Quando desligado") e escolha por unidade no detalhe ("Quando desligada"): esconder, mostrar com cadeado ou mostrar com "contratar". Ver seção 18 |
| 8. Visão por área (11/12) | A aba abre com um cartão por área do menu do ERP (ligados, para adicionar, ainda não liberados), painel com «Ligar» e barra de alterações preparadas; o catálogo completo e as configurações ficam em «avançado». Ver seção 22 |
| 9. Histórico de licença no ERP (12/12) | Aba Módulos ERP › Histórico › **Ler no ERP** (permissão "ver histórico"): lê `GET …/license/history` sob demanda e confere com o que o INTEROS enviou. Cada versão casa pelo Event-Id (o id da alteração), com versão e situação (applied/rejected/stale = aplicada/recusada/conflito). Envio sem linha no ERP também aparece. Cada transição na data (`kind: "transition"`) casa com o aviso `license.transition` recebido: mesma versão, hora mais próxima, até 10 minutos. O resultado é "Tudo confere" ou "Pede atenção", e **Copiar lista** gera o texto em horário de Brasília para mandar ao ERP. O ERP não tem tela desse histórico e a credencial só existe no INTEROS: é a lista do passo 5 da rodada final. Ler também aplica no ERP o que venceu, como abrir a aba. Regra pura em `src/domain/erp/license-history.ts`; testes `tests/erp/license-history.test.ts` (4) e `license-history.dbtest.ts` (2) |

---

## 7. Papéis e permissões

| Chave | O que libera | Padrão |
| --- | --- | --- |
| `operacao.clientes.erp.ver` | Aba Módulos ERP (catálogo, estado, uso) | Diretoria e administrador |
| `operacao.clientes.erp-historico.ver` | Histórico e auditoria das alterações | Diretoria e administrador |
| `operacao.clientes.erp-torre.ver` | Torre de Controle da empresa | Diretoria e administrador |
| `operacao.clientes.erp.alterar` | Preparar, revisar, enviar, tentar de novo, cancelar | Administrador |
| `operacao.clientes.erp.aprovar` | Aprovar desligamentos que exigem aprovação | Administrador |
| `operacao.clientes.erp.provisionar` | Criar a empresa no ERP e vincular empresa existente | Administrador |
| `admin.integracoes.erp-catalogo` | Conferir o catálogo agora | Administrador |
| `admin.integracoes.erp-reprocessar` | Reenviar alterações pendentes agora | Administrador |

Toda action confere a permissão e o escopo do cliente no servidor; a interface só esconde botões.

---

## 8. Estrutura de dados

| Coleção | Conteúdo |
| --- | --- |
| `erp_links` | Vínculo cliente ↔ empresa do ERP por ambiente (id ERP, CNPJ, tipo, como foi vinculado, última leitura); trava por empresa para não vincular a mesma empresa a dois clientes |
| `erp_catalogs` | Cada versão do catálogo importada (itens, contagens, diferença para a anterior, origem) e o ponteiro da versão vigente por ambiente |
| `erp_licenses` | Licença por vínculo: versão emitida, último retrato confirmado pelo ERP, versão aplicada, alteração aberta |
| `erp_change_requests` | Cada alteração: pedido, plano completo, retrato enviado, antes/depois, simulação vista, aprovação, motivo, contrato, tentativas, erros, resposta do ERP e referências (`requestId`) |
| `erp_events` | Cada aviso recebido do ERP (id = ambiente + hash do `eventId`): tipo, empresa, cliente, dados, situação, entregas, resultado; o aviso diário "sem licença nova" fica em um registro por empresa |

---

## 9. APIs e integrações

| API do ERP | Uso | Variáveis |
| --- | --- | --- |
| Licenças v2 + módulos v1 | catálogo, licença, simulação, envio assinado, histórico, uso, estado operacional | `ERP_INTERCERT_URL`, `ERP_INTERCERT_AMBIENTE`, `ERP_INTERCERT_TOKEN_LICENCAS`, `ERP_INTERCERT_SEGREDO_ASSINATURA` |
| Provisionamento v1 | criar empresa, vincular com código, retomar implantação, reenviar convite | `ERP_INTERCERT_CREDENCIAL_PROVISIONAMENTO` |
| Torre de Controle v1 | resumo e adoção | `ERP_INTERCERT_CREDENCIAL_TORRE` |
| Avisos do ERP (ERP → INTEROS) | `POST /api/webhooks/erp`, assinado com `X-ERP-Signature` (seção 17) | `ERP_INTERCERT_SEGREDO_EVENTOS` (no ERP: `INTEROS_OUTBOUND_SECRET` com o mesmo valor e `INTEROS_EVENTS_URL`) |

Detalhes de cada variável em `.env.example`. Os valores nunca aparecem em tela nem em registro. Desde a unificação do
ERP (27/11/2026), as três APIs ficam no mesmo endereço (`ERP_INTERCERT_URL`) e as três credenciais têm o formato
`<id>.<segredo>`, cada uma com escopos de uma família só (`docs/interos/credenciais.md` no repositório do ERP).

---

## 10. Automações e avisos

- Rotina de 5 minutos: reenvia o que aguarda sincronização, conclui o que o ERP já aplicou e confere o catálogo a cada
  6 horas.
- Avisos: pedido de aprovação (para quem pode aprovar, com link para a aba); catálogo com itens novos (para quem
  administra a integração).
- Eventos na linha do tempo do cliente: vínculo, criação no ERP, licença alterada, falha, pedido de aprovação e, com os
  avisos do ERP ligados (seção 17), mudança automática de módulos, pedido de módulo feito no ERP e limite do contrato
  atingido.
- Avisos do ERP na hora: licença aplicada ou recusada conclui na hora a alteração que perdeu a resposta; pedido de
  módulo e limite do contrato viram tarefa para o comercial do cliente.

---

## 11. Segurança

- Credenciais só no servidor; envio da licença assinado com HMAC (`X-Interos-Signature`) e evento único.
- Avisos do ERP só com assinatura válida (`X-ERP-Signature`, HMAC com segredo próprio, janela de ±5 minutos, tempo
  constante) e processados uma vez por `eventId`; o aviso de licença não muda nada sozinho, só antecipa a conferência no
  histórico do ERP.
- O link do convite do administrador é mostrado uma única vez e **nunca é gravado**; o corpo enviado ao ERP na criação
  (com dados do administrador) não vai para o navegador.
- Endereço do ERP só `https` (ou `http` para `localhost` em desenvolvimento); redirecionamentos recusados.
- Escopo de cliente conferido em toda action; quem pediu não aprova o próprio pedido.
- **Acesso rápido**: a sessão que entrou pelo acesso rápido (sem senha) não lê dados de clientes no ERP, não envia
  nada ao ERP e não cria nem exclui usuário, redefine senha, ativa conta, troca papel ou mexe em perfis de acesso —
  em qualquer ambiente do ERP. Só o login com e-mail e senha (ou Microsoft) opera o ERP (seção 20 e "Trava de
  sessão" em `docs/arquitetura.md`).
- Alteração de outro ambiente não é reaproveitada: enviar, aprovar, cancelar, tentar de novo e retomar conferem que a
  alteração é do ambiente do ERP ligado agora (uma sobra da homologação não vai para a produção).

---

## 12. Homologação ponta a ponta (26/11/2026)

Ambiente: INTEROS local (build de produção) ligado a duas instâncias locais do ERP com dados fictícios — licenças e
módulos na branch de modularização, provisionamento e Torre na branch do provisionamento (mesmo id de empresa nas duas).
Usuários: Hércules (administrador) e Lando (gestor com permissão de alterar liberada por exceção, sem aprovar).

| # | Cenário | Resultado |
| --- | --- | --- |
| 1 | Vincular duas empresas fictícias com combinações diferentes de módulos (Loja Demonstração e Gama Store) | Vinculadas por CNPJ + id conferidos no ERP; Gama mostra "Aguardando configuração" (PDV sem terminal, NF-e sem certificado, loja não publicada) |
| 2 | Dois usuários na mesma empresa | Lando revisou, Hércules enviou antes (v2); o envio do Lando foi recusado com "outra pessoa alterou", a seleção dele ficou, ele revisou e enviou (v3) |
| 3 | Desligar módulo com operação pendente | Desligar o caixa trouxe cascata (frente de caixa, reserva, crediário, devolução, fidelidade) e a simulação apontou caixa aberto e atendimento em espera; ficou aguardando aprovação, Hércules foi avisado e aprovou; o ERP pôs o caixa em encerramento (v4) |
| 4 | Ligar módulo com dependência | Religar a frente de caixa incluiu o caixa por dependência (v5) |
| 5 | Falha de configuração | Com o segredo de assinatura errado, o ERP recusou ("assinatura inválida"); corrigido o segredo, "Tentar de novo" aplicou com a **mesma chave** (v6) — no ERP há um único registro da versão 6, com o evento do INTEROS |
| 6 | Isolamento | A outra empresa e a terceira empresa do ERP não mudaram; histórico do ERP com os eventos exatos do INTEROS (v1–v3 na Gama, v4–v7 na Loja) |
| 7 | Torre de Controle | Blocos ativos com números do ERP; "Trocas e devoluções" como **módulo desativado** com a data e consulta do período anterior; a Gama (sem dados na Torre local) aparece como **dados indisponíveis**, não "sem movimento" |
| 8 | Teste com data | SPED Fiscal liberado em teste por 15 dias (v7) |
| 9 | Criar empresa no ERP | Empresa criada e vinculada pelo assistente; licença inicial ficou aguardando porque, no ambiente dividido, a API de licenças ainda não conhece empresas criadas pela outra branch (some com o ERP unificado) |

Testes automáticos: 862 de unidade (16 novos de estados/Torre/pacotes/CNPJ, 8 de licença, 25 de catálogo/HTTP) e 194
de banco (13 novos do serviço de alterações contra um ERP simulado: primeira licença, concorrência, aprovação,
cancelamento, queda, empresa ocupada, resposta perdida, isolamento e histórico). Os testes de banco acharam e
corrigiram dois defeitos antes da homologação (cancelamento que lia depois de escrever e reenvio que podia sair depois de
cancelado); a homologação achou um terceiro (resultado da criação da empresa sumia da tela).

### 12.1 Homologação com o ERP publicado (27/11/2026)

Ambiente: INTEROS de produção (`ERP_INTERCERT_AMBIENTE=homologacao`) ligado à prévia de homologação do ERP unificado,
com as credenciais de homologação. Dados de teste: dois clientes "TESTE HML", apagados no fim (81 registros).

| Cenário | Resultado |
| --- | --- |
| Vincular empresa existente | Aurora (empresa A do piloto) achada pelo CNPJ e vinculada; a aba mostrou "Licença ainda não registrada pelo INTEROS · ERP na v1" |
| Criar empresa pelo INTEROS | Empresa, administrador e convite criados. A licença inicial foi recusada (`403 company_not_allowed`) antes de qualquer gravação: a empresa nova não estava na lista `empresas` da credencial de licenças (isolamento conferido). Incluída a empresa e publicado o ERP, "Tentar de novo" aplicou a licença versão 1 |
| Convite e pedido de módulo | O administrador ativou o acesso, entrou no ERP e pediu 05.02 Cotação com fornecedores; o aviso chegou na hora e virou tarefa de vendas |
| Alteração de módulo | Primeira licença da Aurora pelo INTEROS: 03.13 Importação de CT-e com 05.06 Recebimento por dependência, simulada e aplicada (licença versão 2) |
| "Basta um" no catálogo real | 02.09 e 02.14 barrados na revisão: exigem 04.01 ou 04.02 |
| Torre e uso | Torre de Controle e "Uso e limites" das duas empresas, pelas credenciais da Torre e de licenças |
| Avisos | `license.applied` das duas empresas processados ("a alteração já estava concluída"); nenhum erro no navegador |

Não repetidos nesta rodada (passaram na seção 12 e nos testes): dois usuários na mesma empresa, desligar com pendência e
aprovação, falha de assinatura e teste com data. Para aprovar a homologação faltam esses quatro cenários com o ERP
publicado (passo 4 da ordem combinada com o ERP) e a conferência do histórico de licença junto com o time do ERP (passo
5). A validação do catálogo v2 pelo titular foi feita em 11/12 (seção 12.2). O mesmo resultado, visto do ERP:
`docs/interos/pendencias-integracao.md`, §10, no repositório do ERP.

### 12.2 Catálogo v2 validado: versão 2.0.0 (11/12/2026)

O titular conferiu as 67 unidades comerciais e aprovou todas, sem ajustes. O ERP publicou o catálogo como `2.0.0` na
homologação (prévia da branch de integração, 22:57 UTC) e na produção (PR #20 do ERP, 23:20 UTC). Mudaram só
`catalogVersion` e `status`: os itens da 2.0.0, lidos como o INTEROS lê, têm o mesmo hash da `2.0.0-proposta`
importada (`44f9c5c62d1d41c2`).

- **Na importação** a versão nova vira um registro próprio e passa a valer, com a diferença vazia (o id do registro
  leva a versão declarada, não só o conteúdo). Fichas, preços, pacotes e alterações já registradas não mudam; as
  alterações antigas continuam citando o catálogo da época (`tests/erp/catalog-import.dbtest.ts`).
- **Daqui em diante a versão fixa o conteúdo** (regra do ERP, com teste do lado dele). Se o ERP servir conteúdo novo na
  mesma versão, o INTEROS grava outro registro com a diferença e a rotina avisa quem administra a integração, como em
  qualquer mudança de catálogo.
- **Onde entra:** desde 01/12 (seção 21) o único ambiente do INTEROS com banco é a produção, ligada ao ERP de produção;
  o INTEROS não tem mais ambiente de homologação. A 2.0.0 entra pela produção, com "Conferir catálogo agora"
  (Administração › Integrações › ERP Intercert) ou na primeira abertura da aba Módulos ERP depois de 6 horas da última
  conferência (seção 14: o agendador de 5 minutos não está instalado). Em 12/12, 00:35 UTC, a produção ainda estava na
  `2.0.0-proposta`: a última conferência foi em 11/12, 22:07 UTC, antes da publicação do ERP.
- **Catálogo de referência embutido** (Gestão de Produtos sem a integração ligada, e o seed): era a cópia enxuta de uma
  proposta anterior a 26/11, sem vendável, tipos de empresa, inclusão no pai e dependências "basta um". Foi refeito da
  2.0.0 por `scripts/catalog-reference.ts`. Nada muda na tela (as mesmas 62 unidades vendáveis e os mesmos pacotes de
  partida), mas a cópia passa a ter o conteúdo validado; `tests/products/catalog-reference.test.ts` barra cópia de
  proposta ou incompleta.
- **Rodada final** (passos 4 e 5 do ERP): feita numa instância própria do INTEROS, ligada à homologação do ERP sem
  tocar na produção (seção 12.3).

### 12.3 Rodada final com instância de homologação própria (12 a 14/12/2026)

Decisão da seção 14: em vez de ligar a produção ao ERP de homologação, a rodada final usou uma instância própria do
INTEROS, com banco e publicação separados.

| Onde | O quê |
| --- | --- |
| Supabase | Projeto `interos-hml` (`ykbnpmtxqxrzsgymwfco`, `sa-east-1`, criado em 12/12), com as migrations do repositório, a organização e os usuários de teste. |
| Vercel | Projeto `interos-hml`, com `ERP_INTERCERT_AMBIENTE=homologacao` e as variáveis do ERP de homologação só nele. |
| Catálogo | `2.0.0` importado em 12/12, 06:46 UTC, no registro `homologacao__2.0.0__5b7ca8490b12418b`. A produção tem o `producao__2.0.0__5b7ca8490b12418b` (12/12, 02:43 UTC): mesmo conteúdo e mesma versão nos dois ambientes. |

Roteiro: dia D em 13/12, conferência D+1 em 14/12 e, com o relógio simulado do ERP, D+2 e D+9. No D+2 o 10.17 ficou
"Em carência" com o aviso "Teste vencido em 13/12/2026: carência até 20/12/2026.". No D+9 ficou "Desativado" com o
aviso "Teste encerrado sem contratação.". O histórico de licença deu "Tudo confere", com 6 de 6 versões e 3
transições com aviso. O titular deu o aceite em 14/12/2026, às 16:29. A produção do INTEROS foi publicada antes
(PR #110), e a do ERP em seguida (PR #22 do ERP).

Depois do aceite a instância foi desmontada: publicação pausada na Vercel, segredos esvaziados e login do
`interos_app` desligado no banco (`NOLOGIN`). Com a publicação pausada, cada commit da `main` passou a aparecer com
"Vercel – interos-hml" em falha (publicação bloqueada).

**Exclusão (15/12/2026).** O titular decidiu apagar a instância. Antes, foi conferido que:

- **ninguém usava a instância**: o endereço respondia `DEPLOYMENT_PAUSED`. O último login e a última gravação no
  banco foram em 14/12, às 19:23 e 19:24 UTC, antes do aceite; depois disso, só rotinas internas do Supabase.
- **nada dependia dela**: a produção usa o projeto `interos` no Supabase e na Vercel. O código, a CI e a configuração
  não citam o `interos-hml`.
- **ela tinha custo**: o projeto do Supabase custava cerca de US$ 10 por mês e não podia ser pausado (organização com
  plano pago). Além disso, a falha em todo commit da `main` acostumava a equipe a ignorar o vermelho.

Os dois projetos `interos-hml`, o da Vercel e o do Supabase, foram apagados pelo titular.

**Lado do ERP.** As credenciais de homologação emitidas para o INTEROS já estavam revogadas desde 14/12/2026, às
16:38, nove minutos depois do aceite, com OK do titular. Na prévia do ERP foram esvaziadas as variáveis
`INTEROS_CREDENCIAIS` (credenciais de provisionamento, Torre e licenças), `INTEROS_ASSINATURA_HML`,
`INTEROS_OUTBOUND_SECRET` e `INTEROS_EVENTS_URL` (endereço dos avisos para o INTEROS). A credencial temporária de
provisionamento (`INTEROS_CREDENCIAIS_EXTRA`) já estava vazia desde 13/12. A prévia foi publicada de novo depois
disso, e o endereço da homologação do ERP já roda sem esses valores. A produção do ERP não foi alterada. Conferido em
15/12 na Vercel do ERP, sem abrir nenhum valor.

Fica um resíduo de risco baixo: a Vercel não altera publicações já feitas, e as publicações da prévia do ERP
anteriores à troca continuam acessíveis, cada uma no seu próprio endereço, com os valores antigos. Apagá-las na Vercel
do ERP encerra o assunto.

**Para uma nova rodada com o ERP**, a instância precisa ser remontada, o que leva algumas horas:

- projeto novo no Supabase, com as migrations do repositório, a organização e os usuários de teste;
- projeto novo na Vercel, com `ERP_INTERCERT_AMBIENTE=homologacao` e as variáveis do ERP de homologação (ver
  `.env.example`);
- credenciais novas pedidas ao ERP.

Se as rodadas ficarem frequentes, vale criar um ambiente de testes permanente ligado às prévias da Vercel (hoje elas
não têm banco), em vez de remontar a cada vez.

---

## 13. Ativação gradual

1. **Migration**: `supabase/migrations/20261126000000_erp_intercert.sql` aplicada no Supabase (aditiva, 4 coleções).
2. **Homologação primeiro**: na Vercel, no ambiente **Production** (as prévias do INTEROS não têm banco), defina
   `ERP_INTERCERT_AMBIENTE=homologacao` e as variáveis do ERP de homologação (ver `.env.example`) e publique. O
   endereço da homologação do ERP é o da prévia da branch de integração. Sem as variáveis a aba só explica o que falta
   — nada é enviado. Na homologação, a credencial de licenças é restrita às empresas do piloto: a empresa criada pelo
   INTEROS só recebe a licença inicial depois que o ERP inclui o id dela na lista e publica de novo. Até lá o ERP
   responde `403 company_not_allowed`, e a aba mostra "O ERP recusou a credencial do INTEROS… (Esta credencial não
   pode operar esta empresa.)". Corrigida a lista, use "Tentar de novo".
3. **Catálogo**: Administração › Integrações › ERP Intercert › "Conferir catálogo agora" (ou abra a aba de qualquer
   cliente).
4. **Quem vê**: por padrão só diretoria e administradores veem a aba; só administradores alteram e aprovam. Libere por
   perfil ou por pessoa em Administração › Usuários (ex.: implantação pode ver e alterar, sem aprovar).
5. **Primeiras empresas**: vincule 2 ou 3 clientes piloto; a primeira alteração de cada um registra o retrato do que já
   usam (nada é desligado por omissão). Use o modo "Observação" antes de "Contrato aplicado" se quiser ver o que seria
   bloqueado sem bloquear.
6. **Produção** (roteiro completo na seção 20): só depois da homologação aprovada, troque para
   `ERP_INTERCERT_AMBIENTE=producao` com as credenciais de produção e o endereço de produção do ERP. Vínculos e histórico de homologação ficam separados. As
   credenciais de produção vão **sem lista de empresas** (decisão de 27/11), e o ERP só deixa a de licenças alcançar as
   empresas ligadas ao INTEROS: as criadas por ele e as vinculadas com o código do administrador. A empresa criada pelo
   INTEROS recebe a licença inicial na hora. Uma empresa que já usa o ERP se vincula com o código de vínculo, porque na
   produção a busca pelo CNPJ só acha empresas já ligadas ao INTEROS (`docs/interos/credenciais.md`, §4, no repositório
   do ERP).
7. **Avisos do ERP** (opcional, seção 17): aplique `20261127000000_erp_eventos.sql`, gere um segredo e salve o mesmo
   valor na Vercel (`ERP_INTERCERT_SEGREDO_EVENTOS`) e no ERP (`INTEROS_OUTBOUND_SECRET`), com
   `INTEROS_EVENTS_URL=https://<domínio do INTEROS>/api/webhooks/erp` no ERP. O endereço exato aparece em
   Administração › Integrações › ERP Intercert.
8. **Desligar**: remover `ERP_INTERCERT_URL` (ou o token) desliga a integração na hora; nada do ERP é apagado. Remover
   `ERP_INTERCERT_SEGREDO_EVENTOS` desliga só os avisos (o webhook responde 503 e a rotina continua confirmando).

---

## 14. Limitações conhecidas e decisões pendentes

- ~~Branches do ERP separadas~~: resolvido em 27/11/2026. O ERP unificado está na `master` do ERP (PR #8), com as
  quatro APIs num endereço e credencial única por família. Homologação com o INTEROS feita em 27/11; falta aprovar
  (seção 12.1). A empresa criada pelo INTEROS
  recebe a licença inicial na hora quando a credencial de licenças não tem lista (produção); na homologação, depois que
  o ERP inclui o id dela na lista (seção 13, passo 2).
- Dependências "basta um" do catálogo v2 (`requiredAnyOf`, ex.: 06.12 Comissões exige 06.01, 07.01 ou 12.01): o
  INTEROS mostra no detalhe da unidade, para o lote com a explicação quando nenhuma alternativa fica ligada e desliga
  em cascata quem perde a última alternativa. A escolha da alternativa é de quem pede. Na criação da empresa, o
  assistente não deixa continuar sem a alternativa e o servidor confere de novo ANTES de chamar o ERP (a empresa não
  fica criada lá sem a licença inicial).
- ~~O catálogo v2 ainda é "proposta" do ERP~~: validado pelo titular em 11/12/2026, versão `2.0.0` (seção 12.2).
  Preços e pacotes comerciais são da Gestão de Produtos.
- Teste, agendamento e encerramento valem na data: o ERP aplica sozinho na primeira requisição da empresa ou na
  próxima leitura do INTEROS (correção 3 do ERP), sem esperar a rotina diária. A aba Módulos ERP compara com o que o
  contrato manda na data da leitura (seção 5.2), sem apontar divergência no que o ERP aplicou sozinho.
- O catálogo v2 do ERP unificado traz `companyKinds` por unidade; o INTEROS já lê o campo.
- ~~Pendências do ERP: validação do catálogo v2 pelo titular e credenciais de produção, sem lista de empresas~~:
  resolvidas (catálogo `2.0.0` em 11/12, seção 12.2; credenciais de produção em uso desde 01/12, seção 21).
- ~~**Homologação sem ambiente**~~: resolvido em 12/12/2026 com a instância `interos-hml` (seção 12.3), apagada em
  15/12/2026 depois do aceite. Uma nova rodada com o ERP exige remontar a instância (roteiro na seção 12.3). O ERP
  revogou as credenciais de homologação do INTEROS em 14/12/2026; se o titular quiser, falta só apagar as publicações
  antigas da prévia do ERP, que guardam os valores antigos (seção 12.3).
- **Agendador de 5 minutos não instalado** (conferido em 12/12/2026): o projeto do Supabase de produção não tem
  `pg_cron` nem `pg_net`, nem o registro de execução do agendador (`central_agendador`), e a rotina diária da Vercel
  (`/api/cron/sweep`) não roda o passo do ERP. Sem ele, o catálogo só é conferido ao abrir a aba Módulos ERP (depois de
  6 horas) ou em "Conferir catálogo agora", e alteração com falha temporária não é reenviada sozinha (fica para "Tentar
  de novo" ou "Reenviar pendentes"). Os passos da Central de Atendimento também não rodam. Instalar com
  `supabase/agendador-central.sql`; a primeira execução roda todos os passos de uma vez (inclusive relatórios
  agendados e mensagens automáticas da Central), então vale conferir antes o que está pendente.

---

## 15. Próximas fases da Central de Produtos (plano)

Ordem pensada para entregar valor cedo e não refazer nada: cada fase usa o catálogo, o vínculo, os estados e os
eventos desta.

| Fase | Entrega | Depende de |
| --- | --- | --- |
| 7 | **Gestão de Produtos** (área própria): produto → módulo → submódulo → recurso, hardware separado; ficha do módulo comercial (descrição, regras, dependências comerciais) — **entregue (seção 16)** | catálogo importado |
| 8 | **Preços e pacotes versionados**: modelos de preço (fixo, por unidade, por usuário, por faixa, setup), pacotes por segmento com versão, sem cobrança dupla (o que vem no pacote não é cobrado de novo) — **entregue (seção 16)** | 7 |
| 9 | **Proposta → contrato → aditivo** com módulos: o aceite do aditivo prepara a alteração de licença (revisão e aprovação como hoje) | 8 + circuito de receita existente |
| 10 | **Cobrança**: mensalidade por módulo no faturamento (boletos Bradesco já existentes), testes que viram contrato, limites e excedentes | 9 |
| 11 | **Uso e inteligência comercial**: uso por módulo (já lido do ERP) → alertas de baixo uso (risco de cancelamento), módulos usados sem contrato e sugestões de venda; pedidos de módulo e limites do contrato vindos do ERP — **avisos entregues (seção 17)** | 7 + uso |
| 12 | **Painéis**: MRR/ARR por módulo e pacote, churn, adoção, receita perdida; operações em massa com simulação (ex.: novo pacote para 50 clientes) | 8–11 |
| 13 | **Segmentação e implantação**: pacotes por segmento a partir do uso real; implantação guiada pelos módulos contratados (tarefas por módulo) | 11 |

Critério de aceite de cada fase: testes de unidade e de banco, verificação de acesso completa, homologação com o ERP de
homologação e nenhuma alteração irreversível em produção sem validação.

---

## 16. Gestão de Produtos (fases 7 e 8, 26/11/2026)

**Problema.** Os módulos do ERP não tinham camada comercial: não havia onde dizer o que é vendido, por quanto, desde
quando e em que pacote, nem como evitar cobrar duas vezes um módulo que já vem no pacote.

**Onde.** Administração › Produtos, nas abas **Módulos do ERP**, **Pacotes** e **Simulador de preço** (a aba
**Produtos** continua o catálogo usado em propostas, contratos e comissões; hardware e serviços seguem lá).

| Aba | O que faz |
| --- | --- |
| Módulos do ERP | As 67 unidades comerciais do catálogo agrupadas pelos 24 módulos do ERP que as têm (de 53 no catálogo), com situação comercial (em definição, à venda, sob consulta, descontinuado), preço vigente e preço agendado. A ficha tem nome comercial, texto para proposta, segmentos, dependências comerciais, observações internas, o histórico de preços (nova versão, cancelamento da que ainda não começou) e o que a unidade inclui, exige e quem depende dela no ERP |
| Pacotes | Pacotes por segmento com versões (módulos incluídos, mensalidade, implantação, início da vigência, motivo). Novo pacote parte de um pacote de partida do ERP (varejo essencial, moda, supermercado, bebidas, e-commerce, escritório contábil) ou do zero; mostra dependências que faltam, módulos que o ERP ainda não vende e a economia sobre os mesmos módulos avulsos |
| Simulador | Pacote + módulos avulsos com quantidades, pelo preço vigente na data escolhida, sem cobrança dupla; aponta dependências que faltam (com "Acrescentar") e copia o resumo para a proposta |

**Regras de negócio.**

1. Preço e pacote são **versionados por data**: mudar = nova versão a partir de hoje ou de uma data futura; o passado
   não muda. Versão que começa hoje ou depois pode ser cancelada (fica no histórico).
2. Modelos: mensalidade fixa; por quantidade (base com unidades incluídas + valor por unidade adicional, ex.: terminal,
   usuário, filial); por faixa (o valor da faixa em que a quantidade cai). Implantação é cobrança única.
3. **Sem cobrança dupla**: o que está no pacote não é cobrado de novo; dentro do pacote só se cobra a quantidade além
   da incluída. Sem preço vigente, o total aparece como incompleto (nunca se inventa preço).
4. "À venda" só para módulos que o ERP já vende (homologados). Um módulo à venda sem preço avulso é vendido só em
   pacote.
5. Pacote nasce em definição e só vai à venda com versão vigente ou agendada.

**Catálogo.** Sem a integração com o ERP ligada, a Gestão de Produtos usa o **catálogo de referência** (cópia do
catálogo 2.0.0 do ERP, embutida no INTEROS) e avisa isso na tela. Quando o catálogo do ERP é importado, ele passa a
valer automaticamente; fichas cujo código saiu do catálogo aparecem para revisão.

**Acessos.** Por padrão só administradores veem e alteram. Para a diretoria ou o comercial, libere em Administração ›
Usuários › Perfis e acessos: "Módulos do ERP", "Pacotes" e "Simulador de preço" (ver) e, se for o caso, editar a
ficha, criar versões de preço e editar pacotes (as duas últimas são sensíveis).

**Produto sem preço (aba Produtos, 29/12/2026).** Produto ativo, com mensalidade no tipo de cobrança (recorrente ou
adesão + mensal) e mensalidade zerada (`src/domain/products/price.ts`, calculado na leitura, nada gravado). Quem pode
editar produtos vê no topo da aba a lista deles, com o que os clientes pagam hoje e os campos para digitar mensalidade e
adesão de um ou de vários; ao salvar, o produto sai da lista e a mudança fica na auditoria (`product.updated`). A lista
tem o filtro "Sem preço", a Administração mostra a contagem, e a escolha de produto (oportunidade, proposta, contrato,
ficha do cliente, suporte e upsell) avisa "(sem preço)". Produto que não tem mensalidade sai da lista trocando a cobrança
para Único. O aviso não impede a venda: há mensalidade R$ 0,00 combinada de propósito.

**Próximo passo (fase 9).** Usar a simulação na proposta e no contrato (guardando a versão de preço e de pacote usada),
para o aceite preparar a alteração de licença no ERP. Antes disso: pacotes e simulador conferem só as dependências
obrigatórias e as comerciais. As "basta um" do ERP (ex.: 06.12 Comissões exige 06.01, 07.01 ou 12.01) não são
apontadas, e a aba Módulos ERP barra o conjunto só na hora de ligar (conferido em 12/12/2026).

**Primeiro uso no contrato (venda pelo Portal do Contador, `docs/portal-contador/03-especificacao.md`, seção 7.9).** O
pacote ganhou a configuração "Venda pelo Portal do Contador" (ligada, produto do contrato da categoria ERP e desconto
máximo do escritório). A venda do escritório leva para o item do contrato o pacote, a versão de preço e as unidades
(com os nomes dos módulos), que entram no snapshot e no hash do documento assinado (`ProposalItem.erp`). A proposta
interna e a alteração de licença no ERP a partir do contrato continuam como próximo passo.

---

## 17. Avisos do ERP na hora (webhook ERP → INTEROS, 27/11/2026)

**Problema.** O INTEROS só sabia do ERP quando perguntava: a confirmação de uma licença cuja resposta se perdeu esperava
a rotina de 5 minutos, e o que acontece só no ERP (fim de teste, suspensão agendada, alguém da empresa pedindo um
módulo, limite de usuários atingido) não chegava ao comercial.

**Solução.** O ERP já tem uma fila de avisos para o INTEROS (contrato v2, eventos de saída) com assinatura e até 12
novas tentativas. O INTEROS passou a recebê-los em `POST /api/webhooks/erp`:

| Aviso do ERP | O que o INTEROS faz |
| --- | --- |
| `license.applied` / `license.rejected` | Se a alteração daquela versão ainda aguarda resposta (resposta perdida, queda), confere no histórico do ERP e conclui na hora, sem reenviar. Já concluída: só registra. A conferência usa a linha do retrato daquela versão; as linhas de transição automática (`kind: "transition"`), que repetem a versão aplicada, nunca confirmam um envio |
| `license.transition` | Linha "Mudança automática de módulos no ERP" no histórico do cliente, com o "de → para" de cada módulo que ligou ou desligou (ex.: "vendas.pdv: ligado → desligado · situação da empresa: suspensa"), o aviso de cada unidade (`units`) e o aviso da empresa (`companyNotice`). Desde 12/12 o ERP manda o aviso também quando nada liga nem desliga (teste vencido que entra na carência): a linha mostra o aviso, ex.: "18.18: Teste vencido em 13/12/2026: carência até 20/12/2026. · situação da empresa: ativa" |
| `upsell.requested` | Linha "Pediram … no ERP" no histórico + tarefa de prioridade alta para o comercial do cliente (ou o CS; sem nenhum, fica em vendas sem responsável), prazo de 2 dias, avisada pela notificação de tarefa |
| `limit.reached` | Linha "Limite de usuários atingido no ERP (5 de 5)" + tarefa de ampliação do contrato, **uma por mês e tipo** (o ERP avisa no máximo uma vez por dia). Documentos fiscais: só aviso, o ERP não bloqueia |
| `sync.stale` | Só informativo. O ERP conta desde a última confirmação (retrato recebido ou consulta do INTEROS) e só manda este aviso com a consulta diária do retrato configurada, que o INTEROS não oferece; então ele não deve chegar. Se chegar, fica um registro por empresa, fora da lista de recentes |
| Tipo novo | Registrado e ignorado (200), para o ERP não repetir à toa |

**Regras e garantias.**

1. Só com assinatura válida: `X-ERP-Signature: t=<unix>,v1=<hex>` = HMAC-SHA256 de `${t}.${corpo}` com
   `ERP_INTERCERT_SEGREDO_EVENTOS`, janela de ±5 minutos (o ERP assina de novo a cada tentativa).
2. Uma vez só por `eventId` (`<tipo>:<empresa>:<instante>`, o mesmo em todas as tentativas): o registro é reservado em
   transação; repetida depois de concluída responde 200 sem refazer nada; simultânea à que está em andamento responde
   503 (o ERP tenta depois); interrompida há mais de 2 minutos é retomada sem repetir a linha do histórico.
3. Tarefa com id fixo por chave (pedido, ou limite + mês): duas entregas ao mesmo tempo não criam duas tarefas.
4. Empresa sem vínculo ativo no ambiente configurado: 200 e "ignorado".
5. Aviso de antes do vínculo ativo: 200 e "ignorado", sem cliente, linha no histórico, tarefa ou resumo no vínculo (seção
   23.3). É entrega atrasada de quando a empresa ainda não era deste cliente. Folga de 5 minutos para a diferença de
   relógio, a mesma da assinatura. As datas do ERP são comparadas pelo instante, não pelo texto.
6. Respostas: 503 sem configuração ou em andamento · 413 corpo acima de 64 KB · 401 assinatura (com o motivo:
   `missing`, `malformed`, `expired`, `mismatch`) · 400 corpo inválido · 200 recebido · 500 falha inesperada (o ERP
   repete). 4xx faz o ERP desistir daquele aviso; 5xx faz repetir.

**Administração.** Administração › Integrações › ERP Intercert › "Avisos do ERP na hora": se está recebendo, o endereço
para cadastrar no ERP (com botão de copiar), o último aviso, quantas empresas estão com o aviso diário de licença sem
novidade e os 20 avisos mais recentes com situação e resultado.

**Ligar.** Ver passo 7 da seção 13. Sem o segredo, nada muda: a rotina de 5 minutos continua confirmando as alterações
(pedidos de módulo e limites só chegam com os avisos ligados).

**Testes.** 16 de unidade (envelope e dados de cada tipo, no formato que o ERP manda hoje, inclusive a transição só
com aviso do D+1, do D+2 e do D+9 da rodada final; aviso de antes do vínculo, com a folga de relógio; ordem das datas
pelo instante) e 21 de banco pela mesma
função do webhook: assinatura (ausente, malformada, outro segredo, vencida, corpo alterado), corpo grande e inválido,
tipo novo, empresa sem vínculo, pedido com tarefa e aviso ao comercial, entrega repetida e simultânea, limite uma vez
por mês, cliente sem comercial, documentos fiscais, aviso à noite em São Paulo, transição no formato do ERP, transição
só com aviso, resposta perdida concluída pelo aviso sem reenvio, aviso de alteração já concluída, retomada depois de
queda, aviso diário em um registro por empresa, resumo no vínculo, aviso de antes do vínculo (fora e dentro da folga)
e datas em formatos diferentes.

**Pedidos ao time do ERP (atendidos em 27/11).** Os avisos estão configurados na homologação e chegam na hora (seção
12.1). O `sync.stale` passou a contar desde a última confirmação, e as mudanças de `license.transition` trazem o código
comercial da unidade (`05.02`) além da chave interna do módulo (pendências do ERP, §8, itens 3 e 4).

---

## 18. Exibição do que está desligado, por unidade (fase A, 27/11/2026)

Pedido: "mesmo a linha fazendo parte do módulo, tem que ser possível tirar ou ocultar daquele módulo uma parte ou
outra", escolhendo unidade por unidade. Especificação completa (as 14 seções, fases A, B1 e B2) no documento
"Tirar e esconder por unidade e por função". Esta seção é a fase A: a exibição por unidade.

**Na aba Módulos ERP.**
- **Padrão da empresa** ("Quando desligado", ao lado de "Controle no ERP"): como a empresa vê no ERP o que não está
  contratado: esconder, mostrar com cadeado ou mostrar com "contratar".
- **Por unidade** (detalhe da unidade, "Quando desligada"): a mesma escolha só para ela, ou "seguir o padrão da
  empresa". Vale também para unidade nunca contratada, por exemplo para oferecer uma unidade com "contratar".
- Na lista, a unidade com escolha própria mostra a etiqueta "Se desligada: esconder / cadeado / contratar"; a
  preparada aparece destacada e entra no filtro "Alterações preparadas".
- A escolha preparada fica guardada na sessão do navegador, como a seleção de módulos, e vai na mesma revisão. A
  revisão mostra a seção "Exibição do que está desligado", e o histórico registra cada mudança ("Exibição · 05.02
  Cotações: seguir o padrão da empresa → mostrar com “contratar”").

**Regras.**
- Mudar só a exibição **não pede aprovação** e não liga nem desliga nada (decisão de 27/11). Num lote com
  desligamento que pede aprovação, o lote inteiro espera a aprovação, como antes.
- O retrato é completo: a exibição de cada unidade segue em toda versão nova da licença até alguém mudar.
- Antes do primeiro retrato do INTEROS, vale a exibição que o ERP aplica (sem escolha: escondido para clientes atuais
  e "contratar" para empresa criada pelo INTEROS).
- Função dentro da unidade ainda não tem exibição própria (fase B): o INTEROS só oferece a escolha por unidade.

**Contrato com o ERP (correção 17 do ERP).** O retrato leva `display` (padrão da empresa) e `displays: [{ code,
display }]`, fora de `items`, para não criar item desligado em unidade nunca contratada. O ERP devolve `displays` no
`GET .../license` e `effective[].display` no `PUT`. ERP sem a fase A ignora o campo novo; o INTEROS sem a fase A não o
envia. Menu, página "módulo indisponível" e "Solicitar contratação" do ERP seguem a unidade, e o pedido de
contratação só é aceito para unidade em "contratar".

**Testes.** INTEROS: 4 de unidade (plano de exibição, recusa do que não é unidade, retrato que mantém a exibição e
texto da mudança) e 2 de banco (exibição sem aprovação e sem mexer nos módulos; a alteração seguinte leva a exibição
junto). ERP: 6 testes (escolha por unidade e por módulo, tela liberada por mais de uma unidade, "contratar" só na
unidade escolhida, mudança só de exibição, valor inválido e o envio assinado pela API).

**Correções da revisão (27/11/2026).**
- **Ligado só no ERP.** O retrato é completo, então qualquer envio (até um lote só de exibição) desliga a unidade que
  alguém ligou direto no ERP sem estar no contratado do INTEROS. Agora isso nunca segue em silêncio:
  - a revisão mostra "O ERP também vai desligar", com a lista;
  - o lote pede aprovação, como a cascata;
  - para manter a unidade, inclua-a no pedido como contratada.
- **Simulação obrigatória.** Nenhum envio segue sem a simulação do ERP (antes, só os desligamentos exigiam). O
  bloqueio diz o motivo que o ERP deu. A exceção é a licença inicial da empresa recém-criada pelo INTEROS: ela fica
  registrada e a sincronização tenta de novo.
- **O ERP mudou no meio do caminho.** Se o ERP passa a ter algo ligado só lá, ninguém desliga isso sem ver:
  - na confirmação, a lista que a revisão mostrou é conferida de novo; se aparecer outra unidade, o envio para com
    "versão mudou", inclusive para quem pode aprovar;
  - na aprovação, tudo é simulado de novo; se apareceu outra unidade desde o pedido, a aprovação não segue;
  - antes de cada envio, inclusive nas novas tentativas automáticas e no "Tentar de novo", o mesmo retrato é simulado
    de novo; se apareceu outra unidade, o envio não sai e as tentativas param (código `erp_mudou`). A pessoa cancela e
    pede de novo.
- **O que conta como "ligado só no ERP".** Os desligamentos do plano, inclusive os agendados e a cascata, não
  contam, nem o que já estava em encerramento. O desligamento agendado que está fora do plano conta.
- **Exibição que o ERP não aplica.**
  - ERP sem a fase A (não devolve `displays`): a escolha por unidade fica bloqueada, com aviso; o padrão da empresa
    continua.
  - Exibição do ERP diferente da registrada no INTEROS: a aba avisa, e o próximo envio reaplica a do INTEROS.
  - Só o campo ausente indica ERP sem a fase A; `displays: null` quer dizer "nenhuma escolha ainda".
  - A comparação usa o mesmo recorte nos dois lados: o que o ERP não consegue representar nunca vira diferença.
- **Padrão calculado pelo ERP.** O padrão que o ERP calcula sozinho aparece na tela ("padrão do ERP"), mas só vai no
  retrato o padrão escolhido de propósito.
- **Corrida entre revisão e envio.** O envio confere, dentro da transação, se o retrato em que o plano se baseou ainda
  é o registrado. Se outro foi confirmado no meio, para com "versão mudou", sem desfazê-lo. A aprovação faz a mesma
  conferência.
- **Rascunho que voltava.** A escolha preparada que já vale (aplicada por outra pessoa ou outra aba) sai da sessão do
  navegador e não reaparece se a exibição mudar de novo. A seleção de módulos segue a mesma regra. A limpeza só
  acontece com o estado confiável: licença registrada no INTEROS ou leitura do ERP que respondeu. Com o ERP fora do ar,
  numa empresa ainda sem licença, nada preparado é apagado.
- **Código que deixou de ser unidade.** Se o catálogo mudar, a escolha antiga sai da lista no próximo envio,
  sozinha não gera envio, e a revisão mostra "sai da lista".
- **Linha do tempo.** O evento do cliente traz as mudanças de exibição ("1 de exibição" no título e cada mudança nos
  dados).
- **Testes novos.** Todos falham sem as correções:
  - 6 de unidade;
  - 7 de banco: licença inicial sem simulação, aprovador que não viu, nova tentativa com o ERP mudado e os 4 da
    primeira revisão.

## 19. Administração › Empresas ERP (27/11/2026)

Pedido: "Onde vou fazer a gestão das empresas? Não estou encontrando no INTEROS". Antes, cada empresa só aparecia na
aba Módulos ERP do próprio cliente. Esta tela junta todas numa lista só (`/admin/empresas-erp`, tela
`admin.empresas-erp`, só administrador).

**O que mostra.**
- **Indicadores:**
  - vinculadas;
  - precisam de atenção;
  - aguardando aprovação;
  - clientes sem empresa no ERP.
- **Uma linha por empresa vinculada** no ambiente configurado, com:
  - cliente e situação do cliente;
  - empresa no ERP: nome, ID, CNPJ e tipo;
  - licença registrada no INTEROS: versão, unidades e módulos ligados, exibição do desligado;
  - situação;
  - última leitura do ERP e último evento recebido.
- **Situação**, da mais urgente à normal (vale a primeira que se aplica):
  1. alteração não sincronizada, com a próxima tentativa automática ou o aviso de que não haverá outra;
  2. alteração não aplicada: o ERP recusou ou já tinha outra versão, depois da última licença confirmada, com o
     motivo;
  3. aguardando aprovação;
  4. enviando ao ERP;
  5. última leitura falhou (ao abrir a aba do cliente);
  6. aviso do ERP nos últimos 7 dias: licença recusada ou limite atingido. A licença aplicada depois resolve o aviso
     de recusa;
  7. licença não registrada;
  8. em dia.

  O aviso diário "licença sem novidade" é só informativo e não entra.
- **Aprovação pendente** conta no indicador e no filtro mesmo quando outra alteração da empresa é mais urgente.
- **Busca** por cliente, empresa no ERP, ID ou CNPJ, sem diferenciar acento. O CNPJ, com ou sem pontuação, entra só
  quando o termo parece um documento.
- **Filtro de situação**, inclusive "Precisam de atenção" e "Clientes sem empresa no ERP" (ativos ou em implantação
  ainda sem vínculo neste ambiente, com busca também pelo documento). `?situacao=` abre a tela já filtrada.
- **Paginação** de 50 por página.
- **Ações:** cada linha leva à aba Módulos ERP do cliente, onde ficam as ações (alterar módulos, aprovar, tentar de
  novo, vincular ou criar a empresa). A tela em si é só leitura.

**Decisões.**
- **Nada é consultado no ERP empresa por empresa, e nenhum evento é varrido.** Os eventos crescem sem limite, e o
  aviso diário de cada empresa empurraria os outros para fora de qualquer janela. Por isso, cada evento recebido do
  ERP grava no próprio vínculo o último evento e o último aviso (`lastEvent`, `lastWarning`), e a lista lê só isso,
  junto com a licença e as alterações. O estado ao vivo continua na aba do cliente.
- **Acesso:** os dados seguem as mesmas regras da aba Módulos ERP.
  - A tela é de administrador (`{ role: "admin" }`, como as outras da Administração).
  - Os dados só aparecem com `operacao.clientes.erp.ver`.
  - O escopo de clientes de quem vê vale; o administrador vê a base inteira.
- **Onde está no código:**
  - regras puras em `src/domain/erp/companies.ts`;
  - leitura em `src/server/erp/companies-overview.ts`;
  - resumo no vínculo em `src/server/erp/inbound.ts` (`noteOnLink`);
  - tela em `src/app/(app)/admin/empresas-erp/page.tsx` e `src/components/erp/erp-companies-list.tsx`.

**Testes.**
- 6 de unidade (`tests/erp/companies.test.ts`):
  - situação mais urgente primeiro, com vínculo encerrado fora;
  - licença, evento e aviso vindos do vínculo, com o aviso só nos 7 dias;
  - alteração não aplicada depois da licença confirmada;
  - alteração aberta mais urgente, com aprovação pendente contada;
  - leitura com erro só quando é mais nova que a boa;
  - busca por nome, ID e CNPJ.
- 2 de banco (`tests/erp/erp-events.dbtest.ts`):
  - limite atingido vira aviso no vínculo;
  - recusa resolvida pela licença aplicada;
  - evento atrasado e aviso diário não mexem no vínculo.
- Mais as contagens do catálogo de acessos (78 telas, 105 páginas).

---

## 20. Virada para o ERP de produção (29/11/2026)

O que mudou no INTEROS para a virada ser segura, e o roteiro.

### 20.1 Problema

O INTEROS de produção mantém o **acesso rápido** ligado por decisão do titular (qualquer visitante da tela de login
entra como qualquer usuário, inclusive administrador). Ligado ao ERP de produção, isso daria a um visitante anônimo o
poder de criar empresas, desligar módulos de clientes reais e ler a Torre. E, pior: pela gestão de usuários, o mesmo
visitante criaria para si um login com senha — que continuaria valendo depois de qualquer trava posta só no ERP.

### 20.2 O que foi feito

| Item | O que faz |
| --- | --- |
| Trava de sessão | O cookie guarda como a sessão foi criada. A sessão de acesso rápido fica sem o ERP e sem gestão de logins, papéis e perfis, **sempre** (não depende do ambiente do ERP). Quem entra com senha não muda. `src/server/auth/session-lock.ts`. |
| Avisos | Resumo no Meu Dia para quem perdeu algo, aviso no lugar da aba Módulos ERP, do painel do ERP em Integrações e no topo de Usuários (com o botão "Sair e entrar com senha", que volta para a mesma tela), e mensagem própria nas ações. Cada aviso cita só o que aquela pessoa perdeu. |
| Dados de clientes em Integrações | O painel do ERP só recebe empresas vinculadas, alterações pendentes e eventos se quem pediu tem a chave dos Módulos ERP (antes bastava abrir a tela). |
| Testar conexão | Administração › Integrações › **Testar conexão**: confere no ERP (`GET /api/interos/v1/status`) se as três credenciais são aceitas, são da função certa e têm as permissões que o INTEROS usa. Não altera nenhuma empresa. Chave `admin.integracoes.erp-testar`. |
| Alteração de outro ambiente | Enviar, aprovar, cancelar, tentar de novo e retomar recusam alteração que não é do ambiente ligado agora. |
| Nome de quem pediu | O cabeçalho `X-Interos-Actor` passa a aceitar nome com travessão, aspas curvas ou emoji (antes o envio falhava como "rede" e era repetido à toa). Credencial com caractere invisível é apontada como configuração errada. |
| Aviso recusado | Assinatura inválida no webhook deixa uma linha no log (antes era silêncio). |
| Ativar conta | Editar um usuário sem o campo de situação não o ativa mais sem a permissão de ativar. |
| Edição sem desfazer | A edição de um usuário grava sobre o documento atual, sob trava, e recusa se papel ou situação mudaram no meio tempo (`src/server/admin/user-store.ts`): uma edição comum não desfaz uma troca de papel ou desativação feita por outra pessoa. Quem não vê o salário não o grava. |
| Link de e-mail encerra sessões | Entrar por um link de e-mail ("Esqueci minha senha", "Ativar minha conta") encerra as sessões do INTEROS abertas antes — inclusive a de quem sabia a senha antiga, mesmo que ela fique entrando de novo: a troca de senha encerra as sessões dela no Supabase, e a hora de cada sessão é o início da entrada (em milissegundos), então toda entrada anterior ao corte cai. O administrador (senha redefinida, papel trocado, desativação) encerra primeiro no Supabase e corta depois. Se o corte não puder ser gravado, ninguém entra; com a senha já gravada, a tela trava os campos e deixa tentar de novo na mesma página (no computador, o navegador avisa antes de recarregar). Se a pessoa sair sem concluir, a próxima entrada dela no mesmo navegador (em até 24 h) faz o corte. Login comum com senha ou Microsoft não encerra nada. |
| Seed recusado | Com empresas vinculadas ao ERP de produção, o seed (que apaga tudo e recria os logins com a senha compartilhada) recusa rodar, salvo `INTEROS_SEED_APAGAR_PRODUCAO_ERP=sim`. |

### 20.3 Roteiro da virada

Antes de publicar esta versão:

1. **Senha de quem opera o ERP.** Cada administrador define uma senha só dele e prova que entra com e-mail e senha
   em `https://<domínio>/login`. Enquanto esta versão não está no ar, a senha ainda pode ser definida pelo acesso
   rápido (Administração › Usuários). Depois dela, só por login com senha ou pelo link "Esqueci minha senha" — que
   depende de SMTP próprio configurado no Supabase (README › Supabase). Fazer isto **logo antes** de publicar: até a
   publicação, qualquer visitante do acesso rápido ainda pode trocar senhas e papéis (o passo 4 confere).
2. **Supabase › Authentication › URL Configuration**: Redirect URLs só com endereços exatos do INTEROS (o domínio de
   produção). Nenhum curinga do tipo `https://*-<time>.vercel.app/**`: qualquer pessoa cria um endereço nesse formato
   e receberia a sessão de quem clicasse num link de senha.
3. **Vercel › Deployment Protection** ligada para tudo que não é o domínio de produção (padrão "Standard
   Protection"). Publicações antigas e prévias usam o mesmo banco e não têm a trava.
   **Login com Microsoft**: só ligar restrito ao tenant da empresa. O Supabase pode associar uma conta Microsoft a um
   login existente pelo e-mail; com qualquer conta Microsoft aceita, alguém com um e-mail igual ao de um administrador
   entraria como ele, sem senha.

Depois de publicar esta versão (a trava já vale):

4. **Revisão dos logins**, logo depois da publicação e **antes** de gravar as variáveis do ERP. Até a publicação o
   acesso rápido podia trocar senhas, papéis e perfis; um login assim preparado vale como verificado depois. Conferir:
   - cada administrador entra com a própria senha. Se não entrar, alguém a trocou: redefinir pelo link "Esqueci
     minha senha" (que também encerra as sessões abertas antes) ou por outro administrador já logado com senha
     (Administração › Usuários, idem);
   - no banco: quem tem papel `admin` e `diretoria` é exatamente quem deveria ter (hoje: 2 administradores e nenhuma
     diretoria); nenhum perfil de papel (`role_*`) nem exceção individual (`user_*`) em `permission_profiles` concede
     chave do ERP, `admin.usuarios.*` ou `admin.acessos.*`; todo login do Supabase Auth corresponde a um usuário;
   - nos logins (`auth.users`), entradas (`last_sign_in_at`) e alterações (`updated_at`) desde a última revisão, e nos
     eventos `user.created`, `user.updated`, `user.deleted` e `permissions.updated` do mesmo período: só o que alguém
     reconhece. Qualquer coisa
     desconhecida é tratada como invasão (redefinir a senha da conta, que também encerra as sessões dela).
5. **Conferir o banco**: nenhuma alteração de homologação em `enviando`, `falhou` ou `aguardando_aprovacao` e nenhum
   registro de `producao` nas coleções `erp_*`.

A virada:

6. **Gravar as variáveis**, só no ambiente **Production** dos dois projetos da Vercel (ERP: `INTEROS_CREDENCIAIS`,
   `INTEROS_ASSINATURA_PRD`, `INTEROS_OUTBOUND_SECRET`, `INTEROS_EVENTS_URL`; INTEROS: os cinco segredos, depois
   `ERP_INTERCERT_AMBIENTE` e por último `ERP_INTERCERT_URL`). Os segredos de produção são **novos** — o dos avisos
   não pode ser o da homologação, ou os avisos do ERP de homologação seriam aceitos como de produção. Sem publicar nada
   entre uma gravação e outra, e sem `ERP_INTERCERT_URL_PROVISIONAMENTO` nem `ERP_INTERCERT_URL_TORRE` sobrando.
7. **Publicar o INTEROS primeiro**, esperar ficar no ar, e **depois o ERP**. Nessa ordem nenhum aviso do ERP chega ao
   INTEROS antes de ele ter o segredo novo (aviso recusado com 401 é descartado pelo ERP, sem nova tentativa).
8. **Conferir, com login por senha feito depois desta versão** (sessão aberta antes dela conta como não verificada:
   sair e entrar de novo): Integrações mostra "Produção"; **Testar conexão** aceita as três credenciais; "Conferir
   catálogo agora" importa o catálogo; Empresas ERP abre vazia. Pelo acesso rápido, as mesmas telas mostram só o aviso.
9. **Primeira empresa real**: de preferência um vínculo com código de uma empresa piloto, acompanhado — é a primeira
   gravação de licença que prova o segredo de assinatura, e o primeiro aviso recebido que prova o segredo dos eventos.

### 20.4 Depois da virada

- **Nunca** `ERP_INTERCERT_AMBIENTE=homologacao` com o endereço ou as credenciais de produção: o rótulo separa os
  registros no INTEROS, não o destino das chamadas. Voltar à homologação é trocar endereço, os cinco segredos e o rótulo
  na mesma publicação.
- **Voltar código**: não use "Instant Rollback" nem promova uma publicação anterior à virada (ela guarda as variáveis
  de homologação). E nunca publique no domínio de produção, com o acesso rápido ligado, um commit que não tenha
  `src/server/auth/session-lock.ts`: ele reabriria o ERP **e** a gestão de logins a qualquer visitante, e um login
  fabricado nessa janela continuaria valendo depois. Se for inevitável voltar além disso: primeiro desligar o acesso
  rápido (`NEXT_PUBLIC_DEMO_MODE=false`) e tirar `ERP_INTERCERT_URL`; na volta, repetir a revisão do passo 4 antes de
  religar.
- **Desligar a integração**: tirar `ERP_INTERCERT_URL` do INTEROS e publicar. A trava continua (ela não depende do
  ERP). Para o ERP parar de mandar avisos, tirar `INTEROS_EVENTS_URL` de lá e publicar.
- Linhas "Ignorado · sem vínculo" em Avisos do ERP são esperadas: o ERP avisa pedidos de módulo de empresas que o
  INTEROS ainda não vinculou.
- O ERP de homologação continua mandando avisos para este INTEROS com o segredo antigo: cada um gera uma linha
  `[erp:eventos] assinatura recusada (mismatch)` no log, que não é defeito da produção. Para parar, tirar
  `INTEROS_EVENTS_URL` do ERP de homologação.
- **Não rodar o workflow "Preparar produção"** (GitHub Actions): ele apaga todas as coleções e recria os logins com
  a senha compartilhada. Com empresas vinculadas ao ERP de produção, o seed recusa rodar
  (`INTEROS_SEED_APAGAR_PRODUCAO_ERP=sim` libera, de propósito).

### 20.5 Limites conhecidos

- A trava protege o ERP e a fabricação de logins. Com o acesso rápido ligado, **o restante do INTEROS segue aberto a
  qualquer visitante** (clientes, financeiro, contratos). Por isso, na entrada em produção (§21), o acesso rápido foi
  desligado (`NEXT_PUBLIC_DEMO_MODE=false`). Se um dia for religado, este risco volta.
- O login por senha vale o que a senha vale: os logins do seed nasceram com a mesma senha. Quem opera o ERP troca a
  sua; os demais também deveriam.
- **E-mail na Central**: quando a Central passar a receber e-mail, o endereço de recebimento nunca pode ser o e-mail de
  um login. A Central continua aberta ao acesso rápido, e um link de "Esqueci minha senha" que caísse lá daria a
  qualquer visitante uma sessão verificada daquela pessoa. (Até 29/11 nenhum e-mail chegou à Central; ela passa a
  receber quando `RESEND_WEBHOOK_SECRET` ou `EMAIL_INBOUND_TOKEN` forem configurados.)
- A linha do tempo, as tarefas e as notificações do cliente continuam mostrando o que o INTEROS registrou do ERP
  (inclusive o antes e depois de cada alteração de módulos), e Gestão de Produtos mostra o catálogo de módulos
  importado, mesmo na sessão de acesso rápido.
- ~~O ERP de produção ainda está marcado como ambiente de teste.~~ Resolvido em 01/12/2026 (§21): o ERP de produção
  publica com `ERP_AMBIENTE=producao` e a demonstração saiu do banco dele.

### 20.6 Testes

- `tests/auth/session-lock.test.ts` (38) e `tests/auth/session-cookie.test.ts` (6): marca assinada, cookie antigo,
  trava em qualquer ambiente do ERP e também no modo degradado, do clique ao cookie (`demo` × `auth`), toda action do
  ERP recusada, mensagem e destino próprios, menu e rotas, lista travada × catálogo (por nome e por função guardada) e
  o link de e-mail encerrando as sessões abertas antes (inclusive no mesmo segundo e para quem fica entrando de novo,
  com ou sem o pedido de encerrar; sem gravar o corte, ninguém entra; corte posterior ao início da entrada, ou no
  futuro, recusa com 409; hora da sessão assinada, em ms, nunca no futuro).
- `tests/auth/session-client.test.ts` (22) e `tests/auth/supabase-identity.test.ts` (3): nova senha com nova tentativa
  sem gravar outra vez (sessão do link reaproveitada, e "link inválido" se ela acabou no Supabase; resposta perdida +
  "igual à atual" com a mesma senha = gravada, com outra = recusa), sessão do link mantida em erro 5xx e em token
  recusado no caminho (401: a nova tentativa força a renovação), falta de rede no Supabase vira "tente de novo" (nunca
  "link inválido"), corte pendente no navegador (uma marca por pessoa, 24 h, apagada ao entrar ou no 409), método de
  entrada lido do token.
- `tests/auth/auth-admin.test.ts` (5): o administrador encerra primeiro as sessões no Supabase e corta depois; o corte
  é gravado mesmo sem login no Auth.
- `tests/admin/update-user.test.ts` (5): a sessão travada edita cadastro, mas não papel nem situação; a edição chega à
  gravação conferida; salário fora do patch para quem não o vê.
- `tests/erp/admin-view.test.ts` (3) e `tests/erp/tab-erp.test.ts` (3): sem a chave do ERP, os dados de clientes não
  são lidos (nem chamando o conteúdo da aba direto).
- No banco: `tests/admin/user-store.dbtest.ts` (5: inclusive com outra transação segurando o usuário) e
  `tests/auth/session-revocation.dbtest.ts` (3: hora exata, nunca para trás, sem criar documento).
- `tests/erp/connection-test.test.ts` (12) e `tests/erp/http.test.ts` (+2: nome com travessão ou emoji).
- `tests/erp/erp-changes.dbtest.ts` (+2) e `tests/erp/erp-provisioning.dbtest.ts` (+1): alteração e criação de outro
  ambiente não são aprovadas, canceladas, reenviadas nem retomadas.
- Catálogo de acessos: 580 chaves, 320 ações.

## 21. Entrada em produção (01/12/2026)

Decisão do titular: tirar a marcação de teste do ERP de produção, desligar o acesso rápido e apagar os dados de teste e
os fictícios. Só Hércules e Philippe são usuários reais; o restante da equipe será cadastrado depois.

| Onde | O que foi feito |
| --- | --- |
| INTEROS | `NEXT_PUBLIC_DEMO_MODE=false` em Production e Preview: a tela de login não mostra mais o acesso rápido (a variável é lida na compilação; vale a partir da publicação seguinte). `/api/health` informa `demoMode`. |
| INTEROS | Movimento de teste apagado: clientes, leads, propostas, contratos, cobranças, tarefas, atendimento, documentos, arquivos e os demais registros operacionais. Os eventos ficaram só os de configuração (usuários, permissões, ajustes, produtos e pacotes, índices). |
| INTEROS | Os 13 usuários fictícios foram excluídos, também do Supabase Auth. O que estava em nome deles (gestor de departamento, dono de indicador e de campanha, autor de artigo, aprovador de regra de comissão, cadastros financeiros) passou para o Hércules. As regras de comissão individuais e as sobreposições de permissão por usuário deles saíram, e as filas de atendimento ficaram sem membros. |
| INTEROS | Ficaram: os logins de Philippe e Hércules (administradores), configurações, a Gestão de Produtos (13 módulos e o pacote "Pacote Intercert 1", em definição, do Hércules) e 4 regras de comissão. Cópia completa antes da limpeza no esquema `interos_backup_20261129` (acesso só do `postgres`), apagada em 29/12/2026 se nada pedir o contrário. |
| ERP | `ERP_AMBIENTE=producao` em Production: credenciais de demonstração recusadas, sessões de demonstração derrubadas, acesso rápido fora e carga da demonstração bloqueada. `SHOW_DEMO_LOGIN` ficou só em Preview (homologação). |
| ERP | A demonstração sai do banco pela etapa `remover-demonstracao` da rota de instalação do ERP (regras-assumidas do ERP, §54): simulação antes, falha fechada se houver vínculo com empresa real, registro em `migration_runs`. A empresa da plataforma da demonstração sai junto: a rede de certificação fica sem efeito até a Intercert real ser cadastrada no ERP como plataforma. |

Conferência do titular (com login por senha): Administração › Integrações mostra "Ligado ao ERP de produção";
**Testar conexão** aceita as três credenciais (Licenças e módulos, Criação e vínculo de empresas, Torre de Controle);
**Conferir catálogo agora** importa o catálogo de produção; Administração › Empresas ERP abre vazia.

Depois da importação do catálogo de produção, o pacote "Pacote Intercert 1" (montado sobre o catálogo de homologação)
mostra "(fora do catálogo)" nos códigos que não existirem em produção. Ele só vai "À venda" com uma versão nova sem
esses códigos.

---

## 22. Módulos ERP por área (etapa 1, 11/12/2026)

Pedido do titular (11/12/2026): o cliente de teste Quantso via «Acesso não permitido» na área Fiscal do ERP. Para liberar
no INTEROS era preciso achar a unidade certa no catálogo completo, e a aba não deixava claro o que estava contratado.

| Item | Como ficou |
| --- | --- |
| 1. Problema | A aba Módulos ERP mostrava o catálogo técnico (53 módulos, 62 unidades vendáveis), e não as áreas do menu que a empresa vê no ERP. Liberar o Fiscal exigia saber os códigos (22.02, 22.05...) e entender dependências. A contagem "disponíveis" incluía itens que não dava para ligar (ex.: 02.09, que precisa de NF-e ou NFC-e, ainda não liberadas pelo ERP) |
| 2. Objetivo | Mostrar a empresa como o ERP mostra o menu: um cartão por área, com o que está ligado, o que dá para adicionar e o que o ERP ainda não liberou; ligar com um toque e enviar pela mesma revisão de sempre |
| 3. Requisitos funcionais | Cartões na ordem: Cadastros básicos, áreas com algo contratado (na ordem do ERP), as demais e «Outros recursos» (itens fora das áreas do menu). Cada cartão: estado («Ligado», «Não contratado», «Nenhum ligado»), contagem («N ligados · N para adicionar · N ainda não liberados pelo ERP») e alterações preparadas. Ao tocar: painel com 4 grupos (Ligados; Pode ligar agora; Precisa de outro item antes; Ainda não liberado pelo ERP), botão grande «Ligar», «Desligar», «Desfazer» e «Detalhes». Barra fixa «N alterações preparadas» com «Descartar» e «Revisar e enviar». «Ver catálogo completo (avançado)» abre a lista antiga; «Quando desligado» e «Controle no ERP» foram para «Configurações avançadas» |
| 4. Regras de negócio | A tabela de áreas é a do ERP (`translations.provisioningModules` do catálogo v2: chave, nome, tipos de empresa e unidades); o INTEROS não mantém tabela própria. «Pode ligar» segue a revisão do lote (`planLicenseChanges`): dependência obrigatória vendável entra junto («Liga junto: ...»); dependência obrigatória não vendável impede; grupo "basta um" sem opção ligada vira «Precisa de um destes» com «Ligar com ...»; se nenhuma opção do grupo é vendável, «que o ERP ainda não liberou». O filtro «Disponíveis para contratar» do catálogo completo e a contagem por módulo usam a mesma regra |
| 5. Casos especiais | Área de outro tipo de empresa (ex.: Gestão contábil numa loja) só aparece se houver algo contratado; tipo de empresa desconhecido mostra tudo. Códigos da tabela fora do catálogo são ignorados e área sem unidade conhecida sai. Catálogo gravado antes desta versão: a aba mostra o catálogo completo com um aviso até a conferência seguinte (item 10). Emissão de NF-e, NFC-e e NFS-e (04.01, 04.02, 04.03) aparecem em «Ainda não liberado pelo ERP» (aguardando a homologação no ERP); Substituição tributária e IBS/CBS (02.09, 02.14) ficam em «Precisa de outro item antes» até o ERP liberar 04.01 ou 04.02. O INTEROS não liga nada disso antes do ERP |
| 6. Fluxo do usuário | Ficha do cliente › Módulos ERP › cartão («+ Adicionar» ou «Ver e alterar») › «Ligar» › barra «1 alteração preparada» › «Revisar e enviar» › simulação do ERP, motivo e referência do contrato › «Confirmar e enviar ao ERP». O envio não mudou (seção 5.1) |
| 7. Papéis e permissões | Nenhuma chave nova: ver com `operacao.clientes.erp.ver`; preparar e enviar com `operacao.clientes.erp.alterar`. Sem ela, o painel fica só consulta e o servidor continua recusando o envio |
| 8. Estrutura de dados | Sem migration: a versão do catálogo em `erp_catalogs` ganhou o campo `areas` (lista ou `null` quando o ERP não publica a tabela). Versões antigas ficam sem o campo. O hash só muda quando há áreas, então as versões antigas mantêm o id |
| 9. APIs e integrações | Nenhuma chamada nova: a mesma leitura `GET /api/interos/v2/catalog`. O ERP documenta a tabela no contrato v2 (`contrato-interos-erp-v2.md`). O repositório do ERP não foi alterado |
| 10. Automações | Versão gravada sem o campo `areas`: a rotina de 5 minutos e a abertura da aba conferem o catálogo depois de 10 minutos (em vez de 6 horas). Se o ERP não publica a tabela, o campo fica `null` e a conferência volta às 6 horas. A versão nova que só acrescenta as áreas não avisa "catálogo mudou" (itens iguais) |
| 11. Relatórios | Nenhum novo |
| 12. Dashboards | Contagem por área nos cartões. [PROPOSTA] Torre de Controle agrupada por área |
| 13. Indicadores | [PROPOSTA] Adoção por área (quantas empresas têm cada área), na fase 12 (seção 15) |
| 14. Auditoria | Sem mudança: cada envio fica no histórico do cliente com autor, data, motivo, antes/depois e a referência da operação no ERP |
| 15. Segurança | A tela só prepara; nada vai ao ERP sem revisão e confirmação. Sem rota nova; a conferência de permissão e de escopo no servidor é a mesma |
| 16. Melhorias futuras | Etapa 2 (22.1). [PROPOSTA] Pedir ao ERP uma mensagem mais clara para área não contratada (hoje «Acesso não permitido») |

Testes: `tests/erp/areas.test.ts` (tabela, regra de oferta, ordem e filtro dos cartões, contagens, hash e conferência) e
`tests/erp/erp-catalog-areas.dbtest.ts` (versão antiga sem o campo, ERP sem a tabela e ERP passando a publicá-la).
Conferência visual no iPad e no computador com o ERP simulado (cartões, painel Fiscal, «Ligar», barra e revisão, sem
envio).

### 22.1 Etapa 2: preço, contrato e cobrança ao ligar

Pedido do titular (11/12/2026): ao ligar, a tela já mostra o preço e ajusta o contrato e a cobrança. O Fiscal continua
adicional (há empresa que não quer nem o fiscal); os pacotes não mudam.

O que já existia (conferido no código e, em produção, só por leitura em 11/12/2026):

- Preço por unidade do ERP: Gestão de Produtos (`product_modules`, seção 16). Em produção, nenhuma unidade com preço.
- Pacote: um («Pacote Intercert 1», em definição, R$ 150,00 por mês).
- Contrato: itens por produto; o vínculo com o ERP só aceita pacote (`ContractErpRef`). Em produção, nenhum contrato.
- Aditivo: exige assinatura por padrão, um aberto por contrato, e refaz as mensalidades futuras em aberto a partir da
  data (`rebuildFutureBillings`), sem mexer em boleto pago.
- Cobrança: mensalidade = total do contrato; sem valor proporcional; sem período de teste no financeiro.

Decisões do titular (12/12/2026, respostas às perguntas de 11/12/2026):

1. Assinatura: liga na hora, e o aditivo aparece para o cliente assinar.
2. Início da cobrança: na próxima mensalidade, com o valor cheio (sem proporcional).
3. Desligar: o valor sai da próxima mensalidade, sem devolução.
4. Item sem preço: liga como cortesia, com motivo.
5. Cliente sem contrato: liga sem cobrança, com o aviso «cliente sem contrato».

Teste (padrão não contestado): sem cobrança durante o teste; no fim, o ERP desliga sozinho e o INTEROS cria tarefa para
o vendedor.

#### Etapa 2a (12/12/2026): o preço aparece ao ligar

Só mostra; o contrato e a cobrança ainda não mudam sozinhos.

| Onde | O que aparece |
|------|---------------|
| Cabeçalho da visão por área | Contrato que recebe o que for ligado (número, mensalidade e pacote) ou o aviso «Cliente sem contrato: o que for ligado agora fica sem cobrança». |
| Painel da área («Pode ligar agora» e «Precisa de outro item antes») | Preço de cada item: «R$ 49,90/mês · implantação R$ 100,00», «Incluído no pacote X» ou «Sem preço cadastrado: liga como cortesia» (também «Preço sob consulta», «Preço em definição», «Sem preço vigente hoje», «Descontinuado»). Na linha «Liga junto», o preço das obrigatórias que entram junto. |
| Rodapé do painel e barra de alterações | Soma do que foi preparado, com as obrigatórias que entram junto: «+R$ 49,90 por mês e implantação de R$ 100,00 · 1 sem preço (cortesia)». |
| Revisão | Seção «Valores» do plano completo (pedido e dependências), mensalidade a mais, implantação (uma vez), o aviso de que o aditivo é feito quando o ERP confirmar (2b-1) e, para cortesia, o lembrete do motivo. «Referência do contrato» já vem com o número do contrato. |

Regras (`src/domain/erp/pricing.ts`, servidor em `src/server/erp/commercial.ts`):

- Preço avulso vigente hoje da Gestão de Produtos (`sellingPrice`): só ficha «À venda» com versão vigente. Por quantidade
  ou por faixa, a mensalidade de 1 unidade.
- O que está nas unidades do pacote do contrato (`erp.units`) aparece como incluído e não é somado.
- Contrato que recebe: valendo (assinado, aguardando pagamento, pago, liberado ou pendência — as mesmas situações que
  aceitam aditivo, `AMENDABLE_CONTRACT_STATUSES`), recorrente e que não seja venda simples; havendo mais de um, o que já
  tem pacote do ERP e, depois, o mais novo.
- Soma: o que liga agora, na data ou ao efetivar um teste; teste fica sem cobrança; desligar não entra (os itens do
  contrato ainda não têm preço por unidade).
- Permissões: preços só para quem tem «Visualizar valores» (`financeiro.valores.ver`); número do contrato só para quem vê
  o contrato no Financeiro (tela e escopo); mensalidade do contrato exige também «Valores do contrato». Sem a permissão,
  a tela fica sem preço nenhum (o servidor nem lê).
- Falha ao ler preços não derruba a aba: ela só fica sem os preços.

Testes: `tests/erp/pricing.test.ts` (regra, soma e obrigatórias que entram junto) e `tests/erp/commercial.test.ts`
(permissões).

#### Etapa 2b-1 (12/12/2026): módulo cobrado ligado vira aditivo

Respostas do titular (12/12/2026) às dúvidas da 2b:

1. Cliente que não assina o aditivo: o módulo continua ligado e cobrando; depois de 7 dias sem assinatura, o INTEROS cria
   tarefa para o vendedor (2b-2).
2. O aditivo começa com envio manual: o Financeiro envia ao cliente e registra a assinatura. A Clicksign para aditivos
   fica para depois.
3. Implantação: como hoje — cobrada uma vez, à parte, no próximo vencimento.

Padrões informados sem objeção: o aditivo só nasce depois que o ERP confirma (alteração «aplicada»); com mais de um
contrato, vale o mesmo da 2a (o que já tem pacote do ERP; depois, o mais novo).

Como funciona (`src/domain/erp/contract-sync.ts` decide; `src/server/erp/contract-sync.ts` executa, chamado por `finish`
em `src/server/erp/changes.ts`):

- Quando: logo depois que o ERP aplica a alteração. Nunca na licença inicial (é o que a empresa já usava) nem em
  alteração anterior a esta etapa. Uma vez por alteração: `contractSync` é reservado em transação antes de qualquer efeito.
- O que entra: o que LIGA (de desligado ou em teste para ligado, ou «ligar na data») e tem preço avulso vigente. Já no
  contrato, sem preço (cortesia) e em teste não entram.
- Item: um por módulo, com o produto do ERP do contrato (o item do pacote; sem pacote, o primeiro item de um produto da
  categoria ERP), 1 unidade, preço de tabela sem desconto, nome «<produto> — módulo <nome>» e a origem
  `erp: { kind: "modulo", unit, unitName, priceVersion, changeId }`.
- Aditivo: vigência hoje (ou a data de «ligar na data»), motivo com os módulos e o da alteração, autor = quem fez a
  alteração (o aprovador, quando outra pessoa aprovou). Gerado para assinatura e aplicado na hora
  (`appliedBeforeSignature`); a mensalidade em aberto ainda não vencida a partir da vigência é refeita com o novo valor e
  a implantação vira cobrança avulsa no próximo vencimento (o mesmo `rebuildFutureBillings` dos aditivos). Contrato sem
  signatários: aplicado sem assinatura.
- Assinatura depois: o cartão «Aditivos» do contrato mostra «Aplicado» + «Aguardando assinatura» e o botão de registrar a
  assinatura (evidência obrigatória). Com todas registradas, o aditivo continua «aplicado» e ganha a data da assinatura.
- Comissões: o item do módulo ganha o início por aditivo (`since`), como item novo de qualquer aditivo.
- Identidade do item: o pacote e cada módulo usam o mesmo produto, então o item é identificado pelo produto e pela origem
  do ERP (`contractItemKey`). Isso também corrigiu o aditivo feito pelo Financeiro, que perdia a origem do pacote: a
  edição de itens leva a chave da origem (`erpKey`); tela antiga, sem a chave, segue a ordem dos itens do mesmo produto.

O que fica com o Financeiro (tarefa para o gestor do Financeiro, com os módulos, valores e o número do contrato):

| Situação | Resultado na aba Módulos ERP |
|----------|------------------------------|
| Outro aditivo do contrato em andamento | «Com o Financeiro»: inclui o módulo depois dele |
| Contrato sem item do ERP | «Com o Financeiro»: faz o aditivo escolhendo o produto |
| Contrato ainda não assinado (aguardando contrato ou assinatura) | «Com o Financeiro»: inclui o módulo antes da assinatura |
| Módulos cobrados que ligam em datas diferentes | «Com o Financeiro»: um aditivo por data |
| Erro inesperado (o aditivo criado e não aplicado é cancelado; aplicado, fica e a tarefa pede conferir as cobranças) | «Ajuste com erro» |
| Módulo cobrado à parte desligado no ERP com outro aditivo em andamento (2c) | «Com o Financeiro»: tira o módulo depois dele |
| Desligamento agendado de módulo cobrado à parte (2c-2) | Sai do contrato na data, pela rotina diária |

Sem cobrança: cliente sem contrato valendo («Sem contrato: ligou sem cobrança», sem tarefa — decisão 5) e alteração sem
nada a cobrar («Nada a cobrar: 1 sem preço (cortesia)…»). A cortesia não entra no contrato (não gera aditivo para
assinar um item de valor zero); o motivo fica na alteração.

Permissões: o resultado aparece no histórico da aba Módulos ERP e no resultado do envio só com a situação e o texto (sem
valores e sem número do contrato, que exigem o Financeiro); os valores ficam no contrato e na tarefa do Financeiro.

Testes: `tests/erp/contract-items.test.ts` (identidade e origem dos itens), `tests/erp/contract-sync.test.ts` (decisão) e
`tests/erp/contract-sync.dbtest.ts` (fluxo com o ERP simulado: aditivo aplicado, mensalidade refeita, implantação à
parte, assinatura depois, sem repetir, licença inicial, cortesia, sem contrato, aditivo em andamento, desligado e
aditivo do Financeiro que mantém as origens).

- Resolvido em 30/12/2026 (etapa 2c, decisões 3 e 4): a mensalidade com boleto já emitido fica como está nos aditivos do
  ERP, e o módulo com implantação gera tarefa para o gestor da Implantação.
- [NÃO CONFERIDO] O preço é o da tabela no dia em que o ERP aplica (não o do dia da revisão); a diferença só aparece se a
  tabela mudar entre a revisão e a aplicação.

#### Etapa 2b-2 (12/12/2026): aditivo sem assinatura

Resposta 1 do titular: o módulo segue ligado e cobrando; depois de 7 dias sem a assinatura do cliente, tarefa para o
vendedor.

- Varredura diária «Contratos parados» (`contratos_alertas`, `contractAlerts` em `src/server/finance/alerts.ts`): aditivo
  que já vale e espera a assinatura (`appliedBeforeSignature`, sem `signedAt`), num contrato que segue valendo, há mais de
  N dias desde o envio para assinatura vira a tarefa «Assinatura do aditivo: <cliente> (<número do aditivo>)» para o
  vendedor (o do contrato; senão o dono da oportunidade; senão o dono comercial do cliente; senão o gestor de vendas),
  com os signatários pendentes. Mesma prioridade e prazo do follow-up de contrato (alta, 8 horas).
- Uma tarefa por aditivo: rodar de novo não repete, nem depois de concluída (título com o número do aditivo no processo
  do contrato). Aditivo assinado, cancelado ou de contrato cancelado não gera tarefa.
- Prazo: «Aditivo sem assinatura (dias)» em Configurações › Gate financeiro › Alertas de contratos parados
  (`financeiro_alertas.diasAditivoSemAssinatura`, padrão 7, de 1 a 90). Configuração salva antes desta etapa usa o
  padrão.
- A tarefa do vendedor não leva valores (só o número do aditivo, as datas e quem falta assinar).
- Ficha do cliente (Visão geral › Pendências): «Aditivo <número> — Já vale · aguardando a assinatura do cliente · N
  assinatura(s) pendente(s)», com o link do contrato. Só com a seção Financeiro da ficha e só dos contratos no escopo do
  usuário; o servidor manda só número, contrato, data e quantidade de assinaturas pendentes (o aditivo inteiro, com os
  valores, não sai do servidor).

Testes: `tests/finance/amendment-signature-alerts.dbtest.ts` (prazo, vendedor, sem repetir, assinado e cancelado de fora,
ficha do cliente com e sem a seção Financeiro) e `tests/clients/overview-model.test.ts` (pendência na Visão geral).

#### Etapa 2c (30/12/2026): desligar módulo e fim do teste grátis

Respostas do titular («concordo com recomendado» nas 4 perguntas):

1. Desligar módulo cobrado à parte: o INTEROS tira do contrato sozinho, por aditivo de retirada **sem assinatura** do
   cliente, que vale na hora; fica registrado quem pediu e o motivo. A próxima mensalidade ainda não paga já vem sem o
   módulo; o que já foi pago não é devolvido.
2. Fim do teste grátis: tarefa para o vendedor **3 dias antes** de o teste acabar; se o módulo desligar sem o cliente
   contratar, outra tarefa no dia (2c-2).
3. Boleto já emitido no banco: fica como está e a mudança entra no boleto seguinte. Ao desligar, o cliente paga esse
   boleto com o módulo incluído. Vale para ligar e para desligar.
4. Módulo com implantação (ex.: Cotações): o gestor da Implantação recebe tarefa para agendar com o cliente.

Regra padrão informada sem objeção: desligar unidade que vem no pacote não muda o valor (o pacote tem preço fechado).

##### 2c-1: desligar módulo cobrado à parte, boleto já emitido e implantação

Mesma rotina da 2b (`decideErpContractSync` decide; `syncContractForErpChange` executa, uma vez por alteração aplicada):

- O que sai: módulo AVULSO do contrato (item `erp.kind: "modulo"`) cuja unidade o ERP desligou (desligado, suspenso,
  expirado ou somente leitura), inclusive a ativação agendada desfeita. Unidade do pacote não sai (`withoutErpModules`).
- Aditivo de retirada: o contrato sem o item, vigência hoje, `requiresSignature: false`, aplicado na hora, `source: "erp"`
  e `erpTurnedOff` com as unidades; autor = quem fez a alteração (o aprovador, quando outra pessoa aprovou) e motivo =
  os módulos e o motivo da alteração. O cartão «Aditivos» do contrato mostra «módulo desligado no ERP · vale desde a
  aplicação» e «sem assinatura do cliente».
- A mesma alteração liga e desliga: primeiro o aditivo de inclusão, depois o de retirada (o contrato é relido entre os
  dois). O resultado na aba junta os dois textos e fica com a situação mais grave.
- Outro aditivo em andamento, ou contrato que ficaria sem itens: tarefa «Tirar do contrato o módulo desligado no ERP»
  para o Financeiro. Erro: tarefa com o erro e «Ajuste com erro».
- Implantação do módulo que saiu ainda em aberto (ligou e desligou antes de pagar): nada é cancelado sozinho — tarefa
  «Conferir a implantação do módulo desligado no ERP» para o Financeiro, com a cobrança e o valor.
- Desligamento agendado: sai na data, pela rotina diária da 2c-2 (abaixo). O resultado da alteração avisa a data.
- Boleto já emitido (decisão 3): no refazimento das mensalidades de um aditivo do ERP (`rebuildFutureBillings`), a
  mensalidade que já tem boleto (registrado à mão ou pelo banco), com emissão em dúvida ou em andamento
  (`boletoAlreadyIssued`) não é cancelada nem refeita: fica em `billingsRebuilt.keptIssued`, com nota na cobrança, e a
  mudança entra na seguinte. O início do item novo (`since`, comissões) também pula a mantida. Os aditivos feitos pelo
  Financeiro seguem como antes (refazem a mensalidade, baixando o boleto no banco quando conectado).
- Implantação (decisão 4): módulo cobrado com implantação que liga (aditivo, Financeiro ou cliente sem contrato) gera a
  tarefa «Agendar a implantação: <módulos> — <cliente>» para o gestor da Implantação, uma por alteração
  (`src/server/erp/tasks.ts`, id fixo), sem valores, no processo do contrato quando houver. Em teste, não.
- Revisão da aba Módulos ERP (quem vê valores): o módulo cobrado à parte que vai desligar aparece com o aviso de que sai
  do contrato (agora, ou na data do desligamento agendado); o texto do que liga diz que o valor entra na próxima
  mensalidade ainda sem boleto emitido e, com implantação, que a Implantação recebe a tarefa. «O cliente assina depois»
  só aparece quando o aditivo de inclusão exige assinatura.

Testes: `tests/erp/contract-sync.test.ts` (o que sai agora e na data, implantação), `tests/erp/contract-items.test.ts`
(itens da retirada), `tests/finance/billing-emission.test.ts` (boleto já com o cliente) e
`tests/erp/contract-sync.dbtest.ts` (retirada sem assinatura, boleto emitido mantido e a seguinte sem o módulo,
implantação em aberto, ligar de novo, desligamento agendado e tarefas da Implantação).

##### 2c-2: rotina diária das licenças

Varredura diária «Licenças do ERP» (`licencas_erp`, em Automações), para as empresas vinculadas no ambiente do ERP
configurado. O que decidir fica em `planLicenseSweep` (`src/domain/erp/license-sweep.ts`); a rotina, em
`src/server/erp/license-sweep.ts`. Roda antes da emissão de boletos.

- Teste grátis que acaba em até 3 dias (decisão 2): tarefa para o vendedor do cliente (ou o CS; sem nenhum, fica em
  Vendas sem responsável), «Teste grátis de <módulo> acaba em <data> — <cliente>», com prazo no fim do teste. Uma por
  unidade e data de fim: prorrogar o teste gera outra para a data nova.
- Teste que acabou sem contratar: o item continua «em teste» com o fim já passado (contratar troca o estado por uma
  versão nova). Outra tarefa, «Teste grátis de <módulo> acabou sem contratar — <cliente>», no dia em que o módulo
  desliga (o teste vale até 23:59 do último dia; a rodada da manhã seguinte avisa). Teste que acabou há mais de 7 dias
  não gera tarefa (a rotina não remexe no passado).
- Desligamento agendado que chegou à data, de módulo cobrado à parte no contrato: aditivo de retirada sem assinatura
  (a mesma retirada da 2c-1, `removeErpModules`), com o autor e o motivo da alteração que agendou e a data no motivo.
  Sem a alteração (licença antiga), o autor é a rotina. Outro aditivo em andamento: tarefa do Financeiro, uma só (a
  rotina tenta de novo nos dias seguintes e tira o módulo assim que o aditivo acabar). Data há mais de 31 dias: não
  tira sozinho.
- Tarefas com id fixo: rodar de novo, ou duas rodadas ao mesmo tempo, não repete. Vínculo encerrado: nada a fazer.
- Fora do escopo: teste da empresa inteira (`trial` da licença, que as telas do INTEROS não usam).

Testes: `tests/erp/license-sweep.test.ts` (o que cada licença pede no dia) e `tests/erp/contract-sync.dbtest.ts`
(tarefas do teste que acaba e acabou, sem repetir; retirada na data com o autor da alteração que agendou).

## 23. Depois da homologação (14/12/2026)

### 23.1 Melhorias do ERP compatíveis (PR #23 do ERP)

O ERP passou a usar os nomes do catálogo 2.0.0 nos textos de impactos, avisos e recusas. Também passou a mandar o
`nextTransitionAt` sempre em UTC com milissegundos e a esperar até 2 s por uma transição em andamento antes de responder
uma leitura. Nada muda no INTEROS:

- impactos são lidos pelas marcações (`blockers`, `obligations`, `policy`, `cascadedFrom`, `integrationsAffected`) e
  recusas pelo código (`dependency_missing`, `kind_not_supported`), nunca pelo texto;
- o `nextTransitionAt` só é exibido, no dia de São Paulo;
- o tempo-limite das leituras é 25 s.

O ERP publicou em 14/12, às 21:59 UTC. A primeira leitura do INTEROS depois disso (15/12, 00:05 UTC) voltou toda com
200.

### 23.2 Datas do ERP no dia de São Paulo (PR #111)

O ERP manda instantes em UTC. Recortar o texto (`slice(0, 10)`) dava o dia seguinte para o que acontece depois das
21h em Brasília. A correção, com `formatDate` e `dateKey` de `src/lib/format.ts`, cobre:

- a Torre: "Desligado em …" e o período de "Ver os 30 dias antes de …". A desativação mais recente de um bloco passa
  a ser escolhida pelo tempo, e não pela ordem do texto, porque UTC e o fuso do retrato se misturam;
- as tarefas de pedido de módulo e de limite: "O ERP avisou em …";
- o mês da tarefa de limite (`monthOf`), que evita repetir a tarefa no mesmo mês.

Testes em `tests/erp/status-tower.test.ts`, `tests/erp/erp-events.test.ts` e `tests/erp/erp-events.dbtest.ts`. Os
quatro testes novos falham sem a correção.

### 23.3 Aviso do ERP de antes do vínculo (PR #113)

Recomendação do ERP de 12/12, deixada fora da versão da rodada. Quando o INTEROS não responde, o ERP repete o aviso
por horas (até 12 tentativas). Uma entrega atrasada de quando a empresa ainda não era deste cliente (antes de vincular,
ou num vínculo anterior já encerrado) virava linha no histórico, tarefa comercial e "último aviso" em Empresas ERP de
quem não tinha a empresa.

Agora o aviso com data mais de 5 minutos anterior ao vínculo ativo fica registrado como "ignorado", sem cliente, com o
resultado "Aviso de …, anterior ao vínculo com o cliente (…): registrado sem efeito." A folga de 5 minutos, a mesma da
assinatura, cobre a diferença de relógio entre os dois sistemas e a criação pelo INTEROS, em que o vínculo é gravado
segundos depois de o ERP criar a empresa. Um cliente desvinculado e vinculado de novo também deixa de receber as
entregas atrasadas do vínculo anterior: ficam registradas, sem efeito. O aviso diário "ERP sem licença nova" não muda,
porque já é só informativo.

Na mesma mudança, as datas do ERP passaram a ser comparadas pelo instante, não pelo texto (regra de "Datas" em
`docs/arquitetura.md`): o último evento e o último aviso guardados no vínculo, que Empresas ERP mostra, e o aviso
diário mais recente. Pelo texto, "…09:30-03:00" (12:30 UTC) vinha antes de "…12:00Z", e "…12:00:00Z" depois de
"…12:00:00.500Z". O `latestInstant` da Torre foi para `src/lib/format.ts`, para servir a outras telas.

Testes: 4 de unidade em `tests/erp/erp-events.test.ts`, 2 de `latestInstant` em `tests/lib/format.test.ts` e 3 de
banco em `tests/erp/erp-events.dbtest.ts`. Os 3 de banco falham sem a correção. Nos testes de banco que já existiam, a
data do vínculo foi recuada para antes dos avisos, que têm datas fixas.

## 24. Assistente de criação: unidade travada por dependência (15/12/2026)

**Problema.** Na primeira criação de empresa real (11/12), o assistente "Criar empresa no ERP" deixou marcar 12.01 Loja
virtual, 02.09 Substituição tributária e 02.14 Configuração IBS e CBS. As três dependem da emissão de nota (04.01 NF-e
ou 04.02 NFC-e), que o ERP de produção ainda não libera. O assistente incluía a 04.01 como dependência sem avisar, e
só o servidor recusava, na revisão. Os pontos de partida "Depósito de bebidas e distribuidora" e "E-commerce" já
vinham com a Loja virtual (e a 12.09 Cupons promocionais, que a exige) e falhavam do mesmo jeito.

**Regra.** A mesma da aba (`unitOffer`, `src/domain/erp/areas.ts`, seção 22), para uma empresa nova, sem nada ligado:
- unidade não liberada no ERP, ou que depende de uma não liberada (direto, em cadeia ou num grupo "basta um" sem
  alternativa liberada), não pode entrar;
- `offerBlockReason` escreve o motivo: "Depende de 04.01 Emissão de NF-e, ainda não liberada no ERP." No "basta um",
  com "ou" entre as alternativas.

**Onde vale.**
- **Pontos de partida** (`packageUnits`): deixam de fora as travadas. O assistente lista o que ficou de fora e por quê;
  a Gestão de Produtos também.
- **Etapa 2 do assistente:** a unidade travada aparece bloqueada, com o motivo escrito embaixo (no iPad não há "passar
  o mouse"). Uma seleção antiga com unidade travada não deixa seguir, e "Tirar da seleção" a remove.
- **Servidor:** a conferência antes de chamar o ERP (`planLicenseChanges`) continua igual, como última barreira.

Quando o ERP liberar a emissão de nota, o catálogo novo destrava tudo sozinho.

## 25. Planilha de cadastro de produtos (15/12/2026)

**Problema.** A equipe monta o cadastro (produtos, equipamentos, roteiros de implantação, fichas e preços dos módulos
do ERP e pacotes) fora do sistema, numa planilha. Passar isso tela a tela é lento, e a cópia à mão erra preço, código e
vínculo entre os registros.

**O que foi feito.** O modelo de planilha 1.0 e o importador em Administração › Produtos › **Importar planilha**:

0. **Baixar modelo** (cabeçalho da página e passo 1 da janela): o modelo gerado na hora, com o cadastro atual ou em
   branco (seção 25.1).
1. Escolher ou arrastar o .xlsx preenchido.
2. **Prévia**, por aba: o que será criado, o que será alterado (de → para, campo a campo) e o que fica igual. Mostra os
   erros com aba, linha, coluna e campo, os avisos e as observações da equipe (colunas "Observações para o time do
   INTEROS").
3. **Gravar N registros**, só com a prévia sem erros. O relatório final traz os criados, os alterados, os sem mudança e
   as falhas.

| Aba | O que grava | Como encontra o registro que já existe |
| --- | --- | --- |
| Produtos | Produto do catálogo (com o campo novo **Código**) e perfil fiscal | Pelo código. Produto sem código no INTEROS é encontrado pelo nome e recebe o código |
| Equipamentos | Item de estoque e vínculo com o produto (unidades por produto vendido) | Pelo SKU. Item sem SKU no INTEROS é encontrado pelo nome e recebe o SKU |
| Implantação | Roteiro de implantação: tarefas e checklist por fase. Roteiro que já existe mantém o prazo total e as fases sem tarefa. Roteiro novo usa o maior prazo de implantação dos produtos que o usam; sem prazo nos produtos, a soma do maior prazo de cada fase (de 1 a 365 dias) | Pelo nome |
| Módulos ERP | Ficha comercial e versão de preço | Pelo código da unidade comercial |
| Pacotes ERP | Pacote, versão, situação e venda pelo Portal do Contador | Pelo nome, sem diferença de acento e maiúsculas |

**Regras de negócio.**

1. A planilha manda no que ela traz. O que vier preenchido substitui o valor atual, e campo opcional vazio fica vazio. A
   prévia mostra cada de → para antes de gravar. Registro que não está na planilha não é tocado: a importação nunca
   apaga nem desativa sozinha. Para desativar um produto, responda Não em "Ativo?".
2. Preço igual ao vigente não cria versão. Preço diferente cria versão a partir da data em "Preço vale a partir de";
   vazia, vale de hoje. As regras de versão são as da seção 16: nada no passado e nada no mesmo dia de uma versão que já
   existe. Para corrigir um preço gravado hoje, cancele a versão de hoje na ficha do módulo ou do pacote e importe de
   novo.
3. Importar a mesma planilha de novo não muda nada. Uma gravação interrompida se completa importando o mesmo arquivo,
   sem duplicar.
4. Conflito é erro, nunca palpite. São erros:
   - código ou nome repetido na planilha;
   - nome igual ao de um produto do INTEROS com outro código;
   - equipamento com outro SKU;
   - produto, roteiro ou módulo que não existe;
   - módulo fora do catálogo do ERP em uso;
   - módulo à venda que o ERP ainda não vende, ou sem preço;
   - pacote à venda sem versão;
   - mudar "Controla nº de série?" de item com saldo ou reserva.
5. As colunas F a K de Pacotes ERP vêm com os pacotes de partida e sem preço. Preencha a mensalidade ou responda Não em
   "Usar este pacote?".

**Prévia e gravação sem estado no servidor.** A prévia devolve uma impressão digital do plano: hash do arquivo, dia e
o que será gravado. Na gravação, a tela reenvia o arquivo e o servidor lê tudo de novo e recalcula o plano com o
cadastro do momento. Só grava se a impressão for a mesma da prévia. Se alguém alterou um registro ou o dia virou, a
resposta é "gere a prévia de novo". Cada registro passa pelo mesmo serviço da tela correspondente, com as mesmas regras
e a mesma auditoria. Não há transação única: uma falha entra no relatório e o resto segue. A ordem de gravação é
roteiros, produtos, equipamentos, módulos e pacotes, para que cada registro encontre aquele de que depende.

**Papéis e permissões.** O botão e as duas ações (prévia e gravação) exigem `admin.produtos.importar` (sensível; padrão:
administrador). Cada gravação exige também a permissão da tela correspondente. Sem ela, a linha vira erro na prévia,
com o nome da permissão que falta:

- roteiros: `implantacao.checklists.criar` / `.editar`;
- produtos: `admin.produtos.criar` / `.editar` / `.ativar`;
- perfil fiscal: `financeiro.faturamento.configuracao.editar`;
- equipamentos: `operacao.estoque.itens.editar`;
- módulos: `admin.produtos.modulos.editar` (ficha) e `.precificar` (preço);
- pacotes: `admin.produtos.pacotes.editar`.

**Segurança.**

- Só .xlsx de até 1,5 MB, conferido na tela e no servidor. O corpo das Server Actions passou de 1 MB para 2 MB.
- O zip é conferido antes de abrir:
  - recusa .xls antigo, arquivo com senha e zip64;
  - aceita até 500 entradas e 40 MB descompactados;
  - cada entrada é descompactada de verdade e o tamanho é conferido (protege contra arquivo-bomba com cabeçalho falso).
- Só as abas e faixas de linhas do modelo são lidas.
- Fórmula vale pelo resultado. Os cabeçalhos são conferidos: coluna movida ou renomeada vira erro que aponta a coluna,
  em vez de gravar o dado no campo errado.
- Os textos têm limite de tamanho, e a página tem tempo máximo de 300 s.

**Auditoria.** Cada registro gera o evento da sua tela: `product.updated`, `fiscal.product_updated`,
`stock.item_created`/`updated`, `product_module.updated`, `product_price.created` e `product_package.*`. A importação
gera também o resumo `product_import.applied`, com arquivo, hash, autor, contagens por aba e falhas. Os roteiros de
implantação não têm evento por registro, como na tela deles.

**Testes.**

- `tests/products/import.test.ts`, 25 testes sem banco: células, conferência do zip, leitura real com ExcelJS,
  estrutura, produtos, roteiros, equipamentos, módulos, pacotes, permissões e impressão digital.
- `tests/products/import.dbtest.ts`, 5 testes de banco:
  - cadastro vazio: grava tudo com os vínculos e o resumo;
  - a mesma planilha de novo: nada muda;
  - alteração: atualiza o produto e cria versão de preço futura. A versão no mesmo dia é recusada;
  - adicionais sugeridos do pacote: a planilha não os apaga, e a versão que ela cria herda os da versão que valia
    (seção 26);
  - modelo baixado com o cadastro atual e importado de volta: os registros gravados não mudam (seção 25.1).

**Limitações e próximos passos.**

- Não há desfazer. A correção é uma nova importação ou o ajuste na tela, e o relatório e os eventos dizem o que foi
  gravado.
- Os roteiros de implantação não têm auditoria por registro.
- Duas pessoas gravando o mesmo arquivo no mesmo instante podem criar em dobro um produto novo. A unicidade do código é
  conferida como na tela, sem trava entre gravações. O botão fica travado durante a gravação, o que evita o clique
  duplo de uma mesma pessoa.
- A planilha não mostra nem altera os adicionais sugeridos do pacote (seção 26): eles são editados na tela de Pacotes.

### 25.1 Baixar modelo (15/12/2026)

**Problema.** O modelo 1.0 era um arquivo enviado à equipe. Ele desatualiza quando o catálogo do ERP muda: a
importação avisa e recusa os módulos que saíram do catálogo, e os módulos novos nem aparecem. Além disso, vem vazio,
então não serve para revisar ou alterar em massa o que já está cadastrado.

**O que foi feito.** O botão **Baixar modelo** no cabeçalho de Administração › Produtos, ao lado de Importar
planilha, e no passo 1 da janela de importação. O arquivo é gerado na hora, do catálogo do ERP em uso, em duas
versões:

| Versão | Rota | Arquivo | Para quê |
| --- | --- | --- | --- |
| Com o cadastro atual | `GET /api/produtos/modelo` | `INTEROS_cadastro_produtos_AAAA-MM-DD.xlsx` | Revisar ou alterar em massa e importar de volta |
| Em branco | `GET /api/produtos/modelo?modelo=vazio` | `INTEROS_modelo_cadastro_produtos.xlsx` | Cadastrar do zero ou enviar a quem não deve ver preços e cadastros |

O gerador (`src/server/products/import/template*.ts`) usa o mesmo layout que o importador lê (`layout.ts`) e confere
cada coluna e faixa de linhas antes de entregar. Se as duas pontas divergirem, a geração falha em vez de entregar um
arquivo que não volta. O Leia-me diz de onde veio o arquivo (catálogo e data de geração), o que veio e os avisos.

**Fluxo.**

1. Baixar modelo → **Com o cadastro atual** ou **Em branco**. O botão mostra "Gerando planilha…" enquanto o servidor
   monta o arquivo. Uma falha vira aviso na tela, sem salvar arquivo de erro.
2. Abrir pela aba Leia-me: resumo do que veio, avisos e o quadro de situação de cada aba (Corrigir e Atenção).
3. Alterar, acrescentar linhas e importar pela janela (passo 2). A prévia mostra só o que mudou.

**Garantia da ida e volta.** Baixar com o cadastro atual e importar sem mexer não muda nada. As exceções são avisadas
no Leia-me ("Avisos deste arquivo") e na nota da célula:

- Produto sem código recebe um código sugerido a partir do nome (ERP Intersys → ERP-INTERSYS, sem repetir os já
  usados). Na importação, ele é encontrado pelo nome e recebe o código, e a prévia mostra a mudança. Para usar outro
  código, troque na planilha antes de importar.
- Produto ligado a um roteiro que não existe mais vem com a coluna vazia. Importar desfaz o vínculo quebrado, e a
  prévia mostra a mudança.
- O que o perfil não vê não vem e, por não vir, não muda na importação:
  - equipamentos, sem `operacao.estoque.ver`;
  - roteiros, sem `implantacao.checklists.ver`;
  - natureza fiscal, sem `financeiro.faturamento.configuracao.ver`;
  - fichas de módulos, sem `admin.produtos.modulos.ver`;
  - pacotes, sem `admin.produtos.pacotes.ver`.
- O que não cabe no modelo fica como está:
  - mais de 200 produtos (vêm os primeiros pela ordem do catálogo);
  - mais de 600 linhas de roteiros ou 300 de equipamentos (cada roteiro e cada equipamento vem inteiro ou não vem);
  - mais de 10 pacotes (vêm os à venda, depois os em rascunho, depois os descontinuados);
  - preço por faixa com mais de 3 faixas ou sem a última faixa aberta (a ficha vem sem o preço);
  - roteiro sem tarefa nem checklist e equipamento sem vínculo com produto da planilha.
- Não vem a ficha de módulo que a planilha não consegue representar de forma válida: à venda sem o ERP vender, à venda
  sem preço ou exigindo módulo fora do catálogo do ERP em uso.
- Vem com "Usar este pacote?" = Não, com o motivo na nota, o pacote sem versão ativa, com módulo fora do catálogo ou
  com composição inválida. Os pacotes de partida do ERP ainda não criados também vêm com Não.
- Preço: vem a última versão não cancelada. Se ela é agendada, a data vem em "Preço vale a partir de". Se já vigora, a
  data fica vazia, porque a importação compara o preço, não a data.

**Ajustes no importador para a ida e volta.**

- Roteiro que já existe mantém o prazo total e as fases sem tarefa. Antes, o prazo era recalculado e a fase vazia
  sumia.
- O vínculo do equipamento é comparado pelo produto e pelas unidades, não pelo nome guardado no vínculo. Renomear um
  produto não faz os equipamentos dele parecerem alterados.
- SKU, fabricante, modelo e local vazios no cadastro e na planilha contam como iguais.

**Papéis e permissões.** Baixar exige a mesma chave de importar, `admin.produtos.importar` (sensível): quem importa
precisa do arquivo, e o arquivo com o cadastro atual leva preços, comissões e dados fiscais. Cada parte além dos
produtos depende também da permissão de ver a tela dela (lista acima). Se surgir quem precise só consultar a planilha,
sem importar, o caminho é uma chave própria (por exemplo, `admin.produtos.exportar`).

**Segurança.** A rota só lê. Sem sessão, responde 401; sem a permissão ou com a trava de sessão, 403. Nada é gravado,
e a resposta vai com `Cache-Control: no-store`. A proteção das colunas automáticas não tem senha: evita edição
acidental, não é controle de acesso.

**Auditoria.** O download não gera evento, como a exportação de relatórios. Se for preciso saber quem levou a planilha
com preços, o próximo passo é um evento `product_import.template_downloaded`.

**Desempenho.** O arquivo tem cerca de 290 KB. Com os dados de demonstração (12 produtos, 8 roteiros e 1 pacote), leva
cerca de 0,4 s para gerar. A rota tem `maxDuration` de 60 s.

**Testes.**

- `tests/products/template.test.ts`, 8 testes sem banco:
  - ida e volta com um cadastro variado: fases fora de ordem e vazias, equipamento de dois produtos, os três modelos de
    preço, versão agendada, faixas que não cabem, pacotes com versão agendada, cancelada e com módulo fora do catálogo;
  - formato das células (percentual, NCM, data, segmentos e fases);
  - Leia-me e avisos;
  - uma alteração na planilha aparece sozinha na prévia;
  - perfil sem permissão de ver as telas;
  - roteiro apagado;
  - modelo em branco;
  - código sugerido.
- `tests/products/import.dbtest.ts`: a ida e volta a partir do banco (seção 25).
- Conferido no LibreOffice: nenhum erro nas 4.710 fórmulas, em branco e com dados.
- Conferido no navegador:
  - download das duas versões;
  - "Gerando planilha…";
  - falha sem salvar arquivo;
  - tela de celular;
  - prévia da ida e volta com os dados de demonstração: nenhum erro, só os códigos sugeridos.

**Limitações.**

- 200 produtos e 10 pacotes por arquivo. O que passar fica como está, com aviso.
- Não há filtro (por categoria, por exemplo): vem todo o cadastro que o perfil vê.
- O código sugerido é derivado do nome. Para outra convenção, troque na planilha antes de importar.

## 26. Aplicar pacote na aba Módulos ERP (19/12/2026)

**Problema.** Liberar os módulos de um cliente era marcar um a um na aba Módulos ERP, de memória ou com uma lista ao
lado. É lento e erra: fica faltando um módulo do pacote vendido, ou entra um que o cliente não contratou. O INTEROS já
tinha o pacote em três lugares que não conversavam com a aba: os pontos de partida em código (`ERP_PACKAGES`), o
pacote comercial do cadastro (Administração › Produtos › Pacotes) e o pacote vendido no contrato.

**O que foi feito.** O botão **Aplicar pacote** na aba Módulos ERP. Ele liga de uma vez o que o pacote tem, oferece os
adicionais e não envia nada: tudo termina no «Revisar e enviar» de sempre.

**Fonte única.** O pacote comercial do cadastro. Não há definição nova de pacote nem coleção nova. Os pontos de partida
em código continuam só como ponto de partida para criar um pacote (e como reserva na criação da empresa, abaixo).

**Adicionais sugeridos.** A versão do pacote ganhou o campo opcional `addons` (`PackageVersion`,
`src/domain/products/commercial.ts`): unidades do catálogo fora do pacote que combinam com ele.

- Sem repetição, em ordem de código, e nunca uma unidade que já está no pacote. O código tem de ser unidade do catálogo
  em uso; unidade que o ERP ainda não vende entra, com aviso (a mesma tolerância das unidades do pacote).
- Versionado junto com a versão. Na tela, a versão nova parte dos adicionais da anterior. Quem grava sem tratar deles
  (a planilha de produtos) herda os da versão que valia na data: sai o que entrou no pacote e o que deixou de ser
  unidade do catálogo, cada saída com aviso. A herança nunca bloqueia a gravação.
- Versão gravada antes de o campo existir vale como lista vazia (`packageAddons`).
- O simulador de preço e a regra "sem cobrança dupla" não mudam: adicional não está no pacote, então é cobrado como
  avulso (regra 6 em `src/domain/products/quote.ts`).
- Editor: em Pacotes, a seção "Adicionais sugeridos" do formulário, com o mesmo seletor de módulos (sem os que já estão
  no pacote). O cartão, o detalhe e o histórico de versões mostram os adicionais.

**Pacotes aplicáveis a uma empresa** (`applicablePackages`): situação "à venda", com versão valendo hoje e do segmento
compatível com o tipo da empresa (`segmentFitsCompany`, que usa o mapa que já existia, `catalogCompanyKind`: varejo →
`retail`, escritório contábil → `accounting`, parceiro da rede → `certification`). Tipo desconhecido aceita todos.

**O que aplicar um pacote faz** (`planPackageApplication`, `src/domain/erp/package-plan.ts`). A regra é pura e usa a
regra de oferta da aba (`unitOffer`) e o planejador da revisão (`planLicenseChanges`); nada é decidido duas vezes.

| Seção do painel | O que entra |
| --- | --- |
| Liga agora | Unidades do pacote desligadas, do tipo da empresa, que o ERP vende e cujas dependências podem ligar. As dependências obrigatórias desligadas entram junto, marcadas "dependência", com quem as exige |
| Já ligados | Unidades do pacote já ligadas. Em teste ou com desligamento agendado, a data continua valendo e o painel avisa |
| Aguardando o ERP | Código que não é unidade no catálogo em uso, unidade que o ERP ainda não vende ou que depende de uma não liberada, com o motivo |
| Depende de você | O que o pacote não decide sozinho: unidade suspensa, em somente leitura ou com ativação já agendada (o pacote não desfaz nem antecipa, nem por dependência) e grupo "basta um" sem nenhuma alternativa ligada |
| Não se aplica a esta empresa | Unidades de outro tipo de empresa |
| Adicionais sugeridos | Os que podem ligar vêm como caixas desmarcadas. Os demais, com a situação: já ligado, liga com o pacote (uma unidade do pacote o exige), aguardando o ERP, não se aplica, depende de você |
| Ligados fora do pacote | Ligadas que não são do pacote, nem adicionais, nem dependência exigida por eles. Continuam ligadas; cada uma tem a caixa "Desligar", desmarcada, com a cascata escrita |

Aplicar duas vezes não muda nada: depois de aplicado, "Liga agora" fica vazio e o botão "Levar para a revisão" fica
indisponível. Quando o ERP liberar o que estava aguardando, aplicar de novo liga só o que faltava.

**Fluxo.**

1. Aba Módulos ERP → **Aplicar pacote** (ao lado de Configurações avançadas).
2. O painel lista os pacotes aplicáveis. Para quem vê valores, o pacote do contrato do cliente vem escolhido, com o
   selo "Pacote do contrato". Com um pacote só, ele vem escolhido. Sem nenhum, o painel explica onde cadastrar; o link
   para a tela de Pacotes só aparece para quem tem acesso a ela.
3. A pessoa confere as seções, marca os adicionais que o cliente contratou e, se for o caso, o que desligar.
4. **Levar para a revisão** preenche a seleção da aba (ligar = unidades do pacote + adicionais marcados; desligar = o
   que foi marcado) e abre o «Revisar e enviar». O motivo já vem "Pacote <nome> (versão N)", e pode ser trocado.
5. A revisão é a de sempre: simulação no ERP, dependências, cascata, aprovação quando há desligamento com pendência.

**Seleção que já estava preparada** (`mergePackageDraft`). O pacote entra junto com o que a pessoa já tinha preparado na
aba, e o painel avisa. Nas unidades do pacote vale o pacote: a que liga agora entra como contratada, mesmo que estivesse
preparada como teste ou com data; a que já está ligada (ou a dependência ligada que ele exige) e estava preparada para
desligar deixa de desligar. O resto da seleção não muda. Adicional já preparado para ligar e unidade fora do pacote já
preparada para desligar aparecem como "já preparado", sem caixa.

**Quando o botão fica indisponível.** Com alteração em andamento na empresa ou sem a leitura do ERP, com o motivo
escrito ao lado. Sem vínculo com o ERP ou sem catálogo, a aba nem mostra a área de módulos, como antes.

**Cobrança: só aviso, nenhuma regra mudou.** O ajuste do contrato continua sendo o da seção 22.1
(`decideErpContractSync`, quando o ERP aplica a alteração). Para quem vê valores (`financeiro.valores.ver`), o painel
mostra, em texto e sem valores (`packageBilling`):

- contrato com este pacote: "Incluído no pacote do contrato". Se o contrato vendeu outra versão, o painel diz qual, e
  lista o que a aplicação ligaria e a lista vendida não cobre;
- contrato sem este pacote: "O contrato deste cliente não tem este pacote: o que tiver preço avulso vira aditivo e o que
  não tiver liga como cortesia. Para cobrar a mensalidade do pacote, inclua o pacote no contrato.";
- sem contrato: o aviso que a aba já usa ("Cliente sem contrato: o que for ligado agora fica sem cobrança.");
- primeiro envio da empresa pelo INTEROS (licença inicial), com contrato: o painel lembra que nele o contrato não é
  ajustado sozinho (seção 22.1) e pede para combinar com o Financeiro.

Quem não vê valores recebe um aviso fixo ("A cobrança segue o contrato do cliente e as regras de sempre; os valores
aparecem na revisão para quem tem acesso"), que não diz se o cliente tem contrato nem que pacote o contrato tem, e
nenhum pacote vem escolhido ou marcado por causa do contrato. É a mesma regra do resto da aba, que só mostra o contrato
e os preços com essa permissão (`getErpCommercialView`). Os valores continuam onde já apareciam (aba e revisão).

**Origem no histórico.** A alteração guarda de qual pacote a seleção partiu (`ErpChangeRequest.packageOrigin`: id, nome
e versão), sem coleção nova. A tela envia só o id e a versão; o nome vem do cadastro, no servidor
(`resolvePackageOrigin`). Se o pacote não for encontrado, a alteração segue sem a origem. O histórico da aba mostra o
selo "Pacote X aplicado" e a linha "Pacote" no detalhe. A origem é só referência: não vai ao ERP (o retrato é o mesmo)
e não entra no ajuste do contrato. Ela vale enquanto a seleção tiver alguma unidade que o pacote pôs nela; se a pessoa
desfizer todas, a seleção volta a ser "item a item".

**Criar empresa no ERP.** O assistente passa a oferecer os pacotes comerciais do tipo escolhido, com a mesma regra. Os
pontos de partida em código só aparecem quando não há pacote comercial à venda para aquele tipo, e o campo diz qual é o
caso. Os adicionais do pacote aparecem desmarcados, abaixo da escolha. O registro da criação guarda o pacote usado
(`provisioning.commercialPackage`) ao lado do `packageKey` de hoje, que fica vazio nesse caso, e a licença inicial leva
a mesma origem. O corpo enviado ao ERP não muda.

**Papéis e permissões.** Nenhuma rota, ação ou chave nova. O botão aparece para quem altera módulos
(`operacao.clientes.erp.alterar`), a mesma permissão da seleção de hoje. Os planos são montados no servidor, junto com
a leitura da aba (`getErpCompanyView`, só para quem altera módulos ou cria empresas), e a tela recebe de cada pacote
nome, descrição, versão, unidades, adicionais e o plano. Nunca preço. A relação com o contrato só é calculada para quem
tem `financeiro.valores.ver` (`withBilling`): para os demais os contratos do cliente nem são lidos e `billing` vai
vazio. Editar os adicionais exige `admin.produtos.pacotes.editar`, como o resto do pacote.

**Auditoria.** `product_package.created` e `product_package.version_created` levam `addons` e, na versão nova, a linha
"Adicionais sugeridos" (de → para). A alteração de módulos gera os eventos de sempre, e a origem fica no documento da
alteração.

**Onde está no código.**

| O quê | Onde |
| --- | --- |
| Regra (pacotes aplicáveis, plano, junção com a seleção, relação com o contrato) | `src/domain/erp/package-plan.ts` |
| Campo e validação dos adicionais | `src/domain/products/commercial.ts`, `src/domain/products/quote.ts` (`packageAddonProblems`) |
| Gravação e herança dos adicionais | `src/server/products/service.ts`, `src/server/products/schemas.ts` |
| Planos na leitura da aba | `src/server/erp/company-view.ts` (`commercialPackages`) |
| Origem conferida no servidor | `src/server/erp/package-origin.ts`, `src/server/erp/actions.ts` |
| Painel, botão e seleção | `src/components/erp/erp-package-panel.tsx`, `erp-workspace.tsx`, `erp-draft-store.ts` |
| Revisão e histórico | `src/components/erp/erp-review-dialog.tsx`, `erp-changes.tsx` |
| Criar empresa no ERP | `src/components/erp/erp-provision-dialog.tsx`, `src/server/erp/provisioning.ts` |
| Editor dos adicionais | `src/components/products/packages-workspace.tsx` |

**Testes.**

- `tests/erp/package-plan.test.ts`, 27 testes sem banco: segmento ↔ tipo; pacotes aplicáveis; liga só o que o ERP
  vende; dependências entram marcadas; adicional só marcado; fora do pacote mantido, com a cascata; tipo diferente;
  aplicar duas vezes; código que não é unidade; versão sem `addons`; suspensa, somente leitura e ativação agendada;
  "basta um"; teste e desligamento agendado; junção com a seleção já preparada; relação com o contrato; o que vai para a
  tela não leva preço; e, para quem não vê valores, nada sobre o contrato.
- `tests/erp/tab-erp.test.ts` (+1): a aba só pede a relação com o contrato para quem tem `financeiro.valores.ver`.
- `tests/products/commercial.test.ts` (+2): validação dos adicionais; adicional não muda a simulação nem a comparação.
- `tests/products/products.dbtest.ts` (+6, banco): ordem e repetição, recusas e avisos, diferença registrada, herança
  com aviso, herança que nunca bloqueia e versão antiga sem o campo.
- `tests/products/import.dbtest.ts` (+1, banco): a planilha não apaga os adicionais e a versão que ela cria os herda.
- `tests/erp/erp-changes.dbtest.ts` (+3, banco): a origem é conferida no cadastro (pacote ou versão inexistente ou
  cancelada fica sem origem); a alteração guarda a origem e o corpo enviado ao ERP não a leva; e a visão da aba, com um
  contrato que tem o pacote, só traz a relação com o contrato para quem vê valores.
- `tests/erp/erp-provisioning.dbtest.ts` (o teste da criação): o registro guarda o pacote comercial e o ERP não o
  recebe.

**Limitações e decisões pendentes.**

- A planilha de produtos não mostra nem altera os adicionais (seção 25). A versão criada por ela herda os da anterior.
- O pacote não mexe em unidade já ligada com data (teste ou desligamento agendado), nem religa suspensa ou somente
  leitura, nem antecipa ativação agendada: aparecem com o aviso, e a mudança é feita na aba.
- Aplicar um pacote que o contrato não tem cobra cada unidade com preço como avulsa, não a mensalidade do pacote. Para
  cobrar o pacote, ele precisa entrar no contrato (pelo Financeiro). O painel avisa; a regra de cobrança não mudou.
- No primeiro envio da empresa pelo INTEROS o contrato não é ajustado sozinho (seção 22.1), com ou sem pacote.
- A origem "pacote" é um rótulo de onde a seleção partiu, não a garantia de que tudo do pacote foi pedido: a pessoa
  pode mudar a seleção antes de enviar. O que foi pedido está na própria alteração.
- O pacote escolhido na criação da empresa não cria nem altera contrato: é só a pré-seleção dos módulos.
- Não há "aplicar em lote" a várias empresas, nem aviso quando uma versão nova do pacote passa a ter módulos que as
  empresas já atendidas não têm. São os próximos passos naturais.
