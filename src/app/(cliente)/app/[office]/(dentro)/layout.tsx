import { appPath } from "@/domain/partners/client-app";
import { getAppContext } from "@/server/auth/app-session";
import { pushKey } from "@/server/client-app/channels";
import { listTickets, openAsks } from "@/server/client-app/data";
import { noteVisit } from "@/server/client-app/visit";
import { AppShell } from "@/components/client-app/shell";

/** Moldura das telas de quem entrou. Quem não entrou é mandado para Entrar pela própria página (`requireAppPage`). */
export default async function InsideLayout({ children, params }: { children: React.ReactNode; params: Promise<{ office: string }> }) {
  const { office } = await params;
  const ctx = await getAppContext(office);
  if (!ctx) return children;
  noteVisit(ctx);
  const [asks, tickets] = await Promise.all([openAsks(ctx), listTickets(ctx)]);
  const { app } = ctx;
  return (
    <AppShell
      slug={app.id}
      name={app.name}
      logo={app.logoVersion ? `${appPath(app.id, "/logo")}?v=${app.logoVersion}` : undefined}
      counts={{ asks: asks.length, tickets: tickets.filter((t) => t.unread).length }}
      preview={ctx.preview ? { who: ctx.preview.personId ? ctx.person.name : ctx.clients[0].tradeName } : undefined}
      renew={ctx.renew}
      pushKey={pushKey()}
    >
      {children}
    </AppShell>
  );
}
