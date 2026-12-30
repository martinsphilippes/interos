/**
 * Leitura das respostas da Meta no «Testar conexão» do WhatsApp (puro). Cada item diz o que foi visto e o que fazer.
 * O que a API não conta também é dito: ela não informa se o app tem o acesso avançado nem quem paga a conta — por isso
 * a prova final é sempre mandar uma mensagem de verdade (docs/integracao-whatsapp.md).
 */
import { whatsappErrorText, type MetaApiError } from "./whatsapp-errors";

export type CheckState = "ok" | "atencao" | "erro" | "info";

export interface WhatsappCheck {
  key: string;
  title: string;
  state: CheckState;
  detail: string;
  fix?: string;
  /** O WABA ID certo, quando a Meta diz qual é: a tela troca num toque. */
  rightAccountId?: string;
}

/** Resposta de uma consulta: o corpo, ou o erro da Meta (sem corpo = falha de rede). */
export interface MetaReply<T> {
  ok: boolean;
  data?: T;
  error?: MetaApiError;
  status?: number;
}

export interface PhoneReply {
  id?: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  status?: string;
  platform_type?: string;
  code_verification_status?: string;
  health_status?: { can_send_message?: string; entities?: { entity_type?: string; id?: string; can_send_message?: string; errors?: HealthError[] }[] };
}

interface HealthError {
  error_code?: number;
  error_description?: string;
  possible_solution?: string;
}

/** Números da conta (WABA). */
export interface AccountPhones {
  data?: { id?: string; display_phone_number?: string }[];
}

/** Conta (WABA ID) dona do número: é nela que os modelos precisam ser aprovados. */
export const accountOfPhone = (phone: PhoneReply | undefined): string | undefined => phone?.health_status?.entities?.find((e) => e.entity_type === "WABA")?.id;

/** O número está na lista da conta? Ela tem a palavra final sobre de quem ele é. */
export const hasPhone = (account: AccountPhones | undefined, phoneNumberId: string | undefined): boolean => account?.data?.some((p) => p.id === phoneNumberId) ?? false;

export interface TokenReply {
  data?: { is_valid?: boolean; app_id?: string; application?: string; type?: string; expires_at?: number; scopes?: string[] };
}

export interface DiagnosticsInput {
  env: { token: boolean; phoneNumberId?: string; businessAccountId?: string; appId?: string; appSecret: boolean; verifyToken: boolean };
  token?: MetaReply<TokenReply>;
  phone?: MetaReply<PhoneReply>;
  accountPhones?: MetaReply<AccountPhones>;
  /** Apps assinados na conta: só eles recebem as mensagens. */
  subscribedApps?: MetaReply<{ data?: { whatsapp_business_api_data?: { id?: string; name?: string } }[] }>;
  /** Última mensagem recebida de verdade (ISO). */
  lastInboundAt?: string;
  now: number;
}

const SCOPES = [
  { scope: "whatsapp_business_messaging", use: "enviar mensagens e baixar arquivos" },
  { scope: "whatsapp_business_management", use: "ler e criar os modelos" },
] as const;

function failed(reply: MetaReply<unknown>): string {
  return reply.error ? whatsappErrorText(reply.error, reply.status) : reply.status ? `A Meta respondeu HTTP ${reply.status}.` : "Não foi possível falar com a Meta agora.";
}

function tokenChecks(reply: MetaReply<TokenReply>, now: number): WhatsappCheck[] {
  const t = reply.data?.data;
  const fix = "Gere outro token no usuário do sistema (Configurações do negócio › Usuários do sistema), com validade «Nunca», e cole em Access Token.";
  if (!reply.ok || !t) {
    const invalid = reply.error?.code === 190;
    return [{ key: "token", title: "Token de acesso", state: invalid ? "erro" : "atencao", detail: failed(reply), ...(invalid ? { fix } : {}) }];
  }
  if (!t.is_valid) return [{ key: "token", title: "Token de acesso", state: "erro", detail: "A Meta diz que o token não vale mais.", fix }];
  const app = t.application ? ` do app «${t.application}»` : "";
  const out: WhatsappCheck[] = [];
  if (t.expires_at && t.expires_at > 0) {
    const days = Math.floor((t.expires_at * 1000 - now) / 86_400_000);
    out.push({ key: "token", title: "Token de acesso", state: "atencao", detail: `Token${app} válido, mas vence em ${days < 1 ? "menos de 1 dia" : `${days} dia(s)`}: depois disso nada mais sai.`, fix });
  } else out.push({ key: "token", title: "Token de acesso", state: "ok", detail: `Token permanente${app}.` });
  const missing = SCOPES.filter((s) => !t.scopes?.includes(s.scope));
  out.push(
    missing.length === 0
      ? { key: "permissoes", title: "Permissões do token", state: "ok", detail: "Mensagens e modelos liberados no token." }
      : { key: "permissoes", title: "Permissões do token", state: "erro", detail: `Falta ${missing.map((s) => `${s.scope} (${s.use})`).join(" e ")}.`, fix: "Gere o token de novo marcando as duas permissões do WhatsApp." },
  );
  return out;
}

/** Ligação do WhatsApp por SIP, que o INTEROS não usa. */
export const isCallsOnly = (e: HealthError) => e.error_code === 138024 || e.error_code === 138025;
export const isPayment = (e: HealthError) => e.error_code === 141006 || /payment method/i.test(e.error_description ?? "");
const NO_PAYMENT = {
  detail: "A conta deste número está sem cartão válido: a Meta não entrega o que a empresa manda primeiro, como boletos, cobranças e modelos.",
  fix: "No Gerenciador do WhatsApp, abra a conta deste número e use «Adicionar forma de pagamento», na visão geral.",
};

/** O resumo da Meta conta também as ligações por SIP: para mensagem, vale a pior situação entre as partes. */
function sendingHealth(p: PhoneReply): string | undefined {
  const parts = (p.health_status?.entities ?? []).map((e) => e.can_send_message);
  return ["BLOCKED", "LIMITED", "AVAILABLE"].find((state) => parts.includes(state)) ?? p.health_status?.can_send_message;
}

function phoneChecks(reply: MetaReply<PhoneReply>): WhatsappCheck[] {
  const p = reply.data;
  if (!reply.ok || !p) return [{ key: "numero", title: "Número", state: "erro", detail: failed(reply), fix: "Confira o Phone Number ID (é o ID do número, não o telefone) e se o usuário do sistema tem acesso à conta." }];
  const name = [p.display_phone_number, p.verified_name].filter(Boolean).join(" · ") || "número encontrado";
  const connected = !p.status || p.status === "CONNECTED";
  const out: WhatsappCheck[] = [
    connected
      ? { key: "numero", title: "Número", state: "ok", detail: `${name}.` }
      : { key: "numero", title: "Número", state: "erro", detail: `${name}: a situação na Meta é ${p.status}.`, fix: "No Gerenciador do WhatsApp, conclua a verificação e o registro do número (PIN de duas etapas)." },
  ];
  const problems = (p.health_status?.entities ?? []).flatMap((e) => e.errors ?? []).filter((e) => !isCallsOnly(e));
  const others = problems.filter((e) => !isPayment(e)).map((e) => [e.error_description, e.possible_solution].filter(Boolean).join(" "));
  const payment = others.length < problems.length;
  const health = payment ? "BLOCKED" : sendingHealth(p);
  if (health) {
    const blocked = health === "BLOCKED";
    out.push(
      health === "AVAILABLE"
        ? { key: "saude", title: "Envio liberado pela Meta", state: "ok", detail: "A Meta não aponta bloqueio. Isso não garante o envio: mande uma mensagem de teste para confirmar." }
        : {
            key: "saude",
            title: "Envio liberado pela Meta",
            state: blocked ? "erro" : "atencao",
            detail: [payment ? NO_PAYMENT.detail : "", ...others].filter(Boolean).join(" · ") || (blocked ? "A Meta bloqueou o envio deste número." : "A Meta limitou o envio deste número."),
            fix: payment ? NO_PAYMENT.fix : "Resolva a pendência no Gerenciador do WhatsApp.",
          },
    );
  }
  if (p.quality_rating === "RED" || p.quality_rating === "YELLOW") out.push({ key: "qualidade", title: "Qualidade do número", state: "atencao", detail: `Qualidade ${p.quality_rating === "RED" ? "baixa" : "média"}: bloqueios e denúncias derrubam o limite de envios.` });
  return out;
}

/** Monta a lista do «Testar conexão». */
export function whatsappChecks(input: DiagnosticsInput): WhatsappCheck[] {
  const { env } = input;
  if (!env.token || !env.phoneNumberId) {
    const missing = [!env.token && "o Access Token", !env.phoneNumberId && "o Phone Number ID"].filter(Boolean).join(" e ");
    return [{ key: "credenciais", title: "Credenciais", state: "erro", detail: `Falta ${missing}.`, fix: "Preencha os dados da Meta, acima, e salve." }];
  }
  const out: WhatsappCheck[] = [];
  if (input.token) out.push(...tokenChecks(input.token, input.now));
  if (input.phone) out.push(...phoneChecks(input.phone));

  if (!env.businessAccountId) {
    out.push({ key: "conta", title: "Conta do WhatsApp Business", state: "atencao", detail: "Sem o WABA ID não dá para conferir a assinatura do webhook nem usar modelos.", fix: "Preencha o WABA ID." });
  } else {
    if (input.accountPhones) {
      const phones = input.accountPhones.data?.data ?? [];
      const owner = accountOfPhone(input.phone?.data);
      const here = hasPhone(input.accountPhones.data, env.phoneNumberId);
      const listed = phones.map((p) => `${p.display_phone_number ?? "número"} (ID ${p.id})`).join(", ");
      if (owner && owner !== env.businessAccountId && !here)
        out.push({
          key: "conta",
          title: "Conta do WhatsApp Business",
          state: "erro",
          detail: `O número que envia está em outra conta, a de ID ${owner}${listed ? `. A conta preenchida tem: ${listed}` : ""}.`,
          fix: `Troque o WABA ID por ${owner}. Mensagem aprovada na outra conta não serve para este número.`,
          rightAccountId: owner,
        });
      else if (!input.accountPhones.ok) out.push({ key: "conta", title: "Conta do WhatsApp Business", state: "erro", detail: failed(input.accountPhones), fix: "Confira o WABA ID e se a conta foi atribuída ao usuário do sistema com controle total." });
      else if (owner || here) out.push({ key: "conta", title: "Conta do WhatsApp Business", state: "ok", detail: "O número configurado é desta conta." });
      else out.push({ key: "conta", title: "Conta do WhatsApp Business", state: "erro", detail: `O número configurado não está nesta conta${listed ? `. Ela tem: ${listed}` : ""}.`, fix: "Número migrado de conta ganha outro ID: atualize o Phone Number ID e o WABA ID juntos." });
    }
    if (input.subscribedApps) {
      const apps = (input.subscribedApps.data?.data ?? []).map((a) => a.whatsapp_business_api_data).filter((a) => a?.id);
      const tokenApp = input.token?.data?.data;
      const names = apps.map((a) => `«${a?.name ?? a?.id}»`).join(", ");
      if (!input.subscribedApps.ok) out.push({ key: "assinatura", title: "App que recebe as mensagens", state: "atencao", detail: failed(input.subscribedApps) });
      else if (apps.length === 0) out.push({ key: "assinatura", title: "App que recebe as mensagens", state: "erro", detail: "Nenhum app está assinado nesta conta: as mensagens dos clientes não chegam.", fix: "Use «Assinar o app na conta», nesta tela, e assine o campo «messages» em WhatsApp › Configuração." });
      else if (env.appId) {
        // Com outro sistema na mesma conta, há apps assinados que não são o do INTEROS: vale só o App ID da tela.
        const mine = apps.find((a) => a?.id === env.appId);
        const sender = tokenApp?.app_id && tokenApp.app_id !== env.appId ? ` e envia pelo app «${tokenApp.application ?? tokenApp.app_id}»` : "";
        out.push(
          mine
            ? { key: "assinatura", title: "App que recebe as mensagens", state: "ok", detail: `Recebe pelo app «${mine.name ?? mine.id}»${sender}.` }
            : { key: "assinatura", title: "App que recebe as mensagens", state: "erro", detail: `O app do App ID ${env.appId} não está assinado nesta conta (assinados: ${names}): as mensagens não chegam ao INTEROS.`, fix: "Use «Assinar o app na conta», nesta tela." },
        );
      } else if (tokenApp?.app_id && !apps.some((a) => a?.id === tokenApp.app_id))
        out.push({ key: "assinatura", title: "App que recebe as mensagens", state: "info", detail: `Recebe pelo app ${names} e envia pelo app «${tokenApp.application ?? tokenApp.app_id}» (arranjo de dois apps). O App Secret tem de ser o do app que recebe. Preencha o App ID dele para o teste conferir a assinatura.` });
      else out.push({ key: "assinatura", title: "App que recebe as mensagens", state: "ok", detail: `Assinado: ${names}.` });
    }
  }

  out.push(
    env.appSecret
      ? { key: "segredo", title: "Assinatura do webhook", state: "ok", detail: "App Secret cadastrado: todo aviso da Meta é conferido." }
      : { key: "segredo", title: "Assinatura do webhook", state: "erro", detail: "Sem o App Secret os avisos da Meta são recusados.", fix: "Copie o App Secret do app que tem o webhook (Configurações do app › Básico)." },
  );
  if (!env.verifyToken) out.push({ key: "verificacao", title: "Token de verificação", state: "atencao", detail: "Sem o Verify Token a Meta não consegue validar a URL do webhook.", fix: "Clique em Gerar no campo Verify Token, salve e cole o mesmo texto no app da Meta." });
  const days = input.lastInboundAt ? Math.floor((input.now - new Date(input.lastInboundAt).getTime()) / 86_400_000) : undefined;
  out.push(
    days === undefined
      ? { key: "recebimento", title: "Mensagens chegando", state: "atencao", detail: "Nenhuma mensagem recebida nos últimos 30 dias.", fix: "Mande um «oi» de outro celular para o número. Se não chegar: o app precisa estar publicado (modo Ativo) e com o campo «messages» assinado." }
      : { key: "recebimento", title: "Mensagens chegando", state: "ok", detail: days < 1 ? "Última mensagem recebida há menos de um dia." : `Última mensagem recebida há ${days} dia(s).` },
  );
  return out;
}
