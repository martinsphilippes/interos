/**
 * Trava de sessão: uma sessão que não nasceu de um login verificado (acesso rápido do modo demonstração, ou cookie
 * antigo sem a marca) não lê dados de clientes no ERP, não envia nada ao ERP e não mexe em logins, papéis e perfis de
 * acesso. Vale sempre em produção, qualquer que seja o ERP ligado (ou nenhum).
 *
 * Por que as duas metades, e por que sempre:
 * - ERP: o acesso rápido deixa qualquer visitante da tela de login entrar como qualquer usuário, inclusive
 *   administrador. Sem a trava, um anônimo criaria empresas, desligaria módulos de clientes e leria a Torre.
 * - Logins, papéis e perfis: são o caminho para fabricar um login "de verdade" (criar usuário com senha, redefinir a
 *   senha de um administrador, reativar ou excluir contas, promover a própria conta). Um login assim é indistinguível
 *   de um legítimo e continua valendo depois. Por isso esta metade não pode depender do ambiente do ERP nem de um
 *   momento ("só depois da virada"): o que foi fabricado antes valeria depois.
 * - Não depende do rótulo ERP_INTERCERT_AMBIENTE: um rótulo errado (homologacao com o endereço de produção) não pode
 *   abrir o ERP de produção ao acesso rápido.
 *
 * A trava vale por SESSÃO, não por pessoa: a mesma pessoa, entrando com e-mail e senha (ou Microsoft), tem tudo o que
 * o perfil dela concede. Fora de produção (`next dev` e testes) a trava não vale, para o desenvolvimento local sem o
 * Supabase Auth continuar possível.
 *
 * O que continua visível a uma sessão travada: o catálogo de módulos importado do ERP (Gestão de Produtos) e o que o
 * INTEROS já registrou na linha do tempo, nas tarefas e nas notificações dos clientes (inclusive o antes e depois de
 * cada alteração de módulos). São dados do INTEROS em telas sem chave do ERP.
 *
 * Módulo puro (sem next/*): a aplicação fica em getCurrentUser (session.ts), único ponto que anexa as permissões à
 * sessão — páginas, actions, abas e menu leem `user.permissions`, então uma máscara ali cobre tudo.
 */
import type { EffectivePermissions, PermissionKey } from "@/domain/permissions";

/** Como a sessão foi criada: `auth` = identidade conferida no Supabase Auth; `demo` = acesso rápido (sem senha). */
export type SessionVia = "auth" | "demo";

/**
 * Tudo o que lê dados de clientes no ERP ou envia algo a ele. Toda chave do catálogo que fala de ERP, e toda chave que
 * guarda uma função de src/server/erp, tem de estar aqui (tests/auth/session-lock.test.ts).
 */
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
 * Caminhos para fabricar (ou destruir) um login verificado: criar usuário com senha, redefinir senha, ativar ou
 * desativar conta, excluir usuário (o login vai junto), trocar papel e gerir perfis e exceções de acesso. E o acesso
 * externo do Portal do Contador: cadastrar e ativar escritório, ligar submódulos, convidar, mudar a função e desligar
 * pessoas do portal (o convite cria o login delas), definir a senha provisória delas, vincular clientes à carteira (dá
 * a um escritório externo os dados de um cliente) e decidir os pedidos dos escritórios (cria lead e grava no cadastro
 * mestre a pedido de fora).
 */
export const IDENTITY_SESSION_LOCKED_KEYS = [
  "admin.usuarios.criar",
  "admin.usuarios.redefinir-senha",
  "admin.usuarios.ativar",
  "admin.usuarios.excluir",
  "admin.usuarios.alterar-papel",
  "admin.acessos.gerir",
  "admin.parceiros.criar",
  "admin.parceiros.editar",
  "admin.parceiros.submodulos.editar",
  "admin.parceiros.equipe.convidar",
  "admin.parceiros.equipe.senha",
  "admin.parceiros.equipe.editar",
  "admin.parceiros.equipe.desligar",
  "admin.parceiros.carteira.editar",
  "admin.parceiros.solicitacoes.decidir",
] as const satisfies readonly PermissionKey[];

export const SESSION_LOCKED_KEYS: ReadonlySet<PermissionKey> = new Set<PermissionKey>([...ERP_SESSION_LOCKED_KEYS, ...IDENTITY_SESSION_LOCKED_KEYS]);

/** Por que a sessão está travada: entrou pelo acesso rápido, ou o cookie é anterior à marca (não dá para saber como entrou). */
export type SessionLockReason = "acesso-rapido" | "sessao-antiga";

/** Estado da trava na sessão (`CurrentUser.sessionLock`); ausente em login verificado. */
export interface SessionLock {
  reason: SessionLockReason;
  /** Chaves que o perfil concede e a trava retirou desta sessão (vazio: nada do que a pessoa tem foi afetado). */
  keys: ReadonlySet<PermissionKey>;
}

/** Mensagem das ações negadas pela trava (no lugar do "acesso negado" genérico). */
export const SESSION_LOCK_MESSAGE = "Esta sessão não foi aberta com senha (acesso rápido). O ERP e a gestão de usuários e acessos pedem login com e-mail e senha ou Microsoft.";

/** Destino das páginas negadas pela trava (o Meu Dia mostra o aviso próprio). */
export const SESSION_LOCK_REDIRECT = "/meu-dia?erro=acesso-rapido";

/**
 * A trava vale? Em produção, para toda sessão que não seja exatamente `auth` — cookie sem a marca (emitido antes
 * desta versão) conta como não verificado: na dúvida, fecha. Fora de produção (desenvolvimento e testes) não vale.
 */
export function sessionLockApplies(via: SessionVia | undefined, production: boolean): boolean {
  return production && via !== "auth";
}

export function sessionLockReason(via: SessionVia | undefined): SessionLockReason {
  return via === "demo" ? "acesso-rapido" : "sessao-antiga";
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

const ERP_KEYS: ReadonlySet<string> = new Set(ERP_SESSION_LOCKED_KEYS);
const IDENTITY_KEYS: ReadonlySet<string> = new Set(IDENTITY_SESSION_LOCKED_KEYS);

/** O que esta sessão perdeu, em duas metades (para os avisos dizerem só o que é verdade para a pessoa). */
export function sessionLockLosses(lock: Pick<SessionLock, "keys"> | undefined | null): { erp: boolean; identity: boolean } {
  if (!lock) return { erp: false, identity: false };
  let erp = false;
  let identity = false;
  for (const key of lock.keys) {
    if (ERP_KEYS.has(key)) erp = true;
    else if (IDENTITY_KEYS.has(key)) identity = true;
  }
  return { erp, identity };
}
