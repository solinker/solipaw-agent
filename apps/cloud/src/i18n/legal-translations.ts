import { formatMessage, type Locale } from './locale'

export const legalLinkTranslations = {
  法律信息: 'Legal information',
  隐私政策: 'Privacy Policy',
  用户服务协议: 'Terms of Service',
  退款政策: 'Refund Policy',
  付款即表示你同意: 'By paying, you agree to the',
  已阅读并同意: 'I have read and agree to the',
  请先阅读并同意: 'Please review and agree to the',
  服务协议与隐私政策: 'Terms and Privacy Policy',
  '，同意后将自动勾选并继续登录。':
    '. Selecting agree will check the box and continue signing in.',
  '，同意后将自动勾选并继续注册。':
    '. Selecting agree will check the box and continue creating your account.',
  暂不同意: 'Decline',
  同意并登录: 'Agree and sign in',
  同意并注册: 'Agree and create account',
  和: 'and',
}

// Document text carries both languages in `(legal)/_lib`; these are the page frame's labels.
const translations: Record<string, string> = {
  ...legalLinkTranslations,
  返回首页: 'Back to home',
  服务提供者: 'Service operator',
  运营地区: 'Operator location',
  联系邮箱: 'Contact email',
  待确认: 'To be confirmed',
  生效日期: 'Effective date',
  草案: 'Draft',
  '本页为待确认草案。运营主体、联系信息和生效日期确认后才会正式发布。':
    'This is a draft awaiting approval. It will be published after the operator details, contact information and effective date are confirmed.',
}

export function legalText(locale: Locale) {
  return (message: string, values?: Record<string, string | number>) =>
    formatMessage(locale === 'en-US' ? (translations[message] ?? message) : message, values)
}
