import { AlertTriangle, CheckCircle2, Clock, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { SlaState } from "@/lib/utils/sla";

interface SlaBadgeProps {
  state: SlaState;
  hoursRemaining?: number;
}

const SLA_CONFIG: Record<
  SlaState,
  { label: string; variant: "destructive" | "default" | "secondary"; icon: LucideIcon }
> = {
  breached: { label: "Overdue", variant: "destructive", icon: AlertTriangle },
  "at-risk": { label: "Due soon", variant: "default", icon: Clock },
  "on-track": { label: "On track", variant: "secondary", icon: CheckCircle2 },
};

export function SlaBadge({ state, hoursRemaining }: SlaBadgeProps) {
  const { label, variant, icon: Icon } = SLA_CONFIG[state];

  return (
    <Badge variant={variant} className="gap-1">
      <Icon className="h-3 w-3" aria-hidden="true" />
      <span>{label}</span>
      {hoursRemaining !== undefined && hoursRemaining > 0 && state !== "breached" && (
        <span>
          (
          {hoursRemaining < 1
            ? `${Math.floor(hoursRemaining * 60)}m`
            : `${Math.floor(hoursRemaining)}h`}
          )
        </span>
      )}
    </Badge>
  );
}
