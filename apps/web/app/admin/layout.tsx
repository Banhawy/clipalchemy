import type { ReactNode } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { requireAdmin } from "@/lib/admin-guard";
import { AdminTabs } from "./AdminTabs";
import "./admin.css";

export const metadata = { title: "Admin · ClipAlchemy" };
// Admin pages are per-viewer and DB-backed; never prerender them at build.
export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  // First line of defence only: layouts are not re-run on every client navigation and do not
  // protect server actions, so every page and action calls requireAdmin() itself too.
  await requireAdmin();
  return (
    <>
      <SiteHeader />
      <div className="admin">
        <p className="kicker">Admin</p>
        <AdminTabs />
        {children}
      </div>
    </>
  );
}
