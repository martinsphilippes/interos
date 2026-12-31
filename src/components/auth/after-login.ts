/**
 * Vai ao destino depois de entrar. Arquivo (`/api/…`: boleto, carnê, contrato, nota) não é página do App Router: o
 * navegador abre o endereço de verdade. Devolve true quando a tela de entrar pode continuar à vista (o arquivo baixou).
 */
export function openDestination(destination: string, router: { replace: (href: string) => void; refresh: () => void }): boolean {
  if (destination.startsWith("/api/")) {
    window.location.replace(destination);
    return true;
  }
  router.replace(destination);
  router.refresh();
  return false;
}
