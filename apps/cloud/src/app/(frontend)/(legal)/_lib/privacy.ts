import { text, type LegalSource } from './legal-source'

// Keep this in line with the data ownership table in docs/architecture.md §8: what the server stores,
// what stays on the device, and which third parties receive data.
export const privacy: LegalSource = {
  title: text('隐私政策', 'Privacy Policy'),
  description: text(
    '本政策适用于巧狸网站、账号、桌面客户端。我们是下方列出的服务提供者。这里说明我们如何处理和保护个人信息，以及你如何管理数据、撤回授权和联系我们。',
    'This policy covers the SoliPaw website, accounts, desktop app. We are the operator identified below. This policy explains how we use and protect personal information and how you can manage your data, withdraw permission and contact us.'
  ),
  sections: [
    {
      id: 'account',
      title: text('账号与身份信息', 'Account and identity information'),
      paragraphs: [
        text(
          '注册或登录时，我们处理邮箱、显示名称、邮箱验证状态、账号设置和登录会话。使用邮箱密码时，服务器只保存密码散列，不保存可读的密码。邮箱验证和找回密码使用一次性链接，过期后失效。',
          'When you register or sign in, we process your email address, display name, email verification status, account settings and sign-in sessions. For email and password accounts, the server stores only a password hash, never a readable password. Email verification and password recovery use one-time links that expire.'
        ),
      ],
    },
    {
      id: 'google',
      title: text('使用 Google 登录', 'Sign in with Google'),
      paragraphs: [
        text(
          'Google 登录仅请求 openid、email 和 profile，用于验证身份、创建账号或在验证原账号后绑定身份。我们处理 Google 的唯一账号标识、邮箱、邮箱验证结果、可用的姓名，以及用于身份验证的组织域信息；已绑定身份和绑定时间与账号一起保存。',
          'Google sign-in requests only openid, email and profile to verify identity, create an account or link an identity after verification of an existing account. We process the unique Google account identifier, email address, email verification result, available name and organization domain information used for identity verification. The linked identity and link date are stored with your account.'
        ),
        text(
          'Google 授权页可能列出头像信息，但我们不保存 Google 头像。我们不取得 Google 密码，不请求 Gmail、Drive、日历或通讯录权限，不请求离线访问，也不保存 Google refresh token。授权码和身份令牌仅用于完成验证。',
          'The Google consent screen may list a profile photo, but we do not store it. We do not obtain your Google password, request Gmail, Drive, Calendar or Contacts permissions, request offline access, or store Google refresh tokens. Authorization codes and identity tokens are used only to complete verification.'
        ),
        text(
          'Google 登录数据只用于账号身份、会话和安全，不出售，不用于广告画像，也不用于训练通用 AI 模型。我们遵守 Google API Services User Data Policy，包括适用的 Limited Use 要求。',
          'Google sign-in data is used only for account identity, sessions and security. It is not sold, used for advertising profiles or used to train general-purpose AI models. Our handling of Google data complies with the Google API Services User Data Policy, including applicable Limited Use requirements.'
        ),
      ],
      links: [
        {
          label: text('Google 隐私政策', 'Google Privacy Policy'),
          href: 'https://policies.google.com/privacy',
        },
        {
          label: text(
            'Google API Services User Data Policy',
            'Google API Services User Data Policy'
          ),
          href: 'https://developers.google.com/terms/api-services-user-data-policy',
        },
        {
          label: text('撤销 Google 授权', 'Revoke Google access'),
          href: 'https://myaccount.google.com/connections',
        },
      ],
    },
    {
      id: 'cloud-content',
      title: text('保存在服务器上的内容', 'Content stored on our servers'),
      paragraphs: [
        text(
          '为了让你在多台设备上使用浏览器配置，以下内容随账号保存在服务器。',
          'The following data is stored with your account so you can access browser profiles across devices.'
        ),
      ],
      items: [
        text(
          '配置管理中的指纹参数、代理地址、最近查到的出口 IP 和你导入配置的 Cookie。代理密码加密保存。对启用数据同步的配置，客户端还会把勾选的 Cookie、网站本地存储、书签、标签页及会话存储、历史记录、显示偏好或扩展数据加密后上传，以便跨设备恢复。这些内容可能包含登录状态。请在配置中查看并管理同步选项。',
          'Browser profile settings, proxy addresses, the last detected outbound IP address and cookies you import into profiles. Proxy passwords are stored encrypted. For profiles with data sync enabled, the app encrypts and uploads selected cookies, local storage, bookmarks, tabs and session storage, history, display preferences or extension data for restoration on other devices. These may include sign-in state. Review and manage sync options in the profile.'
        ),
        text(
          '扩展库中的扩展包和已登记的设备信息。',
          'Extension packages in your library and information about registered devices.'
        ),
      ],
    },
    {
      id: 'local',
      title: text('设备上的数据', 'Data on your device'),
      paragraphs: [
        text(
          '客户端在本机处理以下数据。同步传输见本政策相关章节。',
          'The app processes the following data locally. See the relevant section for data transferred through sync.'
        ),
      ],
      items: [
        text(
          '浏览器资料目录、网站登录状态和缓存。',
          'Browser profile directories, website sign-ins and caches.'
        ),
        text('本机日志。', 'Local logs.'),
      ],
    },
    {
      id: 'destinations',
      title: text('你指定的外部去向', 'Destinations you configure'),
      paragraphs: [
        text(
          '你在浏览器中访问的网站会按其自身政策处理访问记录和你提交的内容。',
          'Websites you visit in the browser handle your visits and submitted content under their own policies.'
        ),
      ],
    },
    {
      id: 'security-records',
      title: text('Cookie、设备与安全记录', 'Cookies, devices and security records'),
      paragraphs: [
        text(
          '我们使用必要的会话 Cookie、一次性验证凭证和设备会话维持登录、防止请求伪造和管理设备访问；语言与外观偏好保存在 Cookie 或本机存储中。我们目前不使用第三方广告或行为分析追踪。',
          'We use necessary session cookies, one-time verification credentials and device sessions to keep you signed in, prevent forged requests and manage device access. Language and appearance preferences are stored in cookies or local storage. We do not currently use third-party advertising or behavioral analytics trackers.'
        ),
        text(
          '桌面客户端登记设备标识、操作系统和客户端版本，用于设备登录、版本兼容和分批更新。服务器可能记录 IP 地址、请求时间、浏览器或设备信息和错误，用于安全和排障；注册和找回密码的限流使用由 IP 派生、无法还原的键。',
          'The desktop app registers a device identifier, operating system and app version for device sign-in, version compatibility and staged updates. Servers may log IP addresses, request times, browser or device information and errors for security and troubleshooting. Rate limits for registration and password recovery use keys derived from IP addresses that cannot be reversed.'
        ),
      ],
    },
    {
      id: 'providers',
      title: text('受托方与信息共享', 'Service providers and sharing'),
      paragraphs: [
        text(
          'GitHub Pages 托管官网，GitHub Releases 提供安装包、更新和内核下载。访问官网或下载文件时，你的设备会直接连接 GitHub。我们使用服务器、数据库和私有对象存储提供账号和云同步服务。根据你使用的功能，Google 提供身份验证，Resend 投递邮件，阿里云验证码提供人机验证。',
          'GitHub Pages hosts the website. GitHub Releases serves installers, updates and browser kernels. Your device connects directly to GitHub when you visit the website or download files. We use servers, databases and private object storage for accounts and cloud sync. Depending on the features you use, Google verifies identity, Resend delivers email and Alibaba Cloud CAPTCHA performs bot checks.'
        ),
        text(
          '邮件服务商接收收件地址和邮件内容。阿里云验证码处理验证所需的设备、浏览器、网络和交互信息。除本政策说明的情形、你的指示或法律要求外，我们不向第三方提供个人信息。处理目的变更时，我们会另行告知并在需要时取得同意。',
          'The email provider receives recipient addresses and message content. Alibaba Cloud CAPTCHA processes device, browser, network and interaction information for verification. We only share personal information as described here, on your instructions or as required by law. We will notify you of a change of purpose and seek consent where required.'
        ),
      ],
      links: [
        {
          label: text('Resend 隐私政策', 'Resend Privacy Policy'),
          href: 'https://resend.com/legal/privacy-policy',
        },
      ],
    },
    {
      id: 'retention',
      title: text('保存期限', 'Retention'),
      paragraphs: [],
      items: [
        text(
          '账号资料和浏览器配置保存到你删除它们或注销账号为止。',
          'Account information and browser profiles are kept until you delete them or close your account.'
        ),
        text(
          '旧版本产生的订单、钱包流水和用量记录：为对账、纳税和处理争议，按法律要求的期限保存，交易记录自交易完成起不少于三年。',
          'Orders, wallet entries and usage records from prior versions: kept for reconciliation, tax and dispute handling for the period required by law; transaction records for at least three years after the transaction.'
        ),
        text(
          '安全日志：按安全需要保存有限期限后删除。',
          'Security logs: kept for a limited period as needed for security, then deleted.'
        ),
      ],
      after: [
        text(
          '删除后，备份中的副本会在备份轮替周期内清除。法律要求保留的信息，我们只在保留期内存储，不再用于其他目的。',
          'After deletion, copies in backups are removed as backups rotate. Information that the law requires us to keep is stored only for that period and not used for other purposes.'
        ),
      ],
    },
    {
      id: 'security',
      title: text('安全措施', 'Security'),
      paragraphs: [
        text(
          '我们采用传输加密、密码散列、按账号的访问校验、会话控制、凭据加密和私有存储等措施保护信息。本机数据的安全也取决于你的设备和操作系统设置。任何系统都无法保证绝对安全；发生个人信息安全事件时，我们会按法律要求通知你并采取补救措施。',
          'We protect information with encryption in transit, password hashing, per-account access checks, session controls, encrypted credentials and private storage. The security of local data also depends on your device and operating system settings. No system can guarantee absolute security; if a personal information security incident occurs, we will notify you and take remedial measures as required by law.'
        ),
      ],
    },
    {
      id: 'rights',
      title: text('你的权利', 'Your rights'),
      paragraphs: [
        text(
          '你可以在账号设置和各内容页面查看、修改或删除信息。请通过本页联系邮箱申请查阅、复制、更正或删除个人信息，撤回同意，要求解释处理规则或注销账号。请说明所用功能、相关账号和请求范围，不要发送密码、验证码或完整浏览器资料。我们会核验身份，并在核验后 15 个工作日内答复。若受法律、他人权益或安全要求限制，我们会说明原因。',
          'You can view, edit or delete information in account settings and on the relevant content pages. Email the address above to request access, a copy, correction or deletion, withdraw consent, ask about our processing or close your account. Identify the feature, account and scope of your request. Do not send passwords, verification codes or full browser profiles. We will verify your identity and reply within 15 business days of verification. We will explain any restrictions required by law, the rights of others or security.'
        ),
        text(
          '你可以在 Google 账号的第三方连接设置中撤销巧狸授权。撤销授权不会注销巧狸账号，也不会删除已有会话或本机资料。只用 Google 登录的用户请先设置密码。注销账号后，除依法需要保留的记录外，我们会删除账号关联的云端内容。',
          'You can revoke SoliPaw access in your Google Account’s third-party connection settings. This leaves your SoliPaw account, existing sessions and local data in place. Set a password first if you only sign in with Google. After account closure, we delete associated cloud content except records we must retain by law.'
        ),
      ],
    },
    {
      id: 'minors-transfers',
      title: text('未成年人与跨境处理', 'Minors and international processing'),
      paragraphs: [
        text(
          '本服务面向成年人和组织用户。不满 14 周岁的儿童不得注册或使用；14 至 18 周岁的未成年人应在监护人同意和指导下使用。我们发现在未取得监护人同意的情况下处理了儿童个人信息时，会尽快删除。',
          'The service is intended for adults and organizations. Children under 14 must not register or use it; minors aged 14 to 18 should use it only with a guardian’s consent and guidance. If we learn that we have processed a child’s personal information without guardian consent, we will delete it promptly.'
        ),
        text(
          '服务基础设施和第三方服务商（特别是部分模型服务商）可能在你所在国家或地区以外处理信息。我们按适用法律处理跨境传输，并在需要时另行告知、采取保护措施或取得你的单独同意。',
          'Service infrastructure and third-party providers, in particular some model providers, may process information outside your country or region. We handle international transfers under applicable law, and give separate notice, apply safeguards or obtain your separate consent where required.'
        ),
      ],
    },
    {
      id: 'updates-contact',
      title: text('政策更新与联系我们', 'Updates and contact'),
      paragraphs: [
        text(
          '政策更新会在本页公布新的生效日期。对处理目的、方式或你的权利有重大影响的变更，我们会在生效前以站内消息、邮件或其他适当方式告知，并在需要时重新取得同意。',
          'Updates are published on this page with a new effective date. For material changes to processing purposes, methods or your rights, we will notify you before they take effect by in-app message, email or other appropriate means, and obtain renewed consent where required.'
        ),
        text(
          '对本政策或个人信息处理有疑问、意见或投诉，请通过本页的联系邮箱联系我们。如果对我们的答复不满意，你可以向所在地的个人信息保护主管部门投诉。',
          'For questions, comments or complaints about this policy or our handling of personal information, contact us at the email address on this page. If you are not satisfied with our reply, you may complain to the personal information protection authority where you live.'
        ),
      ],
    },
  ],
}
