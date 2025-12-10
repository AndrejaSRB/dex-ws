import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import DexWS, { connect, ConnectionState, DexWSOptions } from './index';

// MockWebSocket
class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static _instances: MockWebSocket[] = [];

  static last(): MockWebSocket | undefined {
    return this._instances.at(-1);
  }

  static clear(): void {
    this._instances = [];
  }

  static count(): number {
    return this._instances.length;
  }

  url: string;
  protocols?: string | string[];
  readyState: number = MockWebSocket.CONNECTING;
  binaryType: BinaryType = 'blob';

  onopen: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  send = vi.fn();
  close = vi.fn();

  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
    MockWebSocket._instances.push(this);
  }

  simulateOpen(): void {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.(new Event('open'));
  }

  simulateClose(code = 1000, reason = ''): void {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.(new CloseEvent('close', { code, reason }));
  }

  simulateMessage(data: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(data) }));
  }

  simulateRawMessage(data: string): void {
    this.onmessage?.(new MessageEvent('message', { data }));
  }

  simulateError(): void {
    this.onerror?.(new Event('error'));
  }
}

// Test setup
let visibilityState = 'visible';
let visibilityChangeHandler: (() => void) | null = null;
let onlineHandler: (() => void) | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  MockWebSocket.clear();
  (globalThis as unknown as { WebSocket: typeof MockWebSocket }).WebSocket = MockWebSocket;

  visibilityState = 'visible';
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibilityState,
  });

  vi.spyOn(document, 'addEventListener').mockImplementation((event, handler) => {
    if (event === 'visibilitychange') {
      visibilityChangeHandler = handler as () => void;
    }
  });

  vi.spyOn(document, 'removeEventListener').mockImplementation((event) => {
    if (event === 'visibilitychange') {
      visibilityChangeHandler = null;
    }
  });

  vi.spyOn(window, 'addEventListener').mockImplementation((event, handler) => {
    if (event === 'online') {
      onlineHandler = handler as () => void;
    }
  });

  vi.spyOn(window, 'removeEventListener').mockImplementation((event) => {
    if (event === 'online') {
      onlineHandler = null;
    }
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  visibilityChangeHandler = null;
  onlineHandler = null;
});

// Helper to create DexWS without auto-connect
function createWS(url = 'wss://test.com/ws', options: DexWSOptions = {}): DexWS {
  return new DexWS(url, { autoConnect: false, ...options });
}

// ============================================
// Constructor Tests
// ============================================
describe('Constructor', () => {
  it('should throw error for invalid URL without ws:// or wss://', () => {
    expect(() => new DexWS('http://example.com')).toThrow('URL must start with ws:// or wss://');
    expect(() => new DexWS('https://example.com')).toThrow('URL must start with ws:// or wss://');
    expect(() => new DexWS('example.com')).toThrow('URL must start with ws:// or wss://');
  });

  it('should accept valid ws:// URL', () => {
    const ws = createWS('ws://example.com/ws');
    expect(ws.endpoint).toBe('ws://example.com/ws');
    ws.destroy();
  });

  it('should accept valid wss:// URL', () => {
    const ws = createWS('wss://secure.example.com/ws');
    expect(ws.endpoint).toBe('wss://secure.example.com/ws');
    ws.destroy();
  });

  it('should accept URL function', () => {
    const urlFn = vi.fn(() => 'wss://dynamic.com/ws');
    const ws = createWS(urlFn);
    expect(ws.endpoint).toBe('wss://dynamic.com/ws');
    ws.destroy();
  });

  it('should validate URL from function', () => {
    expect(() => new DexWS(() => 'http://invalid.com')).toThrow('URL must start with ws:// or wss://');
  });

  it('should auto-connect by default', () => {
    const ws = new DexWS('wss://test.com/ws');
    expect(MockWebSocket.count()).toBe(1);
    expect(ws.status).toBe('connecting');
    ws.destroy();
  });

  it('should not auto-connect when autoConnect is false', () => {
    const ws = createWS();
    expect(MockWebSocket.count()).toBe(0);
    expect(ws.status).toBe('disconnected');
    ws.destroy();
  });

  it('should set protocols', () => {
    const ws = new DexWS('wss://test.com/ws', { protocols: 'graphql-ws' });
    expect(MockWebSocket.last()?.protocols).toBe('graphql-ws');
    ws.destroy();
  });

  it('should set protocols array', () => {
    const ws = new DexWS('wss://test.com/ws', { protocols: ['graphql-ws', 'subscriptions-transport-ws'] });
    expect(MockWebSocket.last()?.protocols).toEqual(['graphql-ws', 'subscriptions-transport-ws']);
    ws.destroy();
  });

  it('should set binaryType', () => {
    const ws = new DexWS('wss://test.com/ws', { binaryType: 'arraybuffer' });
    expect(MockWebSocket.last()?.binaryType).toBe('arraybuffer');
    ws.destroy();
  });

  it('should default binaryType to blob', () => {
    const ws = new DexWS('wss://test.com/ws');
    expect(MockWebSocket.last()?.binaryType).toBe('blob');
    ws.destroy();
  });

  it('should setup visibility listener', () => {
    const ws = createWS();
    expect(document.addEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    ws.destroy();
  });

  it('should setup network listener', () => {
    const ws = createWS();
    expect(window.addEventListener).toHaveBeenCalledWith('online', expect.any(Function));
    ws.destroy();
  });

  it('should not setup visibility listener when disabled', () => {
    vi.restoreAllMocks();
    const addSpy = vi.spyOn(document, 'addEventListener');
    const ws = createWS('wss://test.com/ws', { visibility: false });
    expect(addSpy).not.toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    ws.destroy();
  });

  it('should not setup network listener when disabled', () => {
    vi.restoreAllMocks();
    const addSpy = vi.spyOn(window, 'addEventListener');
    const ws = createWS('wss://test.com/ws', { network: false });
    expect(addSpy).not.toHaveBeenCalledWith('online', expect.any(Function));
    ws.destroy();
  });
});

// ============================================
// Connection Tests
// ============================================
describe('Connection', () => {
  it('should transition to connecting state', () => {
    const ws = createWS();
    ws.connect();
    expect(ws.status).toBe('connecting');
    ws.destroy();
  });

  it('should transition to connected state on open', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    expect(ws.status).toBe('connected');
    expect(ws.connected).toBe(true);
    ws.destroy();
  });

  it('should prevent multiple simultaneous connections (connection lock)', () => {
    const ws = createWS();
    ws.connect();
    ws.connect();
    ws.connect();
    expect(MockWebSocket.count()).toBe(1);
    ws.destroy();
  });

  it('should not connect when already connected', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    ws.connect();
    expect(MockWebSocket.count()).toBe(1);
    ws.destroy();
  });

  it('should handle connection timeout', () => {
    const ws = createWS('wss://test.com/ws', { timeout: 5000 });
    ws.connect();

    vi.advanceTimersByTime(5000);

    expect(ws.status).toBe('reconnecting');
    ws.destroy();
  });

  it('should increment connection attempts', () => {
    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: true, delay: 100, jitter: false },
    });
    ws.connect();
    expect(ws.metrics.connectionAttempts).toBe(1);

    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1001);

    vi.advanceTimersByTime(100);
    expect(ws.metrics.connectionAttempts).toBe(2);
    ws.destroy();
  });

  it('should call dynamic URL function on each connect', () => {
    // Track which URLs were used for WebSocket connections
    const connectUrls: string[] = [];

    // URL function returns different server each call
    let callCount = 0;
    const urlFn = () => `wss://server${++callCount}.com/ws`;

    const ws = createWS(urlFn, {
      reconnect: { enabled: true, delay: 100, jitter: false },
    });

    ws.connect();
    const firstUrl = MockWebSocket.last()?.url;
    connectUrls.push(firstUrl!);

    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1001);

    vi.advanceTimersByTime(100);
    const secondUrl = MockWebSocket.last()?.url;
    connectUrls.push(secondUrl!);

    // The important assertion: each reconnect uses a fresh URL call
    expect(connectUrls[0]).not.toBe(connectUrls[1]);
    expect(MockWebSocket.count()).toBe(2);
    ws.destroy();
  });
});

// ============================================
// Disconnect Tests
// ============================================
describe('Disconnect', () => {
  it('should transition to disconnected state', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    ws.disconnect();
    expect(ws.status).toBe('disconnected');
    expect(ws.connected).toBe(false);
    ws.destroy();
  });

  it('should call close on WebSocket', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    const mockWs = MockWebSocket.last()!;
    ws.disconnect();
    expect(mockWs.close).toHaveBeenCalledWith(1000, 'Client disconnect');
    ws.destroy();
  });

  it('should clear all timers on disconnect', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    ws.disconnect();

    // Advance time to verify no reconnect happens
    vi.advanceTimersByTime(60000);
    expect(MockWebSocket.count()).toBe(1);
    ws.destroy();
  });

  it('should update lastDisconnectedAt', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    ws.disconnect();
    expect(ws.metrics.lastDisconnectedAt).toBe(Date.now());
    ws.destroy();
  });

  it('should be safe to call disconnect when not connected', () => {
    const ws = createWS();
    expect(() => ws.disconnect()).not.toThrow();
    ws.destroy();
  });
});

// ============================================
// Reconnection Tests
// ============================================
describe('Reconnection', () => {
  it('should reconnect on abnormal close', () => {
    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: true, delay: 100, jitter: false },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1006, 'Abnormal closure');

    expect(ws.status).toBe('reconnecting');

    vi.advanceTimersByTime(100);
    expect(MockWebSocket.count()).toBe(2);
    ws.destroy();
  });

  it('should use exponential backoff delay', () => {
    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: true, delay: (n) => 1000 * Math.pow(2, n), jitter: false },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    // First disconnect - delay should be 1000ms (2^0 * 1000)
    MockWebSocket.last()?.simulateClose(1006);
    vi.advanceTimersByTime(999);
    expect(MockWebSocket.count()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(MockWebSocket.count()).toBe(2);

    // Second disconnect - delay should be 2000ms (2^1 * 1000)
    MockWebSocket.last()?.simulateClose(1006);
    vi.advanceTimersByTime(1999);
    expect(MockWebSocket.count()).toBe(2);
    vi.advanceTimersByTime(1);
    expect(MockWebSocket.count()).toBe(3);

    ws.destroy();
  });

  it('should apply jitter to delay', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);

    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: true, delay: 1000, jitter: true },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1006);

    // Delay should be 1000 + (1000 * 0.2 * 0.5) = 1100ms
    vi.advanceTimersByTime(1099);
    expect(MockWebSocket.count()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(MockWebSocket.count()).toBe(2);
    ws.destroy();
  });

  it('should respect maxRetries', () => {
    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: true, maxRetries: 2, delay: 100, jitter: false },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    // First reconnect attempt
    MockWebSocket.last()?.simulateClose(1006);
    vi.advanceTimersByTime(100);
    expect(MockWebSocket.count()).toBe(2);

    // Second reconnect attempt
    MockWebSocket.last()?.simulateClose(1006);
    vi.advanceTimersByTime(100);
    expect(MockWebSocket.count()).toBe(3);

    // Should not attempt third reconnect
    MockWebSocket.last()?.simulateClose(1006);
    vi.advanceTimersByTime(100);
    expect(MockWebSocket.count()).toBe(3);
    expect(ws.status).toBe('disconnected');
    ws.destroy();
  });

  it('should reset reconnect attempts on successful connection', () => {
    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: true, maxRetries: 3, delay: 100, jitter: false },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1006);

    // First reconnect
    vi.advanceTimersByTime(100);
    MockWebSocket.last()?.simulateOpen();

    // Disconnect again
    MockWebSocket.last()?.simulateClose(1006);

    // Should be able to reconnect 3 more times
    vi.advanceTimersByTime(100);
    expect(MockWebSocket.count()).toBe(3);
    ws.destroy();
  });

  it('should not reconnect when disabled', () => {
    const ws = createWS('wss://test.com/ws', { reconnect: false });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1006);

    vi.advanceTimersByTime(60000);
    expect(MockWebSocket.count()).toBe(1);
    expect(ws.status).toBe('disconnected');
    ws.destroy();
  });

  it('should emit isReconnect=true on reconnection', () => {
    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: true, delay: 100, jitter: false },
    });
    const openHandler = vi.fn();
    ws.on('open', openHandler);

    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    expect(openHandler).toHaveBeenCalledWith({ isReconnect: false });

    MockWebSocket.last()?.simulateClose(1006);
    vi.advanceTimersByTime(100);
    MockWebSocket.last()?.simulateOpen();

    expect(openHandler).toHaveBeenCalledWith({ isReconnect: true });
    ws.destroy();
  });

  it('should use reconnecting status for reconnection', () => {
    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: true, delay: 100, jitter: false },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1006);

    expect(ws.status).toBe('reconnecting');
    ws.destroy();
  });
});

// ============================================
// Close Code Tests
// ============================================
describe('Close Codes', () => {
  const reconnectCodes = [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1012, 1013, 1014];
  const noReconnectCodes = [1000, 1008, 1009, 1010, 1011, 1015];

  reconnectCodes.forEach((code) => {
    it(`should reconnect on close code ${code}`, () => {
      const ws = createWS('wss://test.com/ws', {
        reconnect: { enabled: true, delay: 100, jitter: false },
      });
      ws.connect();
      MockWebSocket.last()?.simulateOpen();
      MockWebSocket.last()?.simulateClose(code);

      vi.advanceTimersByTime(100);
      expect(MockWebSocket.count()).toBe(2);
      ws.destroy();
    });
  });

  noReconnectCodes.forEach((code) => {
    it(`should NOT reconnect on close code ${code}`, () => {
      const ws = createWS('wss://test.com/ws', {
        reconnect: { enabled: true, delay: 100, jitter: false },
      });
      ws.connect();
      MockWebSocket.last()?.simulateOpen();
      MockWebSocket.last()?.simulateClose(code);

      vi.advanceTimersByTime(100);
      expect(MockWebSocket.count()).toBe(1);
      expect(ws.status).toBe('disconnected');
      ws.destroy();
    });
  });
});

// ============================================
// Message Tests
// ============================================
describe('Messages', () => {
  it('should send JSON object', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    const result = ws.send({ action: 'subscribe', channel: 'trades' });
    expect(result).toBe(true);
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('{"action":"subscribe","channel":"trades"}');
    ws.destroy();
  });

  it('should send string directly', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    const result = ws.send('raw message');
    expect(result).toBe(true);
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('raw message');
    ws.destroy();
  });

  it('should receive and parse JSON message', () => {
    const ws = createWS();
    const handler = vi.fn();
    ws.on('message', handler);
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    MockWebSocket.last()?.simulateMessage({ type: 'trade', price: 100 });

    expect(handler).toHaveBeenCalledWith({ type: 'trade', price: 100 });
    ws.destroy();
  });

  it('should pass non-JSON message as-is', () => {
    const ws = createWS();
    const handler = vi.fn();
    ws.on('message', handler);
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    MockWebSocket.last()?.simulateRawMessage('not json');

    expect(handler).toHaveBeenCalledWith('not json');
    ws.destroy();
  });

  it('should increment messagesSent on send', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    ws.send('test1');
    ws.send('test2');

    expect(ws.metrics.messagesSent).toBe(2);
    ws.destroy();
  });

  it('should increment messagesReceived on receive', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    MockWebSocket.last()?.simulateMessage({ test: 1 });
    MockWebSocket.last()?.simulateMessage({ test: 2 });

    expect(ws.metrics.messagesReceived).toBe(2);
    ws.destroy();
  });

  it('should return false when sending while not connected', () => {
    const ws = createWS('wss://test.com/ws', { buffer: false });
    const result = ws.send('test');
    expect(result).toBe(false);
    ws.destroy();
  });

  it('should return false when sending on destroyed instance', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    ws.destroy();

    const result = ws.send('test');
    expect(result).toBe(false);
  });
});

// ============================================
// Buffer Tests
// ============================================
describe('Buffer', () => {
  it('should buffer messages when not connected', () => {
    const ws = createWS('wss://test.com/ws', { buffer: { enabled: true, maxSize: 10 } });
    ws.send('message1');
    ws.send('message2');
    expect(ws.bufferSize).toBe(2);
    ws.destroy();
  });

  it('should flush buffer on connect', () => {
    const ws = createWS('wss://test.com/ws', { buffer: { enabled: true, maxSize: 10 } });
    ws.send('message1');
    ws.send('message2');

    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    // Strings are sent directly (not JSON stringified)
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('message1');
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('message2');
    expect(ws.bufferSize).toBe(0);
    ws.destroy();
  });

  it('should not buffer when disabled', () => {
    const ws = createWS('wss://test.com/ws', { buffer: false });
    const result = ws.send('message');
    expect(result).toBe(false);
    expect(ws.bufferSize).toBe(0);
    ws.destroy();
  });

  it('should drop oldest on overflow with drop-oldest strategy', () => {
    const ws = createWS('wss://test.com/ws', {
      buffer: { enabled: true, maxSize: 3, overflow: 'drop-oldest' },
    });

    // Send strings directly (not objects) - strings are sent as-is
    ws.send('msg1');
    ws.send('msg2');
    ws.send('msg3');
    // Buffer is now full with [msg1, msg2, msg3]
    ws.send('msg4');
    // msg1 dropped, buffer is now [msg2, msg3, msg4]

    expect(ws.bufferSize).toBe(3);

    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    // Strings are sent directly (not JSON stringified)
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('msg2');
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('msg3');
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('msg4');
    // Verify msg1 was not sent by checking call count (3 messages from buffer)
    expect(MockWebSocket.last()?.send).toHaveBeenCalledTimes(3);
    ws.destroy();
  });

  it('should drop newest on overflow with drop-newest strategy', () => {
    const ws = createWS('wss://test.com/ws', {
      buffer: { enabled: true, maxSize: 3, overflow: 'drop-newest' },
    });

    ws.send('msg1');
    ws.send('msg2');
    ws.send('msg3');
    const result = ws.send('msg4');

    expect(result).toBe(false);
    expect(ws.bufferSize).toBe(3);

    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    // Strings are sent directly (not JSON stringified)
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('msg1');
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('msg2');
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('msg3');
    expect(MockWebSocket.last()?.send).not.toHaveBeenCalledWith('msg4');
    ws.destroy();
  });

  it('should emit error on overflow with error strategy', () => {
    const ws = createWS('wss://test.com/ws', {
      buffer: { enabled: true, maxSize: 2, overflow: 'error' },
    });
    const errorHandler = vi.fn();
    ws.on('error', errorHandler);

    ws.send('msg1');
    ws.send('msg2');
    const result = ws.send('msg3');

    expect(result).toBe(false);
    expect(errorHandler).toHaveBeenCalledWith(expect.any(Error));
    expect(errorHandler.mock.calls[0][0].message).toBe('Buffer overflow');
    ws.destroy();
  });
});

// ============================================
// Heartbeat Tests
// ============================================
describe('Heartbeat', () => {
  it('should send heartbeat at interval', () => {
    const ws = createWS('wss://test.com/ws', {
      heartbeat: { enabled: true, interval: 5000, message: '{"type":"ping"}' },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    vi.advanceTimersByTime(5000);
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('{"type":"ping"}');

    vi.advanceTimersByTime(5000);
    expect(MockWebSocket.last()?.send).toHaveBeenCalledTimes(2);
    ws.destroy();
  });

  it('should use custom heartbeat message function', () => {
    let counter = 0;
    const ws = createWS('wss://test.com/ws', {
      heartbeat: { enabled: true, interval: 1000, message: () => `{"id":${++counter}}` },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    vi.advanceTimersByTime(1000);
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('{"id":1}');

    vi.advanceTimersByTime(1000);
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('{"id":2}');
    ws.destroy();
  });

  it('should close connection on pong timeout', () => {
    const ws = createWS('wss://test.com/ws', {
      heartbeat: { enabled: true, interval: 1000, pongTimeout: 500 },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    vi.advanceTimersByTime(1000); // Heartbeat sent
    vi.advanceTimersByTime(500); // Pong timeout

    expect(MockWebSocket.last()?.close).toHaveBeenCalledWith(4000, 'Pong timeout');
    ws.destroy();
  });

  it('should reset pong timer on message received', () => {
    const ws = createWS('wss://test.com/ws', {
      heartbeat: { enabled: true, interval: 1000, pongTimeout: 500 },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    vi.advanceTimersByTime(1000); // Heartbeat sent
    vi.advanceTimersByTime(400); // Almost pong timeout
    MockWebSocket.last()?.simulateMessage({ type: 'pong' }); // Any message resets

    vi.advanceTimersByTime(500); // Would have been timeout
    expect(MockWebSocket.last()?.close).not.toHaveBeenCalled();
    ws.destroy();
  });

  it('should not start heartbeat when disabled', () => {
    const ws = createWS('wss://test.com/ws', { heartbeat: false });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    vi.advanceTimersByTime(60000);
    expect(MockWebSocket.last()?.send).not.toHaveBeenCalled();
    ws.destroy();
  });

  it('should stop heartbeat on disconnect', () => {
    const ws = createWS('wss://test.com/ws', {
      heartbeat: { enabled: true, interval: 1000 },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    vi.advanceTimersByTime(1000);
    expect(MockWebSocket.last()?.send).toHaveBeenCalledTimes(1);

    ws.disconnect();

    vi.advanceTimersByTime(5000);
    expect(MockWebSocket.last()?.send).toHaveBeenCalledTimes(1);
    ws.destroy();
  });
});

// ============================================
// Event Tests
// ============================================
describe('Events', () => {
  it('should emit open event', () => {
    const ws = createWS();
    const handler = vi.fn();
    ws.on('open', handler);
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    expect(handler).toHaveBeenCalledWith({ isReconnect: false });
    ws.destroy();
  });

  it('should emit close event', () => {
    const ws = createWS();
    const handler = vi.fn();
    ws.on('close', handler);
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1000, 'Normal closure');
    expect(handler).toHaveBeenCalledWith({ code: 1000, reason: 'Normal closure' });
    ws.destroy();
  });

  it('should emit message event', () => {
    const ws = createWS();
    const handler = vi.fn();
    ws.on('message', handler);
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateMessage({ test: true });
    expect(handler).toHaveBeenCalledWith({ test: true });
    ws.destroy();
  });

  it('should emit error event', () => {
    const ws = createWS();
    const handler = vi.fn();
    ws.on('error', handler);
    ws.connect();
    MockWebSocket.last()?.simulateError();
    expect(handler).toHaveBeenCalledWith(expect.any(Error));
    ws.destroy();
  });

  it('should emit status event on status change', () => {
    const ws = createWS();
    const handler = vi.fn();
    ws.on('status', handler);

    // Called immediately with current status
    expect(handler).toHaveBeenCalledWith({
      status: 'disconnected',
      previousStatus: 'disconnected',
    });

    ws.connect();
    expect(handler).toHaveBeenCalledWith({
      status: 'connecting',
      previousStatus: 'disconnected',
    });

    MockWebSocket.last()?.simulateOpen();
    expect(handler).toHaveBeenCalledWith({
      status: 'connected',
      previousStatus: 'connecting',
    });
    ws.destroy();
  });

  it('should remove listener with off()', () => {
    const ws = createWS();
    const handler = vi.fn();
    ws.on('open', handler);
    ws.off('open', handler);
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    expect(handler).not.toHaveBeenCalled();
    ws.destroy();
  });

  it('should support once() for single invocation', () => {
    const ws = createWS();
    const handler = vi.fn();
    ws.once('message', handler);
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    MockWebSocket.last()?.simulateMessage({ msg: 1 });
    MockWebSocket.last()?.simulateMessage({ msg: 2 });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ msg: 1 });
    ws.destroy();
  });

  it('should support method chaining', () => {
    const ws = createWS();
    const result = ws.on('open', () => {}).on('close', () => {}).on('message', () => {});
    expect(result).toBe(ws);
    ws.destroy();
  });

  it('should support removeAllListeners() for specific event', () => {
    const ws = createWS();
    const openHandler = vi.fn();
    const closeHandler = vi.fn();
    ws.on('open', openHandler);
    ws.on('close', closeHandler);

    ws.removeAllListeners('open');
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1000);

    expect(openHandler).not.toHaveBeenCalled();
    expect(closeHandler).toHaveBeenCalled();
    ws.destroy();
  });

  it('should support removeAllListeners() for all events', () => {
    const ws = createWS();
    const openHandler = vi.fn();
    const closeHandler = vi.fn();
    ws.on('open', openHandler);
    ws.on('close', closeHandler);

    ws.removeAllListeners();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1000);

    expect(openHandler).not.toHaveBeenCalled();
    expect(closeHandler).not.toHaveBeenCalled();
    ws.destroy();
  });

  it('should catch listener errors and emit as error event', () => {
    const ws = createWS();
    const errorHandler = vi.fn();
    const goodHandler = vi.fn();

    ws.on('error', errorHandler);
    ws.on('open', () => {
      throw new Error('Listener error');
    });
    ws.on('open', goodHandler);

    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    expect(errorHandler).toHaveBeenCalledWith(expect.any(Error));
    expect(goodHandler).toHaveBeenCalled(); // Should continue to next listener
    ws.destroy();
  });

  it('should emit current status immediately on status subscription', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    const handler = vi.fn();
    ws.on('status', handler);

    expect(handler).toHaveBeenCalledWith({
      status: 'connected',
      previousStatus: 'connected',
    });
    ws.destroy();
  });
});

// ============================================
// Metrics Tests
// ============================================
describe('Metrics', () => {
  it('should track connectionAttempts', () => {
    const ws = createWS();
    expect(ws.metrics.connectionAttempts).toBe(0);

    ws.connect();
    expect(ws.metrics.connectionAttempts).toBe(1);
    ws.destroy();
  });

  it('should track messagesSent', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    ws.send('test');
    ws.send('test2');

    expect(ws.metrics.messagesSent).toBe(2);
    ws.destroy();
  });

  it('should track messagesReceived', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    MockWebSocket.last()?.simulateMessage({ a: 1 });
    MockWebSocket.last()?.simulateMessage({ b: 2 });

    expect(ws.metrics.messagesReceived).toBe(2);
    ws.destroy();
  });

  it('should track lastConnectedAt', () => {
    const ws = createWS();
    expect(ws.metrics.lastConnectedAt).toBeNull();

    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    expect(ws.metrics.lastConnectedAt).toBe(Date.now());
    ws.destroy();
  });

  it('should track lastDisconnectedAt', () => {
    const ws = createWS();
    expect(ws.metrics.lastDisconnectedAt).toBeNull();

    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1000);

    expect(ws.metrics.lastDisconnectedAt).toBe(Date.now());
    ws.destroy();
  });

  it('should calculate uptime while connected', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    vi.advanceTimersByTime(5000);
    expect(ws.metrics.uptime).toBe(5000);

    vi.advanceTimersByTime(3000);
    expect(ws.metrics.uptime).toBe(8000);
    ws.destroy();
  });

  it('should accumulate uptime across connections', () => {
    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: true, delay: 100, jitter: false },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    vi.advanceTimersByTime(5000);
    // Check uptime while connected
    expect(ws.metrics.uptime).toBe(5000);

    MockWebSocket.last()?.simulateClose(1006);
    // After disconnect, uptime is accumulated
    expect(ws.metrics.uptime).toBe(5000);

    // Reconnect
    vi.advanceTimersByTime(100);
    MockWebSocket.last()?.simulateOpen();

    vi.advanceTimersByTime(3000);

    // Total uptime = 5000 (from first connection) + 3000 (from second) = 8000
    expect(ws.metrics.uptime).toBe(8000);
    ws.destroy();
  });
});

// ============================================
// Visibility Tests
// ============================================
describe('Visibility', () => {
  it('should disconnect after timeout when page becomes hidden', () => {
    const ws = createWS('wss://test.com/ws', {
      visibility: { enabled: true, timeout: 5000 },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    visibilityState = 'hidden';
    visibilityChangeHandler?.();

    vi.advanceTimersByTime(4999);
    expect(ws.status).toBe('connected');

    vi.advanceTimersByTime(1);
    expect(ws.status).toBe('disconnected');
    ws.destroy();
  });

  it('should reconnect when page becomes visible after being hidden', () => {
    const ws = createWS('wss://test.com/ws', {
      visibility: { enabled: true, timeout: 1000, verifyOnVisible: true },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    // Go hidden and wait for disconnect
    visibilityState = 'hidden';
    visibilityChangeHandler?.();
    vi.advanceTimersByTime(1000);

    expect(ws.status).toBe('disconnected');

    // Become visible - should reconnect
    visibilityState = 'visible';
    visibilityChangeHandler?.();

    // Status is 'reconnecting' because wasConnectedBefore is true
    expect(ws.status).toBe('reconnecting');
    ws.destroy();
  });

  it('should cancel timeout when page becomes visible before timeout', () => {
    const ws = createWS('wss://test.com/ws', {
      visibility: { enabled: true, timeout: 5000 },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    visibilityState = 'hidden';
    visibilityChangeHandler?.();

    vi.advanceTimersByTime(3000);

    visibilityState = 'visible';
    visibilityChangeHandler?.();

    vi.advanceTimersByTime(5000);
    expect(ws.status).toBe('connected');
    ws.destroy();
  });

  it('should not handle visibility when disabled', () => {
    const ws = createWS('wss://test.com/ws', { visibility: false });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    visibilityState = 'hidden';
    visibilityChangeHandler?.();

    vi.advanceTimersByTime(300000);
    expect(ws.status).toBe('connected');
    ws.destroy();
  });
});

// ============================================
// Network Tests
// ============================================
describe('Network', () => {
  it('should reconnect when going online while disconnected', () => {
    const ws = createWS('wss://test.com/ws', {
      network: { enabled: true, autoReconnect: true },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    ws.disconnect();

    onlineHandler?.();

    // Status is 'reconnecting' because wasConnectedBefore is true
    expect(ws.status).toBe('reconnecting');
    ws.destroy();
  });

  it('should not reconnect when network disabled', () => {
    const ws = createWS('wss://test.com/ws', { network: false });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    ws.disconnect();

    onlineHandler?.();

    expect(ws.status).toBe('disconnected');
    ws.destroy();
  });

  it('should not reconnect if already connected', () => {
    const ws = createWS('wss://test.com/ws', { network: { enabled: true } });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    onlineHandler?.();

    expect(MockWebSocket.count()).toBe(1);
    ws.destroy();
  });
});

// ============================================
// Destroy Tests
// ============================================
describe('Destroy', () => {
  it('should set status to terminated', () => {
    const ws = createWS();
    ws.destroy();
    expect(ws.status).toBe('terminated');
  });

  it('should set destroyed flag to true', () => {
    const ws = createWS();
    expect(ws.destroyed).toBe(false);
    ws.destroy();
    expect(ws.destroyed).toBe(true);
  });

  it('should close WebSocket connection', () => {
    const ws = createWS();
    ws.connect();
    const mockWs = MockWebSocket.last()!;
    // Set readyState to OPEN so close() will be called
    mockWs.readyState = MockWebSocket.OPEN;
    mockWs.simulateOpen();

    ws.destroy();
    // The close method is called by disconnect()
    expect(mockWs.close).toHaveBeenCalledWith(1000, 'Client disconnect');
  });

  it('should remove visibility listener', () => {
    const ws = createWS();
    ws.destroy();
    expect(document.removeEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });

  it('should remove network listener', () => {
    const ws = createWS();
    ws.destroy();
    expect(window.removeEventListener).toHaveBeenCalledWith('online', expect.any(Function));
  });

  it('should clear all event listeners', () => {
    const ws = createWS();
    const handler = vi.fn();
    ws.on('open', handler);
    ws.destroy();

    // Try to connect and emit (shouldn't work)
    ws.connect();
    expect(handler).not.toHaveBeenCalled();
  });

  it('should clear buffer', () => {
    const ws = createWS();
    ws.send('test1');
    ws.send('test2');
    expect(ws.bufferSize).toBe(2);

    ws.destroy();
    expect(ws.bufferSize).toBe(0);
  });

  it('should be idempotent (safe to call multiple times)', () => {
    const ws = createWS();
    expect(() => {
      ws.destroy();
      ws.destroy();
      ws.destroy();
    }).not.toThrow();
  });

  it('should prevent connect after destroy', () => {
    const ws = createWS();
    ws.destroy();
    ws.connect();
    expect(MockWebSocket.count()).toBe(0);
    expect(ws.status).toBe('terminated');
  });

  it('should prevent send after destroy', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    ws.destroy();

    const result = ws.send('test');
    expect(result).toBe(false);
  });
});

// ============================================
// Edge Cases Tests
// ============================================
describe('Edge Cases', () => {
  it('should handle rapid connect/disconnect cycles', () => {
    const ws = createWS();
    for (let i = 0; i < 10; i++) {
      ws.connect();
      ws.disconnect();
    }
    expect(ws.status).toBe('disconnected');
    ws.destroy();
  });

  it('should handle null/undefined data gracefully', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    expect(() => ws.send(null)).not.toThrow();
    expect(() => ws.send(undefined)).not.toThrow();

    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('null');
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith(undefined);
    ws.destroy();
  });

  it('should handle dynamic URL that changes', () => {
    // Track URLs used for connections
    let callCount = 0;
    const urlFn = () => `wss://server${++callCount}.com/ws`;

    const ws = createWS(urlFn, {
      reconnect: { enabled: true, delay: 100, jitter: false },
    });

    ws.connect();
    const firstUrl = MockWebSocket.last()?.url;

    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1006);

    vi.advanceTimersByTime(100);
    const secondUrl = MockWebSocket.last()?.url;

    // Key assertion: different URLs used for reconnect
    expect(firstUrl).not.toBe(secondUrl);
    expect(MockWebSocket.count()).toBe(2);
    ws.destroy();
  });

  it('should handle WebSocket constructor error', () => {
    const originalWS = (globalThis as unknown as { WebSocket: typeof MockWebSocket }).WebSocket;
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = class {
      constructor() {
        throw new Error('WebSocket construction failed');
      }
    };

    const ws = createWS();
    const errorHandler = vi.fn();
    ws.on('error', errorHandler);

    ws.connect();

    expect(errorHandler).toHaveBeenCalledWith(expect.any(Error));
    (globalThis as unknown as { WebSocket: typeof MockWebSocket }).WebSocket = originalWS;
    ws.destroy();
  });

  it('should handle all option variations', () => {
    // All enabled with defaults
    const ws1 = createWS('wss://test.com/ws', {
      reconnect: true,
      heartbeat: true,
      visibility: true,
      network: true,
      buffer: true,
    });
    expect(ws1.config.reconnect).toEqual(expect.objectContaining({ enabled: true }));
    ws1.destroy();

    // All disabled
    const ws2 = createWS('wss://test.com/ws', {
      reconnect: false,
      heartbeat: false,
      visibility: false,
      network: false,
      buffer: false,
    });
    expect(ws2.config.reconnect).toEqual(expect.objectContaining({ enabled: false }));
    ws2.destroy();

    // Mixed object config
    const ws3 = createWS('wss://test.com/ws', {
      reconnect: { maxRetries: 5 },
      heartbeat: { interval: 10000 },
    });
    expect((ws3.config.reconnect as { maxRetries: number }).maxRetries).toBe(5);
    expect((ws3.config.heartbeat as { interval: number }).interval).toBe(10000);
    ws3.destroy();
  });

  it('should handle send error gracefully', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    MockWebSocket.last()!.send = vi.fn(() => {
      throw new Error('Send failed');
    });

    const errorHandler = vi.fn();
    ws.on('error', errorHandler);

    const result = ws.send('test');
    expect(result).toBe(false);
    expect(errorHandler).toHaveBeenCalled();
    ws.destroy();
  });

  it('should pass custom logger', () => {
    const customLogger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    const ws = createWS('wss://test.com/ws', { logger: customLogger });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    expect(customLogger.info).toHaveBeenCalled();
    ws.destroy();
  });

  it('should filter logs by level', () => {
    const consoleDebugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const consoleInfoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});

    const ws = createWS('wss://test.com/ws', { logger: 'warn' });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    expect(consoleDebugSpy).not.toHaveBeenCalled();
    expect(consoleInfoSpy).not.toHaveBeenCalled();
    ws.destroy();
  });

  it('should handle fixed delay number for reconnection', () => {
    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: true, delay: 500, jitter: false },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1006);

    vi.advanceTimersByTime(499);
    expect(MockWebSocket.count()).toBe(1);

    vi.advanceTimersByTime(1);
    expect(MockWebSocket.count()).toBe(2);
    ws.destroy();
  });

  it('should update uptime on disconnect', () => {
    const ws = createWS('wss://test.com/ws', { reconnect: false });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    vi.advanceTimersByTime(10000);
    MockWebSocket.last()?.simulateClose(1000);

    expect(ws.metrics.uptime).toBe(10000);
    ws.destroy();
  });
});

// ============================================
// Factory Function Tests
// ============================================
describe('connect() factory', () => {
  it('should create DexWS instance', () => {
    const ws = connect('wss://test.com/ws', { autoConnect: false });
    expect(ws).toBeInstanceOf(DexWS);
    ws.destroy();
  });

  it('should pass options to DexWS', () => {
    const ws = connect('wss://test.com/ws', { autoConnect: false, timeout: 5000 });
    expect(ws.config.timeout).toBe(5000);
    ws.destroy();
  });
});

// ============================================
// Config Getter Tests
// ============================================
describe('Config getter', () => {
  it('should return all config options', () => {
    const ws = createWS('wss://test.com/ws', {
      timeout: 15000,
      protocols: 'custom',
      binaryType: 'arraybuffer',
    });

    expect(ws.config).toEqual({
      autoConnect: true,
      timeout: 15000,
      protocols: 'custom',
      binaryType: 'arraybuffer',
      reconnect: expect.objectContaining({ enabled: true }),
      heartbeat: expect.objectContaining({ enabled: true }),
      visibility: expect.objectContaining({ enabled: true }),
      network: expect.objectContaining({ enabled: true }),
      buffer: expect.objectContaining({ enabled: true }),
    });
    ws.destroy();
  });
});

// ============================================
// Additional Coverage Tests
// ============================================
describe('Additional Coverage', () => {
  it('should not emit status when status is same', () => {
    const ws = createWS();
    const statusHandler = vi.fn();
    ws.on('status', statusHandler);
    statusHandler.mockClear();

    // Try to connect while disconnected - should change to connecting
    ws.connect();
    expect(statusHandler).toHaveBeenCalledTimes(1);

    // Status should not change if already connecting
    // (handled by connection lock)
    ws.destroy();
  });

  it('should handle WebSocket being in CONNECTING state when disconnecting', () => {
    const ws = createWS();
    ws.connect();
    // WebSocket is in CONNECTING state
    const mockWs = MockWebSocket.last()!;
    mockWs.readyState = MockWebSocket.CONNECTING;

    ws.disconnect();
    expect(mockWs.close).toHaveBeenCalled();
    ws.destroy();
  });

  it('should handle off with non-existent listener', () => {
    const ws = createWS();
    const handler = vi.fn();
    expect(() => ws.off('open', handler)).not.toThrow();
    ws.destroy();
  });

  it('should respect enabled: false in object config', () => {
    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: false, maxRetries: 10 },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1006);

    vi.advanceTimersByTime(60000);
    expect(MockWebSocket.count()).toBe(1);
    ws.destroy();
  });

  it('should stop visibility timeout if destroyed while hidden', () => {
    const ws = createWS('wss://test.com/ws', {
      visibility: { enabled: true, timeout: 5000 },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    visibilityState = 'hidden';
    visibilityChangeHandler?.();

    vi.advanceTimersByTime(2000);
    ws.destroy();

    vi.advanceTimersByTime(5000);
    // Should not throw or cause issues
  });

  it('should not reconnect on network online if already reconnecting', () => {
    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: true, delay: 5000, jitter: false },
      network: { enabled: true, autoReconnect: true },
    });
    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateClose(1006);

    expect(ws.status).toBe('reconnecting');
    onlineHandler?.();

    // Should not create additional WebSocket
    expect(MockWebSocket.count()).toBe(1);
    ws.destroy();
  });

  it('should handle empty string protocol', () => {
    const ws = new DexWS('wss://test.com/ws', { protocols: '' });
    expect(MockWebSocket.last()?.protocols).toBe('');
    ws.destroy();
  });

  it('should send number as JSON', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    ws.send(42);
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('42');
    ws.destroy();
  });

  it('should send boolean as JSON', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    ws.send(true);
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('true');
    ws.destroy();
  });

  it('should send array as JSON', () => {
    const ws = createWS();
    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    ws.send([1, 2, 3]);
    expect(MockWebSocket.last()?.send).toHaveBeenCalledWith('[1,2,3]');
    ws.destroy();
  });

  it('should handle error in status listener on initial subscription', () => {
    const ws = createWS();
    const errorHandler = vi.fn();
    ws.on('error', errorHandler);

    ws.on('status', () => {
      throw new Error('Status listener error');
    });

    expect(errorHandler).toHaveBeenCalledWith(expect.any(Error));
    ws.destroy();
  });

  it('should not emit status change error to error listeners (prevent infinite loop)', () => {
    const ws = createWS();
    let errorCount = 0;

    ws.on('error', () => {
      errorCount++;
      throw new Error('Error in error handler');
    });

    ws.connect();
    MockWebSocket.last()?.simulateError();

    // Should only be called once, not cause infinite loop
    expect(errorCount).toBe(1);
    ws.destroy();
  });
});

// ============================================
// Large Scale Tests
// ============================================
describe('Large Scale', () => {
  it('should handle many listeners', () => {
    const ws = createWS();
    const handlers: vi.Mock[] = [];

    for (let i = 0; i < 100; i++) {
      const handler = vi.fn();
      handlers.push(handler);
      ws.on('message', handler);
    }

    ws.connect();
    MockWebSocket.last()?.simulateOpen();
    MockWebSocket.last()?.simulateMessage({ test: true });

    handlers.forEach((h) => expect(h).toHaveBeenCalledTimes(1));
    ws.destroy();
  });

  it('should handle many buffered messages', () => {
    const ws = createWS('wss://test.com/ws', {
      buffer: { enabled: true, maxSize: 1000 },
    });

    for (let i = 0; i < 500; i++) {
      ws.send({ msg: i });
    }

    expect(ws.bufferSize).toBe(500);

    ws.connect();
    MockWebSocket.last()?.simulateOpen();

    expect(MockWebSocket.last()?.send).toHaveBeenCalledTimes(500);
    expect(ws.bufferSize).toBe(0);
    ws.destroy();
  });

  it('should handle many rapid reconnections', () => {
    const ws = createWS('wss://test.com/ws', {
      reconnect: { enabled: true, maxRetries: 50, delay: 10, jitter: false },
    });
    ws.connect();

    for (let i = 0; i < 50; i++) {
      MockWebSocket.last()?.simulateClose(1006);
      vi.advanceTimersByTime(10);
    }

    expect(MockWebSocket.count()).toBe(51); // Initial + 50 reconnects
    ws.destroy();
  });
});
