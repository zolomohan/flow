/**
 * On a touch screen there is no pointer to hover, but WebKit still applies
 * `:hover` to whatever was last touched and leaves it there — so a row a
 * scroll or a swipe began on stays tinted, lifted or recoloured until
 * something else is tapped. The app's hover styles are for a mouse; on a
 * device without one they are taken out of the style sheets altogether,
 * rather than chased down and undone one rule at a time.
 */

type Grouping = CSSGroupingRule | CSSStyleSheet;

function strip(group: Grouping) {
  let rules: CSSRuleList;
  try {
    rules = group.cssRules;
  } catch {
    return; // A sheet from another origin: not ours to read.
  }
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i];
    if (rule instanceof CSSStyleRule) {
      if (!rule.selectorText.includes(':hover')) {
        if (rule.cssRules?.length) strip(rule as unknown as CSSGroupingRule);
        continue;
      }
      const kept = rule.selectorText.split(/,(?![^(]*\))/).filter((s) => !s.includes(':hover'));
      if (kept.length) rule.selectorText = kept.join(',');
      else group.deleteRule(i);
    } else if ('cssRules' in rule) {
      strip(rule as CSSGroupingRule);
    }
  }
}

function stripAll() {
  for (const sheet of Array.from(document.styleSheets)) strip(sheet);
}

export function dropHoverOnTouch() {
  if (!window.matchMedia('(hover: none)').matches) return;
  stripAll();
  // Vite injects and swaps style tags as files change; strip each new one.
  new MutationObserver(stripAll).observe(document.head, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}
