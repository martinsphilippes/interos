/**
 * ConnectInter (seção 8.9): o que se escreve em cada conversa e a fila do que sai, sem tela. A internet que cai, o celular
 * que dorme, a ordem das mensagens e o que fica guardado na aba.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MessageView } from "@/server/accountant-portal/chat";
import { TransferError } from "@/components/files/stored-file-transfer";
import { dropWriting, keepWriting, leaveWriting, takeWriting } from "@/components/portal-contador/chat-keep";
import { EMPTY_DRAFT, type Draft, type Outgoing } from "@/components/portal-contador/chat-state";
import { createDrafts, createQueue, type QueueWire } from "@/components/portal-contador/chat-writing";

const DOWN = new TransferError("Sem internet.", true);
const REFUSED = new TransferError("O WhatsApp só leva modelos aprovados.");
const JOANA = { id: "c1", name: "Joana" };
const PAULO = { id: "c2", name: "Paulo" };
const file = (name: string) => new File(["x"], name);

/** Uma fila contra um servidor de mentira, que guarda o que recebeu pelo id do clique. */
function running(patch: Partial<QueueWire> = {}) {
  const queue = createQueue();
  const server = { online: true, tries: 0, got: new Map<string, string>() };
  const told: { sent: string[]; failed: Outgoing[] } = { sent: [], failed: [] };
  queue.connect({
    upload: async (f) => `subiu ${f.name}`,
    post: async (o) => {
      server.tries++;
      if (!server.online) throw DOWN;
      server.got.set(o.requestId, [o.text, o.uploadId].filter(Boolean).join(" + "));
      return { id: `m-${o.requestId}` } as MessageView;
    },
    sent: (o, _view, more) => told.sent.push(`${o.text}${more ? " (há mais)" : ""}`),
    failed: (o) => told.failed.push(o),
    ...patch,
  });
  return { queue, server, told, got: () => [...server.got.values()], states: () => queue.get().map((o) => o.state) };
}
/** Deixa tudo o que não depende de relógio acontecer. */
const settle = () => vi.advanceTimersByTimeAsync(0);
const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1_000);
/** Uma promessa que o teste resolve quando quer. */
function held<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    release = done;
  });
  return { promise, release };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("os rascunhos", () => {
  it("cada conversa tem o seu, e o vazio não ocupa lugar", () => {
    const drafts = createDrafts();
    drafts.change("c1", { text: "Oi" });
    drafts.change("c2", { note: true });
    expect(drafts.get("c1").text).toBe("Oi");
    expect(drafts.get("c3")).toBe(EMPTY_DRAFT);
    drafts.change("c1", { text: "" });
    expect([...drafts.all().keys()]).toEqual(["c2"]);
    drafts.drop("c2");
    expect(drafts.all().size).toBe(0);
  });

  it("o que volta depois de recarregar não passa por cima do que já se escreveu", () => {
    const drafts = createDrafts();
    drafts.change("c1", { text: "novo" });
    drafts.restore([
      ["c1", { ...EMPTY_DRAFT, text: "velho" }],
      ["c2", { ...EMPTY_DRAFT, text: "guardado" }],
    ]);
    expect([drafts.get("c1").text, drafts.get("c2").text]).toEqual(["novo", "guardado"]);
  });
});

describe("a fila", () => {
  it("as de uma conversa saem na ordem, e só a última diz que acabou", async () => {
    const it = running();
    it.queue.send(JOANA, [{ text: "um" }, { text: "dois" }, { text: "três" }]);
    expect(it.states()).toEqual(["espera", "espera", "espera"]);
    await settle();
    expect(it.told.sent).toEqual(["um (há mais)", "dois (há mais)", "três"]);
    expect(it.got()).toEqual(["um", "dois", "três"]);
    expect(it.queue.get()).toEqual([]);
  });

  it("um arquivo grande não segura o texto escrito depois, nem a outra conversa", async () => {
    const upload = held<string>();
    const it = running({ upload: () => upload.promise });
    it.queue.send(JOANA, [{ text: "guia", file: file("guia.pdf") }, { text: "folha", file: file("folha.pdf") }]);
    it.queue.send(JOANA, [{ text: "segue" }]);
    it.queue.send(PAULO, [{ text: "bom dia" }]);
    await settle();
    expect(it.got()).toEqual(["segue", "bom dia"]);
    expect(it.states()).toEqual(["subindo", "espera"]);
    upload.release("u1");
    await settle();
    expect(it.got()).toEqual(["segue", "bom dia", "guia + u1", "folha + u1"]);
  });

  it("sem internet, tenta de novo sozinha com o mesmo clique", async () => {
    const it = running();
    it.server.online = false;
    it.queue.send(JOANA, [{ text: "oi" }]);
    const [{ requestId }] = it.queue.get();
    await pass(20);
    expect(it.states()).toEqual(["saindo"]);
    it.server.online = true;
    await pass(10);
    expect([...it.server.got.keys()]).toEqual([requestId]);
    expect(it.told.failed).toEqual([]);
  });

  it("depois de dois minutos para, avisa que pode ter ido, e o clique de tentar de novo é o mesmo", async () => {
    const it = running();
    it.server.online = false;
    it.queue.send(JOANA, [{ text: "oi" }]);
    const [{ requestId }] = it.queue.get();
    await pass(150);
    expect(it.told.failed).toMatchObject([{ requestId, to: "Joana", error: "Sem internet.", unsure: true }]);
    expect(it.queue.get()).toMatchObject([{ state: "falhou", unsure: true }]);
    const { tries } = it.server;
    await pass(600);
    expect(it.server.tries).toBe(tries);
    it.server.online = true;
    it.queue.retry(requestId);
    expect(it.queue.get()).toMatchObject([{ state: "espera", error: undefined, unsure: undefined }]);
    await settle();
    expect([...it.server.got.keys()]).toEqual([requestId]);
  });

  it("o tempo com o celular dormindo não conta: ao acordar, ainda insiste até a internet voltar", async () => {
    const it = running();
    it.server.online = false;
    it.queue.send(JOANA, [{ text: "oi" }]);
    await pass(5);
    vi.setSystemTime(Date.now() + 3 * 3_600_000);
    // Acordou, e a rede demora alguns segundos.
    await pass(12);
    it.server.online = true;
    await pass(10);
    expect(it.got()).toEqual(["oi"]);
    expect(it.told.failed).toEqual([]);
  });

  it("recusada não insiste: diz o motivo, e certamente não foi", async () => {
    const post = vi.fn(async () => Promise.reject(REFUSED));
    const it = running({ post });
    it.queue.send(JOANA, [{ text: "oi" }]);
    await pass(60);
    expect(post).toHaveBeenCalledTimes(1);
    expect(it.told.failed).toMatchObject([{ state: "falhou", error: REFUSED.message, unsure: undefined }]);
  });

  it("uma que falha não prende as seguintes", async () => {
    const post = vi.fn(async (o: Outgoing) => (o.text === "um" ? Promise.reject(REFUSED) : ({ id: "m" } as MessageView)));
    const it = running({ post });
    it.queue.send(JOANA, [{ text: "um" }, { text: "dois" }]);
    await settle();
    expect(it.told.sent).toEqual(["dois"]);
    expect(it.queue.get().map((o) => o.text)).toEqual(["um"]);
  });

  it("arquivo que não subiu não chegou a sair; o que já subiu não sobe de novo", async () => {
    const upload = vi.fn<QueueWire["upload"]>().mockRejectedValueOnce(DOWN).mockResolvedValue("u1");
    const it = running({ upload });
    it.queue.send(JOANA, [{ text: "guia", file: file("guia.pdf") }]);
    const [{ requestId }] = it.queue.get();
    await settle();
    expect(it.told.failed).toMatchObject([{ error: "Sem internet.", unsure: undefined }]);
    it.server.online = false;
    it.queue.retry(requestId);
    await pass(150);
    expect(it.queue.get()).toMatchObject([{ state: "falhou", uploadId: "u1", unsure: true }]);
    it.server.online = true;
    it.queue.retry(requestId);
    await settle();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(it.got()).toEqual(["guia + u1"]);
  });

  it("desistir para a que está subindo e tira a que espera; nenhuma das duas sai", async () => {
    const upload = vi.fn<QueueWire["upload"]>((_file, signal) => new Promise((_done, fail) => signal.addEventListener("abort", () => fail(DOWN))));
    const it = running({ upload });
    it.queue.send(JOANA, [{ text: "guia", file: file("guia.pdf") }, { text: "folha", file: file("folha.pdf") }]);
    await settle();
    const [first, second] = it.queue.get();
    it.queue.discard(second.requestId);
    it.queue.discard(first.requestId);
    await pass(60);
    expect(it.queue.get()).toEqual([]);
    expect(upload).toHaveBeenCalledTimes(1);
    expect([it.got(), it.told.failed]).toEqual([[], []]);
  });

  it("clicar duas vezes em tentar de novo manda uma só", async () => {
    const answer = held<MessageView>();
    const post = vi.fn<QueueWire["post"]>().mockRejectedValueOnce(REFUSED).mockReturnValue(answer.promise);
    const it = running({ post });
    it.queue.send(JOANA, [{ text: "oi" }]);
    await settle();
    const [{ requestId }] = it.queue.get();
    it.queue.retry(requestId);
    it.queue.retry(requestId);
    await settle();
    answer.release({ id: "m" } as MessageView);
    await settle();
    expect(post).toHaveBeenCalledTimes(2);
    expect(it.told.sent).toEqual(["oi"]);
  });

  it("um defeito nosso também aparece na mensagem, em vez de derrubar a tela", async () => {
    const it = running({ post: async () => Promise.reject(new TypeError("x is undefined")) });
    it.queue.send(JOANA, [{ text: "oi" }]);
    await settle();
    expect(it.told.failed).toMatchObject([{ state: "falhou", unsure: undefined }]);
    expect(it.told.failed[0].error).not.toContain("undefined");
  });

  it("as que ficaram guardadas voltam uma vez só", () => {
    const it = running();
    const kept = { requestId: "r1", chatId: "c1", to: "Joana", text: "oi", at: "2026-12-10T12:00:00.000Z", state: "falhou" as const };
    it.queue.restore([kept]);
    it.queue.restore([kept]);
    expect(it.queue.get()).toEqual([kept]);
  });
});

describe("o que fica guardado na aba", () => {
  const ANA = { userId: "ana", officeId: "alfa" };
  /** Uma aba do navegador. */
  function tab() {
    const all = new Map<string, string>();
    return {
      all,
      get length() {
        return all.size;
      },
      key: (i: number) => [...all.keys()][i] ?? null,
      getItem: (key: string) => all.get(key) ?? null,
      setItem: (key: string, value: string) => void all.set(key, value),
      removeItem: (key: string) => void all.delete(key),
    };
  }
  const item = (patch: Partial<Outgoing>): Outgoing => ({ requestId: "r1", chatId: "c1", to: "Joana", text: "oi", at: "2026-12-10T12:00:00.000Z", state: "falhou", error: "Sem internet.", ...patch });
  const draft = (patch: Partial<Draft>): Draft => ({ ...EMPTY_DRAFT, ...patch });

  it("texto, recado e arquivo do DriveInter voltam uma vez; o do computador, não", () => {
    const t = tab();
    const guide = { id: "f1", name: "guia.pdf", size: 10 };
    keepWriting(ANA, { drafts: [["c1", draft({ text: "Segue", files: [guide, file("foto.jpg")] })], ["c2", draft({ note: true })], ["c3", draft({ files: [file("foto.jpg")] })]], items: [item({ file: file("foto.jpg") })] }, t);
    const back = takeWriting(ANA, t);
    expect(back?.drafts.map(([id, d]) => [id, d.note, d.text, d.files])).toEqual([
      ["c1", false, "Segue", [guide]],
      ["c2", true, "", []],
    ]);
    expect(back?.items).toEqual([]);
    expect(takeWriting(ANA, t)).toBeNull();
  });

  it("a que saía volta como não foi; a que já estava no servidor pode ter ido", () => {
    const t = tab();
    keepWriting(ANA, { drafts: [], items: [item({ requestId: "a" }), item({ requestId: "b", state: "espera", error: undefined }), item({ requestId: "c", state: "saindo", error: undefined })] }, t);
    expect(takeWriting(ANA, t)?.items).toMatchObject([
      { requestId: "a", state: "falhou", error: "Sem internet." },
      { requestId: "b", state: "falhou", error: "A página recarregou antes do envio.", unsure: undefined },
      { requestId: "c", state: "falhou", error: "A página recarregou no meio do envio.", unsure: true },
    ]);
  });

  it("outra pessoa na mesma aba não recebe nada, e o que era da primeira some", () => {
    const t = tab();
    keepWriting(ANA, { drafts: [["c1", draft({ text: "Só meu" })]], items: [] }, t);
    keepWriting({ ...ANA, officeId: "beta" }, { drafts: [["c9", draft({ text: "Outro escritório" })]], items: [] }, t);
    t.setItem("outra-coisa", "fica");
    // A mesma pessoa, no outro escritório: cada um devolve o seu.
    expect(takeWriting({ ...ANA, officeId: "beta" }, t)?.drafts[0][1].text).toBe("Outro escritório");
    expect(t.all.size).toBe(2);
    expect(takeWriting({ ...ANA, userId: "bruno" }, t)).toBeNull();
    expect([...t.all.keys()]).toEqual(["outra-coisa"]);
  });

  it("sem nada a guardar, ou com a tela de novo à vista, não fica sobra", () => {
    const t = tab();
    keepWriting(ANA, { drafts: [["c1", draft({ text: "a" })]], items: [] }, t);
    keepWriting(ANA, { drafts: [], items: [] }, t);
    expect(t.all.size).toBe(0);
    keepWriting(ANA, { drafts: [["c1", draft({ text: "a" })]], items: [] }, t);
    dropWriting(ANA, t);
    expect(t.all.size).toBe(0);
  });

  it("quem sai do portal não deixa nada para trás, nem quando a tela se despede depois", () => {
    const t = tab();
    keepWriting(ANA, { drafts: [["c1", draft({ text: "a" })]], items: [] }, t);
    leaveWriting(t);
    keepWriting(ANA, { drafts: [["c1", draft({ text: "a" })]], items: [] }, t);
    expect(t.all.size).toBe(0);
    // Entrou de novo: volta a guardar.
    takeWriting(ANA, t);
    keepWriting(ANA, { drafts: [["c1", draft({ text: "b" })]], items: [] }, t);
    expect(t.all.size).toBe(1);
  });

  it("com o armazenamento bloqueado, ou com sobra estragada, a tela segue sem guardar", () => {
    const broken = { ...tab(), getItem: () => "{", setItem: () => { throw new Error("QuotaExceededError"); } };
    expect(() => keepWriting(ANA, { drafts: [["c1", draft({ text: "a" })]], items: [] }, broken)).not.toThrow();
    expect(takeWriting(ANA, broken)).toBeNull();
  });
});
