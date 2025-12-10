import type { ReconnectOptions, HeartbeatOptions, VisibilityOptions, NetworkOptions, BufferOptions } from './types';

// Default reconnection configuration
export const DEFAULT_RECONNECT: Required<ReconnectOptions> = {
  enabled: true,
  maxRetries: Infinity,
  delay: (n: number) => Math.min(1000 * Math.pow(2, n), 30000),
  jitter: true,
};

// Default heartbeat configuration
export const DEFAULT_HEARTBEAT: Required<HeartbeatOptions> = {
  enabled: true,
  interval: 30000,
  message: '{"method":"ping"}',
  pongTimeout: 10000,
};

// Default visibility handling configuration
export const DEFAULT_VISIBILITY: Required<VisibilityOptions> = {
  enabled: true,
  timeout: 120000,
  verifyOnVisible: true,
};

// Default network handling configuration
export const DEFAULT_NETWORK: Required<NetworkOptions> = {
  enabled: true,
  autoReconnect: true,
};

// Default buffer configuration
export const DEFAULT_BUFFER: Required<BufferOptions> = {
  enabled: true,
  maxSize: 100,
  overflow: 'drop-oldest',
};

// Default connection timeout
export const DEFAULT_TIMEOUT = 30000;

// Close codes that should NOT trigger automatic reconnection
// 1000: Normal closure
// 1008: Policy violation
// 1009: Message too big
// 1010: Missing extension
// 1011: Internal error
// 1015: TLS handshake failure
export const NO_RECONNECT_CODES = new Set([1000, 1008, 1009, 1010, 1011, 1015]);
