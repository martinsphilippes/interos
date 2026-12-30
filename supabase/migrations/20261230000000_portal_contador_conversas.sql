-- =====================================================================================================================
-- INTEROS — Portal do Contador, ConnectInter (docs/portal-contador/05-modulos-de-trabalho.md, seção 8.9).
--
-- Coleções novas:
-- - partner_chat_channels: números de WhatsApp dos escritórios (id <escritório>__<número na Meta>). A chave fica cifrada.
-- - partner_chats: contatos e conversas, uma por contato em cada número.
-- - partner_chat_messages: mensagens, recados internos e registros de cada conversa.
-- - partner_chat_settings: ajustes de cada escritório (id = escritório).
-- - partner_chat_templates: modelos de mensagem da conta do escritório na Meta (id <escritório>__<id na Meta>).
-- - partner_chat_batches e partner_chat_batch_items: envios em lote e as mensagens de cada um.
-- - partner_chat_usage: o mês de cada número (id <número>__<AAAA-MM>), sem conteúdo.
-- - partner_chat_inbox: avisos da Meta ainda não tratados (cada um some depois de tratado).
-- Aditiva: não altera nem apaga dados. Só o papel interos_app tem acesso. Aplicar no Supabase ANTES do deploy.
-- =====================================================================================================================

select interos.create_doc_table('partner_chat_channels');
select interos.create_doc_table('partner_chats');
select interos.create_doc_table('partner_chat_messages');
select interos.create_doc_table('partner_chat_settings');
select interos.create_doc_table('partner_chat_templates');
select interos.create_doc_table('partner_chat_batches');
select interos.create_doc_table('partner_chat_batch_items');
select interos.create_doc_table('partner_chat_usage');
select interos.create_doc_table('partner_chat_inbox');
