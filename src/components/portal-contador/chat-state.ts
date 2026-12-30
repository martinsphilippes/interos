/**
 * ConnectInter: o que a tela guarda de uma conversa. As mensagens que o servidor leu, com as mais antigas que a pessoa já
 * buscou, e as que ainda estão saindo daqui. Puro.
 */
import { WHATSAPP_CAPTION_MAX, attachmentKind, attachmentMimeType } from "@/domain/whatsapp-media";
import { signed } from "@/domain/partners/office-chat";
import { dateKey } from "@/lib/format";
import type { MessagePage, MessageView, OpenChat } from "@/server/accountant-portal/chat";

/** A leitura nova com o que a tela já tinha: as mais antigas continuam. Se ficou um buraco no meio, vale só a nova. */
export function mergeOpen(shown: OpenChat | null | undefined, fresh: OpenChat): OpenChat {
  const first = fresh.messages[0];
  if (!shown || !first) return fresh;
  const ids = new Set(fresh.messages.map((m) => m.id));
  // No mesmo segundo da primeira pode haver outras, que ficaram para a página de trás.
  const older = shown.messages.filter((m) => m.at <= first.at && !ids.has(m.id));
  return older.length && shown.messages.some((m) => ids.has(m.id)) ? { ...fresh, messages: [...older, ...fresh.messages], before: shown.before } : fresh;
}

/** Mais uma página das antigas, na frente do que já está na tela. */
export function addOlder(shown: OpenChat, page: MessagePage): OpenChat {
  const ids = new Set(shown.messages.map((m) => m.id));
  return { ...shown, messages: [...page.messages.filter((m) => !ids.has(m.id)), ...shown.messages], before: page.before };
}

/**
 * Duas leituras da mesma conversa podem terminar fora de ordem: vale a que começou depois, e nenhuma desfaz o que mudou
 * aqui no meio dela. `first`: a conversa que a página já trouxe.
 */
export function readingOrder(first?: string) {
  let turns = 0;
  const shown = new Map<string, number>(first ? [[first, 0]] : []);
  return {
    begin: (): number => ++turns,
    /** A leitura terminou: ainda vale? */
    lands: (chatId: string, turn: number): boolean => {
      if ((shown.get(chatId) ?? 0) > turn) return false;
      shown.set(chatId, turn);
      return true;
    },
    /** Mudou aqui. Antes da primeira leitura não há o que desfazer. */
    changed: (chatId: string): void => {
      if (shown.has(chatId)) shown.set(chatId, ++turns);
    },
  };
}

/** A mensagem que acabou de sair. A que ela repete deixa a tela, se não tinha ido. */
export function addSent(shown: OpenChat, sent: MessageView, again?: string): OpenChat {
  const others = shown.messages.filter((m) => m.id !== sent.id && !(m.id === again && m.state === "falhou"));
  return { ...shown, messages: [...others, sent].sort((a, b) => a.at.localeCompare(b.at)) };
}

// ---------------------------------------------------------------------------
// O que sai daqui
// ---------------------------------------------------------------------------

/** Arquivo do DriveInter escolhido para a conversa. */
export interface DrivePick {
  id: string;
  name: string;
  size: number;
  /** De quem é, quando não é de um cliente desta conversa: o engano de mandar para a pessoa errada. */
  stranger?: string;
}

export interface Quoted {
  id: string;
  /** De quem é a mensagem respondida. */
  author: string;
  text: string;
  fromClient: boolean;
}

/** O que está sendo escrito numa conversa. */
export interface Draft {
  /** Recado interno, e não mensagem. */
  note: boolean;
  text: string;
  files: (File | DrivePick)[];
  quote?: Quoted;
}
/** A citação vai escrita: somado ao que está no campo, o rascunho vazio precisa soltá-la também. */
export const EMPTY_DRAFT: Draft = { note: false, text: "", files: [], quote: undefined };
/** Nada a guardar. Um recado em branco conta: esquecer que era recado faria do próximo texto uma mensagem ao cliente. */
export const isBlank = ({ note, text, files, quote }: Draft): boolean => !note && !text && !files.length && !quote;

/** Uma mensagem pronta para sair. */
export interface NewMessage {
  /** Só a equipe vê. */
  note?: true;
  /** Com modelo, é como ele chega, para mostrar enquanto sai. */
  text: string;
  file?: File;
  drive?: DrivePick;
  quote?: Quoted;
  template?: { id: string; title: string; values: string[] };
  /** Mensagem que não foi: vai de novo como estava. */
  again?: MessageView;
}

export interface Outgoing extends NewMessage {
  /** Do clique: repetir não manda duas vezes. */
  requestId: string;
  chatId: string;
  /** De quem é a conversa, para avisar quem já está em outra tela. */
  to: string;
  at: string;
  state: "espera" | "subindo" | "saindo" | "falhou";
  /** Quanto do arquivo já subiu, de 0 a 100. */
  progress?: number;
  /** O arquivo já subiu: tentar de novo não o manda outra vez. */
  uploadId?: string;
  error?: string;
  /** Não veio resposta do servidor: ela pode ter ido. */
  unsure?: true;
}

/**
 * O texto e os arquivos do campo, em mensagens. O texto vai junto com o primeiro arquivo; quando não cabe na legenda, ou é
 * um áudio, que não leva texto, vai antes, sozinho.
 */
export function splitMessages(text: string, files: readonly (File | DrivePick)[], me: string): NewMessage[] {
  const body = text.trim();
  const as = (f: File | DrivePick): Pick<NewMessage, "file" | "drive"> => ("id" in f ? { drive: f } : { file: f });
  const [first, ...others] = files;
  if (!first) return body ? [{ text: body }] : [];
  const joins = attachmentKind(attachmentMimeType(first.name) ?? "") !== "audio" && signed(body, me).length <= WHATSAPP_CAPTION_MAX;
  const alone = files.map((f) => ({ text: "", ...as(f) }));
  return joins || !body ? [{ text: body, ...as(first) }, ...others.map((f) => ({ text: "", ...as(f) }))] : [{ text: body }, ...alone];
}

/** Como a mensagem aparece enquanto sai. */
export function outgoingView(o: Outgoing, me: string): MessageView {
  const state = o.state !== "falhou" ? "enviando" : o.unsure ? "incerta" : "falhou";
  if (o.again) return { ...o.again, id: o.requestId, at: o.at, state, error: o.error };
  const file = o.file ?? o.drive;
  const mime = file && (attachmentMimeType(file.name) ?? undefined);
  const media = { image: "imagem", audio: "audio", video: "video", document: "documento" } as const;
  return {
    id: o.requestId,
    at: o.at,
    from: o.note ? "recado" : "escritorio",
    kind: file ? media[attachmentKind(mime ?? "") ?? "document"] : "texto",
    text: o.text,
    byId: me,
    file: file && { state: "chegando", name: file.name, size: file.size, mime },
    quote: o.quote && { id: o.quote.id, from: o.quote.fromClient ? "cliente" : "escritorio", text: o.quote.text },
    template: o.template?.title,
    state,
    error: o.error,
  };
}

/** Uma linha da conversa; com `outgoing`, ainda sai daqui. */
export interface Line {
  m: MessageView;
  outgoing?: Outgoing;
}

/**
 * O que o servidor tem e, no fim, o que ainda sai daqui. A mesma mensagem pode estar dos dois lados: enquanto sai, vale a
 * daqui; se aqui consta que não foi e o servidor a tem, só a resposta se perdeu, e vale a dele.
 */
export function threadLines(messages: readonly MessageView[], outgoing: readonly Outgoing[], me: string): Line[] {
  const leaving = new Set(outgoing.filter((o) => o.state !== "falhou").map((o) => o.requestId));
  const landed = new Set(messages.flatMap((m) => m.requestId ?? []));
  // A que não foi some enquanto vai de novo.
  const again = new Set(outgoing.flatMap((o) => o.again?.id ?? []));
  return [
    ...messages.filter((m) => !again.has(m.id) && !(m.requestId && leaving.has(m.requestId))).map((m) => ({ m })),
    ...outgoing.filter((o) => leaving.has(o.requestId) || !landed.has(o.requestId)).map((o) => ({ m: outgoingView(o, me), outgoing: o })),
  ];
}

// ---------------------------------------------------------------------------
// Como a conversa se lê
// ---------------------------------------------------------------------------

/** Mensagens seguidas da mesma pessoa, perto uma da outra, mostram o nome uma vez só. */
const TOGETHER_MS = 5 * 60_000;
const sameSender = (a: MessageView, b: MessageView) => a.from === b.from && a.byId === b.byId && a.byPhone === b.byPhone && a.auto === b.auto && a.batchId === b.batchId;
export const continues = (before: MessageView | undefined, m: MessageView): boolean =>
  before !== undefined && sameSender(before, m) && dateKey(before.at) === dateKey(m.at) && Date.parse(m.at) - Date.parse(before.at) < TOGETHER_MS;

/** A primeira das que o cliente mandou e ninguém leu ainda. */
export function firstUnread(messages: readonly MessageView[], unread: number): string | undefined {
  const fromClient = messages.filter((m) => m.from === "cliente");
  return unread > 0 ? fromClient[Math.max(0, fromClient.length - unread)]?.id : undefined;
}

/** Pontuação que encosta no fim de um endereço sem fazer parte dele. */
const TAIL = ".,;:!?)]}'*_~";

/** Pedaços de um texto: o que é endereço vira link. */
export function textParts(text: string): { text: string; href?: string }[] {
  const parts: { text: string; href?: string }[] = [];
  let from = 0;
  for (const found of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    let end = found[0].length;
    while (TAIL.includes(found[0][end - 1])) end--;
    const address = found[0].slice(0, end);
    if (!/^https?:\/\/[^/]/i.test(address)) continue;
    if (found.index > from) parts.push({ text: text.slice(from, found.index) });
    parts.push({ text: address, href: address });
    from = found.index + address.length;
  }
  if (from < text.length || !parts.length) parts.push({ text: text.slice(from) });
  return parts;
}
