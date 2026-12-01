/**
 * Portal do Contador — regras puras do vínculo escritório ↔ cliente (regra 3 e decisão D3) e da correção de cadastro.
 */
import type { Client } from "../types";
import {
  CORRECTABLE_FIELDS,
  requiresClientConsent,
  type PartnerAddress,
  type PartnerClientLink,
  type PartnerCorrectionData,
  type PartnerLinkCategory,
} from "./types";

/**
 * O vínculo vale para a categoria: ativo e com a categoria autorizada. Fiscal, financeiro e folha só contam com a
 * autorização do próprio cliente (D3): concessão registrada pela Intercert para elas não vale.
 */
export function linkAllows(link: Pick<PartnerClientLink, "status" | "grants">, category: PartnerLinkCategory): boolean {
  if (link.status !== "ativo") return false;
  return (link.grants ?? []).some((g) => g.category === category && (!requiresClientConsent(category) || g.authorizedByKind === "cliente"));
}

const ADDRESS_KEYS = ["street", "number", "complement", "district", "city", "state", "zip"] as const;

const clean = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);

/**
 * Correção a gravar: só os campos pedidos que diferem do cadastro atual (endereço campo a campo). Vazio = nada muda.
 */
export function correctionDiff(current: Pick<Client, "tradeName" | "legalName" | "phone" | "whatsapp" | "email" | "website" | "address">, requested: PartnerCorrectionData): PartnerCorrectionData {
  const out: PartnerCorrectionData = {};
  for (const field of CORRECTABLE_FIELDS) {
    if (field === "address") continue;
    const next = clean(requested[field]);
    if (next !== undefined && next !== (clean(current[field]) ?? undefined)) out[field] = next;
  }
  if (requested.address) {
    const address: PartnerAddress = {};
    for (const key of ADDRESS_KEYS) {
      const next = clean(requested.address[key]);
      if (next !== undefined && next !== clean(current.address?.[key])) address[key] = next;
    }
    if (Object.keys(address).length) out.address = address;
  }
  return out;
}

/** O pedido de correção tem algo a mudar? */
export function hasCorrection(correction: PartnerCorrectionData): boolean {
  return Object.keys(correction).length > 0;
}
