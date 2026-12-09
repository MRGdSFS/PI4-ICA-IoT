import type { ReactNode } from "react";

const P = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);

export const Icons = {
  expand: () => <P><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></P>,
  plus: () => <P><path d="M12 5v14M5 12h14" /></P>,
  minus: () => <P><path d="M5 12h14" /></P>,
  close: () => <P><path d="M6 6l12 12M18 6L6 18" /></P>,
  home: () => <P><path d="M3 11l9-7 9 7" /><path d="M5 10v10h14V10" /></P>,
  chart: () => <P><path d="M4 20V4" /><path d="M4 20h16" /><path d="M7 15l4-5 3 3 5-7" /></P>,
  bell: () => <P><path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4z" /><path d="M10 21h4" /></P>,
  gear: () => <P><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></P>,
  check: () => <P><circle cx="12" cy="12" r="9" /><path d="M8 12l3 3 5-6" /></P>,
  alert: () => <P><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18h.01" /></P>,
  off: () => <P><circle cx="12" cy="12" r="9" /><path d="M8 8l8 8M16 8l-8 8" /></P>,
  drop: () => <P><path d="M12 3c-4 5-6 8-6 11a6 6 0 0 0 12 0c0-3-2-6-6-11z" /></P>,
  power: () => <P><path d="M12 3v9" /><path d="M6.5 6.5a8 8 0 1 0 11 0" /></P>,
  wifi: () => <P><path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0" /><path d="M12 19.5h.01" /></P>,
  eye: () => <P><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></P>,
  thermo: () => <P><path d="M14 14.5V5a2 2 0 0 0-4 0v9.5a4 4 0 1 0 4 0z" /></P>,
  cloud: () => <P><path d="M7 18a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17 8.5a4.8 4.8 0 0 1 .5 9.5z" /></P>,
  wind: () => <P><path d="M3 9h11a3 3 0 1 0-3-3M3 15h14a3 3 0 1 1-3 3M3 12h7" /></P>,
  leaf: () => <P><path d="M5 19c0-9 5-14 15-14 0 10-5 15-14 15" /><path d="M5 19c3-5 6-8 10-10" /></P>,
  refresh: () => <P><path d="M20 11a8 8 0 0 0-14-4L4 9" /><path d="M4 4v5h5" /><path d="M4 13a8 8 0 0 0 14 4l2-2" /><path d="M20 20v-5h-5" /></P>,
  sun: () => <P><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" /></P>,
  moon: () => <P><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></P>,
  filter: () => <P><path d="M3 5h18l-7 8v6l-4-2v-4z" /></P>,
  download: () => <P><path d="M12 4v11" /><path d="M7 11l5 5 5-5" /><path d="M5 20h14" /></P>,
  search: () => <P><circle cx="11" cy="11" r="6" /><path d="M20 20l-4-4" /></P>,
  sort: () => <P><path d="M7 4v16M7 20l-3-3M7 20l3-3" /><path d="M17 20V4M17 4l-3 3M17 4l3 3" /></P>,
  gap: () => <P><circle cx="12" cy="12" r="9" strokeDasharray="3 3" /><path d="M12 8v5" /></P>,
};
