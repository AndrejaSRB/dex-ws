import type { Logger, LogLevel } from './types';

/**
 * Create a logger instance based on log level
 */
export function createLogger(level: LogLevel): Logger {
  const levels: LogLevel[] = ['debug', 'info', 'warn', 'error', 'none'];
  const currentIndex = levels.indexOf(level);

  const noop = () => {};
  return {
    debug: currentIndex <= 0 ? console.debug.bind(console) : noop,
    info: currentIndex <= 1 ? console.info.bind(console) : noop,
    warn: currentIndex <= 2 ? console.warn.bind(console) : noop,
    error: currentIndex <= 3 ? console.error.bind(console) : noop,
  };
}

/**
 * Resolve option configuration
 * - false = disabled (uses defaults but sets enabled: false)
 * - true/undefined = enabled with defaults
 * - object = merge with defaults
 */
export function resolveOption<T extends { enabled?: boolean }>(
  value: T | boolean | undefined,
  defaults: Required<T>
): Required<T> {
  if (value === false) {
    return { ...defaults, enabled: false };
  }
  if (value === true || value === undefined) {
    return { ...defaults, enabled: true };
  }
  return { ...defaults, ...value, enabled: value.enabled !== false };
}
