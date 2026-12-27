# Portal do Contador — Módulos de trabalho (decisão do dono do produto, 27/12/2026)

O portal passa a ser **canal de vendas da Intercert e sistema de trabalho do contador** (concorrente direto da
HubStrom). Este documento é a seção 8 da especificação: o que cada módulo faz, a ordem e o que falta de fora.
Marcas: [CONFERIR] = informação de terceiro a confirmar antes de contratar ou codar.

## 8.0 Princípios

1. **Duas bases separadas.** "Meus clientes" (`partner_office_clients`) é do escritório: não vira lead e não aparece para
   a equipe Intercert. A "Carteira Intercert" (`partner_client_links`) é o que a Intercert e o cliente autorizaram. A
   ponte é o botão **Indicar**, um ato explícito do escritório, que cria o pedido de cadastro de sempre.
2. **LGPD.** Nos módulos de trabalho o escritório é o controlador e a Intercert, a operadora. Auditoria que a equipe
   Intercert lê leva quantidade e autor, nunca dado do cliente do escritório. [CONFERIR] cláusula no contrato do parceiro.
3. **Um submódulo por módulo**, ligado por escritório em Administração › Parceiros, todos sobre "Meus clientes".
4. **Nada de tela que finge.** Módulo que depende de terceiro só entra no menu quando a fonte existe.

## Nomes, ordem e situação

| Ordem | Módulo | O que é | Depende de fora | Situação |
| --- | --- | --- | --- | --- |
| 1 | Meus clientes + importação | Base do escritório, planilha com revisão, indicar | nada | entregue (8.1) |
| 2 | TaskInter | Rotinas prontas, tarefas por competência, prazo, responsável e equipe | nada | entregue (8.2); nasce desligado |
| 3 | Relatórios por e-mail | Resumo do dia, da semana e fechamento do mês, conforme a função de cada pessoa | `RESEND_API_KEY` e `EMAIL_FROM` com domínio validado | entregue (8.3); ninguém recebe até ligar |
| 4 | DriveInter | Pastas por cliente, envio, lixeira, compartilhamento | política de cota e retenção | próximo |
| 5 | AppInter | Portal do cliente final com a marca do escritório | começa como app web instalável; lojas exigem contas Apple e Google | depende do DriveInter |
| 6 | ConnectInter | WhatsApp do escritório: filas, histórico, envio em lote | número oficial na Meta por escritório e custo por mensagem | decisão X3 |
| 7 | XMLInter | Captura e organização de NF-e, NFS-e, CT-e | certificado A1 do cliente; autorização dele; para quem usa o ERP, rotas P2 a P4 | decisão X2 |
| 8 | MonitorInter | Situação fiscal, certidões, DAS, DCTFWeb, parcelamentos | contrato Serpro Integra Contador e procuração eletrônica do cliente | decisão X1 |
| 9 | Notas, XML e DRE dos clientes | Dados do ERP Intercert | rotas novas do ERP (P1 a P4, P8) e aceite do cliente (D3) | aguarda o ERP |
| 10 | Assistente de IA | Perguntas fiscais, contábeis e de DP | regra de créditos (D11) | decisão X4 |
| 11 | Financeiro do escritório | Honorários, receitas e despesas do escritório | D-F1 manda reaproveitar o ERP: escritório como empresa do ERP e rotas | decisão X5 |
| 12 | Acessar como cliente | Sessão curta e auditada no ERP | sessão delegada no ERP (P6) | aguarda o ERP |

## Decisões que travam

- **X1 MonitorInter.** A via oficial é a API Integra Contador, do Serpro: paga por consulta, exige certificado da
  contratante e procuração eletrônica do contribuinte no e-CAC. [CONFERIR] preço, serviços cobertos e prazo. O FGTS
  Digital não tem API pública equivalente conhecida. [CONFERIR] Robô com senha ou certificado do cliente é frágil e
  arriscado: não recomendado. **Preciso:** autorização para contratar e quem assina.
- **X2 XMLInter.** NF-e e CT-e destinados ao cliente vêm da distribuição de documentos da SEFAZ com o certificado A1
  dele; NFS-e, do ambiente nacional. Guardar certificado A1 de terceiros exige cofre (já temos o cifrado do Bradesco) e
  responsabilidade contratual. NFC-e e NF-e de saída variam por estado. [CONFERIR] **Preciso:** aceitar a guarda dos
  certificados ou contratar um provedor fiscal pronto.
- **X3 ConnectInter.** A HubStrom espelha o número atual do escritório; a via oficial da Meta pode exigir migração do
  número. [CONFERIR] **Preciso:** decidir se só usamos a API oficial (recomendado) e quem paga as mensagens.
- **X4 Assistente.** **Preciso:** créditos por escritório (quantos por mês, inclusos em qual plano, preço do excedente).
- **X5 Financeiro do escritório.** Depender do ERP atrasa. **Recomendação:** rever D-F1 e construir no Interos uma versão
  simples (honorários recorrentes, receber, pagar, baixa), isolada das finanças da Intercert.
- **X6 Preço.** Cada módulo é cobrado à parte ou entra em planos? A HubStrom cobra a partir de R$ 327 e R$ 957 por mês
  (site, 27/12/2026).

## 8.1 Meus clientes e importação (submódulo `meus-clientes`)

1. **Problema.** O portal só mostrava clientes que a Intercert vinculou, e todo cadastro do contador virava lead. Não
   serve de base de trabalho.
2. **Objetivo.** O escritório traz a carteira inteira em minutos e a mantém, sem entregá-la ao comercial da Intercert.
3. **Requisitos.** Lista com busca (nome, documento, código, cidade), filtros de regime e situação; novo, editar,
   inativar, reativar; importação .xlsx ou .csv em três passos (arquivo, revisão, resultado); modelo para baixar; Indicar.
4. **Regras.** Um cadastro por documento em cada escritório (id `<escritório>__<documento>`); documento não muda;
   CPF e CNPJ com dígito verificador, inclusive o CNPJ alfanumérico; zeros à esquerda recuperados só quando o dígito
   confere; regime em texto livre reconhecido; na importação, repetido vale a primeira linha, já cadastrado só muda se
   pedido e célula vazia não apaga. Até 2.000 linhas por arquivo e 5.000 clientes por escritório.
5. **Casos especiais.** Título antes do cabeçalho, várias abas, CSV em Windows-1252, .xls ou senha (orienta), cadastro
   alterado entre a revisão e a gravação (conferido de novo no servidor), indicação de CNPJ alfanumérico (o cadastro da
   Intercert ainda só aceita o numérico: recusa com mensagem).
6. **Fluxo.** Meus clientes → Importar planilha → corrigir ou remover linhas → Importar → lista.
7. **Papéis.** Todos consultam; responsável e operador gerem, importam e indicam.
8. **Banco.** `partner_office_clients` (migration `20261227000000_portal_contador_meus_clientes.sql`, que também liga o
   submódulo nos escritórios existentes).
9. **APIs.** Nenhuma. 10. **Automações.** Nenhuma. 11 a 13. **Relatórios, dashboards e indicadores.** Entram com o TaskInter.
14. **Auditoria.** `partner.office_clients_changed`: autor e quantidade, sem dado do cliente.
15. **Segurança.** Escritório sempre da sessão; `scope.ts` filtra na consulta e no resultado; arquivo conferido contra
    arquivo-bomba; nada do navegador é confiado na gravação.
16. **Melhorias futuras.** Preencher pelo CNPJ (BrasilAPI), exportar, ligar o cliente próprio ao da Carteira Intercert
    pelo documento, regime com vigência.

## 8.2 TaskInter (submódulo `tarefas`)

1. **Problema.** O escritório controla dezenas de obrigações por cliente em planilha ou na memória. Prazo perdido vira
   multa, e ninguém sabe com quem está cada entrega nem quem está sobrecarregado.
2. **Objetivo.** A agenda do mês se monta sozinha, com prazo certo e dono, e cada pessoa abre o portal sabendo o que
   fazer hoje. Meta de adoção: do cadastro dos clientes às tarefas prontas em menos de cinco minutos.
3. **Requisitos.**
   - **Rotinas**: 26 prontas (fiscal, contábil, pessoal, financeiro e processos) ou criadas pelo escritório; frequência
     mensal, trimestral, anual ou só quando iniciar; prazo por dia do mês, dia útil ou último dia útil, com ajuste
     quando não há expediente; meta interna em dias úteis; quem entra (regime, etiqueta, clientes escolhidos ou o
     próprio escritório); responsável e até 20 etapas, cada uma com dono próprio se preciso.
   - **Tarefas**: lista, calendário e quadro da equipe do mês; busca e filtros na URL; um clique faz a próxima etapa ou
     conclui, com "Desfazer"; detalhes com etapas, anotação, protocolo, prazo, responsável e histórico; avulsa ou
     processo iniciado a partir de um modelo.
   - **Em lote**: concluir, passar, mudar prazo e dispensar até 200 tarefas; etiquetar clientes e definir quem cuida de
     cada um por departamento.
4. **Regras.**
   - Uma tarefa por rotina, cliente e competência (id `<rotina>__<documento>__<competência>`): gerar de novo não duplica.
   - Nunca nasce tarefa já vencida. As mensais e trimestrais aparecem com um mês de antecedência; as anuais, com três.
   - Tarefa em que ninguém mexeu acompanha a rotina, o cliente e a equipe; a que alguém começou, adiou, anotou ou
     encerrou nunca muda sozinha. Responsável escolhido à mão não volta atrás.
   - Quem recebe: o responsável do departamento no cadastro do cliente; sem ele, o da rotina; sem ele, "sem responsável".
     Quem começa uma tarefa sem dono assume.
   - A tarefa está com uma pessoa por vez: a da primeira etapa aberta. Filtro, quadro da equipe, Visão geral e aviso
     usam a mesma regra e por isso mostram o mesmo número.
   - Não se exclui tarefa: dispensa-se, com motivo. Pausar ou excluir a rotina retira só o que ninguém começou.
   - Dia útil é o bancário (feriados nacionais, Carnaval, Sexta-feira Santa, Corpus Christi e 31/12); o 5º dia útil do
     salário conta o sábado. Feriado estadual ou municipal não muda prazo federal e não entra.
5. **Casos especiais.** Prazo do dia 31 que passa para o mês seguinte; prazo adiado para meses depois (a rotina não cria
   outra por cima); pessoa que saiu do escritório (as tarefas dela ficam "sem responsável"); cliente inativado e
   reativado; duas pessoas mudando a mesma tarefa ou a mesma etiqueta; conclusão no meio da geração; escritório suspenso
   ou sem o módulo (nada é gerado); engano na escolha dos clientes (mais de 20 mil tarefas de uma vez é recusado).
6. **Fluxo.** Rotinas → preparar os clientes (regime, folha, retenções, quem cuida) → adicionar as prontas → Tarefas →
   fazer a próxima etapa → concluir.
7. **Papéis.** Todos consultam as tarefas; responsável e operador executam; só o responsável vê a equipe e configura as
   rotinas e os responsáveis. O operador abre nas próprias tarefas.
8. **Banco.** `partner_routines` e `partner_tasks` (migration `20261227010000_portal_contador_tarefas.sql`); etiquetas e
   responsáveis ficam no cliente (`partner_office_clients`: `tags`, `owners`).
9. **APIs.** Nenhuma externa.
10. **Automações.** Tarefas geradas ao salvar rotina, cliente, etiqueta ou responsável e na varredura diária
    `tarefas_escritorios`, que também avisa cada pessoa, em dia útil, do que vence hoje e do que atrasou: um aviso só, com
    a situação do dia, que some quando não há mais nada.
11. **Relatórios.** Os e-mails do dia, da semana e do mês (8.3) usam estes dados.
12. **Dashboards.** Cartões do mês, calendário, quadro da equipe e o cartão da Visão geral.
13. **Indicadores.** Atrasadas, vencem hoje, próximos 7 dias, em aberto, concluídas e pontualidade, por pessoa e no
    total. Pontualidade: concluídas no prazo sobre as concluídas e as atrasadas em aberto; quem deixa atrasar também cai.
14. **Auditoria.** Cada tarefa guarda as 40 últimas mudanças, com autor e hora. A Intercert vê só
    `partner.routines_changed` e `partner.office_clients_changed`, com autor e quantidade.
15. **Segurança.** Escritório sempre da sessão; pessoa, cliente e rotina conferidos contra ele na gravação; tarefa de
    outro escritório responde "não encontrada".
16. **Melhorias futuras.** Anexo por etapa (DriveInter), conclusão automática pela situação fiscal (MonitorInter) ou pelo
    documento recebido, feriado municipal para ISS, tempo gasto por tarefa e custo por cliente, modelo de rotinas por
    segmento, enviar a guia ao cliente pelo ConnectInter.

**O que ficou de fora de propósito.** PIS/Cofins (última competência: dezembro de 2026), ISS e ICMS (mudam por cidade e
estado: o escritório cria a rotina com o prazo dele) e o prazo do IRPF 2027 como certo (a Receita publica em março).

**Prazos das rotinas prontas, conferidos em 27/12/2026.** O texto da base legal aparece em cada tarefa. Rever quando a
regra mudar; a data da conferência aparece na tela (`STARTERS_CHECKED_AT`).

| Rotina | Prazo | Fonte |
| --- | --- | --- |
| PGDAS-D e DAS | dia 20 do mês seguinte, posterga | [Agenda do Simples](https://www8.receita.fazenda.gov.br/SimplesNacional/ConteudoApoio/agenda/agenda.aspx) |
| Informações anuais (antiga Defis) | 31 de março | [Resolução CGSN 190/2026](https://www.gov.br/receitafederal/pt-br/assuntos/noticias/2026/agosto/cgsn-atualiza-regras-do-simples-nacional-para-adequacao-a-reforma-tributaria-do-consumo) |
| EFD-Reinf | dia 15, posterga | [Receita Federal](https://www.gov.br/receitafederal/pt-br/assuntos/noticias/2023/outubro/receita-federal-simplifica-o-cumprimento-de-obrigacoes-acessorias-referentes-a-efd-reinf) |
| DCTFWeb | último dia útil do mês seguinte | [Receita Federal](https://www.gov.br/receitafederal/pt-br/assuntos/noticias/2025/fevereiro/contribuintes-ganham-mais-tempo-para-entregar-a-dctfweb) |
| CBS | último dia útil; transição de janeiro a outubro de 2027 | [Ato Conjunto RFB/CGIBS 15/2026](https://cgibs.gov.br/upload/arquivos/202612/16081724-ato-conjunto-rfb-cgibs-15-14-12-dou.pdf) |
| eSocial (fechamento da folha) | dia 15, posterga | [Manual do eSocial S-1.3](https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais/mos-s-1-3-consolidada-ate-a-no-s-1-3-13-2026.pdf) |
| FGTS Digital | dia 20, antecipa | [Ministério do Trabalho](https://www.gov.br/trabalho-e-emprego/pt-br/servicos/empregador/fgtsdigital/perguntas-frequentes) |
| ECD | último dia útil de junho | [Receita Federal](https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/perguntas-frequentes/sped/ecd/ecd/qual-e-o-prazo-para) |
| ECF | último dia útil de julho | [Receita Federal](https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/perguntas-frequentes/sped/ecf/ecf/qual-e-a-data-limite-regular) |

## 8.3 Relatórios por e-mail (base do portal)

1. **Problema.** Quem coordena só descobre o atraso quando abre o portal, e quem executa começa o dia sem saber a
   ordem. A HubStrom vende o relatório semanal no plano intermediário e o diário só no mais caro.
2. **Objetivo.** A situação do escritório chega antes de a pessoa procurar, com o que ela pode fazer a respeito. Meta de
   adoção: ligar em um clique; ler em menos de um minuto.
3. **Requisitos.** Três relatórios, cada um com um interruptor: **do dia** (todo dia útil), **da semana** (primeiro dia
   útil da semana) e **fechamento do mês** (primeiro dia útil do mês). Prévia do próprio e-mail na tela, com os dados de
   agora; "Enviar para mim agora"; quem do escritório recebe cada um; últimos envios.
4. **Regras.**
   - Nasce desligado para todos: ninguém recebe e-mail que não pediu. Cada pessoa liga os próprios; o responsável liga e
     desliga os de todos.
   - O conteúdo segue as permissões da pessoa nas telas: o operador recebe só as próprias tarefas; a consulta, os
     números do escritório sem a equipe e sem comissões; o responsável, tudo.
   - **Do dia**: atrasadas e o que vence até a véspera do próximo envio (o de sexta cobre o fim de semana e o feriado).
     **Da semana**: o mesmo até domingo, a pontualidade da semana passada, a carga de cada pessoa, certificados para
     renovar, licenças que pedem atenção e comissões. **Do mês**: pontualidade, equipe, clientes e rotinas que mais
     atrasaram no mês fechado, e o que segue atrasado.
   - Sem nada a informar, o e-mail não sai. No dia do semanal, o do dia não vai: o da semana já traz tudo.
   - A mesma obrigação de muitos clientes é uma linha ("DAS 11/2026, 118 clientes"). Listas têm 5 ou 10 linhas e um
     link para a tela com o resto.
   - Um envio por pessoa e período. O que falhou tenta de novo nos dias úteis seguintes, até três vezes: dois dias de
     folga no da semana, quatro no do mês, nenhum no do dia.
5. **Casos especiais.** Semana que começa em feriado (sai no primeiro dia útil dela); duas varreduras ao mesmo tempo;
   servidor que cai no meio do envio (volta depois de uma hora); endereço recusado (os outros saem mesmo assim); pessoa
   desligada, desativada ou só convidada; escritório suspenso; módulo desligado depois (o assunto some do e-mail); e-mail
   da Intercert não ligado (as escolhas ficam salvas e a tela avisa).
6. **Fluxo.** Visão geral, "Receber relatórios por e-mail" (some para quem já recebe) → ligar → conferir a prévia.
7. **Papéis.** Todos ligam os próprios e pedem um na hora; só o responsável vê e muda os dos outros.
8. **Banco.** `partner_report_subscriptions` (migration `20261227020000_portal_contador_relatorios.sql`), um documento
   por escritório, pessoa e relatório, com os 12 últimos envios: só data e resultado.
9. **APIs.** Resend, envio em lote (até 100 e-mails por chamada, com chave que impede repetição).
10. **Automações.** Varredura diária `relatorios_escritorios`, às 6h, depois das tarefas, com tempo próprio.
11. **Relatórios.** É o módulo. 12. **Dashboards.** A prévia usa a mesma leitura das telas: os números não divergem.
13. **Indicadores.** Pontualidade, no prazo, com atraso, em aberto; envios, falhas e "nada a informar" por rodada, em
    Automações.
14. **Auditoria.** `partner.reports_changed` quando o responsável muda o de outra pessoa, com autor, relatório e situação.
15. **Segurança.** O relatório traz clientes do escritório: vai só para o e-mail de quem tem vínculo ativo e não fica
    gravado, nem na Central, que a equipe Intercert lê (a resposta ao e-mail também não vai para lá). A prévia abre
    isolada, sem scripts; tudo o que o escritório digitou é escapado.
16. **Melhorias futuras.** Parar pelo próprio e-mail, sem entrar no portal; escolher o departamento; resumo por WhatsApp
    (ConnectInter); relatório para o cliente final (AppInter); comparação com o mês anterior; um lote para vários
    escritórios quando passarem de 600.
