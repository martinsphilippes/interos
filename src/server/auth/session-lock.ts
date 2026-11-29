/**
 * Trava de sessão: com o ERP de PRODUÇÃO ligado, uma sessão que não nasceu de um login verificado (acesso rápido do
 * modo demonstração, ou cookie antigo sem a marca) não vê nem altera nada do ERP. Também não mexe em logins, papéis e
 * perfis de acesso — que seriam o caminho para fabricar um login "de verdade" e contornar a trava (criar usuário com
 * senha, redefinir a senha de um administrador, reativar uma conta antiga, promover a própria conta).
 *
 * A trava vale por SESSÃO, não por pessoa: a mesma pessoa, entrando com e-mail e senha (ou Microsoft), tem tudo o que
 * o perfil dela concede. Fora da produção do ERP (integração desligada ou em homologação) nada muda.
 *
 * Módulo puro (sem next/*): a aplicação fica em getCurrentUser (session.ts), único ponto que anexa as permissões à
 * sessão — páginas, actions, abas e menu leem `user.permissions`, então uma máscara ali cobre tudo.
 */
import type { EffectivePermissions, PermissionKey } from "@/domain/permissions";

/** Como a sessão foi criada: `auth` = identidade conferida no Supabase Auth; `demo` = acesso rápido (sem senha). */
export type SessionVia = "auth" | "demo";

/** Tudo o que lê ou altera o ERP (toda chave do catálogo com "erp" tem de estar aqui: tests/auth/session-lock). */
export const ERP_SESSION_LOCKED_KEYS = [
  "operacao.clientes.erp.ver",
  "operacao.clientes.erp-historico.ver",
  "operacao.clientes.erp-torre.ver",
  "operacao.clientes.erp.alterar",
  "operacao.clientes.erp.aprovar",
  "operacao.clientes.erp.provisionar",
  "admin.empresas-erp.ver",
  "admin.integracoes.erp-catalogo",
  "admin.integracoes.erp-reprocessar",
  "admin.integracoes.erp-testar",
] as const satisfies readonly PermissionKey[];

/**
 * Caminhos para virar um login verificado a partir de uma sessão de acesso rápido: criar usuário (com senha),
 * redefinir senha, ativar conta desativada, trocar papel e gerir perfis/exceções de acesso.
 */
export const IDENTITY_SESSION_LOCKED_KEYS = [
  "admin.usuarios.criar",
  "admin.usuarios.redefinir-senha",
  "admin.usuarios.ativar",
  "admin.usuarios.alterar-papel",
  "admin.acessos.gerir",
] as const satisfies readonly PermissionKey[];

export const SESSION_LOCKED_KEYS: ReadonlySet<PermissionKey> = new Set<PermissionKey>([...ERP_SESSION_LOCKED_KEYS, ...IDENTITY_SESSION_LOCKED_KEYS]);

/** Mensagem das ações negadas pela trava (no lugar do "acesso negado" genérico). */
export const SESSION_LOCK_MESSAGE = "Você entrou pelo acesso rápido. Com o ERP de produção ligado, isto exige entrar com e-mail e senha.";

/** Destino das páginas negadas pela trava (o Meu Dia mostra o aviso próprio). */
export const SESSION_LOCK_REDIRECT = "/meu-dia?erro=acesso-rapido";

/**
 * A trava vale? Só com o ERP configurado em produção, e para toda sessão que não seja exatamente `auth` — cookie sem
 * a marca (emitido antes desta versão) conta como acesso rápido: na dúvida, fecha.
 */
export function sessionLockApplies(via: SessionVia | undefined, erpEnvironment: string | null | undefined): boolean {
  return via !== "auth" && erpEnvironment === "producao";
}

/**
 * Permissões sem as chaves travadas. `has` é refeito sobre o conjunto novo (o original fecha sobre o conjunto antigo:
 * copiar o objeto não bastaria). Escopos, origem e módulos ativos ficam como estão. `removed` = o que o perfil
 * concede e a trava tirou (vai para `CurrentUser.sessionLock.keys`).
 */
export function lockPermissions(permissions: EffectivePermissions, locked: ReadonlySet<PermissionKey> = SESSION_LOCKED_KEYS): { permissions: EffectivePermissions; removed: Set<PermissionKey> } {
  const keys = new Set<PermissionKey>();
  const removed = new Set<PermissionKey>();
  for (const key of permissions.keys) (locked.has(key) ? removed : keys).add(key);
  return { permissions: { ...permissions, keys, has: (key: PermissionKey) => keys.has(key) }, removed };
}
