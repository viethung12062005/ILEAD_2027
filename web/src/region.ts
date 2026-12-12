import { useEffect, useState } from 'react'
import { apiJson } from './api'

/* The visitor's audience comes from the server (GET /api/registration/config answers `region` and only that audience's data).
   One cached request is shared by every component; a failed request is not cached, so the next mount retries. */

export type Region = 'vn' | 'intl'
export type RegionConfig = { region: Region } & Record<string, unknown>

let pending: Promise<RegionConfig> | null = null

export function loadRegionConfig(): Promise<RegionConfig> {
  if (!pending) {
    pending = apiJson<RegionConfig>('GET', '/api/registration/config').then((c) => {
      if (c.region !== 'vn' && c.region !== 'intl') throw new Error('unknown region')
      return c
    })
    pending.catch(() => {
      pending = null
    })
  }
  return pending
}

export type RegionState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; region: Region; config: RegionConfig }

export function useRegion(): RegionState {
  const [state, setState] = useState<RegionState>({ status: 'loading' })
  useEffect(() => {
    let live = true
    loadRegionConfig()
      .then((config) => live && setState({ status: 'ready', region: config.region, config }))
      .catch(() => live && setState({ status: 'error' }))
    return () => {
      live = false
    }
  }, [])
  return state
}
