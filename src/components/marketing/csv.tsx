import { parseCsv } from "@/lib/csv";

export { parseCsv };

const normalizeHeader = (h: string) =>
  h
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

export interface CsvRecords<K extends string> {
  rows: Partial<Record<K, string>>[];
  /** Colunas do cabeçalho reconhecidas. */
  recognized: K[];
  /** Cabeçalhos ignorados. */
  ignored: string[];
}

/**
 * Converte o CSV em objetos usando a 1ª linha como cabeçalho. `fields` mapeia a chave de saída para
 * os nomes aceitos no cabeçalho (sem acentos, minúsculas, só letras): { email: ["email", "e-mail"] }.
 */
export function csvToRecords<K extends string>(text: string, fields: Record<K, string[]>): CsvRecords<K> {
  const [header, ...body] = parseCsv(text);
  if (!header) return { rows: [], recognized: [], ignored: [] };
  const columnKey: (K | null)[] = header.map((h) => {
    const n = normalizeHeader(h);
    const entry = (Object.entries(fields) as [K, string[]][]).find(([, aliases]) => aliases.map(normalizeHeader).includes(n));
    return entry ? entry[0] : null;
  });
  const rows = body.map((cells) => {
    const out: Partial<Record<K, string>> = {};
    columnKey.forEach((key, i) => {
      if (key && cells[i]) out[key] = cells[i];
    });
    return out;
  });
  return {
    rows,
    recognized: columnKey.filter((k): k is K => k !== null),
    ignored: header.filter((_, i) => columnKey[i] === null),
  };
}

export const LEAD_CSV_FIELDS = {
  nome: ["nome", "name", "contato"],
  empresa: ["empresa", "company", "razaosocial", "nomefantasia"],
  telefone: ["telefone", "fone", "celular", "whatsapp", "phone"],
  email: ["email", "e-mail", "mail"],
  cidade: ["cidade", "city", "municipio"],
  origem: ["origem", "fonte", "source"],
  interesse: ["interesse", "produto", "interest"],
};

export const PROSPECT_CSV_FIELDS = {
  nome: LEAD_CSV_FIELDS.nome,
  empresa: LEAD_CSV_FIELDS.empresa,
  telefone: LEAD_CSV_FIELDS.telefone,
  email: LEAD_CSV_FIELDS.email,
  cidade: LEAD_CSV_FIELDS.cidade,
};
