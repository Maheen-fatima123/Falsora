"use client";

import { useState, useEffect } from "react";
import {
  Home,
  Folder,
  Settings,
  ShieldAlert,
  BarChart3,
  LogOut,
  Users,
  Bell,
  Radio,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FalsoraLogo } from "@/components/brand/logo";
import { useNotifications } from "@/components/notifications-provider";
import { fetchApi } from "@/lib/api";
import { navForRole, readStoredUser, sidebarLabel } from "@/lib/rbac";

const iconMap = {
  home: Home,
  folder: Folder,
  users: Users,
  alerts: ShieldAlert,
  analytics: BarChart3,
  settings: Settings,
  bell: Bell,
  streams: Radio,
};

export function AppSidebar() {
  const pathname = usePathname();
  const { unread } = useNotifications();
  const [currentUser, setCurrentUser] = useState<{
    name: string;
    email: string;
    role: string;
  } | null>(null);

  useEffect(() => {
    const stored = readStoredUser();
    if (stored) {
      setCurrentUser({
        name: stored.name,
        email: stored.email,
        role: stored.role,
      });
    } else {
      setCurrentUser({
        name: "Falsora Admin",
        email: "admin@falsora.ai",
        role: "Administrator",
      });
    }
  }, []);

  const handleLogout = async () => {
    try {
      await fetchApi("http://localhost:4000/api/auth/logout", {
        method: "POST",
        credentials: "include",
      });
    } catch (e) {}
    localStorage.removeItem("falsora_user");
    document.cookie =
      "auth_session=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT";
    document.cookie =
      "auth_token=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT";
    window.location.href = "/login";
  };

  const role = currentUser?.role || "Administrator";
  const visibleItems = navForRole(role);

  const isActive = (url: string) =>
    pathname === url || (url !== "/dashboard/admin" && pathname.startsWith(url + "/"));

  return (
    <Sidebar className="border-r-0">
      <SidebarHeader className="relative gap-4 overflow-hidden p-4 pb-5">
        <div className="pointer-events-none absolute -left-10 -top-16 h-36 w-36 rounded-full bg-sidebar-primary/30 blur-3xl" />
        <Link href="/" className="relative" aria-label="Falsora home">
          <FalsoraLogo tone="light" markClassName="h-9 w-9" />
        </Link>
        <div className="relative flex items-center gap-3 rounded-2xl bg-white/[0.06] p-2.5 ring-1 ring-white/10">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-sidebar-primary to-signal font-heading text-sm font-semibold text-white">
            {(currentUser?.name || "U").trim().charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-white">{currentUser?.name || "User"}</div>
            <div className="text-[11px] text-sidebar-foreground/60">{role}</div>
          </div>
        </div>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>{sidebarLabel(role)}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {visibleItems.map((item) => {
                const Icon = iconMap[item.icon] || Home;
                return (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      isActive={isActive(item.url)}
                      render={<Link href={item.url} />}
                      className="h-10 cursor-pointer rounded-xl px-3 text-sidebar-foreground/80 transition-colors duration-200 data-active:bg-gradient-to-r data-active:from-sidebar-primary/90 data-active:to-sidebar-primary/55 data-active:text-white data-active:shadow-[0_10px_24px_-12px] data-active:shadow-sidebar-primary"
                    >
                      <Icon className="h-4 w-4" />
                      <span>{item.title}</span>
                    </SidebarMenuButton>
                    {item.url === "/dashboard/alerts" && unread > 0 && (
                      <SidebarMenuBadge
                        className="rounded-full bg-destructive text-white peer-hover/menu-button:text-white peer-data-active/menu-button:text-white"
                        aria-label={`${unread} unread notifications`}
                      >
                        {unread > 99 ? "99+" : unread}
                      </SidebarMenuBadge>
                    )}
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border p-4">
        <SidebarMenuButton
          onClick={handleLogout}
          className="h-10 w-full cursor-pointer rounded-xl px-3 text-red-300 transition-colors hover:bg-red-500/15 hover:text-red-200"
        >
          <LogOut className="h-4 w-4" />
          <span>Sign Out</span>
        </SidebarMenuButton>
      </SidebarFooter>
    </Sidebar>
  );
}
