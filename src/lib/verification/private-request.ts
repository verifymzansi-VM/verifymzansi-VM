/** Never forward a verification body, link or staff claim through a redirect. */
export const privateRequest = {
  mode: "same-origin",
  credentials: "same-origin",
  cache: "no-store",
  redirect: "error",
  // WebKit also strips the POST Origin under no-referrer. Keep the origin
  // required by the mutation guard without including paths or query strings.
  referrerPolicy: "strict-origin",
} as const satisfies RequestInit;
