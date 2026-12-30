/**
 * ConnectInter (seção 8.9): os modelos de mensagem do escritório. Fora das 24 horas o WhatsApp só entrega texto que a
 * Meta aprovou antes; o que muda de cliente para cliente entra em campos, escritos entre chaves: "{cliente}". Puro.
 */
import { fillTemplate, placeholderCount } from "../message-variables";
import type { BaseEntity } from "../types";
import { plain } from "./office-clients";

/** Campos que o portal preenche. Os outros (`livre`) são perguntados na hora de mandar. */
export const AUTO_FIELDS = {
  cliente: { label: "Cliente", example: "Mercado São José" },
  contato: { label: "Contato", example: "Joana" },
  atendente: { label: "Atendente", example: "Ana" },
  documento: { label: "Documento", example: "DAS de novembro de 2026" },
  mes: { label: "Mês", example: "novembro de 2026" },
} as const;
export type AutoField = keyof typeof AUTO_FIELDS;

export interface TemplateField {
  key: AutoField | "livre";
  label: string;
}

export type ChatTemplateStatus = "analise" | "aprovado" | "recusado" | "pausado" | "desligado";
export type ChatTemplateCategory = "utilidade" | "divulgacao" | "outra";

/** Modelo na conta do escritório na Meta. Id `<escritório>__<id na Meta>`: os números da mesma conta usam os mesmos. */
export interface ChatTemplate extends BaseEntity {
  officeId: string;
  wabaId: string;
  /** Nome técnico, que a Meta exige. */
  name: string;
  language: string;
  /** Nome que o escritório vê. */
  title: string;
  standard?: StandardTemplate;
  /** Com {{1}}, {{2}}… no lugar dos campos. */
  body: string;
  footer?: string;
  /** documento: leva um arquivo · outro: pede algo que o portal não preenche (imagem fixa, botão com endereço). */
  header?: "documento" | "outro";
  fields: TemplateField[];
  category: ChatTemplateCategory;
  status: ChatTemplateStatus;
  /** Por que a Meta recusou ou pausou. */
  reason?: string;
  createdByName?: string;
  syncedAt: string;
}

export const TEMPLATE_STATUS_LABELS: Record<ChatTemplateStatus, string> = { analise: "Em análise", aprovado: "Aprovado", recusado: "Recusado", pausado: "Pausado", desligado: "Desligado" };
export const TEMPLATE_CATEGORY_LABELS: Record<ChatTemplateCategory, string> = { utilidade: "Aviso", divulgacao: "Divulgação", outra: "Outra" };

const STATUS: Record<string, ChatTemplateStatus> = {
  APPROVED: "aprovado",
  REINSTATED: "aprovado",
  PENDING: "analise",
  IN_APPEAL: "analise",
  REJECTED: "recusado",
  PAUSED: "pausado",
  DISABLED: "desligado",
  PENDING_DELETION: "desligado",
  DELETED: "desligado",
  ARCHIVED: "desligado",
  LIMIT_EXCEEDED: "desligado",
};
/** null = situação que não muda o uso do modelo. */
export const templateStatusOf = (meta: string | undefined): ChatTemplateStatus | null => STATUS[meta ?? ""] ?? null;
export const templateCategoryOf = (meta: string | undefined): ChatTemplateCategory => (meta === "UTILITY" ? "utilidade" : meta === "MARKETING" ? "divulgacao" : "outra");

export const TEMPLATE_LANGUAGE = "pt_BR";
export const TEMPLATE_TITLE_MAX = 40;
/** Limite da Meta para o corpo do modelo. */
export const TEMPLATE_TEXT_MAX = 1024;
/** Cada campo escrito na hora: com ele cheio, o texto inteiro ainda cabe. */
export const FIELD_MAX = 500;
export const MAX_FIELDS = 8;

// ---------------------------------------------------------------------------
// Escrever o modelo
// ---------------------------------------------------------------------------

/** A Meta recusa campo com quebra de linha ou espaços demais. */
const oneLine = (v: string): string => v.replace(/\s+/g, " ").trim();

const FIELD = /\{([^{}\n]{0,60})\}/g;
const SAME: Record<string, AutoField> = { cliente: "cliente", empresa: "cliente", contato: "contato", atendente: "atendente", documento: "documento", mes: "mes" };

const fieldFrom = (typed: string): TemplateField | null => {
  const label = typed.replace(/\s+/g, " ").trim();
  const known = SAME[plain(label)];
  if (known) return { key: known, label: AUTO_FIELDS[known].label };
  return label ? { key: "livre", label: `${label[0].toUpperCase()}${label.slice(1)}` } : null;
};
const sameField = (a: TemplateField, b: TemplateField) => a.key === b.key && plain(a.label) === plain(b.label);

/** Os campos que já aparecem no texto, mesmo com ele pela metade: a tela pede a amostra de cada um enquanto se escreve. */
export function fieldsIn(text: string): TemplateField[] {
  const fields: TemplateField[] = [];
  for (const [, typed] of text.matchAll(FIELD)) {
    const field = fieldFrom(typed);
    if (field && !fields.some((f) => sameField(f, field))) fields.push(field);
  }
  return fields;
}

/** Põe um campo no lugar do trecho marcado, sem grudar na palavra ao lado: modelo aprovado não se corrige. `at`: onde ele ficou. */
export function putField(text: string, from: number, to: number, name: string): { text: string; at: number } {
  const [before, after] = [text.slice(0, from), text.slice(to)];
  const glued = /[\p{L}\d}]$/u.test(before);
  const left = glued ? `${before} ` : before;
  // O celular põe o cursor no fim da palavra: o espaço que a pessoa deixou para o campo sobraria antes do ponto.
  const right = glued ? after.replace(/^ (?=[.,;:!?)])/, "") : after;
  return { text: `${left}{${name}}${/^[\p{L}\d{]/u.test(right) ? " " : ""}${right}`, at: left.length };
}

/** Como a mensagem chega, com a amostra no lugar de cada campo. O que ainda não tem amostra fica entre chaves. */
export const draftPreview = (text: string, fields: readonly TemplateField[], examples: readonly string[]): string =>
  text.trim().replace(FIELD, (all, typed: string) => {
    const field = fieldFrom(typed);
    return (field && examples[fields.findIndex((f) => sameField(f, field))]) || all;
  });

/** O texto digitado, como a Meta quer, e os campos na ordem. O mesmo campo duas vezes é preenchido uma vez só. */
export function parseTemplateText(text: string): { body: string; fields: TemplateField[] } | { error: string } {
  const clean = text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return { error: "Escreva a mensagem." };
  const fields = fieldsIn(clean);
  let empty = false;
  const body = clean.replace(FIELD, (_all, typed: string) => {
    const field = fieldFrom(typed);
    if (!field) empty = true;
    return field ? `{{${fields.findIndex((f) => sameField(f, field)) + 1}}}` : "";
  });
  if (empty) return { error: "Há um campo sem nome. Escreva algo entre as chaves, como {assunto}." };
  if (/[{}]/.test(body.replace(/\{\{\d+\}\}/g, ""))) return { error: "Há uma chave aberta e não fechada. Os campos são assim: {cliente}." };
  if (fields.length > MAX_FIELDS) return { error: `No máximo ${MAX_FIELDS} campos.` };
  if (body.length > TEMPLATE_TEXT_MAX) return { error: `A mensagem passou de ${TEMPLATE_TEXT_MAX} letras.` };
  // Recusas certas da Meta: campo na ponta e campo colado em campo.
  if (/^\{\{\d+\}\}/.test(body) || /\{\{\d+\}\}[\s.!?]*$/.test(body)) return { error: "A mensagem não pode começar nem terminar com um campo. Escreva algo antes e depois." };
  if (/\}\}\s*\{\{/.test(body)) return { error: "Dois campos juntos: escreva algo entre eles." };
  return { body, fields };
}

/** `about`: o campo da tela a corrigir. */
export function checkTemplate(input: { title: string; text: string }): { title: string; body: string; fields: TemplateField[] } | { error: string; about: "nome" | "texto" } {
  const title = input.title.replace(/\s+/g, " ").trim();
  if (title.length < 3 || title.length > TEMPLATE_TITLE_MAX) return { error: `O nome precisa ter de 3 a ${TEMPLATE_TITLE_MAX} letras.`, about: "nome" };
  const parsed = parseTemplateText(input.text);
  return "error" in parsed ? { ...parsed, about: "texto" } : { title, ...parsed };
}

/** Amostra de cada campo, que a Meta exige na análise: a dos livres (`own`, na posição do campo) é de quem escreve. */
export const templateExamples = (fields: readonly TemplateField[], own: readonly (string | undefined)[] = []): string[] => fields.map((f, i) => (f.key === "livre" ? oneLine(own[i] ?? "").slice(0, FIELD_MAX) : AUTO_FIELDS[f.key].example));

/** Campo livre que ainda não tem amostra. */
export const withoutExample = (fields: readonly TemplateField[], examples: readonly string[]): TemplateField | undefined => fields.find((_, i) => !examples[i]);

/** Campos de um modelo criado fora do portal: ele não sabe o que é cada um, e pergunta. */
export const unknownFields = (body: string): TemplateField[] => Array.from({ length: placeholderCount(body) }, (_, i) => ({ key: "livre", label: `Campo ${i + 1}` }));

// ---------------------------------------------------------------------------
// Os quatro de todo escritório
// ---------------------------------------------------------------------------

export const STANDARD_TEMPLATES = ["documento", "pedido", "retomar", "aviso"] as const;
export type StandardTemplate = (typeof STANDARD_TEMPLATES)[number];

interface StandardDef {
  title: string;
  /** Para que serve, na tela. */
  hint: string;
  header?: "documento";
  text: (office: string) => string;
  /** Amostras dos campos livres, na ordem de todos os campos. */
  examples: string[];
}

/** O nome do escritório vai escrito: a Meta aprova mais fácil quando dá para saber quem fala. */
export const STANDARD_DEFS: Record<StandardTemplate, StandardDef> = {
  documento: {
    title: "Documento",
    hint: "Manda guia, boleto ou relatório, com o arquivo.",
    header: "documento",
    text: (office) => `Olá! Aqui é do escritório ${office}. Segue um documento de {cliente}: {documento}.\n\nSe tiver dúvida, responda por aqui.`,
    examples: [],
  },
  pedido: {
    title: "Pedir documentos",
    hint: "Cobra o que falta para fechar o mês.",
    text: (office) => `Olá! Aqui é do escritório ${office}. Para fechar {mês}, ainda faltam estes documentos de {cliente}: {o que falta}.\n\nPode mandar por aqui mesmo, em foto ou arquivo.`,
    examples: ["", "", "extrato do banco e notas de compra"],
  },
  retomar: {
    title: "Retomar conversa",
    hint: "Volta a falar com quem escreveu há mais de 24 horas.",
    text: (office) => `Olá! Aqui é {atendente}, do escritório ${office}. Temos um retorno para você sobre {assunto}.\n\nResponda esta mensagem para continuarmos por aqui.`,
    examples: ["", "a certidão que você pediu"],
  },
  aviso: {
    title: "Aviso",
    hint: "O mesmo recado para muitos clientes.",
    text: (office) => `Olá! Um aviso do escritório ${office} para {cliente}: {aviso}\n\nSe tiver dúvida, responda por aqui.`,
    examples: ["", "não haverá expediente na sexta-feira, dia 25."],
  },
};

/** O modelo pronto, com o nome do escritório no texto. */
export function standardTemplate(kind: StandardTemplate, office: string): { title: string; body: string; fields: TemplateField[]; examples: string[] } {
  const def = STANDARD_DEFS[kind];
  const parsed = parseTemplateText(def.text(office.replace(/[{}]/g, "").replace(/\s+/g, " ").trim()));
  if ("error" in parsed) throw new Error(parsed.error);
  return { title: def.title, body: parsed.body, fields: parsed.fields, examples: templateExamples(parsed.fields, def.examples) };
}

/** Os que ainda não existem na conta, ou que a Meta recusou. O que está em análise, aprovado ou pausado não é repetido. */
export const missingStandards = (templates: readonly Pick<ChatTemplate, "standard" | "status" | "createdAt">[]): StandardTemplate[] =>
  STANDARD_TEMPLATES.filter((kind) => {
    const current = currentStandard(templates, kind);
    return !current || current.status === "recusado";
  });

/** O código da recusa, em português. O que a Meta explica por extenso vai como ela escreveu. */
const REASONS: Record<string, string> = {
  ABUSIVE_CONTENT: "A Meta achou o texto ofensivo ou ameaçador.",
  INCORRECT_CATEGORY: "Para a Meta, este texto não é do tipo escolhido. Crie outro e troque a marca de divulgação.",
  TAG_CONTENT_MISMATCH: "Para a Meta, este texto não é do tipo escolhido. Crie outro e troque a marca de divulgação.",
  INVALID_FORMAT: "A Meta não aceitou a forma do texto: campos demais para o tamanho dele, ou erro de escrita. Crie outro com mais texto em volta dos campos.",
  PROMOTIONAL: "Para a Meta, o texto fere as regras de divulgação do WhatsApp.",
  SCAM: "O texto pareceu golpe para a Meta. Crie outro que diga quem é o escritório, sem pedir senha, dados ou pagamento.",
};

/** Por que o modelo não pode ser usado e o que fazer; null = pode, ou está em análise. */
export function templateProblem({ status, reason }: Pick<ChatTemplate, "status" | "reason">): string | null {
  if (status === "pausado") return "Muita gente reclamou das mensagens deste modelo, e a Meta o parou por algumas horas. Ele volta sozinho.";
  if (status === "desligado") return "A Meta desligou este modelo de vez. Crie outro.";
  if (status !== "recusado") return null;
  if (!reason) return "A Meta recusou e não disse por quê. Veja no Gerenciador do WhatsApp.";
  return REASONS[reason] ?? `A Meta recusou: ${reason}`;
}

// ---------------------------------------------------------------------------
// Usar
// ---------------------------------------------------------------------------

/** Dá para mandar agora, com ou sem arquivo. */
export const usableTemplate = (t: Pick<ChatTemplate, "status" | "header" | "category">, withFile: boolean): boolean =>
  t.status === "aprovado" && t.category !== "outra" && (withFile ? t.header === "documento" : !t.header);

/** O de todo escritório que vale agora: o aprovado e, entre dois, o mais novo. Sem aprovado, o mais novo mostra a situação. */
export function currentStandard<T extends Pick<ChatTemplate, "standard" | "status" | "createdAt">>(templates: readonly T[], kind: StandardTemplate): T | undefined {
  const mine = templates.filter((t) => t.standard === kind && t.status !== "desligado").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return mine.find((t) => t.status === "aprovado") ?? mine[0];
}

export type AutoValues = Partial<Record<AutoField, string>>;

/** Os valores na ordem dos campos: os do portal, e os digitados (na mesma posição) no resto ou por cima. */
export function templateValues(fields: readonly TemplateField[], auto: AutoValues, typed: readonly (string | undefined)[] = []): { values: string[]; missing: string[] } {
  const values = fields.map((f, i) => oneLine(typed[i] || (f.key === "livre" ? "" : (auto[f.key] ?? ""))).slice(0, FIELD_MAX));
  return { values, missing: fields.filter((_, i) => !values[i]).map((f) => f.label) };
}

/** Como a mensagem chega. */
export const templateText = (t: Pick<ChatTemplate, "body" | "footer">, values: readonly string[]): string => [fillTemplate(t.body, values), t.footer].filter(Boolean).join("\n\n");

/** O corpo com os nomes dos campos, para ler: "{Cliente}". */
export const templateReading = (t: Pick<ChatTemplate, "body" | "fields">): string => fillTemplate(t.body, t.fields.map((f) => `{${f.label}}`));
