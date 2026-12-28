/**
 * Sugestões de dados do cliente (puro): o que o INTEROS já sabe e não deve pedir de novo. Usado no contrato
 * («Cliente e faturamento» e «cadastrar contato que assina»). Cada sugestão diz de onde veio, para a pessoa conferir
 * antes de confirmar — nada é gravado sem o clique em salvar.
 *
 * Fontes, na ordem de confiança:
 * - cadastro do cliente e contatos já cadastrados;
 * - quem já assina o contrato pelo cliente;
 * - o que foi digitado ao criar a empresa no ERP Intercert (empresa e administrador);
 * - a consulta pública do CNPJ na Receita (BrasilAPI), sob demanda.
 */
import type { Address } from "./types";

export interface SuggestedValue<T> {
  value: T;
  /** De onde veio ("contato Philippe", "criação da empresa no ERP", "Receita Federal (CNPJ)"). */
  source: string;
}

export interface ClientDataSuggestions {
  billingEmail?: SuggestedValue<string>;
  address?: SuggestedValue<Address>;
  /** Contato para cadastrar (só quando o cliente ainda não tem contatos). */
  contact?: SuggestedValue<{ name: string; email?: string; phone?: string; role?: string }>;
}

export interface SuggestionSources {
  client: { email?: string; phone?: string; whatsapp?: string; address?: Address };
  contacts: { name: string; email?: string; phone?: string; whatsapp?: string; role?: string; isPrimary?: boolean }[];
  /** Signatários do contrato do lado do cliente. */
  signers: { name: string; email: string }[];
  /** Corpo enviado na criação da empresa no ERP (empresa + administrador), quando houver. */
  erp?: {
    empresa?: { email?: string | null; telefone?: string | null; endereco?: ErpAddress | null } | null;
    administrador?: { nome?: string | null; email?: string | null; telefone?: string | null } | null;
  } | null;
}

export interface ErpAddress {
  cep?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  complemento?: string | null;
  bairro?: string | null;
  municipio?: string | null;
  uf?: string | null;
}

const clean = (v: string | null | undefined) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const emailOk = (v: string | null | undefined) => {
  const e = clean(v)?.toLowerCase();
  return e && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : undefined;
};
const digits = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");

/** Endereço do formato do ERP/Receita para o do INTEROS (sem campos vazios). */
export function toAddress(a: ErpAddress | null | undefined): Address | undefined {
  if (!a) return undefined;
  const out: Address = {};
  const set = (k: keyof Address, v: string | null | undefined) => {
    const c = clean(v);
    if (c) (out as Record<string, string>)[k] = c;
  };
  set("street", a.logradouro);
  set("number", a.numero);
  set("complement", a.complemento);
  set("district", a.bairro);
  set("city", a.municipio);
  set("state", clean(a.uf)?.toUpperCase());
  const zip = digits(a.cep);
  if (zip.length === 8) out.zip = zip;
  return Object.keys(out).length ? out : undefined;
}

/** Tem os campos que o faturamento pede (logradouro, cidade, UF e CEP)? */
export function addressComplete(a: Address | undefined): boolean {
  return Boolean(a?.street && a.city && a.state && a.zip);
}

export function buildClientSuggestions(src: SuggestionSources): ClientDataSuggestions {
  const out: ClientDataSuggestions = {};
  const erpCompany = src.erp?.empresa ?? null;
  const erpAdmin = src.erp?.administrador ?? null;
  const primary = src.contacts.find((c) => c.isPrimary) ?? src.contacts[0];

  // E-mail de faturamento: o do cadastro já vale (não é sugestão); senão, o primeiro e-mail conhecido.
  if (!emailOk(src.client.email)) {
    const candidates: [string | undefined, string][] = [
      [emailOk(erpCompany?.email), "e-mail da empresa informado na criação no ERP"],
      [emailOk(primary?.email), primary ? `contato ${primary.name}` : ""],
      ...src.signers.map((s): [string | undefined, string] => [emailOk(s.email), `signatário ${s.name}`]),
      [emailOk(erpAdmin?.email), `administrador do ERP${clean(erpAdmin?.nome) ? ` (${clean(erpAdmin?.nome)})` : ""}`],
    ];
    const hit = candidates.find(([v]) => v);
    if (hit?.[0]) out.billingEmail = { value: hit[0], source: hit[1] };
  }

  // Endereço: só quando o cadastro não está completo; completa o que falta com o do ERP.
  if (!addressComplete(src.client.address)) {
    const erp = toAddress(erpCompany?.endereco);
    if (erp) out.address = { value: erp, source: "endereço informado na criação da empresa no ERP" };
  }

  // Contato: só quando ainda não há nenhum (o formulário de signatário abre vazio hoje).
  if (src.contacts.length === 0) {
    const name = clean(erpAdmin?.nome);
    const email = emailOk(erpAdmin?.email) ?? emailOk(src.client.email) ?? emailOk(erpCompany?.email);
    const phone = clean(erpAdmin?.telefone) ?? clean(src.client.whatsapp) ?? clean(src.client.phone) ?? clean(erpCompany?.telefone);
    if (name || email) out.contact = { value: { name: name ?? "", email, phone }, source: name ? "administrador informado na criação da empresa no ERP" : "e-mail do cadastro do cliente" };
  }
  return out;
}

/** Resposta da BrasilAPI (CNPJ) no formato de sugestão: endereço, e-mail, telefone e sócios (para quem assina). */
export interface CnpjLookup {
  address?: Address;
  email?: string;
  phone?: string;
  partners: string[];
  situation?: string;
}

export function parseBrasilApiCnpj(raw: unknown): CnpjLookup {
  const r = (raw ?? {}) as Record<string, unknown>;
  const s = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : typeof r[k] === "number" ? String(r[k]) : undefined);
  const street = [clean(s("descricao_tipo_de_logradouro")), clean(s("logradouro"))].filter(Boolean).join(" ") || undefined;
  const address = toAddress({ logradouro: street, numero: s("numero"), complemento: s("complemento"), bairro: s("bairro"), municipio: s("municipio"), uf: s("uf"), cep: s("cep") });
  const partners = Array.isArray(r.qsa) ? (r.qsa as Record<string, unknown>[]).map((p) => clean(typeof p.nome_socio === "string" ? p.nome_socio : undefined)).filter((n): n is string => Boolean(n)) : [];
  const phone = digits(s("ddd_telefone_1"));
  return { address, email: emailOk(s("email")), phone: phone.length >= 10 ? phone : undefined, partners, situation: clean(s("descricao_situacao_cadastral")) };
}
