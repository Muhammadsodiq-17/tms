import { parseListQuery, parseOptionalId } from "./http";
import type { ListQuery } from "./ports";

export type PageParams = Record<string, string | string[] | undefined>;

const DEFAULT_QUERY: ListQuery = { q: null, status: "active", limit: 50, offset: 0 };

function requestFor(params: PageParams): Request {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined && first !== "") search.set(key, first);
  }
  return new Request(`http://local/?${search.toString()}`);
}

/** Page URLs use the same rules as the API; broken parameters fall back to the defaults. */
export function listQueryFromParams(params: PageParams): ListQuery {
  try {
    return parseListQuery(requestFor(params));
  } catch {
    return DEFAULT_QUERY;
  }
}

export function kindIdFromParams(params: PageParams): string | null {
  try {
    return parseOptionalId(requestFor(params), "kindId");
  } catch {
    return null;
  }
}