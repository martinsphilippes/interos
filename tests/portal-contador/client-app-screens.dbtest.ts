/**
 * AppInter no banco (seção 8.5), pelas portas de entrada: as rotas de arquivo, as ações e as leituras do app do cliente,
 * e as telas e ações do escritório. O cliente só alcança o que é das empresas dele e das pastas que vê; o que ele manda
 * cai no lugar certo e responde o pedido; na prévia nada é gravado; cada papel do escritório faz só o que lhe cabe.
 */
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
const background: Promise<unknown>[] = [];
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void (value ? jar.set(name, value) : jar.delete(name)),
  })),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (run: () => Promise<unknown>) => void background.push(run()) }));

import { DELETE, GET, POST as FINISH, PUT } from "@/app/(cliente)/app/[office]/arquivos/[id]/route";
import { POST as START } from "@/app/(cliente)/app/[office]/arquivos/route";
import AppScreen from "@/app/(contador)/portal-contador/app/page";
import { batchSet, getById, list, update } from "@/server/db";
import { COLLECTIONS } from "@/domain/types";
import { APP_FILES_PER_DAY, APP_FILE_MAX_BYTES, type AppPerson } from "@/domain/partners/client-app";
import type { AppAsk } from "@/domain/partners/client-app-asks";
import type { DriveFile } from "@/domain/partners/office-drive";
import type { PartnerNotice, PartnerOffice, PartnerRole } from "@/domain/partners/types";
import * as office from "@/server/accountant-portal/client-app-actions";
import { getAppHome, getAppSummary, listAccess } from "@/server/accountant-portal/client-app";
import { getAskRow, getAskRules, listAsks } from "@/server/accountant-portal/client-app-asks";
import { listAppDocs } from "@/server/accountant-portal/client-app-docs";
import { getOfficeTicket, listOfficeTickets } from "@/server/accountant-portal/client-app-tickets";
import { setOfficeClientStatusAction } from "@/server/accountant-portal/office-client-actions";
import { APP_PREVIEW_COOKIE } from "@/server/auth/app-session-token";
import { createAppPreview, createAppSession, getAppContext, type AppContext } from "@/server/auth/app-session";
import { PARTNER_SESSION_COOKIE, encodePartnerSession } from "@/server/auth/partner-session-token";
import * as app from "@/server/client-app/actions";
import { getAsk, getDocument, getHome, getTicket, lastSent, listDocuments, listTickets, openAsks } from "@/server/client-app/data";
import { grantAccess, setPersonActive } from "@/server/partners/client-app";
import { changeAsks, createAsks, saveAskRule } from "@/server/partners/client-app-asks";
import { publishFiles } from "@/server/partners/client-app-files";
import { openTicket, replyTicket } from "@/server/partners/client-app-tickets";
import { setOfficeClientStatus } from "@/server/partners/office-clients";
import { FULL, NOW, TEAM, days, driveFile, fakeOutside, fileOf, member, minutes, outside, ownFolders, removeWorlds, restoreOutside, sentTo, tokenOf, world, type World } from "./client-app-world";

beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
beforeEach(() => {
  jar.clear();
  background.length = 0;
  vi.setSystemTime(NOW);
  fakeOutside();
});
afterEach(restoreOutside);
afterAll(async () => {
  vi.useRealTimers();
  await removeWorlds();
});

/** Espera o que ficou para depois da resposta. */
const settle = async () => {
  while (background.length) await background.shift();
};
/** Entra no app como esta pessoa e devolve o que o servidor sabe dela. */
async function enter(w: World, person: AppPerson): Promise<AppContext> {
  await createAppSession(w.slug, w.id, person.id);
  return (await getAppContext(w.slug))!;
}
async function preview(w: World, clientId: string, by: string, personId?: string): Promise<AppContext> {
  await createAppPreview({ slug: w.slug, officeId: w.id, clientId, personId, by });
  return (await getAppContext(w.slug))!;
}
/** Arquivo já no app do cliente. */
async function published(w: World, data: Partial<DriveFile>, info: { dueDate?: string; amount?: number } = {}, now = NOW): Promise<string> {
  const id = await driveFile(w, data);
  await publishFiles(w.id, [{ id, ...info }], w.ana, FULL, now);
  return id;
}
const ask = async (w: World, data: Partial<Parameters<typeof createAsks>[1]> = {}, now = NOW) =>
  (await createAsks(w.id, { title: "Extrato bancário", folder: "contabil", competence: "2026-11", dueDate: "2026-12-15", clientIds: [w.padaria], ...data }, w.ana, FULL, now))[0];
const askOf = async (id: string) => (await getById<AppAsk>(COLLECTIONS.partnerAppAsks, id))!;
const noticesOf = (w: World) => list<PartnerNotice>(COLLECTIONS.partnerNotices, { where: [["officeId", "==", w.id]] });

// ---------------------------------------------------------------------------
// Rotas de arquivo
// ---------------------------------------------------------------------------

const base = "https://sistema.example/app";
const at = (slug: string, id: string) => ({ params: Promise.resolve({ office: slug, id }) });
type Json = { ok: boolean; error?: string; data?: { id: string; name: string; chunkSize: number; chunkCount: number; repeated: boolean; inApp?: boolean } };
const json = async (response: Response) => ({ status: response.status, ...((await response.json()) as Json) });

const tagOf = (content: Buffer) => `sha256:${createHash("sha256").update(content).digest("hex")}`;
const start = async (slug: string, name: string, content: Buffer, to: object, size = content.length) =>
  json(await START(new Request(`${base}/${slug}/arquivos`, { method: "POST", body: JSON.stringify({ name, size, sha256: tagOf(content), to }) }), { params: Promise.resolve({ office: slug }) }));
const finish = async (slug: string, id: string, to: object) => json(await FINISH(new Request(`${base}/${slug}/arquivos/${id}`, { method: "POST", body: JSON.stringify({ to }) }), at(slug, id)));
/** Envio completo, como o celular faz. */
async function send(slug: string, name: string, to: object, content = Buffer.from(`conteúdo de ${name}`)) {
  const opened = await start(slug, name, content, to);
  if (!opened.ok) return opened;
  const { id, chunkCount, chunkSize } = opened.data!;
  for (let i = 0; i < chunkCount; i++) {
    const part = await json(await PUT(new Request(`${base}/${slug}/arquivos/${id}?parte=${i}`, { method: "PUT", body: new Uint8Array(content.subarray(i * chunkSize, (i + 1) * chunkSize)) }), at(slug, id)));
    if (!part.ok) return part;
  }
  return finish(slug, id, to);
}
const open = (slug: string, id: string, query = "") => GET(new Request(`${base}/${slug}/arquivos/${id}${query}`, { headers: { accept: "text/html" } }), at(slug, id));

describe("o que o cliente vê", () => {
  it("só o que foi publicado, das empresas dela e das pastas que ela vê, mais o que ela mesma mandou", async () => {
    const [w, other] = [await world(), await world()];
    await ownFolders(w);
    const rita = await member(w, { name: "Rita", email: "rita@padaria.example", folders: ["pessoal", "f_contratos"], clientIds: [w.padaria] });
    const [folha, contrato, enviado] = [
      await published(w, { name: "Holerite Marta.pdf", folder: "pessoal" }),
      await published(w, { name: "Contrato de aluguel.pdf", folder: "f_contratos", competence: null }, {}, minutes(1)),
      await driveFile(w, { name: "Nota de compra.pdf", folder: "fiscal", inApp: true, fromClient: true, uploadedById: rita.id, uploadedByName: "Rita", app: { at: minutes(2).toISOString(), byName: "Rita" } }),
    ];
    const outOfReach = [
      await driveFile(w, { name: "Rascunho.pdf", folder: "pessoal" }),
      await published(w, { name: "DAS.pdf", folder: "fiscal" }),
      await published(w, { name: "Retirada.pdf", folder: "f_socios" }),
      await published(w, { name: "Holerite da oficina.pdf", folder: "pessoal", clientId: w.oficina }),
      await published(other, { name: "Holerite do vizinho.pdf", folder: "pessoal", clientId: other.padaria }),
    ];
    const ctx = await enter(w, rita);
    const page = await listDocuments(ctx, { pages: 1 });
    expect(page.rows.map((d) => d.id)).toEqual([enviado, contrato, folha]);
    expect(page).toMatchObject({ more: false, folders: [{ key: "f_contratos", label: "Contratos" }, { key: "pessoal", label: "Funcionários" }, { key: "fiscal", label: "Impostos e notas" }] });
    expect(page.rows[0]).toMatchObject({ title: "Nota de compra", sentBy: "Você", isNew: false });
    expect(page.rows[2]).toMatchObject({ title: "Holerite Marta", period: "11/2026", isNew: true, company: undefined });
    for (const id of outOfReach) {
      expect(await getDocument(ctx, id), id).toBeNull();
      expect((await open(w.slug, id)).status, id).toBe(404);
    }
    expect((await listDocuments(ctx, { pages: 1, q: "holerite" })).rows.map((d) => d.id)).toEqual([folha]);
    expect((await listDocuments(ctx, { pages: 1, folder: "f_contratos" })).rows.map((d) => d.id)).toEqual([contrato]);
    // Empresa de outra pessoa no endereço: nada, em vez de tudo.
    expect((await listDocuments(ctx, { pages: 1, clientId: w.oficina })).rows).toEqual([]);
  });

  it("com várias empresas, mostra tudo junto dizendo de qual é, e filtra", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria, w.oficina] });
    const [a, b] = [await published(w, { name: "DAS padaria.pdf" }), await published(w, { name: "DAS oficina.pdf", clientId: w.oficina }, {}, minutes(1))];
    const ctx = await enter(w, joana);
    expect((await listDocuments(ctx, { pages: 1 })).rows.map((d) => [d.id, d.company])).toEqual([[b, "Oficina Boa Vista"], [a, "Padaria Central"]]);
    expect((await listDocuments(ctx, { pages: 1, clientId: w.padaria })).rows.map((d) => d.id)).toEqual([a]);
  });

  it("o nome da pasta reservada não aparece, nem com um arquivo dela no app", async () => {
    const w = await world();
    await ownFolders(w);
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const id = await published(w, { name: "Pró-labore.pdf", folder: "f_socios" });
    const ctx = await enter(w, joana);
    expect(await getDocument(ctx, id)).toMatchObject({ folder: "Outros" });
    expect(JSON.stringify(await listDocuments(ctx, { pages: 1 }))).not.toContain("Retirada");
    // Na prévia de quem não é responsável, nem o arquivo.
    const asBruno = await preview(w, w.padaria, w.bruno.id);
    expect((await listDocuments(asBruno, { pages: 1 })).rows).toEqual([]);
    expect(await getDocument(asBruno, id)).toBeNull();
    expect((await open(w.slug, id)).status).toBe(404);
    expect(await getDocument(await preview(w, w.padaria, w.ana.id), id)).not.toBeNull();
  });

  it("o início junta o que pede atenção: pedidos, guias por vencimento, novidades e respostas", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const guia = (name: string, dueDate: string, now = NOW) => published(w, { name }, { dueDate }, now);
    const [amanha, hoje, vencida] = [await guia("Amanhã.pdf", "2026-12-11"), await guia("Hoje.pdf", "2026-12-10"), await guia("Vencida.pdf", "2026-12-04", days(-10))];
    await guia("Muito antiga.pdf", "2026-10-01", days(-80));
    const novo = await published(w, { name: "Certidão.pdf", folder: "societario" }, {}, days(-3));
    await published(w, { name: "Do mês passado.pdf", folder: "societario" }, {}, days(-40));
    const pedido = await ask(w);
    await changeAsks(w.id, [(await ask(w, { title: "Já veio" })).id], { kind: "receber_fora" }, w.ana, FULL, NOW);
    const mine = { side: "cliente" as const, actor: { kind: "cliente" as const, id: joana.id, name: joana.name }, access: TEAM };
    const waiting = await openTicket(w.id, { clientId: w.padaria, kind: "duvida", text: "Pode me ajudar?", fileIds: [] }, mine, NOW);
    const answered = await openTicket(w.id, { clientId: w.padaria, kind: "duvida", text: "E esta outra dúvida?", fileIds: [] }, mine, NOW);
    await replyTicket(w.id, answered.id, { text: "Pode sim.", fileIds: [] }, { side: "escritorio", actor: w.bruno, access: TEAM }, NOW);

    const ctx = await enter(w, joana);
    const home = await getHome(ctx);
    expect(home.asks.map((a) => a.id)).toEqual([pedido.id]);
    expect(home.toPay.map((d) => [d.id, d.pay!.dueText])).toEqual([[vencida, "Venceu em 04/12"], [hoje, "Vence hoje"], [amanha, "Vence amanhã"]]);
    expect(home.news.map((d) => d.id)).toEqual([novo]);
    expect(home.tickets.map((t) => [t.id, t.stateLabel, t.unread])).toEqual([[answered.id, "Aguardando você", true]]);
    expect((await listTickets(ctx)).map((t) => t.id)).toEqual([answered.id, waiting.id]);
  });

  it("abrir marca como visto, para o escritório; na prévia, não. Baixar vem com o nome", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const ctx = await enter(w, joana);
    const pedido = await ask(w);
    const sent = await send(w.slug, "Extrato.pdf", { askId: pedido.id });
    // O que o próprio cliente mandou não conta como "visto".
    expect(await (await open(w.slug, sent.data!.id)).text()).toBe("conteúdo de Extrato.pdf");
    await settle();
    expect((await fileOf(sent.data!.id)).app?.seenAt).toBeUndefined();

    const id = await published(w, { name: "Guia.pdf" });
    expect((await app.seeDocumentAction(w.slug, id)).ok).toBe(true);
    expect((await fileOf(id)).app).toMatchObject({ seenByName: "Joana Prado" });
    expect(await getDocument(ctx, id)).toMatchObject({ isNew: false, fileName: "Guia.pdf" });

    await preview(w, w.padaria, w.ana.id);
    const seen = await published(w, { name: "Outra.pdf" });
    expect(await app.seeDocumentAction(w.slug, seen)).toEqual({ ok: false, error: "Você está vendo o app como o cliente vê. Aqui nada pode ser alterado." });
    const download = await open(w.slug, sent.data!.id, "?download=1");
    expect(download.headers.get("content-disposition")).toMatch(/^attachment; filename\*=UTF-8''Extrato/);
    expect(download.headers.get("cache-control")).toBe("private, no-store");
    await settle();
    expect((await fileOf(seen)).app?.seenAt).toBeUndefined();
  });

  it("sem sessão, a página de erro convida a voltar; a tela recebe 401", async () => {
    const w = await world();
    const page = await open(w.slug, "qualquer");
    expect(page.status).toBe(401);
    expect(await page.text()).toContain(`href="/app/${w.slug}"`);
    expect(await start(w.slug, "a.pdf", Buffer.from("a"), { clientId: w.padaria })).toMatchObject({ status: 401, ok: false });
  });
});

describe("mandar documentos", () => {
  it("em resposta a um pedido: cai na pasta e no mês dele, fecha o pedido e avisa quem cuida", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await enter(w, joana);
    const pedido = await ask(w, { title: "Notas de compra", folder: "fiscal" });
    // Mais de uma parte, para passar pelo caminho inteiro.
    const content = Buffer.alloc(2 * 1024 * 1024 + 7, "x");
    const sent = await send(w.slug, "IMG_2041.pdf", { askId: pedido.id }, content);
    expect(sent).toMatchObject({ ok: true, data: { name: "IMG_2041.pdf", repeated: false } });
    expect(await fileOf(sent.data!.id)).toMatchObject({ clientId: w.padaria, folder: "fiscal", competence: "2026-11", fromClient: true, inApp: true, askId: pedido.id, uploadedByName: "Joana Prado", status: "ativo" });
    expect(await askOf(pedido.id)).toMatchObject({ status: "recebido", fileIds: [sent.data!.id], closedByName: "Joana Prado" });
    await settle();
    expect(await noticesOf(w)).toMatchObject([{ partnerUserId: w.bruno.id, title: "Padaria Central mandou 1 documento", body: "IMG_2041.pdf" }]);
    // O segundo arquivo entra no mesmo pedido.
    await send(w.slug, "IMG_2042.pdf", { askId: pedido.id });
    expect((await askOf(pedido.id)).fileIds).toHaveLength(2);
    const ctx = (await getAppContext(w.slug))!;
    expect(await getAsk(ctx, pedido.id)).toMatchObject({ open: false, files: [{ sentBy: "Você" }, { sentBy: "Você" }] });
    expect((await lastSent(ctx)).map((d) => d.title).sort()).toEqual(["IMG_2041", "IMG_2042"]);
  });

  it("por conta própria: a pasta sai do nome, sem sumir da tela de quem mandou", async () => {
    const w = await world();
    await ownFolders(w);
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await enter(w, joana);
    const place = async (name: string) => {
      const { folder, competence } = await fileOf((await send(w.slug, name, { clientId: w.padaria })).data!.id);
      return { folder, competence };
    };
    expect(await place("Extrato Caixa 10-2026.pdf")).toEqual({ folder: "contabil", competence: "2026-10" });
    expect(await place("Contrato social.pdf")).toEqual({ folder: "societario", competence: null });
    expect(await place("foto.jpg")).toEqual({ folder: "outro", competence: "2026-12" });
    // Nem o nome de uma pasta reservada leva o arquivo para ela.
    expect(await place("Retirada dos sócios.pdf")).toMatchObject({ folder: "outro" });
    const rita = await member(w, { name: "Rita", email: "rita@padaria.example", folders: ["pessoal"], clientIds: [w.padaria] });
    await enter(w, rita);
    expect(await place("Extrato Caixa 10-2026.pdf")).toEqual({ folder: "pessoal", competence: "2026-10" });
  });

  it("anexo de conversa vai para a pasta do assunto e avisa pela conversa", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await enter(w, joana);
    const attached = await send(w.slug, "atestado.jpg", { clientId: w.padaria, kind: "funcionario" });
    await settle();
    expect(await noticesOf(w)).toEqual([]);
    const opened = await app.openTicketAction(w.slug, { clientId: w.padaria, kind: "funcionario", text: "Atestado da Marta", fileIds: [attached.data!.id] });
    expect(opened.ok).toBe(true);
    expect(await fileOf(attached.data!.id)).toMatchObject({ folder: "pessoal", ticketId: opened.ok ? opened.data.id : "" });
    await settle();
    // Ninguém cuida do pessoal da Padaria: toca para a responsável.
    expect((await noticesOf(w)).map((n) => [n.partnerUserId, n.kind])).toEqual([[w.ana.id, "app_solicitacao"]]);
    const more = await send(w.slug, "exame.jpg", { ticketId: opened.ok ? opened.data.id : "" });
    expect(await fileOf(more.data!.id)).toMatchObject({ clientId: w.padaria, folder: "pessoal" });
  });

  it("não manda para pedido, conversa ou empresa que não são dela, nem na prévia", async () => {
    const [w, other] = [await world(), await world()];
    const rita = await member(w, { name: "Rita", email: "rita@padaria.example", folders: ["pessoal"], clientIds: [w.padaria] });
    await enter(w, rita);
    const file = Buffer.from("x");
    const refused = async (to: object) => (await start(w.slug, "a.pdf", file, to)).error;
    expect(await refused({ askId: (await ask(w)).id })).toContain("não existe mais");
    expect(await refused({ askId: (await ask(other)).id })).toContain("não existe mais");
    const ticket = await openTicket(w.id, { clientId: w.padaria, kind: "guia", text: "Guia", fileIds: [] }, { side: "escritorio", actor: w.ana, access: FULL }, NOW);
    expect(await refused({ ticketId: ticket.id })).toBe("Solicitação não encontrada.");
    expect(await refused({ clientId: w.oficina })).toBe("Empresa não encontrada.");
    expect(await refused({ clientId: other.padaria, kind: "guia" })).toBe("Empresa não encontrada.");
    expect(await refused({ qualquer: "coisa" })).toBe("Dados do arquivo inválidos.");

    await preview(w, w.padaria, w.ana.id);
    expect(await start(w.slug, "a.pdf", file, { clientId: w.padaria })).toMatchObject({ status: 403 });
    expect((await DELETE(new Request(`${base}/x`, { method: "DELETE" }), at(w.slug, "x"))).status).toBe(403);
  });

  it("limites: tamanho, tipo e quantidade por dia; cancelar devolve o espaço", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await enter(w, joana);
    const to = { clientId: w.padaria };
    expect((await start(w.slug, "video.pdf", Buffer.from("x"), to, APP_FILE_MAX_BYTES + 1)).error).toContain("o limite é 30 MB");
    expect((await start(w.slug, "virus.exe", Buffer.from("x"), to)).ok).toBe(false);
    const opened = await start(w.slug, "a.pdf", Buffer.from("abc"), to);
    expect((await json(await DELETE(new Request(`${base}/x`, { method: "DELETE" }), at(w.slug, opened.data!.id)))).ok).toBe(true);
    expect(await getById(COLLECTIONS.partnerFiles, opened.data!.id)).toBeNull();

    await batchSet(Array.from({ length: APP_FILES_PER_DAY }, (_, i) => ({ collection: COLLECTIONS.partnerFiles, id: `${w.id}_dia_${i}`, data: { organizationId: joana.organizationId, officeId: w.id, clientId: w.padaria, status: "ativo", uploadedById: joana.id, sentMonth: "2026-12", createdAt: NOW.toISOString() } })));
    expect((await start(w.slug, "b.pdf", Buffer.from("b"), to)).error).toBe("Você já mandou 100 arquivos hoje. Continue amanhã ou fale com o escritório.");
    vi.setSystemTime(days(1));
    expect((await start(w.slug, "b.pdf", Buffer.from("b"), to)).ok).toBe(true);
  });

  it("o mesmo arquivo de novo não duplica; e não revela que o escritório já o tem", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await enter(w, joana);
    const content = Buffer.from("extrato da caixa");
    const first = await send(w.slug, "Extrato 11-2026.pdf", { clientId: w.padaria }, content);
    const pedido = await ask(w);
    const again = await send(w.slug, "Extrato 11-2026.pdf", { askId: pedido.id }, content);
    expect(again.data).toMatchObject({ id: first.data!.id, repeated: true });
    expect(await askOf(pedido.id)).toMatchObject({ status: "recebido", fileIds: [first.data!.id] });
    // O do escritório, que não foi para o app: o cliente manda o dele, sem saber do outro.
    const secret = Buffer.from("extrato que só o escritório tem");
    const theirs = await driveFile(w, { name: "Extrato 10-2026.pdf", folder: "contabil", competence: "2026-10", sha256: tagOf(secret) });
    const own = await send(w.slug, "Extrato 10-2026.pdf", { clientId: w.padaria }, secret);
    expect(own.data).toMatchObject({ repeated: false });
    expect(own.data!.id).not.toBe(theirs);
    // Nem adivinhando o endereço dele.
    expect(await finish(w.slug, theirs, { clientId: w.padaria })).toMatchObject({ ok: false, error: "Arquivo não encontrado. Mande de novo." });
  });
});

describe("ações do cliente", () => {
  it("entra pelo convite ou pelo código; a resposta é a mesma para quem não tem acesso", async () => {
    const w = await world();
    const invited = await grantAccess(w.id, { name: "Joana Prado", email: "joana@padaria.example", clientIds: [w.padaria] }, w.ana, NOW);
    expect(await app.enterByInviteAction(w.slug, tokenOf(invited.url))).toEqual({ ok: true, data: null });
    expect((await getAppContext(w.slug))?.person.name).toBe("Joana Prado");
    expect(await app.enterByInviteAction(w.slug, tokenOf(invited.url))).toMatchObject({ ok: false, error: expect.stringContaining("já foi usado") });
    await app.leaveAppAction(w.slug);
    expect(await getAppContext(w.slug)).toBeNull();

    outside.mails = [];
    const known = await app.requestCodeAction(w.slug, "joana@padaria.example");
    const unknown = await app.requestCodeAction(w.slug, "ninguem@padaria.example");
    expect(known).toEqual({ ok: true, data: { minutes: 10 } });
    expect(unknown).toEqual(known);
    await settle();
    expect(sentTo()).toEqual(["joana@padaria.example"]);
    const code = outside.mails[0].text.match(/\b\d{6}\b/)![0];
    expect(await app.enterByCodeAction(w.slug, "ninguem@padaria.example", code)).toMatchObject({ ok: false });
    // Colado com espaço no meio, como o celular às vezes entrega.
    expect(await app.enterByCodeAction(w.slug, " Joana@padaria.example ", `${code.slice(0, 3)} ${code.slice(3)}`)).toEqual({ ok: true, data: null });
    expect((await getAppContext(w.slug))?.person.name).toBe("Joana Prado");
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { submodules: ["documentos"] });
    expect(await app.requestCodeAction(w.slug, "joana@padaria.example")).toEqual({ ok: false, error: "O aplicativo deste escritório não está disponível." });
  });

  it("responde pedido sem arquivo, paga e desfaz, e cada resposta chega ao escritório", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await enter(w, joana);
    const [escrito, semMovimento] = [await ask(w, { title: "Quanto vendeu", folder: "fiscal" }), await ask(w, { title: "Notas de compra", folder: "fiscal" })];
    expect((await app.answerAskAction(w.slug, escrito.id, { kind: "escrever", text: "Vendi R$ 5.000" })).ok).toBe(true);
    expect((await app.answerAskAction(w.slug, semMovimento.id, { kind: "nao_tenho", reason: "sem compras" })).ok).toBe(true);
    expect(await app.answerAskAction(w.slug, escrito.id, { kind: "receber", fileIds: ["x"] })).toMatchObject({ ok: false });
    expect(await askOf(semMovimento.id)).toMatchObject({ status: "dispensado", closedByClient: true, reason: "sem compras" });
    await settle();
    expect((await noticesOf(w)).map((n) => n.body).sort()).toEqual(["Não tem: sem compras", "Vendi R$ 5.000"]);

    const guia = await published(w, { name: "DAS.pdf" }, { dueDate: "2026-12-11" });
    expect((await app.payDocumentAction(w.slug, guia, true)).ok).toBe(true);
    expect((await fileOf(guia)).app).toMatchObject({ paidByName: "Joana Prado", seenByName: "Joana Prado" });
    expect((await app.payDocumentAction(w.slug, guia, false)).ok).toBe(true);
    expect((await fileOf(guia)).app?.paidAt).toBeUndefined();
  });

  it("solicitação sobre um documento: de empresa trocada, ele não vai junto; quem vê a pasta lê, os outros não", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria, w.oficina] });
    const ctx = await enter(w, joana);
    const guia = await published(w, { name: "DAS 11-2026.pdf" }, { dueDate: "2026-12-04" });
    const opened = await app.openTicketAction(w.slug, { clientId: w.padaria, kind: "guia", text: "Venceu. Preciso de outra para dia 15.", fileIds: [], aboutFileId: guia });
    const id = opened.ok ? opened.data.id : "";
    expect(await getTicket(ctx, id)).toMatchObject({ about: { id: guia, name: "DAS 11-2026" }, company: "Padaria Central", messages: [{ mine: true, fromOffice: false }] });
    const swapped = await app.openTicketAction(w.slug, { clientId: w.oficina, kind: "guia", text: "Esta também venceu", fileIds: [], aboutFileId: guia });
    expect((await getTicket(ctx, swapped.ok ? swapped.data.id : ""))?.about).toBeUndefined();

    // O escritório responde com a guia nova; Rita (só funcionários) não vê nem a conversa nem o anexo.
    const nova = await driveFile(w, { name: "DAS novo.pdf" });
    await replyTicket(w.id, id, { text: "Aqui está.", fileIds: [nova], close: true }, { side: "escritorio", actor: w.bruno, access: TEAM }, minutes(1));
    expect(await getTicket(ctx, id)).toMatchObject({ state: "concluida", unread: true, messages: [{}, { fromOffice: true, byName: "Bruno", files: [{ id: nova, available: true }] }] });
    const rita = await member(w, { name: "Rita", email: "rita@padaria.example", folders: ["pessoal"], clientIds: [w.padaria] });
    const asRita = await enter(w, rita);
    expect(await getTicket(asRita, id)).toBeNull();
    expect(await getDocument(asRita, nova)).toBeNull();
    expect(await app.replyTicketAction(w.slug, id, { text: "oi", fileIds: [] })).toEqual({ ok: false, error: "Solicitação não encontrada." });

    // Quem abriu continua vendo a própria conversa, e o anexo dela, mesmo que a pasta saia do alcance.
    await update<AppPerson>(COLLECTIONS.partnerAppPeople, joana.id, { folders: ["contabil"] });
    const narrowed = await enter(w, joana);
    expect(await getTicket(narrowed, id)).not.toBeNull();
    expect(await getDocument(narrowed, nova)).not.toBeNull();
    expect(await getDocument(narrowed, guia)).toBeNull();
    expect((await app.changeTicketAction(w.slug, id, "ler")).ok).toBe(true);
    expect((await getTicket(narrowed, id))?.unread).toBe(false);
  });

  it("concluir pelo cliente cala o sino do escritório", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await enter(w, joana);
    const opened = await app.openTicketAction(w.slug, { clientId: w.padaria, kind: "duvida", text: "Onde vejo o alvará?", fileIds: [] });
    await settle();
    expect((await noticesOf(w))[0].readAt).toBeUndefined();
    expect((await app.changeTicketAction(w.slug, opened.ok ? opened.data.id : "", "concluir")).ok).toBe(true);
    await settle();
    expect((await noticesOf(w))[0].readAt).toBeTruthy();
    expect(await app.changeTicketAction(w.slug, opened.ok ? opened.data.id : "", "reabrir")).toMatchObject({ ok: false });
  });

  it("na prévia do escritório, nenhuma ação grava", async () => {
    const w = await world();
    const guia = await published(w, {}, { dueDate: "2026-12-11" });
    const pedido = await ask(w);
    await preview(w, w.padaria, w.ana.id);
    const refused = await Promise.all([
      app.seeDocumentAction(w.slug, guia),
      app.payDocumentAction(w.slug, guia, true),
      app.answerAskAction(w.slug, pedido.id, { kind: "nao_tenho" }),
      app.openTicketAction(w.slug, { clientId: w.padaria, kind: "duvida", text: "Teste", fileIds: [] }),
      app.replyTicketAction(w.slug, "x", { text: "oi", fileIds: [] }),
      app.changeTicketAction(w.slug, "x", "concluir"),
      app.saveDeviceAction(w.slug, {}),
      app.dropDeviceAction(w.slug, "x"),
      app.renewAppSessionAction(w.slug),
    ]);
    for (const r of refused) expect(r).toEqual({ ok: false, error: "Você está vendo o app como o cliente vê. Aqui nada pode ser alterado." });
    expect(await askOf(pedido.id)).toMatchObject({ status: "aberto" });
    // Sair da prévia não derruba quem estava usando o app no mesmo navegador.
    expect((await app.leaveAppAction(w.slug, "previa")).ok).toBe(true);
    expect(jar.has(APP_PREVIEW_COOKIE)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Do lado do escritório
// ---------------------------------------------------------------------------

const scope = (w: World, role: PartnerRole = "responsavel") => ({ officeId: w.id, partnerUserId: (role === "responsavel" ? w.ana : w.bruno).id, role, submodules: new Set(["escritorio", "meus-clientes", "tarefas", "documentos", "app-cliente"] as const) });
const home = (w: World, role?: PartnerRole) => getAppHome(scope(w, role), {});
const signIn = (w: World, who: World["ana"]) => jar.set(PARTNER_SESSION_COOKIE, encodePartnerSession(who.id, w.id, "auth", Date.now(), false));

describe("telas do escritório", () => {
  it("quem de cada cliente usa o app, em que situação, com busca em todas", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await grantAccess(w.id, { name: "Dr. Caio", phone: "88 98888-0000", clientIds: [w.clinica] }, w.ana, NOW);
    const h = await home(w);
    expect(h.app).toMatchObject({ slug: w.slug, locked: true });
    expect(h.base).toBe("https://sistema.example");
    const view = (v: Parameters<typeof listAccess>[2]["view"], q?: string) => listAccess(scope(w), h, { view: v, q, page: 1 });
    const sem = await view("sem");
    expect(sem.counts).toEqual({ sem: 1, convidado: 1, usa: 1, encerrado: 0 });
    expect(sem.rows).toMatchObject([{ id: w.oficina, contact: { name: "Joana Prado", email: "joana@padaria.example" }, people: [] }]);
    expect((await view("convidado")).rows).toMatchObject([{ id: w.clinica, people: [{ name: "Dr. Caio", state: "convidado" }] }]);
    // O código do convite nunca chega à tela.
    expect(JSON.stringify(await view("convidado"))).not.toContain("hash");
    // A busca acha em qualquer situação, pelo cliente, documento ou pessoa.
    for (const q of ["clinica", "12.345.678", "caio"]) expect((await view("sem", q)).rows.map((r) => r.id), q).toEqual([w.clinica]);

    await setPersonActive(w.id, joana.id, false, w.ana);
    const after = await listAccess(scope(w), await home(w), { view: "encerrado", page: 1 });
    expect(after.counts).toEqual({ sem: 2, convidado: 1, usa: 0, encerrado: 1 });
    expect(after.rows[0].people).toMatchObject([{ name: "Joana Prado", state: "encerrado", endedByName: "Ana" }]);
  });

  it("sem ninguém no app, abre em Acessos com a aba no endereço: convidar não troca de tela com os links à vista", async () => {
    const w = await world();
    const open = async (aba?: string) => Boolean(await AppScreen({ searchParams: Promise.resolve(aba ? { aba } : {}) }));
    await signIn(w, w.ana);
    await expect(open()).rejects.toThrow("REDIRECT /portal-contador/app?aba=acessos");
    expect(await open("acessos")).toBe(true);
    // Quem só consulta não vê Acessos: fica em Pedidos.
    await signIn(w, w.carla);
    expect(await open()).toBe(true);
    await grantAccess(w.id, { name: "Dr. Caio", phone: "88 98888-0000", clientIds: [w.clinica] }, w.ana, NOW);
    await signIn(w, w.ana);
    expect(await open()).toBe(true);
  });

  it("os números das abas batem com as listas, e o resumo, com as abas", async () => {
    const w = await world();
    await ownFolders(w);
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const [atrasado, devolvido] = [await ask(w, { title: "Atrasado", dueDate: "2026-12-04" }, days(-10)), await ask(w, { title: "Devolvido", dueDate: "2026-12-05" }, days(-10))];
    const antigo = await ask(w, { title: "De novembro", dueDate: "2026-11-20" }, days(-30));
    const reservado = await ask(w, { title: "Reservado", folder: "f_socios", dueDate: "2026-12-04" }, days(-10));
    const noPrazo = await ask(w);
    await changeAsks(w.id, [devolvido.id], { kind: "receber_fora" }, w.ana, FULL, NOW);
    await changeAsks(w.id, [devolvido.id], { kind: "devolver", reason: "Veio cortado" }, w.ana, FULL, NOW);
    await openTicket(w.id, { clientId: w.padaria, kind: "guia", text: "Guia nova", fileIds: [] }, { side: "cliente", actor: { kind: "cliente", id: joana.id, name: joana.name }, access: TEAM }, NOW);

    const h = await home(w);
    expect(h.attention).toEqual({ tickets: 1, late: 3 });
    const page = (role: PartnerRole, query: object) => home(w, role).then((x) => listAsks(scope(w, role), x, { month: "2026-12", page: 1, ...query }));
    const all = await page("responsavel", {});
    expect(all.counts).toEqual({ atrasado: 3, devolvido: 1, aberto: 1, recebido: 0, dispensado: 0 });
    // O que ficou em aberto do mês passado aparece no atual, na frente.
    expect(all.rows.map((r) => r.id).slice(0, 1)).toEqual([antigo.id]);
    expect((await page("responsavel", { group: "atrasado" })).total).toBe(3);
    expect((await page("responsavel", { month: "2026-11" })).rows.map((r) => r.id)).toEqual([antigo.id]);
    expect((await page("responsavel", { title: "Extrato bancário" })).rows.map((r) => r.id)).toEqual([noPrazo.id]);
    expect(all.rows.find((r) => r.id === atrasado.id)?.chase).toContain(encodeURIComponent(`/app/${w.slug}/enviar/${atrasado.id}`));

    // Quem não é responsável não vê, nem conta, o que é de pasta reservada.
    const asBruno = await home(w, "operador");
    expect(asBruno.attention).toEqual({ tickets: 1, late: 2 });
    expect((await page("operador", {})).counts.atrasado).toBe(2);
    expect(await getAskRow(scope(w, "operador"), asBruno, reservado.id)).toBeNull();
    expect(await getAskRow(scope(w), h, reservado.id)).toMatchObject({ folderLabel: "Retirada dos sócios" });
    expect(await getAppSummary(scope(w), {})).toEqual({ tickets: 1, late: 3, created: true, using: 1, clients: 3 });
  });

  it("documentos: o que chegou, o que ninguém abriu e o que falta pagar, com a mensagem pronta", async () => {
    const w = await world();
    const joana = await member(w, { phone: "(88) 99911-2233", email: "joana@padaria.example", clientIds: [w.padaria] });
    const [guia, visto] = [await published(w, { name: "DAS.pdf" }, { dueDate: "2026-12-18" }), await published(w, { name: "Balanço.pdf", folder: "contabil" })];
    await enter(w, joana);
    await app.seeDocumentAction(w.slug, visto);
    const sent = await send(w.slug, "Extrato.pdf", { clientId: w.padaria });
    const docs = async (view: Parameters<typeof listAppDocs>[2]["view"]) => listAppDocs(scope(w), await home(w), { view, page: 1 });
    expect((await docs("recebidos")).rows.map((r) => r.id)).toEqual([sent.data!.id]);
    expect((await docs("recebidos")).counts).toEqual({ recebidos: 1, "nao-vistos": 1, "a-pagar": 1, enviados: 2 });
    const [unseen] = (await docs("nao-vistos")).rows;
    expect(unseen).toMatchObject({ id: guia, access: "usa" });
    expect(decodeURIComponent(unseen.tell!)).toMatch(/^https:\/\/wa\.me\/5588999112233\?text=Olá, Joana!/);
    expect(decodeURIComponent(unseen.tell!)).toContain(`DAS, vence em 18/12.\n\nToque para abrir:\nhttps://sistema.example/app/${w.slug}/documentos/${guia}`);
    expect((await docs("enviados")).rows.find((r) => r.id === visto)?.tell).toBeUndefined();
  });

  it("solicitações: quem cuida, o que espera e a conversa; a de outro escritório não abre", async () => {
    const [w, other] = [await world(), await world()];
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria, w.clinica] });
    const mine = { side: "cliente" as const, actor: { kind: "cliente" as const, id: joana.id, name: joana.name }, access: TEAM };
    const guia = await openTicket(w.id, { clientId: w.padaria, kind: "guia", text: "Guia nova", fileIds: [] }, mine, days(-1));
    const duvida = await openTicket(w.id, { clientId: w.clinica, kind: "duvida", text: "Uma dúvida", fileIds: [] }, mine, NOW);
    await replyTicket(w.id, duvida.id, { text: "Diga.", fileIds: [] }, { side: "escritorio", actor: w.ana, access: FULL }, NOW);
    const h = await home(w);
    const page = await listOfficeTickets(scope(w), h, { view: "responder", page: 1 });
    expect(page.counts).toEqual({ responder: 1, aguardando: 1, concluidas: 0 });
    expect(page.rows).toMatchObject([{ id: guia.id, holderId: w.bruno.id, unread: true, clientName: "Padaria Central" }]);
    expect((await listOfficeTickets(scope(w), h, { view: "aguardando", holderId: w.bruno.id, page: 1 })).total).toBe(0);
    expect(await getOfficeTicket(scope(w), h, guia.id)).toMatchObject({ access: "usa", messages: [{ fromOffice: false, text: "Guia nova" }] });
    expect(await getOfficeTicket(scope(other), await home(other), guia.id)).toBeNull();
  });

  it("o que ficou em aberto com cliente inativado sai das listas e dos números, e volta com ele", async () => {
    const w = await world();
    const joana = await member(w, { phone: "(88) 99911-2233", email: "joana@padaria.example", clientIds: [w.padaria, w.oficina] });
    const mine = { side: "cliente" as const, actor: { kind: "cliente" as const, id: joana.id, name: joana.name }, access: TEAM };
    const late = await ask(w, { title: "Contrato social", folder: "societario", competence: null, dueDate: "2026-12-04" }, days(-10));
    const feito = await ask(w, { title: "Alvará", folder: "societario", competence: null }, days(-10));
    await changeAsks(w.id, [feito.id], { kind: "receber_fora" }, w.ana, FULL, NOW);
    const ticket = await openTicket(w.id, { clientId: w.padaria, kind: "guia", text: "Guia nova", fileIds: [] }, mine, NOW);
    await published(w, { name: "DAS.pdf" }, { dueDate: "2026-12-18" });

    const numbers = async (clientId?: string) => {
      const h = await home(w);
      const [asks, tickets, docs] = [
        await listAsks(scope(w), h, { month: "2026-12", clientId, page: 1 }),
        await listOfficeTickets(scope(w), h, { view: "responder", clientId, page: 1 }),
        await listAppDocs(scope(w), h, { view: "enviados", clientId, page: 1 }),
      ];
      return { attention: h.attention, asks: [asks.counts.atrasado, asks.counts.recebido], tickets: tickets.total, docs: docs.counts, row: asks.rows.find((r) => r.id === late.id), tell: docs.rows[0]?.tell };
    };
    const everything = { attention: { tickets: 1, late: 1 }, asks: [1, 1], tickets: 1, docs: { recebidos: 0, "nao-vistos": 1, "a-pagar": 1, enviados: 1 } };
    expect(await numbers()).toMatchObject({ ...everything, row: { access: "usa", chase: expect.any(String) }, tell: expect.any(String) });

    await setOfficeClientStatus(w.id, w.padaria, "inativo", w.ana);
    // Fica o histórico: o que chegou e o que foi mandado.
    expect(await numbers()).toMatchObject({ attention: { tickets: 0, late: 0 }, asks: [0, 1], tickets: 0, docs: { "nao-vistos": 0, "a-pagar": 0, enviados: 1 }, row: undefined, tell: undefined });
    // Escolhido no filtro, dá para ver o que ficou pendente, sem cobrar nem responder a quem não lê.
    expect(await numbers(w.padaria)).toMatchObject({ ...everything, attention: { tickets: 0, late: 0 }, row: { access: "inativo", chase: undefined }, tell: undefined });
    expect(await getOfficeTicket(scope(w), await home(w), ticket.id)).toMatchObject({ access: "inativo" });
    signIn(w, w.ana);
    expect(await office.replyClientTicketAction({ officeId: w.id, id: ticket.id, text: "Segue.", fileIds: [] })).toEqual({ ok: false, error: "Este cliente está inativo: o app não abre para ele." });

    await setOfficeClientStatus(w.id, w.padaria, "ativo", w.ana);
    expect(await numbers()).toMatchObject({ ...everything, row: { access: "usa" } });
    expect((await office.replyClientTicketAction({ officeId: w.id, id: ticket.id, text: "Segue.", fileIds: [] })).ok).toBe(true);
    await settle();
  });

  it("os que se repetem dizem a quantos clientes chegam", async () => {
    const w = await world();
    await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await saveAskRule(w.id, undefined, { title: "Extrato bancário", folder: "contabil", recurrence: "mensal", due: { kind: "dia", day: 5, adjust: "postergar", monthsAfter: 1 }, audience: { mode: "filtro", regimes: ["simples", "presumido"], tags: [], clientIds: [] } }, w.ana, FULL, NOW);
    const { rules, starters } = await getAskRules(scope(w), await home(w));
    expect(rules).toMatchObject([{ title: "Extrato bancário", clientCount: 2, reached: 1, next: "2027-01-05" }]);
    expect(starters.find((s) => s.key === "faturamento_mei")).toEqual({ key: "faturamento_mei", clients: 1 });
  });
});

describe("ações do escritório", () => {
  const DENIED = { ok: false, error: "Acesso negado: seu perfil não tem permissão para esta operação." };

  it("cada papel faz só o que lhe cabe; com o módulo desligado, ninguém", async () => {
    const w = await world();
    const file = await driveFile(w, {});
    const officeId = w.id;
    const tries = {
      atender: () => office.createAsksAction({ officeId, title: "Contrato social", folder: "societario", competence: null, dueDate: "2026-12-15", clientIds: [w.padaria] }),
      publicar: () => office.publishFilesAction({ officeId, items: [{ id: file }] }),
      convidar: () => office.inviteClientsAction({ officeId, clientIds: [w.padaria] }),
      verComo: () => office.previewAppAction({ officeId, clientId: w.padaria }),
      configurar: () => office.saveAppAction({ officeId, name: "Outro nome", slug: w.slug, color: "#0f766e" }),
    };
    const allowed = async (who: World["ana"]) => {
      signIn(w, who);
      const out: string[] = [];
      for (const [name, run] of Object.entries(tries)) {
        const r = await run();
        if (r.ok) out.push(name);
        else expect(r).toEqual(DENIED);
      }
      await settle();
      return out;
    };
    expect(await allowed(w.carla)).toEqual([]);
    expect(await allowed(w.bruno)).toEqual(["atender", "publicar", "convidar", "verComo"]);
    expect(await allowed(w.ana)).toEqual(Object.keys(tries));
    expect(await office.saveAppAction({ officeId: "outro", name: "X", slug: "x", color: "#0f766e" })).toEqual({ ok: false, error: expect.stringContaining("escritório ativo mudou") });
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { submodules: ["meus-clientes", "tarefas", "documentos"] });
    expect(await allowed(w.ana)).toEqual([]);
  });

  it("pedir e publicar dizem quem vai saber, e avisam depois da resposta", async () => {
    const w = await world();
    await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    signIn(w, w.bruno);
    const asked = await office.createAsksAction({ officeId: w.id, title: "Contrato social", folder: "societario", competence: null, dueDate: "2026-12-15", clientIds: [w.padaria, w.clinica] });
    expect(asked).toEqual({ ok: true, data: { created: 2, reach: { people: 1, missing: [w.clinica] } } });
    await settle();
    expect(outside.mails.map((m) => m.subject)).toEqual(["Precisamos de: Contrato social"]);

    outside.mails = [];
    const guia = await driveFile(w, {});
    const first = await office.publishFilesAction({ officeId: w.id, items: [{ id: guia, dueDate: "2026-12-18", amount: 350.5 }] });
    expect(first).toMatchObject({ ok: true, data: { changed: 1, fresh: 1, reach: { people: 1, missing: [] } } });
    const fixed = await office.publishFilesAction({ officeId: w.id, items: [{ id: guia, dueDate: "2026-12-21", amount: 350.5 }] });
    expect(fixed).toMatchObject({ ok: true, data: { changed: 1, fresh: 0, reach: { people: 0, missing: [] } } });
    await settle();
    expect(outside.mails.map((m) => m.subject)).toEqual(["Guia nova: DAS"]);
    expect((await office.unpublishFilesAction({ officeId: w.id, ids: [guia] })).ok).toBe(true);
    expect((await fileOf(guia)).inApp).toBeUndefined();
  });

  it("dar ou encerrar acesso e inativar um cliente põem em dia os pedidos que se repetem", async () => {
    const w = await world();
    signIn(w, w.ana);
    const rule = { title: "Extrato bancário", folder: "contabil", recurrence: "mensal", due: { kind: "dia", day: 18, adjust: "postergar", monthsAfter: 1 }, audience: { mode: "filtro", regimes: [], tags: [], clientIds: [] } };
    expect(await office.saveAskRuleAction({ officeId: w.id, rule })).toEqual({ ok: true, data: { created: 0, updated: 0, removed: 0, id: expect.any(String) } });
    const open = async () => (await list<AppAsk>(COLLECTIONS.partnerAppAsks, { where: [["officeId", "==", w.id]] })).map((a) => a.clientId).sort();
    const invited = await office.grantAccessAction({ officeId: w.id, name: "Joana Prado", email: "joana@padaria.example", folders: null, clientIds: [w.padaria, w.clinica] });
    await settle();
    expect(await open()).toEqual([w.padaria, w.clinica].sort());
    expect((await setOfficeClientStatusAction({ officeId: w.id, id: w.clinica, status: "inativo" })).ok).toBe(true);
    await settle();
    expect(await open()).toEqual([w.padaria]);
    expect((await office.setAccessActiveAction({ officeId: w.id, id: invited.ok ? invited.data.personId : "", active: false })).ok).toBe(true);
    await settle();
    expect(await open()).toEqual([]);
  });

  it("a prévia abre só para cliente ativo e pessoa com acesso, deste escritório", async () => {
    const [w, other] = [await world(), await world()];
    const joana = await member(w, { email: "joana@padaria.example", folders: ["pessoal"], clientIds: [w.padaria] });
    signIn(w, w.bruno);
    expect(await office.previewAppAction({ officeId: w.id, clientId: w.padaria, personId: joana.id })).toEqual({ ok: true, data: { url: `/app/${w.slug}` } });
    expect(await getAppContext(w.slug)).toMatchObject({ preview: { by: w.bruno.id }, person: { id: joana.id } });
    for (const input of [{ clientId: other.padaria }, { clientId: w.padaria, personId: "ap_ninguem" }]) expect(await office.previewAppAction({ officeId: w.id, ...input })).toMatchObject({ ok: false });
    await setOfficeClientStatusAction({ officeId: w.id, id: w.padaria, status: "inativo" });
    expect(await office.previewAppAction({ officeId: w.id, clientId: w.padaria })).toEqual({ ok: false, error: "Este cliente está inativo: o app não abre para ele." });
    await settle();
  });

  it("responder avisa o cliente e cala o sino; criar tarefa exige o TaskInter", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await enter(w, joana);
    const opened = await app.openTicketAction(w.slug, { clientId: w.padaria, kind: "guia", text: "Preciso da guia de novembro.", fileIds: [] });
    const id = opened.ok ? opened.data.id : "";
    await settle();
    signIn(w, w.bruno);
    const task = { officeId: w.id, id, title: "Refazer a guia", department: "fiscal", dueDate: "2026-12-11" };
    expect(await office.createTicketTaskAction(task)).toEqual({ ok: true, data: null });
    expect((await getOfficeTicket(scope(w), await home(w), id))?.task).toMatchObject({ title: "Refazer a guia" });
    expect((await office.replyClientTicketAction({ officeId: w.id, id, text: "Já mando.", fileIds: [] })).ok).toBe(true);
    await settle();
    expect(outside.mails.map((m) => m.subject)).toEqual(["Resposta: Preciso da guia de novembro"]);
    expect((await noticesOf(w)).every((n) => n.kind !== "app_solicitacao" || n.readAt)).toBe(true);

    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { submodules: ["meus-clientes", "documentos", "app-cliente"] });
    expect(await office.createTicketTaskAction({ ...task, title: "Outra" })).toEqual(DENIED);
    expect((await office.changeClientTicketAction({ officeId: w.id, id, change: { kind: "concluir" } })).ok).toBe(true);
    await settle();
  });

  it("do pedido da guia atualizada à guia nova: o escritório vê qual trocar e o cliente fica só com a que vale", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const antiga = await published(w, { name: "DAS 11-2026.pdf", competence: "2026-11" }, { dueDate: "2026-12-04", amount: 901.33 }, days(-10));
    const ctx = await enter(w, joana);
    const opened = await app.openTicketAction(w.slug, { clientId: w.padaria, kind: "guia", text: "Guia atualizada: DAS 11-2026.", fileIds: [], aboutFileId: antiga });
    const id = opened.ok ? opened.data.id : "";
    await settle();
    signIn(w, w.bruno);
    const about = async () => (await getOfficeTicket(scope(w, "operador"), await home(w, "operador"), id))?.about;
    expect(await about()).toEqual({ id: antiga, name: "DAS 11-2026.pdf", available: true, guide: { dueDate: "2026-12-04", folder: "fiscal", competence: "2026-11" } });

    const nova = await driveFile(w, { name: "DAS atualizado.pdf" });
    const reply = { officeId: w.id, id, text: "Segue a guia nova.", fileIds: [nova], replaces: true, close: true };
    expect(await office.replyClientTicketAction({ ...reply, guides: [{ id: nova, amount: 912.5 }] })).toEqual({ ok: false, error: "Informe o vencimento da guia." });
    expect(await office.replyClientTicketAction({ ...reply, guides: [{ id: nova, dueDate: "2026-12-15", amount: 912.5 }] })).toEqual({ ok: true, data: null });
    await settle();
    expect((await getHome(ctx)).toPay).toMatchObject([{ id: nova, pay: { dueDate: "2026-12-15" } }]);
    expect(await getDocument(ctx, antiga)).toBeNull();
    // A conversa continua dizendo de que guia se falava, sem oferecer a troca de novo.
    expect(await about()).toEqual({ id: antiga, name: "DAS 11-2026.pdf", available: true, guide: undefined });
    expect(outside.mails.map((m) => m.subject)).toEqual(["Concluída: Guia atualizada: DAS 11-2026"]);
  });
});

it("cada leitura do app só alcança a pessoa da sessão: pedidos de outra empresa não entram", async () => {
  const w = await world();
  const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
  const alheio = await ask(w, { clientIds: [w.oficina] });
  const ctx = await enter(w, joana);
  expect(await openAsks(ctx)).toEqual([]);
  expect(await getAsk(ctx, alheio.id)).toBeNull();
  expect(await app.answerAskAction(w.slug, alheio.id, { kind: "nao_tenho" })).toEqual({ ok: false, error: "Este pedido não existe mais." });
});
