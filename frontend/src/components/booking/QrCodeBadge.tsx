import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

interface QrCodeBadgeProps {
  value: string;
  label: string;
  size?: number;
}

/**
 * Renders a scannable SVG-backed QR code image without requiring HTML5 canvas APIs.
 */
export function QrCodeBadge({ value, label, size = 88 }: QrCodeBadgeProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    QRCode.toString(value, {
      type: 'svg',
      margin: 1,
      width: size,
      color: {
        dark: '#1B3B2B',
        light: '#F8F7F4',
      },
    })
      .then((svgMarkup) => {
        if (active) {
          setDataUrl(`data:image/svg+xml;utf8,${encodeURIComponent(svgMarkup)}`);
        }
      })
      .catch(() => {
        if (active) {
          setDataUrl(null);
        }
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  return (
    <div
      className="p-2 rounded-md bg-surface text-on-surface shrink-0 flex items-center justify-center"
      style={{ width: size + 16, height: size + 16 }}
    >
      {dataUrl ? (
        <img src={dataUrl} alt={label} width={size} height={size} className="block" />
      ) : (
        <span className="font-mono text-mono-sm text-primary text-center break-all">QR</span>
      )}
    </div>
  );
}

