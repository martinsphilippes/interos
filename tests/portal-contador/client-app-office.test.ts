/** AppInter (seção 8.5): o lado do escritório, o resumo do dia e os nomes que aparecem no celular do cliente. */
import { describe, expect, it } from "vitest";
import { appHref } from "@/components/portal-contador/app-path";
import { appFolderLabel, appInitials, loosePlace, shortAppName, type AppPerson } from "@/domain/partners/client-app";
import { askFileName, type AppAsk } from "@/domain/partners/client-app-asks";
import { digestFor, dueDays, type DigestBill, type DigestInput } from "@/domain/partners/client-app-digest";
import {
  accessByClient,
  askMessage,
  askStatus,
  contactFor,
  docStatus,
  documentMessage,
  inDocView,
  isReachable,
  personStatus,
  reachOf,
  reachText,
  sortAsks,
  stillOpenFor,
  ticketHolder,
  ticketStatus,
  ticketView,
} from "@/domain/partners/client-app-office";
import type { AppPublication, DriveFile } from "@/domain/partners/office-drive";
import { photosToPdf } from "@/domain/partners/photo-pdf";
import { senderAs } from "@/server/integrations/providers";

const base = { organizationId: "o", officeId: "e", createdAt: "2026-12-01T12:00:00.000Z", updatedAt: "2026-12-01T12:00:00.000Z" };
/** Quinta-feira. */
const TODAY = "2026-12-10";
/** A pasta "f_socios" é reservada. */
const RESERVED = new Set(["f_socios"]);
const at = (day: string) => `${day}T12:00:00.000Z`;

const person = (data: Partial<AppPerson> = {}): AppPerson => ({ ...base, id: "ap_1", name: "Joana Prado", clientIds: ["c1"], status: "ativo", firstAccessAt: at("2026-12-01"), ...data });
const ask = (data: Partial<AppAsk> = {}): AppAsk => ({ ...base, id: "p1", clientId: "c1", clientName: "Padaria", title: "Extrato bancário", folder: "contabil", competence: "2026-11", dueDate: "2026-12-15", status: "aberto", ...data }) as AppAsk;
const guide = (data: Partial<DriveFile> = {}, app: Partial<AppPublication> = {}): DriveFile =>
  ({ ...base, id: "f1", clientId: "c1", folder: "fiscal", name: "DAS 11-2026.pdf", status: "ativo", inApp: true, app: { at: at("2026-12-02"), byName: "Ana", ...app }, ...data }) as DriveFile;

describe("quem o escritório alcança", () => {
  it("a situação do cliente é a da pessoa mais adiantada", () => {
    const access = accessByClient([
      { clientIds: ["c1", "c2"], firstAccessAt: undefined },
      { clientIds: ["c2"], firstAccessAt: at(TODAY) },
      { clientIds: ["c2"], firstAccessAt: undefined },
    ]);
    expect([access.get("c1"), access.get("c2"), access.get("c3")]).toEqual(["convidado", "usa", undefined]);
  });

  it("o que ficou em aberto com quem foi inativado não conta, a não ser que se escolha o cliente", () => {
    const clients = [{ id: "c1" }, { id: "c2", inactive: true }];
    const [all, chosen] = [stillOpenFor(clients), stillOpenFor(clients, "c2")];
    // Arquivo do escritório não é de cliente nenhum.
    expect(["c1", "c2", null].map(all)).toEqual([true, false, true]);
    expect(["c1", "c2", null].map(chosen)).toEqual([true, true, true]);
    expect((["usa", "convidado", "sem", "inativo", undefined] as const).map(isReachable)).toEqual([true, true, false, false, false]);
  });

  it("diz quantos foram avisados e de quem é preciso cuidar por fora", () => {
    const people = [person(), person({ id: "ap_2", clientIds: ["c1", "c2"], folders: ["pessoal"] }), person({ id: "ap_3", clientIds: ["c3"], firstAccessAt: undefined })];
    // c2 só tem quem veja funcionários; c3 ainda não entrou; arquivo do escritório não é de ninguém.
    const reach = reachOf({ people, reserved: RESERVED }, [{ clientId: "c1", folder: "fiscal" }, { clientId: "c2", folder: "fiscal" }, { clientId: "c3", folder: "fiscal" }, { clientId: null, folder: "fiscal" }]);
    expect(reach).toEqual({ people: 1, missing: ["c2", "c3"] });
    const name = (id: string) => ({ c1: "Padaria", c2: "Oficina", c3: "Clínica", c4: "Mercado" })[id]!;
    expect(reachText(reach, name)).toBe("Avisamos 1 pessoa. Oficina e Clínica ainda não têm quem veja isto no app.");
    expect(reachText({ people: 2, missing: [] }, name)).toBe("Avisamos 2 pessoas.");
    expect(reachText({ people: 0, missing: ["c4"] }, name)).toBe("Mercado ainda não tem quem veja isto no app.");
    expect(reachText({ people: 0, missing: ["c1", "c2", "c3", "c4"] }, name)).toBe("Padaria, Oficina, Clínica e mais 1 ainda não têm quem veja isto no app.");
  });

  it("quando é a pasta reservada que esconde, diz o que fazer; se a pessoa não segue a pasta ou não entrou, não", () => {
    const socios = [{ clientId: "c1", folder: "f_socios" }];
    const reach = (...people: AppPerson[]) => reachOf({ people, reserved: RESERVED }, socios);
    expect(reach(person())).toEqual({ people: 0, missing: ["c1"], held: true });
    expect(reachText(reach(person()), () => "Padaria")).toBe("Padaria ainda não tem quem veja isto no app. A pasta é reservada: escolha em Acessos quem a vê.");
    expect(reach(person({ reserved: true }))).toEqual({ people: 1, missing: [] });
    for (const p of [person({ folders: ["pessoal"] }), person({ firstAccessAt: undefined }), person({ clientIds: ["c2"] })]) expect(reach(p).held).toBeUndefined();
  });

  it("escreve para quem usa e vê o assunto; depois, para o convidado; por fim, para o contato do cadastro", () => {
    const uses = person({ name: "Joana", phone: "88 99911-2233" });
    const invited = person({ id: "ap_2", name: "Rita", phone: "88 98888-0000", firstAccessAt: undefined, folders: ["pessoal"] });
    const noPhone = person({ id: "ap_3", name: "Sem celular" });
    const client = { contactName: "Seu José", phone: "88 97777-0000" };
    const to = (people: AppPerson[], folder: string) => contactFor({ people, reserved: RESERVED }, { clientId: "c1", folder }, client).name;
    expect(to([noPhone, invited, uses], "pessoal")).toBe("Joana");
    expect(to([invited], "pessoal")).toBe("Rita");
    expect(to([invited, noPhone], "fiscal")).toBe("Seu José");
    // De pasta reservada, só com quem o responsável liberou se fala do documento pelo nome.
    expect(to([uses], "f_socios")).toBe("Seu José");
    expect(to([{ ...uses, reserved: true }], "f_socios")).toBe("Joana");
    expect(contactFor({ people: [], reserved: RESERVED }, { clientId: "c1", folder: "fiscal" }, undefined)).toEqual({ name: undefined, phone: undefined });
  });
});

describe("mensagens do WhatsApp", () => {
  const to = { appName: "Alfa Contabilidade", personName: "Joana Prado", url: "https://x.example/app/alfa", today: TODAY };

  it("cobrança: o que é, até quando e a observação; devolvido diz o que faltou", () => {
    expect(askMessage(to, { title: "Extrato bancário", competence: "2026-11", dueDate: "2026-12-08", note: "De todas as contas." })).toBe(
      "Olá, Joana! Aqui é da Alfa Contabilidade.\n\nPrecisamos de Extrato bancário de 11/2026, atrasado desde 08/12.\nDe todas as contas.\n\nToque para mandar:\nhttps://x.example/app/alfa",
    );
    expect(askMessage({ ...to, personName: undefined }, { title: "Extrato", competence: null, dueDate: TODAY, returned: { at: at(TODAY), byName: "Ana", reason: "Veio cortado" } })).toBe(
      "Olá! Aqui é da Alfa Contabilidade.\n\nFaltou algo em Extrato: Veio cortado\n\nToque para mandar:\nhttps://x.example/app/alfa",
    );
  });

  it("documento não aberto: com o vencimento, se ainda não foi pago", () => {
    const line = (file: DriveFile) => documentMessage(to, file).split("\n")[2];
    expect(line(guide({}, { dueDate: "2026-12-11" }))).toBe("Seu documento está no aplicativo: DAS 11-2026, vence amanhã.");
    expect(line(guide({}, { dueDate: "2026-12-11", paidAt: at(TODAY) }))).toBe("Seu documento está no aplicativo: DAS 11-2026.");
  });
});

describe("situação de cada coisa, com a data que importa", () => {
  it("pessoa", () => {
    const text = (p: Parameters<typeof personStatus>[0]) => personStatus(p, TODAY).text;
    expect(text({ state: "usa", lastAccessAt: at("2026-12-09") })).toBe("Abriu em 09/12");
    expect(text({ state: "usa" })).toBe("Usa o app");
    expect(text({ state: "convidado", invitedAt: at("2026-12-08") })).toBe("Convite de 08/12");
    expect(personStatus({ state: "convite_vencido" }, TODAY)).toEqual({ text: "Convite vencido", tone: "espera" });
    expect(personStatus({ state: "sem_convite" }, TODAY)).toEqual({ text: "Falta convidar", tone: "espera" });
    // Mais de meio ano atrás, o ano faz falta.
    expect(text({ state: "encerrado", endedAt: at("2026-03-02") })).toBe("Encerrado em 02/03/2026");
  });

  it("pedido", () => {
    const status = (state: Parameters<typeof askStatus>[0]["state"], dueDate = "2026-12-15", more = {}) => askStatus({ state, dueDate, ...more }, TODAY);
    expect(status("atrasado", "2026-12-08").tone).toBe("atrasado");
    expect(status("hoje", TODAY).tone).toBe("espera");
    expect(status("aberto").tone).toBe("neutro");
    expect(status("devolvido")).toEqual({ text: "Devolvido", tone: "espera" });
    expect(status("recebido", TODAY, { closedAt: at("2026-12-09") })).toEqual({ text: "Recebido em 09/12", tone: "bom" });
    expect([status("dispensado", TODAY, { closedByClient: true }).text, status("dispensado").text]).toEqual(["O cliente disse que não tem", "Dispensado"]);
  });

  it("documento: vencimento e se foi visto; paga encerra o assunto; o que o cliente mandou não tem situação", () => {
    const texts = (app: Partial<AppPublication>) => docStatus(guide({}, app), TODAY).map((s) => `${s.text} (${s.tone})`);
    expect(texts({})).toEqual(["Não visto (espera)"]);
    expect(texts({ dueDate: "2026-12-09", seenAt: at("2026-12-05") })).toEqual(["Venceu ontem (atrasado)", "Visto em 05/12 (bom)"]);
    expect(texts({ dueDate: TODAY })).toEqual(["Vence hoje (espera)", "Não visto (espera)"]);
    expect(texts({ dueDate: "2026-12-09", paidAt: at("2026-12-09") })).toEqual(["Paga em 09/12 (bom)"]);
    expect(docStatus(guide({ fromClient: true }), TODAY)).toEqual([]);
  });

  it("solicitação: a cor conta só dias úteis", () => {
    const wait = (day: string, today: string) => ticketStatus({ view: "responder", lastMessageAt: at(day) }, today);
    expect(wait(TODAY, TODAY)).toEqual({ text: "Chegou hoje", tone: "neutro" });
    // Chegou na sexta: no domingo ninguém está atrasado; na terça, sim.
    expect(wait("2026-12-11", "2026-12-13")).toEqual({ text: "Espera há 2 dias", tone: "neutro" });
    expect(wait("2026-12-11", "2026-12-14").tone).toBe("espera");
    expect(wait("2026-12-11", "2026-12-15").tone).toBe("atrasado");
    expect(ticketStatus({ view: "aguardando", lastMessageAt: at("2026-12-09") }, TODAY).text).toBe("Respondida em 09/12");
    expect(ticketView({ status: "concluida", waiting: "escritorio" })).toBe("concluidas");
  });
});

describe("listas do escritório", () => {
  it("pedidos: o que falta, do mais antigo; depois o que chegou, do mais novo", () => {
    const rows = [
      ask({ id: "recebido_antes", status: "recebido", closedAt: at("2026-12-01") }),
      ask({ id: "recebido", status: "recebido", closedAt: at("2026-12-09") }),
      ask({ id: "no_prazo", dueDate: "2026-12-20" }),
      ask({ id: "hoje", dueDate: TODAY }),
      ask({ id: "devolvido", dueDate: "2026-12-30", returned: { at: at(TODAY), byName: "Ana", reason: "Cortado" } }),
      ask({ id: "atrasado", dueDate: "2026-12-09" }),
      ask({ id: "mais_atrasado", dueDate: "2026-11-30" }),
    ];
    expect(sortAsks(rows, TODAY).map((a) => a.id)).toEqual(["mais_atrasado", "atrasado", "devolvido", "hoje", "no_prazo", "recebido", "recebido_antes"]);
  });

  it("documentos: o do cliente só aparece em recebidos; guia paga sai de a pagar", () => {
    const views = (f: DriveFile) => (["recebidos", "nao-vistos", "a-pagar", "enviados"] as const).filter((v) => inDocView(f, v, TODAY));
    expect(views(guide({ fromClient: true }, { dueDate: TODAY }))).toEqual(["recebidos"]);
    expect(views(guide({}, { dueDate: TODAY }))).toEqual(["nao-vistos", "a-pagar", "enviados"]);
    expect(views(guide({}, { dueDate: TODAY, paidAt: at(TODAY), seenAt: at(TODAY) }))).toEqual(["enviados"]);
  });

  it("quem cuida da solicitação: o responsável dela; sem ele, o do departamento. Quem saiu não conta", () => {
    const active = new Set(["ana", "bruno"]);
    expect(ticketHolder({ assigneeId: "ana", department: "fiscal" }, { fiscal: "bruno" }, active)).toBe("ana");
    expect(ticketHolder({ assigneeId: "saiu", department: "fiscal" }, { fiscal: "bruno" }, active)).toBe("bruno");
    expect(ticketHolder({ department: "pessoal" }, { fiscal: "bruno" }, active)).toBeUndefined();
  });

  it("endereço da tela leva só o que foi escolhido", () => {
    expect(appHref("pedidos")).toBe("/portal-contador/app?aba=pedidos");
    expect(appHref("documentos", { mostrar: "nao-vistos", cliente: undefined, pagina: "" })).toBe("/portal-contador/app?aba=documentos&mostrar=nao-vistos");
  });
});

describe("resumo do dia", () => {
  const input = (data: Partial<DigestInput> = {}): DigestInput => ({ person: person(), today: TODAY, since: "2026-12-09", clients: new Map([["c1", "Padaria"]]), reserved: RESERVED, asks: [], guides: [], bills: [], ...data });

  it("sem nada novo a lembrar, nada sai", () => {
    expect(digestFor(input())).toBeNull();
    // Em aberto, mas o próximo lembrete ainda não chegou.
    expect(digestFor(input({ asks: [ask({ dueDate: "2026-12-20" })] }))).toBeNull();
    // Guia publicada hoje: já avisou na hora.
    expect(digestFor(input({ guides: [guide({}, { at: at(TODAY), dueDate: TODAY })] }))).toBeNull();
  });

  it("um motivo leva a lista inteira, com o vencimento e o valor", () => {
    const digest = digestFor(input({ asks: [ask({ dueDate: "2026-12-12" }), ask({ id: "p2", title: "Notas de compra", dueDate: "2026-12-20" })], guides: [guide({}, { dueDate: "2026-12-11", amount: 350.5 })] }));
    expect(digest?.title).toBe("1 guia para pagar e 2 documentos para mandar");
    expect(digest?.lines).toHaveLength(3);
    expect(digest?.lines[0]).toMatch(/^Pagar: DAS 11-2026 · Vence amanhã · R\$\s350,50$/);
    expect(digest?.lines[1]).toBe("Mandar: Extrato bancário de 11/2026 · Até 12/12");
  });

  it("um assunto só vira o próprio título", () => {
    expect(digestFor(input({ guides: [guide({}, { dueDate: TODAY })] }))?.title).toBe("DAS 11-2026: vence hoje");
    expect(digestFor(input({ asks: [ask({ dueDate: TODAY })] }))?.title).toBe("Falta mandar: Extrato bancário de 11/2026");
  });

  it("pedido criado pela regra é novidade; o de quem pediu à mão já avisou", () => {
    const created = { createdAt: at(TODAY), dueDate: "2026-12-20" };
    const seen = person({ digestAt: at("2026-12-09") });
    expect(digestFor(input({ person: seen, asks: [ask({ ...created, ruleId: "r1" })] }))).not.toBeNull();
    expect(digestFor(input({ person: seen, asks: [ask({ ...created, dueDate: TODAY })] }))).toBeNull();
  });

  it("só o que a pessoa vê, dizendo de qual empresa quando há mais de uma; lista comprida é cortada", () => {
    const rh = person({ folders: ["pessoal"] });
    expect(digestFor(input({ person: rh, asks: [ask({ dueDate: TODAY })], guides: [guide({}, { dueDate: TODAY })] }))).toBeNull();
    expect(digestFor(input({ asks: [ask({ clientId: "c9", dueDate: TODAY })] }))).toBeNull();
    const closed = { asks: [ask({ folder: "f_socios", dueDate: TODAY })], guides: [guide({ folder: "f_socios" }, { dueDate: TODAY })] };
    expect(digestFor(input(closed))).toBeNull();
    expect(digestFor(input({ ...closed, person: person({ reserved: true }) }))?.lines).toHaveLength(2);
    const two = new Map([["c1", "Padaria"], ["c2", "Oficina"]]);
    expect(digestFor(input({ clients: two, asks: [ask({ clientId: "c2", dueDate: TODAY })] }))?.lines[0]).toMatch(/ · Oficina$/);
    const many = Array.from({ length: 9 }, (_, i) => ask({ id: `p${i}`, dueDate: TODAY }));
    expect(digestFor(input({ asks: many }))?.lines.slice(-2)).toEqual([expect.stringContaining("Mandar:"), "E mais 3."]);
  });

  it("conta com o escritório entra como a guia: um dia útil antes e no dia; avisada, atrasada ou de quem não vê o financeiro, não", () => {
    const bill = (data: Partial<DigestBill> = {}): DigestBill => ({ clientId: "c1", description: "Honorários de 12/2026", amount: 500, dueDate: TODAY, ...data });
    const digest = digestFor(input({ bills: [bill()] }));
    expect(digest?.title).toBe("Honorários de 12/2026: vence hoje");
    expect(digest?.lines.map((l) => l.replace(/\u00a0/g, " "))).toEqual(["Pagar: Honorários de 12/2026 · Vence hoje · R$ 500,00"]);
    expect(digestFor(input({ bills: [bill()], guides: [guide({}, { dueDate: TODAY })] }))?.title).toBe("2 contas para pagar");
    expect(digestFor(input({ bills: [bill({ installment: { group: "g", n: 2, of: 3 }, description: "Abertura" })] }))?.lines[0]).toContain("Abertura (2/3)");
    const denied = { at: "", byName: "" };
    expect(digestFor(input({ bills: [bill({ told: { ...denied, denied: true } })] }))).not.toBeNull();
    for (const [why, data] of [["avisada", { told: denied }], ["atrasada", { dueDate: "2026-12-09" }], ["de outra empresa", { clientId: "c9" }], ["daqui a dias", { dueDate: "2026-12-20" }]] as const) expect(digestFor(input({ bills: [bill(data)] })), why).toBeNull();
    expect(digestFor(input({ person: person({ folders: ["pessoal", "fiscal"] }), bills: [bill()] }))).toBeNull();
  });

  it("na sexta, a guia que vence no fim de semana ou na segunda já entra", () => {
    expect(dueDays("2026-12-11")).toEqual(["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"]);
    expect(dueDays(TODAY)).toEqual([TODAY, "2026-12-11"]);
  });
});

describe("nomes que o cliente vê", () => {
  it("embaixo do ícone cabe uma linha, sem terminar em palavra de ligação", () => {
    expect(shortAppName("Alfa")).toBe("Alfa");
    expect(shortAppName("Alfa Contabilidade")).toBe("Alfa");
    expect(shortAppName("Silva & Associados")).toBe("Silva");
    expect(shortAppName("Conta do Dia Assessoria")).toBe("Conta do Dia");
    expect(shortAppName("Superescritórios Reunidos")).toBe("Superescritór");
  });

  it("letras do ícone sem logo", () => {
    expect(["Alfa Contabilidade", "Silva & Associados", "Escritório do Povo", "alfa", "3 Irmãos", "!!!"].map(appInitials)).toEqual(["AC", "SA", "EP", "A", "3I", "A"]);
  });

  it("pastas com palavras de quem não é contador; a reservada não diz o nome", () => {
    const own = [{ id: "f1", name: "Contratos" }, { id: "f2", name: "Retirada dos sócios", restricted: true }];
    expect(["fiscal", "pessoal", "f1", "f2", "excluida"].map((f) => appFolderLabel(f, own))).toEqual(["Impostos e notas", "Funcionários", "Contratos", "Outros", "Outros"]);
  });

  it("arquivo do pedido e remetente do e-mail", () => {
    expect(askFileName({ title: "Notas de entrada/saída", competence: "2026-11" })).toBe("Notas de entrada-saída 11-2026");
    expect(askFileName({ title: "Contrato social", competence: null })).toBe("Contrato social");
    expect(senderAs("Intercert <portal@intercert.example>", 'Alfa "Contábil" <x>')).toBe('"Alfa Contábil x" <portal@intercert.example>');
    expect(senderAs("portal@intercert.example", "Alfa")).toBe('"Alfa" <portal@intercert.example>');
    expect(senderAs("Intercert <portal@intercert.example>", undefined)).toBe("Intercert <portal@intercert.example>");
    // Quebra de linha no nome não vira outro cabeçalho.
    expect(senderAs("a@b.example", "Alfa\r\nBcc: x@y.example")).toBe('"AlfaBcc: x@y.example" <a@b.example>');
  });
});

describe("arquivo mandado por conta própria", () => {
  const own = [{ id: "f_contratos", name: "Contratos" }, { id: "f_socios", name: "Retirada dos sócios", restricted: true }];
  const place = (name: string, folders?: string[]) => {
    const { folder, competence } = loosePlace({ name, clientId: "c1", own, person: { folders }, today: TODAY });
    return `${folder} ${competence}`;
  };

  it("vai para onde o nome disser; na dúvida, Geral, no mês", () => {
    expect(place("Extrato 10-2026.pdf")).toBe("contabil 2026-10");
    expect(place("IMG_2041.jpg")).toBe("outro 2026-12");
    expect(place("Contrato social.pdf")).toBe("societario null");
  });

  it("nunca para uma pasta que a pessoa não vê: sumiria da tela dela", () => {
    expect(place("Extrato 10-2026.pdf", ["pessoal"])).toBe("pessoal 2026-10");
    expect(place("IMG_2041.jpg", ["fiscal", "pessoal"])).toBe("fiscal 2026-12");
    expect(place("Retirada dos sócios.pdf")).toBe("outro 2026-12");
    // Só vê uma pasta que virou reservada ou deixou de existir: Geral, para o escritório achar.
    expect(place("IMG_2041.jpg", ["f_socios", "f_excluida"])).toBe("outro 2026-12");
  });
});

describe("fotos num PDF só", () => {
  const read = (pdf: Uint8Array) => Buffer.from(pdf).toString("latin1");

  it("uma página por foto, em pé ou deitada, com a imagem como ela é", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0x01, 0x02, 0xff, 0xd9]);
    const text = read(photosToPdf([{ jpeg, width: 1000, height: 2000 }, { jpeg, width: 2000, height: 1000 }]));
    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(text).toContain("/Count 2 /Kids [3 0 R 6 0 R]");
    expect([...text.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [m[1], m[2]])).toEqual([["595.28", "841.89"], ["841.89", "595.28"]]);
    expect(text.split(read(jpeg)).length - 1).toBe(2);
  });

  it("o índice aponta para o começo de cada objeto: é o que faz o arquivo abrir em qualquer leitor", () => {
    const text = read(photosToPdf([{ jpeg: new Uint8Array(300).fill(0xe2), width: 640, height: 480 }]));
    const start = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(start, start + 4)).toBe("xref");
    const offsets = [...text.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((offset, i) => expect(text.slice(offset, offset + 7)).toBe(`${i + 1} 0 obj`));
  });
});
