/**
 * Modelos do WhatsApp e a conta em uso (npm run test:db), com a Meta simulada (fetch): nada sai para a rede.
 * Trocou o WABA ID: os modelos da conta nova são lidos na hora, e os da outra ficam desativados até ela voltar.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDocdb, docdb } from "@/server/docdb";
import { create, getById } from "@/server/db";
import { COLLECTIONS, type MessageTemplate } from "@/domain/types";
import { getTemplate, listTemplates, saveTemplate, syncTemplatesFromMeta, templateId, usableTemplates } from "@/server/conversations/templates";
import { runCentralSweep } from "@/server/conversations/scheduler";
import { saveWhatsappSetup } from "@/server/conversations/whatsapp-setup";

const RUN = `wt${Date.now().toString(36)}`;
const ACTOR = { id: `${RUN}_ana`, name: "Ana Teste" };
const [OLD, NEW] = ["70001", "70002"];
const nameOf = (short: string) => `${RUN}_${short}`;
const idOf = (short: string) => templateId(nameOf(short), "pt_BR");

/** O que cada conta tem na Meta, e a conta do número que envia. */
let accounts: Record<string, string[]>;
let owner: string;
/** Endereço da página seguinte que a lista devolve. */
let nextPage: string | undefined;
const json = (body: unknown) => new Response(JSON.stringify(body));
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url.includes("?fields=health_status")) return json({ health_status: { entities: [{ entity_type: "WABA", id: owner }] } });
  const phones = /\/(\d+)\/phone_numbers\?/.exec(url)?.[1];
  if (phones) return json({ data: phones === owner ? [{ id: "111" }] : [] });
  const account = /\/(\d+)\/message_templates/.exec(url)?.[1] ?? "";
  if (init?.method === "POST") {
    const { name } = JSON.parse(String(init.body)) as { name: string };
    accounts[account].push(name);
    return json({ id: `${account}.${name}`, status: "PENDING" });
  }
  return json({ data: accounts[account].map((name) => ({ id: `${account}.${name}`, name, language: "pt_BR", status: "APPROVED", category: "UTILITY", components: [{ type: "BODY", text: "Olá, {{1}}!" }] })), paging: { next: nextPage } });
});

const useAccount = (businessAccountId: string) => saveWhatsappSetup({ label: "", displayPhone: "", appId: "", phoneNumberId: "111", businessAccountId }, ACTOR);
/** Um modelo da conta, criado há mais de uma hora. */
const old = (short: string, over: Partial<MessageTemplate> = {}) =>
  create<MessageTemplate>(COLLECTIONS.messageTemplates, { name: nameOf(short), language: "pt_BR", category: "utilidade", status: "aprovado", body: "Olá, {{1}}!", variables: ["contato"], context: "conversa", metaId: `${OLD}.${nameOf(short)}`, createdAt: new Date(Date.now() - 2 * 3600_000).toISOString(), ...over } as never, idOf(short));
/** Os que valem na conta em uso. */
const mine = async () => (await listTemplates()).filter((t) => t.name.startsWith(RUN) && t.status !== "desativado").map((t) => t.name.slice(RUN.length + 1));
const draft = (short: string): Parameters<typeof saveTemplate>[0] => ({ name: nameOf(short), category: "utilidade", context: "conversa", body: "Olá, {{1}}! Tudo bem?", variables: ["contato"] });

const clean = async () => {
  await docdb.sql()`delete from interos.message_templates where data->>'name' like ${`${RUN}%`}`;
  await docdb.sql()`delete from interos.channel_connections where id = 'whatsapp'`;
};
beforeAll(() => {
  vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "tok");
  vi.stubGlobal("fetch", fetchMock);
});
beforeEach(async () => {
  await clean();
  accounts = { [OLD]: [nameOf("boleto")], [NEW]: [nameOf("novo")] };
  owner = NEW;
  nextPage = undefined;
  await create(COLLECTIONS.channelConnections, { kind: "whatsapp", phoneNumberId: "111", businessAccountId: OLD } as never, "whatsapp");
});
afterEach(() => fetchMock.mockClear());
afterAll(async () => {
  await clean();
  await docdb.sql()`delete from interos.events where data->>'actorId' = ${ACTOR.id}`;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await closeDocdb();
});

describe("conta trocada", () => {
  it("lê os modelos da conta nova na hora; o da outra deixa de valer, e volta com ela do jeito que estava", async () => {
    await old("boleto");
    expect(await mine()).toEqual(["boleto"]);
    await useAccount(NEW);
    expect(await mine()).toEqual(["novo"]);
    expect(await getTemplate(idOf("boleto"))).toMatchObject({ status: "desativado", rejectedReason: "Não está na conta do WhatsApp configurada" });
    expect((await usableTemplates("conversa")).map((t) => t.name)).not.toContain(nameOf("boleto"));
    await useAccount(OLD);
    expect(await mine()).toEqual(["boleto"]);
    const back = await getTemplate(idOf("boleto"));
    expect(back).toMatchObject({ variables: ["contato"], status: "aprovado" });
    expect(back?.rejectedReason).toBeUndefined();
    // Mesma conta: salvar os outros dados só confere o envio, sem ler os modelos de novo.
    fetchMock.mockClear();
    await useAccount(OLD);
    expect(fetchMock.mock.calls.filter(([url]) => url.includes("message_templates"))).toEqual([]);
  });

  it("recém-criado, rascunho e lista pela metade: ninguém é desativado", async () => {
    await old("recente", { createdAt: new Date().toISOString() });
    await old("rascunho", { metaId: undefined, status: "rascunho" });
    await syncTemplatesFromMeta();
    expect(await mine()).toEqual(["boleto", "rascunho", "recente"]);
    await old("antigo");
    nextPage = "https://outro.com/";
    await syncTemplatesFromMeta();
    expect(await mine()).toContain("antigo");
    nextPage = undefined;
    await syncTemplatesFromMeta();
    expect(await mine()).not.toContain("antigo");
  });

  it("o agendador lê a cada execução enquanto há modelo em análise; sem nenhum, de hora em hora", async () => {
    const sweep = async () => (await runCentralSweep()).steps.find((s) => s.step === "modelos do WhatsApp")?.summary;
    try {
      await sweep();
      expect(await sweep()).toBe("sincronizados há menos de 1 h");
      await old("em_analise", { status: "em_analise", createdAt: new Date().toISOString() });
      expect(await sweep()).toBe("1 modelo(s) lido(s) da Meta");
    } finally {
      await docdb.sql()`update interos.settings set data = data #- '{value,templatesSyncedAt}' where data->'value' ? 'templatesSyncedAt'`;
    }
  });

  it("modelo novo só na conta do número que envia", async () => {
    await expect(saveTemplate(draft("outro"))).rejects.toThrow("Usar a conta certa");
    expect(accounts[OLD]).toEqual([nameOf("boleto")]);
    expect(await getById(COLLECTIONS.messageTemplates, idOf("outro"))).toBeNull();
    await useAccount(NEW);
    expect(await saveTemplate(draft("outro"))).toMatchObject({ sentToMeta: true, template: { status: "em_analise", metaId: `${NEW}.${nameOf("outro")}` } });
    expect(accounts[NEW]).toEqual([nameOf("novo"), nameOf("outro")]);
  });
});
