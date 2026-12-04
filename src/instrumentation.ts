/**
 * Runs once when the server starts. Refuses to boot a production server with an unsafe configuration,
 * warns when a development server has no password, and opens the database before the first request.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { checkConfigOnStart, warmUp } = await import("./instrumentation-node");
    checkConfigOnStart();
    void warmUp();
  }
}
