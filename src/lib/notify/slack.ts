/*
 * Slack reads `<...>` in a message's text as a link, a mention or a special command (`<!channel>`, `<!here>`,
 * `<@U123>`, `<https://x|label>`), and `&` starts an entity. Text that a customer typed (survey answers, names) or
 * an error message reaches Slack only through slackEscape, so it shows as typed and can never ping the channel or
 * disguise a link. https://api.slack.com/reference/surfaces/formatting#escaping
 */

/** Escapes &, < and > (Slack's three control characters) and defuses plain @channel / @here / @everyone. */
export function slackEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/@(channel|here|everyone)\b/gi, "@​$1");
}
