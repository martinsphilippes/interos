/** Envio de arquivo em partes, do lado do navegador: o arquivo que mudou depois de escolhido e o motivo que o servidor deu. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { TransferError, failure, sha256OfBlob, uploadPartsOnly } from "@/components/files/stored-file-transfer";

const CHANGED = "O arquivo mudou ou não está mais no lugar. Escolha o arquivo de novo.";
/** Salvo de novo no disco: o navegador só descobre ao ler. */
const gone = () => Object.assign(new Blob(["x"]), { arrayBuffer: () => Promise.reject(new DOMException("changed", "NotReadableError")) });
const answer = (data: unknown) => Response.json({ ok: true, data });

afterEach(() => void vi.unstubAllGlobals());

describe("o arquivo que mudou depois de escolhido", () => {
  it("ao conferir, diz o que houve, e não vale tentar de novo", async () => {
    await expect(sha256OfBlob(gone())).rejects.toMatchObject({ name: "TransferError", message: CHANGED, retryable: false });
  });

  it("no meio do envio, para sem insistir e devolve o espaço", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url}`);
      return answer({ id: "a1", chunkSize: 4, chunkCount: 2 });
    });
    const file = Object.assign(new Blob(["12345678"]), { slice: (from: number) => (from ? gone() : new Blob(["1234"])) });
    await expect(uploadPartsOnly("/envio", file, {}, { release: true })).rejects.toThrow(CHANGED);
    expect(calls).toEqual(["POST /envio", "PUT /envio/a1?parte=0", "DELETE /envio/a1"]);
  });
});

describe("a recusa do servidor", () => {
  it("leva o motivo e o código; queda do servidor vale tentar de novo", async () => {
    expect(await failure(Response.json({ error: "Conversa não encontrada." }, { status: 404 }))).toMatchObject({ message: "Conversa não encontrada.", retryable: false, status: 404 });
    expect(await failure(new Response("<html>", { status: 502 }))).toMatchObject({ retryable: true, status: 502 });
    expect(await failure(Response.json({ error: "x" }, { status: 401 }))).toMatchObject({ message: "Sua sessão expirou. Entre de novo.", retryable: false, status: 401 });
    expect(await failure(new Response(null, { status: 429 }))).toBeInstanceOf(TransferError);
  });
});
