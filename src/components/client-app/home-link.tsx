"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { appPath } from "@/domain/partners/client-app";
import { appButton } from "./ui";

/** Para telas que não recebem o endereço do app (o 404 não tem parâmetros). */
export function AppHomeLink() {
  const { office } = useParams<{ office: string }>();
  return (
    <Link href={appPath(office)} className={appButton()}>
      Ir para o início
    </Link>
  );
}
