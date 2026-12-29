/** Uma página de uma lista maior: `total` conta a lista inteira (já filtrada), `rows` traz só o que a tela mostra. */
export interface Paged<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** Página pedida na URL (`?pagina=`). Texto inválido ou zero abre a primeira; passado do fim, a última que existe. */
export function pageOf<T>(items: T[], requested: string | undefined, pageSize: number): Paged<T> {
  const last = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(Math.max(1, Math.trunc(Number(requested)) || 1), last);
  return { rows: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize };
}
