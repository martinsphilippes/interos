/**
 * ConnectInter — conversas inventadas do escritório Alfa: um cliente esperando com quem cuida dele, um sem dono, um que
 * passou das 24 horas, um contato que ainda não é cliente, uma conversa encerrada, uma reservada, as guias do mês passado
 * mandadas em lote, os modelos prontos e o uso do número. O número não existe: nada sai daqui.
 */
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { COLLECTIONS } from "../../src/domain/types";
import { addMonths, monthOf } from "../../src/domain/partners/bank-calendar";
import { DEFAULT_CLOSED_TEXT, DEFAULT_HOURS, channelId, contactKeys, previewOf, usageId, type Chat, type ChatChannel, type ChatMessage, type ChatSettings, type ChatUsage } from "../../src/domain/partners/office-chat";
import { documentTitle, type ChatBatch, type ChatBatchItem } from "../../src/domain/partners/office-chat-batch";
import { STANDARD_DEFS, STANDARD_TEMPLATES, standardTemplate, templateText, type ChatTemplate } from "../../src/domain/partners/office-chat-templates";
import type { OfficeClient } from "../../src/domain/partners/office-clients";
import { searchTerms, type DriveFile } from "../../src/domain/partners/office-drive";
import { competenceLabel } from "../../src/domain/partners/office-tasks";
import { sha256Tag } from "../../src/domain/stored-files";
import { dateKey } from "../../src/lib/format";
import { seal } from "../../src/server/integrations/vault";
import { stableId } from "../../src/server/partners/chat/store";
import type { SeedContext } from "./context";
import { daysAgo } from "./lib";
import { seedPdf } from "./office-drive";

const ANA = { byId: "pu_demo_ana", byName: "Ana Ribeiro" };
const BRUNO = { byId: "pu_demo_bruno", byName: "Bruno Teixeira" };
const MIN = 60_000;
const HOUR = 60;
const DAY = 24 * HOUR;
const ago = (minutes: number) => new Date(Date.now() - minutes * MIN).toISOString();

type Line = Partial<Omit<ChatMessage, "at">> & { ago: number; text: string };
const them = (minutes: number, text: string, more: Partial<ChatMessage> = {}): Line => ({ ago: minutes, from: "cliente", text, ...more });
const us = (by: typeof ANA, minutes: number, text: string, more: Partial<ChatMessage> = {}): Line => ({ ago: minutes, from: "escritorio", text, ...by, state: "lida", ...more });

export async function seedOfficeChat({ store }: SeedContext, officeId: string, officeName: string, clients: readonly OfficeClient[]): Promise<void> {
  const [market, clinic, studio] = clients;
  const base = { organizationId: "", officeId, createdAt: daysAgo(20), updatedAt: ago(1) };
  const add = <T extends { id: string; organizationId: string }>(collection: Parameters<typeof store.add>[0], { id, organizationId, ...data }: T) => {
    void organizationId;
    store.add(collection, id, data);
  };
  const channel: ChatChannel = { ...base, id: channelId(officeId, "100200300400500"), numberId: "100200300400500", wabaId: "500400300200100", phone: "558835210000", name: officeName, label: "Principal", status: "ativo", statusAt: daysAgo(20), onApp: true, tokenSealed: seal("demonstracao"), contactSync: "pronta", historySync: "pronta", historyProgress: 100, health: { at: ago(35), sends: "sim", problems: [], dailyLimit: 2000, quality: "boa" }, checkedAt: ago(35), pulse: "demonstracao", connectedAt: daysAgo(20), connectedByName: ANA.byName };
  add(COLLECTIONS.partnerChatChannels, channel);
  const here = { ...base, channelId: channel.id };

  const talk = (id: string, about: Partial<Chat>, lines: readonly Line[]): string => {
    const keys = contactKeys(channel.id, { phone: about.phone, userId: about.userId });
    const chatId = stableId(keys[0]);
    const messages = lines.map(({ ago: minutes, ...line }, i): ChatMessage => ({ ...here, chatId, from: "cliente", kind: "texto", ...line, id: `chat_message_alfa_${id}_${String(i).padStart(2, "0")}`, at: ago(minutes), wamid: line.from === "recado" || line.from === "sistema" ? undefined : `wamid.demo.${id}.${i}` }));
    const said = messages.filter((m) => m.from === "cliente" || m.from === "escritorio");
    const last = said[said.length - 1];
    const lastIn = said.filter((m) => m.from === "cliente").pop();
    const lastOut = said.filter((m) => m.from === "escritorio").pop();
    const pending = lastIn && last.from === "cliente" ? said.slice(said.findLastIndex((m) => m.from === "escritorio") + 1) : [];
    const open = about.status !== "encerrada";
    add<Chat>(COLLECTIONS.partnerChats, { ...here, id: chatId, keys, live: true, status: "aberta", ...(open && pending.length ? { waitingSince: pending[0].at, unread: pending.length } : {}), lastInboundAt: lastIn?.at, lastInboundWamid: lastIn?.wamid, lastReplyAt: lastOut?.at, lastAt: last.at, lastText: previewOf(last), lastFrom: last.from === "cliente" ? "cliente" : "escritorio", ...about });
    for (const m of messages) add(COLLECTIONS.partnerChatMessages, m);
    return chatId;
  };

  // As guias do mês passado, em lote.
  const month = addMonths(monthOf(dateKey(new Date())), -1);
  const today = dateKey(new Date());
  const drive = store.all<DriveFile>(COLLECTIONS.partnerFiles).filter((f) => f.officeId === officeId && f.competence === month && f.status === "ativo" && f.mimeType === "application/pdf");
  const [guide, payroll, other] = [drive.find((f) => f.clientId === market.id && f.folder === "fiscal")!, drive.find((f) => f.clientId === market.id && f.folder === "pessoal")!, drive.find((f) => f.clientId === clinic.id && f.folder === "pessoal")!];
  const templates = STANDARD_TEMPLATES.map((kind): ChatTemplate => {
    const { body, fields } = standardTemplate(kind, officeName);
    return { ...base, id: `chat_template_alfa_${kind}`, wabaId: channel.wabaId, name: `interos_${kind}`, language: "pt_BR", title: STANDARD_DEFS[kind].title, standard: kind, body, header: STANDARD_DEFS[kind].header, fields, category: "utilidade", status: "aprovado", createdByName: ANA.byName, syncedAt: ago(35) };
  });
  const [forDocument] = templates;
  templates.push({ ...base, id: "chat_template_alfa_horario", wabaId: channel.wabaId, name: "horario_de_fim_de_ano", language: "pt_BR", title: "Horário de fim de ano", body: "Olá, {{1}}! No fim do ano o escritório atende das 8h às 12h.\n\nBoas festas!", fields: [{ key: "contato", label: "Contato" }], category: "utilidade", status: "analise", createdByName: ANA.byName, syncedAt: ago(35) });
  for (const t of templates) add(COLLECTIONS.partnerChatTemplates, t);

  const sentAt = 4 * DAY;
  const batchId = "chat_batch_alfa_guias";
  const titleOf = (f: DriveFile) => documentTitle(f, today);
  const inBatch = (client: OfficeClient, file: DriveFile, order: number, more: Partial<ChatMessage>): Partial<ChatMessage> & { text: string } => {
    const values = [client.tradeName, titleOf(file)];
    return { kind: "documento", text: templateText(forDocument, values), file: { id: file.id, name: file.name, mime: file.mimeType, size: file.size, state: "pronto" }, batchId, itemId: `${batchId}_${String(order).padStart(4, "0")}`, template: { id: forDocument.id, title: forDocument.title, values }, ...more };
  };
  const receipt = await seedPdf("Comprovante de pagamento", "Pagamento do DAS pelo aplicativo do banco.");
  const hash = createHash("sha256").update(receipt).digest("hex");
  const receiptId = "partner_file_alfa_chat_01";
  add<DriveFile>(COLLECTIONS.partnerFiles, { ...base, id: receiptId, clientId: null, folder: "outro", competence: null, name: "comprovante-das.pdf", terms: searchTerms("comprovante-das.pdf", null), mimeType: "application/pdf", size: receipt.length, sha256: sha256Tag(hash), crc32: crc32(receipt), storage: "banco", chunkSize: receipt.length, chunkCount: 1, parts: [hash], status: "conversa", uploadedById: "whatsapp", uploadedByName: "Joana Lima", log: [], completedAt: ago(52), sentMonth: monthOf(today) });
  store.add(COLLECTIONS.partnerFileParts, `${receiptId}__00000`, { fileId: receiptId, contentBase64: receipt.toString("base64"), createdAt: ago(52) });

  const joana = talk("joana", { phone: "5588999991111", profileName: "Joana 🌻", savedName: "Joana Mercadinho", assigneeId: BRUNO.byId, department: "fiscal" }, [
    us(BRUNO, sentAt, "", inBatch(market, guide, 0, { state: "lida", deliveredAt: ago(sentAt - 1), readAt: ago(sentAt - 40) })),
    us(BRUNO, sentAt - 1, "", inBatch(market, payroll, 1, { state: "entregue", deliveredAt: ago(sentAt - 2) })),
    them(2 * DAY + 30, "Bom dia! Recebi as guias, obrigada."),
    us(BRUNO, 2 * DAY + 12, "Bom dia, Joana! Qualquer dúvida, é só chamar.", { reactions: { cliente: "👍" } }),
    them(52, "Paguei o DAS agora, segue o comprovante", { kind: "documento", file: { id: receiptId, name: "comprovante-das.pdf", mime: "application/pdf", size: receipt.length, state: "pronto" } }),
    us(BRUNO, 40, "Recebido! Já dou baixa aqui.", { quote: "wamid.demo.joana.4" }),
    { ago: 39, from: "recado", text: "Conferir se o valor bate com a guia antes de dar baixa.", ...ANA },
    them(26, "Outra coisa: contratei uma funcionária que começa na segunda. O que vocês precisam?"),
    them(25, "Ela já tem carteira digital https://www.gov.br/trabalho"),
  ]);
  const paulo = talk("paulo", { phone: "5588988123456", profileName: "Paulo Reis", linked: [clinic.id], assigneeId: ANA.byId, department: "contabil" }, [
    them(6 * HOUR, "Ana, o balancete de novembro já saiu?"),
    us(ANA, 5 * HOUR + 40, "Saiu hoje cedo, Dr. Paulo. Quer que eu mande por aqui ou prefere ver no portal?"),
    them(5 * HOUR + 31, "Pode mandar por aqui"),
    us(ANA, 5 * HOUR + 12, "Mando até o fim do dia, com as explicações das despesas que subiram.", { state: "entregue" }),
  ]);
  talk("bia", { phone: "5588997770011", profileName: "Bia Rocha", linked: [studio.id], department: "pessoal" }, [them(3 * HOUR + 10, "Oi! Vocês conseguem me mandar o contracheque da estagiária?"), them(3 * HOUR + 9, "Preciso para hoje se der 🙏")]);
  talk("jose", { phone: "5588988882222" }, [us(ANA, 9 * DAY, "José, sua declaração foi entregue e está sem pendência."), them(26 * HOUR, "Boa tarde. Chegou uma carta da Receita aqui em casa, o que eu faço?")]);
  talk("novo", { phone: "5588996661234", profileName: "Marina Alves" }, [them(47, "Olá! Peguei o contato com a Joana do mercadinho. Quanto custa para abrir uma ótica?")]);
  talk("papelaria", { phone: "5588998880000", name: "Papelaria Central", profileName: "Papelaria", status: "encerrada", noBatch: true }, [them(5 * DAY, "Boa tarde, o pedido de vocês saiu para entrega."), us(ANA, 5 * DAY - 20, "Recebemos, obrigada!")]);
  talk("socio", { phone: "5588991112233", name: "Roberto (sócio)", reserved: true, assigneeId: ANA.byId }, [them(8 * HOUR, "Ana, precisamos falar sobre a distribuição de lucros."), us(ANA, 7 * HOUR, "Amanhã às 9h, no escritório?")]);

  const day = ago(sentAt);
  add<ChatBatch>(COLLECTIONS.partnerChatBatches, { ...here, id: batchId, kind: "documentos", title: `Guias de ${competenceLabel(month)}`, templateId: forDocument.id, status: "pronto", nextAt: day, total: 3, sent: 2, delivered: 2, read: 1, failed: 1, toldFailed: 1, createdById: BRUNO.byId, createdByName: BRUNO.byName, createdAt: day, finishedAt: ago(sentAt - 3) });
  const item = (order: number, client: OfficeClient, chatId: string, contactName: string, phone: string, file: DriveFile, more: Partial<ChatBatchItem>) =>
    add<ChatBatchItem>(COLLECTIONS.partnerChatBatchItems, { ...here, id: `${batchId}_${String(order).padStart(4, "0")}`, batchId, order, clientIds: [client.id], clientName: client.tradeName, chatId, contactName, phone, fileId: file.id, fileName: file.name, title: titleOf(file), values: [client.tradeName, titleOf(file)], state: "enviada", createdAt: day, ...more });
  item(0, market, joana, "Joana Mercadinho", "5588999991111", guide, { state: "lida", sentAt: day, deliveredAt: ago(sentAt - 1), readAt: ago(sentAt - 40), messageId: "chat_message_alfa_joana_00" });
  item(1, market, joana, "Joana Mercadinho", "5588999991111", payroll, { state: "entregue", sentAt: ago(sentAt - 1), deliveredAt: ago(sentAt - 2), messageId: "chat_message_alfa_joana_01" });
  item(2, clinic, paulo, "Paulo Reis", "5588988123456", other, { state: "falhou", error: "O WhatsApp não entregou para este número. Confira o telefone." });

  add<ChatSettings>(COLLECTIONS.partnerChatSettings, {
    ...base,
    id: officeId,
    hours: DEFAULT_HOURS,
    closedOn: true,
    closedText: DEFAULT_CLOSED_TEXT,
    quickReplies: [
      { id: "qr_demo_1", title: "Admissão", text: "Para a admissão, mande por aqui: CPF, data de nascimento, endereço com CEP, função, salário e o dia em que começa." },
      { id: "qr_demo_2", title: "Prazo das guias", text: "As guias do mês saem até o dia 15. Se precisar antes, é só avisar." },
      { id: "qr_demo_3", title: "Horário", text: "O escritório atende de segunda a sexta, das 8h às 18h." },
    ],
  });
  for (const [months, received, sent, billed] of [[0, 214, 387, { gratis: 341, utilidade: 46 }], [1, 402, 1311, { gratis: 1000, servico: 188, utilidade: 123 }]] as const) {
    const id = usageId(channel.id, new Date(`${addMonths(monthOf(today), -months)}-15T12:00:00.000Z`));
    add<ChatUsage>(COLLECTIONS.partnerChatUsage, { ...here, id, month: id.slice(-7), received, sent, billed, waits: { "15min": 96 + months * 40, "1h": 41, "4h": 17, "1dia": 6, mais: 2 } });
  }
}
