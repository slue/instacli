import { LoginType } from "./config";

/**
 * Error thrown by the HTTP layer for a Graph API error payload. Keeps Meta's
 * code / subcode / type so callers can classify it (the message alone is
 * ambiguous: "(#10)" is both "missing permission" and "not enough viewers").
 */
export class MetaApiError extends Error {
  code?: number;
  subcode?: number;
  type?: string;
  fbtraceId?: string;
  constructor(payload: {
    message: string;
    code?: number;
    error_subcode?: number;
    type?: string;
    fbtrace_id?: string;
  }) {
    super(payload.message);
    this.name = "MetaApiError";
    this.code = payload.code;
    this.subcode = payload.error_subcode;
    this.type = payload.type;
    this.fbtraceId = payload.fbtrace_id;
  }
}

export type Feature = "account_insights" | "media_insights" | "stories" | "discover";

/** Stable error codes — agents branch on these, never on the message text. */
export type ErrorCode =
  | "not_configured"
  | "invalid_argument"
  | "unsupported_login_type"
  | "missing_permission"
  | "token_invalid"
  | "rate_limited"
  | "not_found"
  | "story_not_enough_viewers"
  | "not_enough_followers"
  | "range_too_large"
  | "user_not_found"
  | "invalid_request"
  | "meta_unknown_error"
  | "meta_error"
  | "internal_error";

export interface StructuredError {
  code: ErrorCode;
  message: string;
  /** What the operator has to do, if anything can be done. */
  action?: string;
  /** Permissions the feature needs for this login type (missing_permission only). */
  required_permissions?: string[];
  login_type?: LoginType;
  /** Meta's original error, untouched, for debugging. */
  meta?: { code?: number; subcode?: number; type?: string; message: string; fbtrace_id?: string };
}

/** Error carrying a ready-made structured payload (argument errors, unsupported login, …). */
export class CliError extends Error {
  structured: StructuredError;
  constructor(structured: StructuredError) {
    super(structured.message);
    this.name = "CliError";
    this.structured = structured;
  }
}

/**
 * Permissions per feature and login type. Sources: docs/insights.md §Sources.
 * The Unified-Login list for `discover` is taken from the Business Discovery
 * reference, which is written for Facebook Login — unverified for Unified Login.
 */
export function requiredPermissions(feature: Feature, loginType: LoginType): string[] {
  if (loginType === "instagram") {
    if (feature === "discover") return [];
    if (feature === "stories") return ["instagram_business_basic"];
    return ["instagram_business_basic", "instagram_business_manage_insights"];
  }
  switch (feature) {
    case "discover":
      return ["instagram_basic", "instagram_manage_insights", "pages_read_engagement"];
    case "stories":
      return ["instagram_basic"];
    default:
      return ["instagram_basic", "instagram_manage_insights"];
  }
}

function reauthAction(loginType: LoginType, permissions: string[]): string {
  const list = permissions.join(", ");
  if (loginType === "unified") {
    return (
      `Make sure the app's Facebook Login for Business configuration contains ${list} ` +
      "(Meta App Dashboard), then re-authorize: `instacli auth setup` " +
      "(a token only carries the permissions its configuration had at login time)."
    );
  }
  return (
    `Make sure the app's Instagram Login permissions contain ${list}, then re-authorize ` +
    "with those scopes and store the new token: `instacli auth token --legacy`."
  );
}

const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80002]);

/**
 * Strip credentials from any text that may end up in output. node-fetch puts the full request
 * URL (with `access_token=` in the query) into its own error messages on network failures and
 * non-JSON bodies, so every message is redacted before it leaves the CLI.
 */
export function redactSecrets(text: string): string {
  return text.replace(/((?:access_token|client_secret|input_token)=)[^&\s"']+/gi, "$1[REDACTED]");
}

function redactStructured(e: StructuredError): StructuredError {
  return JSON.parse(redactSecrets(JSON.stringify(e)));
}

/** Map any thrown value to the stable structured error (credentials redacted). */
export function toStructuredError(
  err: unknown,
  ctx: { feature?: Feature; loginType?: LoginType } = {}
): StructuredError {
  return redactStructured(mapError(err, ctx));
}

function mapError(
  err: unknown,
  ctx: { feature?: Feature; loginType?: LoginType } = {}
): StructuredError {
  if (err instanceof CliError) return err.structured;

  if (!(err instanceof MetaApiError)) {
    const message = err instanceof Error ? err.message : String(err);
    if (/^Not configured/.test(message)) {
      return { code: "not_configured", message, action: "Run `instacli auth setup`." };
    }
    return { code: "internal_error", message };
  }

  const loginType = ctx.loginType ?? "unified";
  const feature = ctx.feature ?? "account_insights";
  const meta = {
    code: err.code,
    subcode: err.subcode,
    type: err.type,
    message: err.message,
    fbtrace_id: err.fbtraceId,
  };
  const msg = err.message;
  const base = { login_type: loginType, meta };

  if (err.code === 190) {
    return {
      ...base,
      code: "token_invalid",
      message: "The access token is invalid or expired.",
      action: "Re-authorize: `instacli auth setup`.",
    };
  }

  if (err.code !== undefined && RATE_LIMIT_CODES.has(err.code)) {
    return {
      ...base,
      code: "rate_limited",
      message: "Meta rate limit reached.",
      action: "Wait and retry later.",
    };
  }

  // Documented: "(#10) Not enough viewers for the media to show insights."
  if (err.code === 10 && /not enough viewers/i.test(msg)) {
    return {
      ...base,
      code: "story_not_enough_viewers",
      message:
        "Meta withholds story metrics while a value is below 5 viewers. Not an error on your side.",
      action: "Retry later while the story is still live (24 h).",
    };
  }

  // Recorded live: "(#10) Application does not have permission for this action".
  if (
    (err.code === 10 || err.code === 200 || err.code === 3) &&
    /permission/i.test(msg)
  ) {
    const perms = requiredPermissions(feature, loginType);
    return {
      ...base,
      code: "missing_permission",
      message:
        `Meta refused the request (#${err.code}): the token lacks a permission this command needs. ` +
        `Required for login type "${loginType}": ${perms.join(", ")}.`,
      required_permissions: perms,
      action: reauthAction(loginType, perms),
    };
  }

  // Assumption (not in Meta's docs): wording of the <100-followers refusal.
  if (/100 followers/i.test(msg)) {
    return {
      ...base,
      code: "not_enough_followers",
      message: "Meta does not return this metric for accounts with fewer than 100 followers.",
    };
  }

  // Assumption (not in Meta's docs): "There cannot be more than 30 days (2592000 s) between since and until".
  if (/30 days/i.test(msg) && /since|until/i.test(msg)) {
    return {
      ...base,
      code: "range_too_large",
      message: "Meta accepts at most 30 days between --since and --until per request.",
      action: "Use a range of 30 days or less (e.g. --days 30) and run several windows.",
    };
  }

  if (feature === "discover" && (err.code === 110 || /cannot find user|invalid user id/i.test(msg))) {
    return {
      ...base,
      code: "user_not_found",
      message:
        "No Instagram professional account with this username is visible to Business Discovery " +
        "(wrong username, personal account, or age-gated account).",
    };
  }

  // Graph API: object gone / not readable. For stories this is the 24 h expiry.
  if (err.code === 100 && (err.subcode === 33 || /does not exist|unsupported get request/i.test(msg))) {
    return {
      ...base,
      code: "not_found",
      message:
        feature === "media_insights" || feature === "stories"
          ? "Media not found or no longer readable. Stories and their metrics are only available for 24 hours."
          : "Object not found or not readable with this token.",
    };
  }

  // Documented: unsupported breakdown → "An unknown error has occurred."
  if (err.code === 1 || err.code === 2 || /unknown error/i.test(msg)) {
    return {
      ...base,
      code: "meta_unknown_error",
      message:
        "Meta answered with an unknown error. Documented cause: a breakdown that the requested metric does not support.",
      action: "Retry without --breakdown, or with a single metric.",
    };
  }

  if (err.code === 100) {
    return {
      ...base,
      code: "invalid_request",
      message:
        `Meta rejected the request: ${msg}` +
        (feature === "media_insights"
          ? " (Note: media inside an album has no insights — query the album itself.)"
          : ""),
    };
  }

  return { ...base, code: "meta_error", message: msg };
}
