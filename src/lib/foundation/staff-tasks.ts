import "server-only";
import { PARTNER_MIN_PAYOUT_CENTS } from "../partners/partner-agreement";
import type { StaffTask } from "../services/staff-dashboard";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import { readStaffOzowRefunds } from "./ozow-refunds";
import { readStaffPackageInvoiceRequests } from "./package-invoices";
import { readRestoredPartnerAdmin } from "./partners";
import { readSocialSharePostings } from "./social-share-postings";
import { readFoundationStaffRegistrations } from "./staff-organisations";
import { readStaffPackages } from "./staff-packages";
import {
  readStaffBankTransfersExpired,
  readStaffBankTransfersWaiting,
  readStaffPaymentList,
} from "./staff-payments";
import { readOperationsHealth } from "./staff-waiting-reads";

type Counts = Partial<Record<StaffTask, number | null>>;

/** One read: the capabilities it takes, and the figures it gives. */
type TaskRead = {
  needs: readonly string[];
  tasks: readonly StaffTask[];
  read: (api: FoundationAuthenticatedApi, actorId: string) => Promise<Counts>;
};

/** Each figure is counted the way its own page counts it. */
const TASK_READS: readonly TaskRead[] = [
  {
    needs: ["payments:view"],
    tasks: ["payments_not_delivered", "refunds_to_approve"],
    read: async (api) => {
      const list = await readStaffPaymentList(api, 1, "awaiting_approval");
      return {
        payments_not_delivered: list.needs_attention,
        refunds_to_approve: list.awaiting_approval,
      };
    },
  },
  {
    needs: ["payments:view"],
    tasks: ["refunds_failed"],
    read: async (api) => ({
      refunds_failed: (await readStaffOzowRefunds(api, [])).attention.length,
    }),
  },
  {
    // The figure comes from Operations health, but it is a payment figure too.
    needs: ["audit:view", "payments:view"],
    tasks: ["payment_problems"],
    read: async () => ({ payment_problems: (await readOperationsHealth()).payments.problems }),
  },
  {
    needs: ["payments:view"],
    tasks: ["transfers_to_confirm"],
    read: async (api) => ({
      transfers_to_confirm: (await readStaffBankTransfersWaiting(api)).waiting,
    }),
  },
  {
    needs: ["payments:view"],
    tasks: ["transfers_expired"],
    read: async (api) => ({
      transfers_expired: (await readStaffBankTransfersExpired(api)).unresolved,
    }),
  },
  {
    needs: ["payments:view"],
    tasks: ["package_invoices"],
    read: async (api) => ({
      package_invoices: (await readStaffPackageInvoiceRequests(api)).items.length,
    }),
  },
  {
    needs: ["payments:view"],
    tasks: ["package_problems"],
    // An unpaid invoice waits on the customer, not on staff.
    read: async (api) => ({
      package_problems: (await readStaffPackages(api)).filter((item) =>
        item.problems.some((problem) => problem !== "invoice_unpaid")
      ).length,
    }),
  },
  {
    needs: ["organisation:manage"],
    tasks: ["registrations"],
    read: async (api) => ({
      registrations: (await readFoundationStaffRegistrations(api)).filter(
        (item) => item.status === "submitted"
      ).length,
    }),
  },
  {
    needs: ["partner:manage"],
    tasks: ["partners_to_activate", "partner_payouts"],
    read: async (api, actorId) => {
      const { partners } = await readRestoredPartnerAdmin(api, actorId);
      return {
        partners_to_activate: partners.filter(
          (partner) => partner.status === "pending" && partner.agreement_accepted_at
        ).length,
        partner_payouts: partners.filter(
          (partner) => Number(partner.due_cents) >= PARTNER_MIN_PAYOUT_CENTS
        ).length,
      };
    },
  },
  {
    needs: ["social:share"],
    tasks: ["social_take_down"],
    // One post can be on several of our accounts.
    read: async (api) => ({
      social_take_down: new Set(
        (await readSocialSharePostings(api)).items
          .filter((item) => !item.shareable)
          .map((item) => item.postId)
      ).size,
    }),
  },
];

/**
 * The work that has no queue of its own, counted for a viewer with these
 * capabilities. Figures they may not see are never asked for and are left out;
 * one that could not be read is null, never zero. Null when none is theirs.
 */
export async function readStaffTasks(
  api: FoundationAuthenticatedApi,
  actorId: string,
  capabilities: readonly string[]
): Promise<Counts | null> {
  const theirs = TASK_READS.filter((read) => read.needs.every((c) => capabilities.includes(c)));
  if (theirs.length === 0) return null;
  const counts = await Promise.all(
    theirs.map((read) =>
      read
        .read(api, actorId)
        .catch((): Counts => Object.fromEntries(read.tasks.map((key) => [key, null])))
    )
  );
  return Object.assign({}, ...counts) as Counts;
}
