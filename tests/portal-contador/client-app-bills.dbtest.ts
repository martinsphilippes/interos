/**
 * Contas com o escritório (seção 8.6) do lado de quem paga, no banco: a página do link de cobrança e o app do cliente.
 * Cada empresa paga a sua, só com o que é dela; o atrasado não se soma ao que ainda vai vencer; avisar que pagou não dá
 * baixa; quem não vê o financeiro da empresa, ou do escritório na prévia, não vê as contas.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const jar = new Map<string, string>();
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
  notFound: () => {
    throw new Error("NÃO ENCONTRADO");
  },
  unstable_rethrow: () => undefined,
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: () => undefined }));

import BillScreen from "@/app/(cliente)/app/[office]/(dentro)/pagamentos/[id]/page";
import BillsScreen from "@/app/(cliente)/app/[office]/(dentro)/pagamentos/page";
import TicketScreen from "@/app/(cliente)/app/[office]/(dentro)/solicitacoes/[id]/page";
import NewTicketScreen from "@/app/(cliente)/app/[office]/(dentro)/solicitacoes/nova/page";
import ChargeScreen, { generateMetadata } from "@/app/cobranca/[token]/page";
import { getById, list, update } from "@/server/db";
import { COLLECTIONS } from "@/domain/types";
import type { AppPerson } from "@/domain/partners/client-app";
import { RECEIPT_TEXT, type AppTicket } from "@/domain/partners/client-app-tickets";
import type { FinanceEntry, NewEntryInput } from "@/domain/partners/office-finance";
import { parsePayCode } from "@/domain/partners/pay-code";
import type { PartnerOffice } from "@/domain/partners/types";
import { createAppPreview, createAppSession, getAppContext, type AppContext } from "@/server/auth/app-session";
import { openTicketAction, payBillsAction } from "@/server/client-app/actions";
import { getBill, getBills, getHome } from "@/server/client-app/data";
import { sweepAppDigests } from "@/server/partners/client-app-news";
import { publishFiles } from "@/server/partners/client-app-files";
import { changeEntries, createEntries, saveFinancePreferences, savePix } from "@/server/partners/finance";
import { chargeClient, openCharge } from "@/server/partners/finance-charges";
import { setPartnerMemberExtra } from "@/server/partners/service";
import { FULL, NOW, days, driveFile, fakeOutside, member, outside, removeWorlds, restoreOutside, world, type World } from "./client-app-world";

const MODULES = ["meus-clientes", "documentos", "app-cliente", "financeiro-escritorio"];
const PIX = { kind: "cnpj" as const, key: "45.678.912/0001-55", name: "Alfa Contábil Ltda", city: "São Paulo" };
const SECRET = "Combinado com a sócia: desconto só até março";

beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
beforeEach(() => {
  jar.clear();
  vi.setSystemTime(NOW);
  fakeOutside();
});
afterEach(restoreOutside);
afterAll(async () => {
  vi.useRealTimers();
  await removeWorlds();
});

interface Billed extends World {
  /** Os lançamentos, pelo que são. */
  bills: Record<"atrasada" | "logo" | "paga" | "cancelada" | "longe" | "oficina" | "clinica" | "despesa", string>;
}
/** A Padaria tem uma atrasada, uma que vence logo, uma paga, uma cancelada e uma de março; a Oficina e a Clínica, uma cada. */
async function billed(): Promise<Billed> {
  const w = await world({ submodules: MODULES });
  await savePix(w.id, PIX, w.ana, NOW);
  const add = async (clientId: string, description: string, amount: number, dueDate: string, over: Partial<NewEntryInput> = {}) => {
    await createEntries(w.id, { kind: "receber", description, category: "servicos", amount, dueDate, clientId, note: SECRET, ...over }, w.ana, NOW);
    return (await list<FinanceEntry>(COLLECTIONS.partnerFinanceEntries, { where: [["officeId", "==", w.id], ["description", "==", description]] }))[0].id;
  };
  const bills = {
    atrasada: await add(w.padaria, "Abertura de filial", 900.4, "2026-12-01"),
    logo: await add(w.padaria, "Honorários de novembro", 500, "2026-12-15"),
    paga: await add(w.padaria, "Certidão", 80, "2026-12-02", { paidOn: "2026-12-05" }),
    cancelada: await add(w.padaria, "Lançada por engano", 77, "2026-12-15"),
    longe: await add(w.padaria, "Imposto de renda", 350, "2027-03-10"),
    oficina: await add(w.oficina, "Alteração contratual", 300, "2026-12-30"),
    clinica: await add(w.clinica, "Folha da clínica", 123, "2026-12-01"),
    despesa: await add(w.padaria, "Taxa da junta", 45, "2026-12-01", { kind: "pagar", category: "por_cliente" }),
  };
  await changeEntries(w.id, [bills.cancelada], { kind: "cancelar" }, w.ana, NOW);
  return { ...w, bills };
}
const entry = async (id: string) => (await getById<FinanceEntry>(COLLECTIONS.partnerFinanceEntries, id))!;
async function enter(w: World, person: AppPerson): Promise<AppContext> {
  await createAppSession(w.slug, w.id, person.id);
  return (await getAppContext(w.slug))!;
}
async function preview(w: World, by: string): Promise<AppContext> {
  await createAppPreview({ slug: w.slug, officeId: w.id, clientId: w.padaria, by });
  return (await getAppContext(w.slug))!;
}
const joana = (w: World, over: Partial<Parameters<typeof member>[1]> = {}) => member(w, { email: "joana@padaria.example", clientIds: [w.padaria, w.oficina], ...over });
const amountOf = (code?: string) => parsePayCode(code ?? "", "2026-12-10")?.amount;
const html = async (page: Promise<React.ReactNode>) => renderToStaticMarkup(await page).replace(/\u00a0|&nbsp;/g, " ");
const appPage = (w: World, id?: string) => (id ? html(BillScreen({ params: Promise.resolve({ office: w.slug, id }) })) : html(BillsScreen({ params: Promise.resolve({ office: w.slug }) })));

describe("contas no app do cliente", () => {
  it("cada empresa com as suas, primeiro a que tem atraso; as pagas no fim, e nada do que é só do escritório", async () => {
    const w = await billed();
    const ctx = await enter(w, await joana(w));
    const { companies, payee } = (await getBills(ctx))!;
    expect(payee).toEqual({ name: "Alfa Contabil Ltda", key: "45.678.912/0001-55" });
    const shown = companies.map((c) => [c.name, [c.now, c.later, c.checking, c.paid].map((list) => list.map((b) => [b.title, b.stateText, b.amount, amountOf(b.pix)]))]);
    expect(shown).toEqual([
      ["Padaria Central", [[["Abertura de filial", "Venceu em 01/12", 900.4, 900.4]], [["Honorários de novembro", "Vence em 15/12", 500, 500]], [], [["Certidão", "Paga em 05/12", 80, undefined]]]],
      ["Oficina Boa Vista", [[["Alteração contratual", "Vence em 30/12", 300, 300]], [], [], []]],
    ]);
    expect(JSON.stringify(companies)).not.toMatch(/Combinado|clínica|junta|engano|Imposto/);

    const page = await appPage(w);
    for (const text of ["Oficina Boa Vista", "Padaria Central", "Em atraso", "Ainda vai vencer", "Pagas nos últimos 12 meses", "R$ 900,40"]) expect(page).toContain(text);
    expect(page).not.toMatch(/Combinado|clínica|junta|engano|Imposto/);
  });

  it("o detalhe só abre o que é das empresas da pessoa e já aparece na lista", async () => {
    const w = await billed();
    const other = await billed();
    const ctx = await enter(w, await joana(w));
    expect(await getBill(ctx, w.bills.atrasada)).toMatchObject({ company: "Padaria Central", clientId: w.padaria, state: "vencida", payee: { name: "Alfa Contabil Ltda" } });
    const paid = await getBill(ctx, w.bills.paga);
    expect([paid?.state, paid?.amount, paid?.pix]).toEqual(["paga", 80, undefined]);
    expect(JSON.stringify(await getBill(ctx, w.bills.atrasada))).not.toContain("Combinado");
    for (const id of [w.bills.cancelada, w.bills.longe, w.bills.clinica, w.bills.despesa, other.bills.atrasada, "nao-existe"]) {
      expect(await getBill(ctx, id), id).toBeNull();
      await expect(appPage(w, id), id).rejects.toThrow("NÃO ENCONTRADO");
    }
    const page = await appPage(w, w.bills.atrasada);
    for (const text of ["R$ 900,40", "Venceu em 01/12", "Copiar Pix", "Já paguei", "Quem recebe"]) expect(page).toContain(text);
  });

  it("no Início entram as atrasadas e as que vencem em uma semana, junto das guias", async () => {
    const w = await billed();
    const ctx = await enter(w, await joana(w));
    const guide = await driveFile(w, {});
    await publishFiles(w.id, [{ id: guide, dueDate: "2026-12-11" }], w.ana, FULL, NOW);
    const { toPay, news } = await getHome(ctx);
    expect(toPay.map((d) => [d.path, d.dueText])).toEqual([[`/pagamentos/${w.bills.atrasada}`, "Venceu em 01/12"], [`/documentos/${guide}`, "Vence amanhã"], [`/pagamentos/${w.bills.logo}`, "Vence em 15/12"]]);
    expect(news).toEqual([]);
  });

  it("avisar que pagou não dá baixa: sai do que há a pagar até o escritório conferir, e dá para desfazer", async () => {
    const w = await billed();
    const ctx = await enter(w, await joana(w));
    const both = [w.bills.atrasada, w.bills.logo];
    // A da Clínica e a de outro escritório vão junto no pedido, e não mudam.
    expect(await payBillsAction(w.slug, [...both, w.bills.clinica], true)).toEqual({ ok: true, data: null });
    for (const id of both) expect(await entry(id)).toMatchObject({ open: true, status: "aberto", told: { byName: "Joana Prado" } });
    expect((await entry(w.bills.clinica)).told).toBeUndefined();
    const padaria = (await getBills(ctx))!.companies.find((c) => c.id === w.padaria)!;
    expect([padaria.now, padaria.later, padaria.checking.map((b) => b.stateText)]).toEqual([[], [], ["Pagamento avisado em 10/12", "Pagamento avisado em 10/12"]]);
    expect((await getHome(ctx)).toPay).toEqual([]);
    expect(await appPage(w, w.bills.logo)).toContain("Ainda não paguei");

    expect(await payBillsAction(w.slug, [w.bills.logo], false)).toMatchObject({ ok: true });
    expect((await entry(w.bills.logo)).told).toBeUndefined();
    // O escritório não achou: volta a pedir pagamento, dizendo por quê.
    await changeEntries(w.id, [w.bills.atrasada], { kind: "negar_aviso" }, w.ana, NOW);
    expect(await getBill(ctx, w.bills.atrasada)).toMatchObject({ state: "vencida", denied: true });
    expect(await appPage(w, w.bills.atrasada)).toContain("não achou este pagamento");
    for (const ids of [[w.bills.clinica], [w.bills.paga], [w.bills.cancelada], ["nao-existe"]]) expect(await payBillsAction(w.slug, ids, true), ids[0]).toMatchObject({ ok: false, error: expect.stringContaining("não está mais em aberto") });
    for (const ids of [[], "texto", null, Array.from({ length: 101 }, () => "x")]) expect((await payBillsAction(w.slug, ids, true)).ok).toBe(false);
  });

  it("o comprovante vai por uma solicitação já escrita, da empresa certa, para quem cuida do financeiro, e já avisa que pagou", async () => {
    const w = await billed();
    await enter(w, await joana(w));
    const screen = (conta: string) => html(NewTicketScreen({ params: Promise.resolve({ office: w.slug }), searchParams: Promise.resolve({ tipo: "pagamento", conta, sobre: undefined }) }));
    const page = await screen(w.bills.atrasada);
    for (const text of ["Mandar o comprovante", "Abertura de filial · Padaria Central", `>${RECEIPT_TEXT}</textarea>`, "Anexar"]) expect(page, text).toContain(text);
    expect(page).not.toMatch(/Oficina|O que você precisa/);
    // Conta de outra empresa: a tela abre em branco, como qualquer solicitação.
    const blank = await screen(w.bills.clinica);
    expect(blank).toContain("Nova solicitação");
    expect(blank).not.toMatch(/clínica|123/);
    const send = async (billId: string) => {
      const sent = await openTicketAction(w.slug, { clientId: w.padaria, kind: "pagamento", billId, text: RECEIPT_TEXT, fileIds: [] });
      if (!sent.ok) throw new Error(sent.error);
      return (await getById<AppTicket>(COLLECTIONS.partnerAppTickets, sent.data.id))!;
    };
    const ticket = await send(w.bills.atrasada);
    // Quem cuida das solicitações nem sempre vê o financeiro: a conta vai à parte, e nem o assunto diz qual é ou quanto.
    expect(ticket).toMatchObject({ department: "financeiro", clientId: w.padaria, subject: "Comprovante de pagamento", billId: w.bills.atrasada });
    expect(JSON.stringify([ticket.subject, ticket.messages])).not.toMatch(/filial|900/);
    expect((await entry(w.bills.atrasada)).told).toMatchObject({ byName: "Joana Prado" });
    const thread = () => html(TicketScreen({ params: Promise.resolve({ office: w.slug, id: ticket.id }) }));
    expect(await thread()).toMatch(new RegExp(`/pagamentos/${w.bills.atrasada}"[^>]*>.*Abertura de filial`));
    // Já com baixa: a conversa leva a conta, que não muda.
    expect((await send(w.bills.paga)).billId).toBe(w.bills.paga);
    expect((await entry(w.bills.paga)).told).toBeUndefined();
    // De outra empresa da pessoa ou de quem não é dela: a conversa abre sem conta nenhuma.
    for (const id of [w.bills.oficina, w.bills.clinica, "nao-existe"]) {
      expect((await send(id)).billId, id).toBeUndefined();
      expect((await getById<FinanceEntry>(COLLECTIONS.partnerFinanceEntries, id))?.told, id).toBeUndefined();
    }
    // Quem deixa de ver as contas continua com a conversa, sem a conta.
    await saveFinancePreferences(w.id, { feeCompetence: "anterior", feeDay: 10, inApp: false }, w.ana, NOW);
    expect(await thread()).not.toMatch(/filial/);
  });

  it("sem a pasta Financeiro, com as contas fora do app ou sem o módulo, nada aparece nem se avisa", async () => {
    const w = await billed();
    const person = await joana(w);
    const nothing = async (ctx: AppContext) => {
      expect([await getBills(ctx), await getBill(ctx, w.bills.atrasada), (await getHome(ctx)).toPay]).toEqual([null, null, []]);
      await expect(appPage(w)).rejects.toThrow("NÃO ENCONTRADO");
      expect((await payBillsAction(w.slug, [w.bills.atrasada], true)).ok).toBe(false);
      expect((await entry(w.bills.atrasada)).told).toBeUndefined();
    };
    await nothing(await enter(w, await joana(w, { name: "Rita RH", email: "rita@padaria.example", folders: ["pessoal", "fiscal"] })));
    const preferences = { feeCompetence: "anterior" as const, feeDay: 10 };
    await saveFinancePreferences(w.id, { ...preferences, inApp: false }, w.ana, NOW);
    await nothing(await enter(w, person));
    await saveFinancePreferences(w.id, { ...preferences, inApp: true }, w.ana, NOW);
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { submodules: MODULES.slice(0, 3) });
    await nothing(await enter(w, person));
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { submodules: MODULES });
    expect((await getBills(await enter(w, person)))?.companies).toHaveLength(2);
  });

  it("na prévia, as contas só aparecem a quem vê o financeiro no escritório, e nada se grava", async () => {
    const w = await billed();
    expect((await getBills(await preview(w, w.ana.id)))?.companies.map((c) => c.name)).toEqual(["Padaria Central"]);
    expect(await payBillsAction(w.slug, [w.bills.atrasada], true)).toEqual({ ok: false, error: "Você está vendo o app como o cliente vê. Aqui nada pode ser alterado." });
    expect((await entry(w.bills.atrasada)).told).toBeUndefined();
    for (const { id } of [w.bruno, w.carla]) {
      const ctx = await preview(w, id);
      expect([ctx.bills, await getBills(ctx), await getBill(ctx, w.bills.atrasada), (await getHome(ctx)).toPay]).toEqual([false, null, null, []]);
    }
    await setPartnerMemberExtra(w.id, w.bruno.id, "financeiro", true, w.ana);
    expect((await getBills(await preview(w, w.bruno.id)))?.companies).toHaveLength(1);
  });

  it("o resumo das 9h lembra a conta um dia útil antes e no dia, só para quem a vê", async () => {
    const w = await billed();
    await joana(w);
    await member(w, { name: "Rita RH", email: "rita@padaria.example", folders: ["pessoal"], clientIds: [w.padaria] });
    const run = async (now: Date) => {
      outside.mails = [];
      await sweepAppDigests(now, { officeIds: [w.id] });
      return outside.mails.map((m) => [m.to[0], m.subject]);
    };
    // A atrasada não é lembrada sozinha: a baixa é manual, e cobraria quem já pagou.
    expect(await run(days(1))).toEqual([]);
    expect(await run(days(4))).toEqual([["joana@padaria.example", "Honorários de novembro: vence amanhã"]]);
    expect(outside.mails[0].text).toMatch(/Pagar: Honorários de novembro · Vence amanhã · R\$\s500,00 · Padaria Central/);
    expect(await run(days(5))).toEqual([["joana@padaria.example", "Honorários de novembro: vence hoje"]]);
    await saveFinancePreferences(w.id, { feeCompetence: "anterior", feeDay: 10, inApp: false }, w.ana, NOW);
    // A da Oficina vence no dia 30.
    expect(await run(days(19))).toEqual([]);
    await saveFinancePreferences(w.id, { feeCompetence: "anterior", feeDay: 10, inApp: true }, w.ana, NOW);
    expect(await run(days(20))).toEqual([["joana@padaria.example", "Alteração contratual: vence hoje"]]);
  });
});

describe("página do link de cobrança", () => {
  const link = async (w: World, clientId = w.padaria) => /\/cobranca\/([\w-]+)/.exec((await chargeClient({ id: w.id, name: "Alfa" }, clientId, w.ana, "https://x.test", NOW)).message)![1];
  const params = (token: string) => ({ params: Promise.resolve({ token }) });

  it("mostra só o que aquele cliente deve, com o Pix do escritório e a marca do app", async () => {
    const w = await billed();
    const token = await link(w);
    expect(await openCharge(token)).toMatchObject({ app: { id: w.slug, color: "#7c3aed" }, now: [{ amount: 900.4 }], later: [{ amount: 500 }] });
    const page = await html(ChargeScreen(params(token)));
    for (const text of [`Escritório ${w.id}`, "Padaria Central", "1 conta em atraso", "Abertura de filial", "Venceu em 01/12", "R$ 900,40", "Ainda vai vencer", "Honorários de novembro", "Alfa Contabil Ltda", "45.678.912/0001-55", "#7c3aed", "<svg"]) expect(page, text).toContain(text);
    expect(page).not.toMatch(/Combinado|Oficina|clínica|junta|engano|Imposto|Certidão|Total/);
    // Sem o app, a página segue, sem a marca dele.
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { submodules: ["meus-clientes", "financeiro-escritorio"] });
    expect((await openCharge(token))?.app).toBeUndefined();
    expect(await html(ChargeScreen(params(token)))).not.toContain("#7c3aed");
  });

  it("várias atrasadas: o total num Pix só, e cada uma no seu; avisada ou tudo pago, não pede pagamento", async () => {
    const w = await billed();
    await createEntries(w.id, { kind: "receber", description: "Parcelamento", category: "servicos", amount: 99.6, dueDate: "2026-12-03", clientId: w.padaria }, w.ana, NOW);
    const token = await link(w);
    const charge = (await openCharge(token))!;
    expect([charge.all?.amount, amountOf(charge.all?.pix)]).toEqual([1000, 1000]);
    const page = await html(ChargeScreen(params(token)));
    for (const text of ["2 contas em atraso", "Total em atraso", "R$ 1.000,00", "Ou pague uma de cada vez"]) expect(page, text).toContain(text);

    const open = await list<FinanceEntry>(COLLECTIONS.partnerFinanceEntries, { where: [["officeId", "==", w.id], ["clientId", "==", w.padaria], ["open", "==", true], ["kind", "==", "receber"]] });
    await enter(w, await joana(w));
    expect((await payBillsAction(w.slug, open.map((e) => e.id), true)).ok).toBe(true);
    const checking = await html(ChargeScreen(params(token)));
    expect(checking).toContain("Nada para pagar agora");
    expect(checking).toContain("Em conferência");
    expect(checking).not.toContain("Copiar Pix");
    await changeEntries(w.id, open.map((e) => e.id), { kind: "baixar", on: "2026-12-10" }, w.ana, NOW);
    expect(await html(ChargeScreen(params(token)))).not.toMatch(/Em conferência|Copiar Pix/);
  });

  it("sem a chave Pix, a página manda falar com o escritório", async () => {
    const w = await billed();
    const token = await link(w);
    await savePix(w.id, null, w.ana, NOW);
    const page = await html(ChargeScreen(params(token)));
    expect(page).toContain("ainda não informou a chave Pix");
    expect(page).not.toMatch(/Copiar Pix|<svg[^>]*shape-rendering/);
  });

  it("a prévia do WhatsApp não leva valor nem cliente, e o buscador não indexa; endereço errado não diz por quê", async () => {
    const w = await billed();
    const token = await link(w);
    const good = await generateMetadata(params(token));
    expect(good).toEqual({
      title: { absolute: `Pagamento a Escritório ${w.id}` },
      description: "Toque para ver a conta e pagar com Pix.",
      robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
      referrer: "no-referrer",
    });
    vi.setSystemTime(days(61));
    const wrong = [token, "x".repeat(43), "curto"];
    const pages = await Promise.all(wrong.map((t) => html(ChargeScreen(params(t)))));
    expect(new Set(pages).size).toBe(1);
    expect(pages[0]).toContain("Este link não está mais disponível");
    for (const t of wrong) expect(await generateMetadata(params(t))).toMatchObject({ title: { absolute: "Este link não está mais disponível" }, description: undefined });
  });
});
