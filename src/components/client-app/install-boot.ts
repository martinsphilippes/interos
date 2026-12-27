/**
 * Guarda o pedido de instalação do navegador, que chega antes de a tela ficar pronta. Vai embutido no layout do app
 * (o servidor não importa device.ts, que é do navegador).
 */
export const INSTALL_BOOT = 'addEventListener("beforeinstallprompt",function(e){e.preventDefault();window.__instalar=e;dispatchEvent(new Event("pode-instalar"))})';
