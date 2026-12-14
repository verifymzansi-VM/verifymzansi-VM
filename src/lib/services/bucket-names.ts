/** The R2 bucket for public files (served by the media host). */
export const publicBucket = (environment: Record<string, string | undefined> = process.env) =>
  environment.R2_PUBLIC_BUCKET || "verifymzansi-public";

/** The R2 bucket for private files (never served by the media host). */
export const privateBucket = (environment: Record<string, string | undefined> = process.env) =>
  environment.R2_PRIVATE_BUCKET || "verifymzansi-private";

/** Keep the production and staging media hosts separate from document storage. */
export function bucketsSeparated(environment: Record<string, string | undefined> = process.env) {
  const media = publicBucket(environment);
  const documents = privateBucket(environment);
  return (
    media !== documents &&
    !/^verifymzansi-public(-staging)?$/.test(documents) &&
    !/^verifymzansi-private(-staging)?$/.test(media)
  );
}
