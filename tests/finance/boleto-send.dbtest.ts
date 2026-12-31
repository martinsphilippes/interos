/**
 * Envio dos boletos pelo WhatsApp em lote (npm run test:db; src/server/finance/boleto-send.ts), com a Meta e o PDF
 * substituídos: nada sai para a rede.
 * - pela Meta: fila → envio com o PDF, o texto e o código; duas rodadas ao mesmo tempo sem repetir; limite do dia,
 *   horário e pausa; recusa da conta para a fila e devolve a mensagem; ritmo espera; cinco falhas seguidas param; avisos
 *   da Meta; rodada interrompida; cobrança paga, cancelada ou vencida enquanto esperava;
 * - pelo aplicativo do aparelho: separar, abrir, confirmar, pular, número errado, parar, e uma pessoa de cada vez;
 * - o «Enviar boleto» de uma cobrança marca o envio; os modelos na Meta; a lista da tela;
 * - a mensagem da Meta que a empresa escreveu: análise, espera, recusa, volta ao texto aprovado e conta trocada.
 *
 * O relógio fica em 2031: as mensagens de outros testes não contam no limite de 24 h. Tudo com prefixo próprio, apagado
 * no fim; o estado da fila e a mensagem da empresa (settings) que existirem antes voltam no fim.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Billing, BillingBoletoSend, Client, Communication, Contact, Contract, CurrentUser, DomainEvent, MessageTemplate, Notification, PortalLink, Settings } from "@/domain/types";
import type { MetaTemplate, NewWhatsappTemplate, OutboundWhatsappTemplate } from "@/server/integrations/whatsapp-cloud";
import type { ProviderResult } from "@/server/integrations/providers";
import type { WhatsappStopKind } from "@/domain/whatsapp-health";
import { pixCrc16 } from "@/domain/bradesco-cobranca";
import { bradescoBoleto } from "../integrations/boleto-fixture";

const meta = vi.hoisted(() => ({
  send: vi.fn<(to: string, template: OutboundWhatsappTemplate) => Promise<ProviderResult>>(),
  limit: vi.fn<() => Promise<{ ok: true; tier: string } | { ok: false; error: string }>>(),
  sample: vi.fn(async () => ({ ok: true as const, handle: "4::x" })),
  list: vi.fn<() => Promise<{ ok: true; templates: MetaTemplate[]; complete: boolean }>>(),
  create: vi.fn<(input: NewWhatsappTemplate) => Promise<Created>>(async (input) => ({ ok: true, id: `meta_${input.name}`, status: "PENDING" })),
  check: vi.fn<(asked?: boolean) => Promise<WhatsappStopKind | undefined>>(),
}));
type Created = { ok: true; id: string; status: string; category?: string } | { ok: false; error: string };
/** Conta do contrato de cobrança: os boletos dos testes saem dela. */
const ACCOUNT = vi.hoisted(() => ({ agency: "0386", account: "0041000" }));
vi.mock("@/server/integrations/whatsapp-cloud", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/integrations/whatsapp-cloud")>()),
  sendWhatsappTemplate: meta.send,
  whatsappMessagingLimit: meta.limit,
  uploadTemplateSample: meta.sample,
  createWhatsappTemplate: meta.create,
  listWhatsappTemplates: meta.list,
  checkWhatsappSending: meta.check,
}));
vi.mock("@/server/finance/boleto-pdf", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/finance/boleto-pdf")>()),
  billingBoletoPdf: async (b: Billing) => ({ buffer: Buffer.from(`pdf ${b.id}`), fileName: `boleto-${b.id}.pdf` }),
  productionCollection: async () => ({ beneficiaryName: "EMPRESA TESTE LTDA", beneficiaryDocument: "11222333000181", beneficiaryAddress: "Rua de Teste, 1", ...ACCOUNT, wallet: 9, species: 2, finePct: 0, interestMonthPct: 0, chargesFromDays: 1, writeOffDays: 0 }),
}));

const { create, getById, list, update } = await import("@/server/db");
const { closeDocdb, docdb } = await import("@/server/docdb");
const { COLLECTIONS } = await import("@/domain/types");
const { applyWhatsappStatuses } = await import("@/server/integrations/communications");
const { noteWhatsappReading } = await import("@/server/integrations/whatsapp-credentials");
const { sendBillingMessage } = await import("@/server/finance/service");
const { SYSTEM_ACTOR } = await import("@/server/finance/billing");
const { getOwnedFile, readFileBytes } = await import("@/server/files/store");
const { unseal } = await import("@/server/integrations/vault");
const { BOLETO_RESERVE_FOOTER, BOLETO_TEMPLATE_KINDS, SAMPLE_BOLETO_LINE, SAMPLE_PORTAL_URL } = await import("@/domain/boleto-send");
const { boletoMetaBody, DEFAULT_BOLETO_META_TEXT } = await import("@/domain/boleto-meta-text");
const { DEFAULT_BOLETO_TEXT } = await import("@/domain/boleto-text");
const { varyBoletoText } = await import("@/domain/boleto-variation");
const { PORTAL_BOLETO_URL_MASK, PORTAL_URL_MASK } = await import("@/domain/portal");
const { saveBoletoText, saveBoletoVariation } = await import("@/server/finance/boleto-message");
const {
  boletoMessages,
  createBoletoTemplates,
  listBoletoSends,
  metaSendStatus,
  pauseBoletoQueue,
  previewBoletoSend,
  queueBoletoSends,
  resumeBoletoQueue,
  returnBoletoSends,
  runBoletoQueue,
  saveBoletoMetaMessage,
  sendBoletoTest,
  stepDeviceSends,
  syncBoletoSends,
} = await import("@/server/finance/boleto-send");

const RUN = `bs${process.pid.toString(36)}${process.hrtime.bigint().toString(36).slice(-5)}`;
const ANA = { id: `${RUN}_ana`, name: "Ana Teste", role: "admin", isAdmin: true, isManager: true, departmentId: "financeiro" } as unknown as CurrentUser;
const BIA = { ...ANA, id: `${RUN}_bia`, name: "Bia Teste" } as CurrentUser;
const QUEUE_DOC = "setting_envio_boletos";
const MESSAGE_DOC = "setting_mensagem_boleto";
/** O corpo de quem nunca editou a mensagem da Meta. */
const DEFAULT_BODY = boletoMetaBody(DEFAULT_BOLETO_META_TEXT);
const ENV = { WHATSAPP_ACCESS_TOKEN: "teste-sem-envio", WHATSAPP_PHONE_NUMBER_ID: "000000000000000", WHATSAPP_BUSINESS_ACCOUNT_ID: "777", NEXT_PUBLIC_APP_URL: "https://interos.test" };
/** Pix copia e cola bem formado (o dígito do fim confere). */
const PIX = ((body: string) => body + pixCrc16(body))("00020126180014BR.GOV.BCB.PIX6304");
const sql = () => docdb.sql();

let day = 0;
/** Cada teste começa num dia novo (12h de Brasília): o limite de 24 h de um não pesa no outro. */
function nextDay(time = "15:00:00") {
  day += 2;
  const date = new Date(Date.UTC(2031, 0, 1 + day));
  vi.setSystemTime(`${date.toISOString().slice(0, 10)}T${time}.000Z`);
}
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

let seq = 0;
interface Case {
  id: string;
  clientId: string;
  phone: string;
}
/** Cliente com celular, contrato e boleto do INTEROS (com Pix) em aberto. */
async function boleto(patch: Partial<Billing> = {}, contact: Partial<Contact> | null = {}): Promise<Case> {
  seq += 1;
  const n = String(seq).padStart(4, "0");
  const [clientId, contractId, id] = ["cli", "ct", "b"].map((p) => `${RUN}_${p}${n}`);
  const phone = `55889${String(80_000_000 + seq)}`;
  const nossoNumero = `6363${String(1_000_000 + seq)}`;
  const { amount = 100 + seq, dueDate = inDays(5) } = patch;
  const printed = bradescoBoleto({ ...ACCOUNT, nossoNumero, dueDate: dueDate.slice(0, 10), cents: Math.round(amount * 100) });
  await create<Client>(COLLECTIONS.clients, { legalName: `CLIENTE ${n} LTDA`, tradeName: `Cliente ${n}`, status: "ativo", mrr: 0, tags: [] } as never, clientId);
  await create<Contract>(COLLECTIONS.contracts, { clientId, number: `CT-${n}`, version: 1, status: "liberado", items: [], setupTotal: 0, monthlyTotal: 100, hardwareTotal: 0, billingDay: 5, recurrence: "mensal", termMonths: 0, signers: [], financialStatus: "aprovado", documentIds: [], createdBy: ANA.id } as never, contractId);
  if (contact) await create<Contact>(COLLECTIONS.contacts, { clientId, name: `Dono ${n}`, role: "Responsável", whatsapp: phone, isPrimary: false, ...contact } as never, `${RUN}_p${n}`);
  await create<Billing>(
    COLLECTIONS.billing,
    { clientId, contractId, type: "mensalidade", competence: "2031-02", installment: 1, amount, dueDate, status: "aberta", provider: "bradesco", externalId: nossoNumero, boleto: { nossoNumero, ...printed, banco: "Bradesco" }, pix: { copiaECola: PIX }, ...patch } as never,
    id,
  );
  return { id, clientId, phone };
}
const boletos = async (n: number) => {
  const out: Case[] = [];
  for (let i = 0; i < n; i++) out.push(await boleto());
  return out;
};
const load = async (id: string) => (await getById<Billing>(COLLECTIONS.billing, id))!;
const sendOf = async (c: Case) => (await load(c.id)).boletoSend;
const statusOf = async (cases: Case[]) => Promise.all(cases.map(async (c) => (await sendOf(c))?.status));
const linksOf = (c: Case) => list<PortalLink>(COLLECTIONS.portalLinks, { where: [["clientId", "==", c.clientId]] });
const messagesTo = (c: Case) => list<Communication>(COLLECTIONS.communications, { where: [["entityId", "==", c.id]] });
const noticesOf = async (userId: string) => (await list<Notification>(COLLECTIONS.notifications, { where: [["userId", "==", userId]] })).map((n) => n.title);
const queueValue = async () => ((await getById<Settings>(COLLECTIONS.settings, QUEUE_DOC))?.value ?? {}) as { paused?: { reason: string; error?: boolean } | null; lease?: unknown };
const ids = (cases: Case[]) => cases.map((c) => c.id);
let wamid = 0;

const saved: { queue: Settings | null; message: Settings | null } = { queue: null, message: null };
beforeAll(async () => {
  if (!process.env.DATABASE_URL) throw new Error("Defina DATABASE_URL (veja scripts/db-local.sh)");
  vi.useFakeTimers({ toFake: ["Date"] });
  nextDay();
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  [saved.queue, saved.message] = await Promise.all([QUEUE_DOC, MESSAGE_DOC].map((id) => getById<Settings>(COLLECTIONS.settings, id)));
  for (const kind of BOLETO_TEMPLATE_KINDS) {
    await create<MessageTemplate>(COLLECTIONS.messageTemplates, { name: `boleto_pdf_${kind}_v1`, language: "pt_BR", category: "utilidade", status: kind === "botao" ? "aprovado" : "em_analise", body: DEFAULT_BODY, header: "document", variables: [], context: "cobranca" } as never, `${RUN}_${kind}`);
  }
});

beforeEach(async () => {
  nextDay();
  await sql()`delete from interos.settings where id in (${QUEUE_DOC}, ${MESSAGE_DOC})`;
  await sql()`delete from interos.channel_connections where id = 'whatsapp'`;
  await sql()`update interos.billing set data = data - 'boletoSend' where id like ${`${RUN}%`} and data->'boletoSend'->>'status' in ('na_fila', 'enviando')`;
  meta.limit.mockReset().mockResolvedValue({ ok: true, tier: "TIER_2K" });
  meta.send.mockReset().mockImplementation(async () => ({ ok: true, externalId: `wamid.${RUN}.${++wamid}` }));
  meta.check.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  const like = `${RUN}%`;
  await sql()`delete from interos.stored_file_chunks where data->>'fileId' in (select f.id from interos.stored_files f join interos.communications c on c.id = f.data->>'ownerId' where c.data->>'createdBy' like ${like})`;
  await sql()`delete from interos.stored_files where data->>'ownerId' in (select id from interos.communications where data->>'createdBy' like ${like})`;
  for (const table of ["communications", "events", "timeline_events", "portal_links", "contacts"]) await sql()`delete from interos.${sql()(table)} where data->>'clientId' like ${like}`;
  await sql()`delete from interos.events where data->>'actorId' like ${like}`;
  await sql()`delete from interos.communications where data->>'createdBy' like ${like}`;
  await sql()`delete from interos.notifications where data->>'userId' like ${like}`;
  for (const table of ["billing", "contracts", "clients", "message_templates"]) await sql()`delete from interos.${sql()(table)} where id like ${like}`;
  await sql()`delete from interos.message_templates where data->>'metaId' like 'meta_boleto_pdf_%'`;
  await sql()`delete from interos.settings where id in (${QUEUE_DOC}, ${MESSAGE_DOC})`;
  await sql()`delete from interos.channel_connections where id = 'whatsapp'`;
  for (const doc of [saved.queue, saved.message]) if (doc) await create<Settings>(COLLECTIONS.settings, { key: doc.key, value: doc.value, description: doc.description } as never, doc.id);
  vi.unstubAllEnvs();
  vi.useRealTimers();
  await closeDocdb();
});

describe("pela Meta", () => {
  it("da fila ao cliente: PDF, texto e o que os botões copiam; registro, histórico e aviso do fim", async () => {
    const [a, b] = await boletos(2);
    expect(await queueBoletoSends(ANA, [a.id, b.id])).toEqual({ queued: 2, refused: [] });
    expect(await sendOf(a)).toMatchObject({ via: "meta", status: "na_fila", by: ANA.id, byName: "Ana Teste", attempt: 0 });
    expect(await runBoletoQueue(60_000)).toBe("2 enviado(s)");

    expect(meta.send).toHaveBeenCalledTimes(2);
    const [to, template] = meta.send.mock.calls.find(([phone]) => phone === a.phone)!;
    expect(to).toBe(a.phone);
    expect(template).toMatchObject({ name: "boleto_pdf_botao_v1", language: "pt_BR", document: { filename: `boleto-${a.id}.pdf` }, copyCodes: { boleto: (await load(a.id)).boleto!.linhaDigitavel!.replace(/\D/g, ""), pix: PIX } });
    expect(Buffer.from(template.document!.bytes).toString()).toBe(`pdf ${a.id}`);
    expect(template.params).toEqual([expect.stringMatching(/^CLIENTE \d{4} LTDA$/), "mensalidade de fevereiro de 2031", expect.stringMatching(/^\d{2}\/\d{2}\/2031$/), (await load(a.id)).boleto!.linhaDigitavel, expect.stringMatching(/^https:\/\/interos\.test\/portal\/[\w-]{43}$/)]);

    const send = (await sendOf(a))!;
    expect(send).toMatchObject({ status: "enviada", to: a.phone, attempt: 1 });
    const [message, ...rest] = await messagesTo(a);
    expect(rest).toEqual([]);
    expect(message).toMatchObject({ id: send.communicationId, status: "enviada", provider: "meta", templateKey: "modelo:boleto_pdf_botao_v1", clientId: a.clientId, contactId: a.id.replace("_b", "_p") });
    expect(message.body).toMatch(/^Prezado CLIENTE \d{4} LTDA\n\nA Equipe INTERCERT está encaminhando o boleto referente à mensalidade de fevereiro de 2031 /);
    expect(message.body).toContain(`Anexo: boleto-${a.id}.pdf`);
    // O PDF que o cliente recebeu fica guardado na mensagem (o chat baixa o mesmo arquivo).
    expect(message.media).toMatchObject({ kind: "document", status: "pronta", name: `boleto-${a.id}.pdf`, mimeType: "application/pdf" });
    const file = await getOwnedFile({ ownerKind: "sent_document", ownerId: message.id, fileId: message.media!.fileId! });
    expect(Buffer.from(await readFileBytes(file!)).toString()).toBe(`pdf ${a.id}`);
    // O link abre o portal do cliente sem senha: no registro sai mascarado, e o texto enviado fica só cifrado.
    expect(JSON.stringify(message)).not.toContain(template.params.at(-1));
    expect(unseal(message.sealedBody)).toContain(`Portal do Cliente: ${template.params.at(-1)}`);
    expect(message.body).toContain(`Portal do Cliente: ${PORTAL_URL_MASK}`);
    expect(message.body).not.toContain("interos.test");
    expect(await linksOf(a)).toEqual([expect.objectContaining({ communicationId: message.id, contractId: a.id.replace("_b", "_ct") })]);
    expect((await linksOf(a))[0].revokedAt ?? null).toBeNull();
    const events = (await sql()`select data->>'title' as title, data->'payload'->>'batch' as batch from interos.events where data->>'clientId' = ${a.clientId}`) as unknown as { title: string; batch: string }[];
    expect(events.filter((e) => e.batch)).toEqual([{ title: expect.stringMatching(/^Boleto enviado por WhatsApp para Dono \d{4} \(Mensalidade 1 do contrato CT-\d{4}\)$/), batch: "true" }]);
    expect(await noticesOf(ANA.id)).toContain("Envio dos boletos terminado");
    expect((await queueValue()).lease).toBeNull();
  });

  it("não repete: já enviado, já na fila, sem celular, só o contador, paga e vencida ficam de fora com o motivo", async () => {
    const [sent, waiting] = await boletos(2);
    await queueBoletoSends(ANA, [sent.id]);
    await runBoletoQueue(60_000);
    await queueBoletoSends(ANA, [waiting.id]);
    const landline = await boleto({}, { whatsapp: undefined, phone: "(88) 3511-0000" });
    const accountant = await boleto({}, { role: "Contador" });
    const paid = await boleto({ status: "paga" });
    const overdue = await boleto({ dueDate: inDays(-1) });
    const noBoleto = await boleto({ boleto: undefined });
    const r = await queueBoletoSends(BIA, ids([sent, waiting, landline, accountant, paid, overdue, noBoleto]));
    expect(r.queued).toBe(0);
    expect(new Map(r.refused.map((x) => [x.id, x.text]))).toEqual(
      new Map([
        [sent.id, "O boleto já foi enviado"],
        [waiting.id, "Já está na fila de envio pela Meta"],
        [landline.id, "Só tem telefone fixo. Se ele tiver WhatsApp, coloque no campo WhatsApp do cadastro"],
        [accountant.id, "Sem celular do cliente no cadastro"],
        [paid.id, "Já foi paga"],
        [overdue.id, "Venceu antes do envio: cobre pela tela Cobranças"],
        [noBoleto.id, "Sem boleto pronto para enviar"],
      ]),
    );
  });

  it("fixo no campo WhatsApp recebe o boleto pela Meta", async () => {
    const b = await boleto({}, { whatsapp: "(88) 3511-0001", phone: "(88) 3511-0001" });
    expect(await queueBoletoSends(ANA, [b.id])).toMatchObject({ queued: 1, refused: [] });
    await runBoletoQueue(60_000);
    expect(await sendOf(b)).toMatchObject({ status: "enviada", to: "558835110001", attempt: 1 });
  });

  it("folha de carnê impresso fica fora da lista, a não ser que já tenha sido enviada", async () => {
    const carne = { id: "carne_t", sheet: 1, total: 6, at: inDays(0), by: ANA.id };
    const [paper, sent] = [await boleto({ carne }), await boleto()];
    await queueBoletoSends(ANA, [sent.id]);
    await runBoletoQueue(60_000);
    await update<Billing>(COLLECTIONS.billing, sent.id, { carne });
    const listed = (await listBoletoSends(ANA)).map((r) => r.id);
    expect(listed).not.toContain(paper.id);
    expect(listed).toContain(sent.id);
  });

  it("outro número: manda de novo só para o escolhido, guarda o envio de antes e segue os avisos de cada um", async () => {
    const second = "5588982150036";
    const [a, b] = await boletos(2);
    await update<Client>(COLLECTIONS.clients, a.clientId, { whatsapp2: "88982150036" });
    await queueBoletoSends(ANA, ids([a, b]));
    await runBoletoQueue(60_000);
    expect(await sendOf(a)).toMatchObject({ status: "enviada", to: a.phone });
    const first = (await sendOf(a))!.communicationId!;

    // Número que não é do cliente: não entra.
    expect((await queueBoletoSends(ANA, [b.id], new Date(), new Map([[b.id, second]]))).refused).toEqual([{ id: b.id, text: expect.stringContaining("não está mais no cadastro") }]);
    expect(await sendOf(b)).toMatchObject({ status: "enviada", to: b.phone });

    const again = () => queueBoletoSends(BIA, [a.id], new Date(), new Map([[a.id, second]]));
    expect(await again()).toEqual({ queued: 1, refused: [] });
    expect((await again()).queued).toBe(0); // já está na fila
    // Desistiu antes de sair: vale o envio que já tinha ido.
    expect(await returnBoletoSends(BIA, [a.id])).toBe(1);
    expect(await sendOf(a)).toMatchObject({ status: "enviada", to: a.phone, communicationId: first });
    expect((await sendOf(a))!.before).toBeUndefined();

    await again();
    meta.send.mockClear();
    expect(await runBoletoQueue(60_000)).toBe("1 enviado(s)");
    expect(meta.send.mock.calls.map(([to]) => to)).toEqual([second]);
    expect(await sendOf(a)).toMatchObject({ status: "enviada", to: second, chosen: true, before: [{ to: a.phone, communicationId: first, status: "enviada" }] });
    expect(await messagesTo(a)).toHaveLength(2);

    // O aviso atrasado do primeiro não mexe no segundo; a recusa do segundo não apaga o primeiro.
    const notice = async (communicationId: string, status: string, code?: number) => {
      const { externalId } = (await getById<Communication>(COLLECTIONS.communications, communicationId))!;
      await syncBoletoSends((await applyWhatsappStatuses([{ id: externalId!, status, ...(code ? { errors: [{ code }] } : {}) }])).changes);
    };
    await notice(first, "read");
    expect(await sendOf(a)).toMatchObject({ status: "enviada", before: [{ status: "lida" }] });
    await notice((await sendOf(a))!.communicationId!, "failed", 131026);
    const row = (await listBoletoSends(ANA)).find((r) => r.id === a.id)!;
    expect(row).toMatchObject({ group: "falha", contact: "Segundo WhatsApp", to: second, before: [{ to: a.phone, status: "lida" }] });
    expect(row.numbers.map((n) => [n.to, n.who])).toEqual([[a.phone, expect.stringContaining("Dono")], [second, "Segundo WhatsApp"]]);
    await returnBoletoSends(ANA, [a.id]);
    expect(await sendOf(a)).toMatchObject({ status: "lida", to: a.phone });
  });

  it("outro número: tirado do cadastro com o boleto na fila, não vai para ninguém", async () => {
    const a = await boleto();
    await update<Client>(COLLECTIONS.clients, a.clientId, { whatsapp2: "88982150037" });
    await queueBoletoSends(ANA, [a.id], new Date(), new Map([[a.id, "5588982150037"]]));
    await update<Client>(COLLECTIONS.clients, a.clientId, { whatsapp2: "88982150038" });
    await runBoletoQueue(60_000);
    expect(meta.send).not.toHaveBeenCalled();
    expect(await sendOf(a)).toMatchObject({ status: "falha", error: expect.stringContaining("não está mais no cadastro") });
  });

  it("boleto trocado pode ser enviado de novo", async () => {
    const c = await boleto();
    await queueBoletoSends(ANA, [c.id]);
    await runBoletoQueue(60_000);
    const b = await load(c.id);
    const nossoNumero = `9${b.externalId!.slice(1)}`;
    await update<Billing>(COLLECTIONS.billing, c.id, { externalId: nossoNumero, boleto: { ...b.boleto!, nossoNumero, ...bradescoBoleto({ ...ACCOUNT, nossoNumero, dueDate: b.dueDate.slice(0, 10), cents: b.amount * 100 }) } });
    expect(await queueBoletoSends(ANA, [c.id])).toMatchObject({ queued: 1 });
  });

  it("boleto que não confere com a cobrança (valor mudou, outra conta) não sai por nenhuma das vias", async () => {
    const changed = await boleto();
    await update<Billing>(COLLECTIONS.billing, changed.id, { amount: 999 });
    const otherAccount = await boleto();
    const b = await load(otherAccount.id);
    await update<Billing>(COLLECTIONS.billing, otherAccount.id, { boleto: { ...b.boleto!, ...bradescoBoleto({ ...ACCOUNT, account: "0041001", nossoNumero: b.externalId!, dueDate: b.dueDate.slice(0, 10), cents: b.amount * 100 }) } });
    const texts = [expect.stringContaining("O valor no código de barras"), expect.stringContaining("conta 41001, e não da conta do contrato de cobrança")];
    expect((await queueBoletoSends(ANA, [changed.id, otherAccount.id])).refused.map((r) => r.text)).toEqual(texts);
    expect((await stepDeviceSends(ANA, { prepare: [changed.id, otherAccount.id] })).refused.map((r) => r.text)).toEqual(texts);
    const rows = new Map((await listBoletoSends(ANA)).map((r) => [r.id, r]));
    expect(ids([changed, otherAccount]).map((id) => [rows.get(id)?.group, rows.get(id)?.note, rows.get(id)?.noPdf])).toEqual(texts.map((t) => ["impedido", t, true]));
  });

  it("duas rodadas ao mesmo tempo: uma envia, a outra espera, e ninguém recebe duas vezes", async () => {
    const cases = await boletos(8);
    await queueBoletoSends(ANA, ids(cases));
    const notes = await Promise.all([runBoletoQueue(60_000), runBoletoQueue(60_000), runBoletoQueue(60_000)]);
    expect(notes.filter((n) => n === "8 enviado(s)")).toHaveLength(1);
    expect(meta.send.mock.calls.map(([to]) => to).sort()).toEqual(cases.map((c) => c.phone).sort());
  });

  it("duas pessoas pondo os mesmos boletos na fila: cada um entra uma vez", async () => {
    const cases = await boletos(4);
    const r = await Promise.all([queueBoletoSends(ANA, ids(cases)), queueBoletoSends(BIA, ids(cases))]);
    expect(r[0].queued + r[1].queued).toBe(4);
    await runBoletoQueue(60_000);
    expect(meta.send).toHaveBeenCalledTimes(4);
  });

  it("limite do dia: manda o que cabe e continua no dia seguinte; o mesmo número não conta duas vezes", async () => {
    meta.limit.mockResolvedValue({ ok: true, tier: "TIER_3" }); // com a folga, cabem 2 clientes por dia
    const [a, b, c] = await boletos(3);
    const again = await boleto({ dueDate: inDays(6) }, { whatsapp: a.phone });
    await queueBoletoSends(ANA, ids([a, b, c, again]));
    expect(await runBoletoQueue(60_000)).toBe("3 enviado(s) · Limite diário da Meta atingido: continua quando abrir espaço");
    expect((await statusOf([a, b, c, again])).sort()).toEqual(["enviada", "enviada", "enviada", "na_fila"]);
    expect(await statusOf([again])).toEqual([(await statusOf([a]))[0]]);
    expect(await metaSendStatus()).toMatchObject({ limit: 3, limitKnown: true, used: 2 });
    expect(await runBoletoQueue(60_000)).toContain("Limite diário");
    vi.setSystemTime(Date.now() + 24 * 3600_000 + 60_000);
    expect(await runBoletoQueue(60_000)).toBe("1 enviado(s)");
  });

  it("fora do horário, pausada ou sem tempo de rodada: nada sai; continuando, sai", async () => {
    const [c] = await boletos(1);
    await queueBoletoSends(ANA, [c.id]);
    const noon = Date.now();
    vi.setSystemTime(noon + 9 * 3600_000);
    expect(await runBoletoQueue(60_000)).toBe("1 na fila · Fora do horário de envio (8h às 20h)");
    vi.setSystemTime(noon);
    await pauseBoletoQueue({ id: BIA.id, name: BIA.name });
    expect(await runBoletoQueue(60_000)).toBe("1 na fila · Pausado");
    expect(await metaSendStatus()).toMatchObject({ paused: { reason: "Pausado", byName: "Bia Teste" }, hold: "Pausado" });
    await resumeBoletoQueue();
    expect(await runBoletoQueue(0)).toBe("0 enviado(s)");
    expect(meta.send).not.toHaveBeenCalled();
    expect(await runBoletoQueue(60_000)).toBe("1 enviado(s)");
  });

  it("problema da conta: para tudo, devolve a mensagem à fila e avisa; resolvido, continua sem perder ninguém", async () => {
    const cases = await boletos(12);
    await queueBoletoSends(ANA, ids(cases));
    meta.send.mockResolvedValue({ ok: false, error: "Problema com o pagamento da conta", code: 131042 });
    expect(await runBoletoQueue(60_000)).toBe("0 enviado(s) · Problema com o pagamento da conta");
    expect(meta.send.mock.calls.length).toBeLessThanOrEqual(4);
    expect(new Set(await statusOf(cases))).toEqual(new Set(["na_fila"]));
    expect((await queueValue()).paused).toMatchObject({ reason: "Problema com o pagamento da conta", error: true });
    expect(await noticesOf(ANA.id)).toContain("O envio dos boletos parou");
    // A recusa também deixa os botões da tela inativos.
    expect(await metaSendStatus()).toMatchObject({ connected: true, stop: "pagamento" });

    // «Já resolvi, continuar» pergunta à Meta: ainda sem cartão, a fila espera; com ele, continua.
    meta.send.mockReset().mockImplementation(async () => ({ ok: true, externalId: `wamid.${RUN}.${++wamid}` }));
    meta.check.mockResolvedValue("pagamento");
    expect(await resumeBoletoQueue()).toBe("pagamento");
    expect((await queueValue()).paused ?? null).toBeNull();
    expect(await runBoletoQueue(60_000)).toMatch(/^12 na fila · A conta do WhatsApp está sem cartão válido/);
    expect(meta.send).not.toHaveBeenCalled();
    await noteWhatsappReading([], { since: new Date().toISOString(), asked: false });
    expect((await metaSendStatus()).stop).toBeUndefined();
    expect(await runBoletoQueue(60_000)).toBe("12 enviado(s)");
  });

  it("rápido demais: espera a próxima rodada, e desiste depois de cinco vezes", async () => {
    const [c] = await boletos(1);
    await queueBoletoSends(ANA, [c.id]);
    meta.send.mockResolvedValue({ ok: false, error: "Devagar", code: 130429 });
    for (let i = 1; i < 5; i++) {
      expect(await runBoletoQueue(60_000)).toBe("0 enviado(s) · Devagar");
      expect(await sendOf(c)).toMatchObject({ status: "na_fila", attempt: i });
    }
    expect((await queueValue()).paused ?? null).toBeNull();
    expect(await runBoletoQueue(60_000)).toBe("0 enviado(s) · 1 falha(s)");
    expect(await sendOf(c)).toMatchObject({ status: "falha", error: "Devagar", attempt: 5 });
    // «Tentar de novo»: volta para «a enviar».
    expect(await returnBoletoSends(BIA, [c.id])).toBe(1);
    expect(await sendOf(c)).toBeUndefined();
  });

  it("a rede caiu antes de a mensagem ir: volta para a fila sem parar nada, e a próxima rodada manda", async () => {
    const cases = await boletos(8);
    await queueBoletoSends(ANA, ids(cases));
    meta.send.mockResolvedValue({ ok: false, error: "Falha de rede", retryable: true });
    expect(await runBoletoQueue(60_000)).toBe("0 enviado(s) · Falha de rede");
    expect(meta.send.mock.calls.length).toBeLessThanOrEqual(4);
    expect(new Set(await statusOf(cases))).toEqual(new Set(["na_fila"]));
    expect((await queueValue()).paused ?? null).toBeNull();
    meta.send.mockReset().mockImplementation(async () => ({ ok: true, externalId: `wamid.${RUN}.${++wamid}` }));
    expect(await runBoletoQueue(60_000)).toBe("8 enviado(s)");
  });

  it("muitas mensagens para um número só segura ele; os outros seguem", async () => {
    const [slow, ok] = await boletos(2);
    meta.send.mockImplementation(async (to) => (to === slow.phone ? { ok: false, error: "Devagar com este", code: 131056 } : { ok: true, externalId: `wamid.${RUN}.${++wamid}` }));
    await queueBoletoSends(ANA, ids([slow, ok]));
    await runBoletoQueue(60_000);
    expect(await statusOf([slow, ok])).toEqual(["na_fila", "enviada"]);
  });

  it("cinco falhas seguidas param a fila; o resto continua esperando", async () => {
    const cases = await boletos(14);
    await queueBoletoSends(ANA, ids(cases));
    meta.send.mockResolvedValue({ ok: false, error: "Número sem WhatsApp", code: 131026 });
    await runBoletoQueue(60_000);
    const statuses = await statusOf(cases);
    const failed = statuses.filter((s) => s === "falha").length;
    expect(failed).toBeGreaterThanOrEqual(5);
    expect(failed).toBeLessThanOrEqual(8);
    expect(statuses.filter((s) => s === "na_fila")).toHaveLength(14 - failed);
    expect((await queueValue()).paused?.reason).toBe("5 envios falharam seguidos. O último: Número sem WhatsApp");
  });

  it("sem resposta da Meta: falha marcada como incerta, para ninguém mandar de novo sem olhar", async () => {
    const [c] = await boletos(1);
    await queueBoletoSends(ANA, [c.id]);
    meta.send.mockResolvedValue({ ok: false, error: "Falha de rede ao chamar a Meta", unanswered: true });
    await runBoletoQueue(60_000);
    expect(await sendOf(c)).toMatchObject({ status: "falha", uncertain: true, error: expect.stringContaining("Não dá para saber se a mensagem saiu") });
  });

  it("paga ou cancelada enquanto esperava: sai da fila; vencida: falha com o motivo", async () => {
    const [paid, canceled, late] = await boletos(3);
    await queueBoletoSends(ANA, ids([paid, canceled, late]));
    await update<Billing>(COLLECTIONS.billing, paid.id, { status: "paga" });
    await update<Billing>(COLLECTIONS.billing, canceled.id, { status: "cancelada" });
    await update<Billing>(COLLECTIONS.billing, late.id, { dueDate: inDays(-1) });
    expect(await runBoletoQueue(60_000)).toBe("0 enviado(s) · 1 falha(s)");
    expect(meta.send).not.toHaveBeenCalled();
    expect(await sendOf(paid)).toBeUndefined();
    expect(await sendOf(canceled)).toBeUndefined();
    expect(await sendOf(late)).toMatchObject({ status: "falha", error: expect.stringContaining("Venceu antes do envio") });
  });

  it("avisos da Meta: entregue e lida; recusa do cliente vira falha; recusa da conta devolve à fila e para", async () => {
    const [ok, wrong, account] = await boletos(3);
    await queueBoletoSends(ANA, ids([ok, wrong, account]));
    await runBoletoQueue(60_000);
    const externalId = async (c: Case) => (await messagesTo(c))[0].externalId!;
    const webhook = async (c: Case, status: string, code?: number) => {
      const { changes } = await applyWhatsappStatuses([{ id: await externalId(c), status, ...(code ? { errors: [{ code }] } : {}) }]);
      await syncBoletoSends(changes);
    };
    await webhook(ok, "read");
    await webhook(ok, "delivered"); // chegou atrasado
    expect(await sendOf(ok)).toMatchObject({ status: "lida" });
    await webhook(wrong, "failed", 131026);
    expect(await sendOf(wrong)).toMatchObject({ status: "falha", error: expect.stringMatching(/WhatsApp/) });
    expect((await queueValue()).paused ?? null).toBeNull();
    await webhook(account, "failed", 131042);
    expect((await sendOf(account))?.status).toBe("na_fila");
    expect((await queueValue()).paused).toMatchObject({ error: true });
  });

  it("rodada interrompida no meio: a comunicação diz o que já saiu", async () => {
    const [none, sent, unknown] = await boletos(3);
    const at = new Date(Date.now() - 11 * 60_000).toISOString();
    const stuck = async (c: Case): Promise<string> => {
      const communicationId = `${c.id}_com`;
      const boletoSend: BillingBoletoSend = { via: "meta", status: "enviando", ref: (await load(c.id)).externalId!, at, by: ANA.id, byName: ANA.name, to: c.phone, attempt: 1, communicationId };
      await update<Billing>(COLLECTIONS.billing, c.id, { boletoSend });
      return communicationId;
    };
    const message = (c: Case, id: string, patch: Partial<Communication>) => create<Communication>(COLLECTIONS.communications, { clientId: c.clientId, channel: "whatsapp", direction: "saida", entityType: "billing", entityId: c.id, address: c.phone, createdBy: ANA.id, ...patch } as never, id);
    await stuck(none);
    await message(sent, await stuck(sent), { status: "enviada", provider: "meta", externalId: "w" });
    await message(unknown, await stuck(unknown), { status: "nao_enviada", provider: "manual", error: "Em processamento" });
    expect(await runBoletoQueue(60_000)).toBe("1 enviado(s)");
    expect(meta.send.mock.calls.map(([to]) => to)).toEqual([none.phone]);
    expect(await sendOf(sent)).toMatchObject({ status: "enviada", attempt: 1 });
    expect(await sendOf(unknown)).toMatchObject({ status: "falha", uncertain: true });
  });

  it("«Tirar da fila» devolve para «a enviar»", async () => {
    const cases = await boletos(3);
    await queueBoletoSends(ANA, ids(cases));
    expect(await returnBoletoSends(ANA, [cases[0].id])).toBe(1);
    expect(await returnBoletoSends(ANA)).toBe(2);
    expect(await runBoletoQueue(60_000)).toBe("nada na fila");
    expect(meta.send).not.toHaveBeenCalled();
  });
});

describe("pelo WhatsApp do aparelho", () => {
  const prepare = (user: CurrentUser, ...cases: Case[]) => stepDeviceSends(user, { prepare: ids(cases) });
  const linkOf = async (c: Case) => getById<PortalLink>(COLLECTIONS.portalLinks, (await sendOf(c))!.linkId!);

  it("separar, abrir e confirmar: o texto com o PDF, o Pix e o portal na conversa e o registro com os links mascarados", async () => {
    const pix = ((body: string) => body + pixCrc16(body))("00020126180014BR.GOV.BCB.PIX6304");
    const c = await boleto({ pix: { copiaECola: pix } });
    const { ready, refused } = await prepare(ANA, c);
    expect(refused).toEqual([]);
    expect(ready[0]).toMatchObject({ id: c.id, contact: expect.stringMatching(/^Dono/), app: expect.stringContaining(`whatsapp://send?phone=${c.phone}&text=`) });
    const text = new URL(ready[0].web).searchParams.get("text")!;
    const [, portal] = /Boleto em PDF: (https:\/\/interos\.test\/portal\/[A-Za-z0-9_-]{43})\/boleto\/\d{11}\n/.exec(text)!;
    expect(text.split("\n")).toEqual(expect.arrayContaining([pix, expect.stringMatching(new RegExp(`portal do cliente: ${portal}$`))]));
    expect(await sendOf(c)).toMatchObject({ via: "aparelho", status: "aberta", by: ANA.id });
    const link = await linkOf(c);

    await stepDeviceSends(ANA, { opened: [c.id] });
    expect((await sendOf(c))?.openedAt).toBeTruthy();
    await stepDeviceSends(ANA, { sent: [c.id] });
    expect(await sendOf(c)).toMatchObject({ via: "aparelho", status: "enviada", to: c.phone });
    const [message, ...rest] = await messagesTo(c);
    expect(rest).toEqual([]);
    expect(message).toMatchObject({ status: "manual", provider: "manual", templateKey: "boleto_lote", address: c.phone });
    for (const mask of [PORTAL_BOLETO_URL_MASK, PORTAL_URL_MASK]) expect(message.body).toContain(mask);
    expect(message.body).not.toContain("interos.test/portal/");
    expect((await getById<PortalLink>(COLLECTIONS.portalLinks, link!.id))).toMatchObject({ communicationId: message.id });
    expect(meta.send).not.toHaveBeenCalled();
    // Confirmar duas vezes (toque repetido) não registra outra.
    await stepDeviceSends(ANA, { sent: [c.id] });
    expect(await messagesTo(c)).toHaveLength(1);
  });

  it("uma pessoa de cada vez, e nunca junto com a Meta", async () => {
    const [a, b] = await boletos(2);
    await prepare(ANA, a);
    expect((await prepare(BIA, a)).refused).toEqual([{ id: a.id, text: "Já está aberta no WhatsApp por Ana Teste" }]);
    expect((await queueBoletoSends(BIA, [a.id])).refused).toHaveLength(1);
    await queueBoletoSends(BIA, [b.id]);
    expect((await prepare(ANA, b)).refused).toEqual([{ id: b.id, text: "Já está na fila de envio pela Meta" }]);
    const [x] = await boletos(1);
    const race = await Promise.all([prepare(ANA, x), prepare(BIA, x)]);
    expect(race.flatMap((r) => r.ready)).toHaveLength(1);
  });

  it("deixar para depois e parar: volta para a lista e o link morre; número errado vira falha", async () => {
    const [later, wrong, stopped, opened] = await boletos(4);
    await prepare(ANA, later, wrong, stopped, opened);
    const links = await Promise.all([later, wrong, stopped].map(linkOf));
    await stepDeviceSends(ANA, { opened: [opened.id] });
    await stepDeviceSends(ANA, { later: [later.id] });
    await stepDeviceSends(ANA, { wrong: [wrong.id], release: [stopped.id, opened.id] });
    expect(await sendOf(later)).toBeUndefined();
    expect(await sendOf(wrong)).toMatchObject({ status: "falha", error: expect.stringContaining("Número errado") });
    expect(await sendOf(stopped)).toBeUndefined();
    // Já aberta no WhatsApp: «Parar» não a solta, porque pode ter sido enviada.
    expect(await sendOf(opened)).toMatchObject({ status: "aberta" });
    for (const l of links) expect((await getById<PortalLink>(COLLECTIONS.portalLinks, l!.id))?.revokedAt).toBeTruthy();
  });

  it("página recarregada: quem separou pega de volta; esquecida, qualquer pessoa pega depois de 15 minutos", async () => {
    const [c] = await boletos(1);
    await prepare(ANA, c);
    const first = await linkOf(c);
    expect((await prepare(ANA, c)).ready).toHaveLength(1);
    // O link da primeira vez não foi para ninguém: só o novo vale.
    expect((await getById<PortalLink>(COLLECTIONS.portalLinks, first!.id))?.revokedAt).toBeTruthy();
    expect((await linkOf(c))?.revokedAt).toBeUndefined();
    vi.setSystemTime(Date.now() + 16 * 60_000);
    expect((await prepare(BIA, c)).ready).toHaveLength(1);
    expect(await sendOf(c)).toMatchObject({ by: BIA.id });
  });
});

describe("a mensagem que a empresa escreveu", () => {
  const BIA_REF = { id: BIA.id, name: BIA.name };
  const textOf = (conversation: { web: string }) => new URL(conversation.web).searchParams.get("text")!;
  const changes = async () => (await list<DomainEvent>(COLLECTIONS.events, { where: [["type", "==", "settings.updated"]] })).filter((e) => e.actorId === BIA.id).map((e) => e.title);

  it("vale da próxima conversa em diante, para quem quer que envie, e o registro guarda o que cada cliente recebeu", async () => {
    const [before, later] = await boletos(2);
    const after = await boleto({ pix: undefined });
    const { ready: standard } = await stepDeviceSends(ANA, { prepare: [before.id] });
    expect(textOf(standard[0])).toContain("Aqui é a Intercert.");

    await saveBoletoText("Oi, {contato}! *{valor}* até {vencimento}:  \r\n{linhaDigitavel}\n\nPix:\n{pix}\n\nPortal: {linkPortal}", BIA_REF);
    const { ready } = await stepDeviceSends(ANA, { prepare: [after.id] });
    const line = (await load(after.id)).boleto!.linhaDigitavel;
    // Sem Pix nesta cobrança: sai o pedaço inteiro.
    expect(textOf(ready[0])).toMatch(new RegExp(`^Oi, Dono! \\*R\\$\u00a0[\\d,]+\\* até \\d{2}/\\d{2}/2031:\\n${line!.replace(/\./g, "\\.")}\\n\\nPortal: https://interos\\.test/portal/[\\w-]{43}$`));

    // Editada de novo com as duas conversas já abertas: o registro é do que foi na conversa.
    await saveBoletoText("Outro texto: {linkBoleto}", BIA_REF);
    await stepDeviceSends(ANA, { sent: [before.id, after.id] });
    const [[first], [second]] = await Promise.all([before, after].map(messagesTo));
    expect(first.body).toContain("Aqui é a Intercert.");
    expect(second.body).toMatch(/^Oi, Dono!/);
    expect(second.body).toContain(`Portal: ${PORTAL_URL_MASK}`);
    expect((await sendOf(after))?.text).toBeUndefined();
    expect(textOf((await stepDeviceSends(BIA, { prepare: [later.id] })).ready[0])).toMatch(/^Outro texto: https:/);
    expect((await previewBoletoSend(ANA, later.id)).device).toBe(`Outro texto: ${PORTAL_BOLETO_URL_MASK}`);
    // Número errado: a falha não carrega o texto.
    await stepDeviceSends(BIA, { wrong: [later.id] });
    expect(await sendOf(later)).toMatchObject({ status: "falha" });
    expect((await sendOf(later))?.text).toBeUndefined();
  });

  it("quem mudou aparece na tela e no histórico; de volta ao padrão, acompanha o padrão do INTEROS", async () => {
    expect((await boletoMessages())?.device).toMatchObject({ text: DEFAULT_BOLETO_TEXT, sample: { cliente: "CLIENTE DE EXEMPLO LTDA", beneficiario: "EMPRESA TESTE LTDA, CNPJ 11.222.333/0001-81" } });
    expect((await boletoMessages())?.device.changed).toBeUndefined();
    const known = (await changes()).length;
    await saveBoletoText("Segue: {pix}", BIA_REF);
    await saveBoletoText("Segue: {pix}  ", BIA_REF);
    expect((await boletoMessages())?.device).toMatchObject({ text: "Segue: {pix}", changed: { byName: "Bia Teste" } });
    expect(await changes()).toHaveLength(known + 1);
    await saveBoletoText(DEFAULT_BOLETO_TEXT, BIA_REF);
    expect((await getById<Settings>(COLLECTIONS.settings, MESSAGE_DOC))?.value.text).toBeNull();
    expect((await boletoMessages())?.device.text).toBe(DEFAULT_BOLETO_TEXT);
    expect(await changes()).toEqual(expect.arrayContaining(["Bia Teste mudou a mensagem dos boletos", "Bia Teste voltou a mensagem dos boletos ao texto padrão"]));
  });

  it("«Variar as palavras»: cada conversa sai com o texto da sua cobrança, e o registro guarda o que foi; desligada, vai igual para todos", async () => {
    const [a, b, c] = await boletos(3);
    const text = "Olá, {contato}!\n\nEstamos enviando o boleto da {parcela}, com vencimento em {vencimento}.\n\nPDF: {linkBoleto}\n\n{linhaDigitavel}\n\nPortal: {linkPortal}\n\nAgradecemos pela confiança.\n\nAtenciosamente,\nEquipe";
    await saveBoletoText(text, BIA_REF);
    await saveBoletoVariation(true, BIA_REF);
    const varied = (x: Case) => varyBoletoText(text, { seed: x.id, hello: "Boa tarde", room: Infinity });
    const { ready } = await stepDeviceSends(ANA, { prepare: ids([a, b]) });
    expect(await Promise.all([a, b].map(async (x) => (await sendOf(x))?.text))).toEqual([a, b].map(varied));
    const [sentA, sentB] = ready.map(textOf);
    for (const [message, x] of [[sentA, a], [sentB, b]] as const) {
      // A despedida sorteada é a que está escrita na conversa.
      expect(message.split("\n").slice(-4)).toEqual(varied(x).split("\n").slice(-4));
      expect(message).toContain((await load(x.id)).boleto!.linhaDigitavel);
    }

    // Desligada no meio: as que já estavam abertas são registradas como foram, e a próxima vai com o texto da empresa.
    await saveBoletoVariation(false, BIA_REF);
    await stepDeviceSends(ANA, { sent: ids([a, b]) });
    const [[recordA], [recordB]] = await Promise.all([a, b].map(messagesTo));
    const masked = (message: string) => message.replace(/https:\/\/\S+\/boleto\/\d+/, PORTAL_BOLETO_URL_MASK).replace(/https:\/\/\S+/, PORTAL_URL_MASK);
    expect([recordA.body, recordB.body]).toEqual([masked(sentA), masked(sentB)]);
    expect((await sendOf(a))?.text).toBeUndefined();
    const { ready: plain } = await stepDeviceSends(ANA, { prepare: [c.id] });
    expect((await sendOf(c))?.text).toBe(text);
    expect(textOf(plain[0])).toMatch(/^Olá, Dono!\n\nEstamos enviando o boleto da mensalidade de fevereiro\/2031, com vencimento em [\s\S]+\nAtenciosamente,\nEquipe$/);
  });

  it("a chave da variação e o texto não se apagam, nem salvos ao mesmo tempo, e cada mudança fica no histórico", async () => {
    const times = async () => {
      const titles = await changes();
      return ["ligou", "desligou"].map((what) => titles.filter((title) => title === `Bia Teste ${what} a variação das palavras na mensagem dos boletos`).length);
    };
    const [on, off] = await times();
    expect((await boletoMessages())?.device).toMatchObject({ text: DEFAULT_BOLETO_TEXT, vary: false });
    await Promise.all([saveBoletoVariation(true, BIA_REF), saveBoletoText("Segue: {pix}", ANA)]);
    expect((await boletoMessages())?.device).toMatchObject({ text: "Segue: {pix}", vary: true, changed: { byName: "Ana Teste" } });
    // Mexer na chave não conta como mudar o texto.
    await saveBoletoVariation(false, BIA_REF);
    await saveBoletoVariation(false, BIA_REF);
    expect((await boletoMessages())?.device).toMatchObject({ text: "Segue: {pix}", vary: false, changed: { byName: "Ana Teste" } });
    expect(await times()).toEqual([on + 1, off + 1]);
    // Só a chave, sem texto da empresa: ninguém editou a mensagem.
    await sql()`delete from interos.settings where id = ${MESSAGE_DOC}`;
    await saveBoletoVariation(true, BIA_REF);
    expect((await boletoMessages())?.device).toMatchObject({ text: DEFAULT_BOLETO_TEXT, vary: true });
    expect((await boletoMessages())?.device.changed).toBeUndefined();
  });

  it("texto sem como pagar ou com dado que não existe não é salvo", async () => {
    await expect(saveBoletoText("Olá! Pague até {vencimento}", BIA_REF)).rejects.toThrow("Falta como pagar");
    await expect(saveBoletoText("Olá, {nome}! {pix}", BIA_REF)).rejects.toThrow("{nome} não é um dado do boleto");
    expect((await boletoMessages())?.device.text).toBe(DEFAULT_BOLETO_TEXT);
  });
});

describe("a mensagem da Meta que a empresa escreveu", () => {
  const ANA_REF = { id: ANA.id, name: ANA.name };
  const TEXT = "Prezado {cliente},\n\nO boleto de *{valor}* vence em {vencimento} e está no PDF acima.\n\nCódigo do boleto:\n{linhaDigitavel}\n\nEquipe INTERCERT";
  const setTemplates = (names: string[], patch: Partial<MessageTemplate>) => sql()`update interos.message_templates set data = data || ${sql().json(patch as never)} where data->>'name' in ${sql()(names)}`;
  const created = () => meta.create.mock.calls.map(([input]) => input.name);
  const inUse = async () => (await boletoMessages())?.meta;

  const cleanNew = () => sql()`delete from interos.message_templates where data->>'metaId' like 'meta_boleto_pdf_%'`;
  beforeEach(async () => {
    await cleanNew();
    meta.create.mockReset().mockImplementation(async (input) => ({ ok: true, id: `meta_${input.name}`, status: "PENDING" }));
    meta.sample.mockClear();
  });
  afterAll(async () => {
    await cleanNew();
    meta.create.mockClear();
    meta.sample.mockClear();
  });

  it("texto novo vai para a análise nos dois modelos; a fila espera e sai com ele depois de aprovado", async () => {
    const [c] = await boletos(1);
    await queueBoletoSends(ANA, [c.id]);
    expect(await saveBoletoMetaMessage(`  ${TEXT}\n\n\n`, ANA_REF)).toEqual({ state: "em_analise" });
    expect(created()).toEqual(["boleto_pdf_botao_v2", "boleto_pdf_codigo_v2"]);
    expect(meta.create.mock.calls[0][0]).toMatchObject({ body: boletoMetaBody(TEXT), examples: ["CLIENTE DE EXEMPLO LTDA", "R$ 150,00", "05/01/2027", expect.stringMatching(/^03399\.02694 /)] });
    expect(await inUse()).toMatchObject({ text: TEXT, changed: { byName: "Ana Teste" } });
    // Para voltar num toque: o último texto que ela aprovou.
    expect((await metaSendStatus()).template).toMatchObject({ state: "em_analise", lastApproved: DEFAULT_BOLETO_META_TEXT });
    expect(await runBoletoQueue(60_000)).toBe("1 na fila · A mensagem dos boletos não está aprovada na Meta");
    expect(meta.send).not.toHaveBeenCalled();

    // Só o sem botões foi aprovado: já envia, e a tela conta que os botões ainda estão na análise.
    await setTemplates(["boleto_pdf_codigo_v2"], { status: "aprovado" });
    expect((await metaSendStatus()).template).toMatchObject({ state: "aprovada", kind: "codigo", buttonsPending: true });
    await setTemplates(["boleto_pdf_botao_v2"], { status: "aprovado", category: "marketing" });
    expect((await metaSendStatus()).template).toMatchObject({ state: "aprovada", kind: "botao", buttonsPending: undefined, marketing: true });
    expect(await runBoletoQueue(60_000)).toBe("1 enviado(s)");
    const [, template] = meta.send.mock.calls[0];
    expect(template).toMatchObject({ name: "boleto_pdf_botao_v2", params: [expect.stringMatching(/^CLIENTE \d{4} LTDA$/), expect.stringMatching(/^R\$ \d+,00$/), expect.stringMatching(/2031$/), (await load(c.id)).boleto!.linhaDigitavel] });
    expect((await messagesTo(c))[0].body).toMatch(/^Prezado CLIENTE \d{4} LTDA,\n\nO boleto de \*R\$ \d+,00\* vence em /);
    // O texto não tem o link do portal: nenhum nasce.
    expect(await linksOf(c)).toEqual([]);
    const changes = (await list<DomainEvent>(COLLECTIONS.events, { where: [["actorId", "==", ANA.id]] })).filter((e) => e.type === "settings.updated").map((e) => e.title);
    expect(changes).toContain("Ana Teste mudou a mensagem dos boletos pela Meta");
  });

  it("de volta ao texto que a Meta já aprovou: vale na hora, sem outra análise", async () => {
    await saveBoletoMetaMessage(TEXT, ANA_REF);
    await setTemplates(["boleto_pdf_codigo_v1"], { status: "aprovado" });
    meta.create.mockClear();
    expect(await saveBoletoMetaMessage(DEFAULT_BOLETO_META_TEXT, ANA_REF)).toEqual({ state: "aprovada" });
    expect(created()).toEqual([]);
    const [c] = await boletos(1);
    await queueBoletoSends(ANA, [c.id]);
    await runBoletoQueue(60_000);
    expect(meta.send.mock.calls[0][1]).toMatchObject({ name: "boleto_pdf_botao_v1" });
    await setTemplates(["boleto_pdf_codigo_v1"], { status: "em_analise" });
  });

  it("a Meta não aceita nem analisar, ou o texto tem problema: nada muda, e o motivo aparece", async () => {
    meta.create.mockResolvedValue({ ok: false, error: "Muitas variáveis para o tamanho do texto (2388293)" });
    await expect(saveBoletoMetaMessage(TEXT, ANA_REF)).rejects.toThrow("A Meta não aceitou a mensagem: Muitas variáveis para o tamanho do texto (2388293)");
    await expect(saveBoletoMetaMessage("{cliente}, o boleto chegou.", ANA_REF)).rejects.toThrow("começa com um dado");
    expect(await inUse()).toMatchObject({ text: DEFAULT_BOLETO_META_TEXT, changed: undefined });
    expect((await metaSendStatus()).template.state).toBe("aprovada");
  });

  it("só um dos dois modelos entrou na análise: vale, e o outro vai quando pedirem de novo", async () => {
    meta.create.mockResolvedValueOnce({ ok: false, error: "Botão não liberado" });
    expect(await saveBoletoMetaMessage(TEXT, ANA_REF)).toEqual({ state: "em_analise" });
    expect(await createBoletoTemplates(ANA_REF)).toEqual({ created: 1, errors: [] });
    expect(created()).toEqual(["boleto_pdf_botao_v2", "boleto_pdf_codigo_v2", "boleto_pdf_botao_v2"]);
  });

  it("sem a conta ligada, o texto fica guardado e vai para a análise depois", async () => {
    vi.stubEnv("WHATSAPP_BUSINESS_ACCOUNT_ID", "");
    expect(await saveBoletoMetaMessage(TEXT, ANA_REF)).toEqual({ state: "falta" });
    expect(meta.create).not.toHaveBeenCalled();
    vi.stubEnv("WHATSAPP_BUSINESS_ACCOUNT_ID", ENV.WHATSAPP_BUSINESS_ACCOUNT_ID);
    expect((await metaSendStatus()).template.state).toBe("falta");
    expect(await createBoletoTemplates(ANA_REF)).toEqual({ created: 2, errors: [] });
    expect(meta.create.mock.calls[0][0].body).toBe(boletoMetaBody(TEXT));
  });

  it("número em outra conta: não cria, não testa nem põe na fila mensagem que não serviria, e o texto continua o de antes", async () => {
    meta.check.mockResolvedValue("conta");
    const [c] = await boletos(1);
    await expect(queueBoletoSends(ANA, [c.id])).rejects.toThrow("outra conta do WhatsApp");
    await expect(sendBoletoTest("88 9811-2040", ANA_REF)).rejects.toThrow("outra conta do WhatsApp");
    expect((await load(c.id)).boletoSend).toBeUndefined();
    await expect(saveBoletoMetaMessage(TEXT, ANA_REF)).rejects.toThrow("outra conta do WhatsApp");
    expect(meta.sample).not.toHaveBeenCalled();
    expect(meta.create).not.toHaveBeenCalled();
    expect((await inUse())?.text).toBe(DEFAULT_BOLETO_META_TEXT);
  });
});

describe("fora do lote, modelos e tela", () => {
  it("«Enviar boleto» de uma cobrança marca o envio e o lote não repete; lembrete sem boleto não marca", async () => {
    const [c, reminded] = await boletos(2);
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "");
    await sendBillingMessage(c.id, { channel: "whatsapp", includeBoleto: true }, { id: ANA.id, name: ANA.name });
    await sendBillingMessage(reminded.id, { channel: "whatsapp" }, { id: ANA.id, name: ANA.name });
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", ENV.WHATSAPP_ACCESS_TOKEN);
    expect(await sendOf(c)).toMatchObject({ via: "aparelho", status: "enviada", to: c.phone, by: ANA.id });
    expect(await sendOf(reminded)).toBeUndefined();
    expect((await queueBoletoSends(ANA, ids([c, reminded]))).refused).toEqual([{ id: c.id, text: "O boleto já foi enviado" }]);
  });

  it("a cobrança pelo WhatsApp de uma cobrança também não vai para o contador", async () => {
    const c = await boleto({}, { role: "Contador" });
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "");
    const { results } = await sendBillingMessage(c.id, { channel: "whatsapp", includeBoleto: true }, SYSTEM_ACTOR);
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", ENV.WHATSAPP_ACCESS_TOKEN);
    expect(results[0].to).toBeUndefined();
  });

  it("boleto sem Pix vai no modelo sem botões; enquanto ele não é aprovado, só esse boleto fica para trás", async () => {
    const [ok] = await boletos(1);
    const noPix = await boleto({ pix: undefined });
    await queueBoletoSends(ANA, ids([ok, noPix]));
    expect(await runBoletoQueue(60_000)).toBe("1 enviado(s) · 1 falha(s)");
    expect(await sendOf(noPix)).toMatchObject({ status: "falha", error: expect.stringContaining("sem Pix") });
    expect(await linksOf(noPix)).toEqual([]);

    await returnBoletoSends(ANA, [noPix.id]);
    await sql()`update interos.message_templates set data = data || '{"status":"aprovado"}' where id = ${`${RUN}_codigo`}`;
    await queueBoletoSends(ANA, [noPix.id]);
    expect(await runBoletoQueue(60_000)).toBe("1 enviado(s)");
    expect(meta.send.mock.calls.at(-1)).toEqual([noPix.phone, expect.objectContaining({ name: "boleto_pdf_codigo_v1", copyCodes: undefined })]);
    await sql()`update interos.message_templates set data = data || '{"status":"em_analise"}' where id = ${`${RUN}_codigo`}`;
  });

  it("a Meta recusou: o link que ninguém recebeu deixa de valer; sem resposta, continua valendo", async () => {
    const [refused, unanswered] = await boletos(2);
    meta.send.mockImplementation(async (to) => (to === refused.phone ? { ok: false, error: "Não recebe mensagens", code: 131026 } : { ok: false, error: "Falha de rede", unanswered: true }));
    await queueBoletoSends(ANA, ids([refused, unanswered]));
    expect(await runBoletoQueue(60_000)).toBe("0 enviado(s) · 2 falha(s)");
    expect((await linksOf(refused)).map((l) => Boolean(l.revokedAt))).toEqual([true]);
    expect((await linksOf(unanswered)).map((l) => Boolean(l.revokedAt))).toEqual([false]);
  });

  it("mensagem aprovada com outro texto não sai: a fila espera, e a nova vai para análise com o número seguinte", async () => {
    const [c] = await boletos(1);
    await queueBoletoSends(ANA, [c.id]);
    await sql()`update interos.message_templates set data = data || ${sql().json({ body: "O boleto da {{1}} de {{2}}: {{3}}, {{4}}, {{5}}." })} where id = ${`${RUN}_botao`}`;
    expect(await runBoletoQueue(60_000)).toBe("1 na fila · A mensagem dos boletos não está aprovada na Meta");
    expect(meta.send).not.toHaveBeenCalled();
    meta.create.mockClear();
    expect(await createBoletoTemplates({ id: ANA.id, name: ANA.name })).toEqual({ created: 1, errors: [] });
    expect(meta.create.mock.calls.map(([input]) => input.name)).toEqual(["boleto_pdf_botao_v2"]);
    expect((await metaSendStatus()).template.state).toBe("em_analise");
    await sql()`delete from interos.message_templates where data->>'metaId' = 'meta_boleto_pdf_botao_v2'`;
    await sql()`update interos.message_templates set data = data || ${sql().json({ body: DEFAULT_BODY })} where id = ${`${RUN}_botao`}`;
    meta.create.mockClear();
  });

  it("outra conta do WhatsApp: o modelo que não está nela deixa de valer, e a mensagem pode ser criada de novo", async () => {
    const all = async () => sql()<{ id: string; data: MessageTemplate }[]>`select id, data from interos.message_templates`;
    const before = await all();
    // O relógio dos testes já andou: os modelos voltam a ser recém-criados.
    await sql()`update interos.message_templates set data = data || ${sql().json({ createdAt: new Date().toISOString() })}`;
    const status = async (kind: string) => (await getById<MessageTemplate>(COLLECTIONS.messageTemplates, `${RUN}_${kind}`))?.status;
    const { syncTemplatesFromMeta } = await import("@/server/conversations/templates");
    // Leitura pela metade não prova que sumiu; e o recém-criado pode ainda não aparecer na lista.
    meta.list.mockResolvedValueOnce({ ok: true, templates: [], complete: false });
    await syncTemplatesFromMeta({ accountChanged: true });
    meta.list.mockResolvedValueOnce({ ok: true, templates: [], complete: true });
    await syncTemplatesFromMeta();
    expect(await status("botao")).toBe("aprovado");
    // Trocou o WABA ID: nem o recém-criado vale.
    meta.list.mockResolvedValueOnce({ ok: true, templates: [], complete: true });
    await syncTemplatesFromMeta({ accountChanged: true });
    expect([await status("botao"), await status("codigo")]).toEqual(["desativado", "desativado"]);
    expect((await metaSendStatus()).template).toEqual({ state: "falta" });
    const [c] = await boletos(1);
    await expect(queueBoletoSends(ANA, [c.id])).rejects.toThrow("ainda não foi aprovada");
    await expect(sendBoletoTest("88 9811-2040", { id: ANA.id, name: ANA.name })).rejects.toThrow("ainda não foi aprovada");
    meta.create.mockClear();
    expect(await createBoletoTemplates({ id: ANA.id, name: ANA.name })).toEqual({ created: 2, errors: [] });
    expect(meta.create.mock.calls.map(([input]) => input.name)).toEqual(["boleto_pdf_botao_v2", "boleto_pdf_codigo_v2"]);
    expect(await metaSendStatus()).toMatchObject({ template: { state: "em_analise" }, review: { versions: [{ kind: "botao", text: "em análise" }, { kind: "codigo", text: "em análise" }], checkedAt: undefined } });
    await sql()`delete from interos.message_templates where data->>'metaId' like 'meta_boleto_pdf_%'`;
    for (const t of before) await sql()`update interos.message_templates set data = ${sql().json(t.data as never)} where id = ${t.id}`;
    meta.create.mockClear();
    meta.sample.mockClear();
  });

  it("modelos: cria só o que falta; recusado volta em versão nova", async () => {
    await sql()`update interos.message_templates set data = data || '{"status":"rejeitado"}' where id = ${`${RUN}_codigo`}`;
    expect(await createBoletoTemplates({ id: ANA.id, name: ANA.name })).toEqual({ created: 1, errors: [] });
    expect(meta.create).toHaveBeenCalledTimes(1);
    // Mesmo corpo do outro: sem um rodapé só dele, a Meta recusa como repetido.
    expect(meta.create.mock.calls[0][0]).toMatchObject({ name: "boleto_pdf_codigo_v2", category: "UTILITY", documentSample: "4::x", body: DEFAULT_BODY, footer: BOLETO_RESERVE_FOOTER, copyCodes: undefined });
    expect(meta.create.mock.calls[0][0].examples).toEqual(["CLIENTE DE EXEMPLO LTDA", "mensalidade de janeiro de 2027", "05/01/2027", expect.stringMatching(/^03399\.02694 /), SAMPLE_PORTAL_URL]);
    const [bytes] = meta.sample.mock.calls[0] as unknown as [Uint8Array];
    expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");
    expect(await createBoletoTemplates({ id: ANA.id, name: ANA.name })).toEqual({ created: 0, errors: [] });
    expect((await metaSendStatus()).template).toEqual({ state: "aprovada", kind: "botao", name: "boleto_pdf_botao_v1", marketing: undefined, buttonsPending: undefined });
    // O dos botões leva um código e um Pix de amostra, que ninguém consegue pagar.
    await sql()`update interos.message_templates set data = data || '{"status":"rejeitado"}' where id = ${`${RUN}_botao`}`;
    expect(await createBoletoTemplates({ id: ANA.id, name: ANA.name })).toEqual({ created: 1, errors: [] });
    expect(meta.create.mock.calls[1][0]).toMatchObject({ name: "boleto_pdf_botao_v2", footer: undefined, copyCodes: { boleto: SAMPLE_BOLETO_LINE, pix: expect.stringContaining("NAO PAGAR") } });
    await sql()`delete from interos.message_templates where data->>'metaId' = 'meta_boleto_pdf_botao_v2'`;
    await sql()`update interos.message_templates set data = data || '{"status":"aprovado"}' where id = ${`${RUN}_botao`}`;
  });

  it("teste: a mensagem de verdade com dados inventados, para o celular digitado", async () => {
    await sendBoletoTest("88 9811-2040", { id: ANA.id, name: ANA.name });
    expect(meta.send).toHaveBeenCalledWith("5588998112040", expect.objectContaining({ params: expect.arrayContaining(["CLIENTE DE EXEMPLO LTDA"]), document: expect.objectContaining({ filename: "boleto-exemplo.pdf" }) }));
    await expect(sendBoletoTest("3511-4444", { id: ANA.id, name: ANA.name })).rejects.toThrow("celular com DDD");
  });

  it("a lista da tela e a prévia das duas mensagens", async () => {
    const [toSend, sent, queued, open] = await boletos(4);
    const blocked = await boleto({}, null);
    await queueBoletoSends(ANA, [sent.id]);
    await runBoletoQueue(60_000);
    await queueBoletoSends(ANA, [queued.id]);
    await stepDeviceSends(ANA, { prepare: [open.id] });
    // Só separada, a conversa continua «a enviar» para quem separou; para os outros, está em uso.
    expect((await listBoletoSends(ANA)).find((r) => r.id === open.id)?.group).toBe("enviar");
    expect((await listBoletoSends(BIA)).find((r) => r.id === open.id)?.group).toBe("confirmar");
    await stepDeviceSends(ANA, { opened: [open.id] });
    const rows = new Map((await listBoletoSends(ANA)).map((r) => [r.id, r]));
    expect(ids([toSend, sent, queued, open, blocked]).map((id) => rows.get(id)?.group)).toEqual(["enviar", "enviado", "fila", "confirmar", "impedido"]);
    expect(rows.get(toSend.id)).toMatchObject({ contact: expect.stringMatching(/^Dono/), label: "Mensalidade 1", status: undefined, noPdf: undefined });
    // «Ver portal» gera o link com estes dois: têm de ser os da cobrança.
    const { clientId, contractId } = await load(toSend.id);
    expect(rows.get(toSend.id)).toMatchObject({ clientId, contractId });
    expect(rows.get(sent.id)).toMatchObject({ via: "meta", status: "enviada", byName: "Ana Teste" });
    expect(rows.get(blocked.id)).toMatchObject({ note: "Sem celular do cliente no cadastro" });

    const preview = await previewBoletoSend(ANA, toSend.id);
    expect(preview.meta).toMatch(/^Prezado CLIENTE \d{4} LTDA\n/);
    expect(preview.meta).toContain(`Portal do Cliente: ${PORTAL_URL_MASK}`);
    expect(preview.metaButtons).toBe(true);
    expect(preview.device).toContain(PORTAL_BOLETO_URL_MASK);
  });
});
