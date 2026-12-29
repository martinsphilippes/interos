/** Endereços do XMLInter (seção 8.8). Fora dos componentes de cliente: as páginas também usam. */
export const XML_PATH = "/portal-contador/xml";
const XML_API = "/api/portal-contador/xml";
export const XML_VIEWS = ["clientes", "numeros", "notas", "sem-cliente", "chaves", "historico"] as const;
export type XmlView = (typeof XML_VIEWS)[number];

const withQuery = (path: string, params: Readonly<Record<string, string | undefined>>): string => {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) query.set(k, v);
  const text = query.toString();
  return text ? `${path}?${text}` : path;
};

export const xmlHref = (view: XmlView, params: Readonly<Record<string, string | undefined>> = {}): string => withQuery(XML_PATH, { visao: view === "clientes" ? undefined : view, ...params });
/** Uma importação ou, com `batch`, um lote dela. */
export const xmlImportHref = (officeId: string, code: string, batch?: number): string => withQuery(XML_API, { escritorio: officeId, importacao: code, lote: batch?.toString() });
/** O XML de uma nota ou, com `event`, de um evento dela. */
export const xmlFileHref = (noteId: string, event?: string): string => withQuery(`${XML_API}/${encodeURIComponent(noteId)}`, { evento: event });
export const xmlSheetHref = (params: Readonly<Record<string, string | undefined>>): string => withQuery(`${XML_API}/planilha`, params);
export const xmlExportHref = (id: string): string => `${XML_API}/exportar/${encodeURIComponent(id)}`;
