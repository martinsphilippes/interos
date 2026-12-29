/**
 * Variação da mensagem do boleto («Variar as palavras», na tela «Enviar boletos»): cada cliente recebe o texto da empresa
 * com alguns trechos trocados por outros de mesmo sentido. Puro: sem servidor.
 *
 * Só muda o que está na lista daqui, sempre por outra forma do mesmo grupo: nada é inventado na hora. Os dados ({chave}),
 * os rótulos e o nome da empresa não mudam. O sorteio sai do id da cobrança: a mesma cobrança tem sempre as mesmas
 * palavras, e só a saudação acompanha a hora.
 */
import { dayGreeting } from "@/lib/format";
import { addressRoom, type BoletoTextValues } from "./boleto-text";

interface Group {
  /** Dizem a mesma coisa: qualquer uma delas no texto da empresa é um trecho que varia. */
  forms: string[];
  /** Só entram no sorteio: escritas pela empresa, podem querer dizer outra coisa ("enviamos ontem"). */
  drawn?: string[];
  /** Só no começo da frase. */
  start?: true;
  /** O que precisa estar antes e logo depois, na mesma linha, para a troca dar certo. */
  before?: RegExp;
  after?: RegExp;
}

const DATE = /^\s+[*_~]?(?:\{vencimento\}|\d{1,2}\/\d{1,2})/;
const THE_BOLETO = /^\s+(?:o|o\s+seu|seu)\s+boleto(?!\p{L})/iu;
const END = /^[*_~]?(?:[.!;]|\s*$)/;
const COMMA = /^[*_~]?,/;

/** "agradecemos pela confiança" e as outras formas de agradecer, para cada coisa que se agradece. */
const thanks = (what: string): Group => ({
  start: true,
  forms: [`agradecemos pela ${what}`, `agradecemos a ${what}`, `obrigado pela ${what}`, `muito obrigado pela ${what}`],
});

/** As formas ficam em minúscula: a primeira letra acompanha a do trecho que saiu. */
const GROUPS: Group[] = [
  // Quem fala e o que está mandando
  { start: true, forms: ["aqui é a", "aqui é da", "aqui é a equipe da", "quem fala é a"], after: /^\s+intercert(?!\p{L})/iu },
  { forms: ["está encaminhando", "está enviando"], drawn: ["encaminha", "envia"] },
  { forms: ["estamos encaminhando", "estamos enviando"], drawn: ["encaminhamos", "enviamos"] },
  { start: true, forms: ["segue", "estamos enviando", "estamos encaminhando"], drawn: ["aqui está"], after: THE_BOLETO },
  { start: true, forms: ["segue abaixo", "segue logo abaixo"] },
  { forms: ["informamos que", "avisamos que", "comunicamos que"] },
  { start: true, forms: ["passando para lembrar que", "passamos para lembrar que", "lembramos que"], drawn: ["vale lembrar que"] },
  { forms: ["já está disponível", "está disponível"], drawn: ["já está pronto"], before: /(?<!\p{L})boleto(?!\p{L})/iu },

  // O que o boleto cobra e quando vence
  { forms: ["boleto referente à", "boleto da", "boleto relativo à"], after: /^\s+(?:\{parcela\}|(?:sua\s+)?mensalidade)/iu },
  { forms: ["correspondente ao uso", "referente ao uso"], drawn: ["pelo uso"], after: /^\s+d[eo]\s+(?:nosso\s+)?sistema/iu },
  { forms: ["com vencimento em", "com vencimento no dia", "com vencimento dia"], after: DATE },
  { forms: ["vence em", "vence no dia", "vence dia"], after: DATE },
  { forms: ["até o dia"], drawn: ["até"], after: DATE },

  // Como pagar e o portal
  { start: true, forms: ["logo abaixo,", "abaixo,", "mais abaixo,", "a seguir,"] },
  { forms: ["logo abaixo"], drawn: ["abaixo", "a seguir"], after: /^(?!\s+d[aeo]s?(?!\p{L}))/iu },
  {
    forms: ["disponibilizamos também", "também disponibilizamos", "deixamos também", "também deixamos", "enviamos também", "também enviamos"],
    after: /^\s+(?:os?|as?|seus?|suas?|uma?)\s/iu,
  },
  { forms: ["por meio do qual", "através do qual"], drawn: ["pelo qual"] },
  { forms: ["por meio da qual", "através da qual"], drawn: ["pela qual"] },
  { forms: ["você poderá", "você pode"], after: /^\s+(?:abrir|acessar|acompanhar|baixar|conferir|consultar|copiar|emitir|encontrar|fazer|imprimir|pagar|usar|ver)(?!\p{L})/iu },
  { forms: ["acessar", "consultar"], drawn: ["ver", "conferir"], after: /^\s+(?:todos\s+)?(?:os\s+)?seus\s+boletos(?!\p{L})/iu },
  { forms: ["de forma prática e rápida", "de forma rápida e prática", "de maneira prática e rápida", "com praticidade e rapidez"] },
  { forms: ["de forma simples e rápida", "de forma rápida e simples", "de maneira simples e rápida"] },
  { forms: ["de forma rápida e segura", "de forma segura e rápida", "com rapidez e segurança", "com segurança e rapidez"] },
  { forms: ["a qualquer momento", "a qualquer hora"] },
  { forms: ["para copiar com um toque", "para copiar com um só toque"] },
  { forms: ["abra o portal", "acesse o portal", "entre no portal"] },
  { start: true, forms: ["confira antes de pagar:", "antes de pagar, confira:", "na hora de pagar, confira:"] },
  { forms: ["o beneficiário é", "quem recebe é"], after: /^\s+[*_~]?\{beneficiario\}/ },
  {
    forms: ["se já pagou", "caso já tenha pago", "se o pagamento já foi feito", "caso o pagamento já tenha sido feito", "se já efetuou o pagamento", "caso já tenha efetuado o pagamento"],
    after: COMMA,
  },
  { forms: ["desconsidere", "ignore"], after: /^\s+est[ea]\s+(?:mensagem|aviso|lembrete)(?!\p{L})/iu },
  { forms: ["por favor", "por gentileza"] },

  // Votos
  { forms: ["aproveita para desejar", "aproveita a oportunidade para desejar", "quer desejar"], drawn: ["deseja"] },
  { forms: ["aproveitamos para desejar", "aproveitamos a oportunidade para desejar", "queremos desejar", "desejamos"] },
  { forms: ["a você e sua família", "a você e à sua família", "a você e a toda a sua família"] },
  { forms: ["para você e sua família", "para você e para a sua família", "para você e toda a sua família"] },
  { forms: ["um feliz Ano Novo", "um ótimo Ano Novo", "um excelente Ano Novo", "um próspero Ano Novo"] },
  { forms: ["repleto de", "cheio de"], drawn: ["com"] },
  { forms: ["repleta de", "cheia de"], drawn: ["com"] },
  { forms: ["saúde, paz, prosperidade e realizações", "paz, saúde, prosperidade e realizações", "saúde, prosperidade, paz e realizações", "saúde, paz, realizações e prosperidade"] },
  { forms: ["saúde, paz e prosperidade", "paz, saúde e prosperidade", "saúde, prosperidade e paz"] },
  { start: true, forms: ["boas festas!", "ótimas festas!", "boas festas para você!"] },
  { start: true, forms: ["tenha um ótimo dia", "tenha um excelente dia", "um ótimo dia para você"] },

  // Dúvidas, agradecimento e despedida
  {
    forms: ["em caso de dúvidas ou necessidade de suporte", "se tiver dúvidas ou precisar de suporte", "caso tenha dúvidas ou precise de suporte", "se surgir alguma dúvida ou precisar de suporte"],
  },
  { forms: ["em caso de dúvidas", "em caso de dúvida", "se tiver dúvidas", "se tiver alguma dúvida", "caso tenha dúvidas", "caso tenha alguma dúvida", "qualquer dúvida"], after: COMMA },
  {
    start: true,
    forms: ["dúvidas? Responda esta mensagem.", "ficou com dúvidas? Responda esta mensagem.", "se tiver dúvidas, responda esta mensagem.", "qualquer dúvida, é só responder esta mensagem."],
  },
  { forms: ["é só responder", "basta responder"] },
  { forms: ["estamos à disposição para ajudar", "estamos aqui para ajudar", "conte conosco", "conte com a gente"], after: END },
  { forms: ["estamos à disposição", "ficamos à disposição", "seguimos à disposição"], after: END },
  { forms: ["entre em contato conosco", "fale conosco", "fale com a gente"], before: /(?:^|[.!?:;,])\s*$/ },
  ...["confiança", "preferência", "parceria", "atenção"].map(thanks),
  { start: true, forms: ["atenciosamente", "cordialmente", "um abraço"], after: /^[*_~]?(?:,|\s*$)/ },
];

// ---------------------------------------------------------------------------
// Onde estão os trechos
// ---------------------------------------------------------------------------

/** Trecho do texto que varia, com as formas que podem entrar no lugar dele. */
interface Passage {
  start: number;
  end: number;
  /** Do que o sorteio deste trecho depende, além da cobrança: não muda quando a empresa mexe em outra parte do texto. */
  key: string;
  forms: string[];
}

const ACCENTS: Record<string, string> = { a: "[aáàâã]", e: "[eéê]", i: "[ií]", o: "[oóôõ]", u: "[uúü]", c: "[cç]" };
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Acha a forma como a empresa digitou: sem acento ("referente a"), com espaço a mais, com ou sem maiúscula. */
const patternOf = (form: string): string => Array.from(fold(form), (ch) => ACCENTS[ch] ?? (ch === " " ? "[ \\t\\u00a0]+" : ch.replace(/[?.]/, "\\$&"))).join("");

const MATCHERS = GROUPS.map((group) => {
  const longestFirst = [...group.forms].sort((a, b) => b.length - a.length);
  return { group, regex: new RegExp(`(?<![\\p{L}\\p{N}{_])(?:${longestFirst.map(patternOf).join("|")})(?![\\p{L}\\p{N}}_])`, "giu") };
});

/** Antes do trecho, na linha: nada, o fim de outra frase, ou só sinais (asterisco, emoji). */
const SENTENCE_START = /(?:^|[.!?…:]\S*\s+)[^\p{L}\p{N}{}]*$/u;
const LINE_START = /^[^\p{L}\p{N}{}]*$/u;
/** "Não estamos enviando" não tem o mesmo sentido em todas as formas. */
const NEGATED = /(?<!\p{L})(?:n[aã]o|nem|nunca)\s+$/iu;
/** Escrito todo em maiúsculas: a forma trocada destoaria. */
const isShouted = (own: string) => /^(?=.*\p{Lu}{2})[^\p{Ll}]*$/u.test(own.replace(/\{\w+\}/g, ""));

/** "Olá, {cliente}!", "Prezado(a) {contato},", "Bom dia!", no começo da linha. */
const GREETING =
  /(ol[aá]|oi|bom dia|boa tarde|boa noite|prezad[oa](?:\([oa]\))?|car[oa](?:\([oa]\))?)(?:,?[ \t\u00a0]+([*_~]?\{(?:cliente|contato)\}[*_~]?))?(?:[,!.][ \t\u00a0]+tudo bem\?|[!,.:])?/giu;
/** Depois da saudação: o fim da linha ou outra frase. */
const AFTER_GREETING = /^(?:[^\p{L}\p{N}{]*$|[*_~]*\s+[^\p{L}\p{N}{]*\p{Lu})/u;

function greetingForms(own: string, name: string | undefined, hello: string, alreadyAsks: boolean): string[] | null {
  // "Bom dia" escrito pela empresa acompanha a hora em que a conversa é aberta.
  const typed = own.replace(/^(?:bom dia|boa tarde|boa noite)/iu, hello);
  const formal = /^(?:prezad|car)/i.test(own);
  if (!name) return formal || !/[?!,.:]$/.test(own) ? null : [typed, "Olá!", `${hello}!`, ...(alreadyAsks ? [] : ["Olá, tudo bem?"])];
  if (formal) return [typed, ...(name.includes("contato") ? [] : [`Prezado(a) ${name},`]), `Olá, ${name}!`, `${hello}, ${name}!`];
  return [typed, `Olá, ${name}!`, `${hello}, ${name}!`, ...(alreadyAsks ? [] : [`Olá, ${name}, tudo bem?`, `${hello}, ${name}, tudo bem?`])];
}

/** Os trechos do texto que variam, na ordem, sem um em cima do outro: vale o mais comprido. */
function passagesOf(text: string, hello: string): Passage[] {
  const found: Passage[] = [];
  const around = (start: number, end: number) => {
    const lineEnd = text.indexOf("\n", end);
    return { before: text.slice(text.lastIndexOf("\n", start - 1) + 1, start), after: text.slice(end, lineEnd < 0 ? undefined : lineEnd) };
  };
  for (const m of text.matchAll(GREETING)) {
    const [own, , name] = m;
    const end = m.index + own.length;
    const { before, after } = around(m.index, end);
    if (!LINE_START.test(before) || !AFTER_GREETING.test(after) || isShouted(own)) continue;
    const forms = greetingForms(own, name, hello, /tudo bem/i.test(text.slice(0, m.index) + text.slice(end)));
    if (forms) found.push({ start: m.index, end, key: "saudação", forms: [...new Set(forms)] });
  }
  for (const [g, { group, regex }] of MATCHERS.entries()) {
    let times = 0;
    for (const { 0: own, index } of text.matchAll(regex)) {
      const end = index + own.length;
      const { before, after } = around(index, end);
      if (isShouted(own) || NEGATED.test(before)) continue;
      if ((group.start && !SENTENCE_START.test(before)) || (group.before && !group.before.test(before)) || (group.after && !group.after.test(after))) continue;
      const others = [...group.forms, ...(group.drawn ?? [])].filter((form) => fold(form) !== fold(own));
      const capital = own.charAt(0) !== own.charAt(0).toLowerCase();
      found.push({ start: index, end, key: `${g}.${times++}`, forms: [own, ...others.map((form) => (capital ? form.charAt(0).toUpperCase() + form.slice(1) : form))] });
    }
  }
  const kept: Passage[] = [];
  for (const p of found.sort((a, b) => b.end - b.start - (a.end - a.start))) if (!kept.some((k) => p.start < k.end && k.start < p.end)) kept.push(p);
  return kept.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------------------
// Sorteio
// ---------------------------------------------------------------------------

/** Número espalhado a partir de um texto (FNV-1a com mistura final): ids quase iguais dão números bem diferentes. */
function numberFrom(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Raiz das palavras compridas: "referente" e "referentes" são a mesma repetição. */
const roots = (text: string) => new Set(Array.from(fold(text.replace(/\{\w+\}/g, " ")).matchAll(/\p{L}{5,}/gu), (m) => m[0].slice(0, 5)));
/** Quanto o trecho ocupa no endereço que abre a conversa. */
const encoded = (text: string) => encodeURIComponent(text).length;

interface Draw {
  seed: string;
  hello: string;
  /** Quanto o endereço da conversa ainda pode crescer. */
  room: number;
}

/** Percorre os trechos na ordem, com as formas que cabem ali: sem repetir palavra da frase e sem passar do tamanho. */
function walk(input: string, hello: string, room: number, choose: (forms: string[], key: string) => string): string {
  const text = input.normalize("NFC");
  let out = "";
  let from = 0;
  for (const { start, end, key, forms } of passagesOf(text, hello)) {
    out += text.slice(from, start);
    from = end;
    const own = text.slice(start, end);
    const known = roots(own);
    const line = roots(`${out.slice(out.lastIndexOf("\n") + 1)} ${/^[^\n]*/.exec(text.slice(end))![0]}`);
    const grows = (form: string) => encoded(form) - encoded(own);
    const repeats = (form: string) => Array.from(roots(form)).some((root) => !known.has(root) && line.has(root));
    const fits = forms.filter((form) => grows(form) <= Math.max(0, room) && !repeats(form));
    const chosen = fits.length > 0 ? choose(fits, key) : own;
    room -= grows(chosen);
    out += chosen;
  }
  return out + text.slice(from);
}

/** O texto com um sorteio: o mesmo `seed` dá sempre o mesmo texto. */
export const varyBoletoText = (text: string, { seed, hello, room }: Draw): string => walk(text, hello, room, (forms, key) => forms[numberFrom(`${seed}|${key}`) % forms.length]);

/** Quantos trechos do texto mudam de um cliente para outro. */
export function boletoVariationCount(text: string): number {
  let count = 0;
  walk(text, "Olá", Infinity, (forms) => {
    if (forms.length > 1) count += 1;
    return forms[0];
  });
  return count;
}

/** A mensagem que a empresa escreveu e se ela varia de um cliente para outro. */
export interface BoletoMessageText {
  text: string;
  vary: boolean;
}

/**
 * O texto de uma cobrança, ainda com as {chaves}. Com a variação ligada, é o sorteado para ela (`seed` = id da cobrança),
 * que nunca passa do tamanho do endereço que abre o aplicativo no Windows com os dados desta cobrança (`values`).
 */
export function boletoTextFor({ text, vary }: BoletoMessageText, values: BoletoTextValues, seed: string, now: Date): string {
  return vary ? varyBoletoText(text, { seed, hello: dayGreeting(now), room: addressRoom(text, values) }) : text;
}
