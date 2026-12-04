/**
 * Feedback themes: free-text cancel answers tagged with keyword rules, so the Feedback page can group
 * "too expensive for us right now" and "budget cuts" together without an AI service. Pure and tested.
 */
export const THEMES = [
  { id: "price", label: "Price", re: /\b(expensive|price[ds]?|pricing|cost(s|ly)?|budget|afford|cheaper|money|too much)\b/i },
  { id: "not-using", label: "Not using it", re: /\b(not using|don'?t use|didn'?t use|rarely|no time|forgot|busy|unused|barely)\b/i },
  { id: "missing-feature", label: "Missing feature", re: /\b(feature|missing|lack(s|ing)?|wish|integrat\w*|doesn'?t (do|support|have)|no way to|need(ed)? \w+ to)\b/i },
  { id: "switching", label: "Switching to another tool", re: /\b(switch(ing|ed)?|competitor|moved? to|alternative|instead|another tool|in-house|built our own)\b/i },
  { id: "quality", label: "Bugs or quality", re: /\b(bug(s|gy)?|broken|slow|crash\w*|error(s)?|unreliable|down(time)?|glitch\w*)\b/i },
  { id: "temporary", label: "Temporary break", re: /\b(season(al)?|break|pause|later|project (ended|is over|finished)|come back|next year|for now)\b/i },
  { id: "support", label: "Support", re: /\b(support|no (reply|answer|response)|help(desk)?|onboarding)\b/i },
  { id: "business-closed", label: "Business closed or changed", re: /\b(clos(ed|ing)|shut(ting)? down|out of business|pivot\w*|laid off|left the company)\b/i },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export function tagFeedback(text: string | null | undefined): ThemeId[] {
  if (!text) return [];
  const t = text.slice(0, 2000);
  return THEMES.filter((x) => x.re.test(t)).map((x) => x.id);
}

export function themeLabel(id: string): string {
  return THEMES.find((x) => x.id === id)?.label ?? id;
}
