import "server-only";
/**
 * ConnectInter (seção 8.9): o aplicativo da Intercert na Meta para os números dos escritórios, separado do da Central.
 * Como criar e o que pôr em cada variável: docs/integracao-connectinter.md.
 */

export interface ChatApp {
  appId: string;
  appSecret: string;
  /** Configuração do Login do Facebook para Empresas: o que a página da Meta pede ao escritório. */
  configId: string;
  /** Senha combinada com a Meta para conferir o endereço dos avisos. */
  verifyToken: string;
}

/** As quatro variáveis, aparadas; null = falta alguma, e o módulo não aparece para ninguém. */
export function chatApp(env: Record<string, string | undefined> = process.env): ChatApp | null {
  const read = (name: string) => env[`CONNECTINTER_META_${name}`]?.trim() ?? "";
  const app = { appId: read("APP_ID"), appSecret: read("APP_SECRET"), configId: read("CONFIG_ID"), verifyToken: read("VERIFY_TOKEN") };
  return Object.values(app).every(Boolean) ? app : null;
}
export const chatOn = (): boolean => chatApp() !== null;
