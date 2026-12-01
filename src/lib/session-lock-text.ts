/**
 * Texto do aviso da trava de sessão (src/server/auth/session-lock.ts), montado só com o que ESTA pessoa perdeu — para
 * ninguém ler que "a gestão de usuários abre com senha" se o perfil dela nunca teve isso. Função pura, usada pelo
 * componente do aviso (cliente) e testada à parte.
 */
export interface SessionLockTextInput {
  /** `acesso-rapido`: entrou sem senha. `sessao-antiga`: cookie anterior à marca (não dá para saber como entrou). */
  reason: "acesso-rapido" | "sessao-antiga";
  /** Perdeu nesta sessão alguma chave do ERP. */
  erp: boolean;
  /** Perdeu nesta sessão alguma chave de logins, papéis e perfis. */
  identity: boolean;
}

export function sessionLockText({ reason, erp, identity }: SessionLockTextInput): { cause: string; closed: string; how: string } {
  const cause = reason === "acesso-rapido" ? "Você entrou pelo acesso rápido, sem senha." : "Esta sessão é anterior à proteção nova e não foi confirmada com senha.";
  const erpPart = "o ERP (módulos dos clientes e empresas vinculadas)";
  const identityPart = "a gestão de usuários e acessos (criar, excluir, senha, ativar ou desativar, papel, perfis e parceiros do Portal do Contador)";
  const closed = erp && identity ? `Nela ficam fechados ${erpPart} e ${identityPart}.` : erp ? `Nela fica fechado ${erpPart}.` : identity ? `Nela fica fechada ${identityPart}.` : "";
  return { cause, closed, how: "Seu perfil continua o mesmo: para abrir, entre com e-mail e senha ou com a conta Microsoft." };
}
