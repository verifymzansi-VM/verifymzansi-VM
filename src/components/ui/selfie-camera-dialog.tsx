"use client";

import { BrandShield as ShieldCheck } from "@/components/shared/brand-shield";
import { type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";

/** A viewport-sized camera surface, including on browsers without Fullscreen API support. */
export function SelfieCameraDialog({
  children,
  documentTitle,
  onClose,
  onRestoreFocus,
}: {
  children: ReactNode;
  documentTitle?: string;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[200] bg-[#07130f]" />
        <Dialog.Content
          className="fixed inset-0 z-[201] flex h-[100dvh] w-full flex-col overflow-y-auto bg-[#07130f] text-white outline-none [@media(max-height:500px)]:grid [@media(max-height:500px)]:grid-cols-2 [@media(max-height:500px)]:grid-rows-[auto_minmax(0,1fr)]"
          onInteractOutside={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            onRestoreFocus();
          }}
        >
          <header className="col-span-2 flex shrink-0 items-center gap-3 px-5 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-green-500/15">
              <ShieldCheck className="h-5 w-5 text-brand-green-300" aria-hidden />
            </span>
            <div className="flex-1">
              <Dialog.Title className="font-body text-base font-semibold">
                {documentTitle ?? "Selfie verification"}
              </Dialog.Title>
              <Dialog.Description className="text-xs text-white/70">
                {documentTitle
                  ? "Fit all four corners in the frame. Hold still for automatic capture."
                  : "Follow the guide. Your photo is taken automatically."}
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close camera"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 transition-colors hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </Dialog.Close>
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
