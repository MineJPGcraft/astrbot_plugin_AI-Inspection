import { describe, expect, it } from "vitest";
import {
  buildActiveCategories,
  createDefaultConfig,
} from "../src/config/defaults";
import {
  auditMessageWithLlm,
  checkKeywordAllowlist,
  checkKeywordBlocklist,
  parseTextDecision,
  TOOL_NAME,
} from "../src/moderation/llm";

describe("LLM moderation engine and keyword helpers", () => {
  it("matches substring and regex keyword blocklist and exact allowlist", () => {
    expect(checkKeywordBlocklist("加微信领取福利", ["加微信"])).toBe("加微信");
    expect(checkKeywordBlocklist("QQ群 12345678", ["re:qq群\\s*\\d{6,}"])).toBe(
      "re:qq群\\s*\\d{6,}"
    );
    expect(checkKeywordBlocklist("正常技术讨论", ["加微信"])).toBeNull();

    expect(checkKeywordAllowlist("  早安 ", ["早安", "收到"])).toBe(true);
    expect(checkKeywordAllowlist("早安 加微信", ["早安"])).toBe(false);
  });

  it("parses reasoning tags, JSON, and Chinese plaintext fallback", () => {
    const cfg = createDefaultConfig();
    const cats = buildActiveCategories(cfg);

    const jsonRes = parseTextDecision(
      '<think>思考中</think>\n```json\n{"violated": true, "category": "spam_ad", "confidence": 0.92, "reason": "群内引流广告"}\n```',
      cats
    );
    expect(jsonRes.violated).toBe(true);
    expect(jsonRes.category_key).toBe("spam_ad");
    expect(jsonRes.confidence).toBeCloseTo(0.92);

    const safeText = parseTextDecision(
      "审核结果：通过\n理由：普通问候消息，无违规内容。",
      cats
    );
    expect(safeText.violated).toBe(false);
    expect(safeText.source).toBe("llm_text");
  });

  it("uses function calling and falls back to backup provider on failure", async () => {
    const cfg = createDefaultConfig();
    cfg.llm.primary = {
      base_url: "https://primary.test/v1",
      api_key: "sk-primary",
      model: "primary-model",
    };
    cfg.llm.fallback = {
      enabled: true,
      base_url: "https://fallback.test/v1",
      api_key: "sk-fallback",
      model: "fallback-model",
    };

    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.startsWith("https://primary.test")) {
        return new Response("upstream error", { status: 500 });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    function: {
                      name: TOOL_NAME,
                      arguments: JSON.stringify({
                        violated: true,
                        category: "fraud_phishing",
                        confidence: 0.95,
                        reason: "涉嫌刷单兼职诈骗",
                      }),
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const decision = await auditMessageWithLlm({
      text: "日结刷单联系我",
      imageUrls: [],
      senderName: "测试",
      senderId: "u1",
      contextLines: [],
      categories: buildActiveCategories(cfg),
      config: cfg,
      fetchImpl: mockFetch,
    });

    expect(calledUrls).toEqual([
      "https://primary.test/v1/chat/completions",
      "https://fallback.test/v1/chat/completions",
    ]);
    expect(decision.violated).toBe(true);
    expect(decision.category_key).toBe("fraud_phishing");
    expect(decision.source).toBe("llm_tool");
  });
});
