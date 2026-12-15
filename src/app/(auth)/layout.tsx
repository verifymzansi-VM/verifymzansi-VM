import { AuthShell } from "@/components/auth/auth-shell";
import { VERIFY_MZANSI_SITE_DESCRIPTION } from "@/lib/seo/public-categories";

export const metadata = {
  title: "Account",
  description: VERIFY_MZANSI_SITE_DESCRIPTION,
  robots: { index: false, follow: false },
};

/** Auth shell: see `AuthShell`. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <AuthShell>{children}</AuthShell>;
}
