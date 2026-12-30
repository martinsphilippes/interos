/**
 * A mensagem do boleto pela Meta, no texto que a empresa escreveu («Editar a mensagem», no quadro «Pela Meta»). Puro: sem
 * servidor. A prévia da tela, a análise da Meta e o envio usam as mesmas funções.
 *
 * A Meta só manda texto aprovado, igual para todos: cada {chave} vira uma variável ({{1}}, {{2}}…) e os dados de cada
 * cliente vão na mesma ordem. Mudou uma palavra, precisa de outra aprovação.
 */
import { boletoTemplateOf, oneLine, SAMPLE_BILLING, SAMPLE_CLIENT, SAMPLE_PORTAL_URL, sameBoletoBody, sendableBoletoTemplate, type Beneficiary } from "./boleto-send";
import { boletoFieldProblem, boletoTextValues, LONGEST_BOLETO_VALUES, normalizeBoletoText, type BoletoTextField, type BoletoTextInput, type BoletoTextValues } from "./boleto-text";
import type { MessageTemplate } from "./types";

/** A mensagem inteira, já preenchida: é o que a Meta aceita quando há PDF ou botão. */
export const META_TEXT_LIMIT = 1_024;

/** Os dados que cabem no texto. O PDF vai anexado e o Pix, no botão de copiar: escritos, eles passariam do tamanho. */
export const BOLETO_META_FIELDS: readonly BoletoTextField[] = ["cliente", "contato", "parcela", "valor", "vencimento", "linhaDigitavel", "linkPortal", "beneficiario"];

/** O texto de quem nunca editou. Mudou aqui, quem usa o padrão para de enviar até a Meta aprovar de novo. */
export const DEFAULT_BOLETO_META_TEXT = `Prezado {cliente}

A Equipe INTERCERT está encaminhando o boleto referente à {parcela} correspondente ao uso do nosso sistema com vencimento em {vencimento}.

Para responder mande mensagem para (88)98856-1147

Aproveitamos para informar que o número destinado ao suporte e atendimento permanece o mesmo: (88)98856-1147

Código do boleto:
{linhaDigitavel}

Portal do Cliente: {linkPortal}

A equipe INTERCERT aproveita para desejar a você e sua família um Feliz Ano Novo, repleto de saúde, paz, prosperidade e realizações!

Em caso de dúvidas ou necessidade de suporte, estamos à disposição para ajudar.

Agradecemos pela confiança em nossos serviços. Boas festas!

Atenciosamente,
Equipe INTERCERT

OBS: Se não quiser receber por aqui, responda SAIR`;

const FIELD = /\{(\w+)\}/g;
const isMetaField = (key: string): key is BoletoTextField => (BOLETO_META_FIELDS as readonly string[]).includes(key);

/** Mais de uma linha em branco seguida, a Meta não aceita. */
export const normalizeBoletoMetaText = (text: string): string => normalizeBoletoText(text).replace(/\n{3,}/g, "\n\n");

/** O texto como vai à análise: cada dado vira a próxima variável, mesmo o que se repete. */
export function boletoMetaBody(text: string): string {
  let n = 0;
  return text.replace(FIELD, () => `{{${++n}}}`);
}

/** A Meta não aceita dado vazio nem com quebra de linha: sem nome no contato, vai o do cliente. */
const forMeta = (values: BoletoTextValues): BoletoTextValues => {
  const ready = { ...values, parcela: values.parcela.replace("/", " de "), contato: values.contato || values.cliente };
  return Object.fromEntries(Object.entries(ready).map(([key, value]) => [key, oneLine(value)])) as BoletoTextValues;
};

export const boletoMetaValues = (input: Omit<BoletoTextInput, "links"> & { portalUrl: string }): BoletoTextValues => forMeta(boletoTextValues({ ...input, links: { pdf: "", portal: input.portalUrl } }));

/** Dados inventados da amostra que vai à análise, da prévia e do teste: nenhum cliente de verdade. */
export const sampleBoletoMetaValues = (beneficiary: Beneficiary): BoletoTextValues =>
  boletoMetaValues({ billing: SAMPLE_BILLING, client: SAMPLE_CLIENT, contactName: "Maria", beneficiary, portalUrl: SAMPLE_PORTAL_URL });

/** Os valores de {{1}}, {{2}}… na ordem em que aparecem no texto. */
export const boletoMetaParams = (text: string, values: BoletoTextValues): string[] => Array.from(text.matchAll(FIELD), (m) => (isMetaField(m[1]) ? values[m[1]] : ""));

/** O texto como o cliente lê. */
export const boletoMetaText = (text: string, values: BoletoTextValues): string => text.replace(FIELD, (all, key: string) => (isMetaField(key) ? values[key] : all));

const LONGEST = forMeta({ ...LONGEST_BOLETO_VALUES, contato: "" });
const hasWord = (text: string) => /[\p{L}\d]/u.test(text);

/** O que impede de mandar o texto para a Meta, escrito para quem edita; null = pode. */
export function boletoMetaTextProblem(input: string): string | null {
  const text = normalizeBoletoMetaText(input);
  if (!text) return "Escreva a mensagem.";
  const field = boletoFieldProblem(text);
  if (field) return field;
  if (text.includes("{linkBoleto}")) return "Tire {linkBoleto}: o PDF já vai anexado, no topo da mensagem.";
  if (text.includes("{pix}")) return "Tire {pix}: o Pix já vai no botão de copiar.";
  if (text.includes("{")) {
    if (!hasWord(text.slice(0, text.indexOf("{")))) return "A Meta não aceita mensagem que começa com um dado. Escreva uma palavra antes, como «Prezado».";
    if (!hasWord(text.slice(text.lastIndexOf("}") + 1))) return "A Meta não aceita mensagem que termina com um dado. Escreva uma frase no fim.";
  }
  const over = boletoMetaText(text, LONGEST).length - META_TEXT_LIMIT;
  if (over > 0) return `Ficou grande demais: com os dados preenchidos, a Meta aceita até 1.024 letras. Tire umas ${Math.ceil(over / 10) * 10}.`;
  return null;
}

/** Festa e oferta: a Meta costuma tratar como propaganda a mensagem que tem uma destas. */
const PROMOTIONAL = /feliz (?:natal|ano novo|p[áa]scoa)|pr[óo]spero ano novo|boas festas|promo[çc](?:[ãa]o|[õo]es)|descontos?|ofertas?|gr[áa]tis|brindes?|sorteios?|cupo(?:m|ns)|black friday/giu;

/** O que vale saber antes de mandar; nada aqui impede. */
export function boletoMetaTextNotes(text: string): string[] {
  const notes: string[] = [];
  const found = [...new Map(Array.from(text.matchAll(PROMOTIONAL), ([phrase]) => [phrase.toLowerCase(), phrase])).values()];
  if (found.length > 0) {
    const phrases = found.map((phrase) => `«${phrase}»`).join(", ").replace(/, ([^,]+)$/, " e $1");
    notes.push(`${phrases} ${found.length === 1 ? "pode" : "podem"} fazer a Meta tratar a mensagem como propaganda: ela custa mais e alguns clientes podem não receber.`);
  }
  const words = text.replace(FIELD, " ").match(/[\p{L}\d]+/gu)?.length ?? 0;
  const fields = text.match(FIELD)?.length ?? 0;
  if (fields > 0 && words <= 2 * fields) notes.push("É pouco texto para tantos dados: a Meta pode recusar.");
  if (text.includes("{contato}")) notes.push("O primeiro nome sai como está no cadastro do contato, inclusive apelido. Sem nome no cadastro, vai o nome do cliente.");
  return notes;
}

type SentTemplate = Pick<MessageTemplate, "name" | "status" | "body" | "sentBody" | "sourceText" | "header" | "rejectedReason" | "createdAt">;

/** O texto da tela que gerou o modelo. Os primeiros não o guardavam: eram todos o texto padrão. */
const sourceOf = (t: SentTemplate) => t.sourceText ?? (sameBoletoBody(t, boletoMetaBody(DEFAULT_BOLETO_META_TEXT)) ? DEFAULT_BOLETO_META_TEXT : undefined);

/** O último texto que a Meta aprovou, fora o de agora: para onde voltar se o novo demorar ou for recusado. */
export function lastApprovedMetaText(templates: readonly SentTemplate[], current: string): string | undefined {
  return [...templates]
    .filter((t) => boletoTemplateOf(t.name))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(sourceOf)
    .find((text) => text !== undefined && text !== current && sendableBoletoTemplate(templates, boletoMetaBody(text)) !== null);
}
