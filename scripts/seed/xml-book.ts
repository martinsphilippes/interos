/**
 * As notas de um escritório na memória: o mesmo caminho da gravação do XMLInter (src/server/partners/xml.ts), sem banco.
 * Serve à demonstração, que parte de XML inventados, e aos testes das regras.
 */
import {
  applyDeltas,
  clientDirectory,
  mergeXmls,
  planBook,
  renumberedIds,
  seriesIdsOf,
  shrunkMonths,
  seriesOf,
  type IncomingXml,
  type XmlChange,
  type XmlMerge,
  type XmlMonth,
  type XmlNote,
  type XmlReplaced,
} from "../../src/domain/partners/office-xml";
import type { XmlSeries } from "../../src/domain/partners/xml-series";
import { readXml } from "../../src/server/partners/xml-read";

/** Um XML como a importação o entrega às regras: lido e comprimido. */
export function incomingXml(source: string): IncomingXml[] {
  const { items, refused } = readXml("exemplo.xml", Buffer.from(source, "utf8"));
  if (refused.length) throw new Error(`XML recusado: ${refused[0].reason}`);
  return items;
}

export class MemoryXmlBook {
  notes = new Map<string, XmlNote>();
  series = new Map<string, XmlSeries>();
  months = new Map<string, XmlMonth>();
  /** Conteúdo comprimido, por id. */
  files = new Map<string, XmlMerge["files"][number]>();
  /** Substituídas que ainda não chegaram. */
  replaced: XmlReplaced[] = [];

  constructor(
    readonly officeId: string,
    public clients: { id: string; document: string }[],
  ) {}

  import(sources: readonly string[], importId: string, now: string): XmlMerge {
    const merge = mergeXmls(sources.flatMap(incomingXml), this.notes, clientDirectory(this.clients), { officeId: this.officeId, importId, now, replaced: this.replaced });
    for (const file of merge.files) this.files.set(file.id, file);
    this.replaced = merge.replaced;
    this.apply(merge.changes, now);
    return merge;
  }

  apply(changes: readonly XmlChange[], now: string): void {
    const moved = renumberedIds(changes);
    const remaining = new Map(
      shrunkMonths(changes).map(({ seriesId, month }) => [
        `${seriesId}|${month}`,
        [...this.notes.values()].filter((n) => !moved.has(n.id) && n.kind !== "inutilizacao" && n.month === month && seriesOf(n)?.id === seriesId).map((n) => n.number),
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
