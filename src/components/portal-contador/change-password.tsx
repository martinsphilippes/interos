"use client";

import * as React from "react";
import { flushSync } from "react-dom";
import { unstable_rethrow, useRouter } from "next/navigation";
import { isNewVersionError } from "@/lib/version";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import type { ActionResult } from "@/domain/types";
import { PASSWORD_MIN_LENGTH, passwordProblem } from "@/domain/partners/password";
import { PORTAL_HOME } from "@/domain/partners/redirects";
import { AuthCard } from "@/components/auth/auth-card";
import { LogoutButton } from "@/components/auth/logout-button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";

/**
 * Com "mostrar senha", o campo vira texto: sem isto, o teclado do iPad/iPhone põe maiúscula na primeira letra e corrige
 * palavras, e a senha gravada não é a que a pessoa acha que digitou.
 */
const NO_AUTOCORRECT = { autoCapitalize: "none", autoCorrect: "off", spellCheck: false } as const;

const NO_CONNECTION = "Não foi possível falar com o servidor. Verifique sua internet e tente novamente.";

/**
 * Chama a ação do servidor. Se o pedido não chegou (internet caiu no meio, por exemplo), devolve o aviso de conexão
 * para o formulário, em vez de a tela inteira virar a de erro. Seguem o caminho deles: os desvios do próprio Next
 * (redirecionamento para o login com a sessão expirada) e a troca de versão com a tela aberta (a tela de erro avisa e
 * recarrega sozinha, ver src/lib/version.ts). Só a chamada fica aqui dentro: o que roda depois do sucesso não vira aviso.
 */
async function callAction<T>(call: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await call();
  } catch (err) {
    unstable_rethrow(err);
    if (isNewVersionError(err)) throw err;
    return { ok: false, error: NO_CONNECTION };
  }
}

/** Grava a senha da própria pessoa (savePortalPasswordAction): sem `currentPassword` só no primeiro acesso. */
export type SavePasswordAction = (input: { password: string; currentPassword?: string }) => Promise<ActionResult<null>>;
/** Segue com a senha provisória no primeiro acesso (keepPortalPasswordAction). */
export type KeepPasswordAction = () => Promise<ActionResult<null>>;

/**
 * Formulário de senha do portal, sem e-mail. Com `requireCurrent`, pede a senha atual (troca em Perfil e segurança); sem
 * ele, é o primeiro acesso depois da senha provisória. O campo oculto com o e-mail ajuda o gerenciador de senhas do
 * navegador a guardar a senha nova no login certo. `footer` recebe o botão de salvar e se o envio está em andamento.
 */
function PasswordForm({
  email,
  requireCurrent,
  submitLabel,
  disabled = false,
  leaving = false,
  errorState,
  onSubmit,
  footer,
}: {
  email: string;
  requireCurrent: boolean;
  submitLabel: string;
  /** Outra ação em andamento: o botão de salvar fica travado. */
  disabled?: boolean;
  /** Já salvou e o portal está carregando: o botão de salvar continua girando até a página sair. */
  leaving?: boolean;
  /** Erro controlado por quem usa o formulário, para outro botão mostrar o erro dele no mesmo lugar. */
  errorState?: [string | null, (message: string | null) => void];
  onSubmit: (values: { password: string; currentPassword?: string }) => Promise<string | null>;
  footer: (submit: React.ReactNode, pending: boolean) => React.ReactNode;
}) {
  const [current, setCurrent] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [show, setShow] = React.useState(false);
  const ownError = React.useState<string | null>(null);
  const [error, setError] = errorState ?? ownError;
  const [pending, startTransition] = React.useTransition();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (requireCurrent && !current) return setError("Informe a senha atual.");
    const problem = passwordProblem(password);
    if (problem) return setError(problem);
    if (password !== confirm) return setError("As senhas não conferem.");
    setError(null);
    startTransition(async () => {
      const failure = await onSubmit({ password, currentPassword: requireCurrent ? current : undefined });
      if (failure) setError(failure);
    });
  };

  const toggle = (
    <button type="button" onClick={() => setShow((v) => !v)} className="inline-flex size-7 items-center justify-center rounded-sm hover:bg-surface-hover" aria-label={show ? "Ocultar senha" : "Mostrar senha"}>
      {show ? <EyeOff /> : <Eye />}
    </button>
  );

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-4" noValidate>
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      {requireCurrent ? (
        <FormField label="Senha atual" htmlFor="portal-current-password" required>
          <Input
            id="portal-current-password"
            type={show ? "text" : "password"}
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
            autoFocus
            maxLength={200}
            {...NO_AUTOCORRECT}
          />
        </FormField>
      ) : null}
      <FormField label="Nova senha" htmlFor="portal-new-password" required hint={`Mínimo de ${PASSWORD_MIN_LENGTH} caracteres.`}>
        <Input
          id="portal-new-password"
          type={show ? "text" : "password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          maxLength={72}
          trailing={toggle}
          {...NO_AUTOCORRECT}
        />
      </FormField>
      <FormField label="Confirmar nova senha" htmlFor="portal-confirm-password" required>
        <Input
          id="portal-confirm-password"
          type={show ? "text" : "password"}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          maxLength={72}
          {...NO_AUTOCORRECT}
        />
      </FormField>
      <FormError message={error} />
      {footer(
        <Button type="submit" loading={pending || leaving} disabled={disabled}>
          {submitLabel}
        </Button>,
        pending,
      )}
    </form>
  );
}

/** Perfil e segurança: troca direta (senha atual + nova). Ao trocar, as outras sessões abertas caem; esta continua. */
export function ChangePasswordButton({ email, save }: { email: string; save: SavePasswordAction }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <KeyRound />
        Trocar senha
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm">
          {/* Montado só aberto: cada abertura começa com os campos limpos. */}
          {open ? (
            <>
              <DialogHeader>
                <DialogTitle>Trocar senha</DialogTitle>
                <DialogDescription>Esqueceu a senha atual? Peça à Intercert uma senha provisória.</DialogDescription>
              </DialogHeader>
              <DialogBody className="py-3">
                <PasswordForm
                  email={email}
                  requireCurrent
                  submitLabel="Trocar senha"
                  onSubmit={async (values) => {
                    const result = await callAction(() => save(values));
                    if (!result.ok) return result.error;
                    setOpen(false);
                    toast.success("Senha trocada. As outras sessões abertas foram encerradas.");
                    router.refresh();
                    return null;
                  }}
                  footer={(submitButton) => (
                    <DialogFooter className="px-0 pb-0">
                      <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                        Cancelar
                      </Button>
                      {submitButton}
                    </DialogFooter>
                  )}
                />
              </DialogBody>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Primeiro acesso com a senha provisória da Intercert: o portal só mostra esta tela até a pessoa criar a própria senha
 * ou seguir com a provisória (as ações e APIs do portal recusam o resto). Nos dois casos, segue direto para o portal.
 * Sem foco automático no campo: no iPad, ele abriria o teclado e a sugestão de senha forte do Safari antes de a pessoa
 * escolher entre criar uma senha e continuar com a atual.
 */
export function CreatePasswordScreen({ name, email, save, keep }: { name: string; email: string; save: SavePasswordAction; keep: KeepPasswordAction }) {
  const first = name.trim().split(/\s+/)[0] || name;
  const [keeping, startKeeping] = React.useTransition();
  // Um lugar só para o erro dos dois botões: seguir com a senha atual apaga o erro anterior do formulário.
  const errorState = React.useState<string | null>(null);
  const setError = errorState[1];
  // Depois de dar certo, o botão usado continua girando e o outro fica travado até o portal carregar.
  const [leaving, setLeaving] = React.useState<"save" | "keep" | null>(null);
  const [formKey, setFormKey] = React.useState(0);
  const enterPortal = (via: "save" | "keep") => {
    // Na tela antes de a navegação começar: ao seguir com a senha atual, os campos voltam vazios, para o gerenciador de
    // senhas do navegador não oferecer guardar uma senha que não foi gravada (ao salvar, ele deve guardar a nova).
    flushSync(() => {
      setLeaving(via);
      if (via === "keep") setFormKey((key) => key + 1);
    });
    // Carga completa: o layout do portal (que mostrava só esta tela) precisa ser montado de novo.
    window.location.assign(PORTAL_HOME);
  };
  const keepCurrent = () => {
    setError(null);
    startKeeping(async () => {
      const result = await callAction(keep);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      enterPortal("keep");
    });
  };
  return (
    <AuthCard title="Sua senha de acesso" description={`Olá, ${first}! Você entrou com uma senha provisória. Crie uma nova ou continue com ela.`}>
      <PasswordForm
        key={formKey}
        email={email}
        requireCurrent={false}
        submitLabel="Salvar e continuar"
        disabled={keeping || leaving === "keep"}
        leaving={leaving === "save"}
        errorState={errorState}
        onSubmit={async (values) => {
          const result = await callAction(() => save(values));
          if (!result.ok) return result.error;
          toast.success("Senha salva. Bem-vindo(a) ao Portal do Contador.");
          enterPortal("save");
          return null;
        }}
        footer={(submitButton, saving) => (
          <div className="flex flex-col gap-3">
            <div className="[&>button]:h-12 [&>button]:w-full [&>button]:rounded-xl [&>button]:text-base">{submitButton}</div>
            <Button
              type="button"
              variant="ghost"
              className="self-center"
              loading={keeping || leaving === "keep"}
              disabled={saving || leaving === "save"}
              onClick={keepCurrent}
            >
              Continuar com a senha atual
            </Button>
            <p className="text-center text-xs text-muted">Login: {email}</p>
            <div className="flex justify-center">
              <LogoutButton variant="ghost" size="sm">
                Sair
              </LogoutButton>
            </div>
          </div>
        )}
      />
    </AuthCard>
  );
}
