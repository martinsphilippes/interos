# Automações, varreduras e assistente (Onda 5)

## Motor de regras (TRIGGER → CONDIÇÃO → AÇÃO)

- `engine.ts`: handler `"*"` (`handleAutomationEvent`) registrado por `registerAutomationHandlers`
  (`src/server/events/handlers/automations.ts`). Carrega as `automation_rules` ativas com cache de 30s,
  monta o contexto `{ event, payload, entity, <tipo da entidade>, client, cs, sla, department }`, avalia
  as condições (`conditions.ts`) e executa as ações em sequência (`actions-registry.ts`).
- Cada execução grava `automation_runs` (sucesso / erro / ignorada, com detalhe, condições e ações) e
  atualiza `runCount`/`lastRunAt`. Execuções com efeito emitem `automation.executed` (vai para a timeline
  do cliente quando a ação o afeta: "Automação <nome>: tarefa criada").
- Proteção contra laço: as ações rodam num `AsyncLocalStorage` com a cadeia de regras; eventos gerados
  nesse escopo recebem `payload.__automation = <ruleId>` e `__automationDepth`. A mesma regra nunca
  dispara na própria cadeia e a profundidade máxima é 3 (execuções acima disso ficam como "ignorada").
- Operadores: `== != > < >= <= contains exists older_than_hours`. Caminhos com ponto; campos derivados
  `hoursSince<Campo>`/`daysSince<Campo>` (ex.: `opportunity.hoursSinceLastActivity`).
- Templates `{{caminho}}` em títulos/textos (sem expressões; caminho ausente vira vazio).
- Regras antigas do seed são normalizadas na leitura (`normalizeRule`): cron → frequência, alvo da
  varredura inferido pelo prefixo das condições, `payload.level`/`payload.adoptionPct` →
  `payload.to`/`cs.adoptionPct` em `customer.health_changed`, `criar_handoff.toDepartment` → `department`.

## Varreduras agendadas

`sweeps.ts` registra as varreduras nativas (`sla_alerts`, `followup_vendas`, `oportunidades_paradas`,
`leads_sem_contato_24h`, `indices_reajuste` — meses novos dos índices de reajuste no Banco Central/IPEA —,
`renovacoes`, `reajustes_contratos` — reajuste anual dos contratos na data-base —, `saude_clientes`, `implantacoes_atrasadas`, `tarefas_recorrentes`,
`kpi_snapshots`, `processos_esperas`, `cobrancas_vencidas`, `contratos_alertas`, `licencas_erp` — fim do teste grátis
do ERP (tarefa do vendedor) e desligamento agendado que chegou à data (módulo cobrado à parte sai do contrato), etapa
2c-2 —, `comissoes`,
`conciliacao_bancaria` — só age com provedor de cobrança conectado, senão "ignorada" —, `regua_cobranca` — marcos
da régua de cobrança, idempotente por cobrança e marco, desligada por padrão; ambas rodam também de forma
preguiçosa ao abrir Cobranças/Contas a Receber —, `cobrancas_recorrentes` — horizonte rolante das mensalidades de
contratos com renovação automática/sem prazo, ids determinísticos —, `contas_recorrentes` e `contas_a_pagar_vencidas`
— séries de títulos a pagar e aviso único de vencidos, também preguiçosas ao abrir Contas a Pagar; `renovacoes`
passou a incluir a renovação automática de contratos com `autoRenew`); `scheduler.ts#runSweeps({ only, force, budgetMs })` roda as que venceram (controle em
`settings/sweeps.value.automacoes.<chave>`) e as regras agendadas que varrem registros
(`trigger.entity`, uma vez por registro até ele mudar). Uma regra agendada com `trigger.sweep` define a
frequência daquela varredura.

Formas de execução:

1. **Vercel Cron** → `GET /api/cron/sweep` (header `authorization: Bearer $CRON_SECRET`), `0 9 * * *` no
   `vercel.json` (06:00 em Brasília): roda todas as que venceram. O cron da Vercel não dispara sempre no mesmo segundo,
   e pode faltar ou repetir: por isso a varredura vence com uma folga (`dueInterval`: frequência − 10%, até 2 h) e
   repetir uma rodada não pode fazer mal. `indices_reajuste` roda antes de `renovacoes` e
   `reajustes_contratos` (eles usam o índice do dia; cada fonte tem limite de 15 s e, na maioria dos dias, nada é
   buscado) e `reajustes_contratos` tem orçamento de 25 s, limitado a 45 s do início da execução (`runSweeps` passa o
   prazo às varreduras): o que sobrar fica para o dia seguinte, dentro da folga, e o resumo mostra quantos. O painel
   mostra a próxima execução com a mesma folga.
   Banco de hora em hora: `GET /api/cron/banco`, `30 8-21 * * *` (das 05:30 às 18:30 em Brasília), roda
   `conciliacao_bancaria`, `cobrancas_vencidas` e `emissao_boletos` com 240 s para começar trabalho (`budgetMs`; a
   rodada geral dá 45 s). As duas primeiras usam no máximo metade do tempo que resta (`shareOfRun` em `sweeps.ts`, com
   um mínimo), para não deixar a emissão sem vez, e o que não coube continua na rodada da hora seguinte. As telas
   Cobranças e Contas a Receber rodam as mesmas, com o mesmo prazo, depois da resposta (`BANK_SWEEPS` e
   `BANK_BUDGET_MS` em `lazy.ts`): a rodada da tela conta como a da hora, então precisa render o mesmo.
   Muitas de uma vez viram um aviso só por pessoa, com a quantidade e o total: acima de 5 (`ONE_BY_ONE_MAX`), as
   cobranças que venceram sem pagamento, as recusas de emissão e as vencidas sem boleto. O evento de cada cliente
   (linha do tempo, regras e processos) continua um por cobrança.
   Varredura com horário próprio (`ownTime` em `schemas.ts`) tem a sua entrada no `vercel.json` e fica fora da rodada
   geral, mesmo a pedida pelo botão. Hoje é só `avisos_app` (o resumo do dia para os clientes dos escritórios, AppInter):
   `GET /api/cron/avisos-app`, `0 12 * * *` (09:00 em Brasília, porque às 6h acordaria o cliente), com o mesmo segredo.
2. **Botão "Executar varreduras agora"** em `/admin/automacoes` (força todas ou uma a uma).
3. **De forma preguiçosa ao abrir as telas**, como os módulos já fazem: Central de Vendas (follow-up, 1x/h),
   `/cs/saude` e `/cs/renovacoes` (1x/dia), Central de Suporte (SLA de chamados, a cada 10 min). As
   varreduras daqui gravam também esses campos de controle, então nada roda em dobro.

Sem `CRON_SECRET`, a rota só aceita chamadas locais fora de produção (`curl localhost:3000/api/cron/sweep?force=1`).

## Webhooks

A ação `webhook` só chama a URL (timeout de 5s) com `AUTOMATION_WEBHOOKS_ENABLED=true`; caso contrário a
execução fica registrada como simulada.

## Assistente (IA opcional)

`src/server/ai`: `context.ts` (builders a partir das queries dos módulos), `agents.ts` (regras
determinísticas por agente + `runWithLlm`), `provider.ts` (API Messages via fetch quando há
`ANTHROPIC_API_KEY`; modelo em `INTEROS_AI_MODEL`, padrão `claude-sonnet-5`). A Server Action
`getAgentSuggestions(kind, subjectId)` e o componente `<AgentSuggestions kind subjectId />`
(`src/components/automations/agent-suggestions.tsx`) podem ser montados em: Central de Vendas
(`comercial`, ID do usuário), projeto de implantação (`implantacao`, ID do projeto), chamado (`suporte`,
ID do chamado), carteira/ficha CS (`cs`, ID do cliente) e cockpit (`executivo`, competência AAAA-MM).
