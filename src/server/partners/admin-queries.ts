import "server-only";
/**
 * Administração › Parceiros — leituras (servidor). A página chama requireScreen("admin.parceiros") antes de qualquer
 * leitura. Volume pequeno (dezenas de escritórios): lê as coleções do portal e agrega em memória.
 */
import { COLLECTIONS, type Client, type DomainEvent, type User } from "@/domain/types";
import { effectiveSubmodules, type PortalSubmoduleKey } from "@/domain/partners/submodules";
import {
  CORRECTABLE_FIELD_LABELS,
  type CorrectableField,
  type PartnerAddress,
  type PartnerClientLink,
  type PartnerMembership,
  type PartnerOffice,
  type PartnerRegistrationData,
  type PartnerRequest,
  type PartnerUser,
} from "@/domain/partners/types";
import { registrationDuplicates } from "./requests";
import { TEAM_STATUSES, sortTeam, type TeamMemberView } from "@/domain/partners/team";
import { getById, getManyByIds, list } from "../db";

export interface PartnerOfficeRow {
  id: string;
  name: string;
  legalName?: string;
  document: string;
  status: PartnerOffice["status"];
  submodules: PortalSubmoduleKey[];
  activeMembers: number;
  invitedMembers: number;
  activeClients: number;
  pendingRequests: number;
  salesRepName?: string;
  createdAt: string;
}

export interface PartnerOfficesOverview {
  rows: PartnerOfficeRow[];
  totals: { activeOffices: number; activePeople: number; pendingInvites: number; activeClients: number; pendingRequests: number };
}

export async function listPartnerOfficesForAdmin(): Promise<PartnerOfficesOverview> {
  const [offices, memberships, links, requests] = await Promise.all([
    list<PartnerOffice>(COLLECTIONS.partnerOffices),
    list<PartnerMembership>(COLLECTIONS.partnerMemberships, { where: [["status", "in", [...TEAM_STATUSES]]] }),
    list<PartnerClientLink>(COLLECTIONS.partnerClientLinks, { where: [["status", "==", "ativo"]] }),
    list<PartnerRequest>(COLLECTIONS.partnerRequests, { where: [["status", "==", "pendente"]] }),
  ]);
  const reps = await getManyByIds<User>(COLLECTIONS.users, offices.map((o) => o.salesRepId ?? "").filter(Boolean));
  const rows = offices
    .map((o) => ({
      id: o.id,
      name: o.name,
      legalName: o.legalName,
      document: o.document,
      status: o.status,
      submodules: [...effectiveSubmodules(o.submodules)],
      activeMembers: memberships.filter((m) => m.officeId === o.id && m.status === "ativo").length,
      invitedMembers: memberships.filter((m) => m.officeId === o.id && m.status === "convidado").length,
      activeClients: links.filter((l) => l.officeId === o.id).length,
      pendingRequests: requests.filter((r) => r.officeId === o.id).length,
      salesRepName: o.salesRepId ? reps.get(o.salesRepId)?.name : undefined,
      createdAt: o.createdAt,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const activeIds = new Set(rows.filter((r) => r.status === "ativo").map((r) => r.id));
  return {
    rows,
    totals: {
      activeOffices: activeIds.size,
      activePeople: new Set(memberships.filter((m) => m.status === "ativo" && activeIds.has(m.officeId)).map((m) => m.partnerUserId)).size,
      pendingInvites: memberships.filter((m) => m.status === "convidado").length,
      activeClients: links.filter((l) => activeIds.has(l.officeId)).length,
      pendingRequests: requests.length,
    },
  };
}

export interface PartnerLinkRow {
  clientId: string;
  clientName: string;
  clientDocument?: string;
  status: PartnerClientLink["status"];
  origin: PartnerClientLink["origin"];
  grants: PartnerClientLink["grants"];
  startedAt: string;
  endedAt?: string;
  endReason?: string;
}

export interface PartnerHistoryRow {
  id: string;
  type: DomainEvent["type"];
  title: string;
  description?: string;
  actorName: string;
  actorKind?: string;
  occurredAt: string;
}

/** Pedido do escritório como a fila da Intercert o mostra. */
export interface AdminRequestView {
  id: string;
  kind: PartnerRequest["kind"];
  status: PartnerRequest["status"];
  requestedByName: string;
  createdAt: string;
  note?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  decisionNote?: string;
  duplicate?: boolean;
  leadId?: string;
  registration?: PartnerRegistrationData;
  /** Só nos cadastros pendentes: o que já existe com o mesmo documento, e-mail ou telefone. */
  duplicates?: { clients: { id: string; tradeName: string; status: string }[]; leads: { id: string; name: string; status: string }[] };
  clientId?: string;
  clientName?: string;
  /** Correção: cada campo com o valor atual do cadastro e o pedido. */
  changes?: { field: CorrectableField; label: string; current: string; requested: string }[];
}

const addressText = (a?: PartnerAddress) =>
  a ? [a.street && `${a.street}${a.number ? `, ${a.number}` : ""}`, a.complement, a.district, a.city && `${a.city}${a.state ? `/${a.state}` : ""}`, a.zip].filter(Boolean).join(" · ") : "";

async function requestViews(requests: PartnerRequest[]): Promise<AdminRequestView[]> {
  const clientIds = requests.filter((r) => r.clientId).map((r) => r.clientId!);
  const clients = await getManyByIds<Client>(COLLECTIONS.clients, clientIds);
  const views: AdminRequestView[] = [];
  for (const r of requests.sort((a, b) => (a.status === "pendente" ? 0 : 1) - (b.status === "pendente" ? 0 : 1) || b.createdAt.localeCompare(a.createdAt))) {
    const base: AdminRequestView = {
      id: r.id,
      kind: r.kind,
      status: r.status,
      requestedByName: r.requestedByName,
      createdAt: r.createdAt,
      note: r.note,
      reviewedByName: r.reviewedByName,
      reviewedAt: r.reviewedAt,
      decisionNote: r.decisionNote,
      duplicate: r.duplicate,
      leadId: r.leadId,
    };
    if (r.kind === "cadastro" && r.registration) {
      views.push({ ...base, registration: r.registration, ...(r.status === "pendente" ? { duplicates: await registrationDuplicates(r.registration) } : {}) });
      continue;
    }
    const client = r.clientId ? clients.get(r.clientId) : undefined;
    const changes = (Object.keys(r.correction ?? {}) as CorrectableField[]).map((field) => {
      const requested = field === "address" ? addressText({ ...(client?.address ?? {}), ...(r.correction?.address ?? {}) }) : String(r.correction?.[field] ?? "");
      const current = field === "address" ? addressText(client?.address) : String((client as unknown as Record<string, unknown> | undefined)?.[field] ?? "");
      return { field, label: CORRECTABLE_FIELD_LABELS[field], current, requested };
    });
    views.push({ ...base, clientId: r.clientId, clientName: client?.tradeName ?? r.clientName, changes });
  }
  return views;
}

export interface PartnerOfficeDetail {
  office: PartnerOffice;
  /** Pedidos do escritório (pendentes primeiro). */
  requests: AdminRequestView[];
  salesRepName?: string;
  team: TeamMemberView[];
  /** Desligados e suspensos (histórico da equipe). */
  formerTeam: TeamMemberView[];
  links: PartnerLinkRow[];
  history: PartnerHistoryRow[];
}

export async function getPartnerOfficeDetail(id: string): Promise<PartnerOfficeDetail | null> {
  const office = await getById<PartnerOffice>(COLLECTIONS.partnerOffices, id);
  if (!office) return null;
  const [memberships, links, requests, events, rep] = await Promise.all([
    list<PartnerMembership>(COLLECTIONS.partnerMemberships, { where: [["officeId", "==", id]] }),
    list<PartnerClientLink>(COLLECTIONS.partnerClientLinks, { where: [["officeId", "==", id]] }),
    list<PartnerRequest>(COLLECTIONS.partnerRequests, { where: [["officeId", "==", id]] }),
    list<DomainEvent>(COLLECTIONS.events, {
      where: [
        ["entityType", "==", "partner_office"],
        ["entityId", "==", id],
      ],
    }),
    office.salesRepId ? getById<User>(COLLECTIONS.users, office.salesRepId) : Promise.resolve(null),
  ]);
  const [people, clients] = await Promise.all([
    getManyByIds<PartnerUser>(COLLECTIONS.partnerUsers, memberships.map((m) => m.partnerUserId)),
    getManyByIds<Client>(COLLECTIONS.clients, links.map((l) => l.clientId)),
  ]);
  const view = (m: PartnerMembership): TeamMemberView => {
    const p = people.get(m.partnerUserId);
    return { partnerUserId: m.partnerUserId, name: p?.name ?? "(pessoa removida)", email: p?.email ?? "", role: m.role, extras: m.extras, status: m.status, invitedAt: m.invitedAt, activatedAt: m.activatedAt, lastLoginAt: p?.lastLoginAt };
  };
  const current = memberships.filter((m) => TEAM_STATUSES.includes(m.status));
  const former = memberships.filter((m) => !TEAM_STATUSES.includes(m.status));
  const linkOrder: Record<PartnerClientLink["status"], number> = { ativo: 0, pendente: 1, suspenso: 2, encerrado: 3 };
  return {
    office,
    requests: await requestViews(requests.filter((r) => r.officeId === id)),
    salesRepName: rep?.name,
    team: sortTeam(current.map(view)),
    formerTeam: sortTeam(former.map(view)),
    links: links
      .map((l) => {
        const c = clients.get(l.clientId);
        return { clientId: l.clientId, clientName: c?.tradeName ?? "(cliente removido)", clientDocument: c?.document, status: l.status, origin: l.origin, grants: l.grants ?? [], startedAt: l.startedAt, endedAt: l.endedAt, endReason: l.endReason };
      })
      .sort((a, b) => linkOrder[a.status] - linkOrder[b.status] || a.clientName.localeCompare(b.clientName, "pt-BR")),
    history: events
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
      .slice(0, 200)
      .map((e) => ({ id: e.id, type: e.type, title: e.title, description: e.description, actorName: e.actorName, actorKind: typeof e.payload?.actorKind === "string" ? e.payload.actorKind : undefined, occurredAt: e.occurredAt })),
  };
}

export interface Option {
  id: string;
  label: string;
  hint?: string;
}

/** Vendedores para o campo "vendedor responsável": usuários ativos do departamento de Vendas. */
export async function listSalesRepOptions(): Promise<Option[]> {
  const users = await list<User>(COLLECTIONS.users, { where: [["active", "==", true]] });
  return users
    .filter((u) => u.departmentId === "vendas" || u.role === "vendas")
    .map((u) => ({ id: u.id, label: u.name, hint: u.jobTitle }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
}

/** Clientes que podem entrar na carteira (fora os cancelados), no formato do seletor de cliente. */
export async function listClientOptionsForPortfolio(): Promise<{ id: string; tradeName: string; status: string; document?: string }[]> {
  const clients = await list<Client>(COLLECTIONS.clients);
  return clients
    .filter((c) => c.status !== "cancelado")
    .map((c) => ({ id: c.id, tradeName: c.tradeName, status: c.status, document: c.document }))
    .sort((a, b) => a.tradeName.localeCompare(b.tradeName, "pt-BR"));
}
