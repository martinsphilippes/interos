import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { appPath, officeWhatsappHref } from "@/domain/partners/client-app";
import { getAppContext, publicApp } from "@/server/auth/app-session";
import { sendsEmail } from "@/server/client-app/channels";
import { InviteButton } from "@/components/client-app/enter";
import { Welcome } from "@/components/client-app/welcome";

export const metadata: Metadata = {
  title: "Seu acesso",
  // O convite está no endereço.
  referrer: "no-referrer",
};

/** O link do convite. Abrir não gasta o convite; tocar em "Entrar", sim. Quem já entrou vai direto ao início. */
export default async function AppInvitePage({ params }: { params: Promise<{ office: string; token: string }> }) {
  const { office, token } = await params;
  const [ctx, found] = await Promise.all([getAppContext(office), publicApp(office)]);
  if (ctx && !ctx.preview) redirect(appPath(office));
  if (!found) notFound();
  return (
    <Welcome app={found.app} title="Seu acesso está pronto" description="Guias, folhas e documentos da sua empresa em um lugar só. Aqui você também manda o que o escritório pedir e tira dúvidas.">
      <InviteButton slug={office} token={token} email={sendsEmail()} whatsapp={officeWhatsappHref(found.app, "Olá! Meu convite do aplicativo não funcionou. Pode mandar outro?")} />
    </Welcome>
  );
}
