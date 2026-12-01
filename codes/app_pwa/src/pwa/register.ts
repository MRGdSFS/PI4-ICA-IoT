import { useEffect, useState } from "react";

interface InstallEvent extends Event {
  prompt: () => Promise<void>;
}

export function usePwa() {
  const [installEvent, setInstallEvent] = useState<InstallEvent | null>(null);
  const [update, setUpdate] = useState<ServiceWorkerRegistration | null>(null);
  const [standalone] = useState(() => window.matchMedia("(display-mode: standalone)").matches);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as InstallEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return;
    navigator.serviceWorker.register("./sw.js").then((reg) => {
      const check = () => {
        if (reg.waiting && navigator.serviceWorker.controller) setUpdate(reg);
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
  }, []);

  return {
    standalone,
    canInstall: !!installEvent,
    install: async () => {
      await installEvent?.prompt();
      setInstallEvent(null);
    },
    updateAvailable: !!update,
    applyUpdate: () => update?.waiting?.postMessage("SKIP_WAITING"),
  };
}
