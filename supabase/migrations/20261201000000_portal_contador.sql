-- =====================================================================================================================
-- INTEROS — Portal do Contador, fundação (docs/portal-contador/03-especificacao.md, seção 6.8).
--
-- Coleções novas:
-- - partner_offices: escritórios contábeis parceiros (situação, submódulos ligados, vendedor responsável).
-- - partner_users: pessoas do portal, com identidade própria FORA de users (id pu_…). O login continua no Supabase
--   Auth (auth.users.raw_app_meta_data.interos_uid = id da pessoa), com cookie de sessão próprio.
-- - partner_memberships: vínculo pessoa ↔ escritório (função fixa e situação; id <escritório>__<pessoa>).
-- - partner_client_links: vínculo escritório ↔ cliente (categorias autorizadas e histórico; id <escritório>__<cliente>).
-- Aditiva: não altera nem apaga dados. Como as demais coleções, só o papel interos_app tem acesso (nada exposto a
-- anon/authenticated). Aplicar no Supabase ANTES do deploy que traz o código.
-- =====================================================================================================================

select interos.create_doc_table('partner_offices');
select interos.create_doc_table('partner_users');
select interos.create_doc_table('partner_memberships');
select interos.create_doc_table('partner_client_links');
