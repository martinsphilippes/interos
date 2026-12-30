/**
 * O WhatsApp da Meta está enviando? (puro). Token e número preenchidos não bastam: o token vence, a conta é bloqueada, o
 * cartão falta. O motivo fica guardado na conexão (`ChannelConnection.problem`), e todo botão que depende da Meta fica
 * inativo até ela voltar. Ele chega por dois caminhos: a recusa de um envio e a leitura do número, a cada 5 minutos.
 */
import type { WhatsappProblem } from "./types";
import { accountOfPhone, hasPhone, isCallsOnly, isPayment, type AccountPhones, type MetaReply, type PhoneReply, type TokenReply } from "./whatsapp-diagnostics";

export type WhatsappProblemKind = WhatsappProblem["kind"];
export type FoundProblem = Omit<WhatsappProblem, "at">;
/** O que segura o envio: um problema na Meta ou a pausa feita na tela. */
export type WhatsappStopKind = WhatsappProblemKind | "pausado";

/** O que houve e o que fazer. `here`: o que fazer para quem já está na tela Canais e filas › WhatsApp. */
const TEXTS: Record<WhatsappStopKind, { why: string; fix: string; here?: string }> = {
  pausado: { why: "O WhatsApp está pausado.", fix: "Retome em Canais e filas › WhatsApp.", here: "Toque em «Retomar canal»." },
  token: { why: "O token de acesso do WhatsApp venceu ou não vale mais.", fix: "Troque em Canais e filas › WhatsApp.", here: "Cole outro em Access Token e salve." },
  permissao: { why: "O token do WhatsApp não tem permissão para enviar por este número.", fix: "Troque em Canais e filas › WhatsApp.", here: "Gere outro com as permissões do passo a passo desta página e cole em Access Token." },
  bloqueio: { why: "A Meta bloqueou o envio deste número de WhatsApp.", fix: "Veja o motivo no Gerenciador do WhatsApp." },
  registro: { why: "O número do WhatsApp não está registrado na Meta.", fix: "Refaça o registro com o PIN de duas etapas." },
  nome: { why: "A Meta ainda não aprovou o nome deste número de WhatsApp.", fix: "Acompanhe no Gerenciador do WhatsApp." },
  numero: { why: "A Meta não encontra o número do WhatsApp.", fix: "Confira o Phone Number ID em Canais e filas › WhatsApp.", here: "Confira o Phone Number ID." },
  conta: {
    why: "O número que envia está em outra conta do WhatsApp.",
    fix: "Em Canais e filas › WhatsApp, toque em «Testar conexão» e depois em «Usar a conta certa».",
    here: "Toque em «Testar conexão» e depois em «Usar a conta certa».",
  },
  pagamento: { why: "A conta do WhatsApp está sem cartão válido na Meta.", fix: "Cadastre no Gerenciador do WhatsApp." },
};
export const WHATSAPP_WINDOW_CLOSED = "Este cliente não escreveu nas últimas 24 horas, e sem isso a Meta não entrega texto livre.";

export function whatsappStopText(kind: WhatsappStopKind, { here = false }: { here?: boolean } = {}): string {
  const text = TEXTS[kind];
  return `${text.why} ${(here && text.here) || text.fix}`;
}

/** Com estes, a Meta ainda recebe e responde sobre os modelos: só o envio está parado. */
const ONLY_SENDING_STOPS: readonly WhatsappStopKind[] = ["pausado", "pagamento", "registro", "nome"];
export const stopsTemplateReview = (kind: WhatsappStopKind | undefined): boolean => kind !== undefined && !ONLY_SENDING_STOPS.includes(kind);

/** Códigos que falam do canal inteiro. Os outros são da mensagem, do cliente ou passam sozinhos. */
const KIND_OF_CODE: Record<number, WhatsappProblemKind> = {
  0: "token",
  190: "token",
  3: "permissao",
  10: "permissao",
  131005: "permissao",
  368: "bloqueio",
  131031: "bloqueio",
  131045: "registro",
  133000: "registro",
  133006: "registro",
  133010: "registro",
  131037: "nome",
  33: "numero",
  131042: "pagamento",
  141006: "pagamento",
};

function kindOfCode(code: number | undefined): WhatsappProblemKind | undefined {
  if (code === undefined) return undefined;
  return KIND_OF_CODE[code] ?? (code >= 200 && code < 300 ? "permissao" : undefined);
}

/** O que a recusa de um envio diz do canal. */
export function problemOfRefusal(code: number | undefined, template: boolean): FoundProblem | undefined {
  const kind = kindOfCode(code);
  // Sem cartão, a Meta segura o que a empresa manda primeiro. Se recusou até a resposta, parou tudo.
  return kind && { kind, ...(kind === "pagamento" && template ? { templatesOnly: true } : {}) };
}

export interface SendingReading {
  phone: MetaReply<PhoneReply>;
  /** Números da conta preenchida: só faz falta quando a Meta diz que o número é de outra. */
  account?: MetaReply<AccountPhones>;
  token?: MetaReply<TokenReply>;
  phoneNumberId: string;
  businessAccountId?: string;
}

/** Os problemas que a leitura do número mostra, o mais grave primeiro. undefined = a Meta não respondeu: fica como estava. */
export function problemsOfReading({ phone, account, token, phoneNumberId, businessAccountId }: SendingReading): FoundProblem[] | undefined {
  if (!phone.ok || !phone.data) {
    const kind = phone.error?.code === 100 ? "numero" : kindOfCode(phone.error?.code);
    return kind && [{ kind }];
  }
  const out: FoundProblem[] = [];
  const scopes = token?.data?.data?.scopes;
  if (scopes && !scopes.includes("whatsapp_business_messaging")) out.push({ kind: "permissao" });
  const parts = phone.data.health_status?.entities ?? [];
  if (parts.some((e) => e.can_send_message === "BLOCKED" && (!e.errors?.length || e.errors.some((x) => !isPayment(x) && !isCallsOnly(x))))) out.push({ kind: "bloqueio" });
  const owner = accountOfPhone(phone.data);
  let unsure = false;
  if (owner && businessAccountId && owner !== businessAccountId) {
    // A lista da conta tem a palavra final sobre de quem é o número. Conta que o token não alcança também não serve.
    const elsewhere = account?.ok ? !hasPhone(account.data, phoneNumberId) : account?.error?.code === 100 || kindOfCode(account?.error?.code) === "permissao";
    if (elsewhere) out.push({ kind: "conta", templatesOnly: true });
    else unsure = !account?.ok;
  }
  if (parts.some((e) => e.errors?.some(isPayment))) out.push({ kind: "pagamento", templatesOnly: true });
  return unsure && out.length === 0 ? undefined : out;
}

/** Só o envio mostra se estes foram resolvidos: a leitura que vem limpa não os tira, a não ser que alguém tenha pedido. */
const ONLY_SENDING_TELLS: readonly WhatsappProblemKind[] = ["permissao", "registro", "nome"];

/** O que fica valendo depois da leitura. `asked`: foi uma pessoa que mandou conferir. */
export function afterReading(current: FoundProblem | undefined, found: FoundProblem[] | undefined, asked: boolean): FoundProblem | undefined {
  if (!found) return current;
  // O que parou tudo não vira «só o modelo parou» enquanto a leitura não o desmentir.
  const still = current && !current.templatesOnly && (found.some((f) => f.kind === current.kind) || (!asked && ONLY_SENDING_TELLS.includes(current.kind)));
  return still && found.every((f) => f.templatesOnly) ? current : found[0];
}

/** O que fica valendo depois da recusa de um envio. */
export function afterRefusal(current: FoundProblem | undefined, found: FoundProblem): FoundProblem {
  return current && !current.templatesOnly && found.templatesOnly ? current : found;
}
