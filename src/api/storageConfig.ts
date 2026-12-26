import { UserFacingError } from '@/vendor/mobile-pro/user-facing-error'
import { ApiRequestError, request } from './supabase'

export type CloudStorageAccess = 'closed' | 'login' | 'allowed' | 'denied'

/** The server resolves the caller from the session. */
export async function fetchCloudStorageAccess(token?: string): Promise<CloudStorageAccess> {
  try {
    const access = await request<unknown>('/rest/v1/rpc/get_note_cloud_access', { token, timeoutMs: 10000 })
    if (access === 'closed' || access === 'login' || access === 'allowed' || access === 'denied') return access
  } catch (error) {
    if (!(error instanceof ApiRequestError) || error.code !== 'PGRST202') throw error
  }
  throw new UserFacingError('无法核实云端存储权限，请稍后重试')
}
