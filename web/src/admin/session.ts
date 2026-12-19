import { API_ORIGIN } from '../api'

export const TOKEN_KEY = 'ilead_admin_token'

export const NAME_KEY = 'ilead_admin_by'

let memoryToken = ''
try {
  memoryToken = sessionStorage.getItem(TOKEN_KEY) ?? ''
} catch {
  memoryToken = ''
}

export const setToken = (t: string) => {
  memoryToken = t
  try {
    if (t) sessionStorage.setItem(TOKEN_KEY, t)
    else sessionStorage.removeItem(TOKEN_KEY)
  } catch {
    /* sessionStorage unavailable: memory only */
  }
}

export class ApiError extends Error {
  status: number
  code: string
  fields?: Record<string, string>
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

let onUnauthorized: () => void = () => {}

export async function api<T>(method: string, path: string, body?: unknown, tokenOverride?: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_ORIGIN}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${tokenOverride ?? memoryToken}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    })
  } catch {
    throw new ApiError(0, 'network', 'Cannot reach the server. Check your connection and the API address above.')
  }
  let data: { ok?: boolean; error?: unknown; code?: unknown; fields?: Record<string, string> } | null = null
  try {
    data = await res.json()
  } catch {
    data = null
  }
  if (res.ok && data && data.ok !== false) return data as T
  if (res.status === 401) {
    if (tokenOverride === undefined) onUnauthorized()
    throw new ApiError(401, 'unauthorized', 'Your session ended. Sign in again.')
  }
  if (res.status === 404 && path.startsWith('/api/admin') && !(data && typeof data.code === 'string' && data.code !== 'not_found')) {
    if (!(data && typeof data.code === 'string')) throw new ApiError(404, 'admin_disabled', 'Admin is disabled on this server.')
  }
  const code = data && typeof data.code === 'string' ? data.code : 'error'
  const msg = data && typeof data.error === 'string' && data.error.length < 300 ? data.error : `Request failed (status ${res.status}).`
  const failure = new ApiError(res.status, code, msg)
  if (data && data.fields && typeof data.fields === 'object') failure.fields = data.fields
  throw failure
}

export const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong.')

/* ---------- sign in ---------- */
export type Role = 'owner' | 'promo' | 'dele' | 'fl'

export const ROLE_LABEL: Record<Role, string> = { owner: 'Admin', promo: 'OC Promo', dele: 'OC Dele', fl: 'OC F&L' }

export const ROLE_NOTE: Record<Role, string> = {
  owner: 'Everything, including settings and accounts',
  promo: 'Dashboard and analytics; registrations and adjustments read-only',
  dele: 'Registrations, approvals, documents and the payment mail',
  fl: 'Registrations and finance: confirm payments, fines and refunds'
}

export type Me = { id?: number | null; email?: string; name: string; role: Role; roleLabel?: string; permissions?: string[]; legacyToken?: boolean }

export const can = (me: Me, perm: string) => me.role === 'owner' || !!me.permissions?.includes(perm)

/* The signed-in account, for hiding buttons its role cannot use. The server refuses them anyway (default deny); this only keeps the screen honest. */
let activeMe: Me | null = null

export const may = (perm: string) => !!activeMe && can(activeMe, perm)

export const getToken = () => memoryToken
export const notifyUnauthorized = () => onUnauthorized()
export const setOnUnauthorized = (fn: () => void) => {
  onUnauthorized = fn
}
export const setActiveMe = (me: Me | null) => {
  activeMe = me
}
