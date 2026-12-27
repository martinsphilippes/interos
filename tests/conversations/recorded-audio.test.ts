import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { oggCrc, opusChannels, opusPacketSamples, readWebmOpus, recordingFormat, recordingTarget, webmOpusToOgg } from "@/domain/recorded-audio";
import { recordedFile } from "@/components/conversations/audio-recording";

/** Áudio gravado na hora: o Chrome grava WebM/Opus, que o WhatsApp recusa. Fixture: gravação real do Chromium (1,5 s). */
const WEBM = new Uint8Array(readFileSync(join(import.meta.dirname, "fixtures", "gravado-no-chrome.webm")));
const ascii = (b: Uint8Array) => String.fromCharCode(...b);

function pages(ogg: Uint8Array) {
  const out: { type: number; granule: bigint; seq: number; packets: Uint8Array[]; crcOk: boolean }[] = [];
  const view = new DataView(ogg.buffer, ogg.byteOffset, ogg.byteLength);
  let pending: number[] = [];
  for (let i = 0; i < ogg.length; ) {
    expect(ascii(ogg.subarray(i, i + 4))).toBe("OggS");
    const segments = ogg.subarray(i + 27, i + 27 + ogg[i + 26]);
    let p = i + 27 + segments.length;
    const end = p + segments.reduce((a, b) => a + b, 0);
    const page = ogg.slice(i, end);
    page.fill(0, 22, 26);
    const packets: Uint8Array[] = [];
    for (const s of segments) {
      pending.push(...ogg.subarray(p, p + s));
      p += s;
      if (s < 255) {
        packets.push(Uint8Array.from(pending));
        pending = [];
      }
    }
    out.push({ type: ogg[i + 5], granule: view.getBigInt64(i + 6, true), seq: view.getUint32(i + 18, true), packets, crcOk: oggCrc(page) === view.getUint32(i + 22, true) });
    i = end;
  }
  return out;
}

describe("WebM do Chrome → Ogg do WhatsApp", () => {
  const { packets } = readWebmOpus(WEBM);
  const read = pages(webmOpusToOgg(WEBM));
  it("lê a gravação inteira e recusa o que não é WebM", () => {
    expect(packets.reduce((a, p) => a + opusPacketSamples(p), 0) / 48000).toBeCloseTo(1.5, 1);
    expect(() => readWebmOpus(new Uint8Array([1, 2, 3, 4]))).toThrow();
  });
  it("páginas com CRC certo, em sequência, com cabeçalhos e fim de fluxo", () => {
    expect(read.every((p) => p.crcOk)).toBe(true);
    expect(read.map((p) => p.seq)).toEqual(read.map((_, i) => i));
    expect(ascii(read[0].packets[0].subarray(0, 8))).toBe("OpusHead");
    expect(ascii(read[1].packets[0].subarray(0, 8))).toBe("OpusTags");
    expect(read.at(-1)!.type & 4).toBe(4);
  });
  it("mesmos pacotes, byte a byte, e duração certa no fim", () => {
    expect(read.slice(2).flatMap((p) => p.packets)).toEqual(packets);
    expect(read.at(-1)!.granule).toBe(BigInt(packets.reduce((a, p) => a + opusPacketSamples(p), 0)));
  });
  it("gravação cortada em qualquer ponto não estoura", () => {
    for (let cut = 400; cut < WEBM.length; cut += 53) expect(readWebmOpus(WEBM.subarray(0, cut)).packets.length).toBeLessThanOrEqual(packets.length);
  });
});

describe("arquivo pronto para o WhatsApp", () => {
  const stereo = WEBM.slice();
  stereo[stereo.findIndex((_, k) => ascii(stereo.subarray(k, k + 8)) === "OpusHead") + 9] = 2;
  it("Chrome vira .ogg; Safari fica .m4a", async () => {
    const chrome = await recordedFile(new Blob([WEBM]), "audio/webm;codecs=opus", new Date(2026, 11, 26, 9, 5, 7));
    expect("file" in chrome && [chrome.file.name, chrome.file.type]).toEqual(["audio-2026-12-26-090507.ogg", "audio/ogg"]);
    const safari = await recordedFile(new Blob(["x"]), "audio/mp4");
    expect("file" in safari && safari.file.name).toMatch(/\.m4a$/);
  });
  it("estéreo e formato desconhecido são recusados com explicação", async () => {
    expect(opusChannels(stereo)).toBe(2);
    expect(await recordedFile(new Blob([stereo]), "audio/webm;codecs=opus")).toEqual({ error: expect.stringContaining("mono") });
    expect(await recordedFile(new Blob(["x"]), "audio/mp4;codecs=opus")).toHaveProperty("error");
  });
  it("prefere Ogg, depois WebM, depois MP4", () => {
    const only = (...ok: string[]) => (t: string) => ok.includes(t);
    expect(recordingFormat(only("audio/ogg;codecs=opus", "audio/webm;codecs=opus"))).toBe("audio/ogg;codecs=opus");
    expect(recordingFormat(only("audio/webm;codecs=opus", "audio/mp4"))).toBe("audio/webm;codecs=opus");
    expect(recordingFormat(only())).toBeNull();
    expect(recordingTarget("audio/ogg;codecs=opus")).toBe("como-esta");
  });
});
