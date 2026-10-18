import { useEffect, useRef, useState } from "react";
import type { ServerEvent } from "@partsmith/schemas";
import type { Theme } from "@partsmith/scene";

/** Live server events over WebSocket, reconnecting with backoff. */
export function useServerEvents(onEvent: (e: ServerEvent) => void): boolean {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${proto}://${location.host}/ws`);
      socket.onopen = () => {
        retry = 0;
        setConnected(true);
      };
      socket.onmessage = (msg) => {
        try {
          handler.current(JSON.parse(msg.data as string) as ServerEvent);
        } catch {
          /* ignore malformed */
        }
      };
      socket.onclose = () => {
        setConnected(false);
        if (closed) return;
        timer = setTimeout(connect, Math.min(5000, 300 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      socket?.close();
    };
  }, []);

  return connected;
}

/** Follows the OS color scheme and mirrors it onto <html class="dark">. */
export function useSystemTheme(): Theme {
  const query = "(prefers-color-scheme: dark)";
  const [theme, setTheme] = useState<Theme>(() => (matchMedia(query).matches ? "dark" : "light"));
  useEffect(() => {
    const mql = matchMedia(query);
    const update = () => setTheme(mql.matches ? "dark" : "light");
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);
  return theme;
}

/** Re-render periodically so relative timestamps stay fresh. */
export function useNow(intervalMs = 15000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
