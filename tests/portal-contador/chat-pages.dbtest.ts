/**
 * ConnectInter no banco (seção 8.9): as páginas. Cada papel recebe só os botões que pode usar, a conversa do endereço já
 * vem aberta, e nada que é segredo vai no HTML.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
let address = new URLSearchParams();
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined), set: () => undefined })) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error("NOT FOUND");
  },
  unstable_rethrow: () => undefined,
  useRouter: () => ({ refresh: () => undefined, replace: () => undefined, push: () => undefined }),
  usePathname: () => "/portal-contador/conversas",
  useSearchParams: () => address,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));

import ChatScreen from "@/app/(contador)/portal-contador/conversas/page";
import BatchesScreen from "@/app/(contador)/portal-contador/conversas/envios/page";
import BatchScreen from "@/app/(contador)/portal-contador/conversas/envios/[id]/page";
import NewBatchScreen from "@/app/(contador)/portal-contador/conversas/envios/novo/page";
import SettingsScreen from "@/app/(contador)/portal-contador/conversas/ajustes/page";
import TemplatesScreen from "@/app/(contador)/portal-contador/conversas/modelos/page";
import Overview from "@/app/(contador)/portal-contador/page";
import { ChatOutboxProvider } from "@/components/portal-contador/chat-outbox";
import { ChatWorkspace } from "@/components/portal-contador/chat-workspace";
import { COLLECTIONS } from "@/domain/types";
import { usageId, type ChatChannel, type ChatMessage, type ChatUsage } from "@/domain/partners/office-chat";
import type { ChatBatch } from "@/domain/partners/office-chat-batch";
import type { PartnerOffice } from "@/domain/partners/types";
import { create, update } from "@/server/db";
import { PARTNER_SESSION_COOKIE, encodePartnerSession } from "@/server/auth/partner-session-token";
import { cancelBatch, createBatch, reviewBatch, runBatches, type BatchOrder } from "@/server/partners/chat/batches";
import { driveFile, removeWorlds, restoreOutside, world, type World } from "./client-app-world";
import { JOANA, background, bruno, chatWorld, fakeMeta, linesOf, linkNumber, makeChat, makeTemplate, meta, refusal, settings, stored, type ChatWorld } from "./chat-world";

beforeEach(() => {
  jar.clear();
  address = new URLSearchParams();
  fakeMeta();
});
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(background.splice(0));
  restoreOutside();
});
afterAll(removeWorlds);

type Who = "ana" | "bruno" | "carla";
const signIn = (w: World, who: Who) => void jar.set(PARTNER_SESSION_COOKIE, encodePartnerSession(w[who].id, w.id, "auth", Date.now(), false));
type Page<P> = (props: { params: Promise<P>; searchParams: Promise<Record<string, string>> }) => Promise<React.ReactElement>;
/** O texto de uma página, com o que está nos botões e nos rótulos. */
async function show<P extends Record<string, string>>(page: Page<P>, query: Record<string, string> = {}, params = {} as P) {
  address = new URLSearchParams(query);
  return shown(await page({ params: Promise.resolve(params), searchParams: Promise.resolve(query) }));
}
/** Uma tela, dentro do que o portal põe em volta de todas. */
function shown(screen: React.ReactElement) {
  const around: Omit<React.ComponentProps<typeof ChatOutboxProvider>, "children"> = { officeId: "escritorio", userId: "pessoa", note: vi.fn() };
  const html = renderToStaticMarkup(createElement(ChatOutboxProvider, around as React.ComponentProps<typeof ChatOutboxProvider>, screen));
  const labels = [...html.matchAll(/(?:aria-label|title|placeholder)="([^"]+)"/g)].map((m) => m[1]);
  return { html, text: `${html.replace(/<[^>]+>/g, " ")} ${labels.join(" ")}`.replace(/&#x27;/g, "'").replace(/\s+/g, " ") };
}

describe("conversas", () => {
  it("sem número ligado, o responsável é levado aos ajustes, e a equipe sabe a quem pedir", async () => {
    const w = await world({ app: false, submodules: ["meus-clientes", "documentos", "conversas"] });
    signIn(w, "ana");
    const owner = await show(ChatScreen);
    expect(owner.text).toContain("Ligue o WhatsApp do escritório");
    expect(owner.html).toContain('href="/portal-contador/conversas/ajustes"');
    signIn(w, "bruno");
    const team = await show(ChatScreen);
    expect(team.text).toContain("O responsável pelo escritório liga o número em Ajustes.");
    expect(team.html).not.toContain("/conversas/ajustes");
  });

  it("abre a conversa do endereço, com os botões de cada papel", async () => {
    const w = await chatWorld();
    const { id } = await makeChat(w, { profileName: "Marina", lastText: "Quero abrir uma empresa" });
    signIn(w, "bruno");
    const list = await show(ChatScreen);
    expect(list.text).toContain("Marina");
    expect(list.text).toContain("Quero abrir uma empresa");
    expect(list.text).toContain("Nova conversa");
    expect(list.text).toContain("Nenhuma conversa aberta");
    const chat = await show(ChatScreen, { conversa: id });
    expect(chat.text).toContain("Mensagem para Marina");
    expect(chat.text).toContain("Assumir");
    signIn(w, "carla");
    const reader = await show(ChatScreen, { conversa: id });
    expect(reader.text).toContain("Seu perfil só consulta as conversas.");
    for (const word of ["Mensagem para Marina", "Assumir", "Nova conversa"]) expect(reader.text).not.toContain(word);
  });

  it("no Voltar do navegador, a página antiga não mostra uma conversa no lugar da outra", async () => {
    const w = await chatWorld();
    const [first, second] = [await makeChat(w, { profileName: "Marina" }), await makeChat(w, { profileName: "Rafael" })];
    signIn(w, "bruno");
    // O que o servidor mandou para a primeira conversa volta com o endereço da segunda.
    const page = await ChatScreen({ searchParams: Promise.resolve({ conversa: first.id }) });
    expect(page.type).toBe(ChatWorkspace);
    address = new URLSearchParams({ conversa: second.id });
    const { text } = shown(page);
    expect(text).toContain("Abrindo a conversa…");
    expect(text).not.toContain("Mensagem para Marina");
    // Com o endereço dela, abre na hora.
    address = new URLSearchParams({ conversa: first.id });
    expect(shown(page).text).toContain("Mensagem para Marina");
  });

  it("a conversa reservada, a de outro escritório e a inventada dizem a mesma coisa", async () => {
    const [w, other] = [await chatWorld(), await chatWorld()];
    const reserved = await makeChat(w, { profileName: "Sócio", reserved: true });
    const theirs = await makeChat(other, { profileName: "Alheia" });
    signIn(w, "bruno");
    for (const conversa of [reserved.id, theirs.id, "nada"]) {
      const { text } = await show(ChatScreen, { conversa });
      expect(text).toContain("Esta conversa não está aqui");
      expect(text).not.toContain("Sócio");
      expect(text).not.toContain("Alheia");
    }
    signIn(w, "ana");
    expect((await show(ChatScreen, { conversa: reserved.id })).text).toContain("Só o responsável vê esta conversa");
  });

  it("avisa que o número caiu, com o motivo, e não deixa escrever à toa", async () => {
    const w = await chatWorld();
    const { id } = await makeChat(w, { phone: JOANA });
    await update<ChatChannel>(COLLECTIONS.partnerChatChannels, w.channel.id, { status: "caiu", statusReason: "O acesso ao número venceu." });
    signIn(w, "bruno");
    const { text } = await show(ChatScreen, { conversa: id });
    expect(text).toContain("O acesso ao número venceu.");
    expect(text).toContain("não está ligado");
    expect(text).not.toContain("Escolher um modelo");
  });

  it("arquivo que espera espaço diz o que fazer; o que ainda está vindo só gira", async () => {
    const w = await chatWorld();
    const { id } = await makeChat(w, { phone: JOANA });
    const at = new Date().toISOString();
    const arrived = (name: string, error?: string) => create<ChatMessage>(COLLECTIONS.partnerChatMessages, { officeId: w.id, channelId: w.channel.id, chatId: id, at, from: "cliente", kind: "documento", text: "", file: { state: "chegando", name, mediaId: "m1", ...(error ? { error } : {}) } } as never);
    await arrived("folha.pdf");
    await arrived("nota.pdf", "O espaço do escritório acabou. Esvazie a lixeira ou peça mais espaço à Intercert.");
    signIn(w, "bruno");
    const { text } = await show(ChatScreen, { conversa: id });
    expect(text).toContain("folha.pdf…");
    expect(text).toMatch(/nota\.pdf\s*: O espaço do escritório acabou\. Esvazie a lixeira ou peça mais espaço à Intercert\.\s+O arquivo chega sozinho quando couber\./);
  });

  it("nada que é segredo vai para o navegador", async () => {
    const w = await chatWorld();
    await settings(w, { quickReplies: [{ id: "q1", title: "Prazo", text: "Até o dia 15." }] });
    const { id } = await makeChat(w, { phone: JOANA });
    signIn(w, "ana");
    const element = await ChatScreen({ searchParams: Promise.resolve({ conversa: id }) });
    // O que o servidor manda ao navegador são as propriedades da tela.
    const sent = JSON.stringify(element.props);
    expect(sent).toContain("Até o dia 15.");
    for (const secret of ["tokenSealed", "pinSealed", "chave-do-escritorio", "/p:55", "mediaId"]) expect(sent).not.toContain(secret);
  });
});

describe("envio em lote", () => {
  const FOLDER = { pasta: "fiscal", mes: "2026-11" };
  /** Uma guia da Padaria e uma da Oficina, no DriveInter, e o modelo aprovado. */
  async function guides(w: ChatWorld) {
    const pdf = (name: string, clientId: string) => stored(w, { name, clientId, folder: "fiscal", competence: "2026-11" });
    return { template: await makeTemplate(w), das: await pdf("DAS.pdf", w.padaria), darf: await pdf("DARF.pdf", w.oficina), lost: await pdf("GPS.pdf", w.clinica) };
  }
  const send = async (w: ChatWorld, order: Partial<BatchOrder> = {}) => {
    const r = await reviewBatch(w.id, { channelId: w.channel.id, kind: "documentos", from: { folder: "fiscal", competence: "2026-11" } }, bruno(w));
    return createBatch(w.id, { requestId: `pagina-${Math.random()}`, channelId: w.channel.id, kind: "documentos", title: "Fiscal de novembro de 2026", templateId: r.model.id, lines: linesOf("documentos", r.rows), ...order }, bruno(w));
  };

  it("começa pelo que falta mandar, com as guias do computador e o aviso ao lado", async () => {
    const w = await chatWorld();
    await guides(w);
    // O que se sugere vem do mês corrente e dos dois anteriores.
    const month = new Date().toISOString().slice(0, 7);
    await driveFile(w, { name: "DAS atual.pdf", clientId: w.padaria, folder: "fiscal", competence: month });
    signIn(w, "bruno");
    const { text, html } = await show(NewBatchScreen);
    expect(html).toContain(`href="/portal-contador/conversas/envios/novo?pasta=fiscal&amp;mes=${month}"`);
    expect(text).toContain("1 arquivo de 1 cliente");
    expect(text).toContain("Guias que estão no computador");
    expect(html).toContain('href="/portal-contador/conversas/envios/novo?tipo=aviso"');
    signIn(w, "carla");
    await expect(show(NewBatchScreen)).rejects.toThrow("REDIRECT /portal-contador/conversas/envios");
  });

  /** A página, vista nesta hora. */
  const at = (now: string) => void vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });

  it("confere uma pasta: quem recebe, quem fica de fora, como chega e quanto custa", async () => {
    const w = await chatWorld();
    await guides(w);
    at("2026-12-14T15:00:00Z");
    signIn(w, "bruno");
    const { text } = await show(NewBatchScreen, FOLDER);
    for (const part of ["Conferir o envio", "Fiscal de novembro de 2026", "Padaria Central", "DAS de novembro de 2026", "Oficina Boa Vista", "Fica de fora (1)", "Clínica Vida: GPS.pdf", "Sem telefone no cadastro do cliente.", "Pôr o telefone"]) expect(text).toContain(part);
    // A primeira da fila, como chega.
    expect(text).toContain("Como chega para Joana");
    expect(text).toContain("Segue um documento de Oficina Boa Vista: DARF de novembro de 2026.");
    expect(text).toContain("2 mensagens para 1 pessoa");
    expect(text).toContain("A Meta cobra até R$ 0,07 do escritório.");
    expect(text).toContain("Mandar agora");
    expect(text).not.toContain("Quando sai");
    expect(text).not.toContain("Número que manda");
  });

  it("de noite, espera a manhã: quem recebe, o custo e o que vence antes são os da hora de sair", async () => {
    const w = await chatWorld();
    const { darf } = await guides(w);
    // Na sexta à tarde a cliente escreveu; o escritório confere às 20h30, e segunda as 24 horas já passaram.
    await makeChat(w, { phone: JOANA, profileName: "Joana", linked: [w.padaria, w.oficina], lastInboundAt: "2026-12-11T18:00:00.000Z" });
    await update(COLLECTIONS.partnerFiles, darf, { app: { at: "2026-12-10T12:00:00.000Z", byName: "Bruno", dueDate: "2026-12-12" } } as never);
    at("2026-12-11T23:30:00Z");
    signIn(w, "bruno");
    const { text, html } = await show(NewBatchScreen, FOLDER);
    for (const part of ["Quando sai", "Segunda, 14/12, às 8h", "Deixar marcado", "Oficina Boa Vista: a guia vence antes disso.", "A Meta cobra até R$ 0,07 do escritório."]) expect(text).toContain(part);
    expect(html).toMatch(/aria-checked="true"[^>]*>Segunda, 14\/12, às 8h/);
    expect(text).not.toContain("Mandar agora");
  });

  it("sem modelo aprovado, diz por que e o que ainda dá para fazer", async () => {
    const w = await chatWorld();
    await driveFile(w, { name: "DAS.pdf", clientId: w.padaria, folder: "fiscal", competence: "2026-11" });
    signIn(w, "ana");
    const { text } = await show(NewBatchScreen, FOLDER);
    expect(text).toContain("ainda não foi criado");
    expect(text).toContain("só recebe quem escreveu nas últimas 24 horas");
    expect(text).toContain("Não escreveu nas últimas 24 horas.");
    expect(text).toContain("Nenhuma mensagem marcada");
  });

  it("um aviso sai por qualquer dos números, com o texto que falta escrever", async () => {
    const w = await chatWorld();
    const other = await linkNumber(w, { label: "Fiscal" });
    await makeTemplate(w, { wabaId: other.wabaId, title: "Aviso", standard: "aviso", header: undefined, body: "Olá! Um aviso para {{1}}: {{2}}. Obrigado!", fields: [{ key: "cliente", label: "Cliente" }, { key: "livre", label: "Aviso" }] });
    // O último envio saiu por ele: é o que vem escolhido.
    await create(COLLECTIONS.partnerChatBatches, { officeId: w.id, channelId: other.id, status: "pronto" } as never);
    signIn(w, "bruno");
    const { text, html } = await show(NewBatchScreen, { tipo: "aviso" });
    expect(text).toContain("Novo aviso");
    expect(text).toContain("Número que manda");
    expect(html).toMatch(new RegExp(`<option value="${other.id}" selected`));
    expect(html).toContain(`<option value="${w.channel.id}"`);
    expect(text).toContain("2 clientes, 1 mensagem: quem tem mais de uma empresa recebe uma só, com o nome de todas.");
    expect(text).toContain("Um aviso para Oficina Boa Vista e Padaria Central: {Aviso}. Obrigado!");
  });

  it("um envio de outro escritório não existe aqui; a pasta trocada recomeça", async () => {
    const [w, other] = [await chatWorld(), await chatWorld()];
    await guides(other);
    const theirs = await send(other);
    signIn(w, "ana");
    await expect(show(BatchScreen, {}, { id: theirs.id })).rejects.toThrow("NOT FOUND");
    expect((await show(NewBatchScreen, { pasta: "fiscal", mes: "novembro" })).text).toContain("Escolha a pasta e o mês.");
  });

  it("acompanha: o que foi, o que não foi e por quê; quem só consulta não mexe", async () => {
    const w = await chatWorld();
    await guides(w);
    meta.answers.push({ when: (c) => c.path.endsWith("/messages") && JSON.stringify(c.body).includes("DARF"), answer: refusal(131026) });
    const { id } = await send(w);
    await runBatches({ deadline: Date.now() + 20_000, batchId: id });
    signIn(w, "bruno");
    const list = await show(BatchesScreen);
    expect(list.text).toContain("Fiscal de novembro de 2026 Concluído 2 mensagens · 1 não foi");
    expect(list.html).toContain(`href="/portal-contador/conversas/envios/${id}"`);
    expect(list.text).toContain("Novo envio");
    const batch = await show(BatchScreen, {}, { id });
    expect(batch.text).toContain("1 mensagem não foi. O motivo está em cada uma.");
    expect(batch.text).toContain("Mandar de novo a que não foi");
    expect(batch.html).toContain("situacao=falharam");
    const failed = await show(BatchScreen, { situacao: "falharam" }, { id });
    expect(failed.text).toContain("Oficina Boa Vista");
    expect(failed.text).not.toContain("Padaria Central");
    signIn(w, "carla");
    const reader = await show(BatchScreen, {}, { id });
    expect(reader.text).toContain("Padaria Central");
    expect(reader.text).not.toContain("Mandar de novo");
    expect((await show(BatchesScreen)).text).not.toContain("Novo envio");
  });

  it("sem confirmação: conta à parte e só vai de novo a pedido; e o clique repetido com outra revisão avisa que valeu o primeiro", async () => {
    const w = await chatWorld();
    await guides(w);
    meta.answers.push({ when: (c) => c.path.endsWith("/messages") && JSON.stringify(c.body).includes("DARF"), answer: "sem resposta" });
    const { id } = await send(w);
    await runBatches({ deadline: Date.now() + 20_000, batchId: id });
    signIn(w, "bruno");
    expect((await show(BatchesScreen)).text).toContain("1 sem confirmação");
    const batch = await show(BatchScreen, {}, { id });
    for (const part of ["1 está sem confirmação: a Meta não respondeu, e pode ter chegado.", "Mandar de novo a sem confirmação"]) expect(batch.text).toContain(part);
    expect(batch.html).toContain("situacao=incertas");
    expect(batch.text).not.toContain("primeiro clique");
    expect((await show(BatchScreen, { antes: "1" }, { id })).text).toContain("Este envio já tinha sido feito no seu primeiro clique");
    signIn(w, "carla");
    expect((await show(BatchScreen, {}, { id })).text).not.toContain("Mandar de novo");
  });

  it("marcado, parado e cancelado: cada um com o que dá para fazer", async () => {
    const w = await chatWorld();
    await guides(w);
    const { id } = await send(w, { later: true });
    signIn(w, "bruno");
    const planned = await show(BatchScreen, {}, { id });
    for (const part of ["Agendado", "Mandar agora", "Cancelar o envio", "Na fila"]) expect(planned.text).toContain(part);
    await update<ChatBatch>(COLLECTIONS.partnerChatBatches, id, { status: "parado", reason: "Falta uma forma de pagamento na conta da Meta." });
    const stopped = await show(BatchScreen, {}, { id });
    for (const part of ["Falta uma forma de pagamento na conta da Meta.", "Continuar", "Cancelar o envio"]) expect(stopped.text).toContain(part);
    await cancelBatch(w.id, id, bruno(w).actor);
    const over = await show(BatchScreen, {}, { id });
    expect(over.text).toContain("Cancelado por Bruno");
    expect(over.text).not.toContain("Continuar");
  });

  it("sem envio nenhum, convida; sem número, leva a ligar", async () => {
    const w = await chatWorld();
    signIn(w, "bruno");
    expect((await show(BatchesScreen)).text).toContain("Mande as guias do mês de uma vez");
    await update<ChatChannel>(COLLECTIONS.partnerChatChannels, w.channel.id, { status: "desligado" });
    expect((await show(BatchesScreen)).text).toContain("Ligue o WhatsApp do escritório");
    expect((await show(NewBatchScreen)).text).toContain("Ligue o WhatsApp do escritório");
  });
});

describe("ajustes", () => {
  const turn = (w: ChatWorld, data: Partial<ChatChannel>) => update<ChatChannel>(COLLECTIONS.partnerChatChannels, w.channel.id, data);

  it("só o responsável abre; sem número, a tela é o convite para ligar", async () => {
    const w = await world({ app: false, submodules: ["meus-clientes", "documentos", "conversas"] });
    for (const who of ["bruno", "carla"] as const) {
      signIn(w, who);
      await expect(show(SettingsScreen)).rejects.toThrow("REDIRECT /portal-contador/conversas");
    }
    signIn(w, "ana");
    const { text } = await show(SettingsScreen);
    expect(text).toContain("Ligue o WhatsApp do escritório");
    expect(text).toContain("Ligar um número");
    for (const later of ["Respostas prontas", "Horário de atendimento", "Uso do mês"]) expect(text).not.toContain(later);
  });

  it("mostra o número, como se atende, o uso do mês e os contatos particulares", async () => {
    const w = await chatWorld();
    await turn(w, { label: "Principal", name: "Contábil Horizonte", onApp: true, contactSync: "pronta", historySync: "chegando", historyProgress: 40, connectedByName: "Ana", health: { at: new Date().toISOString(), sends: "sim", problems: [], dailyLimit: 250, quality: "boa" } });
    await settings(w, { quickReplies: [{ id: "q1", title: "Prazo", text: "Até o dia 15." }], hours: [null, ...Array.from({ length: 5 }, () => ({ from: "09:00", to: "17:00" })), null], closedOn: true });
    await create<ChatUsage>(COLLECTIONS.partnerChatUsage, { officeId: w.id, channelId: w.channel.id, month: new Date().toISOString().slice(0, 7), received: 420, sent: 388, billed: { gratis: 300, utilidade: 40, divulgacao: 10 }, waits: { "15min": 60, "1h": 30, "4h": 10 } } as never, usageId(w.channel.id, new Date()));
    await makeChat(w, { savedName: "Mãe", personal: true, phone: "5588999990000" });
    signIn(w, "ana");
    const { text } = await show(SettingsScreen);
    for (const part of ["Principal", "Ligado", "os clientes veem “Contábil Horizonte”", "até 250 pessoas por dia", "Contatos do celular recebidos", "Ligado por Ana", "Mudar o nome", "Desligar"]) expect(text).toContain(part);
    // O escritório só tem um número contratado: ligar outro não aparece, e a tela diz a quem pedir.
    expect(text).not.toContain("Ligar outro número");
    expect(text).toContain("O escritório pode ter um número ligado ao mesmo tempo. Para ter mais, fale com a Intercert.");
    expect(text).toContain("Nosso atendimento é de segunda a sexta, das 9h às 17h.");
    expect(text).toContain("Prazo");
    // 40 avisos a 3,5 centavos e 10 de divulgação a 32,17.
    for (const part of ["Recebidas", "300 de 1.000", "Avisos e documentos · 40", "R$ 1,40", "Divulgação · 10", "R$ 3,22", "R$ 4,62", "90% das conversas tiveram resposta em até 1 hora"]) expect(text.replace(/\u00a0/g, " ").replace(/\s+/g, " ")).toContain(part);
    expect(text).toContain("Tirar a marca de Mãe");
  });

  it("número que caiu diz por quê e oferece ligar de novo; com vaga, cabe outro", async () => {
    const w = await chatWorld();
    await turn(w, { status: "caiu", statusReason: "A conta da Meta foi desligada." });
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { chatNumbers: 2 });
    signIn(w, "ana");
    const { text } = await show(SettingsScreen);
    expect(text).toContain("A conta da Meta foi desligada. No celular, o WhatsApp continua funcionando.");
    expect(text).toContain("Ligar de novo");
    expect(text).toContain("Ligar outro número");
  });

  it("o que a Meta aponta aparece com o caminho para resolver", async () => {
    const w = await chatWorld();
    await turn(w, { health: { at: new Date().toISOString(), sends: "nao", problems: ["Falta uma forma de pagamento na conta da Meta."], quality: "baixa" } });
    signIn(w, "ana");
    const { text, html } = await show(SettingsScreen);
    expect(text).toContain("Falta uma forma de pagamento na conta da Meta.");
    expect(text).toContain("Muita gente bloqueou ou denunciou as mensagens deste número.");
    expect(html).toContain('href="https://business.facebook.com/wa/manage/home/"');
  });

  it("número achado na conta e nunca ligado fica à parte", async () => {
    const w = await chatWorld();
    await linkNumber(w, { phone: "558833334444", status: "desligado", connectedAt: undefined });
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { chatNumbers: 3 });
    signIn(w, "ana");
    const { text } = await show(SettingsScreen);
    expect(text).toContain("Também na conta da Meta, ainda sem ligar");
    expect(text).toContain("Ligar (88) 3333-4444");
    expect(text).toContain("Tirar (88) 3333-4444 da lista");
  });

  it("nenhum segredo vai para o navegador, nem o código que a Meta devolveu a quem não pode ligar", async () => {
    const w = await chatWorld();
    await turn(w, { pinSealed: "segredo-do-codigo" });
    signIn(w, "ana");
    const sent = JSON.stringify((await SettingsScreen({ searchParams: Promise.resolve({ code: "volta-da-meta", state: "abc" }) })).props);
    expect(sent).toContain("volta-da-meta");
    for (const secret of ["tokenSealed", "pinSealed", "segredo-do-codigo", "chave-do-escritorio", "wabaId", "keys"]) expect(sent).not.toContain(secret);
    signIn(w, "bruno");
    await expect(show(SettingsScreen, { code: "volta-da-meta", state: "abc" })).rejects.toThrow("REDIRECT /portal-contador/conversas");
  });
});

describe("modelos", () => {
  it("com a conta vazia, começa pelos quatro prontos; quem só consulta lê", async () => {
    const w = await chatWorld();
    signIn(w, "bruno");
    const { text } = await show(TemplatesScreen);
    for (const part of ["Comece pelos modelos prontos", "Pedir documentos", "Retomar conversa", "Mandar os 4 para a análise", "Novo modelo"]) expect(text).toContain(part);
    signIn(w, "carla");
    const reader = await show(TemplatesScreen);
    for (const part of ["Mandar os 4", "Novo modelo", "Atualizar com a Meta"]) expect(reader.text).not.toContain(part);
    expect(reader.text).toContain("Nenhum modelo ainda.");
  });

  it("lista cada um com a situação, o texto e o motivo; o recusado que já foi trocado some", async () => {
    const w = await chatWorld();
    await makeTemplate(w, { title: "Documento", status: "recusado", reason: "INVALID_FORMAT", body: "Texto antigo de {{1}} aqui.", createdAt: "2026-11-01T10:00:00.000Z" });
    await makeTemplate(w, { title: "Documento", body: "Segue um documento de {{1}}: {{2}}. Obrigado!", fields: [{ key: "cliente", label: "Cliente" }, { key: "documento", label: "Documento" }] });
    await makeTemplate(w, { title: "Oferta de fim de ano", standard: undefined, header: undefined, category: "divulgacao", status: "recusado", reason: "PROMOTIONAL", body: "Abra sua empresa em {{1}} com a gente.", fields: [{ key: "livre", label: "Cidade" }] });
    await makeTemplate(w, { title: "Com foto", standard: undefined, header: "outro", body: "Boas festas!", fields: [] });
    signIn(w, "bruno");
    const { text } = await show(TemplatesScreen);
    expect(text).toContain("Documento Aprovado leva um PDF Segue um documento de Cliente : Documento . Obrigado!");
    expect(text).not.toContain("Texto antigo");
    expect(text).toContain("Oferta de fim de ano Recusado Divulgação");
    expect(text).toContain("Abra sua empresa em Cidade com a gente.");
    expect(text).toContain("Tem foto, vídeo ou botão que o ConnectInter ainda não preenche");
    // O de documento já está aprovado: faltam os outros três.
    expect(text).toContain("Mandar os 3 para a análise");
  });

  it("com o número caído, não dá para criar, e só o responsável é levado aos ajustes", async () => {
    const w = await chatWorld();
    await makeTemplate(w);
    await update<ChatChannel>(COLLECTIONS.partnerChatChannels, w.channel.id, { status: "caiu" });
    signIn(w, "bruno");
    const team = await show(TemplatesScreen);
    expect(team.text).toContain("Este número caiu");
    expect(team.text).toContain("Avise o responsável pelo escritório.");
    for (const part of ["Novo modelo", "para a análise", "Atualizar com a Meta"]) expect(team.text).not.toContain(part);
    signIn(w, "ana");
    expect((await show(TemplatesScreen)).html).toContain('href="/portal-contador/conversas/ajustes"');
  });

  it("dois números em contas diferentes: cada um com os seus; sem número, leva a ligar", async () => {
    const w = await chatWorld();
    const other = await linkNumber(w, { label: "Fiscal" });
    await makeTemplate(w, { wabaId: other.wabaId, title: "Só do fiscal" });
    signIn(w, "ana");
    const { text } = await show(TemplatesScreen);
    expect(text).toContain("Modelos de Fiscal");
    expect(text.match(/Novo modelo/g)).toHaveLength(1);
    for (const id of [w.channel.id, other.id]) await update<ChatChannel>(COLLECTIONS.partnerChatChannels, id, { status: "desligado" });
    expect((await show(TemplatesScreen)).text).toContain("Ligue o WhatsApp do escritório");
  });
});

describe("visão geral", () => {
  it("mostra quem espera resposta; sem número, só o responsável é convidado a ligar", async () => {
    const w = await chatWorld();
    signIn(w, "bruno");
    expect((await show(Overview)).text).toContain("Ninguém espera resposta agora.");
    await makeChat(w, { waitingSince: new Date(Date.now() - 3 * 3_600_000).toISOString() });
    const { text, html } = await show(Overview);
    expect(text).toContain("Esperando resposta há mais tempo: 3 h.");
    expect(text).toMatch(/Para responder 1 Sem dono 1 Minhas 0/);
    expect(html).toContain('href="/portal-contador/conversas?aba=livres"');
    const none = await world({ app: false, submodules: ["meus-clientes", "documentos", "conversas"] });
    signIn(none, "ana");
    expect((await show(Overview)).html).toContain('href="/portal-contador/conversas/ajustes"');
    signIn(none, "bruno");
    expect((await show(Overview)).text).not.toContain("Conversas do WhatsApp");
  });
});
