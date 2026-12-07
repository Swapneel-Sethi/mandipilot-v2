import type { Metadata, Viewport } from "next";
import { Figtree, Roboto } from "next/font/google";
import { AppShell } from "@/components/shell/app-shell";
import "./globals.css";

const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const roboto = Roboto({
  variable: "--font-roboto",
  subsets: ["latin"],
  weight: ["400", "500", "700"],
});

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
    <html lang="en" className={`${figtree.variable} ${roboto.variable}`}>
      <body className="min-h-screen bg-canvas text-ink antialiased">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
