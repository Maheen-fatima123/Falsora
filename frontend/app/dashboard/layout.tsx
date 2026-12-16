"use client";

import React, { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { NotificationsProvider } from "@/components/notifications-provider";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { Moon, Sun } from "lucide-react";
import {
  canAccessPath,
  readStoredUser,
  roleHome,
} from "@/lib/rbac";

const routeTitleMap: Record<string, { title: string; subtitle: string }> = {
  "/dashboard": { title: "Overview", subtitle: "System health and recent forensic activity." },
  "/dashboard/admin": {
    title: "Control Center",
    subtitle: "Platform overview for administrators.",
  },
  "/dashboard/reviewer": {
    title: "My Queue",
    subtitle: "Cases assigned to you, waiting for review.",
  },
  "/dashboard/user": {
    title: "Check Image",
    subtitle: "Upload an image and get an integrity result.",
  },
  "/dashboard/cases": {
    title: "Cases",
    subtitle: "Investigations filtered for your role.",
  },
  "/dashboard/streams": {
    title: "Live Streams",
    subtitle: "Live face authenticity — self-check, invite link, or reviewer monitor.",
  },
  "/dashboard/alerts": {
    title: "Alerts & Notifications",
    subtitle: "Notifications and critical system events.",
  },
  "/dashboard/analytics": {
    title: "Analytics",
    subtitle: "Case volumes, detections, and review performance.",
  },
  "/dashboard/settings": {
    title: "Users & Settings",
    subtitle: "Accounts, roles, and platform preferences.",
  },
};

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { setTheme, theme } = useTheme();
  const pathname = usePathname();
  const router = useRouter();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const user = readStoredUser();
    const role = user?.role || "Administrator";
    const home = roleHome(role);

    if (pathname === "/dashboard") {
      router.replace(home);
      return;
    }

    if (!canAccessPath(role, pathname)) {
      router.replace(home);
      return;
    }

    setReady(true);
  }, [pathname, router]);

  const getPageInfo = () => {
    if (routeTitleMap[pathname]) return routeTitleMap[pathname];
    if (pathname.startsWith("/dashboard/cases/")) {
      return {
        title: "Case Details",
        subtitle: "Forensic analysis and deepfake inspection.",
      };
    }
    if (pathname.endsWith("/quality")) {
      return {
        title: "Live Monitor",
        subtitle: "Camera and connection quality for this session.",
      };
    }
    if (pathname.startsWith("/dashboard/streams/")) {
      return {
        title: "Live Session",
        subtitle: "Real-time face authenticity scoring.",
      };
    }
    return {
      title: "Falsora",
      subtitle: "Advanced Deepfake Detection",
    };
  };

  const currentPage = getPageInfo();

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
        Loading workspace…
      </div>
    );
  }

  return (
    <NotificationsProvider>
    <SidebarProvider>
      <div className="flex min-h-screen w-full bg-background overflow-hidden relative">
        <div className="pointer-events-none absolute inset-0 -z-10 fs-dots-ink [mask-image:linear-gradient(to_bottom,black,transparent_420px)]" />
        <div className="pointer-events-none absolute -top-40 right-0 -z-10 h-80 w-[40rem] rounded-full bg-primary/10 blur-3xl" />

        <AppSidebar />

        <main className="flex-1 flex flex-col min-w-0">
          <header className="sticky top-0 z-10 flex h-16 items-center gap-4 border-b border-border/70 bg-background/70 px-6 backdrop-blur-xl">
            <SidebarTrigger />
            <div className="h-6 w-px bg-border/60 mx-2" />
            <div className="flex-1 flex flex-col justify-center">
              <h1 className="font-heading text-base font-semibold leading-tight">
                {currentPage.title}
              </h1>
              <p className="text-xs leading-tight text-muted-foreground">
                {currentPage.subtitle}
              </p>
            </div>
            <div className="flex items-center gap-4">
              <Button
                variant="outline"
                size="icon"
                className="h-9 w-9 rounded-xl"
                onClick={() => setTheme(theme === "light" ? "dark" : "light")}
              >
                <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
                <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
                <span className="sr-only">Toggle theme</span>
              </Button>
            </div>
          </header>

          <div className="flex-1 overflow-auto p-6 lg:p-8">
            <div className="mx-auto max-w-7xl w-full">{children}</div>
          </div>
        </main>
      </div>
    </SidebarProvider>
    </NotificationsProvider>
  );
}
