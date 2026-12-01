"use client";

import { AppErrorView } from "@/components/layout/app-error-view";
import { PORTAL_HOME } from "@/domain/partners/redirects";

/**
 * Erros das telas do Portal do Contador (o shell do portal continua visível): a mesma tela do app — troca de versão
 * recarrega; o resto mostra "Algo deu errado" com o código —, com o atalho de volta à Visão geral, nunca ao Meu Dia.
 */
export default function PortalContadorError(props: { error: Error & { digest?: string }; reset: () => void; retry?: () => void }) {
  return <AppErrorView {...props} inApp={false} home={{ href: PORTAL_HOME, label: "Ir para a Visão geral" }} />;
}
