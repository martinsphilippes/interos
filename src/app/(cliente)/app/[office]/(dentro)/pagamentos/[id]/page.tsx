import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { appPath } from "@/domain/partners/client-app";
import { qrSvg } from "@/lib/qr";
import { requireAppPage } from "@/server/auth/app-session";
import { getBill } from "@/server/client-app/data";
import { BillBox } from "@/components/client-app/bills";
import { PageTitle } from "@/components/client-app/ui";

export const metadata: Metadata = { title: "Pagamento ao escritório" };

export default async function AppBillPage({ params }: { params: Promise<{ office: string; id: string }> }) {
  const { office, id } = await params;
  const ctx = await requireAppPage(office);
  const bill = await getBill(ctx, id);
  if (!bill) notFound();
  const { pix, payee } = bill;
  return (
    <>
      <PageTitle back={{ href: appPath(office, "/pagamentos"), label: "Pagamentos ao escritório" }} title={<span className="[overflow-wrap:anywhere]">{bill.title}</span>} description={bill.company} />
      <BillBox slug={office} bill={bill} pix={pix && payee ? { code: pix, qr: await qrSvg(pix), payee } : undefined} receiptHref={appPath(office, `/solicitacoes/nova?tipo=pagamento&conta=${bill.id}`)} readOnly={Boolean(ctx.preview)} />
    </>
  );
}
