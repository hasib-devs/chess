// app/lib/qr.ts
// QR of the invite URL, rendered client-side by the `qrcode` package — no
// external image service and no server round-trip. The helper is node-safe so
// it unit-tests without a DOM.
import QRCode from 'qrcode';

export interface QrOptions {
  /** Rendered width/height in px. */
  size?: number;
  errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
}

export async function qrDataUrl(text: string, options: QrOptions = {}): Promise<string> {
  const size = options.size ?? 192;
  return QRCode.toDataURL(text, {
    width: size,
    margin: 1,
    errorCorrectionLevel: options.errorCorrectionLevel ?? 'M',
  });
}