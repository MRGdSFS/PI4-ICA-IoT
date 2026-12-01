import { useState, useSyncExternalStore } from "react";

interface InstallEvent extends Event {
  prompt: () => Promise<unknown>;
}

// Tudo aqui vive fora do React e é iniciado uma vez ao carregar o app. O Chrome dispara "beforeinstallprompt"
// uma única vez, logo no começo, e o service worker precisa estar registrado desde a primeira tela:
// qualquer tela que abrir depois (Ajustes, cartão de instalação) encontra o estado pronto.
let installEvent: InstallEvent | null = null;
let waiting: ServiceWorkerRegistration | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);

export function startPwa() {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e as InstallEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    emit();
  });

  if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return;
  navigator.serviceWorker.register("./sw.js").then((reg) => {
    const check = () => {
      if (reg.waiting && navigator.serviceWorker.controller) {
        waiting = reg;
        emit();
      }
    };
    check();
    reg.addEventListener("updatefound", () => reg.installing?.addEventListener("statechange", check));
  });
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloaded) return;
    reloaded = true;
    window.location.reload();
  });
}

export function usePwa() {
  const event = useSyncExternalStore(subscribe, () => installEvent);
  const update = useSyncExternalStore(subscribe, () => waiting);
  const [standalone] = useState(() => window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

  return {
    standalone,
    canInstall: !!event,
    install: async () => {
      if (!installEvent) return;
      const e = installEvent;
      installEvent = null;
      emit();
      await e.prompt();
    },
    updateAvailable: !!update,
    applyUpdate: () => waiting?.waiting?.postMessage("SKIP_WAITING"),
  };
}
