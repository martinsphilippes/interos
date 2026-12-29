/**
 * Cenário dos testes de banco do AppInter (seção 8.5) e das telas do Financeiro (8.6) e do Assistente (8.7): um
 * escritório com três pessoas, três clientes e o app criado, e o mundo lá fora (e-mail e avisos no aparelho) de mentira.
 * Cada teste cria o seu; tudo é apagado no fim. O ConnectInter (8.9) parte deste: `chat-world.ts`.
 */
import { vi } from "vitest";
import { create, getById } from "@/server/db";
import { closeDocdb, docdb } from "@/server/docdb";
import { COLLECTIONS } from "@/domain/types";
import type { AppPerson, ClientApp } from "@/domain/partners/client-app";
import { officeClientId, type OfficeClient } from "@/domain/partners/office-clients";
import { searchTerms, type DriveFile, type OfficeDrive } from "@/domain/partners/office-drive";
import { membershipId, type PartnerMembership, type PartnerOffice, type PartnerRole, type PartnerUser } from "@/domain/partners/types";
import { acceptInvite, appOf, grantAccess, saveApp } from "@/server/partners/client-app";

export const RUN = `ap${Date.now().toString(36)}`;
/** Quinta-feira, 9h em Brasília. */
export const NOW = new Date("2026-12-10T12:00:00Z");
export const minutes = (n: number, from = NOW) => new Date(from.getTime() + n * 60_000);
export const days = (n: number, from = NOW) => minutes(n * 1440, from);
export const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
export const [CNPJ, CNPJ2, CNPJ3] = ["11222333000181", "11444777000161", "12345678000195"];
/** Responsável vê as pastas reservadas; os outros, não. */
export const FULL = { restricted: true };
export const TEAM = { restricted: false };
/** Chaves de um aparelho (as do exemplo da RFC 8291). */
export const DEVICE = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };

interface Mail {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  reply_to?: string;
}
/** O que saiu do sistema. `gone`: aparelhos que cancelaram os avisos. */
export const outside = { mails: [] as Mail[], pushes: [] as string[], gone: new Set<string>() };
export const sentTo = () => outside.mails.flatMap((m) => m.to).sort();

export function fakeOutside() {
  Object.assign(outside, { mails: [], pushes: [], gone: new Set() });
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://sistema.example");
  vi.stubEnv("RESEND_API_KEY", "re_teste");
  vi.stubEnv("EMAIL_FROM", "Intercert <portal@intercert.example>");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "https://api.resend.com/emails/batch") {
      const batch = JSON.parse(String(init.body)) as Mail[];
      outside.mails.push(...batch);
      return Response.json({ data: batch.map((_, i) => ({ id: `m${i}` })) });
    }
    if (url === "https://api.resend.com/emails") {
      outside.mails.push(JSON.parse(String(init.body)) as Mail);
      return Response.json({ id: "m0" });
    }
    if (url.startsWith("https://fcm.googleapis.com/")) {
      outside.pushes.push(url);
      return new Response(null, { status: outside.gone.has(url) ? 410 : 201 });
    }
    throw new Error(`chamada inesperada: ${url}`);
  });
}
export function restoreOutside() {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}

export async function removeWorlds() {
  const sql = docdb.sql();
  const like = `${RUN}%`;
  await sql`delete from interos.partner_file_parts where data->>'fileId' in (select id from interos.partner_files where data->>'officeId' like ${like})`;
  for (const table of ["partner_files", "partner_office_clients", "partner_tasks", "partner_memberships", "partner_notices", "partner_apps", "partner_app_logos", "partner_app_people", "partner_app_asks", "partner_app_ask_rules", "partner_app_tickets", "partner_finance_entries", "partner_finance_rules", "partner_finance_links", "partner_ai_chats", "partner_ai_turns", "partner_ai_usage", "partner_xmls", "partner_xml_files", "partner_xml_months", "partner_xml_series", "partner_xml_moves", "partner_xml_boxes", "partner_chat_channels", "partner_chats", "partner_chat_messages", "partner_chat_templates", "partner_chat_batches", "partner_chat_batch_items", "partner_chat_usage"])
    await sql`delete from ${sql(`interos.${table}`)} where data->>'officeId' like ${like}`;
  for (const table of ["partner_drives", "partner_finance_settings", "partner_chat_settings", "partner_offices"]) await sql`delete from ${sql(`interos.${table}`)} where id like ${like}`;
  await sql`delete from interos.partner_users where id like ${`pu_${like}`}`;
  await sql`delete from interos.events where data->>'entityId' like ${like}`;
  await closeDocdb();
}

type Someone = { kind: "parceiro"; id: string; name: string };
export interface World {
  id: string;
  slug: string;
  app: ClientApp;
  /** Clientes. A Padaria e a Oficina têm o mesmo contato; a Clínica, nenhum. Bruno cuida do fiscal da Padaria. */
  padaria: string;
  oficina: string;
  clinica: string;
  /** Responsável, operador e consulta. */
  ana: Someone;
  bruno: Someone;
  carla: Someone;
}

let made = 0;
export async function world({ app = true, submodules = ["meus-clientes", "tarefas", "documentos", "app-cliente"] }: { app?: boolean; submodules?: string[] } = {}): Promise<World> {
  const key = `${RUN}${(++made).toString(36)}`;
  await create<PartnerOffice>(COLLECTIONS.partnerOffices, { name: `Escritório ${key}`, document: "45678912000155", kind: "contabil", status: "ativo", email: "contato@alfa.example", submodules } as never, key);
  const [ana, bruno, carla] = ["Ana", "Bruno", "Carla"].map((name): Someone => ({ kind: "parceiro", id: `pu_${key}_${name.toLowerCase()}`, name }));
  const roles: PartnerRole[] = ["responsavel", "operador", "consulta"];
  for (const [i, p] of [ana, bruno, carla].entries()) {
    await create<PartnerUser>(COLLECTIONS.partnerUsers, { name: p.name, email: `${p.id}@alfa.example`, active: true } as never, p.id);
    await create<PartnerMembership>(COLLECTIONS.partnerMemberships, { officeId: key, partnerUserId: p.id, role: roles[i], status: "ativo" } as never, membershipId(key, p.id));
  }
  const client = async (document: string, data: Partial<OfficeClient>) => {
    const id = officeClientId(key, document);
    await create<OfficeClient>(COLLECTIONS.partnerOfficeClients, { officeId: key, document, status: "ativo", source: "manual", tradeName: "", ...data } as never, id);
    return id;
  };
  const joana = { contactName: "Joana Prado", phone: "(88) 99911-2233", email: "joana@padaria.example" };
  const padaria = await client(CNPJ, { tradeName: "Padaria Central", taxRegime: "simples", tags: ["Tem folha"], ...joana, owners: { fiscal: bruno.id } });
  const oficina = await client(CNPJ2, { tradeName: "Oficina Boa Vista", taxRegime: "mei", ...joana });
  const clinica = await client(CNPJ3, { tradeName: "Clínica Vida", taxRegime: "presumido" });
  if (app) await saveApp(key, { name: "Alfa Contabilidade", slug: key, color: "#7c3aed" }, ana, NOW);
  return { id: key, slug: key, app: (await appOf(key))!, padaria, oficina, clinica, ana, bruno, carla };
}

export const tokenOf = (url: string) => url.split("/convite/")[1];
/** Pessoa que já entrou no app. `reserved`: vê também as pastas reservadas. */
export async function member(w: World, data: { name?: string; email?: string; phone?: string; folders?: string[] | null; reserved?: boolean; clientIds: string[] }, now = NOW): Promise<AppPerson> {
  const invited = await grantAccess(w.id, { name: "Joana Prado", folders: null, ...data }, w.ana, FULL, now);
  const person = await acceptInvite(w.app, tokenOf(invited.url), now);
  outside.mails = [];
  return person!;
}

let files = 0;
/** Arquivo já guardado no DriveInter, sem conteúdo. */
export async function driveFile(w: World, data: Partial<DriveFile>): Promise<string> {
  const id = `${w.id}_arq_${++files}`;
  const { name = "DAS.pdf", competence = "2026-11" } = data;
  await create<DriveFile>(
    COLLECTIONS.partnerFiles,
    { officeId: w.id, clientId: w.padaria, name, folder: "fiscal", competence, terms: searchTerms(name, competence), mimeType: "application/pdf", size: 10, sha256: `sha256:${id}`, storage: "banco", chunkSize: 10, chunkCount: 1, parts: ["x"], status: "ativo", uploadedById: w.ana.id, uploadedByName: "Ana", sentMonth: "2026-12", log: [], completedAt: NOW.toISOString(), ...data } as never,
    id,
  );
  return id;
}
export const fileOf = async (id: string) => (await getById<DriveFile>(COLLECTIONS.partnerFiles, id))!;
/** Duas pastas próprias: uma reservada (`f_socios`) e uma aberta (`f_contratos`). */
export const ownFolders = (w: World) =>
  create<OfficeDrive>(COLLECTIONS.partnerDrives, { officeId: w.id, usedBytes: 0, files: 0, folders: [{ id: "f_socios", name: "Retirada dos sócios", restricted: true }, { id: "f_contratos", name: "Contratos" }] } as never, w.id);
