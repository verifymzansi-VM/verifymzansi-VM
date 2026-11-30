import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";

const alertVariants = cva(
  "relative w-full rounded-xl border px-4 py-3.5 text-sm flex gap-3 items-start shadow-xs",
  {
    variants: {
      variant: {
        default: "bg-background text-foreground",
        info: "border-border bg-muted text-foreground",
        success: "border-meaning-ok/40 bg-meaning-ok/10 text-foreground",
        warning: "border-meaning-warn/40 bg-meaning-warn/10 text-foreground",
        destructive:
          "border-destructive/50 bg-destructive/10 text-destructive dark:border-destructive/50 dark:bg-destructive/10",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

const alertIcons = {
  default: Info,
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  destructive: XCircle,
} as const;

/** One colour per meaning (trust-patches-and-colours spec). */
const alertIconColours = {
  default: "text-meaning-info",
  info: "text-meaning-info",
  success: "text-meaning-ok",
  warning: "text-meaning-warn",
  destructive: "text-destructive",
} as const;

export interface AlertProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof alertVariants> {
  /** Hide the default icon */
  hideIcon?: boolean;
}

const Alert = React.forwardRef<HTMLDivElement, AlertProps>(
  ({ className, variant = "default", hideIcon, children, ...props }, ref) => {
    const IconComponent = alertIcons[variant ?? "default"];
    return (
      <div ref={ref} role="alert" className={cn(alertVariants({ variant }), className)} {...props}>
        {!hideIcon && (
          <IconComponent
            className={cn("h-4 w-4 mt-0.5 flex-shrink-0", alertIconColours[variant ?? "default"])}
          />
        )}
        <div className="flex-1">{children}</div>
      </div>
    );
  }
);
Alert.displayName = "Alert";

const AlertTitle = React.forwardRef<HTMLParagraphElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, ...props }, ref) => (
    <h5
      ref={ref}
      className={cn("font-semibold leading-none tracking-tight", className)}
      {...props}
    />
  )
);
AlertTitle.displayName = "AlertTitle";

const AlertDescription = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("text-sm [&_p]:leading-relaxed mt-1", className)} {...props} />
  )
);
AlertDescription.displayName = "AlertDescription";

export { Alert, AlertTitle, AlertDescription };
