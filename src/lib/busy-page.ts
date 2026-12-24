/** The policy the busy page needs: its own style attributes and nothing else. */
export const BUSY_PAGE_POLICY =
  "default-src 'none'; style-src-attr 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

/** The page a person sees when one browser or network opened too many pages in
 * a minute. Plain HTML without scripts, files or database reads, so showing it
 * costs almost nothing. Nothing from the request is put in it. */
export const BUSY_PAGE_HTML = `<!doctype html>
<html lang="en-ZA">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>One moment, please | VerifyMzansi</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#06331f;color:#ffffff;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif">
<main style="max-width:28rem;padding:2rem 1.5rem;text-align:center">
<p style="margin:0;font-size:1.125rem;font-weight:700;color:#ffc72c">VerifyMzansi</p>
<h1 style="margin:1rem 0 0;font-size:1.75rem;line-height:1.25">One moment, please</h1>
<p style="margin:1rem 0 0;font-size:1rem;line-height:1.6">Many pages were opened from your network in a short time. Nothing is wrong with your account. Wait one minute, then refresh this page.</p>
<p style="margin:1.5rem 0 0"><a href="/" style="display:inline-block;padding:.75rem 1.5rem;border-radius:999px;background:#ffc72c;color:#06331f;font-weight:700;text-decoration:none">Go to the home page</a></p>
</main>
</body>
</html>`;
