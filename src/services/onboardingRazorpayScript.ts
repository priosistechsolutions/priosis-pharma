const CHECKOUT_URL =
  "https://checkout.razorpay.com/v1/checkout.js";

const LOAD_TIMEOUT_MS = 15000;

type CheckoutInstance = {
  open: () => void;
  close?: () => void;
};

export type RazorpayConstructor = new (
  options: Record<string, unknown>
) => CheckoutInstance;

let pending: Promise<RazorpayConstructor | null> | null = null;

function getConstructor(): RazorpayConstructor | null {
  if (typeof window === "undefined") return null;

  const candidate = (
    window as unknown as { Razorpay?: unknown }
  ).Razorpay;

  return typeof candidate === "function"
    ? candidate as RazorpayConstructor
    : null;
}

export function loadOnboardingRazorpayScript():
  Promise<RazorpayConstructor | null> {

  if (
    typeof window === "undefined" ||
    typeof document === "undefined"
  ) {
    return Promise.resolve(null);
  }

  const available = getConstructor();

  if (available) {
    return Promise.resolve(available);
  }

  if (pending) return pending;

  const operation = new Promise<RazorpayConstructor | null>(
    (resolve) => {
      let script: HTMLScriptElement | null = null;
      let owned = false;
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      function finish(success: boolean) {
        if (settled) return;
        settled = true;

        if (timer !== undefined) {
          clearTimeout(timer);
        }

        script?.removeEventListener("load", onLoad);
        script?.removeEventListener("error", onError);

        const constructor = success
          ? getConstructor()
          : null;

        if (!constructor && owned) {
          script?.remove();
        }

        resolve(constructor);
      }

      function onLoad() {
        finish(true);
      }

      function onError() {
        finish(false);
      }

      try {
        script = Array.from(document.scripts).find(
          item => item.src === CHECKOUT_URL
        ) ?? null;

        if (!script) {
          script = document.createElement("script");
          script.src = CHECKOUT_URL;
          script.async = true;
          owned = true;
        }

        script.addEventListener("load", onLoad);
        script.addEventListener("error", onError);

        timer = setTimeout(
          () => finish(false),
          LOAD_TIMEOUT_MS
        );

        if (owned) {
          document.head.appendChild(script);
        }

        if (getConstructor()) {
          finish(true);
        }
      } catch {
        finish(false);
      }
    }
  );

  pending = operation.finally(() => {
    pending = null;
  });

  return pending;
}