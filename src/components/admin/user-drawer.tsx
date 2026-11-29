"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, KeyRound, Trash2, UserCheck, UserX } from "lucide-react";
import { ROLE_KEYS, ROLE_LABELS, type DepartmentKey, type RoleKey } from "@/domain/constants";
import type { ActionResult, Department } from "@/domain/types";
import type { UserRow } from "@/server/admin/queries";
import type { AccessCatalogView, UserAccessCapabilities, UserAccessView } from "@/server/admin/access";
import type { UpdateUserInput } from "@/server/admin/schemas";
import { deleteUser, resetUserPassword, setUserActive, updateUser } from "@/server/admin/actions";
import { formatDateTime } from "@/lib/format";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { FormError } from "./form-error";
import { KeyValueEditor, recordToRows, rowsToRecord, type KeyValueRow } from "./key-value-editor";
import { ActiveIndicator, RoleBadge } from "./users-table";
import { useAdminUrl } from "./use-admin-url";
import { UserAccessPanel, type AccessEditorHandle } from "./user-access-panel";
import type { UserCentralView } from "@/server/conversations/queues";
import { saveUserCentralAction } from "@/server/conversations/actions";
import { UserCentralSection, centralFormOf, centralInputOf, type UserCentralForm } from "@/components/conversations/user-central-section";

/** O que o perfil pode fazer no drawer (calculado no servidor; as actions revalidam cada item). */
export interface UserAbilities {
  /** admin.usuarios.editar */
  edit: boolean;
  /** admin.usuarios.alterar-papel */
  changeRole: boolean;
  /** admin.acessos.gerir: atribuir/retirar o papel Administrador */
  assignAdmin: boolean;
  /** admin.usuarios.ativar */
  activate: boolean;
  /** admin.usuarios.redefinir-senha */
  resetPassword: boolean;
  /** admin.usuarios.excluir */
  remove: boolean;
  /** admin.usuarios.remuneracao.ver / .editar */
  seeSalary: boolean;
  editSalary: boolean;
}

export interface UserAccessData {
  view: UserAccessView;
  catalog: AccessCatalogView;
  caps: UserAccessCapabilities;
  neverDenied: string[];
}

export interface UserDrawerProps {
  user: UserRow | null;
  users: UserRow[];
  departments: Department[];
  abilities: UserAbilities;
  currentUserId: string;
  /** Exceções, acesso efetivo e histórico (só quando o perfil pode ver). */
  access?: UserAccessData | null;
  /** Atendimento na Central (comunicacao.canais.filas.ver; edição com .editar). */
  central?: { view: UserCentralView; canEdit: boolean } | null;
}

/** O que ainda não foi salvo no drawer (cadastro e/ou acessos). */
interface Unsaved {
  form: boolean;
  access: boolean;
}

/**
 * Drawer de edição de usuário (?usuario=<id>). Sem permissão de editar (gestor/diretoria, no padrão) só exibe os dados.
 * Fechar com alterações não salvas (cadastro ou acessos) pede confirmação, e sair da página avisa pelo navegador.
 */
export function UserDrawer({ user, users, departments, abilities, currentUserId, access, central }: UserDrawerProps) {
  const { navigate } = useAdminUrl();
  const [unsaved, setUnsaved] = React.useState<Unsaved>({ form: false, access: false });
  const [confirmClose, setConfirmClose] = React.useState(false);
  const hasUnsaved = unsaved.form || unsaved.access;
  const forceClose = () => {
    setConfirmClose(false);
    setUnsaved({ form: false, access: false });
    navigate({ usuario: null }, { replace: true });
  };
  const close = () => (hasUnsaved ? setConfirmClose(true) : forceClose());

  React.useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved]);

  const what = unsaved.form && unsaved.access ? "no cadastro e nos acessos" : unsaved.access ? "nos acessos" : "no cadastro";
  return (
    <>
      <Drawer open={Boolean(user)} onOpenChange={(open) => !open && close()}>
        <DrawerContent size="lg">
          {user ? (
            <DrawerInner
              key={`${user.id}-${user.updatedAt}`}
              user={user}
              users={users}
              departments={departments}
              abilities={abilities}
              currentUserId={currentUserId}
              access={access}
              central={central}
              onClose={close}
              onUnsavedChange={setUnsaved}
            />
          ) : null}
        </DrawerContent>
      </Drawer>
      <ConfirmDialog
        open={confirmClose}
        onOpenChange={setConfirmClose}
        title="Sair sem salvar?"
        description={`Você alterou ${user?.name ?? "este usuário"} ${what} e ainda não salvou. Se fechar agora, essas alterações serão perdidas.`}
        cancelLabel="Continuar editando"
        confirmLabel="Descartar e fechar"
        destructive
        onConfirm={forceClose}
      />
    </>
  );
}

interface FormState {
  name: string;
  role: RoleKey;
  departmentId: DepartmentKey;
  managerId: string;
  jobTitle: string;
  phone: string;
  active: boolean;
  goals: KeyValueRow[];
  baseSalary: string;
}

/** Chaves de meta já usadas por outros usuários (sugestões reais, não fixas). */
function goalSuggestions(users: UserRow[]): string[] {
  const keys = new Set<string>();
  for (const u of users) for (const k of Object.keys(u.monthlyGoals ?? {})) keys.add(k);
  return Array.from(keys).sort();
}

function DrawerInner({ user, users, departments, abilities, currentUserId, access, central, onClose, onUnsavedChange }: UserDrawerProps & { user: UserRow; onClose: () => void; onUnsavedChange: (value: Unsaved) => void }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const [confirm, setConfirm] = React.useState<"deactivate" | "reactivate" | "delete" | null>(null);
  const [passwordOpen, setPasswordOpen] = React.useState(false);
  const [initialForm] = React.useState<FormState>(() => ({
    name: user.name,
    role: user.role,
    departmentId: user.departmentId,
    managerId: user.managerId ?? "",
    jobTitle: user.jobTitle ?? "",
    phone: user.phone ?? "",
    // Só `active === true` é ativo (mesma regra da sessão e do servidor ao decidir se a edição ativa a conta).
    active: user.active === true,
    goals: recordToRows(user.monthlyGoals),
    baseSalary: user.baseSalary === undefined || user.baseSalary === null ? "" : String(user.baseSalary),
  }));
  const [form, setForm] = React.useState<FormState>(initialForm);
  const formDirty = React.useMemo(() => JSON.stringify(form) !== JSON.stringify(initialForm), [form, initialForm]);
  const [accessDirty, setAccessDirty] = React.useState(false);
  const accessEditor = React.useRef<AccessEditorHandle>(null);
  const [initialCentral] = React.useState<UserCentralForm | null>(() => (central ? centralFormOf(central.view) : null));
  const [centralForm, setCentralForm] = React.useState<UserCentralForm | null>(initialCentral);
  const centralDirty = Boolean(central?.canEdit && centralForm && JSON.stringify(centralForm) !== JSON.stringify(initialCentral));
  React.useEffect(() => {
    onUnsavedChange({ form: (formDirty && abilities.edit) || centralDirty, access: accessDirty });
  }, [formDirty, accessDirty, centralDirty, abilities.edit, onUnsavedChange]);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const isSelf = user.id === currentUserId;
  const canEdit = abilities.edit;
  const readOnly = !canEdit;
  // Papel: exige alterar-papel; o papel Administrador (atribuir ou retirar) exige gerir acessos. O próprio papel pode
  // mudar com confirmação (o servidor exige outro administrador ativo e não deixa a troca dar acessos novos).
  const roleLocked = readOnly || !abilities.changeRole || (user.role === "admin" && !abilities.assignAdmin);
  const [selfRoleInput, setSelfRoleInput] = React.useState<UpdateUserInput | null>(null);
  const roleOptions = ROLE_KEYS.filter((r) => r === user.role || r !== "admin" || abilities.assignAdmin);
  const hasActions = abilities.activate || abilities.resetPassword || abilities.remove;
  const managers = users.filter((u) => u.id !== user.id && u.active !== false);
  const suggestions = React.useMemo(() => goalSuggestions(users), [users]);

  const run = (action: () => Promise<ActionResult<unknown>>, successMessage: string, after?: () => void) =>
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(successMessage);
      after?.();
      router.refresh();
    });

  /** Cadastro validado para gravar, ou null (erro já exibido). */
  const buildInput = (): UpdateUserInput | null => {
    const goals = rowsToRecord(form.goals, "meta");
    if (!goals.ok) {
      setError(goals.error);
      return null;
    }
    const salary = form.baseSalary.trim() === "" ? undefined : Number(form.baseSalary.replace(",", "."));
    if (salary !== undefined && (!Number.isFinite(salary) || salary < 0)) {
      setError("Salário base inválido");
      return null;
    }
    return {
      id: user.id,
      name: form.name,
      role: form.role,
      departmentId: form.departmentId,
      managerId: form.managerId || undefined,
      jobTitle: form.jobTitle || undefined,
      phone: form.phone || undefined,
      active: form.active,
      monthlyGoals: goals.value,
      baseSalary: abilities.seeSalary ? salary : undefined,
    };
  };

  /** Grava o cadastro (se mudou) e o atendimento na Central (se mudou), nesta ordem. */
  const saveProfile = (input: UpdateUserInput | null) =>
    startTransition(async () => {
      if (input) {
        const result = await updateUser(input);
        if (!result.ok) {
          setError(result.error);
          return;
        }
      }
      if (centralDirty && centralForm) {
        const result = await saveUserCentralAction(centralInputOf(user.id, centralForm));
        if (!result.ok) {
          setError(result.error);
          return;
        }
      }
      toast.success("Usuário salvo");
      router.refresh();
    });

  /**
   * Um botão só: salva o cadastro (se mudou) e as exceções de acesso (se mudaram). Com acessos alterados, primeiro abre
   * a revisão dos acessos (motivo + prévia) e, confirmada, grava o cadastro em seguida.
   */
  const persist = (input: UpdateUserInput | null) => {
    if (accessDirty && accessEditor.current) {
      accessEditor.current.save(input || centralDirty ? () => saveProfile(input) : undefined);
      return;
    }
    if (!input && !centralDirty) {
      toast.info("Nenhuma alteração para salvar.");
      return;
    }
    saveProfile(input);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const input = formDirty ? buildInput() : null;
    if (formDirty && !input) return;
    // Trocar o próprio papel pede confirmação explícita antes de gravar qualquer coisa.
    if (input && isSelf && input.role !== user.role) {
      setSelfRoleInput(input);
      return;
    }
    persist(input);
  };

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col">
        <DrawerHeader>
          <div className="flex items-center gap-3">
            <Avatar name={user.name} src={user.avatarUrl} size="lg" />
            <div className="min-w-0">
              <DrawerTitle className="truncate">{user.name}</DrawerTitle>
              <DrawerDescription className="truncate">{user.email}</DrawerDescription>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <RoleBadge role={user.role} />
                <ActiveIndicator active={user.active !== false} />
                {isSelf ? <span className="text-xs text-muted">Este é o seu usuário</span> : null}
              </div>
            </div>
          </div>
        </DrawerHeader>

        <DrawerBody className="flex flex-col gap-4">
          {readOnly ? <p className="rounded-md bg-surface-muted px-3 py-2 text-xs text-muted">Modo leitura: seu perfil não tem permissão para editar usuários.</p> : null}

          <form id={`user-form-${user.id}`} onSubmit={submit} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Nome" htmlFor="ud-name" required className="sm:col-span-2">
              <Input id="ud-name" value={form.name} onChange={(e) => set("name", e.target.value)} required minLength={2} maxLength={120} disabled={readOnly} />
            </FormField>
            <FormField label="E-mail" htmlFor="ud-email" hint="O e-mail é o login e não pode ser alterado." className="sm:col-span-2">
              <Input id="ud-email" value={user.email} readOnly disabled />
            </FormField>
            <FormField
              label="Papel"
              htmlFor="ud-role"
              required
              hint={!readOnly && roleLocked ? (user.role === "admin" ? "Retirar o papel Administrador exige a permissão de gerir acessos." : "Seu perfil não pode alterar o papel.") : isSelf && !roleLocked ? "Mudar o seu próprio papel pede confirmação e só vale se houver outro administrador ativo." : undefined}
            >
              <Select id="ud-role" value={form.role} onChange={(e) => set("role", e.target.value as RoleKey)} disabled={roleLocked}>
                {roleOptions.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Departamento" htmlFor="ud-department" required>
              <Select id="ud-department" value={form.departmentId} onChange={(e) => set("departmentId", e.target.value as DepartmentKey)} disabled={readOnly}>
                {departments.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Gestor" htmlFor="ud-manager">
              <Select id="ud-manager" value={form.managerId} onChange={(e) => set("managerId", e.target.value)} disabled={readOnly}>
                <option value="">Sem gestor</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField label="Cargo" htmlFor="ud-job">
              <Input id="ud-job" value={form.jobTitle} onChange={(e) => set("jobTitle", e.target.value)} maxLength={80} placeholder="Ex.: Analista de Suporte" disabled={readOnly} />
            </FormField>
            <FormField label="Telefone" htmlFor="ud-phone" hint="DDD + número, só dígitos.">
              <Input id="ud-phone" value={form.phone} onChange={(e) => set("phone", e.target.value)} inputMode="tel" placeholder="88999990000" disabled={readOnly} />
            </FormField>
            {abilities.seeSalary ? (
              <FormField label="Salário base (R$)" htmlFor="ud-salary" hint="Base do bônus. Visível só para o colaborador, o gestor e o admin.">
                <Input id="ud-salary" value={form.baseSalary} onChange={(e) => set("baseSalary", e.target.value)} inputMode="decimal" placeholder="Ex.: 3200" disabled={readOnly || !abilities.editSalary} />
              </FormField>
            ) : null}
            <div className="flex items-end">
              <Switch
                label="Usuário ativo"
                description={isSelf ? "Você não pode desativar a si mesmo." : "Inativo não consegue entrar no INTEROS."}
                checked={form.active}
                onCheckedChange={(v) => set("active", v)}
                disabled={readOnly || isSelf || !abilities.activate}
                className="w-full rounded-lg border border-border px-3 py-2"
              />
            </div>
          </div>

          <FormField label="Metas mensais" hint="Pares chave/valor usados no Meu Desempenho (ex.: setup: 10000, csat: 8.5).">
            <KeyValueEditor rows={form.goals} onChange={(rows) => set("goals", rows)} keyLabel="Meta" valueLabel="Valor" keyPlaceholder="ex.: setup" suggestions={suggestions} addLabel="Adicionar meta" disabled={readOnly} emptyText="Nenhuma meta definida." />
          </FormField>

          <dl className="grid grid-cols-2 gap-2 rounded-md bg-surface-muted p-3 text-xs text-muted">
            <dt>Criado em</dt>
            <dd className="tabular-nums text-foreground">{formatDateTime(user.createdAt)}</dd>
            <dt>Atualizado em</dt>
            <dd className="tabular-nums text-foreground">{formatDateTime(user.updatedAt)}</dd>
            <dt>Liderados</dt>
            <dd className="tabular-nums text-foreground">{user.reportsCount}</dd>
          </dl>

          <FormError message={error} />
          </form>

          {hasActions ? (
            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              {abilities.activate ? (
                user.active !== false ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => setConfirm("deactivate")} disabled={pending || isSelf}>
                    <UserX /> Desativar
                  </Button>
                ) : (
                  <Button type="button" variant="outline" size="sm" onClick={() => setConfirm("reactivate")} disabled={pending}>
                    <UserCheck /> Reativar
                  </Button>
                )
              ) : null}
              {abilities.resetPassword ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setPasswordOpen(true)} disabled={pending}>
                  <KeyRound /> Redefinir senha
                </Button>
              ) : null}
              {abilities.remove ? (
                <Button type="button" variant="ghost" size="sm" className="text-danger hover:bg-danger-soft hover:text-danger-fg" onClick={() => setConfirm("delete")} disabled={pending || isSelf}>
                  <Trash2 /> Excluir
                </Button>
              ) : null}
            </div>
          ) : null}

          {central && centralForm ? (
            <UserCentralSection view={central.view} value={centralForm} onChange={setCentralForm} readOnly={!central.canEdit} inactive={user.active === false} />
          ) : null}

          {access ? (
            <UserAccessPanel userName={user.name} view={access.view} catalog={access.catalog} caps={access.caps} neverDenied={access.neverDenied} onDirtyChange={setAccessDirty} editorRef={accessEditor} />
          ) : null}
        </DrawerBody>

        {canEdit || accessDirty || central?.canEdit ? (
          <DrawerFooter>
            {formDirty || accessDirty || centralDirty ? (
              <span className="mr-auto self-center text-xs text-muted">
                Não salvo: {[formDirty ? "cadastro" : null, centralDirty ? "atendimento na Central" : null, accessDirty ? "acessos" : null].filter(Boolean).join(", ")}
              </span>
            ) : null}
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Fechar
            </Button>
            <Button type="submit" form={`user-form-${user.id}`} loading={pending}>
              Salvar alterações
            </Button>
          </DrawerFooter>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirm === "deactivate"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Desativar usuário?"
        description={`${user.name} perde o acesso ao INTEROS imediatamente. As tarefas e o histórico continuam registrados.`}
        confirmLabel="Desativar"
        destructive
        onConfirm={() => run(() => setUserActive({ id: user.id, active: false }), "Usuário desativado")}
      />
      <ConfirmDialog
        open={confirm === "reactivate"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Reativar usuário?"
        description={`${user.name} volta a conseguir entrar no INTEROS com a senha atual.`}
        confirmLabel="Reativar"
        onConfirm={() => run(() => setUserActive({ id: user.id, active: true }), "Usuário reativado")}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Excluir usuário?"
        description={`O login e o cadastro de ${user.name} serão removidos. A exclusão é bloqueada se houver tarefas abertas; prefira desativar quando quiser manter o histórico.`}
        confirmLabel="Excluir"
        destructive
        onConfirm={() => run(() => deleteUser({ id: user.id }), "Usuário excluído", onClose)}
      />
      <ConfirmDialog
        open={selfRoleInput !== null}
        onOpenChange={(o) => !o && setSelfRoleInput(null)}
        title="Mudar o seu próprio papel?"
        description={
          selfRoleInput
            ? `Você passa de ${ROLE_LABELS[user.role]} para ${ROLE_LABELS[selfRoleInput.role as RoleKey]} e fica só com os acessos desse papel${user.role === "admin" ? ": deixa de administrar usuários e acessos e só outro administrador pode devolver o papel" : ""}. A troca exige outro administrador ativo e nunca dá acessos que você ainda não tem. Ao confirmar, sua sessão é encerrada e você entra de novo já com o novo papel.`
            : undefined
        }
        confirmLabel="Mudar meu papel"
        destructive={user.role === "admin"}
        onConfirm={() => {
          const input = selfRoleInput;
          setSelfRoleInput(null);
          if (input) persist({ ...input, confirmSelfRoleChange: true });
        }}
      />
      <ResetPasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} userId={user.id} userName={user.name} />
    </>
  );
}

function ResetPasswordDialog({ open, onOpenChange, userId, userName }: { open: boolean; onOpenChange: (open: boolean) => void; userId: string; userName: string }) {
  const [pending, startTransition] = React.useTransition();
  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const close = () => {
    onOpenChange(false);
    setPassword("");
    setConfirmPassword("");
    setError(null);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError("A senha deve ter pelo menos 8 caracteres");
      return;
    }
    if (password !== confirmPassword) {
      setError("As senhas não conferem");
      return;
    }
    startTransition(async () => {
      const result = await resetUserPassword({ id: userId, password });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast.success("Senha redefinida");
      close();
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && close()}>
      <DialogContent size="sm">
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <DialogHeader>
            <DialogTitle>Redefinir senha</DialogTitle>
            <DialogDescription>Defina uma nova senha para {userName}. Comunique a senha por um canal seguro.</DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4 py-3">
            <FormField label="Nova senha" htmlFor="rp-password" required hint="Mínimo de 8 caracteres.">
              <Input
                id="rp-password"
                type={show ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                minLength={8}
                required
                autoFocus
                trailing={
                  <button type="button" onClick={() => setShow((v) => !v)} className="inline-flex size-7 items-center justify-center rounded-sm hover:bg-surface-hover" aria-label={show ? "Ocultar senha" : "Mostrar senha"}>
                    {show ? <EyeOff /> : <Eye />}
                  </button>
                }
              />
            </FormField>
            <FormField label="Confirmar senha" htmlFor="rp-confirm" required>
              <Input id="rp-confirm" type={show ? "text" : "password"} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" minLength={8} required />
            </FormField>
            <FormError message={error} />
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" loading={pending}>
              Redefinir senha
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
