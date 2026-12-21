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

