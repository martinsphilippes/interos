/** Lê uma resposta em linhas JSON conforme ela chega. Termina quando a conexão fecha; lança se ela cair. */
export async function* readJsonLines<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const lines = (rest + decoder.decode(value, { stream: !done })).split("\n");
      // A última pode ter chegado pela metade.
      rest = done ? "" : lines.pop()!;
      for (const line of lines) if (line.trim()) yield JSON.parse(line) as T;
      if (done) return;
    }
  } finally {
    // Quem parou de ler no meio (fechou a tela) solta a conexão.
    void reader.cancel().catch(() => undefined);
  }
}
