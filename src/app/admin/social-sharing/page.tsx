import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Download, Video } from "lucide-react";
import { requireStaff } from "@/lib/auth/require-staff";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { foundationServerPublicApi } from "@/lib/foundation/server-public";
import {
  readShareablePosts,
  type ShareablePost,
  type ShareablePosts,
} from "@/lib/foundation/social-share-staff";
import {
  readSocialSharePostings,
  type SocialSharePostings,
} from "@/lib/foundation/social-share-postings";
import {
  readSocialShareKit,
  type SocialShareFile,
  type SocialShareKit,
} from "@/lib/foundation/social-share-kit";
import { FoundationStaffCommandError } from "@/lib/foundation/staff-command";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";
import { createLogger } from "@/lib/utils/logger";
import { formatSaShortDate } from "@/lib/utils/format";
import {
  SOCIAL_AREA_LABELS,
  SOCIAL_PLATFORMS,
  buildSocialCaption,
  captionCautionNote,
  postedLine,
  socialPostLink,
  type PostingMark,
  type SocialPlatform,
} from "@/lib/admin/social-sharing";
import { CaptionBox, CopyButton, PostingButtons } from "./social-sharing-client";

export const metadata = {
  title: "Social sharing — Admin",
  description: "Posts whose posters said we may share them on our social media.",
};

const PATH = "/admin/social-sharing";
/** Cards per page: each card reads its post's public page (two reads). */
const PAGE_SIZE = 12;
const VIDEO_NOTE = "Post videos only once the Film and Publication Board registration is in place.";
const CHECK_NOTE =
  "Before posting, check every photo and video frame for phone numbers, ID documents, number plates and addresses.";

type Marks = Partial<Record<SocialPlatform, PostingMark>>;

/** Posts we may share on our social media, with what staff need to post each
 * one on our accounts, and shares to take down (social media plan, staff page;
 * the posting tool approved by the owner on 6 December 2026). */
export default async function SocialSharingPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  await requireStaff("social:share");
  let posts: ShareablePosts;
  let postings: SocialSharePostings;
  try {
    const { api } = await readFoundationServerSession();
    [posts, postings] = await Promise.all([readShareablePosts(api), readSocialSharePostings(api)]);
  } catch (error) {
    if (error instanceof FoundationStaffCommandError && error.mfaRequired)
      redirect(staffVerifyHref("/staff/two-step", PATH));
    createLogger("SocialSharingPage").error("Shareable posts read failed");
    return (
      <div className="space-y-6">
        <Header />
        <p role="alert">
          Shareable posts could not be loaded. Refresh to try again. Do not share a post until this
          list loads.
        </p>
      </div>
    );
  }

  const marks = new Map<string, Marks>();
  // The marks' public path is null once a post is no longer publicly shown.
  const markedPath = new Map<string, string | null>();
  for (const item of postings.items) {
    markedPath.set(item.postId, item.publicPath);
    const post = marks.get(item.postId) ?? {};
    post[item.platform] = {
      postedAt: item.postedAt,
      by: item.postedByName,
      byMe: item.postedByMe,
    };
    marks.set(item.postId, post);
  }
  const withdrawnIds = new Set(posts.withdrawnRecently.map((post) => post.postId));
  const shareableIds = new Set(posts.shareable.map((post) => post.postId));
  // Posts still on our accounts that may no longer be shared for another
  // reason: deleted, hidden, reported, a restricted account, or a change to no
  // more than 30 days ago.
  const stillUp = new Map<string, (typeof postings.items)[number]>();
  for (const item of postings.items)
    if (!item.shareable && !withdrawnIds.has(item.postId) && !shareableIds.has(item.postId))
      stillUp.set(item.postId, stillUp.get(item.postId) ?? item);

  const raw = (await searchParams).page;
  const pages = Math.max(1, Math.ceil(posts.shareable.length / PAGE_SIZE));
  const requested = Number(Array.isArray(raw) ? raw[0] : raw);
  const page = Number.isInteger(requested) && requested >= 1 && requested <= pages ? requested : 1;
  const onPage = posts.shareable.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const publicApi = onPage.length ? foundationServerPublicApi() : null;
  const kits = await Promise.allSettled(
    onPage.map((post) => readSocialShareKit(publicApi!, post.postId))
  );
  if (kits.some((kit) => kit.status === "rejected"))
    createLogger("SocialSharingPage").warn("Shared post details unavailable", {
      failed: kits.filter((kit) => kit.status === "rejected").length,
    });

  return (
    <div className="space-y-6">
      <Header />
      {posts.truncated && (
        <p className="text-sm text-muted-foreground">
          Showing the newest 500 in a list; older ones are not shown.
        </p>
      )}
      {postings.truncated && (
        <p className="text-sm text-muted-foreground">
          Showing 2,000 posts and accounts marked as posted: every share to take down first, then
          the newest. Older marks of posts that may still be shared are not shown.
        </p>
      )}
      <ShareList
        id="take-down"
        title="Take down"
        intro="The poster changed their answer to no in the last 30 days. Remove any share of these posts from the accounts named, then record it."
        empty={
          stillUp.size
            ? "No poster changed their answer to no in the last 30 days."
            : "Nothing to take down."
        }
        headers={["Post", "Area", "Yes since", "Changed to no", "On our accounts"]}
        rows={posts.withdrawnRecently.map((post) => ({
          key: post.postId,
          cells: [
            <TakeDownPost
              key="post"
              postId={post.postId}
              title={post.title}
              path={markedPath.has(post.postId) ? markedPath.get(post.postId)! : post.publicPath}
            />,
            post.area ? SOCIAL_AREA_LABELS[post.area] : "—",
            formatSaShortDate(post.sharedSince),
            formatSaShortDate(post.withdrawnAt),
            <StillOn
              key="accounts"
              postId={post.postId}
              title={postLabel(post.postId, post.title)}
              marks={marks.get(post.postId) ?? {}}
            />,
          ],
        }))}
      >
        {stillUp.size > 0 && (
          <div className="space-y-3">
            <h3 className="font-semibold">Still on our accounts</h3>
            <p className="text-sm text-muted-foreground">
              These posts may no longer be shared: deleted, hidden, ended or expired, under review,
              or changed to no earlier. Remove them from the accounts named, then record it.
            </p>
            <Table
              headers={["Post", "Area", "On our accounts"]}
              rows={[...stillUp.values()].map((item) => ({
                key: item.postId,
                cells: [
                  <TakeDownPost
                    key="post"
                    postId={item.postId}
                    title={item.title}
                    path={item.publicPath}
                  />,
                  item.area ? SOCIAL_AREA_LABELS[item.area] : "—",
                  <StillOn
                    key="accounts"
                    postId={item.postId}
                    title={postLabel(item.postId, item.title)}
                    marks={marks.get(item.postId) ?? {}}
                  />,
                ],
              }))}
            />
          </div>
        )}
      </ShareList>
      <section aria-labelledby="may-share" className="space-y-3">
        <h2 id="may-share" className="text-lg font-semibold">
          May be shared
        </h2>
        <p className="text-sm text-muted-foreground">
          Live posts whose poster said yes, without an open report or a restricted account. Share
          only what the post shows publicly; never the poster&apos;s phone number, ID or address.
          Videos wait until the Film and Publication Board registration is in place.
        </p>
        {onPage.length === 0 ? (
          <p className="text-sm text-muted-foreground">No posts may be shared right now.</p>
        ) : (
          <ul className="space-y-4">
            {onPage.map((post, index) => {
              const kit = kits[index];
              return (
                <li key={post.postId}>
                  <ShareCard
                    post={post}
                    kit={kit.status === "fulfilled" ? kit.value : null}
                    marks={marks.get(post.postId) ?? {}}
                  />
                </li>
              );
            })}
          </ul>
        )}
        {pages > 1 && <Pager page={page} pages={pages} />}
      </section>
    </div>
  );
}

/** One post that may be shared: its photos and videos, caption, links and
 * where it was posted. */
function ShareCard({
  post,
  kit,
  marks,
}: {
  post: ShareablePost;
  kit: SocialShareKit | null;
  marks: Marks;
}) {
  const title = post.title ?? kit?.title ?? "Untitled post";
  const links = Object.fromEntries(
    SOCIAL_PLATFORMS.map((platform) => [platform.id, socialPostLink(post.publicPath, platform.id)])
  ) as Record<SocialPlatform, string>;
  const priceOn = new Date();
  const built = kit
    ? SOCIAL_PLATFORMS.map((platform) =>
        buildSocialCaption(
          { title: kit.title, area: post.area, city: kit.city, price: kit.price, priceOn },
          links[platform.id]
        )
      )
    : null;
  const posted = SOCIAL_PLATFORMS.filter((platform) => marks[platform.id]);
  return (
    <Card>
      <CardContent className="space-y-5 py-4">
        <div className="space-y-1">
          <h3 className="text-base font-semibold">
            <PostName title={title} path={post.publicPath} touch />
          </h3>
          <p className="text-sm text-muted-foreground">
            {SOCIAL_AREA_LABELS[post.area]} · Yes since {formatSaShortDate(post.sharedSince)}
          </p>
          <p className="text-sm">
            {posted.length
              ? posted.map((platform) => postedLine(platform.id, marks[platform.id]!)).join(" · ")
              : "Not posted on our accounts yet."}
          </p>
        </div>

        {kit === null ? (
          <p className="text-sm text-muted-foreground">
            Photos, videos and the caption could not be loaded. Open the post to check it, then
            reload this page.
          </p>
        ) : (
          <>
            <Files title={title} kit={kit} />
            <div className="space-y-2">
              <h4 className="text-sm font-medium">Caption</h4>
              <CaptionBox
                title={title}
                captions={
                  Object.fromEntries(
                    SOCIAL_PLATFORMS.map((platform, index) => [platform.id, built![index].caption])
                  ) as Record<SocialPlatform, string>
                }
              />
              {built![0].cautions.map((caution) => (
                <p
                  key={`${caution.field}-${caution.word}`}
                  className="text-sm text-amber-800 dark:text-amber-300"
                >
                  {captionCautionNote(caution)}
                </p>
              ))}
            </div>
          </>
        )}

        <div className="space-y-2">
          <h4 className="text-sm font-medium">Links</h4>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {SOCIAL_PLATFORMS.map((platform) => (
              <CopyButton
                key={platform.id}
                text={links[platform.id]}
                label={`Copy ${platform.label} link`}
                accessibleLabel={`Copy ${platform.label} link for ${title}`}
              />
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <h4 className="text-sm font-medium">Posted on our accounts</h4>
          <PostingButtons postId={post.postId} title={title} marks={marks} mode="share" />
        </div>
      </CardContent>
    </Card>
  );
}

/** The post's public photos and videos, each with a Download button. */
function Files({ title, kit }: { title: string; kit: SocialShareKit }) {
  if (!kit.photos.length && !kit.videos.length)
    return <p className="text-sm text-muted-foreground">This post has no photos or videos.</p>;
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium">Photos and videos</h4>
      <p className="text-sm text-muted-foreground">{CHECK_NOTE}</p>
      {kit.videos.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Video downloads use the best quality stored for this post. Check that the post is still
          approved here before publishing. <span>{VIDEO_NOTE}</span>
        </p>
      )}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {[...kit.photos, ...kit.videos].map((file) => (
          <li key={`${file.kind}-${file.position}`} className="space-y-2">
            <Preview title={title} file={file} />
            <a
              href={file.downloadHref}
              download
              aria-label={`Download ${file.kind} ${file.position} of ${title}`}
              className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-input bg-card px-3 text-sm font-medium text-foreground hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Download
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Preview({ title, file }: { title: string; file: SocialShareFile }) {
  if (file.kind === "video")
    return (
      <div className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg bg-muted text-sm text-muted-foreground">
        <Video className="h-6 w-6" aria-hidden="true" />
        Video {file.position}
      </div>
    );
  return (
    <Image
      src={file.href}
      alt={`Photo ${file.position} of ${title}`}
      width={file.width ?? 400}
      height={file.height ?? 400}
      sizes="(min-width: 1024px) 200px, 45vw"
      className="aspect-square w-full rounded-lg bg-muted object-contain"
    />
  );
}

/** Where a post still is, with a button per account to record its removal. */
function StillOn({ postId, title, marks }: { postId: string; title: string; marks: Marks }) {
  const on = SOCIAL_PLATFORMS.filter((platform) => marks[platform.id]);
  if (!on.length) return <span className="text-muted-foreground">Not posted on our accounts</span>;
  return (
    <div className="space-y-1">
      <ul className="text-sm">
        {on.map((platform) => (
          <li key={platform.id}>{postedLine(platform.id, marks[platform.id]!)}</li>
        ))}
      </ul>
      <PostingButtons postId={postId} title={title} marks={marks} mode="take-down" />
    </div>
  );
}

function Pager({ page, pages }: { page: number; pages: number }) {
  const link =
    "inline-flex min-h-11 items-center rounded-lg border border-input bg-card px-4 text-sm font-medium hover:bg-muted/70";
  return (
    <nav aria-label="May be shared pages" className="flex flex-wrap items-center gap-3">
      {page > 1 && (
        <Link href={`${PATH}?page=${page - 1}`} className={link}>
          Previous
        </Link>
      )}
      <span className="text-sm text-muted-foreground">
        Page {page} of {pages}
      </span>
      {page < pages && (
        <Link href={`${PATH}?page=${page + 1}`} className={link}>
          Next
        </Link>
      )}
    </nav>
  );
}

/** One list of posts: its heading, a line on what to do, and a table or an
 * empty line. */
function ShareList({
  id,
  title,
  intro,
  empty,
  headers,
  rows,
  children,
}: {
  id: string;
  title: string;
  intro: string;
  empty: string;
  headers: string[];
  rows: { key: string; cells: React.ReactNode[] }[];
  children?: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      <p className="text-sm text-muted-foreground">{intro}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <Table headers={headers} rows={rows} />
      )}
      {children}
    </section>
  );
}

function Table({
  headers,
  rows,
}: {
  headers: string[];
  rows: { key: string; cells: React.ReactNode[] }[];
}) {
  return (
    <Card>
      <CardContent className="overflow-x-auto py-4">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr>
              {headers.map((header) => (
                <th key={header} scope="col" className="py-1 pr-3 font-medium">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-t align-top">
                {row.cells.map((cell, index) => (
                  <td key={headers[index]} className="py-2 pr-3">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

/** A post's name in the take-down lists: a deleted post has no title, so its
 * buttons are named by its reference. */
function postLabel(postId: string, title: string | null) {
  return title ?? `Deleted post ${postId}`;
}

/** A post to take down: its link while it is public, otherwise why not. */
function TakeDownPost({
  postId,
  title,
  path,
}: {
  postId: string;
  title: string | null;
  path: string | null;
}) {
  return (
    <span>
      <PostName title={title} path={path} />
      {path === null && (
        <span className="block text-muted-foreground">
          {title === null ? "The post is gone." : "The post is no longer public."} Reference{" "}
          {postId}
        </span>
      )}
    </span>
  );
}

function PostName({
  title,
  path,
  touch = false,
}: {
  title: string | null;
  path: string | null;
  /** At least 44 px tall, for a link that stands alone. */
  touch?: boolean;
}) {
  const name = title ?? "Untitled post";
  if (!path) return <span>{name}</span>;
  return (
    <Link
      href={path}
      target="_blank"
      rel="noopener"
      className={`font-medium text-primary underline underline-offset-2${touch ? " inline-flex min-h-11 items-center" : ""}`}
    >
      {name} <span className="sr-only">(opens in a new tab)</span>
    </Link>
  );
}

function Header() {
  return (
    <PageHeader
      title="Social sharing"
      description="Posts whose posters said we may share them on our social media, what to post on our accounts, and shares to take down. Posters change their answer in their dashboard."
      breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Social sharing" }]}
    />
  );
}
