"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

export const navItems = [
  { href: "/", label: "Overview" },
  { href: "/ask", label: "Ask" },
  { href: "/markets", label: "Markets" },
  { href: "/sources", label: "Sources" },
  { href: "/history", label: "History" },
] as const;

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

export function NavList({ pathname }: { pathname?: string }) {
  return (
    <ul className="flex h-14 min-w-max items-stretch gap-4 md:gap-6">
      {navItems.map((item) => {
        const active = pathname ? isActive(pathname, item.href) : false;

        return (
          <li key={item.href} className="flex">
            <Link
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex h-14 items-center whitespace-nowrap text-[13px] font-medium leading-5 transition-colors duration-150",
                active
                  ? "text-action-strong"
                  : "text-muted hover:text-ink",
              )}
            >
              {item.label}
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-0.5 bg-action"
                />
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function NavLinks() {
  const pathname = usePathname();

  return <NavList pathname={pathname} />;
}
