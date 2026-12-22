"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  BrowserInstallSteps,
  InAppInstallSteps,
  IOSInstallSteps,
} from "@/components/pwa/install-steps";
import { isAndroid, type InstallEnvironment } from "@/lib/pwa/install-environment";

const TITLES: Partial<Record<InstallEnvironment, string>> = {
  ios: "Install on iPhone",
  "in-app": "Open in your browser",
};

/** The step-by-step guide opened by the install pop-up and the "Get the app" card. */
export function InstallHelpDialog({
  environment,
  open,
  onClose,
}: {
  environment: InstallEnvironment;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-w-md">
        <DialogTitle className="pr-10">{TITLES[environment] ?? "Install VerifyMzansi"}</DialogTitle>
        <DialogDescription>
          {environment === "in-app"
            ? "This app can't install it. Your browser can."
            : "Free, no app store needed."}
        </DialogDescription>
        {environment === "ios" ? (
          <IOSInstallSteps />
        ) : environment === "in-app" ? (
          <InAppInstallSteps pageUrl={new URL("/install", window.location.origin).toString()} />
        ) : (
          <BrowserInstallSteps android={isAndroid(navigator)} />
        )}
        <DialogClose asChild>
          <Button className="h-11 w-full rounded-full">Got it</Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
