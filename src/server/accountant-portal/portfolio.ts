/**
 * Portal do Contador — Carteira, fase consulta (docs/portal-contador/03-especificacao.md, 7.1). Lê pela camada
 * escopada e devolve SÓ a projeção que a tela pode mostrar:
 * - identificação mínima (nome fantasia, CPF/CNPJ e categorias) para todo vínculo ativo;
 * - razão social, endereço, telefone, e-mail, site e contato principal só com a categoria cadastro;
 * - nunca: valores, saúde, responsáveis internos, notas, etiquetas, origem, campanha, jornada, preferências.
 */
import type { Client, Contact } from "@/domain/types";
import type { PartnerClientLink, PartnerLinkCategory, PartnerLinkGrant } from "@/domain/partners/types";
import { activeLinkWithClient, activeLinksWithClients, linkAllows, primaryContactOf, type PortalScope } from "./scope";

/** Cliente como a lista da carteira o mostra. */
export interface PortfolioRow {
  id: string;
  tradeName: string;
  document?: string;
  categories: PartnerLinkCategory[];
  since: string;
  /** Só com a categoria cadastro. */
  city?: string;
  state?: string;
}

/** Autorização como a ficha a mostra. */
export interface PortfolioGrant {
  category: PartnerLinkCategory;
  authorizedBy: string;
  authorizedAt: string;
}

export interface PortfolioDetail extends PortfolioRow {
  grants: PortfolioGrant[];
  /** Presente só com a categoria cadastro. */
  registration?: {
    legalName?: string;
    phone?: string;
    whatsapp?: string;
    email?: string;
    website?: string;
    address?: { street?: string; number?: string; complement?: string; district?: string; city?: string; state?: string; zip?: string };
    primaryContact?: { name: string; role?: string; email?: string; phone?: string };
  };
}

const grantsOf = (link: Pick<PartnerClientLink, "grants">): PartnerLinkGrant[] => link.grants ?? [];

/** Projeção da lista (pura): identificação sempre; cidade e UF só com cadastro. */
export function toPortfolioRow(link: Pick<PartnerClientLink, "status" | "grants" | "startedAt">, client: Pick<Client, "id" | "tradeName" | "document" | "address">): PortfolioRow {
  const registration = linkAllows(link, "cadastro");
  return {
    id: client.id,
    tradeName: client.tradeName,
    document: client.document,
    categories: grantsOf(link).map((g) => g.category),
    since: link.startedAt,
    ...(registration ? { city: client.address?.city, state: client.address?.state } : {}),
  };
}

/** Projeção da ficha (pura): o cadastro só com a categoria; o contato principal vem de quem chama (já conferido). */
export function toPortfolioDetail(
  link: Pick<PartnerClientLink, "status" | "grants" | "startedAt">,
  client: Pick<Client, "id" | "tradeName" | "document" | "address" | "legalName" | "phone" | "whatsapp" | "email" | "website">,
  contact: Pick<Contact, "name" | "role" | "email" | "phone"> | null,
): PortfolioDetail {
  const row = toPortfolioRow(link, client);
  const grants = grantsOf(link).map((g) => ({ category: g.category, authorizedBy: g.authorizedBy, authorizedAt: g.authorizedAt }));
  if (!linkAllows(link, "cadastro")) return { ...row, grants };
  const a = client.address ?? {};
  return {
    ...row,
    grants,
    registration: {
      legalName: client.legalName,
      phone: client.phone,
      whatsapp: client.whatsapp,
      email: client.email,
      website: client.website,
      address: { street: a.street, number: a.number, complement: a.complement, district: a.district, city: a.city, state: a.state, zip: a.zip },
      primaryContact: contact ? { name: contact.name, role: contact.role, email: contact.email, phone: contact.phone } : undefined,
    },
  };
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export interface PortfolioFilter {
  q?: string;
  category?: PartnerLinkCategory;
}

/** Busca por nome ou documento e filtro por categoria (puros). */
export function filterPortfolio(rows: readonly PortfolioRow[], filter: PortfolioFilter): PortfolioRow[] {
  const q = filter.q ? normalize(filter.q.trim()) : "";
  const digits = (filter.q ?? "").replace(/\D/g, "");
  return rows.filter((r) => {
    if (filter.category && !r.categories.includes(filter.category)) return false;
    if (!q) return true;
    return normalize(r.tradeName).includes(q) || (digits.length >= 3 && (r.document ?? "").includes(digits));
  });
}

export async function listPortfolio(scope: PortalScope): Promise<PortfolioRow[]> {
  const records = await activeLinksWithClients(scope);
  return records.map(({ link, client }) => toPortfolioRow(link, client)).sort((a, b) => a.tradeName.localeCompare(b.tradeName, "pt-BR"));
}

export async function getPortfolioClient(scope: PortalScope, clientId: string): Promise<PortfolioDetail | null> {
  const record = await activeLinkWithClient(scope, clientId);
  if (!record) return null;
  const contact = linkAllows(record.link, "cadastro") ? await primaryContactOf(scope, clientId) : null;
  return toPortfolioDetail(record.link, record.client, contact);
}
