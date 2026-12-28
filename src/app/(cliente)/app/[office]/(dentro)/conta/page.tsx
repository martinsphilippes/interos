import type { Metadata } from "next";
import { Building2, Wallet } from "lucide-react";
import { appPath, officeWhatsappHref } from "@/domain/partners/client-app";
import { formatAnyDocument } from "@/domain/partners/office-clients";
import { requireAppPage } from "@/server/auth/app-session";
import { pushKey, sendsEmail } from "@/server/client-app/channels";
import { getBills } from "@/server/client-app/data";
import { LeaveButton, WhatsappLink } from "@/components/client-app/enter";
import { DeviceSettings } from "@/components/client-app/setup";
import { Note, PageTitle, Panel, RowLink, RowList, Section, dots } from "@/components/client-app/ui";

export const metadata: Metadata = { title: "Conta" };

export default async function AppAccountPage({ params }: { params: Promise<{ office: string }> }) {
  const { office } = await params;
  const ctx = await requireAppPage(office);
  const byEmail = sendsEmail() && Boolean(ctx.person.email);
  const whatsapp = officeWhatsappHref(ctx.app, `Olá! Sou da ${ctx.clients[0].tradeName}.`);
  const companies = (await getBills(ctx))?.companies ?? [];
  const toPay = companies.reduce((sum, c) => sum + c.now.length + c.later.length, 0);
  return (
    <>
      <PageTitle title="Conta" description={ctx.preview && !ctx.preview.personId ? undefined : dots(ctx.person.name, ctx.person.email ?? ctx.person.phone)} />
      <Section title={ctx.clients.length > 1 ? "Empresas" : "Empresa"}>
        <Panel>
          <ul className="divide-y divide-border">
            {ctx.clients.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-4 py-3">
                <Building2 className="size-6 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0">
                  <span className="block break-words text-base font-medium text-foreground">{c.tradeName}</span>
                  <span className="block text-sm text-muted">{formatAnyDocument(c.document)}</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      </Section>
      {companies.length ? (
        <RowList>
          <RowLink href={appPath(office, "/pagamentos")} icon={<Wallet />} title="Pagamentos ao escritório" meta={toPay ? `${toPay} em aberto` : "Nada para pagar agora"} />
        </RowList>
      ) : null}
      {whatsapp ? (
        <Section title="Falar com o escritório">
          <WhatsappLink href={whatsapp} label={`WhatsApp da ${ctx.app.name}`} />
        </Section>
      ) : null}
      <Section title="Este aparelho">{ctx.preview ? <Note>Aqui o cliente instala o app na tela do celular e liga os avisos.</Note> : <DeviceSettings slug={office} pushKey={pushKey()} sendsEmail={byEmail} />}</Section>
      <Section title="Privacidade">
        <Panel className="flex flex-col gap-2 p-4 text-base text-muted">
          <p>
            Quem cuida dos seus dados e documentos aqui é <strong className="text-foreground">{ctx.office.name}</strong>. Para corrigir ou apagar algo, fale com o escritório.
          </p>
          <p>Os arquivos ficam guardados pela Intercert, que fornece o aplicativo ao escritório.</p>
        </Panel>
      </Section>
      <LeaveButton slug={office} disabled={Boolean(ctx.preview)} byEmail={byEmail} />
    </>
  );
}
