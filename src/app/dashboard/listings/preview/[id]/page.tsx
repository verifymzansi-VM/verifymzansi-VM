import { PostVideo } from "@/components/ui/post-video";
import Link from "next/link";
import Image from "next/image";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  FoundationServerSessionError,
  readFoundationServerSession,
} from "@/lib/foundation/server-session";
import { readRestoredOwnerPost, restoredOwnerPostRow } from "@/lib/foundation/restored-owner-posts";
import { readHeldVideos, withHeldVideos } from "@/lib/foundation/held-videos";
import { HELD_VIDEO_MESSAGES } from "@/lib/media/video-copies";
import { formatZARShort } from "@/lib/utils/format";

export const metadata = { title: "Post preview", robots: { index: false, follow: false } };

export default async function PostPreview({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { api, account } = await readFoundationServerSession().catch((error) => {
    if (error instanceof FoundationServerSessionError && error.status === 401) redirect("/login");
    throw error;
  });
  const post = await readRestoredOwnerPost(api, id);
  if (!post || post.edit_of || post.status === "archived") notFound();
  const row = restoredOwnerPostRow(post, account.account_id);
  if (post.status !== "pending_moderation")
    redirect(`/dashboard/listings?area=${row.area}#post-${post.id}`);
  const held = row.videos.length ? (await readHeldVideos(api, [post.id])).get(post.id) : undefined;
  const item = withHeldVideos(row, post.id, held);
  const editor = { listing: "edit-listing", business: "edit-business", event: "edit-tourism" }[
    post.kind
  ];
  const priceLabel =
    item.price_cents == null
      ? null
      : item.price_cents === 0
        ? post.kind === "event"
          ? "Free entry"
          : "Free"
        : formatZARShort(item.price_cents);
  return (
    <article className="mx-auto max-w-3xl space-y-5">
      <Link className="link-arrow" href={`/dashboard/listings?area=${item.area}&tab=pending`}>
        Back to My posts
      </Link>
      <div className="rounded-xl bg-muted p-4">
        <p className="font-semibold">In review</p>
        <p className="text-sm">
          Only you and the review team can see this post. If you edit it, we’ll review the updated
          version.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="min-w-0 break-words font-display text-3xl font-bold">{item.title}</h1>
        <Button asChild variant="outline">
          <Link href={`/post/${editor}/${id}`}>Edit post</Link>
        </Button>
      </div>
      <p className="text-muted-foreground">
        {[item.location_city, item.location_province].filter(Boolean).join(", ")}
      </p>
      {priceLabel && <p className="font-semibold">{priceLabel}</p>}
      {item.video_status && <p role="status">{HELD_VIDEO_MESSAGES[item.video_status]}</p>}
      {item.videos.map((url, index) => (
        <div key={url} className="relative">
          <PostVideo
            controls
            playsInline
            preload="metadata"
            aria-label={`${item.title} video ${index + 1}`}
            poster={index === 0 ? item.photos[0] : undefined}
            className="max-h-[60vh] w-full rounded-xl bg-black object-contain"
            src={url}
          />
        </div>
      ))}
      {item.photos.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {item.photos.map((src, index) => (
            <Image
              key={src}
              unoptimized
              src={src}
              width={640}
              height={480}
              alt={`${item.title} image ${index + 1}`}
              className="max-h-80 w-auto max-w-full rounded-xl object-contain"
            />
          ))}
        </div>
      )}
      <p className="whitespace-pre-line break-words">{item.description}</p>
    </article>
  );
}
