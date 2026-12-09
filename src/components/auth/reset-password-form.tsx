"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Lock } from "lucide-react";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { AuthCard } from "./auth-card";
import { SessionError, authErrorMessage, completePasswordReset, readAuthFragment, type ResetProgress } from "./session-client";

const MIN_LENGTH = 8;
const LINK_INVALID = "Link inválido ou expirado. Peça um novo em “Esqueci minha senha” ou “Ativar minha conta”.";
const SAVED_NO_SESSION = "Sua nova senha foi salva. Entre com ela na tela de login.";
const SAVED_RETRY = "Sua nova senha foi salva, mas não foi possível entrar agora. Toque em “Entrar” para tentar de novo, sem recarregar esta página.";
const SAVED_REFUSED = "Sua nova senha foi salva, mas não foi possível entrar.";

type LinkState = { status: "lendo" } | { status: "invalido"; message: string } | { status: "ok"; accessToken: string; refreshToken: string };

/**
 * Definição de senha pelo link do e-mail (ativação de conta e "Esqueci minha senha"). O Supabase Auth devolve o
 * token no fragmento da URL; com a senha gravada, a pessoa já entra no INTEROS (sem digitar a senha de novo).
 */
export function ResetPasswordForm() {
  const router = useRouter();
  const [link, setLink] = React.useState<LinkState>({ status: "lendo" });
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  // A senha já foi gravada numa tentativa anterior? (aí "tentar de novo" só refaz a entrada, sem gravar outra vez)
  const progress = React.useRef<ResetProgress>({ saved: false });
  // Espelho de progress.saved para a tela: com a senha gravada, os campos travam (a nova tentativa não troca a senha).
  const [saved, setSaved] = React.useState(false);
  // Entrada concluída: ir para o Meu Dia não pode disparar a pergunta de sair da página.
  const entered = React.useRef(false);

  React.useEffect(() => {
    const fragment = readAuthFragment();
    // Tira o token da barra de endereço (histórico, compartilhamento de tela).
    window.history.replaceState(null, "", window.location.pathname);
    // Leitura única do fragmento ao montar: o estado depende de window, indisponível na renderização do servidor.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (fragment.error || !fragment.accessToken || !fragment.refreshToken) setLink({ status: "invalido", message: LINK_INVALID });
    else setLink({ status: "ok", accessToken: fragment.accessToken, refreshToken: fragment.refreshToken });
  }, []);

  // Senha gravada e entrada ainda pendente: o navegador pergunta antes de recarregar ou fechar (a sessão do link só
  // existe nesta página; sem ela, o corte das outras sessões fica para a próxima entrada da pessoa neste navegador —
  // ver markPendingCut).
  React.useEffect(() => {
    if (!saved || link.status !== "ok") return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!entered.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saved, link.status]);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading || link.status !== "ok") return;
    if (password.length < MIN_LENGTH) return setError(`A senha deve ter pelo menos ${MIN_LENGTH} caracteres.`);
    if (password !== confirm) return setError("As senhas não conferem.");
    setLoading(true);
    setError(null);
    try {
      // Entra pedindo para encerrar as outras sessões desta pessoa (quem sabia a senha antiga sai).
      const outcome = await completePasswordReset(getSupabaseBrowser().auth, link, password, progress.current);
      if (outcome !== "entrou") {
        setLink({ status: "invalido", message: outcome === "link_invalido" ? LINK_INVALID : SAVED_NO_SESSION });
        return;
      }
      entered.current = true;
      // Cada público cai na sua área (o servidor decidiu: equipe interna → Meu Dia; parceiro → Portal do Contador).
      router.replace(progress.current.destination ?? "/");
      router.refresh();
    } catch (err) {
      const message = authErrorMessage(err, "Não foi possível definir a senha. Tente novamente.");
      setLoading(false);
      if (!progress.current.saved) return setError(message);
      setSaved(true);
      // Recusa definitiva depois de gravar a senha (ex.: usuário desativado, sessões encerradas agora há pouco): a
      // sessão do link foi descartada, então o caminho é a tela de login com a senha nova.
      if (err instanceof SessionError && !err.retryable) return setLink({ status: "invalido", message: `${SAVED_REFUSED} ${message}` });
      // Erro do servidor, rede ou token vencido no caminho: a sessão do link continua só nesta página (recarregar a
      // perderia, e o corte ficaria para a próxima entrada neste navegador). "Entrar" refaz a entrada sem gravar a
      // senha de novo.
      setError(SAVED_RETRY);
    }
  };

  return (
    <AuthCard title="Definir nova senha" description="Escolha a senha que você vai usar para entrar no INTEROS.">
      {link.status === "invalido" ? (
        <p role="alert" className="rounded-lg border border-danger/35 bg-danger-soft px-3 py-2 text-sm text-danger-fg">
          {link.message}
        </p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <FormField label="Nova senha" htmlFor="new-password" hint={`Mínimo de ${MIN_LENGTH} caracteres.`}>
            <Input
              id="new-password"
              type={show ? "text" : "password"}
              autoComplete="new-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              leadingIcon={<Lock />}
              className="h-12 rounded-xl text-[15px]"
              disabled={link.status !== "ok" || saved}
              autoFocus
              trailing={
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  aria-label={show ? "Ocultar senha" : "Mostrar senha"}
                  className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-foreground"
                >
                  {show ? <EyeOff /> : <Eye />}
                </button>
              }
            />
          </FormField>
          <FormField label="Confirme a senha" htmlFor="confirm-password">
            <Input
              id="confirm-password"
              type={show ? "text" : "password"}
              autoComplete="new-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              leadingIcon={<Lock />}
              className="h-12 rounded-xl text-[15px]"
              disabled={link.status !== "ok" || saved}
            />
          </FormField>
          {error ? (
            <p role="alert" className="rounded-lg border border-danger/35 bg-danger-soft px-3 py-2 text-sm text-danger-fg">
              {error}
            </p>
          ) : null}
          <Button type="submit" size="lg" loading={loading} disabled={link.status !== "ok"} className="h-12 w-full rounded-xl text-base">
            {saved ? "Entrar" : "Salvar e entrar"}
            {!loading ? <ArrowRight /> : null}
          </Button>
        </form>
      )}
      <div className="mt-6 border-t border-border-strong pt-4 text-center">
        <Link href="/login" className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-brand-fg underline-offset-4 hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> Voltar para o login
        </Link>
      </div>
    </AuthCard>
  );
}
