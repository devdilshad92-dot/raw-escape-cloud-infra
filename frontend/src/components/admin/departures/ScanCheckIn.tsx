import { Camera, QrCode, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { scanCheckInCode } from '../../../services/fieldOpsApi';
import type { DepartureBookingRow } from '../../../types/departures';
import { normalizeScannedCode } from '../../../utils/fieldOps';

interface BarcodeResult {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<BarcodeResult[]>;
}

interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
}

function getBarcodeDetectorCtor(): BarcodeDetectorCtor | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor })
    .BarcodeDetector;
  return typeof candidate === 'function' ? candidate : null;
}

interface ScanCheckInProps {
  isOpen: boolean;
  batchId: string;
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onFoundBooking: (booking: DepartureBookingRow) => void;
}

export function ScanCheckIn({
  isOpen,
  batchId,
  getToken,
  onClose,
  onFoundBooking,
}: ScanCheckInProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);
  const openRef = useRef(isOpen);
  const lookupRef = useRef<(raw: string) => void>(() => {});

  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const canUseCamera =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    getBarcodeDetectorCtor() !== null;

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const handleClose = useCallback(() => {
    stopCamera();
    setError(null);
    setCameraError(null);
    setCode('');
    onClose();
  }, [onClose, stopCamera]);

  useFocusTrap(isOpen, dialogRef, handleClose);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    openRef.current = isOpen;
    if (!isOpen) {
      stopCamera();
      return;
    }
    const handleVisibility = () => {
      if (document.hidden) {
        stopCamera();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isOpen, stopCamera]);

  const lookupCode = useCallback(
    async (rawInput: string) => {
      const normalized = normalizeScannedCode(rawInput);
      if (!normalized || submitting) return;
      setSubmitting(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Session expired. Please sign in again.');
        const booking = await scanCheckInCode(token, batchId, normalized);
        if (!mountedRef.current || !openRef.current) return;
        stopCamera();
        setCode('');
        onFoundBooking(booking);
      } catch (err) {
        if (mountedRef.current) {
          setError(
            err instanceof Error
              ? err.message
              : 'No active booking found for this code on this departure.',
          );
        }
      } finally {
        if (mountedRef.current) {
          setSubmitting(false);
        }
      }
    },
    [batchId, getToken, onFoundBooking, stopCamera, submitting],
  );

  useEffect(() => {
    lookupRef.current = (raw) => void lookupCode(raw);
  }, [lookupCode]);

  // The preview only exists once the camera is active, so the stream is attached here.
  useEffect(() => {
    const video = videoRef.current;
    const Detector = getBarcodeDetectorCtor();
    if (!cameraActive || !video || !streamRef.current || !Detector) return;
    video.srcObject = streamRef.current;
    void Promise.resolve(video.play()).catch(() => {});
    const detector = new Detector({ formats: ['qr_code'] });
    let detecting = false;
    let finished = false;
    scanTimerRef.current = setInterval(() => {
      if (detecting || finished || video.readyState < 2) return;
      detecting = true;
      detector
        .detect(video)
        .then((results) => {
          const found = results.find((r) => r.rawValue?.trim());
          if (found?.rawValue && !finished) {
            finished = true;
            stopCamera();
            lookupRef.current(found.rawValue);
          }
        })
        .catch(() => {
          if (finished) return;
          finished = true;
          stopCamera();
          setCameraError('Camera scan stopped. Type the booking reference instead.');
        })
        .finally(() => {
          detecting = false;
        });
    }, 450);
    return () => {
      finished = true;
      if (scanTimerRef.current !== null) {
        clearInterval(scanTimerRef.current);
        scanTimerRef.current = null;
      }
    };
  }, [cameraActive, stopCamera]);

  const startCamera = async () => {
    if (cameraStarting || streamRef.current) return;
    setCameraError(null);
    setError(null);
    const Detector = getBarcodeDetectorCtor();
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera scanning is not available on this device. Type the reference below.');
      return;
    }
    setCameraStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      if (!mountedRef.current || !openRef.current || document.hidden) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      streamRef.current = stream;
      setCameraActive(true);
    } catch {
      if (!mountedRef.current) return;
      stopCamera();
      setCameraError('Unable to access camera. Check permissions or type the reference below.');
    } finally {
      if (mountedRef.current) setCameraStarting(false);
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          e.stopPropagation();
          handleClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="scan-checkin-title"
        tabIndex={-1}
        className="flex h-full w-full flex-col bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:h-auto sm:max-h-[90vh] sm:max-w-md sm:rounded-2xl sm:border sm:border-admin-gray-200 sm:p-6 sm:shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-admin-gray-200 pb-3">
          <div className="flex items-center gap-2">
            <QrCode className="h-5 w-5 text-admin-green-700" aria-hidden="true" />
            <h2
              id="scan-checkin-title"
              className="font-admin-sans text-lg font-bold text-admin-gray-900"
            >
              Find booking for check-in
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close scanner"
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-admin-gray-200 text-admin-gray-700 hover:bg-admin-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 flex flex-1 flex-col gap-4 overflow-y-auto">
          <p className="text-sm text-admin-gray-600">
            Scanning finds the booking card so you can confirm who is present. Nobody is checked in
            automatically.
          </p>

          {canUseCamera && (
            <div className="flex flex-col gap-2">
              {cameraActive ? (
                <div className="relative overflow-hidden rounded-xl border border-admin-gray-200 bg-black">
                  <video
                    ref={videoRef}
                    muted
                    playsInline
                    className="h-56 w-full object-cover"
                    aria-label="QR camera preview"
                  />
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="absolute bottom-3 right-3 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-white/95 px-4 text-sm font-semibold text-admin-gray-900 shadow"
                  >
                    Stop camera
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={submitting || cameraStarting}
                  onClick={() => void startCamera()}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-admin-green-700 bg-admin-green-50 px-4 text-sm font-semibold text-admin-green-800 hover:bg-admin-green-100 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
                >
                  <Camera className="h-4 w-4" aria-hidden="true" />
                  <span>{cameraStarting ? 'Starting camera…' : 'Scan QR with camera'}</span>
                </button>
              )}
              {cameraError && (
                <p role="alert" className="text-xs text-danger-ink">
                  {cameraError}
                </p>
              )}
            </div>
          )}

          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void lookupCode(code);
            }}
          >
            <label className="flex flex-col gap-1.5 text-sm font-medium text-admin-gray-800">
              <span>Booking reference or pass link</span>
              <input
                type="text"
                inputMode="text"
                autoComplete="off"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="e.g. RE-ABCD1234"
                className="min-h-[48px] w-full rounded-xl border border-admin-gray-300 bg-white px-3.5 font-mono text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30"
              />
            </label>

            {error && (
              <p
                role="alert"
                className="rounded-xl border border-error-container bg-error-container/40 px-3 py-2 text-sm text-danger-ink"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting || !code.trim()}
              className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
            >
              {submitting ? 'Looking up…' : 'Find booking'}
            </button>
          </form>
        </div>
      </div>
    </div>,
    document.body,
  );
}
