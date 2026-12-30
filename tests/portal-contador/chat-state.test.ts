import { describe, expect, it } from "vitest";
import type { MessageView, OpenChat } from "@/server/accountant-portal/chat";
import { chatHref, readFilters } from "@/components/portal-contador/chat-path";
import { EMPTY_DRAFT, addOlder, addSent, continues, firstUnread, isBlank, mergeOpen, outgoingView, readingOrder, splitMessages, textParts, threadLines, type Outgoing } from "@/components/portal-contador/chat-state";
import { initials } from "@/lib/format";

const msg = (id: string, minute: number, data: Partial<MessageView> = {}): MessageView => ({ id, at: `2026-12-10T12:${String(minute).padStart(2, "0")}:00.000Z`, from: "cliente", kind: "texto", text: id, ...data });
const open = (messages: MessageView[], before?: string): OpenChat => ({ chat: { id: "c1", name: "Joana" } as OpenChat["chat"], messages, before });
const ids = (o: { messages: MessageView[] }) => o.messages.map((m) => m.id).join(" ");
const file = (name: string) => new File(["x"], name);

describe("o rascunho", () => {
  it("depois de mandar, o vazio solta também a citação", () => {
    const draft = { note: false, text: "Sim", files: [], quote: { id: "m1", author: "Joana", text: "Já pagou?", fromClient: true } };
    expect({ ...draft, ...EMPTY_DRAFT }).toEqual({ note: false, text: "", files: [] });
    expect({ ...draft, ...EMPTY_DRAFT }.quote).toBeUndefined();
  });

  it("um recado em branco ainda é um recado: esquecido, o próximo texto iria para o cliente", () => {
    expect(isBlank(EMPTY_DRAFT)).toBe(true);
    expect(isBlank({ ...EMPTY_DRAFT, note: true })).toBe(false);
    expect(isBlank({ ...EMPTY_DRAFT, files: [file("guia.pdf")] })).toBe(false);
  });
});

describe("o que a tela junta de uma conversa", () => {
  it("a leitura nova mantém as antigas já buscadas e o que mudou nas outras", () => {
    const merged = mergeOpen(open([msg("a", 1), msg("b", 2), msg("c", 3, { state: "enviada" })], "antes-de-a"), open([msg("c", 3, { state: "lida" }), msg("d", 4)], "antes-de-c"));
    expect(ids(merged)).toBe("a b c d");
    expect(merged.messages[2].state).toBe("lida");
    expect(merged.before).toBe("antes-de-a");
  });

  it("com um buraco no meio, vale só a leitura nova, que sabe buscar o resto", () => {
    const merged = mergeOpen(open([msg("a", 1), msg("b", 2)]), open([msg("x", 30), msg("y", 31)], "antes-de-x"));
    expect(ids(merged)).toBe("x y");
    expect(merged.before).toBe("antes-de-x");
  });

  it("as do mesmo segundo, na beira da página, não somem quando chega outra", () => {
    const [a, b, c] = [msg("foto-1", 1), msg("foto-2", 1), msg("foto-3", 1)];
    const merged = mergeOpen(open([a, b, c]), open([b, c, msg("nova", 2)]));
    expect(ids(merged)).toBe("foto-1 foto-2 foto-3 nova");
  });

  it("sem nada na tela, ou com a conversa esvaziada, é a leitura nova", () => {
    expect(ids(mergeOpen(undefined, open([msg("a", 1)])))).toBe("a");
    expect(ids(mergeOpen(open([msg("a", 1)]), open([])))).toBe("");
  });

  it("a página de antigas entra na frente, sem repetir nenhuma", () => {
    const more = addOlder(open([msg("b", 2), msg("c", 3)], "b"), { messages: [msg("a", 1), msg("b", 2)] });
    expect(ids(more)).toBe("a b c");
    expect(more.before).toBeUndefined();
  });

  it("a que acabou de sair toma o lugar da que não foi; a sem confirmação fica, porque pode ter chegado", () => {
    const shown = open([msg("a", 1), msg("ruim", 2, { from: "escritorio", state: "falhou" }), msg("talvez", 3, { from: "escritorio", state: "incerta" })]);
    expect(ids(addSent(shown, msg("nova", 5), "ruim"))).toBe("a talvez nova");
    expect(ids(addSent(shown, msg("nova", 5), "talvez"))).toBe("a ruim talvez nova");
    // A leitura automática já trouxe a mesma mensagem: ela não aparece duas vezes.
    expect(ids(addSent(open([msg("a", 1), msg("nova", 5)]), msg("nova", 5)))).toBe("a nova");
  });
});

describe("a ordem das leituras", () => {
  it("a que começou antes e terminou depois não desfaz a mais nova", () => {
    const order = readingOrder();
    const [slow, quick] = [order.begin(), order.begin()];
    expect(order.lands("c1", quick)).toBe(true);
    expect(order.lands("c1", slow)).toBe(false);
    expect(order.lands("c2", slow)).toBe(true);
  });

  it("a mensagem que saiu no meio da leitura não some da conversa", () => {
    const order = readingOrder("c1");
    const reading = order.begin();
    order.changed("c1");
    expect(order.lands("c1", reading)).toBe(false);
    expect(order.lands("c1", order.begin())).toBe(true);
  });

  it("antes da primeira leitura não há o que proteger: ela precisa entrar", () => {
    const order = readingOrder();
    const first = order.begin();
    order.changed("c1");
    expect(order.lands("c1", first)).toBe(true);
  });
});

describe("o que sai do campo", () => {
  it("o texto vai com o primeiro arquivo; os outros vão sozinhos", () => {
    const [a, b] = [file("guia.pdf"), file("folha.pdf")];
    expect(splitMessages("  Segue  ", [a, b], "Ana")).toEqual([{ text: "Segue", file: a }, { text: "", file: b }]);
    expect(splitMessages("", [a], "Ana")).toEqual([{ text: "", file: a }]);
    expect(splitMessages("Oi", [], "Ana")).toEqual([{ text: "Oi" }]);
    expect(splitMessages("   ", [], "Ana")).toEqual([]);
  });

  it("áudio não leva texto, e texto longo não cabe na legenda: ele vai antes, sozinho", () => {
    const audio = file("recado.ogg");
    expect(splitMessages("Escute", [audio], "Ana")).toEqual([{ text: "Escute" }, { text: "", file: audio }]);
    const guide = { id: "f1", name: "guia.pdf", size: 10 };
    // A assinatura entra na conta: 1.020 letras cabem sozinhas, e não com "Ana:" na frente.
    const text = "a".repeat(1020);
    expect(splitMessages(text, [guide], "Ana")).toEqual([{ text }, { text: "", drive: guide }]);
    expect(splitMessages("a".repeat(900), [guide], "Ana")).toHaveLength(1);
  });

  it("enquanto sai, a mensagem é de quem escreveu, e gruda na anterior da mesma pessoa", () => {
    const out: Outgoing = { requestId: "r1", chatId: "c1", to: "Joana", at: msg("x", 3).at, state: "saindo", text: "Oi" };
    expect(outgoingView(out, "ana")).toMatchObject({ id: "r1", from: "escritorio", byId: "ana", state: "enviando", kind: "texto" });
    expect(outgoingView({ ...out, note: true }, "ana")).toMatchObject({ from: "recado", byId: "ana" });
    expect(continues(msg("a", 2, { from: "escritorio", byId: "ana" }), outgoingView(out, "ana"))).toBe(true);
    expect(outgoingView({ ...out, state: "falhou", error: "Sem internet", file: file("foto.JPG") }, "ana")).toMatchObject({ kind: "imagem", state: "falhou", error: "Sem internet", file: { name: "foto.JPG", state: "chegando" } });
    expect(outgoingView({ ...out, state: "falhou", unsure: true }, "ana").state).toBe("incerta");
  });

  it("a que vai de novo continua como era, com o arquivo e o autor dela", () => {
    const old = msg("ruim", 1, { from: "escritorio", byId: "bruno", state: "falhou", error: "Recusada", kind: "documento", file: { state: "pronto", name: "guia.pdf" } });
    expect(outgoingView({ requestId: "r2", chatId: "c1", to: "Joana", at: msg("x", 9).at, state: "saindo", text: "", again: old }, "ana")).toEqual({ ...old, id: "r2", at: msg("x", 9).at, state: "enviando", error: undefined });
  });

  it("a mesma mensagem não aparece duas vezes: nem enquanto sai, nem se só a resposta se perdeu", () => {
    const out: Outgoing = { requestId: "r1", chatId: "c1", to: "Joana", at: msg("x", 3).at, state: "saindo", text: "Oi" };
    const landed = msg("m1", 3, { from: "escritorio", state: "enviada", requestId: "r1" });
    const shown = (messages: MessageView[], outgoing: Outgoing[]) => threadLines(messages, outgoing, "ana").map(({ m, outgoing: o }) => `${m.id}${o ? " saindo daqui" : ""}`);
    expect(shown([msg("a", 1), landed], [out])).toEqual(["a", "r1 saindo daqui"]);
    expect(shown([msg("a", 1), landed], [{ ...out, state: "falhou", unsure: true }])).toEqual(["a", "m1"]);
    expect(shown([msg("a", 1)], [{ ...out, state: "falhou" }])).toEqual(["a", "r1 saindo daqui"]);
  });

  it("a que não foi some da conversa enquanto vai de novo", () => {
    const old = msg("ruim", 1, { from: "escritorio", state: "falhou" });
    const again: Outgoing = { requestId: "r2", chatId: "c1", to: "Joana", at: msg("x", 9).at, state: "saindo", text: "", again: old };
    expect(threadLines([old, msg("a", 2)], [again], "ana").map(({ m }) => m.id)).toEqual(["a", "r2"]);
  });
});

describe("como a conversa se lê", () => {
  it("o nome aparece uma vez nas seguidas da mesma pessoa", () => {
    const first = msg("a", 1, { from: "escritorio", byId: "ana" });
    expect(continues(first, msg("b", 3, { from: "escritorio", byId: "ana" }))).toBe(true);
    expect(continues(first, msg("b", 3, { from: "escritorio", byId: "bruno" }))).toBe(false);
    expect(continues(first, msg("b", 3, { from: "escritorio", byId: "ana", byPhone: true }))).toBe(false);
    expect(continues(first, msg("b", 7, { from: "escritorio", byId: "ana" }))).toBe(false);
    expect(continues(undefined, first)).toBe(false);
  });

  it("acha a primeira que ninguém leu, mesmo com recado ou resposta no meio", () => {
    const messages = [msg("a", 1), msg("b", 2), msg("recado", 3, { from: "recado" }), msg("c", 4)];
    expect(firstUnread(messages, 2)).toBe("b");
    expect(firstUnread(messages, 0)).toBeUndefined();
    // Há mais não lidas do que a página mostra.
    expect(firstUnread(messages, 99)).toBe("a");
  });

  it("endereço vira link, sem a pontuação que encosta nele", () => {
    expect(textParts("Veja (https://www.gov.br/trabalho), por favor")).toEqual([{ text: "Veja (" }, { text: "https://www.gov.br/trabalho", href: "https://www.gov.br/trabalho" }, { text: "), por favor" }]);
    expect(textParts("https://a.com e http://b.com.")).toEqual([{ text: "https://a.com", href: "https://a.com" }, { text: " e " }, { text: "http://b.com", href: "http://b.com" }, { text: "." }]);
    expect(textParts("https:// e javascript:alert(1)")).toEqual([{ text: "https:// e javascript:alert(1)" }]);
    expect(textParts("")).toEqual([{ text: "" }]);
  });

  it("um texto feito para travar a busca de endereços passa rápido", () => {
    const start = performance.now();
    textParts(`https://a${")".repeat(60_000)}`);
    textParts("https://".repeat(8000));
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("as iniciais ignoram parêntese, telefone e emoji", () => {
    expect(["Joana Lima", "Joana 🌻", "Roberto (sócio)", "🌻", "", "𝓙𝓸𝓪𝓷𝓪", "maria d'ávila"].map(initials)).toEqual(["JL", "J", "RS", "?", "?", "𝓙", "MD"]);
  });
});

describe("os endereços da tela", () => {
  const read = (query: string) => {
    const params = new URLSearchParams(query);
    return readFilters((name) => params.get(name));
  };

  it("o que está no endereço vira filtro, e o que não existe é ignorado", () => {
    expect(read("")).toEqual({ view: "responder", q: "", department: "", channelId: "" });
    expect(read("aba=livres&departamento=fiscal&busca=%20joana%20&numero=n1")).toEqual({ view: "livres", q: "joana", department: "fiscal", channelId: "n1" });
    expect(read("aba=outra&departamento=nenhum")).toEqual({ view: "responder", q: "", department: "", channelId: "" });
  });

  it("volta ao mesmo endereço, curto quando não há filtro", () => {
    expect(chatHref()).toBe("/portal-contador/conversas");
    expect(chatHref("c1")).toBe("/portal-contador/conversas?conversa=c1");
    expect(chatHref(undefined, read("aba=minhas&busca=bia"))).toBe("/portal-contador/conversas?aba=minhas&busca=bia");
    expect(read(chatHref("c1", read("aba=todas&departamento=pessoal")).split("?")[1])).toEqual(read("aba=todas&departamento=pessoal"));
  });
});
