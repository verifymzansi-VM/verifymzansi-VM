"use client";

import { BrandShield as ShieldCheck } from "@/components/shared/brand-shield";
import { PasswordMfaChallenge } from "@/components/auth/password-mfa-challenge";
import { withAuthenticatorDeadline } from "@/lib/foundation/authenticator-code";
import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Loader2,
  User,
  Save,
  KeyRound,
  Mail,
  Check,
  Eye,
  EyeOff,
  Camera,
  LogOut,
  Trash2,
  Lock,
  AlertCircle,
  ChevronRight,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { clearClientAccountState, signOutBrowserSession } from "@/hooks/use-auth";
import {
  getRestoredFoundationBrowserClient as createClient,
  readRestoredOwnProfile,
  readRestoredVerificationSteps,
} from "@/lib/foundation/restored-browser-client";
import { getProvinceNames, getCitiesForProvince } from "@/lib/constants/sa-provinces";
import { summarizeVerification } from "@/lib/account/verification-summary";
import { profileUpdateSchema } from "@/lib/validations/profile";
import { PASSWORD_MIN_LENGTH } from "@/lib/validations/shared";
import { sanitizeSaPhoneInput } from "@/lib/utils/phone";
import { formatSaLongDate, formatSaShortDate } from "@/lib/utils/format";
import {
  checkCooldown,
  PHONE_CHANGE_COOLDOWN_MS,
  EMAIL_CHANGE_COOLDOWN_MS,
} from "@/lib/account/identity-policy";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { MEMBER_TWO_STEP_PATH } from "@/lib/foundation/auth-navigation";
import {
  ACCOUNT_CLOSURE_SIGN_IN_MINUTES,
  ACCOUNT_CLOSURE_UNKNOWN_OUTCOME,
  ACCOUNT_CLOSURE_WORD,
  accountClosureDates,
  confirmsAccountClosure,
} from "@/lib/account/account-closure";
import type { AccountVerificationStatus } from "@/types/enums";
import { useAuthStore } from "@/stores/auth-store";

type TabValue = "profile" | "security" | "account";

/** Sign-in that brings the member back to the Account tab. */
const DELETE_SIGN_IN_PATH = `/login?returnUrl=${encodeURIComponent("/dashboard/profile#account")}`;
/** Sign-in that brings the member back to the Security tab. */
const SECURITY_SIGN_IN_PATH = `/login?returnUrl=${encodeURIComponent("/dashboard/profile#security")}`;

/** Optional authenticator setup that comes back to the Account tab. */
const TWO_STEP_SETUP_PATH = `${MEMBER_TWO_STEP_PATH}?next=${encodeURIComponent("/dashboard/profile#account")}`;

/** How long the "Account closed" toast stays readable before the full reload home. */
const ACCOUNT_DELETED_REDIRECT_DELAY_MS = 1500;

function getIdentityProviders(user: { app_metadata?: unknown; identities?: unknown }): string[] {
  const providers = new Set<string>();
  const appMetadata = (user.app_metadata ?? {}) as Record<string, unknown>;
  if (typeof appMetadata.provider === "string") {
    providers.add(appMetadata.provider);
  }

  if (Array.isArray(user.identities)) {
    for (const identity of user.identities) {
      if (identity && typeof identity === "object") {
        const provider = (identity as Record<string, unknown>).provider;
        if (typeof provider === "string") {
          providers.add(provider);
        }
      }
    }
  }

  return [...providers];
}

function hasPasswordProvider(user: { app_metadata?: unknown; identities?: unknown }): boolean {
  const providers = getIdentityProviders(user);
  return providers.length === 0 || providers.includes("email");
}

export default function ProfilePage() {
  const [email, setEmail] = useState("");
  const [verificationStatus, setVerificationStatus] = useState<AccountVerificationStatus | null>(
    null
  );
  const [displayName, setDisplayName] = useState("");
  // The header card shows the saved name, not what is being typed.
  const [savedDisplayName, setSavedDisplayName] = useState("");
  const [legalFirstName, setLegalFirstName] = useState("");
  const [legalLastName, setLegalLastName] = useState("");
  const [bio, setBio] = useState("");
  const [profileRevision, setProfileRevision] = useState<number | null>(null);
  const [province, setProvince] = useState("");
  const [city, setCity] = useState("");
  // The saved place: a refused place change puts the selects back to it.
  const [savedPlace, setSavedPlace] = useState({ province: "", city: "" });
  const [phone, setPhone] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [passwordMfaRequired, setPasswordMfaRequired] = useState(false);
  const [passwordSignInRequired, setPasswordSignInRequired] = useState(false);
  const [passwordSetupMfaRequired, setPasswordSetupMfaRequired] = useState(false);
  const [passwordSetupSignInRequired, setPasswordSetupSignInRequired] = useState(false);
  const [emailMfaRequired, setEmailMfaRequired] = useState(false);
  const [emailSignInRequired, setEmailSignInRequired] = useState(false);
  const [isSecurityReauthing, setIsSecurityReauthing] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [isSendingPasswordSetup, setIsSendingPasswordSetup] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [activeTab, setActiveTab] = useState<TabValue>("profile");
  const [isNameLocked, setIsNameLocked] = useState(false);
  const [hasConfirmedPlace, setHasConfirmedPlace] = useState(false);
  const [phoneCooldownUntil, setPhoneCooldownUntil] = useState<Date | null>(null);
  const [emailCooldownUntil, setEmailCooldownUntil] = useState<Date | null>(null);
  const [newEmail, setNewEmail] = useState("");
  const [newEmailError, setNewEmailError] = useState<string | null>(null);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [isChangingEmail, setIsChangingEmail] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deleteSignInRequired, setDeleteSignInRequired] = useState(false);
  // The erasure dates the dialog shows, as of when it was opened.
  const [deletePreview, setDeletePreview] = useState(() => accountClosureDates(new Date()));
  // Set once the server confirmed the closure; the page then shows it closed.
  const [closedAccount, setClosedAccount] = useState<{ eraseAfter: Date | null } | null>(null);
  const [isPasswordAccount, setIsPasswordAccount] = useState(true);
  const [isDeleteVerifying, setIsDeleteVerifying] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);
  const { toast } = useToast();
  const router = useRouter();
  // The verified authenticator app (Auth's own list), null without one,
  // undefined until known.
  const [twoStep, setTwoStep] = useState<{ factorId: string; since: string } | null>();
  const [twoStepTurningOff, setTwoStepTurningOff] = useState(false);
  const [twoStepError, setTwoStepError] = useState<string | null>(null);
  // The app is being removed after a verified code: the code box is replaced
  // by a status line so it cannot be sent or cancelled twice.
  const [twoStepRemoving, setTwoStepRemoving] = useState(false);
  const provinces = getProvinceNames();
  const cities = province ? getCitiesForProvince(province) : [];

  useEffect(() => {
    let cancelled = false;
    withAuthenticatorDeadline(createClient().auth.mfa.listFactors())
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) throw error;
        const factor = data?.totp.find((item) => item.status === "verified");
        setTwoStep(factor ? { factorId: factor.id, since: factor.created_at } : null);
      })
      .catch(() => {
        if (!cancelled)
          setTwoStepError(
            "Your two-step sign-in settings could not be loaded. Refresh to try again."
          );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function turnOffTwoStep() {
    if (!twoStep || twoStepRemoving) return;
    setTwoStepError(null);
    setTwoStepRemoving(true);
    try {
      const { error } = await withAuthenticatorDeadline(
        createClient().auth.mfa.unenroll({ factorId: twoStep.factorId })
      );
      if (error) throw error;
      setTwoStep(null);
      setTwoStepTurningOff(false);
      // An account that must keep an app is sent to set one up again.
      router.refresh();
    } catch {
      setTwoStepError("Two-step sign-in could not be turned off. Try again.");
    } finally {
      setTwoStepRemoving(false);
    }
  }

  const initials =
    (savedDisplayName || displayName)
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2) || "U";

  const passwordRequirements = [
    { label: `${PASSWORD_MIN_LENGTH}+ characters`, met: newPassword.length >= PASSWORD_MIN_LENGTH },
    // The upper limit is far away, so it only shows once it is passed.
    ...(newPassword.length > 128 ? [{ label: "Up to 128 characters", met: false }] : []),
  ];

  // Once the page unmounts, no delayed redirect may still fire or be set. If
  // the member leaves while one is waiting (the session has ended), the page
  // they go to is loaded in full instead, so nothing from the session stays in
  // memory.
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (leaveTimerRef.current !== null) {
        window.clearTimeout(leaveTimerRef.current);
        leaveTimerRef.current = null;
        window.location.assign(window.location.href);
      }
    };
  }, []);

  // Read tab from URL hash on mount
  useEffect(() => {
    const hash = window.location.hash.replace("#", "") as TabValue;
    if (["profile", "security", "account"].includes(hash)) {
      queueMicrotask(() => {
        setActiveTab(hash);
      });
    }
  }, []);

  function handleTabChange(value: string) {
    const tab = value as TabValue;
    setActiveTab(tab);
    window.history.replaceState(null, "", `#${tab}`);
  }

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        router.push("/login");
        return;
      }

      const [profile, verificationSteps] = await Promise.all([
        readRestoredOwnProfile(supabase, user.id),
        readRestoredVerificationSteps(supabase, user.id, [
          "approved",
          "pending",
          "rejected",
          "needs_resubmission",
        ]),
      ]);

      const verificationSummary = summarizeVerification(
        profile?.account_verification_status,
        verificationSteps
      );

      if (cancelled) {
        return;
      }

      queueMicrotask(() => {
        if (cancelled) {
          return;
        }

        setEmail(user.email ?? "");
        setIsPasswordAccount(hasPasswordProvider(user));
        if (profile) {
          setProfileRevision(typeof profile.revision === "number" ? profile.revision : null);
          setDisplayName(profile.display_name || "");
          setSavedDisplayName(profile.display_name || "");
          setLegalFirstName(profile.legal_first_name || "");
          setLegalLastName(profile.legal_last_name || "");
          setBio(profile.bio || "");
          setProvince(profile.location_province || "");
          setCity(profile.location_city || "");
          setSavedPlace({
            province: profile.location_province || "",
            city: profile.location_city || "",
          });
          setPhone(sanitizeSaPhoneInput(profile.phone || ""));
          setAvatarUrl(profile.avatar_url || null);
          setIsNameLocked(!!profile.legal_name_locked_at);
          setHasConfirmedPlace(!!profile.location_verified_at);
          setPhoneCooldownUntil(
            checkCooldown(profile.contact_last_phone_change_at ?? null, PHONE_CHANGE_COOLDOWN_MS)
          );
          setEmailCooldownUntil(
            checkCooldown(profile.contact_last_email_change_at ?? null, EMAIL_CHANGE_COOLDOWN_MS)
          );
        }
        setVerificationStatus(verificationSummary.accountVerificationStatus);
        setIsLoading(false);
      });
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
    const MAX_SIZE = 2 * 1024 * 1024; // 2 MB

    if (!ALLOWED_TYPES.includes(file.type)) {
      toast({
        title: "Invalid file type",
        description: "Please upload a JPEG, PNG, or WebP image.",
        variant: "destructive",
      });
      return;
    }
    if (file.size > MAX_SIZE) {
      toast({
        title: "File too large",
        description: "Avatar must be under 2 MB.",
        variant: "destructive",
      });
      return;
    }

    setIsUploadingAvatar(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      if (profileRevision !== null) formData.append("expectedRevision", String(profileRevision));

      const res = await fetch("/api/profile/avatar", {
        method: "POST",
        headers: withCsrfHeaders(),
        body: formData,
      });
      const data = await res.json();

      if (!res.ok) {
        toast({
          title: "Upload failed",
          description: data.error || "Please try again.",
          variant: "destructive",
        });
        return;
      }

      setAvatarUrl(data.avatarUrl + "?v=" + Date.now());
      // The top bar and phone menu read the photo from the shared auth store.
      const { profile: storedProfile, setProfile } = useAuthStore.getState();
      if (storedProfile) setProfile({ ...storedProfile, avatar_url: data.avatarUrl });
      if (typeof data.revision === "number") setProfileRevision(data.revision);
      toast({ title: "Avatar updated!", variant: "success" });
    } catch {
      toast({ title: "Something went wrong", variant: "destructive" });
    } finally {
      setIsUploadingAvatar(false);
      // Reset the input so re-selecting the same file triggers onChange
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();

    if ((hasConfirmedPlace && (!province || !city)) || Boolean(province) !== Boolean(city)) {
      toast({
        title: "Check your details",
        description: "Choose both a province and a city.",
        variant: "destructive",
      });
      return;
    }

    const result = (
      isNameLocked ? profileUpdateSchema.omit({ displayName: true }) : profileUpdateSchema
    ).safeParse({
      displayName,
      bio: bio || undefined,
      // The number changes only through the SMS step, so the form never sends it.
      province: province || undefined,
      city: city || undefined,
    });

    if (!result.success) {
      toast({
        title: "Check your details",
        description: result.error.issues[0]?.message || "Please check your details and try again.",
        variant: "destructive",
      });
      return;
    }

    setIsSaving(true);
    try {
      const res = await fetch("/api/profile/update", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          ...result.data,
          expectedRevision: profileRevision,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        if (data.code === "LOCATION_COOLDOWN") {
          // The whole save is refused, name and bio included: say so and put
          // the place back so the member can save the rest.
          setProvince(savedPlace.province);
          setCity(savedPlace.city);
          toast({
            title: "Nothing saved",
            description: `${data.error} Your other changes are still here: save again to keep them.`,
            variant: "destructive",
          });
          return;
        }
        toast({
          title: "Failed to save profile",
          description: data.error || "Please try again.",
          variant: "destructive",
        });
        return;
      }

      if (data.profile?.phone) {
        setPhone(sanitizeSaPhoneInput(data.profile.phone));
      }
      if (typeof data.profile?.revision === "number") setProfileRevision(data.profile.revision);
      const nextDisplayName = !isNameLocked
        ? (data.profile?.display_name ?? displayName.trim())
        : savedDisplayName;
      if (!isNameLocked) setSavedDisplayName(nextDisplayName);
      if (province && city) {
        setHasConfirmedPlace(true);
        setSavedPlace({ province, city });
      }
      const authState = useAuthStore.getState();
      if (authState.user && nextDisplayName) {
        authState.setUser({ ...authState.user, displayName: nextDisplayName });
      }
      if (authState.profile) {
        authState.setProfile({
          ...authState.profile,
          ...(nextDisplayName ? { display_name: nextDisplayName } : {}),
          bio: data.profile?.bio ?? (bio || null),
          ...(province && city ? { location_province: province, location_city: city } : {}),
        });
      }

      toast({ title: "Profile updated!", variant: "success" });
    } catch {
      toast({ title: "Something went wrong", variant: "destructive" });
    } finally {
      setIsSaving(false);
    }
  }

  async function handlePasswordChange(e: React.FormEvent) {
    e.preventDefault();

    if (!currentPassword) {
      toast({
        title: "Current password required",
        description: "Please enter your current password to verify your identity.",
        variant: "destructive",
      });
      return;
    }

    if (newPassword !== confirmNewPassword) {
      toast({
        title: "Passwords do not match",
        description: "New password and confirmation must match.",
        variant: "destructive",
      });
      return;
    }

    const allMet = passwordRequirements.every((r) => r.met);
    if (!allMet) {
      toast({
        title: "Password too weak",
        description: "Please meet all password requirements.",
        variant: "destructive",
      });
      return;
    }

    setIsChangingPassword(true);
    setPasswordMfaRequired(false);
    setPasswordSignInRequired(false);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ currentPassword, newPassword, confirmNewPassword }),
      });

      const data = await res.json();

      if (!res.ok) {
        if (data.code === "mfa_required") setPasswordMfaRequired(true);
        if (data.code === "reauthentication_required") setPasswordSignInRequired(true);
        toast({
          title: "Password change failed",
          description: data.error || "Please try again.",
          variant: "destructive",
        });
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setPasswordMfaRequired(false);
      setPasswordSignInRequired(false);
      setShowPasswordForm(false);
      toast({
        title: "Password changed",
        description: data.warning || "Your password has been updated successfully.",
        variant: data.warning ? "default" : "success",
      });
    } catch {
      toast({ title: "Something went wrong", variant: "destructive" });
    } finally {
      setIsChangingPassword(false);
    }
  }

  async function handlePasswordSetupEmail() {
    if (!email) {
      toast({
        title: "Email unavailable",
        description: "Please reload the page and try again.",
        variant: "destructive",
      });
      return;
    }

    setIsSendingPasswordSetup(true);
    setPasswordSetupMfaRequired(false);
    setPasswordSetupSignInRequired(false);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ email }),
      });
      const data = await res.json();

      if (!res.ok) {
        if (res.status === 409 && data.code === "password_exists") {
          setIsPasswordAccount(true);
          setShowPasswordForm(true);
          toast({
            title: "Password already set",
            description: data.error || "Use Change password below to update your password.",
          });
          return;
        }
        if (data.code === "mfa_required") setPasswordSetupMfaRequired(true);
        if (data.code === "reauthentication_required") setPasswordSetupSignInRequired(true);
        toast({
          title: "Password setup failed",
          description: data.error || "Please try again.",
          variant: "destructive",
        });
        return;
      }

      toast({
        title: "Password setup email sent",
        description: "Check your email inbox for the secure password setup link.",
        variant: "success",
      });
    } catch {
      toast({ title: "Something went wrong", variant: "destructive" });
    } finally {
      setIsSendingPasswordSetup(false);
    }
  }

  async function handleEmailChange(e: React.FormEvent) {
    e.preventDefault();
    const trimmedEmail = newEmail.trim();
    if (!trimmedEmail) {
      setNewEmailError("Enter your new email address.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setNewEmailError("Enter a valid email address.");
      return;
    }
    setNewEmailError(null);
    setIsChangingEmail(true);
    setEmailMfaRequired(false);
    setEmailSignInRequired(false);
    try {
      const res = await fetch("/api/account/email/change", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ newEmail: trimmedEmail }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === "mfa_required") setEmailMfaRequired(true);
        if (data.code === "reauthentication_required") setEmailSignInRequired(true);
        toast({
          title: "Email change failed",
          description: data.error || "Please try again.",
          variant: "destructive",
        });
        return;
      }
      setShowEmailForm(false);
      setNewEmail("");
      toast({
        title: "Confirmation sent",
        description: "Check both your current and new email inboxes to complete the change.",
        variant: "success",
      });
    } catch {
      toast({ title: "Something went wrong", variant: "destructive" });
    } finally {
      setIsChangingEmail(false);
    }
  }

  async function handleSignOut() {
    if (!window.confirm("Are you sure you want to sign out?")) return;
    setIsSigningOut(true);
    try {
      // Shared helper: toasts on failure and hard-navigates home on success
      // after clearing the auth/notification stores and the phone-gate cookie.
      await signOutBrowserSession();
    } finally {
      setIsSigningOut(false);
    }
  }

  function handleDeleteDialogOpenChange(open: boolean) {
    setIsDeleteDialogOpen(open);
    if (!open) {
      setDeleteConfirmation("");
      setDeleteSignInRequired(false);
      setIsDeleteVerifying(false);
    }
  }

  /** Ends this browser's session only and drops the account's client state. */
  async function forgetBrowserSession() {
    try {
      await createClient().auth.signOut({ scope: "local" });
    } catch {
      // After a closure the server has already ended the session; Auth then
      // refuses the sign-out and the client drops its copy anyway.
    }
    await clearClientAccountState();
  }

  /** Opens the sign-in page, which brings the member back to this tab. */
  async function handleDeleteSignInAgain() {
    setIsDeleteVerifying(true);
    await forgetBrowserSession();
    window.location.assign(new URL(DELETE_SIGN_IN_PATH, window.location.origin).toString());
  }

  /** Signs out locally before re-signing in so /login does not bounce back to /dashboard. */
  async function handleSecuritySignInAgain() {
    setIsSecurityReauthing(true);
    await forgetBrowserSession();
    window.location.assign(new URL(SECURITY_SIGN_IN_PATH, window.location.origin).toString());
  }

  /** Leaves after the session ended, with a full page load so nothing from
   * this session survives in memory; the delay lets the toast be read first. */
  async function leaveAfterSessionEnded(path: string) {
    await forgetBrowserSession();
    // Already left (unmounted): load the page the member went to in full.
    if (unmountedRef.current) {
      window.location.assign(window.location.href);
      return;
    }
    leaveTimerRef.current = window.setTimeout(() => {
      window.location.assign(new URL(path, window.location.origin).toString());
    }, ACCOUNT_DELETED_REDIRECT_DELAY_MS);
  }

  async function handleStartDeleteRequest() {
    // Closed already: never send it again.
    if (closedAccount) return;
    setIsDeleteVerifying(true);
    setDeleteSignInRequired(false);
    try {
      let data: Record<string, unknown>;
      let status: number;
      try {
        const res = await fetch("/api/account/delete", {
          method: "POST",
          headers: withCsrfHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ confirmation: deleteConfirmation }),
        });
        status = res.ok ? 200 : res.status;
        data = await res.json();
      } catch {
        // Sent, but no readable answer: the account may be closed.
        status = 503;
        data = { code: "outcome_unknown", error: ACCOUNT_CLOSURE_UNKNOWN_OUTCOME };
      }

      if (status !== 200) {
        const message = typeof data.error === "string" ? data.error : "Please try again.";
        if (data.code === "outcome_unknown") {
          toast({ title: "Account status unknown", description: message, variant: "destructive" });
        } else if (data.code === "session_required") {
          // The database refused the session itself: it ended (another tab may
          // have just closed the account) or the email address is not
          // confirmed. The answer says both; this page signs nothing out.
          handleDeleteDialogOpenChange(false);
          toast({ title: "Sign in again", description: message, variant: "destructive" });
        } else if (status === 401 && data.code !== "reauthentication_required") {
          // The session is gone, for example because an earlier attempt closed
          // the account; the answer says so. Sign-in decides either way.
          handleDeleteDialogOpenChange(false);
          toast({ title: "You are signed out", description: message, variant: "destructive" });
          await leaveAfterSessionEnded(DELETE_SIGN_IN_PATH);
        } else {
          if (data.code === "reauthentication_required") setDeleteSignInRequired(true);
          toast({ title: "Account deletion failed", description: message, variant: "destructive" });
        }
        return;
      }

      const eraseAfter = typeof data.eraseAfter === "string" ? new Date(data.eraseAfter) : null;
      const planned = eraseAfter && !Number.isNaN(eraseAfter.getTime()) ? eraseAfter : null;
      setClosedAccount({ eraseAfter: planned });
      handleDeleteDialogOpenChange(false);
      toast({
        title: "Account closed",
        description: planned
          ? `Your account is closed and you are signed out. Erasure is planned for ${formatSaLongDate(planned)}; it waits while a payment, refund, invoice, report or legal hold is still open.`
          : "Your account is closed and you are signed out.",
        variant: "success",
      });
      // The server has already ended every session.
      await leaveAfterSessionEnded("/");
    } finally {
      setIsDeleteVerifying(false);
    }
  }

  function getVerificationBadge() {
    switch (verificationStatus) {
      case "verified":
        return <Badge variant="verified">ID reviewed</Badge>;
      case "pending_review":
        return <Badge variant="pending">In review</Badge>;
      case "rejected":
        return <Badge variant="rejected">Needs fixing</Badge>;
      default:
        return <Badge variant="draft">ID not reviewed</Badge>;
    }
  }

  if (isLoading) {
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground"
      >
        <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" />
        Loading your profile
      </div>
    );
  }

  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader
        title="My profile"
        breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "My profile" }]}
      />

      {/* Who you are: photo, name and the one verification mark, on every tab */}
      <Card>
        <CardContent className="flex items-center gap-4 p-4 sm:p-5">
          <button
            type="button"
            className="relative shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Change profile photo"
          >
            <Avatar className="h-20 w-20 border-2 border-brand-gold">
              {avatarUrl ? <AvatarImage src={avatarUrl} alt="" /> : null}
              <AvatarFallback className="bg-brand-gold text-brand-gold-950 text-lg font-bold">
                {initials}
              </AvatarFallback>
            </Avatar>
            {isUploadingAvatar ? (
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40">
                <Loader2 className="h-5 w-5 animate-spin text-white" />
              </span>
            ) : null}
            <span
              aria-hidden="true"
              className="absolute -bottom-0.5 -right-0.5 inline-flex h-7 w-7 items-center justify-center rounded-full border-2 border-card bg-brand-gold text-brand-gold-950"
            >
              <Camera className="h-3.5 w-3.5" />
            </span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            onChange={handleAvatarChange}
            aria-label="Upload avatar image"
          />
          <div className="min-w-0">
            <p className="truncate font-display text-lg font-semibold leading-tight">
              {savedDisplayName || "Member"}
            </p>
            <div className="mt-1.5">
              {verificationStatus === "verified" || verificationStatus === "pending_review" ? (
                getVerificationBadge()
              ) : (
                <Link
                  href="/verification"
                  className="-my-2 inline-flex min-h-11 items-center gap-0.5 rounded-full text-muted-foreground hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  {getVerificationBadge()}
                  <ChevronRight aria-hidden="true" className="h-4 w-4" />
                  <span className="sr-only">: continue verification</span>
                </Link>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <TabsList className="grid h-auto w-full grid-cols-3 rounded-2xl p-1">
          <TabsTrigger value="profile" className="h-11 gap-1.5 text-xs sm:text-sm">
            <User className="h-3.5 w-3.5" />
            Profile
          </TabsTrigger>
          <TabsTrigger value="security" className="h-11 gap-1.5 text-xs sm:text-sm">
            <ShieldCheck className="h-3.5 w-3.5" />
            Security
          </TabsTrigger>
          <TabsTrigger value="account" className="h-11 gap-1.5 text-xs sm:text-sm">
            <Mail className="h-3.5 w-3.5" />
            Account
          </TabsTrigger>
        </TabsList>

        {/* ─── Profile Tab ─── */}
        <TabsContent value="profile">
          <Card>
            <CardContent className="pt-6 space-y-5">
              {/* Profile form */}
              <form noValidate onSubmit={handleSave} className="space-y-3">
                {(legalFirstName || legalLastName) && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label className="flex items-center gap-1.5">
                        Legal first name <Lock className="h-3.5 w-3.5 text-muted-foreground" />
                      </Label>
                      <div className="flex h-10 w-full items-center rounded-md border border-input bg-muted px-3 text-sm text-muted-foreground cursor-not-allowed">
                        {legalFirstName || "-"}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="flex items-center gap-1.5">
                        Legal surname <Lock className="h-3.5 w-3.5 text-muted-foreground" />
                      </Label>
                      <div className="flex h-10 w-full items-center rounded-md border border-input bg-muted px-3 text-sm text-muted-foreground cursor-not-allowed">
                        {legalLastName || "-"}
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="displayName" className="flex items-center gap-1.5">
                    {/* A locked name cannot be edited, so it is not marked required. */}
                    {isNameLocked ? "Display name" : "Display name *"}
                    {isNameLocked && (
                      <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-label="Locked" />
                    )}
                  </Label>
                  <Input
                    id="displayName"
                    value={displayName}
                    onChange={
                      isNameLocked ? undefined : (e) => setDisplayName(e.target.value.slice(0, 50))
                    }
                    readOnly={isNameLocked}
                    disabled={isNameLocked}
                    placeholder="Your public display name"
                    maxLength={50}
                    required
                    className={isNameLocked ? "bg-muted cursor-not-allowed" : undefined}
                  />
                  {isNameLocked ? (
                    <p className="text-xs text-muted-foreground flex items-center gap-1">
                      <Lock className="h-3 w-3" /> Set from your verified ID — cannot be changed.
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground">{displayName.length}/50</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="bio">Bio</Label>
                  <textarea
                    id="bio"
                    className="flex min-h-[72px] w-full rounded-xl border border-input bg-background px-3 py-2 text-base ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 resize-none sm:text-sm"
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="Tell people about yourself..."
                    maxLength={300}
                  />
                  <p className="text-xs text-muted-foreground">{bio.length}/300</p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="phone">Phone</Label>
                  {/* The verified number changes only through a new SMS code
                      (the phone step in change mode), never by typing here. */}
                  <Input
                    id="phone"
                    type="tel"
                    value={phone}
                    readOnly
                    aria-readonly="true"
                    className="bg-muted"
                  />
                  {phoneCooldownUntil ? (
                    <p className="flex items-center gap-1 text-xs text-meaning-star">
                      <AlertCircle aria-hidden="true" className="h-3 w-3" />
                      Phone changes unlock on {formatSaLongDate(phoneCooldownUntil)}.
                    </p>
                  ) : phone ? (
                    <Button asChild type="button" size="sm" variant="outline" className="h-11">
                      <Link
                        href={`/dashboard/complete-profile?change=1&returnUrl=${encodeURIComponent("/dashboard/profile")}`}
                      >
                        Change number
                      </Link>
                    </Button>
                  ) : (
                    <Button asChild type="button" size="sm" variant="outline" className="h-11">
                      <Link
                        href={`/dashboard/complete-profile?returnUrl=${encodeURIComponent("/dashboard/profile")}`}
                      >
                        Add phone number
                      </Link>
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="province">Province</Label>
                    <select
                      id="province"
                      title="Select province"
                      className="flex h-11 w-full rounded-xl border border-input bg-muted px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 text-foreground sm:text-sm"
                      value={province}
                      onChange={(e) => {
                        setProvince(e.target.value);
                        setCity("");
                      }}
                    >
                      {!hasConfirmedPlace && <option value="">Select province</option>}
                      {provinces.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="city">City</Label>
                    <select
                      id="city"
                      title="Select city"
                      className="flex h-11 w-full rounded-xl border border-input bg-muted px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 text-foreground sm:text-sm"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      disabled={!province}
                    >
                      <option value="">Select city</option>
                      {cities.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                {hasConfirmedPlace && (
                  <p className="text-xs text-muted-foreground">
                    You can change your province and city once every 15 days.
                  </p>
                )}

                <Button type="submit" size="sm" className="h-11 w-full gap-2" disabled={isSaving}>
                  {isSaving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  {isSaving ? "Saving…" : "Save profile"}
                </Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Security Tab ─── */}
        <TabsContent value="security">
          <Card>
            <CardContent className="pt-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Password</p>
                  <p className="text-xs text-muted-foreground">
                    {isPasswordAccount
                      ? "Update your password to keep your account secure."
                      : "Set a password so you can also sign in with email."}
                  </p>
                </div>
                {isPasswordAccount && !showPasswordForm && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowPasswordForm(true)}
                    className="h-11 gap-1.5 px-3"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Change
                  </Button>
                )}
                {!isPasswordAccount && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handlePasswordSetupEmail}
                    disabled={isSendingPasswordSetup || passwordSetupMfaRequired}
                    className="h-11 gap-1.5 px-3"
                  >
                    {isSendingPasswordSetup ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <KeyRound className="h-3.5 w-3.5" />
                    )}
                    {isSendingPasswordSetup ? "Sending..." : "Set password"}
                  </Button>
                )}
              </div>

              {!isPasswordAccount && passwordSetupMfaRequired && (
                <PasswordMfaChallenge onVerified={() => setPasswordSetupMfaRequired(false)} />
              )}
              {!isPasswordAccount && passwordSetupSignInRequired && (
                <p role="alert" className="text-sm">
                  Your session needs a fresh sign-in.{" "}
                  <button
                    type="button"
                    onClick={() => void handleSecuritySignInAgain()}
                    disabled={isSecurityReauthing}
                    className="underline"
                  >
                    Sign in again
                  </button>
                </p>
              )}

              {isPasswordAccount && showPasswordForm && (
                <>
                  <Separator />
                  <form noValidate onSubmit={handlePasswordChange} className="space-y-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="currentPassword">Current password</Label>
                      <Input
                        id="currentPassword"
                        type="password"
                        autoComplete="current-password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        placeholder="Enter current password"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="newPassword">New password</Label>
                      <div className="relative">
                        <Input
                          id="newPassword"
                          type={showNewPassword ? "text" : "password"}
                          autoComplete="new-password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Create a strong password"
                          className="pr-12"
                        />
                        <button
                          type="button"
                          className="absolute right-1 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                          onClick={() => setShowNewPassword(!showNewPassword)}
                          aria-label={showNewPassword ? "Hide password" : "Show password"}
                        >
                          {showNewPassword ? (
                            <EyeOff className="h-4 w-4" />
                          ) : (
                            <Eye className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1">
                        {passwordRequirements.map((req) => (
                          <span
                            key={req.label}
                            className={`text-xs flex items-center gap-1 ${
                              req.met ? "text-brand-green" : "text-muted-foreground"
                            }`}
                          >
                            <Check className={`h-3 w-3 ${req.met ? "" : "opacity-30"}`} />
                            {req.label}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="confirmNewPassword">Confirm new password</Label>
                      <Input
                        id="confirmNewPassword"
                        type="password"
                        autoComplete="new-password"
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        placeholder="Confirm new password"
                      />
                    </div>

                    {passwordMfaRequired && (
                      <PasswordMfaChallenge onVerified={() => setPasswordMfaRequired(false)} />
                    )}
                    {passwordSignInRequired && (
                      <p role="alert" className="text-sm">
                        Your session needs a fresh sign-in.{" "}
                        <button
                          type="button"
                          onClick={() => void handleSecuritySignInAgain()}
                          disabled={isSecurityReauthing}
                          className="underline"
                        >
                          Sign in again
                        </button>
                      </p>
                    )}
                    <div className="flex gap-2">
                      <Button
                        type="submit"
                        size="sm"
                        className="h-11 flex-1 gap-2"
                        disabled={isChangingPassword || passwordMfaRequired}
                      >
                        {isChangingPassword ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <KeyRound className="h-4 w-4" />
                        )}
                        Update password
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-11 px-4"
                        onClick={() => {
                          setShowPasswordForm(false);
                          setCurrentPassword("");
                          setNewPassword("");
                          setConfirmNewPassword("");
                          setPasswordMfaRequired(false);
                          setPasswordSignInRequired(false);
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                </>
              )}

              {/* Forgot password link: only an account with a password can reset one. */}
              {isPasswordAccount && (
                <>
                  <Separator />
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium">Forgot password?</p>
                      <p className="text-xs text-muted-foreground">
                        Reset via email if you can&apos;t remember it.
                      </p>
                    </div>
                    <Button asChild variant="outline" size="sm" className="h-11">
                      <Link href="/forgot-password">Reset password</Link>
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Account Tab ─── */}
        <TabsContent value="account">
          <Card>
            <CardContent className="pt-6 space-y-4">
              {/* Email */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">Email</p>
                    <p className="text-sm truncate">{email}</p>
                  </div>
                  {!showEmailForm &&
                    (emailCooldownUntil ? (
                      <div className="text-right shrink-0 ml-3">
                        <p className="text-xs text-muted-foreground">Change available</p>
                        <p className="text-xs font-medium">
                          {formatSaShortDate(emailCooldownUntil).split(" ").slice(1).join(" ")}
                        </p>
                      </div>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setShowEmailForm(true)}
                        className="ml-3 h-11 shrink-0 gap-1.5 px-3"
                      >
                        <Mail className="h-3.5 w-3.5" />
                        Change
                      </Button>
                    ))}
                </div>
                {showEmailForm && (
                  <form noValidate onSubmit={handleEmailChange} className="space-y-2">
                    <Label htmlFor="new-email-input" className="sr-only">
                      New email address
                    </Label>
                    <Input
                      id="new-email-input"
                      type="email"
                      value={newEmail}
                      onChange={(e) => {
                        setNewEmail(e.target.value);
                        if (newEmailError) setNewEmailError(null);
                      }}
                      placeholder="New email address"
                      autoComplete="email"
                      aria-invalid={newEmailError ? true : undefined}
                      aria-describedby={newEmailError ? "new-email-error" : undefined}
                      className={newEmailError ? "border-destructive" : undefined}
                      required
                    />
                    {newEmailError && (
                      <p id="new-email-error" role="alert" className="text-xs text-destructive">
                        {newEmailError}
                      </p>
                    )}
                    {emailMfaRequired && (
                      <PasswordMfaChallenge onVerified={() => setEmailMfaRequired(false)} />
                    )}
                    {emailSignInRequired && (
                      <p role="alert" className="text-sm">
                        Your session needs a fresh sign-in.{" "}
                        <button
                          type="button"
                          onClick={() => void handleSecuritySignInAgain()}
                          disabled={isSecurityReauthing}
                          className="underline"
                        >
                          Sign in again
                        </button>
                      </p>
                    )}
                    <div className="flex gap-2">
                      <Button
                        type="submit"
                        size="sm"
                        className="h-11 flex-1 gap-2"
                        disabled={isChangingEmail || emailMfaRequired}
                      >
                        {isChangingEmail ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Mail className="h-4 w-4" />
                        )}
                        Send confirmation
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-11"
                        onClick={() => {
                          setShowEmailForm(false);
                          setNewEmail("");
                          setNewEmailError(null);
                          setEmailMfaRequired(false);
                          setEmailSignInRequired(false);
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}
              </div>

              <Separator />

              {/* Two-step sign-in */}
              {twoStep === undefined && twoStepError && (
                <>
                  <div className="space-y-1">
                    <p className="text-sm font-medium">Two-step sign-in</p>
                    <p role="alert" className="text-sm text-destructive">
                      {twoStepError}
                    </p>
                  </div>
                  <Separator />
                </>
              )}
              {twoStep !== undefined && (
                <>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">Two-step sign-in</p>
                        <p className="text-xs text-muted-foreground">
                          {twoStep
                            ? `On since ${formatSaLongDate(new Date(twoStep.since))}`
                            : "Ask for a code from an authenticator app when you sign in"}
                        </p>
                      </div>
                      {twoStep ? (
                        !twoStepTurningOff && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setTwoStepTurningOff(true)}
                            className="ml-3 h-11 shrink-0 px-3"
                          >
                            Turn off
                          </Button>
                        )
                      ) : (
                        <Button
                          asChild
                          variant="outline"
                          size="sm"
                          className="ml-3 h-11 shrink-0 px-3"
                        >
                          <Link href={TWO_STEP_SETUP_PATH}>Set up</Link>
                        </Button>
                      )}
                    </div>
                    {twoStep && twoStepTurningOff && twoStepRemoving && (
                      <p role="status" className="text-sm text-muted-foreground">
                        Turning off two-step sign-in…
                      </p>
                    )}
                    {twoStep && twoStepTurningOff && !twoStepRemoving && (
                      <PasswordMfaChallenge
                        prompt="Enter a code from your authenticator app to turn two-step sign-in off."
                        onVerified={() => void turnOffTwoStep()}
                        onCancel={() => {
                          setTwoStepTurningOff(false);
                          setTwoStepError(null);
                        }}
                      />
                    )}
                    {twoStepError && (
                      <p role="alert" className="text-sm text-destructive">
                        {twoStepError}
                      </p>
                    )}
                  </div>
                  <Separator />
                </>
              )}

              {/* Sign out */}
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Sign out</p>
                  <p className="text-xs text-muted-foreground">Sign out on this device.</p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleSignOut}
                  disabled={isSigningOut}
                  className="h-11 gap-1.5"
                >
                  {isSigningOut ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <LogOut className="h-4 w-4" />
                  )}
                  {isSigningOut ? "Signing out…" : "Sign out"}
                </Button>
              </div>

              <Separator />

              {/* Delete account. */}
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-destructive">Delete account</p>
                    {closedAccount ? (
                      <p role="status" className="text-xs text-muted-foreground">
                        Your account is closed.
                        {closedAccount.eraseAfter &&
                          ` Erasure is planned for ${formatSaLongDate(closedAccount.eraseAfter)}.`}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Closes your account and erases your data, except records we must keep by
                        law, such as payments, invoices and ID-check history. See our{" "}
                        <Link className="underline" href="/privacy#retention">
                          Privacy Policy
                        </Link>
                        .
                      </p>
                    )}
                  </div>
                  {!closedAccount && (
                    <Button
                      variant="destructive"
                      size="sm"
                      className="h-11 gap-1.5"
                      onClick={() => {
                        setDeletePreview(accountClosureDates(new Date()));
                        setIsDeleteDialogOpen(true);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </Button>
                  )}
                </div>

                <Dialog open={isDeleteDialogOpen} onOpenChange={handleDeleteDialogOpenChange}>
                  {/* On phones this long dialog sits at the bottom, clear of the
                    site header (which stays above dialogs), so its title shows. */}
                  <DialogContent className="max-sm:bottom-3 max-sm:top-auto max-sm:max-h-[calc(100dvh-9.5rem)] max-sm:translate-y-0">
                    <DialogHeader>
                      <DialogTitle>Confirm account deletion</DialogTitle>
                      <DialogDescription>
                        Your account closes as soon as you confirm. You can&apos;t undo this or
                        reopen the account yourself.
                      </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-2">
                      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
                        <li>
                          Your posts leave the site at once and are deleted with your account.
                        </li>
                        <li>
                          As our Terms say, closing your account counts as a request to cancel all
                          your slots and your Multi-listing package. If you are an individual or
                          sole trader, we work out any credit for unused days after the
                          20-business-day notice period, minus a R50 fee; a 30-day slot usually
                          returns nothing. Companies and other buyers that are not individuals get
                          no credit.
                        </li>
                        <li>You are signed out on every device and can&apos;t sign in again.</li>
                        <li>
                          Erasing your profile, posts, enquiries, photos and videos is planned for{" "}
                          {formatSaLongDate(deletePreview.eraseAfter)}, 30 days after closing. If a
                          payment, refund, invoice, report or legal hold is still open, erasure
                          waits until it is settled.
                        </li>
                        <li>
                          Payment records and invoices are kept for 7 years, as company and tax law
                          require. Some other records, such as ID-check history, are kept as our{" "}
                          <Link className="underline" href="/privacy#retention">
                            Privacy Policy
                          </Link>{" "}
                          says.
                        </li>
                      </ul>
                      <p className="text-xs text-muted-foreground">
                        For your safety, this works only within {ACCOUNT_CLOSURE_SIGN_IN_MINUTES}{" "}
                        minutes of signing in with your password or Google.
                      </p>
                      {deleteSignInRequired && (
                        <p role="alert" className="text-sm">
                          Your session needs a fresh sign-in.{" "}
                          <button
                            type="button"
                            className="underline"
                            onClick={handleDeleteSignInAgain}
                            disabled={isDeleteVerifying}
                          >
                            Sign in again
                          </button>
                        </p>
                      )}
                      <form
                        className="space-y-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          if (!isDeleteVerifying && confirmsAccountClosure(deleteConfirmation)) {
                            void handleStartDeleteRequest();
                          }
                        }}
                      >
                        <Label
                          htmlFor="delete-account-confirmation"
                          className="block text-sm font-normal text-muted-foreground"
                        >
                          Type <strong>{ACCOUNT_CLOSURE_WORD}</strong> to continue.
                        </Label>
                        <Input
                          id="delete-account-confirmation"
                          value={deleteConfirmation}
                          onChange={(e) => setDeleteConfirmation(e.target.value)}
                          placeholder={`Type ${ACCOUNT_CLOSURE_WORD}`}
                          aria-label={`Type ${ACCOUNT_CLOSURE_WORD} to confirm`}
                        />
                      </form>
                    </div>

                    <DialogFooter>
                      <Button
                        variant="outline"
                        className="h-11"
                        onClick={() => handleDeleteDialogOpenChange(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="destructive"
                        onClick={handleStartDeleteRequest}
                        disabled={isDeleteVerifying || !confirmsAccountClosure(deleteConfirmation)}
                        className="h-11 gap-1.5"
                      >
                        {isDeleteVerifying ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                        {isDeleteVerifying ? "Verifying…" : "Continue"}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
