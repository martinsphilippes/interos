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
| 2 | TaskInter | Modelos de rotina, tarefas por competência, prazo e responsável | nada | em construção (8.2) |
| 3 | DriveInter | Pastas por cliente, envio, lixeira, compartilhamento | política de cota e retenção | a especificar |
| 4 | Relatórios por e-mail | Resumo semanal ou mensal do escritório | domínio de e-mail validado (Resend) | depois do TaskInter (usa os dados dele) |
| 5 | AppInter | Portal do cliente final com a marca do escritório | começa como app web instalável; lojas exigem contas Apple e Google | depende de 3 |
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
