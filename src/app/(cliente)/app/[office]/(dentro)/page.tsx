import { CheckCheck, FileText, MessageCirclePlus, Upload } from "lucide-react";
import Link from "next/link";
import { appPath } from "@/domain/partners/client-app";
import { formatCurrency } from "@/lib/format";
import { requireAppPage } from "@/server/auth/app-session";
import { pushKey } from "@/server/client-app/channels";
import { getHome } from "@/server/client-app/data";
import { AskBadge, PayBadge, TicketBadge } from "@/components/client-app/badges";
import { SetupCard } from "@/components/client-app/setup";
import { KindIcon } from "@/components/client-app/tickets";
import { Nothing, PageTitle, RowLink, RowList, Section, appButton, dots } from "@/components/client-app/ui";

const SHOWN = 4;

/** Início: só o que pede alguma coisa do cliente. Nada em aberto, "Tudo em dia". */
export default async function AppHomePage({ params }: { params: Promise<{ office: string }> }) {
  const { office } = await params;
  const ctx = await requireAppPage(office);
  const { asks, toPay, news, tickets } = await getHome(ctx);
  const home = appPath(office);
  const many = ctx.clients.length > 1;
  const more = (total: number, href: string) => (total > SHOWN ? { href, label: "Ver todos" } : undefined);
  return (
    <>
      <PageTitle title={ctx.preview && !ctx.preview.personId ? "Olá!" : `Olá, ${ctx.person.name.split(" ")[0]}!`} description={many ? `${ctx.clients.length} empresas` : ctx.clients[0].tradeName} />
      {toPay.length ? (
        <Section title="Para pagar" count={toPay.length}>
          <RowList>
            {toPay.map((d) => (
              <RowLink key={d.id} href={`${home}/documentos/${d.id}`} title={d.title} meta={dots(d.pay?.amount ? formatCurrency(d.pay.amount) : null, d.company)} badge={<PayBadge pay={d.pay!} />} strong />
            ))}
          </RowList>
        </Section>
      ) : null}
      {asks.length ? (
        <Section title="Para enviar" count={asks.length} action={more(asks.length, `${home}/enviar`)}>
          <RowList>
            {asks.slice(0, SHOWN).map((a) => (
              <RowLink key={a.id} href={`${home}/enviar/${encodeURIComponent(a.id)}`} title={a.name} meta={dots(a.returned ? `Faltou: ${a.returned}` : null, a.company)} badge={<AskBadge ask={a} />} strong />
            ))}
          </RowList>
        </Section>
      ) : null}
      {tickets.length ? (
        <Section title="Respostas do escritório" action={more(tickets.length, `${home}/solicitacoes`)}>
          <RowList>
            {tickets.slice(0, SHOWN).map((t) => (
              <RowLink key={t.id} href={`${home}/solicitacoes/${t.id}`} icon={<KindIcon kind={t.kind} />} title={t.subject} meta={dots(t.dayText, t.company)} badge={<TicketBadge ticket={t} />} strong={t.unread} />
            ))}
          </RowList>
        </Section>
      ) : null}
      {news.length ? (
        <Section title="Novos documentos" count={news.length} action={more(news.length, `${home}/documentos`)}>
          <RowList>
            {news.slice(0, SHOWN).map((d) => (
              <RowLink key={d.id} href={`${home}/documentos/${d.id}`} icon={<FileText />} title={d.title} meta={dots(d.folder, d.dayText, d.company)} strong />
            ))}
          </RowList>
        </Section>
      ) : null}
      {!asks.length && !toPay.length && !news.length && !tickets.length ? <Nothing icon={<CheckCheck />} title="Tudo em dia" description="Nada para enviar nem para pagar agora." /> : null}
      <div className="grid gap-2.5 sm:grid-cols-2">
        <Link href={`${home}/enviar`} className={appButton("outline", "min-h-14 bg-surface")}>
          <Upload /> Enviar documento
        </Link>
        <Link href={`${home}/solicitacoes/nova`} className={appButton("outline", "min-h-14 bg-surface")}>
          <MessageCirclePlus /> Pedir algo ao escritório
        </Link>
      </div>
      {ctx.preview ? null : <SetupCard slug={office} pushKey={pushKey()} />}
    </>
  );
}
