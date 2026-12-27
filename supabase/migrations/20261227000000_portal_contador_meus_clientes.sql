-- =====================================================================================================================
-- INTEROS — Portal do Contador, clientes próprios do escritório (docs/portal-contador/03-especificacao.md, seção 8.1).
--
-- Coleção nova:
-- - partner_office_clients: base de clientes do escritório contábil (id <escritório>__<documento>), usada pelos módulos
--   de trabalho do portal. Não é o cadastro mestre (clients) e não gera lead.
-- Escritórios que já existem recebem o submódulo "meus-clientes" (é ligado por padrão nos novos).
-- Aditiva: não apaga dados. Só o papel interos_app tem acesso. Aplicar no Supabase ANTES do deploy que traz o código.
-- =====================================================================================================================

select interos.create_doc_table('partner_office_clients');

update interos.partner_offices
   set data = jsonb_set(data, '{submodules}', (data->'submodules') || '["meus-clientes"]'::jsonb)
 where jsonb_typeof(data->'submodules') = 'array'
   and not (data->'submodules') ? 'meus-clientes';
