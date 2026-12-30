import type { Book } from "../shared/book.ts";
import type { Catalog } from "../shared/library.ts";

export type Project = { book: Book; name: string; revision: string | null; detached?: boolean };
export type Saved = { name: string; revision: string; conflict: boolean };
export type Proof = { name?: string; warnings: string[] };

export async function request<T>(url: string, data?: object): Promise<T> {
  const response = await fetch(url, data && {
    method: "POST", body: JSON.stringify(data), headers: { "Content-Type": "application/json" },
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || `请求失败：${response.status}`);
  return body;
}

export const imageURL = (id: string, size: "thumb" | "canvas" | "view" | "detail") => `/api/images/${id}/${size}`;

export function watch(book: Book, receive: (catalog: Catalog) => void, offline: () => void) {
  const query = new URLSearchParams({ original: book.original, edited: book.edited });
  let socket: WebSocket;
  let retry: number | undefined;
  let stopped = false;
  function connect() {
    socket = new WebSocket(`ws://${location.host}/api/watch?${query}`);
    socket.onmessage = event => { if (!stopped) receive(JSON.parse(event.data)); };
    socket.onclose = () => {
      if (stopped) return;
      offline();
      retry = window.setTimeout(connect, 2000);
    };
  }
  connect();
  return {
    refresh() { if (socket.readyState === WebSocket.OPEN) socket.send("refresh"); },
    close() {
      stopped = true;
      clearTimeout(retry);
      socket.close();
    },
  };
}
