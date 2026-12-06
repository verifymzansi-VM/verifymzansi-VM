import { useId, type ReactElement, type ReactNode, type SVGProps } from "react";
import type { OfficialSocialPlatform } from "@/lib/official-social-links";

/**
 * The platforms' own full-colour logos, for the "Follow us" block. They are
 * decorative: the link beside each one names the platform in words. Keep the
 * platforms' colours and shapes; the single-colour icons in `social-icons.tsx`
 * are for other uses.
 */
type BrandIconProps = Omit<SVGProps<SVGSVGElement>, "children">;

function BrandIconBase({ children, ...props }: BrandIconProps & { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      {children}
    </svg>
  );
}

function FacebookBrandIcon(props: BrandIconProps) {
  return (
    <BrandIconBase {...props}>
      <path
        fill="#0866FF"
        d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.41c0-3.025 1.792-4.697 4.533-4.697 1.312 0 2.686.236 2.686.236v2.971H15.83c-1.491 0-1.956.93-1.956 1.886v2.264h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073Z"
      />
      <path
        fill="#FFFFFF"
        d="m16.671 15.563.532-3.49h-3.328V9.808c0-.955.465-1.886 1.956-1.886h1.513V4.95s-1.374-.236-2.686-.236c-2.741 0-4.533 1.672-4.533 4.697v2.66H7.078v3.49h3.047V24a12.09 12.09 0 0 0 3.75 0v-8.437h2.796Z"
      />
    </BrandIconBase>
  );
}

function InstagramBrandIcon(props: BrandIconProps) {
  // Each instance needs its own gradient id, or two logos on one page would
  // share (and could lose) the first one's gradient.
  const gradientId = `instagram-brand-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <BrandIconBase {...props}>
      <defs>
        <radialGradient id={gradientId} cx="0.3" cy="1.07" r="1.5">
          <stop offset="0" stopColor="#FDF497" />
          <stop offset="0.05" stopColor="#FDF497" />
          <stop offset="0.45" stopColor="#FD5949" />
          <stop offset="0.6" stopColor="#D6249F" />
          <stop offset="0.9" stopColor="#285AEB" />
        </radialGradient>
      </defs>
      <rect width="24" height="24" rx="6" fill={`url(#${gradientId})`} />
      <rect
        x="5"
        y="5"
        width="14"
        height="14"
        rx="4"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.8"
      />
      <circle cx="12" cy="12" r="3.4" fill="none" stroke="#FFFFFF" strokeWidth="1.8" />
      <circle cx="16.3" cy="7.7" r="1.05" fill="#FFFFFF" />
    </BrandIconBase>
  );
}

const TIKTOK_NOTE =
  "M16.6 2h-3.3v13.3a2.9 2.9 0 1 1-2.9-2.9c.3 0 .6 0 .9.1V9.1a6.2 6.2 0 1 0 5.3 6.2V8.6a7.9 7.9 0 0 0 4.6 1.5V6.8a4.6 4.6 0 0 1-4.6-4.6v-.2Z";

function TikTokBrandIcon(props: BrandIconProps) {
  return (
    <BrandIconBase {...props}>
      <rect width="24" height="24" rx="5.5" fill="#000000" />
      {/* The note is about 13.6 x 15.6 of the 24 square, centred. */}
      <g transform="translate(1.84 2.6) scale(0.8)">
        <path fill="#25F4EE" d={TIKTOK_NOTE} transform="translate(-0.75 -0.75)" />
        <path fill="#FE2C55" d={TIKTOK_NOTE} transform="translate(0.75 0.75)" />
        <path fill="#FFFFFF" d={TIKTOK_NOTE} />
      </g>
    </BrandIconBase>
  );
}

function YouTubeBrandIcon(props: BrandIconProps) {
  return (
    <BrandIconBase {...props}>
      <path
        fill="#FF0000"
        d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814Z"
      />
      <path fill="#FFFFFF" d="M9.545 15.568V8.432L15.818 12l-6.273 3.568Z" />
    </BrandIconBase>
  );
}

const BRAND_ICONS: Record<OfficialSocialPlatform, (props: BrandIconProps) => ReactElement> = {
  facebook: FacebookBrandIcon,
  instagram: InstagramBrandIcon,
  tiktok: TikTokBrandIcon,
  youtube: YouTubeBrandIcon,
};

export function SocialBrandIcon({
  platform,
  ...props
}: BrandIconProps & { platform: OfficialSocialPlatform }) {
  const Icon = BRAND_ICONS[platform];
  return <Icon {...props} />;
}
