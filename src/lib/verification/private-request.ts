/** Never forward a verification body, link or staff claim through a redirect. */
export const privateRequest = {
  mode: "same-origin",
  credentials: "same-origin",
  cache: "no-store",
  redirect: "error",
  referrerPolicy: "no-referrer",
} as const satisfies RequestInit;
