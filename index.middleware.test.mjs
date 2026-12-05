import assert from "node:assert/strict";
import { describe, it } from "node:test";
import rootMiddleware, { onRequest } from "./index.middleware.js";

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
  it("exports onRequest as both named and default export", () => {
    assert.equal(typeof onRequest, "function");
    assert.equal(rootMiddleware.onRequest, onRequest);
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
    assert.equal("thinking" in res, false);
    assert.deepEqual(res.output_config, { effort: "low" });
  });

  it("supports scoped per-plugin options under ctx.options['glm54-nonthinking']", () => {
    const res = onRequest(
      {
        model: "zai/glm-5.5",
        thinking: { type: "disabled" },
        messages: [{ role: "user", content: "probe" }],
      },
      makeCtx({
        options: {
          "glm54-nonthinking": {
            enabled: true,
            match: ["glm-5.4", "glm-5.5"],
            effort: "minimal",
          },
        },
      }),
    );

    assert.ok(res);
    assert.equal("thinking" in res, false);
    assert.deepEqual(res.output_config, { effort: "minimal" });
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
  });

  it("returns undefined on untouched or malformed payloads", () => {
    assert.equal(
      onRequest({ model: "claude-sonnet-4-6", thinking: { type: "disabled" } }, makeCtx()),
      undefined,
    );
    assert.equal(onRequest(null, makeCtx()), undefined);
    assert.equal(onRequest([], makeCtx()), undefined);
  });
});
