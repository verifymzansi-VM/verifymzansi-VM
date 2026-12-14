"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePostTransport } from "@/hooks/use-post-transport";
import { PostingTermsConsent } from "@/components/post/posting-terms-consent";
import { SocialShareQuestion } from "@/components/post/social-share-question";
import { saveSocialShareChoice, socialShareSaveError } from "@/lib/social-share-client";

type ShareState = {
  answers: Record<string, boolean>;
  termsAccepted: boolean;
  setAnswer: (postId: string, granted: boolean) => void;
  /** Mounts the page's one posting-terms loader; resolves acceptance once it
   * has loaded (a yes while the current terms are not accepted). */
  acceptTerms: () => Promise<void>;
  wantTerms: () => void;
  termsReady: boolean;
  /** The posting terms could not be loaded; retryTerms loads them again. */
  termsFailed: boolean;
  retryTerms: () => void;
};

const ShareContext = createContext<ShareState | null>(null);

/**
 * My posts' social media sharing answers (social media plan, WP5), read once by
 * the server page (api.list_my_post_social_share_choices). Renders nothing new
 * while the current posting terms do not offer sharing. The posting terms are
 * loaded at most once for the page, and only after a member chooses yes while
 * the current terms are not accepted yet.
 */
export function SocialShareProvider({
  available,
  termsAccepted: acceptedAtLoad,
  answers: initial,
  children,
}: {
  available: boolean;
  termsAccepted: boolean;
  answers: Record<string, boolean>;
  children: ReactNode;
}) {
  const [answers, setAnswers] = useState(initial);
  const [termsAccepted, setTermsAccepted] = useState(acceptedAtLoad);
  const [termsWanted, setTermsWanted] = useState(false);
  const [loader, setLoader] = useState<{ accept: () => Promise<void> } | null>(null);
  const [termsFailed, setTermsFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const setAnswer = useCallback(
    (postId: string, granted: boolean) =>
      setAnswers((current) => ({ ...current, [postId]: granted })),
    []
  );
  const acceptTerms = useCallback(async () => {
    if (!loader) throw new Error("Posting terms are still loading. Try again in a moment.");
    await loader.accept();
    setTermsAccepted(true);
  }, [loader]);
  if (!available) return <>{children}</>;
  return (
    <ShareContext.Provider
      value={{
        answers,
        termsAccepted,
        setAnswer,
        acceptTerms,
        wantTerms: () => setTermsWanted(true),
        termsReady: loader !== null,
        termsFailed,
        retryTerms: () => {
          setTermsFailed(false);
          setAttempt((value) => value + 1);
        },
      }}
    >
      {children}
      {termsWanted && !termsAccepted ? (
        <PostingTermsLoader key={attempt} onReady={setLoader} onFailed={setTermsFailed} />
      ) : null}
    </ShareContext.Provider>
  );
}

/** The page's one usePostTransport(), mounted only when a yes needs the terms. */
function PostingTermsLoader({
  onReady,
  onFailed,
}: {
  onReady: (loader: { accept: () => Promise<void> } | null) => void;
  onFailed: (failed: boolean) => void;
}) {
  const { acceptTerms, version, loadFailed } = usePostTransport();
  useEffect(() => {
    onReady(version ? { accept: acceptTerms } : null);
  }, [acceptTerms, onReady, version]);
  useEffect(() => {
    onFailed(loadFailed);
  }, [loadFailed, onFailed]);
  return null;
}

/** "Shared on social: Yes / No / Not answered" with "Change" on one post's card. */
export function SocialShareLine({ postId, title }: { postId: string; title: string }) {
  const share = useContext(ShareContext);
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState<boolean | null>(null);
  const [termsTicked, setTermsTicked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [termsError, setTermsError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  if (!share) return null;
  const current = Object.hasOwn(share.answers, postId) ? share.answers[postId] : null;
  const needsTerms = choice === true && !share.termsAccepted;
  const id = `social-share-${postId}`;

  const open = () => {
    setChoice(current);
    setTermsTicked(false);
    setError(null);
    setTermsError(undefined);
    setEditing(true);
  };
  const choose = (granted: boolean) => {
    setChoice(granted);
    setError(null);
    if (granted && !share.termsAccepted) share.wantTerms();
  };
  const save = async () => {
    if (choice === null) {
      setError("Choose yes or no to continue.");
      return;
    }
    if (needsTerms && !termsTicked) {
      setTermsError("Accept the posting terms before saying yes.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (needsTerms) await share.acceptTerms();
      const response = await saveSocialShareChoice(postId, choice);
      if (!response.ok) {
        setError(await socialShareSaveError(response));
        return;
      }
      share.setAnswer(postId, choice);
      setEditing(false);
    } catch (failure) {
      setError(
        failure instanceof Error && failure.message
          ? failure.message
          : "Your social media sharing choice could not be saved. Try again."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-social-share-line className="border-t border-border/60 pt-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-muted-foreground">
          Social sharing permission:{" "}
          <span className="font-semibold text-foreground">
            {current === null ? "Not answered" : current ? "Yes" : "No"}
          </span>
        </p>
        {!editing && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-11 px-3"
            onClick={open}
            aria-label={`Change social media sharing for ${title}`}
          >
            Change
          </Button>
        )}
      </div>
      {editing && (
        <div className="mt-3 space-y-3">
          <SocialShareQuestion
            id={id}
            value={choice}
            onChange={choose}
            error={error ?? undefined}
          />
          {needsTerms && (
            <PostingTermsConsent
              id={`${id}-terms`}
              checked={termsTicked}
              onCheckedChange={(checked) => {
                setTermsTicked(checked);
                setTermsError(undefined);
              }}
              error={termsError}
            />
          )}
          {needsTerms && share.termsFailed && (
            <p role="alert" className="flex flex-wrap items-center gap-2 text-destructive">
              We couldn&apos;t load the Terms.
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-11 px-1"
                onClick={share.retryTerms}
              >
                Try again
              </Button>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-11 gap-1.5 px-4"
              onClick={save}
              disabled={saving || (needsTerms && !share.termsReady)}
            >
              {saving ? <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" /> : null}
              Save choice
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-11 px-3"
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
