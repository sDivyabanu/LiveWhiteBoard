import { create } from 'zustand'
import { api } from '../lib/api'
import type { User } from '../lib/types'

interface SessionState {
  user: User | null
  /** True until the first /me request completes. */
  loading: boolean
  refresh: () => Promise<void>
  login: (email: string, password: string) => Promise<User>
  register: (email: string, password: string, displayName: string) => Promise<User>
  logout: () => Promise<void>
}

/** The current login session. Guests simply have user === null. */
export const useSession = create<SessionState>((set) => ({
  user: null,
  loading: true,
  refresh: async () => {
    try {
      const { user } = await api.me()
      set({ user, loading: false })
    } catch {
      set({ user: null, loading: false })
    }
  },
  login: async (email, password) => {
    const { user } = await api.login(email, password)
    set({ user })
    return user
  },
  register: async (email, password, displayName) => {
    const { user } = await api.register(email, password, displayName)
    set({ user })
    return user
  },
  logout: async () => {
    await api.logout()
    set({ user: null })
  },
}))
