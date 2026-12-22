import type { ElementType, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A card that lifts on hover (see `.spotlight` in globals.css). */
export function SpotlightCard({
  as: Tag = "div",
  className,
  children,
}: {
  as?: ElementType;
  className?: string;
  children: ReactNode;
}) {
  return <Tag className={cn("spotlight", className)}>{children}</Tag>;
}
