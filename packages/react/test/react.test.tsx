// @vitest-environment jsdom
import { createHmac } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CancelButton, cancelFlowUrl, loadEmbed, useOpenRetain, type OpenRetain } from "../src";
import { signCustomer } from "../src/server";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const URL_ = "https://retain.example.com";
const WS = "ws_demo_acme";
const HASH = "a".repeat(64);
const config = { url: URL_, workspace: WS };

let host: HTMLDivElement;
let root: Root;
const embedScripts = () => [...document.querySelectorAll<HTMLScriptElement>('script[src$="/embed.js"]')];

/** Plays the embed script: defines window.OpenRetain and fires the script's load event. */
function finishLoading() {
  const api = { open: vi.fn(), close: vi.fn() };
  window.OpenRetain = api;
  for (const s of embedScripts()) s.dispatchEvent(new Event("load"));
  return api;
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete window.OpenRetain;
  // A script still loading fails, so loadEmbed forgets it and the next test starts clean.
  for (const s of embedScripts()) s.dispatchEvent(new Event("error"));
  await Promise.resolve();
  for (const s of embedScripts()) s.remove();
});

describe("cancelFlowUrl", () => {
  it("builds the signed hosted-page link", () => {
    expect(cancelFlowUrl({ url: `${URL_}/some/path/`, workspace: WS }, { customer: "cus_123abc", hash: HASH.toUpperCase(), subscription: "sub_9", locale: "de" })).toBe(
      `${URL_}/flow/start?w=${WS}&c=cus_123abc&h=${HASH}&s=sub_9&locale=de`,
    );
  });
  it("refuses what the server would refuse anyway", () => {
    expect(() => cancelFlowUrl(config, { customer: "123", hash: HASH })).toThrow(/cus_/);
    expect(() => cancelFlowUrl(config, { customer: "cus_1", hash: "nope" })).toThrow(/64-character/);
    expect(() => cancelFlowUrl({ url: "retain.example.com", workspace: WS }, { customer: "cus_1", hash: HASH })).toThrow(/address/);
    expect(() => cancelFlowUrl({ url: "javascript:alert(1)", workspace: WS }, { customer: "cus_1", hash: HASH })).toThrow(/https/);
    expect(() => cancelFlowUrl({ url: URL_, workspace: "acme" }, { customer: "cus_1", hash: HASH })).toThrow(/ws_/);
  });
});

describe("signCustomer", () => {
  it("is the HMAC the OpenRetain server checks", async () => {
    const { signCustomer: serverSign } = await import("@/lib/retention/signing");
    expect(signCustomer("sk_ret_test", "cus_123abc")).toBe(serverSign("sk_ret_test", "cus_123abc"));
    expect(signCustomer("sk_ret_test", "cus_123abc")).toBe(createHmac("sha256", "sk_ret_test").update("cus_123abc").digest("hex"));
    expect(() => signCustomer("", "cus_1")).toThrow(/secret/);
  });
});

describe("loadEmbed", () => {
  it("adds the script once with the workspace, and resolves with window.OpenRetain", async () => {
    const a = loadEmbed(config);
    const b = loadEmbed({ url: `${URL_}/`, workspace: WS });
    expect(embedScripts()).toHaveLength(1);
    expect(embedScripts()[0]!.src).toBe(`${URL_}/embed.js`);
    expect(embedScripts()[0]!.getAttribute("data-workspace")).toBe(WS);
    const api = finishLoading();
    expect(await a).toBe(api);
    expect(await b).toBe(api);
  });
  it("forgets a failed load so the next call tries again", async () => {
    const p = loadEmbed(config);
    embedScripts()[0]!.dispatchEvent(new Event("error"));
    await expect(p).rejects.toThrow(/could not load/);
    expect(embedScripts()).toHaveLength(0);
    void loadEmbed(config).catch(() => {});
    expect(embedScripts()).toHaveLength(1);
  });
});

describe("<CancelButton>", () => {
  it("opens the flow in the modal and reports how it ended", async () => {
    const onClose = vi.fn();
    await act(async () => root.render(<CancelButton url={URL_} workspace={WS} customer="cus_123abc" hash={HASH} subscription="sub_9" onClose={onClose} className="btn" />));
    const button = host.querySelector("button")!;
    expect(button.textContent).toBe("Cancel subscription");
    expect(button.type).toBe("button");
    expect(button.className).toBe("btn");
    const api = finishLoading();
    await act(async () => button.click());
    expect(api.open).toHaveBeenCalledWith({ customer: "cus_123abc", hash: HASH, subscription: "sub_9", locale: null });
    await act(async () => void window.dispatchEvent(new CustomEvent("openretain", { detail: "saved" })));
    expect(onClose).toHaveBeenCalledWith("saved");
    await act(async () => void window.dispatchEvent(new CustomEvent("openretain", { detail: "whatever" })));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("as a page link needs no JavaScript and renders on the server", () => {
    const html = renderToString(
      <CancelButton mode="page" url={URL_} workspace={WS} customer="cus_123abc" hash={HASH} className="link">
        Cancel my plan
      </CancelButton>,
    );
    expect(html).toContain(`href="${URL_}/flow/start?w=${WS}&amp;c=cus_123abc&amp;h=${HASH}"`);
    expect(html).toContain(">Cancel my plan</a>");
    expect(renderToString(<CancelButton url={URL_} workspace={WS} customer="cus_123abc" hash={HASH} />)).toContain('<button type="button">Cancel subscription</button>');
  });
});

describe("useOpenRetain", () => {
  function Probe({ onState, preload, fallbackToPage }: { onState: (s: OpenRetain) => void; preload?: boolean; fallbackToPage?: boolean }) {
    onState(useOpenRetain({ ...config, preload, fallbackToPage }));
    return null;
  }

  it("preloads the embed and reports ready", async () => {
    let s!: OpenRetain;
    await act(async () => root.render(<Probe onState={(x) => (s = x)} />));
    expect(embedScripts()).toHaveLength(1);
    expect(s.ready).toBe(false);
    await act(async () => void finishLoading());
    expect(s.ready).toBe(true);
    await act(async () => void window.dispatchEvent(new CustomEvent("openretain", { detail: "canceled" })));
    expect(s.outcome).toBe("canceled");
  });

  it("loads on the first open() when preload is off, and reports a load error", async () => {
    let s!: OpenRetain;
    await act(async () => root.render(<Probe preload={false} fallbackToPage={false} onState={(x) => (s = x)} />));
    expect(embedScripts()).toHaveLength(0);
    let opened!: Promise<void>;
    await act(async () => void (opened = s.open({ customer: "cus_123abc", hash: HASH })));
    expect(s.opening).toBe(true);
    await act(async () => {
      embedScripts()[0]!.dispatchEvent(new Event("error"));
      await opened;
    });
    expect(s.opening).toBe(false);
    expect(s.error?.message).toMatch(/could not load/);
  });

  it("rejects a bad customer before loading anything", async () => {
    let s!: OpenRetain;
    await act(async () => root.render(<Probe preload={false} onState={(x) => (s = x)} />));
    await expect(s.open({ customer: "nope", hash: HASH })).rejects.toThrow(/cus_/);
    expect(embedScripts()).toHaveLength(0);
  });
});
