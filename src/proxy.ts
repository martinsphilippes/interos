import { NextResponse, type NextRequest } from "next/server";
import { PORTAL_HOME, isPortalPath, safeNextFor } from "@/domain/partners/redirects";
import { PARTNER_SESSION_COOKIE, PARTNER_SESSION_DAYS, renewPartnerSession } from "@/server/auth/partner-session-token";
import { SESSION_COOKIE, SESSION_DAYS, renewSession } from "@/server/auth/session-token";

/**
 * Proteção leve de rotas: só verifica a presença do cookie de sessão de cada público.
 * A verificação real (assinatura, expiração, pessoa ativa, vínculo) acontece no servidor: requireUser() para a equipe
 * interna e requirePartner() para o Portal do Contador (src/server/auth/partner-session.ts).
 * Também renova a validade do cookie de quem usa o sistema (só os módulos puros de token, sem banco).
 */
// "/portal": Portal do Cliente (D31), público por token na URL (somente leitura; ver src/app/portal/[token]).
// Não confunde com "/portal-contador": o casamento abaixo é por igualdade ou com a barra ("/portal/").
// "/redefinir-senha": link do e-mail de definição de senha (Supabase Auth); "/login/microsoft": retorno do OAuth.
// "/compartilhado": arquivos que um escritório do Portal do Contador mandou a um cliente, pelo token do endereço.
// "/cobranca": o que um cliente deve ao escritório contábil dele, com o Pix, pelo token do endereço.
// "/chat": chat do site (janela do visitante e script do site), públicos por natureza (ver src/app/chat).
// "/app": app do cliente do escritório (AppInter), com sessão e tela de entrada próprias (src/server/auth/app-session.ts).
const PUBLIC_PATHS = ["/login", "/ativar-conta", "/redefinir-senha", "/privacidade", "/termos", "/offline", "/csat", "/portal", "/compartilhado", "/cobranca", "/app", "/chat"];

/**
 * Segue a requisição e, no máximo uma vez por dia, renova a validade da sessão. Só ao abrir uma página inteira: um pedido
 * de fundo que terminasse depois do "Sair" regravaria o cookie e a pessoa continuaria dentro.
 */
function proceed(request: NextRequest): NextResponse {
  const response = NextResponse.next();
  if (request.method !== "GET" || !(request.headers.get("accept") ?? "").includes("text/html")) return response;
  const options = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/" };
  const session = request.cookies.get(SESSION_COOKIE)?.value;
  const renewed = session ? renewSession(session) : null;
  if (renewed) response.cookies.set(SESSION_COOKIE, renewed, { ...options, maxAge: SESSION_DAYS * 24 * 60 * 60 });
  const partner = request.cookies.get(PARTNER_SESSION_COOKIE)?.value;
  const renewedPartner = partner ? renewPartnerSession(partner) : null;
  if (renewedPartner) response.cookies.set(PARTNER_SESSION_COOKIE, renewedPartner, { ...options, maxAge: PARTNER_SESSION_DAYS * 24 * 60 * 60 });
  return response;
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = request.cookies.has(SESSION_COOKIE);
  const hasPartnerSession = request.cookies.has(PARTNER_SESSION_COOKIE);
  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  if (pathname === "/login") {
    // Sessão recusada pelo servidor (requireUser/requirePartner → /login?sessao=expirada): apaga os cookies e mostra o
    // login, em vez de mandar de volta para a área do público (laço de redirecionamento).
    if (request.nextUrl.searchParams.get("sessao") === "expirada") {
      // O endereço perde a marca: recarregar esta aba depois de entrar em outra não pode derrubar a sessão nova.
      const clean = new URL("/login", request.url);
      const next = request.nextUrl.searchParams.get("next");
      if (next) clean.searchParams.set("next", next);
      const response = NextResponse.redirect(clean);
      response.cookies.delete(SESSION_COOKIE);
      response.cookies.delete(PARTNER_SESSION_COOKIE);
      return response;
    }
    // Já entrou (em outra aba, por exemplo): segue para o destino pedido, se ele for do público da sessão.
    const next = request.nextUrl.searchParams.get("next");
    if (hasSession) return NextResponse.redirect(new URL(safeNextFor("interno", next), request.url));
    if (hasPartnerSession) return NextResponse.redirect(new URL(safeNextFor("parceiro", next), request.url));
    return NextResponse.next();
  }

  // Portal do Contador: só com o cookie do parceiro. A equipe interna sem ele vai ao login, e dali ao Meu Dia.
  if (isPortalPath(pathname)) {
    if (hasPartnerSession) return proceed(request);
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }

  if (!isPublic && !hasSession) {
    // O parceiro que chega a uma rota interna volta ao portal: ele não tem sessão interna.
    if (hasPartnerSession) return NextResponse.redirect(new URL(PORTAL_HOME, request.url));
    const login = new URL("/login", request.url);
    if (pathname !== "/") login.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }
  return proceed(request);
}

export const config = {
  matcher: [
    // Tudo exceto API, internos do Next, ícones, service worker, manifest e arquivos estáticos.
    "/((?!api|_next/static|_next/image|icons|sw\\.js|manifest.*|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)",
  ],
};
