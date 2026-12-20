import type { ReactNode } from "react";

/**
 * Shared shell for sticky bottom action bars on mobile (listing, business and
 * promotion detail pages). Frosted glass panel, safe-area aware, hidden on
 * desktop where the sidebar contact card is visible.
 */
export function MobileButtonRow({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-lg gap-2 [&>*]:min-w-0 [&>*]:flex-col [&>*]:gap-0.5 [&>*]:text-center [&>*]:text-xs [&>*]:leading-tight [&>*]:flex-1 [&>*]:min-h-14 [&>*:first-child]:flex-[1.3] [&>*:first-child]:text-sm [overflow-wrap:normal] [&>*]:break-normal [&>*]:px-1 [&_svg]:shrink-0">
      {children}
    </div>
  );
}
export function StickyMobileBar({ children }: { children: ReactNode }) {
  return (
    <div className="glass-panel fixed inset-x-0 bottom-0 z-40 px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3 lg:hidden">
      <MobileButtonRow>{children}</MobileButtonRow>
    </div>
  );
}
