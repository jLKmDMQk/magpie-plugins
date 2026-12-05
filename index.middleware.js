/**
 * Root gateway middleware entry for jLKmDMQk/magpie-plugins.
 *
 * Allows installing this repository directly in Magpie via GitHub URL
 * (`https://github.com/jLKmDMQk/magpie-plugins` or `github:jLKmDMQk/magpie-plugins`),
 * while each plugin under `./plugins/<name>/` also stays independently installable.
 *
 * Pure standard ES module (relative imports only, zero external dependencies)
 * compatible with Magpie's embedded Go JS runtime (moejs).
 *
 * Supported `ctx.options` formats:
 * 1. Per-plugin scoped options (recommended for multi-plugin setups):
 *    `{ "glm54-nonthinking": { "enabled": true, "match": ["glm-5.4"], "effort": "low" } }`
 *    Set a plugin key to `false` or `{ "enabled": false }` to disable it.
 * 2. Flat options shorthand (used when no scoped key is set for the plugin):
 *    `{ "match": ["glm-5.4"], "effort": "minimal" }`
 */

import {
  onRequest as glm54NonthinkingRequest,
  onProvider as glm54NonthinkingProvider,
} from "./plugins/glm54-nonthinking/glm54-nonthinking.middleware.js";

const PLUGINS = [
  {
    name: "glm54-nonthinking",
    onRequest: glm54NonthinkingRequest,
    onProvider: glm54NonthinkingProvider,
  },
];

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function resolvePluginOptions(rootOptions, pluginName) {
  if (Object.prototype.hasOwnProperty.call(rootOptions, pluginName)) {
    const scoped = rootOptions[pluginName];
    if (scoped === false) return null;
    if (isPlainObject(scoped)) {
      if (scoped.enabled === false) return null;
      return scoped;
    }
    return {};
  }
  return rootOptions;
}

function runHook(hookName, body, ctx) {
  try {
    if (!isPlainObject(body)) return undefined;

    const safeCtx = isPlainObject(ctx) ? ctx : {};
    const rootOptions = isPlainObject(safeCtx.options) ? safeCtx.options : {};

    let current = body;
    let changed = false;

    for (let i = 0; i < PLUGINS.length; i++) {
      const plugin = PLUGINS[i];
      const fn = plugin[hookName];
      if (typeof fn !== "function") continue;

      const pluginOptions = resolvePluginOptions(rootOptions, plugin.name);
      if (pluginOptions === null) continue;

      const pluginCtx =
        pluginOptions === safeCtx.options && isPlainObject(ctx)
          ? ctx
          : { ...safeCtx, options: pluginOptions };

      try {
        const next = fn(current, pluginCtx);
        if (isPlainObject(next)) {
          current = next;
          changed = true;
        }
      } catch (_pluginErr) {
        // Fail-open per plugin so one plugin never blocks others or the request
      }
    }

    return changed ? current : undefined;
  } catch (_err) {
    return undefined;
  }
}

export function onRequest(body, ctx) {
  return runHook("onRequest", body, ctx);
}

export function onProvider(body, ctx) {
  return runHook("onProvider", body, ctx);
}

export default { onRequest, onProvider };
