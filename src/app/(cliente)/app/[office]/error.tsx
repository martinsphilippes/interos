"use client";

import { useParams } from "next/navigation";
import { appPath } from "@/domain/partners/client-app";
import { AppErrorView } from "@/components/layout/app-error-view";

/** Erro numa tela do app. Na troca de versão, recarrega: o app instalado fica aberto por semanas. */
export default function OfficeAppError(props: { error: Error & { digest?: string }; reset: () => void; retry?: () => void }) {
  const { office } = useParams<{ office: string }>();
  return <AppErrorView {...props} inApp={false} product="O aplicativo" home={{ href: appPath(office), label: "Ir para o início" }} />;
}
