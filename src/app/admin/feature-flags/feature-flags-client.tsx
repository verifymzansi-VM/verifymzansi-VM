"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { ToggleLeft } from "lucide-react";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { parseFrontendFlagAcknowledgement } from "@/lib/foundation/feature-controls";
import { fetchStaffEvidence } from "@/lib/auth/staff-evidence-fetch";

type FlagMode = "off" | "on" | "percent" | "allowlist";

interface FeatureFlag {
  id: string;
  key: string;
  enabled: boolean;
  description: string | null;
  mode: FlagMode | null;
  rollout_percent: number | null;
  allowlist_roles: string[] | null;
  updated_at: string;
  updated_reason: string | null;
  revision?: number;
}

interface FeatureFlagsClientProps {
  initialFlags: FeatureFlag[];
}

const MODE_LABELS: Record<FlagMode, string> = {
  off: "Off",
  on: "On (100%)",
  percent: "Percent rollout",
  allowlist: "Role allowlist",
};

const AVAILABLE_ROLES = ["admin", "moderator", "governance_controller", "member", "buyer"];
const ROLE_LABELS: Record<string, string> = {
  admin: "Admin",
  moderator: "Moderator",
  governance_controller: "Governor",
  member: "Member",
  buyer: "Buyer",
};

export function FeatureFlagsClient({ initialFlags }: FeatureFlagsClientProps) {
  const [flags, setFlags] = useState<FeatureFlag[]>(initialFlags);
  const [toggling, setToggling] = useState<string | null>(null);
  const router = useRouter();
  const { toast } = useToast();
  const sending = useRef(new Set<string>());

  type Change =
    | { enabled: boolean; reason: string }
    | { mode: FlagMode; percent?: number; allowlist_roles?: string[]; reason: string };
  async function saveFlagChange(
    key: string,
    change: Change,
    success: { title: string; description: string }
  ): Promise<boolean> {
    if (sending.current.has(key)) return false;
    sending.current.add(key);
    setToggling(key);
    const expectedRevision = flags.find((f) => f.key === key)?.revision;
    try {
      const response = await fetchStaffEvidence("/api/admin/feature-flags/toggle", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          key,
          ...change,
          expectedRevision,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to update flag");
      const nativeFlag = parseFrontendFlagAcknowledgement(data, key, expectedRevision);
      setFlags((previous) => previous.map((flag) => (flag.key === key ? nativeFlag : flag)));
      toast({ ...success, variant: "success" });
      router.refresh();
      return true;
    } catch (error) {
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to update flag",
        variant: "destructive",
      });
      return false;
    } finally {
      sending.current.delete(key);
      setToggling(null);
    }
  }
  const handleModeChange = async (
    key: string,
    mode: FlagMode,
    percent?: number,
    allowlistRoles?: string[],
    reason?: string
  ) => {
    if (!reason?.trim()) {
      toast({
        title: "Reason required",
        description: "Please provide a reason for this change.",
        variant: "destructive",
      });
      return;
    }
    await saveFlagChange(
      key,
      {
        mode,
        percent: mode === "percent" ? percent : undefined,
        allowlist_roles: mode === "allowlist" ? allowlistRoles : undefined,
        reason,
      },
      { title: "Flag updated", description: '"' + key + '" set to ' + MODE_LABELS[mode] + "." }
    );
  };
  const handleQuickToggle = (key: string, enabled: boolean, reason: string) =>
    saveFlagChange(
      key,
      { enabled, reason },
      {
        title: enabled ? "Flag enabled" : "Flag disabled",
        description: '"' + key + '" is now ' + (enabled ? "on" : "off") + ".",
      }
    );

  if (flags.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-6 text-muted-foreground">
          <ToggleLeft className="h-8 w-8 mb-3" />
          <p className="text-lg font-medium">No feature flags configured</p>
          <p className="text-sm mt-1">Add flags via database migration to enable toggles.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {flags.map((flag) => (
        <FlagCard
          // A saved change starts the card afresh, so Advanced shows the live mode.
          key={`${flag.id}:${flag.revision}`}
          flag={flag}
          toggling={toggling === flag.key}
          onQuickToggle={handleQuickToggle}
          onModeChange={handleModeChange}
        />
      ))}
    </div>
  );
}

function FlagCard({
  flag,
  toggling,
  onQuickToggle,
  onModeChange,
}: {
  flag: FeatureFlag;
  toggling: boolean;
  onQuickToggle: (key: string, enabled: boolean, reason: string) => Promise<boolean>;
  onModeChange: (
    key: string,
    mode: FlagMode,
    percent?: number,
    allowlistRoles?: string[],
    reason?: string
  ) => void;
}) {
  const currentMode = flag.mode ?? (flag.enabled ? "on" : "off");
  const [editMode, setEditMode] = useState<FlagMode>(currentMode as FlagMode);
  const [editPercent, setEditPercent] = useState(flag.rollout_percent ?? 0);
  const [editRoles, setEditRoles] = useState<string[]>(flag.allowlist_roles ?? []);
  const [reason, setReason] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [switchTo, setSwitchTo] = useState(false);
  const [switchReason, setSwitchReason] = useState("");
  const modeFieldId = `${flag.id}-rollout-mode`;
  const percentFieldId = `${flag.id}-rollout-percent`;
  const allowedRolesLabelId = `${flag.id}-allowed-roles-label`;
  const reasonFieldId = `${flag.id}-change-reason`;
  const switchReasonFieldId = `${flag.id}-switch-reason`;

  async function confirmSwitch() {
    if (!switchReason.trim()) return;
    if (await onQuickToggle(flag.key, switchTo, switchReason.trim())) setSwitching(false);
  }

  const modeBadgeColor: Record<FlagMode, string> = {
    off: "secondary",
    on: "default",
    percent: "outline",
    allowlist: "outline",
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <div className="space-y-1">
          <CardTitle className="text-base font-mono">{flag.key}</CardTitle>
          {flag.description && <CardDescription>{flag.description}</CardDescription>}
        </div>
        <div className="flex items-center gap-3">
          <Badge
            variant={modeBadgeColor[currentMode as FlagMode] as "default" | "secondary" | "outline"}
          >
            {currentMode === "percent"
              ? `${flag.rollout_percent ?? 0}%`
              : (MODE_LABELS[currentMode as FlagMode] ?? currentMode)}
          </Badge>
          <Switch
            checked={flag.enabled || currentMode === "on"}
            onCheckedChange={(checked) => {
              setSwitchTo(checked);
              setSwitchReason("");
              setSwitching(true);
            }}
            disabled={toggling}
            aria-label={`Toggle ${flag.key}`}
          />
        </div>
      </CardHeader>
      <CardContent className="pt-0 space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted-foreground">
            Last updated:{" "}
            <time dateTime={flag.updated_at}>
              {new Date(flag.updated_at).toLocaleString("en-ZA", {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: "Africa/Johannesburg",
              })}
            </time>
            {flag.updated_reason && (
              <span className="ml-2 italic">&mdash; {flag.updated_reason}</span>
            )}
          </p>
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            className="text-xs text-brand-green underline"
          >
            {expanded ? "Hide controls" : "Advanced"}
          </button>
        </div>

        {expanded && (
          <div className="space-y-3 border-t pt-3">
            {/* Mode selector */}
            <div className="space-y-1">
              <label htmlFor={modeFieldId} className="text-xs font-medium">
                Rollout mode
              </label>
              <select
                id={modeFieldId}
                title="Flag rollout mode"
                className="flex h-9 w-full rounded-md border border-input bg-muted px-3 py-1 text-sm text-foreground"
                value={editMode}
                onChange={(e) => setEditMode(e.target.value as FlagMode)}
              >
                {(Object.entries(MODE_LABELS) as [FlagMode, string][]).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>

            {/* Percent slider */}
            {editMode === "percent" && (
              <div className="space-y-1">
                <label htmlFor={percentFieldId} className="text-xs font-medium">
                  Rollout percentage: {editPercent}%
                </label>
                <input
                  id={percentFieldId}
                  type="range"
                  title="Rollout percentage"
                  min={0}
                  max={100}
                  step={1}
                  value={editPercent}
                  onChange={(e) => setEditPercent(Number(e.target.value))}
                  className="w-full"
                />
              </div>
            )}

            {/* Role allowlist */}
            {editMode === "allowlist" && (
              <div className="space-y-1">
                <p id={allowedRolesLabelId} className="text-xs font-medium">
                  Allowed roles
                </p>
                <div
                  role="group"
                  aria-labelledby={allowedRolesLabelId}
                  className="flex flex-wrap gap-2"
                >
                  {AVAILABLE_ROLES.map((role) => (
                    <label key={role} className="flex items-center gap-1 text-xs">
                      <input
                        type="checkbox"
                        checked={editRoles.includes(role)}
                        onChange={(e) => {
                          setEditRoles(
                            e.target.checked
                              ? [...editRoles, role]
                              : editRoles.filter((r) => r !== role)
                          );
                        }}
                      />
                      {ROLE_LABELS[role] ?? role}
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* Reason input */}
            <div className="space-y-1">
              <label htmlFor={reasonFieldId} className="text-xs font-medium">
                Reason for change (required)
              </label>
              <input
                id={reasonFieldId}
                type="text"
                placeholder="e.g. Internal testing rollout"
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
              />
            </div>

            <button
              type="button"
              disabled={toggling || !reason.trim()}
              onClick={() => onModeChange(flag.key, editMode, editPercent, editRoles, reason)}
              className="inline-flex items-center justify-center rounded-md bg-brand-green px-4 py-2 text-sm font-medium text-white hover:bg-brand-green/90 disabled:opacity-50"
            >
              Apply changes
            </button>
          </div>
        )}
      </CardContent>

      <Dialog open={switching} onOpenChange={(open) => !toggling && setSwitching(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Turn {flag.key} {switchTo ? "on" : "off"}?
            </DialogTitle>
            <DialogDescription>
              {switchTo
                ? "This turns it on for everyone at once."
                : "This turns it off for everyone at once and clears any percent or role rollout."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={switchReasonFieldId}>Reason for change (required)</Label>
            <Input
              id={switchReasonFieldId}
              value={switchReason}
              onChange={(e) => setSwitchReason(e.target.value)}
              maxLength={500}
              disabled={toggling}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={toggling} onClick={() => setSwitching(false)}>
              Cancel
            </Button>
            <Button disabled={toggling || !switchReason.trim()} onClick={confirmSwitch}>
              Turn {switchTo ? "on" : "off"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
