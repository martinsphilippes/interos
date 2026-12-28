import { cache } from "react";
import type { Metadata, Viewport } from "next";
import { CheckCheck, LinkIcon, MessageCircle, SearchX } from "lucide-react";
import { openCharge } from "@/server/partners/finance-charges";
import { appPath, appTheme, officeWhatsappHref } from "@/domain/partners/client-app";
import type { Bill } from "@/domain/partners/office-charges";
import { formatCurrency } from "@/lib/format";
import { qrSvg } from "@/lib/qr";
import { cn } from "@/lib/utils";
import { AppColors } from "@/components/client-app/colors";
import { CopyCode } from "@/components/client-app/copy-code";
import { PixToPay } from "@/components/client-app/pix";
import { Note, Nothing, PageTitle, Panel, Section, appButton } from "@/components/client-app/ui";

/** Sempre na hora: mostra o que está em aberto agora, e não quando a mensagem foi mandada. */
export const dynamic = "force-dynamic";

type Params = Promise<{ token: string }>;

/** O título, a cor e a página usam a mesma leitura. */
const load = cache((token: string) => openCharge(token));

const INVALID = "Este link não está mais disponível";

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const charge = await load((await params).token);
  return {
    // Aparece na prévia do WhatsApp: quem recebe reconhece o escritório. O valor não: a prévia fica na conversa.
    title: { absolute: charge ? `Pagamento a ${charge.officeName}` : INVALID },
    description: charge ? "Toque para ver a conta e pagar com Pix." : undefined,
    robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
    // O token está no endereço.
    referrer: "no-referrer",
  };
}

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  const charge = await load((await params).token);
  return { themeColor: appTheme(charge?.app?.color ?? "").brand, colorScheme: "light" };
}

const counted = (n: number, late: boolean) => (n === 1 ? `1 conta ${late ? "em atraso" : "em aberto"}` : `${n} contas ${late ? "em atraso" : "em aberto"}`);

/** O que um cliente deve ao escritório contábil dele, com o Pix direto para a chave do escritório (Financeiro, seção 8.6). */
export default async function ChargePage({ params }: { params: Params }) {
  const charge = await load((await params).token);
  if (!charge)
    return (
      <Frame>
        <main className="flex flex-1 items-center justify-center p-4">
          <Nothing as="h1" icon={<LinkIcon />} title={INVALID} description="Confira se o endereço foi copiado inteiro ou peça um novo ao seu contador." />
        </main>
      </Frame>
    );
  const { app, payee, now, later, checking, all } = charge;
  const late = now[0]?.state === "vencida";
  const [only] = now.length === 1 ? now : [];
  const code = all ? all.pix : only?.pix;
  const whatsapp = app && officeWhatsappHref(app, `Olá! Aqui é da ${charge.clientName}. Segue o comprovante do pagamento.`);
  return (
    <Frame color={app?.color}>
      <header className="bg-[var(--app-brand)] text-[var(--app-on-brand)] shadow-card">
        <div className="mx-auto flex min-h-16 w-full max-w-2xl items-center gap-3 px-4 py-3">
          {app?.logoVersion ? (
            // Logo já reduzida pelo próprio app: o otimizador de imagens não se aplica.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`${appPath(app.id, "/logo")}?v=${app.logoVersion}`} alt="" className="h-10 max-w-28 shrink-0 rounded-lg bg-white object-contain p-1" />
          ) : null}
          <p className="min-w-0 text-lg font-semibold leading-snug [overflow-wrap:anywhere]">{charge.officeName}</p>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-6">
        <PageTitle title={<span className="[overflow-wrap:anywhere]">{charge.clientName}</span>} description={now.length ? counted(now.length, late) : undefined} />
        {now.length ? (
          <Panel className="flex flex-col gap-5 p-5">
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
              <div className="min-w-0">
                <p className="text-lg font-semibold text-foreground [overflow-wrap:anywhere]">{only ? only.title : late ? "Total em atraso" : "Total"}</p>
                {only ? <StateText bill={only} /> : null}
              </div>
              <p className="text-3xl font-semibold tabular-nums text-foreground">{formatCurrency(all ? all.amount : only!.amount)}</p>
            </div>
            {only?.denied ? <Denied /> : null}
            {code && payee ? <PixToPay code={code} qr={await qrSvg(code)} payee={payee} /> : <Note>O escritório ainda não informou a chave Pix. Fale com ele para combinar o pagamento.</Note>}
          </Panel>
        ) : (
          <Nothing icon={<CheckCheck />} title="Nada para pagar agora" description={checking.length ? "O escritório ainda vai conferir o pagamento avisado." : "Não há conta em aberto com o escritório."} />
        )}
        {all ? (
          <Section title={code ? "Ou pague uma de cada vez" : "Contas"}>
            <Bills bills={now} />
          </Section>
        ) : null}
        {later.length ? (
          <Section title="Ainda vai vencer">
            <Bills bills={later} />
          </Section>
        ) : null}
        {checking.length ? (
          <Section title="Em conferência">
            <Bills bills={checking} />
          </Section>
        ) : null}
        {now.length ? (
          <section className="flex flex-col gap-3">
            <p className="text-base text-muted">
              <strong className="text-foreground">Já pagou?</strong> Mande o comprovante ao escritório: é ele quem confere e dá baixa.
            </p>
            {whatsapp ? (
              <a href={whatsapp} target="_blank" rel="noreferrer" className={appButton("outline", "self-start bg-surface")}>
                <MessageCircle /> Mandar o comprovante
              </a>
            ) : null}
          </section>
        ) : null}
      </main>
      <footer className="border-t border-border px-4 py-5 text-center text-sm text-muted">
        <p>O dinheiro vai direto para a conta do escritório.</p>
        <p className="mt-1">Enviado pelo Portal do Contador da Intercert</p>
      </footer>
    </Frame>
  );
}

function Frame({ color, children }: { color?: string; children: React.ReactNode }) {
  return (
    <div className="client-app flex min-h-dvh flex-1 flex-col bg-canvas text-foreground">
      <AppColors color={color} />
      {children}
    </div>
  );
}

const StateText = ({ bill }: { bill: Bill }) => <p className={cn("text-base", bill.state === "vencida" ? "font-medium text-danger-fg" : bill.state === "hoje" ? "font-medium text-warning-fg" : "text-muted")}>{bill.stateText}</p>;

/** O escritório conferiu o aviso do cliente e não achou o dinheiro. */
const Denied = () => (
  <Note tone="warning" icon={<SearchX aria-hidden />}>
    O escritório conferiu e não achou este pagamento.
  </Note>
);

function Bills({ bills }: { bills: readonly Bill[] }) {
  return (
    <Panel>
      <ul className="divide-y divide-border">
        {bills.map((b) => (
          <li key={b.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
            <div className="flex min-w-0 flex-1 items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-base font-medium leading-snug text-foreground [overflow-wrap:anywhere]">{b.title}</p>
                <StateText bill={b} />
              </div>
              <p className="shrink-0 text-lg font-semibold tabular-nums text-foreground">{formatCurrency(b.amount)}</p>
            </div>
            {b.denied ? <Denied /> : null}
            {b.pix ? <CopyCode small code={b.pix} about={b.title} className="sm:w-52" /> : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
