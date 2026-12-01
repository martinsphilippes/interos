-- =====================================================================================================================
-- INTEROS — Portal do Contador, Carteira fase 2 (docs/portal-contador/03-especificacao.md, seção 7.2).
--
-- Coleção nova:
-- - partner_requests: cadastros de cliente feitos pelo escritório (ficam na carteira, fora do funil, até a Intercert
--   aprovar; aprovado, vira lead com origem "contador") e pedidos de correção do cadastro de um cliente da carteira
--   (a Intercert aprova antes de gravar no cadastro mestre). Situação, quem pediu, quem decidiu, quando e o motivo.
-- Aditiva: não altera nem apaga dados. Como as demais coleções, só o papel interos_app tem acesso (nada exposto a
-- anon/authenticated). Aplicar no Supabase ANTES do deploy que traz o código.
-- =====================================================================================================================

select interos.create_doc_table('partner_requests');
