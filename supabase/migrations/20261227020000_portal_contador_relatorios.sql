-- =====================================================================================================================
-- INTEROS — Portal do Contador, relatórios por e-mail (docs/portal-contador/05-modulos-de-trabalho.md, seção 8.3).
--
-- Coleção nova:
-- - partner_report_subscriptions: qual relatório cada pessoa do escritório recebe (id <escritório>__<pessoa>__<relatório>)
--   e a data e o resultado dos últimos envios. O conteúdo do relatório não é guardado.
-- Ninguém recebe nada até ligar no portal.
-- Aditiva: não altera nem apaga dados. Só o papel interos_app tem acesso. Aplicar no Supabase ANTES do deploy.
-- =====================================================================================================================

select interos.create_doc_table('partner_report_subscriptions');
