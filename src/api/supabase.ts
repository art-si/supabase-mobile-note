import { UserFacingError } from '@/vendor/mobile-pro/user-facing-error'
import { ApiRequestError, createSupabaseRest } from '@/vendor/mobile-pro/supabase-rest'
export {
  ApiRequestError, getUserFacingErrorMessage, buildQuery, restPath, keysToCamel, keysToSnake, toCamelKey, toSnakeKey
} from '@/vendor/mobile-pro/supabase-rest'
import type { Session } from './types'

export const SUPABASE_URL =
  // #ifdef MP-WEIXIN
  import.meta.env.VITE_SUPABASE_MP_URL ||
  // #endif
  import.meta.env.VITE_SUPABASE_URL
const configuredKey = import.meta.env.VITE_SUPABASE_KEY
export const SUPABASE_KEY = configuredKey === 'your-publishable-or-anon-key' ? '' : configuredKey

const client = createSupabaseRest<Session>(SUPABASE_URL, SUPABASE_KEY, 30_000)
export const { request, rpc, refreshToken, signOut, getStoragePublicUrl, removeStorageObjects } = client

export const uploadFileToStorage = client.overwriteStorageFile

// 共用账号状态与密码校验，云端授权由 get_note_cloud_access 单独检查。
export async function accountPasswordLogin(account: string, password: string): Promise<Session> {
  const identifier = account.trim()
  let session: Session | undefined
  try {
    if (identifier.includes('@')) {
      const email = identifier.toLowerCase()
      const status = await request<{ allowed?: boolean }>('/functions/v1/check_user_status', {
        method: 'POST', body: { email }
      })
      if (status?.allowed !== true) throw new UserFacingError('当前账号暂时无法登录，请联系管理员')
      session = await request<Session>('/auth/v1/token?grant_type=password', {
        method: 'POST', body: { email, password }
      })
    } else {
      const result = await request<{ session?: Session }>('/functions/v1/login-with-phone', {
        method: 'POST', body: { phone: identifier, password }
      })
      session = result?.session
    }
  } catch (error) {
    if (error instanceof ApiRequestError) {
      const messages: Record<string, string> = {
        invalid_credentials: '账号或密码错误',
        AMBIGUOUS_ACCOUNT: '手机号对应多个账号，请使用邮箱登录',
        user_banned: '账号已停用，请联系管理员',
        user_deactivated: '账号已注销，请联系管理员',
        email_not_confirmed: '请先验证邮箱后再登录',
        captcha_failed: '账号验证未通过，请联系管理员',
        user_not_provisioned: '当前账号暂时无法登录，请联系管理员',
        tenant_disabled: '所属租户已停用，请联系管理员',
        tenant_expired: '所属租户已到期，请联系管理员',
        tenant_not_started: '所属租户尚未启用，请联系管理员'
      }
      const message = error.code && Object.prototype.hasOwnProperty.call(messages, error.code) && messages[error.code]
      if (message) throw new UserFacingError(message)
      if (error.code && !['over_request_rate_limit', 'SERVICE_NOT_CONFIGURED'].includes(error.code)) {
        throw new UserFacingError('登录服务暂时不可用，请稍后重试')
      }
    }
    throw error
  }
  if (!session?.access_token || !session.refresh_token || !session.user?.id) {
    throw new UserFacingError('登录服务未返回有效会话，请重试')
  }
  return session
}
