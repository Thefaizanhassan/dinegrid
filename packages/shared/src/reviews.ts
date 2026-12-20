import { z } from 'zod';

/**
 * Reviews and feedback after service (D-228). A section the restaurant turns on or off:
 * its Google review link, Instagram and up to REVIEW_LINKS_MAX other links, shown to
 * guests with a short feedback form once the table's bill is issued.
 */

export const REVIEW_LINKS_MAX = 5;
export const FEEDBACK_MESSAGE_MAX = 1000;

/** https only: links open from guests' phones and must never be `javascript:` or similar. */
export const HTTPS_URL = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?(\/[^\s<>"]*)?$/i;
const httpsUrlSchema = z.string().trim().max(300).regex(HTTPS_URL, 'Use a full https:// address');

export const reviewLinkSchema = z.strictObject({
  label: z.string().trim().min(1, 'Name the link').max(40),
  url: httpsUrlSchema,
});
export type ReviewLink = z.infer<typeof reviewLinkSchema>;

export const updateReviewSettingsSchema = z.strictObject({
  /** The version you edited (null before the first save); 409 if someone saved since. */
  version: z.number().int().min(1).nullable(),
  enabled: z.boolean(),
  googleReviewUrl: httpsUrlSchema.nullable(),
  instagramUrl: httpsUrlSchema.nullable(),
  links: z.array(reviewLinkSchema).max(REVIEW_LINKS_MAX, `At most ${REVIEW_LINKS_MAX} links`),
});
export type UpdateReviewSettingsInput = z.infer<typeof updateReviewSettingsSchema>;

export type ReviewSettingsDto = {
  enabled: boolean;
  googleReviewUrl: string | null;
  instagramUrl: string | null;
  links: ReviewLink[];
  /** null until first saved. */
  version: number | null;
  updatedAt: number | null;
};

/** A guest's feedback: a rating, a message, or both. */
export const submitFeedbackSchema = z
  .strictObject({
    rating: z.number().int().min(1).max(5).nullable(),
    message: z.string().trim().max(FEEDBACK_MESSAGE_MAX).nullable(),
  })
  .transform((v) => ({ rating: v.rating, message: v.message === '' ? null : v.message }))
  .refine((v) => v.rating !== null || v.message !== null, {
    message: 'Give a rating or write a few words',
    path: ['message'],
  });
export type SubmitFeedbackInput = z.infer<typeof submitFeedbackSchema>;

/** What the guest app shows after service; `section` is null when it is turned off. */
export type GuestAfterServiceDto = {
  /** True once the table's bill is issued: the moment the section appears. */
  served: boolean;
  section: {
    googleReviewUrl: string | null;
    instagramUrl: string | null;
    links: ReviewLink[];
  } | null;
  /** This guest already sent feedback for this sitting. */
  feedbackGiven: boolean;
};

export type FeedbackDto = {
  id: string;
  branch: { id: string; name: string };
  table: { code: string } | null;
  guestName: string | null;
  rating: number | null;
  message: string | null;
  createdAt: number;
};
