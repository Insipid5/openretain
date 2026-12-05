import { describe, expect, it } from "vitest";
import { slackEscape } from "@/lib/notify/slack";

describe("slackEscape (v2 review P1 7)", () => {
  it("escapes Slack's control characters so text shows as typed", () => {
    expect(slackEscape("a & b < c > d")).toBe("a &amp; b &lt; c &gt; d");
    expect(slackEscape("<!channel> billing broke")).toBe("&lt;!channel&gt; billing broke");
    expect(slackEscape("<https://evil.example|Fix billing>")).toBe("&lt;https://evil.example|Fix billing&gt;");
    expect(slackEscape("<@U12345> look")).toBe("&lt;@U12345&gt; look");
  });

  it("defuses plain @channel, @here and @everyone", () => {
    const out = slackEscape("hey @channel and @here and @Everyone");
    expect(out).not.toMatch(/@(channel|here|everyone)\b/i);
    expect(out.replace(/​/g, "")).toBe("hey @channel and @here and @Everyone");
  });

  it("leaves ordinary text alone and escapes & only once per character", () => {
    expect(slackEscape("Saved a customer ($49.00/mo): 30% off")).toBe("Saved a customer ($49.00/mo): 30% off");
    expect(slackEscape("&amp;")).toBe("&amp;amp;");
  });
});
