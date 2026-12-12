import {
  BRIDGE_PROTOCOL_VERSION,
  type BridgeConsoleLevel,
  type BridgeExportFormat,
  type BridgeHostMode,
  type BridgeSaveErrorCode,
  type BridgeTheme,
  type HostToPreviewMessage,
  isAllowedOrigin,
  type PreviewSaveFileMessage,
  type PreviewToHostMessage,
  parsePreviewToHostMessage,
} from "@arti/shared";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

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

export interface BridgeHostCapabilities {
  readonly mode: BridgeHostMode;
  readonly canSave: boolean;
  readonly canFork: boolean;
  readonly versionNumber: number;
}

export interface BridgeSaveFileResult {
  readonly ok: boolean;
  readonly versionNumber?: number | undefined;
  readonly error?: string | undefined;
  readonly code?: BridgeSaveErrorCode | undefined;
}

export interface UsePreviewBridgeOptions {
  readonly iframeRef: RefObject<HTMLIFrameElement | null>;
  readonly expectedOrigin: string;
  readonly theme: BridgeTheme;
  readonly hostCapabilities?: BridgeHostCapabilities | undefined;
  readonly onSaveFile?:
    | ((message: PreviewSaveFileMessage) => Promise<BridgeSaveFileResult> | BridgeSaveFileResult)
    | undefined;
  readonly onRequestFork?: (() => void) | undefined;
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
  event: {
    readonly origin: string;
    readonly data: unknown;
    readonly source?: MessageEventSource | null | undefined;
  },
  expectedOrigin: string,
  expectedSource?: MessageEventSource | null | undefined,
): PreviewToHostMessage | null {
  if (event.origin === "null") {
    if (
      expectedSource === null ||
      expectedSource === undefined ||
      event.source !== expectedSource
    ) {
      return null;
    }
  } else if (!isAllowedOrigin(event.origin, [expectedOrigin])) {
    return null;
  }
  return parsePreviewToHostMessage(event.data);
}

export function usePreviewBridge({
  iframeRef,
  expectedOrigin,
  theme,
  hostCapabilities,
  onSaveFile,
  onRequestFork,
}: UsePreviewBridgeOptions): UsePreviewBridgeResult {
  const [ready, setReady] = useState(false);
  const [logs, setLogs] = useState<readonly ConsoleEntry[]>([]);
  const [errors, setErrors] = useState<readonly BridgeErrorEntry[]>([]);
  const [lastExport, setLastExport] = useState<BridgeExportResult | null>(null);

  const iframeOriginIsOpaqueRef = useRef(false);
  const hostCapabilitiesRef = useRef(hostCapabilities);
  const onSaveFileRef = useRef(onSaveFile);
  const onRequestForkRef = useRef(onRequestFork);

  useEffect(() => {
    hostCapabilitiesRef.current = hostCapabilities;
  }, [hostCapabilities]);

  useEffect(() => {
    onSaveFileRef.current = onSaveFile;
  }, [onSaveFile]);

  useEffect(() => {
    onRequestForkRef.current = onRequestFork;
  }, [onRequestFork]);

  const postToIframe = useCallback(
    (message: HostToPreviewMessage): void => {
      const targetWindow = iframeRef.current?.contentWindow;
      if (targetWindow === null || targetWindow === undefined) {
        return;
      }
      const normalizedOrigin = normalizeTargetOrigin(expectedOrigin);
      const targetOrigin =
        iframeOriginIsOpaqueRef.current || normalizedOrigin === null ? "*" : normalizedOrigin;
      try {
        targetWindow.postMessage(message, targetOrigin);
      } catch {
        if (targetOrigin !== "*") {
          try {
            targetWindow.postMessage(message, "*");
          } catch {
            // Ignore postMessage failures when iframe is unreachable.
          }
        }
      }
    },
    [iframeRef, expectedOrigin],
  );

  const sendHostCapabilities = useCallback(
    (caps: BridgeHostCapabilities): void => {
      postToIframe({
        protocol: BRIDGE_PROTOCOL_VERSION,
        type: "arti:host-capabilities",
        mode: caps.mode,
        canSave: caps.canSave,
        canFork: caps.canFork,
        versionNumber: caps.versionNumber,
      });
    },
    [postToIframe],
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
    iframeOriginIsOpaqueRef.current = false;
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

      const message = filterBridgeEvent(
        { origin: event.origin, data: event.data, source: event.source },
        expectedOrigin,
        iframeWindow,
      );
      if (message === null) {
        return;
      }

      if (event.origin === "null" && iframeWindow !== null && event.source === iframeWindow) {
        iframeOriginIsOpaqueRef.current = true;
      }

      switch (message.type) {
        case "arti:ready":
          setReady(true);
          sendTheme(theme);
          if (hostCapabilitiesRef.current !== undefined) {
            sendHostCapabilities(hostCapabilitiesRef.current);
          }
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
        case "arti:save-file": {
          const caps = hostCapabilitiesRef.current;
          const saveHandler = onSaveFileRef.current;
          if (!caps?.canSave || saveHandler === undefined) {
            postToIframe({
              protocol: BRIDGE_PROTOCOL_VERSION,
              type: "arti:save-result",
              requestId: message.requestId,
              ok: false,
              code: "FORBIDDEN",
              error: "Saving is not permitted in this view",
            });
            break;
          }

          void Promise.resolve()
            .then(() => saveHandler(message))
            .then(
              (result) => {
                postToIframe({
                  protocol: BRIDGE_PROTOCOL_VERSION,
                  type: "arti:save-result",
                  requestId: message.requestId,
                  ok: result.ok,
                  ...(result.versionNumber !== undefined
                    ? { versionNumber: result.versionNumber }
                    : {}),
                  ...(result.error !== undefined ? { error: result.error } : {}),
                  ...(result.code !== undefined ? { code: result.code } : {}),
                });
              },
              (err: unknown) => {
                postToIframe({
                  protocol: BRIDGE_PROTOCOL_VERSION,
                  type: "arti:save-result",
                  requestId: message.requestId,
                  ok: false,
                  code: "NETWORK_ERROR",
                  error: err instanceof Error ? err.message : "Failed to save file",
                });
              },
            );
          break;
        }
        case "arti:request-fork":
          onRequestForkRef.current?.();
          break;
        case "arti:resize":
          break;
      }
    };

    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
    };
  }, [expectedOrigin, iframeRef, postToIframe, sendHostCapabilities, sendTheme, theme]);

  useEffect(() => {
    if (ready) {
      sendTheme(theme);
    }
  }, [ready, sendTheme, theme]);

  useEffect(() => {
    if (ready && hostCapabilities !== undefined) {
      sendHostCapabilities(hostCapabilities);
    }
  }, [
    ready,
    hostCapabilities?.mode,
    hostCapabilities?.canSave,
    hostCapabilities?.canFork,
    hostCapabilities?.versionNumber,
    hostCapabilities,
    sendHostCapabilities,
  ]);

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
