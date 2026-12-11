# INTEROS — Contexto de negócio (síntese dos documentos recebidos)

Fonte: 8 documentos enviados pelo Philippe em 24/09/2026:
Especificação Funcional v1.0 (21 slides), Workflow para o Time de Desenvolvimento (19 slides),
Operational Blueprint (15 slides), Programa de Excelência em Suporte (12 páginas),
Plano de Comissionamento e Crescimento 2026 — Vendas (11 páginas),
Centro de Comando Financeiro (13 slides), Excelência em Implantação (10 slides),
planilha Modelos de Relatórios Departamentais (8 abas).

## Empresa
Intercert: revenda/integradora de software de gestão. Produto principal é o ERP
Intersys/Gdoor; portfólio de venda cruzada: TEF, maquininha Pague Assim, Intercert Ponto,
Internotas, Telefonia, PABX, Omnichannel, Banco Intercert, Consultoria Vilela, GDN Doerem.
Modelo de receita: adesão/setup + mensalidade recorrente + hardware.

## O que é o INTEROS
"Sistema operacional da Intercert": plataforma única (web + mobile) que conecta os seis
departamentos em um fluxo contínuo com uma linha do tempo única por cliente.

Fluxo ponta a ponta e gates:
1. Marketing (Mateus/Luciano) → saída: MQL (contato válido + interesse + consentimento LGPD + score mínimo)
2. Vendas (Igor/Vinícius) → saída: negócio ganho (proposta aceita + produto + valor + dados de faturamento)
3. Financeiro (Karem) → saída: contrato assinado + pagamento/condição aprovada
4. Implantação (Lando) → saída: go-live (checklist + treinamento + aceite do cliente)
5. CS (Felipe) → saída: cliente ativado (adoção mínima + responsável + plano de sucesso)
6. Suporte (Lando/equipe técnica) → saída: chamado resolvido (solução + confirmação + causa categorizada)

Regra central: nenhuma etapa avança sem gate concluído; cada passagem gera evento, histórico,
responsável, prazo e checklist. "Marcar como ganho" dispara contrato, financeiro e implantação.

## Objetos de dados por departamento
Marketing=Lead · Vendas=Oportunidade · Financeiro=Contrato · Implantação=Tarefa ·
Suporte=Chamado · CS=Perfil 360. Chave técnica: client_id único + event_id por interação.

## 17 módulos / telas
Login (MFA admins) · Meu Dia · Central de Tarefas · Workflow/Kanban · Cliente 360º · SLA ·
Meu Desempenho · Bônus e Premiação · Ranking/Gamificação · Dashboard do Gestor ·
Cockpit da Diretoria · Construtor de Workflows (versões imutáveis) · Usuários e Perfis (RBAC) ·
Financeiro/Contratos · Suporte omnichannel · Vendas/CRM · App mobile.

## Integrações previstas
WhatsApp Business API · VoIP (gravação) · Assinatura digital (hash, evidências) · Google Maps ·
Microsoft SSO · ERP/financeiro · Meta API (leads) · Push.

## KPIs (17)
Leads captados, qualificados, CPL, conversão; novas vendas, conversão do funil; MRR,
inadimplência, contas a receber; entregas no prazo, produtividade, qualidade; chamados
resolvidos, cumprimento de SLA, CSAT; taxa de renovação, saúde do cliente.

## Regras de SLA de Suporte (matriz oficial)
| Criticidade | Definição | Resposta | Resolução |
|---|---|---|---|
| Crítico | Sistema parado | 15 min | 4 h |
| Alto | Impacto direto na operação | 2 h | 1 dia útil |
| Médio | Dificuldade operacional | 8 h | 2 dias úteis |
| Baixo | Dúvida ou ajuste simples | 24 h | 3 dias úteis |
Cálculo considera horário comercial, feriados, prioridade e pausas autorizadas.

## Bônus de Suporte (até 20% do salário base)
Individual 60%: SLA resposta 30% (meta 95%), SLA resolução 30% (≥90%), CSAT 30% (>8,5),
auditoria de qualidade 10% (≥95%).
Coletivo 40%: SLA global resposta 25% (95%), SLA global resolução 25% (≥90%), CSAT geral 30%
(>8,5), churn da base 20% (<3%).
Escala: 100% metas → 100% bônus; 90–99% → 70%; 80–89% → 40%; <80% → 0.
Linhas vermelhas (zeram o mês): reclamação formal procedente, descumprimento grave de processo
(pular registro no CRM, abandono de chamado), falta grave de conduta.
Upsell: R$ 50 por oportunidade válida gerada pelo suporte (diagnóstico → registro no CRM → vendas).
Metas de qualidade: CSAT > 8,5 · churn < 3% · recorrência de chamados ≤ 10%.

## Comissionamento de Vendas 2026
Adesão/setup 25% · Recorrência: comissão paga na 3ª mensalidade · Hardware 2,5%.
Metas mensais: setup R$ 10.000 · recorrência R$ 5.000 · hardware R$ 25.000.
Prêmio por meta batida: adesão 1 salário mínimo · recorrência 1 salário mínimo · hardware R$ 500.
Estratégia: pacotes (ERP + TEF + maquininha), venda cruzada, foco em recorrência.

Regras do motor (parametrizáveis em Financeiro › Comissões › Regras; nada é fixo no código):
- **Precedência**: exceção por contrato > regra do vendedor > regra por produto/categoria > regra padrão >
  percentual do cadastro do produto. A exceção exige motivo e fica registrada (quem, quando, o quê).
- **Base**: valor contratado (itens líquidos de desconto do contrato) ou valor efetivamente recebido
  (pagamento parcial comissiona só o recebido). Percentual ou valor fixo por unidade.
- **Gatilhos**: na venda · na assinatura · no primeiro pagamento · no recebimento da cobrança · após a carência
  (permanência em dias contados do início do contrato) · recebimento + carência · na N-ésima mensalidade paga.
- **Recorrência**: a partir da mensalidade N (padrão 1) por X competências (ou enquanto o contrato estiver
  ativo); a comissão de cada competência nasce quando a mensalidade daquela competência é paga.
- **3ª mensalidade**: regra por vendedor em que a adesão (e/ou a recorrência) só é adquirida quando a 3ª
  mensalidade é paga — vale para quem tem a regra, sem virar padrão para todos.
- **Inadimplência**: cobrança vencida deixa a comissão dependente em "aguardando recebimento" (não cancela);
  paga depois, segue o fluxo. **Cancelamento** do contrato cancela o que ainda não foi adquirido e não gera
  nada futuro; comissões já pagas não são apagadas.
- **Estorno**: só manual, por gestor financeiro/diretoria, com motivo; comissão paga estornada gera título
  negativo em Contas a Pagar. Comissão pode ser bloqueada (retida) e desbloqueada com motivo.
- **Pagamento**: comissão elegível gera título em Contas a Pagar com vencimento no dia configurado do mês
  seguinte (padrão 10); o título passa por aprovado → a pagar → pago. Vendedor acompanha as suas item a item
  (situação, data provável e memória de cálculo) no Meu Desempenho e em Financeiro › Comissões.

## Cobrança: boleto, baixa, canais e régua (etapa 4)
- **Boleto**: enquanto não há provedor de cobrança conectado (banco/Asaas/Iugu a definir), o boleto é emitido no
  banco/ERP e **registrado** na cobrança (linha digitável, nosso número, PDF, PIX). O sistema nunca simula emissão:
  a cobrança fica "aguardando emissão manual" e mostra "Sem boleto" até o registro. Com provedor, a cobrança nasce
  "emissão agendada" e o boleto é registrado no banco automaticamente **20 dias antes do vencimento** (ajustável;
  decisão do titular em 09/12/2026) — ou na hora, por «Emitir no banco» —, uma vez por cobrança; o cancelamento é
  espelhado. Se o banco não responde de forma conclusiva, a emissão fica "em dúvida" (nada é reenviado) até o
  Financeiro procurar o boleto no Net Empresa: achou → «Achei o boleto no banco», com o nosso número, e o INTEROS
  confere no banco antes de ligá-lo à cobrança; não achou → «Liberar nova emissão». Boleto registrado com diferenças
  ("a conferir") não vai ao cliente: «Conferir de novo» depois de corrigir no banco, ou «Baixar no banco» — a cobrança
  fica sem boleto até o Financeiro corrigir a causa e usar «Emitir no banco» (decisão do titular em 10/12/2026). Na
  cobrança cancelada ou paga enquanto o boleto era registrado, «Baixar boleto no banco» evita que o cliente pague de
  novo.
- **Baixa**: registro manual com comprovante é o padrão; a baixa automática (webhook do provedor ou conciliação
  diária) só existe com provedor conectado e é deduplicada (o mesmo evento nunca baixa duas vezes); «Conferir
  pagamento no banco» faz a mesma conferência na hora, para uma cobrança. Tolerância:
  diferença ≤ R$ 1,00 (configurável) baixa como paga; abaixo disso a cobrança fica em aberto com pendência no
  contrato e aviso ao Financeiro — menos no boleto do banco, que não aceita pagamento parcial: valor informado pelo
  banco fora da faixa do boleto baixa pelo valor da cobrança, com aviso ao Financeiro, e o boleto pago de cobrança
  cancelada só gera aviso (a cobrança continua cancelada) — decisões do titular em 10/12/2026. Cobrança cujo boleto o
  banco diz que já foi pago não é cancelada no INTEROS: o cancelamento dela é recusado e, no cancelamento do contrato
  ou no aditivo, ela fica em aberto para a baixa, com aviso ao Financeiro. Estorno de pagamento exige motivo; comissão com título não pago volta a aguardar,
  comissão já paga não é alterada automaticamente (estorno manual).
- **Canais com o cliente — política**: **WhatsApp é o canal principal**; **e-mail é complementar** (usado quando
  o cliente não tem WhatsApp, quando o marco da régua pede os dois, ou quando o Financeiro escolhe "Cobrar por
  e-mail"). Sem canal conectado, o sistema abre wa.me/mailto com o texto pronto e registra o envio manual — nunca
  finge que enviou. Sem WhatsApp nem e-mail cadastrados → tarefa de ligação. O cliente pode ter **opt-out por
  canal** no cadastro (nada é enviado; fica registrado "não enviada"). Fora da janela de 24 h a Meta exige template
  aprovado (pendente de conta Meta).
- **Régua de cobrança** (parametrizável em Configurações › Cobrança; **desligada até ser ativada**): marcos com dias
  ANTES (sinal negativo) ou DEPOIS (positivo) do vencimento, canal (WhatsApp, e-mail, ambos, tarefa, notificação) e
  texto com variáveis. Proposta inicial: 15 dias antes (WhatsApp), 7 dias antes (WhatsApp + e-mail), 21 dias depois
  (tarefa "Cobrar/negociar — ligação" ao Financeiro). Cada marco roda uma única vez por cobrança; contrato com
  pendência pausa a régua; o processo humano "cobrança inadimplente" continua para o escalonamento.

## Faturamento: notas fiscais (fase 1)

- Quem emite a nota é o Financeiro (ou o Hércules). A nota é emitida no emissor da prefeitura/SEFAZ e **registrada** no
  INTEROS em **Financeiro › Faturamento**; a emissão automática vem depois.
- Tudo é configurável na aba **Configuração fiscal** (o sistema não pergunta de novo): que nota cada tipo de cobrança
  pede — NFS-e, NF-e ou nenhuma (padrão: software/serviço com NFS-e, hardware com NF-e) —, quando a cobrança entra na
  fila «A faturar» (dias antes do vencimento ou depois do pagamento), regime e inscrições, códigos padrão e o perfil
  fiscal de cada produto.
- Fila «A faturar» → registrar a nota (número, chave, PDF/XML; os dados do tomador e dos itens já vêm prontos para
  copiar) → enviar ao cliente (e-mail/WhatsApp; PDF/XML no Portal do Cliente). Nota errada: cancelar (a cobrança volta à
  fila). Cobrança sem nota: dispensar com motivo.
- Próximas fases (combinadas): estoque (estoque próprio e compra sob demanda, com reserva na venda), Compras sob o
  Administrativo (aprovação opcional acima de um valor configurável), entrega por técnico ou transportadora liberada após
  a nota e/ou o pagamento (configurável), e a emissão automática da nota.

## Estoque de equipamentos (fase 2)

- Fica em **Operação › Estoque**, sob responsabilidade do **Administrativo** (configurável na aba Configuração); o
  gestor do departamento responsável recebe os avisos.
- Cada **item** tem fabricante, modelo, se exige **número de série**, **origem** e **estoque mínimo**, e é vinculado aos
  **produtos** que o usam (ex.: Kit CFTV = 4 câmeras + 1 DVR). Origem: **estoque próprio** (reserva o que há e aponta a
  falta), **estoque e, se faltar, compra**, ou **sob demanda** (compra para cada venda).
- **Contrato assinado por todos** → os equipamentos são **reservados** automaticamente; o que faltar é avisado (vira
  pedido de compra na fase 3). **Entrada** com custo recalcula o **custo médio** e separa para as reservas que esperavam.
- **Saída** para o contrato (por número de série: o sistema sabe com qual cliente cada unidade está), **devolução** e
  **ajuste** com motivo. **Contrato cancelado** → o separado volta ao disponível e o que já saiu vira **devolução
  pendente**.
- Regras fixas: disponível = em estoque − reservado; **nunca negativo**; ninguém usa a unidade reservada para outro
  contrato; tudo fica no histórico (quem, quando, quanto e o saldo depois).
- Próximas fases: **Compras** (pedido a partir da falta e do mínimo; aprovação opcional acima de um valor configurável;
  recebimento dá entrada no estoque), **Entrega** (técnico ou transportadora; liberada após a nota e/ou o pagamento,
  configurável) e a emissão automática da nota.

## Compras (fase 3)

- Fica em **Operação › Compras**, sob o **Administrativo**. A aba **Necessidades** mostra, por equipamento, o que comprar:
  a falta dos contratos assinados + o estoque mínimo, menos o disponível e o que já foi pedido. Marque, ajuste e gere o
  pedido para um fornecedor (do cadastro de Contas a Pagar ou digitado).
- **Aprovação**: desligada por padrão. Ligada, pedido **acima** do valor configurado espera a **diretoria ou o gestor do
  Administrativo** (aprovar ou devolver com motivo); até o valor segue direto.
- **Recebimento** (pode ser parcial, com números de série e a NF do fornecedor): entra no estoque (custo médio), separa
  para os contratos que esperavam e **cria o título em Contas a Pagar automaticamente** (categoria e prazo da
  configuração; parcelas do pedido). O Financeiro é avisado.
- Próximas fases: **Entrega** (técnico ou transportadora; liberada após a nota e/ou o pagamento, configurável) e a
  emissão automática da nota.

## Aditivos, renovação e Contas a Pagar geral (etapa 5)
- **Aditivo no mesmo contrato**: depois da assinatura, toda mudança de itens, condições, reajuste ou renovação entra
  como aditivo (rascunho → assinatura do cliente, quando exigida → aplicação pelo Financeiro). O contrato original
  fica preservado como versão anterior (documento por versão e termo aditivo próprio, com antes × depois, assinaturas
  e código de integridade). Ao aplicar: produtos do cliente sincronizados, mensalidades em aberto refeitas com os
  novos valores mantendo a numeração, adesão/hardware a mais cobrados à parte, comissões previstas recalculadas
  (as pagas não mudam; item novo só comissiona a partir da 1ª mensalidade que o inclui) e aviso à Implantação —
  nunca um projeto de implantação novo. Só um aditivo em andamento por contrato. Quem opera o Financeiro cria e
  aplica aditivos; a renovação pelo CS continua no CS.
- **Renovação**: no fechamento da venda o vendedor combina renovação automática (sim/não), prazo da renovação,
  reajuste anual (nenhum, percentual fixo ou um índice do cadastro: IPCA, IGP-M, INPC, IGP-DI, ICTI ou outro
  cadastrado pelo Financeiro) e antecedência do aviso (padrão 30 dias). Renovar (pelo CS ou automaticamente) soma o
  novo prazo ao fim da vigência, preserva o prazo original e gera as mensalidades do novo período. Contrato vencido
  sem renovação fica marcado "Vencido" e sai do MRR (nada é apagado).
- **Reajuste anual**: acontece no aniversário da assinatura do contrato (data-base; contrato antigo sem assinatura
  registrada no sistema conta do início da vigência), também dentro de contratos de 24 ou
  36 meses. Com índice, vale o acumulado dos 12 meses anteriores, buscado sozinho todo dia no Banco Central (IPCA,
  IGP-M, INPC, IGP-DI e séries cadastradas) ou na planilha do IPEA (ICTI); cada mês novo atualiza na hora a prévia de
  todos os contratos que usam o índice. Na data-base o INTEROS aplica sozinho (aditivo de reajuste, sem assinatura,
  mensalidades em aberto ainda não vencidas refeitas; cobrança anual: até 30 dias antes, para a parcela do ano que vence
  perto da data-base já sair reajustada) e avisa Financeiro, CS e o responsável; 30 dias antes de entrar manda a
  prévia. Acumulado negativo mantém o valor (ou reduz, se o índice estiver configurado assim). Se o índice atrasar
  mais de 45 dias, o acumulado passar de 25% (para cima ou para baixo) ou algo travar, vira tarefa ao Financeiro, que
  pode aplicar com outro percentual ou dispensar com motivo; a tarefa se fecha sozinha quando a data-base é decidida.
  Uma data-base não decidida não some quando chega a seguinte: elas são decididas na ordem. Quando a data-base coincide
  com a renovação, o reajuste é decidido no aditivo de renovação, com as mesmas travas (o CS pode renovar «sem
  reajuste», e isso fica registrado; fora da data-base, essa escolha é recusada). Renovação feita antes de sair o
  índice do período deixa o reajuste para a própria data-base. Trocar a regra de reajuste por aditivo vale da próxima
  data-base em diante.
- **Cobrança recorrente**: contratos de prazo fixo têm todas as mensalidades geradas; contratos com renovação
  automática (ou sem prazo) têm horizonte rolante (padrão 3 meses, configurável) — a varredura diária gera as
  próximas sem duplicar. O gestor pode gerar as próximas na página do contrato.
- **Previsão da comissão**: comissão liberada com a 3ª mensalidade mostra a previsão (vencimento da mensalidade que
  a libera) em Minhas comissões.
- **Contas a Pagar geral** (mesma tela das comissões): fornecedores cadastrados (não confundir com clientes),
  categorias e centros de custo configuráveis (Configurações › Contas a pagar), título parcelado (N títulos),
  série recorrente (próxima ocorrência nasce 30 dias antes do vencimento; "repetir até" encerra), anexos (NF, boleto
  do fornecedor), aviso único de título vencido ao gestor financeiro, relatório "Contas a pagar" exportável e fluxo
  de caixa simplificado (a receber × a pagar por mês de vencimento, só com o que está no sistema — nada projetado).
  Comissões continuam nascendo do motor, nunca de lançamento manual.

## Financeiro: metas e bônus (deck "Centro de Comando Financeiro")
Papel: portão de qualidade do workflow. Valida e libera (faturamento correto de múltiplos
produtos, contrato assinado, confirmação de pagamento, validação de escopo) antes da
implantação, que deve ativar o cliente em < 7 dias. Meta macro da empresa: 5.000 clientes.
Linguagem SaaS: ARR, CAC, LTV.
Metas táticas: MRR +8% ao mês · ticket médio de venda R$ 350 (o slide de bônus cita R$ 300) ·
churn mensal < 3% (operacional: falta de uso/técnico/fechamento; financeiro: inadimplência,
falha de cobrança, faturamento incorreto).
Bônus por resultado com a mesma escala do Suporte (100%→100%, 90–99%→70%, 80–89%→40%, <80%→0).
Bloqueios: descumprimento grave de processo (pular etapas de liberação), vendas fora de
conformidade (faturar sem escopo documentado), churn imediato por erro operacional.
Ecossistema de produtos citado: ERP Web + InterCert Bank, Consultoria, Meios de pagamento (TEF),
Ponto e Gourmet, Certificação Digital.

## Implantação: metas e bônus (deck "Excelência em Implantação") — até 20% do salário base
Individual 60%: SLA de implantação no prazo 30% (meta 90%) · ativação em até 7 dias 30% (≥80%) ·
chamados abertos nos primeiros 30 dias 20% (≤ meta) · aprovação na auditoria de qualidade 20% (≥95%).
Coletivo 40%: SLA médio da equipe 25% (90%) · ativação geral em 7 dias 25% (≥80%) · chamados
gerais pós-implantação 30% (≤ meta) · churn inicial da base até 90 dias 20% (≤3%).
Janelas: dias 0–7 time to value · 8–30 qualidade e estabilidade · 31–90 retenção.
Escala de pagamento idêntica (100/70/40/0). Bloqueios: implantação divergente do escopo,
reclamação formal procedente, descumprimento técnico dos manuais.

## Modelos de relatórios departamentais (planilha)
Padrão: uma linha por mês (competência), campos de entrada manual + campos calculados, meta,
atingimento e status (Atingida ≥100% · Atenção 85–99% ou 90–99% conforme aba · Crítico).
Aba Diretoria consolida o indicador principal de cada departamento e alertas executivos.
Instrução explícita: ao integrar ao INTEROS, substituir entradas manuais por APIs.

| Aba | Entradas manuais | Calculados | Meta / status |
|---|---|---|---|
| Marketing | leads, MQLs, investimento, reuniões, oportunidades, meta leads, meta MQL | CPL, conv. MQL, atingimento | MQL/meta; Atenção ≥85% |
| Vendas | MQLs recebidos, reuniões, propostas, vendas, receita, ciclo (dias), meta receita | ticket médio, conversão, atingimento | receita/meta; Atenção ≥85% |
| Financeiro | faturado, recebido, vencido, MRR, contratos assinados, prazo receb., orçamento | inadimplência, var. R$ e % | Atingida: var ≥0 e inad ≤4%; Atenção: var ≥−5% e inad ≤6% |
| Implantação | novas, em andamento, concluídas, atrasadas, tempo médio, satisfação, backlog, meta % prazo (90%) | % no prazo, atingimento | Atenção ≥90% |
| CS | clientes ativos, onboardings, saúde média, NPS, cancelamentos, upsell R$, renovações, adoção, meta saúde (85) | churn | saúde ≥ meta; Atenção ≥90% da meta |
| Suporte | novos, resolvidos, backlog, SLA 1ª resposta, SLA solução, resp. média (min), solução média (h), reabertos, CSAT (escala 1–5) | taxa de reabertura | Atingida: SLA solução ≥90% e CSAT ≥4,5; Atenção: ≥85% e ≥4,2 |
| Diretoria | — | leads, receita, MRR, saúde; tabela por departamento com responsável e alerta | inadimplência máx. 4%; saúde < 70 dispara ação; 90% no prazo |

Observação: a planilha usa CSAT em escala 1–5 (meta 4,5) enquanto o deck de Suporte usa nota > 8,5
(escala 0–10). Precisa de padronização antes de implementar o KPI.

## Requisitos transversais
Auditoria imutável (usuário, timestamp, valor_antigo, valor_novo) · RBAC com manager_id
injetado nas consultas · LGPD (flag consentimento_obtido) · notificações (interna, e-mail,
push, WhatsApp) · busca global · documentos versionados · webhooks idempotentes ·
relatórios PDF/XLSX · paridade web/mobile via API.

## Acessos: como o CEO/CTO configura quem vê e faz o quê (etapa 6A)
Quem configura: os usuários com o papel **Administrador** (hoje Hércules e Philippe — CEO/CTO). Não há usuário
especial: a autoridade vem da permissão "Gerir acessos", que o perfil Administrador tem por padrão e que o sistema não
deixa ninguém perder por engano (sempre sobra pelo menos um administrador ativo).

**Onde fica**: Administração › Usuários, na mesma tela de sempre, com três abas:
- **Usuários** — cadastro, papel, departamento, gestor, ativo/inativo. No painel de cada pessoa há três seções novas:
  *Exceções de acesso*, *Acesso efetivo* e *Histórico de acesso*.
- **Perfis e acessos** — um perfil por papel (Administrador, Diretoria, Gestor, Marketing, Vendas, Financeiro,
  Implantação, CS, Suporte, Colaborador). Escolha o perfil e ajuste a árvore **Módulo › Tela › Aba/Seção › Ação**.
- **Módulos da empresa** — liga/desliga módulos inteiros para toda a empresa.

**Como ler a árvore**: cada item mostra o padrão ("Padrão: permitido — Administrador, gestores ou departamento
Financeiro") e três opções: *Padrão* (segue a regra do sistema), *Permitir* ou *Negar*. Itens mudados ganham o selo
"Ajustado". Negar uma tela esconde também tudo abaixo dela (abas e ações); permitir uma ação não abre a tela — é preciso
ver a tela para usar a ação. Há busca, filtro "Só ajustados", expandir/recolher e "Restaurar padrão". Ao salvar, o
motivo é registrado.

**Escopo de dados** (por tela que lista registros com dono): *Meus* (só o que é seu), *Equipe* (a descrição explica o
que "equipe" significa naquela tela), *Departamento* e *Empresa*. O escopo vale nas listas, nos indicadores, nas
buscas, nos detalhes abertos por link e nas ações — um vendedor com escopo "Meus" que abre a oportunidade de um colega
por URL vê "acesso negado". Algumas telas seguem o escopo de outra (as telas do Financeiro seguem **Contratos**;
Kanban, Treinamentos e Go-live seguem **Projetos**).

**Perfil + exceção**: o perfil define o acesso de todos daquele papel; a **exceção** individual (no painel da pessoa,
motivo obrigatório) concede ou retira um item só daquela pessoa e vence o perfil. Ordem de decisão: módulo desligado na
empresa → exceção da pessoa → ajuste do perfil → padrão do sistema. A seção *Acesso efetivo* mostra o resultado final e
de onde veio cada decisão (padrão, perfil, exceção, módulo desligado).

**Módulos da empresa**: desligar um módulo tira o módulo do menu, dos atalhos e dos links de todo mundo (administradores
inclusive) e as páginas e ações passam a negar — os dados continuam guardados e voltam ao religar. Início e
Administração não podem ser desligados. O sistema avisa quantas pessoas perdem acesso antes de confirmar.

**Valores financeiros**: "Visualizar valores" (Financeiro) controla se a pessoa vê quantias em contratos, cobranças,
recebíveis, Cliente 360 e Implantação; sem ela os números aparecem como "Restrito".

**Proteções** (o sistema recusa e registra a tentativa): ninguém altera as próprias exceções, se desativa ou se exclui;
mudar o próprio papel (ex.: o administrador que passa a gestor) pede confirmação, só vale se houver outro administrador
ativo, nunca dá acesso novo e encerra a sessão para entrar de novo já com o novo papel; ninguém concede um acesso que não tem; só quem tem "Gerir acessos" altera perfis, exceções e
módulos ou atribui o papel Administrador; o perfil Administrador não aceita perder os acessos de administração; Início
e Meu Dia nunca são negados.

**Auditoria**: toda alteração gera um registro com quem fez, quando, o alvo (perfil ou pessoa), o motivo e o
"de → para" em linguagem de negócio (ex.: "Contas a Pagar › Visualizar: Padrão (permitido) → Negado"). Tentativas
bloqueadas também ficam registradas. O histórico aparece no painel da pessoa e na aba Perfis.

**Padrão de fábrica**: sem nenhum ajuste, cada perfil vê e faz exatamente o que via antes desta etapa (com as correções
deliberadas listadas no relatório, como Marketing passar a exigir o módulo). Recomendações que ficam para decisão do
CEO/CTO na tela: restringir gestores de outras áreas no Financeiro; restringir o papel Vendas no Financeiro;
restringir quem registra churn.

## Histórico auditável e relatório de Auditoria (etapa 6B)
- Toda alteração sensível guarda quem fez, quando, o valor anterior → novo e o motivo: condições, itens e signatários do
  contrato, envio/assinatura/liberação, pendência (registrar e resolver), cancelamento de cobrança (com data, autor e
  motivo na própria cobrança), baixa/estorno, aditivos/renovações, comissões, títulos, configurações, regras de SLA,
  produtos, automações, metas, bônus, cadastro do cliente, transferência de oportunidade, papéis e acessos.
- Na linha do tempo do cliente e no histórico do contrato, o item com alterações tem "Ver alterações": abre as linhas
  "campo: antes → depois" e o motivo. O histórico de um contrato mostra só ele (cobranças, aditivos, renovações), não os
  outros contratos do mesmo cliente.
- **Relatório de Auditoria** (Gestão › Relatórios › Auditoria): escolha o período, quem fez, o tipo de registro
  (contrato, cobrança, usuário, configuração…), o tipo de evento e/ou um texto (ex.: número do contrato, nome, motivo) e
  exporte em CSV, XLSX ou PDF. Por padrão só Diretoria e Administrador veem e exportam; o CEO/CTO pode liberar a outro
  perfil em Administração › Usuários › Perfis e acessos (seção "Relatório de Auditoria" e "Exportar relatório de
  Auditoria"). Valores em dinheiro aparecem só para quem tem "Visualizar valores"; salário nunca aparece.

## Portal do Cliente: como usar (etapa 6B)
- **O que o cliente vê**: um endereço pessoal (sem login, somente leitura) com os contratos vigentes (resumo do
  contratado e o contrato assinado), as cobranças em aberto, vencidas e as últimas pagas, e — quando registrados — a
  linha digitável com botão Copiar, o PDF do boleto ou link de pagamento e o PIX copia-e-cola. Sem boleto registrado,
  aparece "Solicitar 2ª via pelo WhatsApp" se o número estiver configurado em Configurações › Cobrança › "WhatsApp da
  cobrança (2ª via no portal)". Nada interno aparece (vendedor, comissão, observações, responsável).
- **Gerar e enviar** (Financeiro, gestores, diretoria e admin por padrão): na página do contrato ou na ficha do cliente
  (aba Financeiro) › "Portal do cliente" › "Gerar link". Escolha a validade (padrão 90 dias) e um rótulo. O link aparece
  **uma única vez**: copie ou envie na hora por WhatsApp ou e-mail (sem integração, abre o app com o texto pronto e
  registra o envio). Depois disso só fica registrado que o link existe — perdeu, gere outro.
- **Nas mensagens de cobrança e na régua**: use `{linkPortal}` no texto (na cobrança manual, botão "Incluir link do
  portal"). Cada mensagem enviada leva um link novo, válido por 30 dias, que aparece na lista como "Enviado em
  mensagem". Tarefas e notificações internas da régua não geram link.
- **Acompanhar e revogar**: a lista mostra os links ativos com quem criou, quando expira, último acesso e quantos
  acessos. "Revogar" (com motivo opcional) derruba o acesso na hora; link revogado, expirado ou errado mostra só "Link
  inválido ou expirado". Geração, revogação e acessos (um registro por dia por link) entram na linha do tempo do cliente
  e no relatório de Auditoria.

## Roadmap sugerido nos documentos (há duas versões, precisam ser conciliadas)
Espec. Funcional: 1 Fundação (login, usuários, Meu Dia, tarefas, workflow, Cliente 360) ·
2 Receita e atendimento · 3 Gestão e performance · 4 Escala e mobilidade.
Workflow Dev: 1 Base (Cliente 360, usuários, tarefas, eventos, auditoria) · 2 Aquisição ·
3 Entrega · 4 Retenção · 5 Gestão.
Blueprint: 1 Fundações e RBAC · 2 Integrações core · 3 Automação e MVP.
Primeiro marco demonstrável: lead → venda ganha → contrato assinado → implantação → cliente
ativado → chamado resolvido.
