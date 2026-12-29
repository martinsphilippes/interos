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
import { COLLECTIONS } from "@/domain/types";
import type { ChatChannel } from "@/domain/partners/office-chat";
import { update } from "@/server/db";
import { PARTNER_SESSION_COOKIE, encodePartnerSession } from "@/server/auth/partner-session-token";
import { removeWorlds, restoreOutside, world, type World } from "./client-app-world";
import { JOANA, background, chatWorld, fakeMeta, makeChat, settings } from "./chat-world";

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
type Page = (props: { searchParams: Promise<Record<string, string>> }) => Promise<React.ReactElement>;
/** O texto de uma página, com o que está nos botões e nos rótulos. */
async function show(page: Page, query: Record<string, string> = {}) {
  address = new URLSearchParams(query);
  const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve(query) }));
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
