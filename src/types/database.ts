/* ══════════════════════════════════════════════════════════════
   DATABASE ROW TYPES — mirrors Supabase PostgreSQL tables
   ══════════════════════════════════════════════════════════════ */

import type {
  MarketplaceArea,
  VerificationStepType,
  VerificationStatus,
  AccountVerificationStatus,
  DocumentType,
  LocationMethod,
  RiskLevel,
  RiskSignalSeverity,
  ArtifactKind,
  ListingStatus,
  ListingCategory,
  ListingCondition,
  ContactMethod,
  PlanTier,
  EntitlementType,
  EntitlementStatus,
  PaymentStatus,
  PaymentProvider,
  LeadStatus,
  ContactEventType,
  ReportCategory,
  ReportSeverity,
  ReportStatus,
  EnforcementAction,
  AccountStatus,
  CompatibleUserRole,
  DsarType,
  DsarStatus,
  BuyerTokenStatus,
  BusinessType,
  BusinessCategory,
  PromotionType,
  SocialAuthorizerRelationship,
} from "./enums";
import type { BusinessDetails } from "./business-details";

/* ── Account Profiles ─────────────────────────────────────── */
export interface AccountProfile {
  id: string;
  user_id: string;
  display_name: string;
  bio: string | null;
  account_verification_status: AccountVerificationStatus;
  phone: string | null;
  pending_phone: string | null;
  pending_email: string | null;
  avatar_url: string | null;
  masked_phone_public: string | null;
  /** The member's own full display name, for their own screens only (never public). */
  own_display_name?: string | null;
  legal_first_name: string | null;
  legal_last_name: string | null;
  legal_name_locked_at: string | null;
  /** Canonical foundation lock flag when no historical lock timestamp is exposed. */
  legal_name_locked?: boolean;
  contact_last_phone_change_at: string | null;
  contact_last_email_change_at: string | null;
  location_province: string | null;
  location_city: string | null;
  location_verified_at: string | null;
  account_status: AccountStatus;
  strikes: number;
  suspended_until: string | null;
  banned_at: string | null;
  ban_reason: string | null;
  legal_hold: boolean;
  profile_completeness_score: number;
  created_at: string;
  updated_at: string;
}

/* ── Verification Steps ──────────────────────────────────── */
export interface VerificationStep {
  id: string;
  user_id: string;
  step_type: VerificationStepType;
  status: VerificationStatus;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  id_number_encrypted: string | null;
  id_number_iv: string | null;
  id_number_tag: string | null;
  id_number_hmac: string | null;
  dob: string | null;
  document_type: DocumentType | null;
  location_method: LocationMethod | null;
  gps_lat: number | null;
  gps_lon: number | null;
  location_province: string | null;
  location_city: string | null;
  location_address_line: string | null;
  location_town: string | null;
  phone_verified_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  reason_code: string | null;
  reason_note: string | null;
  override_reason_code: string | null;
  risk_level: RiskLevel | null;
  risk_score: number | null;
  auto_status: "pending" | "approved" | "rejected" | "needs_manual_review" | null;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
}

/* ── KYC Artifacts ───────────────────────────────────────── */
export interface KycArtifact {
  id: string;
  user_id: string;
  step_type: VerificationStepType;
  artifact_kind: ArtifactKind;
  r2_key: string;
  content_type: string;
  file_size_bytes: number;
  sha256: string | null;
  phash: string | null;
  provider_ref: string | null;
  purge_after: string | null;
  status: VerificationStatus;
  created_at: string;
}

/* ── Verification Sessions ───────────────────────────────── */
export interface VerificationSession {
  id: string;
  user_id: string;
  phone_verified_at: string | null;
  id_artifact_id: string | null;
  selfie_artifact_id: string | null;
  location_submitted_at: string | null;
  finalized_at: string | null;
  created_at: string;
  updated_at: string;
}

/* ── KYC Provider Results ────────────────────────────────── */
export interface KycProviderResult {
  id: string;
  artifact_id: string;
  user_id: string;
  provider_name: string;
  face_match_score: number | null;
  liveness_score: number | null;
  doc_auth_score: number | null;
  ocr_payload: Record<string, unknown>;
  raw_response: Record<string, unknown>;
  provider_status: string;
  provider_ref: string | null;
  created_at: string;
}

/* ── KYC Risk Signals ────────────────────────────────────── */
export interface KycRiskSignal {
  id: string;
  user_id: string;
  step_id: string | null;
  artifact_id: string | null;
  signal_code: string;
  severity: RiskSignalSeverity;
  value_json: Record<string, unknown>;
  created_at: string;
}

/* ── KYC Evidence Access Logs ────────────────────────────── */
export interface KycEvidenceAccessLog {
  id: string;
  actor_id: string;
  actor_role: string;
  artifact_id: string;
  user_id: string;
  ip_hash: string | null;
  accessed_at: string;
}

/* ── Plans ───────────────────────────────────────────────── */
export interface Plan {
  id: string;
  area: MarketplaceArea;
  tier: PlanTier;
  name: string;
  price_cents: number;
  billing_frequency: string;
  features: Record<string, unknown>;
  active: boolean;
  created_at: string;
}

/* ── Entitlements ────────────────────────────────────────── */
export interface Entitlement {
  id: string;
  user_id: string;
  area: MarketplaceArea;
  tier: PlanTier;
  type: EntitlementType;
  status: EntitlementStatus;
  started_at: string;
  expires_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

/* ── Listings (Mzansi Market) ────────────────────────────── */
export interface Listing {
  id: string;
  owner_id: string;
  area: MarketplaceArea;
  category: ListingCategory;
  condition: ListingCondition | null;
  title: string;
  description: string;
  photos: string[];
  videos: string[];
  video_thumbnail: string | null;
  logo_url: string | null;
  price_cents: number | null;
  price_negotiable: boolean;
  location_province: string;
  location_city: string;
  location_suburb: string | null;
  location_address: string | null;
  contact_methods: ContactMethod[];
  buyer_verification_required: boolean;
  attributes: Record<string, unknown>;
  status: ListingStatus;
  status_reason: string | null;
  entitlement_id: string | null;
  boost_until: string | null;
  featured_until: string | null;
  urgent_until: string | null;
  view_count: number;
  featured: boolean;
  urgent: boolean;
  media_width: number | null;
  media_height: number | null;
  focal_x: number | null;
  focal_y: number | null;
  blurhash: string | null;
  published_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  approved_edit_count: number;
}

/* ── Businesses (Mzansi Business — unified) ────────────── */
export interface Business {
  id: string;
  owner_id: string;
  area: MarketplaceArea;
  business_type: BusinessType;
  business_name: string;
  slug: string;
  description: string;
  category: BusinessCategory;
  logo_url: string | null;
  cover_photo: string | null;
  cover_video: string | null;
  video_thumbnail: string | null;
  gallery_photos: string[] | null;
  location_province: string;
  location_city: string;
  location_town: string | null;
  location_address: string | null;
  store_number: string | null;
  map_directions: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  website: string | null;
  social_links: Record<string, string> | null;
  services_offered: string[];
  service_areas: Record<string, unknown> | null;
  business_details: BusinessDetails | null;
  operating_hours: Record<string, unknown>;
  payment_methods_accepted: string[];
  delivery_options: string[];
  media_width: number | null;
  media_height: number | null;
  focal_x: number | null;
  focal_y: number | null;
  blurhash: string | null;
  status: ListingStatus;
  status_reason: string | null;
  entitlement_id: string | null;
  boost_until: string | null;
  featured_until: string | null;
  view_count: number;
  expires_at: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  approved_edit_count: number;
}

/* ── Promotions ─────────────────────────────────────────── */
export interface Promotion {
  id: string;
  owner_id: string;
  business_id: string | null;
  title: string;
  description: string;
  promotion_type: PromotionType;
  category: string | null;
  category_key: BusinessCategory | null;
  photos: string[];
  videos: string[];
  video_thumbnail: string | null;
  price_cents: number | null;
  price_negotiable: boolean;
  location_province: string;
  location_city: string;
  location_town: string | null;
  location_address: string | null;
  contact_methods: ContactMethod[];
  start_date: string | null;
  end_date: string | null;
  social_distribution_authorized: boolean;
  social_distribution_authorized_at: string | null;
  social_distribution_revoked_at: string | null;
  social_authorization_version: string | null;
  social_monetization_acknowledged: boolean;
  media_width: number | null;
  media_height: number | null;
  focal_x: number | null;
  focal_y: number | null;
  blurhash: string | null;
  logo_url: string | null;
  event_details: Record<string, unknown> | null;
  status: ListingStatus;
  status_reason: string | null;
  boost_until: string | null;
  featured_until: string | null;
  view_count: number;
  click_count: number;
  entitlement_id: string | null;
  published_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  approved_edit_count: number;
}

/* ── Promotion Social Authorizers (owner-only, service-role writes) ── */
export interface PromotionSocialAuthorizer {
  promotion_id: string;
  authorizer_name: string | null;
  authorizer_role: string | null;
  relationship: SocialAuthorizerRelationship;
  created_at: string;
  updated_at: string;
}

export type ContentEditTargetType = "listing" | "business" | "promotion";
export type ContentEditStatus = "pending" | "approved" | "rejected";

export interface ContentEditRequest {
  id: string;
  target_type: ContentEditTargetType;
  target_id: string;
  owner_id: string;
  area: MarketplaceArea;
  status: ContentEditStatus;
  proposed_data: Record<string, unknown>;
  current_snapshot: Record<string, unknown>;
  reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

/* ── Free Post Claims ────────────────────────────────────── */
export interface FreePostUsageRecord {
  id: string;
  user_id: string;
  area: MarketplaceArea;
  content_id: string | null;
  released_at: string | null;
  release_reason: string | null;
  created_at: string;
}

/* ── Payments ────────────────────────────────────────────── */
export interface Payment {
  id: string;
  user_id: string;
  entitlement_id: string | null;
  area: MarketplaceArea;
  amount_cents: number;
  status: PaymentStatus;
  provider: PaymentProvider;
  provider_payment_id: string | null;
  provider_reference: string | null;
  provider_data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

/* ── Invoices ────────────────────────────────────────────── */
export interface Invoice {
  id: string;
  invoice_number: string;
  user_id: string;
  payment_id: string;
  amount_cents: number;
  vat_cents: number;
  total_cents: number;
  description: string;
  pdf_url: string | null;
  created_at: string;
}

/* ── Leads ───────────────────────────────────────────────── */
export interface Lead {
  id: string;
  target_id: string;
  target_type: "listing" | "storefront" | "business_profile" | "business";
  owner_id: string;
  buyer_name: string | null;
  buyer_email: string | null;
  email_confirmed?: boolean;
  buyer_phone: string | null;
  message: string;
  status: LeadStatus;
  created_at: string;
  updated_at: string;
}

/* ── Contact Events ──────────────────────────────────────── */
export interface ContactEvent {
  id: string;
  target_id: string;
  target_type: string;
  owner_id: string;
  sender_user_id: string | null;
  member_verified: boolean;
  contact_type: ContactEventType;
  created_at: string;
}

/* ── Reports ─────────────────────────────────────────────── */
export interface Report {
  id: string;
  target_id: string;
  target_type: string;
  area: MarketplaceArea;
  category: ReportCategory;
  severity: ReportSeverity;
  description: string;
  screenshot_url: string | null;
  /** Added by 20260930120000; optional so rows read before that column existed still type-check. */
  evidence_urls?: string[] | null;
  reporter_user_id: string | null;
  reporter_ip_hash: string;
  status: ReportStatus;
  assigned_to: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

/* ── Moderation Actions ──────────────────────────────────── */
export interface ModerationAction {
  id: string;
  report_id: string;
  actor_id: string;
  action: EnforcementAction;
  target_owner_id: string;
  area: MarketplaceArea;
  reason: string;
  duration_days: number | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

/* ── Audit Logs ──────────────────────────────────────────── */
export interface AuditLog {
  id: string;
  actor_id: string;
  actor_role: CompatibleUserRole;
  action: string;
  target_type: string;
  target_id: string;
  area: MarketplaceArea | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

/* ── OTP Logs ────────────────────────────────────────────── */
export interface OtpLog {
  id: string;
  phone: string;
  otp_hash: string;
  expires_at: string;
  verified: boolean;
  verified_at: string | null;
  created_at: string;
}

/* ── OTP Challenges ──────────────────────────────────────── */
export interface OtpChallenge {
  id: string;
  user_id: string;
  phone: string;
  otp_hash: string;
  expires_at: string;
  attempt_count: number;
  locked_until: string | null;
  verified_at: string | null;
  created_at: string;
}

/* ── Buyer Verifications ─────────────────────────────────── */
export interface BuyerVerification {
  id: string;
  phone: string;
  phone_verified: boolean;
  first_name_initial: string | null;
  kyc_artifact_ids: string[];
  token: string;
  status: BuyerTokenStatus;
  issued_at: string;
  expires_at: string;
  created_at: string;
}

/* ── DSAR Cases ──────────────────────────────────────────── */
export interface DsarCase {
  id: string;
  type: DsarType;
  requester_email: string;
  requester_phone: string;
  identity_verified: boolean;
  description: string;
  status: DsarStatus;
  due_by: string;
  completed_at: string | null;
  response_summary: string | null;
  processed_by: string | null;
  created_at: string;
  updated_at: string;
  /** Linked account of the data subject, when resolved. */
  subject_user_id: string | null;
  received_at: string;
  /** The deadline rule this case follows (dsar_deadline_rules.source). */
  legal_basis: string | null;
  extended_due_at: string | null;
  /** Generated: extended_due_at if set, else due_by. */
  effective_due_at: string;
  extension_reason: string | null;
  extension_notified_at: string | null;
  assigned_to: string | null;
  /** "session": requested while signed in; "manual": staff intake. */
  identity_check: "session" | "manual";
  intake_by: string | null;
}

/* ── Consent Records ─────────────────────────────────────── */
export interface ConsentRecord {
  id: string;
  user_id: string;
  consent_type: string;
  version: string;
  granted: boolean;
  ip_hash: string | null;
  created_at: string;
}

/* ── Listing Views ───────────────────────────────────────── */
export interface ListingView {
  id: string;
  target_id: string;
  target_type: string;
  viewer_ip_hash: string | null;
  viewer_user_id: string | null;
  created_at: string;
}

/* ── Feature Flags ───────────────────────────────────────── */
export type FeatureFlagMode = "off" | "on" | "percent" | "allowlist";

export interface FeatureFlag {
  id: string;
  key: string;
  enabled: boolean;
  description: string | null;
  mode: FeatureFlagMode | null;
  rollout_percent: number | null;
  allowlist_roles: string[] | null;
  updated_by: string | null;
  updated_reason: string | null;
  created_at: string;
  updated_at: string;
}

/* ── Contact Change History ──────────────────────────────── */
export interface ContactChangeHistory {
  id: string;
  user_id: string;
  change_type: "phone" | "email";
  old_value_hash: string | null;
  new_value_hash: string | null;
  requested_at: string;
  applied_at: string | null;
  source: "user" | "admin" | "system";
  created_at: string;
}

/* ── Profile Change History ───────────────────────────────── */
export interface ProfileChangeHistory {
  id: string;
  user_id: string;
  change_type: "location";
  old_value: Record<string, unknown>;
  new_value: Record<string, unknown>;
  source: "user" | "admin" | "system";
  created_at: string;
}
