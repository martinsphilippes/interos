import "server-only";
/**
 * Sugestões de dados do cliente (servidor): junta cadastro, contatos, signatários do contrato e o que foi digitado na
 * criação da empresa no ERP (src/domain/client-suggestions.ts decide). Consulta pública de CNPJ e CEP (BrasilAPI) sob
 * demanda. E, ao criar a empresa no ERP, guarda no cliente o que foi informado lá (contato do administrador, e-mail,
 * telefone e endereço que faltavam) — para ninguém digitar de novo no contrato.
 */
import { list, update } from "@/server/db";
import { emitEvent } from "@/server/events";
import { addressComplete, buildClientSuggestions, parseBrasilApiCnpj, toAddress, type ClientDataSuggestions, type CnpjLookup, type SuggestionSources } from "@/domain/client-suggestions";
import { COLLECTIONS, type Address, type Client, type Contact, type Contract, type UserRef } from "@/domain/types";
import type { ErpChangeRequest } from "@/domain/erp/types";
import { createContact } from "./contacts";

type ErpBody = NonNullable<SuggestionSources["erp"]>;

/** Corpo da criação mais recente da empresa no ERP para o cliente (qualquer ambiente). */
async function erpProvisioningBody(clientId: string): Promise<ErpBody | null> {
  const all = await list<ErpChangeRequest>(COLLECTIONS.erpChangeRequests, { where: [["clientId", "==", clientId], ["kind", "==", "provisionamento"]] });
  const latest = all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
  return (latest?.requestBody as ErpBody | undefined) ?? null;
}

export async function getClientDataSuggestions(client: Client, contract?: Pick<Contract, "signers"> | null): Promise<ClientDataSuggestions> {
  const [contacts, erp] = await Promise.all([list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", client.id]] }), erpProvisioningBody(client.id)]);
  return buildClientSuggestions({
    client,
    contacts,
    signers: (contract?.signers ?? []).filter((s) => s.party !== "contratada").map((s) => ({ name: s.name, email: s.email })),
    erp,
  });
}

const BRASIL_API = "https://brasilapi.com.br/api";

/** Consulta pública do CNPJ (Receita, via BrasilAPI). Erro de rede/limite vira mensagem amigável. */
export async function lookupCnpj(cnpj: string): Promise<CnpjLookup> {
  const d = cnpj.replace(/\D/g, "");
  if (d.length !== 14) throw new Error("O cliente não tem CNPJ válido para consultar");
  let res: Response;
  try {
    res = await fetch(`${BRASIL_API}/cnpj/v1/${d}`, { signal: AbortSignal.timeout(8_000), headers: { accept: "application/json" }, cache: "no-store" });
  } catch {
    throw new Error("A consulta do CNPJ não respondeu agora. Tente de novo em instantes ou preencha à mão.");
  }
  if (res.status === 404) throw new Error("CNPJ não encontrado na Receita");
  if (res.status === 429) throw new Error("Muitas consultas de CNPJ agora (limite do serviço público). Tente de novo em 1 minuto ou preencha à mão.");
  if (!res.ok) throw new Error(`A consulta do CNPJ falhou (${res.status}). Tente de novo ou preencha à mão.`);
  return parseBrasilApiCnpj(await res.json());
}

/** Endereço pelo CEP (BrasilAPI v2). */
export async function lookupCep(cep: string): Promise<Address> {
  const d = cep.replace(/\D/g, "");
  if (d.length !== 8) throw new Error("CEP deve ter 8 dígitos");
  let res: Response;
  try {
    res = await fetch(`${BRASIL_API}/cep/v2/${d}`, { signal: AbortSignal.timeout(8_000), headers: { accept: "application/json" }, cache: "no-store" });
  } catch {
    throw new Error("A consulta do CEP não respondeu agora. Preencha à mão.");
  }
  if (res.status === 404) throw new Error("CEP não encontrado");
  if (res.status === 429) throw new Error("Muitas consultas de CEP agora. Tente de novo em 1 minuto ou preencha à mão.");
  if (!res.ok) throw new Error(`A consulta do CEP falhou (${res.status})`);
  const j = (await res.json()) as Record<string, string | undefined>;
  return toAddress({ logradouro: j.street, bairro: j.neighborhood, municipio: j.city, uf: j.state, cep: j.cep ?? d }) ?? { zip: d };
}

/**
 * Criação da empresa no ERP concluída: o que foi digitado lá entra no cliente, sem sobrescrever nada — e-mail,
 * telefone e endereço só se faltarem; o administrador vira contato se ainda não houver contato com esse e-mail.
 * Melhor esforço: falha aqui não desfaz a criação no ERP (fica no log).
 */
export async function syncErpProvisioningToClient(client: Client, body: ErpBody, actor: UserRef): Promise<{ filled: string[]; contactCreated: boolean }> {
  const filled: string[] = [];
  const patch: Partial<Client> = {};
  const emp = body.empresa ?? null;
  const admin = body.administrador ?? null;
  const email = emp?.email?.trim().toLowerCase();
  if (!client.email && email) {
    patch.email = email;
    filled.push("e-mail");
  }
  const phone = emp?.telefone?.replace(/\D/g, "");
  if (!client.phone && phone) {
    patch.phone = phone;
    filled.push("telefone");
  }
  const erpAddress = toAddress(emp?.endereco);
  if (erpAddress && !addressComplete(client.address)) {
    const merged: Address = { ...erpAddress, ...Object.fromEntries(Object.entries(client.address ?? {}).filter(([, v]) => v !== undefined && v !== "")) };
    patch.address = merged;
    filled.push("endereço");
  }
  if (filled.length) {
    await update<Client>(COLLECTIONS.clients, client.id, patch);
    await emitEvent({
      type: "client.updated",
      actor,
      clientId: client.id,
      entity: { type: "client", id: client.id },
      title: `Cadastro completado com os dados da criação da empresa no ERP`,
      description: `Preenchido: ${filled.join(", ")}`,
      payload: { source: "erp_provisionamento", changes: Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, { from: null, to: v }])) },
    });
  }
  let contactCreated = false;
  const adminEmail = admin?.email?.trim().toLowerCase();
  const adminName = admin?.nome?.trim();
  if (adminName && adminEmail) {
    const contacts = await list<Contact>(COLLECTIONS.contacts, { where: [["clientId", "==", client.id]] });
    if (!contacts.some((c) => c.email?.toLowerCase() === adminEmail)) {
      await createContact({ clientId: client.id, name: adminName, email: adminEmail, phone: admin?.telefone?.replace(/\D/g, "") || undefined, role: "Administrador do ERP", isPrimary: contacts.length === 0 }, actor);
      contactCreated = true;
    }
  }
  return { filled, contactCreated };
}
