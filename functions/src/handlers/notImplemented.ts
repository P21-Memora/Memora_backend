import type { CallableName } from "../contracts/enums.ts";
import type { Handler } from "../handle.ts";
import { MemoraFailure } from "../lib/failure.ts";

/** Placeholder so the app can already call every function; replace per feature item. */
export const notImplemented = <N extends CallableName>(): Handler<N> => async () => {
  throw new MemoraFailure("internal", { reason: "notImplemented" });
};
