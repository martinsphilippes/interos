/** Metade de um emoji: sobra quando o texto é cortado no meio dele. */
const HALF_EMOJI = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Sem o que o banco recusa, e com ele a gravação inteira: o caractere nulo e a metade de um emoji. */
export const storable = (text: string): string => text.split("\0").join("").replace(HALF_EMOJI, "");

/** Até `max` letras, sem partir um emoji no meio. */
export const clip = (text: string, max: number): string => storable(text.slice(0, max));
