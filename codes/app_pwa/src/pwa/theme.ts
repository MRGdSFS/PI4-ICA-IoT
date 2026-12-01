import { useEffect, useSyncExternalStore } from "react";

export type ThemePref = "auto" | "light" | "dark";
const KEY = "sit.theme";

function stored(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark" || v === "auto") return v;
  } catch { /* sem armazenamento: usa o automático */ }
  return "auto";
}

export function resolveTheme(pref: ThemePref): "light" | "dark" {
  if (pref !== "auto") return pref;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(pref: ThemePref) {
  const t = resolveTheme(pref);
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#0a100d" : "#1E4D40");
}

let current: ThemePref = typeof window === "undefined" ? "auto" : stored();
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function setThemePref(p: ThemePref) {
  current = p;
  try { localStorage.setItem(KEY, p); } catch { /* preferência vale só nesta sessão */ }
  applyTheme(p);
  listeners.forEach((l) => l());
}

export function useTheme() {
  const pref = useSyncExternalStore(subscribe, () => current);
  useEffect(() => {
    applyTheme(pref);
    if (pref !== "auto") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => { applyTheme("auto"); listeners.forEach((l) => l()); };
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [pref]);
  return { pref, set: setThemePref, resolved: resolveTheme(pref) };
}
