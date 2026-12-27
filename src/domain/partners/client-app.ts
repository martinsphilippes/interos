/**
 * Portal do Contador — AppInter (seção 8.5): o app do cliente do escritório, com o nome, a cor e a logo do escritório.
 * O cliente recebe os documentos e guias, manda o que foi pedido e abre solicitações. Puro.
 *
 * - Quem entra é uma PESSOA (dono, sócio, financeiro, RH) de uma ou mais empresas atendidas pelo escritório, por convite
 *   ou por um código no e-mail. Não há senha: senha esquecida é o que devolve o cliente ao WhatsApp.
 * - Nada aparece no app sozinho: o arquivo do DriveInter só entra quando alguém do escritório manda.
 */
import { emailIdentity, phoneIdentity, samePhoneNumber } from "../phone";
import type { BaseEntity } from "../types";
import { addDays, daysBetween, monthOf } from "./bank-calendar";
import { plain, type OfficeClient, type OfficeDepartment } from "./office-clients";
import { DRIVE_ACCEPT, GENERAL_FOLDER, isDepartment, placeGuesser, reservedFolders, whatsappMessageHref, type AppPublication, type DriveFile, type DriveFolder, type DrivePlace } from "./office-drive";

// ---------------------------------------------------------------------------
// O app do escritório: endereço e marca
// ---------------------------------------------------------------------------

/** O app de um escritório (um por escritório). Id = o endereço (`/app/<id>`). */
export interface ClientApp extends BaseEntity {
  officeId: string;
  /** Nome no topo do app e embaixo do ícone no celular. */
  name: string;
  /** Cor da marca (#rrggbb). */
  color: string;
  /** Versão da logo (`partner_app_logos`, mesmo id): muda a cada troca, para o navegador buscar a nova. */
  logoVersion?: string;
  /** Conversa do escritório para quem prefere falar. */
  whatsapp?: string;
  /** Primeiro convite: daí em diante o endereço não muda, porque já está no celular dos clientes. */
  invitedAt?: string;
  /** Códigos de entrada mandados no dia, por todos: é o que limita quem fica pedindo código com o e-mail dos outros. */
  codes?: { day: string; count: number };
  updatedBy?: string;
}

/** Logo reduzida pelo navegador, em data URL. Fica fora do documento do app, que é lido a cada acesso. */
export interface ClientAppLogo extends BaseEntity {
  officeId: string;
  dataUrl: string;
}

export const APP_ROOT = "/app";
export const appPath = (slug: string, rest = ""): string => `${APP_ROOT}/${slug}${rest}`;
export const isAppPath = (pathname: string): boolean => pathname === APP_ROOT || pathname.startsWith(`${APP_ROOT}/`);

/** Nome embaixo do ícone no celular: o que cabe em uma linha ("Alfa Contabilidade" vira "Alfa"). */
export function shortAppName(name: string, max = 13): string {
  if (name.length <= max) return name;
  const words = name.split(" ");
  let short = words[0].slice(0, max);
  for (const w of words.slice(1)) {
    if (`${short} ${w}`.length > max) break;
    short = `${short} ${w}`;
  }
  // "Silva &", "Contábil do": não termina em palavra de ligação.
  return short.replace(/\s+(?:&|e|de|da|do|das|dos)$/i, "");
}

/** Letras do ícone quando não há logo. */
export function appInitials(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter((w) => w && !/^(?:e|de|da|do|das|dos)$/i.test(w));
  return (words.length > 1 ? `${words[0][0]}${words[1][0]}` : (words[0] ?? "A").slice(0, 1)).toUpperCase();
}

/** Muda quando o ícone muda: a logo ou, sem ela, a cor e as letras. */
export const brandVersion = (app: Pick<ClientApp, "name" | "color" | "logoVersion">): string => app.logoVersion ?? `${app.color.slice(1)}${appInitials(app.name)}`;
/** Endereço do ícone. Leva a versão da marca: o celular guarda cada um por muito tempo. */
export const appIconPath = (app: Pick<ClientApp, "id" | "name" | "color" | "logoVersion">, kind: string): string => `${appPath(app.id, `/icone/${kind}`)}?v=${encodeURIComponent(brandVersion(app))}`;

const SLUG_SHAPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MIN = 3;
export const SLUG_MAX = 40;
/** Endereços que enganariam o cliente sobre de quem é o app. */
const RESERVED_SLUGS = new Set(["admin", "api", "app", "intercert", "interos", "login", "portal", "suporte", "www"]);
const COMPANY_ENDINGS = new Set(["ltda", "me", "epp", "eireli", "mei", "sa", "ss"]);

/** Endereço sugerido: "Alfa Contabilidade Ltda" vira "alfa-contabilidade". */
export function slugFrom(name: string): string {
  const words = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " e ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  while (words.length > 1 && COMPANY_ENDINGS.has(words[words.length - 1])) words.pop();
  let slug = "";
  for (const w of words) {
    const next = slug ? `${slug}-${w}` : w.slice(0, SLUG_MAX);
    if (next.length > SLUG_MAX) break;
    slug = next;
  }
  return slugProblem(slug) ? (slug ? `${slug}-app` : "") : slug;
}

export function slugProblem(slug: string): string | null {
  if (slug.length < SLUG_MIN || slug.length > SLUG_MAX) return `O endereço precisa ter de ${SLUG_MIN} a ${SLUG_MAX} caracteres.`;
  if (!SLUG_SHAPE.test(slug)) return "Use só letras minúsculas, números e hífen no endereço.";
  return RESERVED_SLUGS.has(slug) ? "Este endereço é reservado. Escolha outro." : null;
}

export const DEFAULT_APP_COLOR = "#1f4e8c";
/** Cores prontas, para quem não sabe o código da marca. */
export const APP_COLORS = ["#1f4e8c", "#0b1f3a", "#0f766e", "#15803d", "#7c3aed", "#b91c1c", "#c2410c", "#334155"] as const;
const COLOR_SHAPE = /^#[0-9a-f]{6}$/i;
/** Texto sobre marca clara (amarelo, verde-limão). Preto puro: é o que garante leitura também nos tons do meio. */
const INK = "#000000";
const WHITE = "#ffffff";
/** Contraste mínimo de texto da WCAG 2.1 (AA). */
const READABLE = 4.5;

type Rgb = readonly number[];
const rgbOf = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const mix = (from: string, to: string, amount: number) => {
  const target = rgbOf(to);
  return hexOf(rgbOf(from).map((v, i) => v + (target[i] - v) * amount));
};
function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

export interface AppTheme {
  /** Topo do app e ícone: a cor do escritório como ela é. */
  brand: string;
  onBrand: string;
  /** Botões e links: a mesma cor, escurecida até o branco ficar legível sobre ela (e ela sobre o branco). */
  action: string;
  actionHover: string;
  actionActive: string;
  soft: string;
  softHover: string;
}

/** Cores do app a partir da cor da marca, qualquer que seja. */
export function appTheme(color: string): AppTheme {
  const brand = COLOR_SHAPE.test(color) ? color.toLowerCase() : DEFAULT_APP_COLOR;
  let action = brand;
  for (let i = 0; i < 40 && contrast(action, WHITE) < READABLE; i++) action = mix(action, "#000000", 0.06);
  return {
    brand,
    onBrand: contrast(brand, WHITE) >= contrast(brand, INK) ? WHITE : INK,
    action,
    actionHover: mix(action, "#000000", 0.12),
    actionActive: mix(action, "#000000", 0.24),
    soft: mix(brand, WHITE, 0.9),
    softHover: mix(brand, WHITE, 0.82),
  };
}

/** Data URL da logo: 60 KB de imagem. Só PNG e JPEG: é o que o gerador do ícone do celular entende. */
export const LOGO_MAX_CHARS = 82_000;
const LOGO_SHAPE = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;
export function logoProblem(dataUrl: string): string | null {
  if (!LOGO_SHAPE.test(dataUrl)) return "Use uma logo em PNG ou JPG.";
  return dataUrl.length > LOGO_MAX_CHARS ? "A logo ficou grande demais. Use uma imagem mais simples." : null;
}

export interface AppSettingsInput {
  name: string;
  slug: string;
  color: string;
  whatsapp?: string;
}

/** Confere os ajustes; devolve limpos. O telefone só vale com DDD. */
export function checkAppSettings(raw: AppSettingsInput): { data: AppSettingsInput } | { error: string } {
  const name = raw.name.replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 40) return { error: "O nome do app precisa ter de 2 a 40 letras." };
  const slug = raw.slug.trim().toLowerCase();
  const problem = slugProblem(slug);
  if (problem) return { error: problem };
  if (!COLOR_SHAPE.test(raw.color)) return { error: "Escolha a cor da marca." };
  const whatsapp = raw.whatsapp?.trim() || undefined;
  if (whatsapp && phoneIdentity(whatsapp).length < 10) return { error: "Informe o WhatsApp com DDD." };
  return { data: { name, slug, color: raw.color.toLowerCase(), whatsapp } };
}

// ---------------------------------------------------------------------------
// Quem usa
// ---------------------------------------------------------------------------

/** Aparelho que aceitou receber avisos (Web Push). */
export interface AppDevice {
  endpoint: string;
  p256dh: string;
  auth: string;
  /** Chave do servidor com que o aparelho se inscreveu: se ela mudar, ele se inscreve de novo. */
  key: string;
  addedAt: string;
}

export type AppPersonStatus = "ativo" | "encerrado";

/** Pessoa do cliente com acesso ao app. Id `ap_…`: nunca colide com usuários nem com pessoas do portal. */
export interface AppPerson extends BaseEntity {
  officeId: string;
  name: string;
  phone?: string;
  /** Minúsculas. Recebe o código de entrada e os avisos. */
  email?: string;
  /** Empresas que a pessoa acompanha (`OfficeClient.id`). */
  clientIds: string[];
  /** Pastas que ela acompanha; ausente = todas. Serve para o RH não ver a contabilidade. */
  folders?: string[];
  /**
   * Vê também as pastas reservadas do escritório. Só o responsável liga, e só ele muda este acesso: quem convida recebe o
   * link, e com o link se entra como a pessoa.
   */
  reserved?: true;
  status: AppPersonStatus;
  endedAt?: string;
  endedByName?: string;
  /** Convite em aberto (uso único): só o hash do token. */
  invite?: { hash: string; expiresAt: string; at: string; byName: string };
  /** Código de entrada enviado por e-mail: só o hash. `sent` = envios das últimas 24 horas. */
  code?: { hash: string; expiresAt: string; attempts: number; sent: string[] };
  firstAccessAt?: string;
  lastAccessAt?: string;
  /** Sessão anterior a esta hora não vale mais. */
  sessionsRevokedAt?: string;
  devices?: AppDevice[];
  /** Última vez que o resumo do dia foi avaliado para ela. */
  digestAt?: string;
}

export const APP_PERSON_PREFIX = "ap_";
export const isAppPersonId = (id: string): boolean => id.startsWith(APP_PERSON_PREFIX) && id.length > APP_PERSON_PREFIX.length;

export const INVITE_DAYS = 7;
export const MAX_PERSON_CLIENTS = 60;
export const MAX_DEVICES = 10;
/** Convites de uma vez: cada um é uma mensagem que alguém vai mandar. */
export const MAX_INVITES = 100;
export const CODE_MINUTES = 10;
export const CODE_ATTEMPTS = 5;
export const CODE_WAIT_SECONDS = 60;
export const CODES_PER_HOUR = 5;
export const CODES_PER_DAY = 10;
/** De todas as pessoas do app juntas. */
export const APP_CODES_PER_DAY = 300;

export interface AppPersonDraft {
  name: string;
  phone?: string;
  email?: string;
  /** null = todas. */
  folders?: readonly string[] | null;
  /** Com todas as pastas: também as reservadas. Numa lista, é a reservada escolhida que diz. */
  reserved?: boolean;
}
export type AppPersonData = Pick<AppPerson, "name" | "phone" | "email" | "folders" | "reserved">;

/**
 * Confere quem vai ter acesso: um celular com DDD ou um e-mail, para o convite chegar e a pessoa poder voltar. `own` = as
 * pastas do escritório que quem está dando o acesso alcança.
 */
export function checkPerson(draft: AppPersonDraft, own: readonly DriveFolder[]): { data: AppPersonData } | { error: string } {
  const name = draft.name.replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 120) return { error: "Informe o nome da pessoa." };
  const phone = draft.phone?.trim() || undefined;
  if (phone && phoneIdentity(phone).length < 10) return { error: "Informe o celular com DDD." };
  const typed = draft.email?.trim() || undefined;
  const email = emailIdentity(typed) || undefined;
  if (typed && !email) return { error: "E-mail inválido." };
  if (!phone && !email) return { error: "Informe o celular ou o e-mail." };
  const folders = draft.folders ? [...new Set(draft.folders)] : undefined;
  if (folders && !folders.length) return { error: "Escolha ao menos uma pasta, ou deixe a pessoa ver tudo." };
  if (folders?.some((f) => !isDepartment(f) && !own.some((o) => o.id === f))) return { error: "Pasta não encontrada. Recarregue a página." };
  const closed = reservedFolders(own);
  return { data: { name, phone, email, folders, reserved: (folders ? folders.some((f) => closed.has(f)) : draft.reserved) || undefined } };
}

/** É a mesma pessoa que já tem acesso? O e-mail identifica; sem ele dos dois lados, o celular. */
export function samePerson(a: Pick<AppPerson, "phone" | "email">, b: Pick<AppPerson, "phone" | "email">): boolean {
  if (a.email && b.email) return a.email === b.email;
  return samePhoneNumber(a.phone, b.phone);
}

/** O contato foi trocado ou tirado? Acrescentar o que faltava não conta: o de antes continua sendo da pessoa. */
export const contactReplaced = (before: Pick<AppPerson, "phone" | "email">, after: Pick<AppPerson, "phone" | "email">): boolean =>
  Boolean(before.email && before.email !== after.email) || Boolean(before.phone && !samePhoneNumber(before.phone, after.phone));

const firstName = (name: string) => name.trim().split(/\s+/)[0];

/** O acesso novo é o mesmo que a pessoa já tem, só com outra empresa? Mesmo primeiro nome e mesmas pastas (as que ela vê). */
export function sameAccess(a: Pick<AppPerson, "name" | "folders" | "reserved">, b: Pick<AppPerson, "name" | "folders" | "reserved">): "sim" | "nome" | "pastas" {
  if (plain(firstName(a.name)) !== plain(firstName(b.name))) return "nome";
  const view = (p: typeof a) => [p.reserved ? "reservadas" : "", ...(p.folders ? [...p.folders].sort() : ["todas"])].join("|");
  return view(a) === view(b) ? "sim" : "pastas";
}

export type AppAccessState = "sem_convite" | "convidado" | "convite_vencido" | "usa" | "encerrado";
export function accessState(p: Pick<AppPerson, "status" | "firstAccessAt" | "invite">, now: string): AppAccessState {
  if (p.status === "encerrado") return "encerrado";
  if (p.firstAccessAt) return "usa";
  if (!p.invite) return "sem_convite";
  return p.invite.expiresAt > now ? "convidado" : "convite_vencido";
}

/** Convite para o WhatsApp ou o e-mail. */
export function inviteMessage({ appName, personName, url }: { appName: string; personName: string; url: string }): string {
  return [
    `Olá, ${firstName(personName)}! Aqui é da ${appName}.`,
    "",
    "Agora você recebe guias, folhas e documentos pelo nosso aplicativo, e manda por lá o que a gente precisar.",
    "",
    "Toque para entrar (não precisa de senha):",
    url,
    "",
    `O link é só seu e vale por ${INVITE_DAYS} dias.`,
  ].join("\n");
}

/** Conversa do escritório, já com o motivo escrito. */
export const officeWhatsappHref = (app: Pick<ClientApp, "whatsapp">, text: string): string | null => (app.whatsapp ? whatsappMessageHref(app.whatsapp, text) : null);

/** Envios do último dia, se ainda cabe mandar outro código; null = espere (a tela não diz: revelaria quem tem acesso). */
export function codeSlots(sent: readonly string[], nowMs: number): string[] | null {
  const within = (seconds: number) => sent.filter((s) => nowMs - Date.parse(s) < seconds * 1000);
  const day = within(86_400);
  return day.length < CODES_PER_DAY && within(3600).length < CODES_PER_HOUR && !within(CODE_WAIT_SECONDS).length ? day : null;
}

/** Do contato no cadastro do cliente, os dados do primeiro convite. */
export function contactDraft(c: Pick<OfficeClient, "tradeName" | "contactName" | "phone" | "email">): AppPersonDraft {
  const phone = phoneIdentity(c.phone).length >= 10 ? c.phone : undefined;
  return { name: c.contactName?.trim() || c.tradeName, phone, email: emailIdentity(c.email) || undefined };
}

type Known = Pick<AppPerson, "name" | "phone" | "email" | "reserved">;
/** Por que o contato do cadastro fica fora do convite de vários de uma vez. */
export type InviteHold = { reason: "sem_contato" } | { reason: "encerrado" | "responsavel"; name: string };
/**
 * O contato do cadastro pode ser convidado sem ninguém olhar? Quem teve o acesso encerrado pode ter saído da empresa, e o
 * cadastro continuar com o nome dele; quem vê pasta reservada é assunto do responsável (`seesReserved`).
 */
export function inviteHold(contact: Pick<AppPersonDraft, "phone" | "email">, people: { active: readonly Known[]; ended: readonly Known[] }, seesReserved: boolean): InviteHold | null {
  if (!contact.phone && !contact.email) return { reason: "sem_contato" };
  const known = people.active.find((p) => samePerson(p, contact));
  if (known) return known.reserved && !seesReserved ? { reason: "responsavel", name: known.name } : null;
  const gone = people.ended.find((p) => samePerson(p, contact));
  return gone ? { reason: "encerrado", name: gone.name } : null;
}

// ---------------------------------------------------------------------------
// O que cada pessoa vê
// ---------------------------------------------------------------------------

/** O que decide quais pastas uma pessoa vê. */
export type FolderView = Pick<AppPerson, "folders" | "reserved">;
/** A pessoa acompanha esta pasta (ou departamento)? Não basta para mostrar um arquivo: a pasta pode ser reservada. */
export const followsFolder = (p: Pick<AppPerson, "folders">, folder: string): boolean => !p.folders || p.folders.includes(folder);
/** A pessoa vê esta pasta? `reserved` = as reservadas do escritório (`reservedFolders`): "todas as pastas" não as inclui. */
export const seesFolder = (p: FolderView, folder: string, reserved: ReadonlySet<string>): boolean => followsFolder(p, folder) && (!reserved.has(folder) || p.reserved === true);

/**
 * As pastas da lista que a pessoa vê de fato; undefined = todas. A que ficou reservada depois continua na lista, à espera
 * de o responsável a liberar ou reabrir.
 */
export const openFolders = (p: FolderView, reserved: ReadonlySet<string>): string[] | undefined => (p.reserved ? p.folders : p.folders?.filter((f) => !reserved.has(f)));

/** O arquivo aparece no app para esta pessoa? `clientIds` = empresas dela que seguem ativas no escritório. */
export const seesFile = (p: FolderView, clientIds: ReadonlySet<string>, f: Pick<DriveFile, "status" | "inApp" | "clientId" | "folder">, reserved: ReadonlySet<string>): boolean =>
  f.status === "ativo" && f.inApp === true && f.clientId !== null && clientIds.has(f.clientId) && seesFolder(p, f.folder, reserved);

/** As pastas do escritório, com as palavras de quem não é contador. */
const APP_FOLDER_LABELS: Record<OfficeDepartment, string> = { fiscal: "Impostos e notas", pessoal: "Funcionários", contabil: "Contabilidade", societario: "Empresa", financeiro: "Financeiro", outro: "Geral" };
/** O nome da pasta reservada é assunto interno do escritório: não aparece, mesmo com um arquivo dela no app. */
export function appFolderLabel(folder: string, own: readonly DriveFolder[]): string {
  if (isDepartment(folder)) return APP_FOLDER_LABELS[folder];
  const found = own.find((f) => f.id === folder);
  return found && !found.restricted ? found.name : "Outros";
}

/** Arquivos que uma pessoa do cliente manda por dia, e o tamanho de cada um: foto, PDF e planilha cabem com folga. */
export const APP_FILES_PER_DAY = 100;
export const APP_FILE_MAX_BYTES = 30 * 1024 * 1024;
/** Para o `accept` do seletor. Sem HEIC na lista, o iPhone entrega a foto em JPEG, que todo computador abre. */
export const APP_ACCEPT = DRIVE_ACCEPT.split(",")
  .filter((ext) => !/^\.hei[cf]$/.test(ext))
  .join(",");

/** Onde guardar o que o cliente mandou por conta própria: o que o nome do arquivo disser; na dúvida, Geral, no mês. */
export function loosePlace({ name, clientId, own, person, today }: { name: string; clientId: string; own: readonly DriveFolder[]; person: Pick<AppPerson, "folders">; today: string }): DrivePlace {
  const open = own.filter((f) => !f.restricted);
  const guess = placeGuesser([], open, today)(name);
  const exists = (f: string | undefined): f is string => f !== undefined && (isDepartment(f) || open.some((o) => o.id === f));
  // Numa pasta que a pessoa não vê, o arquivo sumiria da tela dela.
  const folder = [guess.folder, GENERAL_FOLDER, ...(person.folders ?? [])].find((f) => exists(f) && followsFolder(person, f)) ?? GENERAL_FOLDER;
  // Contrato social e alvará não são de um mês.
  return { clientId, folder, competence: guess.competence ?? (folder === "societario" ? null : monthOf(today)) };
}

export type PaymentState = "paga" | "vencida" | "hoje" | "a_vencer";
/** Situação de uma guia (null = o arquivo não tem vencimento). */
export function paymentState(p: Pick<AppPublication, "dueDate" | "paidAt"> | undefined, today: string): PaymentState | null {
  if (!p?.dueDate) return null;
  if (p.paidAt) return "paga";
  return p.dueDate < today ? "vencida" : p.dueDate === today ? "hoje" : "a_vencer";
}

/** "20/12"; o ano só aparece quando faz falta. */
export function shortDay(day: string, today: string): string {
  const text = `${day.slice(8, 10)}/${day.slice(5, 7)}`;
  return Math.abs(daysBetween(today, day)) > 180 ? `${text}/${day.slice(0, 4)}` : text;
}

/** Vencimento de uma guia, como se fala. */
export function payDueText(due: string, today: string): string {
  const days = daysBetween(today, due);
  if (days === 0) return "Vence hoje";
  if (days === 1) return "Vence amanhã";
  if (days === -1) return "Venceu ontem";
  return `${days < 0 ? "Venceu" : "Vence"} em ${shortDay(due, today)}`;
}

/** Guia não paga continua entre as "para pagar" por este tempo; depois fica só em Documentos. */
export const UNPAID_DAYS = 45;
export const isToPay = (p: AppPublication | undefined, today: string): boolean => Boolean(p?.dueDate && !p.paidAt && p.dueDate >= addDays(today, -UNPAID_DAYS));
/** Guia do escritório que continua no app sem pagar: é a que uma nova pode substituir. */
export const isOpenGuide = (f: Pick<DriveFile, "status" | "inApp" | "fromClient" | "app">): boolean => f.status === "ativo" && Boolean(f.inApp && f.app?.dueDate && !f.app.paidAt) && !f.fromClient;
