/**
 * Erros da Meta (WhatsApp Cloud API) em português, com o que fazer. Os que derrubaram a ligação de um número de verdade
 * (200, 131005, 190) apontam a causa que a mensagem original da Meta não conta — ver docs/integracao-whatsapp.md.
 */
export interface MetaApiError {
  message?: string;
  code?: number;
  error_subcode?: number;
  error_user_title?: string;
  error_user_msg?: string;
  error_data?: { details?: string };
}

const TEXTS: Record<number, string> = {
  10: "Sem permissão: o token não tem acesso a este número ou a esta conta do WhatsApp.",
  100: "A Meta recusou um dado do pedido: confira o ID do número e o ID da conta (WABA) em Canais e filas › WhatsApp.",
  190: "Token de acesso inválido ou vencido: gere outro no usuário do sistema e confira se foi colado inteiro em Canais e filas › WhatsApp.",
  368: "A Meta bloqueou temporariamente a conta por violação das regras: veja o motivo no Gerenciador do WhatsApp.",
  80007: "A conta do WhatsApp atingiu o limite de pedidos da Meta. Tente de novo em alguns minutos.",
  200: "A conta do WhatsApp não autoriza o app a enviar. Costuma ser conta criada por outro provedor (a cobrança é dele): veja «Conta criada por um provedor» em docs/integracao-whatsapp.md.",
  130429: "Muitas mensagens em pouco tempo: a Meta limitou o envio. Tente de novo em alguns minutos.",
  131005: "Acesso negado: o app está publicado sem o acesso avançado a whatsapp_business_messaging. Veja «Dois apps» em docs/integracao-whatsapp.md.",
  130472: "A Meta não entregou: este número faz parte de um teste dela. Envie por outro meio.",
  131030: "O número não está na lista de testes: o app da Meta ainda está em modo de teste.",
  131026: "O número não recebe mensagens (sem WhatsApp, app desatualizado ou bloqueio).",
  131031: "A conta do WhatsApp Business está bloqueada pela Meta: veja o motivo no Gerenciador do WhatsApp.",
  131042: "Problema com a forma de pagamento da conta do WhatsApp Business: confira o cartão no Gerenciador do WhatsApp.",
  131045: "O número não está registrado na Cloud API: refaça o registro com o PIN de verificação em duas etapas.",
  131047: "Fora da janela de 24 h (o cliente não escreveu nas últimas 24 h): só modelo aprovado.",
  131048: "A Meta limitou os envios deste número por excesso de bloqueios ou denúncias.",
  131049: "A Meta não entregou para preservar a qualidade (muitas mensagens de marketing para este número).",
  131052: "A Meta não conseguiu baixar o arquivo enviado pelo cliente: peça para enviar de novo.",
  131053: "A Meta não aceitou o arquivo: o tipo do conteúdo não confere com a extensão ou passa do limite.",
  131056: "Muitas mensagens para o mesmo número em pouco tempo.",
  131057: "A conta do WhatsApp está em manutenção na Meta. Tente de novo mais tarde.",
  132007: "O modelo foi recusado pelas regras de conteúdo da Meta.",
  132012: "O modelo foi enviado com um dado em formato que a Meta não aceita.",
  132000: "O modelo foi enviado com quantidade errada de variáveis: sincronize os modelos.",
  132001: "A Meta não encontrou este modelo na conta do número que envia. Se ele foi aprovado agora, espere uns 20 minutos. Se continuar, use «Testar conexão» em Canais e filas › WhatsApp.",
  132015: "Modelo pausado pela Meta por baixa qualidade.",
  132016: "Modelo desativado pela Meta por baixa qualidade.",
  133010: "O número não está registrado na Cloud API: refaça o registro com o PIN de verificação em duas etapas.",
};

/** O texto em português do código, quando conhecido. */
export function knownWhatsappError(code: number | undefined): string | undefined {
  return code === undefined ? undefined : TEXTS[code];
}

/**
 * Mensagem para o usuário: a explicação conhecida, senão o que a Meta escreveu para pessoas (error_user_msg, mais claro
 * que message), senão o texto técnico. O código vai junto: é por ele que se procura.
 */
export function whatsappErrorText(e: MetaApiError | undefined, status?: number): string {
  const suffix = e?.code !== undefined ? ` (${e.code})` : "";
  const known = knownWhatsappError(e?.code);
  if (known) return `${known}${suffix}`;
  const text = e?.error_user_msg?.trim() || e?.error_data?.details?.trim() || e?.message?.trim();
  if (text) return `${text}${suffix}`;
  return status ? `HTTP ${status}` : `Falha informada pela Meta${suffix}`;
}
