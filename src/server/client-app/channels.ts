import "server-only";
import { isConnected } from "../integrations/status";
import { pushPublicKey } from "../integrations/web-push";

/** Por onde o app consegue falar com a pessoa: chave dos avisos no aparelho e se há e-mail para o código de entrada. */
export const pushKey = (): string => pushPublicKey();
export const sendsEmail = (): boolean => isConnected("email");
