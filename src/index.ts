// Main class
export { DexWS } from './DexWS';

// Types
export type {
  ConnectionState,
  EventType,
  LogLevel,
  OverflowStrategy,
  Logger,
  ReconnectOptions,
  HeartbeatOptions,
  VisibilityOptions,
  NetworkOptions,
  BufferOptions,
  DexWSOptions,
  Metrics,
  OpenEventData,
  CloseEventData,
  StatusEventData,
  EventCallback,
} from './types';

// Constants (for advanced users who want to use defaults)
export {
  DEFAULT_RECONNECT,
  DEFAULT_HEARTBEAT,
  DEFAULT_VISIBILITY,
  DEFAULT_NETWORK,
  DEFAULT_BUFFER,
  DEFAULT_TIMEOUT,
  NO_RECONNECT_CODES,
} from './constants';

// Utilities (for advanced users)
export { createLogger, resolveOption } from './utils';

// Factory function
import { DexWS } from './DexWS';
import type { DexWSOptions } from './types';

export const connect = (url: string | (() => string), options?: DexWSOptions): DexWS => {
  return new DexWS(url, options);
};

// Default export
export default DexWS;
