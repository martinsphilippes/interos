/** Endereços da tela "App dos clientes" (AppInter). Fora dos componentes de cliente: as páginas também usam. */
export const APP_PATH = "/portal-contador/app";
export const APP_TABS = ["pedidos", "documentos", "solicitacoes", "acessos", "ajustes"] as const;
export type AppTab = (typeof APP_TABS)[number];

export function appHref(tab: AppTab, params: Readonly<Record<string, string | undefined>> = {}): string {
  const query = new URLSearchParams({ aba: tab });
  for (const [k, v] of Object.entries(params)) if (v) query.set(k, v);
  return `${APP_PATH}?${query}`;
}
