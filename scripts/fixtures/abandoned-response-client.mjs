// Reads one page to the end and leaves two early, as a closed tab, a bot or
// the site monitor does. Service bindings pass the disconnect on for real.
async function visit(env, id, leaveAfter) {
  const response = await env.APP.fetch(`https://fixture.invalid/${id}`);
  const reader = response.body.getReader();
  let bytes = 0;
  while (bytes < leaveAfter) {
    const next = await reader.read();
    if (next.done) return bytes;
    bytes += next.value.byteLength;
  }
  await reader.cancel();
  return bytes;
}

const client = {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/finished") return env.APP.fetch(request);
    const [whole] = await Promise.all([
      visit(env, "whole", Infinity),
      visit(env, "left-at-once", 0),
      visit(env, "left-midway", 80_000),
    ]);
    return Response.json({ whole });
  },
};
export default client;
