/**
 * Rodada pelo WhatsApp do aparelho (tela «Enviar boletos»; src/components/finance/device-run.ts): a próxima conversa
 * já pronta, uma resposta por conversa e nada perdido quando a rede cai ou a página fecha.
 */
import { describe, expect, it } from "vitest";
import type { ActionResult } from "@/domain/types";
import type { DeviceConversation, DeviceStep, DeviceStepResult } from "@/server/finance/boleto-send";
import { AHEAD, createDeviceRun, DOUBLE_TAP_MS, READY_STALE_MS } from "@/components/finance/device-run";

const conversation = (id: string): DeviceConversation => ({ id, client: id.toUpperCase(), contact: "Dono", phone: "", amount: 1, dueDate: "", app: `whatsapp://${id}`, ios: "", web: "", at: "" });

function setup(options: { refuse?: string[]; saved?: string } = {}) {
  let clock = 1_000_000;
  let box = options.saved ?? "";
  let answer: "ok" | "rede" | "recusa" = "ok";
  let gate: Promise<void> | null = null;
  const steps: DeviceStep[] = [];
  const opened: string[] = [];
  const timers: (() => void)[] = [];
  const run = createDeviceRun({
    step: async (step): Promise<ActionResult<DeviceStepResult>> => {
      steps.push(Object.fromEntries(Object.entries(step).filter(([, ids]) => ids?.length)));
      await gate;
      if (answer === "rede") throw new TypeError("Failed to fetch");
      if (answer === "recusa") return { ok: false, error: "Sessão encerrada" };
      const refused = (step.prepare ?? []).filter((id) => options.refuse?.includes(id));
      return { ok: true, data: { ready: (step.prepare ?? []).filter((id) => !refused.includes(id)).map(conversation), refused: refused.map((id) => ({ id, text: "Já foi paga" })) } };
    },
    open: (c) => opened.push(c.id),
    outbox: { read: () => box, write: (value) => void (box = value) },
    now: () => clock,
    schedule: (again) => timers.push(again),
  });
  const settled = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  return {
    run,
    steps,
    opened,
    timers,
    settled,
    box: () => box,
    pass: (ms: number) => void (clock += ms),
    server: (mode: typeof answer) => void (answer = mode),
    hold: () => {
      let release = () => {};
      gate = new Promise<void>((resolve) => (release = resolve));
      return () => {
        gate = null;
        release();
      };
    },
    /** Clique no botão grande, com tempo de enviar no WhatsApp. */
    click: async () => {
      clock += DOUBLE_TAP_MS + 1;
      run.advance();
      await settled();
    },
  };
}

describe("rodada pelo WhatsApp do aparelho", () => {
  it("abre na hora, avisa o que foi enviado e mantém as próximas prontas até o fim", async () => {
    const t = setup();
    t.run.start(["a", "b", "c", "d", "e"]);
    await t.settled();
    expect(t.steps).toEqual([{ prepare: ["a", "b", "c"] }]);
    expect(t.run.state()).toMatchObject({ active: true, total: 5, current: null, next: { id: "a" }, left: 4 });
    expect(AHEAD).toBe(3);

    await t.click();
    expect(t.opened).toEqual(["a"]);
    expect(t.steps[1]).toEqual({ opened: ["a"], prepare: ["d"] });
    expect([...t.run.state().marks]).toEqual([["a", "confirmar"]]);

    await t.click();
    expect(t.steps[2]).toEqual({ sent: ["a"], opened: ["b"], prepare: ["e"] });
    await t.click();
    await t.click();
    await t.click();
    expect(t.opened).toEqual(["a", "b", "c", "d", "e"]);
    expect(t.run.state()).toMatchObject({ active: true, current: { id: "e" }, next: null, left: 0, sent: 4 });
    await t.click();
    expect(t.run.state()).toMatchObject({ active: false, current: null, sent: 5, total: 5 });
    expect(t.steps.at(-1)).toEqual({ sent: ["e"] });
    expect(new Set(t.run.state().marks.values())).toEqual(new Set(["enviado"]));
    expect(t.box()).toBe("");
    t.run.close();
    expect(t.run.state()).toMatchObject({ total: 0, sent: 0 });
  });

  it("toque duplo não diz que enviou a conversa que acabou de abrir", async () => {
    const t = setup();
    t.run.start(["a", "b"]);
    await t.settled();
    await t.click();
    t.run.advance();
    await t.settled();
    expect(t.opened).toEqual(["a"]);
    expect(t.run.state()).toMatchObject({ current: { id: "a" }, sent: 0 });
  });

  it("não enviei e número errado: a próxima só abre no clique seguinte; abrir de novo não conta", async () => {
    const t = setup();
    t.run.start(["a", "b", "c"]);
    await t.settled();
    await t.click();
    t.run.reopen();
    t.run.settle("later");
    await t.settled();
    expect(t.opened).toEqual(["a", "a"]);
    expect(t.run.state()).toMatchObject({ current: null, next: { id: "b" }, later: 1 });
    expect([...t.run.state().marks]).toEqual([]);
    await t.click();
    t.run.settle("wrong");
    await t.settled();
    expect([...t.run.state().marks]).toEqual([["b", "falha"]]);
    expect(t.steps.slice(-3)).toEqual([{ later: ["a"] }, { opened: ["b"] }, { wrong: ["b"] }]);
  });

  it("quem não pôde ser preparada fica com o motivo e a rodada segue", async () => {
    const t = setup({ refuse: ["a", "b", "c"] });
    t.run.start(["a", "b", "c", "d"]);
    await t.settled();
    expect(t.run.state()).toMatchObject({ active: true, next: { id: "d" } });
    expect(t.run.state().refused).toHaveLength(3);
    const all = setup({ refuse: ["a"] });
    all.run.start(["a"]);
    await all.settled();
    expect(all.run.state()).toMatchObject({ active: false, refused: [{ id: "a", text: "Já foi paga" }] });
  });

  it("rede caiu: guarda o que foi feito, tenta de novo sozinha e segue abrindo as que já estavam prontas", async () => {
    const t = setup();
    t.run.start(["a", "b", "c", "d"]);
    await t.settled();
    t.server("rede");
    await t.click();
    await t.click();
    expect(t.opened).toEqual(["a", "b"]);
    expect(t.run.state().error).toContain("não respondeu");
    expect(JSON.parse(t.box())).toMatchObject({ opened: ["a", "b"], sent: ["a"] });
    expect(t.timers).toHaveLength(1);
    t.server("ok");
    t.timers[0]();
    await t.settled();
    expect(t.steps.at(-1)).toEqual({ opened: ["a", "b"], sent: ["a"], prepare: ["d"] });
    expect(t.run.state().error).toBeNull();
    expect(t.box()).toBe("");
  });

  it("página fechada antes de avisar: a próxima visita entrega o que ficou guardado", async () => {
    const t = setup({ saved: JSON.stringify({ opened: ["x"], sent: ["y"], lixo: 1 }) });
    expect(await t.run.flush()).toBe(true);
    expect(t.steps).toEqual([{ opened: ["x"], sent: ["y"] }]);
    expect(await t.run.flush()).toBe(false);
    const broken = setup({ saved: "{" });
    expect(await broken.run.flush()).toBe(true);
    expect(broken.steps).toEqual([]);
  });

  it("parar devolve as preparadas, inclusive as que chegam depois; a aberta fica a confirmar", async () => {
    const t = setup();
    t.run.start(["a", "b", "c", "d", "e"]);
    await t.settled();
    const release = t.hold();
    await t.click(); // pede "d", sem resposta ainda
    t.run.stop();
    expect(t.run.state()).toMatchObject({ active: false, current: null });
    release();
    await t.settled();
    expect(t.steps.slice(-2)).toEqual([{ opened: ["a"], prepare: ["d"] }, { release: ["b", "c", "d"] }]);
    expect([...t.run.state().marks]).toEqual([["a", "confirmar"]]);
  });

  it("servidor recusou: para, mostra o motivo e guarda o que faltava avisar", async () => {
    const t = setup();
    t.run.start(["a", "b"]);
    await t.settled();
    t.server("recusa");
    await t.click();
    expect(t.run.state()).toMatchObject({ error: "Sessão encerrada", current: { id: "a" }, next: null, left: 0 });
    t.run.settle("sent");
    await t.settled();
    expect(t.run.state().active).toBe(false);
    expect(JSON.parse(t.box())).toMatchObject({ opened: ["a"], sent: ["a"], release: ["b"] });
  });

  it("conversa pronta há muito tempo é preparada de novo antes de abrir", async () => {
    const t = setup();
    t.run.start(["a", "b"]);
    await t.settled();
    t.pass(READY_STALE_MS + 1);
    await t.click();
    expect(t.opened).toEqual([]);
    expect(t.steps.at(-1)).toEqual({ prepare: ["a", "b"] });
    await t.click();
    expect(t.opened).toEqual(["a"]);
  });
});
