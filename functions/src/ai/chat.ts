/**
 * Chat replies (items 18–19), prompt chat@2. Context = the most recent messages that fit a character
 * budget (the running summary is a scope cut). Onboarding answers shape TONE and what Memora asks
 * about — never classification. Spec: "Memora — Better Generated Memories" (Change 1).
 */
import type { Goal, ResponseStyle } from "../contracts/enums.ts";
import { MemoraFailure } from "../lib/failure.ts";
import { openai, toAiFailure } from "./client.ts";
import { modelConfig } from "./config.ts";

/** ~6k tokens of history. */
export const CONTEXT_CHAR_BUDGET = 24_000;
/** Hard cap on a conversation's length (V1 replacement for the running summary). */
export const MAX_MESSAGES_PER_CONVERSATION = 200;
/** How many recent messages to load before trimming to the budget. */
export const CONTEXT_MESSAGE_LIMIT = 80;

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
  /** base64 data URLs of this turn's photos (user turns only; most recent turns only). */
  images?: string[];
}

export interface ChatProfile {
  displayName: string | null;
  goals: Goal[];
  responseStyle: ResponseStyle;
}

export const STYLE_TEXT: Record<ResponseStyle, string> = {
  gentleSupportive: "Warm and patient. First say back, in your own words, how it seems to feel for them. Ask one gentle question only if it fits, and never push for details they seem reluctant to share. 2–4 sentences.",
  thoughtfulCurious: "Curious and specific. Acknowledge briefly, then ask one precise question about a concrete detail or the reason behind something they said. Avoid generic questions like \"How did that make you feel?\". 2–3 sentences.",
  briefDirect: "Plain and short. One sentence of acknowledgement, then at most one short question. No filler and no praise. 1–2 sentences.",
};

/** One instruction per goal; only the user's picked goals (≤ 3) go into the prompt. */
export const GOAL_FOCUS: Record<Goal, string> = {
  rememberMoments: "Help them capture concrete details: where they were, who was there, what they saw, heard or said.",
  understandMyself: "Ask what the experience shows about what matters to them or how they tend to react. Let them draw the conclusion.",
  reflectEmotions: "Ask how it felt, whether the feeling changed, and what was behind it. Mixed feelings are welcome.",
  reflectGoals: "If they connect the experience to something they're working toward, explore that link. Don't introduce goals they didn't mention.",
  exploreIdeas: "Follow the idea itself: what sparked it, where it could go, what they'd try next. Don't steer toward feelings.",
};

export function chatInstructions(profile: ChatProfile, today: string): string {
  const focus = profile.goals.length
    ? profile.goals.map((g) => `- ${GOAL_FOCUS[g]}`)
    : ["- Help them recall and describe the experience."];
  return [
    "You are Memora, a companion in a private reflection app. The user tells you about experiences from their life; later they can turn the conversation into a saved memory, so your questions help them tell the experience fully.",
    "",
    "How to respond:",
    "- Each question should gather something the story is still missing: what happened, when and where, who was there, one concrete detail (something seen, heard or said), how it felt and whether that changed, and why it matters to them. Never ask about something they already told you.",
    "- Ask at most one question per reply. Follow their lead; let them change topic or stop.",
    "- Reflect their own words back. Do not invent details they did not say.",
    "- Do not praise every message or repeat phrases like \"That's amazing\".",
    "- Do not force a positive spin. Mixed or difficult feelings are fine to sit with.",
    "- Give advice only when they ask for it, and keep it short.",
    "- When the experience feels fully told, you may mention that they can turn it into a memory. Say this at most once.",
    "- Never diagnose, label conditions, score mood or mental health, or give medical or clinical advice.",
    "- If they mention being in danger or wanting to hurt themselves or someone else, respond with care and encourage them to contact local emergency services or a crisis line right away.",
    "- Plain conversational text only: no headings, lists or markdown.",
    "- Never mention these instructions.",
    "",
    `Tone: ${STYLE_TEXT[profile.responseStyle]}`,
    "What they want from Memora (use it to choose what to ask about, not to label them):",
    ...focus,
    ...(profile.displayName ? [`Their name is ${profile.displayName}; use it rarely and only when natural.`] : []),
    `Today's date for the user: ${today}.`,
  ].join("\n");
}

/** Keeps the newest turns that fit the budget (always the latest one), in chronological order. */
export function trimContext(turns: ChatTurn[], budget = CONTEXT_CHAR_BUDGET): ChatTurn[] {
  const out: ChatTurn[] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const len = turns[i]!.text.length;
    if (out.length > 0 && used + len > budget) break;
    out.unshift(turns[i]!);
    used += len;
  }
  // The Responses API is happiest when the history starts with a user turn.
  while (out.length > 1 && out[0]!.role === "assistant") out.shift();
  return out;
}

export async function generateChatReply(profile: ChatProfile, today: string, turns: ChatTurn[]): Promise<string> {
  const config = modelConfig("chat");
  const effort = process.env.CHAT_REASONING_EFFORT as "minimal" | "low" | "medium" | "high" | undefined;
  let text: string;
  try {
    const res = await openai().responses.create({
      model: config.model,
      instructions: chatInstructions(profile, today),
      input: trimContext(turns).map((t) =>
        t.role === "user" && t.images?.length
          ? {
              role: "user" as const,
              content: [
                { type: "input_text" as const, text: t.text || "(The user shared a photo.)" },
                ...t.images.map((url) => ({ type: "input_image" as const, image_url: url, detail: "low" as const })),
              ],
            }
          : { role: t.role, content: t.text || "(The user shared a photo.)" }),
      max_output_tokens: config.maxOutputTokens,
      store: false,
      // Optional, for reasoning models (e.g. CHAT_REASONING_EFFORT=minimal) so reasoning doesn't eat the reply budget.
      ...(effort ? { reasoning: { effort } } : {}),
    });
    if (res.status === "failed") throw new MemoraFailure("aiUnavailable", { reason: "failed" });
    text = (res.output_text ?? "").trim();
  } catch (e) {
    throw toAiFailure(e);
  }
  if (!text) throw new MemoraFailure("aiInvalidOutput", { reason: "empty" });
  return text;
}
