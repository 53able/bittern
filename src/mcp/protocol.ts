// JSON-RPC 2.0 over stdio for MCP, answering both eras:
// legacy (2025-11-25 and earlier: initialize handshake) and modern (2026-07-28: per-request _meta).
// See specs/019-mcp-read/plan.md "T1 の確認結果" for the rules this follows.

export const modernVersions = ['2026-07-28'] as const
export const legacyVersions = ['2025-11-25', '2025-06-18'] as const
const versionKey = 'io.modelcontextprotocol/protocolVersion'
const capabilitiesKey = 'io.modelcontextprotocol/clientCapabilities'

export const errors = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  unsupportedVersion: -32022,
} as const

type Id = string | number
export interface Message { jsonrpc?: unknown, id?: unknown, method?: unknown, params?: unknown }
export interface Response {
  jsonrpc: '2.0'
  id: Id | null
  result?: Record<string, unknown>
  error?: { code: number, message: string, data?: unknown }
}

export interface ToolResult {
  content: { type: 'text', text: string }[]
  structuredContent?: unknown
  isError?: boolean
}

export interface Server {
  name: string
  version: string
  instructions: string
  tools: readonly Record<string, unknown>[]
  call(name: string, args: unknown): ToolResult | undefined
}

export class ProtocolError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) { super(message) }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// One instance per stdio process: one client talks to it.
export function createSession(server: Server) {
  let legacy: string | undefined

  function legacyInitialize(params: Record<string, unknown>) {
    const requested = params.protocolVersion
    const version = legacyVersions.find(v => v === requested) ?? legacyVersions[0]
    legacy = version
    return {
      protocolVersion: version,
      capabilities: { tools: {} },
      serverInfo: { name: server.name, version: server.version },
      instructions: server.instructions,
    }
  }

  function tools(method: string, params: Record<string, unknown>) {
    if (method === 'tools/list') return { tools: server.tools }
    if (method === 'tools/call') {
      if (typeof params.name !== 'string') throw new ProtocolError(errors.invalidParams, 'Tool name is required')
      const result = server.call(params.name, params.arguments ?? {})
      if (!result) throw new ProtocolError(errors.invalidParams, 'Unknown tool: ' + params.name)
      return result
    }
    return undefined
  }

  function dispatch(method: string, params: Record<string, unknown>): Record<string, unknown> {
    const meta = isObject(params._meta) ? params._meta : undefined
    if (meta && versionKey in meta) {
      const requested = meta[versionKey]
      if (!modernVersions.some(v => v === requested)) {
        throw new ProtocolError(errors.unsupportedVersion, 'Unsupported protocol version',
          { supported: [...modernVersions], requested })
      }
      // A modern request missing a required _meta field is malformed (2026-07-28 basic).
      if (!isObject(meta[capabilitiesKey])) throw new ProtocolError(errors.invalidParams, 'Missing ' + capabilitiesKey)
      if (method === 'server/discover') {
        return {
          resultType: 'complete',
          supportedVersions: [...modernVersions],
          capabilities: { tools: {} },
          _meta: { 'io.modelcontextprotocol/serverInfo': { name: server.name, version: server.version } },
          instructions: server.instructions,
        }
      }
      const result = tools(method, params)
      if (!result) throw new ProtocolError(errors.methodNotFound, 'Method not found: ' + method)
      return { resultType: 'complete', ...result }
    }
    if (method === 'initialize') return legacyInitialize(params)
    if (method === 'server/discover') {
      // A modern request must say which version it speaks.
      throw new ProtocolError(errors.invalidParams, 'Missing ' + versionKey)
    }
    if (method === 'ping') return {} // legacy lifecycle allows ping before initialization
    if (!legacy) throw new ProtocolError(errors.invalidRequest, 'Send initialize, or include ' + versionKey + ' in _meta')
    const result = tools(method, params)
    if (!result) throw new ProtocolError(errors.methodNotFound, 'Method not found: ' + method)
    return { ...result }
  }

  // Returns the line to write, or undefined for notifications.
  function handle(line: string): Response | undefined {
    let message: unknown
    try { message = JSON.parse(line) }
    catch { return { jsonrpc: '2.0', id: null, error: { code: errors.parse, message: 'Parse error' } } }
    if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      const id = isObject(message) && (typeof message.id === 'string' || typeof message.id === 'number') ? message.id : null
      return { jsonrpc: '2.0', id, error: { code: errors.invalidRequest, message: 'Invalid request' } }
    }
    // MCP forbids null ids, so only an absent id marks a notification (e.g. notifications/initialized).
    if (message.id === null) return { jsonrpc: '2.0', id: null, error: { code: errors.invalidRequest, message: 'Request id must not be null' } }
    const hasId = typeof message.id === 'string' || typeof message.id === 'number'
    if (!hasId) return undefined
    const id = message.id as Id
    const params = isObject(message.params) ? message.params : {}
    try {
      return { jsonrpc: '2.0', id, result: dispatch(message.method, params) }
    } catch (error) {
      if (error instanceof ProtocolError) {
        return { jsonrpc: '2.0', id, error: { code: error.code, message: error.message,
          ...(error.data === undefined ? {} : { data: error.data }) } }
      }
      return { jsonrpc: '2.0', id, error: { code: errors.internal, message: 'Internal error' } }
    }
  }

  return { handle }
}
