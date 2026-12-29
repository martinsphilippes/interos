-- =====================================================================================================================
-- INTEROS — agendador da Central de Atendimento (pg_cron + pg_net do Supabase).
--
-- Por que existe: quando foi criado, o plano da Vercel só rodava tarefas agendadas uma vez por dia. A Central precisa
-- de uma verificação a cada 5 minutos (transbordo de fila, aviso de posição, lembrete e encerramento por falta de resposta,
-- menu sem resposta, limpeza dos registros técnicos, sincronização dos modelos do WhatsApp, relatórios agendados, a
-- rotina do ERP e a conferência rápida dos pagamentos no banco). O Supabase chama a rota /api/cron/central do INTEROS a
-- cada 5 minutos.
--
-- NÃO é migration (fica fora de supabase/migrations): depende do domínio de produção e de um segredo. Rodar o arquivo
-- inteiro UMA vez no SQL Editor do Supabase, trocando <DOMINIO> pelo domínio de produção (hoje: interos.com.br — o
-- domínio principal, que não redireciona; o pg_net não segue redirecionamento).
--
-- O segredo nasce no Vault (interos_cron_secret) e só aparece no resultado da última consulta, nunca no texto do SQL
-- nem no repositório. Na Vercel, a variável CRON_SECRET é do tipo «sensível» (não dá para ler o valor depois de
-- gravado), por isso o caminho é este:
--
--   1. Rodar este arquivo. O resultado mostra a chave (coluna «chave»).
--   2. Vercel › Settings › Environment Variables › CRON_SECRET › Edit: colar a chave e salvar.
--   3. Vercel › Deployments › a publicação de produção atual › Redeploy (a variável só vale numa publicação nova).
--      Até o Redeploy terminar, as chamadas recebem 401 e não fazem nada (sem efeito colateral).
--
-- Rodar de novo é seguro: as extensões e o segredo só são criados se faltarem, e cron.schedule com o mesmo nome
-- substitui o agendamento. Trocar a chave: select vault.update_secret((select id from vault.secrets where name =
-- 'interos_cron_secret'), encode(extensions.gen_random_bytes(32), 'hex')); depois repetir os passos 2 e 3 com a chave
-- nova (a última consulta deste arquivo mostra o valor).
--
-- Para conferir as chamadas (200 = rodou; 401 = a chave da Vercel é outra ou falta o Redeploy):
--   select status_code, error_msg, created from net._http_response order by created desc limit 5;
-- Para desligar: select cron.unschedule('interos-central');
-- A tela «Ativação dos canais» (Central de Atendimento) mostra quando o agendador rodou pela última vez.
-- =====================================================================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret(
  encode(extensions.gen_random_bytes(32), 'hex'),
  'interos_cron_secret',
  'Agendador do INTEROS: o mesmo valor da variável CRON_SECRET na Vercel'
)
where not exists (select 1 from vault.secrets where name = 'interos_cron_secret');

select cron.schedule(
  'interos-central',
  '*/5 * * * *',
  $$
    select net.http_post(
      url := 'https://<DOMINIO>/api/cron/central',
      headers := jsonb_build_object(
        'authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'interos_cron_secret'),
        'content-type', 'application/json'
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 55000
    );
  $$
);

select decrypted_secret as chave from vault.decrypted_secrets where name = 'interos_cron_secret';
