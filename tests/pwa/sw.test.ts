/** Service worker: o app de um escritório (/app/<endereço>) tem marca própria, e os avisos abrem a janela certa. */
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const ORIGIN = "https://interos.example";
const CODE = readFileSync("public/sw.js", "utf8");

interface FakeClient {
  url: string;
  focus: ReturnType<typeof vi.fn>;
  navigate: ReturnType<typeof vi.fn>;
}
const fakeClient = (path: string, controlled = true): FakeClient => ({ url: `${ORIGIN}${path}`, focus: vi.fn(async () => undefined), navigate: vi.fn(async () => (controlled ? undefined : Promise.reject(new TypeError("não controlada")))) });

function worker(clients: FakeClient[] = []) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const showNotification = vi.fn(async () => undefined);
  const openWindow = vi.fn(async () => undefined);
  const self = {
    location: new URL(ORIGIN),
    addEventListener: (name: string, handler: (event: unknown) => void) => (handlers[name] = handler),
    registration: { showNotification },
    clients: { matchAll: async () => clients, openWindow, claim: async () => undefined },
    skipWaiting: async () => undefined,
  };
  const caches = { open: async () => ({ match: async (path: string) => (path === "/offline" ? new Response("página do INTEROS") : undefined) }) };
  runInContext(CODE, createContext({ self, caches, URL, Response, Promise, fetch: async () => Promise.reject(new TypeError("sem rede")) }));
  /** Dispara o evento e espera o que ele pôs em `waitUntil` ou `respondWith`. */
  const fire = async (name: string, event: Record<string, unknown>): Promise<unknown> => {
    let work: unknown;
    const keep = (p: unknown) => (work = p);
    handlers[name]({ ...event, waitUntil: keep, respondWith: keep });
    return await work;
  };
  const push = (payload: unknown) => fire("push", { data: { json: () => payload, text: () => "" } });
  const click = (url: string) => fire("notificationclick", { notification: { close: () => undefined, data: { url } } });
  const offline = async (path: string) => ((await fire("fetch", { request: { method: "GET", mode: "navigate", url: `${ORIGIN}${path}` } })) as Response).text();
  return { push, click, offline, showNotification, openWindow };
}

describe("service worker", () => {
  it("sem internet: o app do escritório mostra a página neutra, e o INTEROS, a dele", async () => {
    const { offline } = worker();
    const page = await offline("/app/alfa/documentos");
    expect(page).toContain("Sem internet");
    expect(page).not.toMatch(/interos|intercert/i);
    expect(await offline("/portal-contador")).toBe("página do INTEROS");
    // Endereço parecido não é o app.
    expect(await offline("/aplicativos")).toBe("página do INTEROS");
  });

  it("aviso do app sai com o ícone do escritório, sem o do INTEROS, e substitui o anterior do mesmo assunto", async () => {
    const { push, showNotification } = worker();
    await push({ title: "DAS 11/2026", body: "Vence dia 20", url: "/app/alfa/documentos/1", icon: "/app/alfa/icone/192", tag: "doc-1" });
    expect(showNotification).toHaveBeenCalledWith("DAS 11/2026", { body: "Vence dia 20", icon: "/app/alfa/icone/192", tag: "doc-1", renotify: true, data: { url: "/app/alfa/documentos/1" } });
    await push({ title: "Conversa", body: "Nova", url: "/conversas/1" });
    expect(showNotification).toHaveBeenLastCalledWith("Conversa", { body: "Nova", icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", data: { url: "/conversas/1" } });
  });

  it("tocar no aviso usa a janela do mesmo escritório; sem ela, abre outra", async () => {
    const [interos, beta, alfa] = [fakeClient("/meu-dia"), fakeClient("/app/beta"), fakeClient("/app/alfa/conta")];
    const open = worker([interos, beta, alfa]);
    await open.click("/app/alfa/enviar");
    expect(alfa.focus).toHaveBeenCalled();
    expect(alfa.navigate).toHaveBeenCalledWith(`${ORIGIN}/app/alfa/enviar`);
    expect(interos.navigate).not.toHaveBeenCalled();
    expect(open.openWindow).not.toHaveBeenCalled();

    const closed = worker([interos, beta]);
    await closed.click("/app/alfa/enviar");
    expect(beta.navigate).not.toHaveBeenCalled();
    expect(closed.openWindow).toHaveBeenCalledWith(`${ORIGIN}/app/alfa/enviar`);

    await closed.click("/conversas/1");
    expect(interos.navigate).toHaveBeenCalledWith(`${ORIGIN}/conversas/1`);
  });

  it("janela que não aceita ser levada: abre outra", async () => {
    const { click, openWindow } = worker([fakeClient("/app/alfa", false)]);
    await click("/app/alfa/enviar");
    expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/app/alfa/enviar`);
  });
});
