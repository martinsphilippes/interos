-- =====================================================================================================================
-- INTEROS — Portal do Contador, avisos (docs/portal-contador/03-especificacao.md, seção 7.5; decisão D-A5).
--
-- Coleção nova:
-- - partner_notices: avisos do portal para cada pessoa do escritório (licença a vencer, pedido aprovado ou recusado,
--   comissão liberada, paga ou estornada), com o evento de origem e o estado de leitura da pessoa. Id determinístico
--   por evento e pessoa (repetir o evento não duplica o aviso).
-- Aditiva: não altera nem apaga dados. Como as demais coleções, só o papel interos_app tem acesso (nada exposto a
-- anon/authenticated). Aplicar no Supabase ANTES do deploy que traz o código.
-- =====================================================================================================================

select interos.create_doc_table('partner_notices');
