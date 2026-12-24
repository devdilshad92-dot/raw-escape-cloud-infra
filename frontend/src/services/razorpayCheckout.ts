export interface RazorpaySuccessPayload {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayFailureEvent {
  error?: {
    code?: string;
    description?: string;
    reason?: string;
  };
}

export interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  theme?: {
    color?: string;
  };
  handler: (response: RazorpaySuccessPayload) => void;
  modal?: {
    ondismiss?: () => void;
  };
}

interface RazorpayInstance {
  open: () => void;
  on: (event: string, callback: (payload: RazorpayFailureEvent) => void) => void;
}

type RazorpayConstructor = new (options: RazorpayCheckoutOptions) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

const RAZORPAY_SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';

let pendingScript: Promise<boolean> | undefined;

/**
 * Lazily load Razorpay Checkout JS once in browser sessions.
 */
export function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === 'undefined') {
    return Promise.resolve(false);
  }
  if (window.Razorpay) {
    return Promise.resolve(true);
  }

  if (pendingScript) return pendingScript;

  pendingScript = new Promise<boolean>((resolve) => {
    const script = document.createElement('script');
    const finish = (ready: boolean) => {
      window.clearTimeout(timeout);
      script.onload = null;
      script.onerror = null;
      if (!ready) script.remove();
      resolve(ready);
    };
    const timeout = window.setTimeout(() => finish(false), 15000);
    script.src = RAZORPAY_SCRIPT_URL;
    script.async = true;
    script.onload = () => finish(typeof window.Razorpay === 'function');
    script.onerror = () => finish(false);
    document.body.appendChild(script);
  }).finally(() => {
    pendingScript = undefined;
  });
  return pendingScript;
}

/**
 * Open the Razorpay Checkout modal and attach payment failure listeners.
 */
export async function openRazorpayCheckout(
  options: RazorpayCheckoutOptions,
  onFailure?: (event: RazorpayFailureEvent) => void,
): Promise<boolean> {
  if (options.key.startsWith(SIMULATOR_KEY_PREFIX)) {
    openSimulatorDialog(options, onFailure);
    return true;
  }
  const ready = await loadRazorpayScript();
  if (!ready || !window.Razorpay) {
    return false;
  }

  const instance = new window.Razorpay(options);
  if (onFailure) {
    instance.on('payment.failed', onFailure);
  }
  instance.open();
  return true;
}


const SIMULATOR_KEY_PREFIX = 'rzp_sim_';
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

interface SimulatorResult {
  callback: RazorpaySuccessPayload | null;
  webhookResults: string[];
}

async function simulatePayment(orderId: string, outcome: 'captured' | 'failed'): Promise<SimulatorResult> {
  const res = await fetch(`${API_BASE_URL}/api/dev/payment-simulator/${encodeURIComponent(orderId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ outcome }),
  });
  if (!res.ok) throw new Error('The payment simulator is not available.');
  return (await res.json()) as SimulatorResult;
}

/**
 * Local test checkout used only when the backend hands out the simulator key
 * (PAYMENT_SIMULATOR_ENABLED, refused in staging/production). The server still
 * verifies the signed callback and the signed webhook as it would for Razorpay.
 */
function openSimulatorDialog(
  options: RazorpayCheckoutOptions,
  onFailure?: (event: RazorpayFailureEvent) => void,
): void {
  const previousFocus = document.activeElement as HTMLElement | null;
  const overlay = document.createElement('div');
  overlay.setAttribute('data-testid', 'payment-simulator');
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;background:rgba(11,31,23,.55);padding:16px';
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'payment-simulator-title');
  dialog.style.cssText =
    'background:#fff;border:1px solid #B8894A;border-radius:16px;max-width:360px;width:100%;padding:20px;font-family:inherit;color:#0B1F17';
  const title = document.createElement('h2');
  title.id = 'payment-simulator-title';
  title.textContent = 'Test payment (simulator)';
  title.style.cssText = 'font-size:18px;font-weight:600;margin:0 0 6px';
  const amount = document.createElement('p');
  amount.style.cssText = 'margin:0 0 4px;font-variant-numeric:tabular-nums;font-size:16px';
  amount.textContent = `₹${(options.amount / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })} · ${options.description}`;
  const note = document.createElement('p');
  note.style.cssText = 'margin:0 0 16px;font-size:13px;color:#5b5b5b';
  note.textContent = 'No money moves. Local testing only.';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.style.cssText = 'min-height:18px;margin:8px 0 0;font-size:13px;color:#9A5A22';

  const close = () => {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    previousFocus?.focus?.();
  };
  const makeButton = (label: string, primary: boolean, onClick: () => void | Promise<void>) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.style.cssText = `display:block;width:100%;min-height:44px;margin-top:8px;border-radius:999px;font-weight:600;cursor:pointer;${
      primary ? 'background:#0B1F17;color:#fff;border:0' : 'background:#fff;color:#0B1F17;border:1px solid #B8894A'
    }`;
    button.addEventListener('click', () => {
      void (async () => {
        buttons.forEach((b) => (b.disabled = true));
        try {
          await onClick();
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : 'Simulator error.';
          buttons.forEach((b) => (b.disabled = false));
        }
      })();
    });
    return button;
  };
  const pay = makeButton('Pay successfully', true, async () => {
    const result = await simulatePayment(options.order_id, 'captured');
    close();
    if (result.callback) options.handler(result.callback);
  });
  const decline = makeButton('Decline payment', false, async () => {
    await simulatePayment(options.order_id, 'failed');
    close();
    onFailure?.({ error: { description: 'Simulated decline', reason: 'payment_failed' } });
  });
  const cancel = makeButton('Cancel', false, () => {
    close();
    options.modal?.ondismiss?.();
  });
  const buttons = [pay, decline, cancel];
  function onKey(event: KeyboardEvent) {
    if (event.key === 'Escape') cancel.click();
  }
  document.addEventListener('keydown', onKey);
  dialog.append(title, amount, note, pay, decline, cancel, status);
  overlay.append(dialog);
  document.body.append(overlay);
  pay.focus();
}
