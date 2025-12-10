import type {
  ConnectionState,
  EventType,
  Logger,
  DexWSOptions,
  Metrics,
  OpenEventData,
  CloseEventData,
  StatusEventData,
  EventCallback,
  EventListeners,
  ReconnectOptions,
  HeartbeatOptions,
  VisibilityOptions,
  NetworkOptions,
  BufferOptions,
} from './types';

import {
  DEFAULT_RECONNECT,
  DEFAULT_HEARTBEAT,
  DEFAULT_VISIBILITY,
  DEFAULT_NETWORK,
  DEFAULT_BUFFER,
  DEFAULT_TIMEOUT,
  NO_RECONNECT_CODES,
} from './constants';

import { createLogger, resolveOption } from './utils';

/**
 * Production-ready WebSocket client for DEX connections
 */
export class DexWS {
  private readonly _url: string | (() => string);
  private readonly _protocols?: string | string[];
  private readonly _logger: Logger;
  private readonly _binaryType: BinaryType;
  private readonly _timeout: number;
  private readonly _reconnectConfig: Required<ReconnectOptions>;
  private readonly _heartbeatConfig: Required<HeartbeatOptions>;
  private readonly _visibilityConfig: Required<VisibilityOptions>;
  private readonly _networkConfig: Required<NetworkOptions>;
  private readonly _bufferConfig: Required<BufferOptions>;

  private _ws: WebSocket | null = null;
  private _status: ConnectionState = 'disconnected';
  private _destroyed = false;
  private _connectionLock = false;
  private _reconnectAttempts = 0;
  private _isReconnect = false;
  private _wasConnectedBefore = false;
  private _disconnectedByVisibility = false;

  private _reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private _connectionTimer: ReturnType<typeof setTimeout> | null = null;
  private _heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private _pongTimer: ReturnType<typeof setTimeout> | null = null;
  private _visibilityTimer: ReturnType<typeof setTimeout> | null = null;

  private _buffer: unknown[] = [];
  private _metrics: Metrics = {
    connectionAttempts: 0,
    messagesSent: 0,
    messagesReceived: 0,
    lastConnectedAt: null,
    lastDisconnectedAt: null,
    uptime: 0,
  };

  private _listeners: EventListeners = {
    open: new Set(),
    close: new Set(),
    message: new Set(),
    error: new Set(),
    status: new Set(),
  };

  private readonly _boundHandleVisibilityChange: () => void;
  private readonly _boundHandleOnline: () => void;

  constructor(url: string | (() => string), options: DexWSOptions = {}) {
    // Validate URL
    const resolvedUrl = typeof url === 'function' ? url() : url;
    if (!resolvedUrl.startsWith('ws://') && !resolvedUrl.startsWith('wss://')) {
      throw new Error('URL must start with ws:// or wss://');
    }

    this._url = url;
    this._protocols = options.protocols;
    this._binaryType = options.binaryType ?? 'blob';
    this._timeout = options.timeout ?? DEFAULT_TIMEOUT;

    // Setup logger
    if (typeof options.logger === 'object' && options.logger !== null) {
      this._logger = options.logger;
    } else {
      this._logger = createLogger(options.logger ?? 'none');
    }

    // Resolve all options
    this._reconnectConfig = resolveOption(options.reconnect, DEFAULT_RECONNECT);
    this._heartbeatConfig = resolveOption(options.heartbeat, DEFAULT_HEARTBEAT);
    this._visibilityConfig = resolveOption(options.visibility, DEFAULT_VISIBILITY);
    this._networkConfig = resolveOption(options.network, DEFAULT_NETWORK);
    this._bufferConfig = resolveOption(options.buffer, DEFAULT_BUFFER);

    // Bind event handlers
    this._boundHandleVisibilityChange = this._handleVisibilityChange.bind(this);
    this._boundHandleOnline = this._handleOnline.bind(this);

    // Setup visibility listener
    if (this._visibilityConfig.enabled && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._boundHandleVisibilityChange);
    }

    // Setup network listener
    if (this._networkConfig.enabled && typeof window !== 'undefined') {
      window.addEventListener('online', this._boundHandleOnline);
    }

    // Auto-connect if enabled (default: true)
    if (options.autoConnect !== false) {
      this.connect();
    }
  }

  // ============================================
  // Public Getters
  // ============================================

  /** Current connection state */
  get status(): ConnectionState {
    return this._status;
  }

  /** Whether currently connected */
  get connected(): boolean {
    return this._status === 'connected';
  }

  /** The WebSocket endpoint URL */
  get endpoint(): string {
    return typeof this._url === 'function' ? this._url() : this._url;
  }

  /** Current configuration */
  get config(): DexWSOptions {
    return {
      autoConnect: true,
      timeout: this._timeout,
      protocols: this._protocols,
      binaryType: this._binaryType,
      reconnect: this._reconnectConfig,
      heartbeat: this._heartbeatConfig,
      visibility: this._visibilityConfig,
      network: this._networkConfig,
      buffer: this._bufferConfig,
    };
  }

  /** Number of buffered messages */
  get bufferSize(): number {
    return this._buffer.length;
  }

  /** Connection metrics */
  get metrics(): Metrics {
    // Calculate total uptime: accumulated uptime + current session time (if connected)
    let uptime = this._metrics.uptime;
    if (this._status === 'connected' && this._metrics.lastConnectedAt) {
      uptime += Date.now() - this._metrics.lastConnectedAt;
    }

    return { ...this._metrics, uptime };
  }

  /** Whether the instance has been destroyed */
  get destroyed(): boolean {
    return this._destroyed;
  }

  // ============================================
  // Public Methods
  // ============================================

  /** Initiate connection to WebSocket server */
  connect(): this {
    if (this._destroyed) {
      this._logger.warn('Cannot connect: DexWS instance is destroyed');
      return this;
    }

    if (this._connectionLock) {
      this._logger.debug('Connection already in progress');
      return this;
    }

    if (this._status === 'connected') {
      this._logger.debug('Already connected');
      return this;
    }

    this._connectionLock = true;
    this._setStatus(this._wasConnectedBefore ? 'reconnecting' : 'connecting');
    this._metrics.connectionAttempts++;

    this._logger.info(`Connecting to ${this.endpoint}...`);

    try {
      this._ws = new WebSocket(this.endpoint, this._protocols);
      this._ws.binaryType = this._binaryType;

      // Setup connection timeout
      this._connectionTimer = setTimeout(() => {
        this._logger.warn('Connection timeout');
        this._ws?.close();
        this._connectionLock = false;
        this._handleConnectionFailure();
      }, this._timeout);

      this._ws.onopen = this._handleOpen.bind(this);
      this._ws.onclose = this._handleClose.bind(this);
      this._ws.onmessage = this._handleMessage.bind(this);
      this._ws.onerror = this._handleError.bind(this);
    } catch (error) {
      this._connectionLock = false;
      this._logger.error('Failed to create WebSocket', error);
      this._emitError(error instanceof Error ? error : new Error(String(error)));
      this._handleConnectionFailure();
    }

    return this;
  }

  /** Gracefully disconnect from WebSocket server */
  disconnect(): this {
    if (this._destroyed) {
      return this;
    }

    this._logger.info('Disconnecting...');
    this._clearAllTimers();
    this._connectionLock = false;

    if (this._ws) {
      const ws = this._ws;
      this._ws = null;

      // Remove handlers before closing to prevent reconnect
      ws.onopen = null;
      ws.onclose = null;
      ws.onmessage = null;
      ws.onerror = null;

      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000, 'Client disconnect');
      }
    }

    this._setStatus('disconnected');
    this._metrics.lastDisconnectedAt = Date.now();

    return this;
  }

  /** Permanently destroy the instance */
  destroy(): void {
    if (this._destroyed) {
      return;
    }

    this._logger.info('Destroying DexWS instance');

    // Disconnect first (while _destroyed is still false)
    this.disconnect();

    // Now mark as destroyed
    this._destroyed = true;

    // Remove global listeners
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._boundHandleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this._boundHandleOnline);
    }

    // Clear buffer and listeners
    this._buffer = [];
    this._listeners.open.clear();
    this._listeners.close.clear();
    this._listeners.message.clear();
    this._listeners.error.clear();
    this._listeners.status.clear();

    this._setStatus('terminated');
  }

  /** Send data through WebSocket */
  send(data: unknown): boolean {
    if (this._destroyed) {
      this._logger.warn('Cannot send: DexWS instance is destroyed');
      return false;
    }

    const serialized = typeof data === 'string' ? data : JSON.stringify(data);

    if (this._status === 'connected' && this._ws?.readyState === WebSocket.OPEN) {
      try {
        this._ws.send(serialized);
        this._metrics.messagesSent++;
        this._logger.debug('Message sent', data);
        return true;
      } catch (error) {
        this._logger.error('Send failed', error);
        this._emitError(error instanceof Error ? error : new Error(String(error)));
        return false;
      }
    }

    // Buffer message if enabled
    if (this._bufferConfig.enabled) {
      return this._addToBuffer(data);
    }

    this._logger.warn('Cannot send: not connected and buffering disabled');
    return false;
  }

  /** Subscribe to events */
  on<E extends EventType>(
    event: E,
    listener: E extends 'open' ? EventCallback<OpenEventData>
      : E extends 'close' ? EventCallback<CloseEventData>
      : E extends 'message' ? EventCallback<unknown>
      : E extends 'error' ? EventCallback<Error>
      : E extends 'status' ? EventCallback<StatusEventData>
      : never
  ): this {
    const listeners = this._listeners[event] as Set<EventCallback<unknown>>;
    listeners.add(listener as EventCallback<unknown>);

    // For status event, immediately emit current status
    if (event === 'status') {
      try {
        (listener as EventCallback<StatusEventData>)({
          status: this._status,
          previousStatus: this._status,
        });
      } catch (error) {
        this._emitError(error instanceof Error ? error : new Error(String(error)));
      }
    }

    return this;
  }

  /** Unsubscribe from events */
  off<E extends EventType>(
    event: E,
    listener: EventCallback<unknown>
  ): this {
    const listeners = this._listeners[event] as Set<EventCallback<unknown>>;
    listeners.delete(listener);
    return this;
  }

  /** Subscribe to a single event occurrence */
  once<E extends EventType>(
    event: E,
    listener: E extends 'open' ? EventCallback<OpenEventData>
      : E extends 'close' ? EventCallback<CloseEventData>
      : E extends 'message' ? EventCallback<unknown>
      : E extends 'error' ? EventCallback<Error>
      : E extends 'status' ? EventCallback<StatusEventData>
      : never
  ): this {
    const wrappedListener = (data: unknown) => {
      this.off(event, wrappedListener);
      (listener as EventCallback<unknown>)(data);
    };
    return this.on(event, wrappedListener as typeof listener);
  }

  /** Remove all listeners for an event or all events */
  removeAllListeners(event?: EventType): this {
    if (event) {
      this._listeners[event].clear();
    } else {
      this._listeners.open.clear();
      this._listeners.close.clear();
      this._listeners.message.clear();
      this._listeners.error.clear();
      this._listeners.status.clear();
    }
    return this;
  }

  // ============================================
  // Private Methods - Status Management
  // ============================================

  private _setStatus(newStatus: ConnectionState): void {
    if (this._status === newStatus) return;

    const previousStatus = this._status;
    this._status = newStatus;

    this._logger.debug(`Status changed: ${previousStatus} -> ${newStatus}`);

    this._emit('status', { status: newStatus, previousStatus });
  }

  private _emit<E extends EventType>(
    event: E,
    data: E extends 'open' ? OpenEventData
      : E extends 'close' ? CloseEventData
      : E extends 'message' ? unknown
      : E extends 'error' ? Error
      : E extends 'status' ? StatusEventData
      : never
  ): void {
    const listeners = this._listeners[event] as Set<EventCallback<unknown>>;
    for (const listener of listeners) {
      try {
        listener(data);
      } catch (error) {
        // Catch listener errors and emit as error event (unless we're already emitting error)
        if (event !== 'error') {
          this._emitError(error instanceof Error ? error : new Error(String(error)));
        }
        // Continue to next listener
      }
    }
  }

  private _emitError(error: Error): void {
    this._emit('error', error);
  }

  // ============================================
  // Private Methods - WebSocket Handlers
  // ============================================

  private _handleOpen(): void {
    this._clearTimer('connection');
    this._connectionLock = false;

    this._setStatus('connected');
    this._metrics.lastConnectedAt = Date.now();
    this._reconnectAttempts = 0;

    this._logger.info('Connected');

    // Start heartbeat
    this._startHeartbeat();

    // Flush buffer
    this._flushBuffer();

    // Emit open event
    this._emit('open', { isReconnect: this._isReconnect });

    // Update flags
    this._wasConnectedBefore = true;
    this._isReconnect = false;
    this._disconnectedByVisibility = false;
  }

  private _handleClose(event: CloseEvent): void {
    this._clearTimer('connection');
    this._clearTimer('heartbeat');
    this._clearTimer('pong');
    this._connectionLock = false;

    const wasConnected = this._status === 'connected';
    this._ws = null;

    // Update uptime if was connected
    if (wasConnected && this._metrics.lastConnectedAt) {
      this._metrics.uptime += Date.now() - this._metrics.lastConnectedAt;
    }
    this._metrics.lastDisconnectedAt = Date.now();

    this._logger.info(`Connection closed: ${event.code} - ${event.reason}`);

    // Emit close event
    this._emit('close', { code: event.code, reason: event.reason });

    // Decide whether to reconnect
    if (!this._destroyed && this._reconnectConfig.enabled && !NO_RECONNECT_CODES.has(event.code)) {
      this._scheduleReconnect();
    } else {
      this._setStatus('disconnected');
    }
  }

  private _handleMessage(event: MessageEvent): void {
    this._metrics.messagesReceived++;

    // Reset pong timer on any message (treat as pong)
    this._clearTimer('pong');

    let data: unknown;
    try {
      data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
    } catch {
      data = event.data;
    }

    this._logger.debug('Message received', data);
    this._emit('message', data);
  }

  private _handleError(event: Event): void {
    this._logger.error('WebSocket error', event);
    this._emitError(new Error('WebSocket error'));
  }

  private _handleConnectionFailure(): void {
    if (this._destroyed) return;

    if (this._reconnectConfig.enabled) {
      this._scheduleReconnect();
    } else {
      this._setStatus('disconnected');
    }
  }

  // ============================================
  // Private Methods - Reconnection
  // ============================================

  private _scheduleReconnect(): void {
    if (this._destroyed) return;

    if (this._reconnectAttempts >= this._reconnectConfig.maxRetries) {
      this._logger.warn('Max reconnection attempts reached');
      this._setStatus('disconnected');
      return;
    }

    this._setStatus('reconnecting');
    this._isReconnect = true;

    // Calculate delay
    let delay: number;
    if (typeof this._reconnectConfig.delay === 'function') {
      delay = this._reconnectConfig.delay(this._reconnectAttempts);
    } else {
      delay = this._reconnectConfig.delay;
    }

    // Add jitter if enabled
    if (this._reconnectConfig.jitter) {
      delay = delay + delay * 0.2 * Math.random();
    }

    this._reconnectAttempts++;
    this._logger.info(`Reconnecting in ${Math.round(delay)}ms (attempt ${this._reconnectAttempts})`);

    this._reconnectTimer = setTimeout(() => {
      if (!this._destroyed) {
        this.connect();
      }
    }, delay);
  }

  // ============================================
  // Private Methods - Heartbeat
  // ============================================

  private _startHeartbeat(): void {
    if (!this._heartbeatConfig.enabled) return;

    this._clearTimer('heartbeat');
    this._heartbeatTimer = setInterval(() => {
      if (this._status === 'connected' && this._ws?.readyState === WebSocket.OPEN) {
        const message = typeof this._heartbeatConfig.message === 'function'
          ? this._heartbeatConfig.message()
          : this._heartbeatConfig.message;

        this._logger.debug('Sending heartbeat');
        this._ws.send(message);

        // Start pong timeout
        this._pongTimer = setTimeout(() => {
          this._logger.warn('Pong timeout, closing connection');
          this._ws?.close(4000, 'Pong timeout');
        }, this._heartbeatConfig.pongTimeout);
      }
    }, this._heartbeatConfig.interval);
  }

  // ============================================
  // Private Methods - Visibility & Network
  // ============================================

  private _handleVisibilityChange(): void {
    if (this._destroyed || !this._visibilityConfig.enabled) return;

    if (typeof document === 'undefined') return;

    if (document.visibilityState === 'hidden') {
      // Start timeout to disconnect
      this._visibilityTimer = setTimeout(() => {
        if (!this._destroyed && document.visibilityState === 'hidden') {
          this._logger.info('Disconnecting due to page visibility timeout');
          this._disconnectedByVisibility = true;
          this.disconnect();
        }
      }, this._visibilityConfig.timeout);
    } else {
      // Page visible
      this._clearTimer('visibility');

      if (this._visibilityConfig.verifyOnVisible && this._disconnectedByVisibility) {
        this._logger.info('Reconnecting due to page becoming visible');
        this.connect();
      }
    }
  }

  private _handleOnline(): void {
    if (this._destroyed || !this._networkConfig.enabled) return;

    if (this._networkConfig.autoReconnect && this._status === 'disconnected') {
      this._logger.info('Network online, reconnecting');
      this.connect();
    }
  }

  // ============================================
  // Private Methods - Buffer
  // ============================================

  private _addToBuffer(data: unknown): boolean {
    if (this._buffer.length >= this._bufferConfig.maxSize) {
      switch (this._bufferConfig.overflow) {
        case 'drop-oldest':
          this._buffer.shift();
          break;
        case 'drop-newest':
          this._logger.warn('Buffer full, dropping newest message');
          return false;
        case 'error':
          const error = new Error('Buffer overflow');
          this._emitError(error);
          return false;
      }
    }

    this._buffer.push(data);
    this._logger.debug(`Message buffered (${this._buffer.length}/${this._bufferConfig.maxSize})`);
    return true;
  }

  private _flushBuffer(): void {
    if (this._buffer.length === 0) return;

    this._logger.info(`Flushing ${this._buffer.length} buffered messages`);

    const messages = [...this._buffer];
    this._buffer = [];

    for (const message of messages) {
      this.send(message);
    }
  }

  // ============================================
  // Private Methods - Timers
  // ============================================

  private _clearTimer(type: 'reconnect' | 'connection' | 'heartbeat' | 'pong' | 'visibility'): void {
    switch (type) {
      case 'reconnect':
        if (this._reconnectTimer) {
          clearTimeout(this._reconnectTimer);
          this._reconnectTimer = null;
        }
        break;
      case 'connection':
        if (this._connectionTimer) {
          clearTimeout(this._connectionTimer);
          this._connectionTimer = null;
        }
        break;
      case 'heartbeat':
        if (this._heartbeatTimer) {
          clearInterval(this._heartbeatTimer);
          this._heartbeatTimer = null;
        }
        break;
      case 'pong':
        if (this._pongTimer) {
          clearTimeout(this._pongTimer);
          this._pongTimer = null;
        }
        break;
      case 'visibility':
        if (this._visibilityTimer) {
          clearTimeout(this._visibilityTimer);
          this._visibilityTimer = null;
        }
        break;
    }
  }

  private _clearAllTimers(): void {
    this._clearTimer('reconnect');
    this._clearTimer('connection');
    this._clearTimer('heartbeat');
    this._clearTimer('pong');
    this._clearTimer('visibility');
  }
}
