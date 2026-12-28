import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CheckCheck } from "lucide-react";
import { appPath } from "@/domain/partners/client-app";
import type { Bill } from "@/domain/partners/office-charges";
import { formatCurrency } from "@/lib/format";
import { qrSvg } from "@/lib/qr";
import { requireAppPage } from "@/server/auth/app-session";
import { getBills } from "@/server/client-app/data";
import { PayBadge } from "@/components/client-app/badges";
import { PayAllBox } from "@/components/client-app/bills";
import { Fold, Nothing, PageTitle, RowLink, RowList, Section } from "@/components/client-app/ui";

export const metadata: Metadata = { title: "Pagamentos ao escritório" };

/** O que cada empresa deve ao escritório e o que já pagou (Financeiro do escritório, seção 8.6). */
export default async function AppBillsPage({ params }: { params: Promise<{ office: string }> }) {
  const { office } = await params;
  const ctx = await requireAppPage(office);
  const bills = await getBills(ctx);
  if (!bills) notFound();
  const { companies, payee } = bills;
  const rows = (list: readonly Bill[], done = false) => (
    <RowList>
      {list.map((b) => (
        <RowLink key={b.id} href={appPath(office, `/pagamentos/${b.id}`)} title={b.title} meta={done ? `${formatCurrency(b.amount)} · ${b.stateText}` : formatCurrency(b.amount)} badge={done ? undefined : <PayBadge pay={{ state: b.state, dueText: b.stateText }} />} strong={!done} />
      ))}
    </RowList>
  );
  return (
    <>
      <PageTitle back={{ href: appPath(office), label: "Início" }} title="Pagamentos ao escritório" description={companies.length && !companies.some((c) => c.now.length) ? "Nada para pagar agora." : undefined} />
      {companies.length ? null : <Nothing icon={<CheckCheck />} title="Nenhuma conta por aqui" description="Quando houver algo para pagar ao escritório, aparece nesta tela." />}
      {await Promise.all(
        companies.map(async ({ id, name, now, later, checking, all, paid }) => {
          const late = now[0]?.state === "vencida";
          return (
            <div key={id} className="flex flex-col gap-6">
              {ctx.clients.length > 1 ? <p className="border-b border-border pb-2 text-xl font-semibold text-foreground">{name}</p> : null}
              {now.length ? (
                <Section title={late ? "Em atraso" : "Para pagar"} count={now.length}>
                  {all ? <PayAllBox slug={office} ids={all.ids} amount={all.amount} late={late} pix={all.pix && payee ? { code: all.pix, qr: await qrSvg(all.pix), payee } : undefined} readOnly={Boolean(ctx.preview)} /> : null}
                  {rows(now)}
                </Section>
              ) : null}
              {later.length ? <Section title="Ainda vai vencer">{rows(later)}</Section> : null}
              {checking.length ? <Section title="Em conferência">{rows(checking)}</Section> : null}
              {paid.length ? (
                <Fold title="Pagas nos últimos 12 meses" count={paid.length} open={companies.length === 1}>
                  {rows(paid, true)}
                </Fold>
              ) : null}
            </div>
          );
        }),
      )}
    </>
  );
}
