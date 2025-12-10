// Connection states
export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'terminated';

// Event types
export type EventType = 'open' | 'close' | 'message' | 'error' | 'status';

// Log levels
export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'none';

// Buffer overflow strategies
export type OverflowStrategy = 'drop-oldest' | 'drop-newest' | 'error';

// Logger interface
export interface Logger {
  debug: (message: string, ...args: unknown[]) => void;
  info: (message: string, ...args: unknown[]) => void;
  warn: (message: string, ...args: unknown[]) => void;
  error: (message: string, ...args: unknown[]) => void;
}

// Reconnection options
export interface ReconnectOptions {
  enabled?: boolean;
  maxRetries?: number;
  delay?: number | ((attempt: number) => number);
  jitter?: boolean;
}

// Heartbeat options
export interface HeartbeatOptions {
  enabled?: boolean;
  interval?: number;
  message?: string | (() => string);
  pongTimeout?: number;
}

// Visibility handling options
export interface VisibilityOptions {
  enabled?: boolean;
  timeout?: number;
  verifyOnVisible?: boolean;
}

// Network handling options
export interface NetworkOptions {
  enabled?: boolean;
  autoReconnect?: boolean;
}

// Buffer options
export interface BufferOptions {
  enabled?: boolean;
  maxSize?: number;
  overflow?: OverflowStrategy;
}

// Main DexWS options
export interface DexWSOptions {
  autoConnect?: boolean;
  timeout?: number;
  protocols?: string | string[];
  logger?: LogLevel | Logger;
  binaryType?: BinaryType;
  reconnect?: ReconnectOptions | boolean;
  heartbeat?: HeartbeatOptions | boolean;
  visibility?: VisibilityOptions | boolean;
  network?: NetworkOptions | boolean;
  buffer?: BufferOptions | boolean;
}

// Connection metrics
export interface Metrics {
  connectionAttempts: number;
  messagesSent: number;
  messagesReceived: number;
  lastConnectedAt: number | null;
  lastDisconnectedAt: number | null;
  uptime: number;
}

// Event data types
export interface OpenEventData {
  isReconnect: boolean;
}

export interface CloseEventData {
  code: number;
  reason: string;
}

export interface StatusEventData {
  status: ConnectionState;
  previousStatus: ConnectionState;
}

// Event callback type
export type EventCallback<T = unknown> = (data: T) => void;

// Internal event listeners structure
export interface EventListeners {
  open: Set<EventCallback<OpenEventData>>;
  close: Set<EventCallback<CloseEventData>>;
  message: Set<EventCallback<unknown>>;
  error: Set<EventCallback<Error>>;
  status: Set<EventCallback<StatusEventData>>;
}
