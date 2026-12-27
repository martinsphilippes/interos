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
| 5 | AppInter | Portal do cliente final com a marca do escritório | começa como app web instalável; lojas exigem contas Apple e Google | próximo |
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
- **X7 Onde guardar os arquivos do DriveInter.** **Recomendação:** Supabase Storage, num bucket privado só dele: já é
  contratado, fica em São Paulo e fala o protocolo S3, então trocar de provedor depois é trocar cinco variáveis (e
  copiar os arquivos). A conta é Pro: 100 GB incluídos, somados entre todos os projetos dela, e cerca de US$ 0,021 por GB
  a mais ([preço](https://supabase.com/docs/guides/platform/manage-your-usage/storage-size)); 50 escritórios usando os
  20 GB inteiros custariam perto de US$ 19 por mês. Dois cuidados: com o limite de gastos (Spend Cap) ligado, passar dos
  100 GB **bloqueia** o envio e a abertura; e o
  [backup do banco não inclui os arquivos](https://supabase.com/docs/guides/platform/backups). **Preciso:** criar o
  bucket e a chave (passo a passo no `.env.example`), decidir a cópia de segurança e o espaço de cada plano. A HubStrom
  oferece 128 GB e 512 GB nos planos dela ([site](https://hubstrom.com/planos), 27/12/2026).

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

## 8.4 DriveInter (submódulo `documentos`)

1. **Problema.** Guia, folha, balancete e contrato ficam espalhados em e-mail, WhatsApp e computador. O cliente pede de
   novo o que já recebeu, e no fechamento ninguém sabe de quem falta documento.
2. **Objetivo.** Todo arquivo em um lugar só, achado em segundos, e a lista de quem ainda não mandou nada no mês. Meta de
   adoção: guardar os 100 arquivos do dia sem criar pasta nem digitar nome.
3. **Requisitos.**
   - **Enviar**: até 100 arquivos por vez, arrastando, escolhendo ou colando um print. O sistema lê o nome e já propõe
     cliente (CNPJ, CPF, nome ou código), pasta e mês; a pessoa confere, corrige vários de uma vez e envia. No fim, um
     botão manda para cada cliente o que era dele.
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
16. **Melhorias futuras.** "Pedir documentos" com o cliente enviando pelo celular (AppInter); envio em massa das guias
    (ConnectInter); antivírus; confirmar parte do CNPJ antes de abrir o link; concluir a tarefa ao anexar o comprovante;
    ler o conteúdo do PDF quando o nome não disser nada; retenção por tipo de documento.
