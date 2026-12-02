-- =====================================================================================================================
-- INTEROS — Integração bancária (docs/integracao-bradesco.md, parte 1).
--
-- Coleção nova:
-- - bank_integrations: um documento por banco e ambiente (id `bradesco__homologacao` / `bradesco__producao`) com o
--   certificado digital do mTLS CIFRADO no cofre do INTEROS (AES-256-GCM; a chave privada nunca é gravada aberta), os
--   dados públicos do certificado (titular, validade, impressão digital) e a chave Pix que recebe.
-- Aditiva: não altera nem apaga dados. Como as demais coleções, só o papel interos_app tem acesso (nada exposto a
-- anon/authenticated). Aplicar no Supabase ANTES do deploy que traz o código.
-- =====================================================================================================================

select interos.create_doc_table('bank_integrations');
