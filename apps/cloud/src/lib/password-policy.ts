import { z } from 'zod'

export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_MAX_LENGTH = 128
export const PASSWORD_REQUIREMENTS =
  '使用 8 至 128 个字符，至少包含一个英文字母，可使用数字、英文符号和空格。'

// Validate the exact secret; never trim, escape or silently remove characters.
export const newPasswordSchema = z.string()
  .min(PASSWORD_MIN_LENGTH, '密码至少需要 8 个字符')
  .max(PASSWORD_MAX_LENGTH, '密码不能超过 128 个字符')
  .refine((value) => /[A-Za-z]/.test(value), '密码至少需要包含一个英文字母')
  .refine((value) => !/[^\x20-\x7E]/.test(value), '密码仅支持英文字母、数字、英文符号和空格')

export const passwordConfirmationSchema = z.string()
  .min(PASSWORD_MIN_LENGTH, '请再次输入完整密码')
  .max(PASSWORD_MAX_LENGTH, '确认密码不能超过 128 个字符')
