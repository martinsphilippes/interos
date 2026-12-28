/** O documento aberto na tela: baixado uma vez, serve ao visualizador, a "Compartilhar" e a "Baixar". */
const files = new Map<string, Promise<Blob>>();
const KEEP = 3;

async function load(src: string): Promise<Blob> {
  const response = await fetch(src);
  if (response.ok) return response.blob();
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  throw new Error(body?.error ?? "Não foi possível abrir o documento.");
}

export function loadFile(src: string): Promise<Blob> {
  const found = files.get(src);
  if (found) return found;
  const pending = load(src);
  files.set(src, pending);
  // Falhou: a próxima tentativa busca de novo.
  pending.catch(() => files.delete(src));
  for (const old of [...files.keys()].slice(0, -KEEP)) files.delete(old);
  return pending;
}
