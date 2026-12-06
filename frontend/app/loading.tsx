import { FalsoraMark } from "@/components/brand/logo";

export default function GlobalLoading() {
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-background animate-in fade-in duration-200">
      <div className="pointer-events-none absolute inset-0 fs-dots-ink [mask-image:radial-gradient(circle,black,transparent_60%)]" />
      <div className="relative grid h-28 w-28 place-items-center">
        <div className="absolute inset-0 rounded-full border border-dashed border-primary/40 fs-spin-slow" />
        <div className="absolute inset-3 rounded-full bg-primary/15 blur-xl" />
        <div className="relative overflow-hidden rounded-[14px]">
          <FalsoraMark className="h-14 w-14" />
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[12%] fs-scanline">
            <div className="h-[2px] bg-white shadow-[0_0_10px_2px] shadow-white" />
          </div>
        </div>
      </div>
      <div className="relative text-center">
        <h2 className="font-heading text-xl font-semibold tracking-[0.2em]">FALSORA FORENSICS</h2>
        <p className="mt-2 text-sm text-muted-foreground">Synchronising forensic engine…</p>
      </div>
    </div>
  );
}
