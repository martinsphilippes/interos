/** Endereços do ConnectInter (seção 8.9): as telas, as rotas e o aplicativo do celular. */
import { CHAT_VIEWS, type ChatView } from "@/domain/partners/office-chat";
import { OFFICE_DEPARTMENTS, type OfficeDepartment } from "@/domain/partners/office-clients";

export const CHAT_PATH = "/portal-contador/conversas";
export const CHAT_API = "/api/portal-contador/conversas";
export const BATCHES_PATH = `${CHAT_PATH}/envios`;
export const CHAT_TEMPLATES_PATH = `${CHAT_PATH}/modelos`;
export const CHAT_SETTINGS_PATH = `${CHAT_PATH}/ajustes`;

/** O que a tela de conversas mostra, com os mesmos nomes no endereço e na rota. */
export interface ChatFilters {
  view: ChatView;
  q: string;
  department: OfficeDepartment | "";
  channelId: string;
}

/** Os filtros que estão no endereço, no servidor e no navegador. O que não existe é como se não estivesse. */
export function readFilters(get: (name: string) => string | null | undefined): ChatFilters {
  const [view, department] = [get("aba"), get("departamento")];
  return {
    view: CHAT_VIEWS.find((v) => v === view) ?? "responder",
    q: (get("busca") ?? "").trim().slice(0, 100),
    department: OFFICE_DEPARTMENTS.find((d) => d === department) ?? "",
    channelId: get("numero") ?? "",
  };
}

export function filterParams({ view, q, department, channelId }: ChatFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (view !== "responder") params.set("aba", view);
  if (q) params.set("busca", q);
  if (department) params.set("departamento", department);
  if (channelId) params.set("numero", channelId);
  return params;
}

export function chatHref(id?: string, filters?: ChatFilters): string {
  const params = filters ? filterParams(filters) : new URLSearchParams();
  if (id) params.set("conversa", id);
  const query = params.toString();
  return query ? `${CHAT_PATH}?${query}` : CHAT_PATH;
}

export const batchHref = (id: string): string => `${BATCHES_PATH}/${encodeURIComponent(id)}`;
export const chatApi = (id: string, officeId: string): string => `${CHAT_API}/${encodeURIComponent(id)}?${new URLSearchParams({ escritorio: officeId })}`;
export const mediaHref = (messageId: string, download = false): string => `${CHAT_API}/midia/${encodeURIComponent(messageId)}${download ? "?download=1" : ""}`;
