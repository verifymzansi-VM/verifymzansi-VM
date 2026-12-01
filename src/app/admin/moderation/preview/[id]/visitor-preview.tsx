import {
  ListingDetailContent,
  type ListingDetailRecord,
} from "@/components/listings/listing-detail-content";
import { BusinessLayoutRouter } from "@/components/business/layouts/business-layout-router";
import type { BusinessDetailRecord } from "@/components/business/business-detail-content";
import {
  PromotionDetailContent,
  type PromotionDetailRecord,
} from "@/components/listings/promotion-detail-content";
import type { ModerationItem } from "@/components/admin/moderation/moderation-preview-panel";

/**
 * Finding 271: a claimed post exactly as visitors will see it, for the staff
 * member who holds its claim. It reads the claimed review data the queue
 * already gives (no new command); without the caller's own live claim there
 * is nothing to show. Contact buttons and view counting are off.
 */
export function visitorPreview(item: ModerationItem) {
  const name = item.owner_name ?? null;
  if (item.contentType === "business")
    return (
      <BusinessLayoutRouter
        business={item as unknown as BusinessDetailRecord}
        trustLevel={null}
        ownerProfile={{ display_name: name }}
        promotions={[]}
        showPromotions={false}
        showPublicActions={false}
      />
    );
  if (item.contentType === "promotion")
    return (
      <PromotionDetailContent
        promotion={item as unknown as PromotionDetailRecord}
        advertiserProfile={{ display_name: name, phone: null, masked_phone_public: null }}
        linkedBusiness={null}
        showContactActions={false}
        trackView={false}
      />
    );
  return (
    <ListingDetailContent
      listing={item as unknown as ListingDetailRecord}
      seller={{
        display_name: name,
        location_province: item.location_province ?? null,
        location_city: item.location_city ?? null,
        account_verification_status: null,
      }}
      showContactActions={false}
      showSimilarListings={false}
      trackView={false}
    />
  );
}
