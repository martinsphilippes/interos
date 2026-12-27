-- =====================================================================================================================
-- INTEROS — Portal do Contador, DriveInter (docs/portal-contador/05-modulos-de-trabalho.md, seção 8.4).
--
-- Coleções novas:
-- - partner_files: um documento por arquivo do escritório: nome, cliente, pasta, mês, tamanho, SHA-256, situação e
--   histórico. O conteúdo não fica aqui.
-- - partner_file_parts: o conteúdo em partes de 2 MB (base64), id <arquivo>__<nº da parte>, só dos arquivos guardados no
--   banco. Com o armazenamento de arquivos ligado (FILES_S3_*), o conteúdo dos novos fica lá e esta tabela não cresce.
-- - partner_drives: pastas próprias e espaço usado de cada escritório (id = escritório).
-- - partner_shares: links para alguém de fora baixar arquivos (id = sha256 do token; o token não é guardado).
-- Aditiva: não altera nem apaga dados. Só o papel interos_app tem acesso. Aplicar no Supabase ANTES do deploy.
-- =====================================================================================================================

select interos.create_doc_table('partner_files');
select interos.create_doc_table('partner_file_parts');
select interos.create_doc_table('partner_drives');
select interos.create_doc_table('partner_shares');
