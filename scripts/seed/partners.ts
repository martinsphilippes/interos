/**
 * Portal do Contador — dados de demonstração: dois escritórios contábeis parceiros, pessoas nas três funções (uma delas
 * em dois escritórios, para o seletor de escritório; outra só convidada) e a carteira de cada escritório, com vínculos
 * ativos, suspenso e encerrado.
 *
 * Sem login no Supabase Auth para estas pessoas: fora de produção elas entram pelo acesso rápido; em produção nenhuma
 * entra (a sessão de parceiro em produção exige login verificado, e só o convite da Intercert cria esse login).
 */
import { COLLECTIONS } from "../../src/domain/types";
import { clientLinkId, membershipId, type PartnerLinkCategory, type PartnerRole } from "../../src/domain/partners/types";
import { daysAgo } from "./lib";
import type { SeedContext } from "./context";

export const SEED_PARTNER_OFFICES = { alfa: "partner_office_alfa", beta: "partner_office_beta" } as const;

const PEOPLE = [
  { id: "pu_demo_ana", name: "Ana Ribeiro", email: "ana@alfacontabil.example", lastOfficeId: SEED_PARTNER_OFFICES.alfa },
  { id: "pu_demo_bruno", name: "Bruno Teixeira", email: "bruno@alfacontabil.example" },
  { id: "pu_demo_carla", name: "Carla Mendes", email: "carla@alfacontabil.example" },
  { id: "pu_demo_daniel", name: "Daniel Freitas", email: "daniel@betacontabil.example" },
  { id: "pu_demo_elisa", name: "Elisa Moura", email: "elisa@alfacontabil.example" },
] as const;

const MEMBERSHIPS: { office: keyof typeof SEED_PARTNER_OFFICES; person: (typeof PEOPLE)[number]["id"]; role: PartnerRole; status: "ativo" | "convidado"; since: number }[] = [
  { office: "alfa", person: "pu_demo_ana", role: "responsavel", status: "ativo", since: 40 },
  { office: "alfa", person: "pu_demo_bruno", role: "operador", status: "ativo", since: 30 },
  { office: "alfa", person: "pu_demo_carla", role: "consulta", status: "ativo", since: 20 },
  { office: "alfa", person: "pu_demo_elisa", role: "operador", status: "convidado", since: 2 },
  { office: "beta", person: "pu_demo_daniel", role: "responsavel", status: "ativo", since: 25 },
  // Ana também atende o Beta (seletor de escritório).
  { office: "beta", person: "pu_demo_ana", role: "operador", status: "ativo", since: 10 },
];

export async function seedPartners(ctx: SeedContext): Promise<void> {
  const { store } = ctx;
  const admin = ctx.users.hercules ?? Object.values(ctx.users).find((u) => u.role === "admin");
  const adminId = admin?.id ?? "system";
  const rep = Object.values(ctx.users).find((u) => u.departmentId === "vendas" && u.active);

  store.add(COLLECTIONS.partnerOffices, SEED_PARTNER_OFFICES.alfa, {
    name: "Alfa Contabilidade",
    legalName: "Alfa Serviços Contábeis Ltda",
    document: "11222333000181",
    kind: "contabil",
    status: "ativo",
    statusChangedAt: daysAgo(40),
    statusChangedBy: adminId,
    submodules: ["escritorio", "carteira", "licencas"],
    salesRepId: rep?.id,
    email: "contato@alfacontabil.example",
    phone: "(88) 3521-0000",
    createdAt: daysAgo(45),
    createdBy: adminId,
    updatedBy: adminId,
  });
  store.add(COLLECTIONS.partnerOffices, SEED_PARTNER_OFFICES.beta, {
    name: "Beta Assessoria Contábil",
    legalName: "Beta Assessoria Contábil Eireli",
    document: "45678912000155",
    kind: "contabil",
    status: "ativo",
    statusChangedAt: daysAgo(25),
    statusChangedBy: adminId,
    submodules: ["escritorio", "carteira"],
    salesRepId: rep?.id,
    email: "contato@betacontabil.example",
    createdAt: daysAgo(30),
    createdBy: adminId,
    updatedBy: adminId,
  });

  for (const p of PEOPLE) {
    const invitedOnly = MEMBERSHIPS.filter((m) => m.person === p.id).every((m) => m.status === "convidado");
    store.add(COLLECTIONS.partnerUsers, p.id, {
      name: p.name,
      email: p.email,
      active: true,
      ...("lastOfficeId" in p ? { lastOfficeId: p.lastOfficeId } : {}),
      ...(invitedOnly ? {} : { lastLoginAt: daysAgo(1, 8, 30) }),
      createdAt: daysAgo(40),
      createdBy: adminId,
    });
  }

  for (const m of MEMBERSHIPS) {
    const officeId = SEED_PARTNER_OFFICES[m.office];
    const invitedByPartner = m.office === "alfa" && m.person !== "pu_demo_ana";
    store.add(COLLECTIONS.partnerMemberships, membershipId(officeId, m.person), {
      officeId,
      partnerUserId: m.person,
      role: m.role,
      status: m.status,
      invitedAt: daysAgo(m.since),
      invitedBy: invitedByPartner ? "pu_demo_ana" : adminId,
      invitedByKind: invitedByPartner ? "parceiro" : "interno",
      ...(m.status === "ativo" ? { activatedAt: daysAgo(m.since - 1) } : {}),
      createdAt: daysAgo(m.since),
    });
  }

  // Carteiras: clientes ativos do seed, com categorias autorizadas pela Intercert (evidência descrita).
  const clients = ctx.clients.filter((c) => c.doc.status === "ativo").map((c) => c.doc);
  const grants = (categories: PartnerLinkCategory[], days: number) =>
    categories.map((category) => ({ category, authorizedBy: "Intercert (autorização do cliente por e-mail)", authorizedByKind: "intercert" as const, authorizedAt: daysAgo(days) }));
  const links: { office: keyof typeof SEED_PARTNER_OFFICES; client: (typeof clients)[number] | undefined; status: "ativo" | "suspenso" | "encerrado"; categories: PartnerLinkCategory[]; days: number }[] = [
    { office: "alfa", client: clients[0], status: "ativo", categories: ["cadastro", "licencas", "fiscal"], days: 35 },
    { office: "alfa", client: clients[1], status: "ativo", categories: ["cadastro", "licencas"], days: 30 },
    { office: "alfa", client: clients[2], status: "ativo", categories: ["cadastro"], days: 15 },
    { office: "alfa", client: clients[3], status: "suspenso", categories: ["cadastro", "licencas"], days: 20 },
    { office: "beta", client: clients[4], status: "ativo", categories: ["cadastro", "licencas", "certificados"], days: 20 },
    { office: "beta", client: clients[5], status: "encerrado", categories: ["cadastro"], days: 22 },
  ];
  for (const l of links) {
    if (!l.client) continue;
    const officeId = SEED_PARTNER_OFFICES[l.office];
    store.add(COLLECTIONS.partnerClientLinks, clientLinkId(officeId, l.client.id), {
      officeId,
      clientId: l.client.id,
      status: l.status,
      origin: "cadastro_intercert",
      grants: grants(l.categories, l.days),
      startedAt: daysAgo(l.days),
      ...(l.status === "encerrado" ? { endedAt: daysAgo(3), endedBy: adminId, endReason: "Cliente trocou de contador" } : {}),
      createdAt: daysAgo(l.days),
      createdBy: adminId,
    });
  }
}
