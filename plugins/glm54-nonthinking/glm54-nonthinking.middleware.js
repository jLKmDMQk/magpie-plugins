/**
 * Magpie gateway middleware: glm54-nonthinking
 *
 * Rewrites "thinking disabled" (and omitted-thinking Anthropic) requests
 * targeting GLM-5.4 in-place (keeping the original `body.model`) by turning
 * thinking ON at the lowest reasoning effort (default `thinking: { type:
 * "adaptive" }` + `output_config.effort: "low"` for Anthropic Messages, or
 * `reasoning_effort: "low"` for OpenAI Chat / Responses).
 *
 * Why enable thinking instead of deleting `body.thinking`?
 * In yetone/magpie (`internal/gateway/gateway.go` -> `thinkingOffUnlessAsked`),
 * any non-Claude Anthropic request without a `thinking` field has
 * `"thinking": {"type": "disabled"}` re-injected AFTER `onRequest`/`onProvider`,
 * and `parseAnthropic` ignores `output_config.effort` when `thinking` is absent.
 * Explicitly setting `thinking` prevents Magpie from re-disabling thinking and
 * guarantees `output_config.effort` is honored on both relay and translated paths.
 *
 * Hooks:
 * - `onRequest`: matches directly when `body.model` contains the target keyword
 *   (default `"glm-5.4"`).
 * - `onProvider`: matches after Magpie resolves model aliases / routing groups
 *   (e.g. Claude Desktop `mythos-magpie-*` or `claude-sonnet-*` mapped to an
 *   upstream `glm-5.4` provider), rewriting only the tries routed to GLM-5.4.
 *
 * Designed for Magpie's embedded Go JS runtime (moejs, 250ms per-hook budget):
 * pure standard JavaScript with zero runtime dependencies.
 *
 * Supported `ctx.options`:
 * - `match`: string | string[] — case-insensitive substring(s) matched against
 *   `body.model` (in `onRequest`) or `ctx.provider.model` /
 *   `${ctx.provider.id}/${ctx.provider.model}` (in `onProvider`). Default:
 *   `["glm-5.4"]`.
 * - `effort`: string — target reasoning effort level applied when rewriting
 *   (default: `"low"`).
 * - `thinking_type`: `"adaptive" | "enabled"` — Anthropic `thinking.type` value
 *   to inject when enabling thinking (default: `"adaptive"`).
 * - `budget_tokens`: number — `thinking.budget_tokens` used when
 *   `thinking_type === "enabled"` (default: `1024`).
 * - `rewrite_missing_thinking`: boolean — whether Anthropic Messages requests
 *   omitting `body.thinking` (e.g. title generation / probes) should also be
 *   rewritten (default: `true`).
 */

const DEFAULT_MATCH = ["glm-5.4"];
const DEFAULT_EFFORT = "low";
const DEFAULT_THINKING_TYPE = "adaptive";
const DEFAULT_BUDGET_TOKENS = 1024;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeLower(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isDisabledEffort(value) {
  const normalized = normalizeLower(value);
  return normalized === "none" || normalized === "off";
}

function isDisabledThinkingType(value) {
  const normalized = normalizeLower(value);
  return normalized === "disabled" || normalized === "between_tools";
}

function resolveMatchers(options) {
  const raw = options.match;
  if (raw === undefined || raw === null) {
    return DEFAULT_MATCH;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim().toLowerCase();
    return trimmed ? [trimmed] : DEFAULT_MATCH;
  }
  if (Array.isArray(raw)) {
    const list = [];
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (typeof item === "string") {
        const trimmed = item.trim().toLowerCase();
        if (trimmed) list.push(trimmed);
      }
    }
    return list;
  }
  return DEFAULT_MATCH;
}

function resolveEffort(options) {
  if (typeof options.effort === "string") {
    const trimmed = options.effort.trim();
    if (trimmed) return trimmed;
  }
  return DEFAULT_EFFORT;
}

function resolveThinkingType(options) {
  const normalized = normalizeLower(options.thinking_type);
  if (normalized === "enabled" || normalized === "adaptive") {
    return normalized;
  }
  return DEFAULT_THINKING_TYPE;
}

function resolveBudgetTokens(options) {
  const raw = options.budget_tokens;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) {
    return Math.floor(raw);
  }
  return DEFAULT_BUDGET_TOKENS;
}

function matchesModel(model, matchers) {
  const lower = normalizeLower(model);
  if (!lower || matchers.length === 0) return false;
  for (let i = 0; i < matchers.length; i++) {
    if (lower.includes(matchers[i])) return true;
  }
  return false;
}

function detectExplicitProtocol(ctx) {
  const proto = normalizeLower(ctx && ctx.protocol);
  if (proto === "anthropic") return "anthropic";
  if (
    proto === "chat" ||
    proto === "responses" ||
    proto === "openai" ||
    proto === "openai-chat" ||
    proto === "openai-responses"
  ) {
    return "openai";
  }

  const path = normalizeLower(ctx && ctx.path);
  if (path.includes("/messages")) return "anthropic";
  if (path.includes("/chat/completions") || path.includes("/responses")) {
    return "openai";
  }
  return "";
}

function detectProtocol(body, ctx, signals) {
  const explicit = detectExplicitProtocol(ctx);
  if (explicit) return explicit;

  if (
    signals.hasDisabledThinking ||
    signals.hasOutputConfigDisabled ||
    isPlainObject(body.output_config)
  ) {
    return "anthropic";
  }
  if (
    signals.hasReasoningEffortDisabled ||
    signals.hasReasoningObjDisabled ||
    typeof body.reasoning_effort === "string"
  ) {
    return "openai";
  }
  return "anthropic";
}

function rewriteBody(body, safeCtx, options) {
  const explicitProtocol = detectExplicitProtocol(safeCtx);
  const thinkingObj = isPlainObject(body.thinking) ? body.thinking : null;
  const thinkingType = thinkingObj ? normalizeLower(thinkingObj.type) : "";

  const hasDisabledThinking = thinkingObj !== null && isDisabledThinkingType(thinkingType);
  const hasReasoningEffortDisabled = isDisabledEffort(body.reasoning_effort);
  const hasOutputConfigDisabled =
    isPlainObject(body.output_config) &&
    isDisabledEffort(body.output_config.effort);
  const hasReasoningObjDisabled =
    isPlainObject(body.reasoning) &&
    isDisabledEffort(body.reasoning.effort);

  // On Anthropic Messages, omitting `thinking` means "thinking off", and
  // Magpie's `thinkingOffUnlessAsked` will append `"thinking":{"type":"disabled"}`
  // right after middleware runs unless `thinking` is explicitly set.
  const rewriteMissingThinking = options.rewrite_missing_thinking !== false;
  const hasMissingAnthropicThinking =
    rewriteMissingThinking &&
    explicitProtocol === "anthropic" &&
    (body.thinking === undefined || body.thinking === null);

  if (
    !hasDisabledThinking &&
    !hasReasoningEffortDisabled &&
    !hasOutputConfigDisabled &&
    !hasReasoningObjDisabled &&
    !hasMissingAnthropicThinking
  ) {
    return undefined;
  }

  const effort = resolveEffort(options);
  const protocol = detectProtocol(body, safeCtx, {
    hasDisabledThinking,
    hasReasoningEffortDisabled,
    hasOutputConfigDisabled,
    hasReasoningObjDisabled,
  });

  const next = { ...body };

  if (protocol === "anthropic") {
    const targetThinkingType = resolveThinkingType(options);
    if (targetThinkingType === "enabled") {
      const budget = resolveBudgetTokens(options);
      next.thinking = { type: "enabled", budget_tokens: budget };
      if (typeof next.max_tokens === "number" && next.max_tokens <= budget) {
        next.max_tokens = budget + Math.max(Math.floor(next.max_tokens), 1);
      }
    } else {
      next.thinking = { type: "adaptive" };
    }

    const prevOutputConfig = isPlainObject(body.output_config)
      ? body.output_config
      : {};
    next.output_config = { ...prevOutputConfig, effort };

    // Sampling controls are incompatible with thinking mode on Anthropic APIs.
    delete next.temperature;
    delete next.top_p;
    delete next.top_k;

    if (hasReasoningEffortDisabled) {
      delete next.reasoning_effort;
    }
    if (hasReasoningObjDisabled) {
      delete next.reasoning;
    }
  } else {
    delete next.thinking;
    next.reasoning_effort = effort;
    if (hasReasoningObjDisabled) {
      next.reasoning = { ...body.reasoning, effort };
    }
    if (hasOutputConfigDisabled) {
      next.output_config = { ...body.output_config, effort };
    }
  }

  return next;
}

export function onRequest(body, ctx) {
  try {
    if (!isPlainObject(body)) return undefined;
    if (typeof body.model !== "string" || !body.model.trim()) {
      return undefined;
    }

    const safeCtx = isPlainObject(ctx) ? ctx : {};
    const options = isPlainObject(safeCtx.options) ? safeCtx.options : {};

    const matchers = resolveMatchers(options);
    if (!matchesModel(body.model, matchers)) return undefined;

    const next = rewriteBody(body, safeCtx, options);
    if (next && isPlainObject(safeCtx.state)) {
      safeCtx.state.glm54NonthinkingRewritten = true;
    }
    return next;
  } catch (_err) {
    return undefined;
  }
}

export function onProvider(body, ctx) {
  try {
    if (!isPlainObject(body)) return undefined;

    const safeCtx = isPlainObject(ctx) ? ctx : {};
    if (
      isPlainObject(safeCtx.state) &&
      safeCtx.state.glm54NonthinkingRewritten === true
    ) {
      return undefined;
    }

    const provider = isPlainObject(safeCtx.provider) ? safeCtx.provider : null;
    if (
      !provider ||
      typeof provider.model !== "string" ||
      !provider.model.trim()
    ) {
      return undefined;
    }

    const options = isPlainObject(safeCtx.options) ? safeCtx.options : {};
    const matchers = resolveMatchers(options);

    const providerModel = provider.model;
    const qualifiedModel =
      typeof provider.id === "string" && provider.id.trim()
        ? provider.id.trim() + "/" + providerModel
        : "";

    if (
      !matchesModel(providerModel, matchers) &&
      !(qualifiedModel && matchesModel(qualifiedModel, matchers))
    ) {
      return undefined;
    }

    return rewriteBody(body, safeCtx, options);
  } catch (_err) {
    return undefined;
  }
}

export default { onRequest, onProvider };
