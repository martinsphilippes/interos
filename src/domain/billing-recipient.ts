/**
 * Quem recebe as mensagens de cobrança do cliente. Puro: sem servidor.
 *
 * O contador vinculado ao cliente não recebe cobrança por ele: o valor e o boleto são assunto do cliente. A exceção é
 * a escolha de alguém — o contador como contato do contrato ou como contato principal.
 */
import { landlineDigits, mobileDigits, whatsappDigits } from "./phone";
import type { Client, Contact, Contract } from "./types";

export function isAccountantContact(c: Pick<Contact, "role">): boolean {
  return /contad|cont[aá]b/i.test(c.role ?? "");
}

type Person = Pick<Contact, "id" | "name" | "role" | "phone" | "whatsapp" | "isPrimary">;
export interface RecipientSource<C extends Person = Person> {
  contract: Pick<Contract, "contactId">;
  client: Pick<Client, "tradeName" | "phone" | "whatsapp" | "whatsapp2">;
  contacts: readonly C[];
}

/** Campo «WhatsApp» (celular ou fixo) antes do «Telefone», em que só o celular vale. */
const whatsappOf = (c: Pick<Person, "phone" | "whatsapp">) => whatsappDigits(c.whatsapp) || mobileDigits(c.phone);

/** Contato responsável do contrato e contato principal (sem um marcado: o primeiro do próprio cliente, com WhatsApp antes). */
export function billingContacts<C extends Person>({ contract, contacts }: Pick<RecipientSource<C>, "contract" | "contacts">): { contact?: C; primary?: C } {
  const contact = contract.contactId ? contacts.find((c) => c.id === contract.contactId) : undefined;
  const own = contacts.filter((c) => !isAccountantContact(c));
  const primary = contacts.find((c) => c.isPrimary) ?? own.find(whatsappOf) ?? own[0];
  return { contact, primary };
}

export interface BillingNumber<C extends Person = Person> {
  /** Dígitos com DDI, pronto para o WhatsApp. */
  to: string;
  contact?: C;
  name: string;
  /** Campo «Segundo WhatsApp» do cliente. */
  second?: true;
}

/**
 * Números do cliente que podem receber o boleto, sem repetir. O primeiro é o do envio normal: contato do contrato,
 * contato principal, os outros contatos e o cadastro do cliente, o primeiro que tiver WhatsApp (o campo «WhatsApp»,
 * celular ou fixo, antes do celular no campo «Telefone»). O segundo WhatsApp e os outros celulares vêm depois.
 */
export function billingNumbers<C extends Person>(source: RecipientSource<C>): BillingNumber<C>[] {
  const { client } = source;
  const { contact, primary } = billingContacts(source);
  const people = [...new Set([contact, primary, ...source.contacts.filter((c) => !isAccountantContact(c))])].filter((c) => c !== undefined);
  const found = new Map<string, BillingNumber<C>>();
  const add = (to: string, who: Omit<BillingNumber<C>, "to">) => {
    if (to && !found.has(to)) found.set(to, { to, ...who });
  };
  for (const c of people) add(whatsappOf(c), { contact: c, name: c.name });
  add(whatsappOf(client), { name: client.tradeName });
  add(whatsappDigits(client.whatsapp2), { name: client.tradeName, second: true });
  for (const c of people) add(mobileDigits(c.phone), { contact: c, name: c.name });
  add(mobileDigits(client.phone), { name: client.tradeName });
  return [...found.values()];
}

/** Número que recebe o boleto quando ninguém escolhe outro. null: não há número do cliente para o WhatsApp. */
export function billingMobile<C extends Person>(source: RecipientSource<C>): BillingNumber<C> | null {
  return billingNumbers(source)[0] ?? null;
}

/** O cliente tem telefone fixo no campo «Telefone» (dele ou de um contato que não é o contador)? */
export function hasLandline({ client, contacts }: Pick<RecipientSource, "client" | "contacts">): boolean {
  return [client, ...contacts.filter((c) => !isAccountantContact(c))].some((c) => Boolean(landlineDigits(c.phone)));
}
