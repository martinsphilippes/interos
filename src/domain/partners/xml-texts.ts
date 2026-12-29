/**
 * Portal do Contador — XMLInter (seção 8.8): os nomes que aparecem na tela, na planilha e nas pastas, e as mensagens que
 * pedem ao cliente o que falta. Puro.
 */
import { clip } from "../../lib/text";
import type { XmlKind, XmlPurpose, XmlTax } from "./fiscal-keys";
import { formatAnyDocument } from "./office-clients";
import { monthLabel } from "./office-tasks";
import type { MonthSituation, XmlNote, XmlPending, XmlSide, XmlState, XmlTally } from "./office-xml";
import type { XmlLayout } from "./xml-export";
import { NATIONAL_SERIE, countNumbers, joinRanges, type NumberRange, type XmlGap, type XmlSeries } from "./xml-series";

export const XML_KIND_LABELS: Record<XmlKind, string> = {
  nfe: "NF-e",
  nfce: "NFC-e",
  nfse: "NFS-e",
  cte: "CT-e",
  nf3e: "Energia",
  nfcom: "Comunicação",
  nfag: "Água",
  nfgas: "Gás",
  inutilizacao: "Inutilização",
};

export const XML_SIDE_LABELS: Record<XmlSide, string> = { saida: "Saídas", entrada: "Entradas", outra: "Outras" };
/** De uma nota só. */
export const XML_SIDE_NAMES: Record<XmlSide, string> = { saida: "Saída", entrada: "Entrada", outra: "Outra" };

export const XML_STATE_LABELS: Record<XmlState, string> = {
  autorizada: "Autorizada",
  cancelada: "Cancelada",
  substituida: "Substituída",
  denegada: "Denegada",
  "sem-autorizacao": "Sem autorização",
  divergente: "XML alterado",
  "sem-xml": "Falta o XML",
  inutilizada: "Inutilizada",
};

/** Por que a nota pede atenção, e o que fazer. */
export const XML_STATE_HINTS: Partial<Record<XmlState, string>> = {
  "sem-autorizacao": "O XML veio sem a autorização da Sefaz, por isso não entra na soma. Peça ao cliente o XML autorizado.",
  divergente: "O emissor gerou este XML de novo depois da autorização. Os valores contam, mas ele não vale como comprovante: peça o original.",
  "sem-xml": "Chegou um evento desta nota (carta de correção, manifestação), mas não a nota. Peça o XML.",
  denegada: "A Sefaz negou o uso desta nota: ela não vale, mas o número fica ocupado.",
  substituida: "Outra nota tomou o lugar desta. Na Sefaz ela continua autorizada, mas o valor que conta é o da nova.",
};

/** Alguém da nota declarou que não a reconhece: para ele, ela não é entrada nem saída. */
export const XML_REFUSAL_HINTS: Record<"issuer" | "recipient", string> = {
  issuer: "Quem emitiu declarou que não reconhece esta nota: ela não soma nas saídas dele.",
  recipient: "Quem recebeu declarou que não reconhece esta nota ou que a operação não aconteceu: ela não soma nas entradas dele.",
};

export const XML_PURPOSE_LABELS: Record<XmlPurpose, string> = {
  complementar: "Complementar",
  ajuste: "Ajuste",
  devolucao: "Devolução",
  credito: "Nota de crédito",
  debito: "Nota de débito",
  substituicao: "Substituição",
};

export const XML_TAX_LABELS: Record<XmlTax, string> = {
  icms: "ICMS",
  st: "ICMS ST",
  difal: "DIFAL",
  fcp: "FCP",
  mono: "ICMS monofásico",
  ipi: "IPI",
  ii: "Imposto de Importação",
  pis: "PIS",
  cofins: "COFINS",
  iss: "ISS",
  ibs: "IBS",
  cbs: "CBS",
  is: "Imposto Seletivo",
  issRet: "ISS retido",
  irrf: "IRRF",
  csll: "CSLL retida",
  inss: "INSS retido",
  pisRet: "PIS retido",
  cofinsRet: "COFINS retida",
  pccRet: "PIS/COFINS/CSLL retidos",
};

export const MONTH_SITUATION_LABELS: Record<MonthSituation, string> = {
  "sem-notas": "Sem notas",
  mudou: "Mudou depois de exportar",
  pendente: "Com pendência",
  pronto: "Pronto para exportar",
  exportado: "Exportado",
  "sem-movimento": "Sem movimento",
};

export const XML_LAYOUT_LABELS: Record<XmlLayout, string> = { pastas: "Pastas por cliente e mês", unica: "Tudo numa pasta só", planilha: "Só a planilha" };

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

/** "3 números faltando · 2 sem autorização" */
export const pendingLabel = (p: XmlPending): string =>
  [
    p.numbers && plural(p.numbers, "número faltando", "números faltando"),
    p.missingXml && plural(p.missingXml, "nota sem o XML", "notas sem o XML"),
    p.unauthorized && plural(p.unauthorized, "sem autorização", "sem autorização"),
    p.divergent && plural(p.divergent, "XML alterado", "XML alterados"),
  ]
    .filter(Boolean)
    .join(" · ");

/** O que uma importação trouxe, uma parte por linha. Notas novas primeiro; o que foi zero não aparece. */
export const tallyFacts = (t: XmlTally): { n: number; label: string; hint?: string }[] =>
  [
    { n: t.added, label: t.added === 1 ? "nota nova" : "notas novas" },
    { n: t.completed, label: t.completed === 1 ? "completada" : "completadas", hint: "já estavam aqui, mas sem o XML ou sem a autorização" },
    { n: t.events, label: t.events === 1 ? "evento" : "eventos", hint: "cancelamentos, cartas de correção e manifestações" },
    { n: t.voids, label: t.voids === 1 ? "inutilização" : "inutilizações" },
    { n: t.repeated, label: t.repeated === 1 ? "repetida" : "repetidas", hint: "já estavam aqui" },
  ].filter((fact) => fact.n);

/** "NF-e série 1", "NFS-e de 2026", "NFS-e nacional" */
export function seriesLabel({ model, serie }: Pick<XmlSeries, "model" | "serie">): string {
  const kind = ({ "55": "NF-e", "65": "NFC-e", "57": "CT-e", "67": "CT-e OS", "66": "Energia", "62": "Comunicação", "75": "Água", "76": "Gás" } as Record<string, string>)[model];
  if (model === "nfse") return serie === NATIONAL_SERIE ? "NFS-e nacional" : `NFS-e de ${serie}`;
  return `${kind ?? `Modelo ${model}`} série ${serie}`;
}

export const rangeLabel = ({ from, to }: Pick<XmlGap, "from" | "to">): string => (from === to ? `${from}` : `${from} a ${to}`);

// ---------------------------------------------------------------------------
// Mensagens para o cliente
// ---------------------------------------------------------------------------

const greeting = (officeName: string) => `Olá! Aqui é do escritório ${officeName}.`;

/** Pede as notas do mês inteiro. */
export const askMonthText = ({ officeName, clientName, month }: { officeName: string; clientName: string; month: string }): string =>
  [
    `${greeting(officeName)} Para fechar ${monthLabel(month)}, precisamos dos XML das notas de ${clientName} nesse mês: as emitidas (venda, serviço e frete) e as recebidas de fornecedores.`,
    "",
    "Pode mandar por aqui, em um .zip ou soltos? Se não houve nenhuma nota, é só avisar.",
  ].join("\n");

/** Nota que está aqui, mas não serve: veio só o evento, ou o XML sem a autorização. */
export type PendingNote = Pick<XmlNote, "kind" | "model" | "serie" | "number" | "issuer" | "state">;

/** O que falta de um cliente num mês. */
export interface MissingInMonth {
  month: string;
  series: readonly (Pick<XmlSeries, "model" | "serie" | "issuer"> & { gaps: readonly XmlGap[] })[];
  notes: readonly PendingNote[];
}

/** Faixas citadas em cada linha; o resto vira "e mais N". A mensagem precisa caber na conversa. */
const MAX_RANGES = 12;
const MAX_LINES = 15;

/** "8 a 9, 1205 a 1206, e mais 40" */
export const rangesText = (ranges: readonly NumberRange[]): string => {
  const rest = countNumbers(ranges.slice(MAX_RANGES));
  return [...ranges.slice(0, MAX_RANGES).map(([from, to]) => rangeLabel({ from, to })), ...(rest ? [`e mais ${rest.toLocaleString("pt-BR")}`] : [])].join(", ");
};

/** O que pedir de cada nota que não serve. */
const PENDING_ASKS: Partial<Record<XmlState, string>> = { "sem-autorizacao": ", com a autorização da Sefaz", divergente: ", o XML original" };

function missingLines({ series, notes }: MissingInMonth, document: string): string[] {
  const owner = ({ doc, name }: XmlNote["issuer"]) => (!doc || doc === document ? "" : ` de ${name ? clip(name, 40) : formatAnyDocument(doc)}`);
  const groups = new Map<string, number[]>();
  for (const note of notes) {
    const serie = note.serie && note.kind !== "nfse" ? ` série ${note.serie}` : "";
    const label = `${XML_KIND_LABELS[note.kind]}${serie}${owner(note.issuer)}${PENDING_ASKS[note.state] ?? ""}`;
    groups.set(label, [...(groups.get(label) ?? []), note.number]);
  }
  const lines = [
    ...series.map(({ gaps, ...s }) => `• ${seriesLabel(s)}${s.issuer === document ? "" : ` (${formatAnyDocument(s.issuer)})`}: ${rangesText(gaps.map((g) => [g.from, g.to]))}`),
    ...[...groups].map(([label, numbers]) => `• ${label}: ${rangesText(joinRanges(numbers.map((n) => [n, n])))}`),
  ];
  const rest = lines.length - MAX_LINES;
  return rest > 0 ? [...lines.slice(0, MAX_LINES), rest === 1 ? "• e outra série" : `• e outras ${rest} séries`] : lines;
}

const monthLines = (missing: MissingInMonth, document: string): string[] => ["", capitalize(monthLabel(missing.month)), ...missingLines(missing, document)];

/** Meses pedidos numa mensagem, e o tamanho a partir do qual os mais antigos ficam para outra: o texto viaja num link, que não pode ser enorme. */
const MAX_ASKED_MONTHS = 12;
const MAX_ASKED_TEXT = 3_000;

/** Os meses que cabem numa mensagem, começando pelos mais recentes. `missing` em ordem. */
export function monthsToAsk(missing: readonly MissingInMonth[], document: string): MissingInMonth[] {
  const chosen: MissingInMonth[] = [];
  let size = 0;
  for (const month of missing.slice(-MAX_ASKED_MONTHS).reverse()) {
    size += monthLines(month, document).join("\n").length;
    if (chosen.length && size > MAX_ASKED_TEXT) break;
    chosen.unshift(month);
  }
  return chosen;
}

/** Pede só o que falta, mês a mês. `document`: o do cliente; a série de outra filial leva o CNPJ dela. */
export function askMissingText({ officeName, clientName, document, missing }: { officeName: string; clientName: string; document: string; missing: readonly MissingInMonth[] }): string {
  return [
    `${greeting(officeName)} Nas notas de ${clientName}, faltam:`,
    ...missing.flatMap((m) => monthLines(m, document)),
    "",
    "Pode mandar os XML? Se algum número foi inutilizado ou não chegou a ser usado, é só avisar.",
  ].join("\n");
}
