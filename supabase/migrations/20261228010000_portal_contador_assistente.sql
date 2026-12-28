-- =====================================================================================================================
-- INTEROS — Portal do Contador, Assistente de IA (docs/portal-contador/05-modulos-de-trabalho.md, seção 8.7).
--
-- Coleções novas:
-- - partner_ai_chats: conversas. São de quem perguntou, até a pessoa compartilhar com o escritório.
-- - partner_ai_turns: perguntas e respostas (id <escritório>__<código gerado no navegador>).
-- - partner_ai_usage: uso e custo do mês (id <escritório>__<AAAA-MM>), sem conteúdo. Também é a trava do limite.
-- Aditiva: não altera nem apaga dados. Só o papel interos_app tem acesso. Aplicar no Supabase ANTES do deploy.
-- =====================================================================================================================

select interos.create_doc_table('partner_ai_chats');
select interos.create_doc_table('partner_ai_turns');
select interos.create_doc_table('partner_ai_usage');
