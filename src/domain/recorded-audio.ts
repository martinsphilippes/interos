/**
 * Áudio gravado na hora pelo atendente: do que o navegador grava ao que o WhatsApp aceita (puro, sem dependência).
 *
 * O Chrome grava WebM/Opus e o WhatsApp não aceita WebM. O Opus em si é o mesmo da nota de voz do WhatsApp — só o
 * contêiner muda —, então o WebM é reempacotado em Ogg pacote a pacote, sem recodificar e sem perda (RFC 7845).
 */

/**
 * Em ordem: Ogg/Opus (Firefox) já é o formato final; WebM/Opus (Chrome, Edge) é reempacotado; MP4 (Safari) é AAC. O MP4
 * vem por último porque no Chrome ele é Opus dentro de MP4, que o WhatsApp não lê.
 */
const PREFERRED = ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/mp4"] as const;

export function recordingFormat(supported: (mime: string) => boolean): string | null {
  return PREFERRED.find((m) => supported(m)) ?? null;
}

/** O que fazer com a gravação para o WhatsApp aceitar. null = não tem como enviar. */
export function recordingTarget(recordedMime: string): "como-esta" | "ogg" | null {
  const base = recordedMime.split(";")[0].trim().toLowerCase();
  if (base === "audio/ogg") return "como-esta";
  if (base === "audio/webm") return "ogg";
  if (base === "audio/mp4") return /codecs=["']?opus/i.test(recordedMime) ? null : "como-esta";
  return null;
}

// ---------------------------------------------------------------------------------------------
// WebM → pacotes Opus
// ---------------------------------------------------------------------------------------------

const ID = {
  EBML: 0x1a45dfa3,
  Segment: 0x18538067,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  CodecID: 0x86,
  CodecPrivate: 0x63a2,
  Cluster: 0x1f43b675,
  SimpleBlock: 0xa3,
  BlockGroup: 0xa0,
  Block: 0xa1,
} as const;

/** Elementos-mestre: o leitor entra neles em vez de pular — o tamanho deles pode ser "desconhecido". */
const MASTERS: ReadonlySet<number> = new Set([
  ID.Segment,
  ID.Tracks,
  ID.TrackEntry,
  ID.Cluster,
  ID.BlockGroup,
]);

/**
 * Inteiro de tamanho variável do EBML. `keepMarker` mantém o bit de comprimento (para IDs). `null`
 * quando os bytes acabam no meio dele — a gravação cortada.
 */
function vint(
  b: Uint8Array,
  i: number,
  keepMarker: boolean,
): { value: number; size: number; unknownSize: boolean } | null {
  const first = b[i];
  if (first === undefined) return null;
  if (first === 0) throw new Error("webm: inteiro inválido");
  let size = 1;
  while (!(first & (0x80 >> (size - 1)))) size += 1;
  if (i + size > b.length) return null;
  let value = keepMarker ? first : first & (0xff >> size);
  let allOnes = value === 0xff >> size;
  for (let k = 1; k < size; k += 1) {
    const byte = b[i + k]!;
    value = value * 256 + byte;
    if (byte !== 0xff) allOnes = false;
  }
  return { value, size, unknownSize: !keepMarker && allOnes };
}

export interface WebmOpus {
  readonly head: Uint8Array;
  readonly packets: Uint8Array[];
}

/** O OpusHead (CodecPrivate) e os pacotes de áudio, na ordem, de um WebM de faixa Opus única. */
export function readWebmOpus(webm: Uint8Array): WebmOpus {
  if (webm.length < 4 || vint(webm, 0, true)?.value !== ID.EBML) {
    throw new Error("webm: não é EBML");
  }
  let codec: string | null = null;
  let head: Uint8Array | null = null;
  const packets: Uint8Array[] = [];
  let i = 0;
  while (i < webm.length) {
    const id = vint(webm, i, true);
    const length = id ? vint(webm, i + id.size, false) : null;
    // O gravador pode parar no meio do cabeçalho de um elemento: fica o que veio inteiro.
    if (!id || !length) break;
    const start = i + id.size + length.size;
    if (MASTERS.has(id.value)) {
      i = start;
      continue;
    }
    // Só mestre pode ter tamanho desconhecido; num elemento folha ele não diz onde parar.
    if (length.unknownSize) throw new Error("webm: elemento de tamanho desconhecido");
    const end = start + length.value;
    // O gravador pode parar no meio de um elemento: o último incompleto é deixado de lado.
    if (end > webm.length) break;
    const body = webm.subarray(start, end);
    if (id.value === ID.CodecID) codec = new TextDecoder().decode(body);
    else if (id.value === ID.CodecPrivate) head = body.slice();
    else if (id.value === ID.SimpleBlock || id.value === ID.Block) {
      const track = vint(body, 0, false);
      if (!track || body.length < track.size + 4) {
        i = end;
        continue;
      }
      const flags = body[track.size + 2]!;
      // Lacing junta vários pacotes num bloco; o MediaRecorder não usa, e não é lido aqui.
      if (flags & 0x06) throw new Error("webm: bloco com lacing");
      packets.push(body.slice(track.size + 3));
    }
    i = end;
  }
  if (codec !== "A_OPUS") throw new Error(`webm: faixa não é Opus (${codec ?? "sem codec"})`);
  if (!head || new TextDecoder().decode(head.subarray(0, 8)) !== "OpusHead") {
    throw new Error("webm: sem OpusHead");
  }
  if (packets.length === 0) throw new Error("webm: sem áudio");
  return { head, packets };
}

/**
 * Quantos canais o Opus tem (byte 9 do OpusHead), num WebM ou num Ogg; `null` se não for Opus. O
 * WhatsApp só aceita Ogg/Opus mono.
 */
export function opusChannels(bytes: Uint8Array): number | null {
  if (String.fromCharCode(...bytes.subarray(0, 4)) === "OggS") {
    const nseg = bytes[26] ?? 0;
    const head = bytes.subarray(27 + nseg);
    return new TextDecoder().decode(head.subarray(0, 8)) === "OpusHead"
      ? (head[9] ?? null)
      : null;
  }
  try {
    return readWebmOpus(bytes).head[9] ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Pacotes Opus → Ogg
// ---------------------------------------------------------------------------------------------

/** Quantas amostras a 48 kHz um pacote Opus carrega, pelo byte TOC (RFC 6716 §3.1). */
export function opusPacketSamples(packet: Uint8Array): number {
  const toc = packet[0];
  if (toc === undefined) return 0;
  const config = toc >> 3;
  let tenthsOfMs: number;
  if (config < 12) tenthsOfMs = [100, 200, 400, 600][config % 4]!;
  else if (config < 16) tenthsOfMs = [100, 200][config % 2]!;
  else tenthsOfMs = [25, 50, 100, 200][config % 4]!;
  const frameCode = toc & 0x03;
  const frames = frameCode === 0 ? 1 : frameCode < 3 ? 2 : (packet[1] ?? 0) & 0x3f;
  return (frames * tenthsOfMs * 48) / 10;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let r = i << 24;
    for (let k = 0; k < 8; k += 1) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

/** O CRC do Ogg (polinômio 0x04c11db7, sem reflexão), sobre a página com o campo de CRC zerado. */
export function oggCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ b) & 0xff]!) >>> 0;
  return crc >>> 0;
}

const SERIAL = 0x494e5445;
/** Até cinquenta pacotes por página — com os de 60 ms do Chrome, uma página a cada três segundos. */
const PACKETS_PER_PAGE = 50;

function page(
  type: number,
  granule: bigint,
  seq: number,
  packets: readonly Uint8Array[],
): Uint8Array {
  const segments: number[] = [];
  for (const p of packets) {
    let rest = p.length;
    while (rest >= 255) {
      segments.push(255);
      rest -= 255;
    }
    segments.push(rest);
  }
  if (segments.length > 255) throw new Error("ogg: página com segmentos demais");
  const body = packets.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(27 + segments.length + body);
  const v = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53], 0);
  out[4] = 0;
  out[5] = type;
  v.setBigInt64(6, granule, true);
  v.setUint32(14, SERIAL, true);
  v.setUint32(18, seq, true);
  out[26] = segments.length;
  out.set(segments, 27);
  let o = 27 + segments.length;
  for (const p of packets) {
    out.set(p, o);
    o += p.length;
  }
  v.setUint32(22, oggCrc(out), true);
  return out;
}

function opusTags(): Uint8Array {
  const vendor = new TextEncoder().encode("interos");
  const out = new Uint8Array(8 + 4 + vendor.length + 4);
  const v = new DataView(out.buffer);
  out.set(new TextEncoder().encode("OpusTags"), 0);
  v.setUint32(8, vendor.length, true);
  out.set(vendor, 12);
  v.setUint32(12 + vendor.length, 0, true);
  return out;
}

/** O mesmo Opus, do contêiner WebM para o Ogg — sem recodificar. */
export function webmOpusToOgg(webm: Uint8Array): Uint8Array<ArrayBuffer> {
  const { head, packets } = readWebmOpus(webm);
  const pages: Uint8Array[] = [page(0x02, BigInt(0), 0, [head]), page(0, BigInt(0), 1, [opusTags()])];
  let granule = BigInt(0);
  let group: Uint8Array[] = [];
  let segments = 0;
  const flush = (last: boolean) => {
    pages.push(page(last ? 0x04 : 0, granule, pages.length, group));
    group = [];
    segments = 0;
  };
  packets.forEach((p, k) => {
    const needed = Math.floor(p.length / 255) + 1;
    if (group.length >= PACKETS_PER_PAGE || segments + needed > 255) flush(false);
    group.push(p);
    segments += needed;
    granule += BigInt(opusPacketSamples(p));
    if (k === packets.length - 1) flush(true);
  });
  const total = pages.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of pages) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
