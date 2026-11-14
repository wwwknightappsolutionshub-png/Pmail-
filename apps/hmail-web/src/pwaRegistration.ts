import { registerSW } from "virtual:pwa-register";

let refreshApp: ((reloadPage?: boolean) => Promise<void>) | null = null;
let notifyUpdate: (() => void) | null = null;
let registration: ServiceWorkerRegistration | null = null;
let reloadingForUpdate = false;

export function setPwaUpdateNotifier(notifier: () => void) {
  notifyUpdate = notifier;
}

export function initPwaRegistration() {
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloadingForUpdate) return;
      reloadingForUpdate = true;
      window.location.reload();
    });
  }

  refreshApp = registerSW({
    immediate: true,
    onNeedRefresh() {
      notifyUpdate?.();
    },
    onRegisteredSW(_url, nextRegistration) {
      registration = nextRegistration ?? null;
      if (!nextRegistration) return;
      const syncMail = () => {
        if (document.visibilityState === "visible") {
          void fetch("/api/pwa/mail-sync/trigger", { method: "POST", credentials: "include" });
        }
      };
      window.setInterval(syncMail, 2 * 60 * 1000);
      nextRegistration.addEventListener("updatefound", () => syncMail());
    },
  });
}

export async function applyPwaUpdate(reloadPage = true) {
  await refreshApp?.(reloadPage);
}

export async function checkForServiceWorkerUpdate(): Promise<void> {
  try {
    await registration?.update();
  } catch {
    // The worker file can be unreachable for one tick.
  }
}
