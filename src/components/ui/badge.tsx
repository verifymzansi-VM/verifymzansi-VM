import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/80",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/80",
        outline: "text-foreground",
        // Marketplace area badges
        "mzansi-market": "area-mzansi-market border",
        // Status badges
        live: "border-transparent bg-meaning-ok/10 text-meaning-ok",
        pending: "border-transparent bg-meaning-warn/10 text-meaning-warn",
        rejected: "border-transparent bg-meaning-bad/10 text-meaning-bad",
        draft: "border-transparent bg-muted text-muted-foreground",
        verified:
          "border-transparent bg-meaning-ok/10 text-meaning-ok ring-1 ring-inset ring-meaning-ok/30",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge };
