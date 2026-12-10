/* Runs once when the Next.js server starts (next.config: instrumentationHook).
   The Node-only work lives in instrumentation-node.ts; this exact
   NEXT_RUNTIME check lets the edge build drop it. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startNodeServices } = await import("./instrumentation-node");
    await startNodeServices();
  }
}
