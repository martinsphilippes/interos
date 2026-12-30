"use client";

/**
 * Ligar um número do WhatsApp (seção 8.9): a ida à página da Meta, a volta e a escolha do número. A autorização acontece
 * inteira na página dela; para cá volta só um código, que o servidor troca pela chave da conta.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, CreditCard, ExternalLink, KeyRound, Smartphone, type LucideIcon } from "lucide-react";
import { CHAT_PRICES, FREE_REPLIES } from "@/domain/partners/office-chat";
import type { ChannelView, ConnectReply } from "@/server/accountant-portal/chat-settings";
import { formatDecimal, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { TransferError, readJson, request } from "@/components/files/stored-file-transfer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogError, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { CHAT_API, CHAT_SETTINGS_PATH, META_MANAGER } from "./chat-path";
import { useRaise, useRun, type PortalAction } from "./use-run";

/** O que a Meta pôs no endereço da volta. desistiu: a pessoa saiu da página dela antes do fim. */
export type MetaReturn = { code: string; state: string } | "desistiu";

type Step =
  /** `why`: por que é preciso passar pela Meta outra vez. */
  | { at: "comeco"; why?: string }
  | { at: "conferindo" }
  | { at: "escolher"; found: ChannelView[] }
  | { at: "codigo"; number: ChannelView; history: boolean; message: string }
  | { at: "ligado"; number: ChannelView; history: boolean; templates: number }
  | { at: "erro"; message: string };

const send = <T,>(method: "POST" | "PUT", body: object): Promise<T> =>
  request(`${CHAT_API}/numeros`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, (r) => readJson<T>(r));

/** O código da Meta vale uma vez: cada volta é conferida uma vez só, mesmo que a tela monte de novo. */
const returns = new Map<string, Promise<ChannelView[]>>();
function finish(officeId: string, { code, state }: { code: string; state: string }): Promise<ChannelView[]> {
  const asked = returns.get(code) ?? send<ChannelView[]>("POST", { officeId, code, state });
  returns.set(code, asked);
  return asked;
}

/** As conversas antigas se pedem uma vez por autorização, e só as de número que está no celular. */
const bringsHistory = (n: ChannelView): boolean => Boolean(n.onApp) && (!n.history || n.history.state === "falhou");

export function useConnect(officeId: string, start: PortalAction<{ url: string }>, back?: MetaReturn) {
  const router = useRouter();
  const raise = useRaise();
  // Só o endereço com que a tela abriu interessa: ele é limpo em seguida.
  const [returned] = React.useState(back);
  const [step, setStep] = React.useState<Step | null>(() =>
    !returned ? null : returned === "desistiu" ? { at: "erro", message: "A autorização parou antes do fim, na página da Meta. Nada foi guardado." } : { at: "conferindo" },
  );
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const leave = useRun(start, () => undefined, undefined, async () => undefined);
  const [leaving, setLeaving] = React.useState(false);

  // Se a janela foi fechada no meio, ela não abre sozinha de novo: o número achado aparece na lista.
  const settle = (next: Step) => setStep((now) => (now?.at === "conferindo" ? next : now));
  const arrived = React.useEffectEvent((found: ChannelView[]) => {
    settle({ at: "escolher", found });
    router.refresh();
  });
  const refused = React.useEffectEvent((error: unknown) => {
    if (!(error instanceof TransferError)) return raise(error);
    settle({ at: "erro", message: error.message });
  });
  React.useEffect(() => {
    if (!returned) return;
    // Recarregar a página com o código no endereço mandaria outra vez um que já foi gasto.
    window.history.replaceState(null, "", CHAT_SETTINGS_PATH);
    if (returned === "desistiu") return;
    let here = true;
    finish(officeId, returned).then(
      (found) => here && arrived(found),
      (error) => here && refused(error),
    );
    return () => {
      here = false;
    };
  }, [officeId, returned]);

  React.useEffect(() => {
    // Quem volta da Meta pela seta do navegador encontra a tela como a deixou, com o botão ainda carregando.
    const onShow = (e: PageTransitionEvent) => e.persisted && setLeaving(false);
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const show = (next: Step | null) => {
    setProblem(null);
    leave.setError(null);
    setStep(next);
  };
  const connect = async (number: ChannelView, history: boolean, pin?: string) => {
    setBusy(true);
    setProblem(null);
    try {
      const reply = await send<ConnectReply>("PUT", { officeId, id: number.id, history, pin });
      if (reply.state === "ligado") {
        show({ at: "ligado", number, history, templates: reply.templates });
        router.refresh();
      } else if (reply.state === "autorizar") show({ at: "comeco", why: reply.message });
      else if (pin) setProblem(reply.message);
      else show({ at: "codigo", number, history, message: reply.message });
    } catch (error) {
      if (!(error instanceof TransferError)) return raise(error);
      setProblem(error.message);
    } finally {
      setBusy(false);
    }
  };
  return {
    officeId,
    step,
    busy,
    problem: problem ?? leave.error,
    leaving: leaving || leave.pending,
    connect,
    close: () => show(null),
    open: () => show({ at: "comeco" }),
    /** Vai para a página da Meta. */
    go: () =>
      leave.run({ officeId }, null, ({ url }) => {
        setLeaving(true);
        window.location.assign(url);
      }),
    /** Liga um número que já se conhece. Sem nada para escolher, começa na hora. */
    again: (number: ChannelView) => {
      if (!number.authorized) return show({ at: "comeco", why: `Para ligar ${number.phone}, autorize outra vez na página da Meta.` });
      show({ at: "escolher", found: [number] });
      if (!bringsHistory(number)) void connect(number, false);
    },
  };
}
export type Connect = ReturnType<typeof useConnect>;

type Standards = PortalAction<{ created: number; problem?: string }>;

export function ConnectDialog({ link, standards }: { link: Connect; standards: Standards }) {
  const { step } = link;
  return (
    <Dialog open={step !== null} onOpenChange={(open) => !open && !link.busy && link.close()}>
      <DialogContent>
        {step?.at === "comeco" ? <Before link={link} why={step.why} /> : null}
        {step?.at === "conferindo" ? <Checking /> : null}
        {step?.at === "escolher" ? <Choose link={link} found={step.found} /> : null}
        {step?.at === "codigo" ? <Code link={link} step={step} /> : null}
        {step?.at === "ligado" ? <Done link={link} step={step} standards={standards} /> : null}
        {step?.at === "erro" ? <Failed link={link} message={step.message} /> : null}
      </DialogContent>
    </Dialog>
  );
}

const TIPS: { icon: LucideIcon; title: string; text: string }[] = [
  {
    icon: Smartphone,
    title: "O celular do escritório na mão",
    text: "Com o WhatsApp Business atualizado, porque a Meta confirma por ele. Quem usa o WhatsApp comum troca pelo Business no mesmo aparelho, de graça, e as conversas vão junto. Um número sem WhatsApp também serve: a Meta confirma por SMS ou ligação.",
  },
  { icon: KeyRound, title: "O Facebook de quem administra a empresa", text: "Se a empresa ainda não tem conta na Meta, ela é criada no caminho." },
  {
    icon: CreditCard,
    title: "Um cartão do escritório",
    text: `Quem cobra as mensagens é a Meta, direto do escritório. As primeiras ${formatNumber(FREE_REPLIES)} respostas do mês são grátis; as outras, e os avisos que começam uma conversa, custam R$ ${formatDecimal(CHAT_PRICES.servico, 3)} cada.`,
  },
];

function Before({ link, why }: { link: Connect; why?: string }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Ligar um número</DialogTitle>
        <DialogDescription>Você autoriza na página da Meta, a dona do WhatsApp, e volta para cá para escolher o número.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        {why ? (
          <p role="status" className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
            {why}
          </p>
        ) : null}
        <ul className="flex flex-col gap-3">
          {TIPS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex gap-3">
              <Icon className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{title}</p>
                <p className="text-sm text-muted">{text}</p>
              </div>
            </li>
          ))}
        </ul>
        <p className="rounded-lg bg-surface-hover px-3 py-2 text-sm text-foreground">O WhatsApp do celular continua funcionando como sempre, com as mesmas conversas. Os grupos ficam só nele.</p>
      </DialogBody>
      <DialogError message={link.problem} />
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button variant="outline" onClick={link.close}>
          Agora não
        </Button>
        <Button onClick={link.go} loading={link.leaving}>
          Continuar na Meta <ExternalLink />
        </Button>
      </DialogFooter>
    </>
  );
}

function Checking() {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Conferindo com a Meta</DialogTitle>
        <DialogDescription>Leva alguns segundos. Deixe esta página aberta.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex justify-center py-8">
        <Spinner size="lg" />
      </DialogBody>
    </>
  );
}

function Failed({ link, message }: { link: Connect; message: string }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>O número não foi ligado</DialogTitle>
        <DialogDescription>Dá para tentar de novo agora mesmo.</DialogDescription>
      </DialogHeader>
      <DialogBody className="py-3">
        <FormError message={link.problem ?? message} />
      </DialogBody>
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button variant="outline" onClick={link.close}>
          Fechar
        </Button>
        <Button autoFocus onClick={link.go} loading={link.leaving}>
          Tentar de novo na Meta <ExternalLink />
        </Button>
      </DialogFooter>
    </>
  );
}

function Choose({ link, found }: { link: Connect; found: ChannelView[] }) {
  const free = found.filter((n) => n.status !== "ativo");
  // O que já foi do escritório vem escolhido: na maior parte das vezes, é ele que se quer de volta.
  const [picked, setPicked] = React.useState(() => (free.find((n) => n.status === "caiu") ?? free.find((n) => n.connectedAt) ?? free[0])?.id);
  const [history, setHistory] = React.useState(true);
  const number = free.find((n) => n.id === picked);
  if (!number) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Tudo certo</DialogTitle>
          <DialogDescription>{found.length === 1 ? `${found[0].phone} já estava ligado` : "Os números desta conta já estavam ligados"}, e o acesso foi renovado.</DialogDescription>
        </DialogHeader>
        <DialogFooter className="max-md:[&_button]:h-11">
          <Button autoFocus onClick={link.close}>
            Concluir
          </Button>
        </DialogFooter>
      </>
    );
  }
  const brings = bringsHistory(number);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{found.length === 1 ? `Ligar ${number.phone}` : "Qual número ligar?"}</DialogTitle>
        <DialogDescription>A equipe passa a ler e a responder as mensagens dele por aqui.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        <fieldset disabled={link.busy} className="flex flex-col gap-2">
          <legend className="sr-only">Número</legend>
          {found.map((n) => (
            <NumberChoice key={n.id} number={n} chosen={n.id === picked} onChoose={() => setPicked(n.id)} />
          ))}
        </fieldset>
        {brings ? (
          <Checkbox
            checked={history}
            disabled={link.busy}
            onCheckedChange={(on) => setHistory(on === true)}
            label="Trazer as conversas dos últimos seis meses"
            description="Chegam aos poucos. As de quem não está no cadastro de clientes só você vê, até liberar para a equipe."
          />
        ) : null}
      </DialogBody>
      <DialogError message={link.problem} />
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button variant="outline" onClick={link.close} disabled={link.busy}>
          Agora não
        </Button>
        <Button autoFocus onClick={() => link.connect(number, brings && history)} loading={link.busy}>
          {link.busy ? "Ligando" : "Ligar"}
        </Button>
      </DialogFooter>
    </>
  );
}

function NumberChoice({ number: n, chosen, onChoose }: { number: ChannelView; chosen: boolean; onChoose: () => void }) {
  const on = n.status === "ativo";
  return (
    <label
      className={cn(
        "flex min-h-11 flex-col gap-0.5 rounded-lg border px-3 py-2 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-brand/40",
        on ? "border-border bg-surface-hover" : chosen ? "cursor-pointer border-brand bg-brand-soft" : "cursor-pointer border-border-strong hover:bg-surface-hover",
      )}
    >
      <input type="radio" name="numero" className="sr-only" checked={chosen} disabled={on} onChange={onChoose} />
      <span className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium text-foreground">
        {n.phone}
        {on ? (
          <Badge variant="success" size="sm">
            Já está ligado
          </Badge>
        ) : null}
      </span>
      <span className="text-xs text-muted [overflow-wrap:anywhere]">{[n.name, n.onApp ? "continua no celular" : "sem WhatsApp no celular: só o ConnectInter recebe as mensagens dele"].filter(Boolean).join(" · ")}</span>
    </label>
  );
}

function Code({ link, step }: { link: Connect; step: Extract<Step, { at: "codigo" }> }) {
  const [pin, setPin] = React.useState("");
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void link.connect(step.number, step.history, pin);
      }}
    >
      <DialogHeader>
        <DialogTitle>Falta o código de {step.number.phone}</DialogTitle>
        <DialogDescription>{step.message}</DialogDescription>
      </DialogHeader>
      <DialogBody className="py-3">
        <FormField label="Código de seis números" htmlFor="ci-pin" required error={link.problem ?? undefined} hint="É o que o WhatsApp deste número pedia de vez em quando. Se outra empresa cuidava dele, peça a ela.">
          <Input id="ci-pin" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} inputMode="numeric" autoComplete="off" maxLength={6} invalid={Boolean(link.problem)} autoFocus />
        </FormField>
      </DialogBody>
      <DialogFooter className="max-md:[&_button]:h-11">
        <Button type="button" variant="outline" onClick={link.close} disabled={link.busy}>
          Agora não
        </Button>
        <Button type="submit" loading={link.busy} disabled={pin.length !== 6}>
          Ligar
        </Button>
      </DialogFooter>
    </form>
  );
}

function Done({ link, step, standards }: { link: Connect; step: Extract<Step, { at: "ligado" }>; standards: Standards }) {
  const { number, history, templates } = step;
  const [stuck, setStuck] = React.useState<string | null>(null);
  const make = useRun(standards, ({ problem }) => (problem ? setStuck(problem) : link.close()));
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <CircleCheck className="size-5 shrink-0 text-success-fg" aria-hidden /> {number.phone} está ligado
        </DialogTitle>
        <DialogDescription>O que chegar nele aparece em Conversas, para a equipe toda.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3 py-3 text-sm text-foreground">
        {history ? <p>As conversas antigas chegam aos poucos. O andamento aparece nesta tela.</p> : null}
        {number.onApp ? <p>O WhatsApp do computador e os outros aparelhos conectados podem ter saído: conecte de novo pelo celular.</p> : null}
        {templates ? (
          <>
            <p>
              <span className="font-medium">Confira o cartão.</span> Sem ele, a Meta recusa os avisos e os documentos fora das 24 horas.{" "}
              <a href={META_MANAGER} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-fg underline underline-offset-2">
                Abrir o Gerenciador do WhatsApp
              </a>
            </p>
            <p>
              <span className="font-medium">Mande os modelos.</span> Para começar uma conversa, ou responder depois de 24 horas, o WhatsApp só aceita textos que a Meta aprovou.{" "}
              {templates === 1 ? "Um já está escrito" : `${formatNumber(templates)} já estão escritos`}, com o nome do escritório.
            </p>
          </>
        ) : null}
      </DialogBody>
      <DialogError message={make.error ?? stuck} />
      <DialogFooter className="max-md:[&_button]:h-11">
        {templates ? (
          <>
            <Button variant="outline" onClick={link.close} disabled={make.pending}>
              Agora não
            </Button>
            <Button
              autoFocus
              loading={make.pending}
              onClick={() => {
                setStuck(null);
                make.run({ officeId: link.officeId, channelId: number.id }, ({ problem }) => (problem ? null : "Modelos mandados para a análise da Meta"));
              }}
            >
              {stuck ? "Tentar de novo" : "Mandar os modelos"}
            </Button>
          </>
        ) : (
          <Button autoFocus onClick={link.close}>
            Concluir
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
