import type { ReactNode } from "react";

// The page itself runs in the browser, so its tab title is set here, in full:
// the shell layout above has its own title, which stops the site-wide ending.
export const metadata = { title: "Forgot your password | VerifyMzansi" };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
