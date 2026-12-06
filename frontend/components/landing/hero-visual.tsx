import { BadgeCheck, Camera, Fingerprint, ShieldCheck } from "lucide-react";

/**
 * The hero illustration: an evidence card being scanned.
 * Everything is drawn in SVG/CSS (no stock photos), and every animation
 * stops when the visitor has asked for reduced motion.
 */

const branches = [
  { label: "Face swap", value: 12, color: "bg-primary" },
  { label: "Tampering / splice", value: 8, color: "bg-signal" },
  { label: "AI-generated face", value: 5, color: "bg-amber-400" },
];

function Portrait() {
  return (
    <svg viewBox="0 0 240 300" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id="hv-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e9e5ff" />
          <stop offset="1" stopColor="#fbe9dc" />
        </linearGradient>
        <linearGradient id="hv-skin" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f3c9a8" />
          <stop offset="1" stopColor="#e2a985" />
        </linearGradient>
        <linearGradient id="hv-cloth" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3b2fc9" />
          <stop offset="1" stopColor="#14143a" />
        </linearGradient>
        <radialGradient id="hv-heat">
          <stop offset="0" stopColor="#ff3d5a" stopOpacity="0.85" />
          <stop offset="0.45" stopColor="#ffb02e" stopOpacity="0.55" />
          <stop offset="1" stopColor="#ffd84d" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="240" height="300" fill="url(#hv-bg)" />
      {/* shoulders and neck */}
      <path d="M30 300c4-52 40-78 90-78s86 26 90 78z" fill="url(#hv-cloth)" />
      <path d="M102 196h36v34c-6 8-30 8-36 0z" fill="#dca07c" />
      {/* hair back */}
      <path d="M62 128c-6-58 30-90 60-90s66 28 58 92c-2 28-10 52-18 64H80c-10-14-16-38-18-66z" fill="#2b1d3a" />
      {/* face */}
      <ellipse cx="120" cy="134" rx="46" ry="58" fill="url(#hv-skin)" />
      {/* hair front */}
      <path d="M72 116c8-34 30-50 54-50 22 0 42 14 50 40-22-4-44-16-56-30-8 20-28 34-48 40z" fill="#2b1d3a" />
      {/* features */}
      <path d="M96 128q8-6 16 0M128 128q8-6 16 0" stroke="#3a2630" strokeWidth="2.4" strokeLinecap="round" fill="none" />
      <path d="M120 136v16q-3 3-6 2" stroke="#b47a5a" strokeWidth="2" strokeLinecap="round" fill="none" />
      <path d="M106 166q14 9 28 0" stroke="#a5425a" strokeWidth="3" strokeLinecap="round" fill="none" />
      {/* Grad-CAM style heat over the jawline */}
      <ellipse className="fs-heat" cx="146" cy="160" rx="34" ry="30" fill="url(#hv-heat)" />
      {/* landmark mesh */}
      <g stroke="#13c2a8" strokeOpacity="0.55" strokeWidth="0.8" fill="none">
        <path d="M84 120L104 126L120 118L136 126L156 120M104 126L120 150L136 126M104 126L100 160L120 150L140 160L136 126M100 160L120 182L140 160M84 120L100 160M156 120L140 160" />
      </g>
      <g fill="#13c2a8">
        {[
          [84, 120], [104, 126], [120, 118], [136, 126], [156, 120], [120, 150],
          [100, 160], [140, 160], [120, 182],
        ].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="2" />
        ))}
      </g>
      {/* face box */}
      <rect x="66" y="70" width="108" height="130" rx="10" fill="none" stroke="#13c2a8" strokeWidth="1.6" className="fs-dash" />
      <rect x="66" y="56" width="62" height="16" rx="5" fill="#13c2a8" />
      <text x="72" y="67.5" fontSize="9" fontFamily="ui-monospace, monospace" fill="#04231f" fontWeight="700">
        FACE 0.98
      </text>
    </svg>
  );
}

function TrustRing({ value }: { value: number }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative grid h-20 w-20 place-items-center">
      <svg viewBox="0 0 76 76" className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle cx="38" cy="38" r={r} stroke="currentColor" strokeOpacity="0.12" strokeWidth="7" fill="none" />
        <circle
          cx="38"
          cy="38"
          r={r}
          stroke="url(#hv-ring)"
          strokeWidth="7"
          strokeLinecap="round"
          fill="none"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - value / 100)}
        />
        <defs>
          <linearGradient id="hv-ring" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#6d4dff" />
            <stop offset="1" stopColor="#13c2a8" />
          </linearGradient>
        </defs>
      </svg>
      <div className="text-center leading-none">
        <div className="font-heading text-xl font-semibold">{value}</div>
        <div className="mt-0.5 text-[9px] uppercase tracking-widest text-muted-foreground">trust</div>
      </div>
    </div>
  );
}

export function HeroVisual() {
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[560px] text-foreground">
      {/* orbit rings */}
      <div className="absolute inset-[4%] rounded-full border border-dashed border-primary/25 fs-spin-slow">
        <span className="absolute -top-1.5 left-1/2 h-3 w-3 rounded-full bg-primary shadow-[0_0_0_6px] shadow-primary/15" />
        <span className="absolute bottom-[14%] left-[3%] h-2.5 w-2.5 rounded-full bg-signal shadow-[0_0_0_6px] shadow-signal/15" />
        <span className="absolute right-[6%] top-[22%] h-2 w-2 rounded-full bg-amber-400" />
      </div>
      <div className="absolute inset-[16%] rounded-full bg-gradient-to-br from-primary/15 via-transparent to-signal/15 blur-2xl" />

      {/* evidence card */}
      <div className="absolute left-1/2 top-1/2 w-[86%] -translate-x-1/2 -translate-y-1/2 rounded-[28px] border border-border/70 bg-card/95 p-3 shadow-[0_30px_80px_-20px] shadow-primary/30 backdrop-blur sm:p-4">
        <div className="mb-3 flex items-center justify-between px-1">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <span className="h-2 w-2 rounded-full bg-signal fs-glow" /> Analysing evidence
          </div>
          <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground">case #A7F3</span>
        </div>
        <div className="grid grid-cols-[1.05fr_1fr] gap-3">
          {/* portrait under the scanner */}
          <div className="relative overflow-hidden rounded-2xl">
            <Portrait />
            <div className="pointer-events-none absolute inset-x-0 top-0 h-[10%] fs-scanline">
              <div className="h-full bg-gradient-to-b from-transparent to-signal/35" />
              <div className="h-[2px] bg-signal shadow-[0_0_14px_2px] shadow-signal" />
            </div>
          </div>

          {/* analysis panel */}
          <div className="flex flex-col gap-3 rounded-2xl bg-muted/60 p-3">
            <div className="flex items-center gap-3">
              <TrustRing value={91} />
              <div>
                <div className="text-[10px] uppercase tracking-widest text-muted-foreground">verdict</div>
                <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  <ShieldCheck className="h-3.5 w-3.5" /> Low risk
                </div>
              </div>
            </div>
            <div className="space-y-2.5">
              {branches.map((b, i) => (
                <div key={b.label}>
                  <div className="mb-1 flex justify-between text-[11px]">
                    <span className="text-muted-foreground">{b.label}</span>
                    <span className="font-mono font-medium">{b.value}%</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-foreground/10">
                    <div
                      className={`h-full rounded-full ${b.color} fs-fill`}
                      style={{ width: `${Math.max(b.value * 3, 10)}%`, animationDelay: `${400 + i * 250}ms` }}
                    />
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-auto rounded-xl border border-dashed border-border bg-card/70 p-2 font-mono text-[10px] leading-relaxed text-muted-foreground">
              sha256 <span className="text-foreground">9f2c…e41a</span>
              <br />
              audit chain <span className="text-signal">intact</span>
            </div>
          </div>
        </div>
      </div>

      {/* floating chips */}
      <div className="absolute left-0 top-[9%] fs-float">
        <div className="flex items-center gap-2 rounded-2xl border border-border/70 bg-card px-3 py-2 text-xs font-medium shadow-lg">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-primary/12 text-primary">
            <Fingerprint className="h-4 w-4" />
          </span>
          Fingerprint match
        </div>
      </div>
      <div className="absolute bottom-[8%] right-0 fs-float [animation-delay:-3s]">
        <div className="flex items-center gap-2 rounded-2xl border border-border/70 bg-card px-3 py-2 text-xs font-medium shadow-lg">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-signal/15 text-signal">
            <Camera className="h-4 w-4" />
          </span>
          EXIF: camera original
        </div>
      </div>
      <div className="absolute right-[6%] top-[4%] fs-float [animation-delay:-1.5s]">
        <div className="flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[11px] font-medium text-white shadow-lg dark:bg-primary">
          <BadgeCheck className="h-3.5 w-3.5 text-signal dark:text-white" /> Court-ready report
        </div>
      </div>
    </div>
  );
}
