/**
 * Magpie gateway middleware: glm54-nonthinking
 *
 * Rewrites "thinking disabled" requests targeting GLM-5.4 in-place (keeping the
 * original `body.model`) so upstreams that reject disabling thinking with HTTP
 * 400 still succeed for title generation, Auto mode review, health probes, etc.
 *
 * Designed for Magpie's embedded Go JS runtime (moejs, 250ms per-hook budget):
 * pure standard JavaScript with zero runtime dependencies.
 *
 * Supported `ctx.options`:
 * - `match`: string | string[] — case-insensitive substring(s) matched against
 *   `body.model` (default: `["glm-5.4"]`).
 * - `effort`: string — target reasoning effort level applied when rewriting
 *   (default: `"low"`).
 */

const DEFAULT_MATCH = ["glm-5.4"];
const DEFAULT_EFFORT = "low";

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

function matchesModel(model, matchers) {
  const lower = normalizeLower(model);
  if (!lower || matchers.length === 0) return false;
  for (let i = 0; i < matchers.length; i++) {
    if (lower.includes(matchers[i])) return true;
  }
  return false;
}

function detectProtocol(body, ctx, signals) {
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

export function onRequest(body, ctx) {
  try {
    if (!isPlainObject(body)) return undefined;

    const safeCtx = isPlainObject(ctx) ? ctx : {};
    const options = isPlainObject(safeCtx.options) ? safeCtx.options : {};

    if (typeof body.model !== "string" || !body.model.trim()) {
      return undefined;
    }

    const matchers = resolveMatchers(options);
    if (!matchesModel(body.model, matchers)) return undefined;

    const hasDisabledThinking =
      isPlainObject(body.thinking) &&
      normalizeLower(body.thinking.type) === "disabled";
    const hasReasoningEffortDisabled = isDisabledEffort(body.reasoning_effort);
    const hasOutputConfigDisabled =
      isPlainObject(body.output_config) &&
      isDisabledEffort(body.output_config.effort);
    const hasReasoningObjDisabled =
      isPlainObject(body.reasoning) &&
      isDisabledEffort(body.reasoning.effort);

    if (
      !hasDisabledThinking &&
      !hasReasoningEffortDisabled &&
      !hasOutputConfigDisabled &&
      !hasReasoningObjDisabled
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
    delete next.thinking;

    if (protocol === "anthropic") {
      const prevOutputConfig = isPlainObject(body.output_config)
        ? body.output_config
        : {};
      next.output_config = { ...prevOutputConfig, effort };
      if (hasReasoningEffortDisabled) {
        delete next.reasoning_effort;
      }
      if (hasReasoningObjDisabled) {
        delete next.reasoning;
      }
    } else {
      next.reasoning_effort = effort;
      if (hasReasoningObjDisabled) {
        next.reasoning = { ...body.reasoning, effort };
      }
      if (hasOutputConfigDisabled) {
        next.output_config = { ...body.output_config, effort };
      }
    }

    return next;
  } catch (_err) {
    return undefined;
  }
}

export default { onRequest };
