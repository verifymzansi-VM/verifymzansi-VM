"use client";
import { tourismProfile } from "@/lib/forms/tourism-profile";
import { BusinessCard } from "@/components/listings/business-card";
import { ProfilePreview, EditColumns } from "@/components/post/profile-preview";
import { usePostNumbers } from "@/components/post/contact-switches";
import {
  BusinessContactFields,
  readContactMethods,
  selectedContacts,
} from "@/components/post/business-contact-fields";
import { PostSelect } from "@/components/post/post-select";
import { TourismCategoryOptions } from "@/components/shared/tourism-category-options";
import { BusinessHoursFields } from "@/components/post/business-hours-fields";
import { BusinessVisitFields } from "@/components/post/business-visit-fields";
import { MediaLimitsLine } from "@/components/post/media-limits-line";
import { useAuth } from "@/hooks/use-auth";

import { photosWithVideoCover, VIDEO_COVER_NEEDED } from "@/lib/forms/video-cover-photo";
import { settleMediaUploads } from "@/app/post/_lib/settle-media-uploads";

import { useState, useEffect, useMemo, useRef } from "react";
import { useRouter, useParams } from "next/navigation";
import { usePostTransport } from "@/hooks/use-post-transport";
import Link from "next/link";
import { Loader2, CreditCard, Truck, Wrench, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PostLabel as Label } from "@/components/post/post-label";
import { Textarea } from "@/components/ui/textarea";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { PageHeader } from "@/components/layout/page-header";
import { PackageRulesNote } from "@/components/posting/package-rules-note";
import { editLimitReachedMessage } from "@/lib/posting/package-rules";
import { MediaUpload } from "@/components/ui/media-upload";
import { OnlinePresenceFields } from "@/components/post/online-presence-fields";
import {
  BusinessProfileExtrasFields,
  EMPTY_BUSINESS_PROFILE_EXTRAS,
  businessProfileExtrasPayload,
  readBusinessProfileExtras,
  type BusinessProfileExtras,
} from "@/components/post/business-profile-extras-fields";
import {
  UploadProgressPanel,
  useUploadProgress,
  type UploadSlotStatus,
} from "@/components/ui/upload-progress-panel";
import { FocalPointPicker, type FocalPoint } from "@/components/ui/focal-point-picker";
import { normalizeMediaUrl, normalizeVideoUrl } from "@/lib/utils/media-url";
import { useToast } from "@/hooks/use-toast";
import { UseRegisteredOffice } from "@/components/business-verification/use-registered-office";
import { LocationSelector } from "@/components/ui/location-selector";
import {
  ALL_BUSINESS_CATEGORIES,
  BUSINESS_CATEGORIES,
  BUSINESS_TYPE_OPTIONS,
  TOURISM_SUBCATEGORIES,
  TOURISM_SUBCATEGORY_FIELD_GROUPS,
} from "@/lib/constants/categories";
import {
  tourismRates,
  tourismFieldVisible,
  getCategoryDetailFields,
  TOURISM_PRICE_MAX_RAND,
  getDefaultCategoryDetails,
} from "@/lib/forms/business-category-details";
import { usePlanEntitlements } from "@/components/billing/plan-gate";
import { normalizeCreatePostRuntimeError } from "@/app/post/_lib/create-post-errors";
import {
  getBusinessMediaUploadErrorState,
  uploadRequiredBusinessMedia,
  uploadRequiredBusinessVideo,
} from "@/app/post/_lib/business-media-upload";
import { CustomerAccessFields } from "@/components/post/customer-access-fields";
import { BusinessCategoryPicker } from "@/components/post/business-category-picker";
import { CommaListInput } from "@/components/post/comma-list-input";
import { TickBoxList } from "@/components/post/tick-box-list";
import { tourismChoices } from "@/lib/forms/tourism-choices";
import { PostingTermsConsent } from "@/components/post/posting-terms-consent";
import {
  legacyAccessFromRecord,
  readCustomerAccess,
  customerAccessSchema,
  primaryBusinessType,
  cleanCustomerAccess,
  serviceAreasFromAccess,
} from "@/lib/forms/customer-access";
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
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import {
  coerceBusinessDetails,
  getNormalizedDeliveryOptions,
  getDefaultBusinessDetails,
  hasBusinessDeliveryAvailable,
  sanitizeBusinessDetailsForSubmission,
} from "@/lib/forms/business-type-details";
import type { BusinessDetails } from "@/types/business-details";
import type { BusinessDetailRecord } from "@/components/business/business-detail-content";
import { BusinessLayoutRouter } from "@/components/business/layouts/business-layout-router";
import type { LayoutTemplate } from "@/lib/business/layout-templates";
import {
  BUSINESS_CATEGORY_LABELS,
  type BusinessType,
  type BusinessCategory,
  type MarketplaceArea,
} from "@/types/enums";
import { readMediaDimensions } from "@/lib/utils/media-metadata";
import { prewarmVideosForFastUpload } from "@/app/post/_lib/video-fast-upload";
import { VIDEO_SOUND_OFF_TIP } from "@/lib/media/video-length";
import { heldVideoStatus, isHeldVideoUrl, savedVideoUrl } from "../../_lib/held-video";
import { HELD_VIDEO_MESSAGES, type HeldVideoState } from "@/lib/media/video-copies";

/** Fields only older posts hold: no longer asked on create (TGCSA replaces the
 * star rating, the "From" price replaces the price band). */
const OLDER_POST_ONLY_FIELDS = new Set(["star_rating", "price_range"]);

/** Why a typed "From" price (rand) cannot be saved, or null when it can. */
function priceFromProblem(text: string | null): string | null {
  const typed = text?.trim() ?? "";
  if (!typed) return null;
  const rand = Number(typed.replace(",", "."));
  if (!Number.isFinite(rand) || rand <= 0) return "Enter a price above R0, or leave it blank.";
  if (!/^\d+([.,]\d{1,2})?$/.test(typed)) return "Price can have at most 2 decimal places.";
  if (rand > TOURISM_PRICE_MAX_RAND) return "Enter a price up to R1 000 000.";
  return null;
}

/** The typed "From" price in cents; undefined when left blank. */
function priceFromCents(text: string): number | undefined {
  const rand = Number(text.trim().replace(",", "."));
  return text.trim() && Number.isFinite(rand) && rand > 0 ? Math.round(rand * 100) : undefined;
}

const selectClass =
  "flex h-11 w-full rounded-md border border-input bg-muted px-3 py-2 text-base ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 transition-shadow sm:h-10 sm:text-sm text-foreground";

export default function EditBusinessPage() {
  const router = useRouter();
  const {
    fields: postFields,
    captureRevision: capturePostRevision,
    needsTerms,
    acceptTerms,
  } = usePostTransport();
  // Only while the member has not accepted the current posting terms.
  const [termsAccepted, setTermsAccepted] = useState(false);
  const params = useParams<{ id: string }>();
  const businessId = params.id;
  const { toast } = useToast();
  const { profile, isLoading: profileLoading } = useAuth();

  const [isLoading, setIsLoading] = useState(true);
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
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Business type
  const [businessType, setBusinessType] = useState<BusinessType>("standalone_shop");
  const [businessDetails, setBusinessDetails] = useState<BusinessDetails>(
    getDefaultBusinessDetails("standalone_shop")
  );

  // Basic Info
  const [businessName, setBusinessName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [subcategory, setSubcategory] = useState("");
  const [categoryDetails, setCategoryDetails] = useState<Record<string, unknown>>({});
  // The tourism "From" price as typed, in rand (null until the owner edits it):
  // kept as text so decimals survive typing, turned into cents only on save.
  const [priceFromText, setPriceFromText] = useState<string | null>(null);
  // Businesses saved before customer access existed keep their type-specific details.
  const hadStoredAccess = useRef(false);
  const categoryAnswers = useRef<
    Record<string, { subcategory: string; details: Record<string, unknown> }>
  >({});

  // Location
  const [province, setProvince] = useState("");
  const [city, setCity] = useState("");
  const [locationTown, setLocationTown] = useState("");
  const [locationAddress, setLocationAddress] = useState("");
  const [storeNumber, setStoreNumber] = useState("");
  const [profileExtras, setProfileExtras] = useState<BusinessProfileExtras>(
    EMPTY_BUSINESS_PROFILE_EXTRAS
  );
  const [mapDirections, setMapDirections] = useState("");

  // Contact & Social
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

  const [socialFacebook, setSocialFacebook] = useState("");
  const [socialInstagram, setSocialInstagram] = useState("");
  const [socialTwitter, setSocialTwitter] = useState("");
  const [socialTiktok, setSocialTiktok] = useState("");
  const [socialYoutube, setSocialYoutube] = useState("");

  // Opening hours, booking and visitors
  const [hours, setHours] = useState<BusinessHours>(EMPTY_BUSINESS_HOURS);
  const [visit, setVisit] = useState<VisitDetails>({ walkInPolicy: "", visitorFeatures: [] });
  const bookingUrl =
    typeof categoryDetails.booking_url === "string" ? categoryDetails.booking_url : "";
  const mainAction = readMainActionValues(categoryDetails);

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
  const mainActionArea = category === "tourism_hospitality" ? "tourism" : "business";

  // Services & Additional
  const [servicesInput, setServicesInput] = useState("");
  const [services, setServices] = useState<string[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<string[]>([]);
  const [deliveryOptions, setDeliveryOptions] = useState<string[]>([]);
  const [layoutTemplate, setLayoutTemplate] = useState<LayoutTemplate | null>(null);
  const [listingArea, setListingArea] = useState<MarketplaceArea>("MZANSI_BUSINESS");
  // Tourism posts get the create form's questions: A = stays, C = tours and experiences.
  const tourismGroup =
    listingArea === "PROMOTIONS_EVENTS"
      ? (TOURISM_SUBCATEGORY_FIELD_GROUPS[subcategory] ?? "")
      : "";
  const showWeeklyHours = tourismGroup !== "A" && tourismGroup !== "E";
  const rates = tourismRates(tourismGroup, subcategory);
  const activeRate =
    rates.find((rate) => rate.value === categoryDetails.price_unit)?.value ?? rates[0]?.value;
  const amount =
    priceFromText === null ? categoryDetails.price_from_cents : priceFromCents(priceFromText);
  const liveDetails: Record<string, unknown> = {
    ...Object.fromEntries(
      Object.entries(categoryDetails).filter(([field]) => tourismFieldVisible(tourismGroup, field))
    ),
    ...(priceFromText === null ? {} : { price_from_cents: amount }),
    ...(tourismGroup ? { subcategory, price_unit: amount ? activeRate : undefined } : {}),
  };
  const [joinMethods, setJoinMethods] = useState<string[]>([]);
  const meetingPoint =
    typeof categoryDetails.meeting_point === "string" ? categoryDetails.meeting_point : "";

  // Media — existing URLs
  const [existingLogo, setExistingLogo] = useState("");
  const [existingCoverPhoto, setExistingCoverPhoto] = useState("");
  const [existingCoverVideo, setExistingCoverVideo] = useState("");
  const [existingVideoThumbnail, setExistingVideoThumbnail] = useState("");
  const [videoStatus, setVideoStatus] = useState<HeldVideoState | null>(null);
  const [existingGalleryPhotos, setExistingGalleryPhotos] = useState<string[]>([]);
  const [existingMallPhotos, setExistingMallPhotos] = useState<string[]>([]);

  // Media — new files
  const [newLogoFile, setNewLogoFile] = useState<File[]>([]);
  const [newCoverFile, setNewCoverFile] = useState<File[]>([]);
  const [newGalleryFiles, setNewGalleryFiles] = useState<File[]>([]);
  const [newMallPhotoFiles, setNewMallPhotoFiles] = useState<File[]>([]);
  const [newPromoVideoFile, setNewPromoVideoFile] = useState<File[]>([]);
  const [newVideoThumbnailFile, setNewVideoThumbnailFile] = useState<File[]>([]);
  const [removeVideo, setRemoveVideo] = useState(false);
  const [focalPoint, setFocalPoint] = useState<FocalPoint>({ x: 0.5, y: 0.5 });

  // One allowance read gives every media limit (finding 221).
  const { maxPhotos, videoAllowed } = usePlanEntitlements(listingArea);
  const previewLogoUrl = useMemo(
    () => (newLogoFile.length > 0 ? URL.createObjectURL(newLogoFile[0]) : null),
    [newLogoFile]
  );
  const previewCoverPhotoUrl = useMemo(
    () => (newCoverFile.length > 0 ? URL.createObjectURL(newCoverFile[0]) : null),
    [newCoverFile]
  );
  const previewGalleryUrls = useMemo(
    () => newGalleryFiles.map((file) => URL.createObjectURL(file)),
    [newGalleryFiles]
  );
  const previewMallPhotoUrls = useMemo(
    () => newMallPhotoFiles.map((file) => URL.createObjectURL(file)),
    [newMallPhotoFiles]
  );
  const previewPromoVideoUrl = useMemo(
    () => (newPromoVideoFile.length > 0 ? URL.createObjectURL(newPromoVideoFile[0]) : null),
    [newPromoVideoFile]
  );
  const previewVideoThumbnailUrl = useMemo(
    () => (newVideoThumbnailFile.length > 0 ? URL.createObjectURL(newVideoThumbnailFile[0]) : null),
    [newVideoThumbnailFile]
  );

  // Load existing data
  useEffect(() => {
    async function load() {
      try {
        const res = await fetch(`/api/businesses/${businessId}?owner=1`);
        if (!res.ok) {
          setError("Business not found");
          return;
        }
        const data = await res.json();
        const b = data.business;
        capturePostRevision(b);

        setListingArea(b.area === "PROMOTIONS_EVENTS" ? "PROMOTIONS_EVENTS" : "MZANSI_BUSINESS");
        hadStoredAccess.current =
          Boolean(b.category_details?.customer_access) ||
          !b.business_details ||
          (b.business_type === "standalone_shop" && !b.business_details.street_address);
        setBusinessType(b.business_type || "standalone_shop");
        setBusinessName(b.business_name || "");
        setSlug(b.slug || "");
        setDescription(b.description || "");
        setCategory(b.category || "");
        setSubcategory(b.subcategory || "");
        setCategoryDetails({
          ...(b.category_details ?? {}),
          // Older posts without a stored choice used whichever numbers they had.
          contact_methods:
            b.category_details?.contact_methods ??
            [b.phone && "call", b.whatsapp && "whatsapp", !b.phone && !b.whatsapp && "form"].filter(
              Boolean
            ),
          customer_access:
            b.category_details?.customer_access ??
            legacyAccessFromRecord({
              businessType: b.business_type || "standalone_shop",
              venue: b.business_details?.mall_name || b.business_details?.market_name || "",
              serviceAreas: b.service_areas?.areas ?? [],
              deliveryRegions:
                b.business_details?.type === "online_only"
                  ? (b.business_details.delivery_regions ?? [])
                  : [],
              deliveryAvailable: hasBusinessDeliveryAvailable(
                b.delivery_options,
                b.business_details
              ),
              nationwide:
                Array.isArray(b.delivery_options) && b.delivery_options.includes("nationwide"),
              city: b.location_city || "",
              hasAddress: Boolean(b.location_address),
            }),
        });
        // How visitors join a tour, read back from what the create form saved.
        const savedAccess = readCustomerAccess(b.category_details?.customer_access);
        const savedMeetingPoint = Boolean(b.category_details?.meeting_point);
        setJoinMethods([
          ...(savedMeetingPoint ? ["meeting_point"] : []),
          ...(savedAccess.methods.includes("travel") ? ["pickup"] : []),
          ...(savedAccess.methods.includes("visit") && !savedMeetingPoint ? ["venue"] : []),
        ]);
        setProvince(b.location_province || "");
        setCity(b.location_city || "");
        setLocationTown(b.location_town || "");
        setLocationAddress(b.location_address || "");
        setStoreNumber(b.store_number || "");
        setProfileExtras(readBusinessProfileExtras(b.category_details));
        // Never turn a legacy private address into a public pin on an unrelated edit.
        const hiddenAddress =
          b.business_type === "home_business" ||
          (b.category_details?.customer_access && !savedAccess.publishAddress);
        setMapDirections(!hiddenAddress || b.publicPin ? b.map_directions || "" : "");
        restoreNumbers(b);
        setWebsite(b.website || "");
        setVisit(readVisitDetails(b.business_details));
        setBusinessDetails(
          coerceBusinessDetails(b.business_type || "standalone_shop", b.business_details)
        );
        setExistingLogo(b.logo_url || "");
        setExistingCoverPhoto(b.cover_photo || "");
        setExistingCoverVideo(b.cover_video || "");
        setExistingVideoThumbnail(b.video_thumbnail || "");
        setVideoStatus(heldVideoStatus(b.video_status));
        setExistingGalleryPhotos(
          (b.gallery_photos || []).filter((url: string) => url !== b.cover_photo)
        );
        setExistingMallPhotos(
          b.category_details?.venue_photos ??
            (b.business_details?.type === "mall_store"
              ? (b.business_details.mall_photos ?? [])
              : [])
        );
        setServices(b.services_offered || []);
        setPaymentMethods(b.payment_methods_accepted || []);
        setDeliveryOptions(
          getNormalizedDeliveryOptions(
            hasBusinessDeliveryAvailable(b.delivery_options, b.business_details)
          )
        );

        setHours(readBusinessHours(b.operating_hours));

        // Social links
        const social = b.social_links || {};
        setSocialFacebook(social.facebook || "");
        setSocialInstagram(social.instagram || "");
        setSocialTwitter(social.twitter || "");
        setSocialTiktok(social.tiktok || "");
        setSocialYoutube(social.youtube || "");

        // Layout template
        setLayoutTemplate(b.layout_template || null);
        setFocalPoint({
          x: typeof b.focal_x === "number" ? (b.focal_x as number) : 0.5,
          y: typeof b.focal_y === "number" ? (b.focal_y as number) : 0.5,
        });
      } catch {
        setError("Failed to load business");
      } finally {
        setIsLoading(false);
      }
    }

    void load();
  }, [businessId, capturePostRevision, restoreNumbers]);

  useEffect(
    () => () => {
      if (previewLogoUrl) URL.revokeObjectURL(previewLogoUrl);
    },
    [previewLogoUrl]
  );

  useEffect(
    () => () => {
      if (previewCoverPhotoUrl) URL.revokeObjectURL(previewCoverPhotoUrl);
    },
    [previewCoverPhotoUrl]
  );

  useEffect(
    () => () => {
      previewGalleryUrls.forEach((url) => URL.revokeObjectURL(url));
    },
    [previewGalleryUrls]
  );
  useEffect(
    () => () => {
      previewMallPhotoUrls.forEach((url) => URL.revokeObjectURL(url));
    },
    [previewMallPhotoUrls]
  );

  useEffect(
    () => () => {
      if (previewPromoVideoUrl) URL.revokeObjectURL(previewPromoVideoUrl);
    },
    [previewPromoVideoUrl]
  );

  useEffect(
    () => () => {
      if (previewVideoThumbnailUrl) URL.revokeObjectURL(previewVideoThumbnailUrl);
    },
    [previewVideoThumbnailUrl]
  );

  /** A tour's join choices: the meeting point and visitor access follow them. */
  function changeJoinMethods(next: string[]) {
    setJoinMethods(next);
    clearErrors("joinMethods", "meetingPoint", "customer_access.serviceAreas", "location_address");
    setCategoryDetails((current) => {
      const { meeting_point: savedPoint, ...rest } = current;
      const access = readCustomerAccess(current.customer_access);
      const methods: typeof access.methods = [];
      if (next.includes("venue") || next.includes("meeting_point")) methods.push("visit");
      if (next.includes("pickup")) methods.push("travel");
      return {
        ...rest,
        ...(next.includes("meeting_point") ? { meeting_point: savedPoint ?? "" } : {}),
        customer_access: {
          ...access,
          publishAddress: methods.includes("visit") && access.publishAddress,
          methods: methods.length ? methods : ["online"],
          ...(methods.includes("visit") ? { premises: "standalone_shop" } : {}),
        },
      };
    });
  }

  function clearErrors(...keys: string[]) {
    setError(null);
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

  function addService() {
    const trimmed = servicesInput.trim();
    if (trimmed && !services.includes(trimmed) && services.length < 30) {
      setServices((prev) => [...prev, trimmed]);
      setServicesInput("");
    }
  }

  function removeService(index: number) {
    setServices((prev) => prev.filter((_, i) => i !== index));
  }

  function togglePaymentMethod(method: string) {
    setPaymentMethods((prev) =>
      prev.includes(method) ? prev.filter((m) => m !== method) : [...prev, method]
    );
  }

  function setDeliveryAvailable(deliveryAvailable: boolean) {
    setDeliveryOptions(getNormalizedDeliveryOptions(deliveryAvailable));
  }

  async function handleSubmit() {
    if (submissionInFlightRef.current) return;
    submissionInFlightRef.current = true;
    setIsSubmitting(true);
    setSubmitProgress("Uploading media...");
    uploadProgress.reset();
    setUploadStatuses({
      logo: newLogoFile.length > 0 ? "uploading" : "skipped",
      photos:
        newCoverFile.length > 0 || newGalleryFiles.length > 0 || newMallPhotoFiles.length > 0
          ? "uploading"
          : "skipped",
      video: newPromoVideoFile.length > 0 ? "uploading" : "skipped",
      saving: "idle",
    });
    setError(null);
    clearErrors();

    try {
      const validationErrors = validateBusinessForm({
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
      const hoursError = showWeeklyHours && businessHoursProblem(hours);
      if (hoursError && (businessType !== "market_stall" || categoryDetails.customer_access))
        validationErrors.operating_hours = hoursError;
      const priceProblem = priceFromProblem(priceFromText);
      if (priceProblem) validationErrors["category_details.price_from_cents"] = priceProblem;
      if (!bookingUrlSchema.safeParse(bookingUrl).success)
        validationErrors["category_details.booking_url"] = "Enter a valid booking link.";
      for (const [field, message] of Object.entries(
        mainActionErrors(mainActionArea, mainAction, mainActionChannels)
      ))
        validationErrors[`category_details.${field}`] = message;

      if (categoryDetails.customer_access) {
        for (const key of Object.keys(validationErrors))
          if (key.startsWith("business_details.") || key === "store_number")
            delete validationErrors[key];
        const result = customerAccessSchema.safeParse(categoryDetails.customer_access);
        if (!result.success)
          for (const issue of result.error.issues)
            validationErrors[`customer_access.${issue.path.join(".")}`] = issue.message;
        if (!contactMethods.length)
          validationErrors.contact_methods = "Choose at least one contact method.";
        for (const [method, field] of [
          ["call", "phone"],
          ["whatsapp", "whatsapp"],
          ["website", "website"],
        ] as const) {
          if (contactMethods.includes(method) && !publicContacts[field].trim())
            validationErrors[field] = "Enter the details for this contact method, or deselect it.";
        }
        const access = readCustomerAccess(categoryDetails.customer_access);
        if (access.methods.some((method) => method !== "online")) {
          if (!province) validationErrors.location_province = "Select a province.";
          if (!city) validationErrors.location_city = "Select a city or town.";
        }
        if (access.publishAddress && !locationAddress.trim())
          validationErrors.location_address =
            "Enter your visitor address or turn off address visibility. The location pin is separate.";
        if (!description.trim())
          validationErrors.description = "Tell customers about your business.";
      }
      if (tourismGroup === "C") {
        if (joinMethods.length === 0)
          validationErrors.joinMethods = "Choose at least one way visitors join you.";
        if (joinMethods.includes("meeting_point") && !meetingPoint.trim())
          validationErrors.meetingPoint =
            "Describe where visitors meet you, or deselect the meeting point option.";
        if (joinMethods.includes("venue") && !locationAddress.trim() && !mapDirections.trim())
          validationErrors.location_address =
            "Add a venue pin or address, or deselect the venue option.";
      }
      if (existingGalleryPhotos.length + newGalleryFiles.length > maxPhotos) {
        validationErrors.gallery_photos = `You can upload up to ${maxPhotos} profile photos on this plan.`;
      }
      if (newPromoVideoFile.length > 0 && !videoAllowed) {
        validationErrors.cover_video = "Video is not available on your current plan.";
      }
      // With only a video, its cover image becomes the cover photo (as on the
      // other post forms), so a profile with no photo needs one.
      const keepsVideo = newPromoVideoFile.length > 0 || (!!existingCoverVideo && !removeVideo);
      const hasPhoto =
        !!existingCoverPhoto ||
        newCoverFile.length > 0 ||
        existingGalleryPhotos.length + newGalleryFiles.length > 0;
      const hasVideoCover =
        newVideoThumbnailFile.length > 0 || (!!existingVideoThumbnail && !removeVideo);
      if (keepsVideo && !hasPhoto && !hasVideoCover)
        validationErrors.video_thumbnail = VIDEO_COVER_NEEDED;
      if (needsTerms && !termsAccepted)
        validationErrors.termsAccepted = "Accept the posting terms before submitting.";
      if (Object.keys(validationErrors).length > 0) {
        setFieldErrors(validationErrors);
        setError(Object.values(validationErrors)[0]);
        setIsSubmitting(false);
        setSubmitProgress(null);
        return;
      }

      // The terms first: if accepting fails, nothing has been uploaded.
      if (needsTerms) await acceptTerms();

      // Upload all new media in parallel
      const [logoUrls, [coverUrls, galleryUrls, mallPhotoUrls], videoUrl, thumbUrls] =
        await settleMediaUploads([
          uploadRequiredBusinessMedia({
            files: newLogoFile,
            area: "business_logo",
            field: "logo_url",
            onProgress: uploadProgress.track("logo", newLogoFile),
          }).then((urls) => {
            if (newLogoFile.length > 0) setUploadStatuses((c) => ({ ...c, logo: "done" }));
            return urls;
          }),
          settleMediaUploads([
            uploadRequiredBusinessMedia({
              files: newCoverFile,
              area: "business_cover",
              field: "cover_photo",
              onProgress: uploadProgress.track("photos:cover", newCoverFile),
            }),
            uploadRequiredBusinessMedia({
              files: newGalleryFiles,
              area: "business_gallery",
              field: "gallery_photos",
              onProgress: uploadProgress.track("photos:gallery", newGalleryFiles),
            }),
            uploadRequiredBusinessMedia({
              files: newMallPhotoFiles,
              area: "business_gallery",
              field: "gallery_photos",
              onProgress: uploadProgress.track("photos:mall", newMallPhotoFiles),
            }),
          ]).then((urls) => {
            if (newCoverFile.length || newGalleryFiles.length || newMallPhotoFiles.length) {
              setUploadStatuses((c) => ({ ...c, photos: "done" }));
            }
            return urls;
          }),
          newPromoVideoFile.length > 0
            ? uploadRequiredBusinessVideo({
                file: newPromoVideoFile[0],
                area: "business_cover",
                onProgress: uploadProgress.trackVideo("video", newPromoVideoFile),
              }).then((url) => {
                setUploadStatuses((c) => ({ ...c, video: "done" }));
                return url;
              })
            : Promise.resolve(null),
          uploadRequiredBusinessMedia({
            files: newVideoThumbnailFile,
            area: "business_cover",
            field: "video_thumbnail",
          }),
        ]);

      let finalLogoUrl = existingLogo;
      if (logoUrls[0]) finalLogoUrl = logoUrls[0];

      let finalCoverPhoto = existingCoverPhoto;
      if (coverUrls[0]) finalCoverPhoto = coverUrls[0];

      let finalCoverVideo = savedVideoUrl(existingCoverVideo);
      let finalVideoThumbnail = existingVideoThumbnail;
      if (videoUrl) {
        finalCoverVideo = videoUrl;
      } else if (removeVideo) {
        finalCoverVideo = "";
        finalVideoThumbnail = "";
      }

      if (thumbUrls[0] && finalCoverVideo) {
        finalVideoThumbnail = thumbUrls[0];
      }

      // Saved photos the owner kept stay first; new uploads are appended.
      const finalGalleryPhotos = [...existingGalleryPhotos, ...galleryUrls];
      const finalMallPhotos = [...existingMallPhotos, ...mallPhotoUrls];

      setSubmitProgress("Saving business...");
      setUploadStatuses((c) => ({ ...c, saving: "uploading" }));

      // Build social links
      const socialLinks: Record<string, string> = {};
      if (socialFacebook.trim()) socialLinks.facebook = socialFacebook.trim();
      if (socialInstagram.trim()) socialLinks.instagram = socialInstagram.trim();
      if (socialTwitter.trim()) socialLinks.twitter = socialTwitter.trim();
      if (socialTiktok.trim()) socialLinks.tiktok = socialTiktok.trim();
      if (socialYoutube.trim()) socialLinks.youtube = socialYoutube.trim();

      // Build operating hours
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
      } else if (showWeeklyHours) {
        // Stays give check-in and check-out times instead of weekly hours.
        operatingHours = businessHoursPayload(hours);
      }

      // Build service areas
      const serviceAreas = serviceAreasFromAccess(
        readCustomerAccess(categoryDetails.customer_access)
      );
      const normalizedBusinessDetails = coerceBusinessDetails(businessType, businessDetails);
      const deliveryAvailable = deliveryOptions.length > 0;
      const finalBusinessDetails =
        normalizedBusinessDetails.type === "mall_store"
          ? { ...normalizedBusinessDetails, mall_photos: finalMallPhotos }
          : sanitizeBusinessDetailsForSubmission(normalizedBusinessDetails, deliveryAvailable);
      const normalizedDeliveryOptions = getNormalizedDeliveryOptions(deliveryAvailable);
      const primaryMediaFile = newPromoVideoFile[0] ?? newCoverFile[0] ?? null;
      const mediaDimensions = primaryMediaFile ? await readMediaDimensions(primaryMediaFile) : null;

      // The API rebuilds business_profile from the extras fields below.
      const { business_profile: _staleProfile, ...categoryDetailsWithoutProfile } = liveDetails;
      const body = {
        contact_methods: contactMethods,
        business_name: businessName.trim(),
        slug: slug.trim() || `business-${businessId}`,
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
        logo_url: finalLogoUrl || undefined,
        // A video-only profile (no cover, no gallery): the chosen frame is the cover photo.
        cover_photo:
          finalCoverPhoto ||
          (finalGalleryPhotos.length === 0
            ? photosWithVideoCover([], !!finalCoverVideo, finalVideoThumbnail)[0]
            : undefined),
        cover_video: finalCoverVideo || undefined,
        video_thumbnail: finalVideoThumbnail || undefined,
        gallery_photos: finalGalleryPhotos.length > 0 ? finalGalleryPhotos : [],
        services_offered: services,
        service_areas: serviceAreas,
        business_details: withVisitDetails(
          hadStoredAccess.current
            ? null
            : (finalBusinessDetails as unknown as Record<string, unknown>),
          businessType,
          visit
        ),
        ...businessProfileExtrasPayload(profileExtras),
        category_details: categoryDetails.customer_access
          ? {
              ...categoryDetailsWithoutProfile,
              customer_access: cleanCustomerAccess(
                readCustomerAccess(categoryDetails.customer_access)
              ),
              venue_photos: finalMallPhotos,
            }
          : categoryDetailsWithoutProfile,
        operating_hours: operatingHours,
        payment_methods_accepted: paymentMethods,
        delivery_options: normalizedDeliveryOptions,
        social_links: Object.keys(socialLinks).length > 0 ? socialLinks : undefined,
        layout_template: layoutTemplate || undefined,
        media_width: mediaDimensions?.width,
        media_height: mediaDimensions?.height,
        focal_x: focalPoint.x,
        focal_y: focalPoint.y,
      };

      const res = await fetch(`/api/businesses/${businessId}`, {
        method: "PATCH",
        headers: withCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          ...body,
          publicPin: Boolean(mapDirections.trim()),
          postNumbers: numberEditor.numbers,
          ...postFields(true),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        if (data?.details && typeof data.details === "object") {
          setFieldErrors(data.details as Record<string, string>);
        } else if (Array.isArray(data?.issues)) {
          const parsedErrors: Record<string, string> = {};
          for (const issue of data.issues as Array<{ path?: unknown[]; message?: string }>) {
            const key = Array.isArray(issue?.path) ? issue.path.join(".") : "";
            if (key && typeof issue?.message === "string" && !parsedErrors[key]) {
              parsedErrors[key] = issue.message;
            }
          }
          setFieldErrors(parsedErrors);
        } else {
          setFieldErrors({});
        }
        if (data?.code === "edit_limit_reached") {
          setError(editLimitReachedMessage("business"));
        } else {
          setError(data.error || "Failed to update business");
        }
        return;
      }

      toast({
        title: data?.pendingReview === true ? "Edit submitted for review" : "Business updated!",
        variant: "success",
      });
      setUploadStatuses((c) => ({ ...c, saving: "done" }));
      router.push(
        `/dashboard/listings?area=${listingArea}&updated=${listingArea === "PROMOTIONS_EVENTS" ? "tourism" : "business"}${data?.pendingReview === true ? (data.editId === null ? "&review=pending&tab=pending" : "&review=pending") : ""}`
      );
    } catch (error: unknown) {
      const uploadFailure = getBusinessMediaUploadErrorState(error);
      if (uploadFailure) {
        setFieldErrors((current) => ({ ...current, ...uploadFailure.fieldErrors }));
        setError(uploadFailure.formError);
        return;
      }

      setError(normalizeCreatePostRuntimeError(error, "Something went wrong. Please try again."));
    } finally {
      submissionInFlightRef.current = false;
      setIsSubmitting(false);
      setSubmitProgress(null);
      setUploadStatuses({ logo: "idle", photos: "idle", video: "idle", saving: "idle" });
    }
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen flex-col">
        <Header isAuthenticated />
        <main
          id="main-content"
          aria-busy="true"
          className="flex flex-1 flex-col items-center justify-center gap-3"
        >
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">Loading your business…</p>
        </main>
        <Footer showPostBand={false} />
      </div>
    );
  }

  const socialLinks = Object.fromEntries(
    Object.entries({
      facebook: socialFacebook,
      instagram: socialInstagram,
      twitter: socialTwitter,
      tiktok: socialTiktok,
      youtube: socialYoutube,
    }).filter(([, value]) => value.trim().length > 0)
  );
  const previewGalleryPhotos = [...existingGalleryPhotos, ...previewGalleryUrls];
  const previewMallPhotos = [...existingMallPhotos, ...previewMallPhotoUrls];
  const previewCoverVideo =
    previewPromoVideoUrl ?? (removeVideo ? null : existingCoverVideo || null);
  const previewVideoThumbnail = removeVideo
    ? null
    : (previewVideoThumbnailUrl ?? existingVideoThumbnail ?? null);
  const previewBusinessDetails = coerceBusinessDetails(businessType, businessDetails);
  const previewMallDetails =
    previewBusinessDetails.type === "mall_store"
      ? { ...previewBusinessDetails, mall_photos: previewMallPhotos }
      : previewBusinessDetails;
  const previewAccess = categoryDetails.customer_access
    ? readCustomerAccess(categoryDetails.customer_access)
    : null;
  const previewDetails =
    withVisitDetails(
      categoryDetails.customer_access
        ? null
        : (previewMallDetails as unknown as Record<string, unknown>),
      businessType,
      visit
    ) ?? null;

  return (
    <div className="flex min-h-screen flex-col">
      <Header isAuthenticated />

      <main id="main-content" className="flex-1">
        <div className="container-page py-6">
          <div className="mx-auto max-w-6xl space-y-5">
            <EditColumns
              card={
                <BusinessCard
                  id="preview-business"
                  businessName={businessName || "Your business name"}
                  businessType={businessType || "standalone_shop"}
                  category={(category || undefined) as BusinessCategory | undefined}
                  subcategory={subcategory || null}
                  coverPhoto={previewCoverPhotoUrl ?? existingCoverPhoto}
                  coverVideo={previewCoverVideo}
                  videoThumbnail={previewVideoThumbnail}
                  logoUrl={previewLogoUrl ?? existingLogo}
                  province={province || "Province"}
                  city={city || "City"}
                />
              }
            >
              <PageHeader
                title="Edit business"
                description="Required fields are marked."
                breadcrumbs={[
                  { label: "Dashboard", href: "/dashboard" },
                  { label: "My posts", href: "/dashboard/businesses" },
                  { label: "Edit" },
                ]}
              />
              <PackageRulesNote kind="business" />

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
                >
                  {error}
                </div>
              )}

              <div className="surface-card">
                <div className="space-y-5 p-4 sm:p-6">
                  {/* Business type (read-only display) */}
                  {listingArea !== "PROMOTIONS_EVENTS" && (
                    <>
                      <div className="space-y-2">
                        <p className="text-sm font-medium">Business type</p>
                        <div className="flex items-center gap-2">
                          {(() => {
                            const opt = BUSINESS_TYPE_OPTIONS.find((o) => o.value === businessType);
                            if (!opt) return <span className="text-sm">{businessType}</span>;
                            const Icon = opt.icon;
                            return (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-blue-200 bg-brand-blue-50 px-3 py-1 text-sm font-medium text-brand-blue-800 dark:border-brand-blue-800 dark:bg-brand-blue-950/60 dark:text-brand-blue-200">
                                <Icon className="h-4 w-4" aria-hidden="true" />
                                {opt.label}
                              </span>
                            );
                          })()}
                        </div>
                      </div>

                      <div className="space-y-2">
                        <BusinessCategoryPicker
                          collapsible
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
                              ...(current.contact_methods !== undefined
                                ? { contact_methods: current.contact_methods }
                                : {}),
                              ...(current.booking_url !== undefined
                                ? { booking_url: current.booking_url }
                                : {}),
                              ...keepMainActionDetails(current),
                              ...(current.meeting_point !== undefined
                                ? { meeting_point: current.meeting_point }
                                : {}),
                            }));
                          }}
                        />
                      </div>
                    </>
                  )}

                  {/* Subcategory dropdown */}
                  {category &&
                    (() => {
                      const catDef = BUSINESS_CATEGORIES.find((c) => c.value === category);
                      const subcats =
                        category === "tourism_hospitality"
                          ? TOURISM_SUBCATEGORIES
                          : (catDef?.subcategories ?? []);
                      if (subcats.length === 0) return null;
                      return (
                        <div className="space-y-2">
                          <Label htmlFor="subcategory">
                            {listingArea === "PROMOTIONS_EVENTS"
                              ? "Tourism category"
                              : "Specific business activity"}{" "}
                            {category === "tourism_hospitality" ? "(Required)" : "(Optional)"}
                          </Label>
                          <PostSelect
                            id="subcategory"
                            aria-label="Subcategory"
                            className={selectClass}
                            value={subcategory}
                            onChange={(e) => {
                              setSubcategory(e.target.value);
                              if (listingArea === "PROMOTIONS_EVENTS") {
                                setPriceFromText("");
                                setCategoryDetails((prev) => ({
                                  ...prev,
                                  price_unit: undefined,
                                  price_from_cents: undefined,
                                }));
                              }
                            }}
                          >
                            <option value="">Select a category</option>
                            {category === "tourism_hospitality" ? (
                              <TourismCategoryOptions />
                            ) : (
                              subcats.map((sub) => (
                                <option key={sub.value} value={sub.value}>
                                  {sub.label}
                                </option>
                              ))
                            )}
                          </PostSelect>
                        </div>
                      );
                    })()}
                  {/* Basic Information */}
                  <div className="space-y-2">
                    <Label htmlFor="businessName">
                      {listingArea === "PROMOTIONS_EVENTS"
                        ? tourismProfile(subcategory).name
                        : "Business name"}{" "}
                      *
                    </Label>
                    <Input
                      id="businessName"
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      maxLength={100}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="slug">Custom profile link (Optional)</Label>
                    <Input
                      id="slug"
                      aria-describedby="profile-link-hint"
                      value={slug}
                      onChange={(e) => setSlug(e.target.value)}
                      maxLength={60}
                    />
                    <p id="profile-link-hint" className="text-xs text-muted-foreground">
                      Leave blank for an automatic link, or use 3 to 60 lowercase letters, numbers
                      or hyphens.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="description">
                      {listingArea === "PROMOTIONS_EVENTS" ? "Description" : "About your business"}{" "}
                      *
                    </Label>
                    <Textarea
                      id="description"
                      placeholder={
                        tourismGroup ? tourismProfile(subcategory).description : undefined
                      }
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      rows={5}
                      maxLength={3000}
                    />
                  </div>

                  {/* Services Offered (with category suggestions) */}
                  <div className="space-y-3">
                    <Label
                      htmlFor="edit-business-service-input"
                      className="flex items-center gap-2"
                    >
                      <Wrench className="h-4 w-4 text-muted-foreground" aria-hidden="true" />{" "}
                      Products and services (Optional)
                    </Label>
                    {category &&
                      (() => {
                        const catDef = ALL_BUSINESS_CATEGORIES.find((c) => c.value === category);
                        const suggestions = catDef?.serviceSuggestions ?? [];
                        const unselected = suggestions.filter((s) => !services.includes(s));
                        if (unselected.length === 0) return null;
                        return (
                          <div className="space-y-1.5">
                            <p className="text-xs font-medium text-muted-foreground">Tap to add</p>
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
                        id="edit-business-service-input"
                        value={servicesInput}
                        onChange={(e) => setServicesInput(e.target.value)}
                        placeholder="Type a service and press Add"
                        maxLength={200}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addService();
                          }
                        }}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-11 w-11 shrink-0"
                        onClick={addService}
                        aria-label="Add service"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                    {services.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {services.map((service, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => removeService(i)}
                            aria-label={`Remove ${service}`}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-muted px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {service}
                            <X className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Category-specific extra fields */}
                  {category &&
                    (() => {
                      const fields = getCategoryDetailFields(category as BusinessCategory);
                      if (fields.length === 0) return null;
                      return (
                        <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
                          <p className="text-sm font-medium">
                            Extra details for{" "}
                            {BUSINESS_CATEGORIES.find((c) => c.value === category)?.label ??
                              BUSINESS_CATEGORY_LABELS[
                                category as keyof typeof BUSINESS_CATEGORY_LABELS
                              ] ??
                              category}
                          </p>
                          {fields.map((field) => {
                            if (!tourismFieldVisible(tourismGroup, field.name)) return null;
                            const val =
                              field.name === "price_unit" && tourismGroup
                                ? activeRate
                                : categoryDetails[field.name];
                            // Fields the create form dropped stay only while they hold a value.
                            if (
                              OLDER_POST_ONLY_FIELDS.has(field.name) &&
                              (val == null || val === "")
                            )
                              return null;
                            // Booking link has its own dedicated input in BusinessVisitFields below.
                            if (field.name === "booking_url") return null;
                            // The "From" price is stored in cents and asked in rand, as on create.
                            if (field.name === "price_from_cents") {
                              const rand =
                                priceFromText ??
                                (typeof val === "number" && val > 0 ? String(val / 100) : "");
                              const problem =
                                fieldErrors["category_details.price_from_cents"] ??
                                priceFromProblem(rand);
                              return (
                                <div key={field.name} className="space-y-1">
                                  <Label htmlFor="cat-price_from">Price from (R)</Label>
                                  <Input
                                    id="cat-price_from"
                                    type="text"
                                    inputMode="decimal"
                                    value={rand}
                                    onChange={(e) => setPriceFromText(e.target.value)}
                                    placeholder="e.g. 450"
                                    aria-invalid={problem ? true : undefined}
                                  />
                                  {problem ? <p className="inline-form-error">{problem}</p> : null}
                                </div>
                              );
                            }
                            if (field.kind === "checkbox") {
                              return (
                                <label key={field.name} className="flex items-center gap-2 text-sm">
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
                              const choices =
                                category === "tourism_hospitality"
                                  ? tourismChoices(field.name, subcategory)
                                  : null;
                              if (choices) {
                                return (
                                  <TickBoxList
                                    key={field.name}
                                    id={`cat-${field.name}`}
                                    label={field.label}
                                    hint={choices.hint}
                                    options={choices.options}
                                    value={listVal}
                                    onChange={(items) =>
                                      setCategoryDetails((prev) => ({
                                        ...prev,
                                        [field.name]: items,
                                      }))
                                    }
                                  />
                                );
                              }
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
                            if (field.kind === "url") {
                              return (
                                <div key={field.name} className="space-y-1">
                                  <Label htmlFor={`cat-${field.name}`}>{field.label}</Label>
                                  <Input
                                    id={`cat-${field.name}`}
                                    type="url"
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
                            }
                            if (field.kind === "select" && field.options) {
                              return (
                                <div key={field.name} className="space-y-1">
                                  <Label htmlFor={`cat-${field.name}`}>{field.label}</Label>
                                  <PostSelect
                                    id={`cat-${field.name}`}
                                    className={selectClass}
                                    aria-label={field.label}
                                    value={typeof val === "string" ? val : ""}
                                    onChange={(e) =>
                                      setCategoryDetails((prev) => ({
                                        ...prev,
                                        [field.name]: e.target.value || undefined,
                                      }))
                                    }
                                  >
                                    <option value="">{field.placeholder ?? "Select…"}</option>
                                    {(field.name === "price_unit" && tourismGroup
                                      ? rates
                                      : field.options
                                    ).map((opt) => (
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

                  <div className="space-y-3 rounded-lg border p-4">
                    <p className="text-sm font-medium">
                      Additional business information{" "}
                      <span className="text-xs font-normal text-muted-foreground">(Optional)</span>
                    </p>
                    <BusinessProfileExtrasFields
                      values={profileExtras}
                      onChange={(patch) =>
                        setProfileExtras((current) => ({ ...current, ...patch }))
                      }
                    />
                  </div>

                  {/* Location: Province / City / Town / Address */}
                  {!readCustomerAccess(categoryDetails.customer_access).methods.some(
                    (method) => method !== "online"
                  ) && (
                    <p className="text-sm text-muted-foreground">
                      Location is optional for online-only businesses. Add a province and city if
                      you want to appear in local search results.
                    </p>
                  )}
                  <UseRegisteredOffice
                    businessId={businessId}
                    onUse={(office) => {
                      setProvince(office.province);
                      setCity(office.city);
                      setLocationTown(office.town || "");
                      setLocationAddress(office.address || "");
                    }}
                  />
                  <LocationSelector
                    value={{
                      province,
                      city,
                      town: locationTown,
                      address: locationAddress,
                    }}
                    onChange={(newLocation) => {
                      setProvince(newLocation.province);
                      setCity(newLocation.city);
                      setLocationTown(newLocation.town || "");
                      setLocationAddress(newLocation.address || "");
                    }}
                    showTown={true}
                    showAddress={readCustomerAccess(
                      categoryDetails.customer_access
                    ).methods.includes("visit")}
                    areaRequired={readCustomerAccess(categoryDetails.customer_access).methods.some(
                      (method) => method !== "online"
                    )}
                    addressRequired={
                      readCustomerAccess(categoryDetails.customer_access).publishAddress ||
                      (!mapDirections.trim() &&
                        tourismGroup === "C" &&
                        joinMethods.includes("venue"))
                    }
                    errors={{
                      province: fieldErrors.location_province,
                      city: fieldErrors.location_city,
                      address: fieldErrors.location_address,
                    }}
                  />

                  {tourismGroup === "C" ? (
                    <fieldset id="tourism-join-methods" className="space-y-3">
                      <legend className="text-sm font-medium">
                        How do visitors join your tour or experience? (Required)
                      </legend>
                      <p className="text-sm text-muted-foreground">
                        Choose all that apply. You do not need to publish an office address.
                      </p>
                      {(
                        [
                          [
                            "meeting_point",
                            "At a meeting point",
                            "For example, outside a museum or at a car park where the tour starts.",
                          ],
                          [
                            "pickup",
                            "I collect visitors",
                            "For example, from hotels or guest houses in the areas you list.",
                          ],
                          [
                            "venue",
                            "Visitors come to our venue",
                            "Add a public pin or a visitor address. A saved pin is public even when the street address is hidden.",
                          ],
                        ] as const
                      ).map(([value, label, hint]) => (
                        <label
                          key={value}
                          className="flex min-h-11 items-start gap-2 rounded-xl border p-3 text-sm"
                        >
                          <input
                            type="checkbox"
                            aria-label={label}
                            checked={joinMethods.includes(value)}
                            onChange={() =>
                              changeJoinMethods(
                                joinMethods.includes(value)
                                  ? joinMethods.filter((method) => method !== value)
                                  : [...joinMethods, value]
                              )
                            }
                            className="mt-1 rounded border-input accent-brand-green-600"
                          />
                          <span>
                            <span className="block font-medium">{label}</span>
                            <span className="text-muted-foreground">{hint}</span>
                          </span>
                        </label>
                      ))}
                      {fieldErrors.joinMethods && (
                        <p className="inline-form-error">{fieldErrors.joinMethods}</p>
                      )}
                      {joinMethods.includes("meeting_point") && (
                        <div className="space-y-2">
                          <Label htmlFor="meetingPoint" required>
                            Meeting point
                          </Label>
                          <p className="text-xs text-muted-foreground">
                            This is shown publicly so visitors can find you.
                          </p>
                          <Input
                            id="meetingPoint"
                            value={meetingPoint}
                            onChange={(e) => {
                              setCategoryDetails((current) => ({
                                ...current,
                                meeting_point: e.target.value,
                              }));
                              clearErrors("meetingPoint");
                            }}
                            maxLength={200}
                            placeholder="e.g. Outside the Hector Pieterson Museum, Soweto"
                            aria-invalid={!!fieldErrors.meetingPoint}
                          />
                          {fieldErrors.meetingPoint && (
                            <p className="inline-form-error">{fieldErrors.meetingPoint}</p>
                          )}
                        </div>
                      )}
                      {joinMethods.includes("pickup") && (
                        <div className="space-y-2">
                          <Label htmlFor="pickupAreas" required>
                            Pickup areas
                          </Label>
                          <p className="text-xs text-muted-foreground">
                            Separate places with commas, such as Sandton, Rosebank.
                          </p>
                          <Input
                            id="pickupAreas"
                            value={
                              readCustomerAccess(categoryDetails.customer_access).serviceAreas ?? ""
                            }
                            onChange={(e) => {
                              setCategoryDetails((current) => ({
                                ...current,
                                customer_access: {
                                  ...readCustomerAccess(current.customer_access),
                                  serviceAreas: e.target.value,
                                },
                              }));
                              clearErrors("customer_access.serviceAreas");
                            }}
                            maxLength={2000}
                            aria-invalid={!!fieldErrors["customer_access.serviceAreas"]}
                          />
                          {fieldErrors["customer_access.serviceAreas"] && (
                            <p className="inline-form-error">
                              {fieldErrors["customer_access.serviceAreas"]}
                            </p>
                          )}
                        </div>
                      )}
                      {readCustomerAccess(categoryDetails.customer_access).methods.includes(
                        "visit"
                      ) && (
                        <label className="flex min-h-11 items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={
                              readCustomerAccess(categoryDetails.customer_access).publishAddress
                            }
                            onChange={(e) =>
                              setCategoryDetails((current) => ({
                                ...current,
                                customer_access: {
                                  ...readCustomerAccess(current.customer_access),
                                  publishAddress: e.target.checked,
                                },
                              }))
                            }
                            className="rounded border-input accent-brand-green-600"
                          />
                          Show my exact visitor address publicly
                        </label>
                      )}
                    </fieldset>
                  ) : (
                    <CustomerAccessFields
                      storeNumber={storeNumber}
                      onStoreNumberChange={setStoreNumber}
                      value={readCustomerAccess(categoryDetails.customer_access)}
                      onChange={(access) => {
                        setCategoryDetails((current) => ({ ...current, customer_access: access }));
                        setBusinessType(primaryBusinessType(access));
                      }}
                    />
                  )}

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

                  {/* Operating Hours */}
                  {businessType === "market_stall" && !categoryDetails.customer_access ? (
                    <div className="rounded-lg border border-dashed bg-muted/30 p-4 text-sm text-muted-foreground">
                      <p className="font-medium text-foreground">Opening hours</p>
                      <p className="mt-1">
                        Your operating hours are derived from the trading days and hours above.
                      </p>
                    </div>
                  ) : !showWeeklyHours ? null : (
                    <div className="space-y-3">
                      <p className="text-sm font-medium">Opening hours</p>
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
                    </div>
                  )}

                  <div className="space-y-3">
                    <p className="text-sm font-medium">Booking and visitors</p>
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
                  </div>

                  <div className="space-y-3">
                    <p className="text-sm font-medium">Main button and app</p>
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
                  </div>

                  {/* Profiles with customer access answer delivery in "How do you serve customers?". */}
                  {businessType !== "online_only" && !categoryDetails.customer_access && (
                    <div className="space-y-3">
                      <Label className="flex items-center gap-2">
                        <Truck className="h-4 w-4 text-muted-foreground" /> Delivery Service
                      </Label>
                      <label
                        htmlFor="edit-delivery-available"
                        className="flex cursor-pointer items-start gap-3 rounded-lg border bg-background px-3 py-3 text-sm"
                      >
                        <input
                          id="edit-delivery-available"
                          type="checkbox"
                          aria-label="Delivery available"
                          checked={deliveryOptions.length > 0}
                          onChange={(event) => setDeliveryAvailable(event.target.checked)}
                          className="mt-0.5 rounded accent-brand-green-600"
                        />
                        <span className="space-y-1">
                          <span className="block font-medium">Delivery available</span>
                          <span className="block text-xs text-muted-foreground">
                            Indicate whether this business offers delivery to customers.
                          </span>
                        </span>
                      </label>
                    </div>
                  )}

                  <div className="space-y-5">
                    <MediaLimitsLine />
                    <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                      <MediaUpload
                        id="edit-business-logo-input"
                        label="Business logo"
                        description="Square icon shown beside your name."
                        maxFiles={1}
                        files={newLogoFile}
                        existing={
                          existingLogo
                            ? [{ url: normalizeMediaUrl(existingLogo), label: "Current logo" }]
                            : []
                        }
                        onRemoveExisting={() => {
                          if (window.confirm("Remove your logo?")) setExistingLogo("");
                        }}
                        error={fieldErrors.logo_url}
                        onChange={(files) => {
                          setNewLogoFile(files);
                          clearErrors("logo_url");
                        }}
                        accept="image/*"
                        recommendedAspect="Recommended: square image, at least 96 x 96."
                      />
                      <div className="space-y-2">
                        <MediaUpload
                          id="edit-business-cover-input"
                          label="Cover photo"
                          description="Wide banner for your profile page."
                          maxFiles={1}
                          files={newCoverFile}
                          existing={
                            existingCoverPhoto
                              ? [
                                  {
                                    url: normalizeMediaUrl(existingCoverPhoto),
                                    label: "Current cover photo",
                                  },
                                ]
                              : []
                          }
                          onRemoveExisting={() => {
                            if (window.confirm("Remove your cover photo?"))
                              setExistingCoverPhoto("");
                          }}
                          error={fieldErrors.cover_photo}
                          onChange={(files) => {
                            setNewCoverFile(files);
                            clearErrors("cover_photo");
                          }}
                          accept="image/*"
                          recommendedAspect="Recommended: wide landscape image around 4:1."
                          previewShape="wide"
                        />
                        {existingCoverPhoto && newCoverFile.length === 0 && (
                          <FocalPointPicker
                            src={normalizeMediaUrl(existingCoverPhoto)}
                            alt="Set focal point for cover photo"
                            value={focalPoint}
                            onChange={setFocalPoint}
                          />
                        )}
                      </div>
                    </div>

                    <MediaUpload
                      id="edit-business-gallery-input"
                      label="Profile photos"
                      description="Showcase your business. Landscape photos (800×600px+) look best."
                      maxFiles={maxPhotos}
                      files={newGalleryFiles}
                      existing={existingGalleryPhotos.map((url, i) => ({
                        url: normalizeMediaUrl(url),
                        label: `Profile photo ${i + 1}`,
                      }))}
                      onRemoveExisting={(index) => {
                        setExistingGalleryPhotos((prev) => prev.filter((_, i) => i !== index));
                        clearErrors("gallery_photos");
                      }}
                      error={fieldErrors.gallery_photos}
                      onChange={(files) => {
                        setNewGalleryFiles(files);
                        clearErrors("gallery_photos");
                      }}
                      accept="image/*"
                      recommendedAspect=""
                    />

                    {businessType === "mall_store" && (
                      <MediaUpload
                        id="edit-business-mall-input"
                        label="Mall photos"
                        description="Optional mall entrance or landmark photos to help customers find you."
                        maxFiles={10}
                        files={newMallPhotoFiles}
                        existing={existingMallPhotos.map((url, i) => ({
                          url: normalizeMediaUrl(url),
                          label: `Mall photo ${i + 1}`,
                        }))}
                        onRemoveExisting={(index) =>
                          setExistingMallPhotos((prev) => prev.filter((_, i) => i !== index))
                        }
                        onChange={setNewMallPhotoFiles}
                        accept="image/*"
                        recommendedAspect=""
                      />
                    )}

                    <MediaUpload
                      id="edit-business-video-input"
                      label={`Video${!videoAllowed ? " — Upgrade to unlock" : ""}`}
                      description={`Auto-plays muted on your profile. ${VIDEO_SOUND_OFF_TIP}`}
                      maxFiles={1}
                      files={newPromoVideoFile}
                      existing={
                        existingCoverVideo && !removeVideo
                          ? [
                              {
                                url: normalizeVideoUrl(existingCoverVideo),
                                isVideo: true,
                                label: "Current video",
                              },
                            ]
                          : []
                      }
                      onRemoveExisting={() => {
                        if (window.confirm("Remove the promo video?")) setRemoveVideo(true);
                      }}
                      error={fieldErrors.cover_video}
                      onChange={(files) => {
                        setNewPromoVideoFile(files);
                        prewarmVideosForFastUpload(files);
                        if (files.length === 0) setNewVideoThumbnailFile([]);
                        clearErrors("cover_video", "video_thumbnail");
                      }}
                      accept="video/*"
                      disabled={!videoAllowed}
                      previewShape="wide"
                    />
                    {videoStatus && !removeVideo && isHeldVideoUrl(existingCoverVideo) ? (
                      <p
                        role="status"
                        className="text-xs font-medium text-amber-700 dark:text-amber-300"
                      >
                        {HELD_VIDEO_MESSAGES[videoStatus]}
                      </p>
                    ) : null}

                    {(newPromoVideoFile.length > 0 || (existingCoverVideo && !removeVideo)) && (
                      <MediaUpload
                        id="edit-business-video-thumbnail-input"
                        label="Video thumbnail"
                        description="Poster shown before the video loads."
                        maxFiles={1}
                        files={newVideoThumbnailFile}
                        existing={
                          existingVideoThumbnail && !removeVideo
                            ? [
                                {
                                  url: normalizeMediaUrl(existingVideoThumbnail),
                                  label: "Current video thumbnail",
                                },
                              ]
                            : []
                        }
                        onRemoveExisting={() => setExistingVideoThumbnail("")}
                        error={fieldErrors.video_thumbnail}
                        onChange={(files) => {
                          setNewVideoThumbnailFile(files);
                          clearErrors("video_thumbnail");
                        }}
                        accept="image/*"
                        recommendedAspect=""
                        previewShape="wide"
                      />
                    )}
                  </div>

                  {/* Payment Methods */}
                  <div className="space-y-3">
                    <Label className="flex items-center gap-2">
                      <CreditCard className="h-4 w-4 text-muted-foreground" /> Payment Methods
                    </Label>
                    <div className="flex flex-wrap gap-3">
                      {PAYMENT_METHOD_OPTIONS.map((option) => (
                        <label
                          key={option.value}
                          className="flex items-center gap-2 text-sm cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={paymentMethods.includes(option.value)}
                            onChange={() => togglePaymentMethod(option.value)}
                            className="rounded accent-brand-green-600"
                          />
                          {option.label}
                        </label>
                      ))}
                    </div>
                  </div>

                  {needsTerms && (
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
                  )}

                  {/* Actions */}
                  <UploadProgressPanel
                    visible={isSubmitting}
                    progress={uploadProgress.values}
                    slots={[
                      {
                        key: "logo",
                        label: "Uploading logo...",
                        doneLabel: "Logo uploaded",
                        status: newLogoFile.length > 0 ? uploadStatuses.logo : "skipped",
                      },
                      {
                        key: "photos",
                        label: "Uploading photos...",
                        doneLabel: "Photos uploaded",
                        status:
                          newCoverFile.length > 0 ||
                          newGalleryFiles.length > 0 ||
                          newMallPhotoFiles.length > 0
                            ? uploadStatuses.photos
                            : "skipped",
                      },
                      {
                        key: "video",
                        label: "Preparing and verifying video...",
                        doneLabel: "Video verified",
                        status: newPromoVideoFile.length > 0 ? uploadStatuses.video : "skipped",
                      },
                      {
                        key: "saving",
                        label: "Saving business...",
                        doneLabel: "Business saved",
                        status: uploadStatuses.saving,
                      },
                    ]}
                  />
                </div>
              </div>
            </EditColumns>
            <div className="rounded-xl border border-dashed border-brand-green/30 bg-brand-green/5 p-4">
              <div className="mb-3 text-sm font-medium text-muted-foreground">Profile preview</div>
              <ProfilePreview>
                <BusinessLayoutRouter
                  business={
                    {
                      id: businessId,
                      owner_id: "preview-seller",
                      business_name: businessName || "Your business name",
                      description: description || "Your business description will appear here.",
                      status: "preview",
                      business_type: businessType,
                      category: category || "general_other",
                      subcategory: subcategory || null,
                      category_details: {
                        ...liveDetails,
                        business_profile: Object.fromEntries(
                          Object.entries(businessProfileExtrasPayload(profileExtras)).filter(
                            ([, value]) => value !== undefined
                          )
                        ),
                        venue_photos: previewMallPhotos,
                      },
                      cover_photo: previewCoverPhotoUrl ?? existingCoverPhoto ?? null,
                      logo_url: previewLogoUrl ?? existingLogo ?? null,
                      cover_video: previewCoverVideo,
                      video_thumbnail: previewVideoThumbnail,
                      gallery_photos: previewGalleryPhotos,
                      social_links: Object.keys(socialLinks).length > 0 ? socialLinks : null,
                      operating_hours: showWeeklyHours ? businessHoursPayload(hours) : null,
                      services_offered: services,
                      payment_methods_accepted: paymentMethods,
                      delivery_options: deliveryOptions,
                      service_areas:
                        serviceAreasFromAccess(
                          readCustomerAccess(categoryDetails.customer_access)
                        ) ?? null,
                      location_city: city || null,
                      location_province: province || null,
                      location_town: locationTown || null,
                      location_address:
                        !previewAccess || previewAccess.publishAddress
                          ? locationAddress || null
                          : null,
                      phone: publicContacts.phone || null,
                      whatsapp: publicContacts.whatsapp || null,
                      website: publicContacts.website || null,
                      store_number:
                        businessType === "mall_store" &&
                        (!previewAccess ||
                          (previewAccess.publishAddress && previewAccess.methods.includes("visit")))
                          ? storeNumber || null
                          : null,
                      map_directions: mapDirections.trim() || null,
                      business_details: previewDetails,
                      layout_template: layoutTemplate,
                    } as BusinessDetailRecord
                  }
                  trustLevel={null}
                  ownerProfile={{ display_name: "You" }}
                  promotions={[]}
                  showPromotions={false}
                  showPublicActions={false}
                  layoutMode="review"
                />
              </ProfilePreview>
            </div>
            <div className="relative z-30 -mx-4 flex items-center gap-3 border-t border-border/70 bg-background/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur supports-[backdrop-filter]:bg-background/85 sm:mx-0 sm:rounded-2xl sm:border sm:bg-card/95 sm:py-3 sm:elev-md">
              <Button variant="outline" asChild className="h-11 rounded-full px-5">
                <Link href="/dashboard/businesses">Cancel</Link>
              </Button>
              <p className="hidden flex-1 text-sm text-muted-foreground sm:block">
                Changes are reviewed before they go live.
              </p>
              <Button
                onClick={handleSubmit}
                variant="trust-verified"
                // Wait for the account's verified number, or Call and WhatsApp would be dropped.
                disabled={
                  isSubmitting ||
                  profileLoading ||
                  !profile ||
                  businessName.trim().length < 2 ||
                  !category ||
                  ((categoryDetails.customer_access
                    ? readCustomerAccess(categoryDetails.customer_access).methods.some(
                        (method) => method !== "online"
                      )
                    : businessType !== "online_only") &&
                    (!province || !city))
                }
                aria-busy={isSubmitting}
                className="h-11 min-w-36 flex-1 gap-2 rounded-full px-6 font-semibold sm:flex-none"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {submitProgress || "Saving..."}
                  </>
                ) : (
                  "Save changes"
                )}
              </Button>
            </div>
          </div>
        </div>
      </main>

      <Footer showPostBand={false} />
    </div>
  );
}
