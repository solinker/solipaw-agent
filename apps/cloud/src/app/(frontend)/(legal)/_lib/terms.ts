import { text, type LegalSource } from './legal-source'

export const terms: LegalSource = {
  title: text('用户服务协议', 'Terms of Service'),
  description: text(
    '本协议是你与本页列明的服务提供者之间，就注册、登录、下载、安装及使用 巧狸（SoliPaw）网站、账号、桌面客户端及相关服务所订立的协议。请在使用前仔细阅读全部条款，特别是涉及免责声明、责任限制、争议解决的内容。',
    'This agreement is between you and the service operator listed below and governs your registration, sign-in, download, installation and use of the SoliPaw website, accounts, desktop app and related services. Please read all terms carefully before using the service, especially the sections on disclaimers, limitation of liability, dispute resolution.'
  ),
  sections: [
    {
      id: 'scope',
      title: text('协议范围、生效与使用资格', 'Scope, acceptance and eligibility'),
      paragraphs: [
        text(
          '本协议适用于巧狸官方网站、账号与控制台、专用指纹浏览器客户端及相关服务。《隐私政策》和服务页面公示的使用指引构成本协议的一部分。',
          'These terms apply to the SoliPaw website, accounts, dashboard, fingerprint browser app and related services. The Privacy Policy and usage guidelines published in the Service form part of these terms.'
        ),
        text(
          '你通过勾选同意本协议并完成注册、登录，或实际下载、安装、访问、使用本服务的，即表示你已充分阅读、理解并同意接受本协议的全部内容；如你不同意本协议的任何条款，请勿注册、登录或使用本服务。',
          'By checking to agree and registering or signing in, or by downloading, installing, accessing or using the Service, you confirm that you have read, understood and accepted these terms. If you do not agree to any part of these terms, do not register, sign in or use the Service.'
        ),
        text(
          '你确认自身具备与使用本服务相适应的完全民事行为能力。不满 14 周岁的儿童不得注册或使用本服务；14 至 18 周岁的未成年人应在法定监护人阅读、同意本协议并在其指导下使用。如你代表公司、机构或其他组织注册或使用本服务，你承诺已取得该组织的合法授权，本协议对该组织同样具有约束力。',
          'You confirm that you have the legal capacity to enter into these terms and use the Service. Children under 14 must not register or use the Service; minors aged 14 to 18 may use it only with the consent and supervision of a legal guardian. If you register or use the Service on behalf of a company or organization, you represent that you are authorized to bind it to these terms.'
        ),
      ],
    },
    {
      id: 'service-and-license',
      title: text('服务内容与软件许可', 'The Service and software license'),
      paragraphs: [
        text(
          '巧狸是一款专用指纹浏览器。你可以配置、启动并管理独立浏览器，使用代理和扩展，并选择在设备间同步的配置数据。',
          'SoliPaw is a dedicated fingerprint browser. You can configure, launch and manage separate browser profiles, use proxies and extensions, and select profile data to sync across devices.'
        ),
        text(
          '在遵守本协议的前提下，我们授予你一项个人的、非排他的、不可转让、不可分许可且可撤销的有限软件使用许可，仅用于你本人或获授权组织合法下载、安装和运行巧狸桌面客户端。本协议项下的软件系许可使用而非出售；本协议未明示授予的一切权利均由我们保留。',
          'Subject to your compliance with these terms, we grant you a personal, non-exclusive, non-transferable, non-sublicensable, revocable limited license to download, install and run the SoliPaw desktop app solely for your lawful personal or authorized organizational use. The software is licensed, not sold, and we reserve all rights not expressly granted.'
        ),
        text(
          '部分功能依赖桌面客户端、网络连接、第三方账号或你授予的操作系统权限。为确保功能兼容与运行安全，桌面客户端支持版本检查与更新；当旧版本不再满足最低兼容或安全要求时，你需要更新客户端后方可继续使用在线服务。',
          'Certain features require the desktop app, network connectivity, third-party accounts or operating system permissions you grant. To maintain compatibility and security, the desktop app supports version checks and updates. If an older version no longer meets minimum compatibility or security requirements, you must update to continue using online services.'
        ),
      ],
    },
    {
      id: 'accounts',
      title: text('账号注册、安全与管理', 'Accounts, security and management'),
      paragraphs: [
        text(
          '你应提供真实、准确、有效的电子邮箱等注册信息并完成必要的邮箱验证与人机验证。你不得冒用他人身份信息注册，也不得以任何自动化或恶意手段批量注册账号。',
          'You must provide accurate, valid registration information, such as your email address, and complete required email and human verification checks. You may not impersonate others or bulk-register accounts by automated or abusive means.'
        ),
        text(
          'Google 登录为可选的身份验证方式。如外部身份与已有账号使用相同邮箱，系统将按安全核验规则完成绑定或验证，不会仅凭邮箱未经核验地合并账号。',
          'Google sign-in is an optional authentication method. Where an external identity shares an email address with an existing account, linking follows our security verification rules; accounts are never merged solely by unverified email match.'
        ),
        text(
          '你应妥善保护账号密码与已登录设备，不得出借、出租、出售、转让或与无关第三方共享账号。凡通过你的账号或已授权设备发出的操作，均视为你本人的行为并由你承担相应责任。如发现账号被盗用或存在异常访问，请立即修改密码并联系我们。',
          'You are responsible for safeguarding your password and signed-in devices. You may not lend, rent, sell, transfer or share your account with unauthorized third parties. Actions taken through your account or authorized devices are treated as your actions. If you discover unauthorized use or suspicious access, promptly change your password and contact us.'
        ),
      ],
    },
    {
      id: 'acceptable-use',
      title: text('合法使用与行为规范', 'Acceptable use'),
      paragraphs: [
        text(
          '你承诺仅对你有合法权利访问和操作的网站、账号、设备、文件和数据使用本服务，并严格遵守所在司法辖区的适用法律法规及目标网站的服务协议、访问规则与平台政策。你不得利用本服务直接或间接从事以下行为：',
          'You may use the Service only with websites, accounts, devices, files and data that you are lawfully entitled to access and operate, and you must comply with applicable laws as well as the terms and rules of target websites. You must not use the Service, directly or indirectly, to:'
        ),
      ],
      items: [
        text(
          '违反国家法律法规、危害国家安全、宣扬暴力恐怖或色情低俗、散布虚假信息，或诱导 AI 生成违法有害内容；',
          'violate applicable laws, endanger public or national security, distribute unlawful or harmful content, or prompt AI to generate illegal material;'
        ),
        text(
          '未经授权侵入、探测、控制或干扰他人计算机信息系统，或绕过身份认证、访问控制、人机验证（CAPTCHA）及其他技术防护措施；',
          'access, probe, control or interfere with computer systems without authorization, or bypass authentication, access controls, CAPTCHAs or other security measures;'
        ),
        text(
          '违法抓取、收集、出售、泄露或滥用他人个人信息与商业秘密，或侵犯他人的隐私权、著作权、商标权、专利权及其他合法权益；',
          'unlawfully scrape, collect, sell, disclose or misuse personal information or trade secrets, or infringe the privacy, intellectual property or other legal rights of others;'
        ),
        text(
          '实施网络欺诈、刷量、刷单、恶意抢购、批量发送垃圾信息、恶意养号、操纵商品评价或投票排名等不正当行为；',
          'commit fraud, artificially inflate traffic or orders, conduct abusive scalping, send spam, farm accounts, or manipulate reviews, votes or rankings;'
        ),
        text(
          '对目标网站或网络服务发起超出正常合理频率的并发或自动化请求，影响其稳定性或正常运行；',
          'send automated or high-frequency requests to websites or services beyond reasonable normal use in ways that degrade or disrupt their operation;'
        ),
        text(
          '传播病毒、木马或恶意代码，或攻击、破坏、干扰 巧狸 的服务器、设备准入与限流机制；',
          'distribute malware, or attack, disrupt or circumvent SoliPaw’s servers, device checks or rate limits;'
        ),
        text(
          '未经书面许可，对 巧狸 软件或云端服务进行反向工程、反编译、反汇编、破解、复制、出租、转售或二次分发（适用法律强制允许的情形除外）。',
          'reverse engineer, decompile, disassemble, crack, copy, rent, resell or redistribute SoliPaw software or cloud services without written permission, except as expressly permitted by mandatory law.'
        ),
      ],
      after: [
        text(
          '浏览器指纹、代理配置与浏览器助手功能仅用于帮助你隔离和管理合法拥有的多套浏览器环境或测试场景，我们不保证相关环境不被目标网站识别、限制或封禁。你自行接入的代理服务与外部浏览器环境，其合法合规性及产生的后果由你自行负责。',
          'Browser fingerprint, proxy and Browser Assistant features are provided solely to help you isolate and manage your own authorized browser environments or testing workflows; we do not guarantee that target websites will not detect, restrict or block them. You are solely responsible for the lawful origin and use of any proxies or external browsers you connect.'
        ),
      ],
    },
    {
      id: 'third-parties',
      title: text('第三方服务', 'Third-party services'),
      paragraphs: [
        text(
          '本服务所接入的身份验证、邮件、人机验证、浏览器内核与代理服务，以及你访问的外部网站，均由各自独立主体运营。其可用性、服务条款及隐私规则可能发生变化。你与该等第三方的关系受其各自协议约束，我们不对第三方服务的行为或故障承担担保责任。',
          'Identity providers, email providers, bot-protection services, browser engines, proxy services and websites you visit are operated independently. Their availability, terms and privacy practices may change. Your relationship with them is governed by their own terms, and we do not warrant third-party services.'
        ),
      ],
    },
    {
      id: 'intellectual-property',
      title: text('知识产权与用户内容', 'Intellectual property and user content'),
      paragraphs: [
        text(
          '巧狸 网站、桌面客户端、界面设计、图标标识、文档资料及底层技术架构所涉及的著作权、商标权、专利权、商业秘密及其他知识产权均归服务提供者或相应合法权利人所有。软件中包含的第三方开源组件分别适用其对应的开源许可证。',
          'All copyrights, trademarks, patents, trade secrets and other intellectual property rights in the SoliPaw website, desktop app, interface design, branding, documentation and underlying technology belong to the service operator or their respective licensors. Open-source components included in the software remain governed by their respective licenses.'
        ),
        text(
          '你对提交的配置和启用同步的数据保留依法享有的权利，并保证你对其拥有合法权属或充分授权。为提供配置管理、跨设备同步与支持服务，你授予我们在必要范围内存储、传输和处理这些数据的非排他性许可；该授权不转移所有权。',
          'You retain the rights you hold by law in configurations and synced data, and represent that you have the necessary rights or authorization. You grant us a non-exclusive license to store, transmit and process that data as needed to provide profile management, sync and support. This license does not transfer ownership.'
        ),
      ],
    },
    {
      id: 'privacy',
      title: text('隐私保护与数据安全', 'Privacy and data security'),
      paragraphs: [
        text(
          '我们依照适用法律法规及《隐私政策》收集、存储、使用和保护你的个人信息与业务数据。关于云端同步数据与本机数据的边界、第三方受托处理方、保存期限及查阅、更正、删除、撤回同意等权利行使方式，请参阅《隐私政策》。',
          'We collect, store, use and protect your personal information and service data in accordance with applicable law and our Privacy Policy. For details on what is stored locally versus synced to our servers, third-party processors, retention periods and how to exercise your rights to access, correct, delete or withdraw consent, please review the Privacy Policy.'
        ),
        text(
          '请留意本机浏览器资料目录、站点登录态及本机凭据默认由你的设备保管；如你主动开启浏览器配置同步，请确保你已了解相应同步范围并合理保护本机设备与账号安全。',
          'Please note that local browser profiles, website sign-in states and local credentials are kept on your device by default. If you enable browser profile sync, make sure you understand the sync scope and secure your device and account appropriately.'
        ),
      ],
      links: [{ label: text('隐私政策', 'Privacy Policy'), href: '/privacy' }],
    },
    {
      id: 'changes-and-termination',
      title: text('服务变更、违约处理与账号终止', 'Service changes, enforcement and termination'),
      paragraphs: [
        text(
          '我们可能根据技术升级、产品规划或合规要求调整服务。对于可能对你的核心权益造成重大不利影响的变更，我们将通过公告或邮件尽量提前通知。因安全应急、制止违法滥用、第三方突发故障或监管要求，我们可能需要立即采取限制措施。',
          'We may update the Service for technical, product or compliance reasons. Where possible, we will give advance notice by announcement or email before materially adverse changes. Security emergencies, unlawful abuse, sudden third-party outages or legal mandates may require immediate restrictions.'
        ),
        text(
          '如你违反本协议或适用法律法规、危害平台安全、侵害第三方合法权益或存在欺诈滥用行为，我们有权根据情节轻重采取警告提示、暂停或限制部分功能、收回违规权益、暂停登录、冻结或终止账号等处置措施，并在适用情形下向你说明理由并提供申诉渠道。',
          'If you breach these terms or applicable law, threaten the security of the Service, infringe third-party rights or engage in fraud or abuse, we may issue warnings, suspend or restrict features, revoke improper benefits, block sign-in, or suspend or terminate your account, explaining the reason and providing an appeal channel where applicable.'
        ),
        text(
          '你可以随时停止使用本服务，并通过本页载明的联系邮箱申请注销账号。账号经核验并完成注销后不可恢复，除法律法规要求留存的交易及合规记录外，与该账号关联的云端浏览器配置和同步数据将被删除；如账号尚有未消费完的付费订单权益，请在注销前先联系我们核实处理。终止服务、撤销 Google 授权或卸载客户端均不会撤销已在外部网站执行的操作，也不会自动清除本机残留数据，本机数据由你自行管理。',
          'You may stop using the Service at any time and request account closure via the contact email on this page. Once verified and closed, an account cannot be restored, and associated cloud browser profiles and synced data are deleted except for records we must retain by law. If you have unused paid orders or benefits, contact us before closure to review handling options. Ending access, revoking Google authorization or uninstalling the app does not reverse actions already taken on external websites and does not automatically erase local device data, which you manage yourself.'
        ),
      ],
    },
    {
      id: 'disclaimers-and-liability',
      title: text('免责声明与责任限制', 'Disclaimers and limitation of liability'),
      paragraphs: [
        text(
          '在适用法律允许的最大范围内，本服务按“现状”和“可获得”基础提供。我们不就本服务的绝对无中断、完全无错误、适配全部目标网站或满足每一项特定商业目的作出任何明示或默示担保。因不可抗力（包括自然灾害、政府管制、基础通信或电力故障、大规模网络攻击等）、第三方服务商故障、目标网站变更，或因你的设备、网络、配置与操作失误导致的任何损失或服务中断，我们在法律允许范围内不承担责任，但将尽力协助排查与恢复。',
          'To the maximum extent permitted by law, the Service is provided “as is” and “as available,” without express or implied warranties of uninterrupted availability, error-free operation, compatibility with every target website or fitness for a particular commercial purpose. To the extent permitted by law, we are not liable for outages or losses resulting from force majeure (such as natural disasters, government action, telecom or power failures, or major cyberattacks), third-party provider failures, target website changes, or your devices, networks, configurations or actions, though we will make reasonable efforts to assist with recovery.'
        ),
        text(
          '在法律允许的范围内，我们不对任何间接损失、附带损失、惩罚性赔偿、利润损失、商誉受损或数据丢失承担责任。因我们的过错造成你直接经济损失的，我们在本协议项下承担的累计赔偿总额以损害发生前十二（12）个月内你就涉事服务实际向我们支付的费用总额为限。',
          'To the extent permitted by law, we are not liable for any indirect, incidental, special, consequential or punitive damages, or for loss of profits, goodwill or data. Where our fault causes you direct economic loss, our total aggregate liability under these terms is limited to the fees you actually paid us for the relevant Service during the twelve (12) months immediately preceding the event giving rise to the claim.'
        ),
        text(
          '本协议的任何条款均不排除或限制依据适用法律不得排除的消费者法定权利、个人信息保护权利或其他强制性权益，也不免除我们因故意或重大过失依法应当承担的法律责任。',
          'Nothing in these terms excludes or limits statutory consumer rights, personal information protections or other mandatory rights that cannot be excluded under applicable law, or our liability for intentional misconduct or gross negligence.'
        ),
      ],
    },
    {
      id: 'governing-law-and-misc',
      title: text('协议修订、通知与争议解决', 'Amendments, notices and dispute resolution'),
      paragraphs: [
        text(
          '我们可能根据业务与法律法规变化适时修订本协议，并在本页标明最新的生效日期。对你的核心权利义务产生重大影响的修订，我们将在生效前通过站内消息、弹窗提示、官网公告或注册邮箱提前通知。你在修订生效后继续登录或使用本服务，即视为接受更新后的协议；如不同意，请停止使用并可申请注销账号。',
          'We may update these terms as our Service or legal requirements change and will publish the updated effective date on this page. For material updates affecting your core rights or obligations, we will give advance notice via in-app message, modal notice, website announcement or your registered email. Continuing to sign in or use the Service after an update takes effect means you accept the revised terms; if you do not agree, stop using the Service and you may request account closure.'
        ),
        text(
          '我们可通过站内系统消息、页面提示、官网公告或你绑定的电子邮箱向你送达通知；你可通过本页载明的联系邮箱向我们提交咨询、申诉或书面通知。若本协议任何条款被认定为无效或不可执行，该条款应在必要最小范围内予以调整或分割，不影响其余条款的持续有效；我们未立即行使某项权利不构成对该权利的放弃。',
          'We may send notices to you via in-app messages, on-page notices, website announcements or your registered email address, and you may contact us for inquiries, appeals or formal notices using the contact email listed on this page. If any provision of these terms is held invalid or unenforceable, the remaining provisions remain in full force, and our failure to enforce a right immediately does not waive it.'
        ),
        text(
          '本协议的订立、效力、解释、履行与争议解决均适用本页列明的服务提供者所在地的法律（不含冲突法规则）。因本协议或使用本服务引起的任何争议，双方应首先通过联系邮箱友好协商解决；协商不成的，任何一方均有权向服务提供者所在地有管辖权的法院提起诉讼。',
          'These terms and any dispute arising out of or relating to them or the Service are governed by the laws of the jurisdiction where the service operator listed on this page is located, excluding conflict-of-law rules. In the event of a dispute, please contact us first by email to seek an amicable resolution; if unresolved, either party may submit the dispute to a competent court in the location of the service operator.'
        ),
      ],
    },
  ],
}
