import type { Metadata } from "next";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";

export const metadata: Metadata = {
  // A plain title here would stop the site's "| VerifyMzansi" suffix reaching
  // the pages below; repeat the root template so every page keeps it.
  title: { default: "Tourism & Events", template: "%s | VerifyMzansi" },
  description:
    "Browse South African places to visit, accommodation, restaurants, tours, experiences, venues, and events on VerifyMzansi.",
};

export default function TourismEventsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main id="main-content" className="flex-1 scroll-mt-24">
        {children}
      </main>
      <Footer />
    </div>
  );
}
