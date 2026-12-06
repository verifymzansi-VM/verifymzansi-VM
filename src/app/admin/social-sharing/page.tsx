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
      <ShareList
        id="take-down"
        title="Take down"
        intro="The poster changed their answer to no in the last 30 days. Remove any share of these posts from our accounts."
        empty="Nothing to take down."
        headers={["Post", "Area", "Yes since", "Changed to no"]}
        rows={posts.withdrawnRecently.map((post) => ({
          key: post.postId,
          cells: [
            <span key="post">
              <PostName title={post.title} path={post.publicPath} />
              {post.publicPath === null && (
                <span className="block text-muted-foreground">
                  The post is gone. Reference {post.postId}
                </span>
              )}
            </span>,
            post.area ? AREA_LABELS[post.area] : "—",
            formatSaShortDate(post.sharedSince),
            formatSaShortDate(post.withdrawnAt),
          ],
        }))}
      />
      <ShareList
        id="may-share"
        title="May be shared"
        intro="Live posts whose poster said yes, without an open report or a restricted account. Share only what the post shows publicly; never the poster's phone number, ID or address. Videos wait until the Film and Publication Board registration is in place."
        empty="No posts may be shared right now."
        headers={["Post", "Area", "Yes since"]}
        rows={posts.shareable.map((post) => ({
          key: post.postId,
          cells: [
            <PostName key="post" title={post.title} path={post.publicPath} />,
            AREA_LABELS[post.area],
            formatSaShortDate(post.sharedSince),
          ],
        }))}
      />
    </div>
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
}: {
  id: string;
  title: string;
  intro: string;
  empty: string;
  headers: string[];
  rows: { key: string; cells: React.ReactNode[] }[];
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
        <Card>
          <CardContent className="overflow-x-auto py-4">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  {headers.map((header) => (
                    <th key={header} className="py-1 font-medium">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key} className="border-t">
                    {row.cells.map((cell, index) => (
                      <td key={headers[index]} className="py-2">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </section>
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
