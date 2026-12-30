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
| 4 | DriveInter | Arquivos por cliente, pasta e mês, de quem falta documento, link para o cliente, anexo na tarefa | armazenamento de arquivos (`FILES_S3_*`): sem ele, só espaço de teste | entregue (8.4); nasce desligado; decisão X7 |
| 5 | AppInter | App do cliente final com a marca do escritório: guias, pedidos de documento e solicitações | `RESEND_API_KEY` e `EMAIL_FROM` (código de entrada e avisos por e-mail); lojas Apple e Google exigem contas próprias | entregue (8.5); nasce desligado; decisão X8 |
| 6 | Financeiro do escritório | Honorários, receitas, despesas, cobrança com Pix e resultado do próprio escritório | nada | entregue (8.6); nasce desligado; decisão X5 |
| 7 | ConnectInter | O WhatsApp do escritório para a equipe inteira, ligado aos clientes, e as guias do mês mandadas de uma vez | aplicativo da Intercert aprovado pela Meta (`CONNECTINTER_META_*`); cada escritório paga as mensagens dele à Meta | fase 1 entregue (8.9); nasce desligado; decisão X3 |
| 8 | XMLInter | Os XML das notas de cada cliente, por mês: de quem falta, número que pulou, cancelada, e um .zip para o sistema contábil | nada na fase 1; certificado do escritório na 2 e do cliente na 3 | fase 1 entregue (8.8); nasce desligado; decisão X2 para as outras |
| 9 | MonitorInter | Situação fiscal, certidões, DAS, DCTFWeb, parcelamentos | contrato Serpro Integra Contador e procuração eletrônica do cliente | decisão X1 |
| 10 | Notas, XML e DRE dos clientes | Dados do ERP Intercert | rotas novas do ERP (P1 a P4, P8) e aceite do cliente (D3) | aguarda o ERP |
| 11 | Assistente de IA | Dúvidas fiscais, contábeis e de DP, com o link da fonte oficial | `ANTHROPIC_API_KEY`, cobrada pelo uso | entregue (8.7); nasce desligado; decisão X4 |
| 12 | Acessar como cliente | Sessão curta e auditada no ERP | sessão delegada no ERP (P6) | aguarda o ERP |

## Decisões que travam

- **X1 MonitorInter.** A via oficial é a API Integra Contador, do Serpro: paga por consulta, exige certificado da
  contratante e procuração eletrônica do contribuinte no e-CAC. [CONFERIR] preço, serviços cobertos e prazo. O FGTS
  Digital não tem API pública equivalente conhecida. [CONFERIR] Robô com senha ou certificado do cliente é frágil e
  arriscado: não recomendado. **Decidido (28/12/2026):** essa via. **Preciso:** quem assina pela Intercert.
- **X2 XMLInter.** A ideia de partir de um provedor fiscal pronto não fecha a conta. Ele cobra por documento
  ([Focus NFe](https://focusnfe.com.br/precos/): R$ 572 por mês com 4.000 documentos e R$ 0,125 em cada um a mais,
  28/12/2026). Um escritório com 100 clientes de 60 documentos por mês gastaria de R$ 500 a R$ 800, mais do que o plano de
  entrada da HubStrom. Direto do governo não há custo por documento, e parte dele dispensa o certificado do cliente:

  | Documento | De onde vem | Certificado |
  | --- | --- | --- |
  | NFS-e nacional, prestada e tomada | ambiente nacional, com procuração eletrônica do cliente ([perguntas frequentes](https://www.gov.br/nfse/pt-br/perguntas-frequentes)) [CONFERIR] com uma chamada real | do escritório |
  | NF-e e CT-e emitidos pelo cliente | distribuição nacional, com o CNPJ do escritório na tag autXML da nota ([como funciona](https://qive.com.br/blog/autxml-consultar-nfe-terceiros)) | do escritório |
  | NF-e e CT-e recebidos pelo cliente | distribuição nacional | A1 do cliente, ou provedor pago |
  | NFC-e | varia por estado | arquivo do sistema de vendas |

  **Recomendação:** três fases. 1: arrastar XML ou ZIP, organizar por cliente e mês, apontar numeração faltando e nota
  cancelada, exportar (sem depender de ninguém). 2: captura com o certificado do escritório. 3: as recebidas, opcionais por
  cliente e cobradas à parte. **Decidido (29/12/2026):** começar pela fase 1 (8.8). **Preciso:** o aceite das fases 2 e 3.
- **X3 ConnectInter.** A HubStrom espelha o número atual do escritório por fora da Meta, com risco de bloqueio. A via oficial
  deixou de exigir a troca: o número que está no aplicativo WhatsApp Business é ligado e continua no celular
  ([coexistência](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/),
  o padrão desde a versão de outubro de 2026). [CONFERIR] com um número do Brasil. O preço da Meta, sem impostos
  ([regra](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages),
  [valores em reais](https://www.socialhub.pro/blog/preco-whatsapp-api-2026-brasil/), 29/12/2026):

  | Mensagem | Quanto |
  | --- | --- |
  | Recebida, ou mandada pelo celular | nada |
  | Resposta pelo ConnectInter em até 24 horas | as 1.000 primeiras do mês em cada número, nada; depois, perto de R$ 0,035 |
  | Fora das 24 horas (guia, pedido de documento) | perto de R$ 0,035 |
  | Divulgação | perto de R$ 0,32 |

  Um escritório de 200 clientes, com 3 guias por cliente e 2.000 respostas no mês, pagaria perto de R$ 56 à Meta.
  **Decidido (28/12/2026):** só a API oficial, e o escritório paga as mensagens à Meta. **Preciso:** o que só a Intercert pode
  fazer lá, em [integracao-connectinter.md](../integracao-connectinter.md): verificar a empresa, criar o aplicativo e pedir a
  análise. Antes dela, só entra quem a Intercert cadastrar no aplicativo; depois, 200 escritórios novos por semana. O risco
  que resta é a Meta restringir o portfólio da Intercert, como fez em julho de 2026 com outras empresas: está explicado lá.
- **X4 Assistente.** **Decidido (28/12/2026):** 100 perguntas por mês em cada escritório, ajustáveis na ficha dele, e parar no
  limite, sem cobrar excedente (8.7). Estimativa por pergunta, no modelo em uso (US$ 2 por milhão de tokens lidos e US$ 10
  por milhão escritos, mais US$ 10 por mil buscas na internet,
  [preço](https://platform.claude.com/docs/en/about-claude/pricing), 28/12/2026): US$ 0,03 sem busca e US$ 0,09 com duas, ou
  de US$ 3 a US$ 9 por mês com as 100. [CONFERIR] com perguntas reais: até aqui, só com uma IA simulada nos testes.
  **Preciso:** a chave da API, com limite de gasto por mês no painel da Anthropic, e em quais planos entra.
- **X5 Financeiro do escritório.** Depender do ERP atrasava. **Decidido (28/12/2026):** versão simples no Interos, isolada
  das finanças da Intercert (8.6). Revê D-F1. Se um dia o ERP contábil fizer o mesmo papel, os lançamentos saem em planilha.
- **X6 Preço.** **Decidido (28/12/2026):** planos, e não módulo a módulo. A HubStrom cobra a partir de R$ 327 e R$ 957 por
  mês (site, 27/12/2026). **Preciso:** quais módulos em cada plano e o preço deles.
- **X7 Onde guardar os arquivos do DriveInter.** **Recomendação:** Supabase Storage, num bucket privado só dele: já é
  contratado, fica em São Paulo e fala o protocolo S3, então trocar de provedor depois é trocar cinco variáveis (e
  copiar os arquivos). A conta é Pro: 100 GB incluídos, somados entre todos os projetos dela, e cerca de US$ 0,021 por GB
  a mais ([preço](https://supabase.com/docs/guides/platform/manage-your-usage/storage-size)); 50 escritórios usando os
  20 GB inteiros custariam perto de US$ 19 por mês. Dois cuidados: com o limite de gastos (Spend Cap) ligado, passar dos
  100 GB **bloqueia** o envio e a abertura; e o
  [backup do banco não inclui os arquivos](https://supabase.com/docs/guides/platform/backups). **Preciso:** criar o
  bucket e a chave (passo a passo no `.env.example`), decidir a cópia de segurança e o espaço de cada plano. A HubStrom
  oferece 128 GB e 512 GB nos planos dela ([site](https://hubstrom.com/planos), 27/12/2026).

- **X8 AppInter nas lojas.** O app abre pelo link e se instala na tela do celular sem loja. Publicar na App Store e no
  Google Play custa contas de desenvolvedor, revisão a cada versão e, com a marca de cada escritório, um app por
  escritório. **Decidido (28/12/2026):** não publicar agora; medir quantos clientes instalam e, se fizer falta, publicar um app só,
  "AppInter", que abre o do escritório. A HubStrom cobra R$ 300 por mês pela marca própria
  ([site](https://hubstrom.com/planos), 27/12/2026); aqui ela já vem. **Preciso:** decidir se isso vira argumento de
  venda ou cobrança.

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
16. **Melhorias futuras.** Anexo por etapa, conclusão automática pela situação fiscal (MonitorInter) ou pelo documento
    recebido, feriado municipal para ISS, tempo gasto por tarefa e custo por cliente, modelo de rotinas por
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
     números do escritório sem a equipe, sem comissões e sem o financeiro; o responsável, tudo.
   - **Do dia**: atrasadas e o que vence até a véspera do próximo envio (o de sexta cobre o fim de semana e o feriado).
     **Da semana**: o mesmo até domingo, a pontualidade da semana passada, a carga de cada pessoa, certificados para
     renovar, licenças que pedem atenção, comissões e, para quem vê o financeiro (8.6), as contas a pagar e os clientes em
     atraso. **Do mês**: pontualidade, equipe, clientes e rotinas que mais atrasaram no mês fechado, o que segue atrasado e,
     do financeiro, receitas, despesas, lucro e clientes em atraso.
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

## 8.4 DriveInter (submódulo `documentos`)

1. **Problema.** Guia, folha, balancete e contrato ficam espalhados em e-mail, WhatsApp e computador. O cliente pede de
   novo o que já recebeu, e no fechamento ninguém sabe de quem falta documento.
2. **Objetivo.** Todo arquivo em um lugar só, achado em segundos, e a lista de quem ainda não mandou nada no mês. Meta de
   adoção: guardar os 100 arquivos do dia sem criar pasta nem digitar nome.
3. **Requisitos.**
   - **Enviar**: até 1.000 arquivos por vez, arrastando, escolhendo ou colando um print. Com mais que isso, a tela diz a
     partir de qual ficam para a próxima. O sistema lê o nome e já propõe cliente (CNPJ, CPF, nome ou código), pasta e mês,
     com o que falta escolher primeiro; a pessoa confere, corrige vários de uma vez e envia. No fim, um botão manda para cada
     cliente o que era dele, por link ou pelo WhatsApp do escritório ([ConnectInter](#89-connectinter-submódulo-conversas)).
   - **Achar**: busca por palavras do nome e do cliente, filtros de cliente, pasta e mês na URL; abrir no navegador ou
     baixar; vários de uma vez num .zip em pastas por cliente.
   - **Por cliente**: quem tem e quem não tem arquivo no mês, por pasta, com o botão Pedir, que abre o WhatsApp com a
     mensagem escrita.
   - **Mandar ao cliente**: um link por 7, 30 ou 90 dias, sem senha, com a mensagem pronta para o WhatsApp; a tela mostra
     se ele abriu, e o link pode ser cancelado.
   - **Organizar**: renomear, mudar cliente, pasta ou mês, excluir e restaurar, um ou até 100 por vez; histórico de cada
     arquivo.
   - **Na tarefa do TaskInter**: anexar, abrir e mandar sem sair dela; o arquivo já nasce no cliente, na pasta e no mês
     da tarefa.
4. **Regras.**
   - Um arquivo tem três marcas: cliente (ou "Do escritório"), pasta e mês (ou ano, ou nenhum). Não há pasta dentro de
     pasta: as mesmas valem para todos os clientes, e por isso dá para dizer de quem falta.
   - Pastas: seis fixas (Fiscal, Contábil, Pessoal, Societário, Financeiro e Geral) e até 30 do escritório. A reservada
     só aparece para o responsável, em qualquer tela, busca, .zip ou link.
   - Na dúvida, o sistema não escolhe o cliente: a guia no lugar errado é pior que a sem lugar. Um pedaço do nome só vale
     sozinho, ou ao lado de mês, número e tipo de documento: "DAS Mercadinho Boa Vista" não vai para o Mercadinho Boa Praça.
   - O mesmo arquivo no mesmo lugar não é guardado duas vezes. Nome repetido ganha "(2)".
   - A lixeira guarda por 30 dias e ocupa espaço; só o responsável apaga antes.
   - Até 100 MB por arquivo e 300 MB por .zip. Programa, página da web e certificado digital (.pfx, .p12) são recusados.
   - Espaço: 20 GB por escritório, ajustável de 1 a 2.000 em Administração › Parceiros. Sem o armazenamento ligado, 200 MB
     por escritório e 1 GB na soma de todos, no banco.
   - O endereço do link só aparece na hora de criar (o sistema guarda apenas a impressão digital dele). Ver a página não
     conta como abertura, porque o WhatsApp a visita para montar a prévia. Depois de 500 aberturas o link para.
5. **Casos especiais.** Internet que cai no meio (a parte é reenviada; envio largado some em 2 horas); arquivo que chega
   diferente do original (não é publicado); dois envios com o mesmo nome ou disputando o último espaço; pasta excluída
   com arquivo na lixeira (volta em Geral; a reservada segura a exclusão); arquivo excluído depois de mandado (sai do
   link; restaurado, volta); módulo desligado ou escritório suspenso (os links param); armazenamento fora do ar ou
   desligado (mensagem clara, e o que está no banco segue abrindo); cliente sem telefone (o WhatsApp abre para escolher
   a conversa).
6. **Fluxo.** Documentos → Enviar arquivos → conferir → Enviar → Mandar para o cliente. No fechamento: Por cliente →
   Pedir a quem falta.
7. **Papéis.** Todos consultam e baixam; responsável e operador enviam, organizam e mandam links; só o responsável cria
   pasta, vê as reservadas e apaga de vez. A Intercert vê o espaço usado, nunca nome de arquivo ou de cliente.
8. **Banco.** `partner_files`, `partner_file_parts`, `partner_drives` e `partner_shares` (migration
   `20261227030000_portal_contador_documentos.sql`). A cota fica em `partner_offices.driveQuotaGb`. O conteúdo vai para o
   armazenamento; sem ele, para `partner_file_parts`.
9. **APIs.** Rotas próprias de envio em partes, download e .zip (`/api/portal-contador/documentos`) e a página pública
   `/compartilhado/<token>`. Fora, só o armazenamento, no protocolo S3 (Supabase Storage, Cloudflare R2, AWS S3), com
   **Testar conexão** em Administração › Integrações: grava, lê e apaga um arquivo e reprova bucket público.
10. **Automações.** Reconhecimento pelo nome no envio. Varredura diária `documentos_escritorios`: esvazia o que venceu na
    lixeira, descarta envios largados, termina exclusões que o provedor recusou e tira da tela os links vencidos há mais
    de 90 dias.
11. **Relatórios.** Nenhum ainda: "de quem falta documento" no e-mail da semana é a próxima melhoria.
12. **Dashboards.** Por cliente: clientes com arquivo do mês, em número e barra; espaço usado no rodapé.
13. **Indicadores.** Clientes com documento no mês, espaço usado, aberturas de cada link.
14. **Auditoria.** Cada arquivo guarda as 30 últimas mudanças, com autor e hora. A Intercert vê só
    `partner.documents_changed`, com autor e quantidade.
15. **Segurança.** Escritório sempre da sessão; arquivo de outro escritório ou de pasta reservada responde "não
    encontrado". O navegador nunca fala com o armazenamento: envio e download passam pelo servidor, que confere a
    permissão a cada pedido e o conteúdo (SHA-256) antes de publicar. O tipo do arquivo é definido pelo sistema, e nada
    do que é servido roda no navegador. O link é um segredo de 256 bits, sem cache nem indexação, e a resposta é a mesma
    para vencido, cancelado e inventado.
16. **Melhorias futuras.** Antivírus; confirmar parte do CNPJ antes de abrir o link; concluir a tarefa ao anexar o
    comprovante; ler o conteúdo do PDF quando o nome não disser nada; retenção por tipo de documento.

## 8.5 AppInter (submódulo `app-cliente`)

1. **Problema.** O cliente recebe guia, folha e cobrança de documento pelo WhatsApp, perde a mensagem e pede de novo. O
   escritório cobra extrato e nota um a um, não sabe quem já mandou e não tem como provar que entregou a guia.
2. **Objetivo.** Um app com o nome, a cor e a logo do escritório: o cliente vê o que pagar, manda o que falta e pergunta;
   o escritório vê quem abriu, quem pagou e quem está devendo documento. Meta de adoção: do convite no WhatsApp à primeira
   guia aberta em menos de um minuto, sem senha e sem loja de aplicativos.
3. **Requisitos.**
   - **Cliente** (`/app/<escritório>`): **Início** com o que pede atenção (documentos pedidos, guias e contas por
     vencimento, novidades e respostas); **Documentos** com busca, filtro e o código da guia pronto para copiar;
     **Pagamentos ao escritório**, se ele usa o Financeiro (8.6); **Enviar**, por foto, PDF ou planilha, com várias fotos
     virando um PDF só; **Solicitações**, com a conversa e os anexos; **Conta**, com os avisos do aparelho e a saída.
   - **Escritório** (`/portal-contador/app`): **Pedidos** do mês por situação, com pedir a vários de uma vez, cobrar pelo
     WhatsApp com a mensagem pronta, devolver com o motivo e dispensar; **Documentos** recebidos, ainda não vistos e guias
     a pagar; **Solicitações** com quem cuida, resposta, anexo e "Criar tarefa"; **Acessos**, com convite um a um ou em
     lote; **Ajustes** com a marca e os pedidos que se repetem (seis prontos).
   - **Ver como o cliente**: abre o app dele por 30 minutos, só para olhar.
   - **Nas outras telas**: pôr no app direto do DriveInter e da tarefa do TaskInter, com vencimento, valor e código lidos do
     próprio PDF; quem já usa o app, em Meus clientes; o que espera resposta, na Visão geral.
4. **Regras.**
   - Quem entra é uma pessoa (dono, financeiro, RH) de uma ou mais empresas, não a empresa. Dá para limitar as pastas: o RH
     vê funcionários e não vê a retirada dos sócios. A mesma pessoa em dois escritórios tem dois acessos independentes.
   - **Pasta reservada do DriveInter só aparece para quem o responsável liberar, pessoa por pessoa**; "todas as pastas" não
     a inclui. Quem convida recebe o link e poderia entrar com ele: por isso, liberar recomeça o acesso com um convite novo,
     e dali em diante só o responsável edita, reconvida ou devolve aquele acesso (encerrar, qualquer um que convida pode). A
     pasta que fica reservada depois some na hora para quem não foi liberado e volta se for reaberta.
   - Entra sem senha: convite de uso único, por 7 dias, ou código de 6 números no e-mail (10 minutos, 5 tentativas; um por
     minuto, cinco por hora e dez por dia, por pessoa; 300 por dia no app inteiro). O acesso dura um ano e se renova com o
     uso.
   - Trocar ou tirar o celular ou o e-mail de alguém recomeça o acesso: quem entrou pelo contato errado sai em todos os
     aparelhos, e a tela já mostra o convite novo. Acrescentar o contato que faltava não tira ninguém.
   - O contato que já é de alguém só recebe outra empresa se o primeiro nome e as pastas forem os mesmos; senão, a tela
     recusa e diz de quem ele é.
   - **Nada vai para o app sozinho.** Arquivo só aparece quando alguém do escritório manda. Na lixeira ou em outro cliente,
     sai do app; em outra pasta, continua.
   - "Visto" é automático, ao abrir; "Já paguei" é do cliente. Corrigir a guia preserva o que ele já fez.
   - Pedido: em aberto, recebido ou dispensado. O primeiro arquivo ou resposta escrita o fecha; o escritório devolve com o
     motivo. O que se repete aparece 10 dias antes do prazo (15 no trimestral, 45 no anual), nunca antes de o mês pedido
     acabar, e só para quem tem alguém no app que veja a pasta.
   - O arquivo que o cliente manda cai no lugar certo do DriveInter: o do pedido, o do assunto ou o que o nome disser; na
     dúvida, em Geral. Até 30 MB por arquivo e 100 por dia, por pessoa.
   - **Um aviso só, por um caminho só**: no celular, para quem ligou os avisos; senão, por e-mail. O que alguém do
     escritório manda avisa na hora; o resto vai no resumo das 9h de dia útil, e só quando há motivo (pedido a dois dias do
     prazo, no dia e, atrasado, cada vez mais espaçado; guia ou conta com o escritório, um dia útil antes e no dia). Do lado
     do escritório, só quem cuida daquele departamento no cliente é avisado; sem dono, os responsáveis. O aparelho avisa uma
     pessoa só: a última que ligou os avisos nele; sair do app os desliga.
   - O endereço do app trava no primeiro convite, porque já está no celular dos clientes.
5. **Casos especiais.** Convite usado, vencido ou aberto por robô de prévia (abrir não gasta: só o botão); o mesmo contato em
   várias empresas (um convite só); convite em lote com cliente sem contato, com acesso já encerrado ou assunto do
   responsável (fica de fora, e a tela diz qual e por quê); documento de pasta reservada anexado a uma conversa em que ninguém
   a vê (recusado, com o que fazer); cliente inativado ou acesso
   encerrado (vale no próximo toque, some dos avisos e retira os pedidos que se repetem sem resposta; do inativado, o que
   ficou em aberto sai das listas e dos números do escritório e volta se ele for reativado); arquivo que o escritório já tem
   e não mandou (o cliente envia o dele e não fica sabendo do outro, nem pelo nome); internet que cai no envio do arquivo
   (retoma) ou da mensagem (tocar de novo não duplica);
   guia vencida ("Pedir guia atualizada" já vem escrito, com o próximo dia útil; o PDF anexado à resposta é lido como guia,
   entra em "Para pagar" e a vencida sai do app junto, salvo se o cliente já a marcou como paga); cliente sem ninguém no app
   (a tela diz de quem é preciso cuidar por fora);
   sessão da equipe e do cliente no mesmo navegador (não se misturam).
6. **Fluxo.** Ajustes (nome, cor e logo) → Convidar os clientes → no DriveInter ou na tarefa, "Pôr no app" → o cliente
   abre, paga e manda o que falta → Pedidos mostra quem ainda deve.
7. **Papéis.** Responsável e operador pedem, publicam, atendem, convidam e veem como o cliente; só o responsável muda a
   marca e os pedidos que se repetem, vê o que é de pasta reservada e diz quem do cliente a vê; quem só consulta acompanha, sem
   agir e sem o celular do cliente. O cliente alcança as empresas e as pastas dele.
8. **Banco.** `partner_apps`, `partner_app_logos`, `partner_app_people`, `partner_app_asks`, `partner_app_ask_rules` e
   `partner_app_tickets` (migration `20261227040000_portal_contador_app_do_cliente.sql`). O documento continua sendo o do
   DriveInter: a publicação é um campo dele.
9. **APIs.** Rotas próprias em `/app/<escritório>` (envio em partes, abrir e baixar, ícone, logo e manifesto). Fora: Resend
   (código e avisos) e o serviço de avisos do navegador do aparelho (Web Push), com chave criada pelo próprio sistema.
10. **Automações.** Pedidos que se repetem criados e retirados ao mudar regra, cliente ou acesso e na varredura diária
    `pedidos_app`. Resumo do cliente na varredura `avisos_app`, com horário próprio (`/api/cron/avisos-app`, 9h de
    Brasília). Vencimento, valor e código lidos da guia. Pasta e mês lidos do nome. Solicitação vira tarefa em um clique.
11. **Relatórios.** Nenhum por e-mail ainda: "clientes que devem documento" no da semana é a próxima melhoria.
12. **Dashboards.** Contadores em cada aba e o cartão na Visão geral, com a mesma leitura das telas.
13. **Indicadores.** Clientes que usam o app sobre o total, pedidos atrasados, solicitações para responder, documentos não
    vistos, guias a pagar. Para a Intercert, em Administração › Parceiros: quantos clientes e pessoas usam, sem nomes.
14. **Auditoria.** Quem publicou, viu, pagou, respondeu, dispensou e devolveu fica no próprio documento ou pedido. Dar,
    editar, reconvidar, encerrar e devolver acesso geram evento com autor. A Intercert vê só `partner.app_changed`, com autor
    e quantidade.
15. **Segurança.** É um terceiro público, com cookie próprio e restrito ao endereço do app: as guardas da equipe e do portal
    não o aceitam, e as dele não aceitam as delas. A cada pedido o servidor confere escritório, módulo, pessoa e empresas.
    Do convite e do código, o banco guarda só a impressão digital; a tela de código responde igual, e no mesmo tempo, para
    quem tem e para quem não tem acesso. O lugar do arquivo é decidido no servidor. A prévia do escritório não grava nada nem
    mostra mais do que quem a abriu alcança. O nome da pasta reservada, e o do que está nela, não chegam a quem não a vê. Os
    limites (códigos, arquivos do dia, solicitações abertas) são contados dentro da gravação: pedidos simultâneos não passam.
16. **Melhorias futuras.** Comunicado para todos os clientes; assinatura de documento; pagamento dentro do app; "usar em
    outro aparelho" por QR code; aviso pelo WhatsApp (ConnectInter); domínio próprio do escritório; lojas (X8); notas, DRE e
    situação fiscal no Início, quando o ERP e o MonitorInter existirem.

**O que o celular permite.** O app se instala pelo navegador ("Adicionar à Tela de Início"). No iPhone, os avisos só chegam
com ele instalado, a partir do iOS 16.4 ([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)),
e a sessão acompanha a instalação desde o Safari 17.2 ([WebKit](https://webkit.org/blog/14787/)); antes disso, a pessoa entra
de novo pelo código. Quem não liga os avisos recebe por e-mail.

## 8.6 Financeiro do escritório (submódulo `financeiro-escritorio`)

1. **Problema.** O contador cuida do dinheiro dos clientes e controla o próprio em planilha: não sabe de pronto quem deve,
   esquece o reajuste do ano e cobra um a um, procurando valor e chave Pix na conversa.
2. **Objetivo.** Honorário que se lança sozinho, cobrança pronta em um toque e o lucro do mês sem planilha. Meta de adoção:
   definir os honorários da carteira inteira em menos de cinco minutos.
3. **Requisitos.**
   - **Movimento** (`/portal-contador/financeiro`): receitas e despesas do mês, em lista ou calendário, com situação, busca
     (também por valor), filtros na URL, totais do mês, saldo de hoje e o previsto para o fim do mês. Lança conta única,
     parcelada (2 a 60) ou que se repete, já com a baixa se foi paga. Baixa cheia ou em parte, uma ou até 200 por vez.
     Planilha do que está na tela.
   - **Honorários** (`/honorarios`): valor, dia e 13º de todos os clientes numa grade só; reajuste em %, com o IPCA de 12
     meses como sugestão e arredondamento; importação da planilha que o escritório já usa, com revisão; quem está sem
     reajuste há um ano e quem deve, mesmo que já tenha saído da carteira, com o botão certo ao lado: **Cobrar** ou, para
     quem já avisou que pagou, **Conferir**.
   - **Resultado** (`/resultado`): receitas, despesas, lucro e margem de 12 meses, por mês e por categoria, pelo que entrou e
     saiu ou pelo vencimento, com a previsão dos próximos 12.
   - **Cobrar**: mensagem do WhatsApp já escrita, com o que passou do prazo e um link sem senha para a página de pagamento
     (`/cobranca/<código>`): valor, Pix copia e cola e QR Code.
   - **No app do cliente** (AppInter): Pagamentos, com o que cada empresa dele deve, o Pix, "Já paguei" e o envio do
     comprovante, que chega como solicitação ao financeiro do escritório e já vale como aviso de pagamento. A mensagem não
     diz de que conta é nem quanto: isso só aparece, na conversa, a quem vê o financeiro.
   - **Ajustes** (`/ajustes`): chave Pix, com um Pix de um centavo para conferir quem recebe; saldo; mês a que o honorário se
     refere e dia do vencimento; mostrar ou não as contas no app.
4. **Regras.**
   - **Previsto e realizado são separados.** O previsto é o valor, no vencimento; o realizado, o que entrou ou saiu, no dia da
     baixa. O saldo só soma o realizado. Aporte, empréstimo e distribuição de lucros mexem no caixa, não no lucro.
   - Só entra aqui o dinheiro do escritório: nada de cliente, nem a comissão da Intercert, que tem tela própria.
   - O que se repete é gravado até o fim do mês seguinte; dali em diante é previsão, calculada na hora e com as mesmas
     ações. O que alguém mudou, cobrou ou anotou não muda nem some sozinho, nem o que foi reaberto depois que a repetição
     mudou.
   - **Tudo o que muda numa repetição tem data.** Alterar pergunta "só este" ou "este e os próximos", e valor, dia, 13º,
     texto e cliente valem de um mês em diante: o que veio antes fica como era, mesmo que a baixa seja desfeita depois.
     Mudar uma coisa não desmarca outra: trocar o dia não apaga o reajuste já marcado.
   - Reajuste não toca no que já foi pago, nem no que o cliente já recebeu para pagar. A tela sugere o primeiro mês em que
     nenhum honorário venceu; escolher um anterior muda também o que está em aberto desde ele, com aviso antes e a conta
     do que ficou de fora depois. O vencimento nunca volta para o passado: ninguém fica em atraso por uma mudança de dia.
   - Um honorário por cliente e um 13º por ano, mesmo que o mês dele mude. Inativar o cliente para os próximos; o que já
     venceu continua devido e à vista.
   - Não há exclusão: cancela-se, com motivo, e o lançamento guarda quem fez o quê.
   - Baixa a menos pergunta se o que falta continua em aberto ou não é devido.
   - Vencimento em fim de semana ou feriado vale até o dia útil seguinte: na tela, na mensagem, no link e no app.
   - **O total cobrado é só o que passou do prazo.** O que ainda vai vencer (até 35 dias à frente) aparece à parte.
   - **"Já paguei" não dá baixa.** A conta sai da cobrança e vai para "Pagamento avisado" até alguém conferir no banco; se o
     dinheiro não está lá, "Não achei" devolve a conta ao cliente, dizendo por quê.
   - O Pix vai direto do cliente para a chave do escritório. A Intercert não recebe, não segura e não confirma pagamento.
5. **Casos especiais.** Dia 31 em mês curto; centavo que sobra nas parcelas (vai na última); conta que já vinha se
   repetindo (até 12 meses para trás); módulo religado meses depois (retoma do mês passado, sem despejar o atraso todo);
   baixa em parte desfeita (o restante volta para dentro, com o valor que tiver); conta lançada no cliente errado (o "já
   paguei" e a cobrança não vão para o outro); valor calculado por fórmula no Excel (entra arredondado em centavos); duas
   pessoas ou a varredura ao mesmo tempo (uma mudança por vez em cada escritório); número que serve de CPF e de celular na
   chave Pix (a tela pergunta); escritório sem chave Pix (a mensagem sai sem link, e a tela avisa); cliente sem telefone
   (o WhatsApp abre para escolher a conversa); cliente que abre a mensagem um mês depois (o link mostra a situação do
   dia); duas empresas da mesma pessoa no app (cada uma paga a sua); link vencido, de escritório suspenso ou inventado (a
   mesma resposta, sem dizer qual).
6. **Fluxo.** Ajustes (chave Pix e saldo) → Honorários, na grade ou pela planilha → todo mês os lançamentos aparecem sozinhos
   → baixa em lote pelo extrato → Cobrar quem atrasou → Resultado.
7. **Papéis.** O responsável faz tudo. O operador não vê o módulo, a menos que o responsável o libere, pessoa por pessoa, em
   Equipe; liberado, faz tudo, menos mudar a chave Pix. A consulta nunca vê. O cliente alcança só o que as empresas dele
   devem, e só quem, do lado dele, vê a pasta Financeiro. Na prévia do app, vale o que quem abriu vê no escritório.
8. **Banco.** `partner_finance_settings`, `partner_finance_rules`, `partner_finance_entries` e `partner_finance_links`
   (migration `20261228000000_portal_contador_financeiro.sql`). A liberação por pessoa fica em `partner_memberships.extras`.
9. **APIs.** Nada de fora. O código do Pix é montado aqui (BR Code estático do Banco Central). Rotas próprias: a planilha
   (`/api/portal-contador/financeiro`) e a página pública `/cobranca/<código>`.
10. **Automações.** Varredura diária `financeiro_escritorios`: lança honorários e contas que se repetem, avisa no sino quem
    cuida do financeiro (o que vence hoje, o que atrasou, pagamentos a conferir, clientes em atraso) e apaga links vencidos.
    A categoria é sugerida pela descrição. O resumo das 9h do app lembra a conta um dia útil antes e no dia; atraso não gera
    lembrete sozinho, porque a baixa é manual e cobraria quem já pagou.
11. **Relatórios.** Nos e-mails da 8.3, só para quem vê o financeiro: contas a pagar e clientes em atraso no da semana;
    receitas, despesas e lucro do mês fechado e clientes em atraso no do mês.
12. **Dashboards.** Cartão na Visão geral, totais e calendário no Movimento, gráfico no Resultado, todos com a mesma leitura.
13. **Indicadores.** Honorários do mês e média por cliente, inadimplência em clientes e em valor, honorários sem reajuste há
    um ano, lucro, margem e saldo previsto.
14. **Auditoria.** Cada lançamento guarda as 40 últimas mudanças, com autor e hora. A Intercert vê só
    `partner.finance_changed` (honorários, saldo, ajustes e chave Pix), com autor e quantidade. Trocar ou retirar a chave
    avisa cada responsável, no sino e no próprio e-mail, além do e-mail do escritório: quem tomasse conta de um dos
    endereços não esconderia a troca dos outros.
15. **Segurança.** O escritório vem sempre da sessão, e toda leitura leva o filtro dele. O link é um segredo de 256 bits, vale
    60 dias e só mostra: não grava nada, não é indexado nem guardado em cache, e a prévia do WhatsApp não leva cliente nem
    valor. Dele, o banco guarda só a impressão digital. A observação interna e o histórico nunca saem para o cliente. A chave
    Pix é do responsável, e só dele: é para onde o dinheiro vai.
16. **Melhorias futuras.** Importar o extrato (OFX) e dar baixa sozinho; boleto ou Pix com confirmação automática, que exige
    contrato com banco ou provedor; multa e juros; categorias próprias; várias contas bancárias; rentabilidade por cliente,
    com o tempo do TaskInter; nota de serviço do honorário (XMLInter); recibo; régua de cobrança pelo WhatsApp (ConnectInter);
    "Já paguei" pelo próprio link; comissão da Intercert lançada como receita.

## 8.7 Assistente de IA (submódulo `assistente`)

1. **Problema.** A dúvida do dia (Fator R, DIFAL, prazo da rescisão) vira busca na internet e pergunta em grupo de mensagens:
   demora, vem sem fonte e, às vezes, já não vale.
2. **Objetivo.** Resposta em português em cerca de um minuto, com o link da fonte oficial ao lado e gasto previsível para a
   Intercert. Meta: oito em cada dez respostas avaliadas como úteis.
3. **Requisitos.**
   - **Perguntar** (`/portal-contador/assistente`): até 4.000 letras, com exemplos para começar. A resposta aparece enquanto é
     escrita, e a tela diz o que está sendo pesquisado. As fontes vêm numeradas no texto e listadas embaixo. Copiar leva a
     resposta limpa, com os endereços.
   - **Arquivo**: um por pergunta, PDF, foto, XML, planilha ou texto, até 4 MB (planilha .xlsx ou .csv, 1,4 MB; PDF, perto de
     30 páginas). Continua valendo nas perguntas seguintes da conversa, sem contar de novo.
   - **Rascunho por conversa**: o que está sendo escrito fica no campo da conversa em que foi escrito, mesmo com a pessoa indo
     e voltando entre elas. Usar um exemplo por cima de um texto oferece desfazer.
   - **Cliente**, na conversa nova: a resposta considera o regime, a cidade e as etiquetas dele.
   - **Conversas**: as próprias e as que alguém compartilhou com o escritório, com busca, nome e exclusão. Até 20 perguntas em
     cada uma.
   - **A resposta ajudou?** Se não, a pessoa pode dizer o que faltou, e a Intercert lê a pergunta e a resposta junto.
   - **Perguntas do mês**: quanto foi usado, de quanto e quando volta; para o responsável, quanto cada pessoa usou.
   - **Administração › Parceiros**: na ficha, o limite do escritório (de 1 a 5.000 por mês; em branco, 100), o uso, o custo
     estimado em dólar, as avaliações e o que as pessoas disseram que faltou; na lista, o total do mês.
4. **Regras.**
   - Cada pergunta conta uma; com arquivo, três. Ela reserva o lugar antes de ir e o devolve se falhar. Reenviar a mesma
     pergunta não conta duas vezes.
   - No limite, para: nada é cobrado a mais. Volta a zero no dia 1º.
   - A falha não conta para o escritório, mas pode custar à Intercert: o que a IA cobrou por ela entra no custo estimado. Com o
     triplo do limite em tentativas no mês, o assistente pausa; aumentar o limite do escritório libera.
   - Uma resposta por vez para cada pessoa.
   - A pesquisa só alcança sites oficiais (`gov.br`, `jus.br`, `leg.br`, `mp.br`, `cfc.org.br` e `cpc.org.br`), até três por
     pergunta, e no texto só endereço deles vira link. Resposta sem fonte avisa; a de mais de 60 dias pede para perguntar de
     novo.
   - CPF, PIS, e-mail e telefone saem da pergunta, do nome da conversa, do comentário e do arquivo de texto, XML ou planilha
     antes de irem para a IA ou para o banco. São reconhecidos pelo formato, pelo rótulo ("CPF:", `<cpfTrab>`) e pelo título
     da coluna, mesmo sem pontos ou sem o zero da frente. Nome de gente, RG e CTPS não saem: a tela avisa dos nomes. PDF e
     foto vão inteiros, e a tela diz isso antes do envio; por isso a resposta também passa por essa limpeza antes de a
     Intercert ler.
   - Do cliente vão só o regime, a cidade, o estado e as etiquetas que o sistema sugere: nunca o nome nem o documento.
   - O arquivo não é guardado: ficam o nome, o tamanho e a impressão digital, para não contar de novo.
   - A conversa é de quem perguntou, até a pessoa compartilhar. A particular de quem saiu do escritório é apagada depois de
     30 dias; a compartilhada fica.
   - O assistente só escreve e pesquisa: não lê nem muda nada no sistema.
5. **Casos especiais.** Fechar a tela no meio (o servidor termina e guarda); conexão que cai (a tela confere a conversa até a
   resposta chegar); servidor que para no meio (depois de cinco minutos a pergunta volta para a conta do mês, para todo o
   escritório, e a tela já a desconta); perguntas ao mesmo tempo no fim do mês (o limite nunca passa); pergunta feita na
   virada do mês (conta e volta no mês dela); limite aumentado no meio do mês (avisa de novo no novo fim); falha justo na
   pergunta que passou dos 80% (o aviso sai na próxima que der certo, uma vez só); arquivo com senha, corrompido ou grande
   demais (diz por quê, sem contar); planilha maior do que cabe (é recusada, em vez de lida pela metade); ordem escondida num
   arquivo ou numa página (o assistente não tem o que executar); limite de gasto da Anthropic atingido, serviço fora do ar ou
   sem chave (diz, sem contar).
6. **Fluxo.** Perguntar → ler a resposta e abrir a fonte → perguntar mais na mesma conversa, copiar ou compartilhar → dizer se
   ajudou.
7. **Papéis.** O responsável e os operadores perguntam. O responsável vê quanto cada pessoa usou, não o que perguntou, e também
   exclui o que os outros compartilharam. A consulta lê as compartilhadas. A Intercert vê quantidade e custo; conteúdo, só o
   que a pessoa enviou em "O que faltou?".
8. **Banco.** `partner_ai_chats` (conversas), `partner_ai_turns` (perguntas e respostas) e `partner_ai_usage` (o mês de cada
   escritório, sem conteúdo), na migration `20261228010000_portal_contador_assistente.sql`. O limite fica em
   `partner_offices.assistantQuestions`.
9. **APIs.** A da Anthropic, pelo SDK oficial e só no servidor, com a pesquisa na internet que ela oferece. `ANTHROPIC_API_KEY`
   liga; `INTEROS_ASSISTANT_MODEL` troca o modelo, e o maior custa o dobro. A mesma chave faz aparecer o botão "Pedir mais à
   IA" nas sugestões das telas internas, que só chamam a IA no clique. Rota própria: `/api/portal-contador/assistente`.
10. **Automações.** Aviso no sino do responsável aos 80% e no fim das perguntas do mês; no fim, também ao vendedor da Intercert,
    que é a hora de oferecer mais. Varredura diária `assistente_escritorios`: devolve o lugar das perguntas que ficaram sem
    resposta e apaga as conversas particulares de quem saiu.
11. **Relatórios.** Nenhum por e-mail: o uso e o custo ficam em Administração › Parceiros.
12. **Dashboards.** Medidor do mês na própria tela; perguntas e custo do mês de todos os escritórios na lista de parceiros.
13. **Indicadores.** Perguntas, custo e buscas por escritório e por mês; respostas que ajudaram e que não ajudaram.
14. **Auditoria.** `partner.assistant_limit` quando as perguntas do mês acabam, com o limite e sem conteúdo. O registro do
    servidor leva o código da pergunta e o motivo da falha, nunca o texto.
15. **Segurança.** O escritório vem sempre da sessão, e a conversa particular de outra pessoa responde "não encontrada". A chave
    da API não sai do servidor, e a IA recebe um código no lugar de quem pergunta. O texto da resposta é lido sem HTML. A
    pergunta e o arquivo vão para a Anthropic, nos Estados Unidos, que não treina com eles sem permissão
    ([retenção](https://platform.claude.com/docs/en/build-with-claude/zero-data-retention)). [CONFERIR] cláusula de
    suboperador e de transferência internacional no contrato do parceiro.
16. **Melhorias futuras.** Perguntar sobre um arquivo do DriveInter sem baixar; transformar a resposta em tarefa do TaskInter ou
    em mensagem para o cliente; respostas aprovadas pelo escritório, que valem antes da busca; aviso quando muda uma regra já
    consultada; limite por pessoa; pacote extra de perguntas; consultar o que está no sistema, sempre sem gravar.

## 8.8 XMLInter (submódulo `xml`)

Fase 1 da decisão X2: o que o cliente manda, sem captura automática e sem custo de terceiros.

1. **Problema.** Todo mês o contador pede os XML das notas a cada cliente, recebe .zip e arquivos soltos por e-mail e
   WhatsApp, separa por empresa e mês na mão e só descobre que falta nota na hora de fechar o imposto.
2. **Objetivo.** Soltar tudo de uma vez, sem separar nada, e ver em segundos de quem falta nota, que número pulou e o que foi
   cancelado. Depois, levar um arquivo só para o sistema contábil. Meta de adoção: importar o mês do escritório inteiro em
   menos de cinco minutos.
3. **Requisitos.**
   - **Importar** (`/portal-contador/xml`): arrastar XML, .zip (com .zip dentro) ou a pasta inteira, de vários clientes
     misturados. Começa ao soltar, e continua quando se troca de tela no portal: o sistema lê cada nota e acha o cliente, o
     mês, o tipo e o lado (emitida ou recebida). No fim, diz quantas entraram, quantas já estavam, o que foi recusado e por
     quê, e quantos arquivos não chegaram, se parou antes. A importação errada se desfaz inteira, mesmo em andamento.
   - **O que ele lê**: NF-e, NFC-e, CT-e (também o de outros serviços e o simplificado), NFS-e do padrão nacional, do padrão
     ABRASF das prefeituras e da Prefeitura de São Paulo, contas de energia (NF3e), de comunicação (NFCom), de água (NFAg) e
     de gás (NFGas); cancelamento, carta de correção, manifestação do destinatário e inutilização de números.
   - **Por cliente**: no mês que fechou, quem tem e quem não tem nota, com quantidade e valor das saídas e das entradas, o que
     está pendente e o que já foi exportado. Ao lado, a ação certa: **Pedir**, que abre o WhatsApp com a mensagem escrita (o
     mês inteiro ou só os números que faltam) e guarda quem pediu e quando, ou **Sem movimento**.
   - **Números que faltam**: por estabelecimento, tipo e série. Dá para dispensar um número, uma faixa ou todos os do mês, com
     o motivo, e voltar atrás com um clique.
   - **Notas**: lista com busca (número, chave, nome, CNPJ ou valor) e filtros de cliente, mês, lado, tipo e situação na URL; em
     cada nota, os valores, os impostos, os itens, os eventos e o XML para baixar. **Planilha** leva o que está filtrado.
   - **Conferir chaves**: colar a relação de chaves da Sefaz ou do livro fiscal e ver quais não estão aqui. As que não dá para
     conferir (número trocado ou faltando, cupom SAT, chave que o Excel cortou) ficam à mostra e contadas uma a uma.
   - **Exportar**: um .zip em pastas por cliente, mês, lado e tipo, ou tudo numa pasta só, sempre com a planilha das notas e
     dos impostos; ou só a planilha. De um, de vários ou de todos os clientes; tudo ou só o que chegou depois da última
     exportação. Canceladas, denegadas, sem autorização e eventos vão em pastas à parte, para ninguém lançar por engano. Na
     planilha, a soma da coluna Valor é a mesma da tela: o que não conta fica em outra coluna, sem os impostos.
   - **Sem cliente**: notas de quem não está em Meus clientes, reunidas por CNPJ, com **Cadastrar** (um ou vários de uma vez): as
     notas dele se ligam sozinhas, também quando o cadastro é feito em Meus clientes ou por planilha. O que não é do
     escritório se exclui por CNPJ, com as filiais: a pergunta diz quantas notas saem, contando as que aparecem em outras
     linhas.
   - **Histórico**: cada importação e exportação, com quem fez, quando, quanto e o que foi recusado. A importação se desfaz; a
     exportação se baixa de novo.
4. **Regras.**
   - Cada nota é guardada uma vez no escritório, pela chave de acesso, e pode ser emitida por um cliente e recebida por outro.
     A NFS-e é reconhecida pelo prestador, pelo número e pelo mês: a mesma nota no formato da prefeitura e no nacional não
     conta duas vezes.
   - O cliente é achado pelo CNPJ ou CPF. A filial sem cadastro próprio vai para o cliente com a mesma raiz de CNPJ; se houver
     mais de um, para a matriz (/0001). No CT-e, recebe quem paga o frete; os demais participantes veem a nota, sem somar.
   - O mês é o da emissão; na NFS-e, o da competência.
   - O valor soma só o que foi autorizado e não foi cancelado nem substituído. XML sem a autorização da Sefaz fica apontado e
     fora da soma. Nota de teste (homologação) e evento rejeitado são recusados.
   - **Substituída**: a nota nova cita a antiga, e a antiga deixa de contar, em qualquer ordem de chegada. A prefeitura só diz
     o número dela: vale a mais recente com ele, antes da que substitui.
   - **Recusada**: compra que o destinatário declarou não reconhecer, ou serviço que o tomador rejeitou, não soma nas entradas
     dele. Vale a última palavra, pela data. Para quem vendeu, nada muda.
   - Na nota de serviço, o desconto incondicionado fica fora do valor (não é receita: LC 123, art. 3º, § 1º), e o que foi
     retido (ISS, PIS, COFINS, CSLL, IRRF e INSS) aparece à parte dos tributos do prestador.
   - O evento vale mesmo se chegar antes da nota: ela aparece como "falta o XML" até ser importada.
   - **Numeração**: do último número dos meses anteriores ao último do mês. Cancelada, denegada e inutilizada contam como
     presentes. O buraco entre dois meses seguidos conta no segundo; se há um mês sem nota no meio, é dele, porque os números
     provam que houve venda. Salto grande não cobra ninguém, só avisa: mais de 50 números e mais que o triplo das notas do
     mês, vezes os meses de distância; na NFS-e, que a prefeitura pode numerar por todos, mais de 10 e mais que as notas do
     mês. Com buracos demais, a tela diz que a numeração é espalhada. A série avulsa da Sefaz (890 a 919) não é conferida.
     A NFS-e do Sistema Nacional tem sequência própria, que não recomeça com o ano. A da prefeitura recomeça em janeiro; onde
     não recomeça, o que falta entre dezembro e janeiro não aparece.
   - **Dispensar todos** os do mês não leva o salto grande: ele tem o botão dele.
   - **Pedir**: quem não mandou nenhuma nota recebe o pedido do mês inteiro; quem mandou, só o que falta. A mensagem leva os
     meses mais recentes, até 12 ou perto de 3 mil letras, porque viaja num link.
   - O XML guardado é o que entrou, byte a byte. Arquivo com várias notas vira um XML por nota.
   - Exportar marca o mês, só depois de o arquivo descer inteiro (um arquivo pequeno, cancelado quando a rede já o tinha levado,
     conta como entregue). Nota que chega, muda ou é excluída depois aparece como "mudou depois de exportar", e um aviso no
     topo leva a esses meses, mesmo os antigos.
   - Até 10 MB por XML, 20 mil notas e 65.535 arquivos por exportação e 100 mil notas guardadas por escritório, ajustáveis de
     mil a 5 milhões em Administração › Parceiros. O espaço acompanha, com 6 KB por nota do limite: poucas notas enormes não
     gastam o que é de todos. O conteúdo fica no banco, comprimido: medido com 20 mil notas, 4 KB por nota, ou 8 KB com os
     índices. A soma de todos os escritórios para em 1 GB; antes disso, o conteúdo muda para o armazenamento do DriveInter.
5. **Casos especiais.** Internet que cai no meio (a tela espera, tenta de novo sozinha a cada 30 segundos e continua de onde
   parou, sem contar duas vezes; quem desiste fica com o que já entrou, e o lote que se atrasou não entra mais); aba fechada
   no meio (o que chegou fica, e o histórico diz que ela parou); o mesmo .zip duas vezes (nada se repete); pasta que passou
   por um Mac (os arquivos "._" ficam de fora); nota importada antes sem autorização (a autorizada a
   substitui); nota da matriz para a própria filial (a do outro lado não vira emitida); cliente cadastrado depois das notas;
   filial que ganha cadastro próprio (as notas dela mudam de cliente); produtor rural que emite com CPF; CNPJ com letras; .zip
   com senha, .rar e .7z (a tela diz para descompactar e arrastar a pasta); arquivo que não é nota ou formato ainda não lido
   (recusado, com o motivo, sem parar o resto); numeração que recomeça; mês importado pela metade; duas pessoas importando ao
   mesmo tempo.
6. **Fluxo.** Importar → resolver as sem cliente → Por cliente: pedir o que falta, dispensar o que não existe, marcar sem
   movimento → Exportar → no fim do mês, exportar só o que chegou depois.
7. **Papéis.** Todos veem as notas. O responsável e os operadores importam, conferem (sem movimento, número dispensado) e
   exportam. Só o responsável exclui notas ou desfaz uma importação. A Intercert vê quantas notas cada escritório guarda, nunca
   de quem são.
8. **Banco.** `partner_xmls` (uma linha por nota), `partner_xml_files` (o conteúdo comprimido de cada nota e evento),
   `partner_xml_months` (o mês de cada cliente, já somado), `partner_xml_series` (os números de cada série),
   `partner_xml_moves` (importações e exportações) e `partner_xml_boxes` (o uso do escritório), na migration
   `20261229000000_portal_contador_xml.sql`. O limite fica em `partner_offices.xmlNotes`.
9. **APIs.** Nada de fora. Rotas próprias em `/api/portal-contador/xml`: importar em lotes, encerrar a importação, baixar um
   XML, exportar e baixar a planilha. O .zip é aberto no navegador, que manda só os XML, ainda comprimidos.
10. **Automações.** Cliente, mês, tipo e lado reconhecidos na leitura; ligação das notas ao cadastrar o cliente; números que
    faltam recalculados a cada importação; "sem movimento" que se desfaz quando chega uma nota; aviso de mudança em mês já
    exportado. Uma varredura diária (`notas_escritorios`) refaz a ligação que falhou e encerra a importação parada há mais de
    um dia.
11. **Relatórios.** A planilha das notas (.xlsx), com os impostos destacados, para quem exporta.
12. **Dashboards.** Por cliente: quantos já têm nota ou estão sem movimento, em número e barra, e a contagem de cada situação.
    Na Visão geral, um cartão do mês que fechou: sem notas, com pendência, prontos e os que mudaram depois de exportados.
13. **Indicadores.** Clientes com nota no mês, números faltando, notas sem autorização, notas guardadas.
14. **Auditoria.** O histórico do módulo guarda quem importou, exportou e desfez. A Intercert vê só `partner.xml_changed`, com
    autor e quantidades (ao desfazer, a cada etapa), e o nome dos formatos que ainda não são lidos, sem número nenhum, para
    saber o que construir.
15. **Segurança.** O escritório vem sempre da sessão, e nota de outro escritório responde "não encontrada". O arquivo é lido com
    limite de tamanho já aberto, sem DTD nem entidades externas, e nunca é mostrado como página: só os campos lidos aparecem, e
    o XML sai sempre como anexo. O servidor confere tudo de novo: o navegador só separa os arquivos.
16. **Melhorias futuras.** Captura automática (fases 2 e 3); conferência da assinatura digital; DANFE em PDF; resumo por CFOP e
    conferência de NCM; painel de fornecedores e clientes; importar direto do DriveInter e do que o cliente mandou pelo app;
    "de quem faltam notas" no e-mail da semana; concluir a tarefa do TaskInter ao exportar.

## 8.9 ConnectInter (submódulo `conversas`)

Fase 1 da decisão X3: o WhatsApp do escritório pela API oficial da Meta, com o número e o celular de sempre.

1. **Problema.** O WhatsApp do escritório mora num celular. Quem está com ele vira telefonista, ninguém sabe o que ficou sem
   resposta, o documento que o cliente manda se perde na galeria e, todo mês, alguém manda guia por guia, cliente por cliente.
2. **Objetivo.** A equipe inteira atende pelo mesmo número, cada conversa tem dono e cliente, e as guias do mês saem de uma
   vez. Meta de adoção: mandar as guias de 100 clientes em menos de cinco minutos.
3. **Requisitos.**
   - **Conectar** (`/portal-contador/conversas/ajustes`, só o responsável): numa ida e volta à página da Meta, com a conta do
     escritório. O número que já está no aplicativo WhatsApp Business continua no celular, e o que sai por um aparece no
     outro. Dá para trazer os contatos e até seis meses de conversas. Número novo, sem celular, também serve. A tela mostra a
     situação do número, o que falta resolver na Meta (forma de pagamento, por exemplo) e quantas pessoas ele alcança por dia.
   - **Conversas** (`/portal-contador/conversas`): a lista e a conversa lado a lado; no celular, uma de cada vez. Abas Para
     responder, Minhas, Sem dono e Todas, com busca por nome, telefone ou cliente e filtros de departamento e de número. Cada
     linha diz quem é, de que cliente, quem cuida e há quanto tempo espera. O que chega aparece sem recarregar. Trocar de
     tela não perde o que se escreveu nem para o que está saindo; o que falhar avisa onde a pessoa estiver.
   - **Responder**: texto, arquivo do computador ou do DriveInter, áudio gravado na hora, resposta pronta (com `/`), resposta
     a uma mensagem específica e recado interno, que o cliente não vê. Cada mensagem mostra se saiu, chegou e foi lida.
   - **Passadas 24 horas** da última mensagem do cliente, a Meta só aceita modelo aprovado, e nele o arquivo só pode ser PDF: a
     tela oferece o modelo, já preenchido, ou **Escrever pelo celular**, que abre o WhatsApp com o texto escrito, sem custo.
   - **Organizar**: assumir, passar para uma pessoa ou um departamento, encerrar, ligar a clientes (o mesmo contato pode ter
     várias empresas), criar a tarefa no TaskInter e guardar no DriveInter o arquivo recebido.
   - **Envios** (`/portal-contador/conversas/envios`): soltar as guias, ou escolher as que já estão no DriveInter (as de uma
     pasta e mês que ainda não foram mandadas, num clique). O sistema reconhece o cliente pelo nome do arquivo, acha o
     contato e mostra, antes de mandar, quem recebe o quê, quem ficou de fora e por quê, quanto custa e quando sai: à noite,
     no fim de semana e no feriado, a tela propõe as 8h do próximo dia útil, e dá para mandar na hora. Depois acompanha: na
     fila, enviado, entregue, lido, sem confirmação ou falhou, com o motivo e **Mandar de novo as que não foram**. O mesmo
     envio serve para um aviso, com o mesmo texto, a todos os clientes ou aos de um regime ou etiqueta.
   - **Modelos** (`/portal-contador/conversas/modelos`): os quatro de todo escritório (documento, pedido de documentos,
     retomar conversa e aviso) são criados num clique, na conta dele; dá para criar outros, com campos preenchidos pelo portal
     ou livres (cada livre pede um exemplo, porque a Meta analisa o texto com ele). A situação na Meta fica à mostra, e a recusa
     vem em português, com o que fazer. O texto aprovado não muda, e apagar um modelo é no Gerenciador do WhatsApp.
   - **Ajustes**: respostas prontas, horário de atendimento, aviso de fora do horário, menu de departamentos, assinatura com o
     nome de quem responde, e em quanto tempo avisar que uma conversa está esperando.
   - **Uso do mês**: respostas grátis usadas, mensagens cobradas e custo estimado, por número.
   - **Administração › Parceiros**: na ficha, quantos números o escritório pode ligar (de 1 a 5; em branco, um), quantos estão
     ligados e quantas mensagens saíram no mês.
4. **Regras.**
   - Uma conversa por contato em cada número. O contato é reconhecido pelo telefone, com ou sem o nono dígito, e pelo código
     da Meta, que é o que vem de quem usa só o nome de usuário.
   - O cliente aparece sozinho quando o telefone é o do cadastro ou o de uma pessoa do AppInter, também se for cadastrado
     depois. Ligar ou desligar na mão vale mais.
   - Quem responde primeiro passa a cuidar, se ninguém cuidava. Responder a conversa de outra pessoa não a toma. Passar para um
     departamento chama quem cuida dele naquele cliente (TaskInter); se não houver, fica sem dono ali.
   - "Para responder" é a conversa em que o cliente falou por último. Responder pelo celular também tira de lá. Mensagem nova
     reabre a encerrada, com quem cuidava dela.
   - A mensagem é guardada antes de ir. Sem resposta da Meta, ela fica "sem confirmação" e nunca é repetida sozinha: o aviso
     que chega depois corrige. No envio em lote elas são contadas à parte, e só vão de novo se alguém pedir. O mesmo clique
     não manda duas vezes: se a internet caiu na resposta, vale o primeiro, e a tela diz.
   - No envio em lote, quem escreveu nas 24 horas antes da hora de sair recebe mensagem comum; os outros, o modelo de
     documento. Uma mensagem por arquivo. O limite diário da Meta para a conta segura o resto para o dia seguinte. Contato
     marcado **Não recebe em lote** e arquivo de pasta reservada ficam de fora.
   - Na hora de sair, cada mensagem do lote é conferida de novo, e fica com o motivo a que não pode mais ir: arquivo
     excluído, já mandado, que mudou de cliente ou foi para pasta reservada; cliente que saiu ou mudou de contato. O envio
     inteiro para se o número caiu, se o modelo foi recusado, pausado ou mudou na Meta, se muitas falham seguidas ou se a
     Meta passou a cobrar o modelo como divulgação; nesse caso, a tela mostra o preço novo e espera a decisão.
   - O arquivo mandado em lote fica no DriveInter, na pasta do cliente, com o registro de que foi pelo WhatsApp, para quem e
     quando.
   - Cada cliente tem um contato que recebe os documentos: o do cadastro ou o último escolhido na revisão. Se ele trocar de
     número, o novo passa a receber.
   - O cliente apagou a mensagem: ela aparece como apagada. O original fica só para o responsável, e a abertura é registrada.
   - **Particular**: a conversa pessoal de quem usa o mesmo celular. O responsável marca, o que havia é apagado e nada mais
     dela é guardado. **Reservada**: só o responsável vê. As mensagens antigas, trazidas do celular, de quem não é cliente
     também são só dele, até liberar; quando a pessoa escreve de novo, a equipe vê a conversa dali em diante.
   - Marcar como particular ou excluir a conversa apaga mensagens, arquivos recebidos e avisos do sino. Fica o registro de
     que um arquivo foi mandado, no envio em lote e no DriveInter; no lote, a equipe não vê com quem foi se a conversa era
     reservada ou particular. Com uma mensagem saindo, a tela pede para esperar.
   - Conversa só conta como lida com o fim dela à vista e a janela em uso. O recado interno nunca vai ao cliente: trocar de
     conversa ou de tela não muda o que o campo é.
   - Automáticas desligadas de início: o menu pergunta o departamento a quem começa uma conversa, no máximo uma vez a cada 24
     horas; o aviso de fora do horário diz o horário dos ajustes e sai uma vez por período fechado. Nenhuma sai se alguém da
     equipe respondeu há menos de uma hora.
   - Os arquivos recebidos ocupam o espaço do DriveInter. Sem espaço, a mensagem fica e o arquivo espera até sete dias, que é
     quanto a Meta o guarda.
   - O escritório paga as mensagens direto à Meta. A Intercert não cobra nem intermedeia.
5. **Casos especiais.** Escritório que troca de celular, fica 14 dias sem abrir o aplicativo ou tira o acesso na Meta (o
   número aparece como caído, com o motivo e o botão para ligar de novo; o histórico fica); número que já está em outro
   escritório (recusado até ser desligado lá); autorização parada no meio, ou terminada em outro navegador (nada é guardado);
   histórico recusado no celular (diz, e segue sem ele); aviso repetido ou fora de ordem (não duplica, "lida" não volta para
   "entregue", e o que fala de mensagem que ainda não chegou espera por ela); mensagem que chegou com o número fora do ar
   (entra em Para responder, e não no histórico); contato que muda de número (a conversa e os clientes vão junto, uma linha
   nela avisa, o cadastro do cliente não muda, e nada mais sai para o número antigo); contato sem telefone (responde pelo
   código; fora das 24 horas pode não aceitar modelo, e a tela diz); mensagem editada (mostra a nova, com a marca);
   figurinha, localização, contato e resposta de botão (aparecem); tipo que a Meta não repassa, como enquete (diz para olhar
   no celular); grupo (não vem: a Meta não entrega); arquivo grande demais ou de tipo recusado (diz antes de mandar); áudio
   gravado no navegador (convertido); cliente sem telefone, arquivo de cliente não reconhecido ou de pasta reservada (fora do
   lote, com o motivo); modelo recusado ou pausado (o envio não começa, e diz por quê); cartão recusado na Meta (o lote para
   e avisa); fechar a tela no meio do envio (continua sozinho); recarregar a página com texto ou mensagem por mandar (volta
   tudo, na mesma aba; arquivo do computador não dá para guardar, e o navegador pergunta antes); sessão vencida ou escritório
   trocado em outra aba (a tela diz, e o texto fica); duas pessoas respondendo juntas (as duas mensagens saem, e cada uma vê
   a da outra em segundos); saída de quem cuidava (volta para sem dono).
6. **Fluxo.** Conectar → criar os modelos → atender pela aba Para responder → guardar o documento, criar a tarefa → encerrar.
   No fechamento: soltar as guias → conferir → Mandar → ver quem leu → mandar de novo as que não foram.
7. **Papéis.** O responsável faz tudo: só ele conecta e desliga número, muda os ajustes, marca particular ou reservada, vê a
   mensagem apagada e exclui conversa. Os operadores atendem, mandam em lote e criam modelos. A consulta só lê. A Intercert vê
   número ligado, situação e quantidades, nunca contato nem texto.
8. **Banco.** `partner_chat_channels` (números), `partner_chats` (contatos e conversas), `partner_chat_messages`,
   `partner_chat_settings`, `partner_chat_templates`, `partner_chat_batches`, `partner_chat_batch_items`, `partner_chat_usage`
   (o mês de cada número) e `partner_chat_inbox` (avisos da Meta ainda não tratados), na migration
   `20261230000000_portal_contador_conversas.sql`. Os arquivos ficam em `partner_files`, fora das telas do DriveInter até
   alguém guardá-los lá. A quantidade de números fica em `partner_offices.chatNumbers`.
9. **APIs.** API de Nuvem do WhatsApp e Cadastro Incorporado, com um aplicativo da Meta só do ConnectInter, separado do da
   Central: `CONNECTINTER_META_APP_ID`, `CONNECTINTER_META_APP_SECRET`, `CONNECTINTER_META_CONFIG_ID` e
   `CONNECTINTER_META_VERIFY_TOKEN`. Sem as quatro, o módulo não aparece no menu. Rotas próprias:
   `/api/portal-contador/conversas` e o endereço de avisos `/api/webhooks/connectinter`. O passo a passo está em
   [integracao-connectinter.md](../integracao-connectinter.md).
10. **Automações.** Cliente, dono e departamento preenchidos na chegada; menu e aviso de fora do horário; arquivo recebido
    baixado na hora; a cada cinco minutos (`/api/cron/conversas`), o que ficou para trás: avisos, arquivos, fila de envio,
    situação dos números e dos modelos, e o aviso no sino de conversa esperando há mais tempo do que o combinado. O aviso da
    Meta que falha dez vezes, em cerca de quatro horas, fica guardado por sete dias só para consulta técnica.
11. **Relatórios.** O de cada envio, com quem recebeu, quem leu e quem falhou, e a planilha dele.
12. **Dashboards.** Cartão na Visão geral: quantas para responder, a mais antiga e as sem dono.
13. **Indicadores.** Para responder agora, tempo até a primeira resposta no mês, mensagens recebidas e mandadas, entregues e
    lidas em cada envio, custo estimado do mês.
14. **Auditoria.** Cada conversa guarda quem assumiu, passou, encerrou, ligou cliente ou mudou a reserva. A Intercert vê
    `partner.chat_changed` (número ligado ou desligado, envio em lote, conversa excluída), com autor e quantidade.
15. **Segurança.** O escritório vem sempre da sessão, e conversa de outro escritório responde "não encontrada". O aviso da
    Meta só entra com a assinatura dela, e vale para o número a que se refere, nunca para o que o texto diz. A chave de cada
    conta fica cifrada e não sai do servidor. O código de seis números que o portal cria para registrar um número também; ele
    só aparece ao responsável, ao desligar o número, porque sem ele não dá para ligá-lo em outro lugar. O que se escreve e
    não foi mandado fica só na aba do navegador, por pessoa e escritório, e some ao sair. O arquivo recebido sai como anexo
    ou, se for imagem, áudio, vídeo ou PDF, numa página que não executa nada. O escritório avisa o cliente de que a equipe lê
    as mensagens. [CONFERIR] cláusula de suboperador (Meta) no contrato do parceiro.
16. **Melhorias futuras.** Mandar as guias ao concluir a tarefa do TaskInter; índice próprio para as mensagens de uma
    conversa, se algum escritório passar de 100 mil (com 150 mil no banco, abrir uma de 25 mil levou 0,15 s, em 29/12/2026);
    régua de cobrança do Financeiro; aviso do AppInter e resumo dos relatórios por aqui; resumo da conversa e sugestão de
    resposta pela IA; pesquisa de satisfação; Instagram e e-mail na mesma lista; reagir e ver quem está digitando; levar uma
    conversa inteira em PDF.
