export const isWatchCode = (code: unknown): code is string => typeof code === "string" && /^[0-9a-f]{32}$/.test(code);
export const isMahjongRoomId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{22}$/.test(id);

export function fragmentPath(mount: string, route: string, key: string, value: string): URL {
  const url = new URL(`${mount}${route}/`, location.origin);
  url.hash = new URLSearchParams({ [key]: value }).toString();
  return url;
}
