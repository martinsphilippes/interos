/** iPhone ou iPad. O iPad se apresenta como Mac: a tela de toque é que o denuncia. */
export const isIos = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** Safari do iPhone ou do iPad: os outros navegadores (Chrome, Firefox, Edge, Google) põem o próprio nome. */
export const isIosSafari = (): boolean => isIos() && !/CriOS|FxiOS|EdgiOS|GSA\//.test(navigator.userAgent);
