/** AppInter (seção 8.5): marca e endereço, quem usa, o que aparece no app, pedidos de documento e solicitações. */
import { describe, expect, it } from "vitest";
import {
  APP_COLORS,
  CODES_PER_DAY,
  accessState,
  appIconPath,
  appTheme,
  brandVersion,
  checkAppSettings,
  checkPerson,
  codeSlots,
  contactDraft,
  contactReplaced,
  contrast,
  inviteHold,
  inviteMessage,
  isOpenGuide,
  isToPay,
  logoProblem,
  openFolders,
  payDueText,
  paymentState,
  sameAccess,
  samePerson,
  seesFile,
  seesFolder,
  slugFrom,
  slugProblem,
  type AppPerson,
} from "@/domain/partners/client-app";
import {
  ASK_STARTERS,
  askDueText,
  askName,
  askProblem,
  askReminderDue,
  askRuleProblem,
  askShowsOn,
  askState,
  changeAsk,
  payReminderDue,
  planAsks,
  ruleAskId,
  ruleFromStarter,
  type AppAsk,
  type AskRule,
} from "@/domain/partners/client-app-asks";
import { MAX_TICKET_MESSAGES, closeTicket, renewalText, reopenTicket, sortTickets, subjectFrom, ticketPeople, ticketState, withMessage, type AppTicket } from "@/domain/partners/client-app-tickets";
import type { OfficeClient } from "@/domain/partners/office-clients";
import { changeFile, paymentProblem, reservedFolders, type DriveFile } from "@/domain/partners/office-drive";

const base = { organizationId: "o", createdAt: "2026-12-01T12:00:00.000Z", updatedAt: "2026-12-01T12:00:00.000Z" };
const TODAY = "2026-12-10";
const AT = "2026-12-10T12:00:00.000Z";
/** Pastas do escritório: a segunda, só o responsável vê. */
const OWN = [{ id: "f_contratos", name: "Contratos" }, { id: "f_socios", name: "Retirada dos sócios", restricted: true as const }];
const RESERVED = reservedFolders(OWN);

describe("endereço do app", () => {
  it("sai do nome do escritório, sem acento nem terminação de empresa", () => {
    expect(slugFrom("Alfa Contabilidade Ltda")).toBe("alfa-contabilidade");
    expect(slugFrom("Conta & Cia S/A")).toBe("conta-e-cia-s-a");
    expect(slugFrom("  JOSÉ  Araújo — Assessoria Contábil ME ")).toBe("jose-araujo-assessoria-contabil");
    expect(slugFrom("Organização Contábil Irmãos Albuquerque de Vasconcelos")).toBe("organizacao-contabil-irmaos-albuquerque");
    // Curto demais ou reservado: vira um endereço possível.
    expect(slugFrom("JB")).toBe("jb-app");
    expect(slugFrom("Portal")).toBe("portal-app");
    expect(slugFrom("!!!")).toBe("");
  });

  it("recusa o que não vira endereço ou engana o cliente", () => {
    for (const s of ["ab", "a".repeat(41), "Alfa", "alfa_1", "-alfa", "alfa--1", "intercert", "login"]) expect(slugProblem(s), s).not.toBeNull();
    expect(slugProblem("alfa-contabilidade-2")).toBeNull();
  });
});

describe("marca", () => {
  it("qualquer cor vira um app legível: texto sobre a marca, botão e link", () => {
    const steps = ["00", "33", "66", "99", "cc", "ff"];
    const all = [...APP_COLORS, ...steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)))];
    for (const color of all) {
      const t = appTheme(color);
      expect(contrast(t.brand, t.onBrand), `${color} topo`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.action, "#ffffff"), `${color} botão`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.action, t.soft), `${color} link no fundo claro`).toBeGreaterThanOrEqual(3.5);
    }
  });

  it("cor já legível fica como é; cor inválida cai na padrão", () => {
    expect(appTheme("#0B1F3A")).toMatchObject({ brand: "#0b1f3a", action: "#0b1f3a", onBrand: "#ffffff" });
    expect(appTheme("#ffd400")).toMatchObject({ brand: "#ffd400", onBrand: "#000000" });
    expect(appTheme("javascript:alert(1)").brand).toBe("#1f4e8c");
  });

  it("logo: só PNG ou JPG, e pequena", () => {
    expect(logoProblem("data:image/png;base64,iVBORw0KGgo=")).toBeNull();
    for (const v of ["data:image/svg+xml;base64,PHN2Zz4=", "https://exemplo.com/logo.png", 'data:image/png;base64,abc" onload="x', `data:image/png;base64,${"A".repeat(90_000)}`]) expect(logoProblem(v), v.slice(0, 40)).not.toBeNull();
  });

  it("o endereço do ícone muda com a logo; sem ela, com a cor ou as letras", () => {
    const app = { id: "alfa", name: "Alfa Contabilidade", color: "#7c3aed" };
    const same = brandVersion({ ...app, name: "Alfa Consultoria" });
    expect(brandVersion(app)).toBe(same);
    expect(new Set([same, brandVersion({ ...app, color: "#0f766e" }), brandVersion({ ...app, name: "Beta Contabilidade" }), brandVersion({ ...app, logoVersion: "1" })]).size).toBe(4);
    // Com a logo no desenho, a cor não aparece nele.
    expect(brandVersion({ ...app, logoVersion: "1", color: "#0f766e" })).toBe(brandVersion({ ...app, logoVersion: "1" }));
    expect(new URL(appIconPath(app, "192"), "https://x.example").searchParams.get("v")).toBe(same);
  });

  it("confere os ajustes", () => {
    expect(checkAppSettings({ name: "  Alfa   Contabilidade ", slug: "Alfa", color: "#ABCDEF", whatsapp: "(88) 99999-0000" })).toEqual({ data: { name: "Alfa Contabilidade", slug: "alfa", color: "#abcdef", whatsapp: "(88) 99999-0000" } });
    expect(checkAppSettings({ name: "Alfa", slug: "alfa", color: "#abcdef", whatsapp: "99999-0000" })).toEqual({ error: "Informe o WhatsApp com DDD." });
    expect(checkAppSettings({ name: "Alfa", slug: "alfa", color: "azul" })).toEqual({ error: "Escolha a cor da marca." });
  });
});

describe("quem usa o app", () => {
  it("precisa de um celular com DDD ou de um e-mail", () => {
    expect(checkPerson({ name: " Maria  Silva ", phone: "(88) 99999-0000", email: " Maria@Padaria.com " }, [])).toEqual({ data: { name: "Maria Silva", phone: "(88) 99999-0000", email: "maria@padaria.com", folders: undefined } });
    expect(checkPerson({ name: "Maria" }, [])).toEqual({ error: "Informe o celular ou o e-mail." });
    expect(checkPerson({ name: "Maria", phone: "99999-0000" }, [])).toEqual({ error: "Informe o celular com DDD." });
    expect(checkPerson({ name: "Maria", email: "maria@" }, [])).toEqual({ error: "E-mail inválido." });
    expect(checkPerson({ name: "Maria", email: "m@x.com", folders: [] }, [])).toHaveProperty("error");
  });

  it("a pasta reservada só entra no acesso quando alguém a escolhe: “todas as pastas” não a inclui", () => {
    const pick = (folders: string[] | null, reserved?: boolean, own = OWN) => {
      const r = checkPerson({ name: "Maria", email: "m@x.com", folders, reserved }, own);
      return "data" in r ? [r.data.folders, r.data.reserved] : r.error;
    };
    expect(pick(null)).toEqual([undefined, undefined]);
    expect(pick(null, true)).toEqual([undefined, true]);
    expect(pick(["fiscal", "f_socios"])).toEqual([["fiscal", "f_socios"], true]);
    // Numa lista, quem diz é a pasta: a marca sozinha não abre nada.
    expect(pick(["fiscal"], true)).toEqual([["fiscal"], undefined]);
    // Para quem não é responsável, a reservada não está entre as pastas do escritório.
    expect(pick(["f_socios"], undefined, OWN.slice(0, 1))).toBe("Pasta não encontrada. Recarregue a página.");
  });

  it("a pasta que ficou reservada depois some para quem a via, e espera na lista", () => {
    const listed = { folders: ["fiscal", "f_socios"] };
    const sees = (p: Parameters<typeof seesFolder>[0]) => ["fiscal", "pessoal", "f_socios"].filter((f) => seesFolder(p, f, RESERVED));
    expect(sees({})).toEqual(["fiscal", "pessoal"]);
    expect(sees({ reserved: true })).toEqual(["fiscal", "pessoal", "f_socios"]);
    expect(sees(listed)).toEqual(["fiscal"]);
    expect(sees({ ...listed, reserved: true })).toEqual(["fiscal", "f_socios"]);
    expect([openFolders({}, RESERVED), openFolders(listed, RESERVED), openFolders({ ...listed, reserved: true }, RESERVED)]).toEqual([undefined, ["fiscal"], ["fiscal", "f_socios"]]);
    // Reaberta a pasta, a pessoa volta a vê-la.
    expect(seesFolder(listed, "f_socios", new Set())).toBe(true);
  });

  it("reconhece quem já tem acesso pelo e-mail ou pelo celular, com ou sem o 9", () => {
    expect(samePerson({ phone: "(88) 99811-2040" }, { phone: "5588 9811-2040" })).toBe(true);
    expect(samePerson({ email: "a@x.com", phone: "88999990000" }, { email: "b@x.com", phone: "88999990000" })).toBe(false);
    expect(samePerson({ email: "a@x.com" }, { phone: "88999990000" })).toBe(false);
  });

  it("trocar ou tirar o contato conta como troca; acrescentar o que faltava ou escrever de outro jeito, não", () => {
    const before = { email: "a@x.com", phone: "(88) 99811-2040" };
    for (const after of [{ ...before, email: "b@x.com" }, { ...before, phone: "88 97777-0000" }, { phone: before.phone }, { email: before.email }]) expect(contactReplaced(before, after), JSON.stringify(after)).toBe(true);
    expect(contactReplaced(before, { ...before, phone: "+55 88 9811-2040" })).toBe(false);
    expect(contactReplaced({ email: "a@x.com" }, before)).toBe(false);
  });

  it("com um contato que já existe, só é o mesmo acesso se o primeiro nome e as pastas são os mesmos", () => {
    const joao = { name: "João Prado", folders: ["pessoal", "fiscal"] };
    expect(sameAccess(joao, { name: "joao p.", folders: ["fiscal", "pessoal"] })).toBe("sim");
    expect(sameAccess(joao, { name: "Maria", folders: joao.folders })).toBe("nome");
    expect(sameAccess(joao, { name: "João", folders: undefined })).toBe("pastas");
    expect(sameAccess({ name: "João" }, { name: "João", reserved: true })).toBe("pastas");
  });

  it("no convite de vários, fica de fora quem não tem contato, quem teve o acesso encerrado e quem é assunto do responsável", () => {
    const [maria, joao] = [{ name: "Maria", email: "maria@x.com" }, { name: "João", phone: "88 99811-2040", reserved: true as const }];
    expect(inviteHold({}, { active: [], ended: [] }, true)).toEqual({ reason: "sem_contato" });
    expect(inviteHold({ email: "novo@x.com" }, { active: [joao], ended: [maria] }, false)).toBeNull();
    expect(inviteHold(maria, { active: [], ended: [maria] }, true)).toEqual({ reason: "encerrado", name: "Maria" });
    // Voltou por outro acesso: o encerrado é história.
    expect(inviteHold(maria, { active: [maria], ended: [maria] }, false)).toBeNull();
    expect(inviteHold(joao, { active: [joao], ended: [] }, false)).toEqual({ reason: "responsavel", name: "João" });
    expect(inviteHold(joao, { active: [joao], ended: [] }, true)).toBeNull();
  });

  it("situação do acesso", () => {
    const invite = { hash: "h", at: AT, byName: "Ana", expiresAt: "2026-12-17T12:00:00.000Z" };
    expect(accessState({ status: "ativo" }, AT)).toBe("sem_convite");
    expect(accessState({ status: "ativo", invite }, AT)).toBe("convidado");
    expect(accessState({ status: "ativo", invite }, "2026-12-18T00:00:00.000Z")).toBe("convite_vencido");
    expect(accessState({ status: "ativo", invite, firstAccessAt: AT }, AT)).toBe("usa");
    expect(accessState({ status: "encerrado", firstAccessAt: AT }, AT)).toBe("encerrado");
  });

  it("código no e-mail: um por minuto, cinco por hora, dez por dia", () => {
    const now = Date.parse(AT);
    const ago = (s: number) => new Date(now - s * 1000).toISOString();
    expect(codeSlots([], now)).toEqual([]);
    expect(codeSlots([ago(20)], now)).toBeNull();
    expect(codeSlots([ago(61)], now)).toEqual([ago(61)]);
    expect(codeSlots([ago(100), ago(200), ago(300), ago(400), ago(500)], now)).toBeNull();
    // O envio de mais de uma hora atrás não conta mais na hora; continua contando no dia.
    expect(codeSlots([ago(3700), ago(100), ago(200), ago(300), ago(400)], now)).toHaveLength(5);
    const spread = Array.from({ length: CODES_PER_DAY }, (_, i) => ago((i + 1) * 7200));
    expect(codeSlots(spread, now)).toBeNull();
    expect(codeSlots([...spread.slice(1), ago(86_500)], now)).toHaveLength(CODES_PER_DAY - 1);
  });

  it("primeiro convite sai do contato do cadastro; telefone sem DDD não serve", () => {
    expect(contactDraft({ tradeName: "Padaria Central", contactName: "Maria", phone: "(88) 99999-0000", email: "M@X.com" })).toEqual({ name: "Maria", phone: "(88) 99999-0000", email: "m@x.com" });
    expect(contactDraft({ tradeName: "Padaria Central", phone: "3511-0000", email: "sem arroba" })).toEqual({ name: "Padaria Central", phone: undefined, email: undefined });
  });

  it("convite com o primeiro nome e o endereço inteiro", () => {
    const text = inviteMessage({ appName: "Alfa Contabilidade", personName: "Maria Silva", url: "https://x.example/app/alfa/convite/T" });
    expect(text).toMatch(/^Olá, Maria! Aqui é da Alfa Contabilidade\./);
    expect(text).toContain("\nhttps://x.example/app/alfa/convite/T\n");
  });
});

describe("o que aparece no app", () => {
  const file: DriveFile = { ...base, id: "f1", officeId: "of", clientId: "c1", folder: "fiscal", competence: "2026-11", name: "DAS 11-2026.pdf", terms: [], mimeType: "application/pdf", size: 10, sha256: "sha256:x", storage: "banco", chunkSize: 10, chunkCount: 1, parts: ["x"], status: "ativo", uploadedById: "pu_1", uploadedByName: "Bruno", sentMonth: "2026-12", log: [] };
  const ctx = { at: AT, today: TODAY, byName: "Ana", folders: [], clientName: () => "Padaria" };
  const change = (f: DriveFile, c: Parameters<typeof changeFile>[1]) => {
    const r = changeFile(f, c, ctx);
    if ("error" in r) throw new Error(r.error);
    return r.file;
  };

  it("só entra quando alguém manda, e só para as pessoas da empresa que veem a pasta", () => {
    const clients = new Set(["c1"]);
    const sees = (p: Parameters<typeof seesFile>[0], ids: ReadonlySet<string>, f: DriveFile) => seesFile(p, ids, f, RESERVED);
    expect(sees({}, clients, file)).toBe(false);
    const sent = change(file, { kind: "publicar", dueDate: "2026-12-20", amount: 40.42 });
    expect(sent).toMatchObject({ inApp: true, app: { at: AT, byName: "Ana", dueDate: "2026-12-20", amount: 40.42 } });
    expect(sent.log.at(-1)?.text).toBe("Pôs no app do cliente");
    expect(sees({}, clients, sent)).toBe(true);
    expect(sees({}, new Set(["c2"]), sent)).toBe(false);
    expect(sees({ folders: ["pessoal"] }, clients, sent)).toBe(false);
    expect(sees({ folders: ["fiscal"] }, clients, sent)).toBe(true);
    expect(sees({}, clients, { ...sent, status: "lixeira" })).toBe(false);
    expect(sees({}, clients, { ...sent, folder: "f_socios" })).toBe(false);
    expect(sees({ reserved: true }, clients, { ...sent, folder: "f_socios" })).toBe(true);
  });

  it("mandar de novo não muda nada; corrigir a guia preserva o que o cliente já fez", () => {
    const sent = change(file, { kind: "publicar", dueDate: "2026-12-20" });
    expect(change(sent, { kind: "publicar", dueDate: "2026-12-20" })).toBe(sent);
    const seen = { ...sent, app: { ...sent.app!, seenAt: AT, seenByName: "Maria" } };
    expect(change(seen, { kind: "publicar", dueDate: "2026-12-21", amount: 10 }).app).toMatchObject({ dueDate: "2026-12-21", amount: 10, seenByName: "Maria" });
  });

  it("mudar de cliente tira do app; mudar de pasta, não; na lixeira some e volta como estava", () => {
    const sent = change(file, { kind: "publicar" });
    const other = change(sent, { kind: "mover", clientId: "c2" });
    expect(other).toMatchObject({ clientId: "c2", inApp: undefined, app: undefined });
    expect(other.log.at(-1)?.text).toMatch(/tirou do app do cliente$/);
    expect(change(sent, { kind: "mover", folder: "pessoal" }).inApp).toBe(true);
    expect(change(change(sent, { kind: "excluir" }), { kind: "restaurar" }).inApp).toBe(true);
    expect(change(sent, { kind: "despublicar" })).toMatchObject({ inApp: undefined, app: undefined });
    expect(change(file, { kind: "despublicar" })).toBe(file);
  });

  it("o que o cliente mandou na empresa errada passa a ser do escritório ao mudar de cliente", () => {
    const received: DriveFile = { ...file, fromClient: true, inApp: true, app: { at: AT, byName: "Maria" } };
    expect(change(received, { kind: "mover", folder: "pessoal" })).toMatchObject({ fromClient: true, inApp: true });
    const moved = change(received, { kind: "mover", clientId: "c2" });
    expect(moved).toMatchObject({ clientId: "c2", fromClient: undefined, inApp: undefined, uploadedByName: "Bruno" });
    expect(change(moved, { kind: "publicar" })).toMatchObject({ inApp: true, fromClient: undefined, app: { byName: "Ana" } });
  });

  it("ao mudar de cliente, nada do anterior vai junto, mesmo que o arquivo já estivesse fora do app", () => {
    const received: DriveFile = { ...file, fromClient: true, askId: "p1", ticketIds: ["t1"], inApp: true, app: { at: AT, byName: "Maria" } };
    const out = change(received, { kind: "despublicar" });
    expect(out).toMatchObject({ fromClient: true, askId: "p1", ticketIds: ["t1"] });
    const moved = change(out, { kind: "mover", clientId: "c2" });
    expect(moved).toMatchObject({ fromClient: undefined, askId: undefined, ticketIds: undefined });
    expect(moved.log.at(-1)?.text).not.toContain("tirou do app");
    // No mesmo cliente, a história do arquivo continua.
    expect(change(out, { kind: "mover", folder: "pessoal" })).toMatchObject({ fromClient: true, askId: "p1", ticketIds: ["t1"] });
  });

  it("arquivo do escritório e guia com dado errado não vão", () => {
    expect(changeFile({ ...file, clientId: null }, { kind: "publicar" }, ctx)).toHaveProperty("error");
    expect(paymentProblem({ dueDate: "2026-02-30" })).toBe("Vencimento inválido.");
    expect(paymentProblem({ dueDate: "2026-12-20", amount: -1 })).toBe("Valor inválido.");
    expect(paymentProblem({ amount: 10 })).toBe("Informe o vencimento da guia.");
    expect(paymentProblem({ dueDate: "2026-12-20", payCode: "123" })).toMatch(/não confere/);
    expect(paymentProblem({ dueDate: "2026-12-20", payCode: "848900000002404201622015806051904292586034111220" })).toBeNull();
  });

  it("situação da guia", () => {
    expect(paymentState({}, TODAY)).toBeNull();
    expect(paymentState({ dueDate: TODAY }, TODAY)).toBe("hoje");
    expect(paymentState({ dueDate: "2026-12-09" }, TODAY)).toBe("vencida");
    expect(paymentState({ dueDate: "2026-12-09", paidAt: AT }, TODAY)).toBe("paga");
    expect([payDueText("2026-12-10", TODAY), payDueText("2026-12-11", TODAY), payDueText("2026-12-20", TODAY), payDueText("2026-12-09", TODAY), payDueText("2026-12-01", TODAY), payDueText("2027-09-30", TODAY)]).toEqual(["Vence hoje", "Vence amanhã", "Vence em 20/12", "Venceu ontem", "Venceu em 01/12", "Vence em 30/09/2027"]);
    expect(isToPay({ at: AT, byName: "", dueDate: "2026-11-20" }, TODAY)).toBe(true);
    expect(isToPay({ at: AT, byName: "", dueDate: "2026-10-01" }, TODAY)).toBe(false);
    // Só dá para trocar por outra a guia do escritório que segue no app sem pagar, por mais velha que seja.
    const app = { at: AT, byName: "Ana", dueDate: "2026-10-01" };
    const guide: Parameters<typeof isOpenGuide>[0] = { status: "ativo", inApp: true, app };
    const others: Partial<typeof guide>[] = [{ app: { ...app, paidAt: AT } }, { app: { ...app, dueDate: undefined } }, { inApp: undefined }, { status: "lixeira" }, { fromClient: true }];
    expect(isOpenGuide(guide)).toBe(true);
    for (const other of others) expect(isOpenGuide({ ...guide, ...other })).toBe(false);
  });
});

const ask = (patch: Partial<AppAsk> = {}): AppAsk => ({ ...base, id: "a1", officeId: "of", clientId: "c1", title: "Extrato bancário", folder: "contabil", competence: "2026-11", dueDate: "2026-12-07", month: "2026-12", status: "aberto", fileIds: [], log: [], ...patch });

describe("pedido de documento", () => {
  const ctx = { at: AT, today: TODAY, byName: "Maria" };
  const change = (a: AppAsk, c: Parameters<typeof changeAsk>[1]) => {
    const r = changeAsk(a, c, ctx);
    if ("error" in r) throw new Error(r.error);
    return r.ask;
  };

  it("fica recebido no primeiro arquivo; os seguintes só entram na lista", () => {
    const one = change(ask(), { kind: "receber", fileIds: ["f1"] });
    expect(one).toMatchObject({ status: "recebido", fileIds: ["f1"], closedOn: TODAY, closedByName: "Maria" });
    const two = changeAsk(one, { kind: "receber", fileIds: ["f1", "f2", "f3"] }, { ...ctx, at: "2026-12-11T00:00:00.000Z", today: "2026-12-11" });
    expect("ask" in two && two.ask).toMatchObject({ fileIds: ["f1", "f2", "f3"], closedOn: TODAY });
    expect("ask" in two && two.ask.log).toHaveLength(1);
    expect(change(one, { kind: "receber", fileIds: ["f1"] })).toBe(one);
  });

  it("o que chegou pelo WhatsApp pode ser marcado como recebido, e reaberto se foi engano", () => {
    const outside = change(ask(), { kind: "receber_fora" });
    expect(outside).toMatchObject({ status: "recebido", reason: "Recebido por fora do app", closedOn: TODAY });
    expect(change(outside, { kind: "reabrir" })).toMatchObject({ status: "aberto", reason: undefined, closedOn: undefined });
    // Com arquivo do cliente, o caminho é devolver dizendo o que faltou.
    expect(changeAsk(change(ask(), { kind: "receber", fileIds: ["f1"] }), { kind: "reabrir" }, ctx)).toHaveProperty("error");
  });

  it("devolvido volta a pedir, com o motivo, até chegar outro arquivo", () => {
    const back = change(change(ask(), { kind: "receber", fileIds: ["f1"] }), { kind: "devolver", reason: "Falta a conta do banco X" });
    expect(back).toMatchObject({ status: "aberto", returned: { reason: "Falta a conta do banco X", byName: "Maria" }, closedAt: undefined, fileIds: ["f1"] });
    expect(askState(back, TODAY)).toBe("devolvido");
    expect(change(back, { kind: "receber", fileIds: ["f2"] })).toMatchObject({ status: "recebido", returned: undefined, fileIds: ["f1", "f2"] });
    expect(changeAsk(ask(), { kind: "devolver", reason: "faltou" }, ctx)).toHaveProperty("error");
    expect(changeAsk(back, { kind: "devolver", reason: " " }, ctx)).toHaveProperty("error");
  });

  it("“não tenho” fecha com o motivo do cliente; o escritório reabre ou devolve", () => {
    const none = change(ask(), { kind: "nao_tenho", reason: " Sem movimento " });
    expect(none).toMatchObject({ status: "dispensado", reason: "Sem movimento", closedByClient: true });
    expect(change(none, { kind: "reabrir" })).toMatchObject({ status: "aberto", reason: undefined, closedByClient: undefined });
    expect(change(none, { kind: "receber", fileIds: ["f1"] })).toMatchObject({ status: "recebido", reason: undefined, closedByClient: undefined });
    expect(changeAsk(none, { kind: "dispensar" }, ctx)).toHaveProperty("error");
  });

  it("a mesma resposta mandada de novo não se repete; outra é acrescentada", () => {
    const one = change(ask(), { kind: "escrever", text: " Vendi R$ 5.000 " });
    expect(one).toMatchObject({ status: "recebido", answer: "Vendi R$ 5.000" });
    expect(change(one, { kind: "escrever", text: "Vendi R$ 5.000" })).toBe(one);
    const two = change(one, { kind: "escrever", text: "Faltou a loja 2: R$ 900" });
    expect(two.answer).toBe("Vendi R$ 5.000\n\nFaltou a loja 2: R$ 900");
    expect(change(two, { kind: "escrever", text: "Faltou a loja 2: R$ 900" })).toBe(two);
    // Devolvido, a mesma resposta vale: é o que o cliente tem a dizer.
    const back = change(one, { kind: "devolver", reason: "Confirme o valor" });
    expect(change(back, { kind: "escrever", text: "Vendi R$ 5.000" })).toMatchObject({ status: "recebido", returned: undefined });
  });

  it("prazo e textos", () => {
    expect(["2026-12-10", "2026-12-11", "2026-12-15", "2026-12-07"].map((d) => askDueText(d, TODAY))).toEqual(["Para hoje", "Para amanhã", "Até 15/12", "Atrasado desde 07/12"]);
    expect(askState(ask(), TODAY)).toBe("atrasado");
    expect(askName(ask())).toBe("Extrato bancário de 11/2026");
    expect(askName(ask({ competence: null }))).toBe("Extrato bancário");
    expect(askProblem({ title: "Extrato", dueDate: "2026-12-09" }, TODAY)).toMatch(/passado/);
    expect(change(ask(), { kind: "alterar", title: "Extrato bancário", dueDate: "2026-12-15" })).toMatchObject({ dueDate: "2026-12-15", edited: true });
  });
});

const client = (id: string, patch: Partial<OfficeClient> = {}): OfficeClient => ({ ...base, id, officeId: "of", document: id, tradeName: id, status: "ativo", source: "manual", taxRegime: "simples", ...patch });
const rule = (patch: Partial<AskRule> = {}): AskRule => ({ ...base, id: "r1", officeId: "of", title: "Extrato bancário", folder: "contabil", recurrence: "mensal", due: { kind: "dia", day: 5, adjust: "postergar", monthsAfter: 1 }, audience: { mode: "filtro", regimes: [], tags: [], clientIds: [] }, active: true, ...patch });

describe("pedidos que se repetem", () => {
  const plan = (today: string, rules: AskRule[], clients: OfficeClient[], asks: AppAsk[] = [], people: Pick<AppPerson, "clientIds" | "folders" | "reserved">[] = [{ clientIds: ["c1", "c2"] }]) => planAsks({ today, at: AT, officeId: "of", rules, clients, people, reserved: RESERVED, asks });
  const created = (today: string, rules: AskRule[], clients: OfficeClient[], asks: AppAsk[] = []) => plan(today, rules, clients, asks).create.map((a) => `${a.clientId} ${a.competence} ${a.dueDate}`);
  const asDoc = (a: ReturnType<typeof planAsks>["create"][number]): AppAsk => ({ ...base, ...a });

  it("aparece quando o mês pedido acaba, e não antes", () => {
    // Novembro só fecha no dia 30: o extrato dele é pedido em 1º de dezembro, para o dia 7 (5 e 6 são fim de semana).
    expect(created("2026-11-30", [rule()], [client("c1")])).toEqual([]);
    expect(created("2026-12-01", [rule()], [client("c1"), client("c2")])).toEqual(["c1 2026-11 2026-12-07", "c2 2026-11 2026-12-07"]);
    expect(askShowsOn({ competence: "2026-12", dueDate: "2026-12-24" }, "mensal")).toBe("2026-12-14");
    expect(askShowsOn({ competence: "2026", dueDate: "2027-03-31" }, "anual")).toBe("2027-02-14");
    expect(askShowsOn({ competence: "2026-T4", dueDate: "2027-01-08" }, "trimestral")).toBe("2027-01-01");
  });

  it("não repete, não pede o que já venceu e não pede de cliente inativo", () => {
    const first = plan("2026-12-01", [rule()], [client("c1")]);
    expect(first.create[0].id).toBe(ruleAskId("r1", "c1", "2026-11"));
    expect(plan("2026-12-02", [rule()], [client("c1")], first.create.map(asDoc))).toEqual({ create: [], update: [], remove: [] });
    // Regra criada no dia 8: o pedido de novembro venceria no passado.
    expect(created("2026-12-08", [rule()], [client("c1")])).toEqual([]);
    expect(created("2026-12-01", [rule()], [client("c1", { status: "inativo" })])).toEqual([]);
  });

  it("mudar a regra ajusta o pedido que ninguém respondeu; o respondido, o devolvido e o mudado à mão ficam", () => {
    const [a] = plan("2026-12-01", [rule()], [client("c1")]).create.map(asDoc);
    const later = rule({ due: { kind: "dia", day: 10, adjust: "postergar", monthsAfter: 1 }, note: "PDF ou OFX" });
    expect(plan("2026-12-02", [later], [client("c1")], [a]).update).toMatchObject([{ id: a.id, dueDate: "2026-12-10", note: "PDF ou OFX" }]);
    for (const touched of [{ status: "recebido" as const, fileIds: ["f"] }, { returned: { at: AT, byName: "", reason: "x" } }, { edited: true }]) expect(plan("2026-12-02", [later], [client("c1")], [{ ...a, ...touched }])).toEqual({ create: [], update: [], remove: [] });
  });

  it("pausar, tirar o cliente ou inativá-lo retira o pedido em aberto; o vencido fica para alguém decidir", () => {
    const [a] = plan("2026-12-01", [rule()], [client("c1")]).create.map(asDoc);
    expect(plan("2026-12-02", [rule({ active: false })], [client("c1")], [a]).remove).toEqual([a.id]);
    expect(plan("2026-12-02", [rule()], [client("c1", { status: "inativo" })], [a]).remove).toEqual([a.id]);
    expect(plan("2026-12-02", [rule({ audience: { mode: "clientes", regimes: [], tags: [], clientIds: ["c2"] } })], [client("c1"), client("c2")], [a])).toMatchObject({ remove: [a.id], create: [{ clientId: "c2" }] });
    expect(plan("2026-12-20", [rule({ active: false })], [client("c1")], [a]).remove).toEqual([]);
  });

  it("só pede a cliente com alguém no app que veja a pasta; quem perde o acesso deixa de ser cobrado", () => {
    const rh = { clientIds: ["c1"], folders: ["pessoal"] };
    expect(plan("2026-12-01", [rule()], [client("c1"), client("c2")], [], [{ clientIds: ["c2"] }]).create.map((a) => a.clientId)).toEqual(["c2"]);
    expect(plan("2026-12-01", [rule()], [client("c1")], [], [rh]).create).toEqual([]);
    const [a] = plan("2026-12-01", [rule()], [client("c1")]).create.map(asDoc);
    expect(plan("2026-12-02", [rule()], [client("c1")], [a], []).remove).toEqual([a.id]);
    // De pasta reservada, só a quem o responsável liberou.
    const socios = rule({ folder: "f_socios" });
    expect(created("2026-12-01", [socios], [client("c1")])).toEqual([]);
    expect(plan("2026-12-01", [socios], [client("c1")], [], [{ clientIds: ["c1"], reserved: true }]).create).toHaveLength(1);
  });

  it("as sugestões prontas são regras válidas e pedem a quem interessa", () => {
    for (const s of ASK_STARTERS) expect(askRuleProblem(ruleFromStarter(s)), s.key).toBeNull();
    const folha = rule(ruleFromStarter(ASK_STARTERS.find((s) => s.key === "folha")!));
    expect(created("2026-12-15", [folha], [client("c1"), client("c2", { tags: ["tem folha"] })])).toEqual(["c2 2026-12 2026-12-24"]);
    expect(askRuleProblem({ ...rule(), audience: { mode: "escritorio", regimes: [], tags: [], clientIds: [] } })).not.toBeNull();
    expect(askRuleProblem({ ...rule(), title: "x" })).not.toBeNull();
  });
});

describe("lembretes", () => {
  it("pedido: dois dias antes, no dia e depois cada vez mais espaçado; o dia perdido pela varredura não se perde", () => {
    const days = Array.from({ length: 20 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
    const daily = days.filter((d, i) => i > 0 && askReminderDue("2026-12-07", days[i - 1], d));
    expect(daily).toEqual(["2026-12-05", "2026-12-07", "2026-12-09", "2026-12-12", "2026-12-17"]);
    expect(askReminderDue("2026-12-07", "2026-12-04", "2026-12-06")).toBe(true);
    expect(askReminderDue("2026-12-07", "2026-12-05", "2026-12-06")).toBe(false);
  });
  it("guia: um dia útil antes e no dia", () => {
    // 21/12/2026 é segunda: o lembrete anterior sai na sexta.
    expect(payReminderDue("2026-12-21", "2026-12-17", "2026-12-18")).toBe(true);
    expect(payReminderDue("2026-12-21", "2026-12-18", "2026-12-21")).toBe(true);
    expect(payReminderDue("2026-12-21", "2026-12-21", "2026-12-22")).toBe(false);
    expect(payReminderDue("2026-12-21", "2026-12-10", "2026-12-11")).toBe(false);
  });
});

describe("solicitações", () => {
  const ticket = (patch: Partial<AppTicket> = {}): AppTicket => ({ ...base, id: "t1", officeId: "of", clientId: "c1", kind: "guia", department: "fiscal", subject: "DAS de novembro", status: "aberta", waiting: "escritorio", personId: "ap_1", openedByName: "Maria", messages: [], unread: { cliente: false, escritorio: true }, lastMessageAt: AT, ...patch });
  const say = (side: "cliente" | "escritorio", text: string, at = AT) => ({ id: `m${at}`, at, side, byId: "x", byName: side === "cliente" ? "Maria" : "Ana", text });

  it("cada mensagem passa a vez e fica por ler do outro lado", () => {
    const r = withMessage(ticket(), say("escritorio", " Segue a guia "));
    expect("ticket" in r && r.ticket).toMatchObject({ waiting: "cliente", unread: { cliente: true, escritorio: false }, messages: [{ text: "Segue a guia" }] });
    const back = withMessage("ticket" in r ? r.ticket : ticket(), say("cliente", "Obrigada!"));
    expect("ticket" in back && back.ticket).toMatchObject({ waiting: "escritorio", unread: { cliente: false, escritorio: true } });
  });

  it("responder concluindo, concluir sem escrever e reabrir respondendo", () => {
    const done = withMessage(ticket(), say("escritorio", "Guia no app."), true);
    expect("ticket" in done && done.ticket).toMatchObject({ status: "concluida", closedByName: "Ana", unread: { cliente: true } });
    const again = withMessage("ticket" in done ? done.ticket : ticket(), say("cliente", "Veio com o valor errado"));
    expect("ticket" in again && again.ticket).toMatchObject({ status: "aberta", waiting: "escritorio", closedAt: undefined });
    const closed = closeTicket(ticket(), "escritorio", "Ana", AT);
    expect("ticket" in closed && closed.ticket).toMatchObject({ status: "concluida", unread: { cliente: true, escritorio: false } });
    expect(closeTicket({ ...ticket(), status: "concluida" }, "cliente", "Maria", AT)).toHaveProperty("error");
    expect(reopenTicket({ ...ticket(), status: "concluida" }, "cliente")).toMatchObject({ ticket: { status: "aberta", unread: { escritorio: true } } });
  });

  it("mensagem vazia, longa demais ou conversa cheia são recusadas", () => {
    expect(withMessage(ticket(), say("cliente", "  "))).toHaveProperty("error");
    expect(withMessage(ticket(), say("cliente", "x".repeat(2001)))).toHaveProperty("error");
    expect(withMessage(ticket(), { ...say("cliente", ""), files: [{ id: "f", name: "a.pdf" }] })).toHaveProperty("ticket");
    expect(withMessage(ticket({ messages: Array.from({ length: MAX_TICKET_MESSAGES }, () => say("cliente", "a")) }), say("cliente", "b"))).toHaveProperty("error");
  });

  it("assunto sai do que a pessoa escreveu", () => {
    expect(subjectFrom("guia", "Preciso do DAS de novembro atualizado. Quero pagar na sexta.")).toBe("Preciso do DAS de novembro atualizado");
    expect(subjectFrom("guia", "Bom dia.\nQuero a guia")).toBe("Bom dia.");
    expect(subjectFrom("certidao", "?")).toBe("Certidão");
    const long = subjectFrom("duvida", "palavra ".repeat(40));
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith("palavra…")).toBe(true);
  });

  it("pedir a guia atualizada já vem escrito, com o próximo dia útil", () => {
    const text = renewalText("DAS 11.2026", "2026-12-21", "2026-12-23");
    expect(text).toBe("Guia atualizada: DAS 11.2026. Venceu em 21/12 e quero pagar em 24/12.");
    expect(subjectFrom("guia", text)).toBe("Guia atualizada: DAS 11.2026");
    // Sexta: o próximo dia em que dá para pagar é a segunda.
    expect(renewalText("DAS", "2026-12-17", "2026-12-18")).toContain("quero pagar em 21/12.");
  });

  it("quem acompanha: quem abriu; aberta pelo escritório, quem segue o departamento", () => {
    const [maria, rh, outra] = [{ id: "ap_1", clientIds: ["c1"] }, { id: "ap_2", clientIds: ["c1"], folders: ["pessoal"] }, { id: "ap_3", clientIds: ["c2"] }];
    const who = (patch: Partial<AppTicket>) => ticketPeople([maria, rh, outra], ticket(patch)).map((p) => p.id);
    expect(who({ personId: "ap_2" })).toEqual(["ap_2"]);
    expect(who({ personId: undefined })).toEqual(["ap_1"]);
    expect(who({ personId: undefined, department: "pessoal" })).toEqual(["ap_1", "ap_2"]);
    // Quem abriu perdeu o acesso: a resposta vai a quem vê o assunto.
    expect(who({ personId: "ap_saiu" })).toEqual(["ap_1"]);
  });

  it("quem espera há mais tempo vem primeiro", () => {
    const rows = [ticket({ id: "nova", lastMessageAt: "2026-12-09" }), ticket({ id: "feita", status: "concluida" }), ticket({ id: "velha", lastMessageAt: "2026-12-01" }), ticket({ id: "cliente", waiting: "cliente" })];
    expect(sortTickets(rows, "escritorio").map((t) => t.id)).toEqual(["velha", "nova", "cliente", "feita"]);
    expect(rows.map(ticketState)).toEqual(["escritorio", "concluida", "escritorio", "cliente"]);
  });
});
