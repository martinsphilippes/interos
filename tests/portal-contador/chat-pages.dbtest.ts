/**
 * ConnectInter no banco (seção 8.9): as páginas. Cada papel recebe só os botões que pode usar, a conversa do endereço já
 * vem aberta, e nada que é segredo vai no HTML.
 */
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
import Overview from "@/app/(contador)/portal-contador/page";
import { COLLECTIONS } from "@/domain/types";
import type { ChatChannel } from "@/domain/partners/office-chat";
import type { ChatBatch } from "@/domain/partners/office-chat-batch";
import { update } from "@/server/db";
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
  const html = renderToStaticMarkup(await page({ params: Promise.resolve(params), searchParams: Promise.resolve(query) }));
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

  it("confere uma pasta: quem recebe, quem fica de fora, como chega e quanto custa", async () => {
    const w = await chatWorld();
    await guides(w);
    signIn(w, "bruno");
    const { text } = await show(NewBatchScreen, FOLDER);
    for (const part of ["Conferir o envio", "Fiscal de novembro de 2026", "Padaria Central", "DAS de novembro de 2026", "Oficina Boa Vista", "Fica de fora (1)", "Clínica Vida: GPS.pdf", "Sem telefone no cadastro do cliente.", "Pôr o telefone"]) expect(text).toContain(part);
    // A primeira da fila, como chega.
    expect(text).toContain("Como chega para Joana");
    expect(text).toContain("Segue um documento de Oficina Boa Vista: DARF de novembro de 2026.");
    expect(text).toContain("2 mensagens para 1 pessoa");
    expect(text).toContain("A Meta cobra até R$ 0,07 do escritório.");
    expect(text).toContain("Mandar agora");
    expect(text).not.toContain("Número que manda");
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
    signIn(w, "bruno");
    const { text, html } = await show(NewBatchScreen, { tipo: "aviso", numero: other.id });
    expect(text).toContain("Novo aviso");
    expect(html).toMatch(new RegExp(`<option value="${other.id}" selected`));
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
