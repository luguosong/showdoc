// 构建 web 后，使用已安装的 Playwright 和 Chromium 运行 node tests/mermaid.cjs。
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')

const markdown = [
  '```mermaid',
  'flowchart TB',
  ...['采购专员确认供应商合同', '仓库管理员核对库存', '项目负责人确认预算', '财务人员复核付款信息']
    .map((text, i) => `A{选择处理方式} --> B${i}[${text}]`),
  '```', '',
  '```mermaid', 'flowchart TB', 'X[', '```', '',
  '```mermaid', 'sequenceDiagram', '甲->>乙: 提交', '```'
].join('\n')

async function check() {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: 'zh-CN' })
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== 'https://showdoc.test') return route.abort()
      if (url.pathname === '/server/index.php') {
        const data = { page_id: 1, page_title: '图表预览', page_content: markdown }
        return route.fulfill({ json: { error_code: 0, data } })
      }
      const file = url.pathname === '/' ? 'index.html' : url.pathname
      return route.fulfill({ path: path.join(__dirname, '../../web', file) })
    })
    await page.goto('https://showdoc.test/#/page/1')
    const chart = page.locator('.mermaid svg.pele-flowchart')
    await chart.waitFor()
    await page.locator('.mermaid .pele-error').waitFor()
    assert.equal(await page.locator('.mermaid svg.pele').count(), 2)
    assert.equal(await page.locator('.diagram-expand:visible').count(), 2)
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 800 })
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      assert.ok(await chart.evaluate(svg => {
        const block = svg.closest('.mermaid')
        const rect = block.getBoundingClientRect()
        const nodes = [...svg.querySelectorAll('.pele-node')]
        return nodes.length === 5 && block.scrollWidth <= block.clientWidth && nodes.every(node => {
          const box = node.getBoundingClientRect()
          return box.left >= rect.left && box.right <= rect.right
        })
      }))
    }
    await chart.dblclick()
    const preview = page.locator('dialog[open] .diagram-stage > svg')
    const initial = await preview.getAttribute('viewBox')
    assert.equal(initial, await chart.getAttribute('viewBox'))
    await page.locator('.pele-zoom-in').click()
    assert.notEqual(await preview.getAttribute('viewBox'), initial)
    await page.locator('.pele-zoom-reset').click()
    assert.equal(await preview.getAttribute('viewBox'), initial)
    await page.keyboard.press('Escape')
    await preview.waitFor({ state: 'detached' })
  } finally {
    await browser.close()
  }
}

check().catch(error => {
  console.error(error)
  process.exitCode = 1
})
