/**
 * XMLInter (seção 8.8), o caminho no navegador: achar os XML no que foi solto ou escolhido e mandar em lotes que caibam num
 * pedido, sem perder nem repetir nada quando a internet cai.
 */
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { TransferError } from "@/components/files/stored-file-transfer";
import { inTurns } from "@/components/portal-contador/use-run";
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

  it("lê as pastas soltas na tela inteiras, mesmo vindo aos poucos", async () => {
    const leaf = (path: string) => ({ isFile: true, isDirectory: false, fullPath: path, file: (done: (f: File) => void) => done(file(path.split("/").at(-1)!)) });
    const folder = (path: string, children: object[]) => ({
      isFile: false,
      isDirectory: true,
      fullPath: path,
      createReader: () => {
        const rest = [...children];
        // O Chrome entrega no máximo 100 por vez.
        return { readEntries: (done: (some: object[]) => void) => done(rest.splice(0, 100)) };
      },
    });
    const month = folder("/Clientes/Novembro", Array.from({ length: 230 }, (_, i) => leaf(`/Clientes/Novembro/${i + 1}.xml`)));
    const items = [folder("/Clientes", [month, leaf("/Clientes/leia-me.txt")]), leaf("/solto.xml")].map((e) => ({ webkitGetAsEntry: () => e }));
    const picked = await dropped({ files: [], items } as unknown as DataTransfer)();
    expect(picked).toHaveLength(232);
    expect([picked[0].path, picked[229].path, picked[230].path, picked[231].path]).toEqual(["Clientes/Novembro/1.xml", "Clientes/Novembro/230.xml", "Clientes/leia-me.txt", "solto.xml"]);
    // Sem acesso às pastas, ficam os arquivos.
    const plain = await dropped({ files: [file("a.xml")], items: [{ webkitGetAsEntry: () => null }] } as unknown as DataTransfer)();
    expect(plain.map((p) => p.path)).toEqual(["a.xml"]);
  });
});

/** `bytes` = tamanho comprimido; `size` = aberto. */
const source = (name: string, bytes = 10, size = 100): XmlSource => ({ name, size, deflated: async () => new Uint8Array(bytes) });
const many = (n: number, bytes?: number, size?: number) => Array.from({ length: n }, (_, i) => source(`${i + 1}.xml`, bytes, size));
type Sent = { index: number; files: readonly PackedXml[] };
/** Servidor de mentira: `answer` pode falhar; guarda só o que chegou. */
function sending(answer: (batch: Sent) => void | Promise<void> = () => undefined, onLost: SendOptions["onLost"] = async () => false) {
  const arrived: Sent[] = [];
  const progress: number[] = [];
  const controller = new AbortController();
  const lost = vi.fn(onLost);
  const options: SendOptions = {
    send: async (batch) => {
      await answer(batch);
      arrived.push(batch);
    },
    onProgress: (n) => void progress.push(n),
    onLost: lost,
    signal: controller.signal,
  };
  return { options, arrived, progress, lost, stop: () => controller.abort(), names: () => arrived.sort((a, b) => a.index - b.index).flatMap((b) => b.files.map((f) => f.name)) };
}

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
      expect(await sendXmls(sources, left, server.options)).toEqual({ sent: sources.length, stopped: undefined });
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
    expect(await sendXmls([source("enorme.xml", XML_BATCH_BYTES + 1), source("a.xml"), broken, source("b.xml")], left, server.options)).toEqual({ sent: 2, stopped: undefined });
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
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        online = true;
        return true;
      },
    );
    const sources = many(XML_BATCH_FILES * 6);
    expect(await sendXmls(sources, nothing(), server.options)).toEqual({ sent: sources.length, stopped: undefined });
    expect(server.lost).toHaveBeenCalledExactlyOnceWith("Falha de conexão.");
    expect(server.names()).toEqual(sources.map((s) => s.name));
    expect(server.arrived.map((b) => b.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect([tries.get(0), tries.get(1)]).toEqual([1, 2]);
  });

  it("encerra com o que chegou quando a pessoa não quer continuar", async () => {
    const server = sending(({ index }) => {
      if (index >= 2) throw new TransferError("Falha de conexão.", true);
    });
    expect(await sendXmls(many(XML_BATCH_FILES * 5), nothing(), server.options)).toEqual({ sent: XML_BATCH_FILES * 2, stopped: "" });
  });

  it("para sem perguntar quando a pessoa pede ou quando o servidor recusa de vez", async () => {
    const stopping = sending(({ index }) => {
      if (index === 1) stopping.stop();
      if (index) throw new TransferError("Envio cancelado.", true);
    });
    expect(await sendXmls(many(XML_BATCH_FILES * 5), nothing(), stopping.options)).toEqual({ sent: XML_BATCH_FILES, stopped: "" });
    expect(stopping.lost).not.toHaveBeenCalled();

    const full = sending(({ index }) => {
      if (index) throw new TransferError("O escritório chegou ao limite de 100 notas guardadas.");
    });
    expect(await sendXmls(many(XML_BATCH_FILES * 5), nothing(), full.options)).toEqual({ sent: XML_BATCH_FILES, stopped: "O escritório chegou ao limite de 100 notas guardadas." });
    expect(full.lost).not.toHaveBeenCalled();
  });

  it("nada para mandar", async () => {
    const server = sending();
    expect(await sendXmls([], nothing(), server.options)).toEqual({ sent: 0, stopped: undefined });
    expect(server.arrived).toEqual([]);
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
