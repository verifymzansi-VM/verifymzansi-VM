# Social media guide

Internal guide for whoever runs VerifyMzansi's official social media accounts.
It follows the social media plan the owner approved on 5 December 2026. The
legal points are research-based recommendations the owner accepted, not legal
advice. Sharing questions go to the Information Officer.

The images, sizes, approved profile copy and caption templates are in the social
media kit (`public/social/social-media-export.html`, served at
`/social/social-media-export.html` and hidden from search).

## Our accounts

These four only. We have no other official account, and the website links to no
other platform.

| Platform  | Account name   | Address                                                |
| --------- | -------------- | ------------------------------------------------------ |
| Facebook  | VerifyMzansi   | https://www.facebook.com/profile.php?id=61578385445302 |
| Instagram | @verify.mzansi | https://www.instagram.com/verify.mzansi/               |
| TikTok    | @verifymzansi  | https://www.tiktok.com/@verifymzansi                   |
| YouTube   | @VerifyMzansi  | https://www.youtube.com/@verifymzansi                  |

The website's copy of these addresses is `src/lib/official-social-links.ts`.

Pin this on every account: "VerifyMzansi will never ask you for payment or ID
documents in messages."

## Channels

- **Facebook:** customer posts, stays, tourism, events and markets, plus launch
  and platform updates, and a pinned intro post.
- **Instagram:** the same, as Reels and carousels, with the bio link to the
  site.
- **TikTok:** 15–60 second vertical clips.
- **YouTube:** presenter-led interviews with clients about their businesses,
  products and services; programmes and updates on tourism, business, events and
  markets; platform topics (how the checks work, safe trading, scams); important
  updates; Shorts cut from interviews.

## Content pillars

1. Customer posts.
2. Stays and tourism.
3. Events and markets.
4. Interviews and programmes.
5. How VerifyMzansi works.
6. Safe trading and scams.
7. Platform and launch updates.
8. Community stories.

## Consent rules

Posters choose yes or no to sharing when they submit a post, and can change it
in their dashboard. Nothing is preselected, and a missing answer counts as no.

- **Share only posts whose answer is Yes and that are live and approved.** Check
  the staff page Social sharing (`/admin/social-sharing`, admins only; it reads
  `api.list_shareable_posts`) on the day you share, and take down every post in
  its "Take down" list. Until that page is live, share a customer's post only
  with their written consent.
- **Never add** a phone number, email address, ID number, selfie, home address
  or special personal information (for example health, religion or biometric
  details).
- **Check every photo and every video frame** for phone numbers, ID documents,
  number plates and home addresses. The posting form asks posters to show their
  number on screen in videos. Crop, blur or skip.
- **Children:** never share content in which a child can be identified.
- **Objections:** if anyone shown objects, remove the share at once and log it.
- **Interviews:** a signed release from everyone who appears (template below).
- **Music:** only the platforms' licensed libraries.
- **Editing:** you may crop, shorten and caption a post, and credit the
  business, but never change its meaning.

## Wording

- Use "from ID-reviewed posters", "ID reviewed", "CIPC registered (optional)"
  and "Seen by VerifyMzansi".
- Never use "verified", "trusted", "guaranteed" or "safe" about a business.
- Every customer share says "Listed on VerifyMzansi".
- **Prices:** "Price as at [date]", or leave them out.
- **Labels:** add "#ad" or the platform's paid-partnership label whenever the
  customer paid anything for that share, interview or programme. If in doubt,
  add "#ad".
- **Video:** none on any account until the Film and Publication Board
  registration is done.

## Publication log

Keep a log of every share. Only admins can open it (where it lives is still open
with the owner).

- Record the post id, platform, URL, date published and date removed. No account
  id.
- Delete entries 12 months after the share is removed.
- For a data request, search the log by the member's post ids.

## Removals

- When a poster switches to No, asks for removal, the post ends or the account
  closes, remove the share within 5 working days and log it.
- **Twice a week**, compare the log with `api.list_shareable_posts`, remove
  anything no longer listed, and act on every `withdrawn_recently` entry.
- Restricted members object through `/dsar`; staff remove their shares within 5
  working days.

## Links and measurement

Tag every link to the site:

```text
?utm_source=<platform>&utm_medium=social&utm_campaign=<name>
```

Platform names are `facebook`, `instagram`, `tiktok` and `youtube`. Campaign
names are lower case, with words joined by hyphens, for example
`https://verifymzansi.com/?utm_source=instagram&utm_medium=social&utm_campaign=launch`.
Visits from the platforms also count as social without tags.

## Comments and direct messages

- Point account and payment questions to support (support@verifymzansi.com).
- VerifyMzansi never asks for payment or ID in direct messages.
- Report scam comments to the platform and hide them.

## Interview release (template)

The owner reviews this template before the first interview. Everyone who appears
signs a copy before filming.

> **Interview release: VerifyMzansi**
>
> I, [full name], agree that VerifyMzansi (registered name and number as
> recorded at CIPC) may film and record me on [date] at [place], for an
> interview about [business name and topic].
>
> I agree that VerifyMzansi may edit (cut, shorten, caption and translate) the
> recording without changing its meaning, and publish it and parts of it on
> verifymzansi.com and on VerifyMzansi's Facebook, Instagram, TikTok and YouTube
> accounts. These platforms may store the recording outside South Africa.
>
> I confirm that I may agree to this for anything of mine shown (my premises,
> products and branding), and that everyone else shown has agreed too. No child
> who can be identified appears.
>
> [ ] VerifyMzansi paid or will pay me, or I paid VerifyMzansi, for this
> interview (the video will then be labelled as paid).
>
> I may ask VerifyMzansi to stop using the recording by writing to
> support@verifymzansi.com; it will remove it from its accounts within 5 working
> days, but cannot recall copies others have already made.
>
> Signed: [signature] Name: [full name] Date: [date] Contact: [phone or email,
> kept only with this release]
