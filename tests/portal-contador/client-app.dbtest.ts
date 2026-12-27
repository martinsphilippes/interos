/**
 * AppInter no banco (seção 8.5), serviços e sessão: cada escritório tem o seu endereço, o convite e o código valem uma
 * vez, encerrar um acesso ou inativar um cliente vale na hora, a prévia não grava nada nem mostra pasta reservada, os
 * pedidos que se repetem não duplicam nem passam por cima do que o cliente respondeu, e cada novidade vira no máximo um
 * aviso, só para quem pode ver.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  unstable_rethrow: () => undefined,
}));

import { batchSet, col, getById, list, update } from "@/server/db";
import { FieldValue, docdb } from "@/server/docdb";
import { COLLECTIONS } from "@/domain/types";
import { APP_CODES_PER_DAY, APP_PERSON_PREFIX, CODE_ATTEMPTS, INVITE_DAYS, type AppPerson, type ClientApp } from "@/domain/partners/client-app";
import { ruleAskId, type AppAsk, type AskRuleInput } from "@/domain/partners/client-app-asks";
import { MAX_OPEN_TICKETS, type AppTicket } from "@/domain/partners/client-app-tickets";
import type { DriveFile } from "@/domain/partners/office-drive";
import type { OfficeTask } from "@/domain/partners/office-tasks";
import { membershipId, type PartnerMembership, type PartnerNotice, type PartnerOffice } from "@/domain/partners/types";
import { APP_PREVIEW_COOKIE, APP_SESSION_COOKIE, sealAppSession } from "@/server/auth/app-session-token";
import { clearAppSession, createAppPreview, createAppSession, getAppContext, publicApp, requireAppAction, requireAppPage, requireAppRequest } from "@/server/auth/app-session";
import { pushPublicKey } from "@/server/integrations/web-push";
import { acceptInvite, appLogo, appOf, appUsage, dropDevice, editPerson, enterWithCode, grantAccess, inviteClients, registerVisit, reinvite, saveApp, saveDevice, sendLoginCode, setPersonActive } from "@/server/partners/client-app";
import { addStarterAsks, answerAsk, changeAsks, createAsks, removeAskRule, removeAsks, saveAskRule, setAskRuleActive, sweepAppAsks, syncOfficeAsks } from "@/server/partners/client-app-asks";
import { markPaid, markSeen, publishFiles } from "@/server/partners/client-app-files";
import { noticeAskAnswer, noticeClientFiles, noticeTicket, settleTicket, sweepAppDigests, tellAsks, tellPublished, tellTicket } from "@/server/partners/client-app-news";
import { changeTicket, openTicket, replyTicket, taskFromTicket, type TicketAuthor } from "@/server/partners/client-app-tickets";
import { changeFiles, saveFolder } from "@/server/partners/drive";
import { setOfficeClientStatus } from "@/server/partners/office-clients";
import { CNPJ, CNPJ2, DEVICE, FULL, NOW, PNG, RUN, TEAM, days, driveFile, fakeOutside, fileOf, member, minutes, outside, ownFolders, removeWorlds, restoreOutside, sentTo, tokenOf, world, type World } from "./client-app-world";

beforeEach(() => {
  jar.clear();
  fakeOutside();
});
afterEach(restoreOutside);
afterAll(removeWorlds);

const personOf = async (id: string) => (await getById<AppPerson>(COLLECTIONS.partnerAppPeople, id))!;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const asksOf = (w: World) => list<AppAsk>(COLLECTIONS.partnerAppAsks, { where: [["officeId", "==", w.id]] });
const noticesOf = async (w: World) => (await list<PartnerNotice>(COLLECTIONS.partnerNotices, { where: [["officeId", "==", w.id]] })).sort((a, b) => a.eventKey.localeCompare(b.eventKey) || a.partnerUserId.localeCompare(b.partnerUserId));

describe("o app do escritório", () => {
  it("um endereço é de um escritório só, e deixa de mudar no primeiro convite", async () => {
    const [w, other] = [await world({ app: false }), await world()];
    await expect(saveApp(w.id, { name: "Alfa", slug: other.slug, color: "#7c3aed" }, w.ana)).rejects.toThrow("já é de outro escritório");
    await expect(grantAccess(w.id, { name: "Joana", email: "j@x.example", clientIds: [w.padaria] }, w.ana, FULL)).rejects.toThrow("ainda não foi criado");

    expect(await saveApp(w.id, { name: "Alfa", slug: `${w.slug}-um`, color: "#7c3aed", logo: PNG }, w.ana)).toEqual({ slug: `${w.slug}-um`, created: true });
    // Antes do convite, muda de endereço e leva a logo junto.
    expect(await saveApp(w.id, { name: "Alfa", slug: w.slug, color: "#7c3aed" }, w.ana)).toEqual({ slug: w.slug, created: false });
    expect(await publicApp(`${w.slug}-um`)).toBeNull();
    expect((await appLogo(w.slug))?.mimeType).toBe("image/png");
    expect(await appLogo(`${w.slug}-um`)).toBeNull();

    await grantAccess(w.id, { name: "Joana", email: "j@x.example", clientIds: [w.padaria] }, w.ana, FULL);
    await expect(saveApp(w.id, { name: "Alfa", slug: `${w.slug}-dois`, color: "#7c3aed" }, w.ana)).rejects.toThrow("O endereço não muda mais");
    const before = (await appOf(w.id))!;
    await saveApp(w.id, { name: "Alfa Digital", slug: w.slug, color: "#0f766e", whatsapp: "(88) 3521-0000" }, w.ana);
    expect(await appOf(w.id)).toMatchObject({ name: "Alfa Digital", color: "#0f766e", whatsapp: "(88) 3521-0000", logoVersion: before.logoVersion, invitedAt: before.invitedAt });
    await saveApp(w.id, { name: "Alfa Digital", slug: w.slug, color: "#0f766e", logo: null }, w.ana);
    expect(await appLogo(w.slug)).toBeNull();
    expect((await appOf(w.id))?.logoVersion).toBeUndefined();
  });

  it("dois escritórios escolhem o mesmo endereço ao mesmo tempo: um fica com ele", async () => {
    const [a, b] = [await world({ app: false }), await world({ app: false })];
    const slug = `${RUN}-disputado`;
    const results = await Promise.allSettled([a, b].map((w) => saveApp(w.id, { name: "App", slug, color: "#7c3aed" }, w.ana)));
    const won = results.filter((r) => r.status === "fulfilled");
    expect(won).toHaveLength(1);
    expect([await appOf(a.id), await appOf(b.id)].filter(Boolean)).toHaveLength(1);
  });

  it("some para o cliente quando o módulo é desligado ou o escritório é suspenso", async () => {
    const w = await world();
    expect((await publicApp(w.slug))?.app.name).toBe("Alfa Contabilidade");
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { submodules: ["meus-clientes", "documentos"] });
    expect(await publicApp(w.slug)).toBeNull();
    // Sem o DriveInter, de que ele depende, também não abre.
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { submodules: ["meus-clientes", "app-cliente"] });
    expect(await publicApp(w.slug)).toBeNull();
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { submodules: ["meus-clientes", "documentos", "app-cliente"], status: "suspenso" });
    expect(await publicApp(w.slug)).toBeNull();
    expect(await publicApp("admin")).toBeNull();
  });
});

describe("dar acesso", () => {
  it("o convite vai por e-mail, assinado pelo escritório; no banco fica só o hash", async () => {
    const w = await world();
    const invited = await grantAccess(w.id, { name: " Joana  Prado ", phone: "(88) 99911-2233", email: "Joana@Padaria.example", folders: null, clientIds: [w.padaria] }, w.ana, FULL, NOW);
    expect(invited).toMatchObject({ personName: "Joana Prado", email: "joana@padaria.example", existing: false, emailed: true });
    expect(invited.url).toMatch(new RegExp(`^https://sistema\\.example/app/${w.slug}/convite/[\\w-]{40,}$`));
    expect(invited.message).toContain(invited.url);
    expect(outside.mails).toHaveLength(1);
    expect(outside.mails[0]).toMatchObject({ to: ["joana@padaria.example"], subject: "Seu acesso ao aplicativo da Alfa Contabilidade" });
    expect(JSON.stringify([outside.mails[0].from, outside.mails[0].reply_to])).toContain("Alfa Contabilidade");
    expect(JSON.stringify(outside.mails[0].reply_to)).toContain("contato@alfa.example");
    expect(outside.mails[0].text).toContain(invited.url);
    const stored = await personOf(invited.personId);
    expect(stored.id.startsWith(APP_PERSON_PREFIX)).toBe(true);
    expect(stored).toMatchObject({ officeId: w.id, clientIds: [w.padaria], status: "ativo", invite: { byName: "Ana", expiresAt: days(INVITE_DAYS).toISOString() } });
    expect(JSON.stringify(stored)).not.toContain(tokenOf(invited.url));
  });

  it("quem já tem acesso ganha a empresa nova, sem um segundo cadastro", async () => {
    const w = await world();
    const first = await grantAccess(w.id, { name: "Joana Prado", email: "joana@padaria.example", folders: ["fiscal"], clientIds: [w.padaria] }, w.ana, FULL, NOW);
    const second = await grantAccess(w.id, { name: "Joana P.", email: "joana@padaria.example", phone: "88 99911-2233", folders: ["fiscal"], clientIds: [w.oficina] }, w.ana, FULL, minutes(1));
    expect(second).toMatchObject({ personId: first.personId, existing: true, personName: "Joana Prado" });
    // O nome continua o dela; o celular, que faltava, entrou.
    expect(await personOf(first.personId)).toMatchObject({ name: "Joana Prado", clientIds: [w.padaria, w.oficina], folders: ["fiscal"], phone: "88 99911-2233" });
    // Só o convite mais novo vale.
    expect(await acceptInvite(w.app, tokenOf(first.url), minutes(2))).toBeNull();
    expect((await acceptInvite(w.app, tokenOf(second.url), minutes(2)))?.id).toBe(first.personId);
  });

  it("o contato de outra pessoa, ou com outras pastas, não passa calado: diz de quem é", async () => {
    const w = await world();
    const first = await grantAccess(w.id, { name: "Joana Prado", email: "joana@padaria.example", folders: ["fiscal"], clientIds: [w.padaria] }, w.ana, FULL, NOW);
    outside.mails = [];
    const give = (data: { name: string; folders: string[] | null }) => grantAccess(w.id, { email: "joana@padaria.example", clientIds: [w.oficina], ...data }, w.bruno, TEAM, minutes(1));
    await expect(give({ name: "Marta do RH", folders: ["fiscal"] })).rejects.toThrow("Este contato já é de Joana Prado");
    await expect(give({ name: "Joana", folders: null })).rejects.toThrow("Joana Prado já tem acesso e vê outras pastas");
    expect(await personOf(first.personId)).toMatchObject({ clientIds: [w.padaria], folders: ["fiscal"] });
    expect(outside.mails).toEqual([]);
    expect((await acceptInvite(w.app, tokenOf(first.url), minutes(2)))?.id).toBe(first.personId);
  });

  it("duas pessoas do escritório convidando a mesma pessoa ao mesmo tempo: um cadastro só", async () => {
    const w = await world();
    const both = await Promise.all([w.padaria, w.oficina].map((clientId, i) => grantAccess(w.id, { name: "Joana", email: "joana@padaria.example", clientIds: [clientId] }, [w.ana, w.bruno][i], FULL, NOW)));
    expect(both[0].personId).toBe(both[1].personId);
    expect((await personOf(both[0].personId)).clientIds.sort()).toEqual([w.padaria, w.oficina].sort());
  });

  it("não dá acesso a cliente de outro escritório nem a cliente inativo", async () => {
    const [w, other] = [await world(), await world()];
    const give = (clientId: string) => grantAccess(w.id, { name: "Joana", email: "joana@padaria.example", clientIds: [w.padaria, clientId] }, w.ana, FULL);
    await expect(give(other.padaria)).rejects.toThrow("não está mais ativo");
    await setOfficeClientStatus(w.id, w.oficina, "inativo", w.ana);
    await expect(give(w.oficina)).rejects.toThrow("não está mais ativo");
    expect(await list(COLLECTIONS.partnerAppPeople, { where: [["officeId", "==", w.id]] })).toEqual([]);
  });

  it("convite em lote: o mesmo contato de várias empresas recebe um convite só, e quem não tem contato é apontado", async () => {
    const w = await world();
    const bulk = await inviteClients(w.id, [w.padaria, w.oficina, w.clinica, w.padaria], w.ana, FULL, NOW);
    expect(bulk.invites).toHaveLength(1);
    expect(bulk.invites[0]).toMatchObject({ personName: "Joana Prado", clientIds: [w.padaria, w.oficina], emailed: true });
    expect(bulk.left).toEqual([{ clientId: w.clinica, reason: "sem_contato" }]);
    // Quem já tem alguém não é convidado de novo.
    outside.mails = [];
    expect(await inviteClients(w.id, [w.padaria, w.oficina], w.ana, FULL, minutes(5))).toEqual({ invites: [], left: [] });
    expect(outside.mails).toEqual([]);
  });

  it("o convite em lote não devolve um acesso encerrado: diz quem é, e quem convida decide olhando", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", folders: ["pessoal"], clientIds: [w.padaria] });
    await setPersonActive(w.id, joana.id, false, w.ana, FULL);
    const bulk = await inviteClients(w.id, [w.padaria, w.oficina], w.bruno, TEAM, NOW);
    const gone = { reason: "encerrado", name: "Joana Prado" };
    expect(bulk.invites).toEqual([]);
    expect(new Map(bulk.left.map(({ clientId, ...why }) => [clientId, why]))).toEqual(new Map([[w.padaria, gone], [w.oficina, gone]]));
    expect(outside.mails).toEqual([]);
    expect((await personOf(joana.id)).status).toBe("encerrado");
    // Um a um, com o nome na tela, dá: nasce um acesso novo, com as pastas escolhidas agora.
    const again = await grantAccess(w.id, { name: "Joana Prado", email: "joana@padaria.example", folders: ["pessoal"], clientIds: [w.padaria] }, w.bruno, TEAM, NOW);
    expect(again.existing).toBe(false);
    expect((await inviteClients(w.id, [w.oficina], w.bruno, TEAM, NOW)).invites).toMatchObject([{ personId: again.personId, clientIds: [w.padaria, w.oficina] }]);
  });

  it("trocar o e-mail derruba o convite e o código que foram para o antigo, e o novo já recebe o seu", async () => {
    const w = await world();
    const invited = await grantAccess(w.id, { name: "Joana", email: "antigo@padaria.example", clientIds: [w.padaria] }, w.ana, FULL, NOW);
    await sendLoginCode(w.app, "antigo@padaria.example", undefined, NOW);
    const code = outside.mails.at(-1)!.text.match(/\b\d{6}\b/)![0];
    outside.mails = [];
    const renewed = await editPerson(w.id, { id: invited.personId, name: "Joana Prado", email: "novo@padaria.example", folders: ["pessoal"], clientIds: [w.padaria, w.clinica] }, w.ana, FULL, minutes(1));
    expect(renewed).toMatchObject({ personId: invited.personId, email: "novo@padaria.example", emailed: true });
    expect(sentTo()).toEqual(["novo@padaria.example"]);
    expect(await personOf(invited.personId)).toMatchObject({ name: "Joana Prado", email: "novo@padaria.example", folders: ["pessoal"], clientIds: [w.padaria, w.clinica] });
    expect(await acceptInvite(w.app, tokenOf(invited.url), minutes(2))).toBeNull();
    expect(await enterWithCode(w.app, "novo@padaria.example", code, minutes(2))).toBeNull();

    const twin = await grantAccess(w.id, { name: "Rita", email: "rita@padaria.example", clientIds: [w.padaria] }, w.ana, FULL, NOW);
    await expect(editPerson(w.id, { id: twin.personId, name: "Rita", email: "novo@padaria.example", clientIds: [w.padaria] }, w.ana, FULL)).rejects.toThrow("Joana Prado já tem acesso com este contato");
    // A empresa que foi inativada continua na lista de quem a acompanhava, sem travar outras mudanças.
    await setOfficeClientStatus(w.id, w.clinica, "inativo", w.ana);
    expect(await editPerson(w.id, { id: invited.personId, name: "Joana", email: "novo@padaria.example", clientIds: [w.padaria, w.clinica] }, w.ana, FULL)).toBeNull();
    expect((await personOf(invited.personId)).clientIds).toEqual([w.padaria, w.clinica]);
  });

  it("corrigir o contato tira do app quem entrou pelo contato errado; as outras mudanças não tiram ninguém", async () => {
    const w = await world();
    const errado = { phone: "(88) 99911-2233", email: "errado@padaria.example" };
    const joana = await member(w, { ...errado, clientIds: [w.padaria] }, new Date());
    await createAppSession(w.slug, w.id, joana.id);
    await saveDevice(w.id, joana.id, { endpoint: "https://fcm.googleapis.com/fcm/send/errado", ...DEVICE, key: pushPublicKey() });
    const edit = (data: object) => editPerson(w.id, { id: joana.id, name: "Joana Prado", ...errado, clientIds: [w.padaria], ...data }, w.bruno, TEAM);
    // O mesmo celular, escrito de outro jeito, não é outro contato.
    expect(await edit({ name: "Joana Souza", phone: "+55 88 9911-2233", clientIds: [w.padaria, w.oficina] })).toBeNull();
    expect((await getAppContext(w.slug))?.person.name).toBe("Joana Souza");

    const invited = await edit({ email: "certo@padaria.example" });
    expect(await getAppContext(w.slug)).toBeNull();
    expect(await personOf(joana.id)).not.toHaveProperty("devices");
    // Ainda não entrou: não recebe aviso de documento até entrar com o contato certo.
    expect(await personOf(joana.id)).not.toHaveProperty("firstAccessAt");
    expect((await acceptInvite(w.app, tokenOf(invited!.url)))?.id).toBe(joana.id);
    await createAppSession(w.slug, w.id, joana.id);
    expect((await getAppContext(w.slug))?.person.id).toBe(joana.id);
    // Só o celular errado também conta: o convite pode ter ido por ele.
    expect(await edit({ email: "certo@padaria.example", phone: "(88) 97777-0000" })).toMatchObject({ phone: "(88) 97777-0000" });
    expect(await getAppContext(w.slug)).toBeNull();
  });

  it("mexer no acesso no instante em que a pessoa entra não apaga a entrada nem devolve o convite gasto", async () => {
    const joana = { name: "Joana", email: "joana@padaria.example" };
    const changes: Record<string, (w: World, id: string) => Promise<unknown>> = {
      editar: (w, id) => editPerson(w.id, { id, ...joana, clientIds: [w.padaria, w.oficina] }, w.ana, FULL, minutes(1)),
      acrescentar: (w) => grantAccess(w.id, { ...joana, clientIds: [w.oficina] }, w.ana, FULL, minutes(1)),
      "convidar vários": (w) => inviteClients(w.id, [w.oficina], w.ana, FULL, minutes(1)),
    };
    for (const [name, change] of Object.entries(changes)) {
      const w = await world();
      const { personId } = await grantAccess(w.id, { ...joana, clientIds: [w.padaria] }, w.ana, FULL, NOW);
      const used = (await personOf(personId)).invite!.hash;
      const { waiting } = await docdb.runTransaction(async (tx) => {
        // A entrada no meio do caminho: a pessoa está travada, e a mudança já leu como ela era antes.
        const ref = col(COLLECTIONS.partnerAppPeople).doc(personId);
        await tx.get(ref);
        const waiting = change(w, personId);
        await pause(100);
        tx.update(ref, { invite: FieldValue.delete(), firstAccessAt: minutes(1).toISOString() });
        return { waiting };
      });
      await waiting;
      const after = await personOf(personId);
      expect(after, name).toMatchObject({ clientIds: [w.padaria, w.oficina], firstAccessAt: minutes(1).toISOString() });
      expect(after.invite?.hash, name).not.toBe(used);
    }
  });

  it("outro escritório não muda, não convida de novo nem encerra o acesso de uma pessoa daqui", async () => {
    const [w, other] = [await world(), await world()];
    const person = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await expect(editPerson(other.id, { id: person.id, name: "Outra", email: "outra@x.example", clientIds: [other.padaria] }, other.ana, FULL)).rejects.toThrow("Pessoa não encontrada");
    await expect(reinvite(other.id, person.id, other.ana, FULL)).rejects.toThrow("Pessoa não encontrada");
    await expect(setPersonActive(other.id, person.id, false, other.ana, FULL)).rejects.toThrow("Pessoa não encontrada");
    expect((await personOf(person.id)).status).toBe("ativo");
  });
});

describe("entrar", () => {
  it("o convite serve uma vez, por sete dias, só no app que o criou", async () => {
    const [w, other] = [await world(), await world()];
    const invited = await grantAccess(w.id, { name: "Joana", email: "joana@padaria.example", clientIds: [w.padaria] }, w.ana, FULL, NOW);
    const token = tokenOf(invited.url);
    expect(await acceptInvite(other.app, token, NOW)).toBeNull();
    expect(await acceptInvite(w.app, "qualquer-coisa", NOW)).toBeNull();
    expect(await acceptInvite(w.app, token, days(INVITE_DAYS))).toBeNull();
    const [a, b] = await Promise.all([acceptInvite(w.app, token, NOW), acceptInvite(w.app, token, NOW)]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(await personOf(invited.personId)).toMatchObject({ firstAccessAt: NOW.toISOString(), lastAccessAt: NOW.toISOString() });
    expect((await personOf(invited.personId)).invite).toBeUndefined();
  });

  it("o código vai só a quem tem acesso, vale dez minutos e uma vez, e morre depois de cinco erros", async () => {
    const w = await world();
    await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const send = async (now: Date) => {
      outside.mails = [];
      await sendLoginCode(w.app, "JOANA@padaria.example", "contato@alfa.example", now);
      return outside.mails[0]?.text.match(/\b\d{6}\b/)?.[0];
    };
    await sendLoginCode(w.app, "estranho@padaria.example", undefined, NOW);
    expect(outside.mails).toEqual([]);

    const code = (await send(NOW))!;
    expect(outside.mails[0]).toMatchObject({ to: ["joana@padaria.example"], subject: `${code} é o seu código de entrada` });
    expect(await send(minutes(0.5))).toBeUndefined();
    const wrong = code === "000000" ? "111111" : "000000";
    expect(await enterWithCode(w.app, "joana@padaria.example", wrong, minutes(1))).toBeNull();
    expect(await enterWithCode(w.app, "outra@padaria.example", code, minutes(1))).toBeNull();
    expect((await enterWithCode(w.app, "joana@padaria.example", code, minutes(1)))?.name).toBe("Joana Prado");
    expect(await enterWithCode(w.app, "joana@padaria.example", code, minutes(1))).toBeNull();

    const late = (await send(minutes(5)))!;
    expect(await enterWithCode(w.app, "joana@padaria.example", late, minutes(15))).toBeNull();
    const guessed = (await send(minutes(20)))!;
    for (let i = 0; i < CODE_ATTEMPTS; i++) expect(await enterWithCode(w.app, "joana@padaria.example", guessed === "000000" ? "111111" : "000000", minutes(21))).toBeNull();
    expect(await enterWithCode(w.app, "joana@padaria.example", guessed, minutes(21))).toBeNull();
  });

  it("o app inteiro tem um limite de códigos por dia: pedir em massa não vira uma enxurrada de e-mails", async () => {
    const w = await world();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await update<ClientApp>(COLLECTIONS.partnerApps, w.slug, { codes: { day: "2026-12-10", count: APP_CODES_PER_DAY - 1 } });
    const ask = async (now: Date) => {
      await sendLoginCode(w.app, "joana@padaria.example", undefined, now);
      return outside.mails.length;
    };
    expect([await ask(NOW), await ask(minutes(5)), await ask(minutes(10))]).toEqual([1, 1, 1]);
    // Mudar a marca não zera a conta; o dia seguinte, sim.
    await saveApp(w.id, { name: "Alfa", slug: w.slug, color: "#0f766e" }, w.ana, minutes(11));
    expect(await ask(minutes(15))).toBe(1);
    expect(await ask(days(1))).toBe(2);
    expect((await appOf(w.id))?.codes).toEqual({ day: "2026-12-11", count: 1 });
  });

  it("a mesma pessoa em dois escritórios entra em cada um com o seu código", async () => {
    const [w, other] = [await world(), await world()];
    const here = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const there = await member(other, { email: "joana@padaria.example", clientIds: [other.padaria] });
    await sendLoginCode(w.app, "joana@padaria.example", undefined, NOW);
    const code = outside.mails[0].text.match(/\b\d{6}\b/)![0];
    expect(await enterWithCode(other.app, "joana@padaria.example", code, NOW)).toBeNull();
    expect((await enterWithCode(w.app, "joana@padaria.example", code, NOW))?.id).toBe(here.id);
    expect(there.id).not.toBe(here.id);
  });

  it("anota a visita no máximo uma vez por hora", async () => {
    const w = await world();
    const person = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await registerVisit(person, minutes(30));
    expect((await personOf(person.id)).lastAccessAt).toBe(NOW.toISOString());
    await registerVisit(person, minutes(61));
    expect((await personOf(person.id)).lastAccessAt).toBe(minutes(61).toISOString());
    expect(await appUsage(w.id)).toEqual({ slug: w.slug, people: 1, using: 1 });
  });
});

describe("sessão", () => {
  it("vê as empresas ativas dela, em ordem; inativar uma ou encerrar o acesso vale no próximo toque", async () => {
    const w = await world();
    const person = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria, w.oficina] }, new Date());
    await createAppSession(w.slug, w.id, person.id);
    const ctx = (await getAppContext(w.slug))!;
    expect(ctx.clients.map((c) => c.tradeName)).toEqual(["Oficina Boa Vista", "Padaria Central"]);
    expect(ctx).toMatchObject({ renew: false, preview: undefined, person: { id: person.id } });

    await setOfficeClientStatus(w.id, w.oficina, "inativo", w.ana);
    expect([...(await getAppContext(w.slug))!.clientIds]).toEqual([w.padaria]);
    await setOfficeClientStatus(w.id, w.padaria, "inativo", w.ana);
    expect(await getAppContext(w.slug)).toBeNull();
    await setOfficeClientStatus(w.id, w.padaria, "ativo", w.ana);

    await saveDevice(w.id, person.id, { endpoint: "https://fcm.googleapis.com/fcm/send/joana", ...DEVICE, key: pushPublicKey() });
    await setPersonActive(w.id, person.id, false, w.ana, FULL);
    expect(await getAppContext(w.slug)).toBeNull();
    await expect(requireAppPage(w.slug)).rejects.toThrow(`REDIRECT /app/${w.slug}/entrar`);
    await expect(requireAppAction(w.slug)).rejects.toThrow("Seu acesso expirou");
    expect(await requireAppRequest(w.slug, "ler")).toEqual({ error: "Seu acesso expirou. Entre de novo.", status: 401 });

    // Devolvido o acesso, a sessão antiga não volta: é preciso um convite novo.
    await setPersonActive(w.id, person.id, true, w.ana, FULL);
    expect(await getAppContext(w.slug)).toBeNull();
    expect((await personOf(person.id)).devices).toBeUndefined();
    const again = await reinvite(w.id, person.id, w.ana, FULL);
    expect((await acceptInvite(w.app, tokenOf(again.url)))?.id).toBe(person.id);
    await createAppSession(w.slug, w.id, person.id);
    expect((await getAppContext(w.slug))?.person.id).toBe(person.id);
  });

  it("não devolve o acesso se outra pessoa já entra com o mesmo contato", async () => {
    const w = await world();
    const first = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await setPersonActive(w.id, first.id, false, w.ana, FULL);
    await member(w, { name: "Joana Nova", email: "joana@padaria.example", clientIds: [w.padaria] });
    await expect(setPersonActive(w.id, first.id, true, w.ana, FULL)).rejects.toThrow("Joana Nova já tem acesso com este contato");
  });

  it("a sessão de um app não abre outro, nem com o cookie copiado", async () => {
    const [w, other] = [await world(), await world()];
    const person = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] }, new Date());
    await createAppSession(w.slug, w.id, person.id);
    expect(await getAppContext(other.slug)).toBeNull();
    // Assinado pelo servidor, mas com a pessoa de um escritório no endereço do outro.
    jar.set(APP_SESSION_COOKIE, sealAppSession({ slug: other.slug, officeId: w.id, personId: person.id }));
    expect(await getAppContext(other.slug)).toBeNull();
    jar.set(APP_SESSION_COOKIE, sealAppSession({ slug: other.slug, officeId: other.id, personId: person.id }));
    expect(await getAppContext(other.slug)).toBeNull();
  });

  it("quem usa tem o acesso renovado depois de um mês; sair apaga", async () => {
    const w = await world();
    const person = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] }, days(-60, new Date()));
    jar.set(APP_SESSION_COOKIE, sealAppSession({ slug: w.slug, officeId: w.id, personId: person.id }, Date.now() - 31 * 86_400_000));
    expect((await getAppContext(w.slug))?.renew).toBe(true);
    await clearAppSession(w.slug);
    expect(await getAppContext(w.slug)).toBeNull();
  });
});

describe("pasta reservada", () => {
  const session = async (w: World, person: AppPerson) => {
    await createAppSession(w.slug, w.id, person.id);
    return async () => [...((await getAppContext(w.slug))?.hidden ?? ["fora do app"])].sort();
  };

  it("só o responsável a libera, e o acesso recomeça: ninguém da equipe fica dentro com um link antigo", async () => {
    const w = await world();
    await ownFolders(w);
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] }, new Date());
    const hidden = await session(w, joana);
    expect(await hidden()).toEqual(["f_socios"]);
    const edit = (data: { folders: string[] | null; reserved?: boolean }, who: World["ana"], access: typeof FULL) => editPerson(w.id, { id: joana.id, name: "Joana Prado", email: "joana@padaria.example", clientIds: [w.padaria], ...data }, who, access);
    await expect(edit({ folders: null, reserved: true }, w.bruno, TEAM)).rejects.toThrow("Só o responsável pelo escritório libera as pastas reservadas");
    await expect(edit({ folders: ["fiscal", "f_socios"] }, w.bruno, TEAM)).rejects.toThrow("Pasta não encontrada");

    const renewed = await edit({ folders: null, reserved: true }, w.ana, FULL);
    expect(renewed).toMatchObject({ personId: joana.id, emailed: true });
    expect(await hidden()).toEqual(["fora do app"]);
    await acceptInvite(w.app, tokenOf(renewed!.url));
    expect(await (await session(w, joana))()).toEqual([]);

    // Quem não é responsável não mexe mais neste acesso, por caminho nenhum: o link abriria a pasta.
    const denied = "Só o responsável pelo escritório muda o acesso de Joana Prado";
    await expect(edit({ folders: null }, w.bruno, TEAM)).rejects.toThrow(denied);
    await expect(reinvite(w.id, joana.id, w.bruno, TEAM)).rejects.toThrow(denied);
    await expect(grantAccess(w.id, { name: "Joana Prado", email: "joana@padaria.example", clientIds: [w.oficina] }, w.bruno, TEAM)).rejects.toThrow(denied);
    outside.mails = [];
    expect(await inviteClients(w.id, [w.oficina], w.bruno, TEAM)).toEqual({ invites: [], left: [{ clientId: w.oficina, reason: "responsavel", name: "Joana Prado" }] });
    expect(outside.mails).toEqual([]);
    // Encerrar pode: só fecha. Devolver, não.
    await setPersonActive(w.id, joana.id, false, w.bruno, TEAM);
    await expect(setPersonActive(w.id, joana.id, true, w.bruno, TEAM)).rejects.toThrow(denied);
    await setPersonActive(w.id, joana.id, true, w.ana, FULL);

    // Deixar de liberar não tira a pessoa do app: ela só passa a ver menos.
    const back = await reinvite(w.id, joana.id, w.ana, FULL);
    await acceptInvite(w.app, tokenOf(back.url));
    const again = await session(w, joana);
    expect(await again()).toEqual([]);
    expect(await edit({ folders: null }, w.ana, FULL)).toBeNull();
    expect(await again()).toEqual(["f_socios"]);
  });

  it("a pasta que fica reservada depois some na hora e volta se for reaberta, mesmo que o acesso tenha mudado no meio", async () => {
    const w = await world();
    await ownFolders(w);
    const rita = await member(w, { name: "Rita", email: "rita@padaria.example", folders: ["pessoal", "f_contratos"], clientIds: [w.padaria] }, new Date());
    const hidden = await session(w, rita);
    expect(await hidden()).toEqual(["f_socios"]);
    await saveFolder(w.id, { id: "f_contratos", name: "Contratos", restricted: true }, w.ana);
    expect(await hidden()).toEqual(["f_contratos", "f_socios"]);
    // Bruno muda outra coisa. A tela dele não mostra a pasta, e ela não sai da lista por isso.
    expect(await editPerson(w.id, { id: rita.id, name: "Rita Lima", email: "rita@padaria.example", folders: ["pessoal", "fiscal"], clientIds: [w.padaria] }, w.bruno, TEAM)).toBeNull();
    expect(await personOf(rita.id)).toMatchObject({ name: "Rita Lima", folders: ["pessoal", "fiscal", "f_contratos"] });
    // Dar a ela outra empresa, com as pastas que a tela mostra, é o mesmo acesso.
    expect(await grantAccess(w.id, { name: "Rita", email: "rita@padaria.example", folders: ["fiscal", "pessoal"], clientIds: [w.oficina] }, w.bruno, TEAM)).toMatchObject({ personId: rita.id, existing: true });
    await saveFolder(w.id, { id: "f_contratos", name: "Contratos", restricted: false }, w.ana);
    expect(await hidden()).toEqual(["f_socios"]);
  });

  it("aviso, resumo do dia e pedido que se repete só chegam a quem foi liberado", async () => {
    const w = await world();
    await ownFolders(w);
    await member(w, { name: "Rita", email: "rita@padaria.example", clientIds: [w.padaria] }, days(-20));
    const id = await driveFile(w, { name: "Pró-labore.pdf", folder: "f_socios" });
    const guide = await publishFiles(w.id, [{ id, dueDate: "2026-12-11" }], w.ana, FULL, days(-3));
    const asks = await createAsks(w.id, { title: "Recibo de retirada", folder: "f_socios", competence: null, dueDate: "2026-12-12", clientIds: [w.padaria] }, w.ana, FULL, days(-3));
    const rule = { title: "Retirada do mês", folder: "f_socios", recurrence: "mensal", due: { kind: "dia", day: 18, adjust: "postergar", monthsAfter: 1 }, audience: { mode: "filtro", regimes: [], tags: [], clientIds: [] } } satisfies AskRuleInput;
    expect(await saveAskRule(w.id, undefined, rule, w.ana, FULL, NOW)).toMatchObject({ created: 0 });
    const tell = async () => {
      outside.mails = [];
      await tellPublished(w.id, guide.fresh, days(-3));
      await tellAsks(w.id, asks, days(-3));
      await sweepAppDigests(NOW, { officeIds: [w.id] });
      return sentTo();
    };
    expect(await tell()).toEqual([]);
    await member(w, { email: "joana@padaria.example", reserved: true, clientIds: [w.padaria] }, days(-20));
    expect(await tell()).toEqual(["joana@padaria.example", "joana@padaria.example", "joana@padaria.example"]);
    expect(await syncOfficeAsks(w.id, NOW)).toMatchObject({ created: 1 });
  });
});

describe("ver como o cliente", () => {
  it("mostra o que ele vê e não grava nada; a sessão de verdade continua lá", async () => {
    const w = await world();
    const person = await member(w, { email: "joana@padaria.example", folders: ["pessoal"], clientIds: [w.padaria, w.oficina] }, new Date());
    await createAppSession(w.slug, w.id, person.id);
    await createAppPreview({ slug: w.slug, officeId: w.id, clientId: w.oficina, by: w.ana.id });
    const all = (await getAppContext(w.slug))!;
    expect(all).toMatchObject({ preview: { clientId: w.oficina }, person: { id: "previa" } });
    expect([...all.clientIds]).toEqual([w.oficina]);
    await expect(requireAppAction(w.slug)).rejects.toThrow("Aqui nada pode ser alterado");
    expect(await requireAppRequest(w.slug, "gravar")).toMatchObject({ status: 403 });
    expect(await requireAppRequest(w.slug, "ler")).toHaveProperty("preview");

    await createAppPreview({ slug: w.slug, officeId: w.id, clientId: w.padaria, personId: person.id, by: w.ana.id });
    expect((await getAppContext(w.slug))?.person).toMatchObject({ id: person.id, folders: ["pessoal"] });

    await clearAppSession(w.slug, "previa");
    const own = (await getAppContext(w.slug))!;
    expect(own.preview).toBeUndefined();
    expect(own.person.id).toBe(person.id);
  });

  it("para quem não é responsável, a pasta reservada continua reservada; para quem saiu do escritório, não abre", async () => {
    const w = await world();
    await ownFolders(w);
    const open = async (by: string) => {
      await createAppPreview({ slug: w.slug, officeId: w.id, clientId: w.padaria, by });
      return getAppContext(w.slug);
    };
    expect([...(await open(w.ana.id))!.hidden]).toEqual([]);
    expect([...(await open(w.bruno.id))!.hidden]).toEqual(["f_socios"]);
    await update<PartnerMembership>(COLLECTIONS.partnerMemberships, membershipId(w.id, w.bruno.id), { status: "revogado" } as never);
    expect(await getAppContext(w.slug)).toBeNull();
    expect(jar.has(APP_PREVIEW_COOKIE)).toBe(true);
  });
});

describe("pedidos", () => {
  const rule = (patch: Partial<AskRuleInput> = {}): AskRuleInput => ({ title: "Extrato bancário", folder: "contabil", recurrence: "mensal", due: { kind: "dia", day: 18, adjust: "postergar", monthsAfter: 1 }, audience: { mode: "filtro", regimes: [], tags: [], clientIds: [] }, ...patch });

  it("pede a vários clientes de uma vez, só do escritório e ativos, em pasta que quem pede vê", async () => {
    const [w, other] = [await world(), await world()];
    await ownFolders(w);
    const input = { title: " Contrato social ", folder: "societario", competence: null, dueDate: "2026-12-15", clientIds: [w.padaria, w.oficina, w.padaria] };
    const made = await createAsks(w.id, input, w.bruno, TEAM, NOW);
    expect(made).toHaveLength(2);
    expect(made[0]).toMatchObject({ title: "Contrato social", status: "aberto", month: "2026-12", log: [{ byName: "Bruno", text: "Fez o pedido" }] });
    await expect(createAsks(w.id, { ...input, clientIds: [other.padaria] }, w.bruno, TEAM, NOW)).rejects.toThrow("não está mais ativo");
    await expect(createAsks(w.id, { ...input, folder: "f_socios" }, w.bruno, TEAM, NOW)).rejects.toThrow("Pasta não encontrada");
    await expect(createAsks(w.id, { ...input, dueDate: "2026-12-09" }, w.bruno, TEAM, NOW)).rejects.toThrow("não pode ser no passado");
    expect(await createAsks(w.id, { ...input, folder: "f_socios", clientIds: [w.padaria] }, w.ana, FULL, NOW)).toHaveLength(1);
  });

  it("a regra pede a quem tem alguém no app, não duplica, e sobrevive a duas varreduras ao mesmo tempo", async () => {
    const w = await world();
    const saved = await saveAskRule(w.id, undefined, rule(), w.ana, FULL, NOW);
    expect(saved).toMatchObject({ created: 0 });
    await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const both = await Promise.all([syncOfficeAsks(w.id, NOW), syncOfficeAsks(w.id, NOW)]);
    expect(both.map((r) => r.created).sort()).toEqual([0, 1]);
    const [ask] = await asksOf(w);
    expect(ask).toMatchObject({ id: ruleAskId(saved.id, CNPJ, "2026-11"), clientId: w.padaria, competence: "2026-11", dueDate: "2026-12-18", ruleId: saved.id });
    expect(await syncOfficeAsks(w.id, NOW)).toEqual({ created: 0, updated: 0, removed: 0 });
    // Quem vê só outra pasta não conta: ninguém leria o pedido.
    await member(w, { name: "Rita", email: "rita@clinica.example", folders: ["pessoal"], clientIds: [w.clinica] });
    expect(await syncOfficeAsks(w.id, NOW)).toMatchObject({ created: 0 });
  });

  it("mudar a regra acerta o que ninguém respondeu; o respondido fica como está", async () => {
    const w = await world();
    await member(w, { email: "joana@padaria.example", clientIds: [w.padaria, w.oficina] });
    const { id } = await saveAskRule(w.id, undefined, rule(), w.ana, FULL, NOW);
    const answered = ruleAskId(id, CNPJ, "2026-11");
    await answerAsk(w.id, answered, { kind: "nao_tenho", reason: "sem conta no banco" }, { kind: "cliente", id: "ap_x", name: "Joana" }, NOW);
    expect(await saveAskRule(w.id, id, rule({ title: "Extrato de todas as contas" }), w.ana, FULL, NOW)).toMatchObject({ created: 0, updated: 1, removed: 0 });
    const byId = new Map((await asksOf(w)).map((a) => [a.id, a]));
    expect(byId.get(answered)).toMatchObject({ title: "Extrato bancário", status: "dispensado", closedByClient: true });
    expect(byId.get(ruleAskId(id, CNPJ2, "2026-11"))).toMatchObject({ title: "Extrato de todas as contas" });

    // Pausar retira o que está em aberto; reativar cria de novo, sem mexer no respondido.
    expect(await setAskRuleActive(w.id, id, false, w.ana, FULL, NOW)).toMatchObject({ removed: 1 });
    expect(await setAskRuleActive(w.id, id, true, w.ana, FULL, NOW)).toMatchObject({ created: 1 });
    // Inativar o cliente, também.
    await setOfficeClientStatus(w.id, w.oficina, "inativo", w.ana);
    expect(await syncOfficeAsks(w.id, NOW)).toMatchObject({ removed: 1 });
    // Excluir a regra deixa só o que o cliente respondeu.
    await removeAskRule(w.id, id, w.ana, FULL, NOW);
    expect((await asksOf(w)).map((a) => a.id)).toEqual([answered]);
  });

  it("a regra de pasta reservada não existe para quem não é responsável", async () => {
    const w = await world();
    await ownFolders(w);
    const { id } = await saveAskRule(w.id, undefined, rule({ folder: "f_socios" }), w.ana, FULL, NOW);
    await expect(saveAskRule(w.id, id, rule(), w.bruno, TEAM, NOW)).rejects.toThrow("não encontrado");
    await expect(removeAskRule(w.id, id, w.bruno, TEAM, NOW)).rejects.toThrow("não encontrado");
  });

  it("os pedidos prontos entram uma vez, cada um para quem interessa", async () => {
    const w = await world();
    await member(w, { email: "joana@padaria.example", clientIds: [w.padaria, w.oficina, w.clinica] });
    const added = await addStarterAsks(w.id, ["extrato", "folha", "faturamento_mei"], w.ana, new Date("2026-12-15T12:00:00Z"));
    expect(added.rules).toBe(3);
    const titles = (await asksOf(w)).map((a) => [a.title, a.clientId]);
    // "Informações para a folha" de dezembro só para quem tem folha; os outros já venceram em dezembro.
    expect(titles).toEqual([["Informações para a folha", w.padaria]]);
    await expect(addStarterAsks(w.id, ["extrato"], w.ana, NOW)).rejects.toThrow("ainda não tem");
  });

  it("responder por escrito, devolver, receber por fora e excluir", async () => {
    const w = await world();
    const actor = { kind: "cliente" as const, id: "ap_x", name: "Joana" };
    const [a, b] = await createAsks(w.id, { title: "Quanto vendeu", folder: "fiscal", competence: "2026-11", dueDate: "2026-12-15", clientIds: [w.padaria, w.oficina] }, w.bruno, TEAM, NOW);
    expect(await answerAsk(w.id, a.id, { kind: "escrever", text: "Vendi R$ 5.000" }, actor, NOW)).toMatchObject({ status: "recebido", answer: "Vendi R$ 5.000", closedByName: "Joana" });
    await expect(removeAsks(w.id, [a.id], w.bruno, TEAM)).rejects.toThrow("já respondeu");

    const back = await changeAsks(w.id, [a.id, b.id], { kind: "devolver", reason: "Faltou separar por nota" }, w.bruno, TEAM, NOW);
    expect(back.changed.map((x) => x.id)).toEqual([a.id]);
    expect(back.refused).toEqual([{ title: "Quanto vendeu", reason: "O cliente ainda não respondeu este pedido." }]);
    expect(await answerAsk(w.id, a.id, { kind: "receber", fileIds: ["arq1"] }, actor, NOW)).toMatchObject({ status: "recebido", fileIds: ["arq1"] });
    await changeAsks(w.id, [b.id], { kind: "receber_fora" }, w.bruno, TEAM, NOW);
    await changeAsks(w.id, [b.id], { kind: "reabrir" }, w.bruno, TEAM, NOW);
    expect(await removeAsks(w.id, [b.id], w.bruno, TEAM)).toBe(1);
    expect((await asksOf(w)).map((x) => x.id)).toEqual([a.id]);

    const other = await world();
    await expect(changeAsks(other.id, [a.id], { kind: "dispensar" }, other.ana, FULL, NOW)).rejects.toThrow("Pedido não encontrado");
    await expect(removeAsks(other.id, [a.id], other.ana, FULL)).rejects.toThrow("Pedido não encontrado");
    await expect(answerAsk(other.id, a.id, { kind: "escrever", text: "x" }, actor, NOW)).rejects.toThrow("não existe mais");
  });

  it("a varredura só passa por quem tem o módulo ligado", async () => {
    const [w, off] = [await world(), await world()];
    for (const x of [w, off]) {
      await member(x, { email: "joana@padaria.example", clientIds: [x.padaria] });
      await saveAskRule(x.id, undefined, rule(), x.ana, FULL, new Date("2026-11-02T12:00:00Z"));
      await docdb.sql()`delete from interos.partner_app_asks where data->>'officeId' = ${x.id}`;
    }
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, off.id, { submodules: ["meus-clientes", "documentos"] });
    expect(await sweepAppAsks(NOW, { officeIds: [w.id, off.id] })).toMatchObject({ offices: 1, failed: 0, pending: 0, created: 1 });
    expect(await syncOfficeAsks(off.id, NOW)).toEqual({ created: 0, updated: 0, removed: 0 });
    expect(await asksOf(off)).toEqual([]);
  });
});

describe("documentos no app", () => {
  it("publicar avisa uma vez; corrigir a guia guarda o que o cliente já fez", async () => {
    const w = await world();
    const id = await driveFile(w, {});
    const first = await publishFiles(w.id, [{ id, dueDate: "2026-12-18", amount: 350.5 }], w.bruno, TEAM, NOW);
    expect(first).toMatchObject({ changed: 1, refused: [] });
    expect(first.fresh.map((f) => f.id)).toEqual([id]);
    await markSeen(await fileOf(id), { name: "Joana" }, NOW);
    await markSeen(await fileOf(id), { name: "Rita" }, minutes(5));
    await markPaid(w.id, id, true, { name: "Joana" }, NOW);
    const fixed = await publishFiles(w.id, [{ id, dueDate: "2026-12-21", amount: 350.5 }], w.bruno, TEAM, NOW);
    expect(fixed).toMatchObject({ changed: 1, fresh: [] });
    expect((await fileOf(id)).app).toMatchObject({ dueDate: "2026-12-21", seenByName: "Joana", seenAt: NOW.toISOString(), paidByName: "Joana" });
    await markPaid(w.id, id, false, { name: "Joana" }, NOW);
    expect((await fileOf(id)).app?.paidAt).toBeUndefined();
    await changeFiles(w.id, [id], { kind: "despublicar" }, w.bruno, TEAM, NOW);
    await expect(markPaid(w.id, id, true, { name: "Joana" }, NOW)).rejects.toThrow("não está mais no app");
  });

  it("não vai para o app: arquivo do escritório, de outro escritório, de pasta reservada ou de cliente inativo", async () => {
    const [w, other] = [await world(), await world()];
    await ownFolders(w);
    const [own, foreign, hidden, idle, good] = [await driveFile(w, { clientId: null }), await driveFile(other, {}), await driveFile(w, { folder: "f_socios" }), await driveFile(w, { clientId: w.oficina }), await driveFile(w, {})];
    await setOfficeClientStatus(w.id, w.oficina, "inativo", w.ana);
    const out = await publishFiles(w.id, [own, foreign, hidden, idle, good].map((id) => ({ id })), w.bruno, TEAM, NOW);
    expect(out.fresh.map((f) => f.id)).toEqual([good]);
    expect(out.refused.map((r) => r.reason)).toEqual(["Este arquivo é do escritório. Escolha o cliente antes de pôr no app.", "Arquivo não encontrado. Recarregue a página.", "Arquivo não encontrado. Recarregue a página.", "Este cliente está inativo: o app não abre para ele."]);
    expect((await fileOf(foreign)).inApp).toBeUndefined();
    await expect(publishFiles(w.id, [{ id: idle }], w.ana, FULL, NOW)).rejects.toThrow("está inativo");
    const noDue = await driveFile(w, {});
    await publishFiles(w.id, [{ id: noDue }], w.bruno, TEAM, NOW);
    await expect(markPaid(w.id, noDue, true, { name: "Joana" }, NOW)).rejects.toThrow("não tem vencimento");
  });

  it("avisa cada pessoa uma vez, por um canal só, e só do que ela pode ver", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria, w.clinica] });
    await member(w, { name: "Rita", email: "rita@clinica.example", folders: ["pessoal"], clientIds: [w.clinica] });
    await member(w, { name: "Caio", phone: "88 98888-0000", clientIds: [w.padaria] });
    // Convidada que ainda não entrou: não recebe nada.
    await grantAccess(w.id, { name: "Lia", email: "lia@padaria.example", clientIds: [w.padaria] }, w.ana, FULL, NOW);
    outside.mails = [];
    const [das, holerite] = [await driveFile(w, {}), await driveFile(w, { clientId: w.clinica, folder: "pessoal", name: "Holerite.pdf" })];
    const { fresh } = await publishFiles(w.id, [{ id: das, dueDate: "2026-12-18", amount: 350.5 }, { id: holerite }], w.bruno, TEAM, NOW);
    expect(await tellPublished(w.id, fresh, NOW)).toEqual({ pushed: 0, emailed: 2 });
    const byTo = new Map(outside.mails.map((m) => [m.to[0], m]));
    expect([...byTo.keys()].sort()).toEqual(["joana@padaria.example", "rita@clinica.example"]);
    expect(byTo.get("joana@padaria.example")).toMatchObject({ subject: "2 documentos novos" });
    expect(byTo.get("joana@padaria.example")!.text).toContain("DAS · Vence em 18/12 · Padaria Central");
    // Quem acompanha uma empresa só não precisa ler o nome dela.
    expect(byTo.get("rita@clinica.example")!.subject).toBe("Documento novo: Holerite");
    expect(byTo.get("rita@clinica.example")!.text).toContain(`https://sistema.example/app/${w.slug}/documentos/${holerite}`);
    expect(byTo.get("rita@clinica.example")!.text).not.toContain("Clínica Vida");
    // Sem prazo, valor ou empresa a dizer, a mensagem não fica com um buraco no meio.
    expect(byTo.get("rita@clinica.example")!.text).toMatch(/^Documento novo: Holerite\n\nVer o documento: /);

    // Com aviso ligado no aparelho, vai para ele, e não por e-mail. O aparelho que cancelou é esquecido.
    const [alive, dead] = ["vivo", "morto"].map((x) => `https://fcm.googleapis.com/fcm/send/${w.id}-${x}`);
    for (const endpoint of [alive, dead]) await saveDevice(w.id, joana.id, { endpoint, ...DEVICE, key: pushPublicKey() });
    outside.gone.add(dead);
    outside.mails = [];
    expect(await tellPublished(w.id, fresh.slice(0, 1), NOW)).toEqual({ pushed: 1, emailed: 0 });
    expect(outside.pushes.sort()).toEqual([dead, alive].sort());
    expect((await personOf(joana.id)).devices?.map((d) => d.endpoint)).toEqual([alive]);
    await dropDevice(w.id, alive);
    expect((await personOf(joana.id)).devices).toEqual([]);
  });

  it("um aparelho avisa uma pessoa só do escritório: a última que o ligou", async () => {
    const [w, other] = [await world(), await world()];
    const [joana, rita] = [await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] }), await member(w, { name: "Rita", email: "rita@padaria.example", folders: ["pessoal"], clientIds: [w.padaria] })];
    const vizinho = await member(other, { email: "joana@padaria.example", clientIds: [other.padaria] });
    const device = { endpoint: `https://fcm.googleapis.com/fcm/send/${w.id}-balcao`, ...DEVICE, key: pushPublicKey() };
    const holders = async () => (await Promise.all([joana, rita, vizinho].map((p) => personOf(p.id)))).filter((p) => p.devices?.length).map((p) => p.id);
    await saveDevice(w.id, joana.id, device);
    // No mesmo navegador, o app de outro escritório tem a sua própria pessoa.
    await saveDevice(other.id, vizinho.id, device);
    await saveDevice(w.id, rita.id, device);
    expect(await holders()).toEqual([rita.id, vizinho.id]);
    // A guia da Joana não aparece no aparelho que ficou com a Rita: vai por e-mail.
    const { fresh } = await publishFiles(w.id, [{ id: await driveFile(w, {}) }], w.ana, FULL, NOW);
    expect(await tellPublished(w.id, fresh, NOW)).toEqual({ pushed: 0, emailed: 1 });
    expect([sentTo(), outside.pushes]).toEqual([["joana@padaria.example"], []]);
    await dropDevice(w.id, device.endpoint);
    expect(await holders()).toEqual([vizinho.id]);
    await expect(saveDevice(other.id, rita.id, device)).rejects.toThrow("Pessoa não encontrada");
  });

  it("sem módulo ligado ou com a empresa inativa, ninguém é avisado", async () => {
    const w = await world();
    await member(w, { email: "joana@padaria.example", clientIds: [w.padaria, w.clinica] });
    const id = await driveFile(w, {});
    const { fresh } = await publishFiles(w.id, [{ id }], w.ana, FULL, NOW);
    const asks = await createAsks(w.id, { title: "Contrato", folder: "societario", competence: null, dueDate: "2026-12-15", clientIds: [w.padaria] }, w.ana, FULL, NOW);
    await setOfficeClientStatus(w.id, w.padaria, "inativo", w.ana);
    expect(await tellPublished(w.id, fresh, NOW)).toEqual({ pushed: 0, emailed: 0 });
    expect(await tellAsks(w.id, asks, NOW)).toEqual({ pushed: 0, emailed: 0 });
    await setOfficeClientStatus(w.id, w.padaria, "ativo", w.ana);
    await update<PartnerOffice>(COLLECTIONS.partnerOffices, w.id, { submodules: ["documentos"] });
    expect(await tellPublished(w.id, fresh, NOW)).toEqual({ pushed: 0, emailed: 0 });
    expect(outside.mails).toEqual([]);
  });

  it("pedido novo ou devolvido abre direto na tela de mandar", async () => {
    const w = await world();
    await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const [ask] = await createAsks(w.id, { title: "Extrato bancário", note: "Todas as contas.", folder: "contabil", competence: "2026-11", dueDate: "2026-12-11", clientIds: [w.padaria] }, w.ana, FULL, NOW);
    await tellAsks(w.id, [ask], NOW);
    expect(outside.mails[0]).toMatchObject({ subject: "Precisamos de: Extrato bancário de 11/2026" });
    expect(outside.mails[0].text).toContain("Todas as contas.\nPara amanhã");
    expect(outside.mails[0].text).toContain(`/app/${w.slug}/enviar/${ask.id}`);
    await tellAsks(w.id, [{ ...ask, returned: { at: "", byName: "Ana", reason: "Faltou a conta da Caixa" } }], NOW);
    expect(outside.mails[1].subject).toBe("Faltou algo em: Extrato bancário de 11/2026");
    expect(outside.mails[1].text).toContain("Faltou a conta da Caixa");
  });
});

describe("solicitações", () => {
  const client = (person: AppPerson): TicketAuthor => ({ side: "cliente", actor: { kind: "cliente", id: person.id, name: person.name }, access: TEAM });
  const office = (actor: World["ana"], access = TEAM): TicketAuthor => ({ side: "escritorio", actor, access });

  it("chega a quem cuida do departamento naquele cliente; a resposta cala o sino e avisa quem abriu", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria, w.oficina] });
    await member(w, { name: "Paulo", email: "paulo@padaria.example", clientIds: [w.padaria] });
    const ticket = await openTicket(w.id, { clientId: w.padaria, kind: "guia", text: "A guia do DAS venceu. Preciso de outra.", fileIds: [] }, client(joana), NOW);
    expect(ticket).toMatchObject({ department: "fiscal", waiting: "escritorio", personId: joana.id, subject: "A guia do DAS venceu", unread: { escritorio: true, cliente: false } });
    await noticeTicket(w.id, ticket, NOW);
    // Bruno cuida do fiscal da Padaria.
    expect(await noticesOf(w)).toMatchObject([{ partnerUserId: w.bruno.id, kind: "app_solicitacao", title: "Padaria Central: A guia do DAS venceu", href: `/portal-contador/app?aba=solicitacoes&id=${ticket.id}` }]);

    const answered = await replyTicket(w.id, ticket.id, { text: "Segue a guia nova.", fileIds: [], close: true }, office(w.bruno), minutes(10));
    expect(answered).toMatchObject({ status: "concluida", assigneeId: w.bruno.id, closedByName: "Bruno", unread: { cliente: true, escritorio: false } });
    await settleTicket(w.id, ticket.id);
    expect((await noticesOf(w))[0].readAt).toBeTruthy();
    expect(await tellTicket(w.id, answered)).toEqual({ pushed: 0, emailed: 1 });
    expect(outside.mails[0]).toMatchObject({ to: ["joana@padaria.example"], subject: "Concluída: A guia do DAS venceu" });
    expect(outside.mails[0].text).toContain("Segue a guia nova.\nPadaria Central");

    // Responder reabre, e o mesmo aviso volta a pedir atenção.
    const again = await replyTicket(w.id, ticket.id, { text: "O código não funciona", fileIds: [] }, client(joana), minutes(20));
    expect(again).toMatchObject({ status: "aberta", waiting: "escritorio", closedAt: undefined });
    await noticeTicket(w.id, again, minutes(20));
    const notices = await noticesOf(w);
    expect(notices).toHaveLength(1);
    expect(notices[0].readAt).toBeUndefined();
  });

  it("aberta pelo escritório, chega a quem vê o departamento; sem dono no cliente, o sino toca para os responsáveis", async () => {
    const w = await world();
    await member(w, { email: "joana@padaria.example", clientIds: [w.clinica] });
    const rita = await member(w, { name: "Rita", email: "rita@clinica.example", folders: ["pessoal"], clientIds: [w.clinica] });
    const about = await openTicket(w.id, { clientId: w.clinica, kind: "empresa", subject: "Alvará", text: "Seu alvará vence em janeiro.", fileIds: [] }, office(w.ana), NOW);
    expect(about).toMatchObject({ assigneeId: w.ana.id, waiting: "cliente", unread: { cliente: true } });
    await tellTicket(w.id, about);
    expect(sentTo()).toEqual(["joana@padaria.example"]);
    const ticket = await openTicket(w.id, { clientId: w.clinica, kind: "funcionario", text: "Férias da Marta em janeiro", fileIds: [] }, client(rita), NOW);
    await noticeTicket(w.id, ticket, NOW);
    expect((await noticesOf(w)).map((n) => n.partnerUserId)).toEqual([w.ana.id]);
  });

  it("o anexo do escritório aparece no app; o de outro cliente ou de outra pessoa é recusado", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const ticket = await openTicket(w.id, { clientId: w.padaria, kind: "guia", text: "Preciso da guia", fileIds: [] }, client(joana), NOW);
    const [guia, alheio] = [await driveFile(w, { name: "DAS novo.pdf" }), await driveFile(w, { clientId: w.oficina })];
    const answered = await replyTicket(w.id, ticket.id, { text: "", fileIds: [guia] }, office(w.bruno), NOW);
    expect(answered.messages.at(-1)).toMatchObject({ text: "", files: [{ id: guia, name: "DAS novo.pdf" }] });
    expect(await fileOf(guia)).toMatchObject({ inApp: true, ticketIds: [ticket.id] });
    await expect(replyTicket(w.id, ticket.id, { text: "", fileIds: [alheio] }, office(w.bruno), NOW)).rejects.toThrow("não está mais disponível");
    // O cliente só anexa o que ele mesmo mandou.
    await expect(replyTicket(w.id, ticket.id, { text: "", fileIds: [guia] }, client(joana), NOW)).rejects.toThrow("não está mais disponível");
    expect((await fileOf(alheio)).inApp).toBeUndefined();
  });

  it("o documento de pasta reservada só entra na conversa se alguém nela o vê no app", async () => {
    const w = await world();
    await ownFolders(w);
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const ticket = await openTicket(w.id, { clientId: w.padaria, kind: "empresa", text: "Preciso do recibo da retirada", fileIds: [] }, client(joana), NOW);
    const id = await driveFile(w, { name: "Pró-labore.pdf", folder: "f_socios" });
    const answer = (who: TicketAuthor) => replyTicket(w.id, ticket.id, { text: "Segue.", fileIds: [id] }, who, NOW);
    await expect(answer(office(w.ana, FULL))).rejects.toThrow("“Pró-labore.pdf” está numa pasta reservada, que ninguém desta conversa vê no app");
    // Bruno nem alcança o arquivo, e a recusa não diz o nome dele.
    await expect(answer(office(w.bruno))).rejects.toThrow("Um dos anexos não está mais disponível");
    expect((await fileOf(id)).inApp).toBeUndefined();
    // Quem abriu é quem lê a resposta: outra pessoa liberada na mesma empresa não basta.
    await member(w, { name: "Paulo", email: "paulo@padaria.example", reserved: true, clientIds: [w.padaria] });
    await expect(answer(office(w.ana, FULL))).rejects.toThrow("pasta reservada");
    await update<AppPerson>(COLLECTIONS.partnerAppPeople, joana.id, { reserved: true });
    expect((await answer(office(w.ana, FULL))).messages.at(-1)?.files).toEqual([{ id, name: "Pró-labore.pdf" }]);
  });

  it("mandar de novo o que já chegou não repete, nem com os dois envios juntos", async () => {
    const w = await world();
    const [joana, paulo] = [await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] }), await member(w, { name: "Paulo", email: "paulo@padaria.example", clientIds: [w.padaria] })];
    const [first, second] = ["a".repeat(32), "b".repeat(32)];
    const start = (person: AppPerson) => openTicket(w.id, { clientId: w.padaria, kind: "duvida", text: "Onde vejo o alvará?", fileIds: [], requestId: first }, client(person), NOW);
    const [one, two] = await Promise.all([start(joana), start(joana)]);
    expect(two.id).toBe(one.id);
    const answer = () => replyTicket(w.id, one.id, { text: "É urgente", fileIds: [], requestId: second }, client(joana), minutes(1));
    await Promise.all([answer(), answer()]);
    // A resposta da primeira se perdeu na rede: o mesmo envio devolve a conversa como está, sem recomeçá-la.
    expect((await start(joana)).messages.map((m) => m.text)).toEqual(["Onde vejo o alvará?", "É urgente"]);
    // O número é de quem mandou: repetido por outra pessoa, não alcança a conversa dela.
    const other = await start(paulo);
    expect(other).toMatchObject({ personId: paulo.id, messages: [{ byName: "Paulo" }] });
    expect((await list<AppTicket>(COLLECTIONS.partnerAppTickets, { where: [["officeId", "==", w.id]] })).map((t) => t.id).sort()).toEqual([one.id, other.id].sort());
  });

  it("o limite de solicitações abertas vale mesmo com várias chegando juntas", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    await batchSet(Array.from({ length: MAX_OPEN_TICKETS - 1 }, (_, i) => ({ collection: COLLECTIONS.partnerAppTickets, id: `${w.id}_sol_${i}`, data: { organizationId: joana.organizationId, officeId: w.id, clientId: w.padaria, personId: joana.id, status: "aberta" } })));
    const results = await Promise.allSettled(["1", "2", "3"].map((n) => openTicket(w.id, { clientId: w.padaria, kind: "duvida", text: `Dúvida ${n}`, fileIds: [] }, client(joana), NOW)));
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected", "rejected"]);
    expect(String(results.find((r) => r.status === "rejected")?.reason)).toContain("Você já tem muitas solicitações abertas");
    // O limite é da pessoa: não impede o escritório de falar com a empresa.
    expect((await openTicket(w.id, { clientId: w.padaria, kind: "empresa", text: "Seu alvará vence.", fileIds: [] }, office(w.ana), NOW)).waiting).toBe("cliente");
  });

  it("a guia nova na resposta entra em Para pagar no lugar da vencida; a paga continua", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const late = async (name: string) => {
      const id = await driveFile(w, { name });
      await publishFiles(w.id, [{ id, dueDate: "2026-12-04", amount: 901.33 }], w.ana, FULL, days(-20));
      const ticket = await openTicket(w.id, { clientId: w.padaria, kind: "guia", text: `Guia atualizada: ${name}`, fileIds: [], aboutFile: { id, name } }, client(joana), NOW);
      return { id, ticketId: ticket.id };
    };
    const [vencida, paga, mantida] = [await late("DAS.pdf"), await late("DARF.pdf"), await late("FGTS.pdf")];
    const info = { dueDate: "2026-12-18", amount: 40.42, payCode: "84890000000-2 40420162201-5 80605190429-2 58603411122-0" };

    const nova = await driveFile(w, { name: "DAS novo.pdf" });
    const refused = replyTicket(w.id, vencida.ticketId, { text: "", fileIds: [nova], guides: [{ id: nova, ...info, payCode: "123" }], replaces: true }, office(w.bruno), NOW);
    await expect(refused).rejects.toThrow("não confere");
    expect(await fileOf(vencida.id)).toMatchObject({ inApp: true });
    // O cliente não tira do app o que é do escritório.
    const foto = await driveFile(w, { name: "Comprovante.pdf", fromClient: true, inApp: true, uploadedById: joana.id, app: { at: NOW.toISOString(), byName: "Joana Prado" } });
    await replyTicket(w.id, vencida.ticketId, { text: "E aí?", fileIds: [foto], guides: [{ id: foto, ...info }], replaces: true }, client(joana), NOW);
    expect(await fileOf(vencida.id)).toMatchObject({ inApp: true });
    expect((await fileOf(foto)).app?.dueDate).toBeUndefined();

    await replyTicket(w.id, vencida.ticketId, { text: "Segue", fileIds: [nova], guides: [{ id: nova, ...info }], replaces: true, close: true }, office(w.bruno), minutes(1));
    expect(await fileOf(nova)).toMatchObject({ inApp: true, ticketIds: [vencida.ticketId], app: { ...info, payCode: "848900000002404201622015806051904292586034111220", byName: "Bruno" } });
    const out = await fileOf(vencida.id);
    expect([out.status, out.inApp, out.app, out.log.at(-1)?.text]).toEqual(["ativo", undefined, undefined, "Tirou do app do cliente"]);

    // Entre o escritório abrir a conversa e responder, o cliente marcou como paga: a prova do pagamento não some.
    await markPaid(w.id, paga.id, true, joana, NOW);
    const [outra, recibo] = [await driveFile(w, { name: "DARF novo.pdf" }), await driveFile(w, { name: "Como pagar.pdf" })];
    await replyTicket(w.id, paga.ticketId, { text: "Segue", fileIds: [outra], guides: [{ id: outra, ...info }], replaces: true }, office(w.bruno), minutes(1));
    expect(await fileOf(paga.id)).toMatchObject({ inApp: true, app: { paidByName: "Joana Prado" } });
    // Sem pedir a troca, a antiga fica; e o anexo que não é guia entra só como documento.
    await replyTicket(w.id, mantida.ticketId, { text: "Dá para pagar no banco.", fileIds: [recibo] }, office(w.bruno), minutes(1));
    expect(await fileOf(mantida.id)).toMatchObject({ inApp: true });
    expect((await fileOf(recibo)).app).toEqual({ at: minutes(1).toISOString(), byName: "Bruno" });
  });

  it("trocar de departamento troca quem cuida; vira tarefa uma vez só", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const ticket = await openTicket(w.id, { clientId: w.padaria, kind: "duvida", text: "Como registro um funcionário?", fileIds: [] }, client(joana), NOW);
    expect(await changeTicket(w.id, ticket.id, { kind: "atribuir", assigneeId: w.bruno.id }, office(w.ana), NOW)).toMatchObject({ assigneeId: w.bruno.id });
    await expect(changeTicket(w.id, ticket.id, { kind: "atribuir", assigneeId: `pu_${RUN}_ninguem` }, office(w.ana), NOW)).rejects.toThrow("não tem acesso ativo");
    const moved = await changeTicket(w.id, ticket.id, { kind: "departamento", department: "pessoal" }, office(w.ana), NOW);
    expect(moved).toMatchObject({ department: "pessoal", assigneeId: undefined });

    const task = await taskFromTicket(w.id, ticket.id, { title: "Registrar funcionário", department: "pessoal", dueDate: "2026-12-15" }, w.ana, NOW);
    expect((await getById<AppTicket>(COLLECTIONS.partnerAppTickets, ticket.id))?.taskId).toBe(task.id);
    await expect(taskFromTicket(w.id, ticket.id, { title: "De novo", department: "pessoal", dueDate: "2026-12-15" }, w.ana, NOW)).rejects.toThrow("já tem uma tarefa");

    const other = await world();
    await expect(replyTicket(other.id, ticket.id, { text: "oi", fileIds: [] }, office(other.ana), NOW)).rejects.toThrow("Solicitação não encontrada");
    await expect(changeTicket(other.id, ticket.id, { kind: "concluir" }, office(other.ana), NOW)).rejects.toThrow("Solicitação não encontrada");
    await expect(taskFromTicket(other.id, ticket.id, { title: "Alheia", department: "pessoal", dueDate: "2026-12-15" }, other.ana, NOW)).rejects.toThrow("Solicitação não encontrada");
  });

  it("duas pessoas criando a tarefa ao mesmo tempo: nasce uma, ligada à conversa", async () => {
    const w = await world();
    const joana = await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
    const ticket = await openTicket(w.id, { clientId: w.padaria, kind: "guia", text: "Preciso da guia", fileIds: [] }, client(joana), NOW);
    const results = await Promise.allSettled([w.ana, w.bruno].map((who) => taskFromTicket(w.id, ticket.id, { title: `Refazer a guia (${who.name})`, department: "fiscal", dueDate: "2026-12-15" }, who, NOW)));
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(String(results.find((r) => r.status === "rejected")?.reason)).toContain("já tem uma tarefa");
    const tasks = await list<OfficeTask>(COLLECTIONS.partnerTasks, { where: [["officeId", "==", w.id]] });
    expect(tasks.map((t) => t.id)).toEqual([(await getById<AppTicket>(COLLECTIONS.partnerAppTickets, ticket.id))?.taskId]);
    // Excluída a tarefa, a conversa pode virar outra.
    await docdb.runTransaction(async (tx) => tx.delete(col(COLLECTIONS.partnerTasks).doc(tasks[0].id)));
    expect((await taskFromTicket(w.id, ticket.id, { title: "Refazer", department: "fiscal", dueDate: "2026-12-15" }, w.ana, NOW)).title).toBe("Refazer");
  });

  it("documentos e respostas do cliente: um aviso por assunto, sempre com o total", async () => {
    const w = await world();
    const sent: Partial<DriveFile> = { fromClient: true, inApp: true, uploadedById: "ap_x", app: { at: NOW.toISOString(), byName: "Joana" } };
    await driveFile(w, { ...sent, name: "Nota 1.pdf" });
    await noticeClientFiles(w.id, w.padaria, "fiscal", NOW);
    expect(await noticesOf(w)).toMatchObject([{ partnerUserId: w.bruno.id, kind: "app_documento", title: "Padaria Central mandou 1 documento", body: "Nota 1.pdf" }]);
    await driveFile(w, { ...sent, name: "Nota 2.pdf" });
    // O anexo de uma conversa não entra na conta: a conversa já avisou.
    await driveFile(w, { ...sent, name: "Anexo.pdf", ticketIds: ["t1"] });
    await noticeClientFiles(w.id, w.padaria, "fiscal", minutes(5));
    expect(await noticesOf(w)).toMatchObject([{ title: "Padaria Central mandou 2 documentos" }]);
    const [ask] = await createAsks(w.id, { title: "Quanto vendeu", folder: "fiscal", competence: "2026-11", dueDate: "2026-12-15", clientIds: [w.padaria] }, w.ana, FULL, NOW);
    await noticeAskAnswer(w.id, ask, "Vendi R$ 5.000", NOW);
    expect((await noticesOf(w)).map((n) => n.title)).toContain("Padaria Central respondeu: Quanto vendeu de 11/2026");
  });
});

describe("resumo do dia", () => {
  it("uma mensagem por pessoa, com o que pagar e o que mandar; a segunda rodada do dia não repete", async () => {
    const w = await world();
    await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] }, days(-20));
    await member(w, { name: "Rita", email: "rita@padaria.example", folders: ["pessoal"], clientIds: [w.padaria] }, days(-20));
    await grantAccess(w.id, { name: "Lia", email: "lia@padaria.example", clientIds: [w.padaria] }, w.ana, FULL, days(-20));
    outside.mails = [];
    await createAsks(w.id, { title: "Extrato bancário", folder: "contabil", competence: "2026-11", dueDate: "2026-12-12", clientIds: [w.padaria] }, w.ana, FULL, days(-5));
    const id = await driveFile(w, {});
    await publishFiles(w.id, [{ id, dueDate: "2026-12-11", amount: 350.5 }], w.ana, FULL, days(-3));
    const run = (now: Date) => sweepAppDigests(now, { officeIds: [w.id] });
    expect(await run(NOW)).toMatchObject({ offices: 1, failed: 0, emailed: 1 });
    expect(outside.mails).toHaveLength(1);
    expect(outside.mails[0]).toMatchObject({ to: ["joana@padaria.example"], subject: "1 guia para pagar e 1 documento para mandar" });
    expect(outside.mails[0].text).toMatch(/Pagar: DAS · Vence amanhã · R\$\s350,50\nMandar: Extrato bancário de 11\/2026 · Até 12\/12/);
    outside.mails = [];
    expect(await run(minutes(30))).toMatchObject({ emailed: 0 });
    // Paga a guia e respondido o pedido, o dia seguinte não tem o que lembrar.
    await markPaid(w.id, id, true, { name: "Joana" }, NOW);
    const [ask] = await asksOf(w);
    await changeAsks(w.id, [ask.id], { kind: "receber_fora" }, w.ana, FULL, NOW);
    expect(await run(days(1))).toMatchObject({ emailed: 0 });
    expect(outside.mails).toEqual([]);
  });

  it("duas varreduras ao mesmo tempo mandam uma mensagem só, e o que a regra pede depois fica para amanhã", async () => {
    const w = await world();
    await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] }, days(-20));
    await publishFiles(w.id, [{ id: await driveFile(w, {}), dueDate: "2026-12-11" }], w.ana, FULL, days(-3));
    const runs = await Promise.all([NOW, NOW, minutes(1)].map((now) => sweepAppDigests(now, { officeIds: [w.id] })));
    expect(runs.reduce((sum, r) => sum + r.emailed, 0)).toBe(1);
    expect(sentTo()).toEqual(["joana@padaria.example"]);
    const [ask] = await createAsks(w.id, { title: "Extrato bancário", folder: "contabil", competence: "2026-11", dueDate: "2026-12-20", clientIds: [w.padaria] }, w.ana, FULL, minutes(10));
    await update<AppAsk>(COLLECTIONS.partnerAppAsks, ask.id, { ruleId: "regra" });
    expect(await sweepAppDigests(minutes(30), { officeIds: [w.id] })).toMatchObject({ emailed: 0 });
    expect(await sweepAppDigests(days(1), { officeIds: [w.id] })).toMatchObject({ emailed: 1 });
  });

  it("em fim de semana e feriado não sai; o que caiu neles vai no dia útil seguinte", async () => {
    const w = await world();
    await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] }, days(-20));
    await createAsks(w.id, { title: "Extrato bancário", folder: "contabil", competence: "2026-11", dueDate: "2026-12-13", clientIds: [w.padaria] }, w.ana, FULL, days(-8));
    const run = (day: string) => sweepAppDigests(new Date(`${day}T12:00:00Z`), { officeIds: [w.id] });
    // Sexta: dois dias antes do prazo cairiam nela.
    expect(await run("2026-12-11")).toMatchObject({ emailed: 1 });
    expect(await run("2026-12-13")).toMatchObject({ closed: true, emailed: 0 });
    expect(await run("2026-12-25")).toMatchObject({ closed: true });
    outside.mails = [];
    expect(await run("2026-12-14")).toMatchObject({ emailed: 1 });
    expect(outside.mails[0]).toMatchObject({ subject: "Falta mandar: Extrato bancário de 11/2026" });
    expect(outside.mails[0].text).toContain("Atrasado desde 13/12");
  });
});

it("nenhum evento da auditoria leva nome de cliente ou de pessoa", async () => {
  const w = await world();
  await member(w, { email: "joana@padaria.example", clientIds: [w.padaria] });
  await createAsks(w.id, { title: "Contrato social", folder: "societario", competence: null, dueDate: "2026-12-15", clientIds: [w.padaria] }, w.ana, FULL, NOW);
  const events = JSON.stringify(await list(COLLECTIONS.events, { where: [["entityType", "==", "partner_office"], ["entityId", "==", w.id]] }));
  expect(events).toContain("partner.app_changed");
  for (const secret of ["Joana", "joana@", "Padaria", "Contrato social"]) expect(events).not.toContain(secret);
});
