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
    // 未打开的预览弹窗不得占据文档流（display:flex 曾覆盖 UA 的 dialog:not([open]){display:none}）
    const dialog = page.locator('dialog.diagram-dialog')
    assert.ok(!(await dialog.isVisible()))
    assert.equal(await dialog.evaluate(el => getComputedStyle(el).display), 'none')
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

    // 底部操作提示：四段文案齐全
    const help = page.locator('.diagram-help')
    await help.waitFor()
    assert.equal(await help.locator('span').count(), 4)
    assert.ok((await help.textContent() ?? '').includes('双击'))
    await page.locator('.pele-zoom-in').click()
    assert.notEqual(await preview.getAttribute('viewBox'), initial)
    await page.locator('.pele-zoom-reset').click()
    assert.equal(await preview.getAttribute('viewBox'), initial)

    // Ctrl+滚轮缩放（pele 只在带 Ctrl 时接管）
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, -120)
    await page.keyboard.up('Control')
    const zoomed = await preview.getAttribute('viewBox')
    assert.notEqual(zoomed, initial)

    // 右键拖拽平移：viewBox 随拖动变化
    const stageBox = await page.locator('.diagram-stage').boundingBox()
    await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2)
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(stageBox.x + stageBox.width / 2 + 90, stageBox.y + stageBox.height / 2 + 60, { steps: 4 })
    assert.notEqual(await preview.getAttribute('viewBox'), zoomed)
    await page.mouse.up({ button: 'right' })

    // 拖拽后的右键不弹菜单；未拖动的右键照常
    const menuEvent = () => preview.evaluate(el => {
      const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      el.dispatchEvent(e)
      return e.defaultPrevented
    })
    assert.ok(await menuEvent())
    await page.mouse.down({ button: 'right' })
    await page.mouse.up({ button: 'right' })
    assert.ok(!(await menuEvent()))

    // 复位后回到原图取景
    await page.locator('.pele-zoom-reset').click()
    assert.equal(await preview.getAttribute('viewBox'), initial)

    // 未缩放（复位后）也支持右键拖拽：平移 svg 的 transform
    const stageBox2 = await page.locator('.diagram-stage').boundingBox()
    await page.mouse.move(stageBox2.x + stageBox2.width / 2, stageBox2.y + stageBox2.height / 2)
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(stageBox2.x + stageBox2.width / 2 - 100, stageBox2.y + stageBox2.height / 2 + 50, { steps: 4 })
    await page.mouse.up({ button: 'right' })
    assert.match(await preview.evaluate(el => el.style.transform), /^translate\(-[\d.]+px, [\d.]+px\)$/)
    assert.ok(await menuEvent())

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
