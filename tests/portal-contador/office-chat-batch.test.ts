/** Envio em lote do ConnectInter (src/domain/partners/office-chat-batch.ts). Puro, com clientes inventados. */
import { describe, expect, it } from "vitest";
import {
  BATCH_FILTER_STATES,
  BATCH_ITEM_LABELS,
  MAX_TRIES,
  NOT_FOLLOWED,
  NO_BATCH,
  NO_PHONE,
  NO_TEMPLATE,
  ONLY_PDF,
  attemptOutcome,
  batchAuto,
  batchFileProblem,
  batchLines,
  batchSummary,
  batchTitle,
  batchValues,
  callName,
  contactFinder,
  countChange,
  documentTitle,
  draftDocuments,
  draftNotice,
  fieldsToAsk,
  foldersToSend,
  isOpen,
  joinNames,
  lineProblem,
  nextMorning,
  reviewChange,
  type BatchContact,
  type BatchFile,
  type BatchItemState,
  type ContactSource,
} from "../../src/domain/partners/office-chat-batch";
import { phoneBook, type Chat } from "../../src/domain/partners/office-chat";

const NOW = new Date("2026-12-15T13:00:00.000Z");
const TODAY = "2026-12-15";
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

const client = (id: string, tradeName: string, phone?: string, contactName?: string) => ({ id, tradeName, phone, contactName, status: "ativo" as const });
const market = client("mercado", "Mercado São José", "88 99811-2040 / 88 3511-0000", "Joana");
const bakery = client("padaria", "Padaria Pão Quente", "88 99811-2040");
const garage = client("oficina", "Oficina do Rui", "88 98822-3030");
const mute = client("atelie", "Ateliê Lume");
const CLIENTS = [market, bakery, garage, mute];

const chat = (id: string, c: Partial<Chat>) => ({ id, officeId: "o", channelId: "100", keys: [], status: "aberta", createdAt: ago(900), updatedAt: ago(900), ...c }) as Chat;
const finder = (chats: Chat[], extra: Partial<ContactSource> = {}) => contactFinder({ chats, people: [], responsible: false, now: NOW, book: phoneBook(CLIENTS), ...extra });

describe("quem recebe pelo cliente", () => {
  it("sem conversa, o celular do cadastro, com o nome do contato; o fixo fica de opção", () => {
    expect(finder([])(market)).toEqual([
      { key: "558898112040", phone: "5588998112040", name: "Joana" },
      { key: "558835110000", phone: "558835110000", name: "Joana" },
    ]);
    expect(finder([])(garage)[0].name).toBe("Oficina do Rui");
    expect(finder([])(mute)).toEqual([]);
  });

  it("a conversa que já existe vale no lugar do telefone, e diz até quando dá para mandar mensagem comum", () => {
    const joana = chat("c1", { phone: "558898112040", profileName: "Jo", lastInboundAt: ago(3) });
    const [open] = finder([joana])(market);
    expect(open).toEqual({ key: "558898112040", chatId: "c1", phone: "558898112040", name: "Jo", openUntil: ago(-21) });
    expect([isOpen(open, NOW), isOpen(open, new Date(ago(-20))), isOpen(open, new Date(ago(-21)))]).toEqual([true, true, false]);
    expect(finder([{ ...joana, lastInboundAt: ago(30) }])(market)[0].openUntil).toBeUndefined();
  });

  it("vem primeiro o escolhido da última vez, depois o do cadastro, a conversa mais recente e o AppInter", () => {
    const linked = (id: string, phone: string, lastAt: string, more: Partial<Chat> = {}) => chat(id, { phone, lastAt, linked: ["oficina"], ...more });
    const chats = [linked("velha", "5588911110001", ago(500)), linked("nova", "5588911110002", ago(5)), chat("rui", { phone: "5588988223030", lastAt: ago(800) })];
    const people = [{ name: "Neto", phone: "88 97777-0000", clientIds: ["oficina"] }, { name: "Rui de novo", phone: "88 98822-3030", clientIds: ["oficina"] }];
    expect(finder(chats, { people })(garage).map((c) => c.chatId ?? c.name)).toEqual(["rui", "nova", "velha", "Neto"]);
    const chosen = [{ ...chats[0], receives: ["oficina"] }, ...chats.slice(1)];
    expect(finder(chosen, { people })(garage)[0].chatId).toBe("velha");
  });

  it("a conversa reservada não aparece para a equipe, mas o telefone do cadastro continua valendo", () => {
    const chats = [chat("r1", { phone: "5588998112040", reserved: true, name: "Segredo", lastInboundAt: ago(1) }), chat("r2", { phone: "5588911110009", reserved: true, name: "Outro segredo", linked: ["mercado"] })];
    expect(finder(chats)(market).map((c) => [c.name, c.chatId, Boolean(c.openUntil)])).toEqual([["Joana", undefined, true], ["Joana", undefined, false]]);
    expect(finder(chats, { responsible: true })(market).map((c) => c.name)).toContain("Outro segredo");
  });

  it("quem o responsável escolheu numa conversa reservada aparece para a equipe só como motivo, sem nome nem telefone", () => {
    const chosen = chat("r2", { phone: "5588911110009", reserved: true, name: "Outro segredo", linked: ["mercado"], receives: ["mercado"], lastInboundAt: ago(1) });
    expect(finder([chosen])(market)[0]).toEqual({ key: "r2", name: "", off: "reservada" });
    expect(finder([chosen], { responsible: true })(market)[0]).toMatchObject({ chatId: "r2", name: "Outro segredo" });
    // O telefone do cadastro a equipe já conhece: ela pode mandar para ele.
    expect(finder([{ ...chosen, phone: "5588998112040" }])(market)[0]).toMatchObject({ name: "Joana", phone: "5588998112040" });
  });

  it("quem não recebe em lote e quem é particular ficam marcados, mesmo para quem não vê a conversa", () => {
    expect(finder([chat("c1", { phone: "5588998112040", noBatch: true })])(market)[0].off).toBe("marcado");
    expect(finder([chat("c1", { phone: "5588998112040", personal: true, status: undefined })])(market)[0].off).toBe("marcado");
    expect(finder([chat("c1", { phone: "5588998112040", noBatch: true, reserved: true })])(market)[0].off).toBe("marcado");
  });

  it("o telefone que alguém desligou do cliente na conversa não recebe por ele, nem voltando pelo cadastro", () => {
    const off = chat("c1", { phone: "5588998112040", unlinked: ["mercado"], lastInboundAt: ago(1) });
    expect(finder([off])(market).map((c) => [c.phone, c.off])).toEqual([["558835110000", undefined], ["5588998112040", "desligado"]]);
    // Pelo outro cliente do mesmo telefone, continua recebendo.
    expect(finder([off])(bakery).map((c) => [c.chatId, c.off])).toEqual([["c1", undefined]]);
  });

  it("guarda as pastas que cada pessoa acompanha no AppInter, por cliente", () => {
    const people = [
      { name: "Recepção", phone: "88 97777-0000", clientIds: ["oficina"], folders: ["fiscal"] },
      { name: "Recepção de novo", phone: "88 97777-0000", clientIds: ["oficina"], folders: ["contabil"] },
      { name: "Dona", phone: "88 96666-0000", clientIds: ["oficina", "atelie"] },
      { name: "Dona, só o fiscal", phone: "88 96666-0000", clientIds: ["atelie"], folders: ["fiscal"] },
      { name: "Rui", phone: "88 98822-3030", clientIds: ["oficina"], folders: ["fiscal"] },
    ];
    expect(finder([], { people })(garage).map((c) => [c.name, c.folders])).toEqual([["Oficina do Rui", ["fiscal"]], ["Recepção", ["fiscal", "contabil"]], ["Dona", undefined]]);
    // Quem acompanha tudo num acesso acompanha tudo.
    expect(finder([], { people })(mute).map((c) => [c.name, c.folders])).toEqual([["Dona", undefined]]);
  });
});

describe("o documento pelo nome do arquivo", () => {
  const title = (name: string, competence: string | null = "2026-11", dueDate?: string) => documentTitle({ name, competence, app: dueDate ? { dueDate } : undefined }, TODAY);
  it("fala o que é, de quando e quando vence", () => {
    expect(title("DAS_11-2026_11222333000181.pdf")).toBe("DAS de novembro de 2026");
    expect(title("PGDASD-DAS-11222333202611001.pdf", "2026-11", "2026-12-20")).toBe("DAS de novembro de 2026, vence em 20/12");
    expect(title("Guia FGTS Digital.pdf")).toBe("guia do FGTS de novembro de 2026");
    expect(title("Balancete 3 tri.pdf", "2026-T3")).toBe("balancete de 3º tri/2026");
    expect(title("DARF IRPJ.pdf", null)).toBe("DARF");
  });
  it("conhece os nomes que o portal do Simples e o programa do imposto de renda dão", () => {
    expect(title("PGDASD-RECIBO-11222333202611001.pdf")).toBe("recibo do Simples Nacional de novembro de 2026");
    expect(title("PGDASD-EXTRATO-11222333202611001.pdf")).toBe("extrato do Simples Nacional de novembro de 2026");
    expect(title("Extrato do Simples Nacional.pdf")).toBe("extrato do Simples Nacional de novembro de 2026");
    expect(title("Simples Nacional.pdf")).toBe("DAS de novembro de 2026");
    expect(title("11122233344-IRPF-2026-2025-origi-imagem-declaracao.pdf", "2025")).toBe("declaração do imposto de renda de 2025");
    expect(title("Recibo IRPF 2025.pdf", "2025")).toBe("recibo do imposto de renda de 2025");
    expect(title("Recibo de entrega do Imposto de Renda.pdf", null)).toBe("recibo do imposto de renda");
    expect(title("DARF IRPF quota 1.pdf", null)).toBe("DARF");
    expect(title("Informe de Rendimentos.pdf", "2025")).toBe("informe de rendimentos de 2025");
  });
  it("sem reconhecer, usa o nome do arquivo limpo; 'das' no meio da frase não é o imposto", () => {
    expect(title("Relatório_das_vendas_11222333000181.pdf")).toBe("Relatório das vendas");
    expect(title("12345678901234.pdf")).toBe("12345678901234.pdf");
    expect(title(`${"a".repeat(300)}.pdf`, null, "2026-12-20")).toHaveLength(120);
  });
});

describe("revisão das guias", () => {
  const file = (id: string, clientId: string | null, more: Partial<BatchFile> = {}): BatchFile => ({ id, name: `DAS ${id}.pdf`, size: 1000, clientId, folder: "fiscal", competence: "2026-11", status: "ativo", ...more });
  const clients = new Map([...CLIENTS, { ...client("fechado", "Loja Fechada", "88 91111-0000"), status: "inativo" as const }].map((c) => [c.id, c]));
  const draft = (files: BatchFile[], forced: string[] = [], chats: Chat[] = [], extra: Partial<ContactSource> = {}) => draftDocuments(files, new Set(forced), { clients, contactsOf: finder(chats, extra), today: TODAY });

  it("junta as guias por cliente, em ordem de nome, e diz por que cada uma ficou de fora", () => {
    const { rows, skipped } = draft([
      file("1", "padaria"),
      file("2", "mercado"),
      file("3", "mercado"),
      file("4", null),
      file("5", "atelie"),
      file("6", "atelie"),
      file("7", "fechado"),
      file("8", "sumiu"),
      file("9", "mercado", { name: "nota.xml" }),
      file("10", "mercado", { status: "lixeira" }),
      file("11", "mercado", { name: "foto.jpg" }),
      file("12", "mercado", { size: 51 * 1024 * 1024 }),
    ]);
    expect(rows.map((r) => [r.clientName, r.docs.map((d) => d.fileId)])).toEqual([["Mercado São José", ["2", "3"]], ["Padaria Pão Quente", ["1"]]]);
    expect(rows[0].contacts[0].name).toBe("Joana");
    expect(Object.fromEntries(skipped.map((s) => [s.id, s.reason]))).toEqual({
      "4": "Sem cliente. Escolha o cliente no DriveInter.",
      "5": NO_PHONE,
      "6": NO_PHONE,
      "7": "O cliente está inativo.",
      "8": "O cliente foi excluído.",
      "9": "Em lote vão PDF, Word, Excel, PowerPoint e texto.",
      "10": "O arquivo foi excluído.",
      "11": "Em lote vão PDF, Word, Excel, PowerPoint e texto.",
      "12": "Tem 51 MB. O limite é 50 MB.",
    });
    expect(skipped.every((s) => !s.canForce)).toBe(true);
    // De quem é cada um: "DAS.pdf" sozinho não diz.
    expect(skipped.map((s) => s.client)).toEqual([undefined, "Ateliê Lume", "Ateliê Lume", "Loja Fechada", undefined, "Mercado São José", "Mercado São José", "Mercado São José", "Mercado São José"]);
    expect(rows[0].docs[0].month).toBe("novembro de 2026");
  });

  it("não repete guia já mandada, paga ou vencida, a não ser que a pessoa queira", () => {
    const files = [file("ja", "mercado", { wa: { at: ago(120), byName: "Ana", messageId: "m" } }), file("talvez", "mercado", { wa: { at: ago(120), byName: "Ana", messageId: "n", unsure: true } }), file("paga", "mercado", { app: { at: "", byName: "", dueDate: "2026-12-20", paidAt: ago(2) } }), file("venceu", "mercado", { app: { at: "", byName: "", dueDate: "2026-12-10" } }), file("hoje", "mercado", { app: { at: "", byName: "", dueDate: TODAY } }), file("dele", "mercado", { fromClient: true })];
    expect(draft(files).rows[0].docs.map((d) => d.fileId)).toEqual(["hoje"]);
    expect(draft(files).skipped.map((s) => [s.id, s.reason, s.canForce])).toEqual([
      ["ja", "Já foi pelo WhatsApp em 10/12.", true],
      ["talvez", "Foi pelo WhatsApp em 10/12, sem confirmação: pode ter chegado.", true],
      ["paga", "O cliente já marcou como paga.", true],
      ["venceu", "Venceu em 10/12.", true],
      ["dele", "Foi o cliente que mandou.", true],
    ]);
    expect(draft(files, ["ja", "venceu"]).rows[0].docs.map((d) => d.fileId)).toEqual(["ja", "venceu", "hoje"]);
    // O vencimento vai junto: quem marca para a manhã seguinte precisa saber o que vence antes.
    expect(draft(files).rows[0].docs[0].due).toBe(TODAY);
    // Insistir não vale para o que não tem jeito.
    expect(draft([file("4", null)], ["4"]).rows).toEqual([]);
    expect(batchFileProblem(file("1", "mercado"), TODAY)).toBeNull();
  });

  it("se quem recebe não quer lote, a guia não vai para outra pessoa sem avisar", () => {
    const { rows, skipped } = draft([file("2", "mercado")], [], [chat("c1", { phone: "5588998112040", noBatch: true })]);
    expect(rows).toEqual([]);
    expect(skipped).toEqual([{ id: "2", label: "DAS 2.pdf", client: "Mercado São José", reason: NO_BATCH }]);
  });

  it("o contato que não recebe em lote sai das opções", () => {
    const { rows } = draft([file("2", "mercado")], [], [chat("c1", { phone: "558835110000", noBatch: true })]);
    expect(rows[0].contacts.map((c) => c.phone)).toEqual(["5588998112040"]);
  });

  it("escolhido numa conversa reservada, ou com o único telefone desligado: ninguém recebe no lugar, e a pessoa sabe por quê", () => {
    const chosen = chat("r2", { phone: "5588911110009", reserved: true, linked: ["mercado"], receives: ["mercado"] });
    expect(draft([file("2", "mercado")], ["2"], [chosen]).skipped[0].reason).toBe("Quem recebe por este cliente está numa conversa reservada. Só o responsável manda.");
    const off = chat("c1", { phone: "5588998822303", unlinked: ["oficina"] });
    expect(draft([file("3", "oficina")], ["3"], [{ ...off, phone: "5588988223030" }]).skipped[0].reason).toBe("O telefone do cadastro foi desligado deste cliente na conversa.");
    // Desligado o celular, o fixo do cadastro ainda serve.
    expect(draft([file("2", "mercado")], [], [chat("c1", { phone: "5588998112040", unlinked: ["mercado"] })]).rows[0].contacts.map((c) => c.phone)).toEqual(["558835110000"]);
  });

  it("a pasta que a pessoa não acompanha no AppInter não vai para ela por padrão", () => {
    const desk = { name: "Recepção", phone: "88 97777-0000", clientIds: ["atelie"], folders: ["fiscal"] };
    const files = [file("das", "atelie"), file("folha", "atelie", { folder: "pessoal", name: "Folha.pdf" })];
    const only = draft(files, [], [], { people: [desk] });
    expect(only.rows[0].docs.map((d) => d.fileId)).toEqual(["das"]);
    expect(only.skipped).toEqual([{ id: "folha", label: "Folha.pdf", client: "Ateliê Lume", reason: NOT_FOLLOWED, canForce: true }]);
    expect(draft(files, ["folha"], [], { people: [desk] }).rows[0].docs.map((d) => d.fileId)).toEqual(["das", "folha"]);
    expect(draft([files[1]], [], [], { people: [desk] }).rows).toEqual([]);
    // Havendo quem acompanhe as duas, é essa pessoa que recebe.
    const people = [desk, { name: "Dona", phone: "88 96666-0000", clientIds: ["atelie"] }];
    const both = draft(files, [], [], { people });
    expect([both.rows[0].contacts.map((c) => c.name), both.rows[0].docs.length, both.skipped]).toEqual([["Dona", "Recepção"], 2, []]);
    // Vale também para o telefone do cadastro.
    const rui = { name: "Rui", phone: "88 98822-3030", clientIds: ["oficina"], folders: ["contabil"] };
    expect(draft([file("5", "oficina")], [], [], { people: [rui] }).skipped[0].reason).toBe(NOT_FOLLOWED);
  });
});

describe("conferir de novo", () => {
  const row = (clientId: string, key: string, ...ids: string[]) => ({ clientId, clientName: clientId, contacts: [{ key, name: key }], docs: ids.map((fileId) => ({ fileId, name: fileId, title: fileId, size: 1 })) });
  const said = (before: ReturnType<typeof row>[], after: ReturnType<typeof row>[]) => reviewChange("documentos", { rows: before }, { rows: after });

  it("diz o que entrou, o que saiu e quem passou a receber", () => {
    const before = [row("padaria", "ana", "1", "2"), row("oficina", "rui", "3")];
    expect(said(before, before)).toBe("Conferido de novo: nada mudou.");
    expect(said(before, [...before, row("clinica", "bia", "4")])).toBe("Conferido de novo: 1 arquivo entrou.");
    expect(said(before, [row("padaria", "leo", "1", "5", "6")])).toBe("Conferido de novo: 2 arquivos entraram, 2 arquivos saíram e mudou quem recebe por 1 cliente.");
    expect(reviewChange("aviso", { rows: [row("a", "x"), row("b", "x"), row("c", "x")] }, { rows: [row("a", "y"), row("b", "y")] })).toBe("Conferido de novo: 1 cliente saiu e mudou quem recebe por 2 clientes.");
    expect(reviewChange("aviso", { rows: [] }, { rows: [] })).toBe("Conferido de novo: nada mudou.");
  });
});

describe("revisão do aviso", () => {
  const { rows, skipped } = draftNotice([bakery, market, garage, mute], finder([]));
  const lines = (kind: "aviso" | "documentos", choose = (row: (typeof rows)[number]) => row.contacts[0]) => batchLines(kind, rows, choose).map((l) => [l.contact.name, l.clients.map((c) => c.id)]);

  it("quem tem duas empresas recebe um só, com o nome das duas", () => {
    expect(rows.map((r) => r.clientName)).toEqual(["Mercado São José", "Oficina do Rui", "Padaria Pão Quente"]);
    expect(skipped).toEqual([{ id: "atelie", label: "Ateliê Lume", reason: NO_PHONE }]);
    expect(lines("aviso")).toEqual([["Joana", ["mercado", "padaria"]], ["Oficina do Rui", ["oficina"]]]);
    // Escolhido o telefone fixo do mercado, são duas pessoas.
    expect(lines("aviso", (row) => row.contacts[1] ?? row.contacts[0])).toHaveLength(3);
    // Documento é de um cliente só: cada um recebe os dele.
    expect(lines("documentos")).toHaveLength(3);
  });

  it("o texto leva o que o portal sabe; o que falta, a pessoa escreve", () => {
    const fields = [{ key: "contato", label: "Contato" }, { key: "cliente", label: "Cliente" }, { key: "mes", label: "Mês" }, { key: "livre", label: "Aviso" }] as const;
    const joana = { clients: [{ id: "mercado", name: "Mercado São José" }, { id: "padaria", name: "Padaria Pão Quente" }], contact: { key: "k", name: "Joana Prado" } };
    const notice = batchAuto(joana, undefined, "Bruno Lima");
    expect(notice).toEqual({ cliente: "Mercado São José e Padaria Pão Quente", contato: "Joana", atendente: "Bruno", documento: undefined, mes: undefined });
    const guide = batchAuto(joana, { title: "DAS", month: "novembro de 2026" }, "Bruno");
    expect([fieldsToAsk(fields, [guide]), fieldsToAsk(fields, [guide, notice]), fieldsToAsk(fields, [])]).toEqual([[3], [2, 3], [3]]);
    // O mês escrito vale para quem não tem mês, e não troca o das outras.
    const typed = [null, "outra empresa", "dezembro", "fechado  dia 24"];
    expect(batchValues(fields, notice, typed)).toEqual({ values: ["Joana", "Mercado São José e Padaria Pão Quente", "dezembro", "fechado dia 24"], missing: [] });
    expect(batchValues(fields, guide, typed).values[2]).toBe("novembro de 2026");
    expect(batchValues(fields, notice).missing).toEqual(["Mês", "Aviso"]);
  });

  it("o envio ganha nome sozinho", () => {
    const docs = [{ title: "DAS de novembro" }, { title: "DARF" }];
    expect([batchTitle({ folder: "Fiscal de novembro de 2026", docs }), batchTitle({ docs }), batchTitle({ docs: docs.slice(1) })]).toEqual(["Fiscal de novembro de 2026", "2 documentos", "DARF"]);
    expect([batchTitle({ text: " Fechado\n no dia 24. " }), batchTitle({})]).toEqual(["Aviso: Fechado no dia 24.", "Aviso"]);
    expect(batchTitle({ text: "a".repeat(200) })).toHaveLength(80);
  });

  it("chama pelo primeiro nome, ou pelo cliente quando não há nome de pessoa", () => {
    expect(callName({ name: "Joana Prado", phone: "5588998112040" }, ["Mercado"])).toBe("Joana");
    expect(callName({ name: "🌻 Rita", phone: "5588998112040" }, ["Mercado"])).toBe("Rita");
    expect(callName({ name: "(88) 99811-2040", phone: "5588998112040" }, ["Mercado"])).toBe("Mercado");
    expect(callName({ name: "Oficina do Rui", phone: "5588998112040" }, ["Oficina do Rui", "Rui Peças"])).toBe("Oficina do Rui e Rui Peças");
  });
  it("lista as empresas como se fala", () => {
    expect([[], ["A"], ["A", "B"], ["A", "B", "C"], ["A", "B", "C", "D", "E"]].map((n) => joinNames(n))).toEqual(["", "A", "A e B", "A, B e C", "A, B e mais 3"]);
  });
});

describe("custo e hora de sair", () => {
  const lines = [
    { person: "a", open: true, messages: 3 },
    { person: "b", open: false, messages: 2 },
    { person: "c", open: false, messages: 1 },
  ];
  const options = { category: "utilidade" as const, freeUsed: 0, limit: 250, usedToday: 0 };

  it("mensagem comum gasta primeiro as grátis; modelo é sempre cobrado, e divulgação custa mais", () => {
    expect(batchSummary(lines, options)).toMatchObject({ messages: 6, people: 3, byTemplate: 3, days: 1 });
    expect(batchSummary(lines, options).reais).toBeCloseTo(3 * 0.035, 6);
    expect(batchSummary(lines, { ...options, freeUsed: 999 }).reais).toBeCloseTo(5 * 0.035, 6);
    expect(batchSummary(lines, { ...options, freeUsed: 5000 }).reais).toBeCloseTo(6 * 0.035, 6);
    expect(batchSummary(lines, { ...options, category: "divulgacao" }).reais).toBeCloseTo(3 * 0.3217, 6);
    expect(batchSummary([], options)).toEqual({ messages: 0, people: 0, byTemplate: 0, reais: 0, days: 0 });
  });

  it("o limite do número conta pessoas fora das 24 horas, e não mensagens", () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ person: `p${i}`, open: false, messages: 2 }));
    expect(batchSummary(many, options).days).toBe(2);
    expect(batchSummary(many, { ...options, limit: 2000 }).days).toBe(1);
    expect(batchSummary(many, { ...options, limit: null }).days).toBe(1);
    expect(batchSummary(many.map((l) => ({ ...l, open: true })), options).days).toBe(1);
  });

  it("sai às 8h do próximo dia útil, ou de hoje se ainda não chegou", () => {
    expect(nextMorning(new Date("2026-12-15T23:30:00.000Z")).toISOString()).toBe("2026-12-16T11:00:00.000Z");
    expect(nextMorning(new Date("2026-12-16T09:00:00.000Z")).toISOString()).toBe("2026-12-16T11:00:00.000Z");
    // Quinta à noite: sexta é Natal, então segunda.
    expect(nextMorning(new Date("2026-12-24T23:30:00.000Z")).toISOString()).toBe("2026-12-28T11:00:00.000Z");
    expect(nextMorning(new Date("2026-12-19T09:00:00.000Z")).toISOString()).toBe("2026-12-21T11:00:00.000Z");
  });
});

describe("o que chega a cada contato", () => {
  const open: Pick<BatchContact, "openUntil"> = { openUntil: ago(-2) };
  it("nas 24 horas vai tudo; depois, só com modelo aprovado e só PDF", () => {
    expect(lineProblem(open, "folha.xlsx", false, NOW)).toBeNull();
    expect(lineProblem({}, "das.pdf", true, NOW)).toBeNull();
    expect(lineProblem({}, "das.pdf", false, NOW)).toBe(NO_TEMPLATE);
    expect(lineProblem({}, "folha.xlsx", true, NOW)).toBe(ONLY_PDF);
    // Aviso não leva arquivo.
    expect(lineProblem({}, undefined, true, NOW)).toBeNull();
  });
  it("marcado para depois, vale a hora em que sai, e não a de agora", () => {
    const [soon, late] = [new Date(ago(-1)), new Date(ago(-19))];
    expect([lineProblem(open, "folha.xlsx", false, NOW, soon), lineProblem(open, "das.pdf", true, NOW, late)]).toEqual([null, null]);
    expect(lineProblem(open, "das.pdf", false, NOW, late)).toBe("Na hora de sair já terão passado 24 horas da última mensagem do cliente, e o modelo ainda não foi aprovado.");
    expect(lineProblem(open, "folha.xlsx", true, NOW, late)).toBe("Na hora de sair já terão passado 24 horas da última mensagem do cliente: aí o WhatsApp só leva PDF.");
    expect(lineProblem({}, "das.pdf", false, NOW, late)).toBe(NO_TEMPLATE);
  });
});

describe("o que falta mandar", () => {
  it("por pasta e mês, do mais novo; o já mandado, o do cliente e o sem dono não contam", () => {
    const file = (folder: string, competence: string | undefined, clientId?: string, more: object = {}) => ({ folder, competence, clientId, ...more }) as Parameters<typeof foldersToSend>[0][number];
    const sent = { wa: { at: ago(1), byName: "Bruno", messageId: "m" } };
    const files = [
      file("fiscal", "2026-11", "a"),
      file("fiscal", "2026-11", "a"),
      file("fiscal", "2026-11", "b"),
      file("pessoal", "2026-11", "a"),
      file("fiscal", "2026-12", "a"),
      file("fiscal", "2026-12", "b", sent),
      file("fiscal", "2026-12", "b", { fromClient: { at: ago(1) } }),
      file("fiscal", "2026-12"),
      file("contratos", undefined, "a"),
      file("f_socios", "2026-12", "a"),
    ];
    expect(foldersToSend(files, ["f_socios"])).toEqual([
      { folder: "fiscal", competence: "2026-12", files: 1, clients: 1 },
      { folder: "fiscal", competence: "2026-11", files: 3, clients: 2 },
      { folder: "pessoal", competence: "2026-11", files: 1, clients: 1 },
    ]);
  });

  it("cada situação está num recorte só", () => {
    expect(Object.values(BATCH_FILTER_STATES).flat().sort()).toEqual(Object.keys(BATCH_ITEM_LABELS).sort());
  });
});

describe("fila", () => {
  it("sem resposta não repete; rápido demais espera cada vez mais; problema da conta para tudo; recusa da pessoa pula", () => {
    expect(attemptOutcome(1, { ok: true })).toEqual({ to: "enviada" });
    expect(attemptOutcome(1, { ok: false, unanswered: true })).toEqual({ to: "incerta" });
    expect(attemptOutcome(1, { ok: false, code: 130429 })).toEqual({ to: "espera", waitMs: 30_000 });
    expect(attemptOutcome(3, { ok: false, code: 130429 })).toEqual({ to: "espera", waitMs: 120_000 });
    expect(attemptOutcome(MAX_TRIES, { ok: false, code: 130429 })).toEqual({ to: "falhou" });
    // Modelo aprovado há pouco, que a Meta ainda não acha.
    expect(attemptOutcome(1, { ok: false, code: 132001 })).toEqual({ to: "espera", waitMs: 30_000 });
    for (const code of [131042, 131031, 190, 132015, 131048, 131064, 131037]) expect(attemptOutcome(1, { ok: false, code })).toEqual({ to: "para" });
    for (const code of [131026, 131050, undefined]) expect(attemptOutcome(1, { ok: false, code })).toEqual({ to: "falhou" });
  });

  it("os contadores acompanham a situação, em qualquer ordem de aviso", () => {
    const sum = (states: BatchItemState[]) =>
      states.slice(1).reduce(
        (total, to, i) => {
          const d = countChange(states[i], to);
          return { sent: total.sent + d.sent, delivered: total.delivered + d.delivered, read: total.read + d.read, failed: total.failed + d.failed, unsure: total.unsure + d.unsure };
        },
        { sent: 0, delivered: 0, read: 0, failed: 0, unsure: 0 },
      );
    const none = { sent: 0, delivered: 0, read: 0, failed: 0, unsure: 0 };
    expect(sum(["fila", "enviando", "enviada", "entregue", "lida"])).toEqual({ ...none, sent: 1, delivered: 1, read: 1 });
    expect(sum(["fila", "enviando", "lida"])).toEqual({ ...none, sent: 1, delivered: 1, read: 1 });
    expect(sum(["fila", "enviando", "enviada", "falhou"])).toEqual({ ...none, failed: 1 });
    expect(sum(["fila", "enviando", "falhou", "entregue"])).toEqual({ ...none, sent: 1, delivered: 1 });
    expect(sum(["fila", "enviando", "incerta"])).toEqual({ ...none, unsure: 1 });
    expect(sum(["fila", "enviando", "incerta", "enviada"])).toEqual({ ...none, sent: 1 });
    // Mandar de novo a que falhou, ou a que ficou sem confirmação.
    expect([sum(["enviando", "falhou", "fila"]), sum(["enviando", "incerta", "fila"])]).toEqual([none, none]);
  });
});
