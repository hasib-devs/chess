// app/components/QrCode.tsx
// The invite-link QR from the challenge lobby. Encoding happens once on mount;
// a failure degrades to nothing (the URL box beside it is the primary path).
import { useEffect, useState } from 'react';
import { qrDataUrl } from '../lib/qr';

interface QrCodeProps {
  value: string;
  size?: number;
  label?: string;
}

export function QrCode({ value, size = 192, label = 'QR code for the invite link' }: QrCodeProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    qrDataUrl(value, { size })
      .then((url) => {
        if (alive) setDataUrl(url);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [value, size]);

  if (failed) return null;
  if (!dataUrl) {
    return <div className="animate-pulse rounded bg-gray-200 dark:bg-gray-700" style={{ width: size, height: size }} aria-hidden />;
  }
  return <img src={dataUrl} alt={label} width={size} height={size} className="rounded bg-white" />;
}