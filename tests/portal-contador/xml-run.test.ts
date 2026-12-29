/**
 * XMLInter (seção 8.8), uma importação do começo ao fim, sem tela: as etapas, a internet que cai e volta, o encerramento
 * que precisa chegar ao servidor e os cliques que não podem cair no botão errado.
 */
import { deflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TransferError } from "@/components/files/stored-file-transfer";
import { AGAIN_MS, CLICK_MS, createXmlImport, type XmlFinish, type XmlImportSource, type XmlStage } from "@/components/portal-contador/xml-run";
import type { PickedFile } from "@/components/portal-contador/xml-send";
import { MAX_PROBLEMS, XML_BATCH_FILES } from "@/domain/partners/xml-import";
import type { XmlImportRow } from "@/server/accountant-portal/xml";

vi.mock("@/lib/zip-read", async (original) => ({ ...(await original<typeof import("@/lib/zip-read")>()), deflate: async (file: Blob) => new Uint8Array(deflateRawSync(Buffer.from(await file.arrayBuffer()))) }));

const DOWN = new TransferError("Falha de conexão.", true);
const picked = (n: number): PickedFile[] => Array.from({ length: n }, (_, i) => ({ path: `${i + 1}.xml`, open: async () => new Blob(["<a/>"]) }));

/** Uma importação contra um servidor de mentira. `online` desliga os dois pedidos. */
function running(files: number | (() => Promise<PickedFile[]>), patch: Partial<XmlImportSource> = {}) {
  const server = { online: true, batches: [] as number[], closed: [] as XmlFinish[], codes: new Set<string>() };
  const run = createXmlImport();
  const stages: XmlStage[] = [];
  run.subscribe(() => {
    const stage = run.get();
    if (stage) stages.push(stage);
  });
  const source: XmlImportSource = {
    pick: async () => (typeof files === "number" ? picked(files) : files()),
    send: async (code, { index }) => {
      server.codes.add(code);
      if (!server.online) throw DOWN;
      server.batches.push(index);
    },
    finish: async (code, end) => {
      server.codes.add(code);
      if (!server.online) throw DOWN;
      server.closed.push(end);
      return { id: code, files: server.batches.length } as unknown as XmlImportRow;
    },
    ...patch,
  };
  const start = () => run.start(source);
  /** Passa o tempo em que a etapa nova não atende cliques. */
  const look = () => vi.advanceTimersByTimeAsync(CLICK_MS);
  return { run, server, source, stages, start, look, kinds: () => stages.map((s) => s.kind).filter((k, i, all) => k !== all[i - 1]) };
}
/** Deixa tudo o que não depende de relógio acontecer. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a importação", () => {
  it("acha, manda e encerra, contando o andamento", async () => {
    const it = running(XML_BATCH_FILES + 5);
    expect(await it.start()).toBe(true);
    expect(it.kinds()).toEqual(["lendo", "enviando", "encerrando", "pronto"]);
    expect(it.stages.flatMap((s) => (s.kind === "enviando" ? [[s.done, s.total]] : []))).toEqual([[0, 205], [200, 205], [205, 205]]);
    expect(it.run.get()).toMatchObject({ kind: "pronto", sent: 205, missing: 0, result: { files: 2 } });
    // Sem parar, não há o que esperar: a conta do servidor é a que vale.
    expect(it.server.closed).toEqual([{ skipped: 0, refused: 0, problems: [], expected: undefined }]);
    expect(it.server.codes.size).toBe(1);
  });

  it("sem nenhum XML, nada é pedido ao servidor", async () => {
    const it = running(async () => [{ path: "foto.jpg", open: async () => new Blob() }]);
    expect(await it.start()).toBe(false);
    expect(it.run.get()).toMatchObject({ kind: "pronto", tried: false, left: { skipped: 1 } });
    expect(it.run.get()).not.toHaveProperty("result");
    expect(it.server).toMatchObject({ batches: [], closed: [] });
  });

  it("manda ao servidor a conta dos que ficaram de fora e só os primeiros pelo nome", async () => {
    const it = running(async () => [...picked(1), ...Array.from({ length: MAX_PROBLEMS + 10 }, (_, i) => ({ path: `${i}.rar`, open: async () => new Blob() }))]);
    expect(await it.start()).toBe(true);
    expect(it.server.closed).toMatchObject([{ refused: MAX_PROBLEMS + 10 }]);
    expect(it.server.closed[0].problems).toHaveLength(MAX_PROBLEMS);
  });

  it("uma por vez; terminada, dá para começar outra com o resumo na tela", async () => {
    const it = running(3);
    const first = it.start();
    expect(await it.start()).toBe(false);
    expect(await first).toBe(true);
    expect(await it.start()).toBe(true);
    expect(it.server.codes.size).toBe(2);
  });

  it("o que ninguém previu termina com um aviso, e não com a janela presa", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const it = running(async () => {
      throw new Error("quebrou");
    });
    expect(await it.start()).toBe(true);
    expect(it.run.get()).toMatchObject({ kind: "pronto", stopped: expect.stringContaining("Algo deu errado") });
    await it.look();
    it.run.close();
    expect(it.run.get()).toBeNull();
  });
});

describe("quando a internet cai", () => {
  it("espera, tenta de novo sozinha e termina sem perder nem repetir", async () => {
    const it = running(XML_BATCH_FILES * 4);
    it.server.online = false;
    const done = it.start();
    await settle();
    expect(it.run.get()).toEqual({ kind: "caiu", done: 0, total: 800, message: "Falha de conexão.", ending: false, alone: true });
    await vi.advanceTimersByTimeAsync(AGAIN_MS - 1);
    expect(it.stages.filter((s) => s.kind === "caiu")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    // Continua fora do ar: espera outra vez.
    expect(it.stages.filter((s) => s.kind === "caiu")).toHaveLength(2);
    it.server.online = true;
    await vi.advanceTimersByTimeAsync(AGAIN_MS);
    expect(await done).toBe(true);
    expect(it.server.batches.sort()).toEqual([0, 1, 2, 3]);
    expect(it.run.get()).toMatchObject({ kind: "pronto", sent: 800, missing: 0 });
  });

  it("quem responde não espera, e a tentativa marcada não fica para trás", async () => {
    const it = running(3);
    it.server.online = false;
    void it.start();
    await settle();
    await it.look();
    it.run.answer(true);
    await settle();
    expect(it.stages.filter((s) => s.kind === "caiu")).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(AGAIN_MS - CLICK_MS);
    // Só o relógio da segunda pergunta conta.
    expect(it.stages.filter((s) => s.kind === "caiu")).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(CLICK_MS);
    expect(it.stages.filter((s) => s.kind === "caiu")).toHaveLength(3);
  });

  it("respondida a pergunta, ela não mexe mais na tela: nem o relógio, nem outra resposta", async () => {
    const it = running(3);
    it.server.online = false;
    const done = it.start();
    await settle();
    await it.look();
    it.server.online = true;
    it.run.answer(true);
    expect(await done).toBe(true);
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 2);
    it.run.answer(false);
    expect(it.kinds()).toEqual(["lendo", "enviando", "caiu", "enviando", "encerrando", "pronto"]);
  });

  it("encerrar aqui ainda avisa o servidor, com quantos deviam ter chegado", async () => {
    let calls = 0;
    const it = running(XML_BATCH_FILES * 4, {
      send: async () => {
        if (calls++) throw DOWN;
      },
    });
    const done = it.start();
    await settle();
    await it.look();
    it.run.answer(false);
    expect(await done).toBe(true);
    expect(it.server.closed).toMatchObject([{ expected: 800 }]);
    expect(it.run.get()).toMatchObject({ kind: "pronto", sent: 200, missing: 600, stopped: "", result: {} });
  });

  it("sem confirmação de nenhum lote, encerra do mesmo jeito: algum pode ter chegado", async () => {
    const it = running(3, {
      send: async () => {
        throw DOWN;
      },
    });
    const done = it.start();
    await settle();
    await it.look();
    it.run.answer(false);
    expect(await done).toBe(true);
    expect(it.server.closed).toMatchObject([{ expected: 3 }]);
  });

  it("caindo no encerramento, repete só ele até o resumo chegar", async () => {
    const it = running(3);
    const finish = vi.fn(it.source.finish).mockRejectedValueOnce(DOWN).mockRejectedValueOnce(new TypeError("rede"));
    it.source.finish = finish;
    const done = it.start();
    await settle();
    expect(it.run.get()).toMatchObject({ kind: "caiu", done: 3, ending: true, alone: true, message: "Falha de conexão." });
    await vi.advanceTimersByTimeAsync(AGAIN_MS);
    expect(it.run.get()).toMatchObject({ kind: "caiu", ending: true, alone: true });
    await vi.advanceTimersByTimeAsync(AGAIN_MS);
    expect(await done).toBe(true);
    expect(finish).toHaveBeenCalledTimes(3);
    expect(it.server.batches).toEqual([0]);
    expect(it.run.get()).toMatchObject({ kind: "pronto", result: { files: 1 } });
  });

  it("a recusa do servidor não se repete sozinha: quem decide é a pessoa", async () => {
    const it = running(3, {
      send: async () => {
        throw new TransferError("Sua sessão expirou. Entre de novo.");
      },
      finish: async () => {
        throw new TransferError("Sua sessão expirou. Entre de novo.");
      },
    });
    const done = it.start();
    await settle();
    expect(it.run.get()).toMatchObject({ kind: "caiu", ending: true, alone: false, message: "Sua sessão expirou. Entre de novo." });
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 3);
    expect(it.stages.filter((s) => s.kind === "caiu")).toHaveLength(1);
    it.run.answer(false);
    expect(await done).toBe(true);
    expect(it.run.get()).toMatchObject({ kind: "pronto", sent: 0, missing: 3, tried: true, stopped: "Sua sessão expirou. Entre de novo." });
    expect(it.run.get()).not.toHaveProperty("result");
  });
});

describe("os botões", () => {
  it("parar corta o lote que está a caminho e encerra", async () => {
    const it = running(XML_BATCH_FILES * 9, { send: (_, __, signal) => new Promise((___, reject) => signal.addEventListener("abort", () => reject(new TransferError("Envio cancelado.")))) });
    const done = it.start();
    await settle();
    await it.look();
    it.run.stop();
    expect(await done).toBe(true);
    expect(it.run.get()).toMatchObject({ kind: "pronto", sent: 0, missing: 1800, stopped: "" });
    expect(it.server.closed).toMatchObject([{ expected: 1800 }]);
  });

  it("o andamento, que não para de mudar, não adia o clique em Parar", async () => {
    const it = running(XML_BATCH_FILES * 30, {
      send: (_, __, signal) =>
        new Promise((resolve, reject) => {
          setTimeout(resolve, 300);
          signal.addEventListener("abort", () => reject(DOWN));
        }),
    });
    void it.start();
    await settle();
    await vi.advanceTimersByTimeAsync(CLICK_MS * 2);
    expect(it.run.get()).toMatchObject({ kind: "enviando", done: XML_BATCH_FILES * 9 });
    it.run.stop();
    await settle();
    expect(it.run.get()).toMatchObject({ kind: "pronto", stopped: "" });
  });

  it("cancelada a busca, o que ela ainda achar não reabre a janela nem sai daqui", async () => {
    let give!: (file: Blob) => void;
    const it = running(async () => [{ path: "a.xml", open: () => new Promise((resolve) => (give = resolve)) }]);
    const done = it.start();
    await it.look();
    it.run.stop();
    const { length } = it.stages;
    give(new Blob(["<a/>"]));
    expect(await done).toBe(false);
    expect(it.run.get()).toBeNull();
    expect(it.stages).toHaveLength(length);
    expect(it.server.codes.size).toBe(0);
  });

  it("cancelar a busca fecha na hora, e a que ficou para trás não aparece mais", async () => {
    let give!: (files: PickedFile[]) => void;
    const it = running(() => new Promise((resolve) => (give = resolve)));
    const first = it.start();
    await it.look();
    it.run.stop();
    expect(it.run.get()).toBeNull();
    const second = running(2);
    it.source.pick = second.source.pick;
    const next = it.start();
    give(picked(5));
    expect(await first).toBe(false);
    expect(await next).toBe(true);
    expect(it.run.get()).toMatchObject({ kind: "pronto", sent: 2 });
    expect(it.server.codes.size).toBe(1);
  });

  it("o segundo clique de um clique duplo não vale para o botão que apareceu no lugar", async () => {
    let calls = 0;
    const it = running(3, {
      send: (_, __, signal) => (calls++ ? new Promise((___, reject) => signal.addEventListener("abort", () => reject(DOWN))) : Promise.reject(DOWN)),
    });
    void it.start();
    await settle();
    it.run.answer(true);
    expect(it.run.get()).toMatchObject({ kind: "caiu" });
    await it.look();
    it.run.answer(true);
    await vi.advanceTimersByTimeAsync(60);
    it.run.stop();
    await settle();
    expect(it.run.get()).toMatchObject({ kind: "enviando" });
    await it.look();
    it.run.stop();
    await settle();
    expect(it.run.get()).toMatchObject({ kind: "pronto" });
    it.run.close();
    expect(it.run.get()).toMatchObject({ kind: "pronto" });
    await it.look();
    it.run.close();
    expect(it.run.get()).toBeNull();
  });

  it("enquanto anda, não fecha", async () => {
    const it = running(3, { send: () => new Promise(() => undefined) });
    void it.start();
    await settle();
    await it.look();
    it.run.close();
    expect(it.run.get()).toMatchObject({ kind: "enviando" });
  });
});
