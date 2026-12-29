/** Ações chamadas das telas do portal: a internet que cai vira aviso, e o que é do Next segue o caminho dele. */
import { redirect } from "next/navigation";
import { describe, expect, it, vi } from "vitest";
import { CONNECTION_LOST } from "@/components/files/stored-file-transfer";
import { callAction, inTurns } from "@/components/portal-contador/use-run";

describe("callAction", () => {
  it("devolve o que a ação respondeu, certo ou errado", async () => {
    expect(await callAction(async () => ({ ok: true, data: 3 }))).toEqual({ ok: true, data: 3 });
    expect(await callAction(async () => ({ ok: false, error: "Já excluído." }))).toEqual({ ok: false, error: "Já excluído." });
  });

  it("pedido que não chegou ao servidor vira aviso de conexão", async () => {
    expect(await callAction(() => Promise.reject(new TypeError("Failed to fetch")))).toEqual({ ok: false, error: CONNECTION_LOST });
  });

  it("deixa passar o desvio para o login e a troca de versão", async () => {
    await expect(callAction(async () => redirect("/portal-contador/entrar"))).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
    const old = Object.assign(new Error("qualquer"), { name: "UnrecognizedActionError" });
    await expect(callAction(() => Promise.reject(old))).rejects.toBe(old);
  });
});

describe("ação que leva mais de uma chamada", () => {
  it("repete até acabar, soma as notas e guarda o que só a primeira resposta diz", async () => {
    const answers = [
      { ok: true as const, data: { created: 2, failed: ["x"], done: false, notes: 500 } },
      { ok: true as const, data: { created: 0, failed: [], done: false, notes: 500 } },
      { ok: true as const, data: { created: 0, failed: [], done: true, notes: 34 } },
    ];
    const action = vi.fn(async () => answers.shift()!);
    expect(await inTurns(action)({ officeId: "o" })).toEqual({ ok: true, data: { created: 2, failed: ["x"], done: true, notes: 1034 } });
    expect(action).toHaveBeenCalledTimes(3);
  });

  it("para no erro", async () => {
    const answers = [{ ok: true as const, data: { done: false, notes: 500 } }, { ok: false as const, error: "Tente de novo." }];
    const action = vi.fn(async () => answers.shift()!);
    expect(await inTurns(action)({})).toEqual({ ok: false, error: "Tente de novo." });
    expect(action).toHaveBeenCalledTimes(2);
  });
});
