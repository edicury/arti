import {
  BRIDGE_PROTOCOL_VERSION,
  type BridgeConsoleLevel,
  type BridgeExportFormat,
  type BridgeTheme,
  type HostToPreviewMessage,
  isAllowedOrigin,
  type PreviewToHostMessage,
  parsePreviewToHostMessage,
} from "@arti/shared";
import { type RefObject, useCallback, useEffect, useState } from "react";

export interface ConsoleEntry {
  readonly id: string;
  readonly level: BridgeConsoleLevel;
  readonly args: readonly string[];
  readonly timestamp: number;
}

export interface BridgeErrorEntry {
  readonly id: string;
  readonly message: string;
  readonly stack?: string | undefined;
  readonly source?: string | undefined;
  readonly timestamp: number;
}

export interface BridgeExportResult {
  readonly format: BridgeExportFormat;
  readonly dataUrl?: string | undefined;
  readonly text?: string | undefined;
  readonly error?: string | undefined;
  readonly timestamp: number;
}

export interface PreviewBridgeState {
  readonly ready: boolean;
  readonly logs: readonly ConsoleEntry[];
  readonly errors: readonly BridgeErrorEntry[];
  readonly lastExport: BridgeExportResult | null;
}

export interface UsePreviewBridgeOptions {
  readonly iframeRef: RefObject<HTMLIFrameElement | null>;
  readonly expectedOrigin: string;
  readonly theme: BridgeTheme;
}

export interface UsePreviewBridgeResult extends PreviewBridgeState {
  readonly clearLogs: () => void;
  readonly sendTheme: (nextTheme: BridgeTheme) => void;
  readonly requestExport: (format: BridgeExportFormat) => void;
  readonly reload: () => void;
}

const MAX_LOG_ENTRIES = 500;
const MAX_ERROR_ENTRIES = 200;

let entryCounter = 0;

function nextEntryId(prefix: string): string {
  entryCounter += 1;
  return `${prefix}_${Date.now()}_${entryCounter}`;
}

function normalizeTargetOrigin(rawOrigin: string): string | null {
  const trimmed = rawOrigin.trim().replace(/\/+$/, "");
  if (trimmed.length === 0 || trimmed === "*" || trimmed === "null") {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function filterBridgeEvent(
  event: { readonly origin: string; readonly data: unknown },
  expectedOrigin: string,
): PreviewToHostMessage | null {
  if (!isAllowedOrigin(event.origin, [expectedOrigin])) {
    return null;
  }
  return parsePreviewToHostMessage(event.data);
}

export function usePreviewBridge({
  iframeRef,
  expectedOrigin,
  theme,
}: UsePreviewBridgeOptions): UsePreviewBridgeResult {
  const [ready, setReady] = useState(false);
  const [logs, setLogs] = useState<readonly ConsoleEntry[]>([]);
  const [errors, setErrors] = useState<readonly BridgeErrorEntry[]>([]);
  const [lastExport, setLastExport] = useState<BridgeExportResult | null>(null);

  const postToIframe = useCallback(
    (message: HostToPreviewMessage): void => {
      const targetWindow = iframeRef.current?.contentWindow;
      const targetOrigin = normalizeTargetOrigin(expectedOrigin);
      if (targetWindow === null || targetWindow === undefined || targetOrigin === null) {
        return;
      }
      targetWindow.postMessage(message, targetOrigin);
    },
    [iframeRef, expectedOrigin],
  );

  const sendTheme = useCallback(
    (nextTheme: BridgeTheme): void => {
      postToIframe({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:set-theme",
        theme: nextTheme,
      });
    },
    [postToIframe],
  );

  const requestExport = useCallback(
    (format: BridgeExportFormat): void => {
      postToIframe({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:request-export",
        format,
      });
    },
    [postToIframe],
  );

  const reload = useCallback((): void => {
    setReady(false);
    postToIframe({
      protocol: BRIDGE_PROTOCOL_VERSION,
      type: "arti:reload",
    });
  }, [postToIframe]);

  const clearLogs = useCallback((): void => {
    setLogs([]);
    setErrors([]);
  }, []);

  useEffect(() => {
    const handleMessage = (event: MessageEvent): void => {
      const iframeWindow = iframeRef.current?.contentWindow;
      if (iframeWindow !== null && iframeWindow !== undefined && event.source !== null) {
        if (event.source !== iframeWindow) {
          return;
        }
      }

      const message = filterBridgeEvent({ origin: event.origin, data: event.data }, expectedOrigin);
      if (message === null) {
        return;
      }

      switch (message.type) {
        case "arti:ready":
          setReady(true);
          sendTheme(theme);
          break;
        case "arti:console":
          setLogs((prev) => {
            const next: ConsoleEntry = {
              id: nextEntryId("log"),
              level: message.level,
              args: message.args,
              timestamp: Date.now(),
            };
            const updated = [...prev, next];
            return updated.length > MAX_LOG_ENTRIES
              ? updated.slice(updated.length - MAX_LOG_ENTRIES)
              : updated;
          });
          break;
        case "arti:error":
          setErrors((prev) => {
            const next: BridgeErrorEntry = {
              id: nextEntryId("err"),
              message: message.message,
              stack: message.stack,
              source: message.source,
              timestamp: Date.now(),
            };
            const updated = [...prev, next];
            return updated.length > MAX_ERROR_ENTRIES
              ? updated.slice(updated.length - MAX_ERROR_ENTRIES)
              : updated;
          });
          break;
        case "arti:export-result":
          setLastExport({
            format: message.format,
            dataUrl: message.dataUrl,
            text: message.text,
            error: message.error,
            timestamp: Date.now(),
          });
          break;
        case "arti:resize":
          break;
      }
    };

    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, [expectedOrigin, iframeRef, sendTheme, theme]);

  useEffect(() => {
    if (ready) {
      sendTheme(theme);
    }
  }, [ready, sendTheme, theme]);

  return {
    ready,
    logs,
    errors,
    lastExport,
    clearLogs,
    sendTheme,
    requestExport,
    reload,
  };
}
