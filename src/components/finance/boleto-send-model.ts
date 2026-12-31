/** Filtros e escolha da tela «Enviar boletos». Puro, sem React nem servidor (testável). */
import { BOLETO_SEND_LABELS, wasSent, type SendGroup } from "@/domain/boleto-send";
import type { BoletoSendRow } from "@/server/finance/boleto-send";

/** Etiquetas da lista, na ordem do trabalho; as sem `always` só aparecem quando têm alguém. */
export const SEND_GROUPS: { key: SendGroup; label: string; always?: boolean }[] = [
  { key: "enviar", label: "A enviar", always: true },
  { key: "fila", label: "Na fila" },
  { key: "confirmar", label: "A confirmar" },
  { key: "enviado", label: "Enviados", always: true },
  { key: "falha", label: "Falharam" },
  { key: "impedido", label: "Não dá para enviar" },
];

export const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** Busca por cliente, contato ou contrato, sem acento; por celular, só com os números digitados. */
export function filterSends(rows: BoletoSendRow[], filter: { search: string; competence: string }): BoletoSendRow[] {
  const words = plain(filter.search).split(/\s+/).filter(Boolean);
  const digits = filter.search.replace(/\D/g, "");
  if (words.length === 0 && !filter.competence) return rows;
  return rows.filter((r) => {
    if (filter.competence && r.competence !== filter.competence) return false;
    if (digits.length >= 4 && (r.phone ?? "").replace(/\D/g, "").includes(digits)) return true;
    const text = plain([r.client, r.contact, r.contractNumber].filter(Boolean).join(" "));
    return words.every((w) => text.includes(w));
  });
}

/** O que os botões das duas vias mandam: «A enviar» do filtro, menos quem a pessoa desmarcou. */
export function chosenToSend(rows: BoletoSendRow[], leftOut: (id: string) => boolean): BoletoSendRow[] {
  return rows.filter((r) => r.group === "enviar" && !leftOut(r.id));
}

/** Quantos vão para outro número de cada vez (o mesmo limite do servidor). */
export const MAX_RESEND = 100;

/** Já enviado ou falhou: pode ser marcado para ir a outro número. */
export const canResend = (r: BoletoSendRow): boolean => r.group === "enviado" || r.group === "falha";

/** Falhou o envio para outro número, mas o de antes tinha chegado. */
export const reachedBefore = (r: BoletoSendRow): boolean => r.group === "falha" && Boolean(r.before?.some((s) => wasSent(s.status)));

/** Números que já receberam este boleto, ou para onde ele não foi, com o que aconteceu por último. */
function tried(r: BoletoSendRow): Map<string, string> {
  const all = [...(r.before ?? []), { to: r.to, status: r.status }];
  return new Map(all.flatMap((s) => (s.to && s.status && (wasSent(s.status) || s.status === "falha") ? [[s.to, BOLETO_SEND_LABELS[s.status].toLowerCase()] as const] : [])));
}

/** As opções de «Escolha o número»: de quem é cada um e o que já aconteceu nele. */
export function numberChoices(r: BoletoSendRow): { value: string; label: string }[] {
  const done = tried(r);
  return r.numbers.map((n) => ({ value: n.to, label: [n.phone, n.who, done.get(n.to)].filter(Boolean).join(" · ") }));
}

/** O número que já vem escolhido: o segundo WhatsApp e, sem ele, outro que ainda não recebeu. "": a pessoa escolhe. */
export function suggestedNumber(r: BoletoSendRow): string {
  const done = tried(r);
  const free = r.numbers.filter((n) => !done.has(n.to));
  return (free.find((n) => n.second) ?? free[0])?.to ?? "";
}

/** Quem tem segundo WhatsApp que ainda não recebeu: os que «Marcar» escolhe de uma vez. */
export const secondWaiting = (rows: BoletoSendRow[]): BoletoSendRow[] => rows.filter((r) => canResend(r) && r.numbers.some((n) => n.second && n.to === suggestedNumber(r)));
