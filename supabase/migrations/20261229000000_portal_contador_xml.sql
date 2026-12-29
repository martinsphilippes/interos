-- =====================================================================================================================
-- INTEROS — Portal do Contador, XMLInter (docs/portal-contador/05-modulos-de-trabalho.md, seção 8.8).
--
-- Coleções novas:
-- - partner_xmls: as notas dos clientes do escritório, uma linha por nota (id <escritório>__<chave>).
-- - partner_xml_files: o XML de cada nota e evento, comprimido.
-- - partner_xml_months: o mês de cada cliente, já somado (id <cliente>__<AAAA-MM>).
-- - partner_xml_series: os números de cada série e os que faltam.
-- - partner_xml_moves: importações e exportações, com quem fez e o que foi recusado.
-- - partner_xml_boxes: quanto cada escritório guarda (id = escritório). Também é a trava das mudanças.
-- Aditiva: não altera nem apaga dados. Só o papel interos_app tem acesso. Aplicar no Supabase ANTES do deploy.
-- =====================================================================================================================

select interos.create_doc_table('partner_xmls');
select interos.create_doc_table('partner_xml_files');
select interos.create_doc_table('partner_xml_months');
select interos.create_doc_table('partner_xml_series');
select interos.create_doc_table('partner_xml_moves');
select interos.create_doc_table('partner_xml_boxes');
