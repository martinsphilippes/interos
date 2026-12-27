import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { appPath, officeWhatsappHref } from "@/domain/partners/client-app";
import { getAppContext, publicApp } from "@/server/auth/app-session";
import { sendsEmail } from "@/server/client-app/channels";
import { CodeForm, WhatsappLink } from "@/components/client-app/enter";
import { Welcome } from "@/components/client-app/welcome";

export const metadata: Metadata = { title: "Entrar" };

/** Quem perdeu o acesso volta por um código no e-mail ou pede um convite novo ao escritório. Não há senha. */
export default async function AppEnterPage({ params }: { params: Promise<{ office: string }> }) {
  const { office } = await params;
  const [ctx, found] = await Promise.all([getAppContext(office), publicApp(office)]);
  if (ctx) redirect(appPath(office));
  if (!found) notFound();
  const email = sendsEmail();
  const whatsapp = officeWhatsappHref(found.app, "Olá! Preciso de um convite novo para entrar no aplicativo.");
  return (
    <Welcome app={found.app} title="Entrar" description={email ? "Informe o e-mail que o escritório tem no seu cadastro. Você recebe um código, sem senha." : "O acesso é pelo convite que o escritório manda. Se você trocou de celular ou o convite venceu, peça um novo."}>
      {email ? <CodeForm slug={office} /> : null}
      {whatsapp ? (
        <div className="flex flex-col gap-2">
          {email ? <p className="text-center text-base text-muted">Não tem e-mail cadastrado?</p> : null}
          <WhatsappLink href={whatsapp} label="Pedir convite pelo WhatsApp" />
        </div>
      ) : email ? null : (
        <p className="text-center text-base text-muted">Fale com {found.app.name}.</p>
      )}
    </Welcome>
  );
}
