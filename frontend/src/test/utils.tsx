import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { vi } from 'vitest'

/** Renders a page inside a router at `path`, with a probe for navigation. */
export function renderAt(path: string, routes: Record<string, ReactElement>) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        {Object.entries(routes).map(([p, el]) => (
          <Route key={p} path={p} element={el} />
        ))}
        <Route path="*" element={<div data-testid="location">elsewhere</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

export interface MockRoute {
  method?: string
  path: string | RegExp
  status?: number
  body?: unknown
}

/** Replaces fetch with a router of canned API responses and records calls. */
export function mockFetch(routes: MockRoute[]) {
  const calls: { method: string; url: string; body: unknown; headers: Record<string, string> }[] = []
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ method, url, body, headers: (init?.headers ?? {}) as Record<string, string> })
    const route = routes.find(
      (r) =>
        (r.method ?? 'GET') === method &&
        (typeof r.path === 'string' ? url.endsWith(r.path) : r.path.test(url)),
    )
    if (!route)
      return new Response(JSON.stringify({ error: { code: 'not_found', message: 'nope' } }), { status: 404 })
    const status = route.status ?? 200
    return new Response(status === 204 ? null : JSON.stringify(route.body ?? {}), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', fn)
  return calls
}
