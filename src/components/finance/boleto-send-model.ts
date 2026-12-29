/** Filtros e escolha da tela «Enviar boletos». Puro, sem React nem servidor (testável). */
import type { SendGroup } from "@/domain/boleto-send";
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

const plain = (text: string) =>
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
