import { FalsoraMark } from "@/components/brand/logo";

export default function DashboardLoading() {
  return (
    <div className="flex min-h-[70vh] flex-1 flex-col items-center justify-center gap-5 animate-in fade-in duration-300">
      <div className="relative grid h-24 w-24 place-items-center">
        <div className="absolute inset-0 rounded-full border border-dashed border-primary/40 fs-spin-slow" />
        <div className="relative overflow-hidden rounded-[12px]">
          <FalsoraMark className="h-12 w-12" />
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[12%] fs-scanline">
            <div className="h-[2px] bg-white shadow-[0_0_10px_2px] shadow-white" />
          </div>
        </div>
      </div>
      <div className="text-center">
        <h3 className="font-heading text-lg font-semibold">Falsora Forensics Platform</h3>
        <p className="mt-1 text-sm text-muted-foreground">Loading workspace data…</p>
      </div>
    </div>
  );
}
