import { test } from "node:test";
import assert from "node:assert/strict";
import { CliError, MetaApiError, requiredPermissions, toStructuredError } from "../src/lib/errors";
import permError from "./fixtures/error-missing-permission.json";
import viewersError from "./fixtures/error-story-not-enough-viewers.json";

const meta = (message: string, code?: number, error_subcode?: number) =>
  new MetaApiError({ message, code, error_subcode, type: "OAuthException" });

test("recorded #10 → missing_permission naming the exact permissions + re-auth (unified)", () => {
  const e = toStructuredError(new MetaApiError(permError.error), {
    feature: "account_insights",
    loginType: "unified",
  });
  assert.equal(e.code, "missing_permission");
  assert.deepEqual(e.required_permissions, ["instagram_basic", "instagram_manage_insights"]);
  assert.match(e.message, /instagram_manage_insights/);
  assert.match(e.action!, /Facebook Login for Business configuration/);
  assert.match(e.action!, /instacli auth setup/);
  assert.equal(e.meta?.code, 10);
  assert.equal(e.meta?.message, "(#10) Application does not have permission for this action");
});

test("#10 on Instagram Login names the instagram_business_* permissions", () => {
  const e = toStructuredError(new MetaApiError(permError.error), {
    feature: "media_insights",
    loginType: "instagram",
  });
  assert.deepEqual(e.required_permissions, [
    "instagram_business_basic",
    "instagram_business_manage_insights",
  ]);
  assert.match(e.action!, /auth token --legacy/);
});

test("#10 on discover additionally names pages_read_engagement", () => {
  const e = toStructuredError(new MetaApiError(permError.error), {
    feature: "discover",
    loginType: "unified",
  });
  assert.deepEqual(e.required_permissions, [
    "instagram_basic",
    "instagram_manage_insights",
    "pages_read_engagement",
  ]);
});

test("#10 'Not enough viewers' is NOT a permission problem", () => {
  const e = toStructuredError(new MetaApiError(viewersError.error), {
    feature: "media_insights",
    loginType: "unified",
  });
  assert.equal(e.code, "story_not_enough_viewers");
  assert.equal(e.required_permissions, undefined);
});

test("expired / unknown media → not_found with the 24 h hint", () => {
  const e = toStructuredError(
    meta("Unsupported get request. Object with ID '1' does not exist, cannot be loaded due to missing permissions, or does not support this operation.", 100, 33),
    { feature: "media_insights", loginType: "unified" }
  );
  assert.equal(e.code, "not_found");
  assert.match(e.message, /24 hours/);
});

test("other mappings: token, rate limit, followers, range, unknown, invalid, discover user", () => {
  const c = { feature: "account_insights" as const, loginType: "unified" as const };
  assert.equal(toStructuredError(meta("Error validating access token", 190), c).code, "token_invalid");
  assert.equal(toStructuredError(meta("(#4) Application request limit reached", 4), c).code, "rate_limited");
  assert.equal(
    toStructuredError(meta("(#100) … fewer than 100 followers", 100), c).code,
    "not_enough_followers"
  );
  assert.equal(
    toStructuredError(meta("(#100) There cannot be more than 30 days (2592000 s) between since and until", 100), c).code,
    "range_too_large"
  );
  assert.equal(toStructuredError(meta("An unknown error has occurred.", 1), c).code, "meta_unknown_error");
  assert.equal(toStructuredError(meta("(#100) metric[0] must be one of …", 100), c).code, "invalid_request");
  assert.match(
    toStructuredError(meta("(#100) x", 100), { feature: "media_insights", loginType: "unified" }).message,
    /album/
  );
  assert.equal(
    toStructuredError(meta("Invalid user id", 110), { feature: "discover", loginType: "unified" }).code,
    "user_not_found"
  );
  assert.equal(toStructuredError(meta("Something new", 9999), c).code, "meta_error");
});

test("non-Meta errors: CliError passes through, config and unknown errors get a code", () => {
  const cli = new CliError({ code: "unsupported_login_type", message: "x" });
  assert.equal(toStructuredError(cli).code, "unsupported_login_type");
  assert.equal(
    toStructuredError(new Error("Not configured. Run `instacli auth setup` to get started.")).code,
    "not_configured"
  );
  assert.equal(toStructuredError(new Error("boom")).code, "internal_error");
  assert.equal(toStructuredError("boom").message, "boom");
});

test("MetaApiError stays a plain Error with Meta's message (existing commands unchanged)", () => {
  const e = new MetaApiError(permError.error);
  assert.ok(e instanceof Error);
  assert.equal(e.message, permError.error.message);
});

test("discover needs no permission list on Instagram Login (unsupported there)", () => {
  assert.deepEqual(requiredPermissions("discover", "instagram"), []);
  assert.deepEqual(requiredPermissions("stories", "unified"), ["instagram_basic"]);
});
