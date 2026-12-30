/**
 * Estado dos filtros das listas do Suporte (lido no servidor a partir da URL e usado no cliente): chamados e a situação
 * dos artigos da base de conhecimento.
 */

/** Filtros na URL (parâmetros em português). */
export interface TicketFilterState {
  q: string;
  status: string; // lista separada por vírgula ou "abertos"
  prioridade: string;
  fila: string;
  atendente: string; // id, "meus", "fila" (meus e os em aberto sem atendente) ou "sem"
  canal: string;
  produto: string;
  sla: string; // em_risco | violado | atencao
  resposta: string; // pendente
  periodo: string; // hoje | 7d | 30d | mes | 90d | ""
  reaberto: string; // "1"
  ordem: string; // fila | recentes | antigos | resolvidos
}

export const EMPTY_FILTERS: TicketFilterState = { q: "", status: "", prioridade: "", fila: "", atendente: "", canal: "", produto: "", sla: "", resposta: "", periodo: "", reaberto: "", ordem: "" };

export function readTicketFilters(params: Record<string, string | string[] | undefined>): TicketFilterState {
  const out = { ...EMPTY_FILTERS };
  for (const key of Object.keys(EMPTY_FILTERS) as (keyof TicketFilterState)[]) {
    const v = params[key];
    out[key] = (Array.isArray(v) ? v[0] : v) ?? "";
  }
  return out;
}

/**
 * Filtro de atendente: "meus" (atribuídos a quem vê), "fila" (a "Minha fila" da Central: os meus e os em aberto ainda
 * sem atendente, a mesma conta dos indicadores do escopo "minha"), "sem" (sem atendente) ou o id de um atendente.
 */
export function matchesAssignee(row: { assigneeId?: string; open: boolean }, atendente: string, currentUserId: string): boolean {
  if (!atendente) return true;
  if (atendente === "meus") return row.assigneeId === currentUserId;
  if (atendente === "fila") return row.assigneeId === currentUserId || (!row.assigneeId && row.open);
  if (atendente === "sem") return !row.assigneeId;
  return row.assigneeId === atendente;
}

/** Artigo da base na situação pedida (?situacao=publicado|rascunho; vazio = todos). */
export function matchesArticleSituation(article: { published: boolean }, situacao: string): boolean {
  if (situacao === "publicado") return article.published;
  if (situacao === "rascunho") return !article.published;
  return true;
}

/**
 * Estado local de uma lista cujos filtros (ou aba) moram na URL. A troca local mostra o valor novo na hora e vai para a
 * URL (router.replace); quando a URL muda (a própria troca ou o clique num cartão do topo), o estado passa a ser o da
 * URL. Guardar a última URL vista, e não a URL de quando o valor foi escolhido, é o que faz o cartão que aponta para
 * uma URL já visitada voltar a valer: antes, o valor escolhido ali reaparecia e o clique não mudava nada.
 * Uso: `const synced = followUrl(state, url, valueOfUrl); if (synced !== state) setState(synced);` na renderização.
 */
export interface UrlBacked<T> {
  /** A URL (ou o parâmetro dela) que o estado já viu. */
  url: string;
  value: T;
}

export function followUrl<T>(state: UrlBacked<T>, url: string, fromUrl: T): UrlBacked<T> {
  return state.url === url ? state : { url, value: fromUrl };
}

/** Query string dos filtros preenchidos, na ordem dos campos ("" sem nenhum). */
export function filtersQuery(filters: object): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (typeof value === "string" && value) params.set(key, value);
  return params.toString();
}
