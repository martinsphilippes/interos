import "server-only";
import { isConnected } from "../integrations/status";
import { pushPublicKey } from "../integrations/web-push";
import { resolvePortalBaseUrl } from "../portal/service";

/** Por onde o app fala com a pessoa: chave dos avisos no aparelho, se há e-mail para o código de entrada e o endereço completo. */
export const pushKey = (): string => pushPublicKey();
export const sendsEmail = (): boolean => isConnected("email");
export const appBaseUrl = (): Promise<string | null> => resolvePortalBaseUrl();
