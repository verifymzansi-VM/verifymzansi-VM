// Reviewed additive APIs for the already-provisioned database. The immutable
// clean-baseline generator artifacts remain in api-role-types.ts.
import type { Json } from "./api.types";
import type {
  FoundationAuthenticatedDatabase as Baseline,
  FoundationPublicDatabase,
  FoundationServiceDatabase,
} from "./api-role-types";
export type FoundationRuntimePublicDatabase = {
  api: Omit<FoundationPublicDatabase["api"], "Functions"> & {
    Functions: FoundationPublicDatabase["api"]["Functions"] & {
      get_public_frontend_business_seen: { Args: { p_post_ids: string[] }; Returns: Json };
      get_public_frontend_business_affiliations: { Args: { p_post_ids: string[] }; Returns: Json };
      get_public_frontend_business_cipc: { Args: { p_post_ids: string[] }; Returns: Json };
      get_payment_limits: { Args: Record<never, never>; Returns: Json };
      get_post_engagement: { Args: { p_post_ids: string[] }; Returns: Json };
      get_signup_mode: { Args: Record<never, never>; Returns: Json };
      get_vat_registration: { Args: Record<never, never>; Returns: Json };
      get_public_storefront: { Args: { p_post_id: string }; Returns: Json };
      showroom_feed: { Args: { p_request: Json }; Returns: Json };
    };
  };
};
export type FoundationRuntimeAuthenticatedDatabase = {
  api: Omit<Baseline["api"], "Functions"> & {
    Functions: Baseline["api"]["Functions"] & {
      get_frontend_affiliation_workspace: { Args: { p_slug?: string }; Returns: Json };
      frontend_form_draft: {
        Args: {
          p_flow: string;
          p_action: string;
          p_step?: number;
          p_data?: Json;
          p_expected_account?: string;
        };
        Returns: Json;
      };
      get_public_frontend_business_affiliations: { Args: { p_post_ids: string[] }; Returns: Json };
      get_frontend_staff_organisation_directory: { Args: Record<never, never>; Returns: Json };
      get_frontend_staff_organisation_detail: { Args: { p_id: string }; Returns: Json };
      start_slot_checkout: {
        Args: {
          p_plan_id: string;
          p_slots: number;
          p_expected_total_cents: number;
          p_cooling_off_consent: boolean;
        };
        Returns: Json;
      };
      get_my_slots: { Args: Record<never, never>; Returns: Json };
      start_slot_renewal_checkout: {
        Args: {
          p_entitlement_ids: string[];
          p_plan_id: string;
          p_expected_total_cents: number;
          p_cooling_off_consent: boolean;
        };
        Returns: Json;
      };
      get_my_slots_v2: { Args: Record<never, never>; Returns: Json };
      close_my_account: { Args: Record<never, never>; Returns: Json };
      fulfil_account_deletion: { Args: { p_request: string; p_revision: number }; Returns: Json };
      get_account_erasure: { Args: { p_request: string }; Returns: Json };
      start_package_checkout: {
        Args: {
          p_plan_id: string;
          p_slots: number;
          p_expected_total_cents: number;
          p_cooling_off_consent: boolean;
        };
        Returns: Json;
      };
      get_my_slot_package: { Args: Record<never, never>; Returns: Json };
      get_payment_limits: { Args: Record<never, never>; Returns: Json };
      get_post_engagement: { Args: { p_post_ids: string[] }; Returns: Json };
      get_public_storefront: { Args: { p_post_id: string }; Returns: Json };
      showroom_feed: { Args: { p_request: Json }; Returns: Json };
      get_my_communication_choices: { Args: Record<never, never>; Returns: Json };
      save_my_communication_choices: {
        Args: {
          p_wording: string;
          p_marketing_email?: boolean;
          p_marketing_sms?: boolean;
          p_analytics?: boolean;
          p_third_party_sharing?: boolean;
        };
        Returns: Json;
      };
      list_my_email_history: { Args: { p_limit?: number }; Returns: Json };
      staff_set_individual_slot_limit: {
        Args: { p_account_id: string; p_slot_limit: number; p_ends_at: string; p_reason: string };
        Returns: Json;
      };
      get_staff_payment_list: { Args: { p_page: number; p_filter?: string }; Returns: Json };
      request_staff_ozow_refund: {
        Args: {
          p_payment_id: string;
          p_line_id: string | null;
          p_reason_code: string;
          p_reason: string;
        };
        Returns: Json;
      };
      record_staff_invoice_payment: {
        Args: {
          p_account_email: string;
          p_term_days: number;
          p_slots: number;
          p_amount_cents: number;
          p_bank_reference: string;
          p_cleared_on: string;
          p_cooling_off_waiver: boolean;
          p_reason: string;
        };
        Returns: Json;
      };
      record_staff_dashboard_refund: {
        Args: {
          p_payment_id: string;
          p_line_id: string | null;
          p_reason_code: string;
          p_reason: string;
          p_ozow_refund_id: string;
          p_ozow_fact: Json | null;
        };
        Returns: Json;
      };
      get_staff_ozow_refunds: { Args: { p_payment_ids: string[] }; Returns: Json };
      record_staff_refund: {
        Args: {
          p_payment_id: string;
          p_line_id: string | null;
          p_channel: string;
          p_amount_cents: number | null;
          p_reason_code: string;
          p_reason: string;
          p_reference: string | null;
          p_ozow_fact: Json | null;
          p_asked_on: string | null;
          p_request_id: string;
        };
        Returns: Json;
      };
      get_staff_refunds_left: { Args: { p_payment_ids: string[] }; Returns: Json };
      propose_phone_number_release: { Args: { p_phone: string; p_reason: string }; Returns: Json };
      review_phone_number_release: {
        Args: { p_phone: string; p_proposed_at: string; p_approve: boolean };
        Returns: Json;
      };
      get_phone_number_releases: { Args: Record<PropertyKey, never>; Returns: Json };
      close_staff_ozow_refund: { Args: { p_request_id: string; p_reason: string }; Returns: Json };
      get_staff_refund_context: {
        Args: {
          p_payment_id: string | null;
          p_line_id: string | null;
          p_request_id: string | null;
        };
        Returns: Json;
      };
      confirm_staff_invoice_payment: { Args: { p_transfer_id: string }; Returns: Json };
      decline_staff_invoice_payment: {
        Args: { p_transfer_id: string; p_reason: string };
        Returns: Json;
      };
      get_staff_invoice_transfers: { Args: Record<never, never>; Returns: Json };
      get_staff_expired_invoice_transfers: { Args: Record<never, never>; Returns: Json };
      resolve_expired_invoice_transfer: {
        Args: { p_transfer_id: string; p_resolution: string; p_reason: string };
        Returns: Json;
      };
      get_staff_invoice_customer: { Args: { p_account_email: string }; Returns: Json };
      get_staff_invoice_payments: { Args: { p_payment_ids: string[] }; Returns: Json };
      issue_staff_invoice: {
        Args: {
          p_account_email: string;
          p_term_days: number;
          p_slots: number;
          p_due_days: number;
          p_reason: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      void_staff_invoice: { Args: { p_invoice_id: string; p_reason: string }; Returns: Json };
      record_staff_invoice_transfer: {
        Args: {
          p_invoice_number: string;
          p_bank_reference: string;
          p_cleared_on: string;
          p_cooling_off_waiver: boolean;
          p_reason: string;
        };
        Returns: Json;
      };
      get_staff_invoices: { Args: Record<never, never>; Returns: Json };
      get_staff_invoice: { Args: { p_invoice_number: string }; Returns: Json };
      reveal_organisation_applicant_contact: { Args: { p_application: string }; Returns: Json };
      request_package_invoice: {
        Args: {
          p_plan_id: string;
          p_slots: number;
          p_expected_total_cents: number;
          p_cooling_off_consent: boolean;
          p_request_id: string;
        };
        Returns: Json;
      };
      get_my_package_add_offer: { Args: Record<never, never>; Returns: Json };
      start_package_add_checkout: {
        Args: {
          p_package_id: string;
          p_slots: number;
          p_expected_total_cents: number;
          p_cooling_off_consent: boolean;
        };
        Returns: Json;
      };
      request_package_add_invoice: {
        Args: {
          p_package_id: string;
          p_slots: number;
          p_expected_total_cents: number;
          p_cooling_off_consent: boolean;
          p_request_id: string;
        };
        Returns: Json;
      };
      get_my_package_invoice_request: { Args: Record<never, never>; Returns: Json };
      get_staff_package_invoice_requests: { Args: Record<never, never>; Returns: Json };
      get_staff_package_move_failures: { Args: Record<never, never>; Returns: Json };
      issue_staff_package_invoice: {
        Args: { p_request_id: string; p_due_days: number; p_reason: string };
        Returns: Json;
      };
      approve_staff_package_invoice: { Args: { p_request_id: string }; Returns: Json };
      decline_staff_package_invoice_request: {
        Args: { p_request_id: string; p_reason: string };
        Returns: Json;
      };
      get_my_invoices: { Args: Record<never, never>; Returns: Json };
      get_my_invoice: { Args: { p_invoice_number: string }; Returns: Json };
      get_my_invoice_transfer_expiry: { Args: { p_invoice_number: string }; Returns: Json };
      save_my_invoice_billing: {
        Args: {
          p_invoice_number: string;
          p_revision: number;
          p_buyer_name: string;
          p_buyer_address: string;
          p_buyer_registration_number: string | null;
        };
        Returns: Json;
      };
      start_invoice_payment: {
        Args: {
          p_invoice_number: string;
          p_expected_total_cents: number;
          p_cooling_off_consent: boolean;
        };
        Returns: Json;
      };
      activate_staff_paid_payment: {
        Args: { p_payment_id: string; p_reason: string };
        Returns: Json;
      };
      record_staff_payment_refund: {
        Args: {
          p_payment_id: string;
          p_kind: string;
          p_reason_code: string;
          p_reason: string;
          p_ozow_reference: string;
        };
        Returns: Json;
      };
      record_staff_slot_refund: {
        Args: {
          p_line_id: string;
          p_kind: string;
          p_reason_code: string;
          p_reason: string;
          p_ozow_reference: string;
        };
        Returns: Json;
      };
      approve_staff_payment_refund: { Args: { p_request_id: string }; Returns: Json };
      decline_staff_payment_refund: {
        Args: { p_request_id: string; p_reason: string };
        Returns: Json;
      };
      save_frontend_organisation_profile: {
        Args: {
          p_slug: string;
          p_patch: Json;
          p_reason: string;
          p_id?: string;
          p_expected?: number;
        };
        Returns: Json;
      };
      get_frontend_organisation_dashboard: { Args: { p_slug: string }; Returns: Json };
      execute_frontend_organisation_action: {
        Args: {
          p_org: string;
          p_item: string;
          p_action: string;
          p_value?: string;
          p_note?: string;
        };
        Returns: Json;
      };
      get_my_frontend_business_review_state: { Args: { p_business: string }; Returns: Json };
      get_frontend_business_review_queue: { Args: { p_tab: string }; Returns: Json };
      get_frontend_cipc_case: { Args: { p_case: string }; Returns: Json };
      request_frontend_cipc_recheck: {
        Args: { p_business: string; p_source?: string };
        Returns: Json;
      };
      switch_frontend_cipc_representative: {
        Args: { p_business: string; p_case: string };
        Returns: Json;
      };
      set_frontend_cipc_office_visibility: {
        Args: { p_business: string; p_show: boolean };
        Returns: Json;
      };
      decide_frontend_cipc: {
        Args: {
          p_case: string;
          p_expected: string;
          p_action: string;
          p_generation: string;
          p_nonce: string;
          p_note?: string;
          p_reason?: string;
          p_confirmed?: boolean;
        };
        Returns: Json;
      };
      revoke_frontend_cipc: {
        Args: { p_case: string; p_expected: string; p_note: string; p_reason: string };
        Returns: Json;
      };
      correct_frontend_cipc_office: {
        Args: {
          p_case: string;
          p_expected: string;
          p_generation: string;
          p_nonce: string;
          p_office: Json;
        };
        Returns: Json;
      };
      record_frontend_cipc_callback: {
        Args: {
          p_case: string;
          p_expected: string;
          p_generation: string;
          p_nonce: string;
          p_domain: boolean;
          p_callback: Json;
        };
        Returns: Json;
      };
      reserve_frontend_cipc_document: {
        Args: {
          p_business: string;
          p_number: string;
          p_route: string;
          p_office: boolean;
          p_digest: string;
          p_case?: string;
        };
        Returns: Json;
      };
      reserve_frontend_cipc_official: {
        Args: {
          p_case: string;
          p_expected: string;
          p_generation: string;
          p_nonce: string;
          p_digest: string;
        };
        Returns: Json;
      };
      get_public_frontend_business_seen: { Args: { p_post_ids: string[] }; Returns: Json };
      get_public_frontend_business_cipc: { Args: { p_post_ids: string[] }; Returns: Json };
      reserve_cipc_identity: {
        Args: { p_case: string; p_kind: string; p_digest: string; p_mime: string };
        Returns: Json;
      };
      set_visit_alert: { Args: { p_business: string; p_enabled: boolean }; Returns: Json };
      set_visit_coverage: { Args: { p_city: string; p_enabled: boolean }; Returns: Json };
      answer_seen_proposal: {
        Args: { p_business: string; p_case: string; p_expected: string; p_accept: boolean };
        Returns: Json;
      };
      request_frontend_business_seen: {
        Args: {
          p_business: string;
          p_method: string;
          p_slots: string[];
          p_consent: boolean;
          p_address?: string;
        };
        Returns: Json;
      };
      withdraw_frontend_business_check: {
        Args: { p_business: string; p_case: string };
        Returns: Json;
      };
      get_frontend_seen_case: { Args: { p_case: string }; Returns: Json };
      reserve_frontend_seen_photo: {
        Args: { p_case: string; p_digest: string; p_lat?: number; p_lng?: number; p_mime?: string };
        Returns: Json;
      };
      get_frontend_seen_photo_receipt: {
        Args: { p_case: string; p_artifact: string };
        Returns: Json;
      };
      schedule_frontend_seen_check: {
        Args: {
          p_case: string;
          p_expected: string;
          p_scheduled: string;
          p_generation?: string;
          p_nonce?: string;
        };
        Returns: Json;
      };
      report_frontend_seen_check: {
        Args: { p_case: string; p_expected: string; p_report: Json };
        Returns: Json;
      };
      decide_frontend_seen_check: {
        Args: {
          p_case: string;
          p_expected: string;
          p_action: string;
          p_generation: string;
          p_nonce: string;
          p_note?: string;
          p_reason?: string;
        };
        Returns: Json;
      };
      revoke_frontend_seen_check: {
        Args: { p_case: string; p_expected: string; p_note: string; p_reason: string };
        Returns: Json;
      };
      send_frontend_seen_message: {
        Args: { p_case: string; p_body: string; p_business?: string; p_artifact?: string };
        Returns: Json;
      };
      reserve_frontend_seen_reply_file: {
        Args: { p_business: string; p_case: string; p_digest: string; p_mime: string };
        Returns: Json;
      };
      manage_viewing_line: { Args: { p_phone: string; p_enabled: boolean }; Returns: Json };
      schedule_viewing_call: {
        Args: {
          p_case: string;
          p_expected: string;
          p_scheduled: string;
          p_phone: string;
          p_generation?: string;
          p_nonce?: string;
        };
        Returns: Json;
      };
      authorize_viewing_selfie: { Args: { p_case: string; p_record: boolean }; Returns: Json };
      authorize_frontend_seen_file: {
        Args: { p_artifact: string; p_record?: boolean };
        Returns: Json;
      };
      get_frontend_staff_role_review: { Args: { p_page?: number; p_role?: string }; Returns: Json };
      propose_frontend_staff_role: {
        Args: { p_email: string; p_role: string; p_reason: string };
        Returns: Json;
      };
      review_frontend_staff_role: {
        Args: { p_decision: string; p_action: string; p_version?: number; p_note?: string };
        Returns: Json;
      };
      get_frontend_partner_admin: { Args: Record<PropertyKey, never>; Returns: Json };
      save_frontend_partner: {
        Args: {
          p_account: string;
          p_action: string;
          p_reason: string;
          p_code?: string;
          p_rate?: number;
          p_note?: string;
        };
        Returns: Json;
      };
      get_frontend_support_inbox: { Args: { p_page?: number; p_ticket?: string }; Returns: Json };
      get_frontend_support_metrics: { Args: Record<PropertyKey, never>; Returns: Json };
      update_frontend_support_status: {
        Args: { p_ticket: string; p_revision: number; p_status: string };
        Returns: Json;
      };
      export_frontend_privacy_request: {
        Args: { p_case: string; p_revision: number };
        Returns: Json;
      };
      record_frontend_privacy_intake: {
        Args: {
          p_type: string;
          p_email: string;
          p_phone: string | null;
          p_description: string;
          p_note: string;
          p_received?: string;
        };
        Returns: Json;
      };
      get_frontend_privacy_queue: {
        Args: { p_view?: string; p_page?: number };
        Returns: Json;
      };
      process_frontend_privacy_request: {
        Args: {
          p_case: string;
          p_revision: number;
          p_action: string;
          p_note?: string;
          p_assignee?: string;
          p_attestation?: string;
        };
        Returns: Json;
      };
      get_my_frontend_decisions: { Args: Record<PropertyKey, never>; Returns: Json };
      submit_my_frontend_appeal: {
        Args: { p_action: string; p_reason: string };
        Returns: Json;
      };
      get_frontend_appeal_queue: { Args: { p_appeal?: string }; Returns: Json };
      resolve_frontend_appeal: {
        Args: {
          p_appeal: string;
          p_outcome: string;
          p_reason: string;
          p_effect_version?: number;
          p_shorten_to?: string;
        };
        Returns: Json;
      };
      get_frontend_enforcement: { Args: Record<PropertyKey, never>; Returns: Json };
      get_my_frontend_restriction_status: { Args: Record<PropertyKey, never>; Returns: Json };
      get_frontend_report_review_queue: { Args: { p_area?: string }; Returns: Json };
      execute_frontend_report_action_v2: {
        Args: {
          p_report: string;
          p_expected_revision: number;
          p_claim_generation: string;
          p_claim_nonce: string;
          p_action: string;
          p_reason: string;
          p_duration_days?: number;
          p_emergency?: boolean;
          p_expected_post_revision?: number;
        };
        Returns: Json;
      };
      lift_frontend_account_restriction: {
        Args: { p_restriction: string; p_expected_version: number; p_reason: string };
        Returns: Json;
      };
      list_my_frontend_notices: {
        Args: { p_limit?: number; p_unread?: boolean; p_before?: string };
        Returns: Json;
      };
      get_frontend_area_activity: { Args: { p_area?: string; p_limit?: number }; Returns: Json };
      get_frontend_staff_audit_page: { Args: { p_request?: Json }; Returns: Json };
      get_frontend_feature_flags: { Args: Record<PropertyKey, never>; Returns: Json };
      get_frontend_governance_metrics: { Args: Record<PropertyKey, never>; Returns: Json };
      set_frontend_feature_flag: {
        Args: {
          p_key: string;
          p_expected_revision: number;
          p_mode: string;
          p_percent: number;
          p_roles: string[];
          p_reason: string;
        };
        Returns: Json;
      };
      get_frontend_governance_page: { Args: { p_request?: Json }; Returns: Json };
      decide_frontend_governance: {
        Args: {
          p_decision: string;
          p_case: string;
          p_expected_version: number;
          p_proposal_version: number;
          p_action: string;
          p_reason: string;
        };
        Returns: Json;
      };
      get_my_dashboard: { Args: Record<PropertyKey, never>; Returns: Json };
      get_my_frontend_identity_state: { Args: Record<PropertyKey, never>; Returns: Json };
      return_frontend_identity_step: {
        Args: {
          p_case: string;
          p_submission: string;
          p_artifact: string;
          p_expected_version: number;
          p_claim_generation: string;
          p_claim_nonce: string;
          p_decision: string;
          p_reason: string;
        };
        Returns: Json;
      };
      get_frontend_staff_verification_queue: {
        Args: { p_limit?: number; p_include_ids?: string[] };
        Returns: Json;
      };
      get_frontend_staff_identity_context: {
        Args: { p_owner?: string; p_artifact?: string };
        Returns: Json;
      };
      get_frontend_staff_selfie_capture: {
        Args: { p_case_id: string; p_claim_generation: string; p_claim_nonce: string };
        Returns: Json;
      };
      record_my_selfie_capture: {
        Args: { p_request: string; p_capture_method: string; p_browser_liveness_passed: boolean };
        Returns: Json;
      };
      approve_frontend_identity_step: {
        Args: {
          p_case: string;
          p_submission: string;
          p_artifact: string;
          p_expected_version: number;
          p_claim_generation: string;
          p_claim_nonce: string;
          p_matches: boolean;
          p_note?: string;
          p_override_reason?: string;
        };
        Returns: Json;
      };
      get_frontend_staff_claims: { Args: { p_items?: Json }; Returns: Json };
      control_my_frontend_staff_claims: { Args: { p_action: string }; Returns: Json };
      claim_frontend_staff_items: { Args: { p_queue: string; p_limit: number }; Returns: Json };
      reassign_frontend_staff_claim: {
        Args: { p_type: string; p_id: string; p_to: string | null; p_reason: string };
        Returns: Json;
      };
      get_frontend_staff_moderation_queue: {
        Args: { p_area?: string; p_limit?: number };
        Returns: Json;
      };
      get_my_frontend_posting_allowance_v2: { Args: { p_area: string }; Returns: Json };
      execute_my_frontend_post_action: {
        Args: {
          p_request: string;
          p_post: string;
          p_expected_revision: number;
          p_action: string;
          p_kind: string;
          p_area: string;
        };
        Returns: Json;
      };
      resolve_my_frontend_media: { Args: { p_keys?: string[]; p_ids?: string[] }; Returns: Json };
      reserve_frontend_media_upload: {
        Args: { p_kind: string; p_bytes: number; p_digest: string };
        Returns: Json;
      };
      get_my_frontend_post_manager: { Args: Record<PropertyKey, never>; Returns: Json };
      get_my_frontend_post: { Args: { p_id: string }; Returns: Json };
      list_my_frontend_posts: {
        Args: { p_kind: string; p_area?: string; p_limit?: number; p_offset?: number };
        Returns: Json;
      };
      get_my_frontend_post_v2: { Args: { p_id: string }; Returns: Json };
      list_my_frontend_posts_v2: {
        Args: { p_kind: string; p_area?: string; p_limit?: number; p_offset?: number };
        Returns: Json;
      };
      get_my_intro_trial: { Args: Record<PropertyKey, never>; Returns: Json };
      consume_frontend_post_command: { Args: { p_request: string }; Returns: Json };
      reserve_frontend_verification_upload: {
        Args: {
          p_request: string;
          p_purpose: string;
          p_digest: string;
          p_first_name?: string;
          p_last_name?: string;
          p_consent_version?: string;
        };
        Returns: Json;
      };
      get_my_frontend_verification_uploads: { Args: Record<PropertyKey, never>; Returns: Json };
      dismiss_my_notifications: { Args: { p_ids?: string[] }; Returns: Json };
      list_my_frontend_enquiries: {
        Args: {
          p_limit?: number;
          p_status?: "new" | "read" | "contacted" | "closed";
          p_before_created?: string;
          p_before_id?: string;
        };
        Returns: Json;
      };
      save_my_frontend_profile: {
        Args: {
          p_expected_revision: number;
          p_display_name?: string;
          p_bio?: string;
          p_province?: string;
          p_city?: string;
        };
        Returns: Json;
      };
      get_signup_mode: { Args: Record<never, never>; Returns: Json };
      invite_member: { Args: { p_email: string }; Returns: Json };
      revoke_member_invitation: { Args: { p_email: string }; Returns: Json };
      list_member_invitations: { Args: Record<never, never>; Returns: Json };
      check_email_domain: { Args: { p_email: string }; Returns: Json };
      start_capture_handoff: {
        Args: {
          p_token_sha256: string;
          p_first_name?: string;
          p_last_name?: string;
          p_with_id?: boolean;
          p_consent_version?: string;
        };
        Returns: Json;
      };
      open_authority_request: {
        Args: {
          p_request_type: string;
          p_reference: string;
          p_issued_by: string;
          p_confirmed_number: string;
          p_confirmed_by: string;
          p_reason: string;
          p_lookup_kind: string;
          p_lookup_value: string;
          p_attested: boolean;
        };
        Returns: Json;
      };
      read_identity_disclosure: {
        Args: { p_disclosure: string; p_purpose: string; p_subject?: string };
        Returns: Json;
      };
      save_my_post_template: { Args: { p_name: string; p_data: Json }; Returns: Json };
      list_my_post_templates: { Args: Record<never, never>; Returns: Json };
      rename_my_post_template: { Args: { p_template: string; p_name: string }; Returns: Json };
      delete_my_post_template: { Args: { p_template: string }; Returns: Json };
      list_identity_disclosures: { Args: Record<never, never>; Returns: Json };
      get_staff_operations_health: { Args: Record<never, never>; Returns: Json };
      get_staff_growth_overview: { Args: Record<never, never>; Returns: Json };
      get_staff_sales_summary: { Args: Record<never, never>; Returns: Json };
      get_vat_registration: { Args: Record<never, never>; Returns: Json };
      get_identity_check_availability: { Args: Record<never, never>; Returns: Json };
      start_my_identity_check: { Args: { p_consent_version?: string }; Returns: Json };
      ask_person_identity_check: {
        Args: { p_check: string; p_reason: string };
        Returns: Json;
      };
      get_identity_check_settings: { Args: Record<never, never>; Returns: Json };
      set_identity_check_mode: {
        Args: { p_mode: string; p_reason: string };
        Returns: Json;
      };
      get_posting_route_settings: { Args: Record<never, never>; Returns: Json };
      set_posting_route_mode: {
        Args: { p_route: string; p_mode: string; p_reason: string };
        Returns: Json;
      };
      get_identity_check_for_case: {
        Args: { p_case: string };
        Returns: Json;
      };
      get_my_post_performance: { Args: Record<never, never>; Returns: Json };
      copy_my_post: { Args: { p_post: string; p_request: string }; Returns: Json };
      get_frontend_staff_seller_facts: { Args: { p_posts: string[] }; Returns: Json };
      get_frontend_staff_live_posts: {
        Args: { p_area: string; p_query?: string; p_page?: number };
        Returns: Json;
      };
      take_down_frontend_post: {
        Args: { p_post: string; p_expected_revision: number; p_reason: string };
        Returns: Json;
      };
      get_frontend_staff_copy_facts: { Args: { p_posts: string[] }; Returns: Json };
      list_my_copy_drafts: { Args: Record<never, never>; Returns: Json };
      give_free_credit: {
        Args: { p_email: string; p_posts: number; p_days: number; p_reason: string };
        Returns: Json;
      };
      extend_free_credit: {
        Args: { p_credit_id: string; p_days: number; p_reason: string };
        Returns: Json;
      };
      list_free_credits: { Args: Record<never, never>; Returns: Json };
      get_lost_days_preview: { Args: { p_email: string }; Returns: Json };
      add_lost_days: {
        Args: {
          p_email: string;
          p_days: number;
          p_reason: string;
          p_request_id: string;
          p_expected_ids?: string[];
        };
        Returns: Json;
      };
      get_frontend_staff_video_lengths: { Args: { p_posts: string[] }; Returns: Json };
      held_videos: { Args: { p_posts: string[] }; Returns: Json };
      withheld_videos: { Args: { p_posts: string[] }; Returns: Json };
      get_account_closure_credit: { Args: { p_request: string }; Returns: Json };
      record_account_closure_credit: {
        Args: { p_request: string; p_decision: string; p_refund_id?: string; p_reason?: string };
        Returns: Json;
      };
      find_staff_account: { Args: { p_query: string }; Returns: Json };
      get_staff_house_slots: { Args: Record<never, never>; Returns: Json };
      start_package_renewal_checkout: {
        Args: {
          p_package_id: string;
          p_slots: number;
          p_keep_post_ids: string[];
          p_expected_total_cents: number;
          p_cooling_off_consent: boolean;
        };
        Returns: Json;
      };
      cancel_my_package_renewal: { Args: { p_package_id: string }; Returns: Json };
      get_my_package_options: { Args: Record<never, never>; Returns: Json };
      run_my_post_bulk_action: {
        Args: { p_request: string; p_action: string; p_posts: Json };
        Returns: Json;
      };
      import_my_listing_drafts: { Args: { p_requests: string[] }; Returns: Json };
      get_staff_packages: { Args: Record<never, never>; Returns: Json };
      accept_partner_agreement: {
        Args: { p_version: string; p_signed_name: string };
        Returns: Json;
      };
      my_partner_code_box: { Args: Record<never, never>; Returns: Json };
      enter_partner_code: { Args: { p_code: string }; Returns: Json };
      staff_record_partner_payout: {
        Args: {
          p_partner: string;
          p_expected_cents: number;
          p_reference: string;
          p_reason: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      join_organisation_by_invite: {
        Args: { p_token_hash: string; p_consent: boolean; p_member_reference?: string };
        Returns: Json;
      };
      leave_organisation: { Args: { p_affiliation: string }; Returns: Json };
      get_organisation_report: { Args: { p_org: string }; Returns: Json };
      issue_organisation_invoice: {
        Args: {
          p_org: string;
          p_places: number;
          p_term_days: number;
          p_purchase_order: string;
          p_reason: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      mark_organisation_invoice_paid: {
        Args: {
          p_invoice: string;
          p_bank_reference: string;
          p_cleared_on: string;
          p_reason: string;
        };
        Returns: Json;
      };
      register_institution: {
        Args: {
          p_name: string;
          p_type: string;
          p_website: string;
          p_official_email: string;
          p_letter_digest: string;
          p_letter_mime: string;
        };
        Returns: Json;
      };
      get_staff_organisation_registrations: { Args: Record<never, never>; Returns: Json };
      decide_organisation_registration: {
        Args: { p_registration: string; p_decision: string; p_reason: string };
        Returns: Json;
      };
      authorize_registration_letter: { Args: { p_registration: string }; Returns: Json };
      list_my_post_social_share_choices: { Args: Record<never, never>; Returns: Json };
      set_my_post_social_share_choice: {
        Args: { p_post: string; p_granted: boolean; p_wording_version: string };
        Returns: Json;
      };
      list_shareable_posts: { Args: { p_limit: number }; Returns: Json };
      mark_social_share_posting: { Args: { p_post_id: string; p_platform: string }; Returns: Json };
      clear_social_share_posting: {
        Args: { p_post_id: string; p_platform: string };
        Returns: Json;
      };
      list_social_share_postings: { Args: { p_limit: number }; Returns: Json };
    };
  };
};
export type FoundationRuntimeServiceDatabase = {
  api: Omit<FoundationServiceDatabase["api"], "Functions"> & {
    Functions: FoundationServiceDatabase["api"]["Functions"] & {
      registration_letter_object: { Args: { p_registration: string }; Returns: Json };
      purge_frontend_form_drafts: { Args: { p_limit: number }; Returns: number };
      expire_stale_checkouts: { Args: { p_limit: number }; Returns: number };
      record_payment_problem: {
        Args: {
          p_payment_id: string | null;
          p_reason: string;
          p_source: string;
          p_alert: boolean;
          p_transaction: string | null;
        };
        Returns: Json;
      };
      claim_payment_alerts: { Args: { p_limit: number }; Returns: Json };
      complete_payment_alerts: { Args: { p_claim: string; p_sent: boolean }; Returns: number };
      claim_payment_digest: { Args: { p_from_hour: number; p_limit: number }; Returns: Json };
      complete_payment_digest: { Args: { p_claim: string }; Returns: boolean };
      get_payment_receipt: { Args: { p_payment_id: string }; Returns: Json };
      claim_ozow_refund_send: { Args: { p_request_id: string }; Returns: Json };
      run_slot_renewals: { Args: { p_limit: number }; Returns: Json };
      expire_waiting_bank_transfers: { Args: { p_limit: number }; Returns: Json };
      void_ended_package_add_invoices: { Args: { p_limit: number }; Returns: Json };
      get_slot_package_offer: { Args: Record<never, never>; Returns: Json };
      list_ozow_refund_sends_due: { Args: { p_limit: number }; Returns: Json };
      record_ozow_refund_send: { Args: { p_request_id: string; p_result: Json }; Returns: Json };
      apply_ozow_refund_status: { Args: { p_event: Json }; Returns: Json };
      reconcile_ozow_refunds: { Args: { p_refunds: Json }; Returns: Json };
      record_scheduled_job_run: { Args: { p_job: string }; Returns: boolean };
      claim_ozow_refund_checks: { Args: { p_limit: number }; Returns: Json };
      report_ozow_refund_missing: { Args: { p_request_id: string }; Returns: Json };
      start_frontend_cipc_email: {
        Args: {
          p_owner: string;
          p_session: string;
          p_business: string;
          p_case: string;
          p_email: string;
          p_position: string;
          p_digest: string;
        };
        Returns: Json;
      };
      mark_frontend_cipc_email_sent: {
        Args: { p_owner: string; p_session: string; p_case: string; p_challenge: string };
        Returns: boolean;
      };
      verify_frontend_cipc_email: {
        Args: {
          p_owner: string;
          p_session: string;
          p_business: string;
          p_case: string;
          p_digest: string;
        };
        Returns: Json;
      };
      record_frontend_cipc_parse: {
        Args: {
          p_actor: string;
          p_session: string;
          p_artifact: string;
          p_summary: Json;
          p_directors: Json;
        };
        Returns: Json;
      };
      get_frontend_cipc_preview_context: {
        Args: { p_owner: string; p_session: string; p_business: string; p_fingerprints: string[] };
        Returns: Json;
      };
      viewing_selfie_object: { Args: { p_case: string; p_artifact: string }; Returns: Json };
      frontend_seen_file_object: { Args: { p_case: string; p_artifact: string }; Returns: Json };
      submit_frontend_support: {
        Args: { p_name: string; p_email: string; p_category: string; p_message: string };
        Returns: Json;
      };
      record_frontend_support_mail: {
        Args: { p_ticket: string; p_template: string; p_accepted: boolean };
        Returns: boolean;
      };
      claim_frontend_privacy_notice: { Args: Record<PropertyKey, never>; Returns: Json };
      complete_frontend_privacy_notice: {
        Args: { p_job: string; p_claim: string; p_delivered: boolean };
        Returns: boolean;
      };
      record_frontend_privacy_request: {
        Args: {
          p_account: string;
          p_session: string;
          p_type: string;
          p_name: string;
          p_last_four: string | null;
          p_details: string | null;
        };
        Returns: Json;
      };
      claim_supported_notification_outbox: {
        Args: { p_supported_kinds: string[]; p_limit?: number };
        Returns: Json;
      };
      submit_frontend_report: {
        Args: {
          p_post_id: string;
          p_kind: string;
          p_reason: string;
          p_description: string;
          p_reporter_ip_hmac: string;
          p_reporter_id?: string;
        };
        Returns: Json;
      };
      read_frontend_feature_config: { Args: Record<PropertyKey, never>; Returns: Json };
      complete_frontend_media_upload: {
        Args: {
          p_object_id: string;
          p_size: number;
          p_sha256: string;
          p_mime: string;
          p_width?: number;
          p_height?: number;
        };
        Returns: Json;
      };
      stage_frontend_post_command: {
        Args: { p_owner: string; p_request: string; p_digest: string; p_payload: Json };
        Returns: boolean;
      };
      frontend_verification_upload_context: {
        Args: { p_owner: string; p_request: string };
        Returns: Json;
      };
      complete_frontend_verification_upload: {
        Args: {
          p_owner: string;
          p_request: string;
          p_stored_sha256: string;
          p_content_sha256: string;
          p_size: number;
          p_identity?: Json;
          p_risk_score?: number;
        };
        Returns: Json;
      };
      record_post_views: {
        Args: {
          p_post_ids: string[];
          p_device: string;
          p_account?: string;
          p_device_issued_at?: string;
        };
        Returns: Json;
      };
      set_post_like: {
        Args: {
          p_post_id: string;
          p_device: string;
          p_account?: string;
          p_liked?: boolean;
          p_device_issued_at?: string;
        };
        Returns: Json;
      };
      attach_capture_handoff_identity: {
        Args: { p_owner: string; p_token_sha256: string; p_identity: Json };
        Returns: Json;
      };
      register_identity_submission_with_consent: {
        Args: {
          p_case: string;
          p_expected_version: number;
          p_id_artifact: string;
          p_selfie_artifact: string;
          p_fingerprint: string;
          p_identity_key: string;
          p_encrypted_number: Json;
          p_receipt: string;
          p_risk_score: number;
          p_consent_version: string;
        };
        Returns: Json;
      };
      redeem_capture_handoff: {
        Args: { p_token_sha256: string; p_grant_sha256: string; p_signed_in: string };
        Returns: Json;
      };
      capture_handoff_context: {
        Args: { p_grant_sha256: string; p_signed_in: string };
        Returns: Json;
      };
      reserve_handoff_verification_upload: {
        Args: {
          p_grant_sha256: string;
          p_signed_in: string;
          p_request: string;
          p_purpose: string;
          p_digest: string;
          p_browser_liveness_passed?: boolean;
        };
        Returns: Json;
      };
      identity_disclosure_material: {
        Args: { p_disclosure: string; p_staff: string };
        Returns: Json;
      };
      attach_identity_check_session: {
        Args: {
          p_check: string;
          p_session_id: string;
          p_session_url: string;
          p_network_hash: string;
          p_device_kind: string;
        };
        Returns: Json;
      };
      report_identity_check_unavailable: {
        Args: { p_check: string; p_reason: string };
        Returns: Json;
      };
      begin_identity_check_evidence: {
        Args: { p_check: string; p_session_id: string };
        Returns: Json;
      };
      complete_identity_check: {
        Args: {
          p_check: string;
          p_session_id: string;
          p_outcome: string;
          p_reasons?: string[];
          p_id_front?: Json;
          p_selfie?: Json;
          p_identity?: Json;
          p_names?: Json;
          p_risk_score?: number;
        };
        Returns: Json;
      };
      claim_identity_check_deletions: {
        Args: { p_limit: number };
        Returns: Json;
      };
      mark_identity_check_provider_deleted: {
        Args: { p_check: string };
        Returns: Json;
      };
      record_post_activity: {
        Args: { p_post_ids: string[]; p_metrics: string[]; p_device?: string; p_account?: string };
        Returns: Json;
      };
      purge_post_engagement: { Args: Record<never, never>; Returns: Json };
      claim_lost_email_alert: { Args: { p_limit: number }; Returns: Json };
      complete_lost_email_alert: { Args: { p_claim: string; p_sent: boolean }; Returns: boolean };
      prepare_invoice_email: {
        Args: { p_invoice_id: string; p_token_hash: string };
        Returns: Json;
      };
      get_invoice_by_link: { Args: { p_token_hash: string }; Returns: Json };
      save_invoice_billing_by_link: {
        Args: {
          p_token_hash: string;
          p_revision: number;
          p_buyer_name: string;
          p_buyer_address: string;
          p_buyer_registration_number: string | null;
        };
        Returns: Json;
      };
      start_invoice_payment_by_link: {
        Args: {
          p_token_hash: string;
          p_expected_total_cents: number;
          p_cooling_off_consent: boolean;
        };
        Returns: Json;
      };
      complete_frontend_video_upload: {
        Args: {
          p_object_id: string;
          p_size: number;
          p_sha256: string;
          p_mime: string;
          p_duration_ms: number;
          p_facts?: Json;
        };
        Returns: Json;
      };
      claim_video_copy_jobs: { Args: { p_limit: number }; Returns: Json };
      video_copy_claim: { Args: { p_object_id: string; p_claim_token: string }; Returns: Json };
      record_video_copies: {
        Args: {
          p_object_id: string;
          p_claim_token: string;
          p_light: boolean;
          p_converted: boolean;
          p_outcome: string;
        };
        Returns: Json;
      };
      video_copies_health: { Args: Record<PropertyKey, never>; Returns: Json };
      requeue_video_copies: { Args: Record<PropertyKey, never>; Returns: Json };
      claim_withheld_video_moves: { Args: { p_limit: number }; Returns: Json };
      record_video_cover: {
        Args: {
          p_object_id: string;
          p_claim_token: string;
          p_cover_key: string;
          p_size: number;
          p_sha256: string;
          p_width: number;
          p_height: number;
        };
        Returns: Json;
      };
      video_cover_needed: {
        Args: { p_object_id: string; p_claim_token: string };
        Returns: boolean;
      };
      record_withheld_video_move: {
        Args: { p_object_id: string; p_move: string; p_moved: boolean };
        Returns: Json;
      };
    };
  };
};
