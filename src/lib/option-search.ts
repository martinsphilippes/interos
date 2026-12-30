/** Com mais opções que isso, digitar é mais rápido que rolar: o seletor ganha busca. */
export const SEARCH_FROM = 7;

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/**
 * A opção serve para o que foi digitado? Cada palavra pode estar em qualquer parte e em qualquer ordem, sem depender de
 * acento, maiúscula ou pontuação ("50251389" acha "50.251.389 CAMILA…"; "silva camila" também).
 */
export function matchesOption(label: string, query: string): boolean {
  const text = plain(label);
  return query.split(/\s+/).every((word) => text.includes(plain(word)));
}
