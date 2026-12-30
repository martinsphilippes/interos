/**
 * ConnectInter (seção 8.9): as recusas do WhatsApp em português, para quem atende no escritório. Puro.
 *
 * O que cada uma quer dizer para um envio em lote (parar, esperar ou pular) é a mesma regra dos boletos da Intercert:
 * `refusalKind`, em src/domain/boleto-send.ts.
 */

const MANAGER = "no Gerenciador do WhatsApp";
const RECONNECT = "O responsável precisa ligar o número de novo, em Ajustes.";
const SLOW = "Muitas mensagens em pouco tempo. Tente de novo em alguns minutos.";
const DOWN = "O WhatsApp está fora do ar. Tente de novo em alguns minutos.";

const TEXTS: Record<number, string> = {
  0: `O acesso ao número venceu. ${RECONNECT}`,
  2: DOWN,
  3: `O acesso ao número foi retirado. ${RECONNECT}`,
  4: SLOW,
  10: `O acesso ao número foi retirado. ${RECONNECT}`,
  190: `O acesso ao número venceu. ${RECONNECT}`,
  200: `O acesso ao número foi retirado. ${RECONNECT}`,
  368: `A Meta bloqueou a conta do escritório por um tempo. Veja o motivo ${MANAGER}.`,
  80007: SLOW,
  130429: SLOW,
  130472: "O WhatsApp não entrega este tipo de mensagem a esta pessoa. Mande pelo celular.",
  131000: "O WhatsApp teve um problema com esta mensagem. Tente de novo em alguns minutos.",
  131005: `O acesso ao número foi retirado. ${RECONNECT}`,
  131009: "O WhatsApp não aceitou um dado da mensagem.",
  131016: DOWN,
  131021: "Este é o próprio número do escritório.",
  131026: "Este número não recebe WhatsApp, ou bloqueou o escritório.",
  131031: `A Meta bloqueou a conta do escritório. Veja o motivo ${MANAGER}.`,
  131037: `O nome do número ainda não foi aprovado pela Meta. Veja ${MANAGER}.`,
  131042: `Falta acertar a forma de pagamento da conta ${MANAGER}.`,
  131045: `O número precisa ser registrado outra vez. ${RECONNECT}`,
  131047: "Passaram 24 horas desde a última mensagem do cliente. Mande um modelo.",
  131048: "O WhatsApp limitou os envios deste número, por bloqueios ou denúncias. Espere um dia antes de mandar mais.",
  131049: "O WhatsApp segurou esta: a pessoa já recebeu muitas mensagens de empresas. Tente em outro dia.",
  131050: "A pessoa pediu ao WhatsApp para não receber divulgação do escritório.",
  131051: "O WhatsApp não aceita este tipo de mensagem.",
  131052: "O WhatsApp não conseguiu ler o arquivo. Mande de novo.",
  131053: "O WhatsApp não aceitou o arquivo: tipo ou tamanho.",
  131056: "Muitas mensagens para a mesma pessoa em pouco tempo. Tente de novo em alguns minutos.",
  131057: "A conta está em manutenção no WhatsApp. Tente mais tarde.",
  131062: "Esta pessoa usa nome de usuário e não recebe este tipo de mensagem.",
  131064: "O WhatsApp limitou os envios da conta por um tempo, porque algum modelo de aviso parecia divulgação. Ele libera sozinho.",
  132000: "O modelo mudou na Meta. Atualize a lista em Modelos e tente de novo.",
  132001: "A Meta não achou este modelo. Se ele foi aprovado agora, tente de novo em 20 minutos. Senão, atualize a lista em Modelos.",
  132005: "O texto ficou longo demais com estes dados. Encurte e tente de novo.",
  132007: "A Meta recusou o texto do modelo.",
  132012: "O WhatsApp não aceitou um dado do modelo.",
  132015: "A Meta pausou este modelo, porque muita gente reclamou dele. Use outro.",
  132016: "A Meta desligou este modelo de vez, porque muita gente reclamou dele. Crie outro.",
  133010: `O número precisa ser registrado outra vez. ${RECONNECT}`,
};

export const NO_ANSWER = "O WhatsApp não respondeu. Tente de novo em alguns minutos.";

/** Recusas só de quem está ligando um número. */
const CONNECTING: Record<number, string> = {
  133005: "O código não confere. É o da confirmação em duas etapas deste número.",
  133006: "O número ainda precisa ser verificado na Meta. Clique em Ligar um número e confirme o código que chega por SMS.",
  133008: "Muitas tentativas com o código errado. Tente de novo mais tarde.",
  133009: "Muitas tentativas seguidas. Espere alguns minutos e tente de novo.",
  133015: "O número acabou de ser desligado de outro lugar. Espere alguns minutos e tente de novo.",
  133016: "O número foi ligado e desligado muitas vezes. A Meta só libera daqui a três dias.",
};
/** O número já tem confirmação em duas etapas, com um código que só o escritório sabe. */
export const WRONG_PIN = 133005;

export function connectText(code: number | undefined, detail?: string): string {
  const known = code === undefined ? undefined : CONNECTING[code];
  return known ?? `A Meta não deixou ligar o número${detail ? `: ${detail.replace(/\.$/, "")}` : ""}${code ? ` (código ${code})` : ""}. Tente de novo e, se continuar, avise a Intercert.`;
}

/** O que a Meta aponta de errado no número ou na conta, ao perguntar pela saúde. */
export function healthText(code: number | undefined, text?: string): string {
  const known = code === undefined ? undefined : TEXTS[code];
  return known ?? `A Meta aponta um problema${text ? `: ${text.replace(/\.$/, "")}` : ""}${code ? ` (código ${code})` : ""}. Veja ${MANAGER}.`;
}

/** O que dizer. Sem explicação conhecida, vai o que a Meta escreveu, com o código: é por ele que se procura. */
export function refusalText(code: number | undefined, detail?: string): string {
  const known = code === undefined ? undefined : TEXTS[code];
  if (known) return known;
  return `O WhatsApp recusou a mensagem${detail ? `: ${detail.replace(/\.$/, "")}` : ""}${code ? ` (código ${code})` : ""}.`;
}
