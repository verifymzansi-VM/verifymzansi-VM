import { useId, type ReactElement, type ReactNode, type SVGProps } from "react";
import type { OfficialSocialPlatform } from "@/lib/official-social-links";

/**
 * Official source full-colour social brand icons (Facebook, Instagram, TikTok,
 * YouTube, WhatsApp, X). Each icon is decorative (`aria-hidden="true"`): callers
 * provide the accessible platform name on the wrapping link or label.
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

/** Official Meta Facebook mark (#0866FF circle + white f). */
export function FacebookBrandIcon(props: BrandIconProps) {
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

/** Official Meta Instagram app gradient + official camera glyph vector. */
export function InstagramBrandIcon(props: BrandIconProps) {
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
      <rect width="24" height="24" rx="5.5" fill={`url(#${gradientId})`} />
      <path
        fill="#FFFFFF"
        d="M12 4.8c2.345 0 2.623.009 3.55.051.856.039 1.321.182 1.631.303.41.159.703.35 1.01.657.308.308.498.6.657 1.01.12.31.264.775.303 1.631.042.927.051 1.205.051 3.548s-.009 2.623-.051 3.55c-.039.856-.182 1.321-.303 1.631a2.72 2.72 0 0 1-.657 1.01 2.72 2.72 0 0 1-1.01.657c-.31.12-.775.264-1.631.303-.927.042-1.205.051-3.55.051s-2.623-.009-3.548-.051c-.856-.039-1.321-.182-1.631-.303a2.72 2.72 0 0 1-1.01-.657 2.72 2.72 0 0 1-.657-1.01c-.12-.31-.264-.775-.303-1.631C4.809 14.623 4.8 14.345 4.8 12s.009-2.623.051-3.548c.039-.856.182-1.321.303-1.631.159-.41.35-.703.657-1.01.308-.308.6-.498 1.01-.657.31-.12.775-.264 1.631-.303C9.377 4.809 9.655 4.8 12 4.8Zm0-1.584c-2.385 0-2.684.01-3.621.053-.935.043-1.573.191-2.132.408a4.307 4.307 0 0 0-1.556 1.014 4.307 4.307 0 0 0-1.014 1.556c-.217.559-.365 1.197-.408 2.132C3.226 9.316 3.216 9.615 3.216 12s.01 2.684.053 3.621c.043.935.191 1.573.408 2.132.224.578.524 1.068 1.014 1.556.488.49.978.79 1.556 1.014.559.217 1.197.365 2.132.408.937.043 1.236.053 3.621.053s2.684-.01 3.621-.053c.935-.043 1.573-.191 2.132-.408a4.307 4.307 0 0 0 1.556-1.014 4.307 4.307 0 0 0 1.014-1.556c.217-.559.365-1.197.408-2.132.043-.937.053-1.236.053-3.621s-.01-2.684-.053-3.621c-.043-.935-.191-1.573-.408-2.132a4.307 4.307 0 0 0-1.014-1.556 4.307 4.307 0 0 0-1.556-1.014c-.559-.217-1.197-.365-2.132-.408-.937-.043-1.236-.053-3.621-.053Zm0 4.274a4.51 4.51 0 1 0 0 9.02 4.51 4.51 0 0 0 0-9.02Zm0 7.437a2.927 2.927 0 1 1 0-5.854 2.927 2.927 0 0 1 0 5.854Zm5.743-7.614a1.054 1.054 0 1 1-2.108 0 1.054 1.054 0 0 1 2.108 0Z"
      />
    </BrandIconBase>
  );
}

/** Official TikTok note geometry (from TikTok brand press kit, scaled cleanly to 24×24). */
const TIKTOK_OFFICIAL_NOTE =
  "M15.86 4.32c-.86-.99-1.39-2.28-1.39-3.7h-2.84v13.24c-.01 1.48-1.22 2.68-2.7 2.68a2.7 2.7 0 0 1-2.7-2.7 2.7 2.7 0 0 1 2.7-2.7c.29 0 .56.05.82.13V8.38a5.62 5.62 0 0 0-.82-.06 5.56 5.56 0 0 0-5.56 5.56A5.56 5.56 0 0 0 8.93 19.44a5.56 5.56 0 0 0 5.56-5.56V7.16a8.35 8.35 0 0 0 4.88 1.56V5.88a5.54 5.54 0 0 1-3.51-1.56Z";

/** Official TikTok badge (#000000 tile with #25F4EE cyan, #FE2C55 red, and #FFFFFF chromatic note). */
export function TikTokBrandIcon(props: BrandIconProps) {
  return (
    <BrandIconBase {...props}>
      <rect width="24" height="24" rx="5.5" fill="#000000" />
      <g transform="translate(2.5 3.6) scale(0.84)">
        <path fill="#25F4EE" d={TIKTOK_OFFICIAL_NOTE} transform="translate(-0.72 -0.68)" />
        <path fill="#FE2C55" d={TIKTOK_OFFICIAL_NOTE} transform="translate(0.72 0.68)" />
        <path fill="#FFFFFF" d={TIKTOK_OFFICIAL_NOTE} />
      </g>
    </BrandIconBase>
  );
}

/** Official YouTube mark (updated #FF0033 brand red squircle + white play triangle). */
export function YouTubeBrandIcon(props: BrandIconProps) {
  return (
    <BrandIconBase {...props}>
      <path
        fill="#FF0033"
        d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814Z"
      />
      <path fill="#FFFFFF" d="M9.545 15.568V8.432L15.818 12l-6.273 3.568Z" />
    </BrandIconBase>
  );
}

/** Official Meta WhatsApp mark (#25D366 emblem + white speech bubble & handset). */
export function WhatsAppBrandIcon(props: BrandIconProps) {
  return (
    <BrandIconBase {...props}>
      <path
        fill="#25D366"
        d="M12.04 0C5.43 0 .06 5.37.06 11.97c0 2.11.55 4.17 1.6 5.99L0 24l6.21-1.63a11.92 11.92 0 0 0 5.83 1.49h.01c6.6 0 11.97-5.37 11.97-11.98A11.92 11.92 0 0 0 20.51 3.5 11.88 11.88 0 0 0 12.04 0Z"
      />
      <path
        fill="#FFFFFF"
        d="M12.05 21.82h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88 2.64 0 5.12 1.03 6.99 2.9a9.82 9.82 0 0 1 2.89 6.99c0 5.45-4.43 9.88-9.88 9.88Zm5.42-7.44c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.65.08-.3-.15-1.26-.47-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.07.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35Z"
      />
    </BrandIconBase>
  );
}

/** Official X brand mark (#000000 tile with subtle rim for dark backgrounds + official X glyph). */
export function XBrandIcon(props: BrandIconProps) {
  return (
    <BrandIconBase {...props}>
      <rect width="24" height="24" rx="5.5" fill="#000000" />
      <rect
        x="0.5"
        y="0.5"
        width="23"
        height="23"
        rx="5"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity="0.16"
      />
      <path
        fill="#FFFFFF"
        d="M16.95 5.25h2.3l-5.02 5.74 5.91 7.76h-4.63l-3.62-4.74-4.15 4.74H5.44l5.37-6.14L5.14 5.25h4.74l3.27 4.33 3.8-4.33Zm-.81 12.13h1.27L9.2 6.55H7.84l8.3 10.83Z"
      />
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
