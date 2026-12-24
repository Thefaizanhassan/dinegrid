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

/** What the guest says it is; managers follow complaints up (Task 6.4, D-239). */
export const FEEDBACK_KINDS = ['compliment', 'suggestion', 'complaint'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export const FEEDBACK_KIND_LABELS: Record<FeedbackKind, string> = {
  compliment: 'Compliment',
  suggestion: 'Suggestion',
  complaint: 'Complaint',
};

export const FEEDBACK_STATUSES = ['new', 'in_progress', 'resolved'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];
export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  new: 'New',
  in_progress: 'In progress',
  resolved: 'Resolved',
};
export const FEEDBACK_NOTE_MAX = 500;

/** The parts of a visit a guest may rate besides the whole. */
export const FEEDBACK_ASPECTS = ['food', 'service', 'ambience'] as const;
export type FeedbackAspect = (typeof FEEDBACK_ASPECTS)[number];
export const FEEDBACK_ASPECT_LABELS: Record<FeedbackAspect, string> = {
  food: 'Food',
  service: 'Service',
  ambience: 'Ambience',
};

const stars = z.number().int().min(1).max(5).nullable();

/** A guest's feedback: an overall rating, a message, or both; the rest is optional. */
export const submitFeedbackSchema = z
  .strictObject({
    rating: stars,
    food: stars.default(null),
    service: stars.default(null),
    ambience: stars.default(null),
    kind: z.enum(FEEDBACK_KINDS).nullable().default(null),
    message: z.string().trim().max(FEEDBACK_MESSAGE_MAX).nullable(),
  })
  .transform((v) => ({ ...v, message: v.message === '' ? null : v.message }))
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
  food: number | null;
  service: number | null;
  ambience: number | null;
  kind: FeedbackKind | null;
  message: string | null;
  createdAt: number;
  /** Internal: guests never see any of these. */
  status: FeedbackStatus;
  note: string | null;
  handledBy: { userId: string; displayName: string } | null;
  handledAt: number | null;
  version: number;
};

/** Follow feedback up; 409 when someone changed it since the version read. */
export const updateFeedbackSchema = z.strictObject({
  version: z.number().int().min(1),
  status: z.enum(FEEDBACK_STATUSES),
  note: z
    .string()
    .trim()
    .max(FEEDBACK_NOTE_MAX, `Keep it under ${FEEDBACK_NOTE_MAX} characters`)
    .nullable()
    .transform((v) => (v === '' ? null : v)),
});
export type UpdateFeedbackInput = z.infer<typeof updateFeedbackSchema>;

export const FEEDBACK_SUMMARY_WEEKS = 8;

/** Averages are in hundredths of a star (437 = 4.37); null when nobody rated. */
export type FeedbackSummaryDto = {
  /** The last 30 days, and the 30 before them to compare with. */
  last30: FeedbackFigures;
  previous30: FeedbackFigures;
  /** Overall ratings of the last 30 days, 1 to 5 stars. */
  stars: [number, number, number, number, number];
  /** Oldest first, seven days each, ending today. */
  weeks: { start: number; count: number; averageCenti: number | null }[];
  /** Complaints not resolved yet, whenever they came. */
  openComplaints: number;
};
export type FeedbackFigures = { count: number } & Record<'overall' | FeedbackAspect, number | null>;
