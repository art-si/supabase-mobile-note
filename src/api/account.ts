import { buildQuery, request, restPath, SUPABASE_KEY, SUPABASE_URL } from './supabase'
import type { SessionUser } from './types'

export interface AccountProfile {
  avatar: string | null
  nickName: string
}

// Only these display preferences belong to Note. Profile and permission data stay untouched.
export async function noteAppearance(userId: string, token: string, value?: { preset: string; appearance: string }) {
  const base = (SUPABASE_URL || '').replace(/\/+$/, '')
  if (!token || !userId || !SUPABASE_KEY || !/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?$/i.test(base)) {
    throw new Error('Note account unavailable')
  }
  const response = await uni.request({
    url: base + '/auth/v1/user',
    method: value ? 'PUT' : 'GET',
    header: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    data: value ? { data: { note_appearance_v1: { preset: value.preset, appearance: value.appearance } } } : undefined,
    timeout: 12000
  })
  const user = response.data as SessionUser
  if (response.statusCode !== 200 || user?.id !== userId) throw new Error('Note account changed')
  return user.user_metadata?.note_appearance_v1
}

/** Read the signed-in account only; the platform owns and edits this profile. */
export async function getAccountProfile(token: string, userId: string): Promise<AccountProfile | null> {
  const rows = await request<Array<{ avatar: string | null; nick_name: string | null; user_name: string | null }>>(
    restPath('sys_user', buildQuery({ select: 'avatar,nick_name,user_name', auth_user_id: `eq.${userId}`, deleted_at: 'is.null', limit: 1 })),
    { token }
  )
  const row = rows[0]
  return row ? { avatar: row.avatar, nickName: row.nick_name || row.user_name || '' } : null
}
