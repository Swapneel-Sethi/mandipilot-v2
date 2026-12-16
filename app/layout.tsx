import type { Metadata, Viewport } from "next";
import "@fontsource-variable/figtree";
import "@fontsource-variable/roboto";
import { AppShell } from "@/components/shell/app-shell";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "MandiPilot v2",
    template: "%s · MandiPilot v2",
  },
  description:
    "Agricultural commerce intelligence. Compare market routes on net realization, not headline price.",
  applicationName: "MandiPilot v2",
};

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: "#FAFAFA",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-canvas text-ink antialiased">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
