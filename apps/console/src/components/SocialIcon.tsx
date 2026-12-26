import type { SocialPlatform } from '@dinegrid/shared';

/** The platforms' own marks, drawn in one colour (the text beside or around them names them). */
const MARKS: Record<SocialPlatform, string> = {
  instagram:
    'M12 2.8c3 0 3.4 0 4.5.1 2.9.1 4.5 1.7 4.6 4.6.1 1.1.1 1.5.1 4.5s0 3.4-.1 4.5c-.1 2.9-1.7 4.5-4.6 4.6-1.1.1-1.5.1-4.5.1s-3.4 0-4.5-.1c-2.9-.1-4.5-1.7-4.6-4.6-.1-1.1-.1-1.5-.1-4.5s0-3.4.1-4.5c.1-2.9 1.7-4.5 4.6-4.6 1.1-.1 1.5-.1 4.5-.1zm0 1.9c-3 0-3.3 0-4.4.1-1.9.1-2.7 1-2.8 2.8-.1 1.1-.1 1.4-.1 4.4s0 3.3.1 4.4c.1 1.8.9 2.7 2.8 2.8 1.1.1 1.4.1 4.4.1s3.3 0 4.4-.1c1.8-.1 2.7-.9 2.8-2.8.1-1.1.1-1.4.1-4.4s0-3.3-.1-4.4c-.1-1.8-.9-2.7-2.8-2.8-1.1-.1-1.4-.1-4.4-.1zm0 2.6a4.7 4.7 0 1 1 0 9.4 4.7 4.7 0 0 1 0-9.4zm0 1.8a2.9 2.9 0 1 0 0 5.8 2.9 2.9 0 0 0 0-5.8zm4.9-3.1a1.1 1.1 0 1 1 0 2.2 1.1 1.1 0 0 1 0-2.2z',
  facebook:
    'M22 12.1a10 10 0 1 0-11.6 9.8v-6.9H7.9v-2.9h2.5V9.9c0-2.5 1.5-3.9 3.8-3.9 1.1 0 2.2.2 2.2.2v2.4h-1.2c-1.2 0-1.6.8-1.6 1.6v1.9h2.7l-.4 2.9h-2.3v6.9A10 10 0 0 0 22 12.1z',
  linkedin:
    'M20.4 3H3.6a.6.6 0 0 0-.6.6v16.8c0 .3.3.6.6.6h16.8c.3 0 .6-.3.6-.6V3.6a.6.6 0 0 0-.6-.6zM8.3 18.3H5.7V9.8h2.6v8.5zM7 8.6a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm11.3 9.7h-2.6v-4.1c0-1 0-2.3-1.4-2.3s-1.6 1.1-1.6 2.2v4.2h-2.6V9.8h2.5V11c.4-.7 1.2-1.4 2.5-1.4 2.7 0 3.2 1.8 3.2 4.1v4.6z',
};

export function SocialIcon({ platform, size = 20 }: { platform: SocialPlatform; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d={MARKS[platform]} fillRule="evenodd" />
    </svg>
  );
}
