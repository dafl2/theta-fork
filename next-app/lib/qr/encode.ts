import qrcode from "qrcode-generator";
import { QR_ERROR_CORRECTION, drawQr, type QrDrawing } from "./draw";

/**
 * A link as the invite QR code's drawing. Web only: `draw.ts` is the part the
 * app shares, and it makes the modules with its own copy of the encoder
 * (mobile/src/ui/QrSheet.tsx). All of it happens here, in the browser: an
 * invite link is a standing way into a group, so it is never sent anywhere to
 * be turned into a picture.
 */
export function qrFor(url: string): QrDrawing {
  // The encoder's default keeps only each character's low byte. An invite
  // link is ASCII, but a link with an æ in it must not scan as another one.
  qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];
  const qr = qrcode(0, QR_ERROR_CORRECTION);
  qr.addData(url);
  qr.make();
  return drawQr(qr.getModuleCount(), (r, c) => qr.isDark(r, c));
}
