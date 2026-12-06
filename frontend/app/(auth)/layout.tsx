import React from "react";
import Link from "next/link";
import { FalsoraLogo } from "@/components/brand/logo";
import { HeroVisual } from "@/components/landing/hero-visual";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[1fr_1.05fr]">
      {/* Brand panel (large screens) */}
      <aside className="relative hidden overflow-hidden bg-ink text-white lg:flex lg:flex-col dark:bg-[#0d0e27]">
        <div className="absolute inset-0 fs-dots" />
        <div className="absolute -left-24 top-1/3 h-80 w-80 rounded-full bg-primary/35 blur-3xl" />
        <div className="absolute -bottom-24 right-0 h-72 w-72 rounded-full bg-signal/20 blur-3xl" />
        <div className="relative flex flex-1 flex-col p-10 xl:p-14">
          <Link href="/" aria-label="Falsora home">
            <FalsoraLogo tone="light" />
          </Link>
          <div className="my-auto py-10">
            <div className="mx-auto max-w-[440px]">
              <HeroVisual />
            </div>
          </div>
          <div>
            <h2 className="max-w-md text-3xl font-medium leading-tight">
              Every verdict comes with <span className="text-signal">its evidence.</span>
            </h2>
            <p className="mt-3 max-w-md text-white/65">
              Heatmaps, metadata and a tamper-evident audit trail for every image you check.
            </p>
          </div>
        </div>
      </aside>

      {/* Form side */}
      <main className="relative flex min-h-screen flex-col">
        <div className="pointer-events-none absolute inset-0 fs-dots-ink [mask-image:radial-gradient(ellipse_at_top_right,black,transparent_65%)]" />
        <div className="relative flex items-center justify-between p-6 lg:hidden">
          <Link href="/" aria-label="Falsora home">
            <FalsoraLogo />
          </Link>
        </div>
        <div className="relative flex flex-1 items-center justify-center px-5 py-10">
          <div className="w-full max-w-md">{children}</div>
        </div>
      </main>
    </div>
  );
}
