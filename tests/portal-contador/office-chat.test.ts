/** Regras das conversas do ConnectInter (src/domain/partners/office-chat.ts). Puro, com pessoas inventadas. */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_HOURS,
  advances,
  afterFailure,
  afterHistory,
  afterInbound,
  afterOutbound,
  autoReplyFor,
  canSeeChat,
  canSeeMessage,
  chatName,
  chatTextProblem,
  checkHours,
  checkQuickReply,
  clientsOf,
  contactKeys,
  filterQuickReplies,
  inView,
  isLastLine,
  isOpenAt,
  joinChats,
  linkClient,
  matchesChat,
  menuChoice,
  menuOptions,
  closedTextOf,
  hoursText,
  openMinutes,
  ownerOf,
  phoneBook,
  phoneKey,
  phoneText,
  phoneToWrite,
  phonesIn,
  pickChat,
  previewOf,
  quickReplyQuery,
  quoteText,
  signed,
  sortChats,
  usageCost,
  usageId,
  waitBucket,
  waitText,
  windowUntil,
  withContact,
  withNine,
  type Chat,
  type ChatSettings,
} from "../../src/domain/partners/office-chat";

const CH = "100";
/** Terça, 15/12/2026, 10h em São Paulo. */
const NOW = new Date("2026-12-15T13:00:00.000Z");
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString();
const settings = (s: Partial<ChatSettings>) => ({ officeId: "o", ...s }) as ChatSettings;

describe("telefone e código do contato", () => {
  it("lê o campo do cadastro com um ou dois números, com ou sem DDI, zero e nono dígito", () => {
    expect(phonesIn("(88) 99811-2040")).toEqual(["5588998112040"]);
    expect(phonesIn("088 3511-0000")).toEqual(["558835110000"]);
    expect(phonesIn("+55 88 9811-2040 / 3511-0000")).toEqual(["558898112040"]);
    expect(phonesIn("88 99811-2040; 88 3511-0000")).toEqual(["5588998112040", "558835110000"]);
    expect(phonesIn("88998112040 ou 88998112040")).toEqual(["5588998112040"]);
    expect(phonesIn("+1 415 555 0100")).toEqual(["14155550100"]);
    expect(phonesIn("99811-2040")).toEqual([]);
    expect(phonesIn("não tem")).toEqual([]);
    expect(phonesIn(undefined)).toEqual([]);
  });

  it("escreve para o celular, mesmo que o fixo venha antes, e completa o nono dígito", () => {
    expect(phoneToWrite("88 3511-0000 / 88 9811-2040")).toBe("5588998112040");
    expect(phoneToWrite("88 3511-0000")).toBe("558835110000");
    expect(phoneToWrite("sem telefone")).toBeUndefined();
    expect(withNine("558898112040")).toBe("5588998112040");
    expect(withNine("558835110000")).toBe("558835110000");
    expect(withNine("14155550100")).toBe("14155550100");
  });

  it("com ou sem o nono dígito é a mesma pessoa; número estrangeiro nunca se confunde com brasileiro", () => {
    expect(phoneKey("5588998112040")).toBe(phoneKey("558898112040"));
    expect(phoneKey("5588998112040")).not.toBe(phoneKey("5585998112040"));
    // Celular que começa de 1 a 5 depois do 9 nunca existiu sem ele: sem o 9, é o fixo de outra pessoa.
    expect(phoneKey("5511934567890")).not.toBe(phoneKey("551134567890"));
    // 11 dígitos dos Estados Unidos: pela regra do Brasil seria DDD 14 e o número 15555-0100.
    expect(contactKeys(CH, { phone: "14155550100" })).toEqual(["100/p:14155550100"]);
    expect(contactKeys(CH, { phone: "5588998112040", userId: "BR.1" })).toEqual(["100/p:558898112040", "100/u:BR.1"]);
    expect(contactKeys("200", { phone: "5588998112040" })).not.toEqual(contactKeys(CH, { phone: "5588998112040" }));
    expect(phoneText("5588998112040")).toBe("(88) 99811-2040");
    expect(phoneText("14155550100")).toBe("+14155550100");
  });

  it("mostra o nome dado aqui, depois o do celular, o do perfil, o de usuário e o telefone", () => {
    const all = { name: "Joana do Mercado", savedName: "Joana Cliente", profileName: "Jo", username: "jo.mercado", phone: "5588998112040" };
    expect(chatName(all)).toBe("Joana do Mercado");
    expect(chatName({ ...all, name: undefined })).toBe("Joana Cliente");
    expect(chatName({ profileName: "Jo", username: "jo" })).toBe("Jo");
    expect(chatName({ username: "jo.mercado" })).toBe("@jo.mercado");
    expect(chatName({ phone: "5588998112040" })).toBe("(88) 99811-2040");
    expect(chatName({})).toBe("Contato sem nome");
  });
});

describe("a mesma pessoa em duas conversas", () => {
  const chat = (c: Partial<Chat>) => ({ officeId: "o", channelId: CH, keys: [], createdAt: minutesAgo(100), ...c }) as Chat;

  it("as chaves são as do telefone e do código de agora, nunca as antigas", () => {
    const before = chat({ phone: "558899112233", userId: "BR.1", profileName: "Joana" });
    expect(withContact(CH, before, { phone: "5511988887777" })).toEqual({ phone: "5511988887777", userId: "BR.1", username: undefined, profileName: "Joana", keys: contactKeys(CH, { phone: "5511988887777", userId: "BR.1" }) });
    expect(withContact(CH, {}, { userId: "BR.2", username: "joana" }).keys).toEqual([`${CH}/u:BR.2`]);
  });

  it("fica a particular; depois, a que tem telefone; depois, a mais antiga", () => {
    const code = chat({ id: "a", createdAt: minutesAgo(900) });
    const phone = chat({ id: "b", phone: "558899112233" });
    const older = chat({ id: "c", phone: "558899112233", createdAt: minutesAgo(300) });
    const personal = chat({ id: "d", personal: true });
    expect(pickChat([code, phone])?.id).toBe("b");
    expect(pickChat([phone, older])?.id).toBe("c");
    expect(pickChat([code, phone, personal])?.id).toBe("d");
    expect(pickChat([])).toBeUndefined();
  });

  it("se uma das duas é reservada, cuida quem a via", () => {
    const [open, reserved] = [chat({ id: "a", assigneeId: "bruno" }), chat({ id: "b", reserved: true, assigneeId: "ana" })];
    expect(joinChats(open, reserved)).toMatchObject({ reserved: true, assigneeId: "ana" });
    expect(joinChats(reserved, open)).toMatchObject({ reserved: true, assigneeId: "ana" });
    expect(joinChats(open, chat({ id: "c", assigneeId: "ana" })).assigneeId).toBe("bruno");
  });

  it("junta o que cada uma sabia: quem espera, clientes, dono e a última linha", () => {
    const keep = chat({ id: "a", phone: "558899112233", status: "encerrada", linked: ["x"], lastAt: minutesAgo(50), lastText: "Obrigada", lastFrom: "cliente", lastReplyAt: minutesAgo(60), unread: 0 });
    const other = chat({ id: "b", userId: "BR.1", status: "aberta", linked: ["y", "x"], assigneeId: "ana", waitingSince: minutesAgo(5), unread: 2, lastInboundAt: minutesAgo(4), lastInboundWamid: "w9", lastAt: minutesAgo(4), lastText: "Oi", lastFrom: "cliente" });
    expect(joinChats(keep, other)).toMatchObject({ id: "a", phone: "558899112233", status: "aberta", linked: ["x", "y"], assigneeId: "ana", waitingSince: minutesAgo(5), unread: 2, lastInboundWamid: "w9", lastText: "Oi", lastReplyAt: minutesAgo(60) });
    expect(joinChats(chat({ id: "a" }), chat({ id: "b" })).unread).toBeUndefined();
    // Da particular, só fica quem é a pessoa.
    const personal = joinChats(chat({ id: "a", phone: "558899112233", personal: true }), { ...other, savedName: "Joana" });
    expect(JSON.parse(JSON.stringify(personal))).toEqual({ id: "a", officeId: "o", channelId: CH, keys: [], createdAt: minutesAgo(100), phone: "558899112233", userId: "BR.1", savedName: "Joana", personal: true });
  });
});

describe("de que cliente é", () => {
  const book = phoneBook(
    [
      { id: "mercado", phone: "88 99811-2040" },
      { id: "padaria", phone: "88 9811-2040" },
      { id: "oficina", phone: "88 3511-0000" },
    ],
    [{ phone: "88999990000", clientIds: ["oficina"] }],
  );

  it("acha pelo telefone do cadastro e pelo das pessoas do AppInter, com todas as empresas da mesma pessoa", () => {
    expect(clientsOf({ phone: "558898112040" }, book)).toEqual(["mercado", "padaria"]);
    expect(clientsOf({ phone: "5588999990000" }, book)).toEqual(["oficina"]);
    expect(clientsOf({ phone: "5588911112222" }, book)).toEqual([]);
    expect(clientsOf({}, book)).toEqual([]);
  });

  it("ligar e desligar na mão valem mais que o telefone, e um desfaz o outro", () => {
    const chat = { phone: "5588998112040" };
    const off = linkClient(chat, "padaria", false, book);
    expect(off).toEqual({ linked: undefined, unlinked: ["padaria"] });
    expect(clientsOf({ ...chat, ...off }, book)).toEqual(["mercado"]);
    expect(linkClient({ ...chat, ...off }, "padaria", true, book)).toEqual({ linked: undefined, unlinked: undefined });
    const on = linkClient(chat, "oficina", true, book);
    expect(clientsOf({ ...chat, ...on }, book)).toEqual(["oficina", "mercado", "padaria"]);
    expect(linkClient({ ...chat, ...on }, "oficina", false, book)).toEqual({ linked: undefined, unlinked: undefined });
  });

  it("chama quem cuida do departamento, e ninguém quando as empresas têm donos diferentes ou quem saiu", () => {
    const clients = new Map([
      ["mercado", { owners: { fiscal: "ana", pessoal: "bia" } }],
      ["padaria", { owners: { fiscal: "ana", pessoal: "caio" } }],
      ["oficina", { owners: { fiscal: "saiu" } }],
    ]);
    const active = new Set(["ana", "bia", "caio"]);
    expect(ownerOf(["mercado", "padaria"], "fiscal", clients, active)).toBe("ana");
    expect(ownerOf(["mercado", "padaria"], "pessoal", clients, active)).toBeUndefined();
    expect(ownerOf(["oficina"], "fiscal", clients, active)).toBeUndefined();
    expect(ownerOf([], "fiscal", clients, active)).toBeUndefined();
  });
});

describe("quem vê a conversa", () => {
  it("reservada e histórico de quem não é cliente são do responsável; pessoal, de ninguém", () => {
    expect(canSeeChat({ status: "aberta" }, false)).toBe(true);
    expect(canSeeChat({ status: "aberta", reserved: true }, false)).toBe(false);
    expect(canSeeChat({ status: "aberta", reserved: true }, true)).toBe(true);
    expect(canSeeChat({ status: "aberta", personal: true }, true)).toBe(false);
    // Só um nome na agenda do celular.
    expect(canSeeChat({}, true)).toBe(false);
    expect(canSeeChat({ status: "encerrada", oldHidden: true }, false)).toBe(false);
    expect(canSeeChat({ status: "aberta", oldHidden: true, live: true }, false)).toBe(true);
    expect(canSeeMessage({ oldHidden: true }, { history: true }, false)).toBe(false);
    expect(canSeeMessage({ oldHidden: true }, {}, false)).toBe(true);
    expect(canSeeMessage({ oldHidden: true }, { history: true }, true)).toBe(true);
  });
});

describe("abas, ordem e busca", () => {
  const chat = (id: string, c: Partial<Chat>) => ({ id, status: "aberta", ...c }) as Chat;
  const waiting = chat("a", { waitingSince: minutesAgo(30), lastAt: minutesAgo(5) });
  const mine = chat("b", { assigneeId: "ana", waitingSince: minutesAgo(90), lastAt: minutesAgo(90) });
  const answered = chat("c", { assigneeId: "ana", lastAt: minutesAgo(1) });
  const closed = chat("d", { status: "encerrada", assigneeId: "ana", lastAt: minutesAgo(2) });
  const free = chat("e", { lastAt: minutesAgo(3) });
  const all = [waiting, mine, answered, closed, free];
  const inTab = (view: Parameters<typeof inView>[1]) => sortChats(all.filter((c) => inView(c, view, "ana")), view).map((c) => c.id);

  it("separa o que espera, o que é meu e o que ninguém assumiu, com quem espera há mais tempo na frente", () => {
    expect(inTab("responder")).toEqual(["b", "a"]);
    expect(inTab("minhas")).toEqual(["b", "c"]);
    // "Sem dono" é o que espera alguém assumir: a já respondida pelo celular não entra.
    expect(inTab("livres")).toEqual(["a"]);
    expect(inTab("todas")).toEqual(["c", "d", "e", "a", "b"]);
  });

  it("acha por nome, cliente e telefone, com ou sem o nono dígito", () => {
    const joana = { name: "Joana Silva", phone: "558898112040" };
    expect(matchesChat(joana, [], "joana")).toBe(true);
    expect(matchesChat(joana, ["Mercado São José"], "sao jose")).toBe(true);
    expect(matchesChat(joana, [], "99811-2040")).toBe(true);
    expect(matchesChat(joana, [], "(88) 9811")).toBe(true);
    expect(matchesChat(joana, [], "088 99811")).toBe(true);
    expect(matchesChat(joana, [], "2041")).toBe(false);
    expect(matchesChat(joana, [], "pedro")).toBe(false);
    // As palavras em qualquer ordem, uma no nome e a outra no cliente.
    expect(matchesChat(joana, ["Mercado São José"], "mercado  joana")).toBe(true);
    expect(matchesChat(joana, ["Mercado São José"], "mercado pedro")).toBe(false);
    expect(matchesChat(joana, [], "  ")).toBe(true);
    expect(matchesChat(joana, [], "???")).toBe(false);
  });
});

describe("o que cada mensagem muda", () => {
  const m = (min: number, wamid = `w${min}`) => ({ at: minutesAgo(min), preview: "Oi", wamid });

  it("a do cliente abre a conversa e guarda desde quando ele espera", () => {
    const first = afterInbound({}, m(20));
    expect(first).toMatchObject({ status: "aberta", waitingSince: minutesAgo(20), unread: 1, lastInboundAt: minutesAgo(20), lastInboundWamid: "w20", lastFrom: "cliente", live: true });
    const second = { ...first, ...afterInbound(first, m(10)) };
    expect(second).toMatchObject({ waitingSince: minutesAgo(20), unread: 2, lastInboundAt: minutesAgo(10), lastInboundWamid: "w10" });
  });

  it("reabre a encerrada com quem cuidava dela", () => {
    const chat: Partial<Chat> = { status: "encerrada", assigneeId: "ana", lastReplyAt: minutesAgo(600) };
    expect({ ...chat, ...afterInbound(chat, m(1)) }).toMatchObject({ status: "aberta", assigneeId: "ana", waitingSince: minutesAgo(1) });
  });

  it("a atrasada não reabre o que já foi respondido, nem passa na frente da última", () => {
    const chat: Partial<Chat> = { status: "encerrada", lastReplyAt: minutesAgo(5), lastAt: minutesAgo(5), lastText: "Pronto", lastFrom: "escritorio", unread: 0 };
    const after = { ...chat, ...afterInbound(chat, m(30)) };
    expect(after).toMatchObject({ status: "encerrada", lastText: "Pronto", lastInboundAt: minutesAgo(30), unread: 0 });
    expect(after.waitingSince).toBeUndefined();
  });

  it("responder tira da espera e passa a cuidar, só se ninguém cuidava e se dá para saber quem foi", () => {
    const chat = { ...afterInbound({}, m(20)) };
    const byAna = { ...chat, ...afterOutbound(chat, m(5), "pessoa", "ana") };
    expect(byAna).toMatchObject({ waitingSince: undefined, unread: 0, assigneeId: "ana", lastReplyAt: minutesAgo(5), lastFrom: "escritorio" });
    expect(afterOutbound({ ...chat, assigneeId: "bia" }, m(5), "pessoa", "ana")).not.toHaveProperty("assigneeId");
    // Pelo celular não dá para saber quem foi.
    const byPhone = { ...chat, ...afterOutbound(chat, m(5), "pessoa") };
    expect(byPhone.waitingSince).toBeUndefined();
    expect(byPhone.assigneeId).toBeUndefined();
  });

  it("a resposta que cruzou com outra pergunta deixa a pergunta esperando", () => {
    const chat = { ...afterInbound({}, m(20)), lastInboundAt: minutesAgo(2), unread: 2 };
    expect(afterOutbound(chat, m(5), "pessoa", "ana")).toMatchObject({ waitingSince: minutesAgo(2), unread: 2 });
  });

  it("o lote não responde pergunta, não vira resposta de gente e não abre a conversa de quem está quieto", () => {
    const chat = { ...afterInbound({}, m(20)) };
    const after = { ...chat, ...afterOutbound(chat, m(5), "lote") };
    expect(after).toMatchObject({ waitingSince: minutesAgo(20), unread: 1, status: "aberta", lastFrom: "escritorio" });
    expect(after.lastReplyAt).toBeUndefined();
    expect(afterOutbound({}, m(5), "lote")).toMatchObject({ status: "encerrada" });
  });

  it("escrever pelo celular numa encerrada não a reabre, nem a confirmação que chega depois de encerrar", () => {
    expect(afterOutbound({ status: "encerrada" }, m(1), "pessoa")).toMatchObject({ status: "encerrada" });
    expect(afterOutbound({ status: "encerrada" }, m(1), "pessoa", "ana")).toMatchObject({ status: "encerrada", assigneeId: "ana" });
    expect(afterOutbound({}, m(1), "pessoa")).toMatchObject({ status: "aberta" });
  });

  it("a resposta atrasada não devolve à fila quem outra resposta já atendeu", () => {
    const answered: Partial<Chat> = { status: "aberta", lastInboundAt: minutesAgo(10), lastReplyAt: minutesAgo(5), lastAt: minutesAgo(5) };
    expect(afterOutbound(answered, m(20), "pessoa", "ana").waitingSince).toBeUndefined();
    // Com duas perguntas, a que ficou depois da resposta é que espera.
    expect(afterOutbound({ status: "aberta", waitingSince: minutesAgo(30), lastInboundAt: minutesAgo(10) }, m(20), "pessoa").waitingSince).toBe(minutesAgo(10));
  });

  it("a situação só anda para a frente, e a entrega depois da falha vale", () => {
    expect(advances("enviada", "entregue")).toBe(true);
    expect(advances("lida", "entregue")).toBe(false);
    expect(advances("incerta", "enviada")).toBe(true);
    expect(advances("enviada", "falhou")).toBe(true);
    expect(advances("entregue", "falhou")).toBe(false);
    expect(advances("falhou", "lida")).toBe(true);
    expect(advances(undefined, "enviando")).toBe(true);
    expect(advances("enviada", "enviada")).toBe(false);
  });

  it("resume a mensagem numa linha, sem partir emoji", () => {
    expect(previewOf({ kind: "texto", text: "Bom dia!\nTudo bem?" })).toBe("Bom dia! Tudo bem?");
    // O nome do arquivo diz o que ele é a quem não abre a pasta dele: na lista, só o tipo.
    expect(previewOf({ kind: "documento", text: "a guia" })).toBe("Documento: a guia");
    expect(previewOf({ kind: "imagem", text: "" })).toBe("Foto");
    expect(previewOf({ kind: "texto", text: "segredo", deletedAt: "x" })).toBe("Mensagem apagada");
    expect(previewOf({ kind: "texto", text: `${"a".repeat(119)}😀` })).toBe("a".repeat(119));
  });

  it("a citação diz o nome do arquivo a quem o abre", () => {
    const doc = { kind: "documento" as const, text: "a guia" };
    expect(quoteText(doc, "DAS.pdf")).toBe("DAS.pdf: a guia");
    expect(quoteText({ ...doc, text: "" }, "DAS.pdf")).toBe("DAS.pdf");
    expect(quoteText(doc, undefined)).toBe("Documento: a guia");
    expect(quoteText({ ...doc, deletedAt: "x" }, "DAS.pdf")).toBe("Mensagem apagada");
    expect(quoteText({ kind: "imagem", text: "" }, "foto.jpg")).toBe("Foto");
  });

  it("sabe se é a mensagem que a lista mostra", () => {
    const line = { at: minutesAgo(5), kind: "documento" as const, text: "a guia" };
    expect(isLastLine({ lastAt: minutesAgo(5), lastText: "Documento: a guia" }, line)).toBe(true);
    expect(isLastLine({ lastAt: minutesAgo(5), lastText: "outra do mesmo segundo" }, line)).toBe(false);
    expect(isLastLine({ lastAt: minutesAgo(1), lastText: "Documento: a guia" }, line)).toBe(false);
  });
});

describe("falha e histórico", () => {
  it("a resposta que volta recusada devolve a conversa a quem responde, com a espera de antes", () => {
    const chat = { status: "aberta", lastInboundAt: minutesAgo(8), lastReplyAt: minutesAgo(5) } as Partial<Chat>;
    const answers = minutesAgo(10);
    expect(afterFailure(chat, { at: minutesAgo(5), answers })).toEqual({ status: "aberta", waitingSince: answers });
    // Outra mensagem saiu depois: a pessoa já foi respondida.
    expect(afterFailure(chat, { at: minutesAgo(8), answers })).toEqual({});
    // Perguntou de novo: vale a espera mais antiga.
    expect(afterFailure({ ...chat, waitingSince: minutesAgo(3) }, { at: minutesAgo(5), answers }).waitingSince).toBe(answers);
    // Não respondia ninguém: o modelo que o escritório mandou por conta própria não põe o cliente na fila.
    expect(afterFailure(chat, { at: minutesAgo(5) })).toEqual({});
  });

  it("do histórico, só o que ficou sem resposta no último dia entra em Para responder", () => {
    const line = (from: "cliente" | "escritorio", minutes: number) => ({ from, at: minutesAgo(minutes), preview: `há ${minutes}` });
    const waiting = afterHistory({}, [line("cliente", 30), line("escritorio", 200), line("cliente", 90)], NOW);
    expect(waiting).toEqual({ status: "aberta", waitingSince: minutesAgo(90), lastReplyAt: minutesAgo(200), lastAt: minutesAgo(30), lastText: "há 30", lastFrom: "cliente" });
    expect(afterHistory({}, [line("cliente", 3000)], NOW)).toMatchObject({ status: "encerrada" });
    expect(afterHistory({}, [line("cliente", 90), line("escritorio", 20)], NOW)).toMatchObject({ status: "encerrada", lastFrom: "escritorio" });
    // O pedaço mais antigo, que chega depois, não muda como a conversa terminou.
    expect(afterHistory({ ...waiting }, [line("cliente", 5000), line("escritorio", 4000)], NOW)).toEqual({ status: "aberta", lastReplyAt: minutesAgo(200) });
    // A conversa que já andou depois de ligar o número manda em si mesma.
    expect(afterHistory({ live: true, status: "encerrada", lastAt: minutesAgo(1) }, [line("cliente", 30)], NOW)).toEqual({ status: "encerrada" });
    expect(afterHistory({}, [], NOW)).toEqual({});
    // Os pedaços podem vir fora de ordem: a resposta que chega depois da pergunta tira da espera.
    expect(afterHistory({ status: "aberta", waitingSince: minutesAgo(600), lastAt: minutesAgo(600) }, [line("escritorio", 480)], NOW)).toMatchObject({ status: "encerrada", waitingSince: undefined, lastFrom: "escritorio" });
  });

  it("na conversa já atendida por aqui, quem escreveu com o número fora espera, por mais tempo que faça", () => {
    const line = (from: "cliente" | "escritorio", minutes: number) => ({ from, at: minutesAgo(minutes), preview: `há ${minutes}` });
    const known: Partial<Chat> = { live: true, status: "encerrada", lastAt: minutesAgo(9000), lastReplyAt: minutesAgo(9000) };
    expect(afterHistory(known, [line("cliente", 5000)], NOW)).toMatchObject({ status: "aberta", waitingSince: minutesAgo(5000), lastText: "há 5000" });
    // Respondido pelo celular enquanto isso: sai de Para responder, e a conversa fica como estava.
    const waiting: Partial<Chat> = { live: true, status: "aberta", waitingSince: minutesAgo(6000), unread: 2, lastAt: minutesAgo(6000) };
    expect(afterHistory(waiting, [line("escritorio", 5000)], NOW)).toMatchObject({ status: "aberta", waitingSince: undefined, unread: undefined });
    // Quem já esperava continua contando desde a primeira.
    expect(afterHistory(waiting, [line("cliente", 5000)], NOW)).toMatchObject({ status: "aberta", waitingSince: minutesAgo(6000) });
  });
});

describe("janela de 24 horas", () => {
  it("vai até 24 horas depois da última mensagem do cliente", () => {
    expect(windowUntil({ lastInboundAt: minutesAgo(60) }, NOW)?.toISOString()).toBe(new Date(NOW.getTime() + 23 * 3_600_000).toISOString());
    expect(windowUntil({ lastInboundAt: minutesAgo(24 * 60) }, NOW)).toBeNull();
    expect(windowUntil({}, NOW)).toBeNull();
  });
});

describe("escrever", () => {
  it("assina com o primeiro nome, só quando há texto", () => {
    expect(signed("Bom dia!", "Ana Paula Reis")).toBe("*Ana:*\nBom dia!");
    expect(signed("", "Ana")).toBe("");
    expect(signed("Oi", " ")).toBe("Oi");
  });

  it("recusa vazia e longa demais", () => {
    expect(chatTextProblem("  ")).toBe("Escreva a mensagem.");
    expect(chatTextProblem("a".repeat(4096))).toBeNull();
    expect(chatTextProblem("a".repeat(4097))).toContain("4.096");
  });

  it("a barra chama as respostas prontas só no começo da mensagem", () => {
    const list = [{ id: "1", title: "Endereço", text: "Rua A, 10" }, { id: "2", title: "Pix", text: "Chave: escritorio@exemplo" }];
    expect(quickReplyQuery("/")).toBe("");
    expect(quickReplyQuery("/ender")).toBe("ender");
    expect(quickReplyQuery("de 20/12")).toBeNull();
    expect(quickReplyQuery("/pix\n")).toBeNull();
    expect(filterQuickReplies(list, "endere").map((r) => r.id)).toEqual(["1"]);
    expect(filterQuickReplies(list, "").length).toBe(2);
    expect(checkQuickReply(" Nosso  endereço ", " Rua A ")).toEqual({ title: "Nosso endereço", text: "Rua A" });
    expect(checkQuickReply("", "x")).toHaveProperty("error");
    expect(checkQuickReply("x", " ")).toHaveProperty("error");
  });
});

describe("horário e automáticas", () => {
  const closed = settings({ closedOn: true });
  const menu = settings({ menuOn: true });
  /** 20h em São Paulo. */
  const NIGHT = new Date("2026-12-15T23:00:00.000Z");
  const before = (now: Date, hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();

  it("sabe se está aberto, no fuso de São Paulo", () => {
    expect(isOpenAt(DEFAULT_HOURS, NOW)).toBe(true);
    expect(isOpenAt(DEFAULT_HOURS, new Date("2026-12-15T10:59:00.000Z"))).toBe(false);
    expect(isOpenAt(DEFAULT_HOURS, new Date("2026-12-15T11:00:00.000Z"))).toBe(true);
    expect(isOpenAt(DEFAULT_HOURS, new Date("2026-12-15T21:00:00.000Z"))).toBe(false);
    // Sábado de manhã; e sexta 22h, que em Greenwich já é sábado.
    expect(isOpenAt(DEFAULT_HOURS, new Date("2026-12-19T13:00:00.000Z"))).toBe(false);
    expect(isOpenAt([null, null, null, null, null, { from: "20:00", to: "23:00" }, null], new Date("2026-12-19T01:00:00.000Z"))).toBe(true);
  });

  it("confere os horários digitados", () => {
    expect(checkHours(DEFAULT_HOURS)).toEqual(DEFAULT_HOURS);
    expect(checkHours([null, { from: "18:00", to: "08:00" }, null, null, null, null, null])).toBeNull();
    expect(checkHours([null, { from: "8h", to: "18:00" }, null, null, null, null, null])).toBeNull();
    expect(checkHours([null])).toBeNull();
  });

  it("conta como espera só o tempo de atendimento", () => {
    // Sexta 17h30 até segunda 9h: 30 min da sexta e 60 da segunda.
    expect(openMinutes(DEFAULT_HOURS, new Date("2026-12-11T20:30:00.000Z"), new Date("2026-12-14T12:00:00.000Z"))).toBe(90);
    expect(openMinutes(undefined, new Date("2026-12-11T20:30:00.000Z"), new Date("2026-12-11T21:30:00.000Z"))).toBe(60);
    expect(openMinutes(DEFAULT_HOURS, NOW, NOW)).toBe(0);
    expect(openMinutes([null, null, null, null, null, null, null], new Date("2026-12-11T20:30:00.000Z"), new Date("2026-12-11T21:30:00.000Z"))).toBe(60);
  });

  it("o aviso de fechado sai uma vez por período fechado", () => {
    expect(autoReplyFor({}, closed, NIGHT)).toBe("fechado");
    expect(autoReplyFor({ closedNoticeAt: before(NIGHT, 1) }, closed, NIGHT)).toBeNull();
    // O de ontem à noite não vale para hoje.
    expect(autoReplyFor({ closedNoticeAt: before(NIGHT, 23) }, closed, NIGHT)).toBe("fechado");
    expect(autoReplyFor({}, closed, NOW)).toBeNull();
    // Domingo: o de sábado ainda vale.
    const sunday = new Date("2026-12-13T15:00:00.000Z");
    expect(autoReplyFor({ closedNoticeAt: before(sunday, 26) }, closed, sunday)).toBeNull();
    expect(autoReplyFor({}, settings({}), NIGHT)).toBeNull();
    expect(autoReplyFor({}, null, NIGHT)).toBeNull();
  });

  it("o menu é para quem começa uma conversa, no máximo uma vez a cada 24 horas", () => {
    expect(autoReplyFor({}, menu, NOW)).toBe("menu");
    expect(autoReplyFor({ status: "encerrada", assigneeId: "ana", department: "fiscal" }, menu, NOW)).toBe("menu");
    expect(autoReplyFor({ status: "aberta" }, menu, NOW)).toBeNull();
    expect(autoReplyFor({ status: "encerrada", menuAt: before(NOW, 23) }, menu, NOW)).toBeNull();
    expect(autoReplyFor({ status: "encerrada", menuAt: before(NOW, 25) }, menu, NOW)).toBe("menu");
    expect(autoReplyFor({ status: "encerrada", lastReplyAt: before(NOW, 3) }, menu, NOW)).toBeNull();
    // Fechado, vale o aviso, e não os dois.
    expect(autoReplyFor({}, settings({ menuOn: true, closedOn: true }), NIGHT)).toBe("fechado");
  });

  it("robô não responde quem acabou de falar com uma pessoa, nem conversa particular", () => {
    expect(autoReplyFor({ lastReplyAt: before(NIGHT, 0.5) }, closed, NIGHT)).toBeNull();
    expect(autoReplyFor({ personal: true }, closed, NIGHT)).toBeNull();
    expect(autoReplyFor({ reserved: true }, closed, NIGHT)).toBeNull();
  });

  it("a escolha do menu volta pelo id, e não pelo texto do botão", () => {
    expect(menuOptions(["fiscal", "outro"])).toEqual([{ id: "setor:fiscal", title: "Fiscal" }, { id: "setor:outro", title: "Outro assunto" }]);
    expect(menuChoice("setor:fiscal")).toBe("fiscal");
    expect(menuChoice("setor:diretoria")).toBeNull();
    expect(menuChoice("fiscal")).toBeNull();
    expect(menuChoice(undefined)).toBeNull();
    // Os títulos cabem no botão da lista do WhatsApp (24 letras).
    expect(menuOptions(["fiscal", "contabil", "pessoal", "societario", "financeiro", "outro"]).every((o) => o.title.length <= 24)).toBe(true);
  });
});

describe("o horário por extenso", () => {
  const day = (from: string, to: string) => ({ from, to });
  it("junta os dias seguidos com o mesmo horário e começa na segunda", () => {
    expect(hoursText(DEFAULT_HOURS)).toBe("de segunda a sexta, das 8h às 18h");
    expect(hoursText(DEFAULT_HOURS.map((d, i) => (i === 6 ? day("08:00", "12:30") : d)))).toBe("de segunda a sexta, das 8h às 18h, e no sábado, das 8h às 12h30");
    const [a, b] = [day("08:00", "18:00"), day("08:00", "17:00")];
    expect(hoursText([day("09:05", "12:00"), a, a, null, a, b, null])).toBe("de segunda a terça, das 8h às 18h; na quinta, das 8h às 18h; na sexta, das 8h às 17h; e no domingo, das 9h05 às 12h");
    // Domingo aberto depois do sábado, com o mesmo horário, é a mesma sequência.
    expect(hoursText([a, null, null, null, null, a, a])).toBe("de sexta a domingo, das 8h às 18h");
    expect(hoursText([a, a, a, a, a, a, a])).toBe("de segunda a domingo, das 8h às 18h");
  });

  it("o aviso automático diz o horário dos ajustes", () => {
    expect(closedTextOf(DEFAULT_HOURS)).toBe("Olá! Recebemos sua mensagem. Nosso atendimento é de segunda a sexta, das 8h às 18h. Assim que voltarmos, respondemos por aqui.");
    expect(closedTextOf(DEFAULT_HOURS.map(() => null))).toBe("Olá! Recebemos sua mensagem. Assim que voltarmos, respondemos por aqui.");
  });
});

describe("tempo e custo", () => {
  it("diz há quanto tempo espera e em que faixa ficou a primeira resposta", () => {
    expect(["2026-12-15T12:59:30Z", "2026-12-15T12:48:00Z", "2026-12-15T10:00:00Z", "2026-12-14T12:00:00Z", "2026-12-12T12:00:00Z"].map((s) => waitText(s, NOW))).toEqual(["agora", "12 min", "3 h", "1 dia", "3 dias"]);
    expect([15, 16, 60, 240, 1440, 1441].map(waitBucket)).toEqual(["15min", "1h", "1h", "4h", "1dia", "mais"]);
  });

  it("soma só o que a Meta cobra", () => {
    expect(usageCost({ gratis: 1000, servico: 100, utilidade: 200, divulgacao: 10 })).toBeCloseTo(3.5 + 7 + 3.217, 6);
    expect(usageCost(undefined)).toBe(0);
    // O mês é o de São Paulo: 31/12 às 23h ainda é dezembro.
    expect(usageId(CH, new Date("2027-01-01T02:00:00.000Z"))).toBe("100__2026-12");
  });
});
