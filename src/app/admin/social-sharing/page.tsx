import Link from "next/link";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth/require-staff";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readShareablePosts, type ShareablePosts } from "@/lib/foundation/social-share-staff";
import { FoundationStaffCommandError } from "@/lib/foundation/staff-command";
import { staffVerifyHref } from "@/lib/auth/staff-mfa-links";
import { createLogger } from "@/lib/utils/logger";
import { formatSaShortDate } from "@/lib/utils/format";

export const metadata = {
  title: "Social sharing — Admin",
  description: "Posts whose posters said we may share them on our social media.",
};

const PATH = "/admin/social-sharing";

const AREA_LABELS = {
  market: "Mzansi Market",
  business: "Mzansi Business",
  tourism_events: "Tourism & Events",
} as const;

/** Posts we may share on our social media, and shares to take down
 * (social media plan, staff page), read only. */
export default async function SocialSharingPage() {
  await requireStaff("social:share");
  let posts: ShareablePosts;
  try {
    const { api } = await readFoundationServerSession();
    posts = await readShareablePosts(api);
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
  return (
    <div className="space-y-6">
      <Header />
      {posts.truncated && (
        <p className="text-sm text-muted-foreground">
          Showing the newest 500 in a list; older ones are not shown.
        </p>
      )}
      <section aria-labelledby="take-down" className="space-y-3">
        <h2 id="take-down" className="text-lg font-semibold">
          Take down
        </h2>
        <p className="text-sm text-muted-foreground">
          The poster changed their answer to no in the last 30 days. Remove any share of these posts
          from our accounts.
        </p>
        {posts.withdrawnRecently.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing to take down.</p>
        ) : (
          <Card>
            <CardContent className="overflow-x-auto py-4">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1 font-medium">Post</th>
                    <th className="py-1 font-medium">Area</th>
                    <th className="py-1 font-medium">Yes since</th>
                    <th className="py-1 font-medium">Changed to no</th>
                  </tr>
                </thead>
                <tbody>
                  {posts.withdrawnRecently.map((post) => (
                    <tr key={post.postId} className="border-t">
                      <td className="py-2">
                        <PostName title={post.title} path={post.publicPath} />
                        {post.publicPath === null && (
                          <span className="block text-muted-foreground">
                            The post is gone. Reference {post.postId}
                          </span>
                        )}
                      </td>
                      <td className="py-2">{post.area ? AREA_LABELS[post.area] : "—"}</td>
                      <td className="py-2">{formatSaShortDate(post.sharedSince)}</td>
                      <td className="py-2">{formatSaShortDate(post.withdrawnAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        )}
      </section>
      <section aria-labelledby="may-share" className="space-y-3">
        <h2 id="may-share" className="text-lg font-semibold">
          May be shared
        </h2>
        <p className="text-sm text-muted-foreground">
          Live posts whose poster said yes, without an open report or a restricted account. Share
          only what the post shows publicly; never the poster&apos;s phone number, ID or address.
          Videos wait until the Film and Publication Board registration is in place.
        </p>
        {posts.shareable.length === 0 ? (
          <p className="text-sm text-muted-foreground">No posts may be shared right now.</p>
        ) : (
          <Card>
            <CardContent className="overflow-x-auto py-4">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1 font-medium">Post</th>
                    <th className="py-1 font-medium">Area</th>
                    <th className="py-1 font-medium">Yes since</th>
                  </tr>
                </thead>
                <tbody>
                  {posts.shareable.map((post) => (
                    <tr key={post.postId} className="border-t">
                      <td className="py-2">
                        <PostName title={post.title} path={post.publicPath} />
                      </td>
                      <td className="py-2">{AREA_LABELS[post.area]}</td>
                      <td className="py-2">{formatSaShortDate(post.sharedSince)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        )}
      </section>
    </div>
  );
}

function PostName({ title, path }: { title: string | null; path: string | null }) {
  const name = title ?? "Untitled post";
  if (!path) return <span>{name}</span>;
  return (
    <Link
      href={path}
      target="_blank"
      rel="noopener"
      className="font-medium text-primary underline underline-offset-2"
    >
      {name} <span className="sr-only">(opens in a new tab)</span>
    </Link>
  );
}

function Header() {
  return (
    <PageHeader
      title="Social sharing"
      description="Posts whose posters said we may share them on our social media, and shares to take down. Posters change their answer in their dashboard."
      breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Social sharing" }]}
    />
  );
}
