// Stand-in for every page under src/app/dev in the Cloudflare build
// (next.config.js). Those design previews answer 404 on the hosted site, so
// their code and sample posts stay out of the size-limited main Worker.
import { notFound } from "next/navigation";

export default function DevPageNotIncluded() {
  notFound();
}
