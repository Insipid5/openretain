/**
 * Every outbound API query lives here so tests/cost-guard.test.ts can check them all against the vendor cap.
 * Example only: replace with the real queries of the API you integrate.
 */
export const QUERIES = {
  recentItems: `query RecentItems($cursor: String) {
    items(first: 50, after: $cursor) {
      edges { node { id name lines(first: 10) { edges { node { id amount } } } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
} as const;

/** Documented per-query cost cap of the API (Shopify Admin GraphQL: 1,000 points). */
export const QUERY_COST_CAP = 1000;
