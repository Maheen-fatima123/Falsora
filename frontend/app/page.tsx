import Link from "next/link";
import type { Metadata } from "next";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  BellRing,
  Brain,
  ChevronRight,
  FileCheck2,
  FileSearch,
  Flame,
  Gauge,
  Layers,
  Link2,
  Lock,
  Radio,
  ScanFace,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
  Users,
  Video,
} from "lucide-react";
import { FalsoraLogo } from "@/components/brand/logo";
import { HeroVisual } from "@/components/landing/hero-visual";
import { CountUp, Reveal } from "@/components/landing/reveal";

export const metadata: Metadata = {
  title: "Falsora | Forensic deepfake detection",
  description:
    "Falsora checks images and live video for deepfakes, tampering and AI-generated faces, and explains every verdict with court-ready evidence.",
};

const navLinks = [
  { href: "#how", label: "How it works" },
  { href: "#features", label: "Features" },
  { href: "#roles", label: "Who it's for" },
];

const marquee: { icon: LucideIcon; label: string }[] = [
  { icon: ScanFace, label: "Face-swap detection" },
  { icon: Layers, label: "Splicing & tampering" },
  { icon: Sparkles, label: "AI-generated faces" },
  { icon: Flame, label: "Grad-CAM heatmaps" },
  { icon: FileSearch, label: "Error Level Analysis" },
  { icon: ShieldCheck, label: "EXIF source integrity" },
  { icon: Link2, label: "Hash-chained audit trail" },
  { icon: Video, label: "Live stream monitoring" },
  { icon: FileCheck2, label: "Court-ready PDF reports" },
  { icon: BellRing, label: "Real-time alerts" },
];

const steps: {
  title: string;
  body: string;
  icon: LucideIcon;
  tags: string[];
}[] = [
  {
    title: "Submit the evidence",
    body: "Upload an image or open a live session. Falsora stores the original untouched, records its SHA-256 and perceptual fingerprint, and reads the camera metadata before anything else happens.",
    icon: Upload,
    tags: ["SHA-256", "Perceptual hash", "EXIF capture"],
  },
  {
    title: "Three detectors, one look",
    body: "Separate models check for face swaps, for spliced or edited regions, and for fully AI-generated faces. Grad-CAM and Error Level Analysis show exactly where each model looked.",
    icon: Brain,
    tags: ["Deepfake", "Tampering", "Synthetic face"],
  },
  {
    title: "A decision you can explain",
    body: "The decision engine weighs the AI evidence, source metadata and earlier fingerprints into a trust score and risk level, and writes down every rule it applied. Strong evidence is never outvoted.",
    icon: Gauge,
    tags: ["Trust score", "Risk level", "Rule trace"],
  },
  {
    title: "Humans stay in charge",
    body: "Anything doubtful is flagged and assigned to a reviewer automatically. Their decision always wins over the machine's, and both are kept side by side.",
    icon: UserCheck,
    tags: ["Auto-assign", "Review queue", "Comments"],
  },
  {
    title: "Evidence that stands up",
    body: "One click produces a forensic PDF on the server: images, heatmaps, metadata, verdict and the full audit trail, with a verification code anyone can check later.",
    icon: FileCheck2,
    tags: ["Server PDF", "Verify code", "Audit chain"],
  },
  {
    title: "Watch live, not after",
    body: "Live sessions are checked continuously for brightness, contrast and blur, so poor footage is caught before it ruins an analysis, and alerts reach the right people at once.",
    icon: Radio,
    tags: ["Quality checks", "Alerts", "Session log"],
  },
];

const features: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Flame,
    title: "See why, not just what",
    body: "Heatmaps over the face and ELA maps over the whole image turn a score into something you can point at.",
  },
  {
    icon: ShieldCheck,
    title: "Source integrity",
    body: "Camera make, editing software and timestamps are checked for signs the file has been re-saved or edited.",
  },
  {
    icon: Lock,
    title: "Tamper-evident audit trail",
    body: "Every action is hash-chained to the one before it, so a changed record shows up immediately.",
  },
  {
    icon: Activity,
    title: "Survives failures",
    body: "Analyses are queued, retried and resumed after a restart. A late answer can never overwrite a newer one.",
  },
  {
    icon: BellRing,
    title: "Alerts that reach people",
    body: "In-app and email notifications for flagged cases, assignments and high-risk results, with per-user preferences.",
  },
  {
    icon: BarChart3,
    title: "Analytics for the team",
    body: "Case volumes, detection rates and review times over any period, exportable as CSV or PDF.",
  },
];

const roles: { icon: LucideIcon; role: string; title: string; points: string[] }[] = [
  {
    icon: Users,
    role: "Public user",
    title: "Check what you were sent",
    points: ["Upload suspicious images", "Plain-language result", "Only you see your cases"],
  },
  {
    icon: UserCheck,
    role: "Reviewer",
    title: "Decide with the evidence in front of you",
    points: ["Personal review queue", "Heatmaps, ELA and metadata", "Approve or confirm with comments"],
  },
  {
    icon: ShieldCheck,
    role: "Administrator",
    title: "Run the whole operation",
    points: ["Users, roles and assignments", "Live monitoring and alerts", "Analytics and reports"],
  },
];

function SectionTitle({
  kicker,
  plain,
  accent,
  body,
  center = true,
}: {
  kicker: string;
  plain: string;
  accent: string;
  body?: string;
  center?: boolean;
}) {
  return (
    <Reveal className={center ? "mx-auto max-w-3xl text-center" : "max-w-2xl"}>
      <span className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/8 px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-primary">
        <span className="h-1.5 w-1.5 rounded-full bg-signal" />
        {kicker}
      </span>
      <h2 className="mt-5 text-4xl font-medium leading-[1.08] sm:text-5xl">
        {plain} <span className="fs-gradient-text">{accent}</span>
      </h2>
      {body && <p className="mt-5 text-lg leading-relaxed text-muted-foreground">{body}</p>}
    </Reveal>
  );
}

function StepArt({ icon: Icon, tags, index }: { icon: LucideIcon; tags: string[]; index: number }) {
  return (
    <div className="relative grid h-full min-h-[240px] place-items-center overflow-hidden rounded-3xl bg-white/[0.05] ring-1 ring-white/10">
      <div className="absolute h-[78%] aspect-square rounded-full border border-dashed border-white/15 fs-spin-slow" />
      <div className="absolute h-[52%] aspect-square rounded-full border border-white/10" />
      <div className="absolute h-40 w-40 rounded-full bg-primary/40 blur-3xl" />
      <div className="relative grid h-20 w-20 place-items-center rounded-3xl bg-gradient-to-br from-primary to-signal text-white shadow-[0_20px_50px_-10px] shadow-primary/60">
        <Icon className="h-9 w-9" strokeWidth={1.6} />
      </div>
      {tags.map((tag, i) => {
        const pos = [
          "left-[8%] top-[16%]",
          "right-[7%] top-[38%]",
          "left-[14%] bottom-[14%]",
        ][i];
        return (
          <span
            key={tag}
            className={`absolute ${pos} fs-float rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white/90 backdrop-blur`}
            style={{ animationDelay: `${-(i * 2 + index)}s` }}
          >
            {tag}
          </span>
        );
      })}
    </div>
  );
}

export default function Home() {
  return (
    <div className="relative min-h-screen overflow-x-clip bg-background text-foreground">
      {/* ------------------------------ Nav ------------------------------ */}
      <header className="sticky top-0 z-50 border-b border-transparent bg-background/75 backdrop-blur-xl supports-[backdrop-filter]:bg-background/60">
        <div className="mx-auto flex h-20 max-w-7xl items-center justify-between gap-6 px-5 sm:px-8">
          <Link href="/" aria-label="Falsora home">
            <FalsoraLogo />
          </Link>
          <nav className="hidden items-center gap-1.5 rounded-full border border-border bg-card/70 p-1.5 md:flex">
            {navLinks.map((l) => (
              <a
                key={l.href}
                href={l.href}
                className="rounded-full px-4 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {l.label}
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <Link
              href="/login"
              className="hidden rounded-xl border border-border px-4 py-2 text-sm font-medium transition-colors hover:border-foreground/30 hover:bg-muted sm:inline-flex"
            >
              Log in
            </Link>
            <Link
              href="/register"
              className="group inline-flex items-center gap-1 rounded-xl bg-ink px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary dark:bg-primary dark:hover:bg-primary/85"
            >
              Get started
              <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* ------------------------------ Hero ------------------------------ */}
      <section className="relative">
        <div className="pointer-events-none absolute inset-0 fs-dots-ink [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-5 pb-16 pt-10 sm:px-8 lg:grid-cols-[1.05fr_1fr] lg:pb-24 lg:pt-16">
          <div>
            <Reveal>
              <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground shadow-sm">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-signal opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-signal" />
                </span>
                Images and live video, checked in seconds
              </span>
            </Reveal>
            <Reveal delay={80}>
              <h1 className="mt-6 text-5xl font-medium leading-[1.02] sm:text-6xl lg:text-7xl">
                Proof, not <span className="fs-gradient-text">guesswork.</span>
              </h1>
            </Reveal>
            <Reveal delay={160}>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
                Falsora is a forensic platform for deepfakes and manipulated media. It runs three
                detectors on every image, explains each verdict with heatmaps and metadata, and keeps
                a tamper-evident record your reviewers and courts can trust.
              </p>
            </Reveal>
            <Reveal delay={240} className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/register"
                className="group inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-3 text-base font-medium text-primary-foreground shadow-[0_12px_30px_-10px] shadow-primary/70 transition-all hover:-translate-y-0.5 hover:shadow-primary/90"
              >
                Check an image free
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
              <Link
                href="/login"
                className="inline-flex items-center gap-2 rounded-xl border border-foreground/20 px-5 py-3 text-base font-medium transition-colors hover:bg-muted"
              >
                Sign in to your workspace
              </Link>
            </Reveal>
            <Reveal delay={320} className="mt-10 grid max-w-xl grid-cols-3 gap-3">
              {[
                { icon: ScanFace, label: "Pixel analysis" },
                { icon: FileSearch, label: "File forensics" },
                { icon: Video, label: "Live monitoring" },
              ].map(({ icon: Icon, label }) => (
                <div
                  key={label}
                  className="group relative overflow-hidden rounded-2xl bg-ink p-3 text-white ring-1 ring-white/5 transition-transform hover:-translate-y-1 dark:bg-card"
                >
                  <div className="absolute inset-0 fs-dots opacity-70" />
                  <div className="absolute -right-6 -top-6 h-16 w-16 rounded-full bg-primary/50 blur-2xl transition-opacity group-hover:opacity-100 sm:opacity-60" />
                  <span className="relative grid h-9 w-9 place-items-center rounded-xl bg-white/12">
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="relative mt-6 block text-[11px] font-semibold uppercase tracking-wider text-white/85">
                    {label}
                  </span>
                </div>
              ))}
            </Reveal>
          </div>
          <Reveal delay={200}>
            <HeroVisual />
          </Reveal>
        </div>
      </section>

      {/* ---------------------------- Marquee ---------------------------- */}
      <section aria-label="Capabilities" className="border-y border-border bg-card/60 py-5">
        <div className="relative overflow-hidden [mask-image:linear-gradient(90deg,transparent,black_10%,black_90%,transparent)]">
          <div className="flex w-max gap-3 fs-marquee hover:[animation-play-state:paused]">
            {[...marquee, ...marquee].map(({ icon: Icon, label }, i) => (
              <span
                key={i}
                aria-hidden={i >= marquee.length}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-border bg-background px-4 py-2 text-sm text-muted-foreground"
              >
                <Icon className="h-4 w-4 text-primary" />
                {label}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------------- How it works (stack) ---------------------- */}
      <section id="how" className="scroll-mt-24 py-24 sm:py-32">
        <div className="mx-auto max-w-7xl px-5 sm:px-8">
          <SectionTitle
            kicker="How it works"
            plain="From upload to verdict,"
            accent="every step on the record"
            body="Six stages, each one visible to the people who need it, each one written into the audit trail."
          />
          <div className="relative mt-16">
            {steps.map((s, i) => (
              <div
                key={s.title}
                className="sticky pb-6"
                style={{ top: `${96 + i * 14}px` }}
              >
                <article className="relative overflow-hidden rounded-[32px] bg-ink text-white shadow-[0_-20px_60px_-30px] shadow-black/50 ring-1 ring-white/10 dark:bg-[#11132f]">
                  <div className="absolute inset-0 fs-dots" />
                  <div className="absolute -left-20 -top-24 h-64 w-64 rounded-full bg-primary/25 blur-3xl" />
                  <div className="relative grid gap-8 p-7 sm:p-10 lg:grid-cols-[1.15fr_1fr] lg:gap-12">
                    <div className="flex flex-col">
                      <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/10 font-mono text-sm ring-1 ring-white/10">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <h3 className="mt-10 text-3xl font-medium sm:text-4xl lg:mt-auto">{s.title}</h3>
                      <p className="mt-4 max-w-xl text-base leading-relaxed text-white/75 sm:text-lg">{s.body}</p>
                    </div>
                    <StepArt icon={s.icon} tags={s.tags} index={i} />
                  </div>
                </article>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------------------- Features ---------------------------- */}
      <section id="features" className="scroll-mt-24 bg-muted/50 py-24 sm:py-32">
        <div className="mx-auto max-w-7xl px-5 sm:px-8">
          <SectionTitle
            kicker="Features"
            plain="Built for investigators,"
            accent="readable by everyone"
          />
          <div className="mt-16 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {features.map(({ icon: Icon, title, body }, i) => (
              <Reveal key={title} delay={(i % 3) * 90}>
                <div className="group h-full rounded-3xl border border-border bg-card p-7 transition-all duration-300 hover:-translate-y-1 hover:border-primary/30 hover:shadow-[0_24px_60px_-30px] hover:shadow-primary/40">
                  <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                    <Icon className="h-6 w-6" />
                  </span>
                  <h3 className="mt-8 text-xl font-medium">{title}</h3>
                  <p className="mt-3 leading-relaxed text-muted-foreground">{body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------ Roles ------------------------------ */}
      <section id="roles" className="scroll-mt-24 py-24 sm:py-32">
        <div className="mx-auto max-w-7xl px-5 sm:px-8">
          <SectionTitle kicker="Who it's for" plain="One platform," accent="three ways in" />
          <div className="mt-16 grid gap-5 lg:grid-cols-3">
            {roles.map(({ icon: Icon, role, title, points }, i) => (
              <Reveal key={role} delay={i * 110}>
                <div
                  className={`relative h-full overflow-hidden rounded-3xl p-8 ${
                    i === 1
                      ? "bg-gradient-to-br from-primary to-[#3a24c9] text-white shadow-[0_30px_70px_-30px] shadow-primary"
                      : "border border-border bg-card"
                  }`}
                >
                  {i === 1 && <div className="absolute inset-0 fs-dots" />}
                  <div className="relative">
                    <div className="flex items-center justify-between">
                      <span
                        className={`grid h-12 w-12 place-items-center rounded-2xl ${
                          i === 1 ? "bg-white/15" : "bg-signal/12 text-signal"
                        }`}
                      >
                        <Icon className="h-6 w-6" />
                      </span>
                      <span
                        className={`rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wider ${
                          i === 1 ? "bg-white/15" : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {role}
                      </span>
                    </div>
                    <h3 className="mt-10 text-2xl font-medium">{title}</h3>
                    <ul className="mt-6 space-y-3">
                      {points.map((p) => (
                        <li key={p} className="flex items-center gap-3">
                          <span
                            className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ${
                              i === 1 ? "bg-white/20" : "bg-primary/10 text-primary"
                            }`}
                          >
                            <ChevronRight className="h-3 w-3" />
                          </span>
                          <span className={i === 1 ? "text-white/90" : "text-muted-foreground"}>{p}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------ Stats ------------------------------ */}
      <section className="border-y border-border bg-card/60 py-20">
        <div className="mx-auto grid max-w-7xl gap-10 px-5 sm:grid-cols-2 sm:px-8 lg:grid-cols-4">
          {[
            { to: 3, suffix: "", label: "AI detectors on every image" },
            { to: 256, suffix: "-bit", label: "SHA hashing of all evidence" },
            { to: 3, suffix: "x", label: "Automatic retries if analysis fails" },
            { to: 100, suffix: "%", label: "Of decisions kept in the audit trail" },
          ].map((s, i) => (
            <Reveal key={s.label} delay={i * 90}>
              <div className="font-heading text-6xl font-medium tracking-tight">
                <span className="fs-gradient-text">
                  <CountUp to={s.to} suffix={s.suffix} />
                </span>
              </div>
              <p className="mt-3 max-w-[220px] text-muted-foreground">{s.label}</p>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ------------------------------- CTA ------------------------------- */}
      <section className="px-5 py-24 sm:px-8 sm:py-32">
        <Reveal className="relative mx-auto max-w-6xl overflow-hidden rounded-[36px] bg-ink px-8 py-16 text-center text-white sm:px-16 sm:py-20 dark:bg-[#11132f] dark:ring-1 dark:ring-white/10">
          <div className="absolute inset-0 fs-dots" />
          <div className="absolute -bottom-32 left-1/2 h-72 w-[70%] -translate-x-1/2 rounded-full bg-primary/45 blur-3xl" />
          <div className="absolute -top-24 right-0 h-56 w-56 rounded-full bg-signal/30 blur-3xl" />
          <div className="relative">
            <h2 className="mx-auto max-w-3xl text-4xl font-medium leading-tight sm:text-5xl">
              Not sure an image is real? <span className="text-signal">Find out.</span>
            </h2>
            <p className="mx-auto mt-5 max-w-xl text-lg text-white/70">
              Create a free public account and run your first check in under a minute.
            </p>
            <div className="mt-9 flex flex-wrap justify-center gap-3">
              <Link
                href="/register"
                className="group inline-flex items-center gap-2 rounded-xl bg-white px-6 py-3 font-medium text-ink transition-transform hover:-translate-y-0.5"
              >
                Create free account
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
              <Link
                href="/login"
                className="inline-flex items-center rounded-xl border border-white/25 px-6 py-3 font-medium text-white transition-colors hover:bg-white/10"
              >
                Log in
              </Link>
            </div>
          </div>
        </Reveal>
      </section>

      {/* ------------------------------ Footer ------------------------------ */}
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-7xl flex-col gap-8 px-5 py-12 sm:px-8 md:flex-row md:items-center md:justify-between">
          <div>
            <FalsoraLogo />
            <p className="mt-3 max-w-sm text-sm text-muted-foreground">
              Forensic deepfake and manipulation detection, with evidence you can explain.
            </p>
          </div>
          <div className="flex flex-wrap gap-x-8 gap-y-3 text-sm text-muted-foreground">
            {navLinks.map((l) => (
              <a key={l.href} href={l.href} className="hover:text-foreground">
                {l.label}
              </a>
            ))}
            <Link href="/login" className="hover:text-foreground">
              Log in
            </Link>
            <Link href="/register" className="hover:text-foreground">
              Create account
            </Link>
          </div>
        </div>
        <div className="border-t border-border py-6 text-center text-xs text-muted-foreground">
          © {new Date().getFullYear()} Falsora · Final Year Project
        </div>
      </footer>
    </div>
  );
}
