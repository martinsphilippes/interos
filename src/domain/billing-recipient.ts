/**
 * Quem recebe as mensagens de cobrança do cliente. Puro: sem servidor.
 *
 * O contador vinculado ao cliente não recebe cobrança por ele: o valor e o boleto são assunto do cliente. A exceção é
 * a escolha de alguém — o contador como contato do contrato ou como contato principal.
 */
import { mobileDigits } from "./phone";
import type { Client, Contact, Contract } from "./types";

export function isAccountantContact(c: Pick<Contact, "role">): boolean {
  return /contad|cont[aá]b/i.test(c.role ?? "");
}

type Person = Pick<Contact, "id" | "name" | "role" | "phone" | "whatsapp" | "isPrimary">;
export interface RecipientSource<C extends Person = Person> {
  contract: Pick<Contract, "contactId">;
  client: Pick<Client, "tradeName" | "phone" | "whatsapp">;
  contacts: readonly C[];
}

const hasMobile = (c: Person) => Boolean(mobileDigits(c.whatsapp) || mobileDigits(c.phone));

/** Contato responsável do contrato e contato principal (sem um marcado: o primeiro do próprio cliente, com celular antes). */
export function billingContacts<C extends Person>({ contract, contacts }: Pick<RecipientSource<C>, "contract" | "contacts">): { contact?: C; primary?: C } {
  const contact = contract.contactId ? contacts.find((c) => c.id === contract.contactId) : undefined;
  const own = contacts.filter((c) => !isAccountantContact(c));
  const primary = contacts.find((c) => c.isPrimary) ?? own.find(hasMobile) ?? own[0];
  return { contact, primary };
}

/**
 * Celular que recebe o boleto no envio em lote: contato do contrato, contato principal, os outros contatos do cliente
 * e o cadastro dele, o primeiro que tiver celular (o WhatsApp antes do telefone). null: não há celular do cliente.
 */
export function billingMobile<C extends Person>(source: RecipientSource<C>): { to: string; contact?: C; name: string } | null {
  const { contact, primary } = billingContacts(source);
  const own = source.contacts.filter((c) => !isAccountantContact(c));
  for (const c of new Set([contact, primary, ...own])) {
    const to = c ? mobileDigits(c.whatsapp) || mobileDigits(c.phone) : "";
    if (c && to) return { to, contact: c, name: c.name };
  }
  const to = mobileDigits(source.client.whatsapp) || mobileDigits(source.client.phone);
  return to ? { to, name: source.client.tradeName } : null;
}
