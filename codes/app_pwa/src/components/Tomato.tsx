// Ilustração do tomate usada na identidade (resumo da tela inicial).
export function Tomato({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="tm-body" cx=".36" cy=".3" r=".85">
          <stop offset="0" stopColor="#ff7a5c" />
          <stop offset=".55" stopColor="#e2482c" />
          <stop offset="1" stopColor="#a82c16" />
        </radialGradient>
        <linearGradient id="tm-leaf" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8fdcae" />
          <stop offset="1" stopColor="#3c9a6d" />
        </linearGradient>
      </defs>
      <path d="M60 30C40 22 12 34 10 66c-2 30 24 46 50 46s52-16 50-46C108 34 80 22 60 30z" fill="url(#tm-body)" />
      <ellipse cx="34" cy="58" rx="9" ry="16" fill="#fff" opacity=".22" transform="rotate(18 34 58)" />
      <g fill="url(#tm-leaf)">
        <path d="M60 38C52 28 38 28 27 40c13 3 25 4 33-2z" />
        <path d="M60 38C68 28 82 28 93 40c-13 3-25 4-33-2z" />
        <path d="M60 38C48 40 36 50 36 62c12-3 22-10 24-24z" />
        <path d="M60 38C72 40 84 50 84 62c-12-3-22-10-24-24z" />
        <path d="M60 38c-5 10-5 18 0 27 5-9 5-17 0-27z" />
      </g>
      <path d="M60 38C60 28 63 21 70 14" fill="none" stroke="#3c9a6d" strokeWidth="6" strokeLinecap="round" />
    </svg>
  );
}
