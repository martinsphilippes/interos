/** Tela acesa durante um lote: pede ao navegador, pede de novo ao voltar para a aba, solta no fim e nunca derruba o lote. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { keepScreenAwake } from "@/lib/keep-awake";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function browser(request?: () => Promise<{ release: () => Promise<void> }>) {
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: "visible",
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  };
  vi.stubGlobal("document", doc);
  vi.stubGlobal("navigator", request ? { wakeLock: { request } } : {});
  return { doc, listeners, back: () => listeners.forEach((l) => l()) };
}

afterEach(() => vi.unstubAllGlobals());

describe("keepScreenAwake", () => {
  it("pede a tela, pede de novo quando a aba volta e solta no fim", async () => {
    const release = vi.fn(async () => undefined);
    const request = vi.fn(async () => ({ release }));
    const { doc, listeners, back } = browser(request);
    const letSleep = keepScreenAwake();
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    doc.visibilityState = "hidden";
    back();
    expect(request).toHaveBeenCalledTimes(1);
    doc.visibilityState = "visible";
    back();
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    letSleep();
    await flush();
    expect(release).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  it("solta a tela que só chegou depois do fim", async () => {
    const release = vi.fn(async () => undefined);
    let give: (l: { release: () => Promise<void> }) => void = () => undefined;
    browser(() => new Promise((resolve) => (give = resolve)));
    const letSleep = keepScreenAwake();
    letSleep();
    give({ release });
    await flush();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("sem suporte ou com o pedido negado, segue sem lançar", async () => {
    browser();
    keepScreenAwake()();
    browser(async () => {
      throw new Error("NotAllowedError");
    });
    const letSleep = keepScreenAwake();
    await flush();
    expect(() => letSleep()).not.toThrow();
  });
});
