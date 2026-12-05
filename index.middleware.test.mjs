import assert from "node:assert/strict";
import { describe, it } from "node:test";
import rootMiddleware, { onProvider, onRequest } from "./index.middleware.js";

function makeCtx(overrides = {}) {
  return {
    protocol: "anthropic",
    model: "glm-5.4",
    stream: false,
    path: "/v1/messages",
    options: {},
    state: {},
    reject() {},
    ...overrides,
  };
}

describe("root magpie-plugins middleware entry", () => {
  it("exports onRequest and onProvider as both named and default exports", () => {
    assert.equal(typeof onRequest, "function");
    assert.equal(typeof onProvider, "function");
    assert.equal(rootMiddleware.onRequest, onRequest);
    assert.equal(rootMiddleware.onProvider, onProvider);
  });

  it("runs glm54-nonthinking with default options when installed directly from repo root", () => {
    const res = onRequest(
      {
        model: "glm-5.4",
        max_tokens: 256,
        thinking: { type: "disabled" },
        messages: [{ role: "user", content: "Title?" }],
      },
      makeCtx(),
    );

    assert.ok(res);
    assert.equal(res.model, "glm-5.4");
    assert.deepEqual(res.thinking, { type: "adaptive" });
    assert.deepEqual(res.output_config, { effort: "low" });
  });

  it("handles mapped aliases (mythos-magpie-* / claude-sonnet-5) via root onProvider", () => {
    const body = {
      model: "mythos-magpie-9823662022",
      max_tokens: 256,
      thinking: { type: "disabled" },
      messages: [{ role: "user", content: "Title?" }],
    };
    const ctx = makeCtx({ model: body.model });

    assert.equal(onRequest(body, ctx), undefined);

    const res = onProvider(body, {
      ...ctx,
      provider: { id: "zhipu", name: "Zhipu", model: "glm-5.4" },
    });
    assert.ok(res);
    assert.equal(res.model, "mythos-magpie-9823662022");
    assert.deepEqual(res.thinking, { type: "adaptive" });
    assert.deepEqual(res.output_config, { effort: "low" });
  });

  it("supports scoped per-plugin options in both onRequest and onProvider", () => {
    const options = {
      "glm54-nonthinking": {
        enabled: true,
        match: ["glm-5.4", "glm-5.5"],
        effort: "minimal",
        thinking_type: "adaptive",
      },
    };

    const reqRes = onRequest(
      {
        model: "zai/glm-5.5",
        thinking: { type: "disabled" },
        messages: [{ role: "user", content: "probe" }],
      },
      makeCtx({ options }),
    );
    assert.ok(reqRes);
    assert.deepEqual(reqRes.thinking, { type: "adaptive" });
    assert.deepEqual(reqRes.output_config, { effort: "minimal" });

    const provRes = onProvider(
      {
        model: "claude-sonnet-5",
        messages: [{ role: "user", content: "probe" }],
      },
      makeCtx({
        model: "claude-sonnet-5",
        options,
        provider: { id: "zai", name: "ZAI", model: "glm-5.5" },
      }),
    );
    assert.ok(provRes);
    assert.deepEqual(provRes.thinking, { type: "adaptive" });
    assert.deepEqual(provRes.output_config, { effort: "minimal" });
  });

  it("supports flat top-level options shorthand", () => {
    const res = onRequest(
      {
        model: "zai/glm-5.5",
        reasoning_effort: "none",
        messages: [{ role: "user", content: "probe" }],
      },
      makeCtx({
        protocol: "chat",
        path: "/v1/chat/completions",
        options: { match: "glm-5", effort: "minimal" },
      }),
    );

    assert.ok(res);
    assert.equal(res.reasoning_effort, "minimal");
  });

  it("allows disabling glm54-nonthinking via enabled: false or boolean false", () => {
    const body = {
      model: "glm-5.4",
      thinking: { type: "disabled" },
      messages: [{ role: "user", content: "probe" }],
    };

    assert.equal(
      onRequest(body, makeCtx({ options: { "glm54-nonthinking": { enabled: false } } })),
      undefined,
    );
    assert.equal(
      onRequest(body, makeCtx({ options: { "glm54-nonthinking": false } })),
      undefined,
    );
    assert.equal(
      onProvider(
        { model: "claude-sonnet-5", thinking: { type: "disabled" } },
        makeCtx({
          options: { "glm54-nonthinking": { enabled: false } },
          provider: { id: "zhipu", model: "glm-5.4" },
        }),
      ),
      undefined,
    );
  });

  it("returns undefined on untouched or malformed payloads", () => {
    assert.equal(
      onRequest({ model: "claude-sonnet-4-6", thinking: { type: "disabled" } }, makeCtx()),
      undefined,
    );
    assert.equal(
      onProvider(
        { model: "claude-sonnet-5", thinking: { type: "disabled" } },
        makeCtx({ provider: { id: "anthropic", model: "claude-sonnet-4-6" } }),
      ),
      undefined,
    );
    assert.equal(onRequest(null, makeCtx()), undefined);
    assert.equal(onRequest([], makeCtx()), undefined);
    assert.equal(onProvider(null, makeCtx({ provider: { model: "glm-5.4" } })), undefined);
  });
});
