-- =====================================================================================================================
-- INTEROS — Portal do Contador, TaskInter (docs/portal-contador/05-modulos-de-trabalho.md, seção 8.2).
--
-- Coleções novas:
-- - partner_routines: rotinas do escritório contábil (o que se repete e os modelos de processo).
-- - partner_tasks: tarefas do escritório. As das rotinas têm id <rotina>__<documento>__<competência>: gerar de novo não
--   duplica.
-- O submódulo "tarefas" nasce desligado (vendido à parte): liga-se por escritório em Administração › Parceiros.
-- Aditiva: não altera nem apaga dados. Só o papel interos_app tem acesso. Aplicar no Supabase ANTES do deploy.
-- =====================================================================================================================

select interos.create_doc_table('partner_routines');
select interos.create_doc_table('partner_tasks');
