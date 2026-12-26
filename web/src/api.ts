import { trackOrder } from './track'

/* Shared API helpers. The base URL is resolved once here (VITE_API_URL, else localhost:8787 in dev, else same origin). */

export const API_ORIGIN: string =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ?? (import.meta.env.DEV ? 'http://localhost:8787' : '')

export class ApiError extends Error {
  status: number
  code: string
  /* Field-level messages the API names for a 400 validation_failed answer: { field: message }. */
  fields: Record<string, string> | null
  constructor(status: number, code: string, message: string, fields: Record<string, string> | null = null) {
    super(message)
    this.status = status
    this.code = code
    this.fields = fields
  }
}

/* Local preview of both audiences, development builds only. `?as=vn` or `?as=intl` is read once, kept for the tab, and sent as
   X-Dev-Region (the Pages Function) and X-Region (a backend run directly with NODE_ENV=development). The whole block is removed from production builds. */
function devRegionHeaders(): Record<string, string> {
  if (import.meta.env.DEV) {
    try {
      const asked = new URLSearchParams(location.search).get('as')
      if (asked === 'vn' || asked === 'intl') sessionStorage.setItem('ilead27.devRegion', asked)
      const r = sessionStorage.getItem('ilead27.devRegion')
      if (r === 'vn' || r === 'intl') return { 'X-Dev-Region': r, 'X-Region': r }
    } catch {
      /* storage blocked: no override */
    }
  }
  return {}
}

/* Audience links, all builds: the page address carries a secret key, `?as=<key>`, one for Vietnam delegates and one for international
   delegates. The page does not know which is which: it keeps the key for the tab (so moving between pages does not lose it) and sends it
   as X-Audience. Only the Pages Function can tell what the key means, and it then uses that audience instead of the visitor's country,
   so an international delegate who is in Vietnam gets the international form. Without a key, or with a wrong one, the country decides. */
const AUDIENCE_KEY = /^[A-Za-z0-9_-]{3,32}$/

/** The audience key of this tab, or '' : taken from `?as=` when the address has one, otherwise from what the tab kept earlier. */
export function audienceKey(): string {
  try {
    const asked = new URLSearchParams(location.search).get('as') || ''
    if (AUDIENCE_KEY.test(asked)) sessionStorage.setItem('ilead27.audience', asked)
    const r = sessionStorage.getItem('ilead27.audience')
    if (r && AUDIENCE_KEY.test(r)) return r
  } catch {
    /* storage blocked: the country decides */
  }
  return ''
}

function audienceHeaders(): Record<string, string> {
  const k = audienceKey()
  return k ? { 'X-Audience': k } : {}
}

const regionHeaders = (): Record<string, string> => ({ ...audienceHeaders(), ...devRegionHeaders() })

const NETWORK = 'Cannot reach the server. Check your connection and try again.'

function toError(status: number, data: { error?: unknown; code?: unknown; fields?: unknown } | null): ApiError {
  const code = data && typeof data.code === 'string' ? data.code : 'error'
  const msg = data && typeof data.error === 'string' && data.error.length < 300 ? data.error : `Request failed (status ${status}).`
  let fields: Record<string, string> | null = null
  if (data && data.fields && typeof data.fields === 'object') {
    fields = {}
    for (const [k, val] of Object.entries(data.fields as Record<string, unknown>)) if (typeof val === 'string') fields[k] = val
  }
  return new ApiError(status, code, msg, fields)
}

/* JSON request. Public endpoints only: no credentials are sent. */
export async function apiJson<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_ORIGIN}${path}`, {
      method,
      headers: { ...regionHeaders(), ...headers, ...(body !== undefined ? { 'Content-Type': body instanceof Blob ? body.type : 'application/json' } : {}) },
      body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
      cache: 'no-store',
    })
  } catch {
    throw new ApiError(0, 'network', NETWORK)
  }
  let data: { ok?: boolean; error?: unknown; code?: unknown; fields?: unknown } | null = null
  try {
    data = await res.json()
  } catch {
    data = null
  }
  if (res.ok && data && data.ok !== false) {
    if (method === 'POST' && path === '/api/registrations') trackOrder()
    return data as T
  }
  throw toError(res.status, data)
}

/* The server's own checks of the Personal Information step (format, and members of one group who share an e-mail or ID number), as { field: message }. Order creation repeats every one,
   so when this cannot answer (older server, rate limit, network, slow) the form simply continues and Register decides. */
export async function preCheckPersonal(body: unknown): Promise<Record<string, string>> {
  let timer = 0
  try {
    const r = await Promise.race([
      apiJson<{ fields?: Record<string, unknown> }>('POST', '/api/registrations/check', body),
      new Promise<never>((_, reject) => { timer = window.setTimeout(reject, 8000) }),
    ])
    return Object.fromEntries(Object.entries(r.fields ?? {}).filter((x): x is [string, string] => typeof x[1] === 'string'))
  } catch {
    return {}
  } finally {
    window.clearTimeout(timer)
  }
}

/* Raw file upload with progress (fetch cannot report upload progress, so XMLHttpRequest). */
export function apiUpload<T>(path: string, file: Blob, contentType: string, headers: Record<string, string>, onProgress: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${API_ORIGIN}${path}`)
    xhr.setRequestHeader('Content-Type', contentType)
    for (const [k, v] of Object.entries({ ...regionHeaders(), ...headers })) xhr.setRequestHeader(k, v)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onerror = () => reject(new ApiError(0, 'network', NETWORK))
    xhr.onload = () => {
      let data: { ok?: boolean; error?: unknown; code?: unknown; fields?: unknown } | null = null
      try {
        data = JSON.parse(xhr.responseText)
      } catch {
        data = null
      }
      if (xhr.status >= 200 && xhr.status < 300 && data && data.ok !== false) resolve(data as T)
      else reject(toError(xhr.status, data))
    }
    xhr.send(file)
  })
}
