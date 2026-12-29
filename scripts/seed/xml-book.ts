/**
 * As notas de um escritório na memória: o mesmo caminho da gravação do XMLInter (src/server/partners/xml.ts), sem banco.
 * Serve à demonstração, que parte de XML inventados, e aos testes das regras.
 */
import { crc32, deflateRawSync } from "node:zlib";
import { readFiscalXml } from "../../src/domain/partners/fiscal-xml";
import {
  applyDeltas,
  clientDirectory,
  mergeXmls,
  planBook,
  seriesIdsOf,
  shrunkMonths,
  seriesOf,
  type IncomingXml,
  type XmlChange,
  type XmlMonth,
  type XmlNote,
  type XmlTally,
} from "../../src/domain/partners/office-xml";
import type { XmlSeries } from "../../src/domain/partners/xml-series";

/** Um XML como a rota de importação o entrega: lido e comprimido. */
export function incomingXml(source: string): IncomingXml[] {
  const { pieces, refused } = readFiscalXml(source);
  if (refused.length) throw new Error(`XML recusado: ${refused[0].reason}`);
  return pieces.map(({ doc, source: own }) => {
    const bytes = Buffer.from(own ?? source, "utf8");
    return { doc, data: deflateRawSync(bytes, { level: 9 }).toString("base64"), size: bytes.length, crc: crc32(bytes) };
  });
}

export class MemoryXmlBook {
  notes = new Map<string, XmlNote>();
  series = new Map<string, XmlSeries>();
  months = new Map<string, XmlMonth>();
  /** Conteúdo comprimido, por id. */
  files = new Map<string, { id: string; noteId: string; data: string }>();

  constructor(
    readonly officeId: string,
    public clients: { id: string; document: string }[],
  ) {}

  import(sources: readonly string[], importId: string, now: string): XmlTally {
    const incoming = sources.flatMap(incomingXml);
    const { changes, files, tally } = mergeXmls(incoming, this.notes, clientDirectory(this.clients), { officeId: this.officeId, importId, now });
    for (const file of files) this.files.set(file.id, file);
    this.apply(changes, now);
    return tally;
  }

  apply(changes: readonly XmlChange[], now: string): void {
    const changed = new Set(changes.map(({ before, after }) => (before ?? after)!.id));
    const remaining = new Map(
      shrunkMonths(changes).map(({ seriesId, month }) => [
        `${seriesId}|${month}`,
        [...this.notes.values()].filter((n) => !changed.has(n.id) && n.kind !== "inutilizacao" && n.month === month && seriesOf(n)?.id === seriesId).map((n) => n.number),
      ]),
    );
    const known = new Map(seriesIdsOf(changes).flatMap((id) => (this.series.has(id) ? [[id, this.series.get(id)!]] : [])));
    const { series, deltas } = planBook(changes, known, now, remaining);
    for (const card of applyDeltas(deltas, this.months, this.officeId, now)) this.months.set(card.id, card);
    for (const s of series) this.series.set(s.id, s);
    for (const { before, after } of changes) {
      if (after) this.notes.set(after.id, after);
      else this.notes.delete(before!.id);
    }
  }
}
