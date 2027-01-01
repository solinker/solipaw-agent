/**
 * 基线迁移（`20261028_100000_baseline`，已冻结）写入空数据库的 7 条示例：只有展示内容，没有可执行脚本。取值是当时的
 * 分类与图标，不随契约变化；`20261120_200000_market_packages` 删掉了这些条目，之后的条目由发布命令（packages/market）写入。
 * 这个文件只为基线保留，不要再改。
 */
export type BuiltinMarketScript = {
  slug: string
  name: string
  summary: string
  description: string
  category: 'orders' | 'inventory' | 'reports' | 'finance'
  tags: string[]
  icon: 'receipt' | 'truck' | 'package' | 'upload' | 'chart' | 'megaphone'
  version: string
  featured: boolean
  sortOrder: number
  steps: { title: string; detail: string }[]
  params: { label: string; required: boolean; note: string }[]
  outputs: string
}

export const builtinMarketScripts: BuiltinMarketScript[] = [
  {
    slug: 'daily-order-export',
    name: '每日订单导出',
    summary: '按日期筛选订单，逐页读取后写入 Excel 或飞书表格。',
    description:
      '登录商家后台，按支付时间筛选订单，逐页读取订单号、买家、金额和状态，写入你选择的输出，并在运行记录里记下这次导出的行数。适合每天固定时间把前一天的订单落到表格。',
    category: 'orders',
    tags: ['订单', '导出'],
    icon: 'receipt',
    version: '1.3.0',
    featured: true,
    steps: [
      {
        title: '打开商家后台',
        detail: '地址来自任务参数，使用任务浏览器里的登录状态。',
      },
      {
        title: '筛选订单',
        detail: '按支付时间选择日期范围，默认导出前一天的订单。',
      },
      {
        title: '逐页读取',
        detail: '翻页读取订单列表，加载失败会重试。',
      },
      {
        title: '写入表格',
        detail: '把订单整理成固定列，追加到你选择的输出。',
      },
    ],
    params: [
      {
        label: '商家后台地址',
        required: true,
        note: '例如 https://seller.example.com/orders',
      },
      {
        label: '日期范围',
        required: false,
        note: '默认昨天；也可以填固定的起止日期。',
      },
    ],
    outputs: '订单号、下单时间、买家、金额、订单状态',
    sortOrder: 0,
  },
  {
    slug: 'tracking-fill',
    name: '物流单号回填',
    summary: '把表格里的物流单号批量填回订单，失败的订单单独标出。',
    description:
      '读取订单号与物流单号，在后台逐单填写并保存。订单已取消或超过填写时限时记下原因并跳过，不影响后面的订单。',
    category: 'orders',
    tags: ['物流', '发货'],
    icon: 'truck',
    version: '1.1.0',
    featured: false,
    steps: [
      {
        title: '读取单号表格',
        detail: '两列：订单号、物流单号。',
      },
      {
        title: '搜索订单',
        detail: '按订单号在后台搜索并打开订单。',
      },
      {
        title: '填写单号',
        detail: '选择物流公司并保存单号。',
      },
      {
        title: '记录结果',
        detail: '已取消或超时的订单记下原因并跳过。',
      },
    ],
    params: [
      {
        label: '单号表格',
        required: true,
        note: '两列：订单号、物流单号。',
      },
      {
        label: '商家后台地址',
        required: true,
        note: '订单列表所在的地址。',
      },
      {
        label: '物流公司',
        required: false,
        note: '不填时使用表格里的物流公司。',
      },
    ],
    outputs: '订单号、物流单号、结果、失败原因',
    sortOrder: 1,
  },
  {
    slug: 'stock-watch',
    name: '库存巡检',
    summary: '逐页检查商品库存，低于阈值的商品单独写一张预警表。',
    description:
      '打开商品管理，按 SKU 读取可售库存和最近销量；低于阈值或已经为零的商品写入预警表，方便先补货。',
    category: 'inventory',
    tags: ['库存', '预警'],
    icon: 'package',
    version: '1.2.0',
    featured: true,
    steps: [
      {
        title: '进入商品列表',
        detail: '进入商品管理并选择全部商品。',
      },
      {
        title: '逐页读取',
        detail: '读取 SKU、可售库存和最近销量。',
      },
      {
        title: '和阈值比较',
        detail: '低于阈值或为零的商品进入预警。',
      },
      {
        title: '写入预警表',
        detail: '追加到输出，并记录这次巡检的时间。',
      },
    ],
    params: [
      {
        label: '商品管理地址',
        required: true,
        note: '商品列表所在的地址。',
      },
      {
        label: '库存阈值',
        required: false,
        note: '默认 10，低于它会进入预警。',
      },
    ],
    outputs: 'SKU、商品名、可售库存、最近销量',
    sortOrder: 2,
  },
  {
    slug: 'bulk-listing',
    name: '商品批量上架',
    summary: '按表格逐行创建商品草稿，失败的行记下原因。',
    description:
      '读取商品表格，逐行在后台创建草稿：标题、价格、库存和主图。平台校验失败时停在这一行，把原因写回表格；修好后可以只跑失败的行。',
    category: 'inventory',
    tags: ['上架', '批量'],
    icon: 'upload',
    version: '1.0.0',
    featured: false,
    steps: [
      {
        title: '读取商品表格',
        detail: '每行一个 SKU，包含标题、价格、库存和主图。',
      },
      {
        title: '逐行创建草稿',
        detail: '填写后保存为草稿，不直接提交审核。',
      },
      {
        title: '记录失败',
        detail: '平台校验失败时停在这一行并写回原因。',
      },
      {
        title: '汇总结果',
        detail: '输出成功和失败的行数。',
      },
    ],
    params: [
      {
        label: '商品表格',
        required: true,
        note: '每行一个 SKU。',
      },
      {
        label: '商家后台地址',
        required: true,
        note: '商品创建页所在的地址。',
      },
      {
        label: '自动提交审核',
        required: false,
        note: '默认否，只保存草稿。',
      },
    ],
    outputs: 'SKU、结果、失败原因',
    sortOrder: 3,
  },
  {
    slug: 'competitor-price',
    name: '竞品价格跟踪',
    summary: '打开竞品链接，记录标价、促销和到手价。',
    description:
      '按清单逐个打开竞品商品页，读取标价、满减和到手价；页面打不开时记下链接，继续后面的商品，不中断整次运行。',
    category: 'reports',
    tags: ['竞品', '价格', '监控'],
    icon: 'chart',
    version: '1.4.1',
    featured: false,
    steps: [
      {
        title: '逐个打开链接',
        detail: '按清单顺序打开竞品商品页。',
      },
      {
        title: '读取价格',
        detail: '记录标价、满减和优惠券。',
      },
      {
        title: '计算到手价',
        detail: '按页面规则算出到手价。',
      },
      {
        title: '写入价格表',
        detail: '追加链接、价格和抓取时间。',
      },
    ],
    params: [
      {
        label: '竞品链接清单',
        required: true,
        note: '每行一个商品链接。',
      },
      {
        label: '抓取时间',
        required: false,
        note: '默认当前时间，用于对比同一时段的报价。',
      },
    ],
    outputs: '链接、标价、促销、到手价、抓取时间',
    sortOrder: 4,
  },
  {
    slug: 'ads-daily',
    name: '广告投放日报',
    summary: '汇总各计划的消耗、成交和 ROI，按 ROI 从低到高排列。',
    description:
      '在投放后台按日期读取计划数据，汇总消耗、成交金额和 ROI，把效果差的计划排在前面，方便先处理。',
    category: 'reports',
    tags: ['广告', '日报'],
    icon: 'megaphone',
    version: '1.0.2',
    featured: false,
    steps: [
      {
        title: '打开投放后台',
        detail: '使用任务参数里的地址和任务浏览器里的登录状态。',
      },
      {
        title: '选择日期',
        detail: '默认昨天，也可以指定范围。',
      },
      {
        title: '读取计划数据',
        detail: '读取消耗、成交和 ROI。',
      },
      {
        title: '汇总排序',
        detail: '按 ROI 从低到高排列。',
      },
    ],
    params: [
      {
        label: '投放后台地址',
        required: true,
        note: '广告计划列表所在的地址。',
      },
      {
        label: '日期',
        required: false,
        note: '默认昨天。',
      },
    ],
    outputs: '计划、消耗、成交、ROI',
    sortOrder: 5,
  },
  {
    slug: 'bill-download',
    name: '平台账单下载',
    summary: '按月下载结算账单，并按店铺和月份命名保存。',
    description:
      '进入结算中心，选择账期并下载账单文件；文件名带上店铺与月份，重复下载时不会互相覆盖。',
    category: 'finance',
    tags: ['账单', '结算', '财务'],
    icon: 'receipt',
    version: '1.0.0',
    featured: false,
    steps: [
      {
        title: '打开结算中心',
        detail: '进入财务或结算页面。',
      },
      {
        title: '选择账期',
        detail: '默认上个月。',
      },
      {
        title: '下载账单',
        detail: '等文件下载完成后继续。',
      },
      {
        title: '重命名保存',
        detail: '文件名带上店铺和月份。',
      },
    ],
    params: [
      {
        label: '结算中心地址',
        required: true,
        note: '账单列表所在的地址。',
      },
      {
        label: '账期',
        required: false,
        note: '默认上个月。',
      },
    ],
    outputs: '账单文件（保存到本机下载目录）',
    sortOrder: 6,
  },
]
