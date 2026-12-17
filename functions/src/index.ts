/**
 * Cloud Functions entry point. Export name = callable name (contracts/enums.ts CALLABLE_NAMES).
 * Each export is replaced by its real handler as the feature item lands.
 */
import { callable, TIMEOUT_SECONDS } from "./callable.ts";
import { createConversation as createConversationHandler } from "./handlers/createConversation.ts";
import { deleteAccountData as deleteAccountDataHandler } from "./handlers/deleteAccountData.ts";
import { sendMessage as sendMessageHandler } from "./handlers/sendMessage.ts";
import { generateMemoryDraft as generateMemoryDraftHandler } from "./handlers/generateMemoryDraft.ts";
import { saveMemory as saveMemoryHandler } from "./handlers/saveMemory.ts";
import { updateMemory as updateMemoryHandler } from "./handlers/updateMemory.ts";
import { getMonthlyInsights as getMonthlyInsightsHandler } from "./handlers/getMonthlyInsights.ts";
import { getPeriodInsights as getPeriodInsightsHandler } from "./handlers/getPeriodInsights.ts";
import { deleteMemory as deleteMemoryHandler, setFavorite as setFavoriteHandler } from "./handlers/archive.ts";
import { completeOnboarding as completeOnboardingHandler, updateProfile as updateProfileHandler } from "./handlers/profile.ts";

// A. Profile (item 15)
export const completeOnboarding = callable("completeOnboarding", { operationType: null }, completeOnboardingHandler);
export const updateProfile = callable("updateProfile", { operationType: null }, updateProfileHandler);

// B. Conversation (items 17–20)
export const createConversation = callable("createConversation", { operationType: "createConversation" }, createConversationHandler);
export const sendMessage = callable("sendMessage",
  { operationType: "sendMessage", timeoutSeconds: TIMEOUT_SECONDS.ai, usesOpenAI: true }, sendMessageHandler);

// C. Memory workflow (items 22–26)
export const generateMemoryDraft = callable("generateMemoryDraft",
  { operationType: "generateMemoryDraft", timeoutSeconds: TIMEOUT_SECONDS.ai, usesOpenAI: true }, generateMemoryDraftHandler);
export const saveMemory = callable("saveMemory", { operationType: "saveMemory" }, saveMemoryHandler);

// D. Archive (items 32–33)
export const updateMemory = callable("updateMemory", { operationType: "updateMemory" }, updateMemoryHandler);
export const setFavorite = callable("setFavorite", { operationType: null }, setFavoriteHandler);
export const deleteMemory = callable("deleteMemory", { operationType: "deleteMemory" }, deleteMemoryHandler);

// F. Insights (item 40)
export const getMonthlyInsights = callable("getMonthlyInsights",
  { operationType: "generateMonthlyInsights", timeoutSeconds: TIMEOUT_SECONDS.insights, usesOpenAI: true }, getMonthlyInsightsHandler);
export const getPeriodInsights = callable("getPeriodInsights",
  { operationType: "generatePeriodInsights", timeoutSeconds: TIMEOUT_SECONDS.insights, usesOpenAI: true }, getPeriodInsightsHandler);

// G. Account (item 53)
// No operation record: it would be deleted with the account; every step is idempotent instead.
export const deleteAccountData = callable("deleteAccountData", { operationType: null, allowUnverifiedEmail: true, timeoutSeconds: 300 }, deleteAccountDataHandler);
