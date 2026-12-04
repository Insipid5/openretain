/**
 * API query cost guard (round-1 review fix 3: a GraphQL query asked for 50 orders x 100 line items x 20
 * refunds x 100 lines... and would have been rejected by the vendor's 1,000-point cap; fixtures never noticed).
 *
 * estimateConnectionCost() multiplies nested `first: N` page sizes the way Shopify-style cost calculators do:
 * every connection costs (its first) x (product of parent firsts), plus one point per object.
 * Put every outbound query in src/lib/queries.ts and keep the test in tests/cost-guard.test.ts that asserts
 * each one stays under the vendor's documented cap. For REST APIs, assert page size x pages per run instead.
 */
export function estimateConnectionCost(query: string): number {
  const stack: number[] = [];
  let cost = 1;
  const tokens = query.replace(/#[^\n]*/g, "").match(/\w+\s*\([^)]*\)\s*\{|\{|\}/g) ?? [];
  for (const t of tokens) {
    if (t === "}") {
      stack.pop();
      continue;
    }
    const m = t.match(/first\s*:\s*(\d+)/);
    const parent = stack.length ? stack[stack.length - 1]! : 1;
    const mult = m ? parent * Number(m[1]) : parent;
    if (m) cost += mult;
    stack.push(mult);
  }
  return cost;
}

export class QueryTooExpensiveError extends Error {}

export function assertQueryCost(name: string, query: string, max = 1000): number {
  const c = estimateConnectionCost(query);
  if (c > max) throw new QueryTooExpensiveError(`${name} would cost about ${c} points (cap ${max}); lower the page sizes.`);
  return c;
}
