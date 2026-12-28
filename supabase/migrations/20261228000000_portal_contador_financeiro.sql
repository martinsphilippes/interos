-- =====================================================================================================================
-- INTEROS — Portal do Contador, Financeiro do escritório (docs/portal-contador/05-modulos-de-trabalho.md, seção 8.6).
--
-- Coleções novas:
-- - partner_finance_settings: ajustes, chave Pix e saldo de abertura (id = escritório). Também é a trava das mudanças.
-- - partner_finance_rules: o que se repete e o honorário de cada cliente (id hon__<cliente>).
-- - partner_finance_entries: contas a receber e a pagar. As que se repetem têm id <repetição>__<mês ou dia>.
-- - partner_finance_links: links de pagamento mandados aos clientes (id = hash do token).
-- Aditiva: não altera nem apaga dados. Só o papel interos_app tem acesso. Aplicar no Supabase ANTES do deploy.
-- =====================================================================================================================

select interos.create_doc_table('partner_finance_settings');
select interos.create_doc_table('partner_finance_rules');
select interos.create_doc_table('partner_finance_entries');
select interos.create_doc_table('partner_finance_links');
