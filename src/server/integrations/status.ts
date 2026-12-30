/**
 * Registro de integrações externas do INTEROS: fonte única para saber se um provedor está REALMENTE
 * conectado. Todos os adaptadores (WhatsApp, VoIP, e-mail, assinatura, cobrança, mapas) e todas as telas
 * consultam `isConnected(key)` / `getIntegrationStatus()` antes de apresentar uma ação como automática.
 *
 * "Conectado" exige duas coisas: as variáveis de ambiente do provedor presentes no servidor E um adaptador
 * implementado aqui no código. Credencial sem adaptador aparece como "Verificar" e o fallback manual segue
 * em uso. O WhatsApp é a exceção: as credenciais podem vir da tela (whatsapp-credentials.ts), por isso o estado dele é
 * assíncrono. Os valores das variáveis nunca saem deste módulo, só a presença.
 *
 * Código de servidor apenas (sem "server-only" para poder ser usado por módulos compartilhados como
 * src/server/sales/maps.ts). NÃO importe em Client Components: no navegador as variáveis não existem e tudo
 * apareceria como "não conectado". Passe `getIntegrationFlags()` por props.
 */
import {
  INTEGRATION_KEYS,
  type IntegrationEnvVar,
  type IntegrationFlags,
  type IntegrationKey,
  type IntegrationRequirement,
  type IntegrationState,
  type IntegrationStatus,
} from "./types";
import { canSendWhatsapp, getWhatsappCredentials, isWhatsappConnected, type WhatsappCredentials } from "./whatsapp-credentials";

export type { IntegrationFlags, IntegrationKey, IntegrationState, IntegrationStatus } from "./types";

const VERCEL_ENV = "Vercel → projeto INTEROS → Settings → Environment Variables (Production e Preview); em desenvolvimento, .env.local. Faça um novo deploy depois de salvar.";

interface CatalogEntry {
  key: IntegrationKey;
  name: string;
  enables: string;
  requirements: IntegrationRequirement[];
  /** Variáveis opcionais (webhooks, remetente, modelo...). */
  optional?: { name: string; description: string }[];
  descriptions: Record<string, string>;
  docsUrl: string;
  fallback: string;
  whereToConfigure?: string;
  /** Estado que não dá para detectar pelo servidor (ex.: SSO no painel do Supabase). */
  undetectable?: string;
  /** Complemento do motivo de "Conectado" (o que ainda é conferido fora das variáveis). */
  connectedNote?: string;
}

const CATALOG: CatalogEntry[] = [
  {
    key: "whatsapp",
    name: "WhatsApp Business (Meta Cloud API)",
    enables: "Mensagens, fotos, áudios e documentos na Central de Atendimento, cobrança e Suporte direto pelo INTEROS; recebimento via webhook. Passo a passo em Canais e filas › WhatsApp.",
    requirements: [{ label: "Meta Cloud API", vars: ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"], implemented: true }],
    optional: [
      { name: "WHATSAPP_VERIFY_TOKEN", description: "Token do handshake GET do webhook /api/webhooks/whatsapp." },
      { name: "WHATSAPP_APP_SECRET", description: "App Secret da Meta: valida a assinatura X-Hub-Signature-256 do POST do webhook (mensagens e statuses reais)." },
      { name: "WHATSAPP_WEBHOOK_TOKEN", description: "Token alternativo exigido no header x-interos-token do POST do webhook (integradores/testes)." },
      { name: "WHATSAPP_BUSINESS_ACCOUNT_ID", description: "ID da conta do WhatsApp Business: a Central lê e envia à análise os modelos aprovados (necessários fora da janela de 24 h)." },
    ],
    descriptions: {
      WHATSAPP_ACCESS_TOKEN: "Token permanente do usuário do sistema no Meta Business (whatsapp_business_messaging e whatsapp_business_management).",
      WHATSAPP_PHONE_NUMBER_ID: "ID do número no app da Meta (não é o telefone). Muda se o número for migrado de conta.",
    },
    docsUrl: "https://developers.facebook.com/docs/whatsapp/cloud-api/get-started",
    fallback: "Link wa.me: abre o WhatsApp do usuário com o texto pronto e a conversa é registrada manualmente.",
    whereToConfigure: "Central de Atendimento › Canais e filas › aba WhatsApp: vale na hora, sem deploy. As variáveis abaixo, na Vercel, valem só para o que não estiver preenchido lá.",
  },
  {
    key: "connectinter",
    name: "ConnectInter (aplicativo na Meta)",
    enables: "O módulo ConnectInter do Portal do Contador: cada escritório liga o próprio WhatsApp, a equipe responde pelo portal e manda as guias do mês de uma vez. É um aplicativo da Meta separado do da Central. Passo a passo na documentação.",
    requirements: [
      { label: "Aplicativo da Meta", vars: ["CONNECTINTER_META_APP_ID", "CONNECTINTER_META_APP_SECRET", "CONNECTINTER_META_CONFIG_ID", "CONNECTINTER_META_VERIFY_TOKEN"], implemented: true },
    ],
    descriptions: {
      CONNECTINTER_META_APP_ID: "ID do aplicativo na Meta (Configurações › Básico).",
      CONNECTINTER_META_APP_SECRET: "Chave secreta do aplicativo: assina os pedidos e confere os avisos de /api/webhooks/connectinter.",
      CONNECTINTER_META_CONFIG_ID: "ID da configuração do Login do Facebook para Empresas, com chave sem validade.",
      CONNECTINTER_META_VERIFY_TOKEN: "Texto criado por vocês e repetido na Meta ao cadastrar o endereço dos avisos.",
    },
    docsUrl: "https://github.com/martinsphilippes/interos/blob/main/docs/integracao-connectinter.md",
    fallback: "O módulo não aparece para nenhum escritório, mesmo ligado em Administração › Parceiros.",
    connectedNote: "Os escritórios só conseguem ligar números depois de a Meta aprovar o aplicativo: isso se acompanha no painel dela.",
  },
  {
    key: "voip",
    name: "Telefonia VoIP / PABX",
    enables: "Click-to-call, duração real e gravação das ligações anexadas ao cliente.",
    requirements: [
      { label: "Twilio", vars: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_API_KEY_SID", "TWILIO_API_KEY_SECRET", "TWILIO_TWIML_APP_SID"], implemented: true },
      { label: "Outro provedor", vars: ["VOIP_PROVIDER_API_KEY"], implemented: false },
    ],
    optional: [
      { name: "TWILIO_CALLER_ID", description: "Número (E.164) usado como bina quando o PABX ainda não tem número cadastrado." },
      { name: "VOIP_PROVIDER", description: "Nome do provedor, se não for a Twilio (ex.: zenvia, pabx)." },
    ],
    descriptions: {
      TWILIO_ACCOUNT_SID: "Conta da Twilio (Account SID).",
      TWILIO_AUTH_TOKEN: "Auth Token da Twilio: confere a assinatura dos avisos de ligação e chama a API.",
      TWILIO_API_KEY_SID: "API Key (SID) para o token do softphone no navegador.",
      TWILIO_API_KEY_SECRET: "Segredo da API Key do softphone.",
      TWILIO_TWIML_APP_SID: "Aplicativo de voz (TwiML App) com Voice URL = https://<dominio>/api/voice/outgoing.",
      VOIP_PROVIDER_API_KEY: "Chave de API de outro provedor de telefonia (adaptador ainda não implementado).",
    },
    docsUrl: "https://www.twilio.com/docs/voice",
    fallback: "Link tel: abre o discador do aparelho; o resultado da ligação é registrado manualmente (sem gravação).",
  },
  {
    key: "email",
    name: "E-mail transacional (Resend ou SMTP)",
    enables: "Envio de contratos, lembretes de assinatura e respostas por e-mail direto pelo INTEROS.",
    requirements: [
      { label: "Resend", vars: ["RESEND_API_KEY", "EMAIL_FROM"], implemented: true },
      { label: "SMTP", vars: ["SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "EMAIL_FROM"], implemented: false },
    ],
    optional: [
      { name: "SMTP_PORT", description: "Porta SMTP (padrão 587)." },
      { name: "EMAIL_REPLY_TO", description: "Caixa que recebe as respostas dos clientes (endereço de recebimento do Resend): as respostas voltam para a Central." },
      { name: "RESEND_WEBHOOK_SECRET", description: "Segredo (whsec_…) do webhook de e-mails recebidos do Resend: o e-mail do cliente entra na Central." },
      { name: "EMAIL_INBOUND_TOKEN", description: "Token do webhook de e-mail recebido para encaminhadores próprios (header x-interos-token)." },
    ],
    descriptions: {
      RESEND_API_KEY: "Chave de API do Resend (domínio remetente verificado).",
      EMAIL_FROM: "Remetente, ex.: Intercert <financeiro@intercert.com.br>.",
      SMTP_HOST: "Servidor SMTP.",
      SMTP_USER: "Usuário SMTP.",
      SMTP_PASSWORD: "Senha SMTP.",
    },
    docsUrl: "https://resend.com/docs/api-reference/emails/send-email",
    fallback: "Link mailto: abre o e-mail do usuário com assunto e texto prontos; o envio é registrado manualmente.",
  },
  {
    key: "assinatura",
    name: "Assinatura eletrônica (Clicksign)",
    enables: "Contrato enviado à Clicksign com o código por e-mail, status dos signatários, PDF assinado de volta e os contratos criados direto na Clicksign na caixa de entrada.",
    requirements: [{ label: "Clicksign (API v3)", vars: ["CLICKSIGN_API_TOKEN"], implemented: true }],
    optional: [
      { name: "CLICKSIGN_WEBHOOK_SECRET", description: "Segredo HMAC dos avisos da Clicksign (confere que o aviso veio dela)." },
      { name: "CLICKSIGN_ENV", description: "sandbox (testes) ou producao. Padrão: sandbox." },
    ],
    descriptions: { CLICKSIGN_API_TOKEN: "Token de acesso da API da Clicksign (Configurações › API)." },
    docsUrl: "https://developers.clicksign.com/",
    fallback: "Documento gerado no INTEROS (PDF ou Word do modelo, com hash SHA-256) e assinatura registrada manualmente com evidência.",
  },
  {
    key: "cobranca",
    name: "Cobrança (Bradesco: boleto e Pix)",
    enables: "Boleto com QR Code Pix registrado no Bradesco a partir das cobranças do INTEROS (emissão automática antes do vencimento ou «Emitir no banco»), consulta, baixa no banco e baixa automática dos pagamentos, de hora em hora no horário comercial.",
    // 2b-2c-3 (docs/integracao-bradesco.md): o boleto com QR Code é emitido pelo INTEROS só em produção (RN1:
    // homologação nunca emite boleto de cobrança real). O certificado de produção e os dados do contrato de cobrança
    // ficam no banco de dados (não dá para ler aqui, síncrono): a emissão os confere antes de chamar o banco e o painel
    // do Bradesco mostra o que falta. O Pix avulso (API Pix) continua sem adaptador.
    requirements: [
      { label: "Bradesco — Pix", vars: ["BRADESCO_AMBIENTE", "BRADESCO_PIX_CLIENT_ID", "BRADESCO_PIX_CLIENT_SECRET"], implemented: false },
      {
        label: "Bradesco — Cobrança (boleto)",
        vars: ["BRADESCO_AMBIENTE", "BRADESCO_COBRANCA_CLIENT_ID", "BRADESCO_COBRANCA_CLIENT_SECRET"],
        implemented: true,
        onlyWhen: {
          name: "BRADESCO_AMBIENTE",
          value: "producao",
          reason: "Bradesco fora de produção (BRADESCO_AMBIENTE diferente de producao): em homologação o INTEROS não emite boleto das cobranças, só os testes do painel do Bradesco. O modo manual continua.",
        },
      },
    ],
    optional: [{ name: "BILLING_WEBHOOK_TOKEN", description: "Token exigido no header x-interos-token do webhook /api/webhooks/cobranca (avisos de pagamento, quando o banco puder enviá-los)." }],
    descriptions: {
      BRADESCO_AMBIENTE: "homologacao (testes) ou producao. O certificado e a chave Pix ficam guardados por ambiente.",
      BRADESCO_PIX_CLIENT_ID: "Client ID da aplicação da API Pix no portal do Bradesco.",
      BRADESCO_PIX_CLIENT_SECRET: "Client Secret da aplicação da API Pix.",
      BRADESCO_COBRANCA_CLIENT_ID: "Client ID da aplicação da API de Cobrança (boleto) no portal do Bradesco.",
      BRADESCO_COBRANCA_CLIENT_SECRET: "Client Secret da aplicação da API de Cobrança.",
    },
    docsUrl: "https://github.com/martinsphilippes/interos/blob/main/docs/integracao-bradesco.md",
    fallback: "Cobranças controladas no INTEROS; boleto e Pix emitidos no banco e registrados à mão; pagamento baixado manualmente com comprovante.",
    connectedNote: "O certificado A1 de produção e os dados do contrato de cobrança são conferidos a cada emissão: sem eles, nada vai ao banco (veja o painel do Bradesco).",
    whereToConfigure: `${VERCEL_ENV} O certificado digital A1 de produção, os dados do contrato de cobrança e a chave Pix vão no painel do Bradesco, mais abaixo nesta página (o item "Emissão do boleto pelas cobranças" diz o que falta).`,
  },
  {
    key: "mapas",
    name: "Google Maps Platform",
    enables: "Geocodificação de endereços e distância/tempo de rota reais nas visitas.",
    requirements: [{ label: "Google Maps", vars: ["GOOGLE_MAPS_API_KEY"], implemented: true }],
    descriptions: { GOOGLE_MAPS_API_KEY: "Chave com Geocoding API e Distance Matrix API habilitadas (somente servidor)." },
    docsUrl: "https://developers.google.com/maps/documentation/geocoding/overview",
    fallback: "Mapa por iframe/link do Google Maps sem chave; distância estimada em linha reta pela cidade.",
  },
  {
    key: "sso",
    name: "Microsoft SSO (Entra ID via Supabase Auth)",
    enables: "Login com a conta corporativa Microsoft.",
    requirements: [],
    descriptions: {},
    docsUrl: "https://supabase.com/docs/guides/auth/social-login/auth-azure",
    fallback: "Login por e-mail e senha (Supabase Auth).",
    whereToConfigure: "Painel do Supabase → Authentication → Sign In / Providers → Azure (Client ID, segredo e tenant URL do app no Entra ID). Redirect URI no Entra ID: <NEXT_PUBLIC_SUPABASE_URL>/auth/v1/callback.",
    undetectable: "O provedor é habilitado no painel do Supabase; a tela de login confere antes de redirecionar.",
  },
  {
    key: "ia",
    name: "IA (Anthropic Claude)",
    enables: "Assistente de IA do Portal do Contador e o botão «Pedir mais à IA» nas sugestões das telas internas.",
    requirements: [{ label: "Anthropic", vars: ["ANTHROPIC_API_KEY"], implemented: true }],
    optional: [
      { name: "INTEROS_ASSISTANT_MODEL", description: "Modelo do Assistente de IA: claude-sonnet-5-6 (padrão) ou claude-opus-5-6, que custa o dobro." },
      { name: "INTEROS_AI_MODEL", description: "Modelo das sugestões das telas internas (padrão claude-sonnet-5)." },
    ],
    descriptions: { ANTHROPIC_API_KEY: "Chave da API da Anthropic. Cada pergunta e cada pedido são cobrados: defina também um limite de gasto por mês no painel da Anthropic." },
    docsUrl: "https://docs.anthropic.com/en/api/messages",
    fallback: "O assistente avisa que está desligado, e as sugestões das telas internas saem só das regras.",
  },
  {
    key: "erp",
    name: "ERP Intercert",
    enables:
      "Aba Módulos ERP da ficha do cliente: catálogo de módulos, licença por empresa (ativar, desligar, testar, agendar), simulação de impacto, aprovação, histórico, criação ou vínculo da empresa no ERP e Torre de Controle.",
    requirements: [
      { label: "Licenças com envio assinado", vars: ["ERP_INTERCERT_URL", "ERP_INTERCERT_AMBIENTE", "ERP_INTERCERT_TOKEN_LICENCAS", "ERP_INTERCERT_SEGREDO_ASSINATURA"], implemented: true },
      { label: "Licenças só leitura", vars: ["ERP_INTERCERT_URL", "ERP_INTERCERT_AMBIENTE", "ERP_INTERCERT_TOKEN_LICENCAS"], implemented: true },
    ],
    optional: [
      { name: "ERP_INTERCERT_CREDENCIAL_PROVISIONAMENTO", description: "Credencial <id>.<segredo> da API de provisionamento: criar e vincular empresas." },
      { name: "ERP_INTERCERT_URL_PROVISIONAMENTO", description: "Só para versões antigas do ERP com a API de provisionamento em outro endereço (no ERP unificado, deixe vazia)." },
      { name: "ERP_INTERCERT_CREDENCIAL_TORRE", description: "Credencial <id>.<segredo> da Torre de Controle (somente leitura)." },
      { name: "ERP_INTERCERT_URL_TORRE", description: "Só para versões antigas do ERP com a Torre em outro endereço (no ERP unificado, deixe vazia)." },
      { name: "ERP_INTERCERT_SEGREDO_EVENTOS", description: "Segredo HMAC dos avisos do ERP (POST /api/webhooks/erp, X-ERP-Signature); o mesmo valor vai no ERP como INTEROS_OUTBOUND_SECRET." },
    ],
    descriptions: {
      ERP_INTERCERT_URL: "Endereço base do ERP (https://…; http só para localhost).",
      ERP_INTERCERT_AMBIENTE: "homologacao ou producao (obrigatório). Vínculos, catálogo e histórico ficam separados por ambiente.",
      ERP_INTERCERT_TOKEN_LICENCAS: "Token do cliente INTEROS na API de licenças e módulos do ERP.",
      ERP_INTERCERT_SEGREDO_ASSINATURA: "Segredo HMAC que assina o envio da licença (X-Interos-Signature). Sem ele, a aba fica só leitura.",
    },
    docsUrl: "https://github.com/martinsphilippes/interos/blob/main/docs/central-de-produtos.md",
    fallback: "Sem a integração, a aba Módulos ERP explica o que falta e nada é enviado ao ERP: os módulos continuam sendo geridos no próprio ERP.",
  },
  {
    key: "arquivos",
    name: "Armazenamento de arquivos (Supabase Storage ou outro S3)",
    enables: "Espaço de verdade para o DriveInter, os documentos dos escritórios no Portal do Contador. O espaço de cada escritório se ajusta em Administração › Parceiros.",
    requirements: [{ label: "S3", vars: ["FILES_S3_ENDPOINT", "FILES_S3_REGION", "FILES_S3_BUCKET", "FILES_S3_ACCESS_KEY_ID", "FILES_S3_SECRET_ACCESS_KEY"], implemented: true }],
    connectedNote: "O backup do banco não inclui estes arquivos: combine a cópia de segurança com o provedor.",
    descriptions: {
      FILES_S3_ENDPOINT: "No Supabase: https://<ref do projeto>.storage.supabase.co/storage/v1/s3.",
      FILES_S3_REGION: "Região do projeto, como aparece na mesma tela (ex.: sa-east-1).",
      FILES_S3_BUCKET: "Bucket só do DriveInter, privado.",
      FILES_S3_ACCESS_KEY_ID: "Chave de acesso S3 (no Supabase: Storage › S3 › Access keys).",
      FILES_S3_SECRET_ACCESS_KEY: "Segredo da chave. Dá acesso a todos os buckets do projeto: fica só no servidor.",
    },
    docsUrl: "https://supabase.com/docs/guides/storage/s3/authentication",
    fallback: "Os arquivos ficam no banco de dados, com espaço de teste: 200 MB por escritório e 1 GB na soma de todos.",
  },
];

function hasEnv(name: string): boolean {
  return Boolean(process.env[name]?.trim());
}

/** Valor comparável (sem espaços nas pontas, sem acento, minúsculo): "Produção" vale "producao". */
const normalized = (value: string | undefined) =>
  (value ?? "")
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** A condição `onlyWhen` da opção vale (sem condição, sempre). O valor da variável não sai daqui. */
function conditionHolds(req: IntegrationRequirement): boolean {
  return !req.onlyWhen || normalized(process.env[req.onlyWhen.name]) === normalized(req.onlyWhen.value);
}

/** Lê do cadastro da tela (com a variável de reserva) o que é do WhatsApp. */
function whatsappHas(c: WhatsappCredentials): (name: string) => boolean {
  const values: Record<string, string | undefined> = {
    WHATSAPP_ACCESS_TOKEN: c.token,
    WHATSAPP_PHONE_NUMBER_ID: c.phoneNumberId,
    WHATSAPP_BUSINESS_ACCOUNT_ID: c.businessAccountId,
    WHATSAPP_APP_SECRET: c.appSecret,
    WHATSAPP_VERIFY_TOKEN: c.verifyToken,
  };
  return (name) => (name in values ? Boolean(values[name]) : hasEnv(name));
}

function evaluate(entry: CatalogEntry, has: (name: string) => boolean = hasEnv): IntegrationStatus {
  const complete = entry.requirements.filter((r) => r.vars.every(has));
  const configured = complete.length > 0;
  const usable = complete.filter((r) => r.implemented && conditionHolds(r));
  const blockedByCondition = complete.filter((r) => r.implemented && !conditionHolds(r));
  let state: IntegrationState;
  let stateReason: string;
  if (entry.undetectable) {
    state = "verificar";
    stateReason = entry.undetectable;
  } else if (usable.length > 0) {
    state = "conectado";
    stateReason = `Credenciais presentes (${usable.map((r) => r.label).join(", ")}).${entry.connectedNote ? ` ${entry.connectedNote}` : ""}`;
  } else if (blockedByCondition.length > 0) {
    state = "verificar";
    stateReason = blockedByCondition.map((r) => r.onlyWhen!.reason).join(" ");
  } else if (configured) {
    state = "verificar";
    stateReason = `Credenciais presentes (${complete.map((r) => r.label).join(", ")}), mas o adaptador deste provedor ainda não foi implementado: o fallback manual continua em uso.`;
  } else {
    state = "nao_conectado";
    stateReason = "Variáveis de ambiente ausentes.";
  }

  const seen = new Set<string>();
  const envVars: IntegrationEnvVar[] = [];
  for (const req of entry.requirements) {
    for (const name of req.vars) {
      if (seen.has(name)) continue;
      seen.add(name);
      envVars.push({ name, description: entry.descriptions[name] ?? "", required: true, present: has(name) });
    }
  }
  for (const opt of entry.optional ?? []) {
    if (seen.has(opt.name)) continue;
    seen.add(opt.name);
    envVars.push({ name: opt.name, description: opt.description, required: false, present: has(opt.name) });
  }

  return {
    key: entry.key,
    name: entry.name,
    category: entry.key,
    enables: entry.enables,
    configured,
    implemented: entry.requirements.some((r) => r.implemented),
    state,
    stateReason,
    requirements: entry.requirements,
    envVars,
    docsUrl: entry.docsUrl,
    fallback: entry.fallback,
    whereToConfigure: entry.whereToConfigure ?? VERCEL_ENV,
  };
}

type EnvIntegrationKey = Exclude<IntegrationKey, "whatsapp">;

const entryOf = (key: IntegrationKey): CatalogEntry => {
  const entry = CATALOG.find((c) => c.key === key);
  if (!entry) throw new Error(`Integração desconhecida: ${key}`);
  return entry;
};

/** Estado do WhatsApp: as credenciais vêm do banco (tela) ou das variáveis. */
export async function getWhatsappIntegration(): Promise<IntegrationStatus> {
  const c = await getWhatsappCredentials();
  const status = evaluate(entryOf("whatsapp"), whatsappHas(c));
  if (status.state === "nao_conectado") return { ...status, stateReason: "Faltam o Access Token e o Phone Number ID, ou um deles." };
  return canSendWhatsapp(c) ? status : { ...status, state: "nao_conectado", stateReason: "Canal pausado em Canais e filas › WhatsApp: nada sai pela Meta até retomar." };
}

/** Estado de todas as integrações (lido a cada chamada: variáveis de ambiente podem mudar entre deploys). */
export async function getIntegrationStatus(): Promise<IntegrationStatus[]> {
  return Promise.all(CATALOG.map((entry) => (entry.key === "whatsapp" ? getWhatsappIntegration() : evaluate(entry))));
}

/** Estado de uma integração configurada por variável (o WhatsApp é `getWhatsappIntegration`). */
export function getIntegration(key: EnvIntegrationKey): IntegrationStatus {
  return evaluate(entryOf(key));
}

/**
 * true somente quando o INTEROS fala de fato com o provedor (credenciais + adaptador implementado). O WhatsApp depende do
 * banco: use `isWhatsappConnected()` (whatsapp-credentials.ts).
 */
export function isConnected(key: EnvIntegrationKey): boolean {
  return getIntegration(key).state === "conectado";
}

/** Snapshot leve (estado por chave) para passar a Client Components por props. */
export async function getIntegrationFlags(): Promise<IntegrationFlags> {
  const out = {} as IntegrationFlags;
  for (const s of await getIntegrationStatus()) out[s.key] = s.state;
  for (const key of INTEGRATION_KEYS) out[key] ??= "nao_conectado";
  return out;
}

/** Canais de comunicação com o cliente (Vendas, Suporte, Cliente 360º): true = envio real pelo INTEROS. */
export interface CommunicationChannelStatus {
  whatsapp: boolean;
  voip: boolean;
  email: boolean;
  maps: boolean;
}

export async function getCommunicationChannelStatus(): Promise<CommunicationChannelStatus> {
  return { whatsapp: await isWhatsappConnected(), voip: isConnected("voip"), email: isConnected("email"), maps: isConnected("mapas") };
}
