import type { ReactNode } from "react";
import { CompactFooter } from "@/components/shell/compact-footer";
import { SkipLink } from "@/components/shell/skip-link";
import { TopNav } from "@/components/shell/top-nav";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-canvas">
      <SkipLink />
      <TopNav />
      <main id="main-content" className="flex-1">
        <div className="page-container py-6">{children}</div>
      </main>
      <CompactFooter />
    </div>
  );
}
