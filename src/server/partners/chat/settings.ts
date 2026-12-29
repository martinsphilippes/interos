import "server-only";
/** Portal do Contador — ConnectInter (seção 8.9): os ajustes do escritório. Só o responsável muda. */
import { COLLECTIONS } from "@/domain/types";
import {
  AUTO_TEXT_MAX,
  DEFAULT_HOURS,
  DEFAULT_MENU_DEPARTMENTS,
  DEFAULT_MENU_TEXT,
  MAX_QUICK_REPLIES,
  WARN_MINUTES,
  checkHours,
  checkQuickReply,
  closedTextOf,
  type ChatSettings,
  type QuickReply,
} from "@/domain/partners/office-chat";
import { BusinessError } from "../../auth/error-classes";
import { ORG_ID, col, newId, stripUndefined } from "../../db";
import { docdb } from "../../docdb";
import { entityOf } from "./store";

const settingsRef = (officeId: string) => col(COLLECTIONS.partnerChatSettings).doc(officeId);

const changeSettings = (officeId: string, change: (current: Partial<ChatSettings>) => Partial<ChatSettings>, now: Date): Promise<void> =>
  docdb.runTransaction(async (tx) => {
    const snap = await tx.get(settingsRef(officeId));
    const at = now.toISOString();
    const current: Partial<ChatSettings> = snap.exists ? entityOf<ChatSettings>(snap) : { createdAt: at };
    tx.set(settingsRef(officeId), stripUndefined({ ...current, ...change(current), id: undefined, organizationId: ORG_ID, officeId, updatedAt: at }));
  });

export type SettingsChange = Partial<Pick<ChatSettings, "sign" | "showRead" | "hours" | "closedOn" | "closedText" | "menuOn" | "menuText" | "menuDepartments" | "warnMinutes">>;

/** Texto igual ao automático não é guardado: o do horário acompanha a mudança do horário. */
function autoText(typed: string | undefined, standard: string): string | undefined {
  const text = typed?.replace(/\r\n?/g, "\n").trim();
  if (text && text.length > AUTO_TEXT_MAX) throw new BusinessError(`A mensagem automática pode ter até ${AUTO_TEXT_MAX} letras.`);
  return text && text !== standard ? text : undefined;
}

export async function saveSettings(officeId: string, change: SettingsChange, now: Date = new Date()): Promise<void> {
  const hours = change.hours && checkHours(change.hours);
  if (change.hours && !hours) throw new BusinessError("Confira os horários: o fim precisa ser depois do começo.");
  if (change.warnMinutes !== undefined && !(WARN_MINUTES as readonly number[]).includes(change.warnMinutes)) throw new BusinessError("Escolha em quanto tempo avisar.");
  const departments = change.menuDepartments && [...new Set(change.menuDepartments)];
  await changeSettings(
    officeId,
    (current) => {
      const next: Partial<ChatSettings> = {
        ...current,
        ...change,
        ...(hours ? { hours } : {}),
        ...("closedText" in change ? { closedText: autoText(change.closedText, closedTextOf(hours ?? current.hours ?? DEFAULT_HOURS)) } : {}),
        ...("menuText" in change ? { menuText: autoText(change.menuText, DEFAULT_MENU_TEXT) } : {}),
        ...(departments ? { menuDepartments: departments } : {}),
      };
      if (next.closedOn && !(next.hours ?? DEFAULT_HOURS).some(Boolean)) throw new BusinessError("Marque ao menos um dia de atendimento para usar o aviso de fora do horário.");
      if (next.menuOn && (next.menuDepartments ?? DEFAULT_MENU_DEPARTMENTS).length < 2) throw new BusinessError("O menu precisa de pelo menos dois departamentos.");
      return next;
    },
    now,
  );
}

export async function saveQuickReply(officeId: string, input: { id?: string; title: string; text: string }, now: Date = new Date()): Promise<QuickReply> {
  const checked = checkQuickReply(input.title, input.text);
  if ("error" in checked) throw new BusinessError(checked.error);
  const reply: QuickReply = { id: input.id ?? newId(COLLECTIONS.partnerChatSettings), ...checked };
  await changeSettings(
    officeId,
    ({ quickReplies = [] }) => {
      const known = quickReplies.some((r) => r.id === reply.id);
      if (input.id && !known) throw new BusinessError("Resposta pronta não encontrada. Recarregue a página.");
      if (!known && quickReplies.length >= MAX_QUICK_REPLIES) throw new BusinessError(`O escritório já tem ${MAX_QUICK_REPLIES} respostas prontas. Exclua uma para criar outra.`);
      if (quickReplies.some((r) => r.id !== reply.id && r.title.toLowerCase() === reply.title.toLowerCase())) throw new BusinessError("Já existe uma resposta pronta com este nome.");
      const list = known ? quickReplies.map((r) => (r.id === reply.id ? reply : r)) : [...quickReplies, reply];
      return { quickReplies: list.sort((a, b) => a.title.localeCompare(b.title, "pt-BR")) };
    },
    now,
  );
  return reply;
}

export const removeQuickReply = (officeId: string, id: string, now: Date = new Date()): Promise<void> => changeSettings(officeId, ({ quickReplies = [] }) => ({ quickReplies: quickReplies.filter((r) => r.id !== id) }), now);
