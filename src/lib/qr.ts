import QRCode from "qrcode";

/** QR Code em SVG, com fundo branco: os leitores não leem o código invertido, e o portal é escuro. Só no servidor. */
export const qrSvg = (text: string): Promise<string> => QRCode.toString(text, { type: "svg", margin: 2, errorCorrectionLevel: "M" });
