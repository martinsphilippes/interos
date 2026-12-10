/**
 * Portal do Contador — senha da pessoa do portal sem depender de e-mail.
 *
 * - A Intercert define uma senha PROVISÓRIA (Administração › Parceiros › Equipe › "Definir senha") e a entrega à pessoa
 *   por um canal à escolha (WhatsApp, por exemplo).
 * - No primeiro acesso com ela, o portal só mostra "Sua senha de acesso": a pessoa troca pela dela (quem definiu a provisória
 *   não fica sabendo a senha final) ou segue com a provisória ("Continuar com a senha atual").
 * - Depois, a troca é direta em Perfil e segurança (senha atual + nova).
 *
 * Funções puras (servidor e navegador).
 */

export const PASSWORD_MIN_LENGTH = 8;
/** O Supabase Auth guarda a senha com bcrypt, que só considera os primeiros 72 bytes. */
export const PASSWORD_MAX_BYTES = 72;

/** Motivo para recusar a senha, ou null quando ela serve. */
export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `A senha deve ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`;
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) return "A senha está longa demais: use até 72 caracteres.";
  if (password.trim() !== password) return "A senha não pode começar nem terminar com espaço.";
  return null;
}

/** Sem caracteres que se confundem ao ditar ou copiar (0/O, 1/l/I). */
const PROVISIONAL_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Senha provisória aleatória e fácil de passar adiante (10 caracteres, sorteio do navegador/servidor). */
export function generateProvisionalPassword(length = 10, randomValues: (count: number) => Uint32Array = (count) => crypto.getRandomValues(new Uint32Array(count))): string {
  const values = randomValues(length);
  let out = "";
  for (let i = 0; i < length; i += 1) out += PROVISIONAL_ALPHABET[values[i] % PROVISIONAL_ALPHABET.length];
  return out;
}

/** Mensagem pronta para a Intercert mandar à pessoa (WhatsApp ou e-mail) depois de definir a senha provisória. */
export function provisionalPasswordMessage(input: { name: string; email: string; password: string; loginUrl: string }): string {
  const first = input.name.trim().split(/\s+/)[0] || input.name.trim();
  return [
    `Olá, ${first}! Seu acesso ao Portal do Contador da Intercert está pronto.`,
    "",
    `Entre em ${input.loginUrl}`,
    `E-mail: ${input.email}`,
    `Senha provisória: ${input.password}`,
    "",
    "No primeiro acesso, você pode criar a sua própria senha ou continuar com esta.",
  ].join("\n");
}
