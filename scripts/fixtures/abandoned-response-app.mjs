import wrapper from "@opennextjs/aws/overrides/wrappers/cloudflare-node.js";
import { OpenNextNodeResponse } from "@opennextjs/aws/http/openNextResponse.js";
import pipe from "next/dist/server/pipe-readable.js";

// A page streamed through the real OpenNext wrapper and response and the real
// Next.js writer; only the page content is made up.
const CHUNKS = 40;
const finished = [];
const page = await wrapper.wrapper(
  async ({ id }, { streamCreator }) => {
    const response = new OpenNextNodeResponse(
      () => {},
      async () => {},
      streamCreator,
      undefined,
      200
    );
    let sent = 0;
    const body = new ReadableStream({
      async pull(controller) {
        if (sent++ >= CHUNKS) return controller.close();
        await new Promise((resolve) => setTimeout(resolve, 20));
        controller.enqueue(new Uint8Array(8192));
      },
    });
    await pipe.pipeToNodeResponse(body, response);
    finished.push(id);
  },
  { convertFrom: async (request) => ({ id: new URL(request.url).pathname.slice(1) }) }
);

const app = {
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname === "/finished") return Response.json(finished);
    return page(request, env, ctx, request.signal);
  },
};
export default app;
