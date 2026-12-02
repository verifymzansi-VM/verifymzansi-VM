/** The R2 bucket for public files (served by the media host). */
export const publicBucket = (environment: NodeJS.ProcessEnv = process.env) =>
  environment.R2_PUBLIC_BUCKET || "verifymzansi-public";

/** The R2 bucket for private files (never served by the media host). */
export const privateBucket = (environment: NodeJS.ProcessEnv = process.env) =>
  environment.R2_PRIVATE_BUCKET || "verifymzansi-private";
