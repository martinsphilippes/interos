/**
 * Portal do Contador — arquivos do DriveInter para mandar numa conversa (seção 8.9). Vêm primeiro os dos clientes de quem a
 * pessoa fala: mandar para um a guia do outro é o engano a evitar.
 */
import type { PartnerOffice } from "@/domain/partners/types";
import { findChat, linkedClients } from "./chat";
import { getDriveHome, listDriveFiles } from "./drive";
import type { PortalScope } from "./scope";

export interface ChatDriveFile {
  id: string;
  name: string;
  size: number;
  mime: string;
  /** null = do próprio escritório. */
  clientId: string | null;
  clientName: string;
  /** Cliente · pasta · mês. */
  place: string;
  sentAt: string;
}

export interface ChatDriveFiles {
  files: ChatDriveFile[];
  /** Há mais do que veio: a busca acha o resto. */
  more: boolean;
}

/** Com mais que isso na lista, procurar pelo nome é mais rápido. */
const SHOWN = 50;
/** Quem fala por mais empresas que isso (outro contador, um administrador) procura em todas. */
const MAX_CLIENTS = 10;

/** Os mais novos, ou o que a busca achou. `everyone`: de todos os clientes, e não só dos ligados à conversa. */
export async function chatDriveFiles(scope: PortalScope, office: Pick<PartnerOffice, "driveQuotaGb">, chatId: string, { q, everyone }: { q?: string; everyone?: boolean }): Promise<ChatDriveFiles | null> {
  const chat = await findChat(scope, chatId);
  if (!chat) return null;
  const [linked, home] = await Promise.all([linkedClients(scope, chat), getDriveHome(scope, office)]);
  const of = everyone || !linked.length || linked.length > MAX_CLIENTS ? [undefined] : linked.map((c) => c.id);
  const pages = await Promise.all(of.map((clientId) => listDriveFiles(scope, home, { clientId, q, page: 1 })));
  const files = pages.flatMap((p) => p.rows).sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  return {
    files: files.slice(0, SHOWN).map((f) => ({ id: f.id, name: f.name, size: f.size, mime: f.mimeType, clientId: f.clientId, clientName: f.clientName, place: f.place, sentAt: f.sentAt })),
    more: files.length > SHOWN || pages.some((p) => p.recent || p.total > p.rows.length),
  };
}
