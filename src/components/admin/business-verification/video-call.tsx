"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ZoomIn, ZoomOut, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";

export function VideoCall({
  caseId,
  phone,
  scheduledFor,
  disabled,
  submit,
}: {
  caseId: string;
  phone?: string | null;
  scheduledFor: string;
  disabled: boolean;
  submit: (matched: boolean, description: string) => void;
}) {
  const router = useRouter();
  const [image, setImage] = useState<"loading" | "ready" | "failed">("loading");
  const [zoom, setZoom] = useState(false);
  const [match, setMatch] = useState<boolean | null>(null);
  const [description, setDescription] = useState("");
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setClock(Date.now()), 15000);
    return () => window.clearInterval(interval);
  }, []);
  const starts = Date.parse(scheduledFor);
  if (clock < starts)
    return (
      <p className="rounded-xl bg-muted p-3">
        Come back at the booked time to open WhatsApp and compare the account selfie.
      </p>
    );
  if (clock >= starts + 3600000)
    return (
      <p role="status">The call window ended. Suggest a new hour if the check is unfinished.</p>
    );
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <div>
          <button
            type="button"
            disabled={image !== "ready"}
            aria-label={zoom ? "Zoom out" : "Enlarge account selfie"}
            onClick={() => setZoom(!zoom)}
            className="relative block aspect-square w-full max-w-60 overflow-hidden rounded-xl bg-muted"
          >
            {image === "failed" ? (
              <span className="text-sm">Selfie unavailable</span>
            ) : (
              <>
                <Image
                  unoptimized
                  width={240}
                  height={240}
                  src={`/api/admin/business-verification/${caseId}/selfie`}
                  alt="Private account selfie"
                  onLoad={() => setImage("ready")}
                  onError={() => setImage("failed")}
                  className={
                    zoom ? "h-full w-full object-contain scale-150" : "h-full w-full object-contain"
                  }
                />
                <span className="absolute bottom-2 right-2 rounded-full bg-background p-2">
                  {zoom ? <ZoomOut size={18} /> : <ZoomIn size={18} />}
                </span>
              </>
            )}
          </button>
          <p className="mt-1 text-xs text-muted-foreground">Account selfie · Private</p>
        </div>
        <div className="space-y-3">
          <h3 className="font-semibold">Compare the caller with this selfie</h3>
          <p>
            Use the team phone. In WhatsApp, tap the video camera. Don’t ask for an ID or record the
            call.
          </p>
          {phone ? (
            <Button asChild className="min-h-11 gap-2">
              <a
                href={"https://wa.me/" + phone.slice(1)}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
              >
                <Video size={18} />
                Open WhatsApp
              </a>
            </Button>
          ) : (
            <p>
              <Button variant="outline" onClick={() => router.refresh()}>
                Load WhatsApp number
              </Button>{" "}
              If unavailable, contact the owner in Messages.
            </p>
          )}
          {image === "failed" && (
            <p role="alert">Stop here. Reload the case or arrange another call.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant={match === true ? "default" : "outline"}
              disabled={disabled || image !== "ready"}
              aria-pressed={match === true}
              onClick={() => setMatch(true)}
            >
              Same person
            </Button>
            <Button
              variant={match === false ? "destructive" : "outline"}
              disabled={disabled || image !== "ready"}
              aria-pressed={match === false}
              onClick={() => setMatch(false)}
            >
              Different person
            </Button>
          </div>
        </div>
      </div>
      {match === false ? (
        <div className="space-y-3 rounded-xl border border-destructive p-3">
          <p>Stop the call. This check cannot be approved.</p>
          <Button
            variant="destructive"
            disabled={disabled}
            onClick={() => submit(false, "Caller did not match the account selfie.")}
          >
            Report mismatch
          </Button>
        </div>
      ) : match === true ? (
        <div className="space-y-3">
          <Label htmlFor="observed">What did the owner show you live?</Label>
          <Textarea
            id="observed"
            value={description}
            maxLength={500}
            placeholder="Describe the business or item and the details you matched to the post."
            onChange={(e) => setDescription(e.target.value)}
          />
          <Button
            disabled={disabled || description.trim().length < 3}
            onClick={() => submit(true, description.trim())}
          >
            Send for final review
          </Button>
        </div>
      ) : null}
    </div>
  );
}
