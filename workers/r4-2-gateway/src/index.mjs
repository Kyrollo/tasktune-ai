// Cloudflare Workers Free entrypoint for isolated R4-2 Foundation Gateway
import { createR42Gateway } from "./router.mjs";

const gateway = createR42Gateway();

export default {
  async fetch(request, env) {
    return gateway.fetch(request, env);
  },
};
