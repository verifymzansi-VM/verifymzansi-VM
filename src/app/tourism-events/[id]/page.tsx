import type { Metadata } from "next";
import {
  generatePromotionDetailMetadata,
  PromotionDetailPageContent,
} from "@/app/(marketplace)/_lib/promotion-detail-page-content";
import {
  BusinessDetailPageContent,
  generateBusinessDetailMetadata,
} from "@/app/(marketplace)/mzansi-business/_lib/business-detail-page-content";
import { restoredPublicDetail } from "@/lib/foundation/marketplace-server";

interface TourismEventDetailPageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: TourismEventDetailPageProps): Promise<Metadata> {
  const { id } = await params;
  const post = await restoredPublicDetail(id);

  if (post?.kind === "business") {
    const businessMetadata = await generateBusinessDetailMetadata(id, "tourism");
    if (businessMetadata) {
      return businessMetadata;
    }
  }

  return generatePromotionDetailMetadata(id);
}

export default async function TourismEventDetailPage({ params }: TourismEventDetailPageProps) {
  const { id } = await params;
  const post = await restoredPublicDetail(id);

  if (post?.kind === "business") {
    const businessPage = await BusinessDetailPageContent({
      id,
      section: "tourism",
      notFoundOnMissing: false,
    });
    if (businessPage) {
      return businessPage;
    }
  }

  return await PromotionDetailPageContent({ id });
}
