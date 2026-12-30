import "server-only";
/**
 * Portal do Contador — ConnectInter (seção 8.9): a rotina de cada cinco minutos. Trata os avisos que ficaram para trás,
 * encerra o que a Meta não respondeu, continua os envios, busca os arquivos que faltam, avisa de quem está esperando e
 * confere os números. Cada passo é independente: a falha de um não para os outros, e repetir não duplica nada.
 */
import { COLLECTIONS } from "@/domain/types";
import { DEFAULT_HOURS, WARN_MINUTES, WARN_MINUTES_DEFAULT, canSeeChat, channelLabel, chatName, openMinutes, waitText, type Chat, type ChatChannel, type ChatSettings } from "@/domain/partners/office-chat";
import type { PartnerOffice } from "@/domain/partners/types";
import { formatDate } from "@/lib/format";
import { getManyByIds, list, orgQuery, updateMany } from "../../db";
import { chatOn } from "../../integrations/chat-app";
import { noticeOffice } from "../notices";
import { runBatches, tellFailures } from "./batches";
import { checkChannel } from "./channels";
import { sweepNotices } from "./inbox";
import { sweepFiles } from "./media";
import { applyState } from "./states";
import { chatModuleOn, entityOf, officeAttendants, officeResponsibles, stableId } from "./store";
import { syncTemplates } from "./templates";

export interface ChatSweepReport {
  steps: { name: string; ok: boolean; result?: unknown }[];
}

/** `deadline`: ninguém começa nada novo depois disto; o que já saiu ainda pode levar mais de um minuto. */
export async function runChatSweep(deadline: number, now: Date = new Date()): Promise<ChatSweepReport> {
  const steps: ChatSweepReport["steps"] = [];
  if (!chatOn()) return { steps };
  const step = async (name: string, run: () => Promise<unknown>) => {
    try {
      steps.push({ name, ok: true, result: await run() });
    } catch (error) {
      console.error(`[connectinter] rotina: ${name}`, error);
      steps.push({ name, ok: false });
    }
  };
  // Primeiro o que muda o resto: quem respondeu não está esperando, e a recusa atrasada pode parar um envio.
  await step("avisos", () => sweepNotices(now, deadline));
  await step("sem-resposta", () => settleUnanswered(now));
  await step("espera", () => warnWaiting(now));
  // Os três passam quase todo o tempo esperando a Meta.
  await Promise.all([step("envios", () => runBatches({ deadline })), step("arquivos", () => sweepFiles(now, deadline)), step("numeros", () => sweepChannels(now, deadline))]);
  await step("falhas-de-envio", () => tellFailures(now));
  return { steps };
}

/** Mais que o maior arquivo leva para subir: daí em diante, quem estava mandando morreu no meio. */
const UNANSWERED_MS = 4 * 60_000;

/** Mensagens que saíram e ninguém ficou para ouvir a resposta. Podem ter chegado: o aviso da Meta ainda pode dizer. */
export async function settleUnanswered(now: Date): Promise<number> {
  const limit = new Date(now.getTime() - UNANSWERED_MS).toISOString();
  const stuck = (await orgQuery(COLLECTIONS.partnerChatMessages, [["state", "==", "enviando"]]).where("createdAt", "<", limit).select("createdAt").get()).docs;
  for (const d of stuck) await applyState(d.id, { state: "incerta", at: now.toISOString() });
  return stuck.length;
}

// ---------------------------------------------------------------------------
// Quem está esperando
// ---------------------------------------------------------------------------

const PAGE = "/portal-contador/conversas";
type Waiting = Pick<Chat, "id" | "officeId" | "channelId" | "waitingSince" | "warnedFor" | "assigneeId" | "reserved" | "oldHidden" | "live" | "name" | "savedName" | "profileName" | "username" | "phone">;
const WAITING_FIELDS = ["officeId", "channelId", "waitingSince", "warnedFor", "assigneeId", "reserved", "oldHidden", "live", "name", "savedName", "profileName", "username", "phone"] as const;
const LEAST_WARN_MS = Math.min(...WARN_MINUTES.filter(Boolean)) * 60_000;

/**
 * Avisa no sino quem cuida da conversa que passou do tempo de espera do escritório; sem dono, o responsável. Uma vez por
 * espera, e um aviso só por pessoa em cada rodada. Só conta o horário de atendimento.
 */
export async function warnWaiting(now: Date): Promise<number> {
  const limit = new Date(now.getTime() - LEAST_WARN_MS).toISOString();
  const found = (await orgQuery(COLLECTIONS.partnerChats, [["status", "==", "aberta"]]).where("waitingSince", "<=", limit).select(...WAITING_FIELDS).get()).docs.map((d) => entityOf<Waiting>(d)).filter((c) => c.warnedFor !== c.waitingSince);
  const officeIds = [...new Set(found.map((c) => c.officeId))];
  const [offices, settings] = await Promise.all([getManyByIds<PartnerOffice>(COLLECTIONS.partnerOffices, officeIds), getManyByIds<ChatSettings>(COLLECTIONS.partnerChatSettings, officeIds)]);
  let warned = 0;
  for (const officeId of officeIds) {
    if (!chatModuleOn(offices.get(officeId) ?? null)) continue;
    const { warnMinutes = WARN_MINUTES_DEFAULT, hours = DEFAULT_HOURS } = settings.get(officeId) ?? {};
    const late = warnMinutes ? found.filter((c) => c.officeId === officeId && openMinutes(hours, new Date(c.waitingSince!), now) >= warnMinutes) : [];
    if (!late.length) continue;
    const [people, responsibles] = await Promise.all([officeAttendants(officeId), officeResponsibles(officeId)]);
    const byKeeper = new Map<string, Waiting[]>();
    for (const c of late) {
      // Quem cuidava pode ter mudado de função, e a conversa, passado a ser só do responsável.
      const keeper = c.assigneeId && (canSeeChat({ ...c, status: "aberta" }, false) ? people : responsibles).has(c.assigneeId) ? c.assigneeId : "";
      byKeeper.set(keeper, [...(byKeeper.get(keeper) ?? []), c]);
    }
    for (const [keeper, chats] of byKeeper) await warn(officeId, keeper, chats, now);
    warned += late.length;
  }
  return warned;
}

async function warn(officeId: string, keeper: string, chats: readonly Waiting[], now: Date): Promise<void> {
  const oldest = [...chats].sort((a, b) => a.waitingSince!.localeCompare(b.waitingSince!));
  const [first] = oldest;
  const since = waitText(first.waitingSince!, now);
  const one = chats.length === 1;
  const where = keeper ? "" : one ? "Ninguém está cuidando desta conversa." : "Ninguém está cuidando destas conversas.";
  await noticeOffice({
    officeId,
    kind: "conversa_esperando",
    title: one ? `${chatName(first)} espera resposta há ${since}` : `${chats.length} conversas esperam resposta`,
    // Sem o nome: este aviso não sai junto se uma das conversas for apagada.
    body: [one ? "" : `A mais antiga espera há ${since}.`, where].filter(Boolean).join(" ") || undefined,
    href: one ? `${PAGE}?conversa=${encodeURIComponent(first.id)}` : `${PAGE}?aba=${keeper ? "minhas" : "livres"}`,
    ...(one ? { entity: { type: "partner_chat", id: first.id } } : {}),
    eventKey: `chat_espera_${stableId(...oldest.map((c) => `${c.id} ${c.waitingSince}`))}`,
    only: (m) => (keeper ? m.partnerUserId === keeper : m.role === "responsavel"),
    email: null,
  });
  // Só marca se ela ainda espera pela mesma mensagem.
  for (const c of chats) await updateMany(COLLECTIONS.partnerChats, [c.id], [["waitingSince", "==", c.waitingSince!]], { warnedFor: c.waitingSince });
}

// ---------------------------------------------------------------------------
// Os números
// ---------------------------------------------------------------------------

const CHECK_EVERY_MS = 3_600_000;
const ACCESS_WARN_MS = 7 * 86_400_000;
const AT_ONCE = 3;

/** De hora em hora: como está cada número na Meta e os modelos da conta dele. Os consultados há mais tempo vêm antes. */
export async function sweepChannels(now: Date, deadline: number): Promise<{ checked: number; left: number }> {
  const all = await list<ChatChannel>(COLLECTIONS.partnerChatChannels, { where: [["status", "!=", "desligado"]] });
  const offices = await getManyByIds<PartnerOffice>(COLLECTIONS.partnerOffices, [...new Set(all.map((c) => c.officeId))]);
  const limit = new Date(now.getTime() - CHECK_EVERY_MS).toISOString();
  const due = all.filter((c) => (c.checkedAt ?? "") <= limit && chatModuleOn(offices.get(c.officeId) ?? null)).sort((a, b) => (a.checkedAt ?? "").localeCompare(b.checkedAt ?? ""));
  const accounts = new Set<string>();
  let checked = 0;
  const queue = [...due];
  const work = async () => {
    for (let c = queue.shift(); c && Date.now() < deadline; c = queue.shift()) {
      await checkChannel(c.id, now);
      await warnAccess(c, now);
      const account = `${c.officeId} ${c.wabaId}`;
      if (c.status === "ativo" && !accounts.has(account)) {
        accounts.add(account);
        await syncTemplates(c);
      }
      checked++;
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return { checked, left: due.length - checked };
}

/** A chave da conta deveria não vencer. Se esta vence, o responsável renova antes de o número parar. */
async function warnAccess(c: ChatChannel, now: Date): Promise<void> {
  if (c.status !== "ativo" || !c.accessUntil || Date.parse(c.accessUntil) - now.getTime() > ACCESS_WARN_MS) return;
  const title = `O acesso ao WhatsApp ${channelLabel(c)} vence em ${formatDate(c.accessUntil)}`;
  const body = "Para não parar de receber e mandar mensagens, o responsável clica em Ligar WhatsApp, em Ajustes, e autoriza de novo.";
  await noticeOffice({ officeId: c.officeId, kind: "whatsapp_caiu", title, body, href: `${PAGE}/ajustes`, entity: { type: "partner_chat_channel", id: c.id }, eventKey: `chat_acesso_${c.id}_${c.accessUntil.slice(0, 10)}`, email: { subject: title, text: body } });
}
