/**
 * Links de contato (tel: e wa.me). Módulo puro: usado por Server Components (cabeçalho da ficha)
 * e por Client Components (diálogo de contato, card de contatos).
 */

/** Número em dígitos com DDI 55 (para tel:, wa.me e a API do WhatsApp). Com "+" na frente, o DDI já está no número. */
export function toInternationalDigits(phone: string | undefined): string {
  const d = (phone ?? "").replace(/\D/g, "");
  if (!d) return "";
  if (phone?.trim().startsWith("+")) return d;
  return d.length <= 11 ? `55${d}` : d;
}

export function whatsappHref(phone: string | undefined): string | null {
  const d = toInternationalDigits(phone);
  return d ? `https://wa.me/${d}` : null;
}

export function telHref(phone: string | undefined): string | null {
  const d = toInternationalDigits(phone);
  return d ? `tel:+${d}` : null;
}

/** mailto: com destinatários, assunto e corpo (envio manual quando o e-mail não está conectado). */
export function mailtoHref(to: string[], subject: string, body: string): string {
  return `mailto:${to.map(encodeURIComponent).join(",")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
