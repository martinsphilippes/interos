/**
 * XMLInter (seção 8.8), o caminho no navegador: achar os XML no que foi solto ou escolhido e mandar em lotes que caibam num
 * pedido, sem perder nem repetir nada quando a internet cai.
 */
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { TransferError } from "@/components/files/stored-file-transfer";
import { collectXmls, dropped, pickedFrom, sendXmls, type PickedFile, type SendOptions, type XmlLeftOut, type XmlSource } from "@/components/portal-contador/xml-send";
import { XML_BATCH_BYTES, XML_BATCH_FILES, XML_BATCH_OPEN_BYTES, XML_MAX_BYTES, type PackedXml } from "@/domain/partners/xml-import";
import { zipChunks, type ZipEntry } from "@/server/files/zip";

const entry = (path: string, content: string | Buffer): ZipEntry => {
  const bytes = Buffer.from(content as string);
  const data = deflateRawSync(bytes);
  return {
    path,
    size: bytes.length,
    crc32: crc32(bytes),
    modifiedAt: "2026-12-28T12:00:00.000Z",
    deflated: data.length,
    async *content() {
      yield data;
    },
  };
};
async function zip(files: Record<string, string | Buffer>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of zipChunks(Object.entries(files).map(([path, content]) => entry(path, content)))) chunks.push(chunk);
  return Buffer.concat(chunks);
}
/** Marca como protegidos por senha todos os arquivos do .zip. */
function locked(source: Buffer): Buffer {
  const bytes = Buffer.from(source);
  let at = bytes.readUInt32LE(bytes.length - 6);
  for (let left = bytes.readUInt16LE(bytes.length - 12); left; left--, at += 46 + bytes.readUInt16LE(at + 28)) bytes.writeUInt16LE(bytes.readUInt16LE(at + 8) | 1, at + 8);
  return bytes;
}
const file = (name: string, content: string | Buffer = "<a/>", folder = "") => {
  const made = new File([typeof content === "string" ? content : new Uint8Array(content)], name);
  if (folder) Object.defineProperty(made, "webkitRelativePath", { value: `${folder}/${name}` });
  return made;
};
const nothing = (): XmlLeftOut => ({ skipped: 0, refused: 0, problems: [] });
const never = new AbortController().signal;
async function collect(picked: readonly PickedFile[]) {
  const left = nothing();
  const sources = await collectXmls(picked, left);
  const texts: [string, string][] = [];
  for (const s of sources) texts.push([s.name, inflateRawSync(await s.deflated()).toString()]);
  return { texts, left };
}

describe("achar os XML", () => {
  it("separa os XML do que veio junto na pasta e diz o que não abre", async () => {
    const { texts, left } = await collect(pickedFrom([file("1.xml", "<um/>", "Notas/Novembro"), file("DANFE.pdf"), file("2.XML", "<dois/>"), file("antigas.rar"), file("foto.jpg")]));
    expect(texts).toEqual([["Notas/Novembro/1.xml", "<um/>"], ["2.XML", "<dois/>"]]);
    expect(left).toEqual({ skipped: 2, refused: 1, problems: [{ file: "antigas.rar", reason: "Arquivo .rar não abre aqui. Descompacte e arraste a pasta." }] });
  });

  it("abre .zip dentro de .zip, até três", async () => {
    const third = await zip({ "c.xml": "<c/>", "fundo.zip": await zip({ "d.xml": "<d/>" }) });
    const second = await zip({ "b.xml": "<b/>", "terceiro.zip": third, "leia-me.txt": "oi" });
    const { texts, left } = await collect(pickedFrom([file("cliente.zip", await zip({ "pasta/a.xml": "<a/>", "segundo.zip": second }))]));
    expect(texts).toEqual([
      ["cliente.zip/pasta/a.xml", "<a/>"],
      ["cliente.zip/segundo.zip/b.xml", "<b/>"],
      ["cliente.zip/segundo.zip/terceiro.zip/c.xml", "<c/>"],
    ]);
    expect(left).toEqual({ skipped: 1, refused: 1, problems: [{ file: "cliente.zip/segundo.zip/terceiro.zip/fundo.zip", reason: "Há .zip demais um dentro do outro. Descompacte e arraste a pasta." }] });
  });

  it("avisa uma vez do .zip com senha, contando os arquivos, e lê os outros", async () => {
    const { texts, left } = await collect(pickedFrom([file("fechado.zip", locked(await zip({ "1.xml": "<a/>", "2.xml": "<b/>", "foto.png": "x" }))), file("um-so.zip", locked(await zip({ "9.xml": "<a/>" }))), file("ok.xml")]));
    expect(texts).toEqual([["ok.xml", "<a/>"]]);
    expect(left).toMatchObject({ skipped: 1, refused: 3, problems: [{ file: "fechado.zip (2 arquivos)" }, { file: "um-so.zip/9.xml" }] });
    expect(left.problems.map((p) => p.reason)).toEqual([expect.stringContaining("senha"), expect.stringContaining("senha")]);
  });

  it("não para no arquivo que passa do limite, no .zip estragado nem no que sumiu do disco", async () => {
    const gone: PickedFile = { path: "sumiu.xml", open: () => Promise.reject(new DOMException("NotFound")) };
    const { texts, left } = await collect([...pickedFrom([file("grande.xml", Buffer.alloc(XML_MAX_BYTES + 1)), file("estragado.zip", "isto não é um zip")]), gone, ...pickedFrom([file("ok.xml")])]);
    expect(texts).toEqual([["ok.xml", "<a/>"]]);
    expect(left.refused).toBe(3);
    expect(left.problems).toEqual([
      { file: "grande.xml", reason: "Passa de 10 MB." },
      { file: "estragado.zip", reason: expect.any(String) },
      { file: "sumiu.xml", reason: "Não foi possível ler o arquivo. Ele pode ter sido movido ou alterado." },
    ]);
  });

  const leaf = (path: string) => ({ isFile: true, isDirectory: false, fullPath: path, file: (done: (f: File) => void) => done(file(path.split("/").at(-1)!)) });
  const folder = (path: string, children: object[], fails = false) => ({
    isFile: false,
    isDirectory: true,
    fullPath: path,
    createReader: () => {
      const rest = [...children];
      // O Chrome entrega no máximo 100 por vez.
      return { readEntries: (done: (some: object[]) => void, fail: (error: Error) => void) => (fails && !rest.length ? fail(new DOMException("NotFound")) : done(rest.splice(0, 100))) };
    },
  });
  const drop = (entries: object[]) => dropped({ files: [], items: entries.map((e) => ({ webkitGetAsEntry: () => e })) } as unknown as DataTransfer);

  it("lê as pastas soltas na tela inteiras, mesmo vindo aos poucos", async () => {
    const month = folder("/Clientes/Novembro", Array.from({ length: 230 }, (_, i) => leaf(`/Clientes/Novembro/${i + 1}.xml`)));
    const picked = await drop([folder("/Clientes", [month, leaf("/Clientes/leia-me.txt")]), leaf("/solto.xml")])(nothing(), never);
    expect(picked).toHaveLength(232);
    expect([picked[0].path, picked[229].path, picked[230].path, picked[231].path]).toEqual(["Clientes/Novembro/1.xml", "Clientes/Novembro/230.xml", "Clientes/leia-me.txt", "solto.xml"]);
    // Sem acesso às pastas, ficam os arquivos.
    const plain = await dropped({ files: [file("a.xml")], items: [{ webkitGetAsEntry: () => null }] } as unknown as DataTransfer)(nothing(), never);
    expect(plain.map((p) => p.path)).toEqual(["a.xml"]);
  });

  it("a pasta que o navegador não consegue ler entra na lista do que ficou de fora, e as outras seguem", async () => {
    const left = nothing();
    const picked = await drop([folder("/A", [folder("/A/Proibida", [], true), leaf("/A/1.xml")]), folder("/B", [leaf("/B/2.xml")], true), leaf("/3.xml")])(left, never);
    expect(picked.map((p) => p.path)).toEqual(["A/1.xml", "B/2.xml", "3.xml"]);
    expect(left).toMatchObject({ skipped: 0, refused: 2, problems: [{ file: "A/Proibida" }, { file: "B" }] });
    expect(left.problems[0].reason).toContain("Não foi possível ler esta pasta");
  });

  it("cancelada a busca, não abre mais nada", async () => {
    const stop = new AbortController();
    const opened: string[] = [];
    const spy = (path: string) => ({ ...folder(path, [leaf(`${path}/1.xml`)]), createReader: () => (opened.push(path), stop.abort(), folder(path, [leaf(`${path}/1.xml`)]).createReader()) });
    expect(await drop([spy("/A"), spy("/B")])(nothing(), stop.signal)).toEqual([]);
    expect(opened).toEqual(["/A"]);
    const read = vi.fn(async () => new Blob(["<a/>"]));
    expect(await collectXmls([{ path: "1.xml", open: read }], nothing(), { signal: stop.signal })).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("o que o Mac deixa nas pastas não é nota, nem conta como arquivo recusado", async () => {
    const { texts, left } = await collect(pickedFrom([file("nota.xml", "<a/>", "Novembro"), file("._nota.xml", "lixo", "Novembro"), file("nota.xml", "lixo", "Novembro/__MACOSX"), file(".DS_Store", "x", "Novembro")]));
    expect(texts).toEqual([["Novembro/nota.xml", "<a/>"]]);
    expect(left.refused).toBe(0);
  });

  it("no caminho comprido demais, fica o fim: é nele que está o nome do arquivo", async () => {
    const deep = Array.from({ length: 30 }, (_, i) => `pasta-${i}`).join("/");
    const { texts, left } = await collect(pickedFrom([file("nota.xml", "<a/>", deep), file("velha.rar", "x", deep)]));
    const [[name]] = texts;
    expect(name).toHaveLength(200);
    expect(name).toMatch(/^….*pasta-29\/nota\.xml$/);
    expect(left.problems[0].file).toMatch(/^….*pasta-29\/velha\.rar$/);
  });
});

/** `bytes` = tamanho comprimido; `size` = aberto. */
const source = (name: string, bytes = 10, size = 100): XmlSource => ({ name, size, deflated: async () => new Uint8Array(bytes) });
const many = (n: number, bytes?: number, size?: number) => Array.from({ length: n }, (_, i) => source(`${i + 1}.xml`, bytes, size));
type Sent = { index: number; files: readonly PackedXml[] };
/** Servidor de mentira: `answer` pode falhar; guarda só o que chegou. */
function sending(answer: (batch: Sent) => void | Promise<void> = () => undefined, reply: SendOptions["ask"] = (_, done) => done(false)) {
  const arrived: Sent[] = [];
  const progress: number[] = [];
  const abort = new AbortController();
  const ask = vi.fn(reply);
  const options: SendOptions = {
    send: async (batch) => {
      await answer(batch);
      arrived.push(batch);
    },
    onProgress: (n) => void progress.push(n),
    ask,
    abort,
  };
  return { options, arrived, progress, ask, stop: () => abort.abort(), names: () => arrived.sort((a, b) => a.index - b.index).flatMap((b) => b.files.map((f) => f.name)) };
}

/** Cai depois de um instante no ar. */
const fail = () => new Promise<void>((_, reject) => setTimeout(() => reject(new TransferError("Falha de conexão.", true)), 2));

describe("mandar em lotes", () => {
  it("cada lote respeita os arquivos, os bytes comprimidos e os abertos, na ordem e sem faltar nenhum", async () => {
    for (const [sources, sizes] of [
      [many(XML_BATCH_FILES * 2 + 1), [XML_BATCH_FILES, XML_BATCH_FILES, 1]],
      [many(5, XML_BATCH_BYTES / 2 - 1), [2, 2, 1]],
      [many(5, 10, XML_BATCH_OPEN_BYTES / 2), [2, 2, 1]],
      // Um sozinho pode abrir maior que o lote; o seguinte vai em outro.
      [[source("a.xml", 10, XML_BATCH_OPEN_BYTES + 1), source("b.xml")], [1, 1]],
    ] as const) {
      const server = sending();
      const left = nothing();
      expect(await sendXmls(sources, left, server.options)).toEqual({ sent: sources.length, missing: 0, tried: true, stopped: undefined });
      expect(server.names()).toEqual(sources.map((s) => s.name));
      expect(server.arrived.map((b) => [b.index, b.files.length])).toEqual(sizes.map((n, i) => [i, n]));
      expect(server.progress.at(-1)).toBe(sources.length);
      expect(left).toEqual(nothing());
    }
  });

  it("deixa de fora o que não cabe num pedido e o que não deu para ler, e segue", async () => {
    const server = sending();
    const left = nothing();
    const broken: XmlSource = { name: "sumiu.xml", size: 1, deflated: () => Promise.reject(new Error("x")) };
    expect(await sendXmls([source("enorme.xml", XML_BATCH_BYTES + 1), source("a.xml"), broken, source("b.xml")], left, server.options)).toEqual({ sent: 2, missing: 0, tried: true, stopped: undefined });
    expect(server.names()).toEqual(["a.xml", "b.xml"]);
    expect(left).toMatchObject({ refused: 2, problems: [{ file: "enorme.xml" }, { file: "sumiu.xml" }] });
  });

  it("quando a internet cai, pergunta uma vez só e continua com os mesmos lotes", async () => {
    let online = false;
    const tries = new Map<number, number>();
    const server = sending(
      ({ index }) => {
        tries.set(index, (tries.get(index) ?? 0) + 1);
        if (!online && index > 0) throw new TransferError("Falha de conexão.", true);
      },
      (_, reply) =>
        void setTimeout(() => {
          online = true;
          reply(true);
        }, 5),
    );
    const sources = many(XML_BATCH_FILES * 6);
    expect(await sendXmls(sources, nothing(), server.options)).toEqual({ sent: sources.length, missing: 0, tried: true, stopped: undefined });
    expect(server.ask).toHaveBeenCalledExactlyOnceWith("Falha de conexão.", expect.any(Function));
    expect(server.names()).toEqual(sources.map((s) => s.name));
    expect(server.arrived.map((b) => b.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect([tries.get(0), tries.get(1)]).toEqual([1, 2]);
  });

  it("com a pergunta na tela, se outro lote passa, a conexão voltou: todos seguem sem ninguém responder", async () => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    let failed = false;
    const server = sending(
      async ({ index }) => {
        if (index === 0) return slow;
        if (index === 1 && !failed) {
          failed = true;
          throw new TransferError("Falha de conexão.", true);
        }
      },
      // Ninguém responde; o lote 0, que já estava a caminho, chega.
      () => void setTimeout(release, 5),
    );
    // Só dois lotes: o terceiro não existe para responder antes.
    const sources = many(XML_BATCH_FILES * 2);
    expect(await sendXmls(sources, nothing(), server.options)).toMatchObject({ sent: sources.length, missing: 0 });
    expect(server.ask).toHaveBeenCalledTimes(1);
  });

  it("a falha de quem já estava a caminho quando se decidiu continuar não faz a pergunta voltar", async () => {
    const tries = new Map<number, number>();
    let late!: (error: Error) => void;
    const server = sending(
      async ({ index }) => {
        const n = (tries.get(index) ?? 0) + 1;
        tries.set(index, n);
        // Com os dois no ar, o lote 0 cai; o 1 só dá notícia depois que a pessoa já mandou continuar.
        if (index === 0 && n === 1) await fail();
        if (index === 1 && n === 1) return new Promise<void>((_, reject) => (late = reject));
      },
      (_, reply) => {
        reply(true);
        setTimeout(() => late(new TransferError("Falha de conexão.", true)), 5);
      },
    );
    const sources = many(XML_BATCH_FILES * 2);
    expect(await sendXmls(sources, nothing(), server.options)).toMatchObject({ sent: sources.length });
    expect(server.ask).toHaveBeenCalledTimes(1);
    expect([...tries.values()]).toEqual([2, 2]);
  });

  it("a resposta a uma pergunta que já passou não mexe na seguinte", async () => {
    const tries = new Map<number, number>();
    const replies: ((again: boolean) => void)[] = [];
    let late!: (error: Error) => void;
    const server = sending(
      async ({ index }) => {
        const n = (tries.get(index) ?? 0) + 1;
        tries.set(index, n);
        // O lote 0 cai; o 1 passa, e a pergunta sai da tela; o 0 cai de novo, e vem outra. O 2 cai com ela na tela.
        if (index === 0 && n <= 2) await fail();
        if (index === 1) await new Promise((resolve) => setTimeout(resolve, 10));
        if (index === 2 && n === 1) return new Promise<void>((_, reject) => (late = reject));
        if (index === 2 && n === 2) await fail();
      },
      (_, reply) => {
        replies.push(reply);
        if (replies.length !== 2) return;
        replies[0](false);
        late(new TransferError("Falha de conexão.", true));
        setTimeout(() => reply(true), 20);
      },
    );
    const sources = many(XML_BATCH_FILES * 3);
    expect(await sendXmls(sources, nothing(), server.options)).toMatchObject({ sent: sources.length, missing: 0 });
    expect(server.ask).toHaveBeenCalledTimes(2);
    expect([...tries.values()]).toEqual([3, 1, 3]);
  });

  it("encerra com o que chegou quando a pessoa não quer continuar, na primeira resposta", async () => {
    const started: number[] = [];
    const server = sending(async ({ index }) => {
      started.push(index);
      if (index >= 2) await fail();
    });
    expect(await sendXmls(many(XML_BATCH_FILES * 9), nothing(), server.options)).toEqual({ sent: XML_BATCH_FILES * 2, missing: XML_BATCH_FILES * 7, tried: true, stopped: "" });
    expect(server.ask).toHaveBeenCalledTimes(1);
    // Os três que estavam no ar, e mais nenhum.
    expect(started.sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it("não conta como faltando o que nem saiu daqui porque não deu para ler", async () => {
    const broken: XmlSource = { name: "sumiu.xml", size: 1, deflated: () => Promise.reject(new Error("x")) };
    const server = sending(() => {
      throw new TransferError("O escritório chegou ao limite.");
    });
    const left = nothing();
    expect(await sendXmls([broken, ...many(9)], left, server.options)).toEqual({ sent: 0, missing: 9, tried: true, stopped: "O escritório chegou ao limite." });
    expect(left.refused).toBe(1);
  });

  it("para sem perguntar quando a pessoa pede ou quando o servidor recusa de vez", async () => {
    const stopping = sending(({ index }) => {
      if (index === 1) stopping.stop();
      if (index) throw new TransferError("Envio cancelado.", true);
    });
    expect(await sendXmls(many(XML_BATCH_FILES * 5), nothing(), stopping.options)).toEqual({ sent: XML_BATCH_FILES, missing: XML_BATCH_FILES * 4, tried: true, stopped: "" });
    expect(stopping.ask).not.toHaveBeenCalled();

    const full = sending(({ index }) => {
      if (index) throw new TransferError("O escritório chegou ao limite de 100 notas guardadas.");
    });
    expect(await sendXmls(many(XML_BATCH_FILES * 5), nothing(), full.options)).toEqual({ sent: XML_BATCH_FILES, missing: XML_BATCH_FILES * 4, tried: true, stopped: "O escritório chegou ao limite de 100 notas guardadas." });
    expect(full.ask).not.toHaveBeenCalled();

    // Com a pergunta na tela, parar também a responde.
    const waiting = sending(
      () => {
        throw new TransferError("Falha de conexão.", true);
      },
      () => waiting.stop(),
    );
    expect(await sendXmls(many(3), nothing(), waiting.options)).toEqual({ sent: 0, missing: 3, tried: true, stopped: "" });

    // Parada antes do primeiro lote: nada pode ter chegado.
    const early = sending();
    early.stop();
    expect(await sendXmls(many(3), nothing(), early.options)).toEqual({ sent: 0, missing: 3, tried: false, stopped: "" });
  });

  it("nada para mandar", async () => {
    const server = sending();
    expect(await sendXmls([], nothing(), server.options)).toEqual({ sent: 0, missing: 0, tried: false, stopped: undefined });
    expect(server.arrived).toEqual([]);
  });
});
