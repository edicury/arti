import type { StreamEvent } from "@arti/shared";

export type StreamEventListener = (event: StreamEvent) => void;

export interface ReplayResult {
  readonly replayed: readonly StreamEvent[];
  readonly evicted: boolean;
}

export interface StreamBroker {
  publish(artifactId: string, event: StreamEvent): void;
  subscribe(artifactId: string, listener: StreamEventListener): () => void;
  replaySince(artifactId: string, sessionId: string, lastSeq: number): ReplayResult;
  close(artifactId: string): void;
}

export interface InMemoryStreamBrokerOptions {
  readonly maxBufferSize?: number | undefined;
}

interface SessionRingBuffer {
  events: StreamEvent[];
  firstSeq: number;
  lastSeq: number;
  evictedBeforeSeq: number;
}

const DEFAULT_MAX_BUFFER_SIZE = 200;

export class InMemoryStreamBroker implements StreamBroker {
  private readonly maxBufferSize: number;
  private readonly listenersByArtifact = new Map<string, Set<StreamEventListener>>();
  private readonly buffersByArtifact = new Map<string, Map<string, SessionRingBuffer>>();

  constructor(options: InMemoryStreamBrokerOptions = {}) {
    const size = options.maxBufferSize ?? DEFAULT_MAX_BUFFER_SIZE;
    if (!Number.isInteger(size) || size < 1) {
      throw new RangeError("maxBufferSize must be a positive integer");
    }
    this.maxBufferSize = size;
  }

  publish(artifactId: string, event: StreamEvent): void {
    let artifactBuffers = this.buffersByArtifact.get(artifactId);
    if (artifactBuffers === undefined) {
      artifactBuffers = new Map<string, SessionRingBuffer>();
      this.buffersByArtifact.set(artifactId, artifactBuffers);
    }

    let buffer = artifactBuffers.get(event.sessionId);
    if (buffer === undefined) {
      buffer = {
        events: [],
        firstSeq: event.seq,
        lastSeq: event.seq,
        evictedBeforeSeq: 0,
      };
      artifactBuffers.set(event.sessionId, buffer);
    } else {
      if (event.seq <= buffer.lastSeq) {
        throw new Error(
          `Non-monotonic stream event seq ${event.seq} for session "${event.sessionId}" (lastSeq=${buffer.lastSeq})`,
        );
      }
      buffer.lastSeq = event.seq;
    }

    buffer.events.push(event);
    if (buffer.events.length > this.maxBufferSize) {
      const removed = buffer.events.shift();
      if (removed !== undefined) {
        buffer.evictedBeforeSeq = removed.seq;
      }
      const nextHead = buffer.events[0];
      if (nextHead !== undefined) {
        buffer.firstSeq = nextHead.seq;
      }
    }

    const listeners = this.listenersByArtifact.get(artifactId);
    if (listeners !== undefined && listeners.size > 0) {
      for (const listener of Array.from(listeners)) {
        try {
          listener(event);
        } catch {
          // Isolate subscriber failures so other viewers continue receiving events.
        }
      }
    }
  }

  subscribe(artifactId: string, listener: StreamEventListener): () => void {
    let listeners = this.listenersByArtifact.get(artifactId);
    if (listeners === undefined) {
      listeners = new Set<StreamEventListener>();
      this.listenersByArtifact.set(artifactId, listeners);
    }
    listeners.add(listener);

    return () => {
      const current = this.listenersByArtifact.get(artifactId);
      if (current === undefined) {
        return;
      }
      current.delete(listener);
      if (current.size === 0) {
        this.listenersByArtifact.delete(artifactId);
      }
    };
  }

  replaySince(artifactId: string, sessionId: string, lastSeq: number): ReplayResult {
    const artifactBuffers = this.buffersByArtifact.get(artifactId);
    const buffer = artifactBuffers?.get(sessionId);

    if (buffer === undefined || buffer.events.length === 0) {
      return { replayed: [], evicted: true };
    }

    // If the client's lastSeq is older than what was already evicted from the ring buffer,
    // at least one event between lastSeq + 1 and buffer.firstSeq - 1 is missing.
    if (buffer.evictedBeforeSeq > 0 && lastSeq < buffer.evictedBeforeSeq) {
      return { replayed: [], evicted: true };
    }

    if (lastSeq >= buffer.lastSeq) {
      return { replayed: [], evicted: false };
    }

    const replayed = buffer.events.filter((event) => event.seq > lastSeq);
    return { replayed, evicted: false };
  }

  close(artifactId: string): void {
    this.listenersByArtifact.delete(artifactId);
    this.buffersByArtifact.delete(artifactId);
  }

  getSubscriberCount(artifactId: string): number {
    return this.listenersByArtifact.get(artifactId)?.size ?? 0;
  }
}
