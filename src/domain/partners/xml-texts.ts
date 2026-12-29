/**
 * Portal do Contador — XMLInter (seção 8.8): os nomes que aparecem na tela, na planilha e nas pastas, e as mensagens que
 * pedem ao cliente o que falta. Puro.
 */
import type { XmlKind, XmlPurpose, XmlTax } from "./fiscal-xml";
import { formatAnyDocument } from "./office-clients";
import { monthLabel } from "./office-tasks";
import type { MonthSituation, XmlPending, XmlSide, XmlState } from "./office-xml";
import type { XmlGap, XmlSeries } from "./xml-series";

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
  ipi: "IPI",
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
};

export const MONTH_SITUATION_LABELS: Record<MonthSituation, string> = {
  "sem-notas": "Sem notas",
  mudou: "Mudou depois de exportar",
  pendente: "Com pendência",
  pronto: "Pronto para exportar",
  exportado: "Exportado",
  "sem-movimento": "Sem movimento",
};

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

/** "NF-e série 1", "NFS-e de 2026" */
export function seriesLabel({ model, serie }: Pick<XmlSeries, "model" | "serie">): string {
  const kind = ({ "55": "NF-e", "65": "NFC-e", "57": "CT-e", "67": "CT-e OS", "66": "Energia", "62": "Comunicação", "75": "Água", "76": "Gás" } as Record<string, string>)[model];
  return model === "nfse" ? `NFS-e de ${serie}` : `${kind ?? `Modelo ${model}`} série ${serie}`;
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

/** Faixas citadas de cada série; o resto vira "e mais N". A mensagem precisa caber na conversa. */
const MAX_RANGES = 12;

/** Pede só os números que faltam. `document`: o do cliente; a série de outra filial leva o CNPJ dela. */
export function askNumbersText({ officeName, clientName, document, month, series }: { officeName: string; clientName: string; document: string; month: string; series: readonly (Pick<XmlSeries, "model" | "serie" | "issuer"> & { gaps: readonly XmlGap[] })[] }): string {
  const lines = series.map(({ gaps, ...s }) => {
    const rest = gaps.slice(MAX_RANGES).reduce((sum, g) => sum + g.to - g.from + 1, 0);
    const numbers = [...gaps.slice(0, MAX_RANGES).map(rangeLabel), ...(rest ? [`e mais ${rest}`] : [])].join(", ");
    return `• ${seriesLabel(s)}${s.issuer === document ? "" : ` (${formatAnyDocument(s.issuer)})`}: ${numbers}`;
  });
  return [`${greeting(officeName)} Nas notas de ${clientName} de ${monthLabel(month)}, faltam estes números:`, ...lines, "", "Pode mandar os XML? Se algum foi inutilizado ou não chegou a ser usado, é só avisar."].join("\n");
}
