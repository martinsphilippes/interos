/** A linha "Anexo: …" que o registro de uma mensagem enviada ganha no fim do texto (puro). */
export function attachedLine(names: readonly string[]): string {
  return `\n\nAnexo: ${names.join(", ")}`;
}

/** Separa a linha do anexo do texto da mensagem (o cliente não a recebe: ela é só do registro). */
export function splitAttachedLine(body: string): { text: string; attached?: string } {
  const at = body.lastIndexOf("\n\nAnexo: ");
  const attached = at < 0 ? "" : body.slice(at + "\n\nAnexo: ".length);
  return !attached || attached.includes("\n") ? { text: body } : { text: body.slice(0, at), attached };
}
