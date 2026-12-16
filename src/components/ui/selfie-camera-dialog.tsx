"use client";

import { type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft } from "lucide-react";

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
          <header className="col-span-2 flex shrink-0 items-start gap-2 px-3 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <Dialog.Close
              aria-label="Close camera"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Dialog.Close>
            <div className="min-w-0 flex-1 pt-2 text-center">
              <Dialog.Title className="font-body text-lg font-semibold">
                {documentTitle ?? "Take a selfie"}
              </Dialog.Title>
              <Dialog.Description className="mx-auto mt-1 max-w-xs text-xs leading-5 text-white/70">
                {documentTitle
                  ? "Good light, all four corners in the frame, no glare."
                  : "Good light, no glasses or hat. Keep your head in the oval."}
              </Dialog.Description>
            </div>
            <span aria-hidden="true" className="h-11 w-11 shrink-0" />
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
