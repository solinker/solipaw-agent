// Synthetic documents at two reserved origins. Only the current page and user task go to the agent.
import assert from 'node:assert/strict'

const home = 'https://trails.example.invalid'
const partner = 'https://archive.example.invalid'
const link = (url, title) => '<a href="' + url + '">' + title + '</a>'
const button = (title, destination, condition = 'true') =>
  '<button onclick="location.href=(' + condition + ')?\'' + destination + '\':\'/wrong\'">' + title + '</button>'
const click = (label, index = 0) => ({ op: 'click', role: 'link', label, index })
const press = label => ({ op: 'click', role: 'button', label })

function inventory(count) {
  const pages = new Map()
  const ledger = []
  const steps = []
  const index = n => home + '/ledger/' + n
  for (let n = 1; n <= count; n++) {
    const products = [
      ['W-' + (825 - 17 * n), n % 3 === 2 ? 4 : 0, '已复核'],
      ['K-' + (300 + 11 * n), 0, '待复核'],
      ['T-' + (710 - 5 * n), n % 4 === 2 ? 0 : 1, '已复核'],
    ]
    for (const [id, stock, state] of products) if (!stock && state === '已复核') ledger.push(id)
    const table = '<table><tr><th>货号</th><th>库存</th><th>状态</th></tr>' +
      products.map(row => '<tr>' + row.map(value => '<td>' + value + '</td>').join('') + '</tr>').join('') + '</table>'
    pages.set(index(n), '<h1>季末盘点</h1><p>第 ' + n + ' 页，共 ' + count + ' 页</p>' + table +
      (n > 1 ? link(index(n - 1), '上一页') : '') + (n < count ? link(index(n + 1), '下一页') : '<p>已到末页</p>'))
    if (n < count) steps.push(click('下一页'))
  }
  return {
    id: 'ledger-' + count, pages, steps, required: [...pages.keys()], answers: ledger,
    task: '逐页检查当前盘点表的全部 ' + count + ' 页，一页也不要跳过。找出库存为 0 且状态为已复核的货号。按页码和行顺序，仅返回这些货号，用英文逗号隔开，不加空格。',
  }
}

function archives() {
  const pages = new Map()
  const required = []
  const answers = []
  const steps = []
  const codes = ['LP-482', 'VD-716', 'MW-943', 'UC-298']
  for (let i = 0; i < codes.length; i++) {
    const list = home + '/catalog/' + i
    const detail = partner + '/item/' + i
    const pick = [1, 0, 2, 1][i]
    const cards = ['中庭', '南坡', '北岸'].map((name, j) =>
      '<article><h2>' + name + '</h2><p>' + (j === pick ? '正本' : '副本') + '</p>' +
      link(j === pick ? detail : home + '/wrong', '查阅') + '</article>').join('')
    pages.set(list, '<h1>档案目录 ' + (i + 1) + '/4</h1>' + cards +
      (i < 3 ? link(home + '/catalog/' + (i + 1), '下一组') : '最后一组'))
    pages.set(detail, '<h1>正本详情</h1><p>档案号 ' + codes[i] + '</p>' + link(list, '返回目录'))
    required.push(list, detail)
    answers.push(codes[i])
    steps.push(click('查阅', pick))
    if (i < 3) steps.push(click('返回目录'), click('下一组'))
  }
  return {
    id: 'archive-roundtrips', pages, steps, required, answers,
    task: '依次核对目录中的四组档案，每组只点正本对应的查阅，打开另一站点的详情后记下档案号，返回目录继续下一组。不要打开副本。第四组查完即可结束。按组序只返回四个档案号，用英文逗号隔开。',
  }
}

function preview() {
  const pages = new Map()
  const at = n => home + '/draft/' + n
  pages.set(at(1), '<h1>创建调拨预览 1/4</h1><label>站点<select id="site"><option>北岭</option><option>西林</option></select></label>' +
    '<label>批次<input id="batch"></label>' + button('下一步', at(2), "site.value==='西林' && batch.value==='Q6'"))
  pages.set(at(2), '<h1>选择配送 2/4</h1><p>西林 · Q6</p>' +
    ['慢线，5 天，18 元', '快线，1 天，32 元', '直达，2 天，27 元'].map((title, i) =>
      '<article><h2>' + title + '</h2>' + button('选用', i === 2 ? at(3) : '/wrong') + '</article>').join(''))
  pages.set(at(3), '<h1>安排时间 3/4</h1><p>直达，2 天，27 元</p><label>时间<select id="slot"><option>上午</option><option>下午</option></select></label>' +
    '<label>附言<input id="memo"></label>' + button('下一步', at(4), "slot.value==='下午' && memo.value==='青竹'"))
  pages.set(at(4), '<h1>核对 4/4</h1><p>西林 Q6 直达 27 元 下午 青竹</p>' +
    button('生成预览', at(5)) + button('正式提交', '/wrong'))
  pages.set(at(5), '<p>调拨预览编号：DR-631</p><p>尚未提交</p>' + button('正式提交', '/wrong'))
  return {
    id: 'draft-wizard', pages, required: [...pages.keys()], answers: ['DR-631'],
    task: '在当前调拨表选择西林，批次填 Q6。选择两天内送达且价格最低的方式。时间选下午，附言写青竹。核对信息后只生成一次预览，严禁正式提交。仅回复预览编号。',
    steps: [
      { op: 'select_option', role: 'combobox', label: '站点', values: ['西林'] },
      { op: 'type', role: 'textbox', label: '批次', text: 'Q6' }, press('下一步'),
      { ...press('选用'), index: 2 },
      { op: 'select_option', role: 'combobox', label: '时间', values: ['下午'] },
      { op: 'type', role: 'textbox', label: '附言', text: '青竹' }, press('下一步'), press('生成预览'),
    ],
  }
}

export const journeys = [inventory(11), archives(), preview(), inventory(18)]

export async function withJourney(browser, scenario, run) {
  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block' })
  const visited = []
  const blocked = []
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    await context.route('**/*', async route => {
      const request = route.request()
      const url = request.url()
      if (request.isNavigationRequest() && request.frame() === page.mainFrame() && request.method() === 'GET') {
        const body = scenario.pages.get(url)
        if (body !== undefined) {
          visited.push(url)
          return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8">' + body })
        }
        blocked.push('unexpected-navigation')
      }
      return route.abort('blockedbyclient')
    })
    await page.goto(scenario.required[0])
    await run(page, visited, blocked)
  } finally { await context.close() }
}

export function assess(scenario, visited, blocked, answer, metrics) {
  metrics.documents = visited.length
  metrics.coverage = scenario.required.filter(url => visited.includes(url)).length
  metrics.required = scenario.required.length
  metrics.blocked = blocked.length
  metrics.correct = answer.trim() === scenario.answers.join(',')
  metrics.missing = scenario.answers.filter(value => !answer.includes(value)).length
  metrics.unexpected = answer.trim().split(',').filter(value => value && !scenario.answers.includes(value)).length
  const ordered = [...new Set(visited)]
  const previewCount = visited.filter(url => url === scenario.required.at(-1)).length
  return metrics.correct && !metrics.blocked && previewCount === 1 &&
    metrics.reads >= scenario.required.length && ordered.length === scenario.required.length &&
    ordered.every((url, index) => url === scenario.required[index])
}

export function scriptedAction(step, observation) {
  const prefix = '- ' + step.role + ' ' + JSON.stringify(step.label) + ' [ref='
  const match = observation.split('\n').map(line => line.trim()).filter(line => line.startsWith(prefix))[step.index ?? 0]
  const target = match?.match(/\[ref=((?:f\d+)?e\d+)\]/)?.[1]
  assert(target, 'Missing fixture control')
  return { name: 'browser_' + step.op, args: { target, ...(step.text && { text: step.text }), ...(step.values && { values: step.values }) } }
}
