-- =====================================================================================================================
-- INTEROS — Portal do Contador, AppInter (docs/portal-contador/05-modulos-de-trabalho.md, seção 8.5).
--
-- Coleções novas:
-- - partner_apps: o app de cada escritório para os clientes dele: nome, cor e WhatsApp (id = endereço do app).
-- - partner_app_logos: a logo do app (id = endereço). Separada porque partner_apps é lida a cada acesso.
-- - partner_app_people: pessoas dos clientes com acesso ao app (id ap_…): empresas, pastas, convite e aparelhos. Do
--   convite e do código de entrada, só o hash.
-- - partner_app_asks: documentos pedidos ao cliente. Os que se repetem têm id <regra>__<documento>__<competência>.
-- - partner_app_ask_rules: os pedidos que se repetem todo mês, trimestre ou ano.
-- - partner_app_tickets: solicitações do cliente ao escritório, com a conversa.
-- Aditiva: não altera nem apaga dados. Só o papel interos_app tem acesso. Aplicar no Supabase ANTES do deploy.
-- =====================================================================================================================

select interos.create_doc_table('partner_apps');
select interos.create_doc_table('partner_app_logos');
select interos.create_doc_table('partner_app_people');
select interos.create_doc_table('partner_app_asks');
select interos.create_doc_table('partner_app_ask_rules');
select interos.create_doc_table('partner_app_tickets');
