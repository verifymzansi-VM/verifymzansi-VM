import "server-only";
import { createTimeoutFetch } from "../supabase/fetch-with-timeout";
import { createFoundationPublicApi } from "./public-api";
import { createCachedPublicRpcFetch } from "./public-rpc-cache";
import { readFoundationRuntimeConnection } from "./runtime-connection";

export function foundationServerPublicApi(options?: { timeoutMs?: number }) {
  const fetcher = createCachedPublicRpcFetch(createTimeoutFetch(options?.timeoutMs));
  return createFoundationPublicApi(readFoundationRuntimeConnection(), fetcher);
}
