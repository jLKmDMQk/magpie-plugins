import assert from "node:assert/strict";
import { describe, it } from "node:test";
import middleware, {
  onProvider,
  onRequest,
} from "./glm54-nonthinking.middleware.js";

function makeCtx(overrides = {}) {
  return {
    protocol: "anthropic",
    model: "glm-5.4",
    stream: false,
    path: "/v1/messages",
    agent: "claude-code",
    options: {},
    state: {},
    reject() {},
    ...overrides,
  };
}

describe("glm54-nonthinking middleware", () => {
  it("exports onRequest and onProvider as both named and default exports", () => {
    assert.equal(typeof onRequest, "function");
    assert.equal(typeof onProvider, "function");
    assert.equal(middleware.onRequest, onRequest);
    assert.equal(middleware.onProvider, onProvider);
  });

  describe("Anthropic Messages protocol rewrites", () => {
    it("enables adaptive thinking and sets output_config.effort to 'low' when thinking.type is 'disabled'", () => {
      const input = {
        model: "glm-5.4",
        max_tokens: 1024,
        temperature: 0,
        top_p: 0.9,
        top_k: 40,
        thinking: { type: "disabled" },
        messages: [{ role: "user", content: "Generate a short title" }],
      };
      const snapshot = structuredClone(input);

      const result = onRequest(input, makeCtx({ protocol: "anthropic" }));

      assert.ok(result && typeof result === "object");
      assert.equal(result.model, "glm-5.4");
      assert.deepEqual(result.thinking, { type: "adaptive" });
      assert.deepEqual(result.output_config, { effort: "low" });
      assert.equal(result.max_tokens, 1024);
      assert.equal("temperature" in result, false);
      assert.equal("top_p" in result, false);
      assert.equal("top_k" in result, false);
      assert.deepEqual(result.messages, input.messages);
      assert.equal("reasoning_effort" in result, false);
      // Original caller object is not mutated
      assert.deepEqual(input, snapshot);
    });

    it("enables adaptive thinking for Anthropic requests omitting thinking (title gen / probes)", () => {
      const input = {
        model: "glm-5.4",
        max_tokens: 1,
        messages: [{ role: "user", content: "." }],
      };

      const result = onRequest(input, makeCtx({ protocol: "anthropic" }));

      assert.ok(result);
      assert.equal(result.model, "glm-5.4");
      assert.deepEqual(result.thinking, { type: "adaptive" });
      assert.deepEqual(result.output_config, { effort: "low" });
      assert.equal(result.max_tokens, 1);
    });

    it("enables adaptive thinking when thinking.type is 'between_tools'", () => {
      const input = {
        model: "glm-5.4",
        max_tokens: 512,
        thinking: { type: "between_tools" },
        messages: [{ role: "user", content: "Next step" }],
      };

      const result = onRequest(input, makeCtx({ protocol: "anthropic" }));

      assert.ok(result);
      assert.deepEqual(result.thinking, { type: "adaptive" });
      assert.deepEqual(result.output_config, { effort: "low" });
    });

    it("matches model names containing glm-5.4 case-insensitively and preserves existing output_config keys", () => {
      const input = {
        model: "zhipu/GLM-5.4-Plus",
        max_tokens: 512,
        thinking: { type: "disabled" },
        output_config: {
          effort: "none",
          format: { type: "json_schema", schema: { type: "object" } },
        },
        messages: [{ role: "user", content: "Auto mode check" }],
      };

      const result = onRequest(
        input,
        makeCtx({ protocol: "anthropic", model: input.model }),
      );

      assert.ok(result);
      assert.equal(result.model, "zhipu/GLM-5.4-Plus");
      assert.deepEqual(result.thinking, { type: "adaptive" });
      assert.deepEqual(result.output_config, {
        effort: "low",
        format: { type: "json_schema", schema: { type: "object" } },
      });
    });

    it("rewrites Anthropic request when only output_config.effort is 'none'", () => {
      const input = {
        model: "glm-5.4",
        max_tokens: 256,
        thinking: { type: "adaptive" },
        output_config: { effort: "none" },
        messages: [{ role: "user", content: "ping" }],
      };

      const result = onRequest(input, makeCtx({ protocol: "anthropic" }));

      assert.ok(result);
      assert.equal(result.model, "glm-5.4");
      assert.deepEqual(result.thinking, { type: "adaptive" });
      assert.deepEqual(result.output_config, { effort: "low" });
    });

    it("supports options.thinking_type='enabled' with budget_tokens and raises max_tokens past budget", () => {
      const input = {
        model: "glm-5.4",
        max_tokens: 64,
        temperature: 0.2,
        thinking: { type: "disabled" },
        messages: [{ role: "user", content: "Auto mode classifier" }],
      };

      const result = onRequest(
        input,
        makeCtx({
          protocol: "anthropic",
          options: {
            thinking_type: "enabled",
            budget_tokens: 1024,
            effort: "low",
          },
        }),
      );

      assert.ok(result);
      assert.deepEqual(result.thinking, {
        type: "enabled",
        budget_tokens: 1024,
      });
      assert.deepEqual(result.output_config, { effort: "low" });
      assert.equal(result.max_tokens, 1088);
      assert.equal("temperature" in result, false);
    });

    it("allows opting out of rewriting missing thinking via options.rewrite_missing_thinking=false", () => {
      const omitted = {
        model: "glm-5.4",
        max_tokens: 256,
        messages: [{ role: "user", content: "hi" }],
      };
      assert.equal(
        onRequest(
          omitted,
          makeCtx({
            protocol: "anthropic",
            options: { rewrite_missing_thinking: false },
          }),
        ),
        undefined,
      );

      // Explicit thinking.type === 'disabled' is still rewritten
      const explicitDisabled = {
        ...omitted,
        thinking: { type: "disabled" },
      };
      const res = onRequest(
        explicitDisabled,
        makeCtx({
          protocol: "anthropic",
          options: { rewrite_missing_thinking: false },
        }),
      );
      assert.ok(res);
      assert.deepEqual(res.thinking, { type: "adaptive" });
      assert.deepEqual(res.output_config, { effort: "low" });
    });

    it("falls back to Anthropic rewrite when ctx.protocol is omitted for thinking.type='disabled'", () => {
      const input = {
        model: "glm-5.4",
        thinking: { type: "disabled" },
        messages: [{ role: "user", content: "probe" }],
      };

      const result = onRequest(input, {});

      assert.ok(result);
      assert.deepEqual(result.thinking, { type: "adaptive" });
      assert.deepEqual(result.output_config, { effort: "low" });
    });
  });

  describe("OpenAI Chat / Responses protocol rewrites", () => {
    it("rewrites reasoning_effort 'none' to 'low' on OpenAI Chat protocol", () => {
      const input = {
        model: "glm-5.4",
        messages: [{ role: "user", content: "Summarize title" }],
        reasoning_effort: "none",
      };

      const result = onRequest(
        input,
        makeCtx({ protocol: "chat", path: "/v1/chat/completions" }),
      );

      assert.ok(result);
      assert.equal(result.model, "glm-5.4");
      assert.equal(result.reasoning_effort, "low");
      assert.equal("output_config" in result, false);
      assert.equal("thinking" in result, false);
    });

    it("rewrites reasoning_effort 'off' to 'low' on OpenAI Chat protocol", () => {
      const input = {
        model: "openai-compat/GLM-5.4",
        messages: [{ role: "user", content: "Health probe" }],
        reasoning_effort: "off",
      };

      const result = onRequest(
        input,
        makeCtx({
          protocol: "chat",
          path: "/v1/chat/completions",
          model: input.model,
        }),
      );

      assert.ok(result);
      assert.equal(result.model, "openai-compat/GLM-5.4");
      assert.equal(result.reasoning_effort, "low");
      assert.equal("output_config" in result, false);
    });

    it("rewrites reasoning_effort 'none' and 'off' on OpenAI Responses protocol", () => {
      for (const value of ["none", "off"]) {
        const input = {
          model: "glm-5.4",
          input: "Check status",
          reasoning_effort: value,
        };

        const result = onRequest(
          input,
          makeCtx({ protocol: "responses", path: "/v1/responses" }),
        );

        assert.ok(result);
        assert.equal(result.model, "glm-5.4");
        assert.equal(result.reasoning_effort, "low");
        assert.equal("output_config" in result, false);
      }
    });

    it("also rewrites OpenAI Responses nested reasoning.effort='none' while preserving sibling fields", () => {
      const input = {
        model: "glm-5.4",
        input: "Check status",
        reasoning: { effort: "none", summary: "auto" },
      };

      const result = onRequest(
        input,
        makeCtx({ protocol: "responses", path: "/v1/responses" }),
      );

      assert.ok(result);
      assert.equal(result.reasoning_effort, "low");
      assert.deepEqual(result.reasoning, { effort: "low", summary: "auto" });
    });

    it("deletes thinking and sets reasoning_effort on OpenAI request carrying thinking.type='disabled'", () => {
      const input = {
        model: "glm-5.4",
        messages: [{ role: "user", content: "hi" }],
        thinking: { type: "disabled" },
      };

      const result = onRequest(
        input,
        makeCtx({ protocol: "chat", path: "/v1/chat/completions" }),
      );

      assert.ok(result);
      assert.equal("thinking" in result, false);
      assert.equal(result.reasoning_effort, "low");
      assert.equal("output_config" in result, false);
    });

    it("infers OpenAI protocol from reasoning_effort when ctx is omitted", () => {
      const input = {
        model: "glm-5.4",
        messages: [{ role: "user", content: "hi" }],
        reasoning_effort: "off",
      };

      const result = onRequest(input);

      assert.ok(result);
      assert.equal(result.reasoning_effort, "low");
      assert.equal("output_config" in result, false);
    });
  });

  describe("custom options.match and options.effort", () => {
    it("supports custom string keyword in options.match and custom options.effort", () => {
      const input = {
        model: "zai/GLM-5.5-Preview",
        thinking: { type: "disabled" },
        messages: [{ role: "user", content: "title" }],
      };

      const result = onRequest(
        input,
        makeCtx({
          protocol: "anthropic",
          options: { match: "glm-5", effort: "minimal" },
        }),
      );

      assert.ok(result);
      assert.equal(result.model, "zai/GLM-5.5-Preview");
      assert.deepEqual(result.thinking, { type: "adaptive" });
      assert.deepEqual(result.output_config, { effort: "minimal" });
    });

    it("supports custom array of models/keywords in options.match", () => {
      const options = {
        match: ["custom-glm", "zai/bigmodel"],
        effort: "medium",
      };

      const matched = onRequest(
        {
          model: "zai/bigmodel-thinking",
          reasoning_effort: "none",
          messages: [{ role: "user", content: "hi" }],
        },
        makeCtx({ protocol: "chat", path: "/v1/chat/completions", options }),
      );
      assert.ok(matched);
      assert.equal(matched.reasoning_effort, "medium");

      // Default glm-5.4 is NOT matched when overridden by custom match list
      const unmatched = onRequest(
        {
          model: "glm-5.4",
          thinking: { type: "disabled" },
          messages: [{ role: "user", content: "hi" }],
        },
        makeCtx({ protocol: "anthropic", options }),
      );
      assert.equal(unmatched, undefined);
    });

    it("matches nothing when options.match is an empty array", () => {
      const result = onRequest(
        { model: "glm-5.4", thinking: { type: "disabled" } },
        makeCtx({ options: { match: [] } }),
      );
      assert.equal(result, undefined);
    });

    it("falls back safely to defaults when options.match or options.effort are blank strings", () => {
      const result = onRequest(
        { model: "glm-5.4", thinking: { type: "disabled" } },
        makeCtx({ options: { match: "   ", effort: "  " } }),
      );
      assert.ok(result);
      assert.deepEqual(result.thinking, { type: "adaptive" });
      assert.deepEqual(result.output_config, { effort: "low" });

      // Blank match must NOT accidentally match unrelated models
      const unrelated = onRequest(
        { model: "claude-sonnet-4-6", thinking: { type: "disabled" } },
        makeCtx({ options: { match: "   " } }),
      );
      assert.equal(unrelated, undefined);
    });
  });

  describe("passthrough for normal thinking requests", () => {
    it("passes through GLM-5.4 request with thinking.type === 'enabled'", () => {
      const input = {
        model: "glm-5.4",
        max_tokens: 16000,
        thinking: { type: "enabled", budget_tokens: 8000 },
        messages: [{ role: "user", content: "Solve this problem" }],
      };

      const result = onRequest(input, makeCtx({ protocol: "anthropic" }));
      assert.equal(result, undefined);
    });

    it("passes through GLM-5.4 request with thinking.type === 'adaptive'", () => {
      const input = {
        model: "glm-5.4",
        thinking: { type: "adaptive" },
        output_config: { effort: "high" },
        messages: [{ role: "user", content: "Refactor module" }],
      };

      const result = onRequest(input, makeCtx({ protocol: "anthropic" }));
      assert.equal(result, undefined);
    });

    it("passes through OpenAI GLM-5.4 request without any disable-thinking field", () => {
      const chatRes = onRequest(
        {
          model: "glm-5.4",
          reasoning_effort: "medium",
          messages: [{ role: "user", content: "Hello" }],
        },
        makeCtx({ protocol: "chat", path: "/v1/chat/completions" }),
      );
      assert.equal(chatRes, undefined);

      const chatNoEffort = onRequest(
        {
          model: "glm-5.4",
          messages: [{ role: "user", content: "Hello" }],
        },
        makeCtx({ protocol: "chat", path: "/v1/chat/completions" }),
      );
      assert.equal(chatNoEffort, undefined);
    });
  });

  describe("passthrough for non-GLM-5.4 models", () => {
    it("passes through non-target models even with thinking disabled, omitted, or reasoning_effort none", () => {
      const models = [
        "claude-sonnet-4-6",
        "claude-haiku-4-5",
        "gpt-5.4",
        "glm-4.7",
        "glm-5.3",
      ];

      for (const model of models) {
        assert.equal(
          onRequest(
            { model, thinking: { type: "disabled" }, messages: [] },
            makeCtx({ protocol: "anthropic", model }),
          ),
          undefined,
          `Anthropic non-target model ${model} should pass through`,
        );

        assert.equal(
          onRequest(
            { model, max_tokens: 1, messages: [] },
            makeCtx({ protocol: "anthropic", model }),
          ),
          undefined,
          `Anthropic non-target omitted-thinking model ${model} should pass through`,
        );

        assert.equal(
          onRequest(
            { model, reasoning_effort: "none", messages: [] },
            makeCtx({ protocol: "chat", path: "/v1/chat/completions", model }),
          ),
          undefined,
          `OpenAI non-target model ${model} should pass through`,
        );
      }
    });
  });

  describe("fail-open safety for malformed, empty, or throwing payloads", () => {
    it("safely returns undefined for non-object and empty payloads", () => {
      const payloads = [
        null,
        undefined,
        "",
        "glm-5.4",
        0,
        42,
        true,
        [],
        ["glm-5.4"],
        {},
        { thinking: { type: "disabled" } },
        { model: "   ", thinking: { type: "disabled" } },
        { model: null, thinking: { type: "disabled" } },
        { model: 123, thinking: { type: "disabled" } },
        { model: "glm-5.4", thinking: "disabled" },
      ];

      for (const payload of payloads) {
        assert.doesNotThrow(() => {
          const out = onRequest(payload, makeCtx());
          assert.equal(out, undefined);
        });
      }

      // OpenAI context with non-object output_config also passes through
      assert.equal(
        onRequest(
          { model: "glm-5.4", output_config: "none" },
          makeCtx({ protocol: "chat", path: "/v1/chat/completions" }),
        ),
        undefined,
      );
    });

    it("safely handles null/malformed ctx and throwing property getters", () => {
      const valid = { model: "glm-5.4", thinking: { type: "disabled" } };
      const resNullCtx = onRequest(valid, null);
      assert.ok(resNullCtx);
      assert.deepEqual(resNullCtx.thinking, { type: "adaptive" });
      assert.deepEqual(resNullCtx.output_config, { effort: "low" });

      const explodingBody = {};
      Object.defineProperty(explodingBody, "model", {
        enumerable: true,
        get() {
          throw new Error("getter exploded");
        },
      });
      assert.equal(onRequest(explodingBody, makeCtx()), undefined);

      const explodingCtx = {};
      Object.defineProperty(explodingCtx, "options", {
        enumerable: true,
        get() {
          throw new Error("ctx options exploded");
        },
      });
      assert.equal(onRequest(valid, explodingCtx), undefined);
    });
  });

  describe("onProvider mapped/aliased upstream routing", () => {
    it("rewrites Claude Desktop alias (mythos-magpie-*) for both disabled and omitted thinking when upstream is glm-5.4", () => {
      const disabledBody = {
        model: "mythos-magpie-9823662022",
        max_tokens: 1024,
        thinking: { type: "disabled" },
        messages: [{ role: "user", content: "Generate a short title" }],
      };
      const ctx = makeCtx({
        protocol: "anthropic",
        model: "mythos-magpie-9823662022",
      });

      assert.equal(onRequest(disabledBody, ctx), undefined);

      const result1 = onProvider(disabledBody, {
        ...ctx,
        provider: { id: "zhipu", name: "Zhipu", model: "glm-5.4" },
      });
      assert.ok(result1);
      assert.equal(result1.model, "mythos-magpie-9823662022");
      assert.deepEqual(result1.thinking, { type: "adaptive" });
      assert.deepEqual(result1.output_config, { effort: "low" });

      // Connection probe / title gen with omitted `thinking`
      const omittedBody = {
        model: "mythos-magpie-9823662022",
        max_tokens: 1,
        messages: [{ role: "user", content: "." }],
      };
      assert.equal(onRequest(omittedBody, ctx), undefined);

      const result2 = onProvider(omittedBody, {
        ...ctx,
        provider: { id: "zhipu", name: "Zhipu", model: "glm-5.4" },
      });
      assert.ok(result2);
      assert.equal(result2.model, "mythos-magpie-9823662022");
      assert.deepEqual(result2.thinking, { type: "adaptive" });
      assert.deepEqual(result2.output_config, { effort: "low" });
    });

    it("rewrites mapped claude-sonnet-5 only on GLM-5.4 tries and leaves fallback Claude tries untouched", () => {
      const body = {
        model: "claude-sonnet-5",
        max_tokens: 512,
        thinking: { type: "disabled" },
        messages: [{ role: "user", content: "Auto mode check" }],
      };
      const ctx = makeCtx({
        protocol: "anthropic",
        model: "claude-sonnet-5",
      });

      assert.equal(onRequest(body, ctx), undefined);

      // Try 1: GLM-5.4 provider A -> rewritten
      const try1 = onProvider(body, {
        ...ctx,
        provider: { id: "zai-a", name: "ZAI A", model: "GLM-5.4" },
      });
      assert.ok(try1);
      assert.deepEqual(try1.thinking, { type: "adaptive" });
      assert.deepEqual(try1.output_config, { effort: "low" });

      // Try 2: GLM-5.4 provider B (failover starts from un-rewritten body) -> also rewritten!
      const try2 = onProvider(body, {
        ...ctx,
        provider: { id: "zai-b", name: "ZAI B", model: "glm-5.4-plus" },
      });
      assert.ok(try2);
      assert.deepEqual(try2.thinking, { type: "adaptive" });
      assert.deepEqual(try2.output_config, { effort: "low" });

      // Try 3: Fallback to Claude provider -> untouched (returns undefined)
      const try3 = onProvider(body, {
        ...ctx,
        provider: {
          id: "anthropic",
          name: "Anthropic",
          model: "claude-sonnet-4-6",
        },
      });
      assert.equal(try3, undefined);
    });

    it("matches provider-qualified id/model in options.match and respects custom options.effort", () => {
      const body = {
        model: "claude-sonnet-5",
        reasoning_effort: "none",
        messages: [{ role: "user", content: "ping" }],
      };
      const ctx = makeCtx({
        protocol: "chat",
        path: "/v1/chat/completions",
        model: "claude-sonnet-5",
        options: { match: "zhipu/glm-5.4", effort: "minimal" },
      });

      const matched = onProvider(body, {
        ...ctx,
        provider: { id: "zhipu", name: "Zhipu", model: "glm-5.4" },
      });
      assert.ok(matched);
      assert.equal(matched.reasoning_effort, "minimal");

      const otherProvider = onProvider(body, {
        ...ctx,
        provider: { id: "other", name: "Other", model: "glm-5.4" },
      });
      assert.equal(otherProvider, undefined);
    });

    it("skips onProvider if onRequest already rewrote the request", () => {
      const body = {
        model: "glm-5.4",
        thinking: { type: "disabled" },
        messages: [{ role: "user", content: "probe" }],
      };
      const ctx = makeCtx({ protocol: "anthropic", model: "glm-5.4" });

      const afterReq = onRequest(body, ctx);
      assert.ok(afterReq);
      assert.equal(ctx.state.glm54NonthinkingRewritten, true);

      const afterProv = onProvider(afterReq, {
        ...ctx,
        provider: { id: "zhipu", name: "Zhipu", model: "glm-5.4" },
      });
      assert.equal(afterProv, undefined);
    });

    it("passes through normal thinking requests and malformed provider contexts in onProvider", () => {
      const normalThinking = {
        model: "mythos-magpie-9823662022",
        thinking: { type: "enabled", budget_tokens: 4096 },
        messages: [{ role: "user", content: "Reason deeply" }],
      };
      assert.equal(
        onProvider(normalThinking, {
          ...makeCtx(),
          provider: { id: "zhipu", name: "Zhipu", model: "glm-5.4" },
        }),
        undefined,
      );

      const disabledBody = {
        model: "mythos-magpie-9823662022",
        thinking: { type: "disabled" },
      };
      assert.equal(onProvider(disabledBody, makeCtx()), undefined);
      assert.equal(onProvider(disabledBody, null), undefined);
      assert.equal(
        onProvider(null, { ...makeCtx(), provider: { model: "glm-5.4" } }),
        undefined,
      );
    });
  });
});
