import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import type { LucideIcon } from "lucide-react";

interface StatItem {
  icon: LucideIcon;
  label: string;
  value: number | string;
  trend?: { value: number; isPositive: boolean };
  href?: string;
}

interface AreaOverviewStatsProps {
  stats: StatItem[];
}

export function AreaOverviewStats({ stats }: AreaOverviewStatsProps) {
  return (
    <div className="grid grid-cols-2 gap-4 2xl:grid-cols-5 [&>:last-child:nth-child(odd)]:col-span-2 2xl:[&>:last-child:nth-child(odd)]:col-span-1">
      {stats.map((stat) => {
        const Icon = stat.icon;
        const card = (
          <Card
            key={stat.label}
            className={stat.href ? "h-full hover:border-foreground/20" : undefined}
          >
            <CardContent className="pt-6">
              <div className="flex items-center gap-3">
                <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-muted text-muted-foreground">
                  <Icon className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-2xl font-bold font-display">{stat.value}</p>
                  <div className="flex items-center gap-1">
                    <p className="text-xs text-muted-foreground">{stat.label}</p>
                    {stat.trend && (
                      <span
                        className={`text-xs font-medium ${
                          stat.trend.isPositive ? "text-meaning-ok" : "text-destructive"
                        }`}
                      >
                        {stat.trend.isPositive ? "+" : ""}
                        {stat.trend.value}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        );
        return stat.href ? (
          <Link key={stat.label} href={stat.href} className="block">
            {card}
          </Link>
        ) : (
          card
        );
      })}
    </div>
  );
}
