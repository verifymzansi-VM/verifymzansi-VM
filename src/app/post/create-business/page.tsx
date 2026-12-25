"use client";
import { ProfilePreview } from "@/components/post/profile-preview";
import { usePostNumbers } from "@/components/post/contact-switches";
import dynamic from "next/dynamic";
import { PostingTermsConsent } from "@/components/post/posting-terms-consent";
import { SocialShareQuestion } from "@/components/post/social-share-question";
import {
  SOCIAL_SHARE_WORDING,
  SOCIAL_SHARE_WORDING_VERSION,
  socialShareOffered,
} from "@/lib/social-share";
import {
  BusinessContactFields,
  readContactMethods,
  selectedContacts,
} from "@/components/post/business-contact-fields";
import { PostSelect } from "@/components/post/post-select";
import { BusinessHoursFields } from "@/components/post/business-hours-fields";
import { BusinessVisitFields } from "@/components/post/business-visit-fields";
import { MediaLimitsLine } from "@/components/post/media-limits-line";
import { PostSubmittedScreen, createdPostId } from "@/components/post/post-submitted-screen";

import { CustomerAccessFields } from "@/components/post/customer-access-fields";
import {
  legacyAccess,
  readCustomerAccess,
  customerAccessSchema,
  primaryBusinessType,
  cleanCustomerAccess,
  serviceAreasFromAccess,
} from "@/lib/forms/customer-access";
import { BusinessCategoryPicker } from "@/components/post/business-category-picker";
import { photosWithVideoCover } from "@/lib/forms/video-cover-photo";
import { settleMediaUploads } from "@/app/post/_lib/settle-media-uploads";
import {
  BUSINESS_FIELD_STEPS,
  stepForField,
  stepForFieldErrors,
} from "@/app/post/_lib/post-field-steps";

import { Suspense, useEffect, useMemo, useState, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { usePostTransport } from "@/hooks/use-post-transport";
import Link from "next/link";
import {
  Building2,
  Camera,
  CreditCard,
  FileText,
  MapPin,
  Phone,
  Plus,
  Store,
  Wrench,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PostLabel as Label } from "@/components/post/post-label";
import { Textarea } from "@/components/ui/textarea";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { usePostDraftAutosave } from "@/hooks/use-post-draft-autosave";
import { MediaUpload } from "@/components/ui/media-upload";
import { OnlinePresenceFields } from "@/components/post/online-presence-fields";
import { BusinessProfileExtrasFields } from "@/components/post/business-profile-extras-fields";
import { CommaListInput } from "@/components/post/comma-list-input";
import { VideoFrameSelector } from "@/components/ui/video-frame-selector";
import { MediaCropPreview, type CropPosition } from "@/components/ui/media-crop-preview";
import {
  UploadProgressPanel,
  useUploadProgress,
  type UploadSlotStatus,
} from "@/components/ui/upload-progress-panel";
import { PlanGate, usePlanEntitlements } from "@/components/billing/plan-gate";
import type { LocationValue } from "@/components/ui/location-selector";
import {
  ALL_BUSINESS_CATEGORIES,
  BUSINESS_CATEGORIES,
  BUSINESS_TYPE_OPTIONS,
} from "@/lib/constants/categories";
import {
  getCategoryDetailFields,
  getDefaultCategoryDetails,
} from "@/lib/forms/business-category-details";
import { BUSINESS_CATEGORY_LABELS, type BusinessCategory, type BusinessType } from "@/types/enums";
import { cn } from "@/lib/utils";
import { PhotoOrderList } from "@/components/post/photo-order-list";
import {
  PostDraftResumePrompt,
  PostDraftStatus,
  type PostDraftOffer,
  PostFormFooter,
  PostFormScaffold,
  PostFormSection,
  type PostFormStep,
} from "@/components/post/post-form-scaffold";
import {
  normalizeCreatePostError,
  normalizeCreatePostRuntimeError,
} from "@/app/post/_lib/create-post-errors";
import {
  POST_SESSION_EXPIRED_MESSAGE,
  resolveServerRedirect,
} from "@/app/post/_lib/post-submit-navigation";
import { PostSignInAction } from "@/components/post/post-sign-in-action";
import {
  getBusinessMediaUploadErrorState,
  uploadRequiredBusinessMedia,
  uploadRequiredBusinessVideo,
} from "@/app/post/_lib/business-media-upload";
import {
  prepareVideoForCover,
  prewarmVideosForFastUpload,
  videoCoverForSubmit,
  VideoCoverMissingError,
} from "@/app/post/_lib/video-fast-upload";
import {
  EMPTY_BUSINESS_HOURS,
  PAYMENT_METHOD_OPTIONS,
  businessHoursPayload,
  businessHoursProblem,
  readBusinessHours,
  readVisitDetails,
  validateBusinessForm,
  withVisitDetails,
  type BusinessHours,
  type VisitDetails,
} from "@/lib/forms/business-form";
import { bookingUrlSchema } from "@/lib/validations/business-unified";
import {
  MainActionFields,
  keepMainActionDetails,
  mainActionErrors,
  readMainActionValues,
  writeMainActionValues,
} from "@/components/post/post-main-action-fields";
import {
  coerceBusinessDetails,
  getNormalizedDeliveryOptions,
  getDefaultBusinessDetails,
} from "@/lib/forms/business-type-details";
import type { BusinessDetails } from "@/types/business-details";
import type { BusinessDetailRecord } from "@/components/business/business-detail-content";
import { BusinessCard } from "@/components/listings/business-card";

const LocationSelector = dynamic(
  () => import("@/components/ui/location-selector").then((m) => m.LocationSelector),
  { ssr: false }
);
const BusinessLayoutRouter = dynamic(
  () =>
    import("@/components/business/layouts/business-layout-router").then(
      (m) => m.BusinessLayoutRouter
    ),
  { ssr: false }
);
import type { LayoutTemplate } from "@/lib/business/layout-templates";
import type { BusinessDraftData } from "@/lib/post-drafts/storage";
import type { LinkedFields } from "@/lib/post-drafts/form-work";
import { ensureCsrfTokenReady, withCsrfHeaders } from "@/lib/utils/csrf-client";
import { checkUploadServiceReachable } from "@/lib/utils/upload-preflight";
import { readMediaDimensions } from "@/lib/utils/media-metadata";
import { VIDEO_SOUND_OFF_TIP } from "@/lib/media/video-length";

const SELECT_CLASS =
  "flex h-11 w-full rounded-xl border border-input bg-muted px-3.5 py-2 text-base shadow-xs transition-colors hover:border-foreground/30 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 sm:h-10 sm:text-sm text-foreground";
const STEPS: PostFormStep[] = [
  {
    label: "About your business",
    icon: FileText,
    description: "Name, main activity and what you offer",
  },
  {
    label: "Location & customer access",
    icon: MapPin,
    description: "Where and how you serve customers",
  },
  { label: "Contact & opening hours", icon: Phone, description: "How customers get in touch" },
  { label: "Media & review", icon: Camera, description: "Check what customers will see" },
];

/** Answers that belong together when a draft is continued over early typing. */
const LINKED_DRAFT_FIELDS: LinkedFields<BusinessDraftData> = [
  ["businessType", "businessDetails"],
  ["category", "subcategory", "categoryDetails"],
  ["province", "city", "locationTown", "locationAddress"],
];

/** Draft fields added after BusinessDraftData; older drafts lack them. */
type BusinessDraftExtras = {
  postNumbers?: { phone: string; whatsapp: string };
  socialYoutube: string;
  hours: BusinessHours;
  visit: VisitDetails;
  yearEstablished?: string;
  bbbeeLevel?: string;
  languagesSpoken?: string;
  loadSheddingReady?: boolean;
  numberOfEmployees?: string;
};

const FIELD_IDS: Record<string, string> = {
  business_type: "business-type-group",
  business_name: "businessName",
  slug: "slug",
  category: "business-category-group",
  description: "description",
  location_province: "province",
  location_city: "city",
  store_number: "storeNumber",
  map_directions: "mapDirections",
  phone: "business-contact-methods",
  whatsapp: "business-contact-methods",
  website: "website",
  socialFacebook: "socialFacebook",
  socialInstagram: "socialInstagram",
  socialTwitter: "socialTwitter",
  socialTiktok: "socialTiktok",
  socialYoutube: "socialYoutube",
  "category_details.booking_url": "business-booking-url",
  "category_details.primary_action": "post-main-action",
  "category_details.app_store_url": "post-app-store-url",
  "category_details.play_store_url": "post-play-store-url",
  "category_details.order_url": "post-order-url",
  logo_url: "business-logo",
  cover_photo: "business-cover-photo",
  gallery_photos: "business-gallery",
  cover_video: "business-cover-video",
  video_thumbnail: "business-video-thumbnail",
  termsAccepted: "business-terms-checkbox",
  socialShare: "business-social-share-yes",
};

const STEP_CONTACT_FIELDS = ["phone", "whatsapp", "website"] as const;
const STEP_SOCIAL_FIELDS = [
  "map_directions",
  "socialFacebook",
  "socialInstagram",
  "socialTwitter",
  "socialTiktok",
  "socialYoutube",
] as const;

/** Human-readable labels for each form field key, used in the error alert. */
const BUSINESS_FIELD_LABELS: Record<string, string> = {
  business_type: "Business type",
  business_name: "Business name",
  slug: "Web address",
  category: "Category",
  description: "Description",
  location_province: "Province",
  location_city: "City",
  store_number: "Store number",
  service_areas: "Service areas",
  "customer_access.methods": "How you serve customers",
  "customer_access.premises": "Where customers visit you",
  "customer_access.venue": "Shopping centre or market name",
  "customer_access.serviceAreas": "Service areas",
  "customer_access.deliveryAreas": "Delivery areas",
  map_directions: "Map / directions",
  phone: "Phone",
  whatsapp: "WhatsApp",
  website: "Website",
  socialFacebook: "Facebook",
  socialInstagram: "Instagram",
  socialTwitter: "X / Twitter",
  socialTiktok: "TikTok",
  socialYoutube: "YouTube",
  "category_details.booking_url": "Booking link",
  "category_details.primary_action": "Main button",
  "category_details.app_store_url": "App Store link",
  "category_details.play_store_url": "Google Play link",
  "category_details.order_url": "Order link",
  logo_url: "Logo",
  cover_photo: "Cover photo",
  gallery_photos: "Gallery photos",
  cover_video: "Cover video",
  video_thumbnail: "Video thumbnail",
  termsAccepted: "Posting terms",
  socialShare: "Social media sharing",
  "business_details.mall_name": "Mall name",
  "business_details.street_address": "Street address",
  "business_details.suburb": "Suburb",
  "business_details.service_suburb": "Service suburb",
  "business_details.primary_order_channel": "Primary order channel",
  "business_details.order_url": "Order URL",
  "business_details.market_name": "Market name",
  "business_details.trading_days": "Trading days",
  "business_details.trading_hours": "Trading hours",
};

function getFieldId(key: string | undefined): string | undefined {
  if (!key) return undefined;
  if (key === "contact_methods") return "business-contact-methods";
  if (FIELD_IDS[key]) return FIELD_IDS[key];
  if (key.startsWith("customer_access") || key.startsWith("category_details.customer_access"))
    return "business-type-group";
  if (key.startsWith("business_details.")) {
    return `business-detail-${key.split(".")[1]}`;
  }
  return undefined;
}

/** Server paths for customer access use the same keys as the form's own checks. */
function normalizeBusinessFieldErrors(errors: Record<string, string>): Record<string, string> {
  const normalized: Record<string, string> = {};
  for (const [key, message] of Object.entries(errors)) {
    // The profile link is made from the name; a taken link gets a new ending on the next submit.
    if (key === "slug") {
      normalized.business_name ??= "This business link is already taken. Submit again.";
      continue;
    }
    const formKey = key.startsWith("service_areas")
      ? "customer_access.serviceAreas"
      : key.replace(/^category_details\.customer_access/, "customer_access");
    normalized[formKey] ??= message;
  }
  return normalized;
}

function getStepForFieldKey(key: string): number {
  return stepForField(key, BUSINESS_FIELD_STEPS);
}

function getStepForServerErrors(errors: Record<string, string>): number {
  return stepForFieldErrors(errors, BUSINESS_FIELD_STEPS, 3);
}

function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 60);
}

/** The profile link, made from the name with a short random ending so it is unique. */
function profileLink(name: string): string {
  const ending = Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) =>
    (n % 36).toString(36)
  ).join("");
  const base =
    generateSlug(name)
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "business";
  return `${base}-${ending}`;
}

export default function CreateBusinessPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <Camera className="h-8 w-8 animate-pulse text-muted-foreground" />
        </div>
      }
    >
      <CreateBusinessContent />
    </Suspense>
  );
}

function CreateBusinessContent() {
  const router = useRouter();
  const { fields: postFields, version: termsVersion } = usePostTransport();
  // Asked while the loaded posting terms offer sharing.
  const askSocialShare = socialShareOffered(termsVersion);
  const searchParams = useSearchParams();
  const { user, profile, isLoading } = useAuth();
  const rawType = searchParams.get("type");
  const initialType =
    rawType && BUSINESS_TYPE_OPTIONS.some((o) => o.value === rawType)
      ? (rawType as BusinessType)
      : "";
  // The post chooser can also preselect what kind of business it is.
  const rawCategory = searchParams.get("category");
  const initialCategory =
    rawCategory && ALL_BUSINESS_CATEGORIES.some((c) => c.value === rawCategory)
      ? (rawCategory as BusinessCategory)
      : "";
  const [step, setStep] = useState(0);
  const [businessType, setBusinessType] = useState<BusinessType | "">(initialType);
  const [businessDetails, setBusinessDetails] = useState<BusinessDetails | null>(
    initialType ? getDefaultBusinessDetails(initialType) : null
  );
  const [businessName, setBusinessName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<BusinessCategory | "">(initialCategory);
  const [subcategory, setSubcategory] = useState("");
  const categoryAnswers = useRef<
    Record<string, { subcategory: string; details: Record<string, unknown> }>
  >({});
  const [categoryDetails, setCategoryDetails] = useState<Record<string, unknown>>(() =>
    initialCategory ? getDefaultCategoryDetails(initialCategory) : {}
  );
  const [province, setProvince] = useState("");
  const [city, setCity] = useState("");
  const [locationTown, setLocationTown] = useState("");
  const [locationAddress, setLocationAddress] = useState("");
  const [storeNumber, setStoreNumber] = useState("");
  const [mapDirections, setMapDirections] = useState("");
  const [website, setWebsite] = useState("");

  const numberEditor = usePostNumbers();
  const restoreNumbers = numberEditor.restore;
  const verifiedPhone = profile?.phone?.trim() || "";
  const contactValues = {
    phone: numberEditor.numbers.phone.trim() || verifiedPhone,
    whatsapp: numberEditor.numbers.whatsapp.trim() || verifiedPhone,
    website,
  };
  const contactMethods = readContactMethods(categoryDetails.contact_methods, contactValues);
  const publicContacts = selectedContacts(contactMethods, contactValues);
  const [hours, setHours] = useState<BusinessHours>(EMPTY_BUSINESS_HOURS);
  const [visit, setVisit] = useState<VisitDetails>({ walkInPolicy: "", visitorFeatures: [] });
  const bookingUrl =
    typeof categoryDetails.booking_url === "string" ? categoryDetails.booking_url : "";
  const mainAction = readMainActionValues(categoryDetails);

  const mainActionArea = category === "tourism_hospitality" ? "tourism" : "business";
  const [socialFacebook, setSocialFacebook] = useState("");
  const [socialInstagram, setSocialInstagram] = useState("");
  const [socialTwitter, setSocialTwitter] = useState("");
  const [socialTiktok, setSocialTiktok] = useState("");
  const [socialYoutube, setSocialYoutube] = useState("");
  const mainActionChannels = {
    contactMethods,
    social: {
      facebook: socialFacebook,
      instagram: socialInstagram,
      twitter: socialTwitter,
      youtube: socialYoutube,
      tiktok: socialTiktok,
    },
    website: publicContacts.website,
    bookingUrl,
  };
  const [servicesInput, setServicesInput] = useState("");
  const [services, setServices] = useState<string[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<string[]>([]);
  const [deliveryOptions, setDeliveryOptions] = useState<string[]>([]);
  const [logoFile, setLogoFile] = useState<File[]>([]);
  const [coverFile, setCoverFile] = useState<File[]>([]);
  const [galleryFiles, setGalleryFiles] = useState<File[]>([]);
  const [mallPhotoFiles, setMallPhotoFiles] = useState<File[]>([]);
  const [promoVideoFile, setPromoVideoFile] = useState<File[]>([]);
  const [videoThumbnailFile, setVideoThumbnailFile] = useState<File[]>([]);
  const [focalPoint, setFocalPoint] = useState<CropPosition>({ x: 0.5, y: 0.5 });
  const [trialDays, setTrialDays] = useState<7 | 30>(7);
  const [termsAccepted, setTermsAccepted] = useState(false);
  // "Share this post on our social media?": never preselected, never saved in
  // the autosaved draft.
  const [socialShare, setSocialShare] = useState<boolean | null>(null);
  const [yearEstablished, setYearEstablished] = useState("");
  const [bbbeeLevel, setBbbeeLevel] = useState("");
  const [languagesSpoken, setLanguagesSpoken] = useState("");
  const [loadSheddingReady, setLoadSheddingReady] = useState(false);
  const [numberOfEmployees, setNumberOfEmployees] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submissionInFlightRef = useRef(false);
  const [submitProgress, setSubmitProgress] = useState<string | null>(null);
  const uploadProgress = useUploadProgress();
  const [uploadStatuses, setUploadStatuses] = useState<Record<string, UploadSlotStatus>>({
    logo: "idle",
    photos: "idle",
    video: "idle",
    saving: "idle",
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [submitSucceeded, setSubmitSucceeded] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const { toast } = useToast();
  const {
    save: saveDraft,
    noteForm,
    restore: restoreDraft,
    mergeDraft,
    discard: discardDraft,
    lastSavedAt,
    setLastSavedAt,
  } = usePostDraftAutosave<BusinessDraftData>("business", user?.id, !isLoading);
  // A draft from an earlier visit waits for "Continue" or "Start fresh"; until
  // then nothing is autosaved over it.
  const [draftOffer, setDraftOffer] = useState<PostDraftOffer | null>(null);
  const locationValue: LocationValue = {
    province,
    city,
    town: locationTown,
    address: locationAddress,
  };
  // One allowance read gives every media limit (finding 221).
  const { maxPhotos, videoAllowed } = usePlanEntitlements("MZANSI_BUSINESS");
  const [layoutTemplate, setLayoutTemplate] = useState<LayoutTemplate | null>(null);

  useEffect(() => {
    void ensureCsrfTokenReady();
  }, []);

  // Stable blob URLs for logo/cover previews — revoked on change
  const logoPreviewUrl = useMemo(
    () => (logoFile.length > 0 ? URL.createObjectURL(logoFile[0]) : null),
    [logoFile]
  );
  const coverPreviewUrl = useMemo(
    () => (coverFile.length > 0 ? URL.createObjectURL(coverFile[0]) : null),
    [coverFile]
  );
  const galleryPreviewUrls = useMemo(
    () => galleryFiles.map((file) => URL.createObjectURL(file)),
    [galleryFiles]
  );
  const mallPhotoPreviewUrls = useMemo(
    () => mallPhotoFiles.map((file) => URL.createObjectURL(file)),
    [mallPhotoFiles]
  );
  const promoVideoPreviewUrl = useMemo(
    () => (promoVideoFile.length > 0 ? URL.createObjectURL(promoVideoFile[0]) : null),
    [promoVideoFile]
  );
  const videoThumbnailPreviewUrl = useMemo(
    () => (videoThumbnailFile.length > 0 ? URL.createObjectURL(videoThumbnailFile[0]) : null),
    [videoThumbnailFile]
  );
  useEffect(
    () => () => {
      if (logoPreviewUrl) URL.revokeObjectURL(logoPreviewUrl);
    },
    [logoPreviewUrl]
  );
  useEffect(
    () => () => {
      if (coverPreviewUrl) URL.revokeObjectURL(coverPreviewUrl);
    },
    [coverPreviewUrl]
  );
  useEffect(
    () => () => {
      galleryPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
    },
    [galleryPreviewUrls]
  );
  useEffect(
    () => () => {
      mallPhotoPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
    },
    [mallPhotoPreviewUrls]
  );
  useEffect(
    () => () => {
      if (promoVideoPreviewUrl) URL.revokeObjectURL(promoVideoPreviewUrl);
    },
    [promoVideoPreviewUrl]
  );
  useEffect(
    () => () => {
      if (videoThumbnailPreviewUrl) URL.revokeObjectURL(videoThumbnailPreviewUrl);
    },
    [videoThumbnailPreviewUrl]
  );

  useEffect(() => {
    if (!profile) return;

    queueMicrotask(() => {
      if (!province && profile.location_province) {
        setProvince(profile.location_province);
      }

      if (!city && profile.location_city && (!province || province === profile.location_province)) {
        setCity(profile.location_city);
      }
    });
  }, [profile, province, city]);

  useEffect(() => {
    if (!user?.id || isLoading || submitSucceeded) return;

    void Promise.resolve(restoreDraft()).then((restored) => {
      if (!restored) return;

      // A late restore never replaces text already typed (only empty fields are filled).
      const keep = (saved: string) => (current: string) => current || saved;
      const apply = () => {
        const restoredData: BusinessDraftData & Partial<BusinessDraftExtras> = mergeDraft(
          restored.data,
          LINKED_DRAFT_FIELDS
        );
        const restoredType = (restoredData.businessType as BusinessType) || "";
        setStep(Math.min(Math.max(restored.step ?? 0, 0), STEPS.length - 1));
        setBusinessType(restoredType);
        if (restoredType) {
          const fallbackDetails = getDefaultBusinessDetails(restoredType);
          const restoredDetails =
            restoredData.businessDetails && typeof restoredData.businessDetails === "object"
              ? (restoredData.businessDetails as unknown as BusinessDetails)
              : fallbackDetails;
          setBusinessDetails(coerceBusinessDetails(restoredType, restoredDetails));
        } else {
          setBusinessDetails(null);
        }

        setBusinessName(keep(restoredData.businessName ?? ""));
        setDescription(keep(restoredData.description ?? ""));
        setCategory((restoredData.category as BusinessCategory | "") ?? "");
        setSubcategory(
          typeof restoredData.subcategory === "string" ? restoredData.subcategory : ""
        );
        setCategoryDetails({
          ...(restoredData.categoryDetails ?? {}),
          customer_access: restoredData.categoryDetails?.customer_access ?? {
            ...(restoredType ? legacyAccess(restoredType) : readCustomerAccess(undefined)),
            venue:
              restoredData.businessDetails?.mall_name ||
              restoredData.businessDetails?.market_name ||
              "",
            serviceAreas: restoredData.serviceAreasInput || "",
          },
        });
        setProvince(restoredData.province ?? "");
        setCity(restoredData.city ?? "");
        setLocationTown(keep(restoredData.locationTown ?? ""));
        setLocationAddress(keep(restoredData.locationAddress ?? ""));
        setStoreNumber(keep(restoredData.storeNumber ?? ""));
        setMapDirections(keep(restoredData.mapDirections ?? ""));
        restoreNumbers(restoredData);
        setWebsite(keep(restoredData.website ?? ""));
        // Older drafts kept each group as text ("08:00 - 17:00").
        setHours(
          restoredData.hours ??
            readBusinessHours({
              Mon_Fri: restoredData.hoursMonFri,
              Sat: restoredData.hoursSat,
              Sun: restoredData.hoursSun,
            })
        );
        setVisit(
          readVisitDetails({
            walk_in_policy: restoredData.visit?.walkInPolicy,
            visitor_features: restoredData.visit?.visitorFeatures,
          })
        );
        setSocialFacebook(keep(restoredData.socialFacebook ?? ""));
        setSocialInstagram(keep(restoredData.socialInstagram ?? ""));
        setSocialTwitter(keep(restoredData.socialTwitter ?? ""));
        setSocialTiktok(keep(restoredData.socialTiktok ?? ""));
        setSocialYoutube(keep(restoredData.socialYoutube ?? ""));
        setServicesInput(keep(restoredData.servicesInput ?? ""));
        setServices(Array.isArray(restoredData.services) ? restoredData.services : []);
        setPaymentMethods(
          Array.isArray(restoredData.paymentMethods) ? restoredData.paymentMethods : []
        );
        setDeliveryOptions(
          Array.isArray(restoredData.deliveryOptions) ? restoredData.deliveryOptions : []
        );
        setLayoutTemplate(
          restoredData.selectedLayout ? (restoredData.selectedLayout as LayoutTemplate) : null
        );
        if (restoredData.yearEstablished) setYearEstablished(keep(restoredData.yearEstablished));
        if (restoredData.bbbeeLevel) setBbbeeLevel(keep(restoredData.bbbeeLevel));
        if (restoredData.languagesSpoken) setLanguagesSpoken(keep(restoredData.languagesSpoken));
        if (restoredData.loadSheddingReady) setLoadSheddingReady(true);
        if (restoredData.numberOfEmployees)
          setNumberOfEmployees(keep(restoredData.numberOfEmployees));
        setLastSavedAt(restored.savedAt ?? null);
      };
      queueMicrotask(() =>
        setDraftOffer({ savedAt: restored.savedAt, title: restored.data.businessName, apply })
      );
    });
  }, [
    user?.id,
    isLoading,
    submitSucceeded,
    restoreDraft,
    mergeDraft,
    setLastSavedAt,
    restoreNumbers,
  ]);

  useEffect(() => {
    const draft: BusinessDraftData & BusinessDraftExtras = {
      businessType,
      businessName,
      slug: "",
      slugManual: false,
      description,
      category,
      subcategory,
      categoryDetails,
      province,
      city,
      locationTown,
      locationAddress,
      storeNumber,
      mapDirections,
      phone: "",
      whatsapp: "",
      postNumbers: numberEditor.numbers,
      website,
      hoursMonFri: "",
      hoursSat: "",
      hoursSun: "",
      hours,
      visit,
      socialFacebook,
      socialInstagram,
      socialTwitter,
      socialTiktok,
      socialYoutube,
      servicesInput,
      services,
      paymentMethods,
      deliveryOptions,
      businessDetails: businessDetails as Record<string, unknown> | null,
      selectedLayout: layoutTemplate || "",
      yearEstablished,
      bbbeeLevel,
      languagesSpoken,
      loadSheddingReady,
      numberOfEmployees,
    };
    noteForm(draft, {
      province: [profile?.location_province],
      city: [profile?.location_city],
    });
    if (!user?.id || isLoading || isSubmitting || submitSucceeded || draftOffer) return;
    // The hook writes after a pause in typing and then shows "Saved".
    saveDraft(step, draft);
  }, [
    user?.id,
    isLoading,
    isSubmitting,
    submitSucceeded,
    draftOffer,
    saveDraft,
    noteForm,
    profile?.location_province,
    profile?.location_city,
    step,
    businessType,
    businessName,
    description,
    category,
    subcategory,
    categoryDetails,
    province,
    city,
    locationTown,
    locationAddress,
    storeNumber,
    numberEditor.numbers,
    mapDirections,
    website,
    hours,
    visit,
    socialFacebook,
    socialInstagram,
    socialTwitter,
    socialTiktok,
    socialYoutube,
    servicesInput,
    services,
    paymentMethods,
    deliveryOptions,
    businessDetails,
    layoutTemplate,
    yearEstablished,
    bbbeeLevel,
    languagesSpoken,
    loadSheddingReady,
    numberOfEmployees,
  ]);

  function clearErrors(...keys: string[]) {
    setFormError(null);
    if (keys.length === 0) {
      setFieldErrors({});
      return;
    }
    setFieldErrors((current) => {
      const next = { ...current };
      for (const key of keys) delete next[key];
      return next;
    });
  }

  function focusFirstError(errors: Record<string, string>, targetStep = step) {
    const businessDetailKeys = Object.keys(errors).filter((key) =>
      key.startsWith("business_details.")
    );
    const orderByStep = [
      [
        "business_type",
        "store_number",
        "service_areas",
        ...businessDetailKeys,
        "business_name",
        "category",
        "description",
      ],
      ["location_province", "location_city", "location_address"],
      [
        "contact_methods",
        ...STEP_CONTACT_FIELDS,
        ...STEP_SOCIAL_FIELDS,
        "category_details.booking_url",
        "category_details.primary_action",
        "category_details.app_store_url",
        "category_details.play_store_url",
        "category_details.order_url",
      ],
      ["gallery_photos", "cover_video", "termsAccepted", "socialShare"],
    ][targetStep];
    const firstKey = orderByStep?.find((key) => errors[key]) ?? Object.keys(errors)[0];
    if (!firstKey) return;
    const targetId = getFieldId(firstKey);
    if (!targetId) return;
    requestAnimationFrame(() => {
      const element = document.getElementById(targetId);
      element?.focus();
      element?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  function addService() {
    const trimmed = servicesInput.trim();
    if (trimmed && !services.includes(trimmed) && services.length < 30) {
      setServices((current) => [...current, trimmed]);
      setServicesInput("");
    }
  }

  function removeService(index: number) {
    setServices((current) => current.filter((_, itemIndex) => itemIndex !== index));
  }

  function togglePaymentMethod(method: string) {
    setPaymentMethods((current) =>
      current.includes(method) ? current.filter((item) => item !== method) : [...current, method]
    );
  }

  function validateStep(targetStep: number) {
    const errors: Record<string, string> = {};
    const businessValidationErrors = validateBusinessForm({
      businessType,
      businessDetails,
      storeNumber: storeNumber.trim(),
      mapDirections: mapDirections.trim(),
      phone: publicContacts.phone.trim(),
      whatsapp: publicContacts.whatsapp.trim(),
      website: publicContacts.website.trim(),
      socialFacebook: socialFacebook.trim(),
      socialInstagram: socialInstagram.trim(),
      socialTwitter: socialTwitter.trim(),
      socialTiktok: socialTiktok.trim(),
      socialYoutube: socialYoutube.trim(),
    });
    if (targetStep === 0) {
      if (!businessName.trim()) errors.business_name = "Enter a business name.";
      else if (businessName.trim().length < 2)
        errors.business_name = "Business name must be at least 2 characters.";
      if (!category) errors.category = "Select a category.";
      if (!description.trim()) errors.description = "Tell customers about your business.";
    }
    if (targetStep === 1) {
      const access = readCustomerAccess(categoryDetails.customer_access);
      const result = customerAccessSchema.safeParse(access);
      if (!result.success)
        for (const issue of result.error.issues)
          errors[`customer_access.${issue.path.join(".")}`] = issue.message;
      if (access.publishAddress && !locationAddress.trim())
        errors.location_address =
          "Enter your visitor address or turn off address visibility. You can add a public pin in the next step.";
      if (access.methods.some((m) => m !== "online")) {
        if (!province) errors.location_province = "Select a province.";
        if (!city) errors.location_city = "Select a city.";
      }
    }
    if (targetStep === 2) {
      const problem = businessHoursProblem(hours);
      if (problem && (businessType !== "market_stall" || categoryDetails.customer_access))
        errors.operating_hours = problem;
      if (!contactMethods.length) errors.contact_methods = "Choose at least one contact method.";
      for (const [method, field] of [
        ["call", "phone"],
        ["whatsapp", "whatsapp"],
        ["website", "website"],
      ] as const) {
        if (contactMethods.includes(method) && !publicContacts[field].trim())
          errors[field] = "Enter the details for this contact method, or deselect it.";
      }
      for (const field of STEP_CONTACT_FIELDS) {
        if (businessValidationErrors[field]) {
          errors[field] = businessValidationErrors[field];
        }
      }
      if (!bookingUrlSchema.safeParse(bookingUrl).success)
        errors["category_details.booking_url"] = "Enter a valid booking link.";
      for (const [field, message] of Object.entries(
        mainActionErrors(mainActionArea, mainAction, mainActionChannels)
      ))
        errors[`category_details.${field}`] = message;

      for (const key of STEP_SOCIAL_FIELDS) {
        if (businessValidationErrors[key]) {
          errors[key] = businessValidationErrors[key];
        }
      }
    }
    if (targetStep === 3) {
      if (galleryFiles.length > maxPhotos) {
        errors.gallery_photos = `You can upload up to ${maxPhotos} profile photos on this plan.`;
      }
      if (promoVideoFile.length > 0 && !videoAllowed) {
        errors.cover_video = "Video is not available on your current plan.";
      }
      if (!termsAccepted) errors.termsAccepted = "Accept the posting terms before submitting.";
      if (askSocialShare && socialShare === null) errors.socialShare = SOCIAL_SHARE_WORDING.error;
    }
    return errors;
  }

  /** Scroll to top and focus the first field of the target step */
  function scrollToStepTop(targetStep: number) {
    const firstFieldByStep = [
      "businessName",
      "business-type-group",
      "business-contact-methods",
      "business-logo",
    ];
    requestAnimationFrame(() => {
      document
        .getElementById("post-form-top")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
      const fieldId = firstFieldByStep[targetStep];
      if (fieldId) {
        const el = document.getElementById(fieldId);
        el?.focus({ preventScroll: true });
      }
    });
  }

  function goNext() {
    // Validate all steps up to and including the current step
    for (let i = 0; i <= step; i++) {
      const errors = validateStep(i);
      if (Object.keys(errors).length > 0) {
        if (i !== step) setStep(i);
        setFieldErrors((current) => ({ ...current, ...errors }));
        const count = Object.keys(errors).length;
        setFormError(
          `Please fix ${count} field${count > 1 ? "s" : ""} on Step ${i + 1} \u2014 ${STEPS[i].label}.`
        );
        focusFirstError(errors, i);
        return;
      }
    }
    clearErrors();
    const next = Math.min(step + 1, STEPS.length - 1);
    setStep(next);
    scrollToStepTop(next);
  }

  function goBack() {
    clearErrors();
    const prev = Math.max(step - 1, 0);
    setStep(prev);
    scrollToStepTop(prev);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submissionInFlightRef.current) return;
    setSessionExpired(false);
    const stepErrors = STEPS.map((_, index) => validateStep(index));
    const firstInvalidStep = stepErrors.findIndex((errors) => Object.keys(errors).length > 0);
    if (firstInvalidStep !== -1) {
      setStep(firstInvalidStep);
      setFieldErrors(stepErrors[firstInvalidStep]);
      const count = Object.keys(stepErrors[firstInvalidStep]).length;
      setFormError(
        `Please fix ${count} field${count > 1 ? "s" : ""} on Step ${firstInvalidStep + 1} \u2014 ${STEPS[firstInvalidStep].label}.`
      );
      focusFirstError(stepErrors[firstInvalidStep], firstInvalidStep);
      return;
    }
    clearErrors();
    submissionInFlightRef.current = true;
    setIsSubmitting(true);
    setSubmitProgress("Checking upload service...");
    uploadProgress.reset();
    setUploadStatuses({
      logo: logoFile.length > 0 ? "uploading" : "skipped",
      photos:
        galleryFiles.length > 0 || coverFile.length > 0 || mallPhotoFiles.length > 0
          ? "uploading"
          : "skipped",
      video: promoVideoFile.length > 0 ? "uploading" : "skipped",
      saving: "idle",
    });
    try {
      const csrfToken = await ensureCsrfTokenReady();
      if (!csrfToken) {
        setFormError("Security check failed. Please refresh the page and try again.");
        return;
      }

      // Best-effort preflight — run it in the background so submit latency
      // stays bounded by the actual media work, not the health-check retry loop.
      void checkUploadServiceReachable().catch(() => undefined);
      setSubmitProgress("Uploading media...");

      const primaryMediaFile = promoVideoFile[0] ?? coverFile[0] ?? null;
      const mediaDimensionsPromise = primaryMediaFile
        ? readMediaDimensions(primaryMediaFile)
        : Promise.resolve(null);

      const [logoUrls, [coverUrls, galleryUrls, mallPhotoUrls], videoUrl] =
        await settleMediaUploads([
          uploadRequiredBusinessMedia({
            files: logoFile,
            area: "business_logo",
            field: "logo_url",
            onProgress: uploadProgress.track("logo", logoFile),
          }).then((urls) => {
            if (logoFile.length > 0) setUploadStatuses((c) => ({ ...c, logo: "done" }));
            return urls;
          }),
          settleMediaUploads([
            uploadRequiredBusinessMedia({
              files: coverFile,
              area: "business_cover",
              field: "cover_photo",
              onProgress: uploadProgress.track("photos:cover", coverFile),
            }),
            uploadRequiredBusinessMedia({
              files: galleryFiles,
              area: "business_gallery",
              field: "gallery_photos",
              onProgress: uploadProgress.track("photos:gallery", galleryFiles),
            }),
            uploadRequiredBusinessMedia({
              files: mallPhotoFiles,
              area: "business_gallery",
              field: "gallery_photos",
              onProgress: uploadProgress.track("photos:mall", mallPhotoFiles),
            }),
          ]).then((urls) => {
            if (coverFile.length || galleryFiles.length || mallPhotoFiles.length) {
              setUploadStatuses((c) => ({ ...c, photos: "done" }));
            }
            return urls;
          }),
          promoVideoFile.length > 0
            ? uploadRequiredBusinessVideo({
                file: promoVideoFile[0],
                area: "business_cover",
                onProgress: uploadProgress.trackVideo("video", promoVideoFile),
              }).then((url) => {
                setUploadStatuses((c) => ({ ...c, video: "done" }));
                return url;
              })
            : Promise.resolve(null),
        ]);
      const finalCoverPhoto = coverUrls[0] || null;
      const finalCoverVideo = videoUrl;
      let finalVideoThumbnail: string | null = null;
      // A frame from the prepared video when none was chosen yet (still preparing).
      // With no cover photo and no gallery photo the frame becomes the cover
      // photo, as on the other post forms: without one the submit stops.
      const thumbnailFiles = finalCoverVideo
        ? await videoCoverForSubmit(
            promoVideoFile[0],
            videoThumbnailFile,
            coverFile.length + galleryFiles.length === 0
          )
        : [];
      if (thumbnailFiles.length > 0) {
        const thumbUrls = await uploadRequiredBusinessMedia({
          files: thumbnailFiles,
          area: "business_cover",
          field: "video_thumbnail",
        });
        finalVideoThumbnail = thumbUrls[0] || null;
      }

      setSubmitProgress("Saving business...");
      setUploadStatuses((c) => ({ ...c, saving: "uploading" }));

      const socialLinks: Record<string, string> = {};
      if (socialFacebook) socialLinks.facebook = socialFacebook;
      if (socialInstagram) socialLinks.instagram = socialInstagram;
      if (socialTwitter) socialLinks.twitter = socialTwitter;
      if (socialTiktok) socialLinks.tiktok = socialTiktok;
      if (socialYoutube) socialLinks.youtube = socialYoutube;
      let operatingHours: Record<string, string | boolean> = {};
      if (businessType === "market_stall" && !categoryDetails.customer_access) {
        const td = (businessDetails as unknown as Record<string, unknown>).trading_days as
          string[] | undefined;
        const th = (businessDetails as unknown as Record<string, unknown>).trading_hours as
          string | undefined;
        if (td && th) {
          const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
          const hasWeekday = td.some((d) => WEEKDAYS.includes(d));
          const hasSat = td.includes("Saturday");
          const hasSun = td.includes("Sunday");
          if (hasWeekday) operatingHours.Mon_Fri = th;
          else operatingHours.Mon_Fri = "Closed";
          operatingHours.Sat = hasSat ? th : "Closed";
          operatingHours.Sun = hasSun ? th : "Closed";
        }
      } else {
        operatingHours = businessHoursPayload(hours);
      }
      const serviceAreas = serviceAreasFromAccess(
        readCustomerAccess(categoryDetails.customer_access)
      );
      const deliveryAvailable = readCustomerAccess(
        categoryDetails.customer_access
      ).methods.includes("delivery");
      const normalizedDeliveryOptions = getNormalizedDeliveryOptions(deliveryAvailable);
      const mediaDimensions = await mediaDimensionsPromise;
      const body = {
        contact_methods: contactMethods,
        business_name: businessName.trim(),
        slug: profileLink(businessName),
        business_type: businessType,
        category,
        subcategory: subcategory || undefined,
        description: description.trim(),
        location_province: province || undefined,
        location_city: city || undefined,
        location_town: locationTown.trim() || undefined,
        location_address: locationAddress.trim() || undefined,
        store_number: businessType === "mall_store" ? storeNumber.trim() || undefined : undefined,
        map_directions: mapDirections.trim() || undefined,
        phone: publicContacts.phone.trim() || undefined,
        whatsapp: publicContacts.whatsapp.trim() || undefined,
        website: publicContacts.website.trim() || undefined,
        logo_url: logoUrls[0] || undefined,
        // A video-only profile (no cover, no gallery): the chosen frame is the cover photo.
        cover_photo:
          finalCoverPhoto ||
          (galleryUrls.length === 0
            ? photosWithVideoCover([], !!finalCoverVideo, finalVideoThumbnail)[0]
            : undefined),
        cover_video: finalCoverVideo || undefined,
        video_thumbnail: finalVideoThumbnail || undefined,
        gallery_photos: galleryUrls.length > 0 ? galleryUrls : undefined,
        services_offered: services.length > 0 ? services : undefined,
        service_areas: serviceAreas,
        business_details: withVisitDetails(null, businessType, visit),
        category_details: {
          ...categoryDetails,
          customer_access: cleanCustomerAccess(readCustomerAccess(categoryDetails.customer_access)),
          ...(mallPhotoUrls.length > 0 ? { venue_photos: mallPhotoUrls } : {}),
        },
        operating_hours: Object.keys(operatingHours).length > 0 ? operatingHours : undefined,
        payment_methods_accepted: paymentMethods.length > 0 ? paymentMethods : undefined,
        delivery_options:
          normalizedDeliveryOptions.length > 0 ? normalizedDeliveryOptions : undefined,
        social_links: Object.keys(socialLinks).length > 0 ? socialLinks : undefined,
        layout_template: layoutTemplate || undefined,
        media_width: mediaDimensions?.width,
        media_height: mediaDimensions?.height,
        focal_x: focalPoint.x,
        focal_y: focalPoint.y,
        year_established: yearEstablished ? Number(yearEstablished) : undefined,
        bbbee_level: bbbeeLevel || undefined,
        languages_spoken: languagesSpoken || undefined,
        load_shedding_ready: loadSheddingReady || undefined,
        number_of_employees: numberOfEmployees || undefined,
        termsAccepted,
        ...(askSocialShare && socialShare !== null
          ? { socialShare: { granted: socialShare, wording_version: SOCIAL_SHARE_WORDING_VERSION } }
          : {}),

        trialDays,
      };
      const res = await fetch("/api/businesses", {
        method: "POST",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          ...body,
          publicPin: Boolean(mapDirections.trim()),
          postNumbers: numberEditor.numbers,
          ...postFields(),
        }),
      });
      // The new post's id, for the Submitted screen's link (read from a copy of the answer).
      if (res.ok) setSubmittedId(await createdPostId(res));
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        if (res.status === 401) {
          setSessionExpired(true);
          setFormError(POST_SESSION_EXPIRED_MESSAGE);
          return;
        }

        // Phone-gate: server returns redirectUrl for phone verification
        if (
          res.status === 403 &&
          payload &&
          typeof payload === "object" &&
          typeof (payload as Record<string, unknown>).redirectUrl === "string"
        ) {
          router.push(resolveServerRedirect((payload as Record<string, unknown>).redirectUrl));
          return;
        }

        // Plan-limit: show a descriptive upgrade message
        if (
          res.status === 403 &&
          payload &&
          typeof payload === "object" &&
          typeof (payload as Record<string, unknown>).reason === "string"
        ) {
          setFormError((payload as Record<string, unknown>).reason as string);
          return;
        }

        if (
          res.status === 422 &&
          payload &&
          typeof payload === "object" &&
          typeof (payload as Record<string, unknown>).error === "string"
        ) {
          const message = ((payload as Record<string, unknown>).error as string).trim();
          const lower = message.toLowerCase();
          if (lower.includes("photo")) {
            const errors = { gallery_photos: message };
            setStep(3);
            setFieldErrors(errors);
            setFormError(`Please fix 1 field on Step 4 — ${STEPS[3].label}.`);
            focusFirstError(errors, 3);
            return;
          }
          if (lower.includes("video")) {
            const errors = { cover_video: message };
            setStep(3);
            setFieldErrors(errors);
            setFormError(`Please fix 1 field on Step 4 — ${STEPS[3].label}.`);
            focusFirstError(errors, 3);
            return;
          }
        }

        const normalized = normalizeCreatePostError(payload, "Failed to create business.");
        const serverFieldErrors = normalizeBusinessFieldErrors(normalized.fieldErrors);
        const targetStep = getStepForServerErrors(serverFieldErrors);
        const count = Object.keys(serverFieldErrors).length;
        if (count > 0) {
          setStep(targetStep);
        }
        setFieldErrors(serverFieldErrors);
        setFormError(
          count > 0
            ? `Please fix ${count} field${count > 1 ? "s" : ""} on Step ${targetStep + 1} - ${STEPS[targetStep].label}.`
            : normalized.formError
        );
        if (count > 0) {
          focusFirstError(serverFieldErrors, targetStep);
        }
        return;
      }
      setUploadStatuses((c) => ({ ...c, saving: "done" }));
      setSubmitSucceeded(true);
      discardDraft();
    } catch (error: unknown) {
      // No cover frame could be taken for a profile with only a video: the poster picks one.
      if (error instanceof VideoCoverMissingError) {
        const fieldErrors = { cover_video: error.message };
        setStep(3);
        setFieldErrors(fieldErrors);
        setFormError(`Please fix 1 field on Step 4 — ${STEPS[3].label}.`);
        focusFirstError(fieldErrors, 3);
        return;
      }
      const uploadFailure = getBusinessMediaUploadErrorState(error);
      if (uploadFailure) {
        setStep(3);
        setFieldErrors(uploadFailure.fieldErrors);
        setFormError(uploadFailure.formError);
        focusFirstError(uploadFailure.fieldErrors, 3);
        return;
      }

      if (
        error instanceof Error &&
        error.message === "Business logo upload failed. Retry the selected image."
      ) {
        const fieldErrors = { logo_url: error.message };
        setStep(3);
        setFieldErrors(fieldErrors);
        setFormError(
          "Selected business media could not be uploaded. Retry the highlighted files and try again."
        );
        focusFirstError(fieldErrors, 3);
        return;
      }

      setFormError(normalizeCreatePostRuntimeError(error, "Something went wrong."));
    } finally {
      submissionInFlightRef.current = false;
      setIsSubmitting(false);
      setSubmitProgress(null);
      setUploadStatuses({ logo: "idle", photos: "idle", video: "idle", saving: "idle" });
    }
  }

  function handleDiscardDraft() {
    discardDraft();
    setDraftOffer(null);
    setStep(0);
    setBusinessType(initialType);
    setBusinessDetails(initialType ? getDefaultBusinessDetails(initialType) : null);
    setBusinessName("");
    setDescription("");
    setCategory(initialCategory);
    setSubcategory("");
    setCategoryDetails(initialCategory ? getDefaultCategoryDetails(initialCategory) : {});
    setProvince(profile?.location_province ?? "");
    setCity(profile?.location_city ?? "");
    setLocationTown("");
    setLocationAddress("");
    setStoreNumber("");
    setMapDirections("");
    restoreNumbers({});
    setWebsite("");
    setHours(EMPTY_BUSINESS_HOURS);
    setVisit({ walkInPolicy: "", visitorFeatures: [] });
    setSocialFacebook("");
    setSocialInstagram("");
    setSocialTwitter("");
    setSocialTiktok("");
    setSocialYoutube("");
    setServicesInput("");
    setServices([]);
    setPaymentMethods([]);
    setDeliveryOptions([]);
    setLogoFile([]);
    setCoverFile([]);
    setGalleryFiles([]);
    setMallPhotoFiles([]);
    setPromoVideoFile([]);
    setVideoThumbnailFile([]);
    setLayoutTemplate(null);
    setYearEstablished("");
    setBbbeeLevel("");
    setLanguagesSpoken("");
    setLoadSheddingReady(false);
    setNumberOfEmployees("");
    setFieldErrors({});
    setFormError(null);
    toast({
      title: "Draft discarded",
      description: "You can start a fresh business profile now.",
      variant: "success",
    });
  }

  function renderReview() {
    const selectedType = BUSINESS_TYPE_OPTIONS.find((option) => option.value === businessType);
    const serviceAreas =
      serviceAreasFromAccess(readCustomerAccess(categoryDetails.customer_access))?.areas ?? [];
    const socialLinks = Object.fromEntries(
      Object.entries({
        facebook: socialFacebook,
        instagram: socialInstagram,
        twitter: socialTwitter,
        tiktok: socialTiktok,
        youtube: socialYoutube,
      }).filter(([, value]) => value.trim().length > 0)
    );
    const previewAccess = readCustomerAccess(categoryDetails.customer_access);
    const deliveryAvailable = previewAccess.methods.includes("delivery");
    const normalizedDeliveryOptions = getNormalizedDeliveryOptions(deliveryAvailable);

    // Mirror the API payload builder: profile extras are stored under
    // category_details.business_profile, so the preview must nest them the
    // same way for the layout's facts tiles to show.
    const previewBusinessProfile: Record<string, unknown> = {};
    if (yearEstablished) previewBusinessProfile.year_established = Number(yearEstablished);
    if (bbbeeLevel) previewBusinessProfile.bbbee_level = bbbeeLevel;
    if (languagesSpoken) previewBusinessProfile.languages_spoken = languagesSpoken;
    if (loadSheddingReady) previewBusinessProfile.load_shedding_ready = true;
    if (numberOfEmployees) previewBusinessProfile.number_of_employees = numberOfEmployees;
    const previewCategoryDetails =
      Object.keys(previewBusinessProfile).length > 0
        ? { ...categoryDetails, business_profile: previewBusinessProfile }
        : categoryDetails;

    const previewBusiness = {
      id: "preview-business",
      owner_id: "preview-seller",
      business_name: businessName || "Your business name",
      description: description || "Your business description will appear here.",
      status: "preview",
      business_type: businessType || selectedType?.value || "standalone_shop",
      category: category || "general_other",
      subcategory: subcategory || null,
      category_details:
        Object.keys(previewCategoryDetails).length > 0 ? previewCategoryDetails : null,
      cover_photo: coverPreviewUrl,
      logo_url: logoPreviewUrl,
      cover_video: promoVideoPreviewUrl,
      video_thumbnail: videoThumbnailPreviewUrl,
      gallery_photos: galleryPreviewUrls,
      social_links: Object.keys(socialLinks).length > 0 ? socialLinks : null,
      operating_hours: businessHoursPayload(hours),
      services_offered: services,
      payment_methods_accepted: paymentMethods,
      delivery_options: normalizedDeliveryOptions,
      service_areas: serviceAreas.length > 0 ? { areas: serviceAreas } : null,
      location_city: city || null,
      location_province: province || null,
      location_town: locationTown || null,
      location_address: previewAccess.publishAddress ? locationAddress || null : null,
      phone: publicContacts.phone || null,
      whatsapp: publicContacts.whatsapp || null,
      website: publicContacts.website || null,
      store_number:
        businessType === "mall_store" &&
        previewAccess.publishAddress &&
        previewAccess.methods.includes("visit")
          ? storeNumber || null
          : null,
      map_directions: mapDirections.trim() || null,
      business_details: withVisitDetails(null, businessType || "standalone_shop", visit) ?? null,
      layout_template: layoutTemplate,
    };

    return (
      <section
        aria-labelledby="business-preview-heading"
        className="rounded-2xl border border-dashed border-border bg-muted/30 p-2 sm:p-4"
      >
        <h3
          id="business-preview-heading"
          className="mb-3 flex items-center gap-2 text-base font-semibold text-foreground"
        >
          <Building2 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Profile preview
        </h3>
        <ProfilePreview>
          <BusinessLayoutRouter
            business={previewBusiness as BusinessDetailRecord}
            trustLevel={null}
            ownerProfile={{ display_name: "You" }}
            promotions={[]}
            showPromotions={false}
            showPublicActions={false}
            layoutMode="review"
          />
        </ProfilePreview>
      </section>
    );
  }

  function renderPreviewAside() {
    return (
      <div className="surface-card space-y-3 p-4">
        <div>
          <p className="text-sm font-semibold text-foreground">Card preview</p>
          <p className="text-xs text-muted-foreground">Updates as you type.</p>
        </div>
        <div className="pointer-events-none mx-auto max-w-[280px]" inert>
          <BusinessCard
            id="preview-business"
            businessName={businessName || "Your business name"}
            businessType={businessType || "standalone_shop"}
            description={description || undefined}
            coverPhoto={coverPreviewUrl}
            coverVideo={promoVideoPreviewUrl}
            videoThumbnail={videoThumbnailPreviewUrl}
            logoUrl={logoPreviewUrl}
            galleryPhotos={galleryPreviewUrls}
            province={province || "Province"}
            city={city || "City"}
            category={(category || undefined) as BusinessCategory | undefined}
            subcategory={subcategory || null}
          />
        </div>
      </div>
    );
  }

  // The area is needed whenever customers are served anywhere but online
  // (the same rule as the step check); only then is it not optional.
  const locationRequired = readCustomerAccess(categoryDetails.customer_access).methods.some(
    (m) => m !== "online"
  );

  if (submitSucceeded) {
    return (
      <div className="flex min-h-screen flex-col bg-muted/30">
        <Header isAuthenticated />
        <main id="main-content" className="flex-1">
          <div className="container-page py-6">
            <PostSubmittedScreen
              postTitle={businessName.trim() || "Your business"}
              area="MZANSI_BUSINESS"
              postId={submittedId}
            />
          </div>
        </main>
        <Footer showPostBand={false} />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-muted/30">
      <Header isAuthenticated />
      <main id="main-content" className="flex-1">
        <div className="container-page py-6">
          <PlanGate area="MZANSI_BUSINESS" title="Add your business" onTrialSelected={setTrialDays}>
            <form noValidate onSubmit={handleSubmit}>
              <PostFormScaffold
                fullPreview={step === 3 ? renderReview() : null}
                title="Add your business"
                description="Required fields are marked."
                breadcrumbs={[
                  { label: "Dashboard", href: "/dashboard" },
                  { label: "Create a post", href: "/post/create" },
                  { label: "Mzansi Business" },
                ]}
                badgeLabel="Mzansi Business"
                area="business"
                waitingForDraft={draftOffer !== null}
                notice={
                  draftOffer ? (
                    <PostDraftResumePrompt
                      offer={draftOffer}
                      onContinue={() => {
                        draftOffer.apply();
                        setDraftOffer(null);
                      }}
                      onStartFresh={() => {
                        discardDraft();
                        setDraftOffer(null);
                      }}
                    />
                  ) : undefined
                }
                aside={renderPreviewAside()}
                steps={STEPS}
                onStepChange={setStep}
                onFieldError={(key) => focusFirstError({ [key]: fieldErrors[key] })}
                currentStep={step}
                error={formError}
                fieldErrors={fieldErrors}
                fieldLabels={BUSINESS_FIELD_LABELS}
                errorStepLabel={
                  formError ? `Step ${step + 1} \u2014 ${STEPS[step].label}` : undefined
                }
                stepHasErrors={STEPS.map((_, i) =>
                  // Only flag steps after a validation attempt has surfaced
                  // errors — never show red on a pristine form.
                  Object.keys(fieldErrors).some((key) => getStepForFieldKey(key) === i)
                )}
                errorAction={sessionExpired && formError ? <PostSignInAction /> : undefined}
                onRetry={
                  formError && !isSubmitting && !sessionExpired
                    ? () => handleSubmit(new Event("submit") as unknown as React.FormEvent)
                    : undefined
                }
                footer={
                  <>
                    {user?.id && !isSubmitting && (
                      <PostDraftStatus lastSavedAt={lastSavedAt} onDiscard={handleDiscardDraft} />
                    )}

                    <UploadProgressPanel
                      visible={isSubmitting}
                      progress={uploadProgress.values}
                      slots={[
                        {
                          key: "logo",
                          label: "Uploading logo...",
                          doneLabel: "Logo uploaded",
                          status: logoFile.length > 0 ? uploadStatuses.logo : "skipped",
                        },
                        {
                          key: "photos",
                          label: "Uploading photos...",
                          doneLabel: "Photos uploaded",
                          status:
                            galleryFiles.length > 0 ||
                            coverFile.length > 0 ||
                            mallPhotoFiles.length > 0
                              ? uploadStatuses.photos
                              : "skipped",
                        },
                        {
                          key: "video",
                          label: "Preparing and verifying video...",
                          doneLabel: "Video verified",
                          status: promoVideoFile.length > 0 ? uploadStatuses.video : "skipped",
                        },
                        {
                          key: "saving",
                          label: "Saving business...",
                          doneLabel: "Business saved",
                          status: uploadStatuses.saving,
                        },
                      ]}
                    />

                    <PostFormFooter
                      currentStep={step}
                      totalSteps={STEPS.length}
                      onBack={goBack}
                      onNext={goNext}
                      submitDisabled={isSubmitting}
                      isSubmitting={isSubmitting}
                      submittingLabel={submitProgress || "Submitting..."}
                    />
                  </>
                }
              >
                {step === 0 && (
                  <div className="space-y-6">
                    <PostFormSection title="Name and category">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <Label htmlFor="businessName">Business name *</Label>
                          <span className="text-xs text-muted-foreground">
                            {businessName.length}/100
                          </span>
                        </div>
                        <Input
                          id="businessName"
                          value={businessName}
                          onChange={(event) => {
                            setBusinessName(event.target.value);
                            clearErrors("business_name");
                          }}
                          placeholder="e.g. Nomsa's Fashion Boutique"
                          maxLength={100}
                          aria-invalid={!!fieldErrors.business_name}
                          className={cn(fieldErrors.business_name && "border-destructive")}
                        />
                        {fieldErrors.business_name && (
                          <p className="inline-form-error">{fieldErrors.business_name}</p>
                        )}
                      </div>

                      <div className="space-y-2">
                        <BusinessCategoryPicker
                          value={category}
                          onChange={(value) => {
                            categoryAnswers.current[category] = {
                              subcategory,
                              details: categoryDetails,
                            };
                            setCategory(value);
                            setSubcategory(categoryAnswers.current[value]?.subcategory ?? "");
                            setCategoryDetails((current) => ({
                              ...(categoryAnswers.current[value]?.details ??
                                getDefaultCategoryDetails(value)),
                              customer_access: current.customer_access,
                              contact_methods: current.contact_methods,
                              ...(current.booking_url !== undefined
                                ? { booking_url: current.booking_url }
                                : {}),
                              ...keepMainActionDetails(current),
                            }));
                            clearErrors("category");
                          }}
                        />
                        {fieldErrors.category && (
                          <p className="inline-form-error">{fieldErrors.category}</p>
                        )}
                      </div>

                      {/* Subcategory dropdown */}
                      {category &&
                        (() => {
                          const catDef = ALL_BUSINESS_CATEGORIES.find((c) => c.value === category);
                          if (!catDef || catDef.subcategories.length === 0) return null;
                          return (
                            <div className="space-y-2">
                              <Label htmlFor="subcategory">
                                Specific business activity (Optional)
                              </Label>
                              <PostSelect
                                id="subcategory"
                                aria-label="Specific business activity"
                                className={cn(SELECT_CLASS)}
                                value={subcategory}
                                onChange={(event) => setSubcategory(event.target.value)}
                              >
                                <option value="">Select a speciality (optional)</option>
                                {catDef.subcategories.map((sub) => (
                                  <option key={sub.value} value={sub.value}>
                                    {sub.label}
                                  </option>
                                ))}
                              </PostSelect>
                            </div>
                          );
                        })()}

                      {/* Category-specific extra fields */}
                      {category &&
                        (() => {
                          const fields = getCategoryDetailFields(category as BusinessCategory);
                          if (fields.length === 0) return null;
                          return (
                            <div className="space-y-3 rounded-2xl border border-border bg-muted/30 p-4">
                              <p className="text-sm font-semibold">
                                Extra details for{" "}
                                {BUSINESS_CATEGORIES.find((c) => c.value === category)?.label ??
                                  BUSINESS_CATEGORY_LABELS[
                                    category as keyof typeof BUSINESS_CATEGORY_LABELS
                                  ] ??
                                  category}
                              </p>
                              {fields.map((field) => {
                                const val = categoryDetails[field.name];
                                if (field.kind === "checkbox") {
                                  return (
                                    <label
                                      key={field.name}
                                      className="flex items-center gap-2 text-sm"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={!!val}
                                        onChange={(e) =>
                                          setCategoryDetails((prev) => ({
                                            ...prev,
                                            [field.name]: e.target.checked,
                                          }))
                                        }
                                        className="rounded accent-brand-green-600"
                                      />
                                      {field.label}
                                    </label>
                                  );
                                }
                                if (field.kind === "number") {
                                  return (
                                    <div key={field.name} className="space-y-1">
                                      <Label htmlFor={`cat-${field.name}`}>{field.label}</Label>
                                      <Input
                                        id={`cat-${field.name}`}
                                        type="number"
                                        min={field.min}
                                        step={field.step}
                                        value={val != null ? String(val) : ""}
                                        onChange={(e) =>
                                          setCategoryDetails((prev) => ({
                                            ...prev,
                                            [field.name]: e.target.value
                                              ? Number(e.target.value)
                                              : undefined,
                                          }))
                                        }
                                        placeholder={field.placeholder}
                                      />
                                      {field.description && (
                                        <p className="text-xs text-muted-foreground">
                                          {field.description}
                                        </p>
                                      )}
                                    </div>
                                  );
                                }
                                if (field.kind === "list") {
                                  const listVal = Array.isArray(val) ? (val as string[]) : [];
                                  return (
                                    <div key={field.name} className="space-y-1">
                                      <Label htmlFor={`cat-${field.name}`}>{field.label}</Label>
                                      <CommaListInput
                                        id={`cat-${field.name}`}
                                        value={listVal}
                                        onChange={(items) =>
                                          setCategoryDetails((prev) => ({
                                            ...prev,
                                            [field.name]: items,
                                          }))
                                        }
                                        placeholder={field.placeholder}
                                      />
                                      {field.description && (
                                        <p className="text-xs text-muted-foreground">
                                          {field.description}
                                        </p>
                                      )}
                                    </div>
                                  );
                                }
                                if (field.kind === "select" && field.options) {
                                  return (
                                    <div key={field.name} className="space-y-1">
                                      <Label htmlFor={`cat-${field.name}`}>{field.label}</Label>
                                      <PostSelect
                                        id={`cat-${field.name}`}
                                        className={SELECT_CLASS}
                                        aria-label={field.label}
                                        value={typeof val === "string" ? val : ""}
                                        onChange={(e) =>
                                          setCategoryDetails((prev) => ({
                                            ...prev,
                                            [field.name]: e.target.value || undefined,
                                          }))
                                        }
                                      >
                                        <option value="">
                                          {field.placeholder ?? "Select\u2026"}
                                        </option>
                                        {field.options.map((opt) => (
                                          <option key={opt.value} value={opt.value}>
                                            {opt.label}
                                          </option>
                                        ))}
                                      </PostSelect>
                                      {field.description && (
                                        <p className="text-xs text-muted-foreground">
                                          {field.description}
                                        </p>
                                      )}
                                    </div>
                                  );
                                }
                                return (
                                  <div key={field.name} className="space-y-1">
                                    <Label htmlFor={`cat-${field.name}`}>{field.label}</Label>
                                    <Input
                                      id={`cat-${field.name}`}
                                      value={typeof val === "string" ? val : ""}
                                      onChange={(e) =>
                                        setCategoryDetails((prev) => ({
                                          ...prev,
                                          [field.name]: e.target.value,
                                        }))
                                      }
                                      placeholder={field.placeholder}
                                    />
                                    {field.description && (
                                      <p className="text-xs text-muted-foreground">
                                        {field.description}
                                      </p>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })()}
                    </PostFormSection>

                    <PostFormSection title="What you offer">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <Label htmlFor="description">About your business *</Label>
                          <span className="text-xs text-muted-foreground">
                            {description.length}/3000
                          </span>
                        </div>
                        <Textarea
                          id="description"
                          value={description}
                          onChange={(event) => {
                            setDescription(event.target.value);
                            clearErrors("description");
                          }}
                          placeholder="Describe what you offer, who you help, and what makes your business reliable."
                          rows={5}
                          maxLength={3000}
                          aria-invalid={!!fieldErrors.description}
                          className={cn(fieldErrors.description && "border-destructive")}
                        />
                        {fieldErrors.description && (
                          <p className="inline-form-error">{fieldErrors.description}</p>
                        )}
                      </div>

                      {/* Services Offered (moved from Step 2 optional extras) */}
                      <div className="space-y-3">
                        <Label htmlFor="business-service-input" className="flex items-center gap-2">
                          <Wrench className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                          Products and services (Optional)
                        </Label>
                        {/* Category-based quick-add suggestions */}
                        {category &&
                          (() => {
                            const catDef = ALL_BUSINESS_CATEGORIES.find(
                              (c) => c.value === category
                            );
                            const suggestions = catDef?.serviceSuggestions ?? [];
                            const unselected = suggestions.filter((s) => !services.includes(s));
                            if (unselected.length === 0) return null;
                            return (
                              <div className="space-y-1.5">
                                <p className="text-xs font-medium text-muted-foreground">
                                  Tap to add
                                </p>
                                <div className="flex flex-wrap gap-1.5">
                                  {unselected.map((sug) => (
                                    <button
                                      key={sug}
                                      type="button"
                                      disabled={services.length >= 30}
                                      onClick={() =>
                                        setServices((prev) =>
                                          prev.length < 30 && !prev.includes(sug)
                                            ? [...prev, sug]
                                            : prev
                                        )
                                      }
                                      className="inline-flex min-h-9 items-center rounded-full border border-dashed border-brand-blue-400/60 px-3 text-xs font-medium text-brand-blue-700 transition-colors hover:bg-brand-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-brand-blue-300 dark:hover:bg-brand-blue-950/40"
                                    >
                                      + {sug}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            );
                          })()}
                        <div className="flex gap-2">
                          <Input
                            id="business-service-input"
                            value={servicesInput}
                            onChange={(event) => setServicesInput(event.target.value)}
                            placeholder="Type a service and press Add"
                            maxLength={200}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                addService();
                              }
                            }}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-11 shrink-0 gap-1.5 px-3.5"
                            onClick={addService}
                            aria-label="Add service"
                          >
                            <Plus className="h-4 w-4" aria-hidden="true" />
                            Add
                          </Button>
                        </div>
                        {services.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {services.map((service, index) => (
                              <button
                                key={service}
                                type="button"
                                onClick={() => removeService(index)}
                                aria-label={`Remove ${service}`}
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-muted px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                {service}
                                <X
                                  className="h-3.5 w-3.5 text-muted-foreground"
                                  aria-hidden="true"
                                />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </PostFormSection>

                    {/* SA market fields */}
                    <PostFormSection title="Additional business information" optional>
                      <BusinessProfileExtrasFields
                        values={{
                          yearEstablished,
                          numberOfEmployees,
                          bbbeeLevel,
                          languagesSpoken,
                          loadSheddingReady,
                        }}
                        onChange={(patch) => {
                          if (patch.yearEstablished !== undefined)
                            setYearEstablished(patch.yearEstablished);
                          if (patch.numberOfEmployees !== undefined)
                            setNumberOfEmployees(patch.numberOfEmployees);
                          if (patch.bbbeeLevel !== undefined) setBbbeeLevel(patch.bbbeeLevel);
                          if (patch.languagesSpoken !== undefined)
                            setLanguagesSpoken(patch.languagesSpoken);
                          if (patch.loadSheddingReady !== undefined)
                            setLoadSheddingReady(patch.loadSheddingReady);
                        }}
                      />
                    </PostFormSection>
                  </div>
                )}

                {step === 1 && (
                  <div className="space-y-6">
                    <PostFormSection title="Customer visits and service area">
                      <CustomerAccessFields
                        storeNumber={storeNumber}
                        onStoreNumberChange={setStoreNumber}
                        value={readCustomerAccess(categoryDetails.customer_access)}
                        onChange={(access) => {
                          setCategoryDetails((current) => ({
                            ...current,
                            customer_access: access,
                          }));
                          setBusinessType(primaryBusinessType(access));
                        }}
                      />
                      {Object.entries(fieldErrors)
                        .filter(([key]) => key.startsWith("customer_access"))
                        .map(([key, message]) => (
                          <p key={key} className="inline-form-error">
                            {message}
                          </p>
                        ))}
                    </PostFormSection>
                    <PostFormSection
                      title="Where to find you"
                      optional={!locationRequired}
                      description={
                        locationRequired ? undefined : "Add an area to show up in local searches."
                      }
                    >
                      <LocationSelector
                        areaRequired={locationRequired}
                        addressRequired={
                          readCustomerAccess(categoryDetails.customer_access).publishAddress
                        }
                        value={locationValue}
                        onChange={(v) => {
                          setProvince(v.province);
                          setCity(v.city);
                          setLocationTown(v.town ?? "");
                          setLocationAddress(v.address ?? "");
                          clearErrors("location_province", "location_city");
                        }}
                        showTown
                        showAddress={readCustomerAccess(
                          categoryDetails.customer_access
                        ).methods.includes("visit")}
                        errors={{
                          province: fieldErrors.location_province,
                          city: fieldErrors.location_city,
                          address: fieldErrors.location_address,
                        }}
                      />
                    </PostFormSection>
                  </div>
                )}
                {step === 2 && (
                  <div className="space-y-6">
                    <BusinessContactFields
                      methods={contactMethods}
                      editor={numberEditor}
                      verifiedPhone={verifiedPhone}
                      errors={fieldErrors}
                      onMethods={(methods) => {
                        setCategoryDetails((current) => ({ ...current, contact_methods: methods }));
                        clearErrors("contact_methods", "phone", "whatsapp");
                      }}
                    />

                    <PostFormSection title="Opening hours">
                      {businessType === "market_stall" && !categoryDetails.customer_access ? (
                        <p className="rounded-xl bg-muted/50 px-3 py-2.5 text-sm text-muted-foreground">
                          We use the trading days and hours from the previous step.
                        </p>
                      ) : (
                        <>
                          <BusinessHoursFields
                            value={hours}
                            onChange={(next) => {
                              setHours(next);
                              clearErrors("operating_hours");
                            }}
                          />
                          {fieldErrors.operating_hours && (
                            <p className="inline-form-error">{fieldErrors.operating_hours}</p>
                          )}
                        </>
                      )}
                    </PostFormSection>

                    <OnlinePresenceFields
                      values={{
                        website,
                        mapDirections,
                        socialFacebook,
                        socialInstagram,
                        socialTwitter,
                        socialTiktok,
                        socialYoutube,
                      }}
                      onChange={(field, value) => {
                        ({
                          website: setWebsite,
                          mapDirections: setMapDirections,
                          socialFacebook: setSocialFacebook,
                          socialInstagram: setSocialInstagram,
                          socialTwitter: setSocialTwitter,
                          socialTiktok: setSocialTiktok,
                          socialYoutube: setSocialYoutube,
                        })[field](value);
                        if (field === "mapDirections")
                          clearErrors("map_directions", "location_address");
                        else clearErrors(field);
                      }}
                      errors={fieldErrors}
                    />

                    <PostFormSection title="Booking and visitors" optional>
                      <BusinessVisitFields
                        bookingUrl={bookingUrl}
                        onBookingUrlChange={(value) => {
                          setCategoryDetails((current) => ({ ...current, booking_url: value }));
                          clearErrors("category_details.booking_url");
                        }}
                        bookingUrlError={fieldErrors["category_details.booking_url"]}
                        visit={visit}
                        onVisitChange={setVisit}
                      />
                    </PostFormSection>

                    <PostFormSection title="Main button and app" optional>
                      <MainActionFields
                        value={mainAction}
                        onChange={(next) => {
                          setCategoryDetails((current) => writeMainActionValues(current, next));
                          clearErrors(
                            "category_details.primary_action",
                            "category_details.app_store_url",
                            "category_details.play_store_url",
                            "category_details.order_url"
                          );
                        }}
                        area={mainActionArea}
                        category={category}
                        channels={mainActionChannels}
                        errors={{
                          primary_action: fieldErrors["category_details.primary_action"],
                          app_store_url: fieldErrors["category_details.app_store_url"],
                          play_store_url: fieldErrors["category_details.play_store_url"],
                          order_url: fieldErrors["category_details.order_url"],
                        }}
                      />
                    </PostFormSection>

                    <PostFormSection title="Payment methods accepted" icon={CreditCard} optional>
                      <div className="flex flex-wrap gap-2">
                        {PAYMENT_METHOD_OPTIONS.map((option) => (
                          <label
                            key={option.value}
                            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-input bg-card px-3 text-sm"
                          >
                            <input
                              type="checkbox"
                              checked={paymentMethods.includes(option.value)}
                              onChange={() => togglePaymentMethod(option.value)}
                              className="h-4 w-4 rounded accent-brand-green-600"
                            />
                            {option.label}
                          </label>
                        ))}
                      </div>
                    </PostFormSection>
                  </div>
                )}

                {step === 3 && (
                  <div className="space-y-6">
                    <PostFormSection
                      title="Photos and video"
                      description="Your first photo is the cover. For video only, choose a cover frame below."
                    >
                      <MediaLimitsLine />
                      <div id="business-gallery" className="space-y-2 rounded-lg">
                        <MediaUpload
                          id="business-gallery-input"
                          label={`Profile photos (up to ${maxPhotos})`}
                          description="Products, premises, team or finished work."
                          error={fieldErrors.gallery_photos}
                          maxFiles={maxPhotos}
                          files={galleryFiles}
                          onChange={(files) => {
                            setGalleryFiles(files);
                            clearErrors("gallery_photos");
                          }}
                          accept="image/*"
                        />

                        <PhotoOrderList files={galleryFiles} onReorder={setGalleryFiles} />
                      </div>

                      {businessType === "mall_store" && (
                        <div className="space-y-2 rounded-lg">
                          <MediaUpload
                            id="business-mall-photos-input"
                            label="Mall photos (optional, up to 10)"
                            description="Entrance or landmarks that help people find you."
                            maxFiles={10}
                            files={mallPhotoFiles}
                            onChange={setMallPhotoFiles}
                            accept="image/*"
                          />
                        </div>
                      )}

                      <div id="business-cover-video" className="space-y-2 rounded-lg">
                        <MediaUpload
                          id="business-cover-video-input"
                          label={`Video (optional)${!videoAllowed ? " — Upgrade to unlock" : ""}`}
                          description={`One short intro clip — upright phone clips work best. ${VIDEO_SOUND_OFF_TIP}`}
                          error={fieldErrors.cover_video}
                          maxFiles={1}
                          files={promoVideoFile}
                          onChange={(files) => {
                            setPromoVideoFile(files);
                            prewarmVideosForFastUpload(files, { delayMs: 1200 });
                            // The thumbnail belongs to this video.
                            if (files[0] !== promoVideoFile[0]) setVideoThumbnailFile([]);
                            clearErrors("cover_video", "video_thumbnail");
                          }}
                          accept="video/*"
                          previewShape="wide"
                          disabled={!videoAllowed}
                        />
                        {!videoAllowed ? (
                          <p className="text-xs">
                            <Link
                              href="/billing"
                              className="font-semibold text-brand-blue-700 underline underline-offset-2 dark:text-brand-blue-300"
                            >
                              Upgrade your plan
                            </Link>{" "}
                            <span className="text-muted-foreground">to add a video.</span>
                          </p>
                        ) : null}
                      </div>

                      {promoVideoFile.length > 0 && (
                        <div
                          id="business-video-thumbnail"
                          tabIndex={-1}
                          className="space-y-3 rounded-lg"
                        >
                          <VideoFrameSelector
                            file={promoVideoFile[0]}
                            prepareVideo={prepareVideoForCover}
                            autoSelect={videoThumbnailFile.length === 0}
                            onFrameSelect={(frame) => {
                              setVideoThumbnailFile(frame ? [frame] : []);
                              clearErrors("video_thumbnail");
                              prewarmVideosForFastUpload(promoVideoFile);
                            }}
                          />
                          <details className="group">
                            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-muted-foreground hover:text-foreground">
                              Or upload your own thumbnail
                            </summary>
                            <div className="mt-2">
                              <MediaUpload
                                id="business-video-thumbnail-input"
                                label="Custom thumbnail"
                                description="Optional poster image shown before the video starts."
                                error={fieldErrors.video_thumbnail}
                                maxFiles={1}
                                files={videoThumbnailFile}
                                onChange={(files) => {
                                  setVideoThumbnailFile(files);
                                  clearErrors("video_thumbnail");
                                }}
                                accept="image/*"
                              />
                            </div>
                          </details>
                        </div>
                      )}
                    </PostFormSection>

                    <PostFormSection title="Logo and banner" optional>
                      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                        <div id="business-logo" tabIndex={-1} className="space-y-2 rounded-lg">
                          <MediaUpload
                            id="business-logo-input"
                            label="Business logo (optional)"
                            description="Square icon shown beside your name."
                            error={fieldErrors.logo_url}
                            maxFiles={1}
                            files={logoFile}
                            onChange={(files) => {
                              setLogoFile(files);
                              clearErrors("logo_url");
                            }}
                            accept="image/*"
                            recommendedAspect="Recommended: square image, at least 96 x 96."
                          />
                        </div>
                        <div
                          id="business-cover-photo"
                          tabIndex={-1}
                          className="space-y-2 rounded-lg"
                        >
                          <MediaUpload
                            id="business-cover-photo-input"
                            label="Profile banner (optional)"
                            description="Wide banner shown at the top of your business profile."
                            error={fieldErrors.cover_photo}
                            maxFiles={1}
                            files={coverFile}
                            onChange={(files) => {
                              setCoverFile(files);
                              clearErrors("cover_photo");
                            }}
                            accept="image/*"
                            recommendedAspect="Recommended: wide landscape image around 4:1."
                            previewShape="wide"
                          />
                        </div>
                        {/* Crop preview for cover photo */}
                        {coverFile.length > 0 && (
                          <div className="space-y-2">
                            <MediaCropPreview
                              file={coverFile[0]}
                              aspectRatio={4 / 1}
                              value={focalPoint}
                              onChange={setFocalPoint}
                            />
                          </div>
                        )}
                      </div>

                      {/* Visual placement preview */}
                      <div className="space-y-2 rounded-2xl border border-dashed border-border bg-muted/30 p-2 sm:p-4">
                        <p className="text-xs font-medium text-muted-foreground">
                          How they appear together
                        </p>
                        <div className="relative overflow-hidden rounded-xl border border-border bg-muted">
                          {/* Cover preview */}
                          <div className="flex aspect-[4/1] items-center justify-center bg-gradient-to-r from-brand-blue-200/70 to-brand-blue-50 dark:from-brand-blue-900/60 dark:to-brand-blue-950/40">
                            {coverPreviewUrl ? (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img
                                src={coverPreviewUrl}
                                alt="Cover preview"
                                className="w-full h-full bg-muted object-contain"
                                width={600}
                                height={150}
                              />
                            ) : (
                              <span className="text-xs text-muted-foreground">Banner</span>
                            )}
                          </div>
                          {/* Logo overlay */}
                          <div className="absolute bottom-2 left-4 h-12 w-12 overflow-hidden rounded-xl border border-border bg-card p-1 shadow-md">
                            {logoPreviewUrl ? (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img
                                src={logoPreviewUrl}
                                alt="Logo preview"
                                className="w-full h-full object-contain rounded-md"
                                width={48}
                                height={48}
                              />
                            ) : (
                              <div className="w-full h-full rounded-md bg-muted flex items-center justify-center">
                                <Store
                                  className="h-5 w-5 text-muted-foreground"
                                  aria-hidden="true"
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </PostFormSection>

                    <PostFormSection title="Final check">
                      <PostingTermsConsent
                        id="business-terms-checkbox"
                        checked={termsAccepted}
                        onCheckedChange={(checked) => {
                          setTermsAccepted(checked);
                          clearErrors("termsAccepted");
                        }}
                        error={fieldErrors.termsAccepted}
                        subject="business post"
                        accent="blue"
                      />
                      {askSocialShare && (
                        <SocialShareQuestion
                          id="business-social-share"
                          value={socialShare}
                          onChange={(granted) => {
                            setSocialShare(granted);
                            clearErrors("socialShare");
                          }}
                          error={fieldErrors.socialShare}
                          accent="blue"
                        />
                      )}
                    </PostFormSection>
                  </div>
                )}
              </PostFormScaffold>
            </form>
          </PlanGate>
        </div>
      </main>
      <Footer showPostBand={false} />
    </div>
  );
}
