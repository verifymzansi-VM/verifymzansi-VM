"use client";

import { useEffect, useState } from "react";
import { Check, FileText } from "lucide-react";
import { DocumentPreview } from "../document-preview";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { CaseDetail } from "@/lib/business-verification/admin-queries";

type DocumentFile = NonNullable<CaseDetail>["files"][number];
const labels: Record<string, string> = {
  owner_upload: "CIPC document",
  applicant_id: "Applicant ID",
  director_id: "Director ID",
  admin_copy: "Previous CIPC copy",
  visit_photo: "Visit photo",
};

export function DocumentViewer({
  file,
  opened,
  onOpened,
  onUnavailable,
}: {
  file: DocumentFile;
  opened: boolean;
  onOpened: () => void;
  onUnavailable: () => void;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const timeout = setTimeout(() => setOpen(false), 5 * 60 * 1000);
    return () => clearTimeout(timeout);
  }, [open]);
  const label = labels[file.kind] ?? "Attachment";
  return (
    <li className="flex items-center gap-2 rounded-xl border px-3 py-2 text-sm">
      <FileText aria-hidden size={18} className="shrink-0 text-muted-foreground" />
      <span className="font-medium">{label}</span>
      {opened && (
        <span className="inline-flex items-center text-link">
          <Check size={16} />
          <span className="sr-only">Viewed</span>
        </span>
      )}
      {file.purged_at || file.quarantined ? (
        <span className="ml-auto text-destructive">Unavailable</span>
      ) : (
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (next) onUnavailable();
            setOpen(next);
          }}
        >
          <DialogTrigger asChild>
            <Button size="sm" variant="outline" className="ml-auto" aria-label={"View " + label}>
              View
            </Button>
          </DialogTrigger>
          <DialogContent
            aria-describedby={undefined}
            className="flex h-[94dvh] max-w-6xl flex-col gap-0 overflow-hidden p-0 sm:p-0"
          >
            <DialogTitle className="px-5 py-4 pr-14 text-base">{label}</DialogTitle>
            {open && (
              <DocumentPreview
                file={file}
                label={label}
                onOpened={onOpened}
                onPending={onUnavailable}
                onFailure={onUnavailable}
              />
            )}
          </DialogContent>
        </Dialog>
      )}
    </li>
  );
}
