-- =====================================================================================================================
-- INTEROS — Certificados digitais (docs/portal-contador/03-especificacao.md, seção 7.6; decisão D1, segunda rodada).
--
-- Coleção nova:
-- - certificate_orders: pedidos de certificado digital vendidos pelo Interos (e, na fase 2, pelo Portal do Contador):
--   titular, produto, preço e desconto, aceite na compra, contrato de venda simples e cobrança, e a fila da
--   certificação (pago, agendado, emitido com protocolo e validade, cancelado), com o histórico.
-- Aditiva: não altera nem apaga dados. Como as demais coleções, só o papel interos_app tem acesso (nada exposto a
-- anon/authenticated). Aplicar no Supabase ANTES do deploy que traz o código.
-- =====================================================================================================================

select interos.create_doc_table('certificate_orders');
