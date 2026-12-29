/**
 * Portal do Contador — XMLInter (seção 8.8): o que sai na exportação — que notas, em que pasta cada arquivo e as colunas da
 * planilha. Puro.
 */
import { clip } from "../../lib/text";
import { safeFolderName } from "../stored-files";
import { XML_TAXES } from "./fiscal-keys";
import { formatAnyDocument, type OfficeClient } from "./office-clients";
import { cancelledOn, contentIds, eventFileId, isValidState, linksOf, xmlMonthId, type XmlContent, type XmlMonth, type XmlNote, type XmlSide, type XmlState } from "./office-xml";
import type { XmlMove } from "./xml-import";
import { XML_KIND_LABELS, XML_PURPOSE_LABELS, XML_SIDE_LABELS, XML_SIDE_NAMES, XML_STATE_LABELS, XML_TAX_LABELS } from "./xml-texts";

/** Notas por exportação. */
export const XML_EXPORT_MAX = 20_000;

/** pastas: por cliente, mês, lado e tipo · unica: tudo junto · planilha: sem os XML. */
export const XML_LAYOUTS = ["pastas", "unica", "planilha"] as const;
export type XmlLayout = (typeof XML_LAYOUTS)[number];

/** O mês de um cliente numa exportação. */
export interface XmlExportCard {
  clientId: string;
  month: string;
  /** Exportar só o que mudou depois disto. */
  since?: string;
}

export interface XmlExport extends XmlMove {
  type: "exportacao";
  layout: XmlLayout;
  /** Só o que chegou ou mudou depois da exportação anterior. */
  onlyNew: boolean;
  /** Instante da exportação: o que mudar depois fica para a próxima. */
  at: string;
  cards: XmlExportCard[];
  notes: number;
}

/** A nota vista por um cliente. Sem cliente, na lista do escritório inteiro. */
export interface XmlRow {
  note: XmlNote;
  client?: Pick<OfficeClient, "id" | "tradeName" | "document">;
  side?: XmlSide;
}

type Client = NonNullable<XmlRow["client"]>;

/**
 * Diz de quem é cada nota numa exportação aberta em `at`. A que chegou depois disso fica de fora; a que só mudou depois
 * (foi cancelada) vai como está: baixar de novo uma exportação antiga não pode perder nota.
 */
export function exportFilter(cards: readonly XmlExportCard[], at: string): (note: Pick<XmlNote, "links" | "month" | "createdAt" | "touchedAt">) => ReturnType<typeof linksOf> {
  const wanted = new Map(cards.map((card) => [xmlMonthId(card.clientId, card.month), card]));
  return (note) =>
    note.createdAt > at
      ? []
      : linksOf(note).filter(({ clientId }) => {
          const card = wanted.get(xmlMonthId(clientId, note.month));
          return card !== undefined && note.touchedAt > (card.since ?? "");
        });
}

/** As notas de cada mês exportado, na ordem do cliente, do mês e da emissão. A nota entre dois clientes sai nos dois. */
export function exportRows(notes: readonly XmlNote[], { cards, at }: Pick<XmlExport, "cards" | "at">, clients: ReadonlyMap<string, Client>): XmlRow[] {
  const linksIn = exportFilter(cards, at);
  return sortRows(
    notes.flatMap((note) =>
      linksIn(note).flatMap(({ clientId, side }): XmlRow[] => {
        const client = clients.get(clientId);
        return client ? [{ note, client, side }] : [];
      }),
    ),
  );
}

const sortKey = ({ note }: XmlRow) => note.issuedOn ?? note.month;
export const sortRows = (rows: XmlRow[]): XmlRow[] =>
  rows.sort((a, b) => (a.client?.tradeName ?? "").localeCompare(b.client?.tradeName ?? "", "pt-BR") || a.note.month.localeCompare(b.note.month) || sortKey(a).localeCompare(sortKey(b)) || a.note.number - b.note.number);

// ---------------------------------------------------------------------------
// Pastas
// ---------------------------------------------------------------------------

export interface XmlExportFile {
  /** Caminho dentro do .zip. */
  path: string;
  /** Conteúdo em `partner_xml_files`. */
  id: string;
  content: XmlContent;
  at: string;
}

/** À parte, para ninguém escriturar como venda uma nota que não vale. */
const STATE_FOLDERS: Partial<Record<XmlState, string>> = { cancelada: "Canceladas", substituida: "Substituídas", denegada: "Denegadas", "sem-autorizacao": "Sem autorização" };

/** Chave e tipo, como os programas fiscais costumam nomear. A nota de serviço sem chave leva prestador, número e mês. */
const nameOf = (note: XmlNote): string => (note.key ? `${note.key}-${note.kind}` : note.id.slice(note.officeId.length + 2));

const clientFolder = ({ tradeName, document }: Client): string => safeFolderName(`${clip(tradeName, 60).trim()} ${document}`);

export function exportFiles(rows: readonly XmlRow[], layout: Exclude<XmlLayout, "planilha">): XmlExportFile[] {
  const seen = new Set<string>();
  return rows.flatMap(({ note, client, side }) => {
    // Numa pasta só, a nota entre dois clientes sai uma vez.
    if (layout === "unica" && seen.has(note.id)) return [];
    seen.add(note.id);
    const voided = note.kind === "inutilizacao";
    const place = layout === "unica" ? (voided ? ["Inutilizações"] : []) : [...(client ? [clientFolder(client)] : []), note.month, ...(voided ? ["Inutilizações"] : [...(side ? [XML_SIDE_LABELS[side]] : []), XML_KIND_LABELS[note.kind]])];
    const file = (folder: string | undefined, name: string, id: string, content: XmlContent | undefined): XmlExportFile[] => (content ? [{ path: [...place, ...(folder ? [folder] : []), `${name}.xml`].join("/"), id, content, at: note.touchedAt }] : []);
    return [
      ...file(STATE_FOLDERS[note.state], nameOf(note), note.id, note.xml),
      ...note.events.flatMap((e) => file("Eventos", `${note.key ?? nameOf(note)}-evento-${e.code}-${e.seq}`, eventFileId(note.id, e), e.xml)),
    ];
  });
}

/** Arquivos que `exportFiles` faz de uma nota que sai para `links` clientes. */
export const exportFileCount = (note: Parameters<typeof contentIds>[0], links: number, layout: XmlLayout): number => (layout === "planilha" ? 0 : contentIds(note).length * (layout === "pastas" ? links : Math.min(links, 1)));

/** Nome do arquivo baixado: "xml-2026-11-mercado-sao-jose", "xml-2026-11". */
export function exportName(cards: readonly XmlExportCard[], clients: ReadonlyMap<string, Client>): string {
  const months = [...new Set(cards.map((c) => c.month))].sort();
  const owners = [...new Set(cards.map((c) => c.clientId))];
  const client = owners.length === 1 ? clients.get(owners[0]) : undefined;
  return [`xml-${months.length > 1 ? `${months[0]}-a-${months.at(-1)}` : months[0]}`, client && slug(client.tradeName)].filter(Boolean).join("-");
}

const slug = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);

// ---------------------------------------------------------------------------
// Planilha
// ---------------------------------------------------------------------------

export interface XmlColumn {
  header: string;
  width: number;
  /** valor: em reais · data: "AAAA-MM-DD" · numero: inteiro sem separador, por maior que seja. */
  format?: "valor" | "data" | "numero";
  value: (row: XmlRow) => string | number | undefined;
}

const money = (cents: number | undefined): number | undefined => (cents === undefined ? undefined : cents / 100);
const doc = (raw: string | undefined): string | undefined => raw && formatAnyDocument(raw);

/** Só o evento chegou, ou o número não foi usado. */
const hasValue = ({ note }: XmlRow): boolean => note.kind !== "inutilizacao" && Boolean(note.xml);
/** Entra na soma do cliente, como na tela: foi autorizada, não foi cancelada nem substituída, e ele vendeu ou comprou. */
const counts = (row: XmlRow): boolean => hasValue(row) && isValidState(row.note.state) && row.side !== "outra";

/**
 * Colunas da planilha. Somar a coluna Valor dá o mesmo que a tela: o valor da nota que não conta fica em outra coluna, e os
 * impostos dela, em branco. Coluna que ficaria vazia não aparece.
 */
export function sheetColumns(rows: readonly XmlRow[]): XmlColumn[] {
  const some = (test: (row: XmlRow) => unknown) => rows.some((row) => Boolean(test(row)));
  const taxes = XML_TAXES.filter((tax) => some((row) => counts(row) && row.note.taxes?.[tax]));
  return [
    ...(some((r) => r.client)
      ? ([
          { header: "Cliente", width: 32, value: (r) => r.client?.tradeName },
          { header: "CNPJ/CPF do cliente", width: 20, value: (r) => doc(r.client?.document) },
          { header: "Lado", width: 11, value: (r) => r.side && XML_SIDE_NAMES[r.side] },
        ] satisfies XmlColumn[])
      : []),
    { header: "Mês", width: 10, value: ({ note }) => `${note.month.slice(5)}/${note.month.slice(0, 4)}` },
    { header: "Tipo", width: 13, value: ({ note }) => XML_KIND_LABELS[note.kind] },
    { header: "Série", width: 8, value: ({ note }) => note.serie },
    { header: "Número", width: 12, format: "numero", value: ({ note }) => note.number || undefined },
    ...(some(({ note }) => note.lastNumber && note.lastNumber !== note.number) ? [{ header: "Até o número", width: 12, format: "numero", value: ({ note }) => note.lastNumber } satisfies XmlColumn] : []),
    { header: "Emissão", width: 12, format: "data", value: ({ note }) => note.issuedOn },
    { header: "Situação", width: 17, value: ({ note }) => XML_STATE_LABELS[note.state] },
    { header: "Emitente", width: 34, value: ({ note }) => note.issuer.name },
    { header: "CNPJ/CPF do emitente", width: 20, value: ({ note }) => doc(note.issuer.doc) },
    { header: "Destinatário", width: 34, value: ({ note }) => note.recipient?.name },
    { header: "CNPJ/CPF do destinatário", width: 20, value: ({ note }) => doc(note.recipient?.doc) },
    { header: "Finalidade", width: 16, value: ({ note }) => note.purpose && XML_PURPOSE_LABELS[note.purpose] },
    { header: "Natureza da operação", width: 30, value: ({ note }) => note.nature },
    { header: "CFOP", width: 14, value: ({ note }) => note.cfops?.join(", ") },
    { header: "Valor", width: 14, format: "valor", value: (row) => (counts(row) ? money(row.note.total) : undefined) },
    ...(some((row) => hasValue(row) && !counts(row)) ? [{ header: "Valor que não conta", width: 19, format: "valor", value: (row) => (hasValue(row) && !counts(row) ? money(row.note.total) : undefined) } satisfies XmlColumn] : []),
    ...(some((row) => counts(row) && row.note.discount) ? [{ header: "Desconto já tirado", width: 18, format: "valor", value: (row) => (counts(row) ? money(row.note.discount) : undefined) } satisfies XmlColumn] : []),
    ...taxes.map((tax): XmlColumn => ({ header: XML_TAX_LABELS[tax], width: 13, format: "valor", value: (row) => (counts(row) ? money(row.note.taxes?.[tax]) : undefined) })),
    { header: "Cancelada em", width: 14, format: "data", value: ({ note }) => cancelledOn(note) },
    { header: "Protocolo", width: 18, value: ({ note }) => note.protocol },
    { header: "Chave de acesso", width: 48, value: ({ note }) => note.key },
  ];
}

/** Clientes e meses de uma exportação. `onlyNew`: do mês já exportado, só o que mudou desde então. */
export const exportCards = (months: readonly XmlMonth[], onlyNew: boolean): XmlExportCard[] =>
  months.flatMap(({ clientId, month, exportedAt, changed }) => {
    if (!onlyNew || !exportedAt) return [{ clientId, month }];
    return changed ? [{ clientId, month, since: exportedAt }] : [];
  });
