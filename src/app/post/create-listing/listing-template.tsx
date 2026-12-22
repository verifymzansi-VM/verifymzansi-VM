"use client";

import { Loader2 } from "lucide-react";
import { Header } from "@/components/layout/header";
import { ToastAction } from "@/components/ui/toast";
import type { toast as showToast } from "@/hooks/use-toast";
import { parsePostTemplateList, type PostTemplate } from "@/lib/post-templates";
import type { DraftEnvelope, ListingDraftData } from "@/lib/post-drafts/storage";
import type { OnlinePresenceValues } from "@/components/post/online-presence-fields";
import type { MainAction } from "@/lib/business/main-action";
import type { LinkedFields } from "@/lib/post-drafts/form-work";
import { CATEGORIES } from "@/lib/constants/categories";

/** The form's draft: the stored listing draft plus its links (absent on older drafts). */
export type MarketDraftData = ListingDraftData & {
  links?: OnlinePresenceValues;
  /** The seller's main button (absent on older drafts). */
  postNumbers?: { phone: string; whatsapp: string };
  actionOrder?: (MainAction | null)[];
  primaryAction?: MainAction | null;
};

/** Answers that belong together when a draft is continued over early typing. */
export const LINKED_DRAFT_FIELDS: LinkedFields<MarketDraftData> = [
  ["category", "condition", "categoryAttributes"],
  ["priceMode", "price", "negotiable"],
  ["province", "city", "town", "address"],
];

/** The category picked on /post/create (?category=vehicles) and what it fills in. */
export function categoryFromAddress() {
  const requested = new URLSearchParams(window.location.search).get("category");
  const category = CATEGORIES.find((c) => c.value === requested)?.value;
  if (!category) return null;
  const attributes: MarketDraftData["categoryAttributes"] =
    category === "vehicles" ? { year: String(new Date().getFullYear()) } : {};
  return { category, attributes };
}

/** How long the form waits for a template before it opens the saved draft instead. */
const TEMPLATE_WAIT_MS = 5000;

/** What the "Post an item" form opens with. */
export type ListingStart<T> = {
  /** The form's autosaved draft, if any. */
  draft: DraftEnvelope<T> | null;
  /** The template it was opened with (?template=<id>), when it loaded. */
  template: PostTemplate | null;
  /** Opened with a template that could not be loaded. */
  templateFailed: boolean;
};

/**
 * Start from a template: reads the saved draft and, when
 * the address names one (/post/create-listing?template=<id>), the template.
 * The form applies the template when it loaded and the draft otherwise.
 */
export async function loadListingStart<T>(
  restoreDraft: () => Promise<DraftEnvelope<T> | null> | DraftEnvelope<T> | null
): Promise<ListingStart<T>> {
  const id = new URLSearchParams(window.location.search).get("template");
  const draftRead = Promise.resolve(restoreDraft());
  if (!id) return { draft: await draftRead, template: null, templateFailed: false };
  const template = await fetch("/api/post-templates", {
    cache: "no-store",
    signal: AbortSignal.timeout(TEMPLATE_WAIT_MS),
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((body: unknown) =>
      body ? (parsePostTemplateList(body).templates.find((t) => t.id === id) ?? null) : null
    )
    .catch(() => null);
  return { draft: await draftRead, template, templateFailed: template === null };
}

/** Drops the template from the address once the form settled, so a reload
 * restores the form's autosaved draft instead. */
export function dropTemplateFromAddress() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("template")) return;
  url.searchParams.delete("template");
  window.history.replaceState(window.history.state, "", url);
}

/**
 * The "Started from <name>" message. When the template replaced an unfinished
 * post, it offers Undo, which puts that post back, and stays until Undo or the
 * form's first edit (the form then calls `dismiss`).
 */
export function announceTemplate(
  toast: typeof showToast,
  template: PostTemplate,
  undo: (() => void) | null
): { dismiss: () => void } {
  return toast({
    title: `Started from "${template.name}"`,
    description: undo
      ? "Your unfinished post was set aside. Undo brings it back."
      : "Add the photos, title, price and the details of this item.",
    variant: "success",
    ...(undo
      ? {
          duration: Infinity,
          action: (
            <ToastAction altText="Bring back your unfinished post" onClick={() => undo()}>
              Undo
            </ToastAction>
          ),
        }
      : {}),
  });
}

/** The message when a template could not be loaded (the saved draft opens instead). */
export function announceTemplateFailed(toast: typeof showToast) {
  toast({
    title: "This template can't be opened",
    description: "It may have been deleted. You can fill in the form yourself.",
    variant: "destructive",
  });
}

/** True while the address names a template the form has not settled yet. */
export function templateLoading(templateParam: string | null) {
  return templateParam !== null;
}

/** The form's place while its template loads (at most 5 seconds). */
export function TemplateLoading() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header isAuthenticated />
      <main
        id="main-content"
        aria-busy="true"
        className="flex flex-1 flex-col items-center justify-center gap-3"
      >
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" aria-hidden="true" />
        <p className="text-sm text-muted-foreground">Loading your template…</p>
      </main>
    </div>
  );
}

/** The saved fields of the form in a fixed order, to tell whether it changed. */
export function draftSnapshot(data: MarketDraftData) {
  return JSON.stringify([
    data.category,
    data.condition,
    data.categoryAttributes,
    data.title,
    data.description,
    data.price,
    data.priceMode ?? "amount",
    data.negotiable,
    data.province,
    data.city,
    data.town,
    data.address,
    data.contactMethods,
    data.links ?? null,
    data.postNumbers?.phone ?? "",
    data.postNumbers?.whatsapp ?? "",
    data.primaryAction ?? null,
    data.actionOrder ?? [],
  ]);
}
