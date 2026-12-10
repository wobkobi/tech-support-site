// src/features/social/lib/inbox/map.ts
// Inbox rules with no I/O: reading Facebook comments, Instagram comments, Google reviews and
// Messenger and Instagram conversations into rows, which thread still needs a reply, how long a
// message can still be answered, the inbox's address, the names and snippets the list shows with
// their times, and the brief for making a post from a review.

import { timeAgo } from "@/features/business/lib/calculator-draft";
import { plainPunctuation } from "@/features/mailing/lib/ai-draft";
import { POST_BRIEF_MAX } from "@/features/social-design/lib/ai-draft";
import { SOCIAL_INBOX_PATH } from "@/features/social/lib/links";
import {
  PLATFORM_LABEL,
  SOCIAL_PLATFORMS,
  type SocialPlatformKey,
} from "@/features/social/lib/platforms";
import { NZ_TZ } from "@/shared/lib/timezone-utils";

export type InboxKind = "comment" | "reply" | "review" | "conversation" | "message";

/** The apps with direct messages. */
export const MESSAGING_PLATFORMS = ["facebook", "instagram"] as const;
export type MessagingPlatform = (typeof MESSAGING_PLATFORMS)[number];

/** Where each app's direct messages live, as people call it. */
export const DM_APP_LABEL: Record<MessagingPlatform, string> = {
  facebook: "Messenger",
  instagram: "Instagram",
};

/**
 * Where an app's direct messages live, for any app key.
 * @param platform - The app.
 * @returns "Messenger" or "Instagram" (Google, which has none, keeps its own name).
 */
export function dmAppLabel(platform: SocialPlatformKey): string {
  return platform === "google" ? PLATFORM_LABEL.google : DM_APP_LABEL[platform];
}

/**
 * Whether a thread is a direct message conversation rather than comments or a review.
 * @param kind - The thread's or a message's kind.
 * @returns True for a conversation or one of its messages.
 */
export function isDirect(kind: InboxKind): boolean {
  return kind === "conversation" || kind === "message";
}

/**
 * How long after our reply a message must come to count as new. Google can stamp a review a few
 * moments after the reply that changed it, which would otherwise read as the writer answering.
 */
export const REPLY_GRACE_MS = 5 * 60_000;

/** One message as the sync writes it. */
export interface CommentRow {
  platform: SocialPlatformKey;
  kind: InboxKind;
  externalId: string;
  /** The top-level comment or review it answers; null on a top-level row. */
  threadExternalId: string | null;
  /** The post or media a comment is on; null for a review. */
  objectExternalId: string | null;
  authorName: string | null;
  authorId: string | null;
  fromUs: boolean;
  text: string;
  rating: number | null;
  postedAt: Date;
  editedAt: Date | null;
  hidden: boolean | null;
}

// --- Facebook ---

/** A comment as Facebook gives it with `filter=stream`. */
export interface FacebookComment {
  id?: string;
  message?: string;
  created_time?: string;
  /** Missing when the token can't see who wrote it. */
  from?: { id?: string; name?: string };
  parent?: { id?: string };
  is_hidden?: boolean;
}

/**
 * Reads one post's comments. `filter=stream` lists replies flat with their parent; a reply to a
 * reply is threaded under the top-level comment it hangs from, as Facebook shows it.
 * @param comments - Facebook's list.
 * @param objectId - The post or video they're on.
 * @param pageId - The Page's id, which marks our own replies.
 * @returns The rows, top-level and replies.
 */
export function facebookRows(
  comments: readonly FacebookComment[],
  objectId: string,
  pageId: string | null,
): CommentRow[] {
  const parentOf = new Map<string, string | null>();
  for (const c of comments) if (c.id) parentOf.set(c.id, c.parent?.id ?? null);

  /**
   * The top-level comment a comment hangs from.
   * @param id - A comment id.
   * @returns The top-level id, or null when the comment is top-level itself.
   */
  function rootOf(id: string): string | null {
    let parent = parentOf.get(id) ?? null;
    // Bounded so a loop in a bad answer can't hang the sync.
    for (let hops = 0; parent && hops < 10; hops++) {
      const next = parentOf.get(parent);
      if (!next) return parent;
      parent = next;
    }
    return parent;
  }

  return comments.flatMap((c) => {
    if (!c.id || !c.created_time) return [];
    const thread = rootOf(c.id);
    return [
      {
        platform: "facebook" as const,
        kind: thread ? ("reply" as const) : ("comment" as const),
        externalId: c.id,
        threadExternalId: thread,
        objectExternalId: objectId,
        authorName: c.from?.name?.trim() || null,
        authorId: c.from?.id ?? null,
        fromUs: !!pageId && c.from?.id === pageId,
        text: c.message?.trim() ?? "",
        rating: null,
        postedAt: new Date(c.created_time),
        editedAt: null,
        hidden: c.is_hidden ?? null,
      },
    ];
  });
}

// --- Instagram ---

/** A comment as Instagram gives it, with its replies nested. */
export interface InstagramComment {
  id?: string;
  text?: string;
  timestamp?: string;
  username?: string;
  hidden?: boolean;
  from?: { id?: string; username?: string };
  replies?: { data?: InstagramComment[] };
}

/**
 * Reads one Instagram comment and its replies (Instagram threads are one deep).
 * @param comment - Instagram's comment.
 * @param mediaId - The media it's on.
 * @param us - Our account's id and username, which mark our own replies.
 * @param us.id - The Instagram account id.
 * @param us.username - Its username, or null when it couldn't be read.
 * @returns The comment's row, then its replies'.
 */
export function instagramRows(
  comment: InstagramComment,
  mediaId: string,
  us: { id: string | null; username: string | null },
): CommentRow[] {
  /**
   * Reads one comment or reply.
   * @param c - Instagram's comment.
   * @param thread - The top-level comment, for a reply.
   * @returns The row, or null when it lacks an id or time.
   */
  function row(c: InstagramComment, thread: string | null): CommentRow | null {
    if (!c.id || !c.timestamp) return null;
    const username = c.from?.username ?? c.username ?? null;
    return {
      platform: "instagram",
      kind: thread ? "reply" : "comment",
      externalId: c.id,
      threadExternalId: thread,
      objectExternalId: mediaId,
      authorName: username,
      authorId: c.from?.id ?? null,
      fromUs:
        (!!us.id && c.from?.id === us.id) ||
        (!!us.username && username?.toLowerCase() === us.username.toLowerCase()),
      text: c.text?.trim() ?? "",
      rating: null,
      postedAt: new Date(c.timestamp),
      editedAt: null,
      hidden: c.hidden ?? null,
    };
  }
  const top = row(comment, null);
  if (!top) return [];
  const replies = (comment.replies?.data ?? []).map((r) => row(r, top.externalId));
  return [top, ...replies.filter((r): r is CommentRow => r !== null)];
}

// --- Google ---

/** A review as the Business Profile v4 API gives it. */
export interface GoogleReview {
  name?: string;
  reviewer?: { displayName?: string; isAnonymous?: boolean };
  starRating?: string;
  comment?: string;
  createTime?: string;
  updateTime?: string;
  reviewReply?: { comment?: string; updateTime?: string };
}

/** Google's star words as numbers. */
export const GOOGLE_STARS: Readonly<Record<string, number>> = {
  ONE: 1,
  TWO: 2,
  THREE: 3,
  FOUR: 4,
  FIVE: 5,
};

/** Google moves a review's updateTime by a moment on its own; a smaller change isn't an edit. */
const EDIT_MIN_MS = 60_000;

/**
 * Reads a review and our reply to it, if any. A review whose writer changed it carries editedAt;
 * a change that lands with our reply is Google stamping the reply, not an edit.
 * @param review - Google's review.
 * @returns The review's row, then the reply's.
 */
export function googleRows(review: GoogleReview): CommentRow[] {
  if (!review.name || !review.createTime) return [];
  const created = new Date(review.createTime);
  const updated = review.updateTime ? new Date(review.updateTime) : null;
  const replied = review.reviewReply?.updateTime ? new Date(review.reviewReply.updateTime) : null;
  const edited =
    !!updated &&
    updated.getTime() - created.getTime() > EDIT_MIN_MS &&
    !(replied && Math.abs(updated.getTime() - replied.getTime()) <= REPLY_GRACE_MS);
  const rows: CommentRow[] = [
    {
      platform: "google",
      kind: "review",
      externalId: review.name,
      threadExternalId: null,
      objectExternalId: null,
      authorName: review.reviewer?.isAnonymous
        ? null
        : review.reviewer?.displayName?.trim() || null,
      authorId: null,
      fromUs: false,
      text: review.comment?.trim() ?? "",
      rating: GOOGLE_STARS[review.starRating ?? ""] ?? null,
      postedAt: created,
      editedAt: edited ? updated : null,
      hidden: null,
    },
  ];
  const reply = review.reviewReply;
  if (reply?.comment?.trim()) {
    rows.push({
      platform: "google",
      kind: "reply",
      externalId: `${review.name}/reply`,
      threadExternalId: review.name,
      objectExternalId: null,
      authorName: null,
      authorId: null,
      fromUs: true,
      text: reply.comment.trim(),
      rating: null,
      postedAt: replied ?? updated ?? created,
      editedAt: null,
      hidden: null,
    });
  }
  return rows;
}

// --- Direct messages ---

/** A message as Messenger or Instagram gives it inside a conversation. */
export interface MetaMessage {
  id?: string;
  created_time?: string;
  /** Messenger gives a name, Instagram a username. */
  from?: { id?: string; name?: string; username?: string };
  /** Empty when the message is only a picture, sticker or share. */
  message?: string;
  attachments?: { data?: { mime_type?: string }[] };
  sticker?: string;
  story?: unknown;
  shares?: { data?: unknown[] };
}

/** A conversation as the Page's conversations list gives it, newest message first. */
export interface MetaConversation {
  id?: string;
  updated_time?: string;
  /** Messenger only: the conversation in the Page's inbox, from facebook.com. */
  link?: string;
  participants?: { data?: { id?: string; name?: string; username?: string }[] };
  messages?: { data?: MetaMessage[]; paging?: { next?: string } };
}

/** Where to open a conversation on Instagram, which gives no link to one. */
export const INSTAGRAM_DM_URL = "https://www.instagram.com/direct/inbox/";

/**
 * What a message with no words held, for the inbox to show in their place.
 * @param m - The message.
 * @returns Words like "(Sent a picture)".
 */
export function attachmentLabel(m: MetaMessage): string {
  const files = m.attachments?.data ?? [];
  if (files.length > 0) {
    const type = files[0]?.mime_type ?? "";
    const what = type.startsWith("image/")
      ? ["a picture", "pictures"]
      : type.startsWith("video/")
        ? ["a video", "videos"]
        : type.startsWith("audio/")
          ? ["a voice message", "voice messages"]
          : ["a file", "files"];
    return files.length === 1 ? `(Sent ${what[0]})` : `(Sent ${files.length} ${what[1]})`;
  }
  if (m.sticker) return "(Sent a sticker)";
  if (m.story) return "(Replied to your story)";
  if ((m.shares?.data ?? []).length > 0) return "(Shared a post)";
  return "(Sent something the app can't show here)";
}

/**
 * Reads a conversation into a top row for the person we're talking to, then a row per message.
 * The top row's words are the latest message ("You: " when it's ours), so the list reads like a
 * chat list, and its author id is where a reply is sent.
 * @param platform - The app.
 * @param conv - The conversation.
 * @param us - Our side: the Page id on Messenger, the Instagram account id on Instagram.
 * @returns The rows, the conversation's first; none when it lacks an id or messages.
 */
export function conversationRows(
  platform: MessagingPlatform,
  conv: MetaConversation,
  us: string,
): CommentRow[] {
  if (!conv.id) return [];
  const convId = conv.id;
  const them = (conv.participants?.data ?? []).find((p) => p.id && p.id !== us);
  const messages = (conv.messages?.data ?? []).flatMap((m): CommentRow[] => {
    if (!m.id || !m.created_time) return [];
    return [
      {
        platform,
        kind: "message",
        externalId: m.id,
        threadExternalId: convId,
        objectExternalId: null,
        authorName: (m.from?.username ?? m.from?.name)?.trim() || null,
        authorId: m.from?.id ?? null,
        fromUs: m.from?.id === us,
        text: m.message?.trim() || attachmentLabel(m),
        rating: null,
        postedAt: new Date(m.created_time),
        editedAt: null,
        hidden: null,
      },
    ];
  });
  if (messages.length === 0) return [];
  const byTime = [...messages].sort((a, b) => a.postedAt.getTime() - b.postedAt.getTime());
  const latest = byTime.at(-1)!;
  return [
    {
      platform,
      kind: "conversation",
      externalId: convId,
      threadExternalId: null,
      objectExternalId: null,
      authorName: (them?.username ?? them?.name)?.trim() || null,
      authorId: them?.id ?? null,
      fromUs: false,
      text: latest.fromUs ? `You: ${latest.text}` : latest.text,
      rating: null,
      postedAt: byTime[0]!.postedAt,
      editedAt: null,
      hidden: null,
    },
    ...byTime,
  ];
}

/** How long after someone's last message the apps let a business answer it. */
export const DM_WINDOW_MS = 24 * 3_600_000;

/**
 * Until when a conversation can still be answered: a day after their latest message.
 * @param messages - The conversation's messages.
 * @returns The time, or null when they haven't written (so it can't be answered at all).
 */
export function replyOpenUntil(
  messages: readonly { fromUs: boolean; postedAt: string | Date; gone?: boolean }[],
): Date | null {
  const theirs = messages
    .filter((m) => !m.fromUs && !m.gone)
    .map((m) => new Date(m.postedAt).getTime());
  return theirs.length > 0 ? new Date(Math.max(...theirs) + DM_WINDOW_MS) : null;
}

/**
 * Whether Meta refused a message for coming after the 24-hour window. It sends that as code 10,
 * the code it also uses for a missing permission, so only the wording tells them apart.
 * @param raw - Meta's own message.
 * @returns True for the window refusal.
 */
export function isWindowError(raw: string | null): boolean {
  return /outside (of )?(the )?allowed window/i.test(raw ?? "");
}

/**
 * Why a conversation can't be answered from the inbox.
 * @param platform - Facebook (Messenger) or Instagram.
 * @param theyWrote - Whether the person has sent a message in it.
 * @returns The words.
 */
export function windowClosedText(platform: SocialPlatformKey, theyWrote: boolean): string {
  const app = dmAppLabel(platform);
  return theyWrote
    ? `It's been more than a day since their last message, and ${app} only lets a business answer from here within a day. Answer it on ${app} itself instead.`
    : `They haven't sent you a message in this chat, and ${app} only lets a business answer from here within a day of one. Message them on ${app} itself instead.`;
}

// --- Threads ---

/** One message of a thread, as the needs-reply rule reads it. */
export interface ThreadMessage {
  fromUs: boolean;
  /** When it was written or last changed. */
  at: Date;
  hidden: boolean | null;
  gone: boolean;
}

/** The inbox state worked out from a thread. */
export interface ThreadState {
  lastActivityAt: Date;
  needsReply: boolean;
  /** Our latest reply. */
  repliedAt: Date | null;
  /** Someone else's latest message that's still showing. */
  theirsAt: Date | null;
}

/**
 * Works out a thread's inbox state: it needs a reply when someone else's latest message, hidden
 * and deleted ones left out, came after our latest reply.
 * @param messages - Every message in the thread, the top-level one included.
 * @returns The state.
 */
export function threadState(messages: readonly ThreadMessage[]): ThreadState {
  const live = messages.filter((m) => !m.gone);
  const pool = live.length > 0 ? live : messages;
  /**
   * The latest time among some messages.
   * @param list - The messages.
   * @returns The time, or null for none.
   */
  const latest = (list: readonly ThreadMessage[]): Date | null =>
    list.reduce<Date | null>((max, m) => (max && max >= m.at ? max : m.at), null);
  const repliedAt = latest(live.filter((m) => m.fromUs));
  const theirs = latest(live.filter((m) => !m.fromUs && !m.hidden));
  return {
    lastActivityAt: latest(pool) ?? new Date(0),
    needsReply: isAfterReply(theirs, repliedAt),
    repliedAt,
    theirsAt: theirs,
  };
}

/**
 * Whether someone else's message came after our reply, past the grace.
 * @param theirs - Their latest message.
 * @param repliedAt - Our latest reply.
 * @returns True when theirs is the newer.
 */
function isAfterReply(theirs: Date | null, repliedAt: Date | null): boolean {
  return (
    theirs !== null &&
    (repliedAt === null || theirs.getTime() > repliedAt.getTime() + REPLY_GRACE_MS)
  );
}

/** A thread's read and archive marks. */
export interface ThreadMarks {
  readAt: Date | null;
  archivedAt: Date | null;
}

/** Threads older than this come in as read on the first run, so the inbox doesn't open on years. */
export const FIRST_RUN_UNREAD_MS = 14 * 24 * 3_600_000;

/**
 * How a sync changes a thread's marks: something new from someone else brings it back unread and
 * out of the archive; a new thread is unread unless it's only ours, or old on the first run.
 * @param prev - The thread as stored, or null when it's new.
 * @param prev.lastActivityAt - Its last activity as stored.
 * @param prev.readAt - When it was read.
 * @param prev.archivedAt - When it was archived.
 * @param state - The thread as read now.
 * @param ctx - The run.
 * @param ctx.now - Now.
 * @param ctx.firstRun - Whether this is the first run.
 * @returns The marks to keep.
 */
export function marksAfterSync(
  prev: { lastActivityAt: Date | null; readAt: Date | null; archivedAt: Date | null } | null,
  state: ThreadState,
  ctx: { now: Date; firstRun: boolean },
): ThreadMarks {
  const { theirsAt } = state;
  if (prev === null) {
    const old =
      ctx.firstRun &&
      theirsAt !== null &&
      ctx.now.getTime() - theirsAt.getTime() > FIRST_RUN_UNREAD_MS;
    return { readAt: theirsAt === null || old ? ctx.now : null, archivedAt: null };
  }
  const fresh =
    theirsAt !== null &&
    (prev.lastActivityAt === null || theirsAt > prev.lastActivityAt) &&
    isAfterReply(theirsAt, state.repliedAt);
  return fresh
    ? { readAt: null, archivedAt: null }
    : { readAt: prev.readAt, archivedAt: prev.archivedAt };
}

// --- The sync's record ---

/** What the comments sync keeps between runs. */
export interface CommentsState {
  ranAt: string | null;
  /** Comment counts last read, keyed by {@link countKey}. */
  counts: Record<string, number>;
  /** How many reviews Google counted last time; fewer means one went. */
  googleTotal: number | null;
  /** The newest review change read, as ISO; later runs read back to it. */
  googleSeen: string | null;
  /** Why an app's read failed, by app. */
  errors: Partial<Record<SocialPlatformKey, string>>;
  /** The newest conversation change read per app, as ISO; later runs read back to it. */
  messagesSeen: Partial<Record<MessagingPlatform, string>>;
  /** Why an app's messages couldn't be read, by app. */
  messageErrors: Partial<Record<MessagingPlatform, string>>;
}

/**
 * The key a post's comment count is kept under.
 * @param platform - The app.
 * @param objectId - The post or media id.
 * @returns The key.
 */
export function countKey(platform: SocialPlatformKey, objectId: string): string {
  return `${platform}:${objectId}`;
}

/**
 * Reads the stored record.
 * @param raw - The Setting's value.
 * @returns The record, fresh when there's none or it doesn't parse.
 */
export function readCommentsState(raw: string | null | undefined): CommentsState {
  const empty: CommentsState = {
    ranAt: null,
    counts: {},
    googleTotal: null,
    googleSeen: null,
    errors: {},
    messagesSeen: {},
    messageErrors: {},
  };
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw) as Partial<CommentsState>;
    const counts: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed.counts ?? {})) {
      if (Number.isInteger(value) && value >= 0) counts[key] = value;
    }
    const errors: CommentsState["errors"] = {};
    for (const platform of SOCIAL_PLATFORMS) {
      const message = parsed.errors?.[platform];
      if (typeof message === "string") errors[platform] = message;
    }
    const messagesSeen: CommentsState["messagesSeen"] = {};
    const messageErrors: CommentsState["messageErrors"] = {};
    for (const platform of MESSAGING_PLATFORMS) {
      const seen = parsed.messagesSeen?.[platform];
      if (typeof seen === "string" && !Number.isNaN(Date.parse(seen))) {
        messagesSeen[platform] = seen;
      }
      const message = parsed.messageErrors?.[platform];
      if (typeof message === "string") messageErrors[platform] = message;
    }
    return {
      ranAt: typeof parsed.ranAt === "string" ? parsed.ranAt : null,
      counts,
      googleTotal: Number.isInteger(parsed.googleTotal) ? (parsed.googleTotal as number) : null,
      googleSeen: typeof parsed.googleSeen === "string" ? parsed.googleSeen : null,
      errors,
      messagesSeen,
      messageErrors,
    };
  } catch {
    return empty;
  }
}

/**
 * The posts whose comments need reading: the count moved since the last read, or a post not
 * read before has some.
 * @param platform - The app.
 * @param objects - The posts with their counts now.
 * @param counts - The counts last read.
 * @returns The post ids, in the order given.
 */
export function objectsToRead(
  platform: SocialPlatformKey,
  objects: readonly { id: string; count: number }[],
  counts: Readonly<Record<string, number>>,
): string[] {
  return objects
    .filter((o) => {
      const before = counts[countKey(platform, o.id)];
      return before === undefined ? o.count > 0 : before !== o.count;
    })
    .map((o) => o.id);
}

/**
 * Drops an app's counts for posts no longer read, so the record doesn't grow forever.
 * @param counts - The counts.
 * @param platform - The app.
 * @param keep - The post ids still read.
 * @returns The counts left.
 */
export function pruneCounts(
  counts: Readonly<Record<string, number>>,
  platform: SocialPlatformKey,
  keep: Iterable<string>,
): Record<string, number> {
  const kept = new Set([...keep].map((id) => countKey(platform, id)));
  return Object.fromEntries(
    Object.entries(counts).filter(([key]) => !key.startsWith(`${platform}:`) || kept.has(key)),
  );
}

// --- Replies ---

/** Longest reply each app takes. */
export const REPLY_MAX: Record<SocialPlatformKey, number> = {
  facebook: 8000,
  instagram: 2200,
  google: 4000,
};

/** Longest direct message each app takes: Messenger counts characters, Instagram bytes. */
export const DM_MAX: Record<MessagingPlatform, number> = { facebook: 2000, instagram: 1000 };

/**
 * The longest reply a thread takes.
 * @param platform - The app.
 * @param direct - Whether it's a direct message.
 * @returns The limit, in what {@link replyLength} counts.
 */
export function replyLimit(platform: SocialPlatformKey, direct: boolean): number {
  return direct && platform !== "google" ? DM_MAX[platform] : REPLY_MAX[platform];
}

/**
 * A reply's length as the app counts it: bytes for an Instagram message (an emoji is up to 4),
 * characters otherwise.
 * @param platform - The app.
 * @param direct - Whether it's a direct message.
 * @param text - The reply.
 * @returns The length.
 */
export function replyLength(platform: SocialPlatformKey, direct: boolean, text: string): number {
  return direct && platform === "instagram" ? new TextEncoder().encode(text).length : text.length;
}

/**
 * Cuts a reply to what the app takes, never splitting a character.
 * @param text - The reply.
 * @param platform - The app.
 * @param direct - Whether it's a direct message.
 * @returns The reply, cut when it was too long.
 */
function clipReply(text: string, platform: SocialPlatformKey, direct: boolean): string {
  const max = replyLimit(platform, direct);
  let out = "";
  for (const ch of text) {
    if (replyLength(platform, direct, out + ch) > max) break;
    out += ch;
  }
  return out;
}

/**
 * What's wrong with a reply before it's sent.
 * @param platform - The app.
 * @param text - The reply.
 * @param direct - Whether it's a direct message, which the apps keep shorter.
 * @returns The problem, or null when it can go.
 */
export function replyProblem(
  platform: SocialPlatformKey,
  text: string,
  direct = false,
): string | null {
  const reply = text.trim();
  if (!reply) return "Write a reply first.";
  const max = replyLimit(platform, direct);
  if (replyLength(platform, direct, reply) > max) {
    return direct && platform === "instagram"
      ? "Keep it shorter. Instagram takes about 1,000 letters in a message, fewer with emoji."
      : `Keep it to ${max.toLocaleString("en-NZ")} characters.`;
  }
  return null;
}

/** Longest message, earlier message or post words sent for a suggestion. */
export const REPLY_INPUT_MAX = 2000;

/** Most unused suggestions sent back, so pressing Suggest again writes a fresh one. */
export const REPLY_TRIED_MAX = 3;

/** What a reply suggestion is wanted for. */
export interface ReplyRequest {
  platform: SocialPlatformKey;
  /** "message" is a direct message on Messenger or Instagram. */
  kind: "comment" | "review" | "message";
  /** A review's stars, 1 to 5. */
  rating: number | null;
  /** The writer's name as the app gave it. */
  author: string | null;
  /** The message to answer. */
  text: string;
  /** What was said before it in the thread, oldest first. */
  earlier: { fromUs: boolean; text: string }[];
  /** The words of the post a comment is on. */
  postText: string | null;
  /** Suggestions already given for this message and not used, oldest first. */
  tried: string[];
}

/**
 * Reads a suggestion request's body, cutting long words to {@link REPLY_INPUT_MAX}.
 * @param raw - The parsed body.
 * @returns The request, or why it can't be read.
 */
export function parseReplyRequest(raw: unknown): ReplyRequest | { error: string } {
  const body = (raw ?? {}) as Record<string, unknown>;
  /**
   * A string field, trimmed and cut to {@link REPLY_INPUT_MAX}.
   * @param value - The raw field.
   * @returns The words, or null when it's blank or not a string.
   */
  const str = (value: unknown): string | null =>
    typeof value === "string" && value.trim() ? value.trim().slice(0, REPLY_INPUT_MAX) : null;
  const platform = body.platform as SocialPlatformKey;
  if (!(SOCIAL_PLATFORMS as readonly string[]).includes(platform)) {
    return { error: "Say which app it's on." };
  }
  const kind = body.kind === "review" || body.kind === "message" ? body.kind : "comment";
  if (kind === "review" && platform !== "google") return { error: "Only Google has reviews." };
  if (kind === "message" && platform === "google") return { error: "Google has no messages." };
  const rating =
    kind === "review" && Number.isInteger(body.rating) && (body.rating as number) >= 1
      ? Math.min(5, body.rating as number)
      : null;
  const text = str(body.text) ?? "";
  if (!text && rating === null) return { error: "There's nothing to reply to." };
  const earlier = (Array.isArray(body.earlier) ? body.earlier : [])
    .slice(-10)
    .flatMap((m: unknown) => {
      const item = (m ?? {}) as { fromUs?: unknown; text?: unknown };
      const said = str(item.text);
      return said ? [{ fromUs: item.fromUs === true, text: said }] : [];
    });
  const tried = (Array.isArray(body.tried) ? body.tried : [])
    .slice(-REPLY_TRIED_MAX)
    .flatMap((t: unknown) => {
      const said = str(t);
      return said ? [said] : [];
    });
  return {
    platform,
    kind,
    rating,
    author: str(body.author)?.slice(0, 100) ?? null,
    text,
    earlier,
    postText: str(body.postText),
    tried,
  };
}

/** A suggested reply. */
export interface ReplySuggestion {
  reply: string;
  /** Whether it reads as spam to hide rather than answer. */
  hide: boolean;
}

/**
 * Reads the AI's answer: plain punctuation, no hashtags, no opening "Well" (it can sound
 * sarcastic, though "Well done" and "Well said" stay), capped to what the app takes.
 * @param raw - The parsed JSON.
 * @param platform - The app it's for.
 * @param direct - Whether it answers a direct message.
 * @returns The suggestion.
 */
export function readReplySuggestion(
  raw: unknown,
  platform: SocialPlatformKey,
  direct = false,
): ReplySuggestion {
  const value = (raw ?? {}) as { reply?: unknown; hide?: unknown };
  const reply =
    typeof value.reply === "string"
      ? clipReply(
          plainPunctuation(value.reply)
            .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "$1")
            .replace(/[ \t]+\n/g, "\n")
            .replace(/[ \t]{2,}/g, " ")
            .trim()
            .replace(/^Well,? (?!(?:done|said)\b)(\p{L})/u, (_, c: string) => c.toUpperCase()),
          platform,
          direct,
        )
      : "";
  return { reply, hide: value.hide === true };
}

/** A good review over this many words gets a fuller reply than the short thanks. */
export const LONG_REVIEW_WORDS = 40;

/**
 * Whether a review is long enough that a short thanks would read as brushing it off.
 * @param text - The review's words.
 * @returns True over {@link LONG_REVIEW_WORDS} words.
 */
export function isLongReview(text: string): boolean {
  return text.split(/\s+/).filter(Boolean).length > LONG_REVIEW_WORDS;
}

/**
 * Fixes the commas around the reviewer's name in a review reply, which the prompt asks for but
 * the model still gets wrong now and then:
 * - a name opening as a sentence of its own joins the next one ("Trish. Thanks so much..." >
 *   "Trish, thanks so much...");
 * - a run-on after a name partway in gets a full stop ("Cheers, Alan, I appreciate..." >
 *   "Cheers, Alan. I appreciate..."), though "Alan, for..." and "Alan, and..." stay one sentence;
 * - so does a run-on after a thanks with no name ("Thanks so much, I'm glad..." > "Thanks so
 *   much. I'm glad...").
 * @param text - The reply.
 * @param name - Their first name, from {@link firstName}.
 * @returns The reply, with the first slip of each kind fixed.
 */
export function tidyReviewThanks(text: string, name: string): string {
  // firstName only lets letters, apostrophes and hyphens through, none of them special here.
  // "Trish. I'm glad" stays: "Trish, I'm glad" would be the run-on the next rule splits.
  const loneName = new RegExp(`^(${name})\\. (?!I\\b)(\\p{Lu})`, "u");
  // The leading comma keeps a name that opens the reply ("Trish, thanks so much") out of it.
  const afterName = new RegExp(`, (${name}), (?!(?:for|and|but|or)\\b)(\\p{Ll}|I\\b)`, "u");
  // Only "I" after a bare thanks, since "Cheers, mate" is one sentence.
  const afterThanks =
    /\b(Thanks(?: heaps| so much)?|Thank you(?: so much)?|Cheers|Much appreciated), (I\b)/;
  return text
    .replace(loneName, (_, who: string, next: string) => `${who}, ${next.toLowerCase()}`)
    .replace(afterName, (_, who: string, next: string) => `, ${who}. ${next.toUpperCase()}`)
    .replace(afterThanks, "$1. $2");
}

// --- The inbox's address ---

export const INBOX_FILTERS = ["all", "needs-reply", "replied", "hidden"] as const;
export type InboxFilter = (typeof INBOX_FILTERS)[number];

export const INBOX_FILTER_LABEL: Record<InboxFilter, string> = {
  all: "All",
  "needs-reply": "Needs a reply",
  replied: "Replied",
  hidden: "Hidden",
};

export type InboxTab = "inbox" | "archive";
export type InboxApp = SocialPlatformKey | "all";

/** Which kinds of thread the list shows. */
export const INBOX_SHOWS = ["all", "comments", "messages"] as const;
export type InboxShow = (typeof INBOX_SHOWS)[number];

export const INBOX_SHOW_LABEL: Record<InboxShow, string> = {
  all: "Everything",
  comments: "Comments and reviews",
  messages: "Messages",
};

/** The thread kinds each {@link InboxShow} lists, or null for every kind. */
export const SHOW_KINDS: Record<InboxShow, InboxKind[] | null> = {
  all: null,
  comments: ["comment", "review"],
  messages: ["conversation"],
};

/** What the inbox's address asks for. */
export interface InboxQuery {
  tab: InboxTab;
  filter: InboxFilter;
  app: InboxApp;
  show: InboxShow;
  q: string;
}

/**
 * Reads the inbox's address, falling back to every thread in the inbox.
 * @param params - The search params.
 * @param params.tab - "archive" or anything else.
 * @param params.filter - One of {@link INBOX_FILTERS}.
 * @param params.app - An app key.
 * @param params.show - One of {@link INBOX_SHOWS}.
 * @param params.q - Words to find.
 * @returns The query.
 */
export function readInboxQuery(params: {
  tab?: string;
  filter?: string;
  app?: string;
  show?: string;
  q?: string;
}): InboxQuery {
  return {
    tab: params.tab === "archive" ? "archive" : "inbox",
    filter: (INBOX_FILTERS as readonly string[]).includes(params.filter ?? "")
      ? (params.filter as InboxFilter)
      : "all",
    app: (SOCIAL_PLATFORMS as readonly string[]).includes(params.app ?? "")
      ? (params.app as SocialPlatformKey)
      : "all",
    show: (INBOX_SHOWS as readonly string[]).includes(params.show ?? "")
      ? (params.show as InboxShow)
      : "all",
    q: (params.q ?? "").trim().slice(0, 100),
  };
}

/**
 * The inbox's address for a query, leaving out what's already the default.
 * @param query - The query.
 * @param open - A thread to open.
 * @returns The path and search.
 */
export function inboxHref(query: InboxQuery, open?: string | null): string {
  const params = new URLSearchParams();
  if (query.tab !== "inbox") params.set("tab", query.tab);
  if (query.filter !== "all") params.set("filter", query.filter);
  if (query.app !== "all") params.set("app", query.app);
  if (query.show !== "all") params.set("show", query.show);
  if (query.q) params.set("q", query.q);
  if (open) params.set("open", open);
  const search = params.toString();
  return search ? `${SOCIAL_INBOX_PATH}?${search}` : SOCIAL_INBOX_PATH;
}

// --- Names and snippets ---

/**
 * The name to greet someone by: the first word of a Facebook or Google name that reads as a
 * name. Instagram usernames and anonymous writers get none.
 * @param platform - The app.
 * @param authorName - The name the app gave.
 * @returns The first name, or null.
 */
export function firstName(platform: SocialPlatformKey, authorName: string | null): string | null {
  if (platform === "instagram" || !authorName) return null;
  const first = authorName.trim().split(/\s+/)[0] ?? "";
  return /^\p{Lu}[\p{L}'-]{1,30}$/u.test(first) ? first : null;
}

/**
 * Who wrote a message, as the inbox shows it.
 * @param platform - The app.
 * @param authorName - The name the app gave.
 * @param fromUs - Whether it's ours.
 * @returns The name to show.
 */
export function authorLabel(
  platform: SocialPlatformKey,
  authorName: string | null,
  fromUs: boolean,
): string {
  if (fromUs) return "You";
  if (authorName) return platform === "instagram" ? `@${authorName}` : authorName;
  return platform === "google" ? "A Google user" : "Someone";
}

/**
 * A message cut to a line for the list.
 * @param text - The message.
 * @param max - Most characters.
 * @returns The snippet.
 */
export function snippet(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}...` : flat;
}

/**
 * The Post maker's Draft with AI brief for sharing a review: its words as written, then who left
 * it by first name only (as the review kind's example asks) and its stars, like "Mary, Google
 * review, 5 stars". Long reviews are cut to fit.
 * @param text - The review's words.
 * @param authorName - The name Google gave.
 * @param rating - Its stars.
 * @returns The brief, at most {@link POST_BRIEF_MAX} characters.
 */
export function reviewBrief(
  text: string,
  authorName: string | null,
  rating: number | null,
): string {
  const who = [firstName("google", authorName), "Google review", rating && `${rating} stars`];
  const tail = `\n\n${who.filter(Boolean).join(", ")}`;
  const room = POST_BRIEF_MAX - tail.length;
  const words = text.trim();
  return `${words.length > room ? `${words.slice(0, room - 3).trimEnd()}...` : words}${tail}`;
}

// --- Times ---

/**
 * The NZ year of an instant.
 * @param at - Epoch ms.
 * @returns The year.
 */
function nzYear(at: number): string {
  return new Intl.DateTimeFormat("en-NZ", { timeZone: NZ_TZ, year: "numeric" }).format(at);
}

/**
 * When a thread last moved, for the list: "5 min ago" within a day, then the date, with the year
 * once it isn't this year's.
 * @param iso - The time.
 * @param now - Epoch ms to measure from.
 * @returns The label.
 */
export function listWhen(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (now - at < 24 * 3_600_000) return timeAgo(at, now);
  return new Intl.DateTimeFormat("en-NZ", {
    timeZone: NZ_TZ,
    day: "numeric",
    month: "short",
    ...(nzYear(at) === nzYear(now) ? {} : { year: "numeric" as const }),
  }).format(at);
}

/**
 * When a message was written, for the open thread, with the year once it isn't this year's.
 * @param iso - The time.
 * @param now - Epoch ms, for the year check.
 * @returns The label, like "Tue 21 Oct, 9:05 am".
 */
export function messageWhen(iso: string, now: number): string {
  const at = Date.parse(iso);
  return new Intl.DateTimeFormat("en-NZ", {
    timeZone: NZ_TZ,
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(nzYear(at) === nzYear(now) ? {} : { year: "numeric" as const }),
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(at);
}
